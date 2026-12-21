import {
    clearDoubaoNativeCookies,
    hasDoubaoSession,
    postDoubaoAppNative,
    type DoubaoDeviceCookie,
} from "./doubao-cookies";
import { DOUBAO_APP_NATIVE } from "./doubao-app-native-data";

function encodeForm(values: Record<string, string>) {
    return Object.entries(values)
        .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
        .join("&");
}

function mixString(value: string) {
    let out = "";
    for (let i = 0; i < value.length; i += 1) {
        out += (value.charCodeAt(i) ^ 5).toString(16).padStart(2, "0");
    }
    return out;
}

function wirePhone(phone: string) {
    return `+86 ${phone.replace(/\D/g, "")}`;
}

function parseJson(text: string): Record<string, any> | null {
    try {
        const value = JSON.parse(text || "{}");
        return value && typeof value === "object" ? (value as Record<string, any>) : null;
    } catch {
        return null;
    }
}

function errorText(data: Record<string, any> | null, status: number) {
    if (status === 403) return "豆包原生通道拒绝了本次请求，请稍后再试";
    if (!data) return `豆包原生短信接口返回异常（HTTP ${status}）`;
    const inner = data.data && typeof data.data === "object" ? data.data : {};
    const code = inner.error_code ?? data.error_code;
    const description = String(inner.description || data.message || "").trim();
    if (code === 7) return "豆包短信通道当前访问频繁，请稍后再试";
    if (code === 16) return "豆包通道未放行当前应用标识";
    if (code === 3052) return "验证码错误或已过期，请重新获取";
    if (description) return description;
    return `豆包原生短信接口错误（${code ?? status}）`;
}

function isSuccess(data: Record<string, any> | null) {
    if (!data) return false;
    const inner = data.data && typeof data.data === "object" ? data.data : {};
    const code = inner.error_code ?? data.error_code;
    const message = String(data.message || "").toLowerCase();
    return (code === 0 || code === "0" || code === undefined || code === null) && ["", "success", "ok"].includes(message);
}

function normalizeCookies(cookies: DoubaoDeviceCookie[]): DoubaoDeviceCookie[] {
    const seen = new Map<string, DoubaoDeviceCookie>();
    for (const cookie of cookies) {
        if (!cookie?.name || !cookie?.value) continue;
        const row: DoubaoDeviceCookie = {
            ...cookie,
            path: cookie.path || "/",
            isHttpOnly: Boolean(cookie.isHttpOnly),
            isSecure: Boolean(cookie.isSecure),
            httpOnly: Boolean(cookie.isHttpOnly),
            secure: Boolean(cookie.isSecure),
        } as DoubaoDeviceCookie;
        seen.set(`${row.name}|${row.domain}|${row.path}`, row);
    }
    return Array.from(seen.values());
}

function synthesizeSessionCookie(value: string): DoubaoDeviceCookie {
    return {
        name: "sessionid",
        value,
        domain: ".doubao.com",
        path: "/",
        isHttpOnly: true,
        isSecure: true,
        isSession: true,
        httpOnly: true,
        secure: true,
    } as DoubaoDeviceCookie;
}

const STATIC_COOKIES: DoubaoDeviceCookie[] = DOUBAO_APP_NATIVE.cookies.map((cookie) => ({ ...cookie }));

function appNativeHeaders(csrf: string): Record<string, string> {
    return {
        ...DOUBAO_APP_NATIVE.headers,
        Accept: "*/*",
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": DOUBAO_APP_NATIVE.userAgent,
        "tt-request-time": String(Date.now()),
        "x-tt-passport-csrf-token": csrf || DOUBAO_APP_NATIVE.csrf,
    };
}

export type NativeSmsSendResult = { ok: boolean; error?: string; csrf?: string; mobileTicket?: string };

export async function sendNativePhoneCode(phone: string): Promise<NativeSmsSendResult> {
    const digits = phone.replace(/\D/g, "");
    if (!/^1\d{10}$/.test(digits)) return { ok: false, error: "请填写 11 位手机号" };
    try {
        // 这次发送使用测试 App 的 App 通道身份；先清掉旧会话，再种入设备级
        // Cookie，验证码校验阶段继续使用发送阶段拿到的 CSRF 和设备 Cookie。
        await clearDoubaoNativeCookies();
        const body = encodeForm({
            check_register: "1",
            is6Digits: "1",
            mix_mode: "1",
            mobile: mixString(wirePhone(digits)),
            type: "3731",
            unbind_exist: "35",
        });
        const response = await postDoubaoAppNative(
            DOUBAO_APP_NATIVE.sendUrl,
            body,
            appNativeHeaders(DOUBAO_APP_NATIVE.csrf),
            STATIC_COOKIES,
        );
        if (response.status >= 400) return { ok: false, error: errorText(null, response.status) };
        const data = parseJson(response.body);
        if (!isSuccess(data)) return { ok: false, error: errorText(data, response.status) };
        const inner = data?.data && typeof data.data === "object" ? data.data : {};
        const csrf = response.cookies.find((cookie) => cookie.name === "passport_csrf_token")?.value || DOUBAO_APP_NATIVE.csrf;
        return { ok: true, csrf, mobileTicket: inner.mobile_ticket ? String(inner.mobile_ticket) : undefined };
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "豆包短信发送请求失败" };
    }
}

export type NativeSmsVerifyResult = { ok: boolean; error?: string; cookies?: DoubaoDeviceCookie[] };

export async function verifyNativePhoneCode(phone: string, code: string, csrf = ""): Promise<NativeSmsVerifyResult> {
    const digits = phone.replace(/\D/g, "");
    const smsCode = code.replace(/\D/g, "");
    if (!/^1\d{10}$/.test(digits)) return { ok: false, error: "请填写 11 位手机号" };
    if (!/^\d{6}$/.test(smsCode)) return { ok: false, error: "短信验证码应为 6 位数字" };
    try {
        const body = encodeForm({
            mobile: mixString(wirePhone(digits)),
            code: mixString(smsCode),
        });
        const response = await postDoubaoAppNative(
            DOUBAO_APP_NATIVE.loginUrl,
            body,
            appNativeHeaders(csrf),
            [],
        );
        if (response.status >= 400) return { ok: false, error: errorText(null, response.status) };
        const data = parseJson(response.body);
        if (!isSuccess(data)) return { ok: false, error: errorText(data, response.status) };
        let cookies = normalizeCookies(response.cookies);
        if (!hasDoubaoSession(cookies)) {
            const inner = data?.data && typeof data.data === "object" ? data.data : {};
            const sessionValue = inner.sessionid || inner.session_id || inner.session_key;
            if (sessionValue) cookies.push(synthesizeSessionCookie(String(sessionValue)));
        }
        if (!hasDoubaoSession(cookies)) {
            return { ok: false, error: "豆包登录未返回 sessionid，请重试" };
        }
        return { ok: true, cookies };
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "豆包验证码验证请求失败" };
    }
}
