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
    /** 已归一化：脚在 y=0，中心在 x/z=0，高度 = targetHeight */
    positions: Float32Array;
    indices: Uint32Array;
    scale: number;
    height: number;
};

type Accessor = {
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
};

function readAccessor(
    dv: DataView,
    gltf: { accessors: Accessor[]; bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[] },
    binStart: number,
    index: number,
): Float32Array | Uint32Array | Uint16Array | Uint8Array {
    const acc = gltf.accessors[index];
    const n = acc.type === "VEC3" ? 3 : acc.type === "VEC2" ? 2 : acc.type === "VEC4" ? 4 : 1;
    const size = acc.componentType === 5126 ? 4 : acc.componentType === 5125 ? 4 : acc.componentType === 5123 ? 2 : 1;
    const view = gltf.bufferViews[acc.bufferView ?? 0];
    const base = binStart + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const stride = view.byteStride && view.byteStride > 0 ? view.byteStride : n * size;
    const out =
        acc.componentType === 5126
            ? new Float32Array(acc.count * n)
            : acc.componentType === 5125
              ? new Uint32Array(acc.count * n)
              : acc.componentType === 5123
                ? new Uint16Array(acc.count * n)
                : new Uint8Array(acc.count * n);
    for (let i = 0; i < acc.count; i++) {
        for (let k = 0; k < n; k++) {
            const o = base + i * stride + k * size;
            const v =
                acc.componentType === 5126
                    ? dv.getFloat32(o, true)
                    : acc.componentType === 5125
                      ? dv.getUint32(o, true)
                      : acc.componentType === 5123
                        ? dv.getUint16(o, true)
                        : dv.getUint8(o);
            (out as unknown as { [key: number]: number })[i * n + k] = v;
        }
    }
    return out;
}

/** 读取 GLB 的第一个 mesh primitive，索引类型自适应，归一化到 targetHeight 米高 */
export async function loadGlbMesh(localUri: string, targetHeight = 1.8): Promise<GlbMesh> {
    const b64 = await FileSystem.readAsStringAsync(localUri, { encoding: FileSystem.EncodingType.Base64 });
    const bytes = base64ToBytes(b64);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("不是 GLB 文件");

    const jsonLen = dv.getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen))) as {
        meshes: { primitives: { attributes: Record<string, number>; indices?: number }[] }[];
        accessors: Accessor[];
        bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
    };
    const binStart = 20 + jsonLen + 8;

    const prim = gltf.meshes[0].primitives[0];
    const posRaw = readAccessor(dv, gltf, binStart, prim.attributes.POSITION) as Float32Array;
    const idxRaw = prim.indices !== undefined ? readAccessor(dv, gltf, binStart, prim.indices) : null;

    // 包围盒
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < posRaw.length; i += 3) {
        minX = Math.min(minX, posRaw[i]);
        maxX = Math.max(maxX, posRaw[i]);
        minY = Math.min(minY, posRaw[i + 1]);
        maxY = Math.max(maxY, posRaw[i + 1]);
        minZ = Math.min(minZ, posRaw[i + 2]);
        maxZ = Math.max(maxZ, posRaw[i + 2]);
    }
    const rawH = Math.max(0.0001, maxY - minY);
    const scale = targetHeight / rawH;
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;

    const positions = new Float32Array(posRaw.length);
    for (let i = 0; i < posRaw.length; i += 3) {
        positions[i] = (posRaw[i] - cx) * scale;
        positions[i + 1] = (posRaw[i + 1] - minY) * scale;
        positions[i + 2] = (posRaw[i + 2] - cz) * scale;
    }

    let indices: Uint32Array;
    if (idxRaw) {
        indices = new Uint32Array(idxRaw.length);
        for (let i = 0; i < idxRaw.length; i++) indices[i] = idxRaw[i];
    } else {
        indices = new Uint32Array(posRaw.length / 3);
        for (let i = 0; i < indices.length; i++) indices[i] = i;
    }

    return { positions, indices, scale, height: targetHeight };
}
