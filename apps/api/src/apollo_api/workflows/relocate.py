"""Relocation: where each selected file would move, why some cannot, and one move."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Sequence
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from typing import Final

from beets.library import Item, Library
from rn_forge.commons import AppLogger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.library_xml import path_key
from apollo_api.apple.models import AppleStat
from apollo_api.apple.music import MusicApp
from apollo_api.index.actor import LibraryActor
from apollo_api.index.fields import FIELD_DESCRIPTORS
from apollo_api.index.mutations import move_item
from apollo_api.platform.errors import MusicAppError
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import Settings
from apollo_api.workflows.audit import AuditBatch
from apollo_api.workflows.plans import (
    PlanItemOut,
    RefusalOut,
    Relocation,
    TargetState,
)

_LOG = AppLogger.get_logger("apollo.relocate")

MAX_PATH_BYTES: Final = 1000
# `disc` only adds a folder, so a track without one is complete.
REQUIRED = [d.name for d in FIELD_DESCRIPTORS if d.affects_path and d.name != "disc"]


@dataclass(frozen=True, slots=True)
class RelocationPlan:
    """The moves, the refusals and the file states the plan token covers."""

    items: list[PlanItemOut]
    refusals: list[RefusalOut]
    states: list[TargetState]


def plan_relocation(lib: Library, items: Sequence[Item], root: Path) -> RelocationPlan:
    """Plan each item's move to beets' destination, on the actor; touch no file."""
    plan = RelocationPlan([], [], [])
    claimed: set[str] = set()
    for item in items:
        item_id = item.id
        assert item_id is not None
        source = Path(str(item.filepath))

        def refuse(code: str, message: str, item_id: int = item_id) -> None:
            plan.refusals.append(RefusalOut(id=item_id, code=code, message=message))

        missing = [name for name in REQUIRED if item.get(name) in (None, "", [])]
        if missing:
            refuse("incomplete-tags", f"Missing {', '.join(missing)}")
            continue
        if not source.is_relative_to(root):
            refuse("outside-library", f"{source} is outside the library.")
            continue
        if not source.is_file():
            refuse("source-missing", f"{source} has no file on disk.")
            continue
        destination = Path(os.fsdecode(item.destination()))
        exists = destination.exists()
        if destination == source or (exists and destination.samefile(source)):
            continue
        if len(str(destination).encode()) > MAX_PATH_BYTES:
            refuse("path-too-long", f"The path {destination} is too long.")
            continue
        if exists:
            refuse("destination-exists", f"{destination} already exists.")
            continue
        # macOS volumes ignore case.
        key = str(destination).casefold()
        if key in claimed:
            refuse(
                "destination-taken",
                f"Another track in this plan moves to {destination}.",
            )
            continue
        ancestor = next(p for p in destination.parents if p.exists())
        locked = next(
            (p for p in (ancestor, source.parent) if not os.access(p, os.W_OK)), None
        )
        if locked is not None:
            refuse("permission-denied", f"{locked} is not writable.")
            continue
        status = source.stat()
        if ancestor.stat().st_dev != status.st_dev:
            refuse("cross-volume", f"{destination} is on another volume than {source}.")
            continue
        claimed.add(key)
        plan.items.append(
            PlanItemOut(
                id=item_id,
                path=str(source),
                before={},
                after={},
                relocation=Relocation.model_validate(
                    {"from": str(source), "to": str(destination)}
                ),
            )
        )
        plan.states.append(
            TargetState(item_id, str(source), status.st_mtime_ns, str(destination))
        )
    return plan


async def apply_move(
    batch: AuditBatch,
    item: PlanItemOut,
    *,
    sessions: async_sessionmaker[AsyncSession],
    library: LibraryActor,
    settings: Settings,
    music: MusicApp,
) -> tuple[str | None, bool | None]:
    """Move one planned file as an audited step, then tell Music.app where it went.

    Return why the move failed, or None, and whether Music.app took the new
    location, or None when it was not asked.
    """
    assert item.relocation is not None
    source = item.relocation.source
    destination = Path(item.relocation.destination)
    persistent_id: str | None = None
    if settings.apple_relocation_verified:
        async with sessions() as session:
            persistent_id = await session.scalar(
                select(AppleStat.persistent_id).where(
                    AppleStat.path == path_key(source)
                )
            )
    updated: bool | None = None
    async with batch.step(
        AuditOp.FILE_MOVE,
        item_id=item.id,
        path_before=source,
        path_after=str(destination),
        tags_after={"music_persistent_id": persistent_id} if persistent_id else None,
    ) as step:
        await library.run(
            partial(
                move_item,
                item_id=item.id,
                destination=destination,
                root=settings.library_root,
            )
        )
        if persistent_id:
            try:
                await asyncio.to_thread(music.set_location, persistent_id, destination)
                updated = True
            except MusicAppError as exc:
                _LOG.warning(
                    "Music.app location not set | track={} | path={} | reason={}",
                    item.id,
                    destination,
                    str(exc),
                )
                updated = False
    return step.error, updated
