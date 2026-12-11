import { StyleSheet } from "react-native";

import { useAppStore } from "./store";

export type ThemeMode = "dark" | "light";

export type Palette = {
    bg: string;
    surface: string;
    surfaceAlt: string;
    elevated: string;
    border: string;
    borderSoft: string;
    text: string;
    textDim: string;
    textFaint: string;
    accent: string;
    accentText: string;
    accentSoft: string;
    danger: string;
    success: string;
    info: string;
    canvasBg: string;
    dot: string;
    edge: string;
    overlay: string;
    chipBg: string;
};

export const palettes: Record<ThemeMode, Palette> = {
    dark: {
        bg: "#0b0b0b",
        surface: "#161616",
        surfaceAlt: "#222222",
        elevated: "#1c1c1c",
        border: "#2c2c2c",
        borderSoft: "#232323",
        text: "#f5f5f4",
        textDim: "#a8a29e",
        textFaint: "#78716c",
        accent: "#d27b36",
        accentText: "#1c0e03",
        accentSoft: "rgba(210,123,54,0.18)",
        danger: "#dc4446",
        success: "#49aa19",
        info: "#3c89e8",
        canvasBg: "#111111",
        dot: "#262626",
        edge: "#4c4c4c",
        overlay: "rgba(0,0,0,0.55)",
        chipBg: "rgba(255,255,255,0.09)",
    },
    light: {
        bg: "#f7f6f3",
        surface: "#ffffff",
        surfaceAlt: "#f0efeb",
        elevated: "#ffffff",
        border: "#e2e0da",
        borderSoft: "#ecebe6",
        text: "#1c1917",
        textDim: "#6b6560",
        textFaint: "#9a938c",
        accent: "#c06b26",
        accentText: "#ffffff",
        accentSoft: "rgba(192,107,38,0.13)",
        danger: "#c93a3c",
        success: "#3d8c14",
        info: "#2b71c9",
        canvasBg: "#f2f1ec",
        dot: "#d9d6cd",
        edge: "#b9b5ac",
        overlay: "rgba(30,26,22,0.35)",
        chipBg: "rgba(0,0,0,0.06)",
    },
};

export function paletteOf(theme: ThemeMode): Palette {
    return palettes[theme] ?? palettes.dark;
}

/** 统一间距、圆角、字号，保证各屏对齐 */
export const gap = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = { sm: 8, md: 12, lg: 16, xl: 22, pill: 999 };
export const font = { xs: 11, sm: 12, md: 14, lg: 16, xl: 20 };
export const hit = { row: 48, button: 40 };

export function useColors(): Palette {
    const theme = useAppStore((s) => s.theme);
    return paletteOf(theme);
}

export function useIsDark() {
    return useAppStore((s) => s.theme) === "dark";
}

const styleCache = new WeakMap<Function, Partial<Record<ThemeMode, Record<string, unknown>>>>();

/**
 * 按主题缓存样式表：
 *   const useStyles = makeStyles((c) => ({ box: { backgroundColor: c.surface } }));
 *   const styles = useStyles();
 */
export function makeStyles<T extends StyleSheet.NamedStyles<T>>(factory: (c: Palette) => T) {
    return function useStyles(): T {
        const theme = useAppStore((s) => s.theme);
        const perTheme = styleCache.get(factory) ?? {};
        styleCache.set(factory, perTheme);
        if (!perTheme[theme]) {
            perTheme[theme] = StyleSheet.create(factory(paletteOf(theme))) as Record<string, unknown>;
        }
        return perTheme[theme] as T;
    };
}

/** 兼容旧代码（默认深色板）；新代码用 useColors() */
export const colors = palettes.dark;
export const spacing = (n: number) => n * 4;
