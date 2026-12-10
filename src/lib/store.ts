import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { AuthUser } from "./types";

type AppState = {
    /** 画布服务器地址，例如 http://172.16.0.46:3000 */
    serverUrl: string;
    /** GouGouAPI 地址，出图直连用 */
    fitBaseUrl: string;
    /** GouGouAPI 令牌，只存本机 */
    fitKey: string;
    /** 画布账号登录态 */
    token: string | null;
    user: AuthUser | null;

    setServerUrl: (url: string) => void;
    setFit: (baseUrl: string, key: string) => void;
    setSession: (token: string, user: AuthUser) => void;
    setUser: (user: AuthUser | null) => void;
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
            token: null,
            user: null,

            setServerUrl: (url) => set({ serverUrl: url.trim().replace(/\/+$/, "") }),
            setFit: (baseUrl, key) =>
                set({ fitBaseUrl: baseUrl.trim().replace(/\/+$/, "") || DEFAULT_FIT_BASE_URL, fitKey: key.trim() }),
            setSession: (token, user) => set({ token, user }),
            setUser: (user) => set({ user }),
            logout: () => set({ token: null, user: null }),
        }),
        {
            name: "infinite-canvas-ios",
            storage: createJSONStorage(() => AsyncStorage),
            partialize: (state) => ({
                serverUrl: state.serverUrl,
                fitBaseUrl: state.fitBaseUrl,
                fitKey: state.fitKey,
                token: state.token,
                user: state.user,
            }),
        },
    ),
);
