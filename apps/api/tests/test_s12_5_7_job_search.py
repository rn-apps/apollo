"""S12.5.7: `GET /v1/jobs` takes `q`, with the job terms."""

import time
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from rn_forge.sqlalchemy.jobs import Job, JobState

from apollo_api.app import create_app


def _at(day: int, hour: int = 0, minute: int = 0) -> datetime:
    return datetime(2026, 12, day, hour, minute, tzinfo=UTC)


async def _add(sessions: Any, jobs: list[Job]) -> None:
    async with sessions() as session, session.begin():
        session.add_all(jobs)


def _job(
    name: str,
    type_: str,
    state: JobState,
    created: datetime,
    *,
    error: str | None = None,
    started: datetime | None = None,
) -> Job:
    return Job(
        id=name,
        type=type_,
        state=state,
        payload={},
        error=error,
        created_at=created,
        started_at=started,
    )


def _seed(client: TestClient, jobs: list[Job]) -> None:
    sessions = client.app.state.sessions  # type: ignore[attr-defined]
    client.portal.call(_add, sessions, jobs)  # type: ignore[union-attr]


def _ids(client: TestClient, q: str) -> list[str]:
    response = client.get("/v1/jobs", params={"q": q})
    assert response.status_code == 200, response.text
    return [item["id"] for item in response.json()["items"]]


@pytest.fixture
def auckland(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("TZ", "Pacific/Auckland")
    time.tzset()
    yield
    monkeypatch.undo()
    time.tzset()


@pytest.mark.usefixtures("auckland")
def test_s12_5_7_1_terms() -> None:
    with TestClient(create_app()) as client:
        _seed(
            client,
            [
                _job("scan", "scan", JobState.SUCCEEDED, _at(1, 1), started=_at(3, 1)),
                _job(
                    "full",
                    "relocate",
                    JobState.FAILED,
                    _at(1, 23, 30),
                    error="No space left on device",
                    started=_at(5, 1),
                ),
                _job(
                    "colon",
                    "check",
                    JobState.FAILED,
                    _at(10, 1),
                    error="foo:bar 100% broke",
                ),
                _job("late", "scan", JobState.CANCELLED, _at(20, 1)),
            ],
        )
        everything = ["late", "colon", "full", "scan"]
        assert _ids(client, "") == everything
        assert _ids(client, "type:scan") == ["late", "scan"]
        assert _ids(client, "status:failed") == ["colon", "full"]
        assert _ids(client, "error:'no space'") == ["full"]
        assert _ids(client, "error:%") == ["colon"]
        # 23:30 UTC on the 1st is the 2nd in Auckland.
        assert _ids(client, "queued:2026-12-02") == ["full"]
        assert _ids(client, "queued:2026-12-01") == ["scan"]
        assert _ids(client, "queued:2026-12-01..2026-12-10") == [
            "colon",
            "full",
            "scan",
        ]
        assert _ids(client, "queued:2026-12-10..") == ["late", "colon"]
        assert _ids(client, "queued:..2026-12-02") == ["full", "scan"]
        assert _ids(client, "queued:2026-12-10..2026-12-01") == []
        assert _ids(client, "started:2026-12-03") == ["scan"]
        assert _ids(client, "status:failed type:check") == ["colon"]
        assert _ids(client, "foo:bar") == ["colon"]
        assert _ids(client, "SPACE") == ["full"]
        assert _ids(client, "sca") == ["late", "scan"]


def test_s12_5_7_2_pages() -> None:
    with TestClient(create_app()) as client:
        _seed(
            client,
            [
                _job(
                    f"j{n}",
                    "scan" if n % 2 == 0 else "check",
                    JobState.SUCCEEDED,
                    _at(n + 1),
                )
                for n in range(10)
            ],
        )
        seen: list[str] = []
        params: dict[str, Any] = {"q": "type:scan", "pageSize": 2}
        first_token = None
        while True:
            body = client.get("/v1/jobs", params=params).json()
            seen += [item["id"] for item in body["items"]]
            if body["nextPageToken"] is None:
                break
            first_token = first_token or body["nextPageToken"]
            params["pageToken"] = body["nextPageToken"]
        assert seen == ["j8", "j6", "j4", "j2", "j0"]

        for other in ({"q": "type:check"}, {}):
            response = client.get(
                "/v1/jobs", params={**other, "pageToken": first_token}
            )
            assert response.status_code == 400, response.text

        plain = client.get("/v1/jobs", params={"pageSize": 2}).json()["nextPageToken"]
        response = client.get("/v1/jobs", params={"q": "type:scan", "pageToken": plain})
        assert response.status_code == 400, response.text


def test_s12_5_7_3_bad_input() -> None:
    with TestClient(create_app()) as client:
        for q in (
            "type:nope",
            "status:nope",
            "queued:2026-13-01",
            "queued:..",
            "error:",
            "error:'open",
        ):
            response = client.get("/v1/jobs", params={"q": q})
            assert response.status_code == 422, q
            body = response.json()
            assert body["type"] == "/problems/invalid-query"
            assert q in body["detail"]
