import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { ThemeMode } from "./theme";
import type { AuthUser } from "./types";

type AppState = {
    /** 画布服务器地址，例如 http://172.16.0.46:3000 */
    serverUrl: string;
    /** OpenAI 兼容中转地址，出图 / 视频 / 文本都直连它 */
    fitBaseUrl: string;
    /** 默认令牌；分能力令牌留空时回落到它 */
    fitKey: string;
    /** 分能力令牌：中转站常按 key 分组，图片与文本各自一把 */
    fitKeyImage: string;
    fitKeyVideo: string;
    fitKeyText: string;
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

    setServerUrl: (url: string) => void;
    setFit: (baseUrl: string, key: string) => void;
    setFitKeys: (keys: { image?: string; video?: string; text?: string }) => void;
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
    logout: () => void;
};

export const DEFAULT_SERVER_URL = "http://172.16.0.46:3000";
export const DEFAULT_FIT_BASE_URL = "https://gougouapi.com";

export const useAppStore = create<AppState>()(
    persist(
        (set) => ({
            serverUrl: DEFAULT_SERVER_URL,
            fitBaseUrl: DEFAULT_FIT_BASE_URL,
            fitKey: "",
            fitKeyImage: "",
            fitKeyVideo: "",
            fitKeyText: "",
            token: null,
            user: null,
            theme: "dark",
            hapticsEnabled: true,
            customModels: "",
            modelImage: "",
            modelVideo: "",
            modelText: "",

            setServerUrl: (url) => set({ serverUrl: url.trim().replace(/\/+$/, "") }),
            setFit: (baseUrl, key) =>
                set({ fitBaseUrl: baseUrl.trim().replace(/\/+$/, "") || DEFAULT_FIT_BASE_URL, fitKey: key.trim() }),
            setFitKeys: (keys) =>
                set((state) => ({
                    fitKeyImage: keys.image ?? state.fitKeyImage,
                    fitKeyVideo: keys.video ?? state.fitKeyVideo,
                    fitKeyText: keys.text ?? state.fitKeyText,
                })),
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
            logout: () => set({ token: null, user: null }),
        }),
        {
            name: "infinite-canvas-ios",
            storage: createJSONStorage(() => AsyncStorage),
            partialize: (state) => ({
                serverUrl: state.serverUrl,
                fitBaseUrl: state.fitBaseUrl,
                fitKey: state.fitKey,
                fitKeyImage: state.fitKeyImage,
                fitKeyVideo: state.fitKeyVideo,
                fitKeyText: state.fitKeyText,
                token: state.token,
                user: state.user,
                theme: state.theme,
                hapticsEnabled: state.hapticsEnabled,
                customModels: state.customModels,
                modelImage: state.modelImage,
                modelVideo: state.modelVideo,
                modelText: state.modelText,
            }),
        },
    ),
);

/** 取某个能力该用的令牌：分能力留空则回落默认令牌 */
export function keyFor(capability: "image" | "video" | "text", state: { fitKey: string; fitKeyImage: string; fitKeyVideo: string; fitKeyText: string }) {
    if (capability === "image") return state.fitKeyImage.trim() || state.fitKey;
    if (capability === "video") return state.fitKeyVideo.trim() || state.fitKey;
    return state.fitKeyText.trim() || state.fitKey;
}

/** 各能力令牌的 selector：组件里直接 const fitKey = useImageKey() */
export const useImageKey = () => useAppStore((s) => keyFor("image", s));
export const useVideoKey = () => useAppStore((s) => keyFor("video", s));
export const useTextKey = () => useAppStore((s) => keyFor("text", s));
/** 探测模型目录时要把三把 key 都传进去，合并后列表才完整 */
export const useCatalogKeys = () =>
    useAppStore((s) => [keyFor("image", s), keyFor("video", s), keyFor("text", s)] as string[]);
