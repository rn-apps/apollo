"""A file's embedded picture and its cached thumbnails (blocking)."""

from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass
from enum import IntEnum
from http.client import HTTPException
from pathlib import Path
from typing import Any, Final
from urllib.request import urlopen
from uuid import uuid4

import mediafile
from rn_forge.commons import AppLogger
from rn_forge.commons.fs.paths import PathUtils
from rn_forge.commons.runtime.commands import CommandRunner

from apollo_api.platform.errors import ArtworkFetchError, ArtworkInvalidImageError

_LOG: Final = AppLogger.get_logger("apollo.artwork")

MAX_ARTWORK_BYTES: Final = 10 * 1024 * 1024
_JPEG_MAGIC: Final = b"\xff\xd8\xff"
_PNG_MAGIC: Final = b"\x89PNG\r\n\x1a\n"


class ArtworkSize(IntEnum):
    """The square, in pixels, a thumbnail fits in."""

    SMALL = 64
    MEDIUM = 256
    LARGE = 512


@dataclass(frozen=True)
class Artwork:
    """A picture's bytes and media type."""

    data: bytes
    media_type: str


def read_artwork(path: Path) -> Artwork | None:
    """Return the first embedded picture, or `None` if there is none to read."""
    try:
        # `images` is a descriptor that mediafile leaves untyped.
        media: Any = mediafile.MediaFile(str(path))
        images = media.images
    except mediafile.UnreadableFileError:
        return None
    if not images:
        return None
    image = images[0]
    return Artwork(bytes(image.data), image.mime_type or "application/octet-stream")


def load_artwork(
    path: Path, size: ArtworkSize | None, *, cache: Path, runner: CommandRunner
) -> Artwork | None:
    """Return the embedded picture, or its thumbnail when a size is asked for.

    The original is returned, and nothing cached, when ffmpeg cannot make the
    thumbnail.
    """
    original = read_artwork(path)
    if original is None or size is None:
        return original
    ext, media_type = (
        (".png", "image/png")
        if original.media_type == "image/png"
        else (".jpg", "image/jpeg")
    )
    digest = hashlib.sha1(original.data, usedforsecurity=False).hexdigest()
    cached = cache / f"{digest}-{size}{ext}"
    if not cached.is_file():
        cache.mkdir(parents=True, exist_ok=True)
        source = cache / f".{uuid4().hex}{ext}"
        output = cache / f".{uuid4().hex}{ext}"
        # Fit the square and never enlarge.
        fit = (
            f"scale='min({size},iw)':'min({size},ih)'"
            ":force_original_aspect_ratio=decrease"
        )
        try:
            source.write_bytes(original.data)
            result = runner.run(
                (
                    "ffmpeg",
                    "-nostdin",
                    "-v",
                    "error",
                    "-y",
                    "-i",
                    str(source),
                    "-vf",
                    fit,
                    "-frames:v",
                    "1",
                    str(output),
                )
            )
            if not result.ok or not output.is_file():
                _LOG.warning(
                    "thumbnail failed | exit={} | size={}", result.returncode, size
                )
                return original
            os.replace(output, cached)
        finally:
            source.unlink(missing_ok=True)
            output.unlink(missing_ok=True)
    return Artwork(cached.read_bytes(), media_type)


def detect_image(data: bytes) -> str:
    """Return the media type of a JPEG or PNG within the size cap, else raise."""
    if len(data) > MAX_ARTWORK_BYTES:
        raise ArtworkInvalidImageError("Artwork must be at most 10 MB")
    if data.startswith(_JPEG_MAGIC):
        return "image/jpeg"
    if data.startswith(_PNG_MAGIC):
        return "image/png"
    raise ArtworkInvalidImageError("Artwork bytes do not match JPEG or PNG")


def describe_artwork(data: bytes | None) -> str | None:
    """Summarise a picture as `JPEG · 45 KB · 1a2b3c4d`; `None` for no picture."""
    if data is None:
        return None
    if data.startswith(_PNG_MAGIC):
        kind = "PNG"
    elif data.startswith(_JPEG_MAGIC):
        kind = "JPEG"
    else:
        kind = "Image"
    digest = hashlib.sha1(data, usedforsecurity=False).hexdigest()[:8]
    return f"{kind} · {max(1, round(len(data) / 1024))} KB · {digest}"


def fetch_artwork(url: str) -> bytes:
    """Download a picture over HTTP, reading at most one byte past the cap."""
    if not url.startswith(("http://", "https://")):
        raise ArtworkFetchError("Artwork URL must use http or https")
    try:
        with urlopen(url, timeout=30) as response:
            data: bytes = response.read(MAX_ARTWORK_BYTES + 1)
    except (OSError, ValueError, HTTPException) as exc:
        raise ArtworkFetchError("Could not fetch artwork URL") from exc
    return data


def write_artwork(path: Path, data: bytes | None) -> None:
    """Replace the file's embedded pictures, or remove them, atomically."""
    with PathUtils.atomic_replace(path) as tmp:
        # `images` is a descriptor that mediafile leaves untyped.
        media: Any = mediafile.MediaFile(str(tmp))
        media.images = [] if data is None else [mediafile.Image(data)]
        media.save()
