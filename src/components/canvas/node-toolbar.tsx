import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";

import { useColors } from "../../lib/theme";

export type NodeTool = {
    key: string;
    label: string;
    icon: ReactNode;
    onPress: () => void;
    danger?: boolean;
    active?: boolean;
};

/**
 * 选中节点上方的悬浮工具条。
 * 对齐网页端 canvas-node-hover-toolbar.tsx 的圆角、顶部 14px 间距与条目尺寸；
 * 按应用主题着色（浅色主题是浅色条，深色主题是深色条），
 * 当快捷工具多到超出屏幕时可以在条内横向滑动查看。
 * showLabels=false 时只显示图标（对应网页端「显示按钮文字」开关）。
 * trailing 固定在右端（图片节点的「更多」），不随横向滑动隐藏。
 */
export function CanvasNodeToolbar({
    centerX,
    nodeTop,
    items,
    showLabels = true,
    leading,
    trailing,
}: {
    centerX: number;
    nodeTop: number;
    items: NodeTool[];
    showLabels?: boolean;
    leading?: NodeTool;
    trailing?: NodeTool;
}) {
    const c = useColors();
    const { width: windowWidth } = useWindowDimensions();
    const HEIGHT = 40;
    const maxWidth = Math.max(180, windowWidth - 12);
    const measure = (item: NodeTool) => {
        if (!showLabels) return 38;
        const chars = [...item.label].length;
        return 16 + 15 + 6 + chars * 13 + 2;
    };
    // 按图标、文字和横向 padding 估算有限宽度，避免等测量时整条工具条消失；
    // 超出屏幕宽度后由 ScrollView 接管横向滑动。
    const estimatedWidth =
        items.reduce((sum, item) => sum + measure(item), 16) +
        (leading ? measure(leading) : 0) +
        (trailing ? measure(trailing) : 0);
    const width = Math.min(maxWidth, Math.max(140, estimatedWidth));
    const left = Math.max(6, Math.min(centerX - width / 2, windowWidth - width - 6));

    const renderTool = (t: NodeTool, fixed = false) => (
        <Pressable
            key={t.key}
            onPress={t.onPress}
            hitSlop={4}
            style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: showLabels ? 6 : 0,
                height: 32,
                width: showLabels ? undefined : 32,
                paddingHorizontal: showLabels ? 8 : 0,
                borderRadius: 8,
                backgroundColor: t.active ? c.chipBg : "transparent",
                flexShrink: fixed ? 0 : undefined,
            }}
        >
            {t.icon}
            {showLabels ? <Text style={{ color: t.danger ? c.danger : c.text, fontSize: 13 }}>{t.label}</Text> : null}
        </Pressable>
    );

    return (
        <View
            style={{
                position: "absolute",
                left,
                top: Math.max(6, nodeTop - 14 - HEIGHT),
                width,
                height: HEIGHT,
                flexDirection: "row",
                alignItems: "center",
                borderRadius: 12,
                backgroundColor: c.surface,
                borderWidth: 1,
                borderColor: c.border,
                zIndex: 60,
                shadowColor: "#000",
                shadowOpacity: 0.18,
                shadowRadius: 14,
                shadowOffset: { width: 0, height: 8 },
                elevation: 8,
            }}
        >
            {leading ? (
                <View
                    style={{
                        flexDirection: "row",
                        alignItems: "center",
                        paddingLeft: 8,
                        paddingRight: 4,
                        borderRightWidth: 1,
                        borderRightColor: c.borderSoft,
                        height: 24,
                        alignSelf: "center",
                    }}
                >
                    {renderTool(leading, true)}
                </View>
            ) : null}
            <ScrollView
                horizontal
                bounces={false}
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                style={{ flex: 1, borderRadius: 11, overflow: "hidden" }}
                contentContainerStyle={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 2,
                    paddingHorizontal: 8,
                }}
            >
                {items.map((t) => renderTool(t))}
            </ScrollView>
            {trailing ? (
                <View
                    style={{
                        flexDirection: "row",
                        alignItems: "center",
                        paddingLeft: 4,
                        paddingRight: 8,
                        borderLeftWidth: 1,
                        borderLeftColor: c.borderSoft,
                        height: 24,
                        alignSelf: "center",
                    }}
                >
                    {renderTool(trailing, true)}
                </View>
            ) : null}
        </View>
    );
}
