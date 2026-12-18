import AsyncStorage from "@react-native-async-storage/async-storage";
import { fetch as expoFetch } from "expo/fetch";

import { ApiError, apiRequest } from "./api";
import { ensureDolaVideoKey } from "./dola-video";

const norm = (base: string) => base.trim().replace(/\/+$/, "");

export type CatalogEndpoint = { base: string; key: string };

function qs(params: Record<string, string | number | string[] | undefined>) {
    const usp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
        if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) continue;
        if (Array.isArray(v)) v.forEach((x) => usp.append(k, x));
        else usp.append(k, String(v));
    }
    const s = usp.toString();
    return s ? `?${s}` : "";
}

/* ---------------- 提示词库 ---------------- */

export type PromptItem = {
    id: string;
    title: string;
    coverUrl: string;
    prompt: string;
    tags: string[];
    category: string;
    githubUrl: string;
    preview: string;
    createdAt: string;
    updatedAt: string;
};

export type PagedResponse<T> = {
    items: T[];
    tags: string[];
    categories: string[];
    total: number;
};

export function fetchPrompts(
    baseUrl: string,
    q: { keyword?: string; category?: string; tag?: string[]; page?: number; pageSize?: number } = {},
) {
    return apiRequest<PagedResponse<PromptItem>>(baseUrl, `/api/prompts${qs({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 20 })}`);
}

/* ---------------- 素材库 ---------------- */

export type AssetLibraryItem = {
    id: string;
    title: string;
    type: "text" | "image" | "video" | "audio";
    coverUrl: string;
    tags: string[];
    category: string;
    description: string;
    content: string;
    url: string;
    createdAt: string;
    updatedAt: string;
};

export type AssetLibraryResponse = {
    items: AssetLibraryItem[];
    tags: string[];
    categories: string[];
    total: number;
};

export type AssetLibraryQuery = {
    keyword?: string;
    type?: string;
    category?: string;
    tag?: string[];
    page?: number;
    pageSize?: number;
};

export function fetchAssets(baseUrl: string, q: AssetLibraryQuery = {}) {
    return apiRequest<AssetLibraryResponse>(baseUrl, `/api/assets${qs(q)}`);
}

export type MyAsset = {
    id: string;
    title?: string;
    kind?: "text" | "image" | "video" | "audio";
    type?: "text" | "image" | "video" | "audio";
    data?: { content?: string; dataUrl?: string; url?: string; storageKey?: string; width?: number; height?: number; bytes?: number; mimeType?: string; durationMs?: number };
    content?: string;
    url?: string;
    coverUrl?: string;
    storageKey?: string;
    tags?: string[];
    category?: string;
    createdAt?: string;
};

export function normalizeMyAsset(asset: MyAsset): MyAsset {
    const kind = asset.kind ?? asset.type ?? "text";
    const content = asset.data?.content ?? asset.content;
    const url = asset.data?.dataUrl ?? asset.data?.url ?? asset.url;
    return { ...asset, kind, type: kind, content, url, storageKey: asset.data?.storageKey ?? asset.storageKey, coverUrl: asset.coverUrl || (kind === "image" ? url : undefined) };
}

export function toStoredMyAsset(asset: MyAsset): MyAsset {
    const normalized = normalizeMyAsset(asset);
    const { type: _type, content, url, storageKey, ...stored } = normalized;
    const kind = stored.kind ?? "text";
    const data = kind === "text"
        ? { ...(stored.data ?? {}), content: content ?? "" }
        : { ...(stored.data ?? {}), ...(kind === "image" ? { dataUrl: url ?? "" } : { url: url ?? "" }), ...(storageKey ? { storageKey } : {}) };
    return { ...stored, kind, data };
}

export function fetchMyAssets(baseUrl: string, token: string) {
    return apiRequest<{ assets: MyAsset[] }>(baseUrl, "/api/v1/user-data/assets", { token });
}

