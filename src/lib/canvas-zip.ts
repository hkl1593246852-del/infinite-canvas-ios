import JSZip from "jszip";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";

import type { CanvasProject } from "./types";

/** 与官方 canvas-export.ts 一致的导出结构（projects.json + projects/<id>/files/*） */
export type CanvasExportAsset = { storageKey: string; path: string; mimeType: string; bytes: number };
export type CanvasExportProject = { project: CanvasProject; files: CanvasExportAsset[] };
export type CanvasExportFile = { app: "infinite-canvas"; version: 3; exportedAt: string; projects: CanvasExportProject[] };

const EXT_BY_MIME: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "audio/ogg": "ogg",
};

function safeName(value: string) {
    return value.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "file";
}

function dataUrlParts(uri: string) {
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(uri);
    if (!m) return null;
    return { mime: m[1] || "application/octet-stream", base64: m[2] ? m[3] : null, raw: m[2] ? null : decodeURIComponent(m[3]) };
}

/** 把画布里的内联媒体（data:）抽成 zip 条目，返回新的项目副本与记录 */
function extractInlineMedia(project: CanvasProject, zip: JSZip, entries: CanvasExportAsset[]) {
    const clone = JSON.parse(JSON.stringify(project)) as CanvasProject;
    let index = 0;
    const put = (uri: string) => {
        const parts = dataUrlParts(uri);
        if (!parts) return uri;
        const ext = EXT_BY_MIME[parts.mime] ?? (parts.mime.startsWith("image/") ? "png" : parts.mime.startsWith("video/") ? "mp4" : parts.mime.startsWith("audio/") ? "mp3" : "bin");
        const storageKey = `inline:${project.id}:${index}`;
        index += 1;
        const path = `projects/${project.id}/files/${safeName(storageKey)}.${ext}`;
        const payload = parts.base64 ?? parts.raw ?? "";
        zip.file(path, payload, { base64: Boolean(parts.base64) });
        entries.push({
            storageKey,
            path,
            mimeType: parts.mime,
            bytes: parts.base64 ? Math.floor((parts.base64.length * 3) / 4) : (parts.raw ?? "").length,
        });
        return storageKey;
    };
    for (const node of clone.nodes ?? []) {
        const meta = node.metadata;
        if (!meta) continue;
        if (typeof meta.content === "string" && meta.content.startsWith("data:")) {
            const key = put(meta.content);
            meta.content = key;
            meta.storageKey = key;
        }
        if (Array.isArray(meta.references)) {
            meta.references = (meta.references as string[]).map((ref) => (typeof ref === "string" && ref.startsWith("data:") ? put(ref) : ref));
        }
        if (Array.isArray(meta.batchRefs)) {
            meta.batchRefs = (meta.batchRefs as string[]).map((ref) =>
                typeof ref === "string" && ref.startsWith("data:") ? put(ref) : ref,
            );
        }
    }
    return clone;
}

/** 导出画布为官方格式 zip 并调起系统分享 */
export async function exportCanvasZip(projects: CanvasProject[], fileName = "无限画布") {
    const zip = new JSZip();
    const exported: CanvasExportProject[] = projects.map((project) => {
        const entries: CanvasExportAsset[] = [];
        const clone = extractInlineMedia(project, zip, entries);
        return { project: clone, files: entries };
    });
    const data: CanvasExportFile = { app: "infinite-canvas", version: 3, exportedAt: new Date().toISOString(), projects: exported };
    zip.file("projects.json", JSON.stringify(data, null, 2));
    const base64 = await zip.generateAsync({ type: "base64" });
    const path = `${FileSystem.cacheDirectory}${safeName(fileName)}.zip`;
    await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 });
    if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(path, { mimeType: "application/zip", dialogTitle: "导出画布" });
    }
    return path;
}

/** 读取官方 zip，把媒体还原成 data: 内联地址后返回项目列表（ID 重映射，避免覆盖本机同名项目） */
export async function importCanvasZip(uri: string): Promise<CanvasProject[]> {
    const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
    const zip = await JSZip.loadAsync(base64, { base64: true });
    const projectFile = zip.file("projects.json");
    if (!projectFile) throw new Error("压缩包里缺少 projects.json");
    const data = JSON.parse(await projectFile.async("string")) as CanvasExportFile;
    if (data.app !== "infinite-canvas" || !Array.isArray(data.projects)) throw new Error("不是无限画布的导出包");

    const out: CanvasProject[] = [];
    for (const item of data.projects) {
        const media = new Map<string, string>();
        for (const file of item.files ?? []) {
            const entry = zip.file(file.path);
            if (!entry) continue;
            const fileBase64 = await entry.async("base64");
            media.set(file.storageKey, `data:${file.mimeType || "application/octet-stream"};base64,${fileBase64}`);
        }
        const project = JSON.parse(JSON.stringify(item.project)) as CanvasProject;
        const now = new Date().toISOString();
        const stamp = Date.now().toString(36);
        project.id = `canvas-${stamp}-${Math.random().toString(36).slice(2, 7)}`;
        project.title = `${project.title || "无限画布"}（导入）`;
        project.createdAt = project.createdAt || now;
        project.updatedAt = now;
        for (const node of project.nodes ?? []) {
            const meta = node.metadata;
            if (!meta) continue;
            const key = typeof meta.storageKey === "string" ? meta.storageKey : "";
            const inline = key ? media.get(key) : undefined;
            if (inline) {
                if (typeof meta.content === "string" && meta.content.startsWith("inline:")) meta.content = inline;
                if (Array.isArray(meta.references)) {
                    meta.references = (meta.references as string[]).map((ref) =>
                        typeof ref === "string" && ref.startsWith("inline:") ? media.get(ref) ?? ref : ref,
                    );
                }
                if (Array.isArray(meta.batchRefs)) {
                    meta.batchRefs = (meta.batchRefs as string[]).map((ref) =>
                        typeof ref === "string" && ref.startsWith("inline:") ? media.get(ref) ?? ref : ref,
                    );
                }
                delete meta.storageKey;
            }
        }
        out.push(project);
    }
    return out;
}
