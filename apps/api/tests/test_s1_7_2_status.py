"""S1.7.2: the status payload and readiness."""

from fastapi.testclient import TestClient
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app

KEYS = {
    "version",
    "libraryRoot",
    "tracks",
    "errors",
    "worker",
    "tools",
    "capabilities",
    "checks",
    "health",
}


def test_s1_7_2_1_status_payload() -> None:
    runner = FakeRunner(
        {
            ("ffmpeg", "-version"): CommandResult(0, "ffmpeg version 7.0"),
            ("ffprobe", "-version"): CommandResult(0, "ffprobe version 7.0"),
        },
        tools=["ffmpeg", "ffprobe"],
    )
    with TestClient(create_app(runner=runner)) as client:
        body = client.get("/v1/status").json()
        assert set(body) == KEYS
        assert body["tracks"] == 0
        assert body["errors"] == 0
        assert body["worker"] == {"state": "running", "held": 0}
        assert body["capabilities"]["trim"]["available"] is True
        refreshed = client.post("/v1/status/refresh")
        assert set(refreshed.json()) == KEYS


def test_s1_7_2_2_readyz() -> None:
    client = TestClient(create_app(runner=FakeRunner()))
    assert client.get("/readyz").status_code == 503
    with TestClient(create_app(runner=FakeRunner())) as entered:
        assert entered.get("/readyz").status_code == 200
