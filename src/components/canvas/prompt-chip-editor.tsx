import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import type { Palette } from "../../lib/theme";

export type PromptChipRef = { label: string; uri: string };

export type PromptChipEditorHandle = {
    insertRef: (label: string) => void;
    insertText: (text: string) => void;
    focus: () => void;
    blur: () => void;
};

type Props = {
    value: string;
    refs: PromptChipRef[];
    placeholder: string;
    palette: Palette;
    height?: number;
    onChange: (value: string) => void;
    onMentionChange: (query: string | null) => void;
    onImagePreview: (uri: string) => void;
    onFocus?: () => void;
    onBlur?: () => void;
};

function paletteCss(palette: Palette) {
    return {
        "--text": palette.text,
        "--dim": palette.textDim,
        "--faint": palette.textFaint,
        "--surface": palette.surface,
        "--surface-alt": palette.surfaceAlt,
        "--border": palette.border,
        "--accent": palette.accent,
        "--accent-soft": palette.accentSoft,
        "--chip": palette.chipBg,
    };
}

/** 安全嵌入 <script> 的 JSON：< 和行分隔符都要转义，否则提示词里出现 </script> 会把页面截断 */
function js(value: unknown): string {
    return JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");
}

/**
 * 编辑器的全部逻辑沿用上游 canvas-prompt-chip-input.tsx：
 * - 图片引用是 24px 缩略图 + 「图片 1」标签的 inline chip，点击放大预览，chip 始终留在正文里
 * - input 时把 @图片N 解析为 chip，删除键整块删掉
 * - 只有 @查询 才上报 mention，菜单交给原生渲染，以便浮在输入框上方
 */
