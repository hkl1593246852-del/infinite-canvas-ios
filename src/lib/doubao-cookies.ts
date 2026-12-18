import { NativeModules, Platform } from "react-native";

export type DoubaoDeviceCookie = {
    name: string;
    value: string;
    domain: string;
    path?: string;
    isHttpOnly?: boolean;
    isSecure?: boolean;
    isSession?: boolean;
    expires?: number;
};

type CookieModule = {
    getCookies?: () => Promise<DoubaoDeviceCookie[]>;
};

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
