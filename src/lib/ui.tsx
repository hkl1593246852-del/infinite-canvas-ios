import type { ReactNode } from "react";
import {
    ActivityIndicator,
    Pressable,
    Text,
    TextInput,
    View,
    type TextInputProps,
} from "react-native";

import { font, gap, makeStyles, radius, useColors } from "./theme";
import { useHaptics } from "./haptics";

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
    const styles = useStyles();
    const h = useHaptics();
    return (
        <Pressable
            onPress={() => {
                h.select();
                onPress();
            }}
            style={[styles.chip, active && styles.chipActive]}
        >
            <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                {label}
            </Text>
        </Pressable>
    );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
    const styles = useStyles();
    return (
        <View style={{ gap: gap.sm }}>
            <Text style={styles.label}>{label}</Text>
            {children}
        </View>
    );
}

export function Input(props: TextInputProps) {
    const styles = useStyles();
    const c = useColors();
    return <TextInput {...props} style={[styles.input, props.style]} placeholderTextColor={c.textFaint} />;
}

export function Button({
    title,
    onPress,
    busy,
    variant = "primary",
    disabled,
}: {
    title: string;
    onPress: () => void;
    busy?: boolean;
    variant?: "primary" | "ghost" | "danger";
    disabled?: boolean;
}) {
    const styles = useStyles();
    const c = useColors();
    const h = useHaptics();
    const ghost = variant === "ghost";
    const danger = variant === "danger";
    return (
        <Pressable
            onPress={() => {
                h.tap();
                onPress();
            }}
            disabled={disabled || busy}
            style={[styles.btn, ghost && styles.btnGhost, danger && styles.btnDanger, (disabled || busy) && { opacity: 0.55 }]}
        >
            {busy ? (
                <ActivityIndicator color={ghost ? c.text : c.accentText} size="small" />
            ) : (
                <Text style={[styles.btnText, ghost && { color: danger ? c.danger : c.text }]}>{title}</Text>
            )}
        </Pressable>
    );
}

export function Empty({ title, text }: { title: string; text?: string }) {
    const styles = useStyles();
    return (
        <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{title}</Text>
            {text ? <Text style={styles.emptyText}>{text}</Text> : null}
        </View>
    );
}

export function Loading({ text }: { text?: string }) {
    const styles = useStyles();
    const c = useColors();
    return (
        <View style={styles.empty}>
            <ActivityIndicator color={c.accent} />
            {text ? <Text style={styles.emptyText}>{text}</Text> : null}
        </View>
    );
}

export function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
    const styles = useStyles();
    return (
        <View style={styles.section}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={styles.sectionTitle}>{title}</Text>
                {right}
            </View>
            {children}
        </View>
    );
}

const useStyles = makeStyles((c) => ({
    chip: {
        paddingHorizontal: gap.md,
        paddingVertical: 7,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surfaceAlt,
    },
    chipActive: { backgroundColor: c.accentSoft, borderColor: c.accent },
    chipText: { color: c.textDim, fontSize: font.sm },
    chipTextActive: { color: c.accent, fontWeight: "700" },
    label: { color: c.textDim, fontSize: font.sm, fontWeight: "600" },
    input: {
        backgroundColor: c.bg,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        color: c.text,
        fontSize: font.md,
        paddingHorizontal: gap.md,
        paddingVertical: 11,
    },
    btn: {
        backgroundColor: c.accent,
        borderRadius: radius.md,
        paddingVertical: 12,
        paddingHorizontal: gap.lg,
        alignItems: "center",
        justifyContent: "center",
    },
    btnGhost: { backgroundColor: c.surfaceAlt, borderWidth: 1, borderColor: c.border },
    btnDanger: { backgroundColor: "rgba(220,68,70,0.14)", borderColor: "rgba(220,68,70,0.5)" },
    btnText: { color: c.accentText, fontSize: font.md, fontWeight: "700" },
    empty: { alignItems: "center", paddingVertical: 40, gap: gap.sm },
    emptyTitle: { color: c.text, fontSize: font.lg, fontWeight: "600" },
    emptyText: { color: c.textDim, fontSize: font.sm, lineHeight: 19, textAlign: "center", maxWidth: 300 },
    section: {
        backgroundColor: c.surface,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: c.border,
        padding: gap.lg,
        gap: gap.md,
    },
    sectionTitle: { color: c.text, fontSize: font.md, fontWeight: "700" },
}));