const EDITOR_SCRIPT = `
var INITIAL = __INITIAL__;
var editor = document.getElementById("editor");
var placeholderEl = document.getElementById("placeholder");
var REFS = [];
var REF_MAP = {};
var LAST_VALUE = "";
var LAST_MENTION;
var SAVED_RANGE = null;
var COMPOSING = false;

function post(payload) {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
}

function applyPalette(palette) {
    if (!palette) return;
    var root = document.documentElement.style;
    for (var key in palette) {
        if (Object.prototype.hasOwnProperty.call(palette, key)) root.setProperty(key, palette[key]);
    }
}

function compactLabel(value) {
    return (value || "").replace(/\\s+/g, "");
}

function rebuildRefs(list) {
    REFS = Array.isArray(list) ? list.slice() : [];
    REF_MAP = {};
    for (var i = 0; i < REFS.length; i++) REF_MAP[REFS[i].label] = REFS[i];
}

function refForToken(label) {
    var bare = label && label.charAt(0) === "@" ? label.slice(1) : label;
    if (REF_MAP[bare]) return REF_MAP[bare];
    var compact = compactLabel(bare);
    for (var i = 0; i < REFS.length; i++) {
        if (compactLabel(REFS[i].label) === compact) return REFS[i];
    }
    return null;
}

function makeChip(ref) {
    var chip = document.createElement("span");
    chip.contentEditable = "false";
    chip.className = "chip";
    chip.dataset.refLabel = "@" + ref.label;
    if (ref.uri) {
        var img = document.createElement("img");
        img.src = ref.uri;
        img.alt = ref.label;
        img.draggable = false;
        chip.appendChild(img);
        var name = document.createElement("span");
        name.className = "chipLabel";
        name.textContent = ref.displayLabel || ref.label;
        chip.appendChild(name);
        chip.addEventListener("click", function (event) {
            event.preventDefault();
            event.stopPropagation();
            post({ type: "preview", uri: ref.uri });
        });
    } else {
        chip.className = "chip textChip";
        chip.textContent = ref.label;
    }
    return chip;
}

function buildTokens(value) {
    var labels = [];
    for (var i = 0; i < REFS.length; i++) labels.push(REFS[i].label);
    labels.sort(function (a, b) { return b.length - a.length; });
    var tokens = [];
    var index = 0;
    var last = 0;
    while (index < value.length) {
        var matched = null;
        for (var j = 0; j < labels.length; j++) {
            var label = labels[j];
            var variants = [label, compactLabel(label)];
            var start = value.charAt(index) === "@" ? index + 1 : index;
            for (var k = 0; k < variants.length; k++) {
                var variant = variants[k];
                if (variant && value.slice(start, start + variant.length) === variant) {
                    matched = { start: index, end: start + variant.length, text: value.slice(index, start + variant.length) };
                    break;
                }
            }
            if (matched) break;
        }
        if (matched) {
            if (matched.start > last) tokens.push({ type: "text", value: value.slice(last, matched.start) });
            tokens.push({ type: "reference", label: matched.text });
            index = matched.end;
            last = matched.end;
        } else {
            index++;
        }
    }
    if (last < value.length) tokens.push({ type: "text", value: value.slice(last) });
    return tokens;
}

function appendTokens(value) {
    var tokens = buildTokens(value);
    for (var i = 0; i < tokens.length; i++) {
        var token = tokens[i];
        if (token.type === "text") {
            editor.appendChild(document.createTextNode(token.value));
            continue;
        }
        var ref = refForToken(token.label);
        editor.appendChild(ref ? makeChip(ref) : document.createTextNode(token.label));
    }
}

function serializePromptNodes(nodes, state, group) {
    state = state || { text: "", emptyLine: true, pendingBr: false };
    group = group || { hasContent: false, afterBlock: false };
    for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        var element = node.nodeType === 1 ? node : null;
        var text = node.nodeType === 3 ? (node.textContent || "") : (element && element.dataset ? element.dataset.refLabel : undefined);
        var block = !!element && (element.tagName === "DIV" || element.tagName === "P");
        var br = !!element && element.tagName === "BR";
        if (!text && !block && !br) {
            if (element) serializePromptNodes(element.childNodes, state, group);
            continue;
        }
        if (block || group.afterBlock) {
            if (group.hasContent && (state.emptyLine || state.text.slice(-1) !== "\\n")) state.text += "\\n";
            state.pendingBr = false;
            state.emptyLine = true;
            group.afterBlock = false;
        }
        if (block) {
            serializePromptNodes(element.childNodes, state);
            state.pendingBr = false;
            group.afterBlock = true;
        } else {
            if (state.pendingBr) {
                state.text += "\\n";
                state.emptyLine = true;
            }
            state.pendingBr = br;
            if (text) {
                state.text += text;
                state.emptyLine = false;
            }
        }
        group.hasContent = true;
    }
    return state.text;
}

function serializeEditor() {
    return serializePromptNodes(editor.childNodes).replace(/\\uFEFF/g, "");
}

function updatePlaceholder() {
    placeholderEl.style.display = serializeEditor().trim() ? "none" : "block";
}

function placeCaretAtEnd() {
    var range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    var selection = window.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
}

function getSelectionRange() {
    var selection = window.getSelection();
    if (!selection || !selection.rangeCount) return null;
    var range = selection.getRangeAt(0);
    if (!editor.contains(range.startContainer)) return null;
    return range;
}

function selectRange(range) {
    var selection = window.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
}

function textBeforeRange(range) {
    var before = document.createRange();
    before.selectNodeContents(editor);
    before.setEnd(range.startContainer, range.startOffset);
    return before.toString().replace(/\\uFEFF/g, "");
}

function caretOffset() {
    var range = getSelectionRange();
    if (!range) return null;
    var before = document.createRange();
    before.selectNodeContents(editor);
    before.setEnd(range.startContainer, range.startOffset);
    return serializePromptNodes(before.cloneContents().childNodes).replace(/\\uFEFF/g, "").length;
}

function findCaretPosition(root, target) {
    var remaining = target;
    var result = null;
    function visit(node) {
        if (result) return;
        if (node.nodeType === 3) {
            var length = node.textContent.length;
            if (remaining <= length) {
                result = { node: node, offset: remaining };
                return;
            }
            remaining -= length;
            return;
        }
        if (node.nodeType !== 1) return;
        if (node.classList && node.classList.contains("chip")) {
            var tokenLength = (node.dataset.refLabel || "").length;
            if (remaining <= tokenLength) {
                result = { node: node, after: true };
                return;
            }
            remaining -= tokenLength;
            return;
        }
        for (var i = 0; i < node.childNodes.length; i++) visit(node.childNodes[i]);
    }
    visit(root);
    return result;
}

function restoreCaret(offset) {
    var range = document.createRange();
    if (offset === null || offset === undefined) {
        range.selectNodeContents(editor);
        range.collapse(false);
    } else {
        var position = findCaretPosition(editor, offset);
        if (!position) {
            range.selectNodeContents(editor);
            range.collapse(false);
        } else if (position.after) {
            range.setStartAfter(position.node);
            range.collapse(true);
        } else {
            range.setStart(position.node, position.offset);
            range.collapse(true);
        }
    }
    selectRange(range);
}

function rebuild(value, keepFocus) {
    var offset = keepFocus ? caretOffset() : null;
    editor.textContent = "";
    appendTokens(value || "");
    updatePlaceholder();
    LAST_VALUE = value || "";
    if (keepFocus) {
        editor.focus({ preventScroll: true });
        restoreCaret(offset);
    }
    SAVED_RANGE = null;
}

function emitChange() {
    var value = serializeEditor();
    LAST_VALUE = value;
    updatePlaceholder();
    post({ type: "change", value: value });
}

function setMention(query) {
    if (query === LAST_MENTION) return;
    LAST_MENTION = query;
    post({ type: "mention", query: query });
}

function closeMention() {
    setMention(null);
}

function hasSpaceOrAt(text) {
    for (var i = 0; i < text.length; i++) {
        var ch = text.charAt(i);
        if (ch === "@" || ch === " " || ch === "\\t" || ch === "\\n" || ch === "\\r" || ch === String.fromCharCode(160)) return true;
    }
    return false;
}

function filterRefs(query) {
    var q = (query || "").trim().toLowerCase();
    if (!q) return REFS.slice();
    return REFS.filter(function (ref) {
        var haystack = (ref.label + " " + (ref.title || "") + " " + (ref.kind || "image")).toLowerCase();
        return haystack.indexOf(q) >= 0;
    });
}

function syncMention() {
    var range = getSelectionRange();
    if (!range || !range.collapsed) {
        closeMention();
        return;
    }
    SAVED_RANGE = range.cloneRange();
    var before = textBeforeRange(range);
    var at = before.lastIndexOf("@");
    if (at < 0) {
        closeMention();
        return;
    }
    var query = before.slice(at + 1);
    if (hasSpaceOrAt(query) || !filterRefs(query).length) {
        closeMention();
        return;
    }
    setMention(query);
}

function savedCaretRange() {
    var range = getSelectionRange();
    if (range) return range;
    if (SAVED_RANGE && editor.contains(SAVED_RANGE.startContainer)) {
        var clone = SAVED_RANGE.cloneRange();
        selectRange(clone);
        return clone;
    }
    return null;
}

function insertPlain(text, shouldEmit) {
    editor.focus({ preventScroll: true });
    var range = savedCaretRange();
    if (!range) {
        placeCaretAtEnd();
        range = getSelectionRange();
    }
    if (!range) return;
    range.deleteContents();
    var node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selectRange(range);
    SAVED_RANGE = null;
    if (shouldEmit) {
        emitChange();
        syncMention();
    }
}

function adjacentReferenceNode(range, key) {
    var container = range.startContainer;
    var offset = range.startOffset;
    var previous = key === "Backspace";
    if (container.nodeType === 3) {
        var text = container.textContent || "";
        if ((previous && offset > 0) || (!previous && offset < text.length)) return null;
        return findReferenceSibling(container, previous);
    }
    var children = [];
    for (var i = 0; i < container.childNodes.length; i++) children.push(container.childNodes[i]);
    return findReferenceSibling(children[previous ? offset - 1 : offset] || container, previous, true);
}

function findReferenceSibling(node, previous, includeSelf) {
    var current = includeSelf ? node : previous ? node.previousSibling : node.nextSibling;
    while (current && current.nodeType === 3 && !(current.textContent || "").trim()) {
        current = previous ? current.previousSibling : current.nextSibling;
    }
    return current && current.nodeType === 1 && current.dataset && current.dataset.refLabel ? current : null;
}

function deleteAdjacentChip(key) {
    var selection = window.getSelection();
    if (!selection || !selection.rangeCount || !selection.isCollapsed) return false;
    var range = selection.getRangeAt(0);
    var target = adjacentReferenceNode(range, key);
    if (!target) return false;
    if (target.parentNode) target.parentNode.normalize();
    var previousSibling = target.previousSibling;
    var nextSibling = target.nextSibling;
    if (previousSibling && previousSibling.nodeType === 3) {
        previousSibling.textContent = (previousSibling.textContent || "").replace(/ $/, "").replace(/\\u00A0$/, "");
    }
    if (nextSibling && nextSibling.nodeType === 3) {
        nextSibling.textContent = (nextSibling.textContent || "").replace(/^ /, "").replace(/^\\u00A0/, "");
    }
    var nextCaretNode = document.createTextNode("");
    target.parentNode.replaceChild(nextCaretNode, target);
    range.setStart(nextCaretNode, 0);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
}

function removeActiveMention(range) {
    var before = textBeforeRange(range);
    var at = before.lastIndexOf("@");
    if (at < 0) return;
    var tail = before.slice(at + 1);
    if (LAST_MENTION === null || LAST_MENTION === undefined || tail !== LAST_MENTION) return;
    range.setStart(range.startContainer, Math.max(0, range.startOffset - tail.length - 1));
    range.deleteContents();
}

window.__setValue = function (value) {
    if (value === LAST_VALUE) return;
    var focused = document.activeElement === editor;
    rebuild(value, focused);
};

window.__setRefs = function (list) {
    var focused = document.activeElement === editor;
    var value = serializeEditor();
    rebuildRefs(list);
    rebuild(value, focused);
};

window.__setPalette = applyPalette;

window.__setPlaceholder = function (text) {
    placeholderEl.textContent = text || "";
    updatePlaceholder();
};

window.__focus = function () {
    editor.focus({ preventScroll: true });
    syncMention();
};

window.__blur = function () {
    editor.blur();
};

window.__insertText = function (text) {
    insertPlain(text || "", true);
};

window.__insertRef = function (label) {
    var ref = refForToken(label);
    if (!ref) return;
    editor.focus({ preventScroll: true });
    var range = savedCaretRange();
    if (!range) {
        var leading = document.createTextNode(editor.childNodes.length ? " " : "");
        var chip = makeChip(ref);
        var trailing = document.createTextNode(" ");
        editor.appendChild(leading);
        editor.appendChild(chip);
        editor.appendChild(trailing);
        placeCaretAtEnd();
    } else {
        removeActiveMention(range);
        var lead = document.createTextNode(" ");
        var newChip = makeChip(ref);
        var trail = document.createTextNode(" ");
        range.insertNode(trail);
        range.insertNode(newChip);
        range.insertNode(lead);
        range.setStartAfter(trail);
        range.collapse(true);
        selectRange(range);
    }
    SAVED_RANGE = null;
    editor.focus({ preventScroll: true });
    closeMention();
    emitChange();
    syncMention();
};

editor.addEventListener("focus", function () {
    post({ type: "focus" });
    setTimeout(syncMention, 0);
});

editor.addEventListener("blur", function () {
    post({ type: "blur" });
});

editor.addEventListener("input", function () {
    if (COMPOSING) return;
    var selection = window.getSelection();
    if (selection && selection.isCollapsed && selection.anchorOffset === 0 && selection.anchorNode && selection.anchorNode.nodeType === 3 && selection.anchorNode.data === "\\n" && selection.anchorNode === editor.lastChild) {
        selection.anchorNode.data = "\\uFEFF";
    }
    emitChange();
    syncMention();
});

editor.addEventListener("compositionstart", function () {
    COMPOSING = true;
});

editor.addEventListener("compositionend", function () {
    COMPOSING = false;
    emitChange();
    syncMention();
});

editor.addEventListener("pointerup", function () {
    requestAnimationFrame(syncMention);
});

editor.addEventListener("keydown", function (event) {
    event.stopPropagation();
    if (COMPOSING || event.isComposing || event.keyCode === 229) return;
    if (LAST_MENTION !== null && LAST_MENTION !== undefined) {
        var candidates = filterRefs(LAST_MENTION);
        if (candidates.length) {
            if (event.key === "Enter") {
                event.preventDefault();
                window.__insertRef(candidates[0].label);
                return;
            }
            if (event.key === "Escape") {
                event.preventDefault();
                closeMention();
                return;
            }
        }
    }
    if (event.key === "Enter") {
        event.preventDefault();
        insertPlain("\\n", true);
        return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
        if (deleteAdjacentChip(event.key)) {
            event.preventDefault();
            requestAnimationFrame(function () {
                emitChange();
                syncMention();
            });
            return;
        }
    }
    requestAnimationFrame(syncMention);
});

editor.addEventListener("paste", function (event) {
    var text = "";
    try {
        var data = event.clipboardData || window.clipboardData;
        text = data ? data.getData("text/plain") : "";
    } catch (error) {
        text = "";
    }
    if (!text) return;
    event.preventDefault();
    insertPlain(text, true);
});

editor.addEventListener("copy", function (event) {
    var selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    try {
        event.clipboardData.setData("text/plain", serializePromptNodes(selection.getRangeAt(0).cloneContents().childNodes).replace(/\\uFEFF/g, ""));
        event.preventDefault();
    } catch (error) {
        // 剪贴板不可用时让 WebKit 走默认复制
    }
});

rebuildRefs(INITIAL.refs);
applyPalette(INITIAL.palette);
placeholderEl.textContent = INITIAL.placeholder || "";
rebuild(INITIAL.value || "", false);
`;

