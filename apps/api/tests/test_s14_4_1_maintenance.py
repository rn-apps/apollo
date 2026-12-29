"""S14.4.1: the maintenance endpoints."""

import os
from collections.abc import Callable, Sequence
from functools import partial
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons import YamlUtils
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.index.scan import add_item
from tests.conftest import TrackSpec

SIZE_KEYS = [
    "state",
    "inbox",
    "trash",
    "cache",
    "work",
    "logs",
    "backups",
    "beetsDb",
    "apolloDb",
]


def _client() -> TestClient:
    return TestClient(create_app(runner=FakeRunner()))


def test_s14_4_1_1_overview(configured_env: dict[str, Path], tmp_path: Path) -> None:
    state = configured_env["state"]
    outside = tmp_path / "large.bin"
    outside.write_bytes(b"x" * 100_000)
    with _client() as client:
        (state / "trash" / "old.mp3").write_bytes(b"x" * 1234)
        (state / "trash" / "link.mp3").symlink_to(outside)
        older = state / "logs" / "apollo_old.log"
        older.write_text("old\n")
        os.utime(older, (1_000_000, 1_000_000))
        response = client.get("/v1/maintenance")
    assert response.status_code == 200
    body = response.json()
    sizes = {size["key"]: size for size in body["sizes"]}
    assert [size["key"] for size in body["sizes"]] == SIZE_KEYS
    assert sizes["trash"] == {
        "key": "trash",
        "path": str((state / "trash").resolve()),
        "bytes": 1234,
        "files": 1,
    }
    assert sizes["apolloDb"]["files"] == 1
    assert sizes["apolloDb"]["bytes"] > 0
    names = [log["name"] for log in body["logs"]]
    assert names == ["apollo.log", "apollo_old.log"]
    assert body["logs"][1]["bytes"] == 4
    assert body["logs"][1]["modifiedAt"].startswith("1970-01-12")


def test_s14_4_1_2_config(
    configured_env: dict[str, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    read_file = YamlUtils.read_file

    def with_token(*args: Any, **kwargs: Any) -> dict[str, Any]:
        return {**read_file(*args, **kwargs), "api_token": "x1"}

    monkeypatch.setattr(YamlUtils, "read_file", with_token)
    state = configured_env["state"]
    with _client() as client:
        response = client.get("/v1/maintenance/config")
        (state / "config" / "config.yaml").unlink()
        missing = client.get("/v1/maintenance/config")
    assert response.status_code == 200
    body = response.json()
    assert body["path"] == str((state / "config" / "config.yaml").resolve())
    assert body["beets"]["api_token"] == "[redacted]"
    assert body["beets"]["directory"] == str(configured_env["library"].resolve())
    assert body["settings"]["state_dir"] == str(state)
    assert missing.status_code == 404
    assert missing.json()["detail"] == "generated beets configuration not found"


def test_s14_4_1_3_log_tail(configured_env: dict[str, Path]) -> None:
    with _client() as client:
        log = configured_env["state"] / "logs" / "apollo_old.log"
        log.write_bytes(b"one\ntwo\nthree \xff\nfour\n")
        response = client.get("/v1/maintenance/logs/apollo_old.log?lines=2")
        whole = client.get("/v1/maintenance/logs/apollo_old.log")
        too_many = client.get("/v1/maintenance/logs/apollo_old.log?lines=2001")
    assert response.status_code == 200
    assert response.json() == {
        "name": "apollo_old.log",
        "lines": ["three \ufffd", "four"],
        "totalLines": 4,
    }
    assert len(whole.json()["lines"]) == 4
    assert too_many.status_code == 422


def test_s14_4_1_4_log_refused(configured_env: dict[str, Path], tmp_path: Path) -> None:
    outside = tmp_path / "secret.txt"
    outside.write_text("secret\n")
    with _client() as client:
        logs = configured_env["state"] / "logs"
        (logs / "other.log").write_text("other\n")
        (logs / "apollo_link.log").symlink_to(outside)
        assert client.get("/v1/maintenance/logs/apollo.log").status_code == 200
        for name in ("..%2Fdb%2Fapollo.db", "other.log", "apollo_link.log"):
            assert client.get(f"/v1/maintenance/logs/{name}").status_code == 404


def test_s14_4_1_5_rebuild(
    fixture_library: Callable[[Sequence[TrackSpec]], Path],
) -> None:
    library = fixture_library(
        [{"title": "T1", "artist": "A", "album": "B", "genre": "Jazz"}]
    )
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        before = client.get("/v1/status").json()["tracks"]
        app.state.library.submit(
            partial(add_item, path=library / "Jazz" / "A" / "B" / "T1.mp3")
        ).result()
        cached = client.get("/v1/status").json()["tracks"]
        response = client.post("/v1/maintenance/caches/rebuild")
        fresh = client.get("/v1/status").json()["tracks"]
    assert response.status_code == 204
    assert cached == before
    assert fresh == before + 1
