"""服务端短剧 Agent：等价即梦 submit_run / subscribe_run 的工具循环。

实现内容：
- 线程、运行、SSE 事件队列；
- 服务端 Skill 与线程工作区（novel_workspace/<thread>/）；
- script / analysis / style / storyboard / run_node 工具链；
- 节点级 generation 参数与积分报价/记账；
- 本地 dola-pool 图片、视频生成接口的调用。
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import time
import uuid
from pathlib import Path
from typing import Any, AsyncGenerator, Callable

import aiohttp

import config


ROOT = Path(__file__).resolve().parent.parent / "novel_workspace"
ASSET_DIR = Path(__file__).resolve().parent.parent / "novel_agent_assets"
SKILL_DIR = ASSET_DIR / "skills"
STYLES_PATH = ASSET_DIR / "styles.json"

TERMINAL = ("success", "failed", "cancelled")
MAX_STEPS = 32
DEFAULT_SETTINGS = {
    "episode_count": 1,
    "max_segment_seconds": 15,
    "character_image_type": "closeup_three_view",
    "ratio": "9:16",
    "style_title": "",
    "image_model": "doubao-seedream-5.0-pro",
    "video_model": "doubao-seedance-2.5",
    "resolution": "720p",
    "image_size": "2K",
}
CREDIT_RATES = {
    "story_outline": 1.0,
    "episode_synopses": 1.0,
    "episode": 1.0,
    "image": 2.0,
    "storyboard": 8.7,
    "video": 45.0,
    "breakdown": 0.0,
    "style": 0.0,
}
CHARACTER_LAYOUT_TEXT = {
    "standing": "single character full-body standing reference, clean background, consistent face and outfit",
    "closeup_three_view": "close-up portrait plus front/side/back three-view character sheet, consistent face and outfit, clean background",
    "closeup_headless_three_view": "close-up portrait plus front/side/back three-view costume sheet, consistent outfit, clean background",
}
STYLE_SAMPLE_NAMES = ["冷色调电影风格", "日系平涂动漫风", "3D卡通动画电影风"]
RATIOS = ["9:16", "16:9"]


def _now() -> float:
    return time.time()


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def _safe_id(value: str | None, fallback_prefix: str) -> str:
    raw = (value or "").strip()
    if not raw:
        return _new_id(fallback_prefix)
    clean = re.sub(r"[^A-Za-z0-9_.-]+", "_", raw)[:120]
    return clean or _new_id(fallback_prefix)


def _read_json(path: Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def _clip(value: Any, limit: int = 12000) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    if len(text) <= limit:
        return text
    return text[:limit] + f"\n…（已截断，原始长度 {len(text)} 字符）"


def _parse_json_object(text: str) -> Any:
    raw = (text or "").strip()
    if not raw:
        return None
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", raw, re.I)
    candidates = [fence.group(1).strip()] if fence else []
    candidates.append(raw)
    start = min([p for p in (raw.find("{"), raw.find("[")) if p >= 0], default=-1)
    if start >= 0:
        candidates.append(raw[start:])
    for candidate in candidates:
        try:
            return json.loads(candidate)
        except Exception:
            continue
    # 宽松处理：截取最外层对象/数组
    for opener, closer in (("{", "}"), ("[", "]")):
        s = raw.find(opener)
        e = raw.rfind(closer)
        if 0 <= s < e:
            try:
                return json.loads(raw[s : e + 1])
            except Exception:
                continue
    return None


def _normalize_chat_base(base: str) -> str:
    clean = (base or "").strip().rstrip("/")
    if not clean:
        raise RuntimeError("缺少文本接口地址")
    return clean


def _chat_url(base: str, api_mode: str) -> str:
    clean = _normalize_chat_base(base)
    if api_mode == "responses":
        return f"{clean}/responses" if clean.endswith("/v1") else f"{clean}/v1/responses"
    return f"{clean}/chat/completions" if clean.endswith("/v1") else f"{clean}/v1/chat/completions"


def _message_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, dict) and isinstance(item.get("text"), str):
                parts.append(item["text"])
        return "".join(parts)
    return ""


class NovelAgentService:
    def __init__(self) -> None:
        ROOT.mkdir(parents=True, exist_ok=True)
        self.threads: dict[str, dict[str, Any]] = {}
        self.runs: dict[str, dict[str, Any]] = {}
        self._tasks: dict[str, asyncio.Task[Any]] = {}
        self._run_configs: dict[str, dict[str, Any]] = {}
        self.styles: list[dict[str, Any]] = _read_json(STYLES_PATH, [])

    # ------------------------------------------------------------------
    # 线程与运行状态
    # ------------------------------------------------------------------
    def _thread_dir(self, thread_id: str) -> Path:
        return ROOT / _safe_id(thread_id, "thread")

    def load_thread(self, thread_id: str) -> dict[str, Any]:
        safe = _safe_id(thread_id, "thread")
        if safe in self.threads:
            return self.threads[safe]
        base = self._thread_dir(safe)
        data = _read_json(base / "thread.json", None)
        if not isinstance(data, dict):
            data = {
                "id": safe,
                "created_at": _now(),
                "updated_at": _now(),
                "messages": [],
                "settings": dict(DEFAULT_SETTINGS),
                "assets": [],
                "nodes": [],
                "storyboards": [],
                "quotes": [],
                "charges": [],
                "skills_loaded": [],
                "style_options": [],
                "story_idea": "",
                "script_path": "scripts/main/node.json",
            }
        settings = dict(DEFAULT_SETTINGS)
        settings.update(data.get("settings") or {})
        data["settings"] = settings
        data.setdefault("id", safe)
        data.setdefault("messages", [])
        data.setdefault("assets", [])
        data.setdefault("nodes", [])
        data.setdefault("storyboards", [])
        data.setdefault("quotes", [])
        data.setdefault("charges", [])
        data.setdefault("skills_loaded", [])
        data.setdefault("style_options", [])
        data.setdefault("story_idea", "")
        data.setdefault("script_path", "scripts/main/node.json")
        data.setdefault("credit_used", 0.0)
        self.threads[safe] = data
        return data

    def save_thread(self, thread: dict[str, Any]) -> None:
        safe = thread.get("id") or _safe_id(None, "thread")
        thread["id"] = safe
        thread["updated_at"] = _now()
        self.threads[safe] = thread
        _write_json(self._thread_dir(safe) / "thread.json", thread)

    def _thread_workspace(self, thread: dict[str, Any]) -> Path:
        return self._thread_dir(thread["id"])

    def _safe_workspace_path(self, thread: dict[str, Any], relative: str) -> Path:
        workspace = self._thread_workspace(thread).resolve()
        raw = (relative or "").strip().replace("\\", "/")
        if raw.startswith("/workspace/"):
            raw = raw[len("/workspace/") :]
        raw = raw.lstrip("/")
        candidate = (workspace / raw).resolve()
        if candidate != workspace and workspace not in candidate.parents:
            raise ValueError("文件路径在工作区之外")
        return candidate

    def _append_message(self, thread: dict[str, Any], role: str, content: str) -> None:
        thread["messages"].append({"role": role, "content": content, "at": _now()})

    def _charge(self, thread: dict[str, Any], asset_type: str, amount: float, note: str = "") -> None:
        if amount <= 0:
            return
        thread["charges"].append({"type": asset_type, "credits": amount, "note": note, "at": _now()})
        thread["credit_used"] = round(float(thread.get("credit_used") or 0.0) + amount, 2)

    def _emit(self, run: dict[str, Any], event: dict[str, Any]) -> None:
        event = dict(event)
        event.setdefault("ts", _now())
        run["events"].append(event)

    def _quote_for(self, asset_type: str, count: int = 1, duration_seconds: float | None = None) -> dict[str, Any]:
        if asset_type in ("script", "script_generation"):
            return {"asset_type": "script", "unit": 3.0, "count": 1, "credits": 3.0}
        if asset_type in ("script_analysis", "analysis", "breakdown", "style"):
            return {"asset_type": asset_type, "unit": 0.0, "count": 1, "credits": 0.0}
        key = asset_type
        rate = CREDIT_RATES.get(key)
        if rate is None:
            return {"error": f"未知的计费类型：{asset_type}", "supported": sorted(CREDIT_RATES)}
        count = max(1, int(count or 1))
        total = round(rate * count, 2)
        return {"asset_type": key, "unit": rate, "count": count, "credits": total}

    def get_thread(self, thread_id: str) -> dict[str, Any]:
        thread = self.load_thread(thread_id)
        return thread

    def submit_run(self, payload: dict[str, Any]) -> dict[str, Any]:
        raw_thread = payload.get("thread_id") or payload.get("threadId") or payload.get("session_id")
        thread = self.load_thread(_safe_id(raw_thread, "thread")) if raw_thread else None
        if thread is None:
            tid = _safe_id(None, "thread")
            thread = self.load_thread(tid)
        message = str(payload.get("message") or "").strip()
        if not message:
            raise ValueError("message 不能为空")
        settings_patch = payload.get("settings") or {}
        if isinstance(settings_patch, dict):
            for key in DEFAULT_SETTINGS:
                if key in settings_patch and settings_patch[key] not in (None, ""):
                    thread["settings"][key] = settings_patch[key]
        if payload.get("episode_count"):
            try:
                thread["settings"]["episode_count"] = max(1, min(100, int(payload["episode_count"])))
            except (TypeError, ValueError):
                pass
        for key in ("image_model", "video_model", "ratio", "resolution", "max_segment_seconds", "character_image_type"):
            if payload.get(key) not in (None, ""):
                thread["settings"][key] = payload[key]
        # 记下用户想法，供剧本工具在 instruction 缺失时使用
        if not thread.get("story_idea") or payload.get("story_idea"):
            thread["story_idea"] = str(payload.get("story_idea") or message)
        cfg = {
            "base_url": str(payload.get("text_base_url") or payload.get("textBaseUrl") or "").strip(),
            "api_key": str(payload.get("text_api_key") or payload.get("textApiKey") or "").strip(),
            "model": str(payload.get("text_model") or payload.get("textModel") or "").strip(),
            "api_mode": str(payload.get("api_mode") or payload.get("apiMode") or "chat").strip() or "chat",
            "temperature": float(payload.get("temperature") or 0.6),
        }
        if not cfg["base_url"] or not cfg["api_key"] or not cfg["model"]:
            raise ValueError("缺少文本模型配置（text_base_url / text_api_key / text_model）")
        run_id = _new_id("run")
        thread_id = thread["id"]
        run = {
            "id": run_id,
            "thread_id": thread_id,
            "status": "queued",
            "created_at": _now(),
            "updated_at": _now(),
            "events": [],
            "error": "",
        }
        self.runs[run_id] = run
        self._run_configs[run_id] = cfg
        self._append_message(thread, "user", message)
        self.save_thread(thread)
        self._emit(run, {"type": "run_started", "run_id": run_id, "thread_id": thread_id, "message": message})
        self._tasks[run_id] = asyncio.create_task(self._execute(run_id, thread_id, message, cfg))
        return {"run_id": run_id, "thread_id": thread_id, "run": run}

    async def _execute(self, run_id: str, thread_id: str, message: str, cfg: dict[str, Any]) -> None:
        run = self.runs[run_id]
        thread = self.load_thread(thread_id)
        run["status"] = "running"
        run["updated_at"] = _now()
        try:
            await self._agent_loop(run, thread, cfg)
            if run["status"] not in TERMINAL:
                run["status"] = "success"
            self._emit(run, {"type": "run_finished", "status": run["status"], "run_id": run_id})
        except asyncio.CancelledError:
            run["status"] = "cancelled"
            run["error"] = "已取消"
            self._emit(run, {"type": "run_finished", "status": "cancelled", "run_id": run_id, "error": run["error"]})
            raise
        except Exception as exc:
            run["status"] = "failed"
            run["error"] = str(exc)[:1000]
            self._emit(run, {"type": "run_finished", "status": "failed", "run_id": run_id, "error": run["error"]})
        finally:
            run["updated_at"] = _now()
            self.save_thread(thread)
            self._run_configs.pop(run_id, None)

    # ------------------------------------------------------------------
    # SSE 订阅
    # ------------------------------------------------------------------
    async def subscribe(self, run_id: str) -> AsyncGenerator[str, None]:
        run = self.runs.get(run_id)
        if not run:
            yield f"data: {json.dumps({'type':'error','error':'run not found'}, ensure_ascii=False)}\n\n"
            return
        sent = 0
        last_keep = _now()
        while True:
            events = run.get("events") or []
            while sent < len(events):
                item = events[sent]
                sent += 1
                yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"
            if run.get("status") in TERMINAL:
                break
            if _now() - last_keep > 12:
                last_keep = _now()
                yield ": keep-alive\n\n"
            await asyncio.sleep(0.12)

    def get_run(self, run_id: str) -> dict[str, Any] | None:
        return self.runs.get(run_id)

    def stop_run(self, run_id: str) -> bool:
        task = self._tasks.get(run_id)
        if task and not task.done():
            task.cancel()
            return True
        return False

    # ------------------------------------------------------------------
    # LLM 与工具
    # ------------------------------------------------------------------
    async def _llm(self, cfg: dict[str, Any], messages: list[dict[str, Any]], *, temperature: float | None = None, max_tokens: int | None = None) -> str:
        base = _normalize_chat_base(cfg.get("base_url") or "")
        api_key = cfg.get("api_key") or ""
        model = cfg.get("model") or ""
        if not base or not api_key or not model:
            raise RuntimeError("文本模型配置缺失")
        api_mode = cfg.get("api_mode") or "chat"
        url = _chat_url(base, api_mode)
        headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
        if api_mode == "responses":
            body: dict[str, Any] = {"model": model, "input": messages}
        else:
            body = {
                "model": model,
                "messages": messages,
                "temperature": cfg.get("temperature", 0.6) if temperature is None else temperature,
            }
            if max_tokens:
                body["max_tokens"] = max_tokens
        timeout = aiohttp.ClientTimeout(total=600, connect=30, sock_read=540)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(url, headers=headers, json=body) as resp:
                raw = await resp.text()
                if resp.status >= 400:
                    raise RuntimeError(f"文本接口 HTTP {resp.status}: {raw[:300]}")
                try:
                    data = json.loads(raw)
                except Exception:
                    raise RuntimeError(f"文本接口返回非 JSON：{raw[:200]}")
        if api_mode == "responses":
            if isinstance(data.get("output_text"), str):
                return data["output_text"]
            parts = []
            for item in data.get("output") or []:
                for part in item.get("content") or []:
                    if isinstance(part.get("text"), str):
                        parts.append(part["text"])
            return "".join(parts)
        choices = data.get("choices") or []
        if not choices:
            raise RuntimeError(f"文本接口未返回 choices：{raw[:200]}")
        return _message_text((choices[0].get("message") or {}).get("content"))

    def _system_prompt(self, thread: dict[str, Any]) -> str:
        settings = thread.get("settings") or {}
        assets = thread.get("assets") or []
        nodes = thread.get("nodes") or []
        storyboards = thread.get("storyboards") or []
        state = {
            "episode_count": settings.get("episode_count"),
            "style_title": settings.get("style_title") or "未选择",
            "ratio": settings.get("ratio") or "9:16",
            "max_segment_seconds": settings.get("max_segment_seconds"),
            "character_image_type": settings.get("character_image_type"),
            "image_model": settings.get("image_model"),
            "video_model": settings.get("video_model"),
            "scripts": [a.get("title") for a in assets if a.get("kind") == "script"],
            "nodes": [
                {"id": n.get("id"), "kind": n.get("kind"), "title": n.get("title"), "status": n.get("status"), "episode_index": n.get("episode_index")}
                for n in nodes
            ][:40],
            "storyboards": [{"episode_index": b.get("episode_index"), "node_count": len(b.get("node_ids") or [])} for b in storyboards],
            "credit_used": thread.get("credit_used", 0),
        }
        tool_text = """