/** 把一条素材（图片/视频/文本）追加进「我的素材」，整表提交 */
export async function saveMyAsset(baseUrl: string, token: string, item: Omit<MyAsset, "id"> & { id?: string }) {
    const current = await fetchMyAssets(baseUrl, token);
    const now = new Date().toISOString();
    const next: MyAsset[] = [
        {
            ...item,
            id: item.id || `asset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            tags: item.tags ?? [],
            category: item.category ?? "画布",
            createdAt: item.createdAt || now,
        },
        ...(current.assets ?? []),
    ];
    return apiRequest<unknown>(baseUrl, "/api/v1/user-data/assets", {
        method: "POST",
        token,
        timeoutMs: 40000,
        body: { data: { assets: next.map(toStoredMyAsset) } },
    });
}

/* ---------------- Agent Skill ---------------- */

export type AgentSkill = {
    id: string;
    source: "system" | "user";
    name: string;
    description: string;
    content: string;
    enabled: boolean;
};

export function fetchAgentSkills(baseUrl: string) {
    return apiRequest<AgentSkill[]>(baseUrl, "/api/agent-skills");
}

export function fetchUserAgentSkills(baseUrl: string, token: string) {
    return apiRequest<AgentSkill[]>(baseUrl, "/api/v1/agent-skills", { token });
}

export function saveUserAgentSkill(baseUrl: string, token: string, skill: { name: string; content: string; description?: string }) {
    return apiRequest<AgentSkill>(baseUrl, "/api/v1/agent-skills", { method: "POST", token, body: skill });
}

/* ---------------- 模型目录 ---------------- */

export type CatalogModel = {
    model_name: string;
    supported_endpoint_types?: string[];
    tags?: string;
    quota_type?: number;
};

export type Catalog = {
    pricing: CatalogModel[];
    groupRatio?: Record<string, number>;
    status?: Record<string, unknown>;
    fetchedAt?: string;
};

/** 单把 key 探测 /v1/models */
async function fetchModelIds(baseUrl: string, apiKey: string): Promise<string[]> {
    const response = await fetch(`${norm(baseUrl)}/v1/models`, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
    });
    const text = await response.text();
    if (!response.ok) throw new ApiError(text.slice(0, 240) || `HTTP ${response.status}`, response.status);
    const payload = JSON.parse(text) as { data?: { id?: string }[] };
    return (payload.data ?? []).map(({ id }) => id ?? "").filter(Boolean);
}

/**
 * 模型目录。中转站常按分组隔离：图片 key 只看到图片模型、文本 key 只看到对话模型，
 * 甚至每种能力走不同的地址。传多个 { base, key } 端点时逐个探测再合并。
 */
/** 模型目录缓存：中转站每次都要打 3 个 /v1/models，往返很慢，这里内存 + 磁盘各存一份 */
const CATALOG_TTL_MS = 10 * 60 * 1000;
const catalogMemory = new Map<string, { at: number; catalog: Catalog }>();

function endpointsHash(rows: CatalogEndpoint[]) {
    return rows.map((r) => `${r.base}|${r.key.slice(-6)}`).join(",");
}

async function readCatalogCache(hash: string): Promise<Catalog | null> {
    const hit = catalogMemory.get(hash);
    if (hit && Date.now() - hit.at < CATALOG_TTL_MS) return hit.catalog;
    try {
        const raw = await AsyncStorage.getItem(`infinite-canvas:catalog:${hash}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { at: number; catalog: Catalog };
        if (Date.now() - parsed.at > CATALOG_TTL_MS) return null;
        catalogMemory.set(hash, parsed);
        return parsed.catalog;
    } catch {
        return null;
    }
}

async function writeCatalogCache(hash: string, catalog: Catalog) {
    catalogMemory.set(hash, { at: Date.now(), catalog });
    try {
        await AsyncStorage.setItem(`infinite-canvas:catalog:${hash}`, JSON.stringify({ at: Date.now(), catalog }));
    } catch {
        /* 缓存写失败不影响主流程 */
    }
}

export async function fetchCatalog(endpoints: CatalogEndpoint[] | string, apiKey?: string | string[]): Promise<Catalog> {
    let rows: CatalogEndpoint[];
    if (Array.isArray(endpoints)) {
        rows = endpoints;
    } else {
        const list = Array.isArray(apiKey) ? apiKey : apiKey ? [apiKey] : [];
        rows = [...new Set(list.map((k) => k.trim()).filter(Boolean))].map((key) => ({ base: endpoints, key }));
        if (!rows.length) rows = [{ base: endpoints, key: "" }];
    }
    const hash = endpointsHash(rows);
    const cached = await readCatalogCache(hash);
    if (cached) return cached;
    const buckets = await Promise.all(rows.map((row) => fetchModelIds(row.base, row.key).catch(() => [] as string[])));
    const ids = [...new Set(buckets.flat())];
    if (!ids.length) {
        // 全部失败时把第一个真实错误抛出来，方便判断是地址错还是 key 错
        if (rows.length) await fetchModelIds(rows[0].base, rows[0].key);
        return { pricing: [] };
    }
    const result: Catalog = {
        pricing: ids
            .map((id) => ({
                model_name: id,
                tags: /video|veo|kling|sora|runway|pika|hailuo|wan|seedance/i.test(id)
                    ? "视频"
                    : /tts|speech|audio|voice/i.test(id)
                      ? "音频"
                      : /image|dall|flux|seedream|qwen-image|gpt-image/i.test(id)
                        ? "图片"
                        : "文本",
            }))
            .filter((model) => model.model_name),
    };
    void writeCatalogCache(hash, result);
    return result;
}

export function pickVideoModels(catalog: Catalog | null): string[] {
    if (!catalog?.pricing) return [];
    return catalog.pricing
        .filter((m) => (m.tags ?? "").includes("视频") || /video|veo|kling|sora|runway|pika|hailuo|wan|seedance/i.test(m.model_name))
        .map((m) => m.model_name)
        .slice(0, 60);
}

export function pickImageModels(catalog: Catalog | null): string[] {
    if (!catalog?.pricing) return [];
    return catalog.pricing
        .filter((m) => (m.tags ?? "").includes("图片") || /image|dall|flux|seedream|qwen-image|gpt-image/i.test(m.model_name))
        .map((m) => m.model_name)
        .slice(0, 60);
}

export function pickAudioModels(catalog: Catalog | null): string[] {
    if (!catalog?.pricing) return [];
    return catalog.pricing
        .filter((m) => (m.tags ?? "").includes("音频") || /tts|speech|audio|voice/i.test(m.model_name))
        .map((m) => m.model_name)
        .slice(0, 60);
}

export function pickTextModels(catalog: Catalog | null): string[] {
    if (!catalog?.pricing) return [];
    return catalog.pricing
        .filter((m) => (m.tags ?? "").includes("文本") || /gpt-4|gpt-5|claude|gemini|deepseek|qwen|glm|grok/i.test(m.model_name))
        .map((m) => m.model_name)
        .slice(0, 60);
}

/* ---------------- 视频任务（直连 GouGouAPI） ---------------- */

export type VideoTaskResult = {
    id?: string;
    status?: string;
    progress?: number;
    url?: string;
    video_url?: string;
    error?: string;
    message?: string;
    [key: string]: unknown;
};

function videoApiError(text: string, status: number) {
    if (/no account in pool/i.test(text)) {
        return "豆包视频号池为空：打开 设置 → 豆包账号登录，完成登录后即加入号池。";
    }
    return text.slice(0, 240) || `HTTP ${status}`;
}

export async function submitVideo(params: {
    fitBaseUrl: string;
    fitKey: string;
    model: string;
    prompt: string;
    size?: string;
    duration?: string;
    image?: string;
    ratio?: string;
    resolution?: string;
}): Promise<VideoTaskResult> {
    const body: Record<string, unknown> = {
        model: params.model,
        prompt: params.prompt,
    };
    if (params.size) body.size = params.size;
    if (params.duration) body.duration = params.duration;
    if (params.image) body.image = params.image;
    if (/seedance/i.test(params.model)) {
        if (params.ratio) body.ratio = params.ratio;
        if (params.resolution) body.resolution = params.resolution;
    }

    const key = (params.fitKey ?? "").trim() || (await ensureDolaVideoKey(params.fitBaseUrl));
    const res = await fetch(`${norm(params.fitBaseUrl)}/v1/videos`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(key ? { Authorization: `Bearer ${key}` } : {}),
        },
        body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new ApiError(videoApiError(text, res.status), res.status);
    return JSON.parse(text) as VideoTaskResult;
}

export async function pollVideo(params: {
    fitBaseUrl: string;
    fitKey: string;
    id: string;
    model?: string;
}): Promise<VideoTaskResult> {
    const url = `${norm(params.fitBaseUrl)}/v1/videos/${encodeURIComponent(params.id)}${params.model ? `?model=${encodeURIComponent(params.model)}` : ""}`;
    const key = (params.fitKey ?? "").trim() || (await ensureDolaVideoKey(params.fitBaseUrl));
    const res = await fetch(url, { headers: key ? { Authorization: `Bearer ${key}` } : undefined });
    const text = await res.text();
    if (!res.ok) throw new ApiError(videoApiError(text, res.status), res.status);
    return JSON.parse(text) as VideoTaskResult;
}

/* ---------------- 文本对话（直连 GouGouAPI） ---------------- */

export type ChatContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string | ChatContentPart[] };

