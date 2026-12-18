import {
    getDoubaoAidSign,
    getDoubaoCsrf,
    hasDoubaoSession,
    postDoubaoNativeForm,
    readDoubaoDeviceCookies,
    type DoubaoDeviceCookie,
} from "./doubao-cookies";

const NATIVE_HOST = "https://accounts.doubao.com";
const FLOW_AID = "582478";
const FLOW_DEVICE_ID = "2380865206488144";
const FLOW_FP = "verify_2380865206488144";
const SEND_PATH = "/passport/web/send_code/";
const LOGIN_PATH = "/passport/web/sms_login/";

function encodeForm(values: Record<string, string>) {
    return Object.entries(values)
        .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
        .join("&");
}

function currentTs() {
    const now = new Date();
    return String(Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 0, 0) / 1000));
}

function endpoint(path: string, ts: string) {
    return `${NATIVE_HOST}${path}?${encodeForm({
        passport_jssdk_version: "4.4.6",
        passport_jssdk_type: "normal",
        is_from_ttaccountsdk: "1",
        aid: FLOW_AID,
        language: "zh",
        account_app_language: "zh-CN",
        ts,
        multi_login: "1",
        account_sdk_source: "web",
        device_platform: "desktop",
        device_id: FLOW_DEVICE_ID,
        os_type: "1",
        terminal_type: "1",
        version_code: "2.40.8",
        p_ca: "4.0.26",
        p_ca_real: "1.0.0.1105",
        fp: FLOW_FP,
        verifyFp: FLOW_FP,
    })}`;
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

export type NativeSmsSendResult = { ok: boolean; error?: string; csrf?: string; mobileTicket?: string };

export async function sendNativePhoneCode(phone: string): Promise<NativeSmsSendResult> {
    const digits = phone.replace(/\D/g, "");
    if (!/^1\d{10}$/.test(digits)) return { ok: false, error: "请填写 11 位手机号" };
    try {
        const csrfToken = await getDoubaoCsrf(FLOW_AID, FLOW_DEVICE_ID);
        if (!csrfToken) return { ok: false, error: "豆包登录通道未返回 CSRF token" };
        const ts = currentTs();
        const sign = await getDoubaoAidSign(FLOW_AID, SEND_PATH, ts);
        const body = encodeForm({
            mobile: mixString(wirePhone(digits)),
            mix_mode: "1",
            type: "3731",
            is6Digits: "1",
            isAssistMobile: "0",
            fixed_mix_mode: "1",
        });
        const response = await postDoubaoNativeForm(endpoint(SEND_PATH, ts), body, csrfToken, sign);
        if (response.status >= 400) return { ok: false, error: errorText(null, response.status) };
        const data = parseJson(response.body);
        if (!isSuccess(data)) return { ok: false, error: errorText(data, response.status) };
        let csrf = response.cookies.find((cookie) => cookie.name === "passport_csrf_token")?.value || csrfToken;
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
        let csrfToken = csrf;
        if (!csrfToken) {
            try {
                csrfToken = await getDoubaoCsrf(FLOW_AID, FLOW_DEVICE_ID);
            } catch {
                csrfToken = "";
            }
        }
        if (!csrfToken) {
            try {
                const cookies = await readDoubaoDeviceCookies();
                csrfToken = cookies.find((cookie) => cookie.name === "passport_csrf_token")?.value || "";
            } catch {
                csrfToken = "";
            }
        }
        if (!csrfToken) return { ok: false, error: "豆包登录通道未返回 CSRF token" };
        const ts = currentTs();
        const sign = await getDoubaoAidSign(FLOW_AID, LOGIN_PATH, ts);
        const body = encodeForm({
            mobile: mixString(wirePhone(digits)),
            code: mixString(smsCode),
            mix_mode: "1",
            type: "3731",
            is6Digits: "1",
            isAssistMobile: "0",
            fixed_mix_mode: "1",
        });
        const response = await postDoubaoNativeForm(endpoint(LOGIN_PATH, ts), body, csrfToken, sign);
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
            return { ok: false, error: "豆包登录未返回 sessionid，请重试" };
        }
        return { ok: true, cookies };
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "豆包验证码验证请求失败" };
    }
}
