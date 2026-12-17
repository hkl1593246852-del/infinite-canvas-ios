import { File as ExpoFile } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";

import type { ImageGenItem } from "./api";

/** 把 data URL / http(s) / file:// 统一成本地文件，供 jimeng-api 的 multipart images 上传 */
async function ensureLocalFile(uri: string, index: number): Promise<{ uri: string; name: string; type: string }> {
    if (uri.startsWith("data:")) {
        const mimeMatch = /^data:([^;,]+)/i.exec(uri);
        const mime = mimeMatch?.[1] ?? "image/png";
        const ext = mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
        const base64 = uri.slice(uri.indexOf(",") + 1);
        const dest = `${FileSystem.cacheDirectory ?? ""}jimeng-ref-${Date.now()}-${index}.${ext}`;
        await FileSystem.writeAsStringAsync(dest, base64, { encoding: FileSystem.EncodingType.Base64 });
        return { uri: dest, name: `ref-${index}.${ext}`, type: mime };
    }
    if (/^https?:/i.test(uri)) {
        const ext = /\.(jpe?g|webp)(?:\?|$)/i.exec(uri)?.[1]?.toLowerCase() ?? "png";
        const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
        const dest = `${FileSystem.cacheDirectory ?? ""}jimeng-ref-${Date.now()}-${index}.${ext}`;
        const dl = await FileSystem.downloadAsync(uri, dest);
        return { uri: dl.uri, name: `ref-${index}.${ext}`, type: mime };
    }
    const ext = /\.(jpe?g|webp)(?:\?|$)/i.exec(uri)?.[1]?.toLowerCase() ?? "png";
    const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
    return { uri, name: `ref-${index}.${ext}`, type: mime };
}

export type JimengImageRequest = {
    baseUrl: string;
    token: string;
    prompt: string;
    model: string;
    images?: string[];
    ratio?: string;
    resolution?: "1k" | "2k" | "4k";
    negativePrompt?: string;
    strength?: number;
    /** 出图张数（1-4）；是否生效取决于桥接后端 */
    n?: number;
};

/**
 * 调用 iptag/jimeng-api 的 OpenAI 兼容图片接口：
 * - 无参考图：POST /v1/images/generations（JSON）
 * - 有参考图：POST /v1/images/compositions（multipart images）
 * Authorization 为即梦 sessionid。
 */
export async function generateJimengImages(req: JimengImageRequest): Promise<ImageGenItem[]> {
    const base = req.baseUrl.trim().replace(/\/+$/, "");
    const token = req.token.trim();
    if (!base) throw new Error("还没填即梦通道地址（jimeng-api 的 base URL）");
    // 画布服务器中转模式下 sessionid 可由服务端注入（登录态保存在本机）；直连模式由调用处保证已填。
    const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    const images = (req.images ?? []).filter(Boolean).slice(0, 10);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15 * 60 * 1000);
    try {
        let res: Response;
        if (images.length) {
            const form = new FormData();
            form.append("prompt", req.prompt);
            form.append("model", req.model || "jimeng-4.5");
            form.append("ratio", req.ratio || "1:1");
            form.append("resolution", req.resolution || "2k");
            form.append("response_format", "b64_json");
            if (req.n) form.append("n", String(Math.max(1, Math.min(4, Math.round(req.n)))));
            if (req.negativePrompt) form.append("negative_prompt", req.negativePrompt);
            if (typeof req.strength === "number") form.append("sample_strength", String(req.strength));
            for (let i = 0; i < images.length; i++) {
                const local = await ensureLocalFile(images[i], i);
                // Expo SDK 57 的 fetch 不认 { uri, name, type }；必须是 Blob/带 bytes() 的 Expo File。
                form.append("images", new ExpoFile(local.uri) as unknown as Blob);
            }
            res = await fetch(`${base}/v1/images/compositions`, {
                method: "POST",
                headers: { ...authHeaders, Accept: "application/json" },
                body: form,
                signal: controller.signal,
            });
        } else {
            res = await fetch(`${base}/v1/images/generations`, {
                method: "POST",
                headers: {
                    ...authHeaders,
                    Accept: "application/json",
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    model: req.model || "jimeng-4.5",
                    prompt: req.prompt,
                    ratio: req.ratio || "1:1",
                    resolution: req.resolution || "2k",
                    response_format: "b64_json",
                    ...(req.n ? { n: Math.max(1, Math.min(4, Math.round(req.n))) } : {}),
                    ...(req.negativePrompt ? { negative_prompt: req.negativePrompt } : {}),
                    ...(typeof req.strength === "number" ? { sample_strength: req.strength } : {}),
                }),
                signal: controller.signal,
            });
        }
        const text = await res.text();
        let json: unknown;
        try {
            json = text ? JSON.parse(text) : null;
        } catch {
            throw new Error(text.slice(0, 240) || `HTTP ${res.status}`);
        }
        const payload = (json ?? {}) as {
            data?: ImageGenItem[];
            error?: { message?: string };
            message?: string;
            msg?: string;
        };
        if (!res.ok) {
            throw new Error(payload.error?.message || payload.message || payload.msg || text.slice(0, 240) || `HTTP ${res.status}`);
        }
        const data = Array.isArray(payload.data) ? payload.data : [];
        if (!data.length) throw new Error("即梦接口没有返回图片");
        return data.map((item) => ({
            ...item,
            b64_json: item.b64_json,
            url: item.url,
        }));
    } catch (e) {
        if (e instanceof Error && (e.name === "AbortError" || /abort|cancel/i.test(e.message))) {
            throw new Error("即梦生成超时（15 分钟）");
        }
        throw e;
    } finally {
        clearTimeout(timer);
    }
}
