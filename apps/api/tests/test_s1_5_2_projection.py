"""S1.5.2: pure track projection."""

from __future__ import annotations

import builtins
import os
import pathlib
import subprocess

import pytest
from beets.library import Item

from apollo_api.index.dto import PROJECTION_ATTRS, track_out


def _boom(*_args: object, **_kwargs: object) -> None:
    raise AssertionError("syscall")


def test_s1_5_2_1_projection_no_syscalls(monkeypatch: pytest.MonkeyPatch) -> None:
    """Building a track touches neither the filesystem nor subprocesses."""
    item = Item(
        id=1,
        path=b"/music/a.flac",
        title="T",
        artist="A",
        album="Al",
        genres=["Jazz", "Blues"],
        length=12.5,
        format="FLAC",
    )
    item["apollo_has_art"] = True
    item["apollo_filesize"] = 1234
    item["apollo_file_missing"] = True
    assert set(PROJECTION_ATTRS) == {
        "apollo_has_art",
        "apollo_filesize",
        "apollo_file_missing",
    }
    with monkeypatch.context() as patched:
        for target, name in (
            (os, "stat"),
            (os, "lstat"),
            (builtins, "open"),
            (pathlib.Path, "stat"),
            (pathlib.Path, "exists"),
            (pathlib.Path, "open"),
            (subprocess, "Popen"),
        ):
            patched.setattr(target, name, _boom)
        track = track_out(item)
    assert track.filesize == 1234
    assert track.file_missing is True
    assert track.has_artwork is True


def test_s1_5_2_2_plural_fields() -> None:
    """The five plural fields serialise as ordered lists; no artwork or tags."""
    values = {
        name: [f"{name}1", f"{name}2"]
        for name in ("genres", "composers", "lyricists", "arrangers", "remixers")
    }
    item = Item(id=1, path=b"/music/a.flac", **values)
    dumped = track_out(item).model_dump(mode="json", by_alias=True)
    for name, expected in values.items():
        assert dumped[name] == expected
    assert "hasArtwork" in dumped
    assert "artwork" not in dumped
    assert "rawTags" not in dumped


@pytest.mark.parametrize(
    ("attr", "expected"), [(None, None), (False, False), (True, True)]
)
def test_s1_5_2_3_has_artwork_tristate(
    attr: bool | None, expected: bool | None
) -> None:
    """``hasArtwork`` is None until a scan sets it."""
    item = Item(id=1, path=b"/music/a.flac")
    if attr is not None:
        item["apollo_has_art"] = attr
    assert (
        track_out(item).model_dump(mode="json", by_alias=True)["hasArtwork"] is expected
    )
