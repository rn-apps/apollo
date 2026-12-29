"""S11.3.1: `POST /v1/errors/recheck` queues a check of the chosen, stale or all tracks."""

import time
from typing import Any

from fastapi.testclient import TestClient
from rn_forge.commons.testing import FakeRunner

from apollo_api.app import create_app
from tests.test_s11_1_1_checks import Build, _ids, _index, _spec


def _recheck(client: TestClient, body: dict[str, Any]) -> Any:
    response = client.post("/v1/errors/recheck", json=body)
    assert response.status_code == 202, response.text
    job_id = response.json()["jobId"]
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        job = client.get(f"/v1/jobs/{job_id}").json()
        if job["state"] in {"succeeded", "failed"}:
            assert job["state"] == "succeeded", job["error"]
            return job["result"]
        time.sleep(0.05)
    raise AssertionError(f"job {job_id} did not finish")


def test_s11_3_1_1_queues(fixture_library: Build) -> None:
    root = fixture_library([_spec("One"), _spec("Two"), _spec("Three")])
    app = create_app(runner=FakeRunner())
    with TestClient(app) as client:
        _index(app, root)
        ids = _ids(client)
        assert _recheck(client, {"ids": [ids["Two"]]}) == {"checked": 1}
        assert _recheck(client, {}) == {"checked": 3}
        assert _recheck(client, {"staleOnly": True}) == {"checked": 0}
