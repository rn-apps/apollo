"""ADR-0009's "audit before acting": each entry is committed before its act."""

from __future__ import annotations

import asyncio
import hashlib
from collections.abc import AsyncGenerator, Awaitable, Callable, Collection
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from typing import Any, Final, Self, cast

from rn_forge.commons import AppLogger
from rn_forge.commons.fs.paths import PathUtils
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.music import MusicApp
from apollo_api.index.actor import LibraryActor
from apollo_api.index.mutations import (
    move_item,
    reload_item,
    remove_item,
    write_file_tags,
    write_item_artwork,
    write_tags,
)
from apollo_api.index.scan import add_item
from apollo_api.media.artwork import read_artwork, write_artwork
from apollo_api.media.files import move_out, restore_into
from apollo_api.media.trash import keep, put
from apollo_api.platform.errors import MusicAppError
from apollo_api.platform.models import (
    AuditEntry,
    AuditOp,
    AuditState,
    new_id,
    utcnow,
)
from apollo_api.platform.settings import Settings
from apollo_api.workflows import playlist_rows
from apollo_api.workflows.annotation_rows import (
    KEY_COLUMNS,
    Kind,
    load_row,
    refresh_no_split,
    replace_row,
)

_LOG = AppLogger.get_logger("apollo.audit")

#: Index values a file replacement sets and its undo puts back.
_STAMPS: Final = frozenset(
    {"apollo_trimmed_at", "apollo_replaced_at", "apollo_hires", "apollo_quality"}
)


@dataclass(slots=True)
class AuditStep:
    """One audited act: its entry id, columns to set when it completes, its failure."""

    id: str
    updates: dict[str, Any] = field(default_factory=dict[str, Any])
    error: str | None = None


class AuditBatch:
    """A group of audited acts that share one batch id."""

    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        *,
        job_id: str | None = None,
        quiet: bool = False,
    ) -> None:
        self._sessions = sessions
        self.id: str = new_id()
        self.job_id = job_id
        self.failed: list[str] = []
        self.done = 0
        self._quiet = quiet

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *exc: object) -> None:
        async with self._sessions() as session:
            rows = (
                await session.execute(
                    select(AuditEntry).where(
                        AuditEntry.batch_id == self.id,
                        AuditEntry.state == AuditState.PENDING,
                    )
                )
            ).scalars()
            for row in rows:
                row.state = AuditState.FAILED
                row.error = "batch ended before the step completed"
                self.failed.append(row.id)
            await session.commit()
        # A quiet batch speaks only when an exception leaves it.
        if (self._quiet and exc[0] is None) or not (self.done or self.failed):
            return
        log = _LOG.warning if self.failed else _LOG.info
        log(
            "audit batch finished | batch={} | job={} | done={} | failed={}",
            self.id,
            self.job_id,
            self.done,
            len(self.failed),
        )

    async def _finish(
        self,
        entry_id: str,
        state: AuditState,
        error: str | None,
        updates: dict[str, Any],
    ) -> None:
        async with self._sessions() as session:
            row = await session.get(AuditEntry, entry_id)
            if row is None:  # pragma: no cover - the entry was committed above
                return
            row.state = state
            row.error = error
            for key, value in updates.items():
                setattr(row, key, value)
            await session.commit()

    @asynccontextmanager
    async def step(
        self,
        op: AuditOp,
        *,
        item_id: int | None = None,
        path_before: str | None = None,
        path_after: str | None = None,
        tags_before: dict[str, Any] | None = None,
        tags_after: dict[str, Any] | None = None,
        backup_path: str | None = None,
        reverts_id: str | None = None,
    ) -> AsyncGenerator[AuditStep]:
        """Commit a pending entry, run the act, then record its outcome."""
        entry_id = new_id()
        async with self._sessions() as session:
            session.add(
                AuditEntry(
                    id=entry_id,
                    batch_id=self.id,
                    job_id=self.job_id,
                    op=op,
                    state=AuditState.PENDING,
                    item_id=item_id,
                    path_before=path_before,
                    path_after=path_after,
                    tags_before=tags_before,
                    tags_after=tags_after,
                    backup_path=backup_path,
                    reverts_id=reverts_id,
                )
            )
            await session.commit()
        step = AuditStep(id=entry_id)
        try:
            yield step
        except Exception as exc:  # noqa: BLE001 - a failed act is recorded, not raised
            self.failed.append(entry_id)
            step.error = str(exc)
            path = path_after if path_before is None else path_before
            if isinstance(exc, UndoRefusedError):
                _LOG.warning(
                    "audit step refused | op={} | track={} | path={} | batch={}"
                    " | entry={} | reason={}",
                    op.value,
                    item_id,
                    path,
                    self.id,
                    entry_id,
                    step.error,
                )
            else:
                _LOG.error(
                    "audit step failed | op={} | track={} | path={} | batch={}"
                    " | entry={}",
                    op.value,
                    item_id,
                    path,
                    self.id,
                    entry_id,
                    exc_info=True,
                )
            await self._finish(entry_id, AuditState.FAILED, step.error, {})
        else:
            await self._finish(entry_id, AuditState.DONE, None, step.updates)
            self.done += 1