const HTML_HEAD = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<style>
    :root {
        --text: #f5f5f4;
        --dim: #a8a29e;
        --faint: #78716c;
        --surface: #161616;
        --surface-alt: #222222;
        --border: #2c2c2c;
        --accent: #d27b36;
        --accent-soft: rgba(210, 123, 54, 0.18);
        --chip: rgba(255, 255, 255, 0.09);
    }
    html, body {
        margin: 0;
        padding: 0;
        height: 100%;
        background: transparent;
        overflow: hidden;
        -webkit-text-size-adjust: 100%;
        touch-action: manipulation;
    }
    #wrap {
        position: relative;
        width: 100%;
        height: 100%;
    }
    #placeholder {
        position: absolute;
        left: 12px;
        top: 8px;
        right: 12px;
        color: var(--faint);
        font: 14px/20px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
        pointer-events: none;
        white-space: pre-wrap;
        overflow: hidden;
    }
    #editor {
        box-sizing: border-box;
        width: 100%;
        height: 100%;
        padding: 8px 12px;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        color: var(--text);
        font: 14px/20px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
        white-space: pre-wrap;
        word-break: break-word;
        overflow-wrap: anywhere;
        outline: none;
        cursor: text;
        -webkit-user-select: text;
        user-select: text;
    }
    #editor::selection,
    #editor *::selection {
        background: var(--accent-soft);
    }
    .chip {
        display: inline-flex;
        align-items: center;
        justify-content: flex-start;
        gap: 4px;
        height: 24px;
        margin: 0 1px;
        max-width: 170px;
        border-radius: 6px;
        vertical-align: middle;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
    }
    .chip img {
        display: block;
        flex: none;
        width: 24px;
        height: 24px;
        border-radius: 6px;
        object-fit: cover;
        pointer-events: none;
        -webkit-touch-callout: none;
    }
    .chip .chipLabel {
        min-width: 0;
        overflow: hidden;
        color: var(--text);
        font-size: 13px;
        line-height: 24px;
        white-space: nowrap;
        text-overflow: ellipsis;
        pointer-events: none;
    }
    .chip.textChip {
        width: auto;
        max-width: 160px;
        height: 24px;
        padding: 0 4px;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: var(--surface);
        color: var(--text);
        font-size: 12px;
        line-height: 1;
        white-space: nowrap;
        text-overflow: ellipsis;
    }
