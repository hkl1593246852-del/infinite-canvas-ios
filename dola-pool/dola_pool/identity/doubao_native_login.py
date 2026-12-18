"""豆包 App 原生短信登录通道。

与网页登录的区别：
- 使用豆包 iOS 客户端 aid=482431、原生客户端 UA 和 `/passport/mobile/*` 接口；
- 手机号与验证码按 mix_mode=1 通过混排后提交；
- 先 `/passport/mobile/send_code/v1/`，再 `/passport/mobile/sms_login/`；
- 直接保存原生登录响应里的 session 级 Cookie，交给号池。

接口字段来自豆包 16.2.0 IPA 中 FlowLoginImpl/TTAccount 的原生网页桥接选择器：
passportMobileSendCodeV1:is6Digits:channelId:isAssistMobile:callback:、
passportMobileValidateCode:isAssistMobile:code:callback:、passportMobileSmsLogin。
"""
from __future__ import annotations

import asyncio
import json
import re
from typing import Any

import requests

from dola_pool.automation.browser import proxy_kwargs_for

from .doubao_login import DoubaoLoginError
from .login.interaction import LoginCancelled, LoginTimeout
from .login.platforms import DOUBAO


DOUBAO_NATIVE_AID = "482431"
DOUBAO_NATIVE_UA = "com.bot.doubao/16020041 CFNetwork/1490.0.4 Darwin/23.0.0"
DOUBAO_NATIVE_HOST = "https://accounts.doubao.com"
DOUBAO_NATIVE_SEND = "/passport/mobile/send_code/v1/"
DOUBAO_NATIVE_SMS_LOGIN = "/passport/mobile/sms_login/"
DOUBAO_NATIVE_VALIDATE = "/passport/mobile/validate_code/"


class DoubaoNativeLoginError(DoubaoLoginError):
    pass


def _mix(value: str) -> str:
    """TTAccount 的 mix_mode=1 混淆：逐字符 XOR 5 后转两位十六进制。"""
    return "".join(hex(ord(char) ^ 5)[-2:] for char in value)


def _proxy_for(name: str) -> dict | None:
    try:
        proxy = proxy_kwargs_for(name)
    except Exception:
        return None
    if not isinstance(proxy, dict) or not proxy.get("server"):
        return None
    server = str(proxy["server"])
    user = proxy.get("username")
    password = proxy.get("password")
    if user and password:
        if "://" in server:
            scheme, rest = server.split("://", 1)
            server = f"{scheme}://{user}:{password}@{rest}"
        else:
            server = f"http://{user}:{password}@{server}"
    return {"http": server, "https": server}


def _common_params() -> dict[str, str]:
    return {
        "aid": DOUBAO_NATIVE_AID,
        "app_name": "doubao",
        "version_code": "16020041",
        "version_name": "16.2.0",
        "device_platform": "iphone",
        "language": "zh",
        "os_version": "17.0",
        "channel": "App Store",
        "passport_jssdk_version": "4.4.6",
        "passport_jssdk_type": "normal",
    }


def _headers() -> dict[str, str]:
    return {
        "User-Agent": DOUBAO_NATIVE_UA,
        "Accept": "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9",
        "Content-Type": "application/x-www-form-urlencoded",
    }


def _phone_wire(phone: str) -> str:
    digits = re.sub(r"\D", "", phone)
    return f"+86 {digits}"


def _cookie_dict(cookie: Any) -> dict[str, Any]:
    rest = getattr(cookie, "_rest", {}) or {}
    return {
        "name": cookie.name,
        "value": cookie.value,
        "domain": cookie.domain,
        "path": cookie.path or "/",
        "expires": float(cookie.expires) if cookie.expires else -1,
        "httpOnly": bool(rest.get("HttpOnly") or rest.get("httponly")),
        "secure": bool(cookie.secure),
        "sameSite": "None",
    }


def _doubao_cookies(session: requests.Session) -> list[dict[str, Any]]:
    seen: dict[tuple[str, str, str], dict[str, Any]] = {}
    for cookie in session.cookies:
        if "doubao.com" not in (cookie.domain or ""):
            continue
        item = _cookie_dict(cookie)
        seen[(item["name"], item["domain"], item["path"])] = item
    return list(seen.values())


def _response_json(response: requests.Response) -> dict[str, Any]:
    try:
        data = response.json()
    except Exception:
        raise DoubaoNativeLoginError(f"豆包原生登录接口返回异常：{response.text[:160]}")
    if not isinstance(data, dict):
        raise DoubaoNativeLoginError("豆包原生登录接口返回结构异常")
    return data


