from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


def test_health_membalas_ok():
    balasan = client.get("/health")

    assert balasan.status_code == 200
    assert balasan.json() == {"status": "ok"}