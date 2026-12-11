import * as FileSystem from "expo-file-system/legacy";

import { base64ToBytes, parseGlb, type Skeleton } from "./skeleton-core";

export * from "./skeleton-core";

/** 读取 GLB 文件并解析出蒙皮骨架 */
export async function loadGlbSkeleton(localUri: string): Promise<Skeleton> {
    const b64 = await FileSystem.readAsStringAsync(localUri, { encoding: FileSystem.EncodingType.Base64 });
    return parseGlb(base64ToBytes(b64));
}

/** 直接从内嵌 base64 解析骨架（不经过打包器资源系统） */
export function skeletonFromBase64(b64: string): Skeleton {
    return parseGlb(base64ToBytes(b64));
}
