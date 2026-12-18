import { useEffect, useMemo, useState } from "react";

import { fetchCatalog, pickVideoModels } from "./api-extra";
import { useAppStore } from "./store";

export type VideoProvider = {
    id: string;
    name: string;
    baseUrl: string;
    key: string;
    primary: boolean;
};

export type VideoModelOption = {
    /** React 列表与页面状态里用的内部值，含通道来源 */
    value: string;
    label: string;
    model: string;
    providerId: string;
    providerName: string;
    baseUrl: string;
    key: string;
};

const VALUE_PREFIX = "video-channel:";

/** 画布服务器 /api/dola 自带的豆包视频通道，登录豆包后自动出现 */
export const DOLA_PROVIDER_ID = "dola-builtin";
export const DOLA_PROVIDER_NAME = "豆包视频";

export function isDolaBase(baseUrl: string) {
    return /\/api\/dola(?:\/|$)/i.test((baseUrl ?? "").trim());
}

/** 只有非 dola 的普通通道才要求用户手动填 Key；豆包通道由 dola-pool 号池自动发放 */
export function videoKeyRequired(baseUrl: string) {
    return !isDolaBase(baseUrl);
}

export function encodeVideoModelValue(providerId: string, model: string) {
    return `${VALUE_PREFIX}${encodeURIComponent(providerId)}:${encodeURIComponent(model)}`;
}

export function decodeVideoModelValue(value: string): { providerId: string; model: string } | null {
    if (!value.startsWith(VALUE_PREFIX)) return null;
    const rest = value.slice(VALUE_PREFIX.length);
    const cut = rest.indexOf(":");
    if (cut < 0) return null;
    try {
        return {
            providerId: decodeURIComponent(rest.slice(0, cut)),
            model: decodeURIComponent(rest.slice(cut + 1)),
        };
    } catch {
        return null;
    }
}

export function videoOptionLabel(providerName: string, model: string) {
    return `${providerName} · ${model}`;
}

function optionValue(providerId: string, model: string) {
    return encodeVideoModelValue(providerId, model);
}

/** 当前视频通道：主视频通道 + 画布服务器自带的「豆包视频」+ 设置里添加的额外视频通道 */
export function useVideoProviders(): VideoProvider[] {
    const serverUrl = useAppStore((s) => s.serverUrl);
    const fitBaseUrl = useAppStore((s) => s.fitBaseUrl);
    const fitBaseVideo = useAppStore((s) => s.fitBaseVideo);
    const fitKey = useAppStore((s) => s.fitKey);
    const fitKeyVideo = useAppStore((s) => s.fitKeyVideo);
    const channels = useAppStore((s) => s.videoChannels);
    return useMemo(() => {
        const mainBase = ((fitBaseVideo ?? "").trim() || (fitBaseUrl ?? "").trim()).replace(/\/+$/, "");
        const mainKey = (fitKeyVideo ?? "").trim() || (fitKey ?? "").trim();
        const rows: VideoProvider[] = [
            {
                id: "main",
                name: "主视频通道",
                baseUrl: mainBase,
                key: mainKey,
                primary: true,
            },
        ];
        const serverBase = (serverUrl ?? "").trim().replace(/\/+$/, "");
        const dolaBase = serverBase ? `${serverBase}/api/dola` : "";
        if (dolaBase && !rows.some((row) => row.baseUrl === dolaBase)) {
            rows.push({
                id: DOLA_PROVIDER_ID,
                name: DOLA_PROVIDER_NAME,
                baseUrl: dolaBase,
                key: "",
                primary: false,
            });
        }
        const seen = new Set<string>();
        for (const [index, channel] of (channels ?? []).entries()) {
            const id = (channel.id ?? "").trim() || `video-channel-${index + 1}`;
            const baseUrl = (channel.baseUrl ?? "").trim().replace(/\/+$/, "");
            if (!baseUrl || seen.has(id) || (dolaBase && baseUrl === dolaBase)) continue;
            seen.add(id);
            rows.push({
                id,
                name: (channel.name ?? "").trim() || `视频通道 ${index + 1}`,
                baseUrl,
                key: (channel.key ?? "").trim(),
                primary: false,
            });
        }
        return rows;
    }, [serverUrl, fitBaseUrl, fitBaseVideo, fitKey, fitKeyVideo, channels]);
}