@dataclass(frozen=True, slots=True)
class UndoContext:
    """What an inverse needs: the databases, the library and the undo batch."""

    sessions: async_sessionmaker[AsyncSession]
    library: LibraryActor
    settings: Settings
    batch: AuditBatch
    music: MusicApp | None = None


type Inverse = Callable[[AuditEntry, UndoContext, AuditStep], Awaitable[None]]


def _staged_path(entry: AuditEntry, settings: Settings) -> Path:
    """Return the staged file of an entry with no item id, checked to be in the inbox."""
    assert entry.path_before is not None
    return PathUtils.assert_within(settings.inbox_path, entry.path_before)


async def _undo_artwork(entry: AuditEntry, ctx: UndoContext, step: AuditStep) -> None:
    previous = (
        None
        if entry.backup_path is None
        else await asyncio.to_thread(Path(entry.backup_path).read_bytes)
    )

    def keep_current(path: Path) -> None:
        current = read_artwork(path)
        if current is not None:
            kept = keep(
                current.data, ctx.batch.id, path.stem, trash=ctx.settings.trash_path
            )
            step.updates["backup_path"] = str(kept)

    item_id = entry.item_id
    if item_id is None:
        staged = _staged_path(entry, ctx.settings)

        def swap() -> None:
            keep_current(staged)
            write_artwork(staged, previous)

        await asyncio.to_thread(swap)
        return

    def act(lib: Any) -> None:
        keep_current(lib.get_item(item_id).filepath)
        write_item_artwork(lib, item_id, previous)

    await ctx.library.run(act)


async def _undo_tag_write(entry: AuditEntry, ctx: UndoContext, step: AuditStep) -> None:
    if "artwork" in (entry.tags_before or {}):
        await _undo_artwork(entry, ctx, step)
        return
    if entry.item_id is None:
        path = _staged_path(entry, ctx.settings)
        await asyncio.to_thread(write_file_tags, path, entry.tags_before or {})
        return
    await ctx.library.run(
        partial(write_tags, item_id=entry.item_id, changes=entry.tags_before or {})
    )


async def _undo_file_move(entry: AuditEntry, ctx: UndoContext, step: AuditStep) -> None:
    assert entry.item_id is not None
    assert entry.path_before is not None
    await ctx.library.run(
        partial(
            move_item,
            item_id=entry.item_id,
            destination=Path(entry.path_before),
            root=ctx.settings.library_root,
        )
    )
    persistent_id = (entry.tags_after or {}).get("music_persistent_id")
    gate = ctx.settings.apple_relocation_verified
    if gate and persistent_id and ctx.music:
        try:
            await asyncio.to_thread(
                ctx.music.set_location, str(persistent_id), Path(entry.path_before)
            )
        except MusicAppError as exc:
            _LOG.warning(
                "Music.app location not restored | track={} | path={} | reason={}",
                entry.item_id,
                entry.path_before,
                str(exc),
            )


class UndoRefusedError(Exception):
    """An inverse that declines to run; the message is recorded on the entry."""


#: Why an `export` entry is never reversed (F1.8 Record conventions).
EXPORT_UNDO_REFUSED: Final = (
    "A push to Music.app cannot be undone from apollo; "
    "remove or re-push the playlist in Music.app"
)
EXPORT_CHANGED: Final = "the exported file changed since this batch"


def is_m3u8(entry: AuditEntry) -> bool:
    """Tell an M3U8 export from a Music.app push, which shares its op."""
    return (entry.tags_after or {}).get("format") == "m3u8"


def export_unchanged(entry: AuditEntry) -> bool:
    """Whether the exported file still holds what the entry wrote."""
    assert entry.path_before is not None
    path = Path(entry.path_before)
    written = (entry.tags_after or {}).get("sha256")
    return path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == written


async def _undo_file_replace(
    entry: AuditEntry, ctx: UndoContext, step: AuditStep
) -> None:
    assert entry.path_before is not None
    assert entry.path_after is not None
    assert entry.backup_path is not None
    backup = Path(entry.backup_path)
    item_id = entry.item_id
    settings = ctx.settings

    def swap(current: Path, previous: Path, root: Path) -> None:
        trashed = put(current, ctx.batch.id, root=root, trash=settings.trash_path)
        try:
            restore_into(backup, previous, root=root)
        except Exception:
            PathUtils.move_no_clobber(trashed, current)
            raise
        step.updates["backup_path"] = str(trashed)

    if item_id is None:
        inbox = settings.inbox_path
        await asyncio.to_thread(
            swap,
            PathUtils.assert_within(inbox, entry.path_after),
            _staged_path(entry, settings),
            inbox,
        )
        return
    previous = Path(entry.path_before)
    current = Path(entry.path_after)
    values = {
        key: value for key, value in (entry.tags_before or {}).items() if key in _STAMPS
    }

    def act(lib: Any) -> None:
        swap(current, previous, settings.library_root)
        reload_item(lib, item_id, previous, values)

    await ctx.library.run(act)


