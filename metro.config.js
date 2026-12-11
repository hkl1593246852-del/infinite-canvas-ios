const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// Metro 默认 assetExts 不含 3D 模型，导演台要 require mannequin.glb
const extraAssets = ["glb", "gltf", "obj", "mtl", "bin", "fbx"];
config.resolver.assetExts = Array.from(new Set([...config.resolver.assetExts, ...extraAssets]));

module.exports = config;
