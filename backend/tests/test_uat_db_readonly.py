# Read-only smoke tests against UAT MongoDB via public URL (GET only, no writes)
import os
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    with open("/app/frontend/.env") as f:
        for line in f:
            if line.startswith("REACT_APP_BACKEND_URL="):
                BASE_URL = line.split("=", 1)[1].strip().rstrip("/")


@pytest.fixture(scope="module")
def s():
    return requests.Session()


# Root
def test_root(s):
    r = s.get(f"{BASE_URL}/api/", timeout=15)
    assert r.status_code == 200
    assert r.json() == {"message": "Customer App API"}


# Health / Mongo ping
def test_healthz_mongo_up(s):
    r = s.get(f"{BASE_URL}/api/healthz", timeout=15)
    assert r.status_code == 200, r.text
    assert r.json() == {"ok": True, "mongo": "up"}


# Status list (read)
def test_status_list(s):
    r = s.get(f"{BASE_URL}/api/status", timeout=15)
    assert r.status_code == 200, r.text
    assert isinstance(r.json(), list)


# Config for an existing UAT restaurant (stored doc)
@pytest.mark.parametrize("rid", ["364", "618", "698"])
def test_config_existing(s, rid):
    r = s.get(f"{BASE_URL}/api/config/{rid}", timeout=15)
    assert r.status_code == 200, r.text
    d = r.json()
    assert str(d.get("restaurant_id")) == rid
    assert "_id" not in d


# Config default path for non-existent restaurant
def test_config_default(s):
    r = s.get(f"{BASE_URL}/api/config/TEST_nonexistent_999999", timeout=15)
    assert r.status_code == 200
    d = r.json()
    assert d["restaurant_id"] == "TEST_nonexistent_999999"
    assert d["showLogo"] is True


# Dietary tags
def test_dietary_available(s):
    r = s.get(f"{BASE_URL}/api/dietary-tags/available", timeout=15)
    assert r.status_code == 200
    assert isinstance(r.json()["tags"], list)


def test_dietary_restaurant(s):
    r = s.get(f"{BASE_URL}/api/dietary-tags/364", timeout=15)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["restaurant_id"] == "364"
    assert isinstance(d["mappings"], dict)


# Auth guarded endpoint rejects without token (no 5xx)
def test_auth_me_unauth(s):
    r = s.get(f"{BASE_URL}/api/auth/me", timeout=15)
    assert r.status_code in (401, 403, 422), r.status_code


# Docs endpoints
@pytest.mark.parametrize("doc", ["prd", "changelog"])
def test_docs(s, doc):
    r = s.get(f"{BASE_URL}/api/docs/{doc}", timeout=15)
    assert r.status_code < 500, r.status_code
