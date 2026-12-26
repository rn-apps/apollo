"""Answer a file's artwork, shared by the routes that show it."""

from __future__ import annotations

import asyncio
import hashlib
from pathlib import Path

from fastapi import Request, Response

from apollo_api.media.artwork import ArtworkSize, load_artwork
from apollo_api.platform.settings import get_settings


def _matches(header: str, etag: str) -> bool:
    """Whether an `If-None-Match` header is `*` or lists the tag."""
    tags = [tag.strip().removeprefix("W/") for tag in header.split(",")]
    return "*" in tags or etag in tags


async def artwork_response(
    request: Request, path: Path, size: ArtworkSize | None
) -> Response | None:
    """Answer the file's picture or a 304; `None` means it has no artwork."""
    artwork = await asyncio.to_thread(
        load_artwork,
        path,
        size,
        cache=get_settings().cache_path / "art",
        runner=request.app.state.runner,
    )
    if artwork is None:
        return None
    etag = f'"{hashlib.sha1(artwork.data, usedforsecurity=False).hexdigest()}"'
    headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
    if _matches(request.headers.get("if-none-match", ""), etag):
        return Response(status_code=304, headers=headers)
    return Response(artwork.data, media_type=artwork.media_type, headers=headers)
