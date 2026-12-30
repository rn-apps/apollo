"""Stream an audio file, shared by the routes that play one."""

from __future__ import annotations

from pathlib import Path
from typing import Final

from fastapi.responses import FileResponse

AUDIO_TYPES: Final = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".flac": "audio/flac"}


def audio_response(path: Path) -> FileResponse:
    """Answer the file with its audio media type; `Range` is answered with 206."""
    return FileResponse(
        path,
        media_type=AUDIO_TYPES.get(path.suffix.lower(), "application/octet-stream"),
    )
