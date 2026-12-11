import * as Haptics from "expo-haptics";
import { useCallback, useMemo } from "react";

import { useAppStore } from "./store";

export function useHaptics() {
    const enabled = useAppStore((s) => s.hapticsEnabled);
    const run = useCallback(
        (fn: () => Promise<void>) => {
            if (!enabled) return;
            fn().catch(() => undefined);
        },
        [enabled],
    );
    return useMemo(
        () => ({
            tap: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
            soft: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft)),
            select: () => run(() => Haptics.selectionAsync()),
            longPress: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
            grab: () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)),
            success: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
            warn: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
            error: () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
        }),
        [run],
    );
}
