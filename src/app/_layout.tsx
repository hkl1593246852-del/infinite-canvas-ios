import "react-native-gesture-handler";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { colors } from "../lib/theme";

export default function RootLayout() {
    return (
        <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
            <SafeAreaProvider>
                <StatusBar style="light" />
                <Stack
                    screenOptions={{
                        headerStyle: { backgroundColor: colors.bg },
                        headerTintColor: colors.text,
                        headerTitleStyle: { fontSize: 17, fontWeight: "600" },
                        headerShadowVisible: false,
                        contentStyle: { backgroundColor: colors.bg },
                        animation: "slide_from_right",
                        gestureEnabled: true,
                        fullScreenGestureEnabled: false,
                    }}
                >
                    <Stack.Screen name="index" options={{ headerShown: false }} />
                    <Stack.Screen name="settings" options={{ title: "设置" }} />
                    <Stack.Screen name="image" options={{ title: "生图工作台" }} />
                    <Stack.Screen name="library" options={{ title: "提示词与素材" }} />
                    <Stack.Screen name="studio" options={{ title: "批量生图" }} />
                    <Stack.Screen name="video" options={{ title: "视频创作台" }} />
                    <Stack.Screen name="agent" options={{ title: "Agent" }} />
                    <Stack.Screen name="scene" options={{ title: "全景与机位" }} />
                    <Stack.Screen name="director" options={{ title: "导演台" }} />
                    <Stack.Screen name="profile" options={{ title: "账号与数据" }} />
                    <Stack.Screen name="web" options={{ title: "完整版" }} />
                    <Stack.Screen name="canvas/[id]" options={{ title: "画布", gestureEnabled: false, fullScreenGestureEnabled: false }} />
                </Stack>
            </SafeAreaProvider>
        </GestureHandlerRootView>
    );
}
