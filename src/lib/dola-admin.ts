import type { VideoChannel } from "./store";

/** dola-pool 面板里展示的账号字段（只取扫码页需要的） */
export type DolaAccount = {
    name: string;
    site?: string;
    email?: string;
    status?: string;
    group?: string;
    login_ok?: boolean | null;
    remaining?: number;
    limit?: number;
    used_today?: number;
    preferred?: boolean;
    scheduling?: boolean;
};

/** dola-pool 登录任务（扫码时给二维码、阶段文案和结果） */
export type DolaJob = {
    kind?: string;
    site?: string;
    method?: string;
    status?: "running" | "success" | "failed" | "cancelled" | string;
    phase?: string;
    stage?: string;
    email?: string;
    error?: string;
    qr_image?: string | null;
    qr_updated_at?: number | null;
    challenge?: { id: string; kind: string; expires_at?: number } | null;
};

export class DolaAdminError extends Error {
    status: number;
    constructor(message: string, status: number) {
        super(message);
        this.status = status;
    }
}

const norm = (base: string) => base.trim().replace(/\/+$/, "");

/**
 * 面板入口：优先画布服务器代理（/api/dola，服务端已注入管理会话，手机端免登录直接扫码）；
 * 没填画布服务器时，退回到视频通道里那条 dola-pool / 8002 地址。
 */
export function deriveDolaBase(serverUrl: string, channels: VideoChannel[]): string {
    if (serverUrl.trim()) return `${norm(serverUrl)}/api/dola`;
    const own = (channels ?? []).find(
        (channel) =>
            /豆包|doubao|dola/i.test(`${channel.name} ${channel.baseUrl}`) ||
            /\/api\/dola\b/i.test(channel.baseUrl) ||
            /:8002\b/.test(channel.baseUrl),
    );
    return own ? norm(own.baseUrl) : "";
}

