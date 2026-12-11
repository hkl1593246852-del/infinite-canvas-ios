import { ApiError, apiRequest } from "./api";

const norm = (base: string) => base.trim().replace(/\/+$/, "");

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

export function fetchAssets(
    baseUrl: string,
    q: { keyword?: string; type?: string; category?: string; tag?: string[]; page?: number; pageSize?: number } = {},
) {
    return apiRequest<PagedResponse<AssetLibraryItem>>(baseUrl, `/api/assets${qs({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 20 })}`);
}

export type MyAsset = {
    id: string;
    title?: string;
    type: "text" | "image" | "video" | "audio";
    content?: string;
    url?: string;
    coverUrl?: string;
    storageKey?: string;
    tags?: string[];
    category?: string;
    createdAt?: string;
};

export function fetchMyAssets(baseUrl: string, token: string) {
    return apiRequest<{ assets: MyAsset[] }>(baseUrl, "/api/v1/user-data/assets", { token });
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

export function fetchCatalog(baseUrl: string) {
    return apiRequest<Catalog>(baseUrl, "/api/fit/catalog");
}

export function pickVideoModels(catalog: Catalog | null): string[] {
    if (!catalog?.pricing) return [];
    return catalog.pricing
        .filter((m) => (m.tags ?? "").includes("视频") || /video|veo|kling|sora|runway|pika|hailuo|wan/i.test(m.model_name))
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

export async function submitVideo(params: {
    fitBaseUrl: string;
    fitKey: string;
    model: string;
    prompt: string;
    size?: string;
    duration?: string;
    image?: string;
}): Promise<VideoTaskResult> {
    const body: Record<string, unknown> = {
        model: params.model,
        prompt: params.prompt,
    };
    if (params.size) body.size = params.size;
    if (params.duration) body.duration = params.duration;
    if (params.image) body.image = params.image;

    const res = await fetch(`${norm(params.fitBaseUrl)}/v1/videos`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${params.fitKey}` },
        body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) throw new ApiError(text.slice(0, 240) || `HTTP ${res.status}`, res.status);
    return JSON.parse(text) as VideoTaskResult;
}

export async function pollVideo(params: {
    fitBaseUrl: string;
    fitKey: string;
    id: string;
    model?: string;
}): Promise<VideoTaskResult> {
    const url = `${norm(params.fitBaseUrl)}/v1/videos/${encodeURIComponent(params.id)}${params.model ? `?model=${encodeURIComponent(params.model)}` : ""}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${params.fitKey}` } });
    const text = await res.text();
    if (!res.ok) throw new ApiError(text.slice(0, 240) || `HTTP ${res.status}`, res.status);
    return JSON.parse(text) as VideoTaskResult;
}

/* ---------------- 文本对话（直连 GouGouAPI） ---------------- */

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export async function chatCompletion(params: {
    fitBaseUrl: string;
    fitKey: string;
    model: string;
    messages: ChatMessage[];
    temperature?: number;
}): Promise<string> {
    const res = await fetch(`${norm(params.fitBaseUrl)}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${params.fitKey}` },
        body: JSON.stringify({
            model: params.model,
            messages: params.messages,
            temperature: params.temperature ?? 0.7,
            stream: false,
        }),
    });
    const text = await res.text();
    if (!res.ok) throw new ApiError(text.slice(0, 240) || `HTTP ${res.status}`, res.status);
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
            type: "image" as const,
            url: item.url,
            coverUrl: item.url,
            tags: item.tags ?? [],
            category: item.category ?? "画布",
            content: "",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        },
        ...list,
    ];
    return apiRequest<unknown>(baseUrl, "/api/v1/user-data/assets", {
        method: "POST",
        body: { data: next },
        token,
        timeoutMs: 40000,
    });
}
