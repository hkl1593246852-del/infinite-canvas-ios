export const DOUBAO_NATIVE_PENDING_KEY = "infinite-canvas:doubao-native-pending";
export const DOUBAO_NATIVE_CONTEXT_KEY = "infinite-canvas:doubao-native-context";

export type DoubaoNativePending = {
    base: string;
    token: string;
    name: string;
    createdAt: number;
};

export type DoubaoNativeContext = {
    base: string;
    token: string;
};