/** 拉取所有视频通道的 /v1/models；返回的每一项带通道名，选中即确定走哪条通道 */
export function useVideoModelOptions(): VideoModelOption[] {
    const providers = useVideoProviders();
    const customModels = useAppStore((s) => s.customModels);
    const prefVideoModel = useAppStore((s) => s.modelVideo);
    const [modelsByProvider, setModelsByProvider] = useState<Record<string, string[]>>({});

    useEffect(() => {
        let alive = true;
        void Promise.all(
            providers.map(async (provider) => {
                try {
                    const catalog = await fetchCatalog([{ base: provider.baseUrl, key: provider.key }]);
                    const models = pickVideoModels(catalog);
                    // 内置豆包通道只放豆包账号池能跑的模型；Dola 账号的 seedance-* 归 Dola 通道
                    return [provider.id, provider.id === DOLA_PROVIDER_ID ? models.filter((m) => /^doubao-/i.test(m)) : models] as const;
                } catch {
                    return [provider.id, [] as string[]] as const;
                }
            }),
        ).then((rows) => {
            if (alive) setModelsByProvider(Object.fromEntries(rows));
        });
        return () => {
            alive = false;
        };
    }, [providers]);

    const manual = useMemo(
        () =>
            customModels
                .split(/[,，\s]+/)
                .map((item) => item.trim())
                .filter(Boolean),
        [customModels],
    );

    return useMemo(() => {
        const options: VideoModelOption[] = [];
        const seen = new Set<string>();
        const add = (provider: VideoProvider, model: string) => {
            const value = optionValue(provider.id, model);
            if (!model || seen.has(value)) return;
            seen.add(value);
            options.push({
                value,
                label: videoOptionLabel(provider.name, model),
                model,
                providerId: provider.id,
                providerName: provider.name,
                baseUrl: provider.baseUrl,
                key: provider.key,
            });
        };
        for (const provider of providers) {
            const models = [...(modelsByProvider[provider.id] ?? [])];
            if (provider.primary) models.push(...manual);
            for (const model of [...new Set(models)]) add(provider, model);
        }
        const preferred = prefVideoModel ?? "";
        const preferredModel = decodeVideoModelValue(preferred)?.model ?? preferred;
        if (preferredModel && !options.some((option) => option.model === preferredModel)) {
            const provider = providers.find((row) => row.primary) ?? providers[0];
            if (provider) add(provider, preferredModel);
        }
        return options;
    }, [manual, modelsByProvider, prefVideoModel, providers]);
}

/** 选中值回查：兼容带通道的值、旧的裸模型名，以及通道列表尚未加载完的情况 */
export function resolveVideoOption(
    value: string,
    options: VideoModelOption[],
    providers: VideoProvider[],
): VideoModelOption | null {
    if (!value) return null;
    const direct = options.find((option) => option.value === value);
    if (direct) return direct;
    const byModel = options.find((option) => option.model === value);
    if (byModel) return byModel;
    const decoded = decodeVideoModelValue(value);
    if (decoded) {
        const provider = providers.find((row) => row.id === decoded.providerId);
        if (provider) {
            return {
                value: optionValue(provider.id, decoded.model),
                label: videoOptionLabel(provider.name, decoded.model),
                model: decoded.model,
                providerId: provider.id,
                providerName: provider.name,
                baseUrl: provider.baseUrl,
                key: provider.key,
            };
        }
        const fallbackProvider = providers.find((row) => row.primary) ?? providers[0];
        if (fallbackProvider) {
            return {
                value: optionValue(fallbackProvider.id, decoded.model),
                label: videoOptionLabel(fallbackProvider.name, decoded.model),
                model: decoded.model,
                providerId: fallbackProvider.id,
                providerName: fallbackProvider.name,
                baseUrl: fallbackProvider.baseUrl,
                key: fallbackProvider.key,
            };
        }
    }
    const provider = providers.find((row) => row.primary) ?? providers[0];
    if (!provider) return null;
    return {
        value: optionValue(provider.id, value),
        label: videoOptionLabel(provider.name, value),
        model: value,
        providerId: provider.id,
        providerName: provider.name,
        baseUrl: provider.baseUrl,
        key: provider.key,
    };
}

/** 预选模型：先匹配默认模型，再退回列表第一项 */
export function initialVideoOption(
    options: VideoModelOption[],
    providers: VideoProvider[],
    preferred?: string,
): VideoModelOption | null {
    return resolveVideoOption(preferred ?? "", options, providers) ?? options[0] ?? null;
}
