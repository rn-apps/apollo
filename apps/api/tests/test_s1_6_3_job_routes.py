"""S1.6.3: the job routes."""

import time
from typing import Any

import pytest
from fastapi.testclient import TestClient

from apollo_api.app import create_app
from apollo_api.jobs.worker import JOB_SPECS, JobSpec, JobType


async def _handler(ctx: Any) -> dict[str, int]:
    await ctx.log("info", "hello")
    return {"n": 1}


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


def test_s1_6_3_1_submit_and_get(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(JOB_SPECS, JobType.CHECK, JobSpec(_handler, False))
    with TestClient(create_app()) as client:
        response = client.post("/v1/jobs", json={"type": "check", "payload": {"a": 1}})
        assert response.status_code == 202
        job_id = response.json()["jobId"]
        body = _wait_state(client, job_id, {"succeeded"})
        assert body["type"] == "check"
        assert body["result"] == {"n": 1}
        assert "progress" in body
        assert "createdAt" in body
        assert any(
            entry["level"] == "info" and entry["message"] == "hello"
            for entry in body["log"]
        )
        for bad in ({"type": "nope"}, {"type": "trim"}):
            rejected = client.post("/v1/jobs", json=bad)
            assert rejected.status_code == 422
            assert rejected.json()["type"] == "/problems/validation-error"
        missing = client.get("/v1/jobs/unknown")
        assert missing.status_code == 404
        assert missing.json()["type"] == "/problems/not-found"


def test_s1_6_3_2_worker_state() -> None:
    with TestClient(create_app()) as client:
        assert client.get("/v1/jobs/worker").json() == {"state": "running", "held": 0}
        assert client.post("/v1/jobs/worker/pause").json()["state"] == "paused"
        assert client.get("/v1/jobs/worker").json()["state"] == "paused"
        assert client.post("/v1/jobs/worker/resume").json()["state"] == "running"


def test_s1_6_3_3_list_pages(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(JOB_SPECS, JobType.CHECK, JobSpec(_handler, False))
    with TestClient(create_app()) as client:
        client.post("/v1/jobs/worker/pause")
        ids = []
        for _ in range(3):
            ids.append(client.post("/v1/jobs", json={"type": "check"}).json()["jobId"])
            time.sleep(0.01)
        first = client.get("/v1/jobs", params={"pageSize": 2}).json()
        assert [item["id"] for item in first["items"]] == [ids[2], ids[1]]
        assert first["nextPageToken"]
        second = client.get(
            "/v1/jobs",
            params={"pageSize": 2, "pageToken": first["nextPageToken"]},
        ).json()
        assert [item["id"] for item in second["items"]] == [ids[0]]
        assert second["nextPageToken"] is None
