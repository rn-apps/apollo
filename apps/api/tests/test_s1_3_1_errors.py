"""S1.3.1: every `ApolloError` answers as an RFC 9457 problem."""

from collections.abc import Awaitable, Callable, Iterator
from pathlib import Path

from fastapi.testclient import TestClient
from rn_forge.web import (
    PROBLEM_MEDIA_TYPE,
    DomainConflict,
    NotFound,
    ValidationFailed,
    WireModel,
    unmapped_exceptions,
)

from apollo_api.app import build_registry, create_app
from apollo_api.platform.errors import ApolloError, FileMissingError, WriteFailedError

EXPECTED: dict[str, int] = {
    "file-missing": 409,
    "write-failed": 500,
    "artwork-fetch": 502,
    "artwork-invalid-image": 422,
    "job-failed": 500,
    "icloud-sync-active": 409,
    "invalid-source": 422,
    "inbox-preview-stale": 409,
    "trim-range": 422,
    "trim-result-too-short": 422,
    "capability-unavailable": 409,
    "invalid-query": 422,
    "plan-stale": 409,
    "music-app-failed": 502,
}
KIT: tuple[tuple[type[Exception], int, str], ...] = (
    (NotFound, 404, "not-found"),
    (DomainConflict, 409, "conflict"),
    (ValidationFailed, 422, "validation-error"),
)


class _Refused(FileMissingError):
    """A test-only error that publishes ``reason_code``."""

    wire_fields = ("reason_code",)


def _subclasses(base: type[ApolloError]) -> Iterator[type[ApolloError]]:
    for sub in base.__subclasses__():
        if sub.__module__ == "apollo_api.platform.errors":
            yield sub
        yield from _subclasses(sub)


def _raiser(error: type[ApolloError]) -> Callable[[], Awaitable[None]]:
    async def raise_it() -> None:
        raise error("failed")

    return raise_it


def _kit_raiser(error: type[Exception]) -> Callable[[], Awaitable[None]]:
    async def raise_it() -> None:
        raise error("x")

    return raise_it


def test_s1_3_1_1_every_error_registered() -> None:
    application = create_app()
    subclasses = list(_subclasses(ApolloError))
    for cls in subclasses:
        application.add_api_route(f"/raise/{cls.code}", _raiser(cls))
    application.add_api_route("/raise/base", _raiser(ApolloError))
    for kit, _status, slug in KIT:
        application.add_api_route(f"/kit/{slug}", _kit_raiser(kit))
    assert {cls.code: cls.status_code for cls in subclasses} == EXPECTED
    client = TestClient(application, raise_server_exceptions=False)
    for cls in subclasses:
        response = client.get(f"/raise/{cls.code}")
        body = response.json()
        assert response.status_code == cls.status_code
        assert response.headers["content-type"].startswith(PROBLEM_MEDIA_TYPE)
        assert body["type"] == f"/problems/{cls.code}"
        assert body["status"] == cls.status_code
    base = client.get("/raise/base")
    assert base.status_code == 500
    assert base.json()["type"] == "/problems/internal-error"
    for _kit, status, slug in KIT:
        response = client.get(f"/kit/{slug}")
        assert response.status_code == status
        assert response.headers["content-type"].startswith(PROBLEM_MEDIA_TYPE)
        assert response.json()["type"] == f"/problems/{slug}"


def test_s1_3_1_2_extensions() -> None:
    application = create_app()

    async def refused() -> None:
        raise _Refused("track {} missing", 7, reason_code="gone", path="/a")

    async def missing() -> None:
        raise FileMissingError("track {} missing", 7, track_id=7)

    async def full() -> None:
        raise WriteFailedError("disk full", path="/a")

    application.add_api_route("/refused", refused)
    application.add_api_route("/missing", missing)
    application.add_api_route("/full", full)
    client = TestClient(application, raise_server_exceptions=False)
    response = client.get("/refused")
    body = response.json()
    assert response.status_code == 409
    assert body["type"] == "/problems/file-missing"
    assert body["detail"] == "track 7 missing"
    assert body["reasonCode"] == "gone"
    assert "path" not in body
    assert "code" not in body
    response = client.get("/missing")
    assert response.status_code == 409
    assert "trackId" not in response.json()
    response = client.get("/full")
    assert response.status_code == 500
    assert "path" not in response.json()


def test_s1_3_1_3_validation_422() -> None:
    application = create_app()

    class Payload(WireModel):
        display_name: str

    @application.post("/validate")
    async def validate(body: Payload) -> None:
        return None

    response = TestClient(application, raise_server_exceptions=False).post(
        "/validate", json={}
    )
    body = response.json()
    assert response.status_code == 422
    assert response.headers["content-type"].startswith(PROBLEM_MEDIA_TYPE)
    assert body["type"] == "/problems/validation-error"
    assert body["errors"] == [
        {"pointer": "/displayName", "detail": "This field is required."}
    ]


def test_s1_3_1_4_unhandled_500(configured_env: dict[str, Path]) -> None:
    application = create_app()

    async def boom() -> None:
        raise RuntimeError("secret internals")

    application.add_api_route("/boom", boom)
    with TestClient(application, raise_server_exceptions=False) as client:
        response = client.get("/boom")
    body = response.json()
    assert response.status_code == 500
    assert body["type"] == "/problems/internal-error"
    assert body["detail"] == "An unexpected error occurred."
    assert "secret internals" not in response.text
    logs = (configured_env["state"] / "logs").glob("apollo*")
    text = "".join(path.read_text() for path in logs)
    assert "RuntimeError: secret internals" in text


def test_s1_3_1_5_table_total() -> None:
    assert unmapped_exceptions(build_registry(), ApolloError) == []
