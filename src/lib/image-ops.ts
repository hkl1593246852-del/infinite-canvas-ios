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

function getSize(uri: string): Promise<{ w: number; h: number }> {
    return new Promise((resolve, reject) => {
        Image.getSize(uri, (w, h) => resolve({ w, h }), reject);
    });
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
