import { File as ExpoFile } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(message)), ms);
        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error) => {
                clearTimeout(timer);
                reject(error);
            },
        );
    });
}

const mimeFromName = (name: string) =>
    /\.mp4$/i.test(name)
        ? "video/mp4"
        : /\.(mp3|m4a|wav|ogg)$/i.test(name)
          ? "audio/mpeg"
          : /\.webp$/i.test(name)
            ? "image/webp"
            : /\.jpe?g$/i.test(name)
              ? "image/jpeg"
              : /\.png$/i.test(name)
                ? "image/png"
                : "application/octet-stream";

/**
 * Expo SDK 57 的 fetch 走 winter/fetch，会把 FormData 转成 Uint8Array：
 * 它只支持字符串、Blob 和带 bytes() 的 expo-file-system File，直接塞 { uri, name, type } 会报
 * “Unsupported FormDataPart implementation”。
 * 这里统一把 data:/http(s):/content 等地址落成本地文件，再交给 Expo File 追加进 FormData。
 */
export async function multipartFile(uri: string, desiredName: string): Promise<ExpoFile> {
    const safeName = (desiredName || `file-${Date.now()}`).replace(/[^\w.\-]+/g, "_");
    if (uri.startsWith("data:")) {
        const comma = uri.indexOf(",");
        const base64 = comma >= 0 ? uri.slice(comma + 1) : "";
        const path = `${FileSystem.cacheDirectory ?? ""}mp-${Date.now()}-${safeName}`;
        await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 });
        return new ExpoFile(path);
    }
    if (/^https?:/i.test(uri)) {
        const path = `${FileSystem.cacheDirectory ?? ""}mp-${Date.now()}-${safeName}`;
        const dl = await withTimeout(FileSystem.downloadAsync(uri, path), 120000, "远程图片下载超时");
        return new ExpoFile(dl.uri);
    }
    if (!uri.startsWith("file://")) {
        const path = `${FileSystem.cacheDirectory ?? ""}mp-${Date.now()}-${safeName}`;
        await FileSystem.copyAsync({ from: uri, to: path });
        return new ExpoFile(path);
    }
    const file = new ExpoFile(uri);
    // picker/相机返回的本地文件一般带正确扩展名；扩展名缺失时补一份带期望后缀的副本供服务端识别类型。
    if (!/\.[a-z0-9]{2,6}$/i.test(file.uri)) {
        const path = `${FileSystem.cacheDirectory ?? ""}mp-${Date.now()}-${safeName}`;
        await FileSystem.copyAsync({ from: uri, to: path });
        return new ExpoFile(path);
    }
    return file;
}

export { mimeFromName };
