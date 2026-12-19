"""S1.6.2: cancel and held leftovers over the routes."""

import asyncio
import time
from typing import Any

import pytest
from fastapi.testclient import TestClient

from apollo_api.app import create_app
from apollo_api.jobs.worker import JOB_SPECS, JobSpec, JobType


def _wait_state(
    client: TestClient, job_id: str, states: set[str], timeout: float = 5.0
) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        body: dict[str, Any] = client.get(f"/v1/jobs/{job_id}").json()
        if body["state"] in states:
            return body
        time.sleep(0.05)
    pytest.fail(f"job {job_id} did not reach {states} within {timeout}s")


def test_s1_6_2_1_cancel_route(monkeypatch: pytest.MonkeyPatch) -> None:
    async def forever(ctx: Any) -> None:
        while True:
            await ctx.checkpoint()
            await asyncio.sleep(0.02)

    monkeypatch.setitem(JOB_SPECS, JobType.CHECK, JobSpec(forever, False))
    with TestClient(create_app()) as client:
        job_id = client.post("/v1/jobs", json={"type": "check"}).json()["jobId"]
        _wait_state(client, job_id, {"running"})
        assert client.post(f"/v1/jobs/{job_id}/cancel").status_code == 202
        _wait_state(client, job_id, {"cancelled"})
        again = client.post(f"/v1/jobs/{job_id}/cancel")
        assert again.status_code == 409
        assert again.json()["type"] == "/problems/conflict"
        assert client.post("/v1/jobs/unknown/cancel").status_code == 404


def test_s1_6_2_2_leftovers_held(monkeypatch: pytest.MonkeyPatch) -> None:
    async def handler(ctx: Any) -> None:
        return None

    monkeypatch.setitem(JOB_SPECS, JobType.CHECK, JobSpec(handler, False))
    with TestClient(create_app()) as client:
        client.post("/v1/jobs/worker/pause")
        job_id = client.post("/v1/jobs", json={"type": "check"}).json()["jobId"]
        assert client.get(f"/v1/jobs/{job_id}").json()["state"] == "pending"
    with TestClient(create_app()) as client:
        assert client.get("/v1/jobs/worker").json() == {"state": "held", "held": 1}
        time.sleep(0.5)
        assert client.get(f"/v1/jobs/{job_id}").json()["state"] == "pending"
        resumed = client.post("/v1/jobs/worker/resume").json()
        assert resumed["state"] == "running"
        assert resumed["held"] == 0
        _wait_state(client, job_id, {"succeeded"})
