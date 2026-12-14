import { useAppStore } from "./store";

/** 补协议：用户常直接粘域名，缺 https:// 时 fetch 会直接失败 */
export function normalizeServerUrl(raw: string, fallbackScheme: "http" | "https" = "https"): string {
    const value = (raw ?? "").trim();
    if (!value) return "";
    if (/^https?:\/\//i.test(value)) return value.replace(/\/+$/, "");
    return `${fallbackScheme}://${value.replace(/\/+$/, "")}`;
}

/** 局域网探测结果缓存：避免每个请求都 ping 一次 */
let cachedAt = 0;
let cachedUrl = "";
const PROBE_CACHE_MS = 25_000;
const PROBE_TIMEOUT_MS = 1800;

/** 打一下 /api/settings，能拿到响应（含 4xx）就算这个地址可达 */
async function canReach(base: string): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
        const res = await fetch(`${base.replace(/\/+$/, "")}/api/settings`, { signal: controller.signal });
        return res.status < 500;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * 选出当前该用的画布服务器地址并写回 store.serverUrl。
 * auto 模式下先探局域网（同一个 Wi-Fi 时几十毫秒就通），探不到再用外网隧道地址。
 */
export async function syncServerUrl(force = false): Promise<string> {
    const state = useAppStore.getState();
    const lan = normalizeServerUrl(state.serverUrlLan ?? "", "http");
    const wan = normalizeServerUrl(state.serverUrlWan ?? "", "https");
    const legacy = normalizeServerUrl(state.serverUrl ?? "", "http");

    let picked: string;
    if (state.serverMode === "lan") {
        picked = lan || legacy || wan;
    } else if (state.serverMode === "wan") {
        picked = wan || legacy || lan;
    } else if (!lan && !wan) {
        picked = legacy;
    } else if (!force && cachedUrl && Date.now() - cachedAt < PROBE_CACHE_MS && (cachedUrl === lan || cachedUrl === wan)) {
        picked = cachedUrl;
    } else if (lan && (await canReach(lan))) {
        picked = lan;
    } else {
        picked = wan || lan || legacy;
    }

    cachedAt = Date.now();
    cachedUrl = picked;
    if (picked && picked !== state.serverUrl) {
        useAppStore.getState().setServerUrl(picked);
    }
    return picked;
}

/** 当前生效地址（不触发探测，只读 store） */
export function currentServerUrl(): string {
    return useAppStore.getState().serverUrl;
}