async function request<T>(base: string, path: string, token: string, init?: { method?: string; body?: unknown }): Promise<T> {
    const response = await fetch(`${norm(base)}${path}`, {
        method: init?.method ?? "GET",
        headers: {
            "Content-Type": "application/json",
            ...(token ? { "X-Admin-Key": token } : null),
        },
        body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await response.text();
    if (!response.ok) {
        let message = text.slice(0, 200);
        try {
            const parsed = JSON.parse(text) as { detail?: string; message?: string };
            message = String(parsed.detail ?? parsed.message ?? message);
        } catch {
            /* 保持原始文本 */
        }
        throw new DolaAdminError(message || `HTTP ${response.status}`, response.status);
    }
    return (text ? JSON.parse(text) : {}) as T;
}

export async function dolaAdminLogin(base: string, username: string, password: string) {
    const res = await request<{ token?: string; role?: string; username?: string }>(base, "/api/admin/login", "", {
        method: "POST",
        body: { username, password },
    });
    if (!res.token) throw new DolaAdminError("管理员登录返回缺少 token", 0);
    return { token: res.token, role: res.role ?? "admin", username: res.username ?? username };
}

export async function dolaListAccounts(base: string, token: string) {
    const res = await request<{ accounts?: DolaAccount[] }>(base, "/api/admin/accounts", token);
    return res.accounts ?? [];
}

export async function dolaListJobs(base: string, token: string) {
    const res = await request<{ jobs?: Record<string, DolaJob> }>(base, "/api/admin/jobs", token);
    return res.jobs ?? {};
}

export async function dolaStartDoubaoQr(base: string, token: string, name: string) {
    return request<{ ok?: boolean; job?: string }>(base, "/api/admin/accounts", token, {
        method: "POST",
        body: { site: "doubao", login_method: "qr", name, proxy_id: null },
    });
}

/** 豆包「抖音一键登录」：服务端打开 open.douyin.com 授权页并把二维码推给 App */
export async function dolaStartDoubaoDouyin(base: string, token: string, name: string) {
    return request<{ ok?: boolean; job?: string }>(base, "/api/admin/accounts", token, {
        method: "POST",
        body: { site: "doubao", login_method: "douyin", name, proxy_id: null },
    });
}

/** 豆包「飞书一键登录」：服务端打开 accounts.feishu.cn 授权页并截图二维码推给 App */
export async function dolaStartDoubaoFeishu(base: string, token: string, name: string) {
    return request<{ ok?: boolean; job?: string }>(base, "/api/admin/accounts", token, {
        method: "POST",
        body: { site: "doubao", login_method: "feishu", name, proxy_id: null },
    });
}

/** 豆包「抖音一键登录」：把 App 里拿到的抖音 OAuth 授权码交给 dola-pool 换豆包登录态 */
export async function dolaStartDoubaoDouyinCode(base: string, token: string, name: string, code: string) {
    return request<{ ok?: boolean; job?: string }>(base, "/api/admin/accounts", token, {
        method: "POST",
        body: { site: "doubao", login_method: "douyin_code", name, code },
    });
}

/** 豆包「通过 Apple 登录」：dola-pool 加载 Apple 官方组件，用 Apple 账号密码授权 */
export async function dolaStartDoubaoApple(base: string, token: string, name: string, email: string, password: string) {
    return request<{ ok?: boolean; job?: string }>(base, "/api/admin/accounts", token, {
        method: "POST",
        body: { site: "doubao", login_method: "apple", name, email, password, proxy_id: null },
    });
}

/** 豆包手机号 + 短信验证码登录（dola-pool 用浏览器走官网手机号流程） */
export async function dolaStartDoubaoPhone(base: string, token: string, name: string, phone: string) {
    return request<{ ok?: boolean; job?: string }>(base, "/api/admin/accounts", token, {
        method: "POST",
        body: { site: "doubao", login_method: "phone", name, phone },
    });
}

/** 豆包 Cookie 导入登录（官网已登录浏览器导出的 Cookie JSON） */
export async function dolaStartDoubaoCookie(base: string, token: string, name: string, cookies: string) {
    return request<{ ok?: boolean; job?: string }>(base, "/api/admin/accounts", token, {
        method: "POST",
        body: { site: "doubao", login_method: "cookie", name, cookies },
    });
}

/** 提交登录挑战：手机号登录的 6 位短信验证码 */
export async function dolaAnswerLogin(base: string, token: string, name: string, challengeId: string, code: string) {
    return request<{ ok?: boolean }>(base, `/api/admin/jobs/${encodeURIComponent(name)}/login-answer`, token, {
        method: "POST",
        body: { challenge_id: challengeId, code },
    });
}

export async function dolaRefreshQr(base: string, token: string, name: string) {
    return request<{ ok?: boolean }>(base, `/api/admin/jobs/${encodeURIComponent(name)}/login-refresh`, token, {
        method: "POST",
        body: {},
    });
}

export async function dolaCancelLogin(base: string, token: string, name: string) {
    return request<{ ok?: boolean }>(base, `/api/admin/jobs/${encodeURIComponent(name)}/login-cancel`, token, {
        method: "POST",
        body: {},
    });
}

/** 设为/取消优先账号（号池派任务时优先选它） */
export async function dolaPreferAccount(base: string, token: string, name: string, preferred: boolean) {
    return request<{ ok?: boolean; preferred?: string | null }>(
        base,
        `/api/admin/accounts/${encodeURIComponent(name)}/prefer`,
        token,
        { method: "POST", body: { preferred } },
    );
}

/** 启用/停用某个账号（停用后不参与号池派单） */
export async function dolaSetAccountScheduling(base: string, token: string, name: string, scheduling: boolean) {
    return request<{ ok?: boolean }>(base, `/api/admin/accounts/${encodeURIComponent(name)}`, token, {
        method: "PATCH",
        body: { scheduling },
    });
}

/** 下一个账号名：acc1、acc2……跳过已有账号名 */
export function nextDolaAccountName(accounts: DolaAccount[]): string {
    const used = new Set(accounts.map((row) => row.name));
    for (let i = 1; i < 100; i += 1) {
        const name = `acc${i}`;
        if (!used.has(name)) return name;
    }
    return `doubao${Date.now().toString(36)}`;
}

/* ---------------- 豆包 App 原生授权（Open Platform Applink OAuth） ---------------- */

export type DoubaoOpenStart = {
    ok: boolean;
    applink?: string;
    authorize_url?: string;
    state?: string;
    redirect_uri?: string;
    scope?: string;
    missing?: string[];
    message?: string;
};

export async function dolaDoubaoOpenStart(base: string, token: string) {
    return request<DoubaoOpenStart>(base, "/api/admin/doubao-open/oauth/start", token, { method: "POST" });
}

export type DoubaoOpenExchange = {
    ok: boolean;
    user?: Record<string, unknown>;
    user_error?: string;
    expires_at?: number;
    scope?: string;
};

export async function dolaDoubaoOpenExchange(base: string, token: string, code: string, state: string) {
    return request<DoubaoOpenExchange>(base, "/api/admin/doubao-open/oauth/exchange", token, {
        method: "POST",
        body: { code, state },
    });
}

export type DoubaoOpenStatus = {
    ok: boolean;
    logged_in?: boolean;
    user?: Record<string, unknown>;
    expires_at?: number;
    expired?: boolean;
    scope?: string;
    has_refresh_token?: boolean;
    missing?: string[];
};

export async function dolaDoubaoOpenStatus(base: string, token: string) {
    return request<DoubaoOpenStatus>(base, "/api/admin/doubao-open/oauth/status", token);
}
