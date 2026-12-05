const editor = document.getElementById("scriptEditor");
const DEFAULT_SETTINGS = {
  theme: "paper",
  fontFamily: "\"Courier New\", Courier, monospace",
  fontSize: 16
};
const CONTROL_CHARACTERS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const DIRECTIONAL_MARKS_RE = /[\u202a-\u202e\u2066-\u2069]/g;
const INVISIBLE_FORMATTING_RE = /[\u200b-\u200d\u2060\ufeff]/g;
const NON_BREAKING_SPACES_RE = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
const SOFT_HYPHEN_RE = /\u00ad/g;

let currentSettings = { ...DEFAULT_SETTINGS };

function sanitizeEditorText(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u2028|\u2029/g, "\n")
    .replace(/\t/g, "    ")
    .replace(NON_BREAKING_SPACES_RE, " ")
    .replace(SOFT_HYPHEN_RE, "")
    .replace(INVISIBLE_FORMATTING_RE, "")
    .replace(DIRECTIONAL_MARKS_RE, "")
    .replace(CONTROL_CHARACTERS_RE, "");
}

function sanitizeSettings(nextSettings) {
  const source = nextSettings && typeof nextSettings === "object" ? nextSettings : {};
  const theme = typeof source.theme === "string" ? source.theme.trim().toLowerCase() : "";
  const fontFamily = typeof source.fontFamily === "string" ? source.fontFamily.trim() : "";
  const fontSizeValue = Number(source.fontSize);

  return {
    theme: ["paper", "light", "dark", "useless"].includes(theme) ? theme : DEFAULT_SETTINGS.theme,
    fontFamily: fontFamily || DEFAULT_SETTINGS.fontFamily,
    fontSize: Math.max(12, Math.min(36, Number.isFinite(fontSizeValue) ? Math.round(fontSizeValue) : DEFAULT_SETTINGS.fontSize))
  };
}

function getThemePalette(theme) {
  switch (theme) {
    case "dark":
      return {
        body: "#1f1f1f",
        paper: "#2a2a2a",
        overlayStart: "rgba(255, 255, 255, 0.05)",
        overlayEnd: "rgba(255, 255, 255, 0.01)",
        frameColor: "rgba(255, 255, 255, 0.09)",
        highlightColor: "rgba(255, 255, 255, 0.04)",
        shadowColor: "rgba(0, 0, 0, 0.22)",
        textColor: "#f2f2f2",
        caretColor: "#ffffff",
        placeholderColor: "rgba(218, 218, 218, 0.62)",
        ruleHex: "b9b9b9",
        ruleOpacity: 0.2
      };
    case "light":
      return {
        body: "#ffffff",
        paper: "#ffffff",
        overlayStart: "rgba(255, 255, 255, 0.16)",
        overlayEnd: "rgba(255, 255, 255, 0.04)",
        frameColor: "rgba(0, 0, 0, 0.08)",
        highlightColor: "rgba(255, 255, 255, 0.45)",
        shadowColor: "rgba(0, 0, 0, 0.04)",
        textColor: "#101010",
        caretColor: "#111111",
        placeholderColor: "rgba(80, 80, 80, 0.58)",
        ruleHex: "8f8f8f",
        ruleOpacity: 0.28
      };
    case "useless":
      return {
        body: "#ffffff",
        paper: "#ffffff",
        overlayStart: "rgba(255, 255, 255, 0.25)",
        overlayEnd: "rgba(255, 255, 255, 0.06)",
        frameColor: "rgba(235, 235, 235, 0.85)",
        highlightColor: "rgba(255, 255, 255, 0.95)",
        shadowColor: "rgba(245, 245, 245, 0.8)",
        textColor: "#ffffff",
        caretColor: "#ffffff",
        placeholderColor: "rgba(255, 255, 255, 0.78)",
        ruleHex: "efefef",
        ruleOpacity: 0.95
      };
    default:
      return {
        body: "#f3ede0",
        paper: "#f8f3e8",
        overlayStart: "rgba(255, 255, 255, 0.3)",
        overlayEnd: "rgba(255, 255, 255, 0.08)",
        frameColor: "rgba(120, 103, 79, 0.18)",
        highlightColor: "rgba(255, 255, 255, 0.55)",
        shadowColor: "rgba(163, 137, 103, 0.06)",
        textColor: "#332b20",
        caretColor: "#3b2f1f",
        placeholderColor: "rgba(114, 104, 89, 0.82)",
        ruleHex: "7b684f",
        ruleOpacity: 0.34
      };
  }
}

