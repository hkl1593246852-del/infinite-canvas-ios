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
    TextInput,
    View,
} from "react-native";
import Svg, { Circle, Defs, Path, Pattern, Rect } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fetchCurrentUser, generateImages, listCanvasProjects, saveCanvasProject, storageUrl } from "../../lib/api";
import { chatCompletion, fetchCatalog, pickImageModels, type Catalog } from "../../lib/api-extra";
import { useAppStore } from "../../lib/store";
import { colors, radius } from "../../lib/theme";
import { CanvasNodeType, NODE_LABEL, type CanvasConnection, type CanvasNodeData, type CanvasProject } from "../../lib/types";
import { NodeEditorModal } from "../../components/canvas/editor";
import { NodeListDrawer, PromptSheet } from "../../components/canvas/panels";
import { BottomSheet, NodeTypeSheet, SheetList } from "../../components/canvas/sheets";

type Viewport = { tx: number; ty: number; k: number };
const MIN_ZOOM = 0.12;
const MAX_ZOOM = 3;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function imageUriOf(node: CanvasNodeData, baseUrl: string): string | null {
    const meta = node.metadata ?? {};
    const ref = Array.isArray(meta.references) ? meta.references[0] : undefined;
    if (typeof ref === "string" && (ref.startsWith("http") || ref.startsWith("data:"))) return ref;
    if (typeof meta.storageKey === "string" && meta.storageKey) return storageUrl(baseUrl, meta.storageKey);
    return null;
}

