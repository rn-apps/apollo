"""S12.2.1: library checks and the health verdict."""

import os
import time
from datetime import datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.media.tools import PROBES

ICLOUD = ("defaults", "read", "com.apple.Music", "iCloudLibraryEnabled")


def _runner(*, missing: tuple[str, ...] = (), icloud: str = "0\n") -> FakeRunner:
    results = {
        argv: CommandResult(0, f"{name} version 1.0") for name, argv in PROBES.items()
    }
    results[ICLOUD] = CommandResult(0, icloud)
    tools = [name for name in PROBES if name not in missing]
    return FakeRunner(results, tools=tools)


def test_s12_2_1_1_checks(configured_env: dict[str, Path]) -> None:
    configured_env["library"].mkdir()
    with TestClient(create_app(runner=_runner())) as client:
        checks = client.get("/v1/status").json()["checks"]
    assert checks["id3v24Enforced"] is True
    assert checks["libraryRootWritable"] is True
    assert checks["icloudSyncLibrary"] is False
    assert datetime.fromisoformat(checks["detectedAt"]).tzinfo is not None


def test_s12_2_1_2_read_only_root(configured_env: dict[str, Path]) -> None:
    if os.geteuid() == 0:
        pytest.skip("root can write a read-only directory")
    library = configured_env["library"]
    library.mkdir()
    library.chmod(0o555)
    try:
        with TestClient(create_app(runner=_runner())) as client:
            body = client.get("/v1/status").json()
    finally:
        library.chmod(0o755)
    assert body["checks"]["libraryRootWritable"] is False
    assert body["health"] == "error"


def test_s12_2_1_3_degraded(configured_env: dict[str, Path]) -> None:
    configured_env["library"].mkdir()
    with TestClient(create_app(runner=_runner(missing=("yt-dlp",)))) as client:
        assert client.get("/v1/status").json()["health"] == "degraded"
    with TestClient(create_app(runner=_runner())) as client:
        assert client.get("/v1/status").json()["health"] == "ok"
    with TestClient(create_app(runner=_runner(icloud="1\n"))) as client:
        body = client.get("/v1/status").json()
    assert body["health"] == "degraded"
    assert body["checks"]["icloudSyncLibrary"] is True


def test_s12_2_1_4_refresh_reprobes(configured_env: dict[str, Path]) -> None:
    configured_env["library"].mkdir()
    with TestClient(create_app(runner=_runner())) as client:
        first = datetime.fromisoformat(
            client.get("/v1/status").json()["checks"]["detectedAt"]
        )
        time.sleep(0.01)
        refreshed = client.post("/v1/status/refresh").json()["checks"]["detectedAt"]
        assert datetime.fromisoformat(refreshed) > first
        again = client.get("/v1/status").json()["checks"]["detectedAt"]
    assert again == refreshed
