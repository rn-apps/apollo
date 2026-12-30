"""S1.8.2: undo a batch, with the tag-write and file-move inverses."""

import asyncio
from collections.abc import Callable, Iterator, Sequence
from functools import partial
from pathlib import Path
from typing import Any

import mutagen
import pytest
from rn_forge.sqlalchemy.migrate import run_migrations
from sqlalchemy import select

from apollo_api.index.actor import LibraryActor, open_library_actor
from apollo_api.index.mutations import move_item, write_tags
from apollo_api.index.scan import scan_paths
from apollo_api.migrations import SCRIPT_LOCATION
from apollo_api.platform.db import open_database
from apollo_api.platform.models import AuditEntry, AuditOp, AuditState
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import Settings, get_settings
from apollo_api.workflows.audit import AuditBatch, UndoResult, undo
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


def _frames(path: str | Path) -> list[tuple[str, str]]:
    tags = mutagen.File(path).tags  # pyright: ignore[reportUnknownMemberType]
    return sorted((k, str(v)) for k, v in tags.items())  # pyright: ignore[reportUnknownVariableType, reportUnknownMemberType, reportOptionalMemberAccess]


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


def test_s1_8_2_1_tag_write_roundtrip(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    engine, sessions, _root, settings, items = _setup(
        tmp_path, actor, fixture_library, _TWO[:1]
    )
    item_id, path, _ = items[0]
    snapshot = _frames(path)

    async def run() -> UndoResult:
        try:
            async with AuditBatch(sessions) as batch:
                await _tag_write(batch, actor, item_id, "One", "New")
            assert dict(_frames(path))["TIT2"] == "New"
            return await undo(
                batch.id, sessions=sessions, library=actor, settings=settings
            )
        finally:
            await engine.dispose()

    result = asyncio.run(run())
    assert len(result.undone) == 1
    assert _frames(path) == snapshot
    assert asyncio.run(actor.run(partial(_title, item_id=item_id))) == "One"


def test_s1_8_2_2_move_roundtrip(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    engine, sessions, root, settings, items = _setup(
        tmp_path, actor, fixture_library, _TWO[:1]
    )
    item_id, old, _ = items[0]
    new = root / "New" / "Dir" / Path(old).name

    async def run() -> None:
        try:
            async with (
                AuditBatch(sessions) as batch,
                batch.step(
                    AuditOp.FILE_MOVE,
                    item_id=item_id,
                    path_before=old,
                    path_after=str(new),
                ),
            ):
                await actor.run(
                    partial(
                        move_item,
                        item_id=item_id,
                        destination=new,
                        root=root,
                    )
                )
            assert new.exists() and not Path(old).exists()
            await undo(batch.id, sessions=sessions, library=actor, settings=settings)
        finally:
            await engine.dispose()

    asyncio.run(run())
    assert Path(old).exists() and not new.exists()
    assert asyncio.run(actor.run(partial(_path, item_id=item_id))) == old
    assert not (root / "New").exists()


def test_s1_8_2_3_undo_is_audited(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    engine, sessions, _root, settings, items = _setup(
        tmp_path, actor, fixture_library, _TWO
    )

    async def run() -> tuple[str, list[str], UndoResult, UndoResult]:
        try:
            ids: list[str] = []
            async with AuditBatch(sessions) as batch:
                for item_id, _path_, title in items:
                    ids.append(await _tag_write(batch, actor, item_id, title, "New"))
            first = await undo(
                batch.id, sessions=sessions, library=actor, settings=settings
            )
            second = await undo(
                batch.id, sessions=sessions, library=actor, settings=settings
            )
            originals = await _entries(sessions, batch.id)
            inverses = await _entries(sessions, first.batch_id)
            assert all(o.undone_at is not None for o in originals)
            assert len(inverses) == 2
            assert {e.reverts_id for e in inverses} == set(ids)
            assert all(e.state == AuditState.DONE for e in inverses)
            return batch.id, ids, first, second
        finally:
            await engine.dispose()

    batch_id, ids, first, second = asyncio.run(run())
    assert first.undone == ids[::-1]
    assert first.reverts_batch_id == batch_id
    assert first.batch_id != batch_id
    assert (second.undone, second.failed, second.skipped) == ([], [], [])


def test_s1_8_2_4_skip_leaves_entry(
    tmp_path: Path,
    actor: LibraryActor,
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    engine, sessions, _root, settings, items = _setup(
        tmp_path, actor, fixture_library, _TWO
    )

    async def run() -> tuple[list[str], UndoResult]:
        try:
            ids: list[str] = []
            async with AuditBatch(sessions) as batch:
                for item_id, _path_, title in items:
                    ids.append(await _tag_write(batch, actor, item_id, title, "New"))
            result = await undo(
                batch.id,
                sessions=sessions,
                library=actor,
                settings=settings,
                skip={ids[0]},
            )
            inverses = await _entries(sessions, result.batch_id)
            assert ids[0] not in {e.reverts_id for e in inverses}
            first = await _entry(sessions, ids[0])
            assert first.undone_at is None and first.undo_error == "skipped"
            return ids, result
        finally:
            await engine.dispose()

    ids, result = asyncio.run(run())
    assert result.skipped == [ids[0]]
    assert result.undone == [ids[1]]
    first_id, first_path, _ = items[0]
    assert dict(_frames(first_path))["TIT2"] == "New"
    assert asyncio.run(actor.run(partial(_title, item_id=first_id))) == "New"
    second_id, _p, second_title = items[1]
    assert asyncio.run(actor.run(partial(_title, item_id=second_id))) == second_title