export default function CanvasScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const navigation = useNavigation();
    const router = useRouter();
    const insets = useSafeAreaInsets();

    const serverUrl = useAppStore((s) => s.serverUrl);
    const token = useAppStore((s) => s.token);
    const fitBaseUrl = useAppStore((s) => s.fitBaseUrl);
    const fitKey = useAppStore((s) => s.fitKey);
    const user = useAppStore((s) => s.user);
    const setUser = useAppStore((s) => s.setUser);

    const [project, setProject] = useState<CanvasProject | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [vp, setVp] = useState<Viewport>({ tx: 16, ty: 16, k: 0.55 });
    const [selected, setSelected] = useState<string | null>(null);
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [hideConnections, setHideConnections] = useState(false);

    // 浮层
    const [addOpen, setAddOpen] = useState(false);
    const [moreOpen, setMoreOpen] = useState(false);
    const [titleOpen, setTitleOpen] = useState(false);
    const [nodeMenu, setNodeMenu] = useState<string | null>(null);
    const [listOpen, setListOpen] = useState(false);
    const [editorId, setEditorId] = useState<string | null>(null);
    const [promptOpen, setPromptOpen] = useState(false);

    // 生成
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
            .then((c) => {
                setCatalog(c);
                const models = pickImageModels(c);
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

    const snapshot = useCallback(() => {
        if (!project) return;
        undoStack.current.push({ nodes: project.nodes, connections: project.connections });
        if (undoStack.current.length > 40) undoStack.current.shift();
        redoStack.current = [];
    }, [project]);

    const patch = useCallback(
        (fn: (p: CanvasProject) => CanvasProject, withHistory = true) => {
            setProject((prev) => {
                if (!prev) return prev;
                if (withHistory) {
                    undoStack.current.push({ nodes: prev.nodes, connections: prev.connections });
                    if (undoStack.current.length > 40) undoStack.current.shift();
                    redoStack.current = [];
                }
                return fn(prev);
            });
            setDirty(true);
        },
        [],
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
    }, []);

    const redo = useCallback(() => {
        setProject((prev) => {
            if (!prev) return prev;
            const next = redoStack.current.pop();
            if (!next) return prev;
            undoStack.current.push({ nodes: prev.nodes, connections: prev.connections });
            return { ...prev, nodes: next.nodes, connections: next.connections };
        });
        setDirty(true);
    }, []);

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

    const centerWorld = useCallback(() => {
        const v = vpRef.current;
        return { x: (-v.tx + 150) / v.k, y: (-v.ty + 260) / v.k };
    }, []);

    const addNode = useCallback(
        (node: CanvasNodeData) => patch((p) => ({ ...p, nodes: [...p.nodes, node] })),
        [patch],
    );

    const onPickNodeType = useCallback(
        (kind: "video" | "image" | "audio" | "text" | "compose" | "upload") => {
            const p = centerWorld();
            if (kind === "compose") {
                Alert.alert("视频合成", "先加两个视频节点并连线，再对这个节点执行合成。");
                return;
            }
            if (kind === "upload") {
                setPromptOpen(true);
                return;
            }
            const type =
                kind === "video" ? CanvasNodeType.Video : kind === "image" ? CanvasNodeType.Image : kind === "audio" ? CanvasNodeType.Audio : CanvasNodeType.Text;
            const baseW = type === CanvasNodeType.Text ? 220 : 140;
            const baseH = type === CanvasNodeType.Text ? 90 : 100;
            addNode({
                id: uid(type),
                type,
                title: `${NODE_LABEL[type]} ${((project?.nodes.length ?? 0) + 1)}`,
                position: p,
                width: baseW,
                height: baseH,
                metadata: type === CanvasNodeType.Text ? { content: "", status: "idle" } : { status: "idle" },
            });
        },
        [addNode, centerWorld, project?.nodes.length],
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
        patch((p) => {
            const cols = Math.max(1, Math.round(Math.sqrt(p.nodes.length)));
            return {
                ...p,
                nodes: p.nodes.map((n, i) => ({
                    ...n,
                    position: { x: 60 + (i % cols) * 200, y: 60 + Math.floor(i / cols) * 180 },
                })),
            };
        });
        setVp({ tx: 12, ty: 12, k: 0.5 });
    }, [patch]);

    const nodeMenuItems = useMemo(() => {
        const node = nodes.find((n) => n.id === nodeMenu);
        if (!node) return [];
        return [
            {
                key: "group",
                label: "创建编组",
                subtitle: "把选中的节点归到一组",
                onPress: () =>
                    patch((p) => ({
                        ...p,
                        nodes: p.nodes.map((n) =>
                            n.id === node.id ? { ...n, metadata: { ...n.metadata, groupId: uid("group") } } : n,
                        ),
                    })),
            },
            { key: "edit", label: "编辑", onPress: () => setEditorId(node.id) },
            {
                key: "star",
                label: node.metadata?.starred ? "取消星标" : "添加星标",
                onPress: () =>
                    patch((p) => ({
                        ...p,
                        nodes: p.nodes.map((n) =>
                            n.id === node.id ? { ...n, metadata: { ...n.metadata, starred: !n.metadata?.starred } } : n,
                        ),
                    })),
            },
            {
                key: "rename",
                label: "重命名",
                onPress: () =>
                    Alert.prompt?.("重命名节点", node.title, (text) => {
                        if (text?.trim())
                            patch((p) => ({
                                ...p,
                                nodes: p.nodes.map((n) => (n.id === node.id ? { ...n, title: text.trim() } : n)),
                            }));
                    }),
            },
            {
                key: "copy",
                label: "复制",
                onPress: () =>
                    patch((p) => ({
                        ...p,
                        nodes: [
                            ...p.nodes,
                            {
                                ...node,
                                id: uid(node.type),
                                title: `${node.title} 副本`,
                                position: { x: node.position.x + 40, y: node.position.y + 40 },
                            },
                        ],
                    })),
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
                        connections: p.connections.filter((c) => c.fromNodeId !== node.id && c.toNodeId !== node.id),
                    })),
            },
        ];
    }, [dirty, fitBaseUrl, fitKey, nodeMenu, nodes, patch, save]);

    const generate = useCallback(async () => {
        if (!promptText.trim()) {
            Alert.alert("提示词是空的", "写一段画面描述。");
            return;
        }
        if (!fitKey) {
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
                size: "1024x1024",
                n: 1,
            });
            const item = items[0];
            const uri = item?.b64_json ? `data:image/png;base64,${item.b64_json}` : item?.url;
            if (!uri) throw new Error("接口没返回图片");
            const p = centerWorld();
            addNode({
                id: uid("image"),
                type: CanvasNodeType.Image,
                title: promptText.slice(0, 12) || "图片",
                position: p,
                width: 150,
                height: 150,
                metadata: { status: "success", prompt: promptText.trim(), references: [uri], model: imageModel },
            });
            setPromptOpen(false);
            setPromptText("");
        } catch (e) {
            Alert.alert("生成失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setBusy(false);
        }
    }, [addNode, centerWorld, fitBaseUrl, fitKey, imageModel, promptText]);

    const polish = useCallback(async () => {
        if (!promptText.trim()) {
            Alert.alert("先写点内容", "写一句大概想法，再点优化。");
            return;
        }
        if (!fitKey) {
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
        } catch (e) {
            Alert.alert("优化失败", e instanceof Error ? e.message : "未知错误");
        } finally {
            setPolishing(false);
        }
    }, [fitBaseUrl, fitKey, promptText]);

    const references = useMemo(() => {
        return nodes
            .filter((n) => imageUriOf(n, serverUrl))
            .slice(0, 6)
            .map((n, i) => ({ id: n.id, uri: imageUriOf(n, serverUrl), label: `图片${i + 1}` }));
    }, [nodes, serverUrl]);

    if (loading) {
        return (
            <View style={styles.center}>
                <ActivityIndicator color={colors.accent} />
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
            {/* 顶部栏 */}
            <View style={[styles.topBar, { paddingTop: insets.top + 6 }]}>
                <Pressable style={styles.roundBtn} onPress={() => router.back()} hitSlop={8}>
                    <Text style={styles.roundBtnText}>×</Text>
                </Pressable>
                <Pressable style={styles.titleChip} onPress={() => setTitleOpen(true)}>
                    <Text style={styles.titleText} numberOfLines={1}>
                        {project.title || "未命名项目"}
                    </Text>
                    <Text style={styles.chev}>⌄</Text>
                </Pressable>
                <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                    <View style={styles.creditChip}>
                        <Text style={styles.creditText}>⚡{Math.round(credits)}</Text>
                    </View>
                    <Pressable style={styles.roundBtn} onPress={() => setListOpen(true)} hitSlop={8}>
                        <Text style={styles.listIcon}>≡</Text>
                    </Pressable>
                </View>
            </View>

            {/* 画布 */}
            <View style={styles.stage} {...stagePan.panHandlers}>
                <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
                    <Defs>
                        <Pattern id="dots" width={26} height={26} patternUnits="userSpaceOnUse">
                            <Circle cx={1.3} cy={1.3} r={1.3} fill="#202020" />
                        </Pattern>
                    </Defs>
                    <Rect width="100%" height="100%" fill="url(#dots)" />
                    {!hideConnections
                        ? connections.map((c) => {
                              const a = centerOf(c.fromNodeId);
                              const b = centerOf(c.toNodeId);
                              if (!a || !b) return null;
                              const x1 = a.x * vp.k + vp.tx;
                              const y1 = a.y * vp.k + vp.ty;
                              const x2 = b.x * vp.k + vp.tx;
                              const y2 = b.y * vp.k + vp.ty;
                              const dx = Math.max(24, Math.abs(x2 - x1) * 0.5);
                              return (
                                  <Path
                                      key={c.id}
                                      d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
                                      stroke="#4a4a4a"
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
                    const w = Math.max(44, node.width * vp.k);
                    const h = Math.max(44, node.height * vp.k);
                    const uri = imageUriOf(node, serverUrl);
                    const isSelected = node.id === selected;
                    return (
                        <NodeCard
                            key={node.id}
                            node={node}
                            uri={uri}
                            screen={{ left, top, width: w, height: h }}
                            selected={isSelected}
                            scale={vp.k}
                            onSelect={() => setSelected(node.id)}
                            onOpen={() => setEditorId(node.id)}
                            onLongPress={() => {
                                setSelected(node.id);
                                setNodeMenu(node.id);
                            }}
                            onMove={(x, y) =>
                                setProject((prev) =>
                                    prev
                                        ? {
                                              ...prev,
                                              nodes: prev.nodes.map((n) => (n.id === node.id ? { ...n, position: { x, y } } : n)),
                                          }
                                        : prev,
                                )
                            }
                            onMoveEnd={() => {
                                snapshot();
                                setDirty(true);
                            }}
                        />
                    );
                })}

                {nodes.length === 0 ? (
                    <View pointerEvents="none" style={styles.emptyOverlay}>
                        <Text style={styles.emptyTitle}>空画布</Text>
                        <Text style={styles.emptyText}>点左下「＋」加节点，长按节点有更多操作</Text>
                    </View>
                ) : null}
            </View>

            {/* 底部栏 */}
            <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 10 }]}>
                <Pressable style={styles.addBtn} onPress={() => setAddOpen(true)}>
                    <Text style={styles.addBtnText}>＋</Text>
                </Pressable>
                <View style={styles.bottomRight}>
                    <Pressable style={styles.smallRound} onPress={undo} hitSlop={6}>
                        <Text style={styles.smallIcon}>↶</Text>
                    </Pressable>
                    <Pressable style={styles.smallRound} onPress={redo} hitSlop={6}>
                        <Text style={styles.smallIcon}>↷</Text>
                    </Pressable>
                    <Pressable style={styles.smallRound} onPress={() => setMoreOpen(true)} hitSlop={6}>
                        <Text style={styles.smallIcon}>···</Text>
                    </Pressable>
                </View>
            </View>

            {/* 浮层 */}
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
                                    if (text?.trim())
                                        patch((p) => ({ ...p, title: text.trim() }));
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
                    setVp({ tx: -n.position.x * vp.k + 80, ty: -n.position.y * vp.k + 220, k: vp.k });
                }}
                resolveImage={(n) => imageUriOf(n, serverUrl)}
            />

            <PromptSheet
                visible={promptOpen}
                onClose={() => setPromptOpen(false)}
                onSubmit={() => void generate()}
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
                            connections: p.connections.filter((c) => c.fromNodeId !== editorNode.id && c.toNodeId !== editorNode.id),
                        }));
                    }
                    setEditorId(null);
                }}
                onRename={(title) => {
                    if (editorNode)
                        patch((p) => ({ ...p, nodes: p.nodes.map((n) => (n.id === editorNode.id ? { ...n, title } : n)) }));
                }}
                onPromptChange={(text) => {
                    if (editorNode) {
                        setPromptText(text);
                        setPromptOpen(true);
                    }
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
    onMove: (x: number, y: number) => void;
    onMoveEnd: () => void;
};

function NodeCard({ node, uri, screen, selected, scale, onSelect, onOpen, onLongPress, onMove, onMoveEnd }: NodeCardProps) {
    const start = useRef({ x: node.position.x, y: node.position.y, moved: false });
    const pan = useMemo(
        () =>
            PanResponder.create({
                onStartShouldSetPanResponder: () => false,
                onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) + Math.abs(g.dy) > 5,
                onPanResponderGrant: () => {
                    start.current = { x: node.position.x, y: node.position.y, moved: true };
                    onSelect();
                },
                onPanResponderMove: (_, g) => {
                    onMove(start.current.x + g.dx / scale, start.current.y + g.dy / scale);
                },
                onPanResponderRelease: () => onMoveEnd(),
                onPanResponderTerminate: () => onMoveEnd(),
            }),
        [node.position.x, node.position.y, onMove, onMoveEnd, onSelect, scale],
    );

    return (
        <View style={[styles.cardWrap, { left: screen.left, top: screen.top, width: screen.width, height: screen.height }, selected && styles.cardWrapSelected]} {...pan.panHandlers}>
            <Pressable style={{ flex: 1 }} onPress={onOpen} onLongPress={onLongPress} delayLongPress={350}>
                {uri ? (
                    <Image source={{ uri }} style={styles.cardImage} resizeMode="cover" />
                ) : (
                    <View style={styles.cardEmpty}>
                        <Text style={styles.cardEmptyText}>{NODE_LABEL[node.type]?.[0] ?? "N"}</Text>
                    </View>
                )}
            </Pressable>
            {node.metadata?.starred ? <Text style={styles.star}>★</Text> : null}
            {node.metadata?.status === "error" ? <View style={styles.errorDot} /> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: "#111" },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: "#111" },
    title: { color: colors.text, fontSize: 17, fontWeight: "600" },
    dim: { color: colors.textDim, fontSize: 13 },
    topBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 12,
        paddingBottom: 8,
        gap: 8,
        backgroundColor: "#111",
    },
    roundBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: "rgba(255,255,255,0.1)",
        alignItems: "center",
        justifyContent: "center",
    },
    roundBtnText: { color: colors.text, fontSize: 17, marginTop: -1 },
    listIcon: { color: colors.text, fontSize: 15 },
    titleChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 999,
        backgroundColor: "rgba(255,255,255,0.08)",
        flexShrink: 1,
    },
    titleText: { color: colors.text, fontSize: 13, fontWeight: "600", maxWidth: 150 },
    chev: { color: colors.textDim, fontSize: 11 },
    creditChip: { backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
    creditText: { color: colors.text, fontSize: 12 },
    stage: { flex: 1, overflow: "hidden" },
    cardWrap: {
        position: "absolute",
        borderRadius: 8,
        overflow: "hidden",
        backgroundColor: "#1b1b1b",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,0.08)",
    },
    cardWrapSelected: { borderColor: colors.accent, borderWidth: 1.5 },
    cardImage: { width: "100%", height: "100%" },
    cardEmpty: { flex: 1, alignItems: "center", justifyContent: "center" },
    cardEmptyText: { color: colors.textDim, fontSize: 13 },
    star: { position: "absolute", right: 4, top: 2, color: "#fadb14", fontSize: 11 },
    errorDot: { position: "absolute", right: 4, bottom: 4, width: 6, height: 6, borderRadius: 3, backgroundColor: colors.danger },
    emptyOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", gap: 6 },
    emptyTitle: { color: colors.text, fontSize: 15, fontWeight: "600" },
    emptyText: { color: colors.textFaint, fontSize: 12 },
    bottomBar: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 14,
        paddingTop: 8,
        backgroundColor: "#111",
    },
    addBtn: {
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: "rgba(255,255,255,0.12)",
        alignItems: "center",
        justifyContent: "center",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: "rgba(255,255,255,0.16)",
    },
    addBtnText: { color: colors.text, fontSize: 22, marginTop: -2 },
    bottomRight: { flexDirection: "row", gap: 8, alignItems: "center" },
    smallRound: {
        width: 40,
        height: 34,
        borderRadius: 17,
        backgroundColor: "rgba(255,255,255,0.08)",
        alignItems: "center",
        justifyContent: "center",
    },
    smallIcon: { color: colors.text, fontSize: 15 },
});
