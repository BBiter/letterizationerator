"use strict";

const { normalizePresetTrigger } = require("./queue");

function createFontPresetUtils(options) {
  const {
    app,
    state,
    defaultFontName,
    defaultLineSpacingPercent
  } = options;

  function normalizeLeadingPercent(value, fallback = defaultLineSpacingPercent) {
    if (value === null || value === undefined || value === "") {
      return fallback;
    }

    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return fallback;
    }

    return Math.max(70, Math.min(200, Math.round(parsed)));
  }

  function sanitizePrefixPresets(presets, keepEmptyRows = false) {
    return (Array.isArray(presets) ? presets : [])
      .map((preset) => ({
        trigger: normalizePresetTrigger(preset && preset.trigger),
        fontName: ((preset && preset.fontName) || "").trim(),
        leadingPercent: normalizeLeadingPercent(preset && preset.leadingPercent, null)
      }))
      .filter((preset) => keepEmptyRows || (preset.trigger && preset.fontName));
  }

  function getFontOptions() {
    if (state.fontOptions) {
      return state.fontOptions;
    }

    const fontMap = new Map();

    try {
      for (let index = 0; index < app.fonts.length; index += 1) {
        const font = app.fonts[index];
        if (!font || !font.postScriptName) {
          continue;
        }

        const postScriptName = (font.postScriptName || "").trim();
        if (!postScriptName || fontMap.has(postScriptName)) {
          continue;
        }

        const family = (font.family || "").trim();
        const style = (font.style || "").trim();
        const name = (font.name || "").trim();
        const label = [family, style].filter(Boolean).join(" ").trim() || name || postScriptName;

        fontMap.set(postScriptName, {
          value: postScriptName,
          label
        });
      }
    } catch (error) {
      console.log("Could not read installed Photoshop fonts.", error);
    }

    state.fontOptions = [...fontMap.values()].sort((left, right) => left.label.localeCompare(right.label));
    return state.fontOptions;
  }

  function getFontOptionLabel(fontValue) {
    const requestedValue = (fontValue || "").trim();
    if (!requestedValue) {
      return "Choose font";
    }

    const options = state.fontOptions || getFontOptions();
    const matched = options.find((option) => option.value === requestedValue);
    return matched ? matched.label : requestedValue;
  }

  function getFontByPostScriptName(fontName) {
    try {
      return app.fonts.getByName(fontName);
    } catch (error) {
      return null;
    }
  }

  function registerFontLookup(map, key, postScriptName, matchedBy, priority) {
    const normalizedKey = (key || "").trim().toLowerCase();
    if (!normalizedKey) {
      return;
    }

    const existing = map.get(normalizedKey);
    if (!existing || priority < existing.priority) {
      map.set(normalizedKey, {
        postScriptName,
        matchedBy,
        priority
      });
    }
  }

  function normalizeFontLookup(value) {
    return (value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "");
  }

  function getFontIndex() {
    if (state.fontIndex) {
      return state.fontIndex;
    }

    const exact = new Map();
    const normalized = new Map();

    try {
      for (let index = 0; index < app.fonts.length; index += 1) {
        const font = app.fonts[index];
        if (!font || !font.postScriptName) {
          continue;
        }

        const style = (font.style || "").trim();
        const family = (font.family || "").trim();
        const name = (font.name || "").trim();
        const postScriptName = (font.postScriptName || "").trim();
        const familyStyle = [family, style].filter(Boolean).join(" ").trim();
        const regularBias = !style || /^regular$/i.test(style) ? 0 : 1;

        registerFontLookup(exact, postScriptName, postScriptName, "postScriptName", 0);
        registerFontLookup(exact, name, postScriptName, "name", 1);
        registerFontLookup(exact, familyStyle, postScriptName, "familyStyle", 2 + regularBias);
        registerFontLookup(exact, family, postScriptName, "family", 4 + regularBias);

        registerFontLookup(normalized, normalizeFontLookup(postScriptName), postScriptName, "postScriptName", 0);
        registerFontLookup(normalized, normalizeFontLookup(name), postScriptName, "name", 1);
        registerFontLookup(normalized, normalizeFontLookup(familyStyle), postScriptName, "familyStyle", 2 + regularBias);
        registerFontLookup(normalized, normalizeFontLookup(family), postScriptName, "family", 4 + regularBias);
      }
    } catch (error) {
      console.log("Could not build Photoshop font index.", error);
    }

    state.fontIndex = { exact, normalized };
    return state.fontIndex;
  }

  function resolveFontReference(requestedFontName) {
    const requested = (requestedFontName || "").trim();
    if (!requested) {
      return {
        requested: "",
        resolved: "",
        matched: false,
        matchedBy: "",
        applied: false
      };
    }

    const exactPostScriptFont = getFontByPostScriptName(requested);
    if (exactPostScriptFont) {
      return {
        requested,
        resolved: exactPostScriptFont.postScriptName,
        matched: true,
        matchedBy: "postScriptName",
        applied: false
      };
    }

    const fontIndex = getFontIndex();
    const exactKey = requested.toLowerCase();
    const normalizedKey = normalizeFontLookup(requested);
    const matchedFont = fontIndex.exact.get(exactKey) || fontIndex.normalized.get(normalizedKey);

    if (matchedFont) {
      return {
        requested,
        resolved: matchedFont.postScriptName,
        matched: true,
        matchedBy: matchedFont.matchedBy,
        applied: false
      };
    }

    return {
      requested,
      resolved: requested,
      matched: false,
      matchedBy: "",
      applied: false
    };
  }

  function buildFontStatusSuffix(fontResult) {
    if (!fontResult || !fontResult.requested) {
      return "";
    }

    if (!fontResult.applied) {
      return ` Font "${fontResult.requested}" was not found, so Photoshop kept its current/default font.`;
    }

    if (fontResult.matched && fontResult.resolved !== fontResult.requested) {
      return ` Using ${fontResult.resolved} for "${fontResult.requested}".`;
    }

    return "";
  }

  function getEntryFitHintKey(entry, settings) {
    const fontName = (entry && entry.preset && entry.preset.fontName) || settings.fontName || defaultFontName;
    const lineSpacingPercent = entry && entry.preset && entry.preset.leadingPercent !== null &&
      entry.preset.leadingPercent !== undefined
      ? entry.preset.leadingPercent
      : settings.lineSpacingPercent;
    return `${fontName}::${lineSpacingPercent}`;
  }

  return {
    buildFontStatusSuffix,
    getEntryFitHintKey,
    getFontByPostScriptName,
    getFontIndex,
    getFontOptionLabel,
    getFontOptions,
    normalizeFontLookup,
    normalizeLeadingPercent,
    registerFontLookup,
    resolveFontReference,
    sanitizePrefixPresets
  };
}

module.exports = {
  createFontPresetUtils
};
