import { fetch as expoFetch } from "expo/fetch";

const norm = (base: string) => base.trim().replace(/\/+$/, "");

function headers(token: string) {
    return {
        "Content-Type": "application/json",
        ...(token ? { "X-Admin-Key": token } : null),
    };
}

export type NovelAgentEvent = {
    type: string;
    [key: string]: unknown;
};

export type NovelAgentThread = {
    id: string;
    messages?: { role: string; content: string; at?: number }[];
    settings?: Record<string, unknown>;
    assets?: Record<string, unknown>[];
    nodes?: Record<string, unknown>[];
    storyboards?: Record<string, unknown>[];
    quotes?: Record<string, unknown>[];
    charges?: Record<string, unknown>[];
    credit_used?: number;
    [key: string]: unknown;
};

export async function novelAgentSubmit(
    base: string,
    token: string,
    payload: Record<string, unknown>,
): Promise<{ run_id: string; thread_id: string }> {
    const response = await fetch(`${norm(base)}/api/admin/novel-agent/submit_run`, {
        method: "POST",
        headers: headers(token),
        body: JSON.stringify(payload),
    });
    const text = await response.text();
    if (!response.ok) {
        let message = text.slice(0, 240);
        try {
            const parsed = JSON.parse(text) as { detail?: string };
            message = String(parsed.detail ?? message);
        } catch {
            /* ignore */
        }
        throw new Error(message || `HTTP ${response.status}`);
    }
    const data = JSON.parse(text) as { run_id?: string; thread_id?: string };
    if (!data.run_id || !data.thread_id) throw new Error("Agent 服务未返回 run_id");
    return { run_id: data.run_id, thread_id: data.thread_id };
}

export async function novelAgentGetThread(base: string, token: string, threadId: string): Promise<NovelAgentThread> {
    const response = await fetch(`${norm(base)}/api/admin/novel-agent/get_thread?threadId=${encodeURIComponent(threadId)}`, {
        headers: headers(token),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(text.slice(0, 240) || `HTTP ${response.status}`);
    const data = JSON.parse(text) as { thread?: NovelAgentThread };
    if (!data.thread) throw new Error("Agent 服务未返回线程");
    return data.thread;
}

export async function novelAgentStop(base: string, token: string, runId: string): Promise<void> {
    const response = await fetch(
        `${norm(base)}/api/admin/novel-agent/stop_run?runId=${encodeURIComponent(runId)}`,
        { method: "POST", headers: headers(token) },
    );
    if (!response.ok) throw new Error((await response.text()).slice(0, 240) || `HTTP ${response.status}`);
}

/**
 * 订阅 Agent 运行事件（SSE）。
 * 事件：run_started / step / tool_call / tool_result / asset / node / quote / message_delta / message / run_finished。
 */
export async function novelAgentSubscribe(
    base: string,
    token: string,
    runId: string,
    onEvent: (event: NovelAgentEvent) => void,
): Promise<void> {
    const response = await expoFetch(
        `${norm(base)}/api/admin/novel-agent/subscribe_run?runId=${encodeURIComponent(runId)}`,
        { headers: token ? { "X-Admin-Key": token } : undefined },
    );
    if (!response.ok) throw new Error((await response.text()).slice(0, 240) || `HTTP ${response.status}`);
    const reader = response.body?.getReader?.();
    if (!reader) {
        const raw = await response.text();
        for (const line of raw.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            try {
                onEvent(JSON.parse(trimmed.slice(5).trim()) as NovelAgentEvent);
            } catch {
                /* ignore */
            }
        }
        return;
    }
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith("data:")) continue;
            try {
                onEvent(JSON.parse(line.slice(5).trim()) as NovelAgentEvent);
            } catch {
                /* ignore malformed event */
            }
        }
    }
}