function buildRuleSvg(ruleHex, ruleOpacity) {
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='28' viewBox='0 0 18 28'%3E%3Cline x1='0' y1='27.5' x2='10' y2='27.5' stroke='%23${ruleHex}' stroke-opacity='${ruleOpacity}' stroke-width='1.2' stroke-linecap='round'/%3E%3C/svg%3E")`;
}

function applyEditorSettings(nextSettings) {
  currentSettings = sanitizeSettings(nextSettings);
  const palette = getThemePalette(currentSettings.theme);
  const lineHeight = Math.max(24, Math.round(currentSettings.fontSize * 1.75));

  document.body.style.background = palette.body;
  editor.style.setProperty("--paper", palette.paper);
  editor.style.setProperty("--overlay-start", palette.overlayStart);
  editor.style.setProperty("--overlay-end", palette.overlayEnd);
  editor.style.setProperty("--frame-color", palette.frameColor);
  editor.style.setProperty("--highlight-color", palette.highlightColor);
  editor.style.setProperty("--shadow-color", palette.shadowColor);
  editor.style.setProperty("--text-color", palette.textColor);
  editor.style.setProperty("--caret-color", palette.caretColor);
  editor.style.setProperty("--placeholder-color", palette.placeholderColor);
  editor.style.setProperty("--rule-svg", buildRuleSvg(palette.ruleHex, palette.ruleOpacity));
  editor.style.setProperty("--editor-font", currentSettings.fontFamily);
  editor.style.setProperty("--editor-size", `${currentSettings.fontSize}px`);
  editor.style.setProperty("--line-height", `${lineHeight}px`);
  syncRuledBackground();
}

function getEditorLineHeight() {
  const lineHeight = Number.parseFloat(window.getComputedStyle(editor).lineHeight);
  return Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : 28;
}

function syncRuledBackground() {
  const lineHeight = getEditorLineHeight();
  const offset = -(editor.scrollTop % lineHeight);
  editor.style.setProperty("--rule-offset", `${offset}px`);
}

function postToPlugin(message) {
  if (window.uxpHost && typeof window.uxpHost.postMessage === "function") {
    window.uxpHost.postMessage({
      channel: "script-editor",
      ...message
    });
  }
}

function postSelection(source = "") {
  postToPlugin({
    type: "selection",
    cursor: editor.selectionStart || 0,
    source
  });
}

function postSelectionFromLeftClick(event) {
  if (!event || event.button !== 0) {
    return;
  }

  postSelection("click");
}

function getSanitizedCursorPosition(rawText, cursor) {
  const safeCursor = Math.max(0, Math.min(typeof cursor === "number" ? cursor : 0, String(rawText || "").length));
  return sanitizeEditorText(String(rawText || "").slice(0, safeCursor)).length;
}

function sanitizeEditorValue() {
  const originalValue = editor.value || "";
  const sanitizedValue = sanitizeEditorText(originalValue);
  if (sanitizedValue === originalValue) {
    return false;
  }

  const nextSelectionStart = getSanitizedCursorPosition(originalValue, editor.selectionStart || 0);
  const nextSelectionEnd = getSanitizedCursorPosition(originalValue, editor.selectionEnd || 0);
  editor.value = sanitizedValue;
  editor.setSelectionRange(nextSelectionStart, nextSelectionEnd);
  return true;
}

function postInputState() {
  postToPlugin({
    type: "input",
    text: editor.value,
    cursor: editor.selectionStart || 0
  });
}

