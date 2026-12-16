import type { ApiEnvelope, AuthSession, AuthUser, CanvasProject } from "./types";

export class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
        super(message);
        this.name = "ApiError";
        this.status = status;
    }
}

type RequestOptions = {
    method?: "GET" | "POST" | "DELETE";
    body?: unknown;
    token?: string | null;
    timeoutMs?: number;
    /** 网络类错误的重试次数（服务端明确返回错误时不重试） */
    retries?: number;
};

function normalizeBase(base: string) {
    return base.trim().replace(/\/+$/, "");
}

async function apiRequestOnce<T>(baseUrl: string, path: string, options: RequestOptions = {}): Promise<T> {
    const { method = "GET", body, token, timeoutMs = 20000 } = options;
    if (!baseUrl.trim()) {
        throw new ApiError("还没填画布服务器地址，去「设置 → 画布服务器」填一个手机能访问的地址", 0);
    }
    const url = `${normalizeBase(baseUrl)}${path.startsWith("/") ? path : `/${path}`}`;
    // timeoutMs <= 0 时不设上限：外网比局域网慢，加载/保存画布给足时间
    const controller = timeoutMs > 0 ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
        const res = await fetch(url, {
            method,
            signal: controller?.signal,
            headers: {
                Accept: "application/json",
                ...(body ? { "Content-Type": "application/json" } : {}),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
        });

        const text = await res.text();
        let payload: ApiEnvelope<T> | null = null;
        try {
            payload = text ? (JSON.parse(text) as ApiEnvelope<T>) : null;
        } catch {
            payload = null;
        }

        if (!res.ok) {
            const msg = payload?.msg || (text ? text.slice(0, 160) : `HTTP ${res.status}`);
            throw new ApiError(msg, res.status);
        }
        if (!payload) throw new ApiError("接口返回格式异常", res.status);
        if (typeof payload.code === "number" && payload.code !== 0) {
            throw new ApiError(payload.msg || "接口返回失败", res.status);
        }
        return payload.data;
    } catch (error) {
        if (error instanceof ApiError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        const name = error instanceof Error ? error.name : "";
        // Expo 的原生 fetch 被打断时报的是 FetchRequestCanceledException，不是 AbortError
        if (name === "AbortError" || /abort|cancel/i.test(message)) {
            throw new ApiError("请求超时或被打断，检查服务器地址与网络", 0);
        }
        throw new ApiError(error instanceof Error ? `连接失败：${message}` : "连接失败，检查服务器地址", 0);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/**
 * 统一入口：网络抖动时自动重试（WARP / 隧道刚连上时首批请求常被重置）。
 * 服务端有明确响应的错误（status > 0）不重试，避免重复提交。
 */
export async function apiRequest<T>(baseUrl: string, path: string, options: RequestOptions = {}): Promise<T> {
    const attempts = Math.max(1, (options.retries ?? 0) + 1);
    let lastError: unknown;
    for (let i = 0; i < attempts; i++) {
        try {
            return await apiRequestOnce<T>(baseUrl, path, options);
        } catch (error) {
            lastError = error;
            if (error instanceof ApiError && error.status > 0) throw error;
            if (i < attempts - 1) {
                await new Promise((resolve) => setTimeout(resolve, 700));
            }
        }
    }
    throw lastError instanceof Error ? lastError : new Error("连接失败");
}
export function login(baseUrl: string, username: string, password: string) {
    return apiRequest<AuthSession>(baseUrl, "/api/auth/login", {
        method: "POST",
        body: { username, password },
    });
}

export function fetchCurrentUser(baseUrl: string, token: string) {
    // 外网加载慢，账号信息跟随画布加载一起等待，不设超时
    return apiRequest<AuthUser>(baseUrl, "/api/auth/me", { token, timeoutMs: 0 });
}

export function listCanvasProjects(baseUrl: string, token: string) {
    // 画布列表要拉全部节点，外网弱网下 45s 也可能被打断，这里不设超时
    return apiRequest<CanvasProject[]>(baseUrl, "/api/v1/canvas/projects", { token, timeoutMs: 0 });
}

/** 画布图片/音视频经服务端存储时，前端用这个路径取回二进制。 */
export function storageUrl(baseUrl: string, storageKey: string) {
    const base = normalizeBase(baseUrl);
    const key = storageKey.trim();
    if (/^https?:\/\//i.test(key)) return key;
    if (key.startsWith("/")) return `${base}${key}`;
    if (!key.startsWith("server:")) return "";
    const id = key.slice("server:".length);
    return id ? `${base}/api/files/${encodeURIComponent(id)}/content` : "";
}

/** 新建 / 覆盖保存一张画布（后端只认 id、createdAt、updatedAt，其余原样存 JSON）。 */
/** 把内联图片/视频上传到画布服务器的 /api/v1/files，换成 storageKey，避免项目 JSON 里塞 base64 */
export async function uploadFileToServer(baseUrl: string, token: string, uri: string, fileName?: string): Promise<string | null> {
    try {
        const FileSystem = await import("expo-file-system/legacy");
        const form = new FormData();
        const suggested = fileName || `canvas-${Date.now()}`;
        const name = /\.[a-z0-9]{2,5}$/i.test(suggested) ? suggested : `${suggested}.png`;
        const mime = /\.mp4$/i.test(name)
            ? "video/mp4"
            : /\.(mp3|m4a|wav|ogg)$/i.test(name)
              ? "audio/mpeg"
              : /\.webp$/i.test(name)
                ? "image/webp"
                : /\.jpe?g$/i.test(name)
                  ? "image/jpeg"
                  : "image/png";
        if (uri.startsWith("data:")) {
            const base64 = uri.slice(uri.indexOf(",") + 1);
            const path = `${FileSystem.cacheDirectory}${name}`;
            await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 });
            form.append("file", { uri: path, name, type: mime } as unknown as Blob);
        } else {
            form.append("file", { uri, name, type: mime } as unknown as Blob);
        }
        const res = await fetch(`${normalizeBase(baseUrl)}/api/v1/files`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: form,
        });
        if (!res.ok) return null;
        const text = await res.text();
        const payload = JSON.parse(text) as { data?: { id?: string; storageKey?: string } };
        const id = payload.data?.id ?? payload.data?.storageKey?.replace(/^server:/, "");
        return id ? `server:${id}` : null;
    } catch {
        return null;
    }
}

export function saveCanvasProject<T extends { id: string }>(baseUrl: string, token: string, project: T) {
    return apiRequest<T>(baseUrl, "/api/v1/canvas/projects", {
        method: "POST",
        body: { data: project },
        token,
        timeoutMs: 0,
        retries: 2,
    });
}

export function deleteCanvasProjects(baseUrl: string, token: string, ids: string[]) {
    return apiRequest<{ deleted: boolean }>(baseUrl, "/api/v1/canvas/projects/delete", {
        method: "POST",
        body: { ids },
        token,
    });
}

/** 直连 GouGouAPI 的图片生成（令牌只存在这台手机上，画布服务器不经手）。 */
export type ImageGenRequest = {
    fitBaseUrl: string;
    fitKey: string;
    prompt: string;
    model: string;
    size?: string;
    n?: number;
    quality?: string;
    /** 参考图（本地 uri 或 data URL），有值时走 /v1/images/edits */
    imageUris?: string[];
    /** 输出格式：png/jpeg/webp/gif/svg，官方 imageOutputFormat */
    format?: string;
};

export type ImageGenItem = {
    b64_json?: string;
    url?: string;
    revised_prompt?: string;
};

export async function generateImages(req: ImageGenRequest & { timeoutMs?: number }): Promise<ImageGenItem[]> {
    const base = normalizeBase(req.fitBaseUrl);
    const refs = (req.imageUris ?? []).filter(Boolean).slice(0, 4);
    // 出图是长请求，但必须有上限，否则界面会永远停在 loading
    const controller = new AbortController();
    const timeoutMs = req.timeoutMs ?? 240000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    // 有参考图：走 OpenAI 兼容的图生图接口
    if (refs.length) {
        const form = new FormData();
        form.append("model", req.model);
        form.append("prompt", req.prompt);
        form.append("n", String(req.n ?? 1));
        form.append("size", req.size ?? "1024x1024");
        if (req.quality) form.append("quality", req.quality);
        if (req.format) form.append("output_format", req.format);
        refs.forEach((uri, i) => {
            const extMatch = /\.(jpe?g|webp|png|gif)(?:\?|$)/i.exec(uri);
            let ext = extMatch ? extMatch[1].toLowerCase() : "png";
            let type = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/png";
            const dataMime = /^data:([^;]+)/i.exec(uri);
            if (dataMime) {
                type = dataMime[1];
                if (type === "image/jpeg") ext = "jpg";
                else if (type === "image/webp") ext = "webp";
                else if (type === "image/gif") ext = "gif";
            }
            form.append("image", { uri, name: `ref-${i}.${ext}`, type } as unknown as Blob);
        });
        try {
        const res = await fetch(`${base}/v1/images/edits`, {
            method: "POST",
            headers: { Authorization: `Bearer ${req.fitKey}` },
            body: form,
            signal: controller.signal,
        });
        const text = await res.text();
        if (!res.ok) throw new ApiError(text.slice(0, 240) || `HTTP ${res.status}`, res.status);
        const json = JSON.parse(text) as { data?: ImageGenItem[] };
        return json.data ?? [];
        } catch (error) {
            if (error instanceof ApiError) throw error;
            const msg = error instanceof Error ? error.message : String(error);
            if (/abort|cancel/i.test(msg)) throw new ApiError(`出图超时（${Math.round(timeoutMs / 1000)}s 没返回），换个模型或降一档尺寸再试`, 0);
            throw new ApiError(`出图失败：${msg}`, 0);
        } finally {
            clearTimeout(timer);
        }
    }

    try {
    const res = await fetch(`${base}/v1/images/generations`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${req.fitKey}`,
        },
        body: JSON.stringify({
            model: req.model,
            prompt: req.prompt,
            n: req.n ?? 1,
            size: req.size ?? "1024x1024",
            ...(req.quality ? { quality: req.quality } : {}),
            ...(req.format ? { output_format: req.format } : {}),
            response_format: "b64_json",
        }),
        signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new ApiError(text.slice(0, 240) || `HTTP ${res.status}`, res.status);
    const json = JSON.parse(text) as { data?: ImageGenItem[] };
    return json.data ?? [];
    } catch (error) {
        if (error instanceof ApiError) throw error;
        const msg = error instanceof Error ? error.message : String(error);
        if (/abort|cancel/i.test(msg)) throw new ApiError(`出图超时（${Math.round(timeoutMs / 1000)}s 没返回），换个模型或降一档尺寸再试`, 0);
        throw new ApiError(`出图失败：${msg}`, 0);
    } finally {
        clearTimeout(timer);
    }
}

export type AudioGenRequest = {
    fitBaseUrl: string;
    fitKey: string;
    model: string;
    input: string;
    voice?: string;
    format?: "mp3" | "wav" | "opus" | "aac" | "flac";
};

const AUDIO_MIME: Record<string, string> = {
    mp3: "audio/mpeg",
    wav: "audio/wav",
    opus: "audio/ogg",
    aac: "audio/aac",
    flac: "audio/flac",
};

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function bytesToBase64(bytes: Uint8Array): string {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i];
        const b1 = bytes[i + 1];
        const b2 = bytes[i + 2];
        out += B64_CHARS[b0 >> 2];
        out += B64_CHARS[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
        out += i + 1 < bytes.length ? B64_CHARS[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)] : "=";
        out += i + 2 < bytes.length ? B64_CHARS[b2 & 63] : "=";
    }
    return out;
}

/** 音频生成：官方 audio.ts 的默认分支，OpenAI 兼容 POST /v1/audio/speech，返回可直接播放的 data URL */
export async function generateAudio(req: AudioGenRequest): Promise<string> {
    const base = normalizeBase(req.fitBaseUrl);
    const format = req.format ?? "mp3";
    const res = await fetch(`${base}/v1/audio/speech`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${req.fitKey}`,
        },
        body: JSON.stringify({
            model: req.model,
            input: req.input,
            voice: req.voice ?? "alloy",
            response_format: format,
        }),
    });
    if (!res.ok) {
        const text = await res.text();
        throw new ApiError(text.slice(0, 240) || `HTTP ${res.status}`, res.status);
    }
    const buffer = await res.arrayBuffer();
    return `data:${AUDIO_MIME[format] ?? "audio/mpeg"};base64,${bytesToBase64(new Uint8Array(buffer))}`;
}