export type ChatOptions = {
    fitBaseUrl: string;
    fitKey: string;
    model: string;
    messages: ChatMessage[];
    temperature?: number;
    /** 官方 Agent 设置：chat = /v1/chat/completions，responses = /v1/responses */
    apiMode?: "chat" | "responses";
    /** 流式读取；onDelta 会在每个增量到达时被调用 */
    stream?: boolean;
    onDelta?: (chunk: string, full: string) => void;
};

function flattenMessageText(messages: ChatMessage[]) {
    return messages.map((m) => ({ role: m.role, content: m.content }));
}

/** /v1/responses 的返回形状：output[].content[].text */
function readResponsesText(json: unknown): string {
    const payload = json as {
        output_text?: string;
        output?: { content?: { type?: string; text?: string }[] }[];
    };
    if (typeof payload.output_text === "string" && payload.output_text) return payload.output_text;
    const parts: string[] = [];
    (payload.output ?? []).forEach((item) => {
        (item.content ?? []).forEach((part) => {
            if (typeof part.text === "string") parts.push(part.text);
        });
    });
    return parts.join("");
}

function sseChunkFromData(data: string): string {
    if (!data || data === "[DONE]") return "";
    try {
        const evt = JSON.parse(data) as {
            choices?: { delta?: { content?: string } }[];
            delta?: string;
            type?: string;
            text?: string;
        };
        const chunk =
            evt.choices?.[0]?.delta?.content ??
            evt.delta ??
            (evt.type === "response.output_text.delta" ? evt.text : "");
        return chunk ?? "";
    } catch {
        return "";
    }
}

