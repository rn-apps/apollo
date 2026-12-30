from fastapi.testclient import TestClient
from rn_forge.web import PROBLEM_MEDIA_TYPE

from apollo_api.app import app

client = TestClient(app, raise_server_exceptions=False)


def test_liveness_passes():
    assert client.get("/livez").json() == {"status": "pass"}


def test_a_missing_path_is_a_problem_response():
    response = client.get("/v1/nope")
    assert response.status_code == 404
    assert response.headers["content-type"].startswith(PROBLEM_MEDIA_TYPE)
