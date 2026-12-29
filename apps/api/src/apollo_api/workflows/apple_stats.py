"""Replace the cached Music.app statistics with an export's (ADR-0017)."""

from __future__ import annotations

import os
from collections.abc import Sequence
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.apple.library_xml import AppleTrackStat, path_key
from apollo_api.apple.models import AppleStat
from apollo_api.index.actor import LibraryActor


async def library_paths(library: LibraryActor) -> set[str]:
    """Return the `path_key` of every file apollo knows."""
    return await library.run(
        lambda lib: {path_key(os.fsdecode(item.filepath)) for item in lib.items()}
    )


async def replace_stats(
    sessions: async_sessionmaker[AsyncSession],
    stats: Sequence[AppleTrackStat],
    *,
    source: Path,
    imported_at: datetime,
) -> None:
    """Replace every cached row with `stats`, read from `source`, in one commit."""
    mtime = source.stat().st_mtime
    async with sessions() as session:
        await session.execute(delete(AppleStat))
        session.add_all(
            AppleStat(
                **asdict(stat),
                source_path=str(source),
                source_mtime=mtime,
                imported_at=imported_at,
            )
            for stat in stats
        )
        await session.commit()
