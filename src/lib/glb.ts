import * as FileSystem from "expo-file-system/legacy";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** 纯 JS base64 解码（不依赖 atob） */
function base64ToBytes(b64: string): Uint8Array {
    const clean = b64.replace(/[^A-Za-z0-9+/]/g, "");
    const len = Math.floor((clean.length * 3) / 4);
    const out = new Uint8Array(len);
    let p = 0;
    for (let i = 0; i < clean.length; i += 4) {
        const c1 = B64.indexOf(clean[i]);
        const c2 = B64.indexOf(clean[i + 1]);
        const c3 = B64.indexOf(clean[i + 2]);
        const c4 = B64.indexOf(clean[i + 3]);
        if (p < len) out[p++] = (c1 << 2) | (c2 >> 4);
        if (p < len) out[p++] = ((c2 & 15) << 4) | (c3 >> 2);
        if (p < len) out[p++] = ((c3 & 3) << 6) | c4;
    }
    return out;
}

export type GlbMesh = {
    positions: Float32Array;
    indices: Uint32Array;
    /** 已换算成米（原始单位是厘米） */
    scale: number;
    height: number;
};

type Accessor = {
    bufferView: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
};

/** 读取 GLB 的第一个 mesh primitive（POSITION + indices），换算成米 */
export async function loadGlbMesh(localUri: string): Promise<GlbMesh> {
    const b64 = await FileSystem.readAsStringAsync(localUri, { encoding: FileSystem.EncodingType.Base64 });
    const bytes = base64ToBytes(b64);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("不是 GLB 文件");

    const jsonLen = dv.getUint32(12, true);
    const jsonText = new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen));
    const gltf = JSON.parse(jsonText) as {
        meshes: { primitives: { attributes: Record<string, number>; indices?: number }[] }[];
        accessors: Accessor[];
        bufferViews: { byteOffset?: number; byteLength: number }[];
    };

    const binStart = 20 + jsonLen + 8; // 跳过 BIN chunk 头
    const primitive = gltf.meshes[0].primitives[0];
    const posAcc = gltf.accessors[primitive.attributes.POSITION];
    const idxAcc = gltf.accessors[primitive.indices ?? 0];

    const posView = gltf.bufferViews[posAcc.bufferView];
    const posOffset = binStart + (posView.byteOffset ?? 0) + (posAcc.byteOffset ?? 0);
    const positions = new Float32Array(bytes.buffer.slice(posOffset, posOffset + posAcc.count * 3 * 4));

    const idxView = gltf.bufferViews[idxAcc.bufferView];
    const idxOffset = binStart + (idxView.byteOffset ?? 0) + (idxAcc.byteOffset ?? 0);
    const indices = new Uint32Array(bytes.buffer.slice(idxOffset, idxOffset + idxAcc.count * 4));

    // 模型单位是厘米（身高 182），换算成米
    const scale = 0.01;
    for (let i = 0; i < positions.length; i++) positions[i] *= scale;

    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 1; i < positions.length; i += 3) {
        if (positions[i] < minY) minY = positions[i];
        if (positions[i] > maxY) maxY = positions[i];
    }

    return { positions, indices, scale, height: maxY - minY };
}
