/** 官方 image-settings-panel.tsx 的选项表与文案，1:1 抄过来 */
export type AspectOption = {
    value: string;
    label: string;
    width: number;
    height: number;
    icon: "square" | "landscape" | "portrait" | "auto";
    size?: string;
};

export const DIMENSION_STEP = 16;

export const QUALITY_OPTIONS = [
    { value: "auto", label: "自动" },
    { value: "high", label: "高 · 4K" },
    { value: "medium", label: "中 · 2K" },
    { value: "low", label: "低 · 1K" },
] as const;

export const ASPECT_OPTIONS: AspectOption[] = [
    { value: "1:1", label: "1:1", width: 1024, height: 1024, icon: "square" },
    { value: "3:2", label: "3:2", width: 1536, height: 1024, icon: "landscape" },
    { value: "2:3", label: "2:3", width: 1024, height: 1536, icon: "portrait" },
    { value: "4:3", label: "4:3", width: 1024, height: 768, icon: "landscape" },
    { value: "3:4", label: "3:4", width: 768, height: 1024, icon: "portrait" },
    { value: "16:9", label: "16:9", width: 1920, height: 1080, icon: "landscape" },
    { value: "9:16", label: "9:16", width: 1080, height: 1920, icon: "portrait" },
    { value: "21:9", label: "21:9", width: 1568, height: 672, icon: "landscape" },
    { value: "1:1-2k", label: "1:1(2k)", size: "2048x2048", width: 2048, height: 2048, icon: "square" },
    { value: "16:9-2k", label: "16:9(2k)", size: "2048x1152", width: 2048, height: 1152, icon: "landscape" },
    { value: "9:16-2k", label: "9:16(2k)", size: "1152x2048", width: 1152, height: 2048, icon: "portrait" },
    { value: "21:9-2k", label: "21:9(2k)", size: "3136x1344", width: 3136, height: 1344, icon: "landscape" },
    { value: "16:9-4k", label: "16:9(4k)", size: "3840x2160", width: 3840, height: 2160, icon: "landscape" },
    { value: "9:16-4k", label: "9:16(4k)", size: "2160x3840", width: 2160, height: 3840, icon: "portrait" },
    { value: "21:9-4k", label: "21:9(4k)", size: "6272x2688", width: 6272, height: 2688, icon: "landscape" },
    { value: "auto", label: "auto", width: 0, height: 0, icon: "auto" },
];

export const OUTPUT_FORMATS = ["", "png", "jpeg", "webp", "gif", "svg"] as const;

export function imageQualityLabel(value: string) {
    return ({ auto: "自动", high: "高 · 4K", medium: "中 · 2K", low: "低 · 1K" } as Record<string, string>)[value] || value;
}

export function imageSizeLabel(size: string) {
    return ASPECT_OPTIONS.find((item) => (item.size || item.value) === size || item.value === size)?.label || size;
}

export function imageFormatLabel(format: string) {
    const map: Record<string, string> = { png: "PNG", jpeg: "JPEG", webp: "WebP", gif: "GIF", svg: "SVG" };
    return map[format] || format;
}

export function alignDimension(value: number, enabled: boolean) {
    return enabled ? Math.ceil(value / DIMENSION_STEP) * DIMENSION_STEP : value;
}

export function readSizeDimensions(size: string, fallback: AspectOption) {
    const match = size?.match(/^(\d+)x(\d+)$/);
    return {
        width: match ? Number(match[1]) : fallback.width,
        height: match ? Number(match[2]) : fallback.height,
    };
}

/** 把设置里的 size（可能是比例名或 WxH）折算成接口需要的那一个值 */
export function resolveRequestSize(size: string) {
    const option = ASPECT_OPTIONS.find((item) => (item.size || item.value) === size || item.value === size);
    if (!option) return size || "auto";
    return option.size || option.value;
}

export function activeAspectOf(size: string) {
    return ASPECT_OPTIONS.find((item) => (item.size || item.value) === size || item.value === size);
}
