"""The `.info.json` sidecar kept beside a downloaded file."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any, cast

from rn_forge.commons.fs.documents import JsonUtils


def sidecar_path(audio: Path) -> Path:
    """Return where the sidecar of `audio` is."""
    return audio.with_suffix(".info.json")


def read_sidecar(audio: Path) -> dict[str, Any]:
    """Return the sidecar's object, or `{}` when there is none that can be read."""
    try:
        data: object = JsonUtils.load(sidecar_path(audio).read_text(encoding="utf-8"))
    except OSError, ValueError:
        return {}
    return cast(dict[str, Any], data) if isinstance(data, dict) else {}


def write_sidecar(audio: Path, data: Mapping[str, Any]) -> None:
    """Write `data` as the sidecar of `audio`."""
    sidecar_path(audio).write_text(
        JsonUtils.serialize(dict(data), ensure_ascii=False), encoding="utf-8"
    )
