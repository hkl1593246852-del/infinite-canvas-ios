"""豆包开放平台 Applink OAuth（移动端原生授权登录）。

官方流程：
1. 拼接 https://accounts.doubao.com/open-apis/authen/v1/authorize（PKCE + state）
2. 用 Applink doubao://flow/webview?... 交给豆包客户端；未登录时客户端先拉起原生登录
3. 回调拿到 code，服务端在 https://accounts.doubao.com/oauth/v3/token 换取 user_access_token

本模块只处理 Open Platform user_access_token。豆包网页号池使用的 sessionid 属于另一套会话。
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import threading
import time
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode

import requests


DEFAULT_AUTH_URL = "https://accounts.doubao.com/open-apis/authen/v1/authorize"
DEFAULT_TOKEN_URL = "https://accounts.doubao.com/oauth/v3/token"
DEFAULT_USERINFO_URL = "https://accounts.doubao.com/open-apis/authen/v1/user_info"
DEFAULT_APPLINK_PREFIX = "doubao://flow/webview?need_login_strict_mode=1&need_login_to_target_page=1&url="
DEFAULT_REDIRECT_URI = "infinitecanvas://oauth/doubao-open"
DEFAULT_SCOPES = "doubao:userinfo:readonly"
STATE_TTL_SECONDS = 900
STORE_LOCK = threading.RLock()
DEFAULT_STORE = Path(__file__).resolve().parents[2] / "doubao_open_oauth.json"


class DoubaoOpenOAuthError(RuntimeError):
    pass


def _env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).strip()


def _config() -> dict[str, Any]:
    return {
        "client_id": _env("DOUBAO_OPEN_CLIENT_ID"),
        "client_secret": _env("DOUBAO_OPEN_CLIENT_SECRET"),
        "redirect_uri": _env("DOUBAO_OPEN_REDIRECT_URI", DEFAULT_REDIRECT_URI),
        "scopes": _env("DOUBAO_OPEN_SCOPES", DEFAULT_SCOPES),
        "auth_url": _env("DOUBAO_OPEN_AUTH_URL", DEFAULT_AUTH_URL),
        "token_url": _env("DOUBAO_OPEN_TOKEN_URL", DEFAULT_TOKEN_URL),
        "userinfo_url": _env("DOUBAO_OPEN_USERINFO_URL", DEFAULT_USERINFO_URL),
        "applink_prefix": _env("DOUBAO_OPEN_APPLINK_PREFIX", DEFAULT_APPLINK_PREFIX),
        "store_path": Path(_env("DOUBAO_OPEN_STORE", str(DEFAULT_STORE))),
    }


def missing_config() -> list[str]:
    cfg = _config()
    missing = []
    if not cfg["client_id"]:
        missing.append("DOUBAO_OPEN_CLIENT_ID")
    if not cfg["client_secret"]:
        missing.append("DOUBAO_OPEN_CLIENT_SECRET")
    if not cfg["redirect_uri"]:
        missing.append("DOUBAO_OPEN_REDIRECT_URI")
    return missing


def _load_store() -> dict[str, Any]:
    path = _config()["store_path"]
    if not path.exists():
        return {"states": {}, "session": None}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {"states": {}, "session": None}
    if not isinstance(data, dict):
        return {"states": {}, "session": None}
    data.setdefault("states", {})
    data.setdefault("session", None)
    return data


def _save_store(data: dict[str, Any]) -> None:
    path = _config()["store_path"]
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except Exception:
        pass
    tmp.replace(path)


def _pkce_pair() -> tuple[str, str]:
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(48)).decode("ascii").rstrip("=")
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode("ascii").rstrip("=")
    return verifier, challenge


def _clean_states(data: dict[str, Any]) -> None:
    now = time.time()
    states = data.get("states") or {}
    data["states"] = {
        state: value
        for state, value in states.items()
        if isinstance(value, dict) and float(value.get("created_at") or 0) + STATE_TTL_SECONDS > now
    }


def _token_from_response(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise DoubaoOpenOAuthError("OAuth 令牌接口返回结构异常")
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
    code = payload.get("code", data.get("code"))
    if code not in (None, 0, "0"):
        description = (
            payload.get("error_description")
            or payload.get("error")
            or payload.get("msg")
            or data.get("msg")
            or data.get("error_description")
            or f"OAuth 错误码 {code}"
        )
        raise DoubaoOpenOAuthError(str(description))
    token = data.get("access_token") or payload.get("access_token")
    if not token:
        raise DoubaoOpenOAuthError("OAuth 令牌接口未返回 access_token")
    merged = dict(data)
    merged.update({k: v for k, v in payload.items() if k not in ("data",)})
    merged["access_token"] = token
    return merged


def _request_token(cfg: dict[str, Any], form: dict[str, Any]) -> dict[str, Any]:
    try:
        response = requests.post(
            cfg["token_url"],
            data=form,
            headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
            timeout=30,
        )
    except Exception as exc:
        raise DoubaoOpenOAuthError(f"OAuth 令牌接口连接失败：{exc}") from exc
    if response.status_code >= 400:
        raise DoubaoOpenOAuthError(f"OAuth 令牌接口 HTTP {response.status_code}: {response.text[:240]}")
    try:
        payload = response.json()
    except Exception:
        raise DoubaoOpenOAuthError(f"OAuth 令牌接口返回异常：{response.text[:160]}")
    return _token_from_response(payload)


def _user_info(cfg: dict[str, Any], access_token: str) -> dict[str, Any]:
    try:
        response = requests.get(
            cfg["userinfo_url"],
            headers={"Authorization": f"Bearer {access_token}", "Accept": "application/json"},
            timeout=30,
        )
    except Exception as exc:
        raise DoubaoOpenOAuthError(f"豆包用户信息接口连接失败：{exc}") from exc
    if response.status_code >= 400:
        raise DoubaoOpenOAuthError(f"豆包用户信息接口 HTTP {response.status_code}: {response.text[:240]}")
    try:
        payload = response.json()
    except Exception:
        raise DoubaoOpenOAuthError("豆包用户信息接口返回异常")
    if payload.get("code") not in (None, 0, "0"):
        raise DoubaoOpenOAuthError(str(payload.get("msg") or payload.get("message") or f"用户信息错误码 {payload.get('code')}"))
    data = payload.get("data")
    return data if isinstance(data, dict) else (payload if isinstance(payload, dict) else {})


def _store_session(cfg: dict[str, Any], token: dict[str, Any], user: dict[str, Any]) -> dict[str, Any]:
    expires_in = token.get("expires_in")
    expires_at = None
    if expires_in:
        try:
            expires_at = time.time() + int(expires_in)
        except (TypeError, ValueError):
            expires_at = None
    session = {
        "access_token": token.get("access_token"),
        "refresh_token": token.get("refresh_token"),
        "refresh_token_expires_in": token.get("refresh_token_expires_in"),
        "token_type": token.get("token_type") or "Bearer",
        "scope": token.get("scope"),
        "expires_at": expires_at,
        "user": user,
        "updated_at": time.time(),
    }
    with STORE_LOCK:
        data = _load_store()
        data["session"] = session
        _clean_states(data)
        _save_store(data)
    return session


def start_oauth() -> dict[str, Any]:
    cfg = _config()
    missing = missing_config()
    if missing:
        return {
            "ok": False,
            "missing": missing,
            "message": "缺少豆包开放平台应用配置：" + "、".join(missing),
        }
    verifier, challenge = _pkce_pair()
    state = secrets.token_urlsafe(24)
    params = {
        "client_id": cfg["client_id"],
        "response_type": "code",
        "redirect_uri": cfg["redirect_uri"],
        "scope": cfg["scopes"],
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "prompt": "consent",
    }
    authorize_url = cfg["auth_url"] + "?" + urlencode(params)
    applink = cfg["applink_prefix"] + quote(authorize_url, safe="")
    with STORE_LOCK:
        data = _load_store()
        _clean_states(data)
        data["states"][state] = {
            "code_verifier": verifier,
            "redirect_uri": cfg["redirect_uri"],
            "created_at": time.time(),
            "authorize_url": authorize_url,
        }
        _save_store(data)
    return {
        "ok": True,
        "applink": applink,
        "authorize_url": authorize_url,
        "state": state,
        "redirect_uri": cfg["redirect_uri"],
        "scope": cfg["scopes"],
    }


def exchange_code(code: str, state: str) -> dict[str, Any]:
    if not code or not state:
        raise DoubaoOpenOAuthError("缺少 code 或 state")
    cfg = _config()
    missing = missing_config()
    if missing:
        raise DoubaoOpenOAuthError("缺少豆包开放平台应用配置：" + "、".join(missing))
    with STORE_LOCK:
        data = _load_store()
        _clean_states(data)
        record = data["states"].pop(state, None)
        _save_store(data)
    if not isinstance(record, dict):
        raise DoubaoOpenOAuthError("OAuth state 无效或已过期，请重新发起授权")
    form = {
        "grant_type": "authorization_code",
        "client_id": cfg["client_id"],
        "client_secret": cfg["client_secret"],
        "code": code,
        "redirect_uri": record.get("redirect_uri") or cfg["redirect_uri"],
        "code_verifier": record.get("code_verifier") or "",
    }
    token = _request_token(cfg, form)
    user: dict[str, Any] = {}
    user_error = ""
    try:
        user = _user_info(cfg, str(token["access_token"]))
    except Exception as exc:
        user_error = str(exc)[:300]
    session = _store_session(cfg, token, user)
    return {
        "ok": True,
        "user": user,
        "user_error": user_error,
        "expires_at": session.get("expires_at"),
        "scope": session.get("scope"),
    }


def refresh_session() -> dict[str, Any]:
    cfg = _config()
    missing = missing_config()
    if missing:
        raise DoubaoOpenOAuthError("缺少豆包开放平台应用配置：" + "、".join(missing))
    with STORE_LOCK:
        data = _load_store()
        session = data.get("session") or {}
    refresh_token = session.get("refresh_token")
    if not refresh_token:
        raise DoubaoOpenOAuthError("当前会话没有 refresh_token")
    form = {
        "grant_type": "refresh_token",
        "client_id": cfg["client_id"],
        "client_secret": cfg["client_secret"],
        "refresh_token": refresh_token,
    }
    token = _request_token(cfg, form)
    user = session.get("user") or {}
    if not user and token.get("access_token"):
        try:
            user = _user_info(cfg, str(token["access_token"]))
        except Exception:
            user = {}
    new_session = _store_session(cfg, token, user)
    return {"ok": True, "user": user, "expires_at": new_session.get("expires_at"), "scope": new_session.get("scope")}


def public_status() -> dict[str, Any]:
    cfg = _config()
    missing = missing_config()
    with STORE_LOCK:
        data = _load_store()
    session = data.get("session") or None
    if not isinstance(session, dict) or not session.get("access_token"):
        return {"ok": True, "logged_in": False, "missing": missing}
    expires_at = session.get("expires_at")
    return {
        "ok": True,
        "logged_in": True,
        "user": session.get("user") or {},
        "expires_at": expires_at,
        "expired": bool(expires_at and float(expires_at) <= time.time()),
        "scope": session.get("scope"),
        "has_refresh_token": bool(session.get("refresh_token")),
        "missing": missing,
    }
