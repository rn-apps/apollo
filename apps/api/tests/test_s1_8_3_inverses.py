"""S1.8.3: the inverses of the six remaining operations."""

import asyncio
import shutil
from collections.abc import Callable, Iterator, Sequence
from functools import partial
from pathlib import Path
from typing import Any

import pytest
from rn_forge.commons.fs.paths import PathUtils
from rn_forge.sqlalchemy.migrate import run_migrations
from sqlalchemy import select

from apollo_api.index.actor import LibraryActor, open_library_actor
from apollo_api.index.mutations import remove_item, reread_item, write_tags
from apollo_api.index.scan import add_item, scan_paths
from apollo_api.media.trash import put, trash_path_for
from apollo_api.migrations import SCRIPT_LOCATION
from apollo_api.platform.db import open_database
from apollo_api.platform.models import AuditEntry, AuditOp
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import Settings, get_settings
from apollo_api.workflows.audit import (
    EXPORT_UNDO_REFUSED,
    INVERSES,
    PROMOTE_MUSIC_REFUSED,
    AuditBatch,
    undo,
)
from apollo_api.workflows.models import Playlist, PlaylistTrack
from tests.conftest import TrackSpec

_TWO: Sequence[TrackSpec] = (
    {"title": "One", "artist": "A", "album": "X", "genre": "Rock", "track": 1},
    {"title": "Two", "artist": "A", "album": "X", "genre": "Rock", "track": 2},
)


@pytest.fixture
def actor() -> Iterator[LibraryActor]:
    settings = get_settings()
    prepare(settings)
    library_actor = open_library_actor(settings)
    try:
        yield library_actor
    finally:
        library_actor.close()


def _items(lib: Any) -> list[tuple[int, str, str]]:
    return sorted((i.id, i.filepath.as_posix(), str(i.title)) for i in lib.items())


def _title(lib: Any, item_id: int) -> str:
    return str(lib.get_item(item_id).title)


def _path(lib: Any, item_id: int) -> str:
    return str(lib.get_item(item_id).filepath)


def _setup(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
    specs: Sequence[TrackSpec],
) -> tuple[Any, Any, Path, Settings, list[tuple[int, str, str]]]:
    db = tmp_path / "apollo.db"
    run_migrations(SCRIPT_LOCATION, f"sqlite+aiosqlite:///{db}")
    engine, sessions = open_database(db)
    root = fixture_library(specs)
    asyncio.run(actor.run(lambda lib: scan_paths(lib, root)))
    items = asyncio.run(actor.run(_items))
    return engine, sessions, root, get_settings(), items


async def _entries(sessions: Any, batch_id: str) -> list[AuditEntry]:
    async with sessions() as session:
        return list(
            (
                await session.execute(
                    select(AuditEntry).where(AuditEntry.batch_id == batch_id)
                )
            ).scalars()
        )


async def _entry(sessions: Any, entry_id: str) -> AuditEntry:
    async with sessions() as session:
        return (
            await session.execute(select(AuditEntry).where(AuditEntry.id == entry_id))
        ).scalar_one()


async def _tag_write(
    batch: AuditBatch, actor: LibraryActor, item_id: int, before: str, after: str
) -> str:
    async with batch.step(
        AuditOp.TAG_WRITE,
        item_id=item_id,
        tags_before={"title": before},
        tags_after={"title": after},
    ) as step:
        await actor.run(partial(write_tags, item_id=item_id, changes={"title": after}))
    return step.id


def _id_at(actor: LibraryActor, path: Path) -> int | None:
    found = [i for i, p, _t in asyncio.run(actor.run(_items)) if p == path.as_posix()]
    return found[0] if found else None


def test_s1_8_3_1_every_op_registered() -> None:
    assert set(INVERSES) == set(AuditOp)


