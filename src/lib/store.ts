import AsyncStorage from "@react-native-async-storage/async-storage";
import { useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { ThemeMode } from "./theme";
import type { AuthUser } from "./types";

/** 额外视频通道：一条地址 + 一把 key + 一个名字，视频模型按通道来源显示在模型列表里 */
export type VideoChannel = { id: string; name: string; baseUrl: string; key: string };

type AppState = {
    /** 画布服务器：当前生效的那个（由 serverUrlLan / serverUrlWan 自动选出） */
    serverUrl: string;
    /** 局域网地址，例如 http://172.16.0.46:3000 */
    serverUrlLan: string;
    /** 外网地址，例如 https://xxx.trycloudflare.com */
    serverUrlWan: string;
    /** 自动 = 先试局域网再回落外网；也可以手动锁定其中一个 */
    serverMode: "auto" | "lan" | "wan";
    /** OpenAI 兼容中转地址，出图 / 视频 / 文本都直连它 */
    fitBaseUrl: string;
    /** 默认令牌；分能力令牌留空时回落到它 */
    fitKey: string;
    /** 分能力地址与令牌：中转站常按 key 分组，图片与文本各自一套 */
    fitBaseImage: string;
    fitBaseVideo: string;
    fitBaseText: string;
    fitKeyImage: string;
    fitKeyVideo: string;
    fitKeyText: string;
    /** 额外视频通道（可选，多平台视频模型混用） */
    videoChannels: VideoChannel[];
    /** 画布账号登录态 */
    token: string | null;
    user: AuthUser | null;
    /** 外观 */
    theme: ThemeMode;
    /** 自定义模型列表（逗号分隔输入，用于自建 OpenAI 兼容渠道） */
    customModels: string;
    modelImage: string;
    modelVideo: string;
    modelText: string;
    /** 触感反馈 */
    hapticsEnabled: boolean;
    /** 即梦桥接通道（OpenAI 兼容的 jimeng-api）；三项都有值时优先用于图片节点的智能工具/预设 */
    jimengBaseUrl: string;
    jimengToken: string;
    jimengModel: string;
    /** 即梦请求经画布服务器 /api/jimeng 中转（自动跟随局域网/外网地址） */
    jimengProxy: boolean;
    /** 豆包扫码登录面板：留空时自动用 画布服务器 + /api/dola */
    dolaPanelBase: string;
    dolaPanelUser: string;
    dolaPanelPass: string;

    setServerUrl: (url: string) => void;
    setServerUrls: (lan: string, wan: string, mode?: "auto" | "lan" | "wan") => void;
    setServerMode: (mode: "auto" | "lan" | "wan") => void;
    setFit: (baseUrl: string, key: string) => void;
    setFitKeys: (keys: { image?: string; video?: string; text?: string; imageBase?: string; videoBase?: string; textBase?: string }) => void;
    setVideoChannels: (channels: VideoChannel[]) => void;
    setSession: (token: string, user: AuthUser) => void;
    setUser: (user: AuthUser | null) => void;
    setCredits: (credits: number) => void;
    setTheme: (theme: ThemeMode) => void;
    toggleTheme: () => void;
    setHaptics: (on: boolean) => void;
    setCustomModels: (list: string) => void;
    setModelImage: (v: string) => void;
    setModelVideo: (v: string) => void;
    setModelText: (v: string) => void;
    setJimeng: (baseUrl: string, token: string, model: string, proxy: boolean) => void;
    setDolaPanel: (panel: { base?: string; user?: string; pass?: string }) => void;
    logout: () => void;
};

/** 画布服务器默认留空：内网 IP 在蜂窝网络下不可达，强制用户填一个手机能访问的地址 */
export const DEFAULT_SERVER_URL = "";
export const DEFAULT_FIT_BASE_URL = "https://gougouapi.com";

export const useAppStore = create<AppState>()(
    persist(
        (set) => ({
            serverUrl: DEFAULT_SERVER_URL,
            serverUrlLan: "",
            serverUrlWan: "",
            serverMode: "auto",
            fitBaseUrl: DEFAULT_FIT_BASE_URL,
            fitKey: "",
            fitBaseImage: "",
            fitBaseVideo: "",
            fitBaseText: "",
            fitKeyImage: "",
            fitKeyVideo: "",
            fitKeyText: "",
            videoChannels: [],
            token: null,
            user: null,
            theme: "dark",
            hapticsEnabled: true,
            jimengBaseUrl: "",
            jimengToken: "",
            jimengModel: "jimeng-4.5",
            jimengProxy: true,
            dolaPanelBase: "",
            dolaPanelUser: "admin",
            dolaPanelPass: "",
            customModels: "",
            modelImage: "",
            modelVideo: "",
            modelText: "",

            setServerUrl: (url) => set({ serverUrl: url.trim().replace(/\/+$/, "") }),
            setServerUrls: (lan, wan, mode) =>
                set((state) => ({
                    serverUrlLan: lan.trim().replace(/\/+$/, ""),
                    serverUrlWan: wan.trim().replace(/\/+$/, ""),
                    serverMode: mode ?? state.serverMode,
                })),
            setServerMode: (mode) => set({ serverMode: mode }),
            setFit: (baseUrl, key) =>
                set({ fitBaseUrl: baseUrl.trim().replace(/\/+$/, "") || DEFAULT_FIT_BASE_URL, fitKey: key.trim() }),
            setFitKeys: (keys) =>
                set((state) => ({
                    fitBaseImage: keys.imageBase ?? state.fitBaseImage,
                    fitBaseVideo: keys.videoBase ?? state.fitBaseVideo,
                    fitBaseText: keys.textBase ?? state.fitBaseText,
                    fitKeyImage: keys.image ?? state.fitKeyImage,
                    fitKeyVideo: keys.video ?? state.fitKeyVideo,
                    fitKeyText: keys.text ?? state.fitKeyText,
                })),
            setVideoChannels: (channels) => set({ videoChannels: channels }),
            setSession: (token, user) => set({ token, user }),
            setUser: (user) => set({ user }),
            setCredits: (credits) =>
                set((state) => (state.user ? { user: { ...state.user, credits } } : state)),
            setTheme: (theme) => set({ theme }),
            toggleTheme: () => set((state) => ({ theme: state.theme === "dark" ? "light" : "dark" })),
            setHaptics: (on) => set({ hapticsEnabled: on }),
            setCustomModels: (list) => set({ customModels: list }),
            setModelImage: (v) => set({ modelImage: v }),
            setModelVideo: (v) => set({ modelVideo: v }),
            setModelText: (v) => set({ modelText: v }),
            setJimeng: (baseUrl, token, model, proxy) =>
                set({
                    jimengBaseUrl: baseUrl.trim().replace(/\/+$/, ""),
                    jimengToken: token.trim(),
                    jimengModel: model.trim() || "jimeng-4.5",
                    jimengProxy: proxy,
                }),
            setDolaPanel: (panel) =>
                set((state) => ({
                    dolaPanelBase: (panel.base ?? state.dolaPanelBase).trim().replace(/\/+$/, ""),
                    dolaPanelUser: (panel.user ?? state.dolaPanelUser).trim() || "admin",
                    dolaPanelPass: panel.pass ?? state.dolaPanelPass,
                })),
            logout: () => set({ token: null, user: null }),
        }),
        {
            name: "infinite-canvas-ios",
            storage: createJSONStorage(() => AsyncStorage),
            partialize: (state) => ({
                serverUrl: state.serverUrl,
                serverUrlLan: state.serverUrlLan,
                serverUrlWan: state.serverUrlWan,
                serverMode: state.serverMode,
                fitBaseUrl: state.fitBaseUrl,
                fitKey: state.fitKey,
                fitBaseImage: state.fitBaseImage,
                fitBaseVideo: state.fitBaseVideo,
                fitBaseText: state.fitBaseText,
                fitKeyImage: state.fitKeyImage,
                fitKeyVideo: state.fitKeyVideo,
                fitKeyText: state.fitKeyText,
                videoChannels: state.videoChannels,
                token: state.token,
                user: state.user,
                theme: state.theme,
                hapticsEnabled: state.hapticsEnabled,
                customModels: state.customModels,
                modelImage: state.modelImage,
                modelVideo: state.modelVideo,
                modelText: state.modelText,
                jimengBaseUrl: state.jimengBaseUrl,
                jimengToken: state.jimengToken,
                jimengModel: state.jimengModel,
                jimengProxy: state.jimengProxy,
                dolaPanelBase: state.dolaPanelBase,
                dolaPanelUser: state.dolaPanelUser,
                dolaPanelPass: state.dolaPanelPass,
            }),
        },
    ),
);

/** 取某个能力该用的令牌：分能力留空则回落默认令牌 */
export function keyFor(capability: "image" | "video" | "text", state: { fitKey: string; fitKeyImage: string; fitKeyVideo: string; fitKeyText: string }) {
    // 旧版本存档里没有分能力字段，这里一律按空串兜底，避免 .trim() 崩在 undefined 上
    const fallback = (state.fitKey ?? "").trim();
    if (capability === "image") return (state.fitKeyImage ?? "").trim() || fallback;
    if (capability === "video") return (state.fitKeyVideo ?? "").trim() || fallback;
    return (state.fitKeyText ?? "").trim() || fallback;
}

/** 各能力令牌的 selector：组件里直接 const fitKey = useImageKey() */
export const useImageKey = () => useAppStore((s) => keyFor("image", s));
export const useVideoKey = () => useAppStore((s) => keyFor("video", s));
export const useTextKey = () => useAppStore((s) => keyFor("text", s));

/** 取某个能力该用的地址：分能力留空则回落默认地址 */
export function baseFor(capability: "image" | "video" | "text", state: { fitBaseUrl: string; fitBaseImage: string; fitBaseVideo: string; fitBaseText: string }) {
    const fallback = (state.fitBaseUrl ?? "").trim().replace(/\/+$/, "");
    const own =
        capability === "image" ? state.fitBaseImage : capability === "video" ? state.fitBaseVideo : state.fitBaseText;
    return (own ?? "").trim().replace(/\/+$/, "") || fallback;
}

export const useImageBase = () => useAppStore((s) => baseFor("image", s));
export const useVideoBase = () => useAppStore((s) => baseFor("video", s));
export const useTextBase = () => useAppStore((s) => baseFor("text", s));

export type CatalogEndpoint = { base: string; key: string };

/**
 * 模型目录探测端点：每个能力用自己的地址 + 自己的 key，合并后列表才完整。
 * 注意：不能直接让 selector 返回数组/对象字面量 —— 每次渲染都是新引用，
 * useSyncExternalStore 判定快照一直在变会导致无限重渲染（接上 key 后直接闪退）。
 * 这里分别订阅六个原始字符串，再用 useMemo 合成稳定数组。
 */
export const useCatalogEndpoints = (): CatalogEndpoint[] => {
    const base = useAppStore((s) => s.fitBaseUrl);
    const imageBase = useAppStore((s) => s.fitBaseImage);
    const videoBase = useAppStore((s) => s.fitBaseVideo);
    const textBase = useAppStore((s) => s.fitBaseText);
    const image = useAppStore((s) => keyFor("image", s));
    const video = useAppStore((s) => keyFor("video", s));
    const text = useAppStore((s) => keyFor("text", s));
    return useMemo(() => {
        const rows: CatalogEndpoint[] = [
            { base: (imageBase.trim() || base).replace(/\/+$/, ""), key: image },
            { base: (videoBase.trim() || base).replace(/\/+$/, ""), key: video },
            { base: (textBase.trim() || base).replace(/\/+$/, ""), key: text },
        ];
        const seen = new Set<string>();
        return rows.filter((row) => {
            const id = `${row.base}|${row.key}`;
            if (!row.base || seen.has(id)) return false;
            seen.add(id);
            return true;
        });
    }, [base, image, imageBase, text, textBase, video, videoBase]);
};