可用工具（每次只输出一个 JSON 对象；调用工具输出 {"tool":"工具名","arguments":{...}}；直接回答用户输出 {"final":"最终中文答复"}）：
1. load_skill({"name":"novel-script-creation"})：加载服务端 Skill，开始短剧工作前先调用。
2. sandbox_read({"path":"..."})：读取当前线程工作区文件。
3. novel_script_manage({"action":"settings","episode_count":N,"script_path":"scripts/main/node.json"})：保存集数等剧本设置。
4. novel_script_generate_story_outline({"instruction":"故事想法/要求","episode_count":N})：生成故事设定。
5. novel_script_generate_episode_synopses({"instruction":"要求","episode_count":N})：生成全部分集梗概。
6. novel_script_generate_episode({"instruction":"要求","episode_index":1,"episode_scope":"outline"})：写某一集正文。
7. check_credit_quote({"asset_type":"script|image|storyboard|video","count":N})：查询积分报价。
8. novel_script({"action":"breakdown","character_image_type":"closeup_three_view","episode_indices":[1],"script_path":"..."})：分析角色、场景与故事板骨架。
9. recommend_novel_style({})：获取制作风格/画幅选项；由用户选择。
10. novel_setting_tool({"novel_style_title":"冷色调电影风格","ratio":"9:16"})：保存风格与画幅。
11. design_storyboard({"episode_index":1,"max_segment_seconds":15,"title":"集标题","video_ratio":"9:16"})：生成分镜和视频节点。
12. run_node({"node_id":"node_xxx","overrides":{"model_key":"...","duration_ms":15000,"resolution":"720p"}}) 或 {"node_ids":[...]}：生成图片/视频节点。
- 用户给出故事想法、小说原文或修改要求时，按用户要求自由创作，别套固定模板，别强制逐步确认；可以用多轮工具调用完成。
- 生成图片/视频前先确保剧本分析、风格、分镜完成；付费生成前调用 check_credit_quote。
- 工具返回的路径和 ID 要原样使用；不要编造不存在的文件或节点。
- 用户只问问题或要修改建议时直接 {"final":"..."}，不要多调工具。
- 最终答复用中文，简洁说明已生成/保存了什么，并给出可见的产物。
"""
        return f"你是服务端短剧编剧 Agent，运行在「无限画布」的短剧工作室里。你通过工具链完成剧本、拆解、风格、分镜、形象图和视频生成。\n{tool_text}\n当前状态：{json.dumps(state, ensure_ascii=False)}"

    async def _agent_loop(self, run: dict[str, Any], thread: dict[str, Any], cfg: dict[str, Any]) -> None:
        for step in range(1, MAX_STEPS + 1):
            self._emit(run, {"type": "step", "step": step})
            history = thread.get("messages") or []
            # 限制上下文长度；保留最近 28 条消息
            trimmed: list[dict[str, Any]] = []
            for item in history[-28:]:
                content = item.get("content") or ""
                if item.get("role") == "user" and len(content) > 16000:
                    content = content[:16000] + "…"
                trimmed.append({"role": item.get("role", "user"), "content": content})
            messages = [{"role": "system", "content": self._system_prompt(thread)}, *trimmed]
            reply = await self._llm(cfg, messages, temperature=cfg.get("temperature", 0.55), max_tokens=4096)
            action = self._parse_action(reply)
            if action.get("final") is not None:
                final_text = str(action["final"])
                self._append_message(thread, "assistant", final_text)
                await self._emit_final(run, final_text)
                run["status"] = "success"
                return
            name = str(action.get("tool") or "").strip()
            if not name:
                # 不按协议输出 JSON 时，把整段内容当作最终答复
                text = (reply or "").strip()
                if not text:
                    text = "已处理完成。"
                self._append_message(thread, "assistant", text)
                await self._emit_final(run, text)
                run["status"] = "success"
                return
            arguments = action.get("arguments")
            if arguments is None:
                arguments = action.get("args") or {}
            if isinstance(arguments, str):
                try:
                    arguments = json.loads(arguments)
                except Exception:
                    arguments = {}
            if not isinstance(arguments, dict):
                arguments = {}
            call_id = _new_id("call")
            self._emit(run, {"type": "tool_call", "call_id": call_id, "name": name, "arguments": arguments})
            self._append_message(thread, "assistant", json.dumps({"tool": name, "arguments": arguments}, ensure_ascii=False))
            self._emit(run, {"type": "tool_started", "call_id": call_id, "name": name})
            started = _now()
            try:
                result = await self._run_tool(run, thread, name, arguments, cfg)
            except Exception as exc:
                result = {"error": str(exc)[:1200]}
            self._append_message(thread, "user", "工具结果：" + _clip(result, 16000))
            self._emit(
                run,
                {
                    "type": "tool_result",
                    "call_id": call_id,
                    "name": name,
                    "ok": not (isinstance(result, dict) and result.get("error")),
                    "result": result,
                    "elapsed_ms": int((_now() - started) * 1000),
                },
            )
            self.save_thread(thread)
        raise RuntimeError("Agent 工具调用步数超过上限")

    async def _emit_final(self, run: dict[str, Any], text: str) -> None:
        # 按块发送 message_delta；客户端可以边收边显示。
        chunk_size = 120
        full = text or ""
        for index in range(0, len(full), chunk_size):
            chunk = full[index : index + chunk_size]
            self._emit(run, {"type": "message_delta", "delta": chunk, "text": full[: index + chunk_size]})
            await asyncio.sleep(0.012)
        if not full:
            full = "已处理完成。"
            self._emit(run, {"type": "message_delta", "delta": full, "text": full})
        self._emit(run, {"type": "message", "text": full})

    @staticmethod
    def _parse_action(text: str) -> dict[str, Any]:
        raw = (text or "").strip()
        fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", raw, re.I)
        candidates = [fence.group(1).strip()] if fence else []
        candidates.append(raw)
        for candidate in candidates:
            try:
                obj = json.loads(candidate)
            except Exception:
                continue
            if isinstance(obj, dict):
                if "tool" in obj or "name" in obj:
                    return obj
                if "final" in obj:
                    return {"final": obj["final"]}
        # 允许正文中夹带一个 JSON 工具对象
        start = raw.find("{")
        if start >= 0:
            try:
                obj = json.loads(raw[start:])
                if isinstance(obj, dict) and ("tool" in obj or "name" in obj or "final" in obj):
                    return obj
            except Exception:
                pass
        return {"final": raw}

    async def _run_tool(self, run: dict[str, Any], thread: dict[str, Any], name: str, args: dict[str, Any], cfg: dict[str, Any]) -> Any:
        handlers: dict[str, Callable[[], Any]] = {
            "load_skill": lambda: self._tool_load_skill(run, thread, args),
            "sandbox_read": lambda: self._tool_sandbox_read(run, thread, args),
            "novel_script_manage": lambda: self._tool_script_manage(run, thread, args),
            "novel_script_generate_story_outline": lambda: self._tool_story_outline(run, thread, args, cfg),
            "novel_script_generate_episode_synopses": lambda: self._tool_episode_synopses(run, thread, args, cfg),
            "novel_script_generate_episode": lambda: self._tool_episode(run, thread, args, cfg),
            "check_credit_quote": lambda: self._tool_credit_quote(run, thread, args),
            "novel_script": lambda: self._tool_novel_script(run, thread, args, cfg),
            "recommend_novel_style": lambda: self._tool_recommend_style(run, thread, args),
            "novel_setting_tool": lambda: self._tool_novel_setting(run, thread, args),
            "design_storyboard": lambda: self._tool_design_storyboard(run, thread, args, cfg),
            "run_node": lambda: self._tool_run_node(run, thread, args, cfg),
        }
        handler = handlers.get(name)
        if not handler:
            return {"error": f"未知工具：{name}"}
        result = handler()
        if asyncio.iscoroutine(result):
            result = await result
        self.save_thread(thread)
        return result

    # ------------------------------------------------------------------
    # 工具实现
    # ------------------------------------------------------------------
    def _tool_load_skill(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
        name = str(args.get("name") or "novel-script-creation").strip()
        safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", name)
        path = SKILL_DIR / f"{safe}.md"
        if not path.exists():
            return {"error": f"Skill 不存在：{name}"}
        content = path.read_text(encoding="utf-8")
        if name not in thread.get("skills_loaded", []):
            thread.setdefault("skills_loaded", []).append(name)
        return {"name": name, "content": content}

    def _tool_sandbox_read(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
        relative = str(args.get("path") or "").strip()
        if not relative:
            workspace = self._thread_workspace(thread)
            return {"path": "/workspace", "entries": [p.name for p in sorted(workspace.iterdir())] if workspace.exists() else []}
        path = self._safe_workspace_path(thread, relative)
        if not path.exists():
            return {"error": f"文件不存在：{relative}"}
        if path.is_dir():
            return {"path": relative, "entries": [p.name for p in sorted(path.iterdir())][:200]}
        try:
            text = path.read_text(encoding="utf-8")
        except Exception as exc:
            return {"error": str(exc)}
        return {"path": relative, "content": _clip(text, 24000)}

    def _script_node_path(self, thread: dict[str, Any], script_path: str | None = None) -> Path:
        raw = (script_path or thread.get("script_path") or "scripts/main/node.json").strip()
        path = self._safe_workspace_path(thread, raw)
        if path.suffix.lower() != ".json":
            path = path / "node.json"
        return path

    def _ensure_script_node(self, thread: dict[str, Any], script_path: str | None = None) -> tuple[Path, dict[str, Any]]:
        path = self._script_node_path(thread, script_path)
        data = _read_json(path, None)
        if not isinstance(data, dict):
            data = {"settings": dict(thread.get("settings") or {}), "story_outline": "", "synopses": "", "episodes": {}}
        data.setdefault("settings", dict(thread.get("settings") or {}))
        data.setdefault("story_outline", "")
        data.setdefault("synopses", "")
        data.setdefault("episodes", {})
        thread["script_path"] = str(path.relative_to(self._thread_workspace(thread))).replace("\\", "/")
        return path, data

    def _tool_script_manage(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
        settings = thread.setdefault("settings", dict(DEFAULT_SETTINGS))
        patch = args.get("settings") if isinstance(args.get("settings"), dict) else {}
        for key, value in patch.items():
            if key in DEFAULT_SETTINGS and value not in (None, ""):
                settings[key] = value
        for key in ("episode_count", "script_path"):
            if args.get(key) not in (None, ""):
                if key == "episode_count":
                    try:
                        settings["episode_count"] = max(1, min(100, int(args[key])))
                    except (TypeError, ValueError):
                        pass
                else:
                    thread["script_path"] = str(args[key])
        path, data = self._ensure_script_node(thread, args.get("script_path"))
        data["settings"] = dict(settings)
        _write_json(path, data)
        return {
            "script_path": str(path.relative_to(self._thread_workspace(thread))).replace("\\", "/"),
            "settings": settings,
        }

    def _story_instruction(self, thread: dict[str, Any], args: dict[str, Any]) -> str:
        explicit = str(args.get("instruction") or args.get("idea") or "").strip()
        if explicit:
            return explicit
        if thread.get("story_idea"):
            return str(thread["story_idea"])
        for message in reversed(thread.get("messages") or []):
            if message.get("role") == "user":
                text = str(message.get("content") or "").strip()
                if text and not text.startswith("工具结果："):
                    return text
        return ""

    def _style_prompt(self, thread: dict[str, Any]) -> str:
        title = str((thread.get("settings") or {}).get("style_title") or "").strip()
        for item in self.styles or []:
            if str(item.get("title") or "") == title:
                return str(item.get("style_pe_before") or "")
        return title

    def _layout_prompt(self, thread: dict[str, Any]) -> str:
        layout = str((thread.get("settings") or {}).get("character_image_type") or "closeup_three_view")
        return CHARACTER_LAYOUT_TEXT.get(layout, CHARACTER_LAYOUT_TEXT["closeup_three_view"])

    def _asset(self, thread: dict[str, Any], asset_id: str) -> dict[str, Any] | None:
        for item in thread.get("assets") or []:
            if item.get("id") == asset_id:
                return item
        return None

    def _add_script_asset(
        self,
        thread: dict[str, Any],
        asset_id: str,
        title: str,
        content: str,
        relative_path: str,
        episode_index: int | None = None,
    ) -> dict[str, Any]:
        assets = thread.setdefault("assets", [])
        now = _now()
        item = next((a for a in assets if a.get("id") == asset_id), None)
        if item is None:
            item = {"id": asset_id, "created_at": now}
            assets.append(item)
        item.update(
            {
                "kind": "script",
                "title": title,
                "path": relative_path,
                "content": content,
                "episode_index": episode_index,
                "updated_at": now,
            }
        )
        return item

    def _emit_asset(self, run: dict[str, Any], item: dict[str, Any]) -> None:
        self._emit(
            run,
            {
                "type": "asset",
                "asset": {
                    "id": item.get("id"),
                    "kind": item.get("kind"),
                    "title": item.get("title"),
                    "path": item.get("path"),
                    "episode_index": item.get("episode_index"),
                    "excerpt": str(item.get("content") or "")[:240],
                },
            },
        )

    def _emit_node(self, run: dict[str, Any], node: dict[str, Any]) -> None:
        self._emit(run, {"type": "node", "node": node})

    @staticmethod
    def _episode_index(args: dict[str, Any], default: int = 1) -> int:
        try:
            return max(1, int(args.get("episode_index") or args.get("episode") or default))
        except (TypeError, ValueError):
            return default

    async def _tool_story_outline(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
        path, data = self._ensure_script_node(thread, args.get("script_path"))
        settings = thread.get("settings") or {}
        count = int(settings.get("episode_count") or 1)
        idea = self._story_instruction(thread, args)
        if not idea:
            return {"error": "缺少故事想法"}
        style = self._style_prompt(thread)
        user = f"故事想法或要求：\n{idea}\n\n全剧 {count} 集。画面风格：{style or '由你按题材选择'}。"
        text = await self._llm(
            cfg,
            [
                {
                    "role": "system",
                    "content": (
                        "你是短剧编剧，正在执行「剧本自由创作」技能。请把用户的想法写成可直接制作的故事设定，"
                        "包含目标受众、故事类型、核心卖点、一句话故事、故事梗概、人物小传（每人含外貌气质、身份处境、欲望与秘密、性格反差、成长/关系）。"
                        "全剧集数按用户要求；与原作小说改编时保留核心人物、主线冲突和名场面。"
                        "用中文输出 Markdown；直接输出设定正文，不要输出 JSON，不要写工具调用，不要逐步确认。"
                    ),
                },
                {"role": "user", "content": user},
            ],
            temperature=0.8,
            max_tokens=4096,
        )
        text = text.strip()
        if not text:
            return {"error": "文本模型返回空故事设定"}
        data["story_outline"] = text
        data["settings"] = dict(settings)
        _write_json(path, data)
        rel = f"{path.parent.relative_to(self._thread_workspace(thread)).as_posix()}/story_outline.md"
        _write_text(self._safe_workspace_path(thread, rel), text)
        asset = self._add_script_asset(thread, "story_outline", "故事设定", text, rel)
        self._charge(thread, "story_outline", CREDIT_RATES["story_outline"], "故事设定")
        self._emit_asset(run, asset)
        return {"ok": True, "asset_id": asset["id"], "title": asset["title"], "path": rel, "content": _clip(text, 12000)}

    async def _tool_episode_synopses(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
        path, data = self._ensure_script_node(thread, args.get("script_path"))
        settings = thread.get("settings") or {}
        count = int(args.get("episode_count") or settings.get("episode_count") or 1)
        outline = str(data.get("story_outline") or "")
        if not outline:
            asset = self._asset(thread, "story_outline")
            outline = str(asset.get("content") if asset else "")
        if not outline:
            return {"error": "先调用 novel_script_generate_story_outline 生成故事设定"}
        style = self._style_prompt(thread)
        idea = self._story_instruction(thread, args)
        user = (
            f"故事设定：\n{outline}\n\n用户要求补充：\n{idea or '按故事设定写'}。\n\n"
            f"全剧 {count} 集；画面风格：{style or '按故事设定'}。"
        )
        text = await self._llm(
            cfg,
            [
                {
                    "role": "system",
                    "content": (
                        "你是短剧编剧。基于故事设定写全部分集梗概，每集包含：核心事件、主要冲突、情绪推进、结尾钩子。"
                        "各集之间保持人物、设定和节奏连贯。集数和用户要求由输入决定，别擅自加集或删集。"
                        "用中文 Markdown 输出；直接输出梗概，不要输出 JSON，不要写工具调用。"
                    ),
                },
                {"role": "user", "content": user},
            ],
            temperature=0.75,
            max_tokens=8192,
        )
        text = text.strip()
        if not text:
            return {"error": "文本模型返回空分集梗概"}
        data["synopses"] = text
        data["settings"] = dict(settings)
        _write_json(path, data)
        rel = f"{path.parent.relative_to(self._thread_workspace(thread)).as_posix()}/story_synopses.md"
        _write_text(self._safe_workspace_path(thread, rel), text)
        asset = self._add_script_asset(thread, "synopses", "分集梗概", text, rel)
        self._charge(thread, "episode_synopses", CREDIT_RATES["episode_synopses"], "分集梗概")
        self._emit_asset(run, asset)
        return {"ok": True, "asset_id": asset["id"], "title": asset["title"], "path": rel, "content": _clip(text, 14000)}

    async def _tool_episode(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
        path, data = self._ensure_script_node(thread, args.get("script_path"))
        settings = thread.get("settings") or {}
        episode = self._episode_index(args)
        outline = str(data.get("story_outline") or "")
        synopses = str(data.get("synopses") or "")
        if not outline:
            asset = self._asset(thread, "story_outline")
            outline = str(asset.get("content") if asset else "")
        if not synopses:
            asset = self._asset(thread, "synopses")
            synopses = str(asset.get("content") if asset else "")
        if not synopses:
            return {"error": "先调用 novel_script_generate_episode_synopses 生成分集梗概"}
        style = self._style_prompt(thread)
        previous = ""
        for idx in range(max(1, episode - 2), episode):
            prev = data.get("episodes", {}).get(str(idx))
            if prev:
                previous += f"\n\n第 {idx} 集正文（供衔接）：\n{str(prev)[:9000]}"
        user = (
            f"故事设定：\n{outline}\n\n分集梗概：\n{synopses}\n\n"
            f"请写第 {episode} 集正文。用户要求：{str(args.get('instruction') or '按分集梗概写')}。"
            f"画面风格：{style or '按故事设定'}。{previous}"
        )
        text = await self._llm(
            cfg,
            [
                {
                    "role": "system",
                    "content": (
                        "你是短剧编剧。按分集梗概写单集正文，格式：场号/时间/内外景/场景名、出场人物、△动作、"
                        "角色（情绪）：台词。台词口语化、信息密度高、动作可拍、场场有钩，集末留钩子。"
                        "内容必须贴合故事设定和该集梗概；用中文输出 Markdown 正文，不要输出 JSON，不要写工具调用。"
                    ),
                },
                {"role": "user", "content": user},
            ],
            temperature=0.82,
            max_tokens=8192,
        )
        text = text.strip()
        if not text:
            return {"error": "文本模型返回空剧本正文"}
        data.setdefault("episodes", {})[str(episode)] = text
        data["settings"] = dict(settings)
        _write_json(path, data)
        rel = f"{path.parent.relative_to(self._thread_workspace(thread)).as_posix()}/episodes/ep_{episode:03d}.md"
        _write_text(self._safe_workspace_path(thread, rel), text)
        asset = self._add_script_asset(thread, f"episode_{episode}", f"第 {episode} 集正文", text, rel, episode)
        self._charge(thread, "episode", CREDIT_RATES["episode"], f"第 {episode} 集正文")
        self._emit_asset(run, asset)
        return {"ok": True, "asset_id": asset["id"], "title": asset["title"], "episode_index": episode, "path": rel, "content": _clip(text, 16000)}

    def _tool_credit_quote(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
        asset_type = str(args.get("asset_type") or args.get("assetType") or "image")
        count = int(args.get("count") or args.get("segment_count") or args.get("segments") or 1)
        quote = self._quote_for(asset_type, count)
        if "error" not in quote:
            quote["note"] = str(args.get("note") or "")
            thread.setdefault("quotes", []).append({**quote, "quoted_at": _now()})
            self._emit(run, {"type": "quote", **quote})
        return quote

    def _find_node(self, thread: dict[str, Any], node_id: str) -> dict[str, Any] | None:
        for node in thread.get("nodes") or []:
            if node.get("id") == node_id:
                return node
        return None

    def _snap_video_duration(self, seconds: float, model: str) -> int:
        allowed = [int(x) for x in getattr(config, "ALL_DURATIONS", (5, 10, 15, 30))]
        if "2.0" in (model or "").lower() or "2-0" in (model or "").lower():
            allowed = [x for x in allowed if x in (5, 10)]
        if not allowed:
            allowed = [5, 10, 15, 30]
        value = max(1.0, float(seconds or allowed[0]))
        return min(allowed, key=lambda item: (abs(item - value), item))

    def _media_base(self) -> str:
        return f"http://127.0.0.1:{int(getattr(config, 'PORT', 8002))}"

    def _media_headers(self) -> dict[str, str]:
        keys = list(getattr(config, "API_KEYS", []) or [])
        if not keys:
            raise RuntimeError("dola-pool 尚未配置 DOLA_API_KEYS，无法调用内置媒体接口")
        return {"Authorization": f"Bearer {keys[0]}", "Content-Type": "application/json"}

    def _node_reference_images(self, thread: dict[str, Any], node: dict[str, Any]) -> list[str]:
        refs = []
        for node_id in node.get("reference_node_ids") or []:
            ref = self._find_node(thread, str(node_id))
            if ref and ref.get("kind") == "image" and ref.get("url"):
                refs.append(str(ref["url"]))
        return refs

    async def _media_generate_image(self, node: dict[str, Any], generation: dict[str, Any], settings: dict[str, Any], refs: list[str]) -> str:
        model = str(generation.get("model_key") or settings.get("image_model") or DEFAULT_SETTINGS["image_model"])
        payload: dict[str, Any] = {
            "model": model,
            "prompt": node.get("prompt") or node.get("title") or "",
            "n": 1,
            "response_format": "url",
        }
        ratio = generation.get("ratio") or settings.get("ratio")
        if ratio:
            payload["ratio"] = ratio
        size = generation.get("size") or settings.get("image_size")
        if size:
            payload["size"] = size
        if refs:
            payload["reference_images"] = refs[:6]
        timeout = aiohttp.ClientTimeout(total=600, connect=30, sock_read=540)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(f"{self._media_base()}/v1/images/generations", headers=self._media_headers(), json=payload) as resp:
                raw = await resp.text()
                if resp.status >= 400:
                    raise RuntimeError(f"生图接口 HTTP {resp.status}: {raw[:300]}")
                data = json.loads(raw)
        items = data.get("data") or []
        if not items or not items[0].get("url"):
            raise RuntimeError(f"生图接口未返回图片 URL：{raw[:240]}")
        return str(items[0]["url"])

    async def _media_generate_video(self, run: dict[str, Any], node: dict[str, Any], generation: dict[str, Any], settings: dict[str, Any], refs: list[str]) -> str:
        model = str(generation.get("model_key") or settings.get("video_model") or DEFAULT_SETTINGS["video_model"])
        duration_ms = int(generation.get("duration_ms") or int(settings.get("max_segment_seconds") or 15) * 1000)
        duration = self._snap_video_duration(duration_ms / 1000.0, model)
        ratio = generation.get("ratio") or settings.get("ratio") or "9:16"
        resolution = generation.get("resolution") or settings.get("resolution") or "720p"
        payload: dict[str, Any] = {
            "model": model,
            "prompt": node.get("prompt") or node.get("title") or "",
            "duration": str(duration),
            "ratio": ratio,
            "resolution": resolution,
        }
        if refs:
            payload["image"] = refs[0]
        timeout = aiohttp.ClientTimeout(total=120, connect=30, sock_read=90)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(f"{self._media_base()}/v1/videos", headers=self._media_headers(), json=payload) as resp:
                raw = await resp.text()
                if resp.status >= 400:
                    raise RuntimeError(f"视频提交 HTTP {resp.status}: {raw[:300]}")
                task = json.loads(raw)
        task_id = str(task.get("id") or task.get("task_id") or "")
        if not task_id:
            raise RuntimeError(f"视频接口未返回任务编号：{raw[:240]}")
        node["task_id"] = task_id
        node["generation"] = {**generation, "duration_ms": duration * 1000, "ratio": ratio, "resolution": resolution, "model_key": model}
        self._emit(run, {"type": "node_progress", "node_id": node.get("id"), "status": "queued", "task_id": task_id})
        deadline = _now() + 900
        while _now() < deadline:
            await asyncio.sleep(3)
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=60, connect=20, sock_read=45)) as session:
                async with session.get(f"{self._media_base()}/v1/videos/{task_id}?model={model}", headers=self._media_headers()) as resp:
                    raw = await resp.text()
                    if resp.status >= 400:
                        raise RuntimeError(f"视频查询 HTTP {resp.status}: {raw[:240]}")
                    data = json.loads(raw)
            status = str(data.get("status") or "").lower()
            progress = data.get("progress")
            self._emit(
                run,
                {
                    "type": "node_progress",
                    "node_id": node.get("id"),
                    "task_id": task_id,
                    "status": status or "running",
                    "progress": progress,
                },
            )
            if status in ("completed", "succeeded", "success"):
                url = str(data.get("video_url") or data.get("url") or "")
                if not url:
                    raise RuntimeError("视频任务完成但未返回 URL")
                return url
            if status in ("failed", "error", "cancelled"):
                raise RuntimeError(str(data.get("error") or data.get("message") or "视频生成失败"))
        raise RuntimeError("视频生成超时")

    async def _tool_novel_script(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
        action = str(args.get("action") or "breakdown").strip().lower()
        path, data = self._ensure_script_node(thread, args.get("script_path"))
        if action in ("list", "get"):
            return {
                "script_path": thread.get("script_path"),
                "storyboards": thread.get("storyboards") or [],
                "nodes": thread.get("nodes") or [],
                "assets": [{"id": a.get("id"), "kind": a.get("kind"), "title": a.get("title"), "path": a.get("path")} for a in thread.get("assets") or []],
            }
        if action != "breakdown":
            return {"error": f"novel_script 不支持 action={action}"}
        indices = args.get("episode_indices")
        if not isinstance(indices, list) or not indices:
            indices = [self._episode_index(args)]
        try:
            indices = sorted({max(1, int(x)) for x in indices})[:100]
        except (TypeError, ValueError):
            indices = [1]
        outline = str(data.get("story_outline") or "")
        synopses = str(data.get("synopses") or "")
        if not outline:
            asset = self._asset(thread, "story_outline")
            outline = str(asset.get("content") if asset else "")
        if not synopses:
            asset = self._asset(thread, "synopses")
            synopses = str(asset.get("content") if asset else "")
        if not outline and not synopses:
            return {"error": "先完成剧本阶段，再调用 novel_script breakdown"}
        episode_texts = []
        for idx in indices:
            text = str(data.get("episodes", {}).get(str(idx)) or "")
            if not text:
                asset = self._asset(thread, f"episode_{idx}")
                text = str(asset.get("content") if asset else "")
            if text:
                episode_texts.append(f"第 {idx} 集正文：\n{text}")
        layout = str(args.get("character_image_type") or (thread.get("settings") or {}).get("character_image_type") or "closeup_three_view")
        settings = thread.setdefault("settings", dict(DEFAULT_SETTINGS))
        settings["character_image_type"] = layout
        style = self._style_prompt(thread)
        source = (
            f"故事设定：\n{outline}\n\n分集梗概：\n{synopses}\n\n"
            + "\n\n".join(episode_texts[:8])
        )
        user = (
            f"请分析以下短剧剧本，输出角色、场景和关键镜头清单。\n"
            f"角色形象图版式：{layout}（{CHARACTER_LAYOUT_TEXT.get(layout, layout)}）。\n"
            f"画面风格：{style or '冷色调电影风格'}。\n\n{source[:36000]}"
        )
        reply = await self._llm(
            cfg,
            [
                {
                    "role": "system",
                    "content": (
                        "你是短剧视觉开发与制片。请严格输出 JSON，不要 Markdown 代码围栏，不要解释。结构："
                        '{"characters":[{"name":"","role":"","description":"","image_prompt":""}],'
                        '"scenes":[{"name":"","description":"","image_prompt":""}],'
                        '"shots":[{"index":1,"title":"","summary":""}]}。'
                        "角色名要统一；image_prompt 是可直接用于生图的详细中文提示词，包含外貌、服装、气质和版式，角色图不要带场景文字与水印。"
                        "场景 image_prompt 描述环境、光线、色调和构图。镜头摘要按顺序覆盖剧情关键节点。"
                    ),
                },
                {"role": "user", "content": user},
            ],
            temperature=0.5,
            max_tokens=6144,
        )
        obj = _parse_json_object(reply)
        if not isinstance(obj, dict):
            return {"error": "视觉拆解结果不是有效 JSON：" + reply[:300]}
        characters = obj.get("characters") or obj.get("角色") or []
        scenes = obj.get("scenes") or obj.get("场景") or []
        shots = obj.get("shots") or obj.get("镜头") or []
        if not isinstance(characters, list):
            characters = []
        if not isinstance(scenes, list):
            scenes = []
        if not isinstance(shots, list):
            shots = []
        image_model = str(settings.get("image_model") or DEFAULT_SETTINGS["image_model"])
        ratio = str(settings.get("ratio") or "9:16")
        size = str(settings.get("image_size") or "2K")
        character_nodes = []
        for item in characters[:30]:
            if isinstance(item, str):
                item = {"name": item}
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or item.get("姓名") or "").strip()
            if not name:
                continue
            title = f"角色·{name}"
            prompt = str(item.get("image_prompt") or item.get("prompt") or item.get("description") or name).strip()
            prompt = f"{prompt}\n角色参考版式：{CHARACTER_LAYOUT_TEXT.get(layout, layout)}。"
            if style:
                prompt += f"\n画面风格：{style}"
            node = next((n for n in thread.get("nodes") or [] if n.get("kind") == "image" and n.get("title") == title), None)
            if node is None:
                node = {"id": _new_id("node"), "kind": "image", "title": title, "status": "pending", "episode_index": None, "source": "character", "name": name}
                thread.setdefault("nodes", []).append(node)
            node.update(
                {
                    "prompt": prompt,
                    "source": "character",
                    "name": name,
                    "role": str(item.get("role") or ""),
                    "description": str(item.get("description") or ""),
                    "generation": {"model_key": image_model, "ratio": ratio, "size": size, "layout": layout},
                    "status": node.get("status") if node.get("url") else "pending",
                }
            )
            character_nodes.append(node["id"])
            self._emit_node(run, node)
        scene_nodes = []
        for item in scenes[:40]:
            if isinstance(item, str):
                item = {"name": item}
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or item.get("名称") or "").strip()
            if not name:
                continue
            title = f"场景·{name}"
            prompt = str(item.get("image_prompt") or item.get("prompt") or item.get("description") or name).strip()
            if style:
                prompt += f"\n画面风格：{style}"
            node = next((n for n in thread.get("nodes") or [] if n.get("kind") == "image" and n.get("title") == title), None)
            if node is None:
                node = {"id": _new_id("node"), "kind": "image", "title": title, "status": "pending", "episode_index": None, "source": "scene", "name": name}
                thread.setdefault("nodes", []).append(node)
            node.update(
                {
                    "prompt": prompt,
                    "source": "scene",
                    "name": name,
                    "description": str(item.get("description") or ""),
                    "generation": {"model_key": image_model, "ratio": ratio, "size": size},
                    "status": node.get("status") if node.get("url") else "pending",
                }
            )
            scene_nodes.append(node["id"])
            self._emit_node(run, node)
        storyboards = thread.setdefault("storyboards", [])
        for ep in indices:
            board = next((b for b in storyboards if int(b.get("episode_index") or 0) == ep), None)
            if board is None:
                board = {"id": _new_id("storyboard"), "episode_index": ep, "title": f"第 {ep} 集故事板", "node_ids": []}
                storyboards.append(board)
        _write_json(path.parent / "breakdown.json", {"characters": characters, "scenes": scenes, "shots": shots, "layout": layout, "episodes": indices})
        return {
            "ok": True,
            "episode_resources_associated": True,
            "episode_storyboards_ready": True,
            "asset_design_saved": True,
            "characters": [{"name": self._find_node(thread, nid).get("name") if self._find_node(thread, nid) else "", "node_id": nid} for nid in character_nodes],
            "scenes": [{"name": self._find_node(thread, nid).get("name") if self._find_node(thread, nid) else "", "node_id": nid} for nid in scene_nodes],
            "image_node_ids": character_nodes + scene_nodes,
            "shot_count": len(shots),
            "storyboard_ids": [b.get("id") for b in storyboards if int(b.get("episode_index") or 0) in indices],
            "script_path": thread.get("script_path"),
        }

    def _tool_recommend_style(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
        styles = list(self.styles or [])
        by_name = {str(x.get("title")): x for x in styles}
        chosen = []
        for name in STYLE_SAMPLE_NAMES:
            if name in by_name:
                chosen.append(by_name[name])
        for item in styles:
            if len(chosen) >= 6:
                break
            if item not in chosen:
                chosen.append(item)
        sample = [
            {
                "title": str(x.get("title") or ""),
                "category": str(x.get("category") or ""),
                "prompt": str(x.get("style_pe_before") or "")[:600],
            }
            for x in chosen
        ]
        options = {
            "styles": sample,
            "ratios": RATIOS,
            "current": {
                "style_title": thread.get("settings", {}).get("style_title") or "",
                "ratio": thread.get("settings", {}).get("ratio") or "9:16",
            },
            "all_style_titles": [str(x.get("title") or "") for x in styles],
        }
        thread["style_options"] = sample
        self._emit(run, {"type": "style_options", "data": options})
        return options

    def _tool_novel_setting(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
        title = str(args.get("novel_style_title") or args.get("style_title") or args.get("style") or "").strip()
        ratio = str(args.get("ratio") or args.get("video_ratio") or "").strip()
        settings = thread.setdefault("settings", dict(DEFAULT_SETTINGS))
        if title:
            settings["style_title"] = title
        if ratio:
            settings["ratio"] = ratio
        self._emit(run, {"type": "settings", "data": {"style_title": settings.get("style_title"), "ratio": settings.get("ratio")}})
        return {"ok": True, "style_title": settings.get("style_title"), "ratio": settings.get("ratio")}

    async def _tool_design_storyboard(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
        settings = thread.setdefault("settings", dict(DEFAULT_SETTINGS))
        episode = self._episode_index(args)
        max_seg = int(args.get("max_segment_seconds") or settings.get("max_segment_seconds") or 15)
        max_seg = max(5, min(30, max_seg))
        settings["max_segment_seconds"] = max_seg
        path, data = self._ensure_script_node(thread, args.get("script_path"))
        episode_text = str(data.get("episodes", {}).get(str(episode)) or "")
        if not episode_text:
            asset = self._asset(thread, f"episode_{episode}")
            episode_text = str(asset.get("content") if asset else "")
        if not episode_text:
            # 没有分集正文时退回分集梗概，仍可设计分镜
            episode_text = str(data.get("synopses") or "")
        if not episode_text:
            return {"error": f"缺少第 {episode} 集剧本或分集梗概，先写剧本"}
        style = self._style_prompt(thread)
        ref_nodes = [
            {"name": str(n.get("name") or n.get("title") or ""), "title": n.get("title"), "id": n.get("id")}
            for n in (thread.get("nodes") or [])
            if n.get("kind") == "image"
        ]
        user = (
            f"第 {episode} 集内容：\n{episode_text[:24000]}\n\n"
            f"可用角色/场景参考：{json.dumps(ref_nodes, ensure_ascii=False)[:4000]}\n\n"
            f"画面风格：{style or '冷色调电影风格'}。视频画面比例：{args.get('video_ratio') or settings.get('ratio') or '9:16'}。"
            f"单片段最长 {max_seg} 秒；请把本集拆成节奏紧凑的视频片段，每段可独立生成。"
        )
        reply = await self._llm(
            cfg,
            [
                {
                    "role": "system",
                    "content": (
                        "你是短剧分镜导演。请严格输出 JSON，不要 Markdown 代码围栏，不要解释。结构："
                        '{"title":"集标题","segments":[{"index":1,"title":"片段标题","summary":"剧情摘要",'
                        '"duration_seconds":15,"video_prompt":"可直接用于视频模型的详细中文提示词",'
                        '"image_prompt":"首帧/关键帧中文提示词","references":["角色名","场景名"]}]}。'
                        "每个片段必须是可拍的连续镜头，包含主体、动作、环境、镜头运动、光线和情绪；角色与场景引用必须来自可用参考列表。"
                        "duration_seconds 取 5/10/15/30 中不超过最长时长的值。片段数量按剧情需要，通常 6-15 段。"
                    ),
                },
                {"role": "user", "content": user},
            ],
            temperature=0.65,
            max_tokens=8192,
        )
        obj = _parse_json_object(reply)
        if isinstance(obj, list):
            obj = {"segments": obj}
        if not isinstance(obj, dict):
            return {"error": "分镜结果不是有效 JSON：" + reply[:300]}
        segments = obj.get("segments") or obj.get("分镜") or []
        if not isinstance(segments, list) or not segments:
            return {"error": "分镜结果缺少 segments"}
        video_model = str(args.get("video_model") or settings.get("video_model") or DEFAULT_SETTINGS["video_model"])
        video_ratio = str(args.get("video_ratio") or settings.get("ratio") or "9:16")
        resolution = str(args.get("resolution") or settings.get("resolution") or "720p")
        title = str(args.get("title") or obj.get("title") or f"第 {episode} 集故事板")
        name_to_node: dict[str, str] = {}
        for n in (thread.get("nodes") or []):
            if n.get("kind") != "image":
                continue
            for key in (str(n.get("name") or "").strip(), str(n.get("title") or "").strip()):
                if key:
                    name_to_node[key] = str(n.get("id"))
        storyboards = thread.setdefault("storyboards", [])
        board = next((b for b in storyboards if int(b.get("episode_index") or 0) == episode), None)
        if board is None:
            board = {"id": _new_id("storyboard"), "episode_index": episode, "title": title, "node_ids": []}
            storyboards.append(board)
        board_id = str(board["id"])
        # 重新设计时清掉这一故事板的旧视频节点
        old_ids = set(board.get("node_ids") or [])
        thread["nodes"] = [n for n in (thread.get("nodes") or []) if n.get("id") not in old_ids]
        node_ids: list[str] = []
        for index, raw in enumerate(segments[:20], start=1):
            if not isinstance(raw, dict):
                continue
            seg_title = str(raw.get("title") or raw.get("标题") or f"片段 {index}").strip()[:80]
            summary = str(raw.get("summary") or raw.get("摘要") or "").strip()
            video_prompt = str(raw.get("video_prompt") or raw.get("prompt") or summary or seg_title).strip()
            image_prompt = str(raw.get("image_prompt") or "").strip()
            try:
                duration_raw = float(raw.get("duration_seconds") or raw.get("duration") or max_seg)
            except (TypeError, ValueError):
                duration_raw = float(max_seg)
            duration_s = self._snap_video_duration(min(duration_raw, float(max_seg)), video_model)
            references = raw.get("references") or raw.get("参考") or []
            if isinstance(references, str):
                references = [references]
            reference_ids: list[str] = []
            if isinstance(references, list):
                for ref in references[:12]:
                    key = str(ref or "").strip()
                    if not key:
                        continue
                    match = name_to_node.get(key) or next((nid for name, nid in name_to_node.items() if key and (key in name or name in key)), None)
                    if match and match not in reference_ids:
                        reference_ids.append(match)
            node = {
                "id": _new_id("node"),
                "kind": "video",
                "title": seg_title,
                "summary": summary,
                "prompt": f"{video_prompt}\n画面风格：{style or '冷色调电影风格'}",
                "image_prompt": image_prompt,
                "episode_index": episode,
                "shot_index": index,
                "storyboard_id": board_id,
                "reference_node_ids": reference_ids,
                "status": "pending",
                "generation": {
                    "model_key": video_model,
                    "duration_ms": duration_s * 1000,
                    "resolution": resolution,
                    "ratio": video_ratio,
                },
            }
            thread.setdefault("nodes", []).append(node)
            node_ids.append(node["id"])
            self._emit_node(run, node)
        if not node_ids:
            return {"error": "分镜结果没有可用片段"}
        board.update({"title": title, "node_ids": node_ids, "max_segment_seconds": max_seg, "episode_index": episode})
        quote = self._quote_for("storyboard", len(node_ids))
        self._charge(thread, "storyboard", CREDIT_RATES["storyboard"] * len(node_ids), f"第 {episode} 集分镜")
        self._emit(run, {"type": "storyboard", "storyboard": board, "quote": quote})
        _write_json(path.parent / f"storyboard_{episode}.json", {"title": title, "segments": segments, "node_ids": node_ids})
        return {
            "ok": True,
            "episode": episode,
            "title": title,
            "storyboard_id": board_id,
            "node_ids": node_ids,
            "segment_count": len(node_ids),
            "quote": quote,
        }

    async def _tool_run_node(self, run: dict[str, Any], thread: dict[str, Any], args: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
        ids = args.get("node_ids") or args.get("nodeIds")
        if isinstance(ids, str):
            ids = [ids]
        if not ids and args.get("node_id"):
            ids = [args.get("node_id")]
        if not ids:
            return {"error": "run_node 需要 node_id 或 node_ids"}
        if not isinstance(ids, list):
            ids = [ids]
        overrides = args.get("overrides") if isinstance(args.get("overrides"), dict) else {}
        settings = thread.get("settings") or {}
        results = []
        for raw_id in ids[:20]:
            node = self._find_node(thread, str(raw_id))
            if node is None:
                results.append({"node_id": raw_id, "ok": False, "error": "节点不存在"})
                continue
            kind = str(node.get("kind") or "")
            if kind not in ("image", "video"):
                results.append({"node_id": node.get("id"), "ok": False, "error": f"不支持的节点类型：{kind}"})
                continue
            if node.get("status") == "ready" and node.get("url") and not args.get("force"):
                results.append({"node_id": node.get("id"), "ok": True, "url": node.get("url"), "skipped": True})
                continue
            node["status"] = "generating"
            node["error"] = ""
            self._emit_node(run, node)
            try:
                refs = self._node_reference_images(thread, node)
                generation = {**(node.get("generation") or {}), **overrides}
                if kind == "image":
                    url = await self._media_generate_image(node, generation, settings, refs)
                    self._charge(thread, "image", CREDIT_RATES["image"], node.get("title") or "形象图")
                else:
                    url = await self._media_generate_video(run, node, generation, settings, refs)
                    self._charge(thread, "video", CREDIT_RATES["video"], node.get("title") or "视频片段")
                node["url"] = url
                node["status"] = "ready"
                node["generation"] = generation
                self._emit_node(run, node)
                results.append({"node_id": node.get("id"), "ok": True, "url": url, "kind": kind})
            except Exception as exc:
                node["status"] = "failed"
                node["error"] = str(exc)[:500]
                self._emit_node(run, node)
                results.append({"node_id": node.get("id"), "ok": False, "error": str(exc)[:500]})
        self.save_thread(thread)
        ok_count = sum(1 for item in results if item.get("ok"))
        return {"ok": ok_count == len(results), "results": results, "generated": ok_count, "total": len(results)}


novel_agent = NovelAgentService()
