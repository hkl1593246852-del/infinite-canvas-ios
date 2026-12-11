import type { ReactNode } from "react";
import {
    ActivityIndicator,
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    View,
    type TextInputProps,
} from "react-native";

import { colors, radius } from "./theme";

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
    return (
        <Pressable onPress={onPress} style={[s.chip, active && s.chipActive]}>
            <Text style={[s.chipText, active && s.chipTextActive]} numberOfLines={1}>
                {label}
            </Text>
        </Pressable>
    );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <View style={{ gap: 6 }}>
            <Text style={s.label}>{label}</Text>
            {children}
        </View>
    );
}

export function Input(props: TextInputProps) {
    return <TextInput {...props} style={[s.input, props.style]} placeholderTextColor={colors.textFaint} />;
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
    const ghost = variant === "ghost";
    const danger = variant === "danger";
    return (
        <Pressable
            onPress={onPress}
            disabled={disabled || busy}
            style={[
                s.btn,
                ghost && s.btnGhost,
                danger && s.btnDanger,
                (disabled || busy) && { opacity: 0.55 },
            ]}
        >
            {busy ? (
                <ActivityIndicator color={ghost ? colors.text : colors.accentText} size="small" />
            ) : (
                <Text style={[s.btnText, ghost && { color: danger ? colors.danger : colors.text }]}>{title}</Text>
            )}
        </Pressable>
    );
}

export function Empty({ title, text }: { title: string; text?: string }) {
    return (
        <View style={s.empty}>
            <Text style={s.emptyTitle}>{title}</Text>
            {text ? <Text style={s.emptyText}>{text}</Text> : null}
        </View>
    );
}

export function Loading({ text }: { text?: string }) {
    return (
        <View style={s.empty}>
            <ActivityIndicator color={colors.accent} />
            {text ? <Text style={s.emptyText}>{text}</Text> : null}
        </View>
    );
}

export function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
    return (
        <View style={s.section}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={s.sectionTitle}>{title}</Text>
                {right}
            </View>
            {children}
        </View>
    );
}

const s = StyleSheet.create({
    chip: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: radius.sm,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surfaceAlt,
    },
    chipActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
    chipText: { color: colors.textDim, fontSize: 12 },
    chipTextActive: { color: colors.accent, fontWeight: "700" },
    label: { color: colors.textDim, fontSize: 12, fontWeight: "600" },
    input: {
        backgroundColor: colors.bg,
        borderRadius: radius.md,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        color: colors.text,
        fontSize: 15,
        paddingHorizontal: 12,
        paddingVertical: 11,
    },
    btn: {
        backgroundColor: colors.accent,
        borderRadius: radius.md,
        paddingVertical: 12,
        paddingHorizontal: 16,
        alignItems: "center",
        justifyContent: "center",
    },
    btnGhost: { backgroundColor: colors.surfaceAlt, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
    btnDanger: { backgroundColor: "rgba(220,68,70,0.14)", borderColor: "rgba(220,68,70,0.5)" },
    btnText: { color: colors.accentText, fontSize: 15, fontWeight: "700" },
    empty: { alignItems: "center", paddingVertical: 40, gap: 8 },
    emptyTitle: { color: colors.text, fontSize: 16, fontWeight: "600" },
    emptyText: { color: colors.textDim, fontSize: 12, lineHeight: 19, textAlign: "center", maxWidth: 300 },
    section: {
        backgroundColor: colors.surface,
        borderRadius: radius.lg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        padding: 14,
        gap: 10,
    },
    sectionTitle: { color: colors.text, fontSize: 14, fontWeight: "700" },
});