async def _undo_item_add(entry: AuditEntry, ctx: UndoContext, step: AuditStep) -> None:
    assert entry.item_id is not None
    assert entry.path_after is not None
    path = Path(entry.path_after)
    item_id = entry.item_id
    settings = ctx.settings

    def act(lib: Any) -> None:
        trashed = put(
            path, ctx.batch.id, root=settings.library_root, trash=settings.trash_path
        )
        step.updates["backup_path"] = str(trashed)
        remove_item(lib, item_id)

    await ctx.library.run(act)


async def _undo_item_remove(
    entry: AuditEntry, ctx: UndoContext, step: AuditStep
) -> None:
    assert entry.path_before is not None
    assert entry.backup_path is not None
    path = Path(entry.path_before)
    backup = Path(entry.backup_path)
    inbox = ctx.settings.inbox_path
    if entry.item_id is None and path.is_relative_to(inbox.resolve()):
        staged = _staged_path(entry, ctx.settings)
        await asyncio.to_thread(restore_into, backup, staged, root=inbox)
        return
    root = ctx.settings.library_root

    def act(lib: Any) -> None:
        restore_into(backup, path, root=root)
        step.updates["item_id"] = add_item(lib, path)

    await ctx.library.run(act)


async def _undo_inbox_promote(
    entry: AuditEntry, ctx: UndoContext, step: AuditStep
) -> None:
    assert entry.item_id is not None
    assert entry.path_before is not None
    assert entry.path_after is not None
    inbox = Path(entry.path_before)
    library_path = Path(entry.path_after)
    item_id = entry.item_id
    settings = ctx.settings
    occupied = f"inbox path {inbox} already exists"
    music_id = (entry.tags_after or {}).get("music_persistent_id")
    if music_id:
        if ctx.music is None:
            raise UndoRefusedError("Music.app is not available to this undo")
        # Refused before Music.app is touched.
        if inbox.exists():
            raise UndoRefusedError(occupied)
        await asyncio.to_thread(ctx.music.remove, str(music_id))

    def act(lib: Any) -> None:
        if inbox.exists():
            raise UndoRefusedError(occupied)
        move_out(
            library_path,
            inbox,
            root=settings.library_root,
            target=settings.inbox_path,
        )
        remove_item(lib, item_id)

    await ctx.library.run(act)


async def _undo_playlist_write(
    entry: AuditEntry, ctx: UndoContext, step: AuditStep
) -> None:
    assert entry.path_before is not None
    pid = entry.path_before.removeprefix("playlist:")
    current = await playlist_rows.load_row(ctx.sessions, pid)
    message = await playlist_rows.undo_refusal(
        ctx.sessions,
        pid,
        before=entry.tags_before,
        after=entry.tags_after,
        current=current,
    )
    if message is not None:
        raise UndoRefusedError(message)
    await playlist_rows.write_row(
        ctx.sessions, pid, entry.tags_after, entry.tags_before
    )


async def _undo_export(entry: AuditEntry, ctx: UndoContext, step: AuditStep) -> None:
    if not is_m3u8(entry):
        raise UndoRefusedError(EXPORT_UNDO_REFUSED)
    assert entry.path_before is not None
    path = Path(entry.path_before)

    def swap() -> None:
        if not export_unchanged(entry):
            raise UndoRefusedError(EXPORT_CHANGED)
        trashed = put(
            path, ctx.batch.id, root=path.parent, trash=ctx.settings.trash_path
        )
        if entry.backup_path is not None:
            try:
                restore_into(Path(entry.backup_path), path, root=path.parent)
            except Exception:
                PathUtils.move_no_clobber(trashed, path)
                raise
        step.updates["backup_path"] = str(trashed)

    await asyncio.to_thread(swap)
    if entry.backup_path is None:
        pid = str((entry.tags_after or {})["playlistId"])
        if await playlist_rows.load_row(ctx.sessions, pid) is not None:
            await playlist_rows.write_row(ctx.sessions, pid, {}, {"export_path": None})


#: Why a `prune` or `empty_trash` entry is never reversed (ADR-0009).
CLEANUP_UNDO_REFUSED: Final = "Pruned history and emptied trash cannot be restored"


async def _undo_cleanup(entry: AuditEntry, ctx: UndoContext, step: AuditStep) -> None:
    raise UndoRefusedError(CLEANUP_UNDO_REFUSED)