</style>
</head>
<body>
<div id="wrap">
    <div id="placeholder"></div>
    <div id="editor" contenteditable="true" role="textbox" aria-multiline="true" autocapitalize="sentences" autocomplete="off" autocorrect="on" spellcheck="false" enterkeyhint="enter"></div>
</div>
`;

function buildHtml(initial: { value: string; refs: PromptChipRef[]; palette: ReturnType<typeof paletteCss>; placeholder: string }) {
    return `${HTML_HEAD}<script>
var __INITIAL__ = ${js(initial)};
${EDITOR_SCRIPT}
</script></body></html>`;
}

export const PromptChipEditor = forwardRef<PromptChipEditorHandle, Props>(function PromptChipEditor(
    { value, refs, placeholder, palette, height = 128, onChange, onMentionChange, onImagePreview, onFocus, onBlur },
    ref,
) {
    const webRef = useRef<WebView>(null);
    const ready = useRef(false);
    const lastValue = useRef(value);
    const lastRefsSig = useRef("");
    const [html] = useState(() => buildHtml({ value, refs, palette: paletteCss(palette), placeholder }));
    const source = useMemo(() => ({ html }), [html]);
    const refsSig = useMemo(() => JSON.stringify(refs), [refs]);

    const inject = useCallback((script: string) => {
        webRef.current?.injectJavaScript(`${script} true;`);
    }, []);

    useImperativeHandle(
        ref,
        () => ({
            insertRef: (label: string) => {
                inject(`window.__insertRef(${js(label)});`);
                webRef.current?.requestFocus();
            },
            insertText: (text: string) => {
                inject(`window.__insertText(${js(text)});`);
                webRef.current?.requestFocus();
            },
            focus: () => {
                inject("window.__focus();");
                webRef.current?.requestFocus();
            },
            blur: () => inject("window.__blur();"),
        }),
        [inject],
    );

    useEffect(() => {
        if (!ready.current) return;
        if (value === lastValue.current) return;
        lastValue.current = value;
        inject(`window.__setValue(${js(value)});`);
    }, [inject, value]);

    useEffect(() => {
        if (!ready.current || lastRefsSig.current === refsSig) return;
        lastRefsSig.current = refsSig;
        inject(`window.__setRefs(${js(refs)});`);
    }, [inject, refs, refsSig]);

    useEffect(() => {
        if (!ready.current) return;
        inject(`window.__setPalette(${js(paletteCss(palette))});`);
    }, [inject, palette]);

    useEffect(() => {
        if (!ready.current) return;
        inject(`window.__setPlaceholder(${js(placeholder)});`);
    }, [inject, placeholder]);

    const handleMessage = useCallback(
        (event: WebViewMessageEvent) => {
            let message: { type?: string; value?: string; query?: string | null; uri?: string };
            try {
                message = JSON.parse(event.nativeEvent.data);
            } catch {
                return;
            }
            if (message.type === "change" && typeof message.value === "string") {
                lastValue.current = message.value;
                onChange(message.value);
            } else if (message.type === "mention") {
                onMentionChange(typeof message.query === "string" ? message.query : null);
            } else if (message.type === "preview" && typeof message.uri === "string") {
                onImagePreview(message.uri);
            } else if (message.type === "focus") {
                onFocus?.();
            } else if (message.type === "blur") {
                onBlur?.();
            }
        },
        [onBlur, onChange, onFocus, onImagePreview, onMentionChange],
    );

    const handleLoadEnd = () => {
        ready.current = true;
        lastValue.current = value;
        lastRefsSig.current = refsSig;
        inject(
            `window.__setRefs(${js(refs)}); window.__setPalette(${js(paletteCss(palette))}); window.__setPlaceholder(${js(placeholder)}); window.__setValue(${js(value)});`,
        );
    };

    return (
        <View style={[editorStyles.frame, { height }]}>
            <WebView
                ref={webRef}
                originWhitelist={["*"]}
                source={source}
                style={editorStyles.web}
                containerStyle={editorStyles.container}
                javaScriptEnabled
                scrollEnabled={false}
                bounces={false}
                overScrollMode="never"
                showsHorizontalScrollIndicator={false}
                showsVerticalScrollIndicator={false}
                dataDetectorTypes="none"
                keyboardDisplayRequiresUserAction={false}
                hideKeyboardAccessoryView
                automaticallyAdjustContentInsets={false}
                contentInsetAdjustmentBehavior="never"
                onMessage={handleMessage}
                onLoadEnd={handleLoadEnd}
            />
        </View>
    );
});

const editorStyles = StyleSheet.create({
    frame: { width: "100%", overflow: "hidden" },
    web: { width: "100%", backgroundColor: "transparent" },
    container: { backgroundColor: "transparent" },
});
