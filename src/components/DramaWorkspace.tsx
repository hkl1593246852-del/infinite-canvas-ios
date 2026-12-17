import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import type { DramaNodeSink } from "../lib/drama-production";
import { useHaptics } from "../lib/haptics";
import { font, gap, makeStyles, radius } from "../lib/theme";
import DramaChat from "./DramaChat";
import DramaStudio from "./DramaStudio";

type Mode = "chat" | "form";

export default function DramaWorkspace({ sink }: { sink?: DramaNodeSink }) {
    const styles = useStyles();
    const h = useHaptics();
    const [mode, setMode] = useState<Mode>("chat");

    return (
        <View style={styles.root}>
            <View style={styles.tabs}>
                {(["chat", "form"] as const).map((m) => (
                    <Pressable
                        key={m}
                        onPress={() => {
                            h.select();
                            setMode(m);
                        }}
                        style={[styles.tab, mode === m && styles.tabOn]}
                    >
                        <Text style={[styles.tabText, mode === m && styles.tabTextOn]}>
                            {m === "chat" ? "对话式" : "表单式"}
                        </Text>
                    </Pressable>
                ))}
            </View>
            <View style={[styles.pane, mode === "chat" ? null : styles.hidden]}>
                <DramaChat sink={sink} />
            </View>
            <View style={[styles.pane, mode === "form" ? null : styles.hidden]}>
                <DramaStudio embedded />
            </View>
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    root: { flex: 1, backgroundColor: c.bg },
    tabs: {
        flexDirection: "row",
        gap: gap.xs,
        paddingHorizontal: gap.md,
        paddingTop: gap.xs,
        paddingBottom: gap.sm,
        borderBottomWidth: 1,
        borderBottomColor: c.borderSoft,
    },
    tab: {
        flex: 1,
        paddingVertical: 8,
        alignItems: "center",
        borderRadius: radius.pill,
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.border,
    },
    tabOn: { backgroundColor: c.accentSoft, borderColor: c.accent },
    tabText: { color: c.textDim, fontSize: font.sm },
    tabTextOn: { color: c.accent, fontWeight: "700" },
    pane: { flex: 1 },
    hidden: { display: "none" },
}));
