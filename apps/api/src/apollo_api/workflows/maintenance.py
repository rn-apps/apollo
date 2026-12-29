"""What the maintenance page reads: sizes, log files and effective configuration (F14.4)."""

from __future__ import annotations

import os
import stat
from collections import deque
from pathlib import Path
from typing import Any

from rn_forge.commons import YamlUtils
from rn_forge.commons.logging.redaction import redact

from apollo_api.platform.settings import Settings


def tree_size(path: Path) -> tuple[int, int]:
    """Return the bytes and the number of files under `path`, following no symlink."""
    if path.is_file():
        files = [path]
    else:
        files = [
            Path(root) / name
            for root, _, names in os.walk(path, followlinks=False)
            for name in names
        ]
    total = count = 0
    for file in files:
        try:
            info = file.lstat()
        except OSError:
            continue
        if stat.S_ISLNK(info.st_mode):
            continue
        total += info.st_size
        count += 1
    return total, count


def log_files(logs: Path) -> list[Path]:
    """Return apollo's log files, newest first."""
    found = [
        path
        for path in logs.glob("apollo*")
        if path.is_file() and not path.is_symlink()
    ]
    return sorted(found, key=lambda path: path.stat().st_mtime, reverse=True)


def tail(path: Path, lines: int) -> tuple[list[str], int]:
    """Return the last `lines` lines of `path` and its total number of lines."""
    kept: deque[str] = deque(maxlen=lines)
    total = 0
    with path.open(encoding="utf-8", errors="replace") as handle:
        for line in handle:
            kept.append(line.removesuffix("\n"))
            total += 1
    return list(kept), total


def effective_config(settings: Settings) -> tuple[dict[str, Any], dict[str, Any]]:
    """Return the generated beets configuration and the settings, secrets redacted."""
    beets = YamlUtils.read_file(settings.config_path)
    return redact(beets), redact(settings.model_dump(mode="json"))
