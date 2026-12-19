"""S1.7.1: tool probe, capabilities and the capability guard."""

from typing import Any

from fastapi import Depends
from fastapi.testclient import TestClient
from rn_forge.commons.runtime.commands import CommandResult
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from apollo_api.media.tools import probe_tools
from apollo_api.routes.status import require_capability
from apollo_api.validation.models import TrackCheck

ICLOUD = ("defaults", "read", "com.apple.Music", "iCloudLibraryEnabled")


def test_s1_7_1_1_missing_tool_reason() -> None:
    runner = FakeRunner(
        {("ffprobe", "-version"): CommandResult(0, "ffprobe version 7.0")},
        tools=["ffprobe"],
    )
    report = probe_tools(runner)
    for name in ("trim", "replace"):
        assert not report.capabilities[name].available
        assert "ffmpeg" in (report.capabilities[name].reason or "")
    assert report.tools["ffprobe"].version == "7.0"
    assert not report.tools["ffmpeg"].available


def test_s1_7_1_2_icloud_blocks_mutation() -> None:
    on = probe_tools(FakeRunner({ICLOUD: CommandResult(0, "1\n")}))
    assert on.icloud_sync is True
    for name in ("library_mutation", "artwork_url"):
        assert not on.capabilities[name].available
        assert on.capabilities[name].reason == "iCloud Sync Library is active"
    for runner in (FakeRunner({ICLOUD: CommandResult(0, "0\n")}), FakeRunner()):
        report = probe_tools(runner)
        assert report.capabilities["library_mutation"].available
        assert report.capabilities["artwork_url"].available


def test_s1_7_1_3_capability_guard() -> None:
    app = create_app(runner=FakeRunner())
    app.add_api_route(
        "/guarded",
        lambda: {"ok": True},
        dependencies=[Depends(require_capability("trim"))],
    )
    with TestClient(app) as client:
        response = client.get("/guarded")
        assert response.status_code == 409
        assert response.json()["type"] == "/problems/capability-unavailable"


def test_s1_7_2_3_error_count() -> None:
    app = create_app(runner=FakeRunner())

    async def insert() -> None:
        async with app.state.sessions() as db:
            db.add_all(
                [
                    TrackCheck(
                        item_id=1, path="a", failed_checks=[], quality_error=None
                    ),
                    TrackCheck(item_id=2, path="b", failed_checks=["tags"]),
                ]
            )
            await db.commit()

    with TestClient(app) as client:
        client.portal.call(insert)  # type: ignore[union-attr]
        body: dict[str, Any] = client.get("/v1/status").json()
        assert body["errors"] == 1
