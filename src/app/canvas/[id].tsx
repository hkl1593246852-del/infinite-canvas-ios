import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import {
    ActivityIndicator,
    Alert,
    Image,
    PanResponder,
    Pressable,
    StyleSheet,
    Text,
    View,
} from "react-native";
import Svg, { Circle, Defs, Path, Pattern, Rect } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fetchCurrentUser, generateImages, listCanvasProjects, saveCanvasProject, storageUrl } from "../../lib/api";
import { chatCompletion, fetchCatalog, pickImageModels, type Catalog } from "../../lib/api-extra";
import { useHaptics } from "../../lib/haptics";
import { useAppStore } from "../../lib/store";
import { font, gap, makeStyles, radius, useColors } from "../../lib/theme";
import { CanvasNodeType, NODE_LABEL, type CanvasConnection, type CanvasNodeData, type CanvasProject } from "../../lib/types";
import { NodeEditorModal } from "../../components/canvas/editor";
import { NodeListDrawer, PromptSheet } from "../../components/canvas/panels";
import { BottomSheet, NodeTypeSheet, SheetList } from "../../components/canvas/sheets";

type Viewport = { tx: number; ty: number; k: number };
const MIN_ZOOM = 0.12;
const MAX_ZOOM = 3;
const STEP_X = 178;
const STEP_Y = 190;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function imageUriOf(node: CanvasNodeData, baseUrl: string): string | null {
    const meta = node.metadata ?? {};
    const ref = Array.isArray(meta.references) ? meta.references[0] : undefined;
    if (typeof ref === "string" && (ref.startsWith("http") || ref.startsWith("data:"))) return ref;
    if (typeof meta.storageKey === "string" && meta.storageKey) return storageUrl(baseUrl, meta.storageKey);
    return null;
}

/** 找一个不与现有节点重叠的格子位置，新节点不再堆在同一个点 */
function nextSpot(nodes: CanvasNodeData[], near?: { x: number; y: number }) {
    const occupied = new Set(
        nodes.map((n) => `${Math.round((n.position.x - 32) / STEP_X)},${Math.round((n.position.y - 56) / STEP_Y)}`),
    );
    const baseX = near ? Math.max(0, Math.round((near.x - 32) / STEP_X)) : 0;
    const baseY = near ? Math.max(0, Math.round((near.y - 56) / STEP_Y)) : 0;
    for (let ring = 0; ring < 12; ring++) {
        for (let dy = -ring; dy <= ring; dy++) {
            for (let dx = -ring; dx <= ring; dx++) {
                const col = baseX + dx;
                const row = baseY + dy;
                if (col < 0 || row < 0) continue;
                const key = `${col},${row}`;
                if (!occupied.has(key)) return { x: 32 + col * STEP_X, y: 56 + row * STEP_Y };
            }
        }
    }
    return { x: 32, y: 56 };
}

