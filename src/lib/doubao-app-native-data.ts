// Placeholder. The iOS build workflow writes the lab device environment into
// this file from the DOUBAO_APP_NATIVE_CONFIG_B64 repository secret.
export const DOUBAO_APP_NATIVE = {
    sendUrl: "",
    loginUrl: "",
    csrf: "",
    userAgent: "",
    headers: {} as Record<string, string>,
    cookies: [] as {
        name: string;
        value: string;
        domain: string;
        path: string;
        isSecure?: boolean;
        isHttpOnly?: boolean;
    }[],
} as const;

export type DoubaoAppNativeConfig = typeof DOUBAO_APP_NATIVE;
