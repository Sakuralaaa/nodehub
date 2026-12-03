import os
import sys
import tempfile
from pathlib import Path

_tmp = tempfile.mkdtemp(prefix="nodehub-test-")
os.environ["NODEHUB_DATA_DIR"] = _tmp
os.environ["NODEHUB_ADMIN_PASSWORD"] = "test-admin-pw"
os.environ["NODEHUB_DISABLE_SCHEDULER"] = "1"
os.environ["NODEHUB_TIMEZONE"] = "Asia/Shanghai"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from nodehub.db import Base, engine  # noqa: E402
from nodehub.main import app  # noqa: E402
from nodehub.security import login_limiter  # noqa: E402


@pytest.fixture()
def client():
    Base.metadata.drop_all(engine)
    login_limiter._fails.clear()
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def admin(client):
    r = client.post("/api/v1/auth/login", json={"username": "admin", "password": "test-admin-pw"})
    assert r.status_code == 200, r.text
    client.headers["x-csrf-token"] = r.json()["csrf"]
    return client


def make_token(admin_client, scope):
    r = admin_client.post("/api/v1/tokens", json={"name": f"t-{scope}", "scope": scope})
    assert r.status_code == 200, r.text
    return r.json()["token"]
