import { NativeModules, Platform } from "react-native";

export type DoubaoDeviceCookie = {
    name: string;
    value: string;
    domain: string;
    path?: string;
    isHttpOnly?: boolean;
    isSecure?: boolean;
    httpOnly?: boolean;
    secure?: boolean;
    isSession?: boolean;
    expires?: number;
};

type CookieModule = {
    getCookies?: () => Promise<DoubaoDeviceCookie[]>;
    postForm?: (
        url: string,
        body: string,
        csrf: string,
    ) => Promise<{ status?: number; body?: string; cookies?: DoubaoDeviceCookie[] }>;
};

export type DoubaoNativeFormResponse = {
    status: number;
    body: string;
    cookies: DoubaoDeviceCookie[];
};

/** 用原生 URLSession 发豆包 App 接口的 x-www-form-urlencoded POST，并保留 HTTPCookieStorage 会话 */
export async function postDoubaoNativeForm(url: string, body: string, csrf = ""): Promise<DoubaoNativeFormResponse> {
    if (Platform.OS !== "ios") throw new Error("豆包原生登录只在 iOS 上提供");
    const native = (NativeModules as Record<string, CookieModule | undefined>).DoubaoCookies;
    if (typeof native?.postForm !== "function") {
        throw new Error("当前安装包缺少豆包原生登录桥，请安装新的原生构建包");
    }
    const result = await native.postForm(url, body, csrf);
    const cookies = (Array.isArray(result?.cookies) ? result.cookies : []).filter(
        (cookie) => cookie && cookie.name && cookie.value && String(cookie.domain || "").toLowerCase().includes("doubao.com"),
    );
    return {
        status: Number(result?.status ?? 0),
        body: String(result?.body ?? ""),
        cookies,
    };
}

export function hasDoubaoCookieModule() {
    if (Platform.OS !== "ios") return false;
    const native = (NativeModules as Record<string, CookieModule | undefined>).DoubaoCookies;
    return typeof native?.getCookies === "function";
}

/** 读取 WKWebView 默认数据存储里的豆包 cookie（含 HttpOnly 的 sessionid） */
export async function readDoubaoDeviceCookies(): Promise<DoubaoDeviceCookie[]> {
    if (Platform.OS !== "ios") throw new Error("设备端豆包登录只在 iOS 上提供");
    const native = (NativeModules as Record<string, CookieModule | undefined>).DoubaoCookies;
    if (typeof native?.getCookies !== "function") {
        throw new Error("当前安装包缺少设备端登录模块，请安装新的原生构建包");
    }
    const rows = await native.getCookies();
    return (Array.isArray(rows) ? rows : []).filter(
        (c) => c && c.name && c.value && String(c.domain || "").toLowerCase().includes("doubao.com"),
    );
}

export function hasDoubaoSession(cookies: DoubaoDeviceCookie[]) {
    return cookies.some((c) => c.name === "sessionid" && c.value);
}
