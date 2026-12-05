"use strict";

const CONTROL_CHARACTERS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const DIRECTIONAL_MARKS_RE = /[\u202a-\u202e\u2066-\u2069]/g;
const INVISIBLE_FORMATTING_RE = /[\u200b-\u200d\u2060\ufeff]/g;
const NON_BREAKING_SPACES_RE = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
const SOFT_HYPHEN_RE = /\u00ad/g;
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
// A line like "#$#12" marks the start of page 12 in the script. It is not
// pasted; the lines below it belong to that page.
const PAGE_MARKER_PREFIX = "#$#";

function cleanChunk(text) {
  return normalizeEditorText(text).replace(/\s+/g, " ").trim();
}

function normalizeEditorText(text) {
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

function clampCursor(cursor, textLength) {
  const safeLength = Math.max(0, textLength || 0);
  return Math.max(0, Math.min(Number(cursor) || 0, safeLength));
}

function normalizePresetTrigger(trigger) {
  const cleaned = (trigger || "").trim();
  return cleaned ? cleaned.charAt(0) : "";
}

function normalizeIgnorePrefix(prefix) {
  const cleaned = String(prefix || "").trim();
  return cleaned || "##";
}

function normalizeHexColor(color) {
  const cleaned = String(color || "").trim();
  const match = cleaned.match(HEX_COLOR_RE);
  if (!match) {
    return "";
  }

  const digits = match[1];
  const expanded = digits.length === 3
    ? digits.split("").map((digit) => `${digit}${digit}`).join("")
    : digits;

  return `#${expanded.toUpperCase()}`;
}

function buildPresetMap(prefixPresets) {
  const presetMap = {};

  (prefixPresets || []).forEach((preset) => {
    if (preset && preset.trigger) {
      presetMap[preset.trigger] = preset;
    }
  });

  return presetMap;
}

function clonePresetState(preset) {
  if (!preset) {
    return null;
  }

  return {
    trigger: normalizePresetTrigger(preset.trigger),
    fontName: ((preset.fontName || "")).trim(),
    leadingPercent: preset.leadingPercent === null || preset.leadingPercent === undefined
      ? null
      : Number(preset.leadingPercent)
  };
}

function resolvePresetSwitch(rawLineText, presetMap) {
  if (!rawLineText || !presetMap) {
    return null;
  }

  const trigger = normalizePresetTrigger(rawLineText);
  if (!trigger) {
    return null;
  }

  const preset = presetMap[trigger] || null;
  if (!preset) {
    return null;
  }

  const trailing = rawLineText.slice(trigger.length).trim();
  if (!trailing.length) {
    return {
      preset,
      colorHex: ""
    };
  }

  const colorHex = normalizeHexColor(trailing);
  if (!colorHex) {
    return null;
  }

  return {
    preset,
    colorHex
  };
}

function parseEntries(rawText, prefixPresets = [], ignorePrefix = "##") {
  const sourceText = normalizeEditorText(
    typeof rawText === "string" ? rawText : String(rawText || "")
  );
  if (!sourceText.trim()) {
    return [];
  }

  const presetMap = buildPresetMap(prefixPresets);
  const normalizedIgnorePrefix = normalizeIgnorePrefix(ignorePrefix);
  const lines = sourceText.split("\n");
  const entries = [];
  let activePreset = null;
  let activeColorHex = "";
  let activePage = null;
  let cursor = 0;

  lines.forEach((line) => {
    const lineStart = cursor;
    const trimmed = line.trim();

    if (!trimmed) {
      cursor += line.length + 1;
      return;
    }

    if (trimmed.startsWith(PAGE_MARKER_PREFIX)) {
      activePage = trimmed.slice(PAGE_MARKER_PREFIX.length).trim() || null;
      cursor += line.length + 1;
      return;
    }

    if (normalizedIgnorePrefix && trimmed.startsWith(normalizedIgnorePrefix)) {
      cursor += line.length + 1;
      return;
    }

    const presetSwitch = resolvePresetSwitch(trimmed, presetMap);
    if (presetSwitch) {
      activePreset = clonePresetState(presetSwitch.preset);
      activeColorHex = presetSwitch.colorHex || "";
      cursor += line.length + 1;
      return;
    }

    const text = cleanChunk(line);
    const appliedPreset = clonePresetState(activePreset);
    if (text) {
      entries.push({
        number: entries.length + 1,
        label: text || `String ${entries.length + 1}`,
        text,
        start: lineStart,
        preset: appliedPreset,
        presetTrigger: appliedPreset ? appliedPreset.trigger : "",
        fontName: appliedPreset ? appliedPreset.fontName : "",
        leadingPercent: appliedPreset ? appliedPreset.leadingPercent : null,
        colorHex: activeColorHex || "",
        page: activePage
      });
    }

    cursor += line.length + 1;
  });

  return entries;
}

// Page of the entry at `index` and how many entries on that page are still
// to paste, counting that entry. Returns null when the entry has no page.
function getPageProgress(entries, index) {
  const entry = entries && entries[index];
  if (!entry || entry.page === null || entry.page === undefined) {
    return null;
  }
  let remaining = 0;
  for (let next = index; next < entries.length && entries[next].page === entry.page; next += 1) {
    remaining += 1;
  }
  const total = entries.filter((candidate) => candidate.page === entry.page).length;
  return { page: entry.page, remaining, total };
}

function getEntryIndexForCursor(entries, scriptText, cursorPosition) {
  if (!entries || !entries.length) {
    return 0;
  }

  const cursor = clampCursor(cursorPosition, (scriptText || "").length);
  let entryIndex = 0;

  for (let index = 0; index < entries.length; index += 1) {
    if (entries[index].start <= cursor) {
      entryIndex = index;
    } else {
      break;
    }
  }

  return entryIndex;
}

module.exports = {
  buildPresetMap,
  clampCursor,
  cleanChunk,
  getEntryIndexForCursor,
  getPageProgress,
  PAGE_MARKER_PREFIX,
  normalizeEditorText,
  normalizeHexColor,
  normalizeIgnorePrefix,
  normalizePresetTrigger,
  parseEntries,
  resolvePresetSwitch
};