// Pasted text leaves the caret at the top of what was pasted (the first
// pasted line), scrolled into view, so the queue starts from that line
// instead of jumping to the last one.
function insertSanitizedTextAtSelection(text) {
  const sanitizedText = sanitizeEditorText(text);
  const selectionStart = editor.selectionStart || 0;
  const selectionEnd = editor.selectionEnd || selectionStart;
  editor.setRangeText(sanitizedText, selectionStart, selectionEnd, "start");
  revealCursor(selectionStart);
  postInputState();
  syncRuledBackground();
}

// Current queue line, as text offsets, for the highlight band.
let currentLine = null;
const highlight = document.getElementById("currentLineHighlight");

// Top of the text line holding `cursor`, in the textarea's content
// coordinates (before scrolling), using a hidden copy of the textarea.
function measureCursorTop(cursor) {
  const computed = window.getComputedStyle(editor);
  const mirror = document.createElement("div");
  const marker = document.createElement("span");
  [
    "boxSizing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight",
    "letterSpacing", "textTransform", "textIndent", "tabSize"
  ].forEach((key) => {
    mirror.style[key] = computed[key];
  });
  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.left = "-99999px";
  mirror.style.top = "0";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.style.width = `${editor.clientWidth}px`;
  mirror.textContent = editor.value.slice(0, Math.max(0, Math.min(cursor, editor.value.length)));
  marker.textContent = "\u200b";
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const top = marker.offsetTop;
  document.body.removeChild(mirror);
  return top;
}

function drawCurrentLineHighlight() {
  if (!highlight) {
    return;
  }
  if (!currentLine || currentLine.end <= currentLine.start || currentLine.start >= editor.value.length) {
    highlight.classList.add("is-hidden");
    return;
  }
  const lineHeight = getEditorLineHeight();
  const top = measureCursorTop(currentLine.start);
  const bottom = measureCursorTop(currentLine.end) + lineHeight;
  highlight.style.top = `${editor.offsetTop + top - editor.scrollTop}px`;
  highlight.style.height = `${Math.max(lineHeight, bottom - top)}px`;
  highlight.classList.remove("is-hidden");
}

// Scrolls only when the current line is outside the visible area, so the
// script follows the queue without jumping on every change.
function keepCurrentLineVisible() {
  if (!currentLine) {
    return;
  }
  const lineHeight = getEditorLineHeight();
  const top = measureCursorTop(currentLine.start);
  const bottom = measureCursorTop(currentLine.end) + lineHeight;
  const viewTop = editor.scrollTop;
  const viewBottom = viewTop + editor.clientHeight;
  if (top < viewTop + lineHeight * 0.5 || bottom > viewBottom - lineHeight * 0.5) {
    editor.scrollTop = Math.max(0, top - lineHeight * 1.5);
  }
}

function getRevealScrollTop(cursor) {
  const nextCursor = Math.max(0, Math.min(typeof cursor === "number" ? cursor : 0, editor.value.length));
  const computed = window.getComputedStyle(editor);
  const mirror = document.createElement("div");
  const marker = document.createElement("span");

  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.pointerEvents = "none";
  mirror.style.left = "-99999px";
  mirror.style.top = "0";
  mirror.style.zIndex = "-1";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.wordWrap = "break-word";
  mirror.style.overflowWrap = "break-word";
  mirror.style.boxSizing = computed.boxSizing;
  mirror.style.width = `${editor.clientWidth}px`;
  mirror.style.paddingTop = computed.paddingTop;
  mirror.style.paddingRight = computed.paddingRight;
  mirror.style.paddingBottom = computed.paddingBottom;
  mirror.style.paddingLeft = computed.paddingLeft;
  mirror.style.fontFamily = computed.fontFamily;
  mirror.style.fontSize = computed.fontSize;
  mirror.style.fontWeight = computed.fontWeight;
  mirror.style.fontStyle = computed.fontStyle;
  mirror.style.fontStretch = computed.fontStretch;
  mirror.style.lineHeight = computed.lineHeight;
  mirror.style.letterSpacing = computed.letterSpacing;
  mirror.style.textTransform = computed.textTransform;
  mirror.style.textIndent = computed.textIndent;
  mirror.style.tabSize = computed.tabSize;

  mirror.textContent = editor.value.slice(0, nextCursor);
  marker.textContent = "\u200b";
  mirror.appendChild(marker);
  document.body.appendChild(mirror);

  const markerTop = marker.offsetTop;
  const markerHeight = marker.offsetHeight || getEditorLineHeight();
  const paddingTop = Number.parseFloat(computed.paddingTop) || 0;
  const desiredRevealTop = paddingTop + (markerHeight * 1.2);
  document.body.removeChild(mirror);

  const revealScrollTop = Math.max(0, markerTop - desiredRevealTop);
  return Math.min(revealScrollTop, Math.max(0, editor.scrollHeight - editor.clientHeight));
}