/** 读取 SSE 流，把增量拼起来；解析不了的行直接跳过 */
async function readSse(res: Response, onDelta?: (chunk: string, full: string) => void): Promise<string> {
    const reader = res.body?.getReader?.();
    if (!reader) {
        const raw = (await res.text()).trim();
        if (!raw) return "";
        let full = "";
        for (const rawLine of raw.split("\n")) {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) continue;
            const chunk = sseChunkFromData(line.slice(5).trim());
            if (chunk) {
                full += chunk;
                onDelta?.(chunk, full);
            }
        }
        return full || raw;
    }
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith("data:")) continue;
            const chunk = sseChunkFromData(line.slice(5).trim());
            if (chunk) {
                full += chunk;
                onDelta?.(chunk, full);
            }
        }
    }
    const tail = buffer.trim();
    if (tail.startsWith("data:")) {
        const chunk = sseChunkFromData(tail.slice(5).trim());
        if (chunk) {
            full += chunk;
            onDelta?.(chunk, full);
        }
    }
    return full;
}

/**
 * 文本对话。按官方 CanvasAgentConfig 的 textApiMode / textStreaming 走：
 * chat → /v1/chat/completions，responses → /v1/responses；stream 打开时逐字回调。
 */
export async function chatCompletion(params: ChatOptions): Promise<string> {
    const base = norm(params.fitBaseUrl);
    const apiMode = params.apiMode ?? "chat";
    const stream = params.stream === true;
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${params.fitKey}` };
    // 流式 SSE 需要可读取 ReadableStream 的 fetch；React Native 的全局 fetch 拿不到 reader
    const httpFetch = (stream ? expoFetch : fetch) as typeof fetch;

    if (apiMode === "responses") {
        const body: Record<string, unknown> = {
            model: params.model,
            input: flattenMessageText(params.messages),
            stream,
        };
        const res = await httpFetch(`${base}/v1/responses`, {
            method: "POST",
            headers,
            body: JSON.stringify(body),
        });
        if (!res.ok) {
            const text = await res.text();
            throw new ApiError(text.slice(0, 240) || `HTTP ${res.status}`, res.status);
        }
        if (stream) return readSse(res, params.onDelta);
        const text = await res.text();
        return readResponsesText(JSON.parse(text)) || "";
    }

    const res = await httpFetch(`${base}/v1/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
            model: params.model,
            messages: params.messages,
            temperature: params.temperature ?? 0.7,
            stream,
        }),
    });
    if (!res.ok) {
        const text = await res.text();
        throw new ApiError(text.slice(0, 240) || `HTTP ${res.status}`, res.status);
    }
    if (stream) return readSse(res, params.onDelta);
    const text = await res.text();
    const json = JSON.parse(text) as { choices?: { message?: { content?: string } }[] };
    return json.choices?.[0]?.message?.content ?? "";
}

/** 覆盖保存「我的素材」：先读现有，追加后整表提交（与网页端同一接口） */
export async function saveImageAsMyAsset(
    baseUrl: string,
    token: string,
    item: { title: string; url: string; tags?: string[]; category?: string },
) {
    const current = await fetchMyAssets(baseUrl, token);
    const list = current.assets ?? [];
    const next = [
        {
            id: `asset-${Date.now().toString(36)}`,
            title: item.title.slice(0, 40),
            kind: "image" as const,
            data: { dataUrl: item.url, width: 0, height: 0, bytes: 0, mimeType: "image/*" },
            coverUrl: item.url,
            tags: item.tags ?? [],
            category: item.category ?? "画布",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        },
        ...list,
    ];
    return apiRequest<unknown>(baseUrl, "/api/v1/user-data/assets", {
        method: "POST",
        body: { data: { assets: next.map(toStoredMyAsset) } },
        token,
        timeoutMs: 40000,
    });
}
