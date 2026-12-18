from urllib.parse import parse_qs, urlparse

import pytest

from dola_pool.identity import doubao_open_oauth as oauth


class FakeResponse:
    def __init__(self, payload, status=200):
        self._payload = payload
        self.status_code = status
        self.text = str(payload)

    def json(self):
        return self._payload


def configure(monkeypatch, tmp_path):
    monkeypatch.setenv("DOUBAO_OPEN_CLIENT_ID", "cli_test")
    monkeypatch.setenv("DOUBAO_OPEN_CLIENT_SECRET", "secret_test")
    monkeypatch.setenv("DOUBAO_OPEN_REDIRECT_URI", "infinitecanvas://oauth/doubao-open")
    monkeypatch.setenv("DOUBAO_OPEN_SCOPES", "doubao:userinfo:readonly")
    monkeypatch.setenv("DOUBAO_OPEN_STORE", str(tmp_path / "oauth.json"))
    monkeypatch.setenv("DOUBAO_OPEN_TOKEN_URL", "https://mock.example/token")
    monkeypatch.setenv("DOUBAO_OPEN_USERINFO_URL", "https://mock.example/userinfo")


def test_start_requires_configuration(monkeypatch, tmp_path):
    monkeypatch.delenv("DOUBAO_OPEN_CLIENT_ID", raising=False)
    monkeypatch.delenv("DOUBAO_OPEN_CLIENT_SECRET", raising=False)
    monkeypatch.setenv("DOUBAO_OPEN_STORE", str(tmp_path / "oauth.json"))
    result = oauth.start_oauth()
    assert result["ok"] is False
    assert "DOUBAO_OPEN_CLIENT_ID" in result["missing"]


def test_start_builds_applink_and_pkce(monkeypatch, tmp_path):
    configure(monkeypatch, tmp_path)
    result = oauth.start_oauth()
    assert result["ok"] is True
    assert result["applink"].startswith("doubao://flow/webview?need_login_strict_mode=1&need_login_to_target_page=1&url=")
    assert result["redirect_uri"] == "infinitecanvas://oauth/doubao-open"
    authorize = urlparse(result["authorize_url"])
    assert authorize.netloc == "accounts.doubao.com"
    assert authorize.path == "/open-apis/authen/v1/authorize"
    query = parse_qs(authorize.query)
    assert query["client_id"] == ["cli_test"]
    assert query["response_type"] == ["code"]
    assert query["code_challenge_method"] == ["S256"]
    assert query["state"] == [result["state"]]
    assert query["scope"] == ["doubao:userinfo:readonly"]
    assert query["prompt"] == ["consent"]
    assert len(query["code_challenge"][0]) >= 43


def test_exchange_uses_pkce_and_is_one_time(monkeypatch, tmp_path):
    configure(monkeypatch, tmp_path)
    calls = {"token": [], "userinfo": []}

    def fake_post(url, data=None, headers=None, timeout=None):
        calls["token"].append({"url": url, "data": data, "headers": headers})
        return FakeResponse(
            {
                "code": 0,
                "access_token": "user_access_token",
                "refresh_token": "refresh_token",
                "expires_in": 7200,
                "scope": "doubao:userinfo:readonly",
                "token_type": "Bearer",
            }
        )

    def fake_get(url, headers=None, timeout=None):
        calls["userinfo"].append({"url": url, "headers": headers})
        return FakeResponse({"code": 0, "msg": "success", "data": {"name": "测试用户", "open_id": "ou_test"}})

    monkeypatch.setattr(oauth.requests, "post", fake_post)
    monkeypatch.setattr(oauth.requests, "get", fake_get)
    start = oauth.start_oauth()
    state = start["state"]
    authorize = parse_qs(urlparse(start["authorize_url"]).query)
    challenge = authorize["code_challenge"][0]
    result = oauth.exchange_code("auth-code", state)
    assert result["ok"] is True
    assert result["user"]["name"] == "测试用户"
    token_call = calls["token"][0]
    assert token_call["url"] == "https://mock.example/token"
    assert token_call["data"]["grant_type"] == "authorization_code"
    assert token_call["data"]["client_id"] == "cli_test"
    assert token_call["data"]["client_secret"] == "secret_test"
    assert token_call["data"]["code"] == "auth-code"
    assert token_call["data"]["redirect_uri"] == "infinitecanvas://oauth/doubao-open"
    import base64
    import hashlib

    verifier = token_call["data"]["code_verifier"]
    expected = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    assert expected == challenge
    assert calls["userinfo"][0]["headers"]["Authorization"] == "Bearer user_access_token"
    status = oauth.public_status()
    assert status["logged_in"] is True
    assert status["user"]["open_id"] == "ou_test"
    with pytest.raises(oauth.DoubaoOpenOAuthError):
        oauth.exchange_code("auth-code", state)
