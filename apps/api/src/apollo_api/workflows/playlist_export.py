"""A playlist written as an M3U8 file in the `Playlists` folder beside the library."""

from __future__ import annotations

import asyncio
import hashlib
import re
from collections.abc import Iterable
from pathlib import Path

from beets.library import Item
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from apollo_api.media.trash import put
from apollo_api.platform.models import AuditOp
from apollo_api.platform.settings import Settings, get_settings
from apollo_api.workflows import playlist_rows
from apollo_api.workflows.audit import AuditBatch

_UNSAFE = re.compile(r"[\\/:\x00-\x1f]")


def export_path(settings: Settings, name: str) -> Path:
    """Return where the playlist of that name is written."""
    safe = _UNSAFE.sub("_", name)
    if safe.startswith("."):
        safe = f"_{safe[1:]}"
    library = settings.library_root.expanduser().resolve()
    return library.parent / "Playlists" / f"{safe}.m3u8"


def render(tracks: Iterable[Item]) -> str:
    """Return the M3U8 text listing the tracks in order."""
    lines = ["#EXTM3U"]
    for track in tracks:
        lines.append(
            f"#EXTINF:{int(track.length) or -1},{track.artist} - {track.title}"
        )
        lines.append(str(track.filepath))
    return "\n".join(lines) + "\n"


async def write_export(
    batch: AuditBatch,
    *,
    sessions: async_sessionmaker[AsyncSession],
    path: Path,
    text: str,
    playlist_id: str,
) -> str | None:
    """Write the file as one audited step; return why it failed, if it did."""
    trash = get_settings().trash_path
    data = text.encode()
    async with batch.step(
        AuditOp.EXPORT,
        path_before=str(path),
        path_after=str(path),
        tags_before={"format": "m3u8"},
        tags_after={
            "format": "m3u8",
            "sha256": hashlib.sha256(data).hexdigest(),
            "playlistId": playlist_id,
        },
    ) as step:

        def write() -> None:
            path.parent.mkdir(parents=True, exist_ok=True)
            temporary = path.with_name(f".{batch.id}.tmp")
            try:
                # Written first, so a failed write leaves the old file in place.
                temporary.write_bytes(data)
                if path.exists():
                    kept = put(path, batch.id, root=path.parent, trash=trash)
                    step.updates["backup_path"] = str(kept)
                temporary.replace(path)
            finally:
                temporary.unlink(missing_ok=True)

        await asyncio.to_thread(write)
        await playlist_rows.write_row(
            sessions, playlist_id, {}, {"export_path": str(path)}
        )
    return step.error
