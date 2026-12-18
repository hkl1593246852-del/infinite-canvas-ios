import {
    hasDoubaoSession,
    postDoubaoNativeForm,
    readDoubaoDeviceCookies,
    type DoubaoDeviceCookie,
} from "./doubao-cookies";

const NATIVE_HOST = "https://accounts.doubao.com";
const SEND_PATH = "/passport/mobile/send_code/v1/";
const LOGIN_PATH = "/passport/mobile/sms_login/";

const COMMON_PARAMS: Record<string, string> = {
    aid: "482431",
    app_name: "doubao",
    version_code: "16020041",
    version_name: "16.2.0",
    device_platform: "iphone",
    language: "zh",
    os_version: "17.0",
    channel: "App Store",
    passport_jssdk_version: "4.4.6",
    passport_jssdk_type: "normal",
};

function encodeForm(values: Record<string, string>) {
    return Object.entries(values)
        .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
        .join("&");
}

function endpoint(path: string) {
    return `${NATIVE_HOST}${path}?${encodeForm(COMMON_PARAMS)}`;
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
    if (code === 7) return "豆包原生短信通道当前访问频繁，请稍后再试";
    if (code === 16) return "豆包原生通道未放行当前应用标识";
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

export type NativeSmsSendResult = { ok: boolean; error?: string; csrf?: string; mobileTicket?: string };

export async function sendNativePhoneCode(phone: string): Promise<NativeSmsSendResult> {
    const digits = phone.replace(/\D/g, "");
    if (!/^1\d{10}$/.test(digits)) return { ok: false, error: "请填写 11 位手机号" };
    try {
        const body = encodeForm({
            mobile: mixString(wirePhone(digits)),
            mix_mode: "1",
            type: "3731",
            is6Digits: "1",
            isAssistMobile: "0",
            fixed_mix_mode: "1",
        });
        const response = await postDoubaoNativeForm(endpoint(SEND_PATH), body);
        if (response.status >= 400) return { ok: false, error: errorText(null, response.status) };
        const data = parseJson(response.body);
        if (!isSuccess(data)) return { ok: false, error: errorText(data, response.status) };
        let csrf = response.cookies.find((cookie) => cookie.name === "passport_csrf_token")?.value || "";
        if (!csrf) {
            try {
                const cookies = await readDoubaoDeviceCookies();
                csrf = cookies.find((cookie) => cookie.name === "passport_csrf_token")?.value || "";
            } catch {
                /* 后续请求没有 CSRF 头时仍交给服务端判定 */
            }
        }
        const inner = data?.data && typeof data.data === "object" ? data.data : {};
        return { ok: true, csrf, mobileTicket: inner.mobile_ticket ? String(inner.mobile_ticket) : undefined };
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "豆包原生短信发送请求失败" };
    }
}

export type NativeSmsVerifyResult = { ok: boolean; error?: string; cookies?: DoubaoDeviceCookie[] };

export async function verifyNativePhoneCode(phone: string, code: string, csrf = ""): Promise<NativeSmsVerifyResult> {
    const digits = phone.replace(/\D/g, "");
    const smsCode = code.replace(/\D/g, "");
    if (!/^1\d{10}$/.test(digits)) return { ok: false, error: "请填写 11 位手机号" };
    if (!/^\d{6}$/.test(smsCode)) return { ok: false, error: "短信验证码应为 6 位数字" };
    try {
        let csrfToken = csrf;
        if (!csrfToken) {
            try {
                const cookies = await readDoubaoDeviceCookies();
                csrfToken = cookies.find((cookie) => cookie.name === "passport_csrf_token")?.value || "";
            } catch {
                csrfToken = "";
            }
        }
        const body = encodeForm({
            mobile: mixString(wirePhone(digits)),
            code: mixString(smsCode),
            mix_mode: "1",
            type: "3731",
            is6Digits: "1",
            isAssistMobile: "0",
            fixed_mix_mode: "1",
        });
        const response = await postDoubaoNativeForm(endpoint(LOGIN_PATH), body, csrfToken);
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
            try {
                const deviceCookies = await readDoubaoDeviceCookies();
                cookies = normalizeCookies([...cookies, ...deviceCookies]);
            } catch {
                /* 下面统一判断 */
            }
        }
        if (!hasDoubaoSession(cookies)) {
            return { ok: false, error: "豆包原生登录未返回 sessionid，请重试" };
        }
        return { ok: true, cookies };
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "豆包原生验证码验证请求失败" };
    }
}