export default function CanvasScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const navigation = useNavigation();
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();

    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const fitBaseUrl = useAppStore((s) => s.fitBaseUrl);
    const fitKey = useAppStore((s) => s.fitKey);
    const user = useAppStore((s) => s.user);
    const setUser = useAppStore((s) => s.setUser);
    const toggleTheme = useAppStore((s) => s.toggleTheme);

    const [project, setProject] = useState<CanvasProject | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [vp, setVp] = useState<Viewport>({ tx: 16, ty: 16, k: 0.6 });
    const [selected, setSelected] = useState<string | null>(null);
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [hideConnections, setHideConnections] = useState(false);

    const [addOpen, setAddOpen] = useState(false);
    const [moreOpen, setMoreOpen] = useState(false);
    const [titleOpen, setTitleOpen] = useState(false);
    const [nodeMenu, setNodeMenu] = useState<string | null>(null);
    const [listOpen, setListOpen] = useState(false);
    const [editorId, setEditorId] = useState<string | null>(null);
    const [promptOpen, setPromptOpen] = useState(false);

    const [catalog, setCatalog] = useState<Catalog | null>(null);
    const [imageModel, setImageModel] = useState("gpt-image-1");
    const [promptText, setPromptText] = useState("");
    const [busy, setBusy] = useState(false);
    const [polishing, setPolishing] = useState(false);

    const undoStack = useRef<{ nodes: CanvasNodeData[]; connections: CanvasConnection[] }[]>([]);
    const redoStack = useRef<{ nodes: CanvasNodeData[]; connections: CanvasConnection[] }[]>([]);
    const vpRef = useRef(vp);
    vpRef.current = vp;
    const stage = useRef({ startTx: 0, startTy: 0, pinch: 0 });

    useEffect(() => {
        fetchCatalog(serverUrl)
            .then((res) => {
                setCatalog(res);
                const models = pickImageModels(res);
                if (models.length) setImageModel(models[0]);
            })
            .catch(() => undefined);
    }, [serverUrl]);

    useEffect(() => {
        let alive = true;
        (async () => {
            if (!token) {
                setError("未登录");
                setLoading(false);
                return;
            }
            try {
                const [list, me] = await Promise.all([
                    listCanvasProjects(serverUrl, token),
                    user ? Promise.resolve(user) : fetchCurrentUser(serverUrl, token).catch(() => null),
                ]);
                if (me && !user) setUser(me);
                const found = (list ?? []).find((p) => p.id === id) ?? null;
                if (!alive) return;
                if (!found) setError("这台服务器上找不到这张画布");
                else setProject({ ...found, nodes: found.nodes ?? [], connections: found.connections ?? [] });
            } catch (e) {
                if (alive) setError(e instanceof Error ? e.message : "加载失败");
            } finally {
                if (alive) setLoading(false);
            }
        })();
        return () => {
            alive = false;
        };
    }, [id, serverUrl, token, user, setUser]);

    useEffect(() => {
        navigation.setOptions({ headerShown: false });
    }, [navigation]);

    const pushHistory = useCallback((p: CanvasProject) => {
        undoStack.current.push({ nodes: p.nodes, connections: p.connections });
        if (undoStack.current.length > 40) undoStack.current.shift();
        redoStack.current = [];
    }, []);

    const patch = useCallback(
        (fn: (p: CanvasProject) => CanvasProject, withHistory = true) => {
            setProject((prev) => {
                if (!prev) return prev;
                if (withHistory) pushHistory(prev);
                return fn(prev);
            });
            setDirty(true);
        },
        [pushHistory],
    );

    const undo = useCallback(() => {
        setProject((prev) => {
            if (!prev) return prev;
            const last = undoStack.current.pop();
            if (!last) return prev;
            redoStack.current.push({ nodes: prev.nodes, connections: prev.connections });
            return { ...prev, nodes: last.nodes, connections: last.connections };
        });
        setDirty(true);
        h.soft();
    }, [h]);

    const redo = useCallback(() => {
        setProject((prev) => {
            if (!prev) return prev;
            const next = redoStack.current.pop();
            if (!next) return prev;
            undoStack.current.push({ nodes: prev.nodes, connections: prev.connections });
            return { ...prev, nodes: next.nodes, connections: next.connections };
        });
        setDirty(true);
        h.soft();
    }, [h]);

    const save = useCallback(async () => {
        if (!project || !token || saving) return;
        setSaving(true);
        try {
            const payload = { ...project, updatedAt: new Date().toISOString() };
            await saveCanvasProject(serverUrl, token, payload);
            setProject(payload);
            setDirty(false);
        } catch (e) {
            Alert.alert("保存失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setSaving(false);
        }
    }, [project, saving, serverUrl, token]);

    useEffect(() => {
        if (!dirty) return;
        const t = setTimeout(() => void save(), 2500);
        return () => clearTimeout(t);
    }, [dirty, save]);

    const stagePan = useMemo(
        () =>
            PanResponder.create({
                onStartShouldSetPanResponder: () => false,
                onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) + Math.abs(g.dy) > 6 || g.numberActiveTouches >= 2,
                onPanResponderGrant: () => {
                    stage.current.startTx = vpRef.current.tx;
                    stage.current.startTy = vpRef.current.ty;
                    stage.current.pinch = 0;
                },
                onPanResponderMove: (evt, g) => {
                    const touches = evt.nativeEvent.touches;
                    if (touches.length >= 2) {
                        const dx = touches[0].pageX - touches[1].pageX;
                        const dy = touches[0].pageY - touches[1].pageY;
                        const dist = Math.sqrt(dx * dx + dy * dy);
                        if (stage.current.pinch > 0) {
                            const ratio = dist / stage.current.pinch;
                            setVp((prev) => ({ ...prev, k: clamp(prev.k * ratio, MIN_ZOOM, MAX_ZOOM) }));
                        }
                        stage.current.pinch = dist;
                        return;
                    }
                    setVp((prev) => ({ ...prev, tx: stage.current.startTx + g.dx, ty: stage.current.startTy + g.dy }));
                },
                onPanResponderRelease: () => {
                    stage.current.pinch = 0;
                },
            }),
        [],
    );

    const addNode = useCallback(
        (type: CanvasNodeType) => {
            const spot = nextSpot(project?.nodes ?? []);
            const isText = type === CanvasNodeType.Text;
            patch((p) => ({
                ...p,
                nodes: [
                    ...p.nodes,
                    {
                        id: uid(type),
                        type,
                        title: `${NODE_LABEL[type]} ${p.nodes.length + 1}`,
                        position: spot,
                        width: isText ? 200 : 150,
                        height: isText ? 96 : 168,
                        metadata: isText ? { content: "", status: "idle" } : { status: "idle" },
                    },
                ],
            }));
            h.tap();
        },
        [h, patch, project?.nodes],
    );

    const onPickNodeType = useCallback(
        (kind: "video" | "image" | "audio" | "text" | "compose" | "upload") => {
            if (kind === "compose") {
                h.warn();
                Alert.alert("视频合成", "先放两个视频节点并连起来，再对这个节点执行合成。");
                return;
            }
            if (kind === "upload") {
                setPromptOpen(true);
                return;
            }
            addNode(
                kind === "video"
                    ? CanvasNodeType.Video
                    : kind === "image"
                      ? CanvasNodeType.Image
                      : kind === "audio"
                        ? CanvasNodeType.Audio
                        : CanvasNodeType.Text,
            );
        },
        [addNode, h],
    );

    const nodes = project?.nodes ?? [];
    const connections = project?.connections ?? [];
    const credits = user?.credits ?? 0;
    const models = useMemo(() => {
        const list = pickImageModels(catalog);
        return list.length ? list : [imageModel];
    }, [catalog, imageModel]);

    const centerOf = useCallback(
        (nodeId: string) => {
            const n = nodes.find((x) => x.id === nodeId);
            return n ? { x: n.position.x + n.width / 2, y: n.position.y + n.height / 2 } : null;
        },
        [nodes],
    );

    const arrange = useCallback(() => {
        h.tap();
        patch((p) => {
            const cols = Math.max(1, Math.round(Math.sqrt(p.nodes.length)));
            return {
                ...p,
                nodes: p.nodes.map((n, i) => ({
                    ...n,
                    position: { x: 32 + (i % cols) * STEP_X, y: 56 + Math.floor(i / cols) * STEP_Y },
                })),
            };
        });
        setVp({ tx: 12, ty: 12, k: 0.55 });
    }, [h, patch]);

    const nodeMenuItems = useMemo(() => {
        const node = nodes.find((n) => n.id === nodeMenu);
        if (!node) return [];
        return [
            {
                key: "group",
                label: "创建编组",
                subtitle: "把节点归到一组",
                onPress: () =>
                    patch((p) => ({
                        ...p,
                        nodes: p.nodes.map((n) => (n.id === node.id ? { ...n, metadata: { ...n.metadata, groupId: uid("group") } } : n)),
                    })),
            },
            { key: "edit", label: "编辑", onPress: () => setEditorId(node.id) },
            {
                key: "star",
                label: node.metadata?.starred ? "取消星标" : "添加星标",
                onPress: () =>
                    patch((p) => ({
                        ...p,
                        nodes: p.nodes.map((n) => (n.id === node.id ? { ...n, metadata: { ...n.metadata, starred: !n.metadata?.starred } } : n)),
                    })),
            },
            {
                key: "rename",
                label: "重命名",
                onPress: () =>
                    Alert.prompt?.("重命名节点", node.title, (text) => {
                        if (text?.trim()) patch((p) => ({ ...p, nodes: p.nodes.map((n) => (n.id === node.id ? { ...n, title: text.trim() } : n)) }));
                    }),
            },
            {
                key: "copy",
                label: "复制",
                onPress: () => {
                    const spot = nextSpot(nodes, { x: node.position.x + 40, y: node.position.y + 40 });
                    patch((p) => ({
                        ...p,
                        nodes: [...p.nodes, { ...node, id: uid(node.type), title: `${node.title} 副本`, position: spot }],
                    }));
                },
            },
            { key: "save", label: "保存", subtitle: dirty ? "有未保存的改动" : "已保存", onPress: () => void save() },
            {
                key: "audit",
                label: "合规检测",
                onPress: async () => {
                    const text = String(node.metadata?.prompt ?? node.metadata?.content ?? node.title);
                    if (!fitKey) {
                        Alert.alert("需要令牌", "设置里填上 GouGouAPI 令牌才能跑合规检测。");
                        return;
                    }
                    try {
                        const reply = await chatCompletion({
                            fitBaseUrl,
                            fitKey,
                            model: "gpt-4o-mini",
                            messages: [
                                { role: "system", content: "你是内容合规审核。用一句中文回答：通过 / 需要注意（说明原因）。" },
                                { role: "user", content: text },
                            ],
                        });
                        Alert.alert("合规检测", reply || "无结论");
                    } catch (e) {
                        Alert.alert("检测失败", e instanceof Error ? e.message : "未知错误");
                    }
                },
            },
            {
                key: "delete",
                label: "删除",
                danger: true,
                onPress: () =>
                    patch((p) => ({
                        ...p,
                        nodes: p.nodes.filter((n) => n.id !== node.id),
                        connections: p.connections.filter((cc) => cc.fromNodeId !== node.id && cc.toNodeId !== node.id),
                    })),
            },
        ];
    }, [dirty, fitBaseUrl, fitKey, nodeMenu, nodes, patch, save]);

    const generate = useCallback(async (opts: { ratio: string; duration: string; count: number } = { ratio: "自动", duration: "5s", count: 1 }) => {
        if (!promptText.trim()) {
            h.warn();
            Alert.alert("提示词是空的", "写一段画面描述。");
            return;
        }
        if (!fitKey) {
            h.warn();
            Alert.alert("还没填令牌", "去设置里填 GouGouAPI 令牌。");
            return;
        }
        setBusy(true);
        try {
            const items = await generateImages({
                fitBaseUrl,
                fitKey,
                prompt: promptText.trim(),
                model: imageModel,
                size:
                    opts.ratio === "16:9" || opts.ratio === "4:3"
                        ? "1536x1024"
                        : opts.ratio === "9:16" || opts.ratio === "3:4"
                          ? "1024x1536"
                          : "1024x1024",
                n: Math.max(1, Math.min(4, opts.count)),
            });
            if (!items.length) throw new Error("接口没返回图片");
            const uris = items
                .map((it) => (it.b64_json ? `data:image/png;base64,${it.b64_json}` : it.url))
                .filter((u): u is string => !!u);
            if (!uris.length) throw new Error("接口没返回图片");
            patch((p) => {
                let nodes = [...p.nodes];
                for (const [i, uri] of uris.entries()) {
                    const spot = nextSpot(nodes);
                    nodes = [
                        ...nodes,
                        {
                            id: uid("image"),
                            type: CanvasNodeType.Image,
                            title: `${promptText.slice(0, 10) || "图片"}${uris.length > 1 ? ` ${i + 1}` : ""}`,
                            position: spot,
                            width: 150,
                            height: 168,
                            metadata: { status: "success", prompt: promptText.trim(), references: [uri], model: imageModel },
                        },
                    ];
                }
                return { ...p, nodes };
            });
            h.success();
            setPromptOpen(false);
            setPromptText("");
        } catch (e) {
            h.error();
            Alert.alert("生成失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setBusy(false);
        }
    }, [fitBaseUrl, fitKey, h, imageModel, patch, project?.nodes, promptText]);

    const polish = useCallback(async () => {
        if (!promptText.trim()) {
            h.warn();
            Alert.alert("先写点内容", "写一句大概想法再点优化。");
            return;
        }
        if (!fitKey) {
            h.warn();
            Alert.alert("还没填令牌", "设置里填上 GouGouAPI 令牌。");
            return;
        }
        setPolishing(true);
        try {
            const reply = await chatCompletion({
                fitBaseUrl,
                fitKey,
                model: "gpt-4o-mini",
                messages: [
                    { role: "system", content: "你是图片提示词工程师。把用户的中文想法改写成一条更具体、可出图的中文提示词，只输出提示词本身。" },
                    { role: "user", content: promptText },
                ],
            });
            if (reply.trim()) setPromptText(reply.trim());
            h.success();
        } catch (e) {
            Alert.alert("优化失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setPolishing(false);
        }
    }, [fitBaseUrl, fitKey, h, promptText]);

    const references = useMemo(
        () =>
            nodes
                .filter((n) => imageUriOf(n, serverUrl))
                .slice(0, 6)
                .map((n, i) => ({ id: n.id, uri: imageUriOf(n, serverUrl), label: `图片${i + 1}` })),
        [nodes, serverUrl],
    );

    if (loading) {
        return (
            <View style={styles.center}>
                <ActivityIndicator color={c.accent} />
                <Text style={styles.dim}>正在加载画布…</Text>
            </View>
        );
    }
    if (error || !project) {
        return (
            <View style={styles.center}>
                <Text style={styles.title}>打不开这张画布</Text>
                <Text style={styles.dim}>{error ?? "未知原因"}</Text>
            </View>
        );
    }

    const editorNode = nodes.find((n) => n.id === editorId) ?? null;

    return (
        <View style={styles.root}>
            <View style={[styles.topBar, { paddingTop: insets.top + gap.sm }]}>
                <Pressable
                    style={styles.roundBtn}
                    onPress={() => {
                        h.tap();
                        void save().then(() => router.back());
                    }}
                    hitSlop={8}
                >
                    <Text style={styles.roundBtnText}>×</Text>
                </Pressable>
                <Pressable style={styles.titleChip} onPress={() => { h.select(); setTitleOpen(true); }}>
                    <Text style={styles.titleText} numberOfLines={1}>
                        {project.title || "未命名项目"}
                    </Text>
                    <Text style={styles.chev}>⌄</Text>
                </Pressable>
                <View style={styles.topRight}>
                    <Pressable style={styles.creditChip} onPress={() => { h.select(); toggleTheme(); }}>
                        <Text style={styles.creditText}>⚡{Math.round(credits)}</Text>
                    </Pressable>
                    <Pressable style={styles.roundBtn} onPress={() => { h.tap(); setListOpen(true); }} hitSlop={8}>
                        <Text style={styles.listIcon}>≡</Text>
                    </Pressable>
                </View>
            </View>

            <View style={styles.stage} {...stagePan.panHandlers}>
                <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
                    <Defs>
                        <Pattern id="dots" width={26} height={26} patternUnits="userSpaceOnUse">
                            <Circle cx={1.3} cy={1.3} r={1.3} fill={c.dot} />
                        </Pattern>
                    </Defs>
                    <Rect width="100%" height="100%" fill="url(#dots)" />
                    {!hideConnections
                        ? connections.map((cc) => {
                              const a = centerOf(cc.fromNodeId);
                              const b = centerOf(cc.toNodeId);
                              if (!a || !b) return null;
                              const x1 = a.x * vp.k + vp.tx;
                              const y1 = a.y * vp.k + vp.ty;
                              const x2 = b.x * vp.k + vp.tx;
                              const y2 = b.y * vp.k + vp.ty;
                              const dx = Math.max(24, Math.abs(x2 - x1) * 0.5);
                              return (
                                  <Path
                                      key={cc.id}
                                      d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
                                      stroke={c.edge}
                                      strokeWidth={1.4}
                                      fill="none"
                                  />
                              );
                          })
                        : null}
                </Svg>

                {nodes.map((node) => {
                    const left = node.position.x * vp.k + vp.tx;
                    const top = node.position.y * vp.k + vp.ty;
                    return (
                        <NodeCard
                            key={node.id}
                            node={node}
                            uri={imageUriOf(node, serverUrl)}
                            screen={{ left, top, width: Math.max(44, node.width * vp.k), height: Math.max(44, node.height * vp.k) }}
                            selected={node.id === selected}
                            scale={vp.k}
                            onSelect={() => {
                                setSelected(node.id);
                                h.select();
                            }}
                            onOpen={() => setEditorId(node.id)}
                            onLongPress={() => {
                                setSelected(node.id);
                                h.longPress();
                                setNodeMenu(node.id);
                            }}
                            onDragStart={() => h.grab()}
                            onMove={(x, y) =>
                                setProject((prev) =>
                                    prev
                                        ? { ...prev, nodes: prev.nodes.map((n) => (n.id === node.id ? { ...n, position: { x, y } } : n)) }
                                        : prev,
                                )
                            }
                            onMoveEnd={() => {
                                setProject((prev) => {
                                    if (prev) pushHistory(prev);
                                    return prev;
                                });
                                setDirty(true);
                                h.soft();
                            }}
                        />
                    );
                })}

                {nodes.length === 0 ? (
                    <View pointerEvents="none" style={styles.emptyOverlay}>
                        <Text style={styles.emptyTitle}>空画布</Text>
                        <Text style={styles.emptyText}>点左下「＋」加节点，长按节点看更多操作</Text>
                    </View>
                ) : null}
            </View>

            <View style={[styles.bottomBar, { paddingBottom: insets.bottom + gap.md }]}>
                <Pressable style={styles.addBtn} onPress={() => { h.tap(); setAddOpen(true); }}>
                    <Text style={styles.addBtnText}>＋</Text>
                </Pressable>
                <View style={styles.bottomRight}>
                    <Pressable style={styles.smallRound} onPress={undo} hitSlop={6}>
                        <Text style={styles.smallIcon}>↶</Text>
                    </Pressable>
                    <Pressable style={styles.smallRound} onPress={redo} hitSlop={6}>
                        <Text style={styles.smallIcon}>↷</Text>
                    </Pressable>
                    <Pressable style={styles.smallRound} onPress={() => { h.tap(); setMoreOpen(true); }} hitSlop={6}>
                        <Text style={styles.smallIcon}>···</Text>
                    </Pressable>
                </View>
            </View>

            <NodeTypeSheet visible={addOpen} onClose={() => setAddOpen(false)} onPick={onPickNodeType} />

            <BottomSheet visible={moreOpen} onClose={() => setMoreOpen(false)} title="画布操作">
                <SheetList
                    onClose={() => setMoreOpen(false)}
                    items={[
                        { key: "arrange", label: "整理画布", subtitle: "按网格重排所有节点", onPress: arrange },
                        {
                            key: "hide",
                            label: hideConnections ? "显示连线" : "隐藏连线",
                            subtitle: "只影响本机显示",
                            onPress: () => setHideConnections((v) => !v),
                        },
                        { key: "prompt", label: "新建生成", subtitle: "写提示词直接在画布上出图", onPress: () => setPromptOpen(true) },
                        { key: "theme", label: "切换深浅色", onPress: () => toggleTheme() },
                        { key: "save", label: dirty ? "保存改动" : "已保存", onPress: () => void save() },
                    ]}
                />
            </BottomSheet>

            <BottomSheet visible={titleOpen} onClose={() => setTitleOpen(false)} title="画布">
                <SheetList
                    onClose={() => setTitleOpen(false)}
                    items={[
                        {
                            key: "rename",
                            label: "重命名画布",
                            onPress: () =>
                                Alert.prompt?.("重命名画布", project.title, (text) => {
                                    if (text?.trim()) patch((p) => ({ ...p, title: text.trim() }));
                                }),
                        },
                        { key: "list", label: "所有节点", subtitle: `${nodes.length} 个`, onPress: () => setListOpen(true) },
                        { key: "arrange", label: "整理画布", onPress: arrange },
                        { key: "save", label: "保存", onPress: () => void save() },
                        { key: "back", label: "回画布列表", onPress: () => router.back() },
                    ]}
                />
            </BottomSheet>

            <BottomSheet visible={nodeMenu !== null} onClose={() => setNodeMenu(null)} title="节点操作">
                <SheetList items={nodeMenuItems} onClose={() => setNodeMenu(null)} />
            </BottomSheet>

            <NodeListDrawer
                visible={listOpen}
                nodes={nodes}
                onClose={() => setListOpen(false)}
                onLocate={(nodeId) => {
                    const n = nodes.find((x) => x.id === nodeId);
                    if (!n) return;
                    setSelected(nodeId);
                    setVp((prev) => ({ tx: -n.position.x * prev.k + 80, ty: -n.position.y * prev.k + 220, k: prev.k }));
                }}
                resolveImage={(n) => imageUriOf(n, serverUrl)}
            />

            <PromptSheet
                visible={promptOpen}
                onClose={() => setPromptOpen(false)}
                onSubmit={(opts) => void generate(opts)}
                busy={busy}
                credits={credits}
                references={references}
                model={imageModel}
                models={models}
                onModelChange={setImageModel}
                prompt={promptText}
                onPromptChange={setPromptText}
                onPolish={() => void polish()}
                polishing={polishing}
                notify={(msg) => Alert.alert("提示", msg)}
            />

            <NodeEditorModal
                visible={!!editorNode}
                node={editorNode}
                uri={editorNode ? imageUriOf(editorNode, serverUrl) : null}
                onClose={() => setEditorId(null)}
                onDelete={() => {
                    if (editorNode) {
                        patch((p) => ({
                            ...p,
                            nodes: p.nodes.filter((n) => n.id !== editorNode.id),
                            connections: p.connections.filter((cc) => cc.fromNodeId !== editorNode.id && cc.toNodeId !== editorNode.id),
                        }));
                    }
                    setEditorId(null);
                }}
                onRename={(title) => {
                    if (editorNode) patch((p) => ({ ...p, nodes: p.nodes.map((n) => (n.id === editorNode.id ? { ...n, title } : n)) }));
                }}
                onPromptChange={(text) => {
                    setPromptText(text);
                    setPromptOpen(true);
                }}
                onPolish={() => {
                    if (editorNode?.metadata?.prompt) setPromptText(String(editorNode.metadata.prompt));
                    setPromptOpen(true);
                }}
                polishing={polishing}
                onRegenerate={() => {
                    if (editorNode?.metadata?.prompt) setPromptText(String(editorNode.metadata.prompt));
                    setEditorId(null);
                    setPromptOpen(true);
                }}
                onAddNode={() => {
                    setEditorId(null);
                    setAddOpen(true);
                }}
            />
        </View>
    );
}

type NodeCardProps = {
    node: CanvasNodeData;
    uri: string | null;
    screen: { left: number; top: number; width: number; height: number };
    selected: boolean;
    scale: number;
    onSelect: () => void;
    onOpen: () => void;
    onLongPress: () => void;
    onDragStart: () => void;
    onMove: (x: number, y: number) => void;
    onMoveEnd: () => void;
};

function NodeCard({ node, uri, screen, selected, scale, onSelect, onOpen, onLongPress, onDragStart, onMove, onMoveEnd }: NodeCardProps) {
    const styles = useStyles();
    const c = useColors();

    // 手势对象只建一次，位置走 ref：避免拖动时 setState → 重建 PanResponder → 手势中断
    const posRef = useRef({ x: node.position.x, y: node.position.y });
    posRef.current = { x: node.position.x, y: node.position.y };
    const scaleRef = useRef(scale);
    scaleRef.current = scale;
    const cbRef = useRef({ onSelect, onMove, onMoveEnd, onDragStart });
    cbRef.current = { onSelect, onMove, onMoveEnd, onDragStart };
    const start = useRef({ x: 0, y: 0 });

    const pan = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => false,
            onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) + Math.abs(g.dy) > 3,
            onPanResponderTerminationRequest: () => false,
            onPanResponderGrant: () => {
                start.current = { x: posRef.current.x, y: posRef.current.y };
                cbRef.current.onSelect();
                cbRef.current.onDragStart();
            },
            onPanResponderMove: (_, g) => {
                cbRef.current.onMove(start.current.x + g.dx / scaleRef.current, start.current.y + g.dy / scaleRef.current);
            },
            onPanResponderRelease: () => cbRef.current.onMoveEnd(),
            onPanResponderTerminate: () => cbRef.current.onMoveEnd(),
        }),
    ).current;

    return (
        <View
            style={[styles.cardWrap, { left: screen.left, top: screen.top, width: screen.width, height: screen.height }, selected && styles.cardWrapSelected]}
            {...pan.panHandlers}
        >
            <Pressable style={{ flex: 1 }} onPress={onOpen} onLongPress={onLongPress} delayLongPress={320}>
                {uri ? (
                    <Image source={{ uri }} style={styles.cardImage} resizeMode="cover" />
                ) : (
                    <View style={styles.cardEmpty}>
                        <Text style={[styles.cardEmptyText, { color: c.textDim }]}>{NODE_LABEL[node.type]?.[0] ?? "N"}</Text>
                    </View>
                )}
            </Pressable>
            {node.metadata?.starred ? <Text style={styles.star}>★</Text> : null}
            {node.metadata?.status === "error" ? <View style={[styles.errorDot, { backgroundColor: c.danger }]} /> : null}
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.canvasBg },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: gap.md, backgroundColor: c.canvasBg },
    title: { color: c.text, fontSize: font.lg, fontWeight: "600" },
    dim: { color: c.textDim, fontSize: font.sm },
    topBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: gap.md,
        paddingBottom: gap.sm,
        gap: gap.sm,
        backgroundColor: c.bg,
    },
    roundBtn: {
        width: 36,
        height: 36,
        borderRadius: radius.pill,
        backgroundColor: c.chipBg,
        alignItems: "center",
        justifyContent: "center",
    },
    roundBtnText: { color: c.text, fontSize: 18, marginTop: -1 },
    listIcon: { color: c.text, fontSize: 16 },
    titleChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: gap.xs,
        paddingHorizontal: gap.md,
        paddingVertical: 8,
        borderRadius: radius.pill,
        backgroundColor: c.chipBg,
        flexShrink: 1,
    },
    titleText: { color: c.text, fontSize: font.md, fontWeight: "600", maxWidth: 140 },
    chev: { color: c.textDim, fontSize: font.xs },
    topRight: { flexDirection: "row", gap: gap.sm, alignItems: "center" },
    creditChip: { backgroundColor: c.chipBg, borderRadius: radius.pill, paddingHorizontal: gap.md, paddingVertical: 8 },
    creditText: { color: c.text, fontSize: font.sm },
    stage: { flex: 1, overflow: "hidden" },
    cardWrap: {
        position: "absolute",
        borderRadius: radius.md,
        overflow: "hidden",
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
    },
    cardWrapSelected: { borderColor: c.accent, borderWidth: 1.5 },
    cardImage: { width: "100%", height: "100%" },
    cardEmpty: { flex: 1, alignItems: "center", justifyContent: "center" },
    cardEmptyText: { fontSize: font.sm },
    star: { position: "absolute", right: 4, top: 2, color: "#fadb14", fontSize: font.xs },
    errorDot: { position: "absolute", right: 4, bottom: 4, width: 6, height: 6, borderRadius: 3 },
    emptyOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", gap: gap.xs },
    emptyTitle: { color: c.text, fontSize: font.md, fontWeight: "600" },
    emptyText: { color: c.textFaint, fontSize: font.sm },
    bottomBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: gap.lg,
        paddingTop: gap.md,
        backgroundColor: c.bg,
    },
    addBtn: {
        width: 46,
        height: 46,
        borderRadius: radius.pill,
        backgroundColor: c.chipBg,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: c.border,
    },
    addBtnText: { color: c.text, fontSize: 22, marginTop: -2 },
    bottomRight: { flexDirection: "row", gap: gap.sm, alignItems: "center" },
    smallRound: {
        width: 44,
        height: 36,
        borderRadius: radius.pill,
        backgroundColor: c.chipBg,
        alignItems: "center",
        justifyContent: "center",
    },
    smallIcon: { color: c.text, fontSize: font.md },
}));
