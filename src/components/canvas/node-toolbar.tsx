import type { ReactNode } from "react";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

export type NodeTool = {
    key: string;
    label: string;
    icon: ReactNode;
    onPress: () => void;
    danger?: boolean;
};

/**
 * 选中节点上方的黑色悬浮工具条。
 * 对齐网页端 canvas-node-hover-toolbar.tsx：
 *   absolute z-[70] -translate-x-1/2 -translate-y-full rounded-xl border border-white/10
 *   bg-[#242424] px-2 text-[13px] text-[#f3f3f3] shadow-[0_8px_28px_rgba(0,0,0,.28)]
 *   left = viewport.x + (node.x + node.width / 2) * viewport.k
 *   top  = viewport.y + node.y * viewport.k - 14
 */
export function CanvasNodeToolbar({
    centerX,
    nodeTop,
    items,
}: {
    centerX: number;
    nodeTop: number;
    items: NodeTool[];
}) {
    const [width, setWidth] = useState(0);
    const HEIGHT = 40;

    return (
        <View
            onLayout={(e) => {
                const w = e.nativeEvent.layout.width;
                if (Math.abs(w - width) > 0.5) setWidth(w);
            }}
            style={{
                position: "absolute",
                left: Math.max(6, centerX - width / 2),
                top: Math.max(6, nodeTop - 14 - HEIGHT),
                height: HEIGHT,
                flexDirection: "row",
                alignItems: "center",
                gap: 2,
                paddingHorizontal: 8,
                borderRadius: 12,
                backgroundColor: "#242424",
                borderWidth: 1,
                borderColor: "rgba(255,255,255,0.10)",
                opacity: width ? 1 : 0,
                shadowColor: "#000",
                shadowOpacity: 0.28,
                shadowRadius: 14,
                shadowOffset: { width: 0, height: 8 },
                elevation: 8,
            }}
        >
            {items.map((t) => (
                <Pressable
                    key={t.key}
                    onPress={t.onPress}
                    hitSlop={4}
                    style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        height: 32,
                        paddingHorizontal: 8,
                        borderRadius: 8,
                    }}
                >
                    {t.icon}
                    <Text style={{ color: t.danger ? "#f87171" : "#f3f3f3", fontSize: 13 }}>{t.label}</Text>
                </Pressable>
            ))}
        </View>
    );
}
