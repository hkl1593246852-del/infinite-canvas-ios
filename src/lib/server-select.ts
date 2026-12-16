import { useAppStore } from "./store";

/** 补协议：用户常直接粘域名，缺 https:// 时 fetch 会直接失败 */
export function normalizeServerUrl(raw: string, fallbackScheme: "http" | "https" = "https"): string {
    const value = (raw ?? "").trim();
    if (!value) return "";
    if (/^https?:\/\//i.test(value)) return value.replace(/\/+$/, "");
    return `${fallbackScheme}://${value.replace(/\/+$/, "")}`;
}

/** 局域网/外网探测结果缓存：避免每个请求都 ping 一次 */
let cachedAt = 0;
let cachedUrl = "";
const PROBE_CACHE_MS = 25_000;
/** 非强制探测的并发合并：不设超时后可能一次探测要等很久，避免每 20 秒叠加一堆请求 */
let probeInFlight: Promise<string> | null = null;

/** 打一下 /api/settings，能拿到响应（含 4xx）就算这个地址可达；不设超时，外网慢也等它回来 */
async function canReach(base: string): Promise<boolean> {
    try {
        const res = await fetch(`${base.replace(/\/+$/, "")}/api/settings`, {
            headers: { Accept: "application/json" },
        });
        return res.status < 500;
    } catch {
        return false;
    }
}

async function pickServer(force: boolean): Promise<string> {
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
    } else if (lan && wan) {
        // 两个地址同时探，不设超时；局域网通就优先局域网，否则落外网
        const [lanOk, wanOk] = await Promise.all([canReach(lan), canReach(wan)]);
        picked = lanOk ? lan : wanOk ? wan : wan;
    } else {
        // 只配了一个地址，直接用，省去探测等待
        picked = lan || wan || legacy;
    }

    cachedAt = Date.now();
    cachedUrl = picked;
    if (picked && picked !== state.serverUrl) {
        useAppStore.getState().setServerUrl(picked);
    }
    return picked;
}

/**
 * 选出当前该用的画布服务器地址并写回 store.serverUrl。
 * auto 模式下局域网与外网同时探测（不设超时），局域网可达就优先局域网，否则用外网。
 */
export function syncServerUrl(force = false): Promise<string> {
    if (!force && probeInFlight) return probeInFlight;
    const task = pickServer(force);
    if (!force) {
        probeInFlight = task;
        void task.finally(() => {
            if (probeInFlight === task) probeInFlight = null;
        });
    }
    return task;
}

/** 当前生效地址（不触发探测，只读 store） */
export function currentServerUrl(): string {
    return useAppStore.getState().serverUrl;
}
