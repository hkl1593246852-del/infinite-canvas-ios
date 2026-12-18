/** 豆包视频：客户端只带画布服务器 /api/dola 地址，API Key 由 dola-pool 管理面板自动发放 */

const DOLA_BASE_RE = /\/api\/dola(?:\/|$)/i;

type AdminKeyRow = { key?: string; enabled?: boolean | number; expires_at?: number };
type KeysResult = { keys?: AdminKeyRow[]; created?: AdminKeyRow };

async function readJson<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, {
        ...init,
        headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    });
    const text = await res.text();
    if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
    return (text ? JSON.parse(text) : {}) as T;
}

function usableKey(rows: AdminKeyRow[] | undefined): string {
    const now = Date.now() / 1000;
    const row = (rows ?? []).find(
        (item) =>
            typeof item.key === "string" &&
            item.key &&
            item.enabled !== false &&
            item.enabled !== 0 &&
            (!item.expires_at || item.expires_at > now),
    );
    return row?.key ?? "";
}

async function provisionDolaKey(baseUrl: string): Promise<string> {
    const base = baseUrl.trim().replace(/\/+$/, "");
    try {
        const listed = await readJson<KeysResult>(`${base}/api/admin/keys`);
        const found = usableKey(listed.keys);
        if (found) return found;
    } catch {
        /* 面板接口需要管理会话；下面的创建请求会给出明确错误 */
    }
    const created = await readJson<KeysResult>(`${base}/api/admin/keys`, {
        method: "POST",
        body: JSON.stringify({ name: "Infinite Canvas iOS" }),
    });
    const key = usableKey([created.created ?? {}]);
    if (!key) throw new Error("dola-pool 未返回可用的 API Key");
    return key;
}

const pendingKeys = new Map<string, Promise<string>>();

/** 豆包通道没填 Key 时，自动向 dola-pool 申请一把（已有可用 Key 就直接复用） */
export function ensureDolaVideoKey(baseUrl: string): Promise<string> {
    if (!DOLA_BASE_RE.test(baseUrl.trim())) return Promise.resolve("");
    const base = baseUrl.trim().replace(/\/+$/, "");
    let pending = pendingKeys.get(base);
    if (!pending) {
        pending = provisionDolaKey(base).catch((error) => {
            pendingKeys.delete(base);
            throw error;
        });
        pendingKeys.set(base, pending);
    }
    return pending;
}
