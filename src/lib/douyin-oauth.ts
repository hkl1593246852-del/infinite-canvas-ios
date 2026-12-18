/** 豆包「抖音一键登录」：手机浏览器 / 抖音 App 完成官方授权，回跳 App 后把授权码交给后端换豆包登录态 */

export const DOUYIN_OAUTH_CLIENT_KEY = "aw4293rjg7ggbx9m";
export const DOUYIN_OAUTH_SCOPE = "user_info,mobile";
export const DOUYIN_REDIRECT_URI = "infinitecanvas://oauth/douyin";
export const DOUYIN_WEB_REDIRECT_URI = "https://www.doubao.com/auth/callback";
export const DOUYIN_PENDING_KEY = "infinitecanvas:douyin-oauth-pending";

export type DouyinOAuthPending = {
    name: string;
    state: string;
    base: string;
    token: string;
    createdAt: number;
};

function buildDouyinOAuthUrl(state: string, redirectUri: string) {
    const query = new URLSearchParams();
    query.set("client_key", DOUYIN_OAUTH_CLIENT_KEY);
    query.set("client_id", DOUYIN_OAUTH_CLIENT_KEY);
    query.set("optionalScope", "mobile,1");
    query.set("redirect_uri", redirectUri);
    query.set("response_type", "code");
    query.set("scope", DOUYIN_OAUTH_SCOPE);
    query.set("state", state);
    return `https://open.douyin.com/platform/oauth/connect?${query.toString()}`;
}

/** 外部 Safari / 抖音 App 跳转授权：授权结果回到本 App 的自定义 scheme */
export function createDouyinOAuthUrl(state: string) {
    return buildDouyinOAuthUrl(state, DOUYIN_REDIRECT_URI);
}

/** App 内 WebView 官方授权页：用豆包注册的回调地址，授权码在 WebView 内截获 */
export function createDouyinWebOAuthUrl(state: string) {
    return buildDouyinOAuthUrl(state, DOUYIN_WEB_REDIRECT_URI);
}

export function createDouyinOAuthState() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}
