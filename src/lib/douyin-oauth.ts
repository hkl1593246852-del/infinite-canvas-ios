/** 豆包「抖音一键登录」：手机浏览器 / 抖音 App 完成官方授权，回跳 App 后把授权码交给后端换豆包登录态 */

export const DOUYIN_OAUTH_CLIENT_KEY = "aw4293rjg7ggbx9m";
export const DOUYIN_OAUTH_SCOPE = "user_info,mobile";
export const DOUYIN_REDIRECT_URI = "infinitecanvas://oauth/douyin";
export const DOUYIN_PENDING_KEY = "infinitecanvas:douyin-oauth-pending";

export type DouyinOAuthPending = {
    name: string;
    state: string;
    base: string;
    token: string;
    createdAt: number;
};

export function createDouyinOAuthUrl(state: string) {
    const query = new URLSearchParams();
    query.set("client_key", DOUYIN_OAUTH_CLIENT_KEY);
    query.set("client_id", DOUYIN_OAUTH_CLIENT_KEY);
    query.set("optionalScope", "mobile,1");
    query.set("redirect_uri", DOUYIN_REDIRECT_URI);
    query.set("response_type", "code");
    query.set("scope", DOUYIN_OAUTH_SCOPE);
    query.set("state", state);
    return `https://open.douyin.com/platform/oauth/connect?${query.toString()}`;
}

export function createDouyinOAuthState() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}
