export const DOUBAO_OPEN_PENDING_KEY = "infinite-canvas:doubao-open-oauth-pending";

export type DoubaoOpenPending = {
    base: string;
    token: string;
    state: string;
    redirectUri?: string;
    createdAt: number;
};