def test_s1_8_3_2_replace_roundtrip(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    engine, sessions, root, settings, items = _setup(
        tmp_path, actor, fixture_library, _TWO
    )
    (one_id, one_p, _), (_two_id, two_p, _) = items
    one, two = Path(one_p), Path(two_p)
    original, other = one.read_bytes(), two.read_bytes()

    async def run() -> Any:
        try:
            async with (
                AuditBatch(sessions) as batch,
                batch.step(
                    AuditOp.FILE_REPLACE,
                    item_id=one_id,
                    path_before=one_p,
                    path_after=one_p,
                ) as step,
            ):
                backup = put(one, batch.id, root=root, trash=settings.trash_path)
                shutil.copyfile(two, one)
                await actor.run(partial(reread_item, item_id=one_id))
                step.updates["backup_path"] = str(backup)
            assert await actor.run(partial(_title, item_id=one_id)) == "Two"
            result = await undo(
                batch.id, sessions=sessions, library=actor, settings=settings
            )
            assert await actor.run(partial(_title, item_id=one_id)) == "One"
            return result
        finally:
            await engine.dispose()

    result = asyncio.run(run())
    assert one.read_bytes() == original
    trashed = trash_path_for(one, result.batch_id, root=root, trash=settings.trash_path)
    assert trashed.read_bytes() == other
    assert len(result.undone) == 1


def test_s1_8_3_3_add_and_remove_roundtrip(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    engine, sessions, root, settings, items = _setup(
        tmp_path, actor, fixture_library, _TWO
    )
    (one_id, one_p, _), _two = items
    one = Path(one_p)
    added = root / "Added" / "One.mp3"
    added.parent.mkdir()
    shutil.copyfile(one, added)

    async def run() -> tuple[Any, Any, int]:
        try:
            async with (
                AuditBatch(sessions) as batch_a,
                batch_a.step(AuditOp.ITEM_ADD, path_after=str(added)) as step,
            ):
                new_id = await actor.run(partial(add_item, path=added))
                step.updates["item_id"] = new_id
            result_a = await undo(
                batch_a.id, sessions=sessions, library=actor, settings=settings
            )
            async with (
                AuditBatch(sessions) as batch_b,
                batch_b.step(
                    AuditOp.ITEM_REMOVE, item_id=one_id, path_before=one_p
                ) as step_b,
            ):
                backup = put(one, batch_b.id, root=root, trash=settings.trash_path)
                await actor.run(partial(remove_item, item_id=one_id))
                step_b.updates["backup_path"] = str(backup)
            result_b = await undo(
                batch_b.id, sessions=sessions, library=actor, settings=settings
            )
            undo_item = (await _entries(sessions, result_b.batch_id))[0].item_id
            return result_a, result_b, undo_item
        finally:
            await engine.dispose()

    result_a, result_b, undo_item = asyncio.run(run())
    assert len(result_a.undone) == 1 and len(result_b.undone) == 1
    new_id = _id_at(actor, added)
    assert new_id is None and not added.exists()
    assert trash_path_for(
        added, result_a.batch_id, root=root, trash=settings.trash_path
    ).exists()
    assert one.exists()
    assert undo_item == _id_at(actor, one) and undo_item is not None


def test_s1_8_3_4_promote_roundtrip(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    engine, sessions, root, settings, items = _setup(
        tmp_path, actor, fixture_library, _TWO
    )
    source = Path(items[0][1])

    async def promote(
        name: str, directory: Path, *, extra: bool = False, music: bool = False
    ) -> tuple[Any, Path, Path, str | None]:
        inbox = settings.inbox_path / f"{name}.mp3"
        lib_path = directory / f"{name}.mp3"
        shutil.copyfile(source, inbox)
        async with (
            AuditBatch(sessions) as batch,
            batch.step(
                AuditOp.INBOX_PROMOTE,
                path_before=str(inbox),
                path_after=str(lib_path),
                tags_after={"music_persistent_id": "ABC"} if music else None,
            ) as step,
        ):
            PathUtils.move_no_clobber(inbox, lib_path)
            new_id = await actor.run(partial(add_item, path=lib_path))
            step.updates["item_id"] = new_id
        if extra:
            inbox.write_bytes(b"x")
        result = await undo(
            batch.id, sessions=sessions, library=actor, settings=settings
        )
        error = (
            (await _entry(sessions, result.failed[0])).undo_error
            if result.failed
            else None
        )
        return result, inbox, lib_path, error

    async def run() -> list[Any]:
        try:
            return [
                await promote("P1", root / "Promoted"),
                await promote("P2", root / "Kept", extra=True),
                await promote("P3", root / "Kept", music=True),
            ]
        finally:
            await engine.dispose()

    (r1, i1, l1, _), (r2, i2, l2, e2), (r3, i3, l3, e3) = asyncio.run(run())
    assert i1.exists() and not l1.exists() and not (root / "Promoted").exists()
    assert _id_at(actor, l1) is None and len(r1.undone) == 1
    assert e2 is not None and "already exists" in e2
    assert e3 == PROMOTE_MUSIC_REFUSED
    assert len(r2.failed) == 1 and l2.exists() and _id_at(actor, l2) is not None
    assert i2.read_bytes() == b"x"
    assert len(r3.failed) == 1 and l3.exists() and _id_at(actor, l3) is not None
    assert not i3.exists()


def test_s1_8_3_5_playlist_roundtrip(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    engine, sessions, _root, settings, items = _setup(
        tmp_path, actor, fixture_library, _TWO
    )
    a, b = items[0][0], items[1][0]

    async def run() -> list[tuple[int, int]]:
        try:
            async with sessions() as session:
                playlist = Playlist(name="P")
                session.add(playlist)
                await session.flush()
                pid = playlist.id
                session.add_all(
                    [
                        PlaylistTrack(playlist_id=pid, item_id=b, position=0),
                        PlaylistTrack(playlist_id=pid, item_id=a, position=1),
                    ]
                )
                await session.commit()
            ref = f"playlist:{pid}"
            async with (
                AuditBatch(sessions) as batch,
                batch.step(
                    AuditOp.PLAYLIST_WRITE,
                    path_before=ref,
                    path_after=ref,
                    tags_before={"ids": [b, a]},
                    tags_after={"ids": [a]},
                ),
                sessions() as session,
            ):
                for row in (
                    await session.execute(
                        select(PlaylistTrack).where(
                            PlaylistTrack.playlist_id == pid,
                            PlaylistTrack.item_id == b,
                        )
                    )
                ).scalars():
                    await session.delete(row)
                await session.commit()
            result = await undo(
                batch.id, sessions=sessions, library=actor, settings=settings
            )
            assert len(result.undone) == 1
            async with sessions() as session:
                rows = (
                    await session.execute(
                        select(PlaylistTrack)
                        .where(PlaylistTrack.playlist_id == pid)
                        .order_by(PlaylistTrack.position)
                    )
                ).scalars()
                return [(r.item_id, r.position) for r in rows]
        finally:
            await engine.dispose()

    assert asyncio.run(run()) == [(b, 0), (a, 1)]


def test_s1_8_3_6_export_refused(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    engine, sessions, _root, settings, items = _setup(
        tmp_path, actor, fixture_library, _TWO[:1]
    )
    item_id = items[0][0]

    async def run() -> Any:
        try:
            async with AuditBatch(sessions) as batch:
                tag_id = await _tag_write(batch, actor, item_id, "One", "New")
                async with batch.step(
                    AuditOp.EXPORT, path_before="music:playlist:X"
                ) as step:
                    export_id = step.id
            result = await undo(
                batch.id, sessions=sessions, library=actor, settings=settings
            )
            return result, tag_id, export_id, await _entry(sessions, export_id)
        finally:
            await engine.dispose()

    result, tag_id, export_id, export_entry = asyncio.run(run())
    assert result.failed == [export_id]
    assert export_entry.undo_error == EXPORT_UNDO_REFUSED
    assert result.undone == [tag_id]
    assert asyncio.run(actor.run(partial(_title, item_id=item_id))) == "One"
