"""S15.1.1: the read-only gates report differences and leave the library alone."""

import os
import shutil
from collections.abc import Callable, Sequence
from pathlib import Path

import pytest

from tests import gates
from tests.conftest import TrackSpec

Fixture = Callable[[Sequence[TrackSpec]], Path]


def _spec(title: str, album: str) -> TrackSpec:
    return {"title": title, "artist": "A", "album": album, "genre": "Rock"}


def _misplace(root: Path, title: str, album: str) -> str:
    """Move a fixture file to another album folder; return its new relative path."""
    moved = Path("Rock/A") / album / f"{title}.mp3"
    (root / moved).parent.mkdir(parents=True, exist_ok=True)
    (root / "Rock/A/X" / f"{title}.mp3").rename(root / moved)
    return str(moved)


def test_s15_1_1_1_fidelity(
    fixture_library: Fixture, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = fixture_library([_spec("Lost", "X"), _spec("Placed", "X")])
    current = _misplace(root, "Lost", "Wrong")
    gates.gate_env(monkeypatch, root, tmp_path / "state")
    before = gates.snapshot_files(root)

    result = gates.check_fidelity(root, {})
    assert result.tracks == 2
    assert result.moves == [(current, "Rock/A/X/Lost.mp3")]
    assert result.accepted == []

    for path in (current, str(root.resolve() / current)):
        accepted = gates.check_fidelity(root, {path: "kept on purpose"})
        assert accepted.moves == []
        assert accepted.accepted == [(current, "Rock/A/X/Lost.mp3", "kept on purpose")]
    assert gates.snapshot_files(root) == before


def test_s15_1_1_2_report(
    fixture_library: Fixture, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = fixture_library(
        [_spec("Lost", "X"), _spec("Known", "X"), _spec("Twice", "X")]
    )
    lost = _misplace(root, "Lost", "Wrong")
    known = _misplace(root, "Known", "Wrong")
    copy = Path("Rock/A/Wrong/Twice.mp3")
    shutil.copy(root / "Rock/A/X/Twice.mp3", root / copy)
    exceptions = tmp_path / "path_exceptions.yaml"
    assert gates.read_exceptions(exceptions) == {}
    exceptions.write_text(f"exceptions:\n  - path: {known}\n    reason: a reason\n")
    gates.gate_env(monkeypatch, root, tmp_path / "state")

    result = gates.check_fidelity(root, gates.read_exceptions(exceptions))
    # A taken destination is a difference as well as a refusal.
    assert [move[0] for move in result.moves] == [lost, str(copy)]
    assert [code for _, code, _ in result.refusals] == ["destination-exists"]

    report = tmp_path / "path-fidelity.md"
    gates.write_report(result, report)
    text = report.read_text()
    for line in ("Tracks: 4", "Unaccepted moves: 2", "Accepted: 1", "Refused: 1"):
        assert line in text
    for heading in ("## Unaccepted moves", "## Accepted", "## Refused"):
        assert heading in text
    assert f"`{lost}` -> `Rock/A/X/Lost.mp3`" in text
    assert f"`{known}` -> `Rock/A/X/Known.mp3`: a reason" in text
    assert "destination-exists" in text


def test_s15_1_1_3_rescan(
    fixture_library: Fixture, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = fixture_library([_spec("One", "X"), _spec("Two", "X")])
    gates.gate_env(monkeypatch, root, tmp_path / "state")
    before = gates.snapshot_files(root)
    assert gates.rescan(root) == 0
    assert gates.snapshot_files(root) == before
    os.utime(root / "Rock/A/X/One.mp3", ns=(0, 0))
    assert gates.snapshot_files(root) != before