async def _undo_annotation(
    entry: AuditEntry, ctx: UndoContext, step: AuditStep
) -> None:
    assert entry.path_before is not None
    kind = cast(Kind, entry.path_before.split(":")[1])
    written = entry.tags_after or entry.tags_before
    assert written is not None
    key = str(written[KEY_COLUMNS[kind]])
    if await load_row(ctx.sessions, kind, key) != entry.tags_after:
        raise UndoRefusedError("annotation changed since this batch")
    await replace_row(
        ctx.sessions,
        kind,
        remove=None if entry.tags_after is None else key,
        add=entry.tags_before,
    )
    await refresh_no_split(ctx.sessions)


#: Each operation's reversal (F1.8 Record conventions).
INVERSES: Final[dict[AuditOp, Inverse]] = {
    AuditOp.TAG_WRITE: _undo_tag_write,
    AuditOp.FILE_MOVE: _undo_file_move,
    AuditOp.FILE_REPLACE: _undo_file_replace,
    AuditOp.ITEM_ADD: _undo_item_add,
    AuditOp.ITEM_REMOVE: _undo_item_remove,
    AuditOp.INBOX_PROMOTE: _undo_inbox_promote,
    AuditOp.PLAYLIST_WRITE: _undo_playlist_write,
    AuditOp.EXPORT: _undo_export,
    AuditOp.ANNOTATION_WRITE: _undo_annotation,
    AuditOp.PRUNE: _undo_cleanup,
    AuditOp.EMPTY_TRASH: _undo_cleanup,
}


@dataclass(frozen=True, slots=True)
class UndoResult:
    """What one undo did, by the original entries' ids, newest first."""

    batch_id: str  # the undo batch
    reverts_batch_id: str  # the batch that was undone
    undone: list[str]
    failed: list[str]
    skipped: list[str]


async def _mark(
    sessions: async_sessionmaker[AsyncSession], entry_id: str, **values: Any
) -> None:
    async with sessions() as session:
        row = await session.get(AuditEntry, entry_id)
        if row is None:  # pragma: no cover - loaded just before
            return
        for key, value in values.items():
            setattr(row, key, value)
        await session.commit()


async def undo(
    batch_id: str,
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    settings: Settings,
    skip: Collection[str] = (),
    job_id: str | None = None,
    only: Collection[str] | None = None,
    music: MusicApp | None = None,
) -> UndoResult:
    """Replay a batch's completed entries newest first, auditing each reversal.

    `only`, when given, limits the replay to those entries of the batch.
    """
    query = (
        select(AuditEntry)
        .where(
            AuditEntry.batch_id == batch_id,
            AuditEntry.state == AuditState.DONE,
            AuditEntry.undone_at.is_(None),
        )
        .order_by(AuditEntry.created_at.desc())
    )
    if only is not None:
        query = query.where(AuditEntry.id.in_(only))
    async with sessions() as session:
        entries = list((await session.execute(query)).scalars())
    undone: list[str] = []
    failed: list[str] = []
    skipped: list[str] = []
    async with AuditBatch(sessions, job_id=job_id, quiet=True) as batch:
        ctx = UndoContext(sessions, library, settings, batch, music)
        for entry in entries:
            if entry.id in skip:
                await _mark(sessions, entry.id, undo_error="skipped")
                skipped.append(entry.id)
                continue
            inverse = INVERSES.get(entry.op)
            if inverse is None:
                await _mark(sessions, entry.id, undo_error=f"no inverse for {entry.op}")
                failed.append(entry.id)
                continue
            async with batch.step(
                entry.op,
                item_id=entry.item_id,
                path_before=entry.path_after,
                path_after=entry.path_before,
                tags_before=entry.tags_after,
                tags_after=entry.tags_before,
                reverts_id=entry.id,
            ) as step:
                await inverse(entry, ctx, step)
            if step.id in batch.failed:
                error = (await _fetch(sessions, step.id)).error
                await _mark(sessions, entry.id, undo_error=error)
                failed.append(entry.id)
            else:
                await _mark(sessions, entry.id, undone_at=utcnow())
                undone.append(entry.id)
    if undone or failed or skipped:
        log = _LOG.warning if failed else _LOG.info
        log(
            "undo finished | batch={} | reverts={} | job={} | undone={}"
            " | failed={} | skipped={}",
            batch.id,
            batch_id,
            job_id,
            len(undone),
            len(failed),
            len(skipped),
        )
    return UndoResult(batch.id, batch_id, undone, failed, skipped)


async def _fetch(
    sessions: async_sessionmaker[AsyncSession], entry_id: str
) -> AuditEntry:
    async with sessions() as session:
        return (
            await session.execute(select(AuditEntry).where(AuditEntry.id == entry_id))
        ).scalar_one()
