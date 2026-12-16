import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system/legacy";
import { Image } from "react-native";

/** 从相册选一张，返回 data URL（便于直接写进节点 metadata） */
export async function pickImageDataUrl(): Promise<string | null> {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return null;
    const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 1,
        base64: true,
        allowsMultipleSelection: false,
    });
    if (res.canceled || !res.assets?.length) return null;
    const asset = res.assets[0];
    if (asset.base64) return `data:${asset.mimeType ?? "image/png"};base64,${asset.base64}`;
    return asset.uri ?? null;
}

export function getSize(uri: string): Promise<{ w: number; h: number }> {
    return new Promise((resolve, reject) => {
        Image.getSize(uri, (w, h) => resolve({ w, h }), reject);
    });
}

/** 读取图片原始像素尺寸 */
export async function getImageSize(uri: string): Promise<{ width: number; height: number }> {
    const { w, h } = await getSize(uri);
    return { width: w, height: h };
}

/** 任意图片地址（http/file/data）转 data URL，供 WebView 画布与多模态接口使用 */
export async function imageToDataUrl(uri: string): Promise<string> {
    if (uri.startsWith("data:")) return uri;
    let local = uri;
    if (/^https?:/i.test(uri)) {
        const dest = `${FileSystem.cacheDirectory ?? ""}image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.png`;
        const dl = await FileSystem.downloadAsync(uri, dest);
        local = dl.uri;
    }
    const base64 = await FileSystem.readAsStringAsync(local, { encoding: FileSystem.EncodingType.Base64 });
    const mime = /\.jpe?g(?:\?|$)/i.test(uri) ? "image/jpeg" : /\.webp(?:\?|$)/i.test(uri) ? "image/webp" : "image/png";
    return `data:${mime};base64,${base64}`;
}

export type ImageRect = { x: number; y: number; width: number; height: number };

/** 按像素区域裁剪，返回 PNG data URL */
export async function cropImageRect(uri: string, rect: ImageRect): Promise<string> {
    const result = await ImageManipulator.manipulateAsync(
        uri,
        [
            {
                crop: {
                    originX: Math.max(0, Math.round(rect.x)),
                    originY: Math.max(0, Math.round(rect.y)),
                    width: Math.max(1, Math.round(rect.width)),
                    height: Math.max(1, Math.round(rect.height)),
                },
            },
        ],
        { compress: 1, format: ImageManipulator.SaveFormat.PNG, base64: true },
    );
    return toDataUrl(result.uri, result.base64);
}

/** 把图片放大到指定长边（只放大，超出源尺寸才处理），返回 PNG data URL 与输出尺寸 */
export async function upscaleToLongEdge(uri: string, targetLongEdge: number): Promise<{ dataUrl: string; width: number; height: number }> {
    const { width, height } = await getImageSize(uri);
    const longEdge = Math.max(width, height);
    const scale = targetLongEdge / Math.max(1, longEdge);
    const outW = Math.max(1, Math.round(width * scale));
    const outH = Math.max(1, Math.round(height * scale));
    const result = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: outW, height: outH } }], {
        compress: 1,
        format: ImageManipulator.SaveFormat.PNG,
        base64: true,
    });
    return { dataUrl: await toDataUrl(result.uri, result.base64), width: outW, height: outH };
}

/** 按均匀行列把图片切成多张，返回 PNG data URL 列表（行优先） */
export async function splitImageGrid(uri: string, rows: number, cols: number): Promise<string[]> {
    const { width, height } = await getImageSize(uri);
    const safeRows = Math.max(1, Math.min(12, Math.round(rows)));
    const safeCols = Math.max(1, Math.min(12, Math.round(cols)));
    const cellW = Math.max(1, Math.floor(width / safeCols));
    const cellH = Math.max(1, Math.floor(height / safeRows));
    const pieces: string[] = [];
    for (let row = 0; row < safeRows; row++) {
        for (let col = 0; col < safeCols; col++) {
            const cw = col === safeCols - 1 ? width - col * cellW : cellW;
            const ch = row === safeRows - 1 ? height - row * cellH : cellH;
            const result = await ImageManipulator.manipulateAsync(
                uri,
                [{ crop: { originX: col * cellW, originY: row * cellH, width: cw, height: ch } }],
                { compress: 1, format: ImageManipulator.SaveFormat.PNG, base64: true },
            );
            pieces.push(await toDataUrl(result.uri, result.base64));
        }
    }
    return pieces;
}

async function toDataUrl(uri: string, base64?: string | null) {
    if (base64) return `data:image/png;base64,${base64}`;
    return uri;
}

/** 居中裁成正方形 */
export async function cropSquare(uri: string): Promise<string> {
    const { w, h } = await getSize(uri);
    const side = Math.min(w, h);
    const result = await ImageManipulator.manipulateAsync(
        uri,
        [{ crop: { originX: Math.round((w - side) / 2), originY: Math.round((h - side) / 2), width: side, height: side } }],
        { compress: 1, format: ImageManipulator.SaveFormat.PNG, base64: true },
    );
    return toDataUrl(result.uri, result.base64);
}

/** 顺时针旋转 90° */
export async function rotate90(uri: string): Promise<string> {
    const result = await ImageManipulator.manipulateAsync(uri, [{ rotate: 90 }], {
        compress: 1,
        format: ImageManipulator.SaveFormat.PNG,
        base64: true,
    });
    return toDataUrl(result.uri, result.base64);
}

/** 按比例裁切（16:9 / 9:16 / 4:3） */
export async function cropRatio(uri: string, ratio: number): Promise<string> {
    const cropped = await cropRatioFile(uri, ratio);
    const base64 = await FileSystem.readAsStringAsync(cropped, { encoding: FileSystem.EncodingType.Base64 });
    return `data:image/png;base64,${base64}`;
}

/** 按比例居中裁切，返回本地文件地址（相册/画布节点直接用） */
export async function cropRatioFile(uri: string, ratio: number): Promise<string> {
    const { w, h } = await getSize(uri);
    let cw = w;
    let ch = Math.round(w / ratio);
    if (ch > h) {
        ch = h;
        cw = Math.round(h * ratio);
    }
    const result = await ImageManipulator.manipulateAsync(
        uri,
        [{ crop: { originX: Math.round((w - cw) / 2), originY: Math.round((h - ch) / 2), width: cw, height: ch } }],
        { compress: 1, format: ImageManipulator.SaveFormat.PNG },
    );
    return result.uri;
}

/** 按官方导出规格缩放到固定分辨率（默认 1280×720），返回 PNG 文件地址 */
export async function resizeToFile(uri: string, width = 1280, height = 720): Promise<string> {
    const result = await ImageManipulator.manipulateAsync(uri, [{ resize: { width, height } }], {
        compress: 1,
        format: ImageManipulator.SaveFormat.PNG,
    });
    return result.uri;
}