def _error_text(data: dict[str, Any]) -> str:
    inner = data.get("data") if isinstance(data.get("data"), dict) else {}
    description = str(inner.get("description") or data.get("message") or "").strip()
    code = inner.get("error_code", data.get("error_code"))
    if code in (7, "7"):
        return "豆包原生短信通道当前访问频繁，请稍后再试"
    if code in (16, "16"):
        return "豆包原生通道未放行当前应用标识"
    if description:
        return description
    return f"豆包原生短信接口错误码 {code}"


def _is_success(data: dict[str, Any]) -> bool:
    inner = data.get("data") if isinstance(data.get("data"), dict) else {}
    code = inner.get("error_code", data.get("error_code"))
    message = str(data.get("message") or "").lower()
    return (code in (0, "0", None)) and message in ("success", "ok", "")


async def doubao_native_phone_login_flow(name: str, phone: str, stage, ask_code) -> list[dict[str, Any]]:
    """豆包 App 原生手机号短信登录。"""
    if not re.fullmatch(r"1\d{10}", re.sub(r"\D", "", phone or "")):
        raise DoubaoNativeLoginError("请填写 11 位手机号")
    proxies = await asyncio.to_thread(_proxy_for, name)
    session = requests.Session()
    if proxies:
        session.proxies.update(proxies)
    common = _common_params()
    wire_phone = _phone_wire(phone)

    async def post(path: str, form: dict[str, Any]) -> dict[str, Any]:
        csrf = ""
        for cookie in session.cookies:
            if cookie.name == "passport_csrf_token":
                csrf = cookie.value
                break
        headers = _headers()
        if csrf:
            headers["x-tt-passport-csrf-token"] = csrf
        try:
            response = await asyncio.to_thread(
                session.post,
                f"{DOUBAO_NATIVE_HOST}{path}",
                params=common,
                data=form,
                headers=headers,
                timeout=30,
            )
        except Exception as exc:
            raise DoubaoNativeLoginError(f"豆包原生登录网络请求失败：{exc}") from exc
        if response.status_code >= 400:
            raise DoubaoNativeLoginError(f"豆包原生登录接口 HTTP {response.status_code}")
        return _response_json(response)

    stage("正在通过豆包 App 原生通道发送短信验证码")
    send_form = {
        "mobile": _mix(wire_phone),
        "mix_mode": "1",
        "type": "3731",
        "is6Digits": "1",
        "isAssistMobile": "0",
        "fixed_mix_mode": "1",
    }
    send_data = await post(DOUBAO_NATIVE_SEND, send_form)
    if not _is_success(send_data):
        raise DoubaoNativeLoginError(_error_text(send_data))
    send_inner = send_data.get("data") if isinstance(send_data.get("data"), dict) else {}
    mobile_ticket = str(send_inner.get("mobile_ticket") or "")
    stage("验证码已发送，请在手机 App 里填写 6 位短信验证码")
    try:
        code = re.sub(r"\D", "", str(await ask_code()))
    except (LoginCancelled, LoginTimeout):
        raise
    if len(code) != 6:
        raise DoubaoNativeLoginError("短信验证码应为 6 位数字")
    stage("正在验证短信验证码")
    login_form: dict[str, Any] = {
        "mobile": _mix(wire_phone),
        "code": _mix(code),
        "mix_mode": "1",
        "type": "3731",
        "is6Digits": "1",
        "isAssistMobile": "0",
        "fixed_mix_mode": "1",
    }
    if mobile_ticket:
        login_form["mobile_ticket"] = mobile_ticket
    login_data = await post(DOUBAO_NATIVE_SMS_LOGIN, login_form)
    if not _is_success(login_data):
        description = _error_text(login_data)
        raise DoubaoNativeLoginError("短信验证码验证未通过：" + description)
    cookies = _doubao_cookies(session)
    if not DOUBAO.signed_in(cookies):
        # 有些登录响应会把 sessionid 放在 JSON 里，补进 Cookie 集合再校验。
        login_inner = login_data.get("data") if isinstance(login_data.get("data"), dict) else {}
        session_value = (
            login_inner.get("sessionid")
            or login_inner.get("session_id")
            or login_inner.get("session_key")
        )
        if session_value:
            cookies.append(
                {
                    "name": "sessionid",
                    "value": str(session_value),
                    "domain": ".doubao.com",
                    "path": "/",
                    "expires": -1,
                    "httpOnly": True,
                    "secure": True,
                    "sameSite": "None",
                }
            )
    if not DOUBAO.signed_in(cookies):
        raise DoubaoNativeLoginError("豆包原生登录未返回 sessionid，请重试")
    return cookies
