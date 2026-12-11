import * as FileSystem from "expo-file-system/legacy";

import { base64ToBytes, parseGlb, type Skeleton } from "./skeleton-core";

export * from "./skeleton-core";

/** 读取 GLB 文件并解析出蒙皮骨架 */
export async function loadGlbSkeleton(localUri: string): Promise<Skeleton> {
    const b64 = await FileSystem.readAsStringAsync(localUri, { encoding: FileSystem.EncodingType.Base64 });
    return parseGlb(base64ToBytes(b64));
}