function revealCursor(cursor, options = {}) {
  const nextCursor = Math.max(0, Math.min(typeof cursor === "number" ? cursor : 0, editor.value.length));
  const { focus = false } = options;

  if (focus) {
    editor.focus();
  }

  editor.setSelectionRange(nextCursor, nextCursor);
  const targetScrollTop = getRevealScrollTop(nextCursor);
  editor.scrollTop = targetScrollTop;
  requestAnimationFrame(() => {
    editor.scrollTop = targetScrollTop;
    syncRuledBackground();
  });
}

window.addEventListener("message", (event) => {
  const data = event && event.data;
  if (!data || data.channel !== "script-editor") {
    return;
  }

  if (data.type === "set-text") {
    const nextText = sanitizeEditorText(typeof data.text === "string" ? data.text : "");
    if (editor.value !== nextText) {
      editor.value = nextText;
    }
    syncRuledBackground();
    return;
  }

  if (data.type === "blur-editor") {
    editor.blur();
    return;
  }

  if (data.type === "set-selection") {
    const reveal = typeof data.reveal === "boolean" ? data.reveal : true;
    const focus = typeof data.focus === "boolean" ? data.focus : true;

    if (reveal) {
      revealCursor(data.cursor, { focus });
    } else {
      const cursor = Math.max(0, Math.min(typeof data.cursor === "number" ? data.cursor : 0, editor.value.length));
      if (focus) {
        editor.focus();
      }
      editor.setSelectionRange(cursor, cursor);
      requestAnimationFrame(() => {
        syncRuledBackground();
      });
    }
    return;
  }

  if (data.type === "highlight-line") {
    currentLine = typeof data.start === "number" && typeof data.end === "number"
      ? { start: data.start, end: data.end }
      : null;
    if (data.follow) {
      keepCurrentLineVisible();
    }
    drawCurrentLineHighlight();
    syncRuledBackground();
    return;
  }

  if (data.type === "set-settings") {
    applyEditorSettings(data.settings);
  }
});

editor.addEventListener("paste", (event) => {
  const clipboardData = event && (event.clipboardData || window.clipboardData);
  if (!clipboardData || typeof clipboardData.getData !== "function") {
    return;
  }

  event.preventDefault();
  insertSanitizedTextAtSelection(clipboardData.getData("text/plain"));
});

editor.addEventListener("input", () => {
  sanitizeEditorValue();
  postInputState();
  syncRuledBackground();
});

editor.addEventListener("keyup", () => {
  postSelection("keyboard");
});
editor.addEventListener("mouseup", postSelectionFromLeftClick);
editor.addEventListener("scroll", () => {
  syncRuledBackground();
  drawCurrentLineHighlight();
});
window.addEventListener("resize", drawCurrentLineHighlight);

window.addEventListener("DOMContentLoaded", () => {
  applyEditorSettings(currentSettings);
  postToPlugin({ type: "ready" });
  editor.focus();
  syncRuledBackground();
  postSelection("ready");
});
