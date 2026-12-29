"""The acceptance gates of F15.1: read-only checks of a library folder.

Each gate expects the caller to have pointed the settings at the folder, with `gate_env`.
"""

import os
from collections.abc import Callable
from dataclasses import dataclass
from functools import partial
from pathlib import Path

import pytest
from beets.library import Library
from rn_forge.commons import YamlUtils

from apollo_api.index.actor import open_library_actor
from apollo_api.index.scan import scan_paths
from apollo_api.platform.runtime import prepare
from apollo_api.platform.settings import get_settings
from apollo_api.workflows.relocate import plan_relocation

# Refusals that still mean the file is not where its tags say.
_DIFFERENCES = {"destination-exists", "destination-taken"}


@dataclass(frozen=True)
class Fidelity:
    """What the relocation plan says about a library; paths are relative to it."""

    tracks: int
    moves: list[tuple[str, str]]
    accepted: list[tuple[str, str, str]]
    refusals: list[tuple[int, str, str]]


def snapshot_files(root: Path) -> dict[str, tuple[int, int]]:
    """Return the size and `mtime_ns` of every file below `root`."""
    found: dict[str, tuple[int, int]] = {}
    for path in root.rglob("*"):
        if path.is_file():
            status = path.stat()
            found[str(path.relative_to(root))] = (status.st_size, status.st_mtime_ns)
    return found


def read_exceptions(path: Path | None) -> dict[str, str]:
    """Return the accepted paths and their reasons; a missing file accepts none."""
    if path is None or not path.is_file():
        return {}
    data = YamlUtils.read_file(path) or {}
    return {str(e["path"]): str(e["reason"]) for e in data.get("exceptions") or []}


def _on_library[T](fn: Callable[[Library], T]) -> T:
    settings = get_settings()
    prepare(settings)
    actor = open_library_actor(settings)
    try:
        return actor.submit(fn).result()
    finally:
        actor.close()


def _fidelity(lib: Library, root: Path, exceptions: dict[str, str]) -> Fidelity:
    scan_paths(lib, root)
    items = list(lib.items())
    plan = plan_relocation(lib, items, root)
    reasons = {(root / path).resolve(): why for path, why in exceptions.items()}
    differences = [
        (Path(move.relocation.source), Path(move.relocation.destination))
        for move in plan.items
        if move.relocation is not None
    ]
    by_id = {item.id: item for item in items}
    differences += [
        (
            Path(str(by_id[refusal.id].filepath)),
            Path(os.fsdecode(by_id[refusal.id].destination())),
        )
        for refusal in plan.refusals
        if refusal.code in _DIFFERENCES
    ]
    result = Fidelity(
        len(items), [], [], [(r.id, r.code, r.message) for r in plan.refusals]
    )
    for source, destination in sorted(differences):
        current = str(source.relative_to(root))
        target = os.path.relpath(destination, root)
        reason = reasons.get(source.resolve())
        if reason is None:
            result.moves.append((current, target))
        else:
            result.accepted.append((current, target, reason))
    return result


def check_fidelity(library: Path, exceptions: dict[str, str]) -> Fidelity:
    """Index the library and report every track the relocation plan would move."""
    return _on_library(
        partial(_fidelity, root=library.resolve(), exceptions=exceptions)
    )


def write_report(result: Fidelity, path: Path) -> None:
    """Write the result as Markdown."""
    lines = [
        "# Path fidelity",
        "",
        f"- Tracks: {result.tracks}",
        f"- Unaccepted moves: {len(result.moves)}",
        f"- Accepted: {len(result.accepted)}",
        f"- Refused: {len(result.refusals)}",
        "",
        "## Unaccepted moves",
        "",
        *(f"- `{current}` -> `{target}`" for current, target in result.moves),
        "",
        "## Accepted",
        "",
        *(f"- `{c}` -> `{t}`: {why}" for c, t, why in result.accepted),
        "",
        "## Refused",
        "",
        *(f"- track {i}, {code}: {message}" for i, code, message in result.refusals),
    ]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def rescan(library: Path) -> int:
    """Scan twice; return how many tracks the second scan added."""
    root = library.resolve()

    def twice(lib: Library) -> int:
        scan_paths(lib, root)
        return scan_paths(lib, root)

    return _on_library(twice)


def gate_env(monkeypatch: pytest.MonkeyPatch, library: Path, state: Path) -> None:
    """Point the settings at a library and a state folder."""
    monkeypatch.setenv("APOLLO_LIBRARY_ROOT", str(library))
    monkeypatch.setenv("APOLLO_STATE_DIR", str(state))
    get_settings.cache_clear()


def source_library() -> Path | None:
    """Return the folder `APOLLO_GATE_LIBRARY` names, if any."""
    value = os.environ.get("APOLLO_GATE_LIBRARY")
    return Path(value).expanduser().resolve() if value else None


def out_dir(tmp_path: Path) -> Path:
    """Return the report folder, never one inside the source library."""
    value = os.environ.get("APOLLO_GATE_OUT")
    out = Path(value).expanduser().resolve() if value else tmp_path / "out"
    source = source_library()
    if source is not None and out.resolve().is_relative_to(source):
        pytest.fail(f"APOLLO_GATE_OUT={out} is inside the library", pytrace=False)
    out.mkdir(parents=True, exist_ok=True)
    return out
