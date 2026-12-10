const { entrypoints } = require("uxp");
const { app, action, core, constants, imaging } = require("photoshop");
let uxpClipboard = null;
try {
  uxpClipboard = require("uxp").clipboard || null;
} catch (error) {
  uxpClipboard = null;
}
const {
  clampCursor,
  getAdjacentPageStart,
  getEntryIndexForCursor,
  getPageProgress,
  normalizeEditorText,
  normalizeHexColor,
  normalizeIgnorePrefix,
  normalizePresetTrigger,
  parseEntries
} = require("./queue");
const { createFontPresetUtils } = require("./font-presets");
const { createTextFitUtils } = require("./text-fit");
const {
  buildEllipseProfile,
  buildMaskProfiles,
  measureTextUnits,
  solveBubbleLayout
} = require("./bubble-layout");
const { createHyphenator } = require("./hyphenate");
const {
  flagsToRuns,
  mapFlagsToLayout,
  normalizeWithFlags,
  parseEmphasis
} = require("./emphasis");

const DEFAULT_FONT_NAME = "CCWildWordsLower-Regular";
const DEFAULT_LINE_SPACING_PERCENT = 115;
const DEFAULT_TEXT_COLOR_HEX = "#000000";
const MIN_TEXT_BOUNDS_SIZE = 12;
const TINY_BUBBLE_BOUNDS_THRESHOLD = 48;
const MAX_WRAP_CANDIDATES = 5;
const PLUGIN_DISPLAY_VERSION = "3.40";
const SCRIPT_EDITOR_SETTINGS_STORAGE_KEY = "comicBubbleLetterer.scriptEditorSettings";
const PREFIX_PRESET_SETS_STORAGE_KEY = "comicBubbleLetterer.prefixPresetSets";
const ACTIVE_PREFIX_PRESET_SET_STORAGE_KEY = "comicBubbleLetterer.activePrefixPresetSetId";
const SHAPE_FIT_STORAGE_KEY = "comicBubbleLetterer.shapeFitEnabled";
const HYPHENATE_STORAGE_KEY = "comicBubbleLetterer.hyphenateEnabled";
const FIT_SLIDERS_STORAGE_KEY = "comicBubbleLetterer.fitSliders";
const ACTIVE_TAB_STORAGE_KEY = "comicBubbleLetterer.activeTab";
const PANEL_TABS = ["letter", "fit", "fonts"];
const QUEUE_UPCOMING_COUNT = 3;
const EVEN_SIZES_STORAGE_KEY = "comicBubbleLetterer.evenSizesOptIn";
const ONE_STEP_UNDO_STORAGE_KEY = "comicBubbleLetterer.oneStepUndoEnabled";
// Run Sequence evens out sizes per font only when at least this many
// bubbles share the font.
const EVEN_SIZES_MIN_BUBBLES = 3;
const DEFAULT_PADDING_PX = 18;
const FIT_SLIDER_DEFAULTS = Object.freeze({
  padding: DEFAULT_PADDING_PX,
  sizeScale: 100,
  leading: DEFAULT_LINE_SPACING_PERCENT,
  skew: 0
});
// Slider ranges. Skew is a percent of each bubble's own height (+ up).
const FIT_SLIDER_RANGES = Object.freeze({
  padding: { min: 0, max: 60, step: 1 },
  sizeScale: { min: 50, max: 100, step: 1 },
  leading: { min: 70, max: 200, step: 1 },
  skew: { min: -25, max: 25, step: 1 }
});
const SHAPE_FIT_MAX_ITERATIONS = 4;
const SHAPE_MASK_MAX_SIDE = 240;
const DEFAULT_IGNORE_PREFIX = "##";
const DEFAULT_PREFIX_PRESET_SET_NAME = "Set 1";
const SEQUENCE_STEP_DELAY_MS = 24;
const SEQUENCE_TEXT_ENGINE_COOLDOWN_EVERY = 12;
const SEQUENCE_TEXT_ENGINE_COOLDOWN_MS = 180;
const TEXT_ENGINE_RECOVERY_RETRY_DELAY_MS = 950;
const TEXT_ENGINE_CLEAR_DELAY_MS = 36;
const TEXT_ENGINE_PREFLIGHT_DELAY_MS = 24;
const TEXT_ENGINE_WARMUP_DELAY_MS = 48;
const TEXT_ENGINE_WARMUP_RETRY_DELAY_MS = 72;
const DOM_TEXT_LAYER_RESOLVE_ATTEMPTS = 12;
const DOM_TEXT_LAYER_RESOLVE_DELAY_MS = 24;
const PRIMARY_TEXT_PLACEMENT_TOOL_ID = "typeCreateOrEditTool";
const SAFE_TEXT_PLACEMENT_TOOL_IDS = [PRIMARY_TEXT_PLACEMENT_TOOL_ID, "moveTool"];
const DISRUPTIVE_TEXT_PLACEMENT_TOOL_IDS = new Set([
  "marqueeRectTool",
  "ellipticalMarqueeTool",
  "singleRowMarqueeTool",
  "singleColumnMarqueeTool",
  "lassoTool",
  "polySelTool",
  "magneticLassoTool",
  "magicWandTool",
  "quickSelectTool",
  "objectSelectionTool",
  "cropTool",
  "sliceTool"
]);
const PARAGRAPH_HINT_CLOSE_ENOUGH_OVERFLOW = 42;
const DEFAULT_SCRIPT_EDITOR_SETTINGS = Object.freeze({
  theme: "paper",
  fontFamily: "\"Courier New\", Courier, monospace",
  fontSize: 16,
  autoScrollQueue: true
});
const DEFAULT_PREFIX_PRESETS = [
  { trigger: "$", fontName: "CCComicrazy-Regular", leadingPercent: null },
  { trigger: "%", fontName: "CCYadaYadaYada-Italic", leadingPercent: null },
  { trigger: "&", fontName: DEFAULT_FONT_NAME, leadingPercent: null }
];
let lastTextStabilizeReport = "";
let lastTextPrimeReport = "";
let lastTextCreationTrace = [];

const state = {
  entries: [],
  currentEntryIndex: 0,
  lockedQueueIndex: null,
  isBusy: false,
  lastStatusMessage: "",
  lastStatusIsError: false,
  copyStatusFlashTimer: null,
  prefixPresets: [],
  prefixPresetsInitialized: false,
  prefixPresetSets: [],
  prefixPresetSetsInitialized: false,
  activePrefixPresetSetId: "",
  prefixPresetSetDirty: false,
  prefixPresetSetRenameOpen: false,
  deletePresetSetConfirmOpen: false,
  activePrefixPresetIndex: 0,
  quickMarkPollTimer: null,
  quickMarkPollBusy: false,
  autoMarkEnabled: false,
  autoMarkLastSeenSignature: "",
  autoMarkLastProcessedSignature: "",
  autoMarkAwaitingClear: false,
  defaultFontName: DEFAULT_FONT_NAME,
  ignorePrefix: DEFAULT_IGNORE_PREFIX,
  markedSelections: [],
  draggedMarkIndex: -1,
  dragHandlersBound: false,
  markedPreviewLocked: false,
  hoveredMarkIndex: -1,
  desiredHoverPreviewIndex: -1,
  selectionPreviewSignature: "",
  hoverPreviewRunning: false,
  hoverPreview: {
    activeIndex: -1,
    documentKey: "",
    previewChannelName: ""
  },
  elements: null,
  fontIndex: null,
  fontOptions: null,
  fontPickerTarget: null,
  fontPickerLoading: false,
  scriptFontFamilyOptions: null,
  scriptText: "",
  scriptCursor: 0,
  scriptQueueLocked: false,
  scriptEditorSettings: { ...DEFAULT_SCRIPT_EDITOR_SETTINGS },
  scriptEditorSettingsInitialized: false,
  scriptEditorReady: false,
  scriptMessageBound: false,
  scriptSettingsOpen: false
};

const fontPresetUtils = createFontPresetUtils({
  app,
  state,
  defaultFontName: DEFAULT_FONT_NAME,
  defaultLineSpacingPercent: DEFAULT_LINE_SPACING_PERCENT
});
const textFitUtils = createTextFitUtils();

const {
  buildFontStatusSuffix,
  getEntryFitHintKey,
  getFontByPostScriptName,
  getFontOptionLabel,
  getFontOptions,
  normalizeFontLookup,
  normalizeLeadingPercent,
  resolveFontReference,
  sanitizePrefixPresets
} = fontPresetUtils;

const {
  cloneBounds,
  fitsInside,
  getParagraphCandidateWidths,
  getParagraphFitBounds,
  getParagraphOuterBounds,
  getParagraphSafeTextBounds,
  getParagraphTextBoxHeight,
  getParagraphTextBoxWidth,
  getSafeTextBounds,
  getSearchMaxSize,
  measureFitQuality,
  measureOverflow,
  pixelsToPoints
} = textFitUtils;

function waitForMs(delayMs) {
  const delay = Math.max(0, Number(delayMs) || 0);
  if (!delay) {
    return Promise.resolve();
  }

  return new Promise((resolve) => setTimeout(resolve, delay));
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getRenderableErrorText(error, context = "") {
  const summary = error && error.message ? error.message : String(error || "Unknown error");
  const stack = error && error.stack ? String(error.stack) : "";
  return [context, summary, stack]
    .filter(Boolean)
    .join("\n\n");
}

function renderFatalPanelError(rootNode, title, error, context = "") {
  if (!rootNode) {
    return;
  }

  rootNode.innerHTML = `
    <div class="panel">
      <section class="toolbar">
        <div class="toolbar-title">${escapeHtml(title)} ${PLUGIN_DISPLAY_VERSION}</div>
      </section>
      <section class="settings-card">
        <div class="settings-title">Panel Error</div>
        <div class="settings-divider"></div>
        <p class="hint" style="margin-top:0;color:#ffb0b0;">The panel hit a render error before the UI finished loading.</p>
        <pre style="margin:0;padding:10px;background:#1f1f1f;border:1px solid #5a3c3c;border-radius:4px;color:#ffd3d3;white-space:pre-wrap;word-break:break-word;font-size:11px;line-height:1.35;">${escapeHtml(getRenderableErrorText(error, context))}</pre>
      </section>
    </div>
  `;
}

function safeRenderPanel(rootNode) {
  try {
    renderPanel(rootNode);
  } catch (error) {
    console.log("Letterizationerator panel render failed.", error);
    renderFatalPanelError(rootNode, "Letterizationerator", error, "renderPanel() failed");
  }
}

function buildSelectOptions(options, selectedValue) {
  return options.map((option) => {
    const value = option && option.value !== undefined ? String(option.value) : "";
    const label = option && option.label !== undefined ? String(option.label) : value;
    const selected = value === String(selectedValue) ? " selected" : "";
    return `<option value="${escapeHtml(value)}"${selected}>${escapeHtml(label)}</option>`;
  }).join("");
}

function cloneDefaultPrefixPresets() {
  return DEFAULT_PREFIX_PRESETS.map((preset) => ({
    trigger: preset.trigger,
    fontName: preset.fontName,
    leadingPercent: preset.leadingPercent
  }));
}

function createPrefixPresetSetId() {
  return `prefix-set-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function getDefaultPrefixPresetSetName(index = 1) {
  const parsedIndex = Number(index);
  const safeIndex = Number.isFinite(parsedIndex) ? Math.max(1, Math.round(parsedIndex)) : 1;
  return `Set ${safeIndex}`;
}

function sanitizePrefixPresetSetName(name, fallbackName = DEFAULT_PREFIX_PRESET_SET_NAME) {
  const normalizedName = typeof name === "string" ? name.trim() : "";
  return normalizedName || fallbackName;
}

function activePresetSetNameOrDefault(presetSet) {
  return sanitizePrefixPresetSetName(presetSet && presetSet.name, DEFAULT_PREFIX_PRESET_SET_NAME);
}

function sanitizePrefixPresetSetRecord(record, fallbackName = DEFAULT_PREFIX_PRESET_SET_NAME) {
  const hasPresetArray = Array.isArray(record && record.presets);
  return {
    id: typeof (record && record.id) === "string" && record.id.trim()
      ? record.id.trim()
      : createPrefixPresetSetId(),
    name: sanitizePrefixPresetSetName(record && record.name, fallbackName),
    presets: sanitizePrefixPresets(
      hasPresetArray ? record.presets : cloneDefaultPrefixPresets(),
      true
    )
  };
}

function quoteCssFontFamily(value) {
  const normalized = String(value || "").trim();
  if (!normalized) {
    return "";
  }

  return `"${normalized.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`;
}

function getScriptFontFamilyOptions(selectedValue) {
  const baseOptions = [
    { value: "\"Courier New\", Courier, monospace", label: "Courier New" },
    { value: "\"Segoe UI\", Tahoma, sans-serif", label: "Segoe UI" },
    { value: "Georgia, serif", label: "Georgia" },
    { value: "\"Trebuchet MS\", sans-serif", label: "Trebuchet MS" },
    { value: "Arial, Helvetica, sans-serif", label: "Arial" },
    { value: "Verdana, Geneva, sans-serif", label: "Verdana" },
    { value: "Consolas, \"Courier New\", monospace", label: "Consolas" },
    { value: "\"Times New Roman\", Times, serif", label: "Times New Roman" },
    { value: "\"Comic Sans MS\", cursive, sans-serif", label: "Comic Sans MS" }
  ];
  const optionMap = new Map();

  baseOptions.forEach((option) => {
    optionMap.set(option.label.toLowerCase(), option);
  });

  if (!state.scriptFontFamilyOptions) {
    const installedOptions = [];

    try {
      const seenLabels = new Set();
      for (let index = 0; index < app.fonts.length; index += 1) {
        const font = app.fonts[index];
        const family = ((font && font.family) || (font && font.name) || "").trim();
        if (!family) {
          continue;
        }

        const key = family.toLowerCase();
        if (seenLabels.has(key) || optionMap.has(key)) {
          continue;
        }

        seenLabels.add(key);
        installedOptions.push({
          value: quoteCssFontFamily(family),
          label: family
        });
      }
    } catch (error) {
      // Ignore font enumeration failures in older Photoshop builds.
    }

    installedOptions.sort((left, right) => left.label.localeCompare(right.label));
    state.scriptFontFamilyOptions = [...baseOptions, ...installedOptions];
  }

  const availableOptions = state.scriptFontFamilyOptions.slice();

  const nextSelectedValue = String(selectedValue || "").trim();
  if (nextSelectedValue && !availableOptions.some((option) => option.value === nextSelectedValue)) {
    return [{ value: nextSelectedValue, label: nextSelectedValue }, ...availableOptions];
  }

  return availableOptions;
}

function renderPanel(rootNode) {
  rootNode.innerHTML = "";
  ensurePrefixPresetsInitialized();
  ensureScriptEditorSettingsInitialized();
  state.defaultFontName = state.defaultFontName || DEFAULT_FONT_NAME;
  state.scriptEditorSettings = sanitizeScriptEditorSettings(state.scriptEditorSettings);
  const prefixPresetSets = getPrefixPresetSets();
  const activePrefixPresetSet = getActivePrefixPresetSet();
  const prefixPresetSetOptionsHtml = buildSelectOptions(
    prefixPresetSets.length
      ? prefixPresetSets.map((presetSet) => ({
        value: presetSet.id,
        label: presetSet.name
      }))
      : [{ value: "", label: "No saved sets" }],
    activePrefixPresetSet ? activePrefixPresetSet.id : ""
  );

  const scriptThemeOptionsHtml = buildSelectOptions([
    { value: "paper", label: "Paper" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
    { value: "useless", label: "Useless" }
  ], state.scriptEditorSettings.theme);
  const scriptFontSizeOptionsHtml = buildSelectOptions(
    Array.from({ length: 25 }, (_, index) => {
      const value = 12 + index;
      return { value: String(value), label: `${value}px` };
    }),
    String(state.scriptEditorSettings.fontSize)
  );
  const scriptFontFamilyOptionsHtml = buildSelectOptions(
    getScriptFontFamilyOptions(state.scriptEditorSettings.fontFamily),
    state.scriptEditorSettings.fontFamily
  );
  const ignorePrefixValue = getIgnorePrefix();

  const panel = document.createElement("div");
  panel.className = "panel";
  panel.innerHTML = `
    <section class="toolbar">
      <div class="toolbar-row">
        <div class="toolbar-title">Letterizationerator <span class="toolbar-version">${PLUGIN_DISPLAY_VERSION}</span></div>
        <button id="runtimeResetButton" class="mini-button toolbar-reset-button" type="button" title="Clear temporary locks without changing script or font settings">Reset</button>
      </div>
      <div class="tab-bar" role="tablist">
        <button id="tabLetterButton" class="tab-button" type="button" role="tab" data-tab="letter">Letter</button>
        <button id="tabFitButton" class="tab-button" type="button" role="tab" data-tab="fit">Fit</button>
        <button id="tabFontsButton" class="tab-button" type="button" role="tab" data-tab="fonts">Fonts</button>
      </div>
    </section>

    <div id="tabPaneLetter" class="tab-pane" data-pane="letter">
      <section class="card queue-card">
        <div class="card-header">
          <span class="card-title">Next string <span id="queueCount" class="card-title-count">0 remaining</span></span>
          <span id="queuePageBadge" class="page-badge is-hidden">Page -</span>
        </div>
        <div id="queuePreviewText" class="queue-current">Paste a script to start.</div>
        <div id="queueMeta" class="preview-meta queue-meta">Line -, waiting for script text</div>
        <div id="queueUpcoming" class="queue-upcoming"></div>
      </section>

      <div class="paste-row">
        <div id="prevPageButton" class="page-jump-button" role="button" tabindex="0" title="First line of the previous page" aria-label="Previous page"><span>&lt;</span><span>&lt;</span></div>
        <button id="prevButton" class="mini-button nav-arrow-button" type="button" title="Previous string" aria-label="Previous string">&lt;</button>
        <button id="pasteButtonLarge" class="action action-primary paste-button" type="button">Paste</button>
        <button id="nextButton" class="mini-button nav-arrow-button" type="button" title="Next string" aria-label="Next string">&gt;</button>
        <div id="nextPageButton" class="page-jump-button" role="button" tabindex="0" title="First line of the next page" aria-label="Next page"><span>&gt;</span><span>&gt;</span></div>
      </div>

      <section class="card sequence-card">
        <div class="card-header">
          <span class="card-title">Sequence</span>
          <span id="selectionCount" class="card-header-note">0 marked</span>
        </div>
        <div id="selectionPreview" class="preview-box sequence-preview">No marked bubbles yet.</div>
        <div id="selectionMeta" class="preview-meta">Select a bubble and click Mark.</div>
        <div class="sequence-button-row">
          <button id="markSelectionButton" class="sequence-button sequence-button-secondary" type="button">Mark</button>
          <button id="autoMarkToggleButton" class="sequence-button sequence-button-secondary" type="button">Auto</button>
          <button id="clearSequenceButton" class="sequence-button sequence-button-secondary" type="button">Clear</button>
        </div>
        <button id="runSequenceButton" class="sequence-button sequence-button-primary run-sequence-button" type="button">Run sequence</button>
      </section>

      <section id="scriptStageSection" class="card script-stage">
        <div class="card-header">
          <span class="card-title">Script</span>
          <div class="script-stage-header-actions">
            <button id="scriptLockButton" class="mini-button script-lock-button" type="button">Lock</button>
            <button id="scriptJumpButton" class="mini-button script-jump-button" type="button" title="Scroll the script to the current line">Jump</button>
            <button id="scriptSettingsButton" class="mini-button script-settings-button" type="button">Settings</button>
          </div>
        </div>
        <div id="scriptSettingsPopup" class="script-settings-popup is-hidden">
          <div class="script-settings-popup-header">
            <div class="settings-subtitle script-settings-popup-title">Script Box Settings</div>
            <button id="scriptSettingsCloseButton" class="mini-button script-settings-close" type="button">Close</button>
          </div>
          <p class="hint script-settings-popup-hint">Adjust the script box font, text size, and theme.</p>
          <div class="script-settings-controls">
            <div class="script-settings-control">
              <label for="scriptThemeSelect">Theme</label>
              <select id="scriptThemeSelect">${scriptThemeOptionsHtml}</select>
            </div>
            <div class="script-settings-control">
              <label for="scriptFontSizeInput">Text Size</label>
              <select id="scriptFontSizeInput">${scriptFontSizeOptionsHtml}</select>
            </div>
            <div class="script-settings-control">
              <label for="scriptFontFamilyInput">Font</label>
              <select id="scriptFontFamilyInput">${scriptFontFamilyOptionsHtml}</select>
            </div>
            <div class="script-settings-control script-settings-control-toggle">
              <label for="scriptAutoScrollInput" class="script-settings-toggle">
                <input id="scriptAutoScrollInput" type="checkbox"${state.scriptEditorSettings.autoScrollQueue ? " checked" : ""} />
                <span class="script-settings-toggle-copy">Auto-Scroll Queue</span>
              </label>
              <div class="script-settings-toggle-hint">Follow the active queued string as you paste, navigate, or run the sequence.</div>
            </div>
          </div>
          <div class="script-settings-actions">
            <button id="scriptSettingsResetButton" class="mini-button script-settings-reset" type="button">Reset</button>
          </div>
        </div>
        <webview
          id="scriptInput"
          class="script-input script-webview"
          width="100%"
          height="360px"
          src="plugin:/script-editor.html"
        ></webview>
      </section>

      <div class="status-card">
        <textarea
          id="status"
          class="status"
          readonly
          spellcheck="false"
          aria-label="Plugin status and error messages"
        >Paste a script, select a bubble, and press Paste.</textarea>
        <div class="status-actions">
          <button id="copyStatusButton" class="mini-button status-copy-button" type="button">Copy Status</button>
          <button id="showStatusButton" class="mini-button status-copy-button" type="button">Show Status</button>
        </div>
        <div id="statusCopyPanel" class="status-copy-panel is-hidden">
          <div class="status-copy-panel-header">
            <span>Status Text</span>
            <button id="closeStatusPanelButton" class="mini-button status-copy-button" type="button">Close</button>
          </div>
          <p class="hint status-copy-hint">If direct copy fails, click Select All inside this box and press Ctrl+C.</p>
          <textarea id="statusCopyText" class="status-copy-text" spellcheck="false"></textarea>
          <button id="selectStatusTextButton" class="mini-button status-select-button" type="button">Select All</button>
        </div>
      </div>
    </div>

    <div id="tabPaneFit" class="tab-pane is-hidden" data-pane="fit">
      <section class="card">
        ${renderFitSlidersHtml(loadFitSliderValues())}
      </section>

      <section class="card toggle-list">
        <label class="toggle-row" for="shapeFitInput">
          <input id="shapeFitInput" type="checkbox"${loadShapeFitEnabled() ? " checked" : ""} />
          <span class="toggle-copy"><span class="toggle-title">Shape Fit</span><span class="toggle-help">Line breaks and size follow the bubble outline</span></span>
        </label>
        <label class="toggle-row" for="hyphenateInput">
          <input id="hyphenateInput" type="checkbox"${loadHyphenateEnabled() ? " checked" : ""} />
          <span class="toggle-copy"><span class="toggle-title">Hyphenate</span><span class="toggle-help">Break long words and names when it helps</span></span>
        </label>
        <label class="toggle-row" for="evenSizesInput">
          <input id="evenSizesInput" type="checkbox"${loadEvenSizesEnabled() ? " checked" : ""} />
          <span class="toggle-copy"><span class="toggle-title">Even sizes</span><span class="toggle-help">Run sequence caps each font at its median size</span></span>
        </label>
        <label class="toggle-row" for="oneStepUndoInput">
          <input id="oneStepUndoInput" type="checkbox"${loadOneStepUndoEnabled() ? " checked" : ""} />
          <span class="toggle-copy"><span class="toggle-title">One-step undo</span><span class="toggle-help">Each paste is a single History step</span></span>
        </label>
      </section>

      <section class="card">
        <div class="card-header">
          <span class="card-title">Size limits</span>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="minFontSizeInput">Min size</label>
            <input id="minFontSizeInput" type="number" value="12" min="6" max="200" />
          </div>
          <div class="field">
            <label for="maxFontSizeInput">Max size</label>
            <input id="maxFontSizeInput" type="number" value="42" min="6" max="400" />
          </div>
        </div>
      </section>

      <p class="hint">Changes apply to the next paste.</p>
    </div>

    <div id="tabPaneFonts" class="tab-pane is-hidden" data-pane="fonts">
      <section class="card font-sets-card">
        <div class="card-header">
          <span class="card-title">Font set</span>
        </div>
        <div class="font-sets-body">
          <div class="font-set-row">
            <select id="prefixPresetSetSelect" class="font-set-select" aria-label="Active font set"${prefixPresetSets.length ? "" : " disabled"}>${prefixPresetSetOptionsHtml}</select>
            <button id="saveCurrentPresetSetButton" class="mini-button font-set-save-button" type="button"${activePrefixPresetSet && state.prefixPresetSetDirty ? "" : " disabled"}>Save</button>
            <button id="fontSetMenuButton" class="mini-button font-set-menu-button" type="button" aria-label="More font set actions" title="New, rename, clear or delete">&#8230;</button>
          </div>
          <div class="font-sets-rename-row">
            <button id="activePresetSetNameButton" class="font-set-name-button" type="button"${activePrefixPresetSet ? "" : " disabled"}>
              ${escapeHtml(activePrefixPresetSet ? activePresetSetNameOrDefault(activePrefixPresetSet) : "No active set")}
            </button>
            <input
              id="activePresetSetNameInput"
              class="font-set-name-input is-hidden"
              aria-label="Font set name"
              value="${escapeHtml(activePrefixPresetSet ? activePresetSetNameOrDefault(activePrefixPresetSet) : "")}"
              placeholder="${escapeHtml(DEFAULT_PREFIX_PRESET_SET_NAME)}"
            />
          </div>
          <div id="fontSetMenu" class="font-set-menu is-hidden">
            <button id="newPresetSetButton" class="mini-button font-set-menu-item" type="button">New set</button>
            <button id="renamePresetSetButton" class="mini-button font-set-menu-item" type="button">Rename</button>
            <button id="removeCurrentPresetSetButton" class="mini-button font-set-menu-item" type="button">Clear rows</button>
            <div class="delete-preset-set-slot">
              <button id="deletePresetSetButton" class="mini-button font-set-menu-item" type="button"${prefixPresetSets.length ? "" : " disabled"}>Delete set</button>
              <div id="deletePresetSetConfirmOverlay" class="confirm-overlay is-hidden">
                <div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="deletePresetSetConfirmTitle">
                  <div id="deletePresetSetConfirmTitle" class="confirm-title">Are you sure?</div>
                  <p id="deletePresetSetConfirmMessage" class="confirm-message">Remove set "Set Name"?</p>
                  <div class="confirm-actions">
                    <button id="deletePresetSetConfirmYesButton" class="mini-button confirm-button confirm-button-primary" type="button">Yes</button>
                    <button id="deletePresetSetConfirmNoButton" class="mini-button confirm-button confirm-button-secondary" type="button">No</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <span class="card-title">Default font</span>
        </div>
        <button id="fontNameButton" class="font-picker-button" type="button">${DEFAULT_FONT_NAME}</button>
        <p class="hint card-hint">Used for lines without a prefix.</p>
      </section>

      <section class="card preset-settings">
        <div class="card-header">
          <span class="card-title">Prefix font map</span>
          <button id="addPresetButton" class="mini-button preset-add-button" type="button" title="Add a prefix row to this font set">Add to set</button>
        </div>
        <div id="presetRowsHost" class="preset-rows-host"></div>
        <div id="inlineFontPickerPanel" class="font-picker-panel is-hidden">
          <div class="font-picker-header">
            <div id="inlineFontPickerTitle" class="font-picker-title">Choose Font</div>
            <button id="inlineFontPickerCloseButton" class="mini-button font-picker-close" type="button">Close</button>
          </div>
          <input id="inlineFontPickerSearchInput" class="font-picker-search" type="text" placeholder="Search fonts" />
          <div id="inlineFontPickerStatus" class="preview-meta font-picker-status">Choose a font for this preset.</div>
          <div id="inlineFontPickerList" class="font-picker-list"></div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <span class="card-title">Script syntax</span>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="ignorePrefixInput">Ignore lines starting</label>
            <input id="ignorePrefixInput" class="script-ignore-input" value="${escapeHtml(ignorePrefixValue)}" placeholder="${DEFAULT_IGNORE_PREFIX}" />
          </div>
          <div class="field">
            <label for="layerNameInput">Layer name prefix</label>
            <input id="layerNameInput" value="Balloon" />
          </div>
        </div>
        <p id="scriptIgnoreHint" class="hint card-hint"></p>
      </section>
    </div>
  `;

  rootNode.appendChild(panel);
  try {
    state.elements = {
      panelRoot: panel,
      tabButtons: Array.from(panel.querySelectorAll(".tab-button")),
      tabPanes: Array.from(panel.querySelectorAll(".tab-pane")),
      queuePreviewText: panel.querySelector("#queuePreviewText"),
      queuePageBadge: panel.querySelector("#queuePageBadge"),
      queueUpcoming: panel.querySelector("#queueUpcoming"),
      pasteButtonLarge: panel.querySelector("#pasteButtonLarge"),
      runtimeResetButton: panel.querySelector("#runtimeResetButton"),
      markSelectionButton: panel.querySelector("#markSelectionButton"),
      runSequenceButton: panel.querySelector("#runSequenceButton"),
      clearSequenceButton: panel.querySelector("#clearSequenceButton"),
      prevButton: panel.querySelector("#prevButton"),
      prevPageButton: panel.querySelector("#prevPageButton"),
      nextPageButton: panel.querySelector("#nextPageButton"),
      nextButton: panel.querySelector("#nextButton"),
      scriptStage: panel.querySelector("#scriptStageSection"),
      scriptWebview: panel.querySelector("#scriptInput"),
      scriptLockButton: panel.querySelector("#scriptLockButton"),
      scriptJumpButton: panel.querySelector("#scriptJumpButton"),
      scriptSettingsButton: panel.querySelector("#scriptSettingsButton"),
      scriptSettingsPopup: panel.querySelector("#scriptSettingsPopup"),
      scriptSettingsCloseButton: panel.querySelector("#scriptSettingsCloseButton"),
      scriptSettingsResetButton: panel.querySelector("#scriptSettingsResetButton"),
      scriptThemeSelect: panel.querySelector("#scriptThemeSelect"),
      scriptFontSizeInput: panel.querySelector("#scriptFontSizeInput"),
      scriptFontFamilyInput: panel.querySelector("#scriptFontFamilyInput"),
      scriptAutoScrollInput: panel.querySelector("#scriptAutoScrollInput"),
      scriptIgnoreHint: panel.querySelector("#scriptIgnoreHint"),
      fontNameButton: panel.querySelector("#fontNameButton"),
      layerNameInput: panel.querySelector("#layerNameInput"),
      minFontSizeInput: panel.querySelector("#minFontSizeInput"),
      maxFontSizeInput: panel.querySelector("#maxFontSizeInput"),
      paddingInput: panel.querySelector("#paddingInput"),
      ignorePrefixInput: panel.querySelector("#ignorePrefixInput"),
      lineSpacingInput: panel.querySelector("#lineSpacingInput"),
      sizeScaleInput: panel.querySelector("#sizeScaleInput"),
      centerSkewInput: panel.querySelector("#centerSkewInput"),
      paddingValue: panel.querySelector("#paddingValue"),
      sizeScaleValue: panel.querySelector("#sizeScaleValue"),
      lineSpacingValue: panel.querySelector("#lineSpacingValue"),
      centerSkewValue: panel.querySelector("#centerSkewValue"),
      fitSlidersResetButton: panel.querySelector("#fitSlidersResetButton"),
      shapeFitInput: panel.querySelector("#shapeFitInput"),
      hyphenateInput: panel.querySelector("#hyphenateInput"),
      evenSizesInput: panel.querySelector("#evenSizesInput"),
      oneStepUndoInput: panel.querySelector("#oneStepUndoInput"),
      prefixPresetSetSelect: panel.querySelector("#prefixPresetSetSelect"),
      activePresetSetNameButton: panel.querySelector("#activePresetSetNameButton"),
      activePresetSetNameInput: panel.querySelector("#activePresetSetNameInput"),
      saveCurrentPresetSetButton: panel.querySelector("#saveCurrentPresetSetButton"),
      newPresetSetButton: panel.querySelector("#newPresetSetButton"),
      renamePresetSetButton: panel.querySelector("#renamePresetSetButton"),
      fontSetMenuButton: panel.querySelector("#fontSetMenuButton"),
      fontSetMenu: panel.querySelector("#fontSetMenu"),
      removeCurrentPresetSetButton: panel.querySelector("#removeCurrentPresetSetButton"),
      deletePresetSetButton: panel.querySelector("#deletePresetSetButton"),
      deletePresetSetConfirmOverlay: panel.querySelector("#deletePresetSetConfirmOverlay"),
      deletePresetSetConfirmMessage: panel.querySelector("#deletePresetSetConfirmMessage"),
      deletePresetSetConfirmNoButton: panel.querySelector("#deletePresetSetConfirmNoButton"),
      deletePresetSetConfirmYesButton: panel.querySelector("#deletePresetSetConfirmYesButton"),
      presetRowsHost: panel.querySelector("#presetRowsHost"),
      addPresetButton: panel.querySelector("#addPresetButton"),
      inlineFontPickerPanel: panel.querySelector("#inlineFontPickerPanel"),
      inlineFontPickerTitle: panel.querySelector("#inlineFontPickerTitle"),
      inlineFontPickerSearchInput: panel.querySelector("#inlineFontPickerSearchInput"),
      inlineFontPickerStatus: panel.querySelector("#inlineFontPickerStatus"),
      inlineFontPickerList: panel.querySelector("#inlineFontPickerList"),
      inlineFontPickerCloseButton: panel.querySelector("#inlineFontPickerCloseButton"),
      queueMeta: panel.querySelector("#queueMeta"),
      queueCount: panel.querySelector("#queueCount"),
      selectionMeta: panel.querySelector("#selectionMeta"),
      selectionCount: panel.querySelector("#selectionCount"),
      selectionPreview: panel.querySelector("#selectionPreview"),
      autoMarkToggleButton: panel.querySelector("#autoMarkToggleButton"),
      copyStatusButton: panel.querySelector("#copyStatusButton"),
      showStatusButton: panel.querySelector("#showStatusButton"),
      statusCopyPanel: panel.querySelector("#statusCopyPanel"),
      statusCopyText: panel.querySelector("#statusCopyText"),
      selectStatusTextButton: panel.querySelector("#selectStatusTextButton"),
      closeStatusPanelButton: panel.querySelector("#closeStatusPanelButton"),
      status: panel.querySelector("#status")
    };

    const presetRowsMount = document.createElement("div");
    presetRowsMount.id = "presetRows";
    presetRowsMount.className = "preset-editor-mount";
    state.elements.presetRowsHost.innerHTML = "";
    state.elements.presetRowsHost.appendChild(presetRowsMount);
    state.elements.presetRows = presetRowsMount;

    state.scriptEditorReady = false;
    state.selectionPreviewSignature = "";
    syncDefaultFontButton();
    wireEvents();
    refreshPrefixPresetSetUI();
    renderPrefixPresetRows();
    refreshIgnorePrefixUI();
    refreshScriptSettingsUI();
    bindScriptEditorBridge();
    syncEntriesFromScript();
    refreshEntryUI();
    syncScriptEditorView();
    syncScriptEditorSettings();
  } catch (error) {
    console.log("Letterizationerator panel post-mount initialization failed.", error);
    panel.innerHTML = `
      <section class="toolbar">
        <div class="toolbar-title">Letterizationerator ${PLUGIN_DISPLAY_VERSION}</div>
      </section>
      <section class="settings-card">
        <div class="settings-title">Panel Error</div>
        <div class="settings-divider"></div>
        <p class="hint" style="margin-top:0;color:#ffb0b0;">The panel rendered, but initialization failed.</p>
        <pre style="margin:0;padding:10px;background:#1f1f1f;border:1px solid #5a3c3c;border-radius:4px;color:#ffd3d3;white-space:pre-wrap;word-break:break-word;font-size:11px;line-height:1.35;">${escapeHtml(getRenderableErrorText(error, "renderPanel() post-mount initialization failed"))}</pre>
      </section>
    `;
  }
}

function loadActiveTab() {
  try {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem(ACTIVE_TAB_STORAGE_KEY) : "";
    return PANEL_TABS.includes(saved) ? saved : "letter";
  } catch (error) {
    return "letter";
  }
}

// Shows one tab's pane and hides the others. The script box lives on the
// Letter tab; if its webview reloads when shown again it re-syncs itself.
function setActiveTab(tab) {
  const el = state.elements;
  if (!el || !el.tabPanes) {
    return;
  }
  const active = PANEL_TABS.includes(tab) ? tab : "letter";
  el.tabPanes.forEach((pane) => {
    if (pane.getAttribute("data-pane") === active) {
      pane.classList.remove("is-hidden");
    } else {
      pane.classList.add("is-hidden");
    }
  });
  el.tabButtons.forEach((button) => {
    const isActive = button.getAttribute("data-tab") === active;
    if (isActive) {
      button.classList.add("is-active");
    } else {
      button.classList.remove("is-active");
    }
    button.setAttribute("aria-selected", isActive ? "true" : "false");
  });
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, active);
    }
  } catch (error) {
    console.log("Could not save the active tab.", error);
  }
}

function wireEvents() {
  const el = state.elements;
  if (el.fontSetMenuButton && el.fontSetMenu) {
    el.fontSetMenuButton.onclick = () => {
      if (el.fontSetMenu.classList.contains("is-hidden")) {
        el.fontSetMenu.classList.remove("is-hidden");
      } else {
        el.fontSetMenu.classList.add("is-hidden");
      }
    };
  }
  if (el.renamePresetSetButton) {
    el.renamePresetSetButton.onclick = () => {
      togglePrefixPresetSetRename(true);
    };
  }
  if (el.scriptJumpButton) {
    el.scriptJumpButton.onclick = () => {
      if (!hasCurrentEntry()) {
        setStatus("There is no current line to jump to.", true);
        return;
      }
      jumpToCurrentEntryInScript();
    };
  }
  if (el.tabButtons) {
    el.tabButtons.forEach((button) => {
      button.addEventListener("click", () => setActiveTab(button.getAttribute("data-tab")));
    });
    setActiveTab(loadActiveTab());
  }
  wireFitSliders(el);
  if (el.oneStepUndoInput) {
    el.oneStepUndoInput.addEventListener("change", () => {
      saveOneStepUndoEnabled(Boolean(el.oneStepUndoInput.checked));
      setStatus(el.oneStepUndoInput.checked
        ? "1-Step Undo on: each paste is one History step."
        : "1-Step Undo off: pastes add their individual History steps.");
    });
  }
  if (el.evenSizesInput) {
    el.evenSizesInput.addEventListener("change", () => {
      saveEvenSizesEnabled(Boolean(el.evenSizesInput.checked));
      setStatus(el.evenSizesInput.checked
        ? "Even Sizes on: Run Sequence keeps text size consistent per font."
        : "Even Sizes off: every bubble gets its own largest size.");
    });
  }
  if (el.hyphenateInput) {
    el.hyphenateInput.addEventListener("change", () => {
      saveHyphenateEnabled(Boolean(el.hyphenateInput.checked));
      setStatus(el.hyphenateInput.checked
        ? "Hyphenate on: long words may break when it fits the bubble better."
        : "Hyphenate off: words are never broken.");
    });
  }
  if (el.shapeFitInput) {
    el.shapeFitInput.addEventListener("change", () => {
      saveShapeFitEnabled(Boolean(el.shapeFitInput.checked));
      setStatus(el.shapeFitInput.checked
        ? "Shape Fit on: line breaks and size follow the bubble shape."
        : "Shape Fit off: using the previous fitter.");
    });
  }
  if (el.runtimeResetButton) {
    el.runtimeResetButton.onclick = () => {
      resetRuntimeSoftLock().catch((error) => {
        setStatus(error.message || String(error), true);
      });
    };
  }

  if (el.copyStatusButton) {
    el.copyStatusButton.onclick = () => {
      copyCurrentStatusToClipboard().catch((error) => {
        openStatusCopyPanel({ selectText: true });
        flashCopyStatusButton("Opened");
        console.log("Could not copy status text.", error);
      });
    };
  }

  if (el.showStatusButton) {
    el.showStatusButton.onclick = () => {
      openStatusCopyPanel({ selectText: true });
    };
  }

  if (el.selectStatusTextButton) {
    el.selectStatusTextButton.onclick = () => {
      selectStatusCopyText();
    };
  }

  if (el.closeStatusPanelButton) {
    el.closeStatusPanelButton.onclick = () => {
      if (el.statusCopyPanel) {
        el.statusCopyPanel.classList.add("is-hidden");
      }
    };
  }

  const pasteHandler = async () => {
    if (state.isBusy) {
      return;
    }

    if (!hasCurrentEntry()) {
      setStatus("Add at least one pasteable script line before pasting.", true);
      return;
    }

    const pastedIndex = getActiveQueueIndex();

    try {
      blurScriptEditorFocus();
      setBusy(true);
      const result = await placeCurrentEntry();
      setQueueIndex(pastedIndex + 1, { syncEditor: true });
      refreshEntryUI();
      setStatus(result, false);
    } catch (error) {
      setStatus(error.message || String(error), true);
    } finally {
      setBusy(false);
    }
  };

  const markSelectionHandler = async () => {
    if (state.isBusy) {
      return;
    }

    await invokeMarkBubbleAction();
  };

  const runSequenceHandler = async () => {
    if (state.isBusy) {
      return;
    }

    const resumeAutoMarkAfterRun = state.autoMarkEnabled;

    try {
      blurScriptEditorFocus();
      if (resumeAutoMarkAfterRun) {
        stopQuickMarkPolling();
        await waitForAutoMarkIdle();
      }

      setBusy(true);
      await clearMarkedSelectionPreview().catch(() => {});
      const result = await runMarkedSequence();
      refreshEntryUI();
      setStatus(result, false);
    } catch (error) {
      setStatus(error.message || String(error), true);
    } finally {
      refreshEntryUI();
      setBusy(false);

      if (resumeAutoMarkAfterRun && state.autoMarkEnabled) {
        ensureQuickMarkPolling();
      }
    }
  };

  const clearSequenceHandler = async () => {
    if (state.isBusy) {
      return;
    }

    const selectionsToClear = state.markedSelections.slice();
    setBusy(true);

    try {
      await clearMarkedSelectionPreview().catch(() => {});
      await clearAllMarkedSelectionPreviewArtifacts().catch(() => {});
      await removeMarkedSelectionChannels(selectionsToClear);
      state.markedSelections = [];
      refreshSelectionQueueUI();
      setStatus("Cleared all marked bubbles.", false);
    } catch (error) {
      state.markedSelections = [];
      refreshSelectionQueueUI();
      setStatus(error.message || String(error), true);
    } finally {
      setBusy(false);
    }
  };

  el.fontNameButton.onclick = () => {
    openFontPicker({
      type: "default"
    });
  };

  el.addPresetButton.onclick = () => {
    addPrefixPresetRow();
  };

  if (el.prefixPresetSetSelect) {
    el.prefixPresetSetSelect.addEventListener("change", () => {
      applyPrefixPresetSet(el.prefixPresetSetSelect.value);
    });
  }

  if (el.activePresetSetNameButton) {
    el.activePresetSetNameButton.onclick = () => {
      togglePrefixPresetSetRename(true);
    };
  }

  if (el.activePresetSetNameInput) {
    const commitPrefixPresetSetName = () => {
      renameActivePrefixPresetSet(el.activePresetSetNameInput.value);
    };

    el.activePresetSetNameInput.addEventListener("change", commitPrefixPresetSetName);
    el.activePresetSetNameInput.addEventListener("blur", commitPrefixPresetSetName);
    el.activePresetSetNameInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        commitPrefixPresetSetName();
      } else if (event.key === "Escape") {
        event.preventDefault();
        togglePrefixPresetSetRename(false);
      }
    });
  }

  if (el.saveCurrentPresetSetButton) {
    el.saveCurrentPresetSetButton.onclick = () => {
      saveCurrentPrefixPresetsToActiveSet();
    };
  }

  if (el.newPresetSetButton) {
    el.newPresetSetButton.onclick = () => {
      createPrefixPresetSetFromCurrent();
    };
  }

  if (el.removeCurrentPresetSetButton) {
    el.removeCurrentPresetSetButton.onclick = () => {
      clearCurrentPrefixPresetDraft();
    };
  }

  if (el.deletePresetSetButton) {
    el.deletePresetSetButton.onclick = () => {
      toggleDeletePresetSetConfirm(true);
    };
  }

  if (el.deletePresetSetConfirmNoButton) {
    el.deletePresetSetConfirmNoButton.onclick = () => {
      toggleDeletePresetSetConfirm(false);
    };
  }

  if (el.deletePresetSetConfirmYesButton) {
    el.deletePresetSetConfirmYesButton.onclick = () => {
      toggleDeletePresetSetConfirm(false);
      deleteActivePrefixPresetSet();
    };
  }

  if (el.scriptSettingsButton) {
    el.scriptSettingsButton.onclick = () => {
      toggleScriptSettingsPopup(!state.scriptSettingsOpen);
    };
  }

  if (el.scriptLockButton) {
    el.scriptLockButton.onclick = () => {
      state.scriptQueueLocked = !state.scriptQueueLocked;
      if (state.scriptQueueLocked) {
        state.lockedQueueIndex = clampIndex(state.currentEntryIndex, state.entries.length);
      } else {
        state.lockedQueueIndex = null;
        updateCurrentEntryFromCursor();
      }
      refreshScriptLockUI();
      refreshEntryUI();
      setStatus(
        state.scriptQueueLocked
          ? "Queue lock enabled. You can edit anywhere in the script box without changing the queued order."
          : "Queue lock disabled. The queued order now follows the current text cursor again.",
        false
      );
    };
  }

  if (el.scriptSettingsCloseButton) {
    el.scriptSettingsCloseButton.onclick = () => {
      toggleScriptSettingsPopup(false);
    };
  }

  if (el.scriptSettingsResetButton) {
    el.scriptSettingsResetButton.onclick = () => {
      state.scriptEditorSettings = { ...DEFAULT_SCRIPT_EDITOR_SETTINGS };
      saveScriptEditorSettings();
      refreshScriptSettingsUI();
      syncScriptEditorSettings();
      setStatus("Script box settings reset to default.", false);
    };
  }

  if (el.scriptThemeSelect) {
    el.scriptThemeSelect.addEventListener("change", () => {
      applyScriptSettingsFromControls(el);
    });
  }

  if (el.scriptFontSizeInput) {
    el.scriptFontSizeInput.addEventListener("change", () => {
      applyScriptSettingsFromControls(el);
    });
    el.scriptFontSizeInput.addEventListener("blur", () => {
      applyScriptSettingsFromControls(el);
    });
  }

  if (el.scriptFontFamilyInput) {
    el.scriptFontFamilyInput.addEventListener("change", () => {
      applyScriptSettingsFromControls(el);
    });
    el.scriptFontFamilyInput.addEventListener("blur", () => {
      applyScriptSettingsFromControls(el);
    });
  }

  if (el.scriptAutoScrollInput) {
    el.scriptAutoScrollInput.addEventListener("change", () => {
      applyScriptSettingsFromControls(el);
    });
  }

  if (el.ignorePrefixInput) {
    const commitIgnorePrefix = () => {
      trySetIgnorePrefix(el.ignorePrefixInput.value);
    };

    el.ignorePrefixInput.addEventListener("change", commitIgnorePrefix);
    el.ignorePrefixInput.addEventListener("blur", commitIgnorePrefix);
  }

  if (el.autoMarkToggleButton) {
    el.autoMarkToggleButton.onclick = () => {
      state.autoMarkEnabled = !state.autoMarkEnabled;

      if (state.autoMarkEnabled) {
        state.autoMarkLastSeenSignature = "";
        state.autoMarkLastProcessedSignature = "";
        state.autoMarkAwaitingClear = false;
        ensureQuickMarkPolling();
        setStatus("Auto Mark enabled. New selections will be marked automatically.", false);
      } else {
        state.autoMarkLastSeenSignature = "";
        state.autoMarkLastProcessedSignature = "";
        state.autoMarkAwaitingClear = false;
        stopQuickMarkPolling();
        setStatus("Auto Mark disabled.", false);
      }

      refreshQuickMarkUI();
    };
  }

  if (el.inlineFontPickerCloseButton) {
    el.inlineFontPickerCloseButton.onclick = closeFontPicker;
  }
  if (el.inlineFontPickerSearchInput) {
    el.inlineFontPickerSearchInput.addEventListener("input", () => {
      renderFontPickerList();
    });
  }

  el.prevButton.onclick = () => {
    if (!state.entries.length) {
      setStatus("No pasteable script lines were found.", true);
      return;
    }

    setQueueIndex(getActiveQueueIndex() - 1, { syncEditor: true });
    refreshEntryUI();
    setStatus("Moved to the previous queued string.", false);
  };

  el.nextButton.onclick = () => {
    if (!state.entries.length) {
      setStatus("No pasteable script lines were found.", true);
      return;
    }

    setQueueIndex(getActiveQueueIndex() + 1, { syncEditor: true });
    refreshEntryUI();
    setStatus("Moved to the next queued string.", false);
  };

  const jumpPage = (direction) => {
    const target = getAdjacentPageStart(state.entries, getActiveQueueIndex(), direction);
    if (target < 0) {
      setStatus(direction > 0 ? "There is no next page." : "There is no previous page.", true);
      return;
    }
    setQueueIndex(target, { syncEditor: true });
    refreshEntryUI();
    const page = state.entries[target].page;
    setStatus(page !== null && page !== undefined ? `Jumped to page ${page}.` : "Jumped to the lines before the first page.", false);
  };
  [[el.prevPageButton, -1], [el.nextPageButton, 1]].forEach(([button, direction]) => {
    if (!button) {
      return;
    }
    const activate = () => {
      if (button.getAttribute("aria-disabled") !== "true") {
        jumpPage(direction);
      }
    };
    button.addEventListener("click", activate);
    button.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    });
  });

  el.pasteButtonLarge.onclick = pasteHandler;
  el.markSelectionButton.onclick = markSelectionHandler;
  el.runSequenceButton.onclick = runSequenceHandler;
  el.clearSequenceButton.onclick = clearSequenceHandler;

  bindMarkQueuePointerHandlers();
}

function handleScriptInputChange() {
  syncEntriesFromScript();
  refreshEntryUI();
}

function handleScriptTextChange(nextText, cursorPosition = null) {
  const previousText = normalizeEditorText(state.scriptText);
  state.scriptText = normalizeEditorText(nextText);
  if (typeof cursorPosition === "number") {
    state.scriptCursor = clampCursor(cursorPosition, state.scriptText.length);
  }

  const shouldQueueFromStart = !previousText.trim() && Boolean(state.scriptText.trim());

  handleScriptInputChange();

  if (shouldQueueFromStart) {
    state.currentEntryIndex = 0;
    state.lockedQueueIndex = state.scriptQueueLocked ? 0 : null;
    refreshEntryUI();
  }
}

function handleScriptCursorChange(cursorPosition, source = "") {
  state.scriptCursor = clampCursor(cursorPosition, state.scriptText.length);

  if (state.scriptQueueLocked) {
    return;
  }

  updateCurrentEntryFromCursor();
  refreshEntryUI();
}

function bindScriptEditorBridge() {
  if (state.scriptMessageBound) {
    return;
  }

  window.addEventListener("message", (event) => {
    const data = event && event.data;
    if (!data || data.channel !== "script-editor") {
      return;
    }

    if (data.type === "ready") {
      state.scriptEditorReady = true;
      syncScriptEditorView();
      syncScriptEditorSettings();
      syncScriptEditorSelection();
      postCurrentLineHighlight(true);
      return;
    }

    if (data.type === "input") {
      handleScriptTextChange(
        typeof data.text === "string" ? data.text : "",
        typeof data.cursor === "number" ? data.cursor : null
      );
      return;
    }

    if (data.type === "selection") {
      handleScriptCursorChange(
        typeof data.cursor === "number" ? data.cursor : 0,
        typeof data.source === "string" ? data.source : ""
      );
    }
  });

  state.scriptMessageBound = true;
}

function syncScriptEditorView() {
  const scriptWebview = state.elements && state.elements.scriptWebview;
  if (!scriptWebview || !state.scriptEditorReady) {
    return;
  }

  scriptWebview.postMessage({
    channel: "script-editor",
    type: "set-text",
    text: state.scriptText
  });
}

function blurScriptEditorFocus() {
  const scriptWebview = state.elements && state.elements.scriptWebview;
  if (!scriptWebview || !state.scriptEditorReady) {
    return;
  }

  scriptWebview.postMessage({
    channel: "script-editor",
    type: "blur-editor"
  });
}

function ensureScriptEditorSettingsInitialized() {
  if (state.scriptEditorSettingsInitialized) {
    state.scriptEditorSettings = sanitizeScriptEditorSettings(state.scriptEditorSettings);
    return;
  }

  state.scriptEditorSettings = loadScriptEditorSettings();
  state.scriptEditorSettingsInitialized = true;
}

function sanitizeScriptEditorSettings(settings) {
  const nextSettings = settings && typeof settings === "object" ? settings : {};
  const theme = typeof nextSettings.theme === "string" ? nextSettings.theme.trim().toLowerCase() : "";
  const fontFamily = typeof nextSettings.fontFamily === "string"
    ? nextSettings.fontFamily.trim()
    : "";
  const fontSizeValue = Number(nextSettings.fontSize);
  const autoScrollQueue = typeof nextSettings.autoScrollQueue === "boolean"
    ? nextSettings.autoScrollQueue
    : DEFAULT_SCRIPT_EDITOR_SETTINGS.autoScrollQueue;

  return {
    theme: ["paper", "light", "dark", "useless"].includes(theme)
      ? theme
      : DEFAULT_SCRIPT_EDITOR_SETTINGS.theme,
    fontFamily: fontFamily || DEFAULT_SCRIPT_EDITOR_SETTINGS.fontFamily,
    fontSize: Math.max(12, Math.min(36, Number.isFinite(fontSizeValue) ? Math.round(fontSizeValue) : DEFAULT_SCRIPT_EDITOR_SETTINGS.fontSize)),
    autoScrollQueue
  };
}

function loadScriptEditorSettings() {
  try {
    if (typeof localStorage === "undefined") {
      return { ...DEFAULT_SCRIPT_EDITOR_SETTINGS };
    }

    const rawSettings = localStorage.getItem(SCRIPT_EDITOR_SETTINGS_STORAGE_KEY);
    if (!rawSettings) {
      return { ...DEFAULT_SCRIPT_EDITOR_SETTINGS };
    }

    return sanitizeScriptEditorSettings(JSON.parse(rawSettings));
  } catch (error) {
    return { ...DEFAULT_SCRIPT_EDITOR_SETTINGS };
  }
}

function saveScriptEditorSettings() {
  try {
    if (typeof localStorage === "undefined") {
      return;
    }

    localStorage.setItem(
      SCRIPT_EDITOR_SETTINGS_STORAGE_KEY,
      JSON.stringify(sanitizeScriptEditorSettings(state.scriptEditorSettings))
    );
  } catch (error) {
    // Ignore storage failures in older Photoshop/UXP environments.
  }
}

function refreshScriptSettingsUI() {
  const el = state.elements;
  if (!el) {
    return;
  }

  state.scriptEditorSettings = sanitizeScriptEditorSettings(state.scriptEditorSettings);
  const settings = state.scriptEditorSettings;
  if (el.scriptThemeSelect) {
    el.scriptThemeSelect.value = settings.theme;
  }
  if (el.scriptFontSizeInput) {
    el.scriptFontSizeInput.value = String(settings.fontSize);
  }
  if (el.scriptFontFamilyInput) {
    el.scriptFontFamilyInput.value = settings.fontFamily;
  }
  if (el.scriptAutoScrollInput) {
    el.scriptAutoScrollInput.checked = Boolean(settings.autoScrollQueue);
  }

  toggleScriptSettingsPopup(state.scriptSettingsOpen);
}

function applyScriptSettingsFromControls(sourceElements) {
  const el = sourceElements || state.elements;
  if (!el) {
    return;
  }

  state.scriptEditorSettings = sanitizeScriptEditorSettings({
    theme: el.scriptThemeSelect ? el.scriptThemeSelect.value : DEFAULT_SCRIPT_EDITOR_SETTINGS.theme,
    fontSize: el.scriptFontSizeInput ? el.scriptFontSizeInput.value : DEFAULT_SCRIPT_EDITOR_SETTINGS.fontSize,
    fontFamily: el.scriptFontFamilyInput ? el.scriptFontFamilyInput.value : DEFAULT_SCRIPT_EDITOR_SETTINGS.fontFamily,
    autoScrollQueue: el.scriptAutoScrollInput ? Boolean(el.scriptAutoScrollInput.checked) : DEFAULT_SCRIPT_EDITOR_SETTINGS.autoScrollQueue
  });
  saveScriptEditorSettings();
  refreshScriptSettingsUI();
  syncScriptEditorSettings();
  syncScriptEditorSelection({ reveal: shouldAutoScrollQueue(), focus: false });
  setStatus("Script box settings updated.", false);
}

function toggleScriptSettingsPopup(forceOpen) {
  const el = state.elements;
  if (!el || !el.scriptSettingsPopup || !el.scriptSettingsButton) {
    return;
  }

  state.scriptSettingsOpen = Boolean(forceOpen);
  el.scriptSettingsPopup.classList.toggle("is-hidden", !state.scriptSettingsOpen);
  el.scriptSettingsButton.classList.toggle("script-settings-button-open", state.scriptSettingsOpen);
}

function syncScriptEditorSettings() {
  const scriptWebview = state.elements && state.elements.scriptWebview;
  if (!scriptWebview || !state.scriptEditorReady) {
    return;
  }

  scriptWebview.postMessage({
    channel: "script-editor",
    type: "set-settings",
    settings: sanitizeScriptEditorSettings(state.scriptEditorSettings)
  });
}

function syncScriptEditorSelection(options = {}) {
  const reveal = Object.prototype.hasOwnProperty.call(options, "reveal")
    ? Boolean(options.reveal)
    : shouldAutoScrollQueue();
  const focus = Object.prototype.hasOwnProperty.call(options, "focus")
    ? Boolean(options.focus)
    : false;
  const scriptWebview = state.elements && state.elements.scriptWebview;
  if (!scriptWebview || !state.scriptEditorReady) {
    return;
  }

  scriptWebview.postMessage({
    channel: "script-editor",
    type: "set-selection",
    cursor: clampCursor(state.scriptCursor, state.scriptText.length),
    reveal,
    focus
  });
}

// Tells the script box which line is current so it can highlight it. With
// follow, the box also scrolls that line into view if it is off-screen; this
// is sent when the queue moves (paste, Next/Previous, sequence), not while
// typing, so editing elsewhere in the script is never interrupted.
function postCurrentLineHighlight(follow = false) {
  const scriptWebview = state.elements && state.elements.scriptWebview;
  if (!scriptWebview || !state.scriptEditorReady) {
    return;
  }
  const entry = getCurrentEntry();
  let start = null;
  let end = null;
  if (entry) {
    const text = state.scriptText || "";
    start = clampCursor(entry.start, text.length);
    const lineEnd = text.indexOf("\n", start);
    end = lineEnd < 0 ? text.length : lineEnd;
  }
  scriptWebview.postMessage({
    channel: "script-editor",
    type: "highlight-line",
    start,
    end,
    follow: Boolean(follow)
  });
}

function jumpToCurrentEntryInScript() {
  const scriptWebview = state.elements && state.elements.scriptWebview;
  const entry = getCurrentEntry();
  if (!scriptWebview || !state.scriptEditorReady || !entry) {
    return;
  }

  state.scriptCursor = clampCursor(entry.start, state.scriptText.length);
  syncScriptEditorSelection({ reveal: true, focus: true });
}

function shouldAutoScrollQueue() {
  return Boolean(state.scriptEditorSettings && state.scriptEditorSettings.autoScrollQueue);
}

function syncEntriesFromScript() {
  state.entries = parseEntries(getScriptInputText(), getPrefixPresets(), getIgnorePrefix());
  if (!state.entries.length) {
    state.currentEntryIndex = 0;
    state.lockedQueueIndex = state.scriptQueueLocked ? 0 : null;
    return;
  }

  if (state.scriptQueueLocked) {
    const anchorIndex = Number.isInteger(state.lockedQueueIndex)
      ? state.lockedQueueIndex
      : state.currentEntryIndex;
    state.lockedQueueIndex = clampIndex(anchorIndex, state.entries.length);
    return;
  }

  state.lockedQueueIndex = null;
  updateCurrentEntryFromCursor();
}

function getScriptInputText() {
  return state.scriptText || "";
}

function updateCurrentEntryFromCursor() {
  if (!state.entries.length) {
    state.currentEntryIndex = 0;
    return;
  }

  state.currentEntryIndex = getEntryIndexForCursor(state.entries, state.scriptText, state.scriptCursor);
}

function getActiveQueueIndex() {
  if (!state.entries.length) {
    return 0;
  }

  const rawIndex = state.scriptQueueLocked && Number.isInteger(state.lockedQueueIndex)
    ? state.lockedQueueIndex
    : state.currentEntryIndex;

  return clampIndex(rawIndex, state.entries.length);
}

function setQueueIndex(index, options = {}) {
  const { syncEditor = false } = options;

  if (!state.entries.length) {
    state.currentEntryIndex = 0;
    state.lockedQueueIndex = state.scriptQueueLocked ? 0 : null;
    if (syncEditor && !state.scriptQueueLocked) {
      syncScriptEditorSelection();
    }
    return;
  }

  if (index >= state.entries.length) {
    state.currentEntryIndex = state.entries.length;
    if (state.scriptQueueLocked) {
      state.lockedQueueIndex = state.entries.length;
    }
    if (!state.scriptQueueLocked) {
      state.scriptCursor = state.scriptText.length;
    }
  } else {
    const nextIndex = clampIndex(index, state.entries.length);
    const entry = state.entries[nextIndex];
    state.currentEntryIndex = nextIndex;
    if (state.scriptQueueLocked) {
      state.lockedQueueIndex = nextIndex;
    }
    if (!state.scriptQueueLocked) {
      state.scriptCursor = entry ? entry.start : 0;
    }
  }

  if (syncEditor && !state.scriptQueueLocked) {
    syncScriptEditorSelection();
  }
  if (syncEditor) {
    postCurrentLineHighlight(true);
  }
}

function clampIndex(index, total) {
  if (!total) {
    return 0;
  }

  return Math.max(0, Math.min(index, total));
}

function hasCurrentEntry() {
  const queueIndex = getActiveQueueIndex();
  return queueIndex >= 0 && queueIndex < state.entries.length;
}

function getCurrentEntry() {
  const queueIndex = getActiveQueueIndex();
  return queueIndex >= 0 && queueIndex < state.entries.length
    ? state.entries[queueIndex]
    : null;
}

function getEntryMetaText(entry) {
  if (!entry) {
    return "";
  }

  const presetTrigger = entry.presetTrigger || (entry.preset && entry.preset.trigger) || "";
  const presetFontName = entry.fontName || (entry.preset && entry.preset.fontName) || "";
  const presetLeadingPercent = entry.leadingPercent !== null && entry.leadingPercent !== undefined
    ? entry.leadingPercent
    : (entry.preset ? entry.preset.leadingPercent : null);

  if (!presetTrigger || !presetFontName) {
    return `Line ${entry.number}`;
  }

  const presetLeadingSuffix = presetLeadingPercent !== null && presetLeadingPercent !== undefined
    ? ` | ${presetLeadingPercent}% leading`
    : "";
  const colorSuffix = entry.colorHex ? ` | ${entry.colorHex}` : "";
  return `Line ${entry.number} | ${presetTrigger} -> ${presetFontName}${presetLeadingSuffix}${colorSuffix}`;
}

function updateQueueControlsDisplay(elements) {
  const entry = getCurrentEntry();
  const total = state.entries.length;
  const remaining = Math.max(0, total - getActiveQueueIndex());

  if (!elements || !elements.queueCount || !elements.queueMeta) {
    return;
  }

  const index = getActiveQueueIndex();
  elements.queueCount.textContent = entry ? `· ${index + 1} of ${total}` : `· ${remaining} remaining`;
  updateQueueCardDetails(elements, entry, index);

  if (!entry) {
    elements.queueMeta.textContent = total
      ? "Queue complete"
      : "Line -, waiting for script text";
    return;
  }

  elements.queueMeta.textContent = getEntryMetaText(entry);
}

// Letter tab queue card: the current line in full, a page badge (from #$#
// markers) and the next few lines.
function updateQueueCardDetails(elements, entry, index) {
  if (elements.queuePreviewText) {
    const previewText = entry
      ? entry.text
      : (state.entries.length ? "All strings have been pasted." : "Paste a script to start.");
    elements.queuePreviewText.textContent = previewText;
    elements.queuePreviewText.title = previewText;
    // Long lines use a smaller size so they still fit the fixed-height card.
    if (previewText.length > 80) {
      elements.queuePreviewText.classList.add("is-long");
    } else {
      elements.queuePreviewText.classList.remove("is-long");
    }
  }

  if (elements.queuePageBadge) {
    const progress = entry ? getPageProgress(state.entries, index) : null;
    if (progress) {
      elements.queuePageBadge.textContent = `Page ${progress.page} · ${progress.remaining} of ${progress.total} left`;
      elements.queuePageBadge.classList.remove("is-hidden");
    } else {
      elements.queuePageBadge.classList.add("is-hidden");
    }
  }

  const list = elements.queueUpcoming;
  if (!list) {
    return;
  }
  list.innerHTML = "";
  if (!entry) {
    return;
  }
  const upcoming = state.entries.slice(index + 1, index + 1 + QUEUE_UPCOMING_COUNT);
  upcoming.forEach((next, offset) => {
    const previous = offset === 0 ? entry : upcoming[offset - 1];
    const row = document.createElement("div");
    row.className = "queue-upcoming-row";
    const number = document.createElement("span");
    number.className = "queue-upcoming-number";
    number.textContent = String(next.number);
    const text = document.createElement("span");
    text.className = "queue-upcoming-text";
    const pageChange = next.page !== previous.page && next.page !== null && next.page !== undefined;
    text.textContent = pageChange ? `Page ${next.page} · ${next.text}` : next.text;
    row.appendChild(number);
    row.appendChild(text);
    list.appendChild(row);
  });
}

// The page-jump buttons are styled divs (native buttons can't be this
// narrow in Photoshop), so "disabled" is an attribute plus a class.
function setPageJumpEnabled(button, enabled) {
  if (!button) {
    return;
  }
  button.setAttribute("aria-disabled", enabled ? "false" : "true");
  if (enabled) {
    button.classList.remove("is-disabled");
  } else {
    button.classList.add("is-disabled");
  }
}

function refreshEntryUI() {
  const currentEntry = getCurrentEntry();
  const entryTotal = state.entries.length;
  const activeQueueIndex = getActiveQueueIndex();
  const mainElements = state.elements;

  if (mainElements) {
    updateQueueControlsDisplay(mainElements);
    mainElements.prevButton.disabled = entryTotal === 0 || activeQueueIndex === 0;
    mainElements.nextButton.disabled = entryTotal === 0 || activeQueueIndex >= entryTotal - 1;
    setPageJumpEnabled(mainElements.prevPageButton, !state.isBusy && getAdjacentPageStart(state.entries, activeQueueIndex, -1) >= 0);
    setPageJumpEnabled(mainElements.nextPageButton, !state.isBusy && getAdjacentPageStart(state.entries, activeQueueIndex, 1) >= 0);
    mainElements.pasteButtonLarge.disabled = !currentEntry;
    refreshSelectionQueueUI();
  }

  postCurrentLineHighlight(false);

  refreshQuickMarkUI();
  refreshScriptLockUI();
}

function refreshScriptLockUI() {
  if (!state.elements || !state.elements.scriptLockButton) {
    return;
  }

  state.elements.scriptLockButton.textContent = "Lock";
  state.elements.scriptLockButton.title = state.scriptQueueLocked
    ? "Queue order locked to the current sequence position"
    : "Queue order follows the current text cursor";
  state.elements.scriptLockButton.classList.toggle("script-lock-button-active", state.scriptQueueLocked);
}

function getMarkedSelectionRenderSignature() {
  if (!state.markedSelections.length) {
    return "empty";
  }

  return state.markedSelections
    .map((selection, index) => {
      const bounds = selection && selection.bounds ? selection.bounds : {};
      return [
        index,
        selection && selection.documentKey ? selection.documentKey : "",
        selection && selection.channelName ? selection.channelName : "",
        Math.round(Number(bounds.left) || 0),
        Math.round(Number(bounds.top) || 0),
        Math.round(Number(bounds.right) || 0),
        Math.round(Number(bounds.bottom) || 0)
      ].join(":");
    })
    .join("|");
}

function refreshSelectionQueueUI() {
  const el = state.elements;
  if (!el || !el.selectionCount) {
    return;
  }

  const markedCount = state.markedSelections.length;
  el.selectionCount.textContent = `${markedCount} marked`;

  if (!markedCount) {
    el.selectionMeta.textContent = "Select a bubble and click Mark.";
    state.hoveredMarkIndex = -1;
    state.desiredHoverPreviewIndex = -1;
    if (state.selectionPreviewSignature !== "empty") {
      el.selectionPreview.onmouseleave = null;
      el.selectionPreview.onmousemove = null;
      el.selectionPreview.innerHTML = "";
      el.selectionPreview.textContent = "No marked bubbles yet.";
      state.selectionPreviewSignature = "empty";
    }
  } else {
    const documentName = state.markedSelections[0].documentName || "Document";
    el.selectionMeta.textContent = `${documentName} | starts from ${hasCurrentEntry() ? `line ${getCurrentEntry().number}` : "queue complete"}`;
    const nextSignature = getMarkedSelectionRenderSignature();
    if (state.selectionPreviewSignature !== nextSignature) {
      renderMarkedSelectionPreview(el.selectionPreview);
      state.selectionPreviewSignature = nextSignature;
    }
  }

  el.markSelectionButton.disabled = state.isBusy;
  el.runSequenceButton.disabled = state.isBusy || !markedCount || !hasCurrentEntry();
  el.clearSequenceButton.disabled = state.isBusy || !markedCount;
}

function renderMarkedSelectionPreview(container) {
  container.innerHTML = "";
  container.onmousemove = null;
  container.onmouseleave = () => {
    state.hoveredMarkIndex = -1;
    syncMarkedSelectionPreviewState();
    requestMarkedSelectionPreview(-1);
  };

  state.markedSelections.forEach((selection, index) => {
    const row = document.createElement("div");
    row.className = "marked-selection-item";
    row.dataset.index = String(index);
    if (state.hoverPreview.activeIndex === index && state.hoverPreview.documentKey === selection.documentKey) {
      row.classList.add("is-active");
    }
    if (state.draggedMarkIndex === index) {
      row.classList.add("is-dragging");
    }

    const label = document.createElement("div");
    label.className = "marked-selection-label";
    label.textContent = `${index + 1}. ${Math.round(selection.bounds.width)} x ${Math.round(selection.bounds.height)}`;

    row.addEventListener("mousedown", (event) => {
      if (event.button !== 0) {
        return;
      }

      if (state.isBusy || state.markedPreviewLocked) {
        return;
      }

      event.preventDefault();
      beginMarkedSelectionDrag(index);
    });

    row.appendChild(label);
    const rowHoverHandler = () => {
      if (state.isBusy || state.markedPreviewLocked) {
        return;
      }

      if (state.draggedMarkIndex >= 0) {
        if (state.draggedMarkIndex !== index) {
          moveMarkedSelection(state.draggedMarkIndex, index, {
            silent: true,
            keepDragging: true
          });
        }
        return;
      }

      if (state.hoveredMarkIndex !== index) {
        state.hoveredMarkIndex = index;
        syncMarkedSelectionPreviewState();
      }

      requestMarkedSelectionPreview(index);
    };

    row.addEventListener("mouseenter", rowHoverHandler);
    row.addEventListener("mousemove", rowHoverHandler);
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();

      if (state.isBusy || state.markedPreviewLocked) {
        return;
      }

      setBusy(true);
      removeMarkedSelection(index)
        .catch((error) => {
          setStatus(error.message || String(error), true);
        })
        .finally(() => {
          setBusy(false);
        });
    });
    row.addEventListener("click", () => {
      if (state.isBusy || state.markedPreviewLocked) {
        return;
      }

      state.hoveredMarkIndex = index;
      syncMarkedSelectionPreviewState();
      requestMarkedSelectionPreview(index);
    });

    container.appendChild(row);
  });

  syncMarkedSelectionPreviewState();
}

function beginMarkedSelectionDrag(index) {
  state.draggedMarkIndex = index;
  state.hoveredMarkIndex = index;
  syncMarkedSelectionPreviewState();
}

function endMarkedSelectionDrag() {
  if (state.draggedMarkIndex < 0) {
    return;
  }

  state.draggedMarkIndex = -1;
  syncMarkedSelectionPreviewState();
}

function bindMarkQueuePointerHandlers() {
  if (state.dragHandlersBound) {
    return;
  }

  document.addEventListener("mousemove", (event) => {
    const previewContainer = state.elements && state.elements.selectionPreview;
    if (!previewContainer) {
      return;
    }

    if (state.markedPreviewLocked) {
      return;
    }

    if (state.hoveredMarkIndex < 0 && !state.hoverPreview.documentKey) {
      return;
    }

    const target = event && event.target;
    if (target && previewContainer.contains(target)) {
      return;
    }

    if (state.hoveredMarkIndex >= 0 || state.hoverPreview.documentKey) {
      state.hoveredMarkIndex = -1;
      syncMarkedSelectionPreviewState();
      requestMarkedSelectionPreview(-1);
    }
  }, true);

  document.addEventListener("mouseup", () => {
    endMarkedSelectionDrag();
  }, true);

  state.dragHandlersBound = true;
}

function moveMarkedSelection(fromIndex, toIndex, options = {}) {
  const {
    silent = false,
    keepDragging = false
  } = options;

  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
    return;
  }

  const total = state.markedSelections.length;
  if (fromIndex >= total || toIndex >= total) {
    return;
  }

  const reordered = [...state.markedSelections];
  const [moved] = reordered.splice(fromIndex, 1);
  reordered.splice(toIndex, 0, moved);
  state.markedSelections = reordered;
  state.draggedMarkIndex = keepDragging ? toIndex : -1;
  if (state.hoveredMarkIndex === fromIndex) {
    state.hoveredMarkIndex = toIndex;
  } else if (fromIndex < toIndex && state.hoveredMarkIndex > fromIndex && state.hoveredMarkIndex <= toIndex) {
    state.hoveredMarkIndex -= 1;
  } else if (toIndex < fromIndex && state.hoveredMarkIndex >= toIndex && state.hoveredMarkIndex < fromIndex) {
    state.hoveredMarkIndex += 1;
  }
  if (state.hoverPreview.activeIndex === fromIndex) {
    state.hoverPreview.activeIndex = toIndex;
  } else if (fromIndex < toIndex && state.hoverPreview.activeIndex > fromIndex && state.hoverPreview.activeIndex <= toIndex) {
    state.hoverPreview.activeIndex -= 1;
  } else if (toIndex < fromIndex && state.hoverPreview.activeIndex >= toIndex && state.hoverPreview.activeIndex < fromIndex) {
    state.hoverPreview.activeIndex += 1;
  }
  refreshSelectionQueueUI();
  if (!silent) {
    setStatus(`Moved marked bubble ${fromIndex + 1} to position ${toIndex + 1}.`, false);
  }
}

async function removeMarkedSelection(index) {
  if (index < 0 || index >= state.markedSelections.length) {
    return;
  }

  const removedSelection = state.markedSelections[index];
  const previousScrollTop = state.elements && state.elements.selectionPreview
    ? state.elements.selectionPreview.scrollTop
    : 0;
  const nextSelections = state.markedSelections.filter((_, currentIndex) => currentIndex !== index);

  state.markedPreviewLocked = true;
  state.draggedMarkIndex = -1;
  state.hoveredMarkIndex = -1;
  state.desiredHoverPreviewIndex = -1;
  syncMarkedSelectionPreviewState();

  try {
    const previewQueueIdle = await waitForMarkedSelectionPreviewIdle();
    if (previewQueueIdle && state.hoverPreview.documentKey) {
      await clearMarkedSelectionPreview().catch(() => {});
    }

    await removeMarkedSelectionChannel(removedSelection).catch(() => {});
    state.markedSelections = nextSelections;
    refreshSelectionQueueUI();
    restoreSelectionPreviewScroll(previousScrollTop);
    setStatus(`Removed marked bubble ${index + 1}.`, false);
  } finally {
    state.markedPreviewLocked = false;
  }
}

function restoreSelectionPreviewScroll(previousScrollTop) {
  const container = state.elements && state.elements.selectionPreview;
  if (!container) {
    return;
  }

  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  container.scrollTop = Math.max(0, Math.min(previousScrollTop, maxScrollTop));
}

function syncMarkedSelectionPreviewState() {
  const container = state.elements && state.elements.selectionPreview;
  if (!container) {
    return;
  }

  const rows = container.querySelectorAll(".marked-selection-item");
  rows.forEach((row) => {
    const index = Number(row.dataset.index);
    const selection = state.markedSelections[index];
    const isActive =
      Boolean(selection) &&
      (
        state.hoveredMarkIndex === index ||
        (
          state.hoveredMarkIndex < 0 &&
          state.hoverPreview.activeIndex === index &&
          state.hoverPreview.documentKey === selection.documentKey
        )
      );

    row.classList.toggle("is-active", isActive);
    row.classList.toggle("is-dragging", state.draggedMarkIndex === index);
  });
}

function flashCopyStatusButton(label) {
  const button = state.elements && state.elements.copyStatusButton;
  if (!button) {
    return;
  }

  const originalLabel = button.dataset.originalLabel || button.textContent || "Copy Status";
  button.dataset.originalLabel = originalLabel;
  button.textContent = label;
  clearTimeout(state.copyStatusFlashTimer);
  state.copyStatusFlashTimer = setTimeout(() => {
    button.textContent = button.dataset.originalLabel || "Copy Status";
  }, 1200);
}

async function copyCurrentStatusToClipboard() {
  const status = state.elements && state.elements.status;
  const message = state.lastStatusMessage || (status && ("value" in status ? status.value : status.textContent)) || "";
  if (!message.trim()) {
    flashCopyStatusButton("Nothing");
    return;
  }

  if (navigator && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    await navigator.clipboard.writeText(message);
    flashCopyStatusButton("Copied");
    return;
  }

  if (uxpClipboard && typeof uxpClipboard.writeText === "function") {
    await uxpClipboard.writeText(message);
    flashCopyStatusButton("Copied");
    return;
  }

  if (status && typeof status.select === "function") {
    status.focus();
    status.select();
    if (document && typeof document.execCommand === "function" && document.execCommand("copy")) {
      flashCopyStatusButton("Copied");
      return;
    }
  }

  throw new Error("No clipboard API is available in this Photoshop panel.");
}

function getCurrentStatusMessage() {
  const status = state.elements && state.elements.status;
  return state.lastStatusMessage || (status && ("value" in status ? status.value : status.textContent)) || "";
}

function selectStatusCopyText() {
  const copyText = state.elements && state.elements.statusCopyText;
  if (!copyText) {
    return;
  }

  copyText.focus();
  if (typeof copyText.select === "function") {
    copyText.select();
  }
}

function openStatusCopyPanel(options = {}) {
  const panel = state.elements && state.elements.statusCopyPanel;
  const copyText = state.elements && state.elements.statusCopyText;
  if (!panel || !copyText) {
    return;
  }

  copyText.value = getCurrentStatusMessage();
  panel.classList.remove("is-hidden");
  if (options.selectText) {
    setTimeout(() => selectStatusCopyText(), 0);
  }
}

function setStatus(message, isError) {
  if (!state.elements || !state.elements.status) {
    return;
  }

  state.lastStatusMessage = message;
  state.lastStatusIsError = Boolean(isError);

  const status = state.elements.status;
  if ("value" in status) {
    status.value = message;
    status.scrollTop = 0;
    // Grow the box to show the whole message (e.g. the Fit line under a
    // paste message), estimating wrapped lines from the box width.
    try {
      const charsPerLine = Math.max(20, Math.floor(((status.clientWidth || 300) - 20) / 6.4));
      const lineCount = String(message || "")
        .split("\n")
        .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
      status.style.height = `${Math.min(240, Math.max(46, lineCount * 16 + 20))}px`;
    } catch (error) {
      console.log("Could not resize the status box.", error);
    }
  } else {
    status.textContent = message;
  }
  status.className = `status ${isError ? "error" : "ok"}`;

  const copyText = state.elements.statusCopyText;
  if (copyText && state.elements.statusCopyPanel && !state.elements.statusCopyPanel.classList.contains("is-hidden")) {
    copyText.value = message;
  }
}

async function resetRuntimeSoftLock() {
  const shouldResumeAutoMark = state.autoMarkEnabled;
  const previewToClear = state.hoverPreview && state.hoverPreview.documentKey
    ? { ...state.hoverPreview }
    : null;

  stopQuickMarkPolling();

  state.isBusy = false;
  state.quickMarkPollBusy = false;
  state.autoMarkLastSeenSignature = "";
  state.autoMarkLastProcessedSignature = "";
  state.autoMarkAwaitingClear = false;
  state.draggedMarkIndex = -1;
  state.markedPreviewLocked = false;
  state.hoveredMarkIndex = -1;
  state.desiredHoverPreviewIndex = -1;
  state.selectionPreviewSignature = "";
  state.hoverPreviewRunning = false;
  state.fontPickerLoading = false;
  state.fontPickerTarget = null;
  lastTextStabilizeReport = "";
  lastTextPrimeReport = "";
  lastTextCreationTrace = [];

  state.hoverPreview = {
    activeIndex: -1,
    documentKey: "",
    previewChannelName: ""
  };

  if (state.elements && state.elements.inlineFontPickerPanel) {
    state.elements.inlineFontPickerPanel.classList.add("is-hidden");
  }

  refreshEntryUI();
  refreshSelectionQueueUI();
  refreshQuickMarkUI();
  refreshScriptLockUI();
  setBusy(false);

  if (previewToClear) {
    await removeMarkedSelectionPreviewOverlay(previewToClear).catch(() => {});
  }
  await clearAllMarkedSelectionPreviewArtifacts().catch(() => {});
  await cleanupTemporaryTextCreationLayers(app.activeDocument).catch(() => {});
  await cleanupFailedBalloonShellLayers(app.activeDocument).catch(() => {});

  await restorePreferredTool(PRIMARY_TEXT_PLACEMENT_TOOL_ID, "Runtime Reset").catch(() => {});

  if (shouldResumeAutoMark) {
    ensureQuickMarkPolling();
  }

  setStatus("Runtime reset complete. Script, marks, and font settings were kept.", false);
}

function setBusy(isBusy) {
  state.isBusy = Boolean(isBusy);

  if (state.elements) {
    const {
      pasteButtonLarge,
      markSelectionButton,
      runSequenceButton,
      clearSequenceButton,
      autoMarkToggleButton,
      scriptLockButton,
      prevButton,
      nextButton
    } = state.elements;
    if (pasteButtonLarge) {
      pasteButtonLarge.disabled = isBusy || !hasCurrentEntry();
    }
    if (markSelectionButton) {
      markSelectionButton.disabled = isBusy;
    }
    if (runSequenceButton) {
      runSequenceButton.disabled = isBusy || !hasCurrentEntry() || !state.markedSelections.length;
    }
    if (clearSequenceButton) {
      clearSequenceButton.disabled = isBusy || !state.markedSelections.length;
    }
    if (autoMarkToggleButton) {
      autoMarkToggleButton.disabled = isBusy;
    }
    if (scriptLockButton) {
      scriptLockButton.disabled = isBusy;
    }
    if (prevButton) {
      prevButton.disabled = isBusy || !hasCurrentEntry() || getActiveQueueIndex() === 0;
    }
    if (nextButton) {
      nextButton.disabled = isBusy || !hasCurrentEntry() || getActiveQueueIndex() >= state.entries.length - 1;
    }
    setPageJumpEnabled(state.elements.prevPageButton, !isBusy && getAdjacentPageStart(state.entries, getActiveQueueIndex(), -1) >= 0);
    setPageJumpEnabled(state.elements.nextPageButton, !isBusy && getAdjacentPageStart(state.entries, getActiveQueueIndex(), 1) >= 0);
  }

  refreshQuickMarkUI();
  refreshScriptLockUI();
}

function getSettings() {
  const el = state.elements;
  const minFontSize = Number(el.minFontSizeInput.value) || 12;
  const maxFontSize = Number(el.maxFontSizeInput.value) || 42;

  return {
    fontName: (state.defaultFontName || DEFAULT_FONT_NAME).trim(),
    layerNamePrefix: el.layerNameInput.value.trim() || "Balloon",
    minFontSize: Math.min(minFontSize, maxFontSize),
    maxFontSize: Math.max(minFontSize, maxFontSize),
    padding: Math.max(0, Number(el.paddingInput.value) || 0),
    lineSpacingPercent: normalizeLeadingPercent(el.lineSpacingInput.value, DEFAULT_LINE_SPACING_PERCENT),
    shapeFit: el.shapeFitInput ? Boolean(el.shapeFitInput.checked) : true,
    hyphenate: el.hyphenateInput ? Boolean(el.hyphenateInput.checked) : true,
    evenSizes: el.evenSizesInput ? Boolean(el.evenSizesInput.checked) : false,
    sizeScalePercent: readFitSlider(el.sizeScaleInput, "sizeScale"),
    centerSkewPercent: readFitSlider(el.centerSkewInput, "skew")
  };
}

function clampFitSliderValue(key, value) {
  const range = FIT_SLIDER_RANGES[key];
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return FIT_SLIDER_DEFAULTS[key];
  }
  return Math.max(range.min, Math.min(range.max, Math.round(number)));
}

function readFitSlider(input, key) {
  return clampFitSliderValue(key, input ? input.value : FIT_SLIDER_DEFAULTS[key]);
}

function loadFitSliderValues() {
  const values = { ...FIT_SLIDER_DEFAULTS };
  try {
    if (typeof localStorage !== "undefined") {
      const saved = JSON.parse(localStorage.getItem(FIT_SLIDERS_STORAGE_KEY) || "{}");
      Object.keys(values).forEach((key) => {
        if (saved && saved[key] !== undefined) {
          values[key] = clampFitSliderValue(key, saved[key]);
        }
      });
    }
  } catch (error) {
    console.log("Could not load the saved fit sliders.", error);
  }
  return values;
}

function saveFitSliderValues(values) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(FIT_SLIDERS_STORAGE_KEY, JSON.stringify(values));
    }
  } catch (error) {
    console.log("Could not save the fit sliders.", error);
  }
}

function formatFitSliderValue(key, value) {
  if (key === "padding") {
    return `${value} px`;
  }
  if (key === "skew") {
    if (value === 0) return "Default";
    return value > 0 ? `Up ${value}%` : `Down ${-value}%`;
  }
  return `${value}%`;
}

function renderFitSliderRow(key, inputId, valueId, label, value, extraHtml = "") {
  const range = FIT_SLIDER_RANGES[key];
  return `
          <div class="fit-slider-row">
            <div class="fit-slider-head">
              <label for="${inputId}">${label}</label>
              <span id="${valueId}" class="fit-slider-value">${formatFitSliderValue(key, value)}</span>
            </div>
            <input id="${inputId}" class="fit-slider" type="range" min="${range.min}" max="${range.max}" step="${range.step}" value="${value}" />${extraHtml}
          </div>`;
}

function renderFitSlidersHtml(values) {
  return `
        <div class="fit-sliders">
          <div class="fit-sliders-header">
            <div class="settings-subtitle">Adjustments</div>
            <button id="fitSlidersResetButton" class="fit-sliders-reset" type="button">Reset</button>
          </div>${renderFitSliderRow("padding", "paddingInput", "paddingValue", "Padding", values.padding)}${renderFitSliderRow("sizeScale", "sizeScaleInput", "sizeScaleValue", "Font Size", values.sizeScale)}${renderFitSliderRow("leading", "lineSpacingInput", "lineSpacingValue", "Leading", values.leading)}${renderFitSliderRow("skew", "centerSkewInput", "centerSkewValue", "Centering", values.skew, `
            <div class="fit-slider-scale"><span>Down</span><span>Default</span><span>Up</span></div>`)}
        </div>`;
}

function wireFitSliders(el) {
  const sliders = [
    ["padding", el.paddingInput, el.paddingValue],
    ["sizeScale", el.sizeScaleInput, el.sizeScaleValue],
    ["leading", el.lineSpacingInput, el.lineSpacingValue],
    ["skew", el.centerSkewInput, el.centerSkewValue]
  ].filter(([, input]) => input);

  const currentValues = () => {
    const values = { ...FIT_SLIDER_DEFAULTS };
    sliders.forEach(([key, input]) => {
      values[key] = readFitSlider(input, key);
    });
    return values;
  };
  const refreshLabel = (key, input, valueNode) => {
    if (valueNode) {
      valueNode.textContent = formatFitSliderValue(key, readFitSlider(input, key));
    }
  };

  sliders.forEach(([key, input, valueNode]) => {
    input.addEventListener("input", () => refreshLabel(key, input, valueNode));
    input.addEventListener("change", () => {
      refreshLabel(key, input, valueNode);
      saveFitSliderValues(currentValues());
    });
  });

  if (el.fitSlidersResetButton) {
    el.fitSlidersResetButton.addEventListener("click", () => {
      sliders.forEach(([key, input, valueNode]) => {
        input.value = String(FIT_SLIDER_DEFAULTS[key]);
        refreshLabel(key, input, valueNode);
      });
      saveFitSliderValues({ ...FIT_SLIDER_DEFAULTS });
      setStatus("Fit adjustments reset to defaults.");
    });
  }
}

let sharedHyphenator = null;

// Built on first use: parsing the patterns takes a few milliseconds.
function getHyphenator() {
  if (!sharedHyphenator) {
    sharedHyphenator = createHyphenator();
  }
  return sharedHyphenator;
}

function loadEvenSizesEnabled() {
  try {
    if (typeof localStorage === "undefined") {
      return false;
    }
    return localStorage.getItem(EVEN_SIZES_STORAGE_KEY) === "true";
  } catch (error) {
    return false;
  }
}

function loadOneStepUndoEnabled() {
  try {
    if (typeof localStorage === "undefined") {
      return true;
    }
    return localStorage.getItem(ONE_STEP_UNDO_STORAGE_KEY) !== "false";
  } catch (error) {
    return true;
  }
}

function saveOneStepUndoEnabled(enabled) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(ONE_STEP_UNDO_STORAGE_KEY, enabled ? "true" : "false");
    }
  } catch (error) {
    console.log("Could not save the One-Step Undo setting.", error);
  }
}

function saveEvenSizesEnabled(enabled) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(EVEN_SIZES_STORAGE_KEY, enabled ? "true" : "false");
    }
  } catch (error) {
    console.log("Could not save the Even Sizes setting.", error);
  }
}

function loadHyphenateEnabled() {
  try {
    if (typeof localStorage === "undefined") {
      return true;
    }
    return localStorage.getItem(HYPHENATE_STORAGE_KEY) !== "false";
  } catch (error) {
    return true;
  }
}

function saveHyphenateEnabled(enabled) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(HYPHENATE_STORAGE_KEY, enabled ? "true" : "false");
    }
  } catch (error) {
    console.log("Could not save the Hyphenate setting.", error);
  }
}

function loadShapeFitEnabled() {
  try {
    if (typeof localStorage === "undefined") {
      return true;
    }
    return localStorage.getItem(SHAPE_FIT_STORAGE_KEY) !== "false";
  } catch (error) {
    return true;
  }
}

function saveShapeFitEnabled(enabled) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(SHAPE_FIT_STORAGE_KEY, enabled ? "true" : "false");
    }
  } catch (error) {
    console.log("Could not save the Shape Fit setting.", error);
  }
}

function getIgnorePrefix() {
  return normalizeIgnorePrefix(state.ignorePrefix || DEFAULT_IGNORE_PREFIX);
}

function getPrefixPresetSets() {
  return Array.isArray(state.prefixPresetSets) ? state.prefixPresetSets : [];
}

function loadPrefixPresetSetState() {
  try {
    if (typeof localStorage === "undefined") {
      return { sets: [], activeId: "", hasStoredSets: false };
    }

    const rawSets = localStorage.getItem(PREFIX_PRESET_SETS_STORAGE_KEY);
    const rawActiveId = localStorage.getItem(ACTIVE_PREFIX_PRESET_SET_STORAGE_KEY);
    const parsedSets = rawSets ? JSON.parse(rawSets) : [];
    const uniqueIds = new Set();
    const sets = (Array.isArray(parsedSets) ? parsedSets : [])
      .map((presetSet, index) => sanitizePrefixPresetSetRecord(
        presetSet,
        getDefaultPrefixPresetSetName(index + 1)
      ))
      .filter((presetSet) => {
        if (uniqueIds.has(presetSet.id)) {
          return false;
        }

        uniqueIds.add(presetSet.id);
        return true;
      });

    return {
      sets,
      activeId: typeof rawActiveId === "string" ? rawActiveId.trim() : "",
      hasStoredSets: rawSets !== null
    };
  } catch (error) {
    return { sets: [], activeId: "", hasStoredSets: false };
  }
}

function savePrefixPresetSetState() {
  try {
    if (typeof localStorage === "undefined") {
      return;
    }

    const sets = getPrefixPresetSets().map((presetSet, index) => sanitizePrefixPresetSetRecord(
      presetSet,
      getDefaultPrefixPresetSetName(index + 1)
    ));
    localStorage.setItem(PREFIX_PRESET_SETS_STORAGE_KEY, JSON.stringify(sets));

    if (state.activePrefixPresetSetId) {
      localStorage.setItem(ACTIVE_PREFIX_PRESET_SET_STORAGE_KEY, state.activePrefixPresetSetId);
    } else {
      localStorage.removeItem(ACTIVE_PREFIX_PRESET_SET_STORAGE_KEY);
    }
  } catch (error) {
    // Ignore storage failures in older Photoshop/UXP environments.
  }
}

function getActivePrefixPresetSetIndex() {
  const presetSets = getPrefixPresetSets();
  if (!presetSets.length) {
    return -1;
  }

  const activeIndex = presetSets.findIndex((presetSet) => presetSet.id === state.activePrefixPresetSetId);
  return activeIndex >= 0 ? activeIndex : 0;
}

function getActivePrefixPresetSet() {
  const activeIndex = getActivePrefixPresetSetIndex();
  return activeIndex >= 0 ? getPrefixPresetSets()[activeIndex] : null;
}

function hasPrefixPresetSetName(name, excludeId = "") {
  const normalizedName = (name || "").trim().toLowerCase();
  if (!normalizedName) {
    return false;
  }

  return getPrefixPresetSets().some((presetSet) => (
    presetSet.id !== excludeId &&
    ((presetSet.name || "").trim().toLowerCase() === normalizedName)
  ));
}

function createNextPrefixPresetSetName() {
  let index = 1;
  let candidate = getDefaultPrefixPresetSetName(index);

  while (hasPrefixPresetSetName(candidate)) {
    index += 1;
    candidate = getDefaultPrefixPresetSetName(index);
  }

  return candidate;
}

function setPrefixPresetDraftDirty(nextDirty) {
  state.prefixPresetSetDirty = Boolean(nextDirty);
  refreshPrefixPresetSetUI();
}

function togglePrefixPresetSetRename(forceOpen) {
  const el = state.elements;
  if (!el || !el.activePresetSetNameButton || !el.activePresetSetNameInput) {
    return;
  }

  const activePresetSet = getActivePrefixPresetSet();
  if (forceOpen && !activePresetSet) {
    state.prefixPresetSetRenameOpen = false;
    el.activePresetSetNameButton.classList.remove("is-hidden");
    el.activePresetSetNameInput.classList.add("is-hidden");
    return;
  }

  const shouldOpen = Boolean(forceOpen);
  state.prefixPresetSetRenameOpen = shouldOpen;
  el.activePresetSetNameButton.classList.toggle("is-hidden", shouldOpen);
  el.activePresetSetNameInput.classList.toggle("is-hidden", !shouldOpen);

  if (shouldOpen) {
    el.activePresetSetNameInput.value = activePresetSet ? activePresetSet.name : "";
    el.activePresetSetNameInput.focus();
    el.activePresetSetNameInput.select();
  } else {
    el.activePresetSetNameInput.value = activePresetSet ? activePresetSet.name : "";
  }
}

function toggleDeletePresetSetConfirm(forceOpen) {
  const el = state.elements;
  if (!el || !el.deletePresetSetConfirmOverlay) {
    return;
  }

  const presetSets = getPrefixPresetSets();
  if (forceOpen && !presetSets.length) {
    state.deletePresetSetConfirmOpen = false;
    el.deletePresetSetConfirmOverlay.classList.add("is-hidden");
    return;
  }

  const activePresetSet = getActivePrefixPresetSet();
  state.deletePresetSetConfirmOpen = Boolean(forceOpen);
  el.deletePresetSetConfirmOverlay.classList.toggle("is-hidden", !state.deletePresetSetConfirmOpen);

  if (el.deletePresetSetConfirmMessage) {
    const setName = activePresetSet ? activePresetSetNameOrDefault(activePresetSet) : DEFAULT_PREFIX_PRESET_SET_NAME;
    el.deletePresetSetConfirmMessage.textContent = `Remove set "${setName}"?`;
  }
}

function refreshPrefixPresetSetUI() {
  const el = state.elements;
  if (!el) {
    return;
  }

  const presetSets = getPrefixPresetSets();
  const activePresetSet = getActivePrefixPresetSet();

  if (el.prefixPresetSetSelect) {
    el.prefixPresetSetSelect.innerHTML = buildSelectOptions(
      presetSets.length
        ? presetSets.map((presetSet) => ({
          value: presetSet.id,
          label: presetSet.name
        }))
        : [{ value: "", label: "No saved sets" }],
      activePresetSet ? activePresetSet.id : ""
    );

    if (activePresetSet) {
      el.prefixPresetSetSelect.value = activePresetSet.id;
    }
    el.prefixPresetSetSelect.disabled = !presetSets.length;
  }

  if (el.activePresetSetNameButton) {
    el.activePresetSetNameButton.textContent = activePresetSet ? activePresetSetNameOrDefault(activePresetSet) : "No active set";
    el.activePresetSetNameButton.title = activePresetSet
      ? `Click to rename "${activePresetSetNameOrDefault(activePresetSet)}".`
      : "Create or select a set first.";
    el.activePresetSetNameButton.disabled = !activePresetSet;
  }

  if (el.activePresetSetNameInput) {
    el.activePresetSetNameInput.value = activePresetSet ? activePresetSetNameOrDefault(activePresetSet) : "";
  }

  if (el.saveCurrentPresetSetButton) {
    el.saveCurrentPresetSetButton.disabled = !activePresetSet || !state.prefixPresetSetDirty;
  }

  if (el.removeCurrentPresetSetButton) {
    el.removeCurrentPresetSetButton.disabled = !Array.isArray(state.prefixPresets) || !state.prefixPresets.length;
  }

  if (el.deletePresetSetButton) {
    el.deletePresetSetButton.disabled = !presetSets.length;
    el.deletePresetSetButton.classList.toggle("is-hidden", state.deletePresetSetConfirmOpen && presetSets.length > 0);
  }

  togglePrefixPresetSetRename(state.prefixPresetSetRenameOpen);
  toggleDeletePresetSetConfirm(state.deletePresetSetConfirmOpen);
}

function saveCurrentPrefixPresetsToActiveSet() {
  ensurePrefixPresetSetsInitialized();

  const presetSets = getPrefixPresetSets().slice();
  let activeIndex = getActivePrefixPresetSetIndex();

  if (activeIndex < 0) {
    setStatus("There is no active set to save to. Create or select a set first.", true);
    return false;
  }

  const currentSet = presetSets[activeIndex];
  presetSets[activeIndex] = sanitizePrefixPresetSetRecord(
    {
      ...currentSet,
      presets: state.prefixPresets
    },
    currentSet.name || getDefaultPrefixPresetSetName(activeIndex + 1)
  );

  state.prefixPresetSets = presetSets;
  state.activePrefixPresetSetId = presetSets[activeIndex].id;
  state.prefixPresetSetDirty = false;
  savePrefixPresetSetState();
  refreshPrefixPresetSetUI();
  setStatus(`Saved to "${presetSets[activeIndex].name}".`, false);
  return true;
}

function applyPrefixPresetSet(setId, options = {}) {
  ensurePrefixPresetSetsInitialized();

  const presetSets = getPrefixPresetSets();
  const targetPresetSet = presetSets.find((presetSet) => presetSet.id === setId) || presetSets[0];
  if (!targetPresetSet) {
    state.activePrefixPresetSetId = "";
    state.prefixPresetSetDirty = Boolean(state.prefixPresetSetDirty && Array.isArray(state.prefixPresets) && state.prefixPresets.length);
    state.prefixPresetSetRenameOpen = false;
    state.deletePresetSetConfirmOpen = false;
    refreshPrefixPresetSetUI();
    renderPrefixPresetRows();
    syncEntriesFromScript();
    refreshEntryUI();
    return false;
  }

  const conflictingPreset = findPresetConflictForIgnorePrefix(
    getIgnorePrefix(),
    -1,
    targetPresetSet.presets
  );
  if (conflictingPreset) {
    refreshPrefixPresetSetUI();
    setStatus(
      `Preset set "${targetPresetSet.name}" uses "${conflictingPreset.trigger}" which conflicts with the current ignore prefix. Change one of them first.`,
      true
    );
    return false;
  }

  const discardedChanges = state.prefixPresetSetDirty;
  state.activePrefixPresetSetId = targetPresetSet.id;
  state.prefixPresets = sanitizePrefixPresets(targetPresetSet.presets, true);
  state.prefixPresetSetDirty = false;
  state.activePrefixPresetIndex = Math.max(
    0,
    Math.min(Number(state.activePrefixPresetIndex) || 0, Math.max(0, state.prefixPresets.length - 1))
  );
  savePrefixPresetSetState();
  state.prefixPresetSetRenameOpen = false;
  state.deletePresetSetConfirmOpen = false;
  refreshPrefixPresetSetUI();
  closeFontPicker();
  renderPrefixPresetRows();
  syncEntriesFromScript();
  refreshEntryUI();

  if (!options.silent) {
    setStatus(
      discardedChanges
        ? `Loaded preset set "${targetPresetSet.name}". Unsaved changes from the previous draft were discarded.`
        : `Loaded preset set "${targetPresetSet.name}".`,
      false
    );
  }

  return true;
}

function createPrefixPresetSetFromCurrent() {
  ensurePrefixPresetSetsInitialized();

  const nextName = createNextPrefixPresetSetName();
  const nextPresetSet = sanitizePrefixPresetSetRecord({
    name: nextName,
    presets: state.prefixPresets
  }, nextName);

  state.prefixPresetSets = [...getPrefixPresetSets(), nextPresetSet];
  state.activePrefixPresetSetId = nextPresetSet.id;
  state.prefixPresets = sanitizePrefixPresets(nextPresetSet.presets, true);
  state.prefixPresetSetDirty = false;
  state.activePrefixPresetIndex = Math.max(
    0,
    Math.min(Number(state.activePrefixPresetIndex) || 0, Math.max(0, state.prefixPresets.length - 1))
  );
  savePrefixPresetSetState();
  state.prefixPresetSetRenameOpen = false;
  state.deletePresetSetConfirmOpen = false;
  refreshPrefixPresetSetUI();
  closeFontPicker();
  renderPrefixPresetRows();
  syncEntriesFromScript();
  refreshEntryUI();
  setStatus(`Created preset set "${nextName}".`, false);
}

function renameActivePrefixPresetSet(nextName) {
  ensurePrefixPresetSetsInitialized();

  const activePresetSet = getActivePrefixPresetSet();
  if (!activePresetSet) {
    return false;
  }

  const normalizedName = typeof nextName === "string" ? nextName.trim() : "";
  if (!normalizedName) {
    state.prefixPresetSetRenameOpen = false;
    state.deletePresetSetConfirmOpen = false;
    refreshPrefixPresetSetUI();
    return false;
  }

  if (hasPrefixPresetSetName(normalizedName, activePresetSet.id)) {
    setStatus(`Preset set "${normalizedName}" already exists. Choose a different name.`, true);
    const el = state.elements;
    if (el && el.activePresetSetNameInput) {
      el.activePresetSetNameInput.focus();
      el.activePresetSetNameInput.select();
    }
    return false;
  }

  if (normalizedName === activePresetSet.name) {
    state.prefixPresetSetRenameOpen = false;
    state.deletePresetSetConfirmOpen = false;
    refreshPrefixPresetSetUI();
    return true;
  }

  const presetSets = getPrefixPresetSets().slice();
  const activeIndex = getActivePrefixPresetSetIndex();
  presetSets[activeIndex] = sanitizePrefixPresetSetRecord(
    {
      ...presetSets[activeIndex],
      name: normalizedName
    },
    normalizedName
  );
  state.prefixPresetSets = presetSets;
  state.activePrefixPresetSetId = presetSets[activeIndex].id;
  state.prefixPresetSetRenameOpen = false;
  state.deletePresetSetConfirmOpen = false;
  savePrefixPresetSetState();
  refreshPrefixPresetSetUI();
  setStatus(`Renamed preset set to "${normalizedName}".`, false);
  return true;
}

function clearCurrentPrefixPresetDraft() {
  closeFontPicker();
  state.prefixPresets = [];
  state.activePrefixPresetIndex = 0;
  state.prefixPresetSetRenameOpen = false;
  state.deletePresetSetConfirmOpen = false;
  renderPrefixPresetRows();
  syncEntriesFromScript();
  refreshEntryUI();
  setPrefixPresetDraftDirty(true);
  setStatus("Cleared the current font set draft. Save it if you want to keep the empty version.", false);
}

function deleteActivePrefixPresetSet() {
  ensurePrefixPresetSetsInitialized();

  const presetSets = getPrefixPresetSets();
  if (!presetSets.length) {
    state.deletePresetSetConfirmOpen = false;
    refreshPrefixPresetSetUI();
    setStatus("There are no saved sets to delete.", true);
    return false;
  }

  const activeIndex = getActivePrefixPresetSetIndex();
  const deletedPresetSet = presetSets[activeIndex];
  const nextPresetSets = presetSets.filter((_, presetSetIndex) => presetSetIndex !== activeIndex);
  const nextActiveIndex = Math.max(0, Math.min(activeIndex, nextPresetSets.length - 1));

  state.prefixPresetSets = nextPresetSets;
  if (nextPresetSets.length) {
    state.activePrefixPresetSetId = nextPresetSets[nextActiveIndex].id;
    state.prefixPresets = sanitizePrefixPresets(nextPresetSets[nextActiveIndex].presets, true);
    state.prefixPresetSetDirty = false;
    state.activePrefixPresetIndex = Math.max(
      0,
      Math.min(Number(state.activePrefixPresetIndex) || 0, Math.max(0, state.prefixPresets.length - 1))
    );
  } else {
    state.activePrefixPresetSetId = "";
    state.prefixPresetSetDirty = false;
    state.activePrefixPresetIndex = Math.max(
      0,
      Math.min(Number(state.activePrefixPresetIndex) || 0, Math.max(0, state.prefixPresets.length - 1))
    );
  }
  savePrefixPresetSetState();
  state.prefixPresetSetRenameOpen = false;
  state.deletePresetSetConfirmOpen = false;
  refreshPrefixPresetSetUI();
  closeFontPicker();
  renderPrefixPresetRows();
  syncEntriesFromScript();
  refreshEntryUI();
  setStatus(
    nextPresetSets.length
      ? `Deleted preset set "${deletedPresetSet.name}".`
      : `Deleted preset set "${deletedPresetSet.name}". No saved sets remain.`,
    false
  );
  return true;
}

function getPrefixPresets() {
  return sanitizePrefixPresets(state.prefixPresets);
}

function findPresetConflictForIgnorePrefix(ignorePrefix, excludeIndex = -1, presets = state.prefixPresets) {
  const normalizedIgnorePrefix = normalizeIgnorePrefix(ignorePrefix);
  return (Array.isArray(presets) ? presets : []).find((preset, presetIndex) => (
    presetIndex !== excludeIndex &&
    normalizePresetTrigger(preset && preset.trigger) === normalizedIgnorePrefix
  )) || null;
}

function refreshIgnorePrefixUI() {
  const el = state.elements;
  if (!el) {
    return;
  }

  const ignorePrefix = getIgnorePrefix();

  if (el.ignorePrefixInput) {
    el.ignorePrefixInput.value = ignorePrefix;
  }

  if (el.scriptIgnoreHint) {
    el.scriptIgnoreHint.innerHTML = `Lines starting with <code>${escapeHtml(ignorePrefix)}</code> are ignored. <code>#$#3</code> or <code>#%#3</code> starts page 3. <code>*word*</code> is bold. A prefix line like <code>$</code> or <code>$ #FFFFFF</code> switches font and color for the lines below.`;
  }
}

function trySetIgnorePrefix(nextValue) {
  const normalizedIgnorePrefix = normalizeIgnorePrefix(nextValue);
  const conflictingPreset = findPresetConflictForIgnorePrefix(normalizedIgnorePrefix);

  if (conflictingPreset) {
    refreshIgnorePrefixUI();
    setStatus(`Ignore prefix "${normalizedIgnorePrefix}" is already being used by a font preset. Choose a different ignore prefix first.`, true);
    return false;
  }

  state.ignorePrefix = normalizedIgnorePrefix;
  refreshIgnorePrefixUI();
  syncEntriesFromScript();
  refreshEntryUI();
  setStatus(`Ignore prefix set to "${normalizedIgnorePrefix}".`, false);
  return true;
}

function ensurePrefixPresetsInitialized() {
  ensurePrefixPresetSetsInitialized();
  state.prefixPresets = sanitizePrefixPresets(state.prefixPresets, true);
  state.prefixPresetsInitialized = true;
}

function ensurePrefixPresetSetsInitialized() {
  if (state.prefixPresetSetsInitialized) {
    state.prefixPresetSets = getPrefixPresetSets().map((presetSet, index) => sanitizePrefixPresetSetRecord(
      presetSet,
      getDefaultPrefixPresetSetName(index + 1)
    ));

    if (!state.prefixPresetSets.length) {
      state.activePrefixPresetSetId = "";
      if (!Array.isArray(state.prefixPresets)) {
        state.prefixPresets = [];
        state.prefixPresetSetDirty = false;
      }
      return;
    }

    const activePresetSet = getActivePrefixPresetSet() || state.prefixPresetSets[0];
    if (!activePresetSet) {
      state.activePrefixPresetSetId = "";
      return;
    }

    state.activePrefixPresetSetId = activePresetSet.id;
    if (!Array.isArray(state.prefixPresets)) {
      state.prefixPresets = sanitizePrefixPresets(activePresetSet.presets, true);
      state.prefixPresetSetDirty = false;
    }
    return;
  }

  const { sets, activeId, hasStoredSets } = loadPrefixPresetSetState();
  if (sets.length) {
    state.prefixPresetSets = sets;
    state.activePrefixPresetSetId = activeId;
  } else if (hasStoredSets) {
    state.prefixPresetSets = [];
    state.activePrefixPresetSetId = "";
  } else {
    const initialPresets = Array.isArray(state.prefixPresets) && state.prefixPresets.length
      ? state.prefixPresets
      : cloneDefaultPrefixPresets();
    const initialPresetSet = sanitizePrefixPresetSetRecord({
      name: getDefaultPrefixPresetSetName(1),
      presets: initialPresets
    }, getDefaultPrefixPresetSetName(1));
    state.prefixPresetSets = [initialPresetSet];
    state.activePrefixPresetSetId = initialPresetSet.id;
  }

  const activePresetSet = getActivePrefixPresetSet() || state.prefixPresetSets[0] || null;
  if (activePresetSet) {
    state.activePrefixPresetSetId = activePresetSet.id;
    state.prefixPresets = sanitizePrefixPresets(activePresetSet.presets, true);
  } else {
    state.activePrefixPresetSetId = "";
    state.prefixPresets = sanitizePrefixPresets(state.prefixPresets, true);
  }
  state.prefixPresetSetDirty = false;
  state.prefixPresetSetRenameOpen = false;
  state.prefixPresetSetsInitialized = true;
  savePrefixPresetSetState();
}

function syncDefaultFontButton() {
  const button = state.elements && state.elements.fontNameButton;
  if (!button) {
    return;
  }

  const fontValue = (state.defaultFontName || DEFAULT_FONT_NAME).trim();
  button.dataset.value = fontValue;
  button.textContent = getFontOptionLabel(fontValue);
}

function openFontPicker(target) {
  const el = state.elements;
  if (!el || !el.inlineFontPickerPanel) {
    return;
  }

  state.fontPickerTarget = target;
  el.inlineFontPickerPanel.classList.remove("is-hidden");
  el.inlineFontPickerTitle.textContent = target && target.type === "preset"
    ? `Choose Font For ${state.prefixPresets[target.index] ? state.prefixPresets[target.index].trigger || "Preset" : "Preset"}`
    : "Choose Default Font";
  el.inlineFontPickerStatus.textContent = "Loading installed fonts...";
  el.inlineFontPickerList.innerHTML = "";
  el.inlineFontPickerSearchInput.value = "";
  el.inlineFontPickerSearchInput.focus();

  if (state.fontOptions) {
    renderFontPickerList();
    return;
  }

  if (state.fontPickerLoading) {
    return;
  }

  state.fontPickerLoading = true;
  setTimeout(() => {
    try {
      getFontOptions();
      syncDefaultFontButton();
      renderPrefixPresetRows();
    } finally {
      state.fontPickerLoading = false;
      renderFontPickerList();
    }
  }, 0);
}

function closeFontPicker() {
  const el = state.elements;
  if (!el || !el.inlineFontPickerPanel) {
    return;
  }

  state.fontPickerTarget = null;
  el.inlineFontPickerPanel.classList.add("is-hidden");
}

function renderFontPickerList() {
  const el = state.elements;
  if (!el || !el.inlineFontPickerList || !el.inlineFontPickerStatus) {
    return;
  }

  const fontOptions = state.fontOptions || [];
  if (!fontOptions.length) {
    el.inlineFontPickerStatus.textContent = state.fontPickerLoading
      ? "Loading installed fonts..."
      : "No fonts were found.";
    el.inlineFontPickerList.innerHTML = "";
    return;
  }

  const query = (el.inlineFontPickerSearchInput.value || "").trim().toLowerCase();
  const filtered = fontOptions
    .filter((option) => !query || option.label.toLowerCase().includes(query) || option.value.toLowerCase().includes(query))
    .slice(0, 120);

  el.inlineFontPickerStatus.textContent = `${filtered.length} shown${query ? " | filtered" : ""}`;
  el.inlineFontPickerList.innerHTML = "";

  filtered.forEach((option) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "font-picker-option";
    button.title = option.value;
    button.style.display = "block";
    button.style.width = "100%";

    const label = document.createElement("div");
    label.className = "font-picker-option-label";
    label.textContent = option.label;
    button.appendChild(label);

    if (option.value && option.value !== option.label) {
      const meta = document.createElement("div");
      meta.className = "font-picker-option-meta";
      meta.textContent = option.value;
      button.appendChild(meta);
    }

    button.addEventListener("click", () => {
      applyFontPickerSelection(option.value);
    });
    el.inlineFontPickerList.appendChild(button);
  });
}

function applyFontPickerSelection(fontValue) {
  const target = state.fontPickerTarget;
  if (!target) {
    return;
  }

  if (target.type === "default") {
    state.defaultFontName = fontValue;
    syncDefaultFontButton();
  } else if (target.type === "preset" && target.index >= 0 && target.index < state.prefixPresets.length) {
    updatePrefixPreset(target.index, {
      fontName: fontValue
    });
    renderPrefixPresetRows();
  }

  closeFontPicker();
}

function renderPrefixPresetRows() {
  const container = state.elements && state.elements.presetRows;
  if (!container) {
    return;
  }

  if (!state.prefixPresetsInitialized) {
    ensurePrefixPresetsInitialized();
  }

  container.innerHTML = "";

  if (!Array.isArray(state.prefixPresets) || !state.prefixPresets.length) {
    const emptyState = document.createElement("div");
    emptyState.className = "preset-empty";
    emptyState.textContent = "No prefix presets yet. Add one to switch fonts with a symbol line like $.";
    container.appendChild(emptyState);
    return;
  }

  const maxIndex = state.prefixPresets.length - 1;
  state.activePrefixPresetIndex = Math.max(0, Math.min(Number(state.activePrefixPresetIndex) || 0, maxIndex));

  state.prefixPresets.forEach((preset, index) => {
    container.appendChild(buildPrefixPresetRow(preset, index));
  });
}

// One prefix row: symbol, font (with its leading underneath), Copy style,
// and remove. The row last worked on is outlined.
function buildPrefixPresetRow(preset, index) {
  const row = document.createElement("div");
  row.className = index === state.activePrefixPresetIndex ? "preset-row is-active" : "preset-row";

  const triggerInput = document.createElement("input");
  triggerInput.type = "text";
  triggerInput.maxLength = 1;
  triggerInput.className = "preset-row-trigger";
  triggerInput.value = preset.trigger || "";
  triggerInput.placeholder = "$";
  triggerInput.title = "Prefix symbol";
  triggerInput.setAttribute("aria-label", `Prefix symbol for row ${index + 1}`);
  triggerInput.addEventListener("input", () => {
    state.activePrefixPresetIndex = index;
    const previousTrigger = normalizePresetTrigger(state.prefixPresets[index] && state.prefixPresets[index].trigger);
    const nextTrigger = normalizePresetTrigger(triggerInput.value);
    const ignorePrefix = getIgnorePrefix();

    if (nextTrigger && nextTrigger === ignorePrefix) {
      triggerInput.value = previousTrigger;
      setStatus(`Font prefix "${nextTrigger}" is already being used as the ignore prefix. Choose a different prefix first.`, true);
      return;
    }

    triggerInput.value = nextTrigger;
    updatePrefixPreset(index, { trigger: nextTrigger });
  });

  const hasOwnLeading = preset.leadingPercent !== null && preset.leadingPercent !== undefined;
  const fontButton = document.createElement("button");
  fontButton.type = "button";
  fontButton.className = "preset-row-font";
  // The leading stays in the tooltip only; the row shows just the font name.
  fontButton.title = `${preset.fontName || DEFAULT_FONT_NAME}${hasOwnLeading ? ` | ${preset.leadingPercent}% leading (copied)` : " | Global leading"}`;
  const fontName = document.createElement("span");
  fontName.className = "preset-row-font-name";
  fontName.textContent = getFontOptionLabel(preset.fontName || DEFAULT_FONT_NAME);
  fontButton.appendChild(fontName);
  fontButton.addEventListener("click", () => {
    state.activePrefixPresetIndex = index;
    openFontPicker({ type: "preset", index });
  });

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "mini-button preset-row-copy";
  copyButton.textContent = "Copy";
  copyButton.title = "Copy the font and leading of the selected text layer";
  copyButton.addEventListener("click", () => {
    state.activePrefixPresetIndex = index;
    copyCurrentTextStyleToPreset(index);
  });

  const removeButton = document.createElement("button");
  removeButton.type = "button";
  removeButton.className = "mini-button preset-row-remove";
  removeButton.textContent = "\u2715";
  removeButton.title = "Remove this prefix";
  removeButton.setAttribute("aria-label", `Remove prefix ${preset.trigger || index + 1}`);
  removeButton.addEventListener("click", () => {
    removePrefixPresetRow(index);
  });

  // Photoshop ignores text-align in inputs, so a centering box holds a
  // narrow input to keep the symbol in the middle.
  const triggerChip = document.createElement("div");
  triggerChip.className = "preset-row-trigger-chip";
  triggerChip.appendChild(triggerInput);
  triggerChip.addEventListener("click", () => triggerInput.focus());
  row.appendChild(triggerChip);
  row.appendChild(fontButton);
  row.appendChild(copyButton);
  row.appendChild(removeButton);
  return row;
}

function refreshQuickMarkUI() {
  if (state.elements && state.elements.autoMarkToggleButton) {
    state.elements.autoMarkToggleButton.textContent = "Auto";
    state.elements.autoMarkToggleButton.title = `Auto Mark ${state.autoMarkEnabled ? "On" : "Off"}`;
    state.elements.autoMarkToggleButton.classList.toggle("sequence-button-auto-off", !state.autoMarkEnabled);
  }
}

function getSequenceInterStepDelayMs(index) {
  if ((index + 1) % SEQUENCE_TEXT_ENGINE_COOLDOWN_EVERY === 0) {
    return SEQUENCE_TEXT_ENGINE_COOLDOWN_MS;
  }

  return SEQUENCE_STEP_DELAY_MS;
}

function ensureQuickMarkPolling() {
  if (state.quickMarkPollTimer || !state.autoMarkEnabled) {
    return;
  }

  state.quickMarkPollTimer = setInterval(() => {
    pollQuickMarkSelection().catch(() => {});
  }, 450);

  pollQuickMarkSelection().catch(() => {});
}

function stopQuickMarkPolling() {
  if (!state.quickMarkPollTimer) {
    return;
  }

  clearInterval(state.quickMarkPollTimer);
  state.quickMarkPollTimer = null;
}

function buildMarkedSelectionChannelName() {
  return `CBL Mark ${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function getDocumentChannelByName(doc, channelName) {
  if (!doc || !channelName) {
    return null;
  }

  try {
    return doc.channels.getByName(channelName);
  } catch (error) {
    return null;
  }
}

async function saveMarkedSelectionChannel(doc) {
  if (!doc || !doc.selection) {
    throw new Error("Photoshop could not access the current selection.");
  }

  const channelName = buildMarkedSelectionChannelName();
  await core.executeAsModal(async () => {
    await doc.selection.save(channelName);
    const savedChannel = getDocumentChannelByName(doc, channelName);
    if (savedChannel) {
      savedChannel.visible = false;
    }
    ensureCompositeChannelsActive(doc);
  }, {
    commandName: "Save Marked Bubble",
    interactive: true
  });

  return channelName;
}

async function removeMarkedSelectionChannel(selection) {
  if (!selection || !selection.channelName || !selection.documentKey) {
    return false;
  }

  const doc = findOpenDocumentByKey(selection.documentKey);
  if (!doc) {
    return false;
  }

  if (!getDocumentChannelByName(doc, selection.channelName)) {
    return false;
  }

  await core.executeAsModal(async () => {
    const liveChannel = getDocumentChannelByName(doc, selection.channelName);
    if (!liveChannel) {
      return;
    }

    liveChannel.visible = false;
    await liveChannel.remove();
    ensureCompositeChannelsActive(doc);
  }, {
    commandName: "Remove Marked Bubble",
    interactive: true
  });

  return true;
}

async function removeMarkedSelectionChannels(selections) {
  if (!Array.isArray(selections) || !selections.length) {
    return;
  }

  for (const selection of selections) {
    try {
      await removeMarkedSelectionChannel(selection);
    } catch (error) {
      console.log("Could not remove a saved marked bubble selection.", error);
    }
  }
}

function getSelectionSignature(selectionInfo) {
  if (!selectionInfo || !selectionInfo.hasSelection || !selectionInfo.bounds) {
    return "";
  }

  const bounds = selectionInfo.bounds;
  return [
    selectionInfo.documentKey || "",
    Math.round(bounds.left),
    Math.round(bounds.top),
    Math.round(bounds.right),
    Math.round(bounds.bottom)
  ].join(":");
}

function hasMarkedSelectionSignature(documentKey, selectionSignature) {
  if (!documentKey || !selectionSignature) {
    return false;
  }

  return state.markedSelections.some((selection) =>
    selection &&
    selection.documentKey === documentKey &&
    selection.sourceSignature === selectionSignature
  );
}

async function pollQuickMarkSelection() {
  if (!state.autoMarkEnabled || state.quickMarkPollBusy) {
    return;
  }

  state.quickMarkPollBusy = true;

  try {
    const selectionInfo = readQuickMarkSelectionInfo();
    await maybeAutoMarkSelection(selectionInfo);
    refreshQuickMarkUI();
  } finally {
    state.quickMarkPollBusy = false;
  }
}

async function clearSelectionOutsideModalIfPresent(doc, reason = "") {
  if (!doc || !doc.selection) {
    return false;
  }

  let hasSelection = false;
  try {
    hasSelection = Boolean(doc.selection.bounds);
  } catch (error) {
    hasSelection = false;
  }

  if (!hasSelection) {
    return false;
  }

  await core.executeAsModal(async () => {
    try {
      await doc.selection.deselect();
    } catch (error) {
      console.log("Could not clear the active selection before text placement.", error);
    }
    ensureCompositeChannelsActive(doc);
  }, {
    commandName: reason ? `Clear Selection (${reason})` : "Clear Selection",
    interactive: true
  });

  pushTextCreationTrace(
    reason ? `outer-deselect ${reason}` : "outer-deselect",
    "selection cleared before preflight"
  );
  await waitForMs(TEXT_ENGINE_CLEAR_DELAY_MS);
  return true;
}

async function maybeAutoMarkSelection(selectionInfo) {
  if (!state.autoMarkEnabled || state.isBusy) {
    return;
  }

  const selectionSignature = getSelectionSignature(selectionInfo);

  if (!selectionSignature) {
    state.autoMarkLastSeenSignature = "";
    state.autoMarkLastProcessedSignature = "";
    state.autoMarkAwaitingClear = false;
    return;
  }

  if (hasMarkedSelectionSignature(selectionInfo.documentKey, selectionSignature)) {
    state.autoMarkLastSeenSignature = selectionSignature;
    state.autoMarkLastProcessedSignature = selectionSignature;
    state.autoMarkAwaitingClear = true;
    return;
  }

  if (state.autoMarkAwaitingClear) {
    if (selectionSignature === state.autoMarkLastProcessedSignature) {
      return;
    }

    state.autoMarkAwaitingClear = false;
    state.autoMarkLastSeenSignature = "";
  }

  if (selectionSignature !== state.autoMarkLastSeenSignature) {
    state.autoMarkLastSeenSignature = selectionSignature;
    return;
  }

  if (selectionSignature === state.autoMarkLastProcessedSignature) {
    return;
  }

  try {
    await invokeMarkBubbleAction(selectionSignature);
    state.autoMarkLastProcessedSignature = selectionSignature;
    state.autoMarkAwaitingClear = true;
    if (selectionInfo && selectionInfo.documentKey) {
      const activeDocument = findOpenDocumentByKey(selectionInfo.documentKey);
      if (activeDocument) {
        await clearSelectionOutsideModalIfPresent(activeDocument, "auto-mark");
      }
    }
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    if (!/Selection changed before Auto Mark could save it\./.test(message)) {
      throw error;
    }
  }
}

async function waitForAutoMarkIdle(timeoutMs = 2000) {
  const timeoutAt = Date.now() + Math.max(200, timeoutMs);
  while (state.quickMarkPollBusy && Date.now() < timeoutAt) {
    await waitForMs(TEXT_ENGINE_PREFLIGHT_DELAY_MS);
  }
}

function addPrefixPresetRow() {
  const globalSettings = getSettings();
  state.prefixPresets.push({
    trigger: "",
    fontName: globalSettings.fontName || DEFAULT_FONT_NAME,
    leadingPercent: null
  });
  state.activePrefixPresetIndex = state.prefixPresets.length - 1;
  setPrefixPresetDraftDirty(true);
  renderPrefixPresetRows();
  syncEntriesFromScript();
  refreshEntryUI();
  setStatus(`Added prefix preset ${state.prefixPresets.length}.`, false);
}

function removePrefixPresetRow(index) {
  if (index < 0 || index >= state.prefixPresets.length) {
    return;
  }

  const previousActiveIndex = state.activePrefixPresetIndex;
  state.prefixPresets = state.prefixPresets.filter((_, presetIndex) => presetIndex !== index);
  if (!state.prefixPresets.length) {
    state.activePrefixPresetIndex = 0;
  } else if (index < previousActiveIndex) {
    state.activePrefixPresetIndex = previousActiveIndex - 1;
  } else {
    state.activePrefixPresetIndex = Math.min(previousActiveIndex, state.prefixPresets.length - 1);
  }
  setPrefixPresetDraftDirty(true);
  renderPrefixPresetRows();
  syncEntriesFromScript();
  refreshEntryUI();
  setStatus(`Removed prefix preset ${index + 1}.`, false);
}

function updatePrefixPreset(index, patch) {
  if (index < 0 || index >= state.prefixPresets.length) {
    return false;
  }

  if (patch && Object.prototype.hasOwnProperty.call(patch, "trigger")) {
    const nextTrigger = normalizePresetTrigger(patch.trigger);
    if (nextTrigger && nextTrigger === getIgnorePrefix()) {
      setStatus(`Font prefix "${nextTrigger}" is already being used as the ignore prefix. Choose a different prefix first.`, true);
      return false;
    }
    patch = {
      ...patch,
      trigger: nextTrigger
    };
  }

  state.prefixPresets[index] = {
    ...state.prefixPresets[index],
    ...patch
  };
  setPrefixPresetDraftDirty(true);
  syncEntriesFromScript();
  refreshEntryUI();
  return true;
}

function getCurrentSelectedTextStyleSnapshot() {
  if (!app.documents.length) {
    throw new Error("Open a Photoshop document first.");
  }

  const doc = app.activeDocument;
  if (!doc.activeLayers || !doc.activeLayers.length) {
    throw new Error("Select a text layer first.");
  }

  const layer = doc.activeLayers[0];
  if (!layer || !layer.textItem) {
    throw new Error("Select a text layer first.");
  }

  const fontName = (getLayerFontName(layer) || "").trim();
  if (!fontName) {
    throw new Error("Photoshop did not expose the current layer font.");
  }

  let leadingPercent = null;

  try {
    const size = Number(layer.textItem.characterStyle.size);
    const leading = Number(layer.textItem.characterStyle.leading);
    const useAutoLeading = Boolean(layer.textItem.characterStyle.useAutoLeading);

    if (!useAutoLeading && Number.isFinite(size) && size > 0 && Number.isFinite(leading) && leading > 0) {
      leadingPercent = normalizeLeadingPercent((leading / size) * 100, null);
    }
  } catch (error) {
    console.log("Could not read the selected layer leading.", error);
  }

  return {
    fontName,
    leadingPercent
  };
}

function copyCurrentTextStyleToPreset(index) {
  try {
    const snapshot = getCurrentSelectedTextStyleSnapshot();
    updatePrefixPreset(index, {
      fontName: snapshot.fontName,
      leadingPercent: snapshot.leadingPercent
    });
    renderPrefixPresetRows();
    setStatus(
      `Copied ${snapshot.fontName}${snapshot.leadingPercent !== null ? ` | ${snapshot.leadingPercent}% leading` : ""} into prefix preset ${index + 1}.`,
      false
    );
  } catch (error) {
    setStatus(error.message || String(error), true);
  }
}

async function invokeMarkBubbleAction(expectedSelectionSignature = "") {
  try {
    setBusy(true);
    const result = await markCurrentSelection(expectedSelectionSignature);
    refreshSelectionQueueUI();
    setStatus(result, false);
    return result;
  } catch (error) {
    setStatus(error.message || String(error), true);
    throw error;
  } finally {
    setBusy(false);
  }
}

function requestMarkedSelectionPreview(index) {
  if (state.markedPreviewLocked) {
    return;
  }

  state.desiredHoverPreviewIndex = typeof index === "number" ? index : -1;
  if (!state.hoverPreviewRunning) {
    processMarkedSelectionPreviewQueue().catch((error) => {
      setStatus(error.message || String(error), true);
    });
  }
}

async function waitForMarkedSelectionPreviewIdle() {
  const timeoutAt = Date.now() + 2000;
  while (state.hoverPreviewRunning && Date.now() < timeoutAt) {
    await waitForMs(16);
  }

  return !state.hoverPreviewRunning;
}

async function processMarkedSelectionPreviewQueue() {
  if (state.hoverPreviewRunning) {
    return;
  }

  state.hoverPreviewRunning = true;

  try {
    while (true) {
      const desiredIndex = state.desiredHoverPreviewIndex;
      const activeIndex = state.hoverPreview.documentKey ? state.hoverPreview.activeIndex : -1;

      if (desiredIndex === activeIndex) {
        break;
      }

      if (desiredIndex < 0) {
        await clearMarkedSelectionPreview();
        continue;
      }

      await previewMarkedSelection(desiredIndex);
    }
  } finally {
    state.hoverPreviewRunning = false;

    const activeIndex = state.hoverPreview.documentKey ? state.hoverPreview.activeIndex : -1;
    if (state.desiredHoverPreviewIndex !== activeIndex) {
      processMarkedSelectionPreviewQueue().catch((error) => {
        setStatus(error.message || String(error), true);
      });
    }
  }
}

async function previewMarkedSelection(index) {
  const selection = state.markedSelections[index];
  if (!selection) {
    return;
  }

  if (!app.documents.length) {
    throw new Error("Open a Photoshop document first.");
  }

  const doc = app.activeDocument;
  const documentKey = getDocumentKey(doc);
  if (documentKey !== selection.documentKey) {
    throw new Error(`Switch back to "${selection.documentName}" to preview this marked bubble.`);
  }

  if (state.hoverPreview.activeIndex === index && state.hoverPreview.documentKey === documentKey) {
    return;
  }

  const previousPreview = state.hoverPreview.documentKey ? { ...state.hoverPreview } : null;

  const previewChannelName = await core.executeAsModal(async () => {
    const currentBounds = doc.selection.bounds;
    let restoreChannelName = "";
    const nextPreviewChannelName = `CBL Hover Overlay ${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    if (currentBounds) {
      restoreChannelName = `CBL Hover Restore ${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      try {
        await doc.selection.save(restoreChannelName);
      } catch (error) {
        restoreChannelName = "";
      }
    }

    if (selection.channelName) {
      const savedChannel = getDocumentChannelByName(doc, selection.channelName);
      if (!savedChannel) {
        throw new Error(`Saved selection channel not found: ${selection.channelName}`);
      }

      await doc.selection.load(savedChannel, constants.SelectionType.REPLACE);
    } else {
      await doc.selection.selectRectangle(
        selection.bounds,
        constants.SelectionType.REPLACE,
        0,
        true
      );
    }

    await doc.selection.inverse();
    try {
      await doc.selection.save(nextPreviewChannelName);
    } catch (error) {
      return "";
    }

    let previewChannel = null;
    try {
      previewChannel = doc.channels.getByName(nextPreviewChannelName);
    } catch (error) {
      previewChannel = null;
    }

    if (previewChannel) {
      const SolidColor = app.SolidColor;
      const previewColor = new SolidColor();
      previewColor.rgb.red = 255;
      previewColor.rgb.green = 232;
      previewColor.rgb.blue = 64;

      previewChannel.color = previewColor;
      previewChannel.opacity = 30;
      previewChannel.visible = true;
    }

    if (restoreChannelName) {
      let restoreChannel = null;
      try {
        restoreChannel = doc.channels.getByName(restoreChannelName);
      } catch (error) {
        restoreChannel = null;
      }

      if (restoreChannel) {
        await doc.selection.load(restoreChannel, constants.SelectionType.REPLACE);
        await restoreChannel.remove();
      } else {
        await doc.selection.deselect();
      }
    } else {
      await doc.selection.deselect();
    }

    ensureCompositeChannelsActive(doc);

    return nextPreviewChannelName;
  }, { commandName: "Preview Marked Bubble" });

  state.hoverPreview = {
    activeIndex: index,
    documentKey,
    previewChannelName
  };
  syncMarkedSelectionPreviewState();

  if (previousPreview && previousPreview.previewChannelName && previousPreview.previewChannelName !== previewChannelName) {
    removeMarkedSelectionPreviewOverlay(previousPreview).catch(() => {});
  }
}

async function clearMarkedSelectionPreview() {
  const preview = state.hoverPreview;
  if (!preview.documentKey) {
    return;
  }

  state.hoverPreview = {
    activeIndex: -1,
    documentKey: "",
    previewChannelName: ""
  };
  syncMarkedSelectionPreviewState();

  await removeMarkedSelectionPreviewOverlay(preview);
}

async function removeMarkedSelectionPreviewOverlay(preview) {
  const doc = findOpenDocumentByKey(preview.documentKey);
  if (!doc) {
    return;
  }

  await core.executeAsModal(async () => {
    if (preview.previewChannelName) {
      let previewChannel = null;

      try {
        previewChannel = doc.channels.getByName(preview.previewChannelName);
      } catch (error) {
        previewChannel = null;
      }

      if (previewChannel) {
        previewChannel.visible = false;
        await previewChannel.remove();
      }
    }

    ensureCompositeChannelsActive(doc);
  }, { commandName: "Clear Bubble Preview" });
}

async function clearAllMarkedSelectionPreviewArtifacts() {
  const docs = [];
  try {
    for (let index = 0; index < app.documents.length; index += 1) {
      docs.push(app.documents[index]);
    }
  } catch (error) {
    console.log("Could not enumerate documents while clearing bubble previews.", error);
  }

  for (const doc of docs) {
    if (!doc || !doc.channels) {
      continue;
    }

    await core.executeAsModal(async () => {
      const channelsToRemove = [];
      try {
        for (let index = 0; index < doc.channels.length; index += 1) {
          const channel = doc.channels[index];
          const channelName = String(channel && channel.name || "");
          if (/^CBL Hover (Overlay|Restore)\b/.test(channelName)) {
            channelsToRemove.push(channel);
          }
        }
      } catch (error) {
        console.log("Could not inspect document channels while clearing bubble previews.", error);
      }

      for (const channel of channelsToRemove) {
        try {
          channel.visible = false;
          await channel.remove();
        } catch (error) {
          console.log("Could not remove a stale bubble preview channel.", error);
        }
      }

      ensureCompositeChannelsActive(doc);
    }, { commandName: "Clear All Bubble Previews" });
  }
}

async function placeCurrentEntry() {
  const entry = getCurrentEntry();
  if (!entry) {
    throw new Error("There is no queued string ready to paste.");
  }

  const placementResult = await placeEntryFromCurrentSelection(entry, getSettings(), {
    commandName: "Paste Comic Balloon Text",
    selectionLabel: "The current selection"
  });

  return placementResult.message;
}

// Runs `work` inside an executeAsModal callback so all of its document
// changes (Shape Fit's test renders, box resizing, moves) show up as ONE
// entry in Photoshop's History panel, undone with a single Ctrl+Z. If the
// work fails, its partial changes are rolled back. Falls back to running
// normally when history suspension is unavailable.
async function runAsSingleHistoryStep(executionContext, doc, name, work) {
  const hostControl = executionContext && executionContext.hostControl;
  let suspensionID = null;
  if (loadOneStepUndoEnabled() && hostControl && typeof hostControl.suspendHistory === "function" && doc && doc.id) {
    try {
      suspensionID = await hostControl.suspendHistory({ documentID: doc.id, name });
    } catch (error) {
      console.log("Could not group this action into one History step.", error);
      suspensionID = null;
    }
  }

  let succeeded = false;
  try {
    const result = await work();
    succeeded = true;
    return result;
  } finally {
    if (suspensionID !== null) {
      try {
        await hostControl.resumeHistory(suspensionID, succeeded);
      } catch (error) {
        console.log("Could not finish the grouped History step.", error);
      }
    }
  }
}

async function placeEntryFromCurrentSelection(entry, settings, options = {}) {
  const selectionLabel = options.selectionLabel || "The current selection";
  const commandName = options.commandName || "Paste Comic Balloon Text";
  const traceSource = options.traceSource || "live-selection";
  const snapshot = await getCurrentSelectionSnapshot(
    options.missingSelectionMessage ||
      "Select the inside of a bubble first with Magic Wand or another selection tool."
  );
  const lobes = getSnapshotLobes(snapshot);
  const lobe = chooseLobeForPaste(snapshot.document, lobes);
  const textBounds = getPreparedLobeTextBounds(snapshot, lobe, settings, selectionLabel);
  resetTextCreationTrace(
    `string=${entry && entry.number ? entry.number : "?"} | source=${traceSource} | bounds=${getBoundsDebugLabel(textBounds && textBounds.outerBounds ? textBounds.outerBounds : textBounds)}`
  );
  if (options.clearSelectionFirst) {
    await clearSelectionOutsideModalIfPresent(snapshot.document, traceSource);
  }
  await prepareTextPlacementOutsideModal(snapshot.document, traceSource);

  return core.executeAsModal(
    (executionContext) => runAsSingleHistoryStep(executionContext, snapshot.document, commandName, async () => {
      const clearedSelection = options.preserveActiveSelection
        ? false
        : await clearActiveSelectionIfPresent(snapshot.document);

      return placeEntryInBounds(entry, settings, textBounds, snapshot.document, {
        fitHintSize: options.fitHintSize || 0,
        selectionCleared: clearedSelection
      });
    }),
    { commandName }
  );
}

async function placeEntryFromSavedBounds(entry, settings, doc, savedBounds, options = {}) {
  const selectionLabel = options.selectionLabel || "Marked bubble";
  const commandName = options.commandName || "Paste Comic Balloon Text";
  const traceSource = options.traceSource || "saved-bounds";
  if (!savedBounds) {
    throw new Error(`${selectionLabel} is missing its saved bounds.`);
  }

  const textBounds = getPreparedTextBounds(cloneBounds(savedBounds), settings, selectionLabel);
  textBounds.shapeProfile = options.shapeProfile || null;
  resetTextCreationTrace(
    `string=${entry && entry.number ? entry.number : "?"} | source=${traceSource} | bounds=${getBoundsDebugLabel(textBounds && textBounds.outerBounds ? textBounds.outerBounds : textBounds)}`
  );
  if (options.clearSelectionFirst) {
    await clearSelectionOutsideModalIfPresent(doc, traceSource);
  }
  if (!options.skipPrepareOutsideModal) {
    await prepareTextPlacementOutsideModal(doc, traceSource);
  }

  return core.executeAsModal(
    (executionContext) => runAsSingleHistoryStep(executionContext, doc, commandName, async () => {
      const clearedSelection = options.preserveActiveSelection
        ? false
        : await clearActiveSelectionIfPresent(doc);

      return placeEntryInBounds(entry, settings, textBounds, doc, {
        fitHintSize: options.fitHintSize || 0,
        selectionCleared: clearedSelection
      });
    }),
    { commandName }
  );
}

async function markCurrentSelection(expectedSelectionSignature = "") {
  const snapshot = await getCurrentSelectionSnapshot();
  const snapshotSignature = getSelectionSignature({
    hasSelection: true,
    documentKey: snapshot.documentKey,
    bounds: snapshot.rawBounds || snapshot.bounds
  });

  if (expectedSelectionSignature && snapshotSignature !== expectedSelectionSignature) {
    throw new Error("Selection changed before Auto Mark could save it.");
  }

  if (state.markedSelections.length && state.markedSelections[0].documentKey !== snapshot.documentKey) {
    throw new Error("The existing marked bubbles belong to another document. Clear the marks before switching documents.");
  }

  if (hasMarkedSelectionSignature(snapshot.documentKey, snapshotSignature)) {
    return "That bubble is already marked.";
  }

  const lobes = getSnapshotLobes(snapshot);
  const markTargets = lobes.length > 1
    ? lobes.map((lobe) => ({ bounds: cloneBounds(lobe.bounds), shapeProfile: lobe }))
    : [{ bounds: cloneBounds(snapshot.bounds), shapeProfile: lobes[0] || null }];
  const firstNumber = state.markedSelections.length + 1;

  for (const target of markTargets) {
    const channelName = await saveMarkedSelectionChannel(snapshot.document);
    state.markedSelections.push({
      documentKey: snapshot.documentKey,
      documentName: snapshot.documentName,
      bounds: target.bounds,
      shapeProfile: target.shapeProfile,
      channelName,
      sourceSignature: snapshotSignature
    });
  }

  return markTargets.length > 1
    ? `Marked linked bubbles ${firstNumber}-${state.markedSelections.length}.`
    : `Marked bubble ${state.markedSelections.length}.`;
}

async function runMarkedSequence() {
  syncEntriesFromScript();

  if (!state.markedSelections.length) {
    throw new Error("Mark at least one bubble before running the sequence.");
  }

  if (!hasCurrentEntry()) {
    throw new Error("Add at least one pasteable script line before running the sequence.");
  }

  if (!app.documents.length) {
    throw new Error("Open a Photoshop document first.");
  }

  const doc = app.activeDocument;
  const startingToolId = getCurrentToolDebugLabel();
  const documentKey = getDocumentKey(doc);
  const startEntryIndex = getActiveQueueIndex();
  const markedSelections = state.markedSelections.map((selection) => ({
    ...selection,
    bounds: cloneBounds(selection.bounds),
    channelName: selection.channelName || ""
  }));

  if (markedSelections[0].documentKey !== documentKey) {
    throw new Error(`Switch back to "${markedSelections[0].documentName}" or clear the marked bubbles first.`);
  }

  const remainingEntries = state.entries.length - startEntryIndex;
  const fillCount = Math.min(remainingEntries, markedSelections.length);

  if (!fillCount) {
    throw new Error("There are no queued strings left from the current cursor position.");
  }

  const settings = getSettings();
  const entriesToPlace = state.entries.slice(
    startEntryIndex,
    startEntryIndex + fillCount
  );

  const fitHintByStyle = new Map();
  let fallbackFitHintSize = 0;
  let completedCount = 0;
  const placedForEvenSizes = [];
  const fitLines = [];
  let failedError = null;
  let toolRestoreResult = null;

  for (let index = 0; index < fillCount; index += 1) {
    const mark = markedSelections[index];
    const entry = entriesToPlace[index];
    const fitKey = getEntryFitHintKey(entry, settings);
    const fitHintSize = fitHintByStyle.get(fitKey) || fallbackFitHintSize || 0;

    try {
      const placementResult = await runMarkedSequencePlacementStep(
        entry,
        settings,
        mark,
        doc,
        fitHintSize,
        index,
        fillCount
      );

      completedCount += 1;
      // Keep each bubble's Fit line for the final status message.
      const fitLine = String(placementResult.message || "")
        .split(/\r?\n/)
        .find((line) => line.startsWith("Fit:"));
      const preview = String(entry && entry.text ? entry.text : "").replace(/\s+/g, " ").trim();
      fitLines.push(`${index + 1}. "${preview.length > 28 ? `${preview.slice(0, 27)}…` : preview}" ${fitLine || "Fit: unknown"}`);
      if (placementResult.shapeFit && placementResult.chosenSize > 0 && placementResult.refitWithSizeCap) {
        placedForEvenSizes.push({
          key: fitKey,
          size: placementResult.chosenSize,
          refit: placementResult.refitWithSizeCap
        });
      }

      if (placementResult.chosenSize > 0) {
        fitHintByStyle.set(fitKey, placementResult.chosenSize);
        fallbackFitHintSize = placementResult.chosenSize;
      }
    } catch (error) {
      failedError = error;
      break;
    }

  if (index < fillCount - 1) {
      await waitForMs(getSequenceInterStepDelayMs(index));
    }
  }

  let evenSizesNote = "";
  if (settings.evenSizes !== false && placedForEvenSizes.length) {
    try {
      evenSizesNote = await evenOutSequenceSizes(doc, placedForEvenSizes);
    } catch (error) {
      console.log("Could not even out text sizes after the sequence.", error);
      evenSizesNote = " Even Sizes could not run.";
    }
  }

  if (completedCount > 0) {
    await removeMarkedSelectionChannels(markedSelections.slice(0, completedCount));
    setQueueIndex(startEntryIndex + completedCount, { syncEditor: true });
  }

  state.markedSelections = markedSelections.slice(completedCount);

  try {
    toolRestoreResult = await restorePreferredTool(startingToolId, "Run Sequence");
  } catch (error) {
    console.log("Could not restore the starting Photoshop tool after the sequence run.", error);
  }

  if (failedError) {
    const errorMessage = failedError.message || String(failedError);

    if (completedCount > 0) {
      throw new Error(
        `Filled ${completedCount} marked bubble${completedCount === 1 ? "" : "s"} before Photoshop stopped: ${errorMessage}`
      );
    }

    throw failedError;
  }

  if (completedCount === markedSelections.length) {
    return `Filled ${completedCount} marked bubble${completedCount === 1 ? "" : "s"} in sequence.${evenSizesNote}${buildToolRestoreMessage(toolRestoreResult)}${fitLines.length ? `\n${fitLines.join("\n")}` : ""}`;
  }

  const remainingMarks = markedSelections.length - completedCount;
  return `Filled ${completedCount} marked bubble${completedCount === 1 ? "" : "s"}. ${remainingMarks} marked bubble${remainingMarks === 1 ? "" : "s"} still need queued strings.${evenSizesNote}${buildToolRestoreMessage(toolRestoreResult)}${fitLines.length ? `\n${fitLines.join("\n")}` : ""}`;
}

// Even Sizes: per font, cap every bubble at the median size of that font's
// bubbles. Bubbles at or below the median keep their size; bigger ones are
// re-fitted at the median. Runs as one History step.
async function evenOutSequenceSizes(doc, placed) {
  const groups = new Map();
  placed.forEach((item) => {
    if (!groups.has(item.key)) {
      groups.set(item.key, []);
    }
    groups.get(item.key).push(item);
  });

  const work = [];
  groups.forEach((items) => {
    if (items.length < EVEN_SIZES_MIN_BUBBLES) {
      return;
    }
    const sizes = items.map((item) => item.size).sort((a, b) => a - b);
    const median = sizes[Math.floor((sizes.length - 1) / 2)];
    items.forEach((item) => {
      if (item.size > median) {
        work.push({ item, cap: median });
      }
    });
  });

  if (!work.length) {
    return "";
  }

  let resized = 0;
  await core.executeAsModal(
    (executionContext) => runAsSingleHistoryStep(executionContext, doc, "Even Out Text Sizes", async () => {
      for (const { item, cap } of work) {
        try {
          const result = await item.refit(cap);
          if (result && result.formatted) {
            resized += 1;
          }
        } catch (error) {
          console.log("Could not re-fit one bubble while evening out sizes.", error);
        }
      }
    }),
    { commandName: "Even Out Text Sizes" }
  );

  return resized ? ` Evened out ${resized} bubble${resized === 1 ? "" : "s"} to a consistent size.` : "";
}

async function runMarkedSequencePlacementStep(
  entry,
  settings,
  mark,
  doc,
  fitHintSize,
  index,
  fillCount
) {
  const commandName = `Run Comic Balloon Sequence (${index + 1}/${fillCount})`;
  if (!mark || !mark.bounds) {
    throw new Error(`Marked bubble ${index + 1} is missing its saved bounds.`);
  }

  const selectionLabel = `Marked bubble ${index + 1}`;
  const placementOptions = {
    fitHintSize,
    commandName,
    selectionLabel,
    clearSelectionFirst: true,
    traceSource: "saved-bounds-sequence",
    shapeProfile: mark.shapeProfile || null
  };

  try {
    return await placeEntryFromSavedBounds(entry, settings, doc, mark.bounds, placementOptions);
  } catch (error) {
    if (!isRecoverableTextCreationError(error)) {
      throw error;
    }

    console.log("Photoshop text creation failed; attempting one recovery retry.", error);
    await recoverPhotoshopTextCreationState(doc, `sequence retry ${index + 1}`);
    return placeEntryFromSavedBounds(entry, settings, doc, mark.bounds, {
      ...placementOptions,
      traceSource: "saved-bounds-sequence-retry"
    });
  }
}

function isTextEngineInitializationError(error) {
  const message = (error && error.message ? error.message : String(error || ""))
    .trim()
    .toLowerCase();

  return message.includes("text engine") && message.includes("initial");
}

function isRecoverableTextCreationError(error) {
  const message = (error && error.message ? error.message : String(error || ""))
    .trim()
    .toLowerCase();

  return (
    message.includes("could not create the text layer") &&
    (
      message.includes("text engine") ||
      message.includes("result=-1715") ||
      message.includes("program error")
    )
  );
}

async function recoverPhotoshopTextCreationState(doc, reason = "") {
  await cleanupTemporaryTextCreationLayers(doc).catch(() => {});
  await cleanupFailedBalloonShellLayers(doc).catch(() => {});
  await clearSelectionOutsideModalIfPresent(doc, reason || "text-recovery").catch(() => {});
  await prepareTextPlacementOutsideModal(doc, reason || "text-recovery").catch(() => {});
  await waitForMs(TEXT_ENGINE_RECOVERY_RETRY_DELAY_MS);
}

function hasCompositeChannelsActive(doc) {
  if (!doc || !doc.componentChannels || !doc.componentChannels.length) {
    return true;
  }

  try {
    const componentChannels = Array.from(doc.componentChannels);
    const activeChannels = Array.isArray(doc.activeChannels) ? doc.activeChannels : [];
    return (
      activeChannels.length === componentChannels.length &&
      componentChannels.every((channel, index) => {
        const activeChannel = activeChannels[index];
        return Boolean(activeChannel) && (
          (activeChannel.id && channel.id && activeChannel.id === channel.id) ||
          (activeChannel.name && channel.name && activeChannel.name === channel.name)
        );
      })
    );
  } catch (error) {
    return false;
  }
}

function ensureCompositeChannelsActive(doc) {
  if (!doc || !doc.componentChannels || !doc.componentChannels.length) {
    return false;
  }

  try {
    const componentChannels = Array.from(doc.componentChannels);
    const activeChannels = Array.isArray(doc.activeChannels) ? doc.activeChannels : [];
    const alreadyComposite =
      activeChannels.length === componentChannels.length &&
      componentChannels.every((channel, index) => {
        const activeChannel = activeChannels[index];
        return Boolean(activeChannel) && (
          (activeChannel.id && channel.id && activeChannel.id === channel.id) ||
          (activeChannel.name && channel.name && activeChannel.name === channel.name)
        );
      });

    if (!alreadyComposite) {
      doc.activeChannels = componentChannels;
      return true;
    }
  } catch (error) {
    console.log("Could not restore Photoshop's component channels.", error);
  }

  return false;
}

async function prepareTextPlacementOutsideModal(doc, reason = "") {
  if (!doc) {
    return;
  }

  const currentTool = getCurrentToolDebugLabel();
  const needsToolSwitch = DISRUPTIVE_TEXT_PLACEMENT_TOOL_IDS.has(currentTool);
  const needsChannelSync = !hasCompositeChannelsActive(doc);
  if (!needsToolSwitch && !needsChannelSync) {
    pushTextCreationTrace(
      reason ? `outer-preflight ${reason}` : "outer-preflight",
      `tool=${currentTool}->${currentTool} | mode=skipped`
    );
    return;
  }

  const toolTransition = await core.executeAsModal(async () => {
    const transition = await ensurePrimaryTextPlacementTool();
    const channelsChanged = ensureCompositeChannelsActive(doc);
    return {
      ...transition,
      channelsChanged
    };
  }, {
    commandName: reason ? `Prepare Text Placement (${reason})` : "Prepare Text Placement",
    interactive: true
  });
  pushTextCreationTrace(
    reason ? `outer-preflight ${reason}` : "outer-preflight",
    `tool=${toolTransition.before}->${toolTransition.after} | mode=${toolTransition.mode} | channels=${toolTransition.channelsChanged ? "synced" : "ok"}`
  );

  if (toolTransition.mode !== "primary" || toolTransition.channelsChanged) {
    await waitForMs(TEXT_ENGINE_CLEAR_DELAY_MS);
  }
}

async function stabilizePhotoshopTextState(doc, reason = "") {
  if (!doc) {
    return;
  }

  const toolTransition = await ensurePrimaryTextPlacementTool();
  const channelsChanged = ensureCompositeChannelsActive(doc);
  lastTextStabilizeReport = `${toolTransition.before}->${toolTransition.after} (${toolTransition.mode})`;
  pushTextCreationTrace(
    reason ? `preflight ${reason}` : "preflight",
    `tool=${toolTransition.before}->${toolTransition.after} | mode=${toolTransition.mode} | channels=${channelsChanged ? "synced" : "ok"}`
  );

  if (toolTransition.mode !== "primary" || channelsChanged) {
    await waitForMs(TEXT_ENGINE_PREFLIGHT_DELAY_MS);
  }
}

async function clearActiveSelectionIfPresent(doc) {
  if (!doc || !doc.selection) {
    return false;
  }

  let hasSelection = false;
  try {
    hasSelection = Boolean(doc.selection.bounds);
  } catch (error) {
    hasSelection = false;
  }

  if (!hasSelection) {
    return false;
  }

  try {
    await doc.selection.deselect();
    ensureCompositeChannelsActive(doc);
    await waitForMs(TEXT_ENGINE_PREFLIGHT_DELAY_MS);
    return true;
  } catch (error) {
    console.log("Could not clear the active selection before creating text.", error);
    return false;
  }
}

function readQuickMarkSelectionInfo() {
  if (!app.documents.length) {
    return {
      hasDocument: false,
      hasSelection: false,
      message: "Open a Photoshop document first."
    };
  }

  const document = app.activeDocument;
  const documentName = document.title || "Untitled Document";
  const documentKey = getDocumentKey(document);

  let selectionBounds = null;
  try {
    selectionBounds = document.selection.bounds;
  } catch (error) {
    selectionBounds = null;
  }

  if (!selectionBounds) {
    return {
      hasDocument: true,
      hasSelection: false,
      documentKey,
      documentName,
      message: "Select the inside of a bubble to reveal the mark action."
    };
  }

  return {
    hasDocument: true,
    hasSelection: true,
    documentKey,
    documentName,
    bounds: cloneBounds(selectionBounds)
  };
}

async function getCurrentSelectionSnapshot(missingSelectionMessage = "Select the inside of a bubble first with Magic Wand or another selection tool.") {
  if (!app.documents.length) {
    throw new Error("Open a Photoshop document first.");
  }

  const document = app.activeDocument;
  const selectionBounds = document.selection.bounds;

  if (!selectionBounds) {
    throw new Error(missingSelectionMessage);
  }

  const rawBounds = cloneBounds(selectionBounds);
  const bounds = await getBubbleBodyBounds(document, rawBounds);
  const shapeProfiles = await captureSelectionShapeProfiles(document, rawBounds);

  return {
    document,
    documentKey: getDocumentKey(document),
    documentName: document.title || "Untitled Document",
    bounds,
    rawBounds,
    shapeProfiles
  };
}

// Linked bubbles come back as several profiles (in reading order), each with
// its own `bounds`. Returns [] when the selection shape is unavailable.
function getSnapshotLobes(snapshot) {
  return snapshot && Array.isArray(snapshot.shapeProfiles) ? snapshot.shapeProfiles : [];
}

function getBoundsCenter(bounds) {
  return {
    x: bounds.left + bounds.width / 2,
    y: bounds.top + bounds.height / 2
  };
}

// True when the point lies inside the lobe's actual shape (not just its
// bounding box, which can overlap a neighbouring linked bubble's box).
function lobeContainsPoint(lobe, point) {
  const row = Math.floor((point.y - lobe.top) / lobe.rowHeight);
  if (row < 0 || row >= lobe.rowCount) {
    return false;
  }
  return point.x >= lobe.lefts[row] && point.x <= lobe.rights[row];
}

// For linked bubbles, paste into the first bubble (reading order) that does
// not already hold a text layer, so pasting twice fills both.
function chooseLobeForPaste(doc, lobes) {
  if (lobes.length <= 1) {
    return lobes[0] || null;
  }
  const textCenters = [];
  try {
    getAllTextLayers(doc).forEach((layer) => {
      const layerBounds = layer && (layer.boundsNoEffects || layer.bounds);
      if (layerBounds) {
        textCenters.push(getBoundsCenter(cloneBounds(layerBounds)));
      }
    });
  } catch (error) {
    console.log("Could not check existing text layers for linked bubbles.", error);
  }
  const empty = lobes.find((lobe) => !textCenters.some((center) => lobeContainsPoint(lobe, center)));
  return empty || lobes[0];
}

// Prepared text bounds for one lobe of the selection, or for the whole
// selection when it is a single bubble.
function getPreparedLobeTextBounds(snapshot, lobe, settings, label) {
  const lobes = getSnapshotLobes(snapshot);
  const useLobeBounds = lobe && lobe.bounds && lobes.length > 1;
  const textBounds = getPreparedTextBounds(useLobeBounds ? lobe.bounds : snapshot.bounds, settings, label);
  textBounds.shapeProfile = lobe || null;
  return textBounds;
}

// Reads the active selection as a downsampled mask and turns it into a
// row-by-row span profile of the bubble interior. Returns null when the
// imaging API is unavailable or the read fails; Shape Fit then falls back to
// an oval inscribed in the bubble bounds.
async function captureSelectionShapeProfiles(document, bounds) {
  if (!imaging || typeof imaging.getSelection !== "function" || !bounds) {
    return [];
  }

  try {
    return await core.executeAsModal(async () => {
      const sourceBounds = {
        left: Math.floor(bounds.left),
        top: Math.floor(bounds.top),
        right: Math.ceil(bounds.right),
        bottom: Math.ceil(bounds.bottom)
      };
      const sourceWidth = Math.max(1, sourceBounds.right - sourceBounds.left);
      const sourceHeight = Math.max(1, sourceBounds.bottom - sourceBounds.top);
      const scale = Math.min(1, SHAPE_MASK_MAX_SIDE / Math.max(sourceWidth, sourceHeight));
      const request = {
        documentID: document.id,
        sourceBounds
      };
      if (scale < 1) {
        request.targetSize = {
          width: Math.max(8, Math.round(sourceWidth * scale)),
          height: Math.max(8, Math.round(sourceHeight * scale))
        };
      }

      const result = await imaging.getSelection(request);
      const imageData = result && result.imageData;
      if (!imageData) {
        return null;
      }

      try {
        const data = await imageData.getData({ chunky: true });
        const maskWidth = Number(imageData.width) || 0;
        const maskHeight = Number(imageData.height) || 0;
        const pixelCount = maskWidth * maskHeight;
        if (!data || maskWidth < 4 || maskHeight < 4 || data.length < pixelCount) {
          return null;
        }

        let maxValue = 0;
        for (let index = 0; index < pixelCount; index += 1) {
          if (data[index] > maxValue) {
            maxValue = data[index];
          }
        }
        if (maxValue <= 0) {
          return null;
        }

        const threshold = maxValue / 2;
        let insideCount = 0;
        for (let index = 0; index < pixelCount; index += 1) {
          if (data[index] >= threshold) {
            insideCount += 1;
          }
        }
        // A real bubble fills a good part of its own bounding box.
        if (insideCount < pixelCount * 0.2) {
          return null;
        }

        const returnedBounds = result.sourceBounds || sourceBounds;
        return buildMaskProfiles(data, maskWidth, maskHeight, {
          left: returnedBounds.left,
          top: returnedBounds.top,
          width: returnedBounds.right - returnedBounds.left,
          height: returnedBounds.bottom - returnedBounds.top
        }, threshold);
      } finally {
        try {
          imageData.dispose();
        } catch (error) {
          console.log("Could not dispose the bubble mask image data.", error);
        }
      }
    }, { commandName: "Read Bubble Shape" });
  } catch (error) {
    console.log("Could not read the selection mask; Shape Fit will use an oval estimate.", error);
    return [];
  }
}

async function getBubbleBodyBounds(document, rawBounds) {
  const trimAmount = getSelectionTailTrimAmount(rawBounds);
  if (trimAmount <= 0) {
    return cloneBounds(rawBounds);
  }

  return core.executeAsModal(async () => {
    const selection = document.selection;
    const restoreChannelName = `CBL Bubble Bounds Restore ${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let restoreChannel = null;

    try {
      await selection.save(restoreChannelName);
    } catch (error) {
      return cloneBounds(rawBounds);
    }

    try {
      await selection.contract(trimAmount);
      const contractedBounds = selection.bounds;
      if (!contractedBounds) {
        return cloneBounds(rawBounds);
      }

      const contractedClone = cloneBounds(contractedBounds);
      if (
        contractedClone.width < Math.max(12, rawBounds.width * 0.18) ||
        contractedClone.height < Math.max(12, rawBounds.height * 0.18)
      ) {
        return cloneBounds(rawBounds);
      }

      await selection.expand(trimAmount);
      const expandedBounds = selection.bounds;
      if (!expandedBounds) {
        return cloneBounds(rawBounds);
      }

      return chooseBubbleBodyBounds(rawBounds, cloneBounds(expandedBounds), trimAmount);
    } catch (error) {
      console.log("Could not derive trimmed bubble bounds from the current selection.", error);
      return cloneBounds(rawBounds);
    } finally {
      try {
        restoreChannel = document.channels.getByName(restoreChannelName);
      } catch (error) {
        restoreChannel = null;
      }

      if (restoreChannel) {
        try {
          await selection.load(restoreChannel, constants.SelectionType.REPLACE);
        } catch (error) {
          console.log("Could not restore the original selection after analyzing bubble bounds.", error);
        }

        try {
          await restoreChannel.remove();
        } catch (error) {
          console.log("Could not remove the temporary bubble-bounds restore channel.", error);
        }
      }
    }
  }, { commandName: "Measure Bubble Body Bounds" });
}

function getSelectionTailTrimAmount(bounds) {
  const minDimension = Math.max(0, Math.min(bounds.width, bounds.height));
  if (minDimension < 32) {
    return 0;
  }

  return Math.max(6, Math.min(26, Math.round(minDimension * 0.1)));
}

function chooseBubbleBodyBounds(rawBounds, adjustedBounds, trimAmount) {
  const rawCenterX = rawBounds.left + rawBounds.width / 2;
  const rawCenterY = rawBounds.top + rawBounds.height / 2;
  const adjustedCenterX = adjustedBounds.left + adjustedBounds.width / 2;
  const adjustedCenterY = adjustedBounds.top + adjustedBounds.height / 2;

  const widthReduction = rawBounds.width - adjustedBounds.width;
  const heightReduction = rawBounds.height - adjustedBounds.height;
  const centerShiftX = Math.abs(rawCenterX - adjustedCenterX);
  const centerShiftY = Math.abs(rawCenterY - adjustedCenterY);
  const significantHorizontalTrim =
    widthReduction > Math.max(5, trimAmount * 0.42) ||
    centerShiftX > Math.max(2, trimAmount * 0.16);
  const significantVerticalTrim =
    heightReduction > Math.max(5, trimAmount * 0.42) ||
    centerShiftY > Math.max(2, trimAmount * 0.16);

  if (!significantHorizontalTrim && !significantVerticalTrim) {
    return cloneBounds(rawBounds);
  }

  return {
    ...adjustedBounds,
    width: Math.max(0, adjustedBounds.right - adjustedBounds.left),
    height: Math.max(0, adjustedBounds.bottom - adjustedBounds.top)
  };
}

function getDocumentKey(document) {
  return String(document.id || document._id || document.title || "active-document");
}

function findOpenDocumentByKey(documentKey) {
  if (!app.documents || !app.documents.length) {
    return null;
  }

  for (let index = 0; index < app.documents.length; index += 1) {
    const document = app.documents[index];
    if (getDocumentKey(document) === documentKey) {
      return document;
    }
  }

  return null;
}

function getPreparedTextBounds(selectionBounds, settings, label = "The current selection") {
  const rawBounds = expandBoundsToMinimumSize(cloneBounds(selectionBounds), MIN_TEXT_BOUNDS_SIZE);

  const requestedPadding = Math.max(0, Number(settings.padding) || 0);
  const horizontalPaddingRequest = requestedPadding * 0.75;
  const verticalPaddingRequest = requestedPadding * 1.65;
  const maxHorizontalPadding = Math.max(0, (rawBounds.width - MIN_TEXT_BOUNDS_SIZE) / 2);
  const maxVerticalPadding = Math.max(0, (rawBounds.height - MIN_TEXT_BOUNDS_SIZE) / 2);
  const effectiveHorizontalPadding = Math.min(horizontalPaddingRequest, maxHorizontalPadding);
  const effectiveVerticalPadding = Math.min(verticalPaddingRequest, maxVerticalPadding);
  const paddedBounds = {
    left: rawBounds.left + effectiveHorizontalPadding,
    top: rawBounds.top + effectiveVerticalPadding,
    right: rawBounds.right - effectiveHorizontalPadding,
    bottom: rawBounds.bottom - effectiveVerticalPadding,
    width: Math.max(0, rawBounds.width - effectiveHorizontalPadding * 2),
    height: Math.max(0, rawBounds.height - effectiveVerticalPadding * 2)
  };

  if (paddedBounds.width < MIN_TEXT_BOUNDS_SIZE || paddedBounds.height < MIN_TEXT_BOUNDS_SIZE) {
    const fallbackBounds = expandBoundsToMinimumSize(cloneBounds(paddedBounds), MIN_TEXT_BOUNDS_SIZE);
    fallbackBounds.outerBounds = cloneBounds(fallbackBounds);
    fallbackBounds.paragraphBounds = cloneBounds(fallbackBounds);
    fallbackBounds.bodyBounds = cloneBounds(rawBounds);
    return fallbackBounds;
  }

  const shouldBypassSecondaryShrink =
    effectiveHorizontalPadding < horizontalPaddingRequest ||
    effectiveVerticalPadding < verticalPaddingRequest ||
    paddedBounds.width < TINY_BUBBLE_BOUNDS_THRESHOLD ||
    paddedBounds.height < TINY_BUBBLE_BOUNDS_THRESHOLD;

  const safeBounds = shouldBypassSecondaryShrink
    ? cloneBounds(paddedBounds)
    : getSafeTextBounds(paddedBounds);
  safeBounds.outerBounds = cloneBounds(paddedBounds);
  safeBounds.paragraphBounds = shouldBypassSecondaryShrink
    ? cloneBounds(paddedBounds)
    : getParagraphSafeTextBounds(paddedBounds);
  safeBounds.bodyBounds = cloneBounds(rawBounds);
  return safeBounds;
}

function expandBoundsToMinimumSize(bounds, minSize = MIN_TEXT_BOUNDS_SIZE) {
  const normalized = cloneBounds(bounds);
  const minimum = Math.max(1, Number(minSize) || MIN_TEXT_BOUNDS_SIZE);
  const centerX = normalized.left + normalized.width / 2;
  const centerY = normalized.top + normalized.height / 2;
  const width = Math.max(minimum, normalized.width);
  const height = Math.max(minimum, normalized.height);

  return {
    left: centerX - width / 2,
    top: centerY - height / 2,
    right: centerX + width / 2,
    bottom: centerY + height / 2,
    width,
    height
  };
}

async function placeEntryInBounds(entry, settings, textBounds, doc, fitOverrides = {}) {
  const layerName = buildTemporaryLayerName(settings.layerNamePrefix, entry.number);
  // *word* marks bold; the markers are removed from the placed text.
  const emphasis = parseEmphasis(normalizeEditorText(entry && entry.text ? entry.text : ""));
  const safeEntryText = emphasis.text.trim();
  const finalLayerName = buildDisplayLayerName(safeEntryText);
  let createdLayer = null;
  const templateLayerName = (fitOverrides && fitOverrides.templateLayerName) || "";
  const selectionCleared = Boolean(fitOverrides && fitOverrides.selectionCleared);
  const requestedFontName = entry && entry.fontName
    ? entry.fontName
    : (entry && entry.preset ? entry.preset.fontName : settings.fontName);
  const requestedColorHex = normalizeHexColor(
    entry && entry.colorHex ? entry.colorHex : DEFAULT_TEXT_COLOR_HEX
  );
  // A font preset's copied leading wins; the global Leading slider applies to
  // lines whose preset has none.
  const requestedLeadingPercent = entry && entry.leadingPercent !== null && entry.leadingPercent !== undefined
    ? entry.leadingPercent
    : (entry && entry.preset && entry.preset.leadingPercent !== null && entry.preset.leadingPercent !== undefined
      ? entry.preset.leadingPercent
      : settings.lineSpacingPercent);

  if (!safeEntryText) {
    throw new Error(`String ${entry.number} is empty after plain-text cleanup.`);
  }

  pushTextCreationTrace(
    "placement",
    `layer=${layerName} | textLen=${safeEntryText.length} | selectionCleared=${selectionCleared}`
  );

  try {
    createdLayer = await createTextLayerInBubble(
      layerName,
      settings.maxFontSize,
      textBounds,
      doc,
      templateLayerName,
      safeEntryText,
      requestedFontName,
      requestedColorHex
    );
  } catch (error) {
    throw new Error(`Photoshop could not create the text layer for string ${entry.number}: ${error.message || String(error)}`);
  }

  try {
    if (!createdLayer) {
      throw new Error("Photoshop did not create a new text layer.");
    }

    createdLayer.visible = true;

    if (!createdLayer.textItem) {
      throw new Error("Photoshop created a layer, but it did not expose text controls for the new text layer.");
    }

    createdLayer.textItem.contents = safeEntryText;

    const formatResult = await applyTextFormatting(
      createdLayer,
      settings,
      textBounds,
      safeEntryText,
      {
        forceParagraphBox: true,
        fontName: requestedFontName,
        textColorHex: requestedColorHex,
        lineSpacingPercent: requestedLeadingPercent,
        fitHintSize: fitOverrides.fitHintSize || 0,
        emphasis
      }
    );

    try {
      if (finalLayerName) {
        createdLayer.name = finalLayerName;
      }
    } catch (error) {
      console.log("Could not rename the finished text layer to match its contents.", error);
    }

    const placedLayerId = createdLayer.id;
    return {
      message: `Pasted string ${entry.number} into a new text layer.${buildFontStatusSuffix(formatResult.fontResult)}\n${formatResult.fitSummary || "Fit: previous fitter (Shape Fit off or fell back)."}`,
      chosenSize: formatResult.chosenSize || 0,
      fontResult: formatResult.fontResult,
      layerName: finalLayerName || layerName,
      shapeFit: Boolean(formatResult.shapeFit),
      // Re-fits this layer with a size cap (Even Sizes). Call inside a modal.
      refitWithSizeCap: async (sizeCap) => {
        const layer = getAllLayers(doc).find((candidate) => candidate && candidate.id === placedLayerId);
        if (!layer || !layer.textItem) {
          return null;
        }
        // Photoshop does not refresh a non-selected text layer's bounds after
        // an edit, so re-fitting it unselected centers it on stale bounds.
        await selectLayerById(placedLayerId);
        return applyTextFormatting(layer, settings, textBounds, safeEntryText, {
          forceParagraphBox: true,
          fontName: requestedFontName,
          textColorHex: requestedColorHex,
          lineSpacingPercent: requestedLeadingPercent,
          emphasis,
          maxSizeCap: sizeCap
        });
      }
    };
  } catch (error) {
    if (createdLayer && createdLayer.id) {
      await deleteLayerById(createdLayer.id).catch((cleanupError) => {
        console.log("Could not clean up the failed text layer.", cleanupError);
      });
    }

    throw new Error(`Photoshop could not format string ${entry.number}: ${error.message || String(error)}`);
  }
}

function buildTemporaryLayerName(prefix, entryNumber) {
  const safePrefix = (prefix || "Balloon").trim() || "Balloon";
  return `${safePrefix} ${String(entryNumber).padStart(2, "0")}`;
}

function buildDisplayLayerName(text) {
  const normalized = normalizeEditorText(text || "")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) {
    return "Text Layer";
  }

  return normalized.slice(0, 160);
}

function resetTextCreationTrace(label = "") {
  lastTextCreationTrace = [];
  if (label) {
    pushTextCreationTrace("start", label);
  }
}

function pushTextCreationTrace(step, details = "") {
  const normalizedStep = String(step || "step").trim() || "step";
  const normalizedDetails = String(details || "").replace(/\s+/g, " ").trim();
  lastTextCreationTrace.push(
    normalizedDetails
      ? `${normalizedStep}: ${shortenDebugText(normalizedDetails, 220)}`
      : normalizedStep
  );

  if (lastTextCreationTrace.length > 80) {
    lastTextCreationTrace = lastTextCreationTrace.slice(lastTextCreationTrace.length - 80);
  }
}

function formatTextCreationTrace() {
  if (!lastTextCreationTrace.length) {
    return "";
  }

  return `\nTrace:\n${lastTextCreationTrace.map((line) => `- ${line}`).join("\n")}`;
}

function describeErrorForDebug(error) {
  if (!error) {
    return "unknown";
  }

  const parts = [];
  const message = error.message || String(error);
  if (message) {
    parts.push(message);
  }
  if (error.number !== undefined) {
    parts.push(`number=${error.number}`);
  }
  if (error.result !== undefined) {
    parts.push(`result=${error.result}`);
  }
  if (error.line !== undefined) {
    parts.push(`line=${error.line}`);
  }

  return parts.join(" | ") || "unknown";
}

function describeBatchPlayFailure(resultEntry, fallbackMessage) {
  if (!resultEntry || typeof resultEntry !== "object") {
    return fallbackMessage;
  }

  const parts = [resultEntry.message || fallbackMessage];
  if (resultEntry.result !== undefined) {
    parts.push(`result=${resultEntry.result}`);
  }
  if (resultEntry.ID !== undefined) {
    parts.push(`id=${resultEntry.ID}`);
  }
  if (resultEntry.messageID !== undefined) {
    parts.push(`messageID=${resultEntry.messageID}`);
  }
  if (resultEntry._obj) {
    parts.push(`obj=${resultEntry._obj}`);
  }

  return parts.join(" | ");
}

async function applyTextFormatting(layer, settings, paddedBounds, sourceText, formatOverrides = {}) {
  const textItem = layer.textItem;
  if (!textItem) {
    await centerLayerInBounds(layer, paddedBounds);
    return {
      formatted: false,
      fontResult: null
    };
  }

  const fontNameToApply = ((formatOverrides && formatOverrides.fontName) || settings.fontName || "").trim();
  const requestedTextColorHex = normalizeHexColor((formatOverrides && formatOverrides.textColorHex) || "");
  const effectiveLineSpacingPercent = normalizeLeadingPercent(
    formatOverrides && formatOverrides.lineSpacingPercent,
    settings.lineSpacingPercent
  );
  let fontResult = null;

  if (requestedTextColorHex) {
    await applyRequestedTextColor(layer, textItem, requestedTextColorHex);
  }

  if (fontNameToApply) {
    fontResult = await applyRequestedFont(layer, textItem, fontNameToApply, {
      fontSize: Number(textItem.characterStyle && textItem.characterStyle.size) || settings.maxFontSize,
      requestedColorHex: requestedTextColorHex,
      leadingPx: Number(textItem.characterStyle && textItem.characterStyle.leading) || 0
    });
  }

  const baseText = sourceText || textItem.contents;
  const useParagraphBox = Boolean(
    (formatOverrides && formatOverrides.forceParagraphBox) ||
    textItem.isParagraphText
  );

  if (settings.shapeFit !== false && String(baseText || "").trim()) {
    try {
      const shapeResult = await fitTextToBubbleShape(layer, baseText, paddedBounds, settings, {
        fontName: fontNameToApply,
        colorHex: requestedTextColorHex,
        lineSpacingPercent: effectiveLineSpacingPercent,
        emphasis: formatOverrides && formatOverrides.emphasis ? formatOverrides.emphasis : null,
        maxSizeCap: formatOverrides && formatOverrides.maxSizeCap ? formatOverrides.maxSizeCap : 0
      });
      pushTextCreationTrace(
        "shape-fit",
        `size=${shapeResult.chosenSize} | lines=${shapeResult.lineCount} | mask=${shapeResult.usedMask} | fits=${shapeResult.fits} | renders=${shapeResult.renderCount} | cachedFont=${shapeResult.usedCachedMetrics} | centerError=${shapeResult.centerError ? `${shapeResult.centerError.x.toFixed(1)},${shapeResult.centerError.y.toFixed(1)}` : "?"}`
      );
      return {
        formatted: true,
        fontResult,
        chosenSize: shapeResult.chosenSize,
        shapeFit: true,
        fitSummary: buildShapeFitSummary(shapeResult, settings)
      };
    } catch (error) {
      console.log("Shape Fit failed; falling back to the previous fitter.", error);
      pushTextCreationTrace("shape-fit-failed", describeErrorForDebug(error));
    }
  }
  const paragraphOuterBounds = useParagraphBox ? getParagraphOuterBounds(paddedBounds) : null;
  const fitBounds = useParagraphBox ? getParagraphFitBounds(paddedBounds) : paddedBounds;

  tryApplyCenterParagraphAlignment(textItem);

  try {
    textItem.paragraphStyle.hyphenation = useParagraphBox;
  } catch (error) {
    console.log("Hyphenation setting is not available in this Photoshop build.", error);
  }

  const searchMaxSize = getSearchMaxSize(settings.maxFontSize, paragraphOuterBounds || fitBounds);
  const fitHintSize = normalizeFitHintSize(
    formatOverrides && formatOverrides.fitHintSize,
    settings.minFontSize,
    searchMaxSize
  );
  const paragraphBoxWidth = useParagraphBox ? getParagraphTextBoxWidth(paragraphOuterBounds) : 0;
  const paragraphCandidateWidths = useParagraphBox
    ? getParagraphCandidateWidths(paragraphOuterBounds, paragraphBoxWidth)
    : [];
  const paragraphBoxHeight = useParagraphBox
    ? getParagraphTextBoxHeight(paragraphOuterBounds, searchMaxSize)
    : 0;
  const fitEvaluationCache = new Map();
  let paragraphBoxPrepared = false;

  if (useParagraphBox) {
    try {
      await setParagraphTextBoxSize(layer, paragraphBoxWidth, paragraphBoxHeight, baseText, {
        fontSize: searchMaxSize,
        leadingPx: searchMaxSize * (effectiveLineSpacingPercent / 100)
      });
      paragraphBoxPrepared = true;
      try {
        textItem.paragraphStyle.hyphenation = true;
      } catch (innerError) {
        console.log("Could not re-enable hyphenation after sizing the paragraph box.", innerError);
      }
    } catch (error) {
      console.log("Could not prepare the paragraph text box before fitting.", error);
    }
  }

  let fitSearch = null;

  if (fitHintSize > 0) {
    const hintedRange = getHintedSearchRange(settings.minFontSize, searchMaxSize, fitHintSize);
    fitSearch = await findBestTextFitForRange(
      layer,
      textItem,
      baseText,
      fitBounds,
      hintedRange.min,
      hintedRange.max,
      useParagraphBox,
      effectiveLineSpacingPercent,
      paragraphCandidateWidths,
      paragraphBoxWidth,
      paragraphBoxHeight,
      paragraphBoxPrepared,
      fitEvaluationCache
    );

    const paragraphHintCloseEnough = useParagraphBox &&
      !fitSearch.foundFit &&
      fitSearch.fallbackChoice &&
      fitSearch.fallbackChoice.overflowScore <= PARAGRAPH_HINT_CLOSE_ENOUGH_OVERFLOW;

    if (!fitSearch.foundFit && !paragraphHintCloseEnough) {
      fitSearch = await findBestTextFitForRange(
        layer,
        textItem,
        baseText,
        fitBounds,
        settings.minFontSize,
        searchMaxSize,
        useParagraphBox,
        effectiveLineSpacingPercent,
        paragraphCandidateWidths,
        paragraphBoxWidth,
        paragraphBoxHeight,
        paragraphBoxPrepared,
        fitEvaluationCache
      );
    }
  } else {
    fitSearch = await findBestTextFitForRange(
      layer,
      textItem,
      baseText,
      fitBounds,
      settings.minFontSize,
      searchMaxSize,
      useParagraphBox,
      effectiveLineSpacingPercent,
      paragraphCandidateWidths,
      paragraphBoxWidth,
      paragraphBoxHeight,
      paragraphBoxPrepared,
      fitEvaluationCache
    );
  }

  const {
    chosenSize,
    chosenContents,
    chosenParagraphWidth,
    chosenParagraphHeight,
    chosenMeasuredBounds
  } = fitSearch;
  const compactSingleLineMaxFontSize = getCompactSingleLineMaxFontSize(
    chosenContents,
    fitBounds,
    settings.minFontSize
  );
  const resolvedChosenSize = compactSingleLineMaxFontSize > 0
    ? Math.min(chosenSize, compactSingleLineMaxFontSize)
    : chosenSize;

  textItem.contents = chosenContents;
  textItem.characterStyle.size = resolvedChosenSize;
  try {
    textItem.characterStyle.useAutoLeading = false;
  } catch (error) {
    console.log("Auto leading toggle is not available.", error);
  }
  try {
    textItem.characterStyle.leading = resolvedChosenSize * (effectiveLineSpacingPercent / 100);
  } catch (error) {
    console.log("Custom leading could not be applied.", error);
  }

  if (useParagraphBox) {
    try {
      await setParagraphTextBoxSize(
        layer,
        chosenParagraphWidth || paragraphBoxWidth,
        chosenParagraphHeight || paragraphBoxHeight,
        textItem.contents,
        {
          fontSize: resolvedChosenSize,
          leadingPx: resolvedChosenSize * (effectiveLineSpacingPercent / 100)
        }
      );
      try {
        textItem.paragraphStyle.hyphenation = true;
      } catch (innerError) {
        console.log("Could not preserve hyphenation before snugging the final paragraph box.", innerError);
      }
      applyTextSizing(textItem, resolvedChosenSize, effectiveLineSpacingPercent);

      await snugParagraphTextBox(
        layer,
        textItem,
        resolvedChosenSize,
        textItem.contents,
        effectiveLineSpacingPercent,
        {
          width: chosenParagraphWidth || paragraphBoxWidth,
          height: chosenParagraphHeight || paragraphBoxHeight,
          measuredBounds: chosenMeasuredBounds ? cloneBounds(chosenMeasuredBounds) : null,
          targetBounds: cloneBounds(fitBounds)
        },
        "",
        ""
      );
      if (fontNameToApply) {
        fontResult = await applyRequestedFont(layer, textItem, fontNameToApply, {
          fontSize: resolvedChosenSize,
          requestedColorHex: requestedTextColorHex,
          leadingPx: resolvedChosenSize * (effectiveLineSpacingPercent / 100)
        });
      }
      if (requestedTextColorHex) {
        await applyRequestedTextColor(layer, textItem, requestedTextColorHex);
      }
      applyTextSizing(textItem, resolvedChosenSize, effectiveLineSpacingPercent);
    } catch (error) {
      console.log("Could not prepare the final snug paragraph text box.", error);
    }
  }

  await centerLayerInBounds(layer, fitBounds);
  await applyOpticalTextOffset(layer, fitBounds, chosenContents, resolvedChosenSize);

  const skewPercent = Number(settings.centerSkewPercent) || 0;
  if (skewPercent) {
    const skewBounds = paragraphOuterBounds || fitBounds;
    await layer.translate(0, -(skewPercent / 100) * skewBounds.height);
  }

  return {
    formatted: true,
    fontResult,
    chosenSize: resolvedChosenSize
  };
}

// Shape Fit: measure the font's real metrics with a few probe renders, solve
// line breaks and size against the bubble shape, render, check the render
// against the prediction, then center the ink on the solved position.
async function fitTextToBubbleShape(layer, sourceText, preparedBounds, settings, style) {
  // Plain text plus one bold flag per character (from *markup*). When the
  // caller passes no emphasis, nothing is bold.
  const emphasis = style.emphasis && typeof style.emphasis.text === "string"
    ? style.emphasis
    : { text: String(sourceText || ""), bold: [] };
  const normalized = normalizeWithFlags(normalizeEditorText(emphasis.text), emphasis.bold);
  const flatText = normalized.text;
  const flatFlags = normalized.flags;
  if (!flatText) {
    throw new Error("There is no text to fit.");
  }
  const hasBold = flatFlags.some(Boolean);

  const bodyBounds = cloneBounds(
    (preparedBounds && (preparedBounds.bodyBounds || preparedBounds.outerBounds)) || preparedBounds
  );
  const usedMask = isPlausibleShapeProfile(preparedBounds && preparedBounds.shapeProfile, bodyBounds);
  const profile = usedMask ? preparedBounds.shapeProfile : buildEllipseProfile(bodyBounds);
  const leadingRatio = Math.max(0.5, (Number(style.lineSpacingPercent) || DEFAULT_LINE_SPACING_PERCENT) / 100);
  const minSize = Math.max(1, Number(settings.minFontSize) || 12);
  const sizeCap = Number(style.maxSizeCap) || 0;
  const maxSize = Math.max(
    minSize,
    sizeCap > 0
      ? Math.min(sizeCap, getSearchMaxSize(settings.maxFontSize, bodyBounds))
      : getSearchMaxSize(settings.maxFontSize, bodyBounds)
  );
  const styleBase = {
    requestedFontName: style.fontName || "",
    requestedColorHex: style.colorHex || "",
    boldFontPostScriptName: hasBold ? findBoldFontVariant(style.fontName) : ""
  };
  const doc = app.activeDocument;
  const docWidth = Number(doc && doc.width) || 2000;
  const docHeight = Number(doc && doc.height) || 2000;
  let renderCount = 0;
  // boldFlags: one flag per character of `contents` (or omitted: no bold).
  const renderText = async (contents, size, boxWidth, boxHeight, boldFlags = null) => {
    renderCount += 1;
    await setParagraphTextBoxSize(layer, boxWidth, boxHeight, contents, {
      ...styleBase,
      fontSize: size,
      leadingPx: size * leadingRatio,
      boldRuns: boldFlags && hasBold ? flagsToRuns(boldFlags) : null
    });
    return readLayerInkBounds(layer);
  };
  const layoutFlags = (layoutText) => (hasBold ? mapFlagsToLayout(flatText, flatFlags, layoutText) : null);

  // 1. Font measurements. The first bubble in a font probes it with three
  //    test renders (the real text on one line, "H", and "H" on two lines);
  //    later bubbles in the same font reuse the cached result and let the
  //    render-and-correct loop below absorb any difference.
  const metricsKey = getFontMetricsKey(style.fontName, doc, leadingRatio);
  const cachedMetrics = fontMetricsCache.get(metricsKey) || null;
  let metrics;
  if (cachedMetrics) {
    metrics = {
      pxPerSize: cachedMetrics.pxPerSize,
      charWidthEm: cachedMetrics.charWidthEm,
      inkHeightEm: cachedMetrics.inkHeightEm
    };
  } else {
    const probeSize = Math.max(minSize, Math.min(maxSize, Math.round((minSize + maxSize) / 2)));
    const probeBoxWidth = Math.max(docWidth * 2, measureTextUnits(flatText) * probeSize * 2 + 200);
    const probeBoxHeight = Math.max(docHeight, probeSize * 12 + 200);
    const lineInk = await renderText(flatText, probeSize, probeBoxWidth, probeBoxHeight, flatFlags);
    const capInk = await renderText("H", probeSize, probeBoxWidth, probeBoxHeight);
    const twoLineInk = await renderText("H\rH", probeSize, probeBoxWidth, probeBoxHeight);

    let pxPerSize = (twoLineInk.height - capInk.height) / (probeSize * leadingRatio);
    if (!Number.isFinite(pxPerSize) || pxPerSize <= 0) {
      pxPerSize = capInk.height > 0 ? capInk.height / (probeSize * 0.72) : 1;
    }
    const probeInkHeight = Math.max(lineInk.height, capInk.height);
    metrics = {
      pxPerSize,
      charWidthEm: lineInk.width > 0
        ? lineInk.width / (probeSize * pxPerSize * Math.max(measureTextUnits(flatText), 1))
        : 0.6,
      inkHeightEm: probeInkHeight > 0 ? probeInkHeight / (probeSize * pxPerSize) : 0.74
    };
    // Real fonts land well inside these ranges; anything else means the probe
    // measurements were wrong, so let the previous fitter handle this bubble.
    if (
      !(metrics.charWidthEm > 0.2 && metrics.charWidthEm < 1.6) ||
      !(metrics.inkHeightEm > 0.35 && metrics.inkHeightEm < 2.2) ||
      !(lineInk.height > 0 && twoLineInk.height > capInk.height * 1.4)
    ) {
      throw new Error(
        `Shape Fit font probe looked wrong (width ${metrics.charWidthEm.toFixed(2)}, height ${metrics.inkHeightEm.toFixed(2)}).`
      );
    }
  }

  // 2. Solve, render, and correct the width estimate until the render matches.
  // Padding scales every margin: the default (18 px) gives the standard gap,
  // 0 lets text run up to the outline, higher values leave more room.
  const paddingPx = Math.max(0, Number(settings.padding) || 0);
  const paddingRatio = paddingPx / DEFAULT_PADDING_PX;
  const minMarginPx = paddingPx * 0.5;
  let layout = null;
  let ink = null;
  let boxWidth = 0;
  let boxHeight = 0;
  for (let iteration = 0; iteration < SHAPE_FIT_MAX_ITERATIONS; iteration += 1) {
    layout = solveBubbleLayout(flatText, profile, {
      minSize,
      maxSize,
      leadingRatio,
      metrics,
      minMarginPx,
      marginXEm: 0.35 * paddingRatio,
      marginYEm: 0.3 * paddingRatio,
      // A size cap (Even Sizes) already includes the Font Size slider.
      sizeScale: sizeCap > 0 ? 1 : (Number(settings.sizeScalePercent) || 100) / 100,
      verticalSkew: (Number(settings.centerSkewPercent) || 0) / 100,
      hyphenate: settings.hyphenate === false ? null : getHyphenator()
    });
    if (!layout) {
      throw new Error("Shape Fit could not lay out the text.");
    }

    boxWidth = Math.ceil(layout.blockWidth * 1.3 + layout.px * 2);
    // Measure in a box with plenty of spare height. Box height never changes
    // where lines wrap, but a box that is too short hides the last lines,
    // and that hidden text would read as a smaller font and corrupt the
    // measurements (narrower lines and a shorter box next time). The snug
    // step below shrinks the box afterwards.
    boxHeight = Math.ceil((layout.lines.length * layout.lineStep + layout.px * 2) * 2 + layout.px * 4);
    ink = await renderText(layout.text, layout.size, boxWidth, boxHeight, layoutFlags(layout.text));

    // If Photoshop wrapped a line we did not ask for, the box was too narrow.
    if (ink.height > layout.blockHeight + layout.lineStep * 0.5) {
      boxWidth = Math.ceil(boxWidth * 1.6);
      ink = await renderText(layout.text, layout.size, boxWidth, boxHeight, layoutFlags(layout.text));
    }

    // Compare the render with the prediction and correct both directions.
    // Width and height scale separately: pxPerSize drives line spacing and
    // height, charWidthEm only width.
    // blockWidth includes the solver's safety padding; compare with the raw estimate.
    const widthRatio = ink.width / Math.max(layout.blockWidth / (layout.widthSafety || 1), 1);
    const heightRatio = ink.height / Math.max(layout.blockHeight, 1);
    // Correct in both directions: text narrower than predicted means the
    // bubble could hold a bigger size, so that is fixed too.
    const widthOff = widthRatio > 1.02 || widthRatio < 0.97;
    const heightOff = heightRatio > 1.04 || heightRatio < 0.94;
    if ((!widthOff && !heightOff) || iteration === SHAPE_FIT_MAX_ITERATIONS - 1) {
      break;
    }
    if (heightOff) {
      metrics.pxPerSize *= heightRatio;
      metrics.charWidthEm /= heightRatio;
    }
    if (widthOff) {
      metrics.charWidthEm *= widthRatio;
    }
  }

  if (!layout.fits) {
    throw new Error("Shape Fit could not fit the text at the minimum size.");
  }

  // 3. Shrink the paragraph box to the text so it frames the text evenly
  //    instead of leaving spare space at the bottom.
  // The empty space Photoshop leaves around the text in a snug box is a
  // property of the font, so after the first bubble it is predicted rather
  // than searched for.
  const predictedSnugHeight = cachedMetrics && cachedMetrics.snugExtraEm >= 0
    ? Math.ceil(ink.height + cachedMetrics.snugExtraEm * layout.px)
    : 0;
  const finalFlags = layoutFlags(layout.text);
  // Every line needs about one em of box height (ascent plus descent) on top
  // of the line steps between them.
  const minimumBoxHeight = Math.ceil((layout.lines.length - 1) * layout.lineStep + layout.px * 1.1);
  const snug = await snugShapeFitBox(ink, boxWidth, boxHeight, (width, height) =>
    renderText(layout.text, layout.size, width, height, finalFlags),
  predictedSnugHeight,
  minimumBoxHeight
  );
  // The full, unclipped render of the final text: what the snug box must show.
  const fullInk = ink;
  ink = snug.ink;

  // Keep the smallest snug gap seen: an accepted prediction is never tighter
  // than the one before, so storing it as-is would creep looser each bubble.
  // A prediction that clips falls back to the full search.
  // Real fonts need about 0.45em of box beyond the ink; never remember less
  // than 0.35em, so one bad reading can't make later pastes too tight.
  const observedSnugExtraEm = snug.height > 0 && layout.px > 0
    ? Math.max(0.35, (snug.height - ink.height) / layout.px)
    : -1;
  const previousSnugExtraEm = cachedMetrics ? cachedMetrics.snugExtraEm : -1;
  fontMetricsCache.set(metricsKey, {
    pxPerSize: metrics.pxPerSize,
    charWidthEm: metrics.charWidthEm,
    inkHeightEm: metrics.inkHeightEm,
    snugExtraEm: previousSnugExtraEm >= 0 && observedSnugExtraEm >= 0
      ? Math.min(previousSnugExtraEm, observedSnugExtraEm)
      : Math.max(previousSnugExtraEm, observedSnugExtraEm)
  });

  // 4. Make sure the text is actually visible. If the box ended up hiding
  //    lines (empty or clearly short ink), re-render it in a full-size box
  //    and forget this font's remembered measurements.
  ink = await readLayerInkBounds(layer);
  let recoveredEmptyBox = false;
  if (!(ink.width >= 1) || ink.height < fullInk.height - 2) {
    recoveredEmptyBox = true;
    fontMetricsCache.delete(metricsKey);
    pushTextCreationTrace("shape-fit-recover", `ink ${Math.round(ink.width)}x${Math.round(ink.height)} after snug; re-rendering in a full box`);
    ink = await renderText(layout.text, layout.size, boxWidth, Math.ceil(boxHeight * 1.5), finalFlags);
  }
  if (!(ink.width >= 1)) {
    throw new Error("Shape Fit placed text that Photoshop reports as empty.");
  }

  // 5. Center the ink on the solved position, then check where it actually
  //    landed and correct any leftover offset (up to twice).
  await layer.translate(
    layout.centerX - (ink.left + ink.width / 2),
    layout.centerY - (ink.top + ink.height / 2)
  );
  let centerError = { x: 0, y: 0 };
  for (let check = 0; check < 2; check += 1) {
    const placed = await readLayerInkBounds(layer);
    centerError = {
      x: layout.centerX - (placed.left + placed.width / 2),
      y: layout.centerY - (placed.top + placed.height / 2)
    };
    if (Math.abs(centerError.x) <= 1 && Math.abs(centerError.y) <= 1) {
      break;
    }
    await layer.translate(centerError.x, centerError.y);
  }

  return {
    centerError,
    recoveredEmptyBox,
    chosenSize: layout.size,
    lineCount: layout.lines.length,
    fits: layout.fits,
    usedMask,
    renderCount,
    usedCachedMetrics: Boolean(cachedMetrics)
  };
}

// One-line description of a Shape Fit result for the status panel, so a
// paste that looks wrong can be diagnosed without the debug trace.
function buildShapeFitSummary(result, settings) {
  if (!result) {
    return "";
  }
  const parts = [
    `size ${result.chosenSize}`,
    `${result.lineCount} line${result.lineCount === 1 ? "" : "s"}`,
    result.usedMask ? "bubble shape read" : "oval estimate",
    `${result.renderCount} renders${result.usedCachedMetrics ? " (cached font)" : ""}`,
    `1-step undo ${loadOneStepUndoEnabled() ? "on" : "off"}`
  ];
  if (result.recoveredEmptyBox) {
    parts.push("box was hiding the text, re-expanded");
  }
  if (result.centerError) {
    parts.push(`center off ${result.centerError.x.toFixed(1)}, ${result.centerError.y.toFixed(1)} px`);
  }
  const sizePercent = Number(settings && settings.sizeScalePercent) || 100;
  const skewPercent = Number(settings && settings.centerSkewPercent) || 0;
  parts.push(`sliders: size ${sizePercent}%, centering ${skewPercent === 0 ? "default" : `${skewPercent > 0 ? "up" : "down"} ${Math.abs(skewPercent)}%`}, padding ${Number(settings && settings.padding) || 0}`);
  return `Fit: ${parts.join(" · ")}`;
}

// Font measurements for Shape Fit, per font, document and leading, kept for
// the session so only the first bubble in a font pays for probe renders.
const fontMetricsCache = new Map();

function getFontMetricsKey(fontName, doc, leadingRatio) {
  const docId = doc && doc.id !== undefined ? doc.id : "?";
  const resolution = doc && doc.resolution ? doc.resolution : "?";
  return `${String(fontName || "").trim().toLowerCase()}|${docId}|${resolution}|${leadingRatio.toFixed(3)}`;
}

const boldFontVariantCache = new Map();

// Finds the bold style of a font's family (e.g. "CCWildWords-Bold" for
// "CCWildWords-Regular"). Returns "" when the family has no bold, in which
// case bold runs use Photoshop's faux bold instead.
function findBoldFontVariant(fontName) {
  const key = String(fontName || "").trim();
  if (boldFontVariantCache.has(key)) {
    return boldFontVariantCache.get(key);
  }
  let result = "";
  try {
    const resolved = resolveFontReference(key);
    const baseFont = resolved && resolved.resolved ? getFontByPostScriptName(resolved.resolved) : null;
    const family = baseFont && baseFont.family ? String(baseFont.family).trim() : "";
    if (family) {
      let best = null;
      let bestScore = Infinity;
      for (let index = 0; index < app.fonts.length; index += 1) {
        const font = app.fonts[index];
        const style = String(font && font.style || "").trim();
        if (!font || String(font.family || "").trim() !== family || !/bold/i.test(style)) {
          continue;
        }
        if (/italic|oblique/i.test(style)) {
          continue;
        }
        // Prefer plain "Bold" over "Semibold"/"Extra Bold".
        const score = /^bold$/i.test(style) ? 0 : (/semi|demi|extra|ultra|black/i.test(style) ? 2 : 1);
        if (score < bestScore) {
          bestScore = score;
          best = font;
        }
      }
      result = best && best.postScriptName ? best.postScriptName : "";
    }
  } catch (error) {
    console.log("Could not look up a bold font variant.", error);
  }
  boldFontVariantCache.set(key, result);
  return result;
}

// Shrinks the paragraph box around the fitted text. Photoshop hangs
// paragraph text from the top of its box, so any spare height collects at the
// bottom and makes the box sit low around the text. This finds the narrowest
// width that causes no extra wrapping and the shortest height that still shows
// every line. For comic fonts the remaining space above and below the text is
// then about equal, so the box frames the text evenly. Returns the final box
// size and ink bounds.
// minHeight: the box is never made shorter than this, whatever Photoshop
// reports, so a bad reading can't push every line out of the box.
async function snugShapeFitBox(ink, boxWidth, boxHeight, renderAt, predictedHeight = 0, minHeight = 0) {
  const sameText = (candidate) =>
    candidate &&
    candidate.width > 0 &&
    Math.abs(candidate.height - ink.height) <= 1.5 &&
    Math.abs(candidate.width - ink.width) <= 1.5;
  let width = boxWidth;
  let height = boxHeight;
  let current = ink;

  // Width: a small margin past the widest line is enough when centered.
  const snugWidth = Math.ceil(ink.width * 1.04 + 4);

  // Fast path: try the predicted size in one render.
  const safePrediction = predictedHeight > 0 ? Math.max(predictedHeight, minHeight) : 0;
  if (safePrediction > 0 && safePrediction < height && snugWidth < width) {
    const candidate = await renderAt(snugWidth, safePrediction);
    if (sameText(candidate)) {
      return { width: snugWidth, height: safePrediction, ink: candidate };
    }
  }

  if (snugWidth < width) {
    const candidate = await renderAt(snugWidth, height);
    if (sameText(candidate)) {
      width = snugWidth;
      current = candidate;
    } else {
      current = await renderAt(width, height);
    }
  }

  // Height: binary search for the shortest box that hides nothing.
  let low = Math.max(Math.floor(ink.height), Math.floor(minHeight) - 1);
  let high = height;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    const candidate = await renderAt(width, middle);
    if (sameText(candidate)) {
      high = middle;
      current = candidate;
    } else {
      low = middle;
    }
  }

  if (high !== height || !sameText(current)) {
    height = high;
    current = await renderAt(width, height);
  }
  if (!sameText(current)) {
    // Something unexpected happened; restore the original box.
    width = boxWidth;
    height = boxHeight;
    current = await renderAt(width, height);
  }

  return { width, height, ink: current };
}

// Reads the layer's bounds until two reads in a row agree. Right after a
// text edit Photoshop can still report the previous text's bounds for a
// moment; trusting that first read put text off-center when a paste needed
// only a couple of renders.
const BOUNDS_SETTLE_MAX_READS = 5;
const BOUNDS_SETTLE_DELAY_MS = 8;

async function readLayerInkBounds(layer) {
  let previous = await readLayerInkBoundsOnce(layer);
  for (let attempt = 1; attempt < BOUNDS_SETTLE_MAX_READS; attempt += 1) {
    const next = await readLayerInkBoundsOnce(layer);
    const settled = ["left", "top", "right", "bottom"].every(
      (key) => Math.abs(next[key] - previous[key]) < 0.01
    );
    if (settled) {
      return next;
    }
    previous = next;
    await waitForMs(BOUNDS_SETTLE_DELAY_MS);
  }
  return previous;
}

// Asks Photoshop for the layer's current bounds once. Right after a batchPlay
// edit the DOM bounds can still describe the previous text, so prefer a
// direct get.
async function readLayerInkBoundsOnce(layer) {
  try {
    const result = await action.batchPlay(
      [
        {
          _obj: "get",
          _target: [
            { _property: "boundsNoEffects" },
            { _ref: "layer", _id: layer.id }
          ],
          _options: { dialogOptions: "dontDisplay" }
        }
      ],
      { synchronousExecution: false }
    );
    const descriptor = result && result[0] && (result[0].boundsNoEffects || result[0].bounds);
    const read = (key) => {
      const value = descriptor && descriptor[key];
      return Number(value && typeof value === "object" ? value._value : value);
    };
    const left = read("left");
    const top = read("top");
    const right = read("right");
    const bottom = read("bottom");
    if ([left, top, right, bottom].every(Number.isFinite)) {
      // An empty rectangle is a real answer (e.g. the box hides every line),
      // so return it rather than possibly stale DOM bounds.
      return right > left && bottom > top
        ? cloneBounds({ left, top, right, bottom })
        : cloneBounds({ left, top, right: left, bottom: top });
    }
  } catch (error) {
    console.log("Could not read fresh layer bounds; using the DOM bounds.", error);
  }
  return cloneBounds(layer.boundsNoEffects || layer.bounds);
}

// Rejects a selection-mask profile that does not look like the bubble, so a
// bad mask read falls back to the oval estimate instead of squeezing text.
function isPlausibleShapeProfile(profile, bodyBounds) {
  // A linked-bubble lobe is judged against its own bounds.
  const reference = profile && profile.bounds ? profile.bounds : bodyBounds;
  if (!profile || !profile.rowCount || !reference || reference.width <= 0) {
    return false;
  }
  let widest = 0;
  let filledRows = 0;
  for (let row = 0; row < profile.rowCount; row += 1) {
    const width = profile.rights[row] - profile.lefts[row];
    if (width > 0) {
      filledRows += 1;
      widest = Math.max(widest, width);
    }
  }
  const expectedRows = profile.bounds
    ? profile.bounds.height / Math.max(profile.rowHeight, 1e-6)
    : profile.rowCount;
  return widest >= reference.width * 0.6 && filledRows >= expectedRows * 0.5;
}

function tryApplyCenterParagraphAlignment(textItem) {
  if (!textItem || !textItem.paragraphStyle) {
    return;
  }

  try {
    const centerJustification =
      (constants.Justification && (constants.Justification.CENTER_ALIGN || constants.Justification.CENTER)) ||
      undefined;

    if (centerJustification !== undefined) {
      textItem.paragraphStyle.justification = centerJustification;
    }
  } catch (error) {
    console.log("Center justification could not be applied.", error);
  }
}

function getLayerFontName(layer) {
  try {
    return layer && layer.textItem && layer.textItem.characterStyle
      ? layer.textItem.characterStyle.font
      : "";
  } catch (error) {
    console.log("Could not read the current layer font.", error);
    return "";
  }
}

async function applyRequestedFont(layer, textItem, requestedFontName, styleOptions = {}) {
  const fontResult = resolveFontReference(requestedFontName);

  if (!fontResult.requested) {
    return fontResult;
  }

  let applied = false;
  let directApplyError = null;

  try {
    textItem.characterStyle.font = fontResult.resolved;
    applied = true;
  } catch (error) {
    directApplyError = error;
    console.log(`Font "${fontResult.requested}" could not be applied directly. Trying batchPlay fallback.`, error);
  }

  if (applied) {
    const currentLayerFont = normalizeFontLookup(getLayerFontName(layer) || "");
    const resolvedFont = normalizeFontLookup(fontResult.resolved || "");
    const requestedFont = normalizeFontLookup(fontResult.requested || "");
    const directApplyLooksCorrect = !currentLayerFont ||
      currentLayerFont === resolvedFont ||
      currentLayerFont === requestedFont;

    if (directApplyLooksCorrect) {
      return {
        ...fontResult,
        applied: true,
        error: null
      };
    }
  }

  try {
    await setTextLayerCharacterStyle(layer, textItem ? textItem.contents || "" : "", {
      fontSize: Number(styleOptions && styleOptions.fontSize) || Number(textItem && textItem.characterStyle && textItem.characterStyle.size) || 12,
      requestedFontName: fontResult.resolved,
      requestedColorHex: normalizeHexColor((styleOptions && styleOptions.requestedColorHex) || ""),
      leadingPx: Number(styleOptions && styleOptions.leadingPx) || Number(textItem && textItem.characterStyle && textItem.characterStyle.leading) || 0
    });
    applied = true;
  } catch (error) {
    console.log(`Font "${fontResult.requested}" could not be applied through batchPlay.`, error);
  }

  if (!applied) {
    try {
      if (textItem && textItem.characterStyle) {
        textItem.characterStyle.font = fontResult.resolved;
        applied = true;
      }
    } catch (error) {
      console.log(`Font "${fontResult.requested}" could not be restored after batchPlay fallback.`, error);
      return {
        ...fontResult,
        applied: false,
        error
      };
    }
  }

  return {
    ...fontResult,
    applied,
    error: applied ? null : directApplyError
  };
}

function parseHexColorToRgb(hexColor) {
  const normalized = normalizeHexColor(hexColor);
  if (!normalized) {
    return null;
  }

  const digits = normalized.slice(1);
  return {
    red: parseInt(digits.slice(0, 2), 16),
    green: parseInt(digits.slice(2, 4), 16),
    blue: parseInt(digits.slice(4, 6), 16)
  };
}

function buildRgbColorDescriptor(hexColor) {
  const rgb = parseHexColorToRgb(hexColor);
  if (!rgb) {
    return null;
  }

  return {
    _obj: "RGBColor",
    red: rgb.red,
    green: rgb.green,
    blue: rgb.blue
  };
}

async function applyRequestedTextColor(layer, textItem, requestedColorHex) {
  const normalizedColorHex = normalizeHexColor(requestedColorHex);
  if (!normalizedColorHex) {
    return;
  }

  const rgb = parseHexColorToRgb(normalizedColorHex);
  if (!rgb) {
    return;
  }

  try {
    textItem.characterStyle.color = {
      red: rgb.red,
      green: rgb.green,
      blue: rgb.blue
    };
  } catch (error) {
    console.log(`Could not apply script color ${normalizedColorHex} directly to the text layer.`, error);

    if (layer && layer.id) {
      try {
        await setTextLayerCharacterStyle(layer, textItem.contents || "", {
          fontSize: Number(textItem && textItem.characterStyle && textItem.characterStyle.size) || 12,
          requestedFontName: getLayerFontName(layer) || "",
          requestedColorHex: normalizedColorHex,
          leadingPx: Number(textItem && textItem.characterStyle && textItem.characterStyle.leading) || 0
        });
      } catch (innerError) {
        console.log(`Could not apply script color ${normalizedColorHex} through style-preserving batchPlay.`, innerError);
        try {
          await setTextLayerColor(layer, normalizedColorHex, textItem.contents || "");
        } catch (finalError) {
          console.log(`Could not apply script color ${normalizedColorHex} through legacy batchPlay.`, finalError);
        }
      }
    }
  }
}

function normalizeFitHintSize(value, minSize, maxSize) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }

  return Math.max(minSize, Math.min(maxSize, Math.round(parsed)));
}

function getHintedSearchRange(minSize, maxSize, hintSize) {
  const windowSize = Math.max(4, Math.round(hintSize * 0.24));
  return {
    min: Math.max(minSize, hintSize - windowSize),
    max: Math.min(maxSize, hintSize + windowSize)
  };
}

async function findBestTextFitForRange(
  layer,
  textItem,
  baseText,
  paddedBounds,
  minSize,
  maxSize,
  useParagraphBox,
  lineSpacingPercent,
  paragraphCandidateWidths = [],
  paragraphBoxWidth = 0,
  paragraphBoxHeight = 0,
  paragraphBoxPrepared = false,
  evaluationCache = null
) {
  let chosenSize = minSize;
  let chosenContents = useParagraphBox
    ? baseText
    : wrapForBubble(baseText, paddedBounds.width, paddedBounds.height, minSize);
  let chosenParagraphWidth = paragraphBoxWidth || 0;
  let chosenParagraphHeight = paragraphBoxHeight || 0;
  let chosenMeasuredBounds = null;
  let fallbackChoice = {
    overflowScore: Number.POSITIVE_INFINITY,
    qualityScore: Number.NEGATIVE_INFINITY,
    size: chosenSize,
    contents: chosenContents,
    paragraphWidth: paragraphBoxWidth || 0,
    paragraphHeight: paragraphBoxHeight || 0,
    measuredBounds: null
  };
  let foundFit = false;
  let low = minSize;
  let high = maxSize;
  const evaluateSize = async (size) => {
    const cacheKey = String(size);
    if (evaluationCache && evaluationCache.has(cacheKey)) {
      return evaluationCache.get(cacheKey);
    }

    const evaluation = await evaluateTextCandidatesForSize(
      layer,
      textItem,
      baseText,
      paddedBounds,
      size,
      useParagraphBox,
      lineSpacingPercent,
      paragraphCandidateWidths,
      paragraphBoxWidth,
      paragraphBoxHeight,
      paragraphBoxPrepared
    );

    if (evaluationCache) {
      evaluationCache.set(cacheKey, evaluation);
    }

    return evaluation;
  };

  while (low <= high) {
    const size = Math.floor((low + high) / 2);
    const evaluation = await evaluateSize(size);

    if (
      evaluation.bestFallback &&
      (evaluation.bestFallback.overflowScore < fallbackChoice.overflowScore ||
        (evaluation.bestFallback.overflowScore === fallbackChoice.overflowScore &&
          evaluation.bestFallback.qualityScore > fallbackChoice.qualityScore))
    ) {
      fallbackChoice = evaluation.bestFallback;
    }

    if (evaluation.bestFit) {
      foundFit = true;
      chosenSize = evaluation.bestFit.size;
      chosenContents = evaluation.bestFit.contents;
      chosenParagraphWidth = evaluation.bestFit.paragraphWidth || chosenParagraphWidth;
      chosenParagraphHeight = evaluation.bestFit.paragraphHeight || chosenParagraphHeight;
      chosenMeasuredBounds = evaluation.bestFit.measuredBounds
        ? cloneBounds(evaluation.bestFit.measuredBounds)
        : chosenMeasuredBounds;
      low = size + 1;
    } else {
      high = size - 1;
    }
  }

  if (!foundFit) {
    chosenSize = fallbackChoice.size;
    chosenContents = fallbackChoice.contents;
    chosenParagraphWidth = fallbackChoice.paragraphWidth || chosenParagraphWidth;
    chosenParagraphHeight = fallbackChoice.paragraphHeight || chosenParagraphHeight;
    chosenMeasuredBounds = fallbackChoice.measuredBounds
      ? cloneBounds(fallbackChoice.measuredBounds)
      : chosenMeasuredBounds;
  } else {
    const refinementWindow = useParagraphBox ? 2 : 2;
    const refinementMin = Math.max(minSize, chosenSize - refinementWindow);
    let refinedFit = null;

    for (let size = chosenSize; size >= refinementMin; size -= 1) {
      const refinementEvaluation = await evaluateSize(size);

      if (
        refinementEvaluation.bestFallback &&
        (refinementEvaluation.bestFallback.overflowScore < fallbackChoice.overflowScore ||
          (refinementEvaluation.bestFallback.overflowScore === fallbackChoice.overflowScore &&
            refinementEvaluation.bestFallback.qualityScore > fallbackChoice.qualityScore))
      ) {
        fallbackChoice = refinementEvaluation.bestFallback;
      }

      if (
        refinementEvaluation.bestFit &&
        (!refinedFit ||
          refinementEvaluation.bestFit.qualityScore > refinedFit.qualityScore ||
          (refinementEvaluation.bestFit.qualityScore === refinedFit.qualityScore &&
            refinementEvaluation.bestFit.size > refinedFit.size))
      ) {
        refinedFit = refinementEvaluation.bestFit;
      }
    }

    if (refinedFit) {
      chosenSize = refinedFit.size;
      chosenContents = refinedFit.contents;
      chosenParagraphWidth = refinedFit.paragraphWidth || chosenParagraphWidth;
      chosenParagraphHeight = refinedFit.paragraphHeight || chosenParagraphHeight;
      chosenMeasuredBounds = refinedFit.measuredBounds
        ? cloneBounds(refinedFit.measuredBounds)
        : chosenMeasuredBounds;
    }
  }

  return {
    foundFit,
    chosenSize,
    chosenContents,
    chosenParagraphWidth,
    chosenParagraphHeight,
    chosenMeasuredBounds,
    fallbackChoice
  };
}

async function evaluateTextCandidatesForSize(
  layer,
  textItem,
  baseText,
  paddedBounds,
  size,
  useParagraphBox,
  lineSpacingPercent,
  paragraphCandidateWidths = [],
  paragraphBoxWidth = 0,
  paragraphBoxHeight = 0,
  paragraphBoxPrepared = false
) {
  const candidates = useParagraphBox
    ? [baseText]
    : getWrapCandidatesForBubble(baseText, paddedBounds.width, paddedBounds.height, size);
  const toleranceScale = useParagraphBox ? 0.03 : 1;
  let bestFit = null;
  let bestFallback = null;

  for (const candidateContents of candidates) {
    const paragraphWidths = useParagraphBox && paragraphCandidateWidths.length
      ? paragraphCandidateWidths
      : [paragraphBoxWidth || 0];

    for (const candidateParagraphWidth of paragraphWidths) {
      let finalParagraphWidth = candidateParagraphWidth || paragraphBoxWidth || 0;
      let finalParagraphHeight = paragraphBoxHeight || 0;

      const reusePreparedParagraphBox = Boolean(
        useParagraphBox &&
        paragraphBoxPrepared &&
        candidateParagraphWidth === paragraphBoxWidth &&
        paragraphBoxHeight > 0
      );

      if (useParagraphBox && candidateParagraphWidth > 0 && paragraphBoxHeight > 0 && !reusePreparedParagraphBox) {
        await setParagraphTextBoxSize(layer, candidateParagraphWidth, paragraphBoxHeight, candidateContents, {
          fontSize: size,
          leadingPx: size * (lineSpacingPercent / 100)
        });
        textItem.contents = candidateContents;
        try {
          textItem.paragraphStyle.hyphenation = true;
        } catch (error) {
          console.log("Could not preserve hyphenation during paragraph fit search.", error);
        }
        applyTextSizing(textItem, size, lineSpacingPercent);
      } else {
        textItem.contents = candidateContents;
        applyTextSizing(textItem, size, lineSpacingPercent);
      }

      const bounds = layer.boundsNoEffects || layer.bounds;
      const overflowScore = measureOverflow(bounds, paddedBounds, toleranceScale);
      const qualityScore =
        measureFitQuality(bounds, paddedBounds, size, toleranceScale) +
        getOpticalCandidateFitAdjustment(candidateContents, paddedBounds, bounds);

      if (
        !bestFallback ||
        overflowScore < bestFallback.overflowScore ||
        (overflowScore === bestFallback.overflowScore && qualityScore > bestFallback.qualityScore)
      ) {
        bestFallback = {
          overflowScore,
          qualityScore,
          size,
          contents: candidateContents,
          paragraphWidth: finalParagraphWidth,
          paragraphHeight: finalParagraphHeight,
          measuredBounds: cloneBounds(bounds)
        };
      }

      if (fitsInside(bounds, paddedBounds, toleranceScale)) {
        if (!bestFit || qualityScore > bestFit.qualityScore) {
          bestFit = {
            qualityScore,
            size,
            contents: candidateContents,
            paragraphWidth: finalParagraphWidth,
            paragraphHeight: finalParagraphHeight,
            measuredBounds: cloneBounds(bounds)
          };
        }
      }
    }
  }

  return {
    bestFit,
    bestFallback
  };
}

function getOpticalCandidateFitAdjustment(candidateContents, targetBounds, sourceBounds) {
  const lines = String(candidateContents || "")
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    return 0;
  }

  const aspect = targetBounds.width / Math.max(targetBounds.height, 1);
  const compactText = lines.join("").replace(/[^A-Za-z0-9]/g, "");
  const widthFill = sourceBounds.width / Math.max(targetBounds.width, 1);

  if (lines.length === 1 && aspect < 0.95 && compactText.length <= 4) {
    const targetFillBase = compactText.length <= 2
      ? 0.48
      : 0.54;
    const targetFill = aspect < 0.72
      ? Math.max(0.45, targetFillBase - 0.03)
      : targetFillBase;
    const overflow = Math.max(0, widthFill - targetFill);
    const underfill = Math.max(0, targetFill - widthFill - 0.12);
    return -((overflow * overflow) * 950 + overflow * 170) - (underfill * 38);
  }

  return 0;
}

function getCompactSingleLineMaxFontSize(candidateContents, targetBounds, minFontSize = 1) {
  const lines = String(candidateContents || "")
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length !== 1) {
    return 0;
  }

  const line = lines[0];
  const compactText = line.replace(/[^A-Za-z0-9]/g, "");
  if (!compactText || compactText.length > 4) {
    return 0;
  }

  const aspect = targetBounds.width / Math.max(targetBounds.height, 1);
  if (aspect >= 0.95) {
    return 0;
  }

  const desiredFillBase = compactText.length <= 2 ? 0.48 : 0.54;
  const desiredFill = aspect < 0.72
    ? Math.max(0.43, desiredFillBase - 0.03)
    : desiredFillBase;
  const visualUnits = estimateSingleLineVisualUnits(line);
  const estimatedSize = Math.round(
    (targetBounds.width * desiredFill) / Math.max(visualUnits * 0.6, 1)
  );

  return Math.max(Number(minFontSize) || 1, estimatedSize);
}

function estimateSingleLineVisualUnits(text) {
  const source = String(text || "");
  let units = 0;

  for (const char of source) {
    if (/\s/.test(char)) {
      units += 0.3;
    } else if (/[A-Z]/.test(char)) {
      units += 1;
    } else if (/[a-z0-9]/.test(char)) {
      units += 0.9;
    } else if (/[.!?,…]/.test(char)) {
      units += 0.45;
    } else {
      units += 0.8;
    }
  }

  return Math.max(units, 1);
}

function applyTextSizing(textItem, size, lineSpacingPercent) {
  textItem.characterStyle.size = size;

  try {
    textItem.characterStyle.useAutoLeading = false;
  } catch (error) {
    console.log("Auto leading toggle is not available.", error);
  }

  try {
    textItem.characterStyle.leading = size * (lineSpacingPercent / 100);
  } catch (error) {
    console.log("Custom leading could not be applied.", error);
  }
}

function findLayerByName(doc, name) {
  try {
    return doc.layers.getByName(name);
  } catch (error) {
    return null;
  }
}

function isTextLayer(layer) {
  try {
    return Boolean(layer && layer.textItem);
  } catch (error) {
    return false;
  }
}

function getActiveTextLayer(doc) {
  if (!doc || !doc.activeLayers || !doc.activeLayers.length) {
    return null;
  }

  const activeLayer = doc.activeLayers[0];
  return isTextLayer(activeLayer) ? activeLayer : null;
}

function findFirstTextLayerInCollection(layerCollection) {
  if (!layerCollection || !layerCollection.length) {
    return null;
  }

  for (let index = 0; index < layerCollection.length; index += 1) {
    const layer = layerCollection[index];
    if (!layer) {
      continue;
    }

    if (layer.textItem) {
      return layer;
    }

    const nestedTextLayer = findFirstTextLayerInCollection(layer.layers);
    if (nestedTextLayer) {
      return nestedTextLayer;
    }
  }

  return null;
}

function findReusableTextTemplate(doc, preferredLayerName = "") {
  if (!doc) {
    return null;
  }

  const normalizedPreferredLayerName = String(preferredLayerName || "").trim();
  if (!normalizedPreferredLayerName) {
    return null;
  }

  const namedTemplateLayer = findLayerByName(doc, normalizedPreferredLayerName);
  if (namedTemplateLayer && namedTemplateLayer.textItem) {
    return {
      layer: namedTemplateLayer,
      source: "current"
    };
  }

  if (app.documents && app.documents.length) {
    const currentDocumentKey = getDocumentKey(doc);
    for (let index = 0; index < app.documents.length; index += 1) {
      const openDocument = app.documents[index];
      if (!openDocument || getDocumentKey(openDocument) === currentDocumentKey) {
        continue;
      }

      const namedOtherTextLayer = findLayerByName(openDocument, normalizedPreferredLayerName);
      if (namedOtherTextLayer && namedOtherTextLayer.textItem) {
        return {
          layer: namedOtherTextLayer,
          source: "other",
          sourceDocumentName: openDocument.title || "Untitled Document"
        };
      }
    }
  }

  return null;
}

function countTextLayersInCollection(layerCollection) {
  if (!layerCollection || !layerCollection.length) {
    return 0;
  }

  let count = 0;
  for (let index = 0; index < layerCollection.length; index += 1) {
    const layer = layerCollection[index];
    if (!layer) {
      continue;
    }

    if (layer.textItem) {
      count += 1;
    }

    if (layer.layers && layer.layers.length) {
      count += countTextLayersInCollection(layer.layers);
    }
  }

  return count;
}

function collectTextLayersInCollection(layerCollection, output = []) {
  if (!layerCollection || !layerCollection.length) {
    return output;
  }

  for (let index = 0; index < layerCollection.length; index += 1) {
    const layer = layerCollection[index];
    if (!layer) {
      continue;
    }

    if (layer.textItem) {
      output.push(layer);
    }

    if (layer.layers && layer.layers.length) {
      collectTextLayersInCollection(layer.layers, output);
    }
  }

  return output;
}

function getAllTextLayers(doc) {
  if (!doc || !doc.layers) {
    return [];
  }

  return collectTextLayersInCollection(doc.layers, []);
}

function collectLayersInCollection(layerCollection, output = []) {
  if (!layerCollection || !layerCollection.length) {
    return output;
  }

  for (let index = 0; index < layerCollection.length; index += 1) {
    const layer = layerCollection[index];
    if (!layer) {
      continue;
    }

    output.push(layer);

    if (layer.layers && layer.layers.length) {
      collectLayersInCollection(layer.layers, output);
    }
  }

  return output;
}

function getAllLayers(doc) {
  if (!doc || !doc.layers) {
    return [];
  }

  return collectLayersInCollection(doc.layers, []);
}

async function cleanupTemporaryTextCreationLayers(doc) {
  const layers = getAllLayers(doc);
  const temporaryLayers = layers.filter((layer) => {
    const name = String((layer && layer.name) || "");
    return layer && layer.id && /^(CBL Host|CBL Warmup)\b/.test(name);
  });

  for (const layer of temporaryLayers) {
    await deleteLayerById(layer.id).catch((cleanupError) => {
      console.log("Could not remove temporary text creation layer.", cleanupError);
    });
  }
}

async function cleanupNonTextLayerByName(doc, layerName, reason = "") {
  const normalizedName = String(layerName || "").trim();
  if (!doc || !normalizedName) {
    return 0;
  }

  const layersToDelete = [];
  const rememberLayer = (layer) => {
    if (!layer || !layer.id || layer.name !== normalizedName || isTextLayer(layer)) {
      return;
    }

    if (!layersToDelete.some((candidate) => candidate.id === layer.id)) {
      layersToDelete.push(layer);
    }
  };

  try {
    if (doc.activeLayers && doc.activeLayers.length) {
      rememberLayer(doc.activeLayers[0]);
    }
  } catch (error) {
    console.log("Could not inspect the active layer during non-text cleanup.", error);
  }

  getAllLayers(doc).forEach(rememberLayer);

  for (const layer of layersToDelete) {
    pushTextCreationTrace(
      "cleanup-nontext",
      `${reason || "unknown"} | ${normalizedName} | id=${layer.id || "unknown"}`
    );
    await deleteLayerById(layer.id).catch((cleanupError) => {
      pushTextCreationTrace("cleanup-nontext-failed", describeErrorForDebug(cleanupError));
      console.log("Could not remove non-text layer created during text creation.", cleanupError);
    });
  }

  return layersToDelete.length;
}

async function cleanupFailedBalloonShellLayers(doc) {
  if (!doc) {
    return 0;
  }

  const failedShells = getAllLayers(doc).filter((layer) => {
    const name = String((layer && layer.name) || "");
    return layer && layer.id && /^Balloon \d+\b/.test(name) && !isTextLayer(layer);
  });

  for (const layer of failedShells) {
    pushTextCreationTrace("cleanup-balloon-shell", `${layer.name || "unnamed"} | id=${layer.id || "unknown"}`);
    await deleteLayerById(layer.id).catch((cleanupError) => {
      pushTextCreationTrace("cleanup-balloon-shell-failed", describeErrorForDebug(cleanupError));
      console.log("Could not remove failed balloon shell layer.", cleanupError);
    });
  }

  return failedShells.length;
}

function getCurrentToolDebugLabel() {
  try {
    return app.currentTool && app.currentTool.id
      ? String(app.currentTool.id)
      : "unknown";
  } catch (error) {
    return "unavailable";
  }
}

function trySetCurrentToolId(toolId) {
  if (!toolId) {
    return false;
  }

  try {
    app.currentTool = toolId;
  } catch (error) {
    // Ignore direct-set failures and try the alternate shape below.
  }

  if (getCurrentToolDebugLabel() === toolId) {
    return true;
  }

  try {
    app.currentTool = { id: toolId };
  } catch (error) {
    // Ignore object-set failures; caller will treat it as an unavailable switch.
  }

  return getCurrentToolDebugLabel() === toolId;
}

// Makes the layer the only selected layer. Must run inside a modal.
async function selectLayerById(layerId) {
  try {
    await action.batchPlay(
      [
        {
          _obj: "select",
          _target: [{ _ref: "layer", _id: layerId }],
          makeVisible: false,
          _options: { dialogOptions: "dontDisplay" }
        }
      ],
      {}
    );
    return true;
  } catch (error) {
    console.log("Could not select the layer before re-fitting it.", error);
    return false;
  }
}

async function trySelectToolByBatchPlay(toolId) {
  if (!toolId) {
    return false;
  }

  const attempts = [
    {
      _obj: "select",
      _target: [{ _ref: toolId }],
      dontRecord: true,
      forceNotify: true,
      _options: {
        dialogOptions: "silent"
      }
    },
    {
      _obj: "select",
      _target: [{ _ref: "tool", _enum: "ordinal", _value: "targetEnum" }],
      to: { _ref: toolId },
      dontRecord: true,
      forceNotify: true,
      _options: {
        dialogOptions: "silent"
      }
    }
  ];

  for (const descriptor of attempts) {
    try {
      const result = await action.batchPlay([descriptor], {
        immediateRedraw: true,
        synchronousExecution: true
      });
      const firstResult = result && result[0];
      if (firstResult && firstResult._obj === "error") {
        continue;
      }
    } catch (error) {
      continue;
    }

    await waitForMs(TEXT_ENGINE_PREFLIGHT_DELAY_MS);
    if (getCurrentToolDebugLabel() === toolId) {
      return true;
    }
  }

  return false;
}

async function maybeSwitchToSafePlacementTool() {
  const before = getCurrentToolDebugLabel();
  if (!before || (!DISRUPTIVE_TEXT_PLACEMENT_TOOL_IDS.has(before) && before !== "unknown")) {
    return {
      before,
      after: before,
      mode: "minimal"
    };
  }

  for (const toolId of SAFE_TEXT_PLACEMENT_TOOL_IDS) {
    if (trySetCurrentToolId(toolId) || await trySelectToolByBatchPlay(toolId)) {
      return {
        before,
        after: getCurrentToolDebugLabel(),
        mode: `switch-${toolId}`
      };
    }
  }

  return {
    before,
    after: getCurrentToolDebugLabel(),
    mode: "minimal"
  };
}

async function ensurePrimaryTextPlacementTool() {
  const before = getCurrentToolDebugLabel();
  if (before === PRIMARY_TEXT_PLACEMENT_TOOL_ID) {
    return {
      before,
      after: before,
      mode: "primary"
    };
  }

  if (
    trySetCurrentToolId(PRIMARY_TEXT_PLACEMENT_TOOL_ID) ||
    await trySelectToolByBatchPlay(PRIMARY_TEXT_PLACEMENT_TOOL_ID)
  ) {
    return {
      before,
      after: getCurrentToolDebugLabel(),
      mode: "switch-primary"
    };
  }

  return maybeSwitchToSafePlacementTool();
}

async function primePhotoshopTextCreationToolState(doc, reason = "") {
  const before = getCurrentToolDebugLabel();
  const selectedPrimaryTool = trySetCurrentToolId(PRIMARY_TEXT_PLACEMENT_TOOL_ID) || await trySelectToolByBatchPlay(PRIMARY_TEXT_PLACEMENT_TOOL_ID);
  const channelsChanged = ensureCompositeChannelsActive(doc);
  const after = getCurrentToolDebugLabel();
  lastTextPrimeReport = `${before}->${after} primary=${selectedPrimaryTool ? "ok" : "no"} channels=${channelsChanged ? "synced" : "ok"}`;

  pushTextCreationTrace(
    reason ? `prime ${reason}` : "prime",
    lastTextPrimeReport
  );

  if (selectedPrimaryTool || channelsChanged) {
    await waitForMs(TEXT_ENGINE_CLEAR_DELAY_MS);
  }
}

async function restorePreferredTool(toolId, reason = "") {
  const targetToolId = String(toolId || "").trim();
  const before = getCurrentToolDebugLabel();

  if (!targetToolId || targetToolId === "unknown" || targetToolId === "unavailable") {
    return {
      before,
      after: before,
      restored: false,
      mode: "restore-skipped"
    };
  }

  return core.executeAsModal(async () => {
    const modalBefore = getCurrentToolDebugLabel();
    if (modalBefore === targetToolId) {
      return {
        before: modalBefore,
        after: modalBefore,
        restored: true,
        mode: "already-active"
      };
    }

    const restored = trySetCurrentToolId(targetToolId) || await trySelectToolByBatchPlay(targetToolId);
    return {
      before: modalBefore,
      after: getCurrentToolDebugLabel(),
      restored,
      mode: restored ? `restore-${targetToolId}` : "restore-failed"
    };
  }, {
    commandName: reason ? `Restore Tool (${reason})` : "Restore Tool",
    interactive: true
  });
}

function buildToolRestoreMessage(toolRestoreResult) {
  if (!toolRestoreResult) {
    return "";
  }

  if (toolRestoreResult.restored) {
    return "";
  }

  if (toolRestoreResult.mode === "restore-skipped") {
    return "";
  }

  return " Photoshop could not restore your previous tool.";
}

function getDocumentModeDebugLabel(doc) {
  try {
    const mode = doc && doc.mode;
    if (!mode) {
      return "unknown";
    }

    if (typeof mode === "string") {
      return mode;
    }

    if (typeof mode.toString === "function") {
      return String(mode.toString());
    }
  } catch (error) {
    // Ignore debug-read failures.
  }

  return "unknown";
}

function getActiveLayerDebugLabel(doc) {
  try {
    if (!doc || !doc.activeLayers || !doc.activeLayers.length) {
      return "none";
    }

    const activeLayer = doc.activeLayers[0];
    if (!activeLayer) {
      return "none";
    }

    const name = activeLayer.name ? String(activeLayer.name) : "unnamed";
    return `${shortenDebugText(name, 18)}/${activeLayer.textItem ? "text" : "layer"}`;
  } catch (error) {
    return "unavailable";
  }
}

function getActiveChannelsDebugLabel(doc) {
  try {
    if (!doc || !Array.isArray(doc.activeChannels) || !doc.activeChannels.length) {
      return "none";
    }

    return doc.activeChannels
      .map((channel) => (channel && channel.name ? String(channel.name) : "?"))
      .slice(0, 4)
      .join(",");
  } catch (error) {
    return "unavailable";
  }
}

function getSelectionDebugLabel(doc) {
  try {
    if (!doc || !doc.selection || !doc.selection.bounds) {
      return "none";
    }

    return getBoundsDebugLabel(cloneBounds(doc.selection.bounds));
  } catch (error) {
    return "none";
  }
}

function getBoundsDebugLabel(bounds) {
  if (!bounds) {
    return "none";
  }

  const normalized = cloneBounds(bounds);
  return `${Math.round(normalized.width)}x${Math.round(normalized.height)}@${Math.round(normalized.left)},${Math.round(normalized.top)}`;
}

function shortenDebugText(value, maxLength = 36) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) {
    return "none";
  }

  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, Math.max(1, maxLength - 3))}...`;
}

function buildTextCreationDebugSummary({
  doc,
  bounds,
  fontSize,
  placeholderText,
  requestedFontName,
  requestedColorHex,
  templateLayer,
  templateDuplicateError,
  warmupAttempted,
  warmupSucceeded
}) {
  const paragraphOuterBounds = bounds ? getParagraphOuterBounds(bounds) : null;
  const paragraphBoxWidth = paragraphOuterBounds ? getParagraphTextBoxWidth(paragraphOuterBounds) : 0;
  const paragraphBoxHeight = paragraphOuterBounds ? getParagraphTextBoxHeight(paragraphOuterBounds, fontSize) : 0;
  const modalState = typeof core.isModal === "boolean"
    ? (core.isModal ? "yes" : "no")
    : "unknown";
  const parts = [
    `version=${PLUGIN_DISPLAY_VERSION}`,
    `ps=${shortenDebugText(app && app.version ? app.version : "unknown", 12)}`,
    `tool=${getCurrentToolDebugLabel()}`,
    `preflightTool=${shortenDebugText(lastTextStabilizeReport || "unknown", 24)}`,
    `prime=${shortenDebugText(lastTextPrimeReport || "unknown", 42)}`,
    `modal=${modalState}`,
    `domAPI=${doc && typeof doc.createTextLayer === "function" ? "yes" : "no"}`,
    `doc=${shortenDebugText(doc && doc.title ? doc.title : "Untitled", 22)}`,
    `mode=${shortenDebugText(getDocumentModeDebugLabel(doc), 18)}`,
    `res=${Math.round(Number(doc && doc.resolution) || 0)}`,
    `textLayers=${countTextLayersInCollection(doc && doc.layers)}`,
    `active=${getActiveLayerDebugLabel(doc)}`,
    `channels=${shortenDebugText(getActiveChannelsDebugLabel(doc), 18)}`,
    `selection=${getSelectionDebugLabel(doc)}`,
    `template=${templateLayer ? shortenDebugText(templateLayer.name || "unnamed", 20) : "none"}`,
    `seed=${shortenDebugText(placeholderText, 20)}`,
    `reqFont=${shortenDebugText(requestedFontName || "default", 20)}`,
    `reqColor=${shortenDebugText(requestedColorHex || "default", 20)}`,
    `startFont=${Math.round(Number(fontSize) || 0)}`,
    `bounds=${getBoundsDebugLabel(paragraphOuterBounds)}`,
    `box=${Math.round(paragraphBoxWidth)}x${Math.round(paragraphBoxHeight)}`,
    `warmup=${warmupAttempted ? (warmupSucceeded ? "ok" : "failed") : "skipped"}`
  ];

  if (templateDuplicateError) {
    parts.push(`templateDup=${shortenDebugText(templateDuplicateError, 28)}`);
  }

  return `\nDebug: ${parts.join(" | ")}${formatTextCreationTrace()}`;
}

async function createTextLayerInBubble(layerName, fontSize, bounds, doc, templateLayerName = "", seedText = "", requestedFontName = "", requestedColorHex = "") {
  const placeholderText = buildTextLayerSeedText(seedText);
  const templateInfo = findReusableTextTemplate(doc, templateLayerName);
  const templateLayer = templateInfo ? templateInfo.layer : null;
  let templateDuplicateError = "";
  let warmupAttempted = false;
  let warmupSucceeded = false;

  pushTextCreationTrace(
    "createTextLayerInBubble",
    `seed=${placeholderText} | font=${Math.round(Number(fontSize) || 0)} | request=${requestedFontName || "default"} | color=${requestedColorHex || "default"} | template=${templateLayer ? templateLayer.name || "unnamed" : "none"}`
  );

  await cleanupTemporaryTextCreationLayers(doc);
  await cleanupNonTextLayerByName(doc, layerName, "pre-create");

  if (templateLayer) {
    try {
      const duplicatedLayer = await duplicateTextLayerTemplate(templateLayer, layerName, doc, templateInfo || undefined);
      if (duplicatedLayer) {
        pushTextCreationTrace(
          "template",
          `reused=${templateLayer.name || "unnamed"} | source=${templateInfo && templateInfo.source ? templateInfo.source : "current"}`
        );
        return duplicatedLayer;
      }
    } catch (error) {
      templateDuplicateError = error && error.message ? error.message : String(error);
      pushTextCreationTrace("template-failed", describeErrorForDebug(error));
      console.log("Template text layer duplication failed; falling back to normal creation.", error);
    }
  }

  const firstAttempt = await tryCreateTextLayerFallbacks(layerName, placeholderText, fontSize, bounds, doc, requestedFontName, requestedColorHex);
  if (firstAttempt.layer) {
    pushTextCreationTrace("create-success", "first-attempt");
    return firstAttempt.layer;
  }

  const createErrors = [...firstAttempt.errors];
  const firstErrorMessage = createErrors.join(" | ");
  if (firstErrorMessage && isTextEngineInitializationError(new Error(firstErrorMessage))) {
    warmupAttempted = true;
    pushTextCreationTrace("warmup", "starting");
    warmupSucceeded = await warmupPhotoshopTextEngine(doc);
    if (warmupSucceeded) {
      await waitForMs(TEXT_ENGINE_WARMUP_DELAY_MS);
      const secondAttempt = await tryCreateTextLayerFallbacks(layerName, placeholderText, fontSize, bounds, doc, requestedFontName, requestedColorHex);
      if (secondAttempt.layer) {
        pushTextCreationTrace("create-success", "after-warmup");
        return secondAttempt.layer;
      }

      if (secondAttempt.errors.length) {
        createErrors.push(`After text-engine warm-up: ${secondAttempt.errors.join(" | ")}`);
      }
    }
  }

  const debugSummary = buildTextCreationDebugSummary({
    doc,
    bounds,
    fontSize,
    placeholderText,
    requestedFontName,
    requestedColorHex,
    templateLayer,
    templateDuplicateError,
    warmupAttempted,
    warmupSucceeded
  });

  throw new Error(`${createErrors.join(" | ") || "Photoshop could not create a text layer."}${debugSummary}`);
}

function buildTextLayerSeedText(text) {
  const cleaned = normalizeEditorText(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "A";
  }

  const firstWord = cleaned.split(" ")[0];
  if (firstWord) {
    return firstWord.slice(0, 24);
  }

  return cleaned.slice(0, 24) || "A";
}

async function tryCreateTextLayerFallbacks(layerName, textContents, fontSize, bounds, doc, requestedFontName = "", requestedColorHex = "") {
  const errors = [];

  await primePhotoshopTextCreationToolState(doc, "create");
  await cleanupNonTextLayerByName(doc, layerName, "fallback-start");

  try {
    pushTextCreationTrace("point-attempt", `len=${textContents.length}`);
    await stabilizePhotoshopTextState(doc, "point");
    const pointLayer = await createPointTextLayer(layerName, textContents, bounds, doc);
    if (pointLayer) {
      try {
        await setTextLayerCharacterStyle(pointLayer, textContents, {
          fontSize,
          requestedFontName,
          requestedColorHex
        });
      } catch (styleError) {
        pushTextCreationTrace("point-style-failed", describeErrorForDebug(styleError));
      }

      pushTextCreationTrace("point-success", `${pointLayer.name || "unnamed"} | id=${pointLayer.id || "unknown"}`);
      return {
        layer: pointLayer,
        errors
      };
    }

    pushTextCreationTrace("point-empty", "no layer returned");
    await cleanupNonTextLayerByName(doc, layerName, "after-point-empty");
    errors.push("Point text creation returned no layer.");
  } catch (error) {
    pushTextCreationTrace("point-failed", describeErrorForDebug(error));
    await cleanupNonTextLayerByName(doc, layerName, "after-point-failed");
    errors.push(`Point text creation failed: ${error.message || String(error)}`);
  }

  try {
    pushTextCreationTrace("point-pt-attempt", `len=${textContents.length}`);
    await stabilizePhotoshopTextState(doc, "point-pt");
    const pointLayer = await createPointTextLayer(layerName, textContents, bounds, doc, { unit: "pointsUnit" });
    if (pointLayer) {
      try {
        await setTextLayerCharacterStyle(pointLayer, textContents, {
          fontSize,
          requestedFontName,
          requestedColorHex
        });
      } catch (styleError) {
        pushTextCreationTrace("point-pt-style-failed", describeErrorForDebug(styleError));
      }

      pushTextCreationTrace("point-pt-success", `${pointLayer.name || "unnamed"} | id=${pointLayer.id || "unknown"}`);
      return {
        layer: pointLayer,
        errors
      };
    }

    pushTextCreationTrace("point-pt-empty", "no layer returned");
    await cleanupNonTextLayerByName(doc, layerName, "after-point-pt-empty");
    errors.push("Point text creation with point units returned no layer.");
  } catch (error) {
    pushTextCreationTrace("point-pt-failed", describeErrorForDebug(error));
    await cleanupNonTextLayerByName(doc, layerName, "after-point-pt-failed");
    errors.push(`Point text creation with point units failed: ${error.message || String(error)}`);
  }

  try {
    pushTextCreationTrace("layer-point-attempt", `len=${textContents.length}`);
    await stabilizePhotoshopTextState(doc, "layer-point");
    const layerPointLayer = await createLayerTargetPointTextLayer(layerName, textContents, bounds, doc);
    if (layerPointLayer) {
      try {
        await setTextLayerCharacterStyle(layerPointLayer, textContents, {
          fontSize,
          requestedFontName,
          requestedColorHex
        });
      } catch (styleError) {
        pushTextCreationTrace("layer-point-style-failed", describeErrorForDebug(styleError));
      }

      pushTextCreationTrace("layer-point-success", `${layerPointLayer.name || "unnamed"} | id=${layerPointLayer.id || "unknown"}`);
      return {
        layer: layerPointLayer,
        errors
      };
    }

    pushTextCreationTrace("layer-point-empty", "no layer returned");
    await cleanupNonTextLayerByName(doc, layerName, "after-layer-point-empty");
    errors.push("Layer-target point text creation returned no layer.");
  } catch (error) {
    pushTextCreationTrace("layer-point-failed", describeErrorForDebug(error));
    await cleanupNonTextLayerByName(doc, layerName, "after-layer-point-failed");
    errors.push(`Layer-target point text creation failed: ${error.message || String(error)}`);
  }

  try {
    await cleanupNonTextLayerByName(doc, layerName, "before-bare");
    pushTextCreationTrace("bare-attempt", `len=${textContents.length}`);
    await stabilizePhotoshopTextState(doc, "bare");
    const bareLayer = await createBareTextLayer(layerName, doc);
    if (bareLayer) {
      pushTextCreationTrace("bare-success", `${bareLayer.name || "unnamed"} | id=${bareLayer.id || "unknown"}`);
      return {
        layer: bareLayer,
        errors
      };
    }

    pushTextCreationTrace("bare-empty", "no layer returned");
    await cleanupNonTextLayerByName(doc, layerName, "after-bare-empty");
    errors.push("Bare text creation returned no layer.");
  } catch (error) {
    pushTextCreationTrace("bare-failed", describeErrorForDebug(error));
    await cleanupNonTextLayerByName(doc, layerName, "after-bare-failed");
    errors.push(`Bare text creation failed: ${error.message || String(error)}`);
    console.log("Bare text layer creation failed; falling back to richer batchPlay text-layer creation.", error);
  }

  try {
    await cleanupNonTextLayerByName(doc, layerName, "before-plain");
    pushTextCreationTrace("plain-attempt", `len=${textContents.length}`);
    await stabilizePhotoshopTextState(doc, "plain");
    const plainLayer = await createEmptyTextLayer(layerName, textContents, fontSize, doc, requestedFontName, requestedColorHex);
    if (plainLayer) {
      pushTextCreationTrace("plain-success", `${plainLayer.name || "unnamed"} | id=${plainLayer.id || "unknown"}`);
      return {
        layer: plainLayer,
        errors
      };
    }

    pushTextCreationTrace("plain-empty", "no layer returned");
    await cleanupNonTextLayerByName(doc, layerName, "after-plain-empty");
    errors.push("Plain text creation returned no layer.");
  } catch (error) {
    pushTextCreationTrace("plain-failed", describeErrorForDebug(error));
    await cleanupNonTextLayerByName(doc, layerName, "after-plain-failed");
    errors.push(`Plain text creation failed: ${error.message || String(error)}`);
  }

  try {
    await cleanupNonTextLayerByName(doc, layerName, "before-box");
    pushTextCreationTrace("box-attempt", `len=${textContents.length}`);
    await stabilizePhotoshopTextState(doc, "box");
    const boxLayer = await createBoxTextLayer(layerName, textContents, fontSize, bounds, doc, requestedFontName, requestedColorHex);
    if (boxLayer) {
      pushTextCreationTrace("box-success", `${boxLayer.name || "unnamed"} | id=${boxLayer.id || "unknown"}`);
      return {
        layer: boxLayer,
        errors
      };
    }

    pushTextCreationTrace("box-empty", "no layer returned");
    await cleanupNonTextLayerByName(doc, layerName, "after-box-empty");
    errors.push("Box text creation returned no layer.");
  } catch (error) {
    pushTextCreationTrace("box-failed", describeErrorForDebug(error));
    await cleanupNonTextLayerByName(doc, layerName, "after-box-failed");
    errors.push(`Box text creation failed: ${error.message || String(error)}`);
    console.log("Box text creation failed; falling back to DOM text-layer creation.", error);
  }

  if (!doc || typeof doc.createTextLayer !== "function") {
    pushTextCreationTrace("dom-skipped", "doc.createTextLayer unavailable");
    errors.push("DOM createTextLayer is unavailable in this Photoshop build.");
  } else {
    try {
      await cleanupNonTextLayerByName(doc, layerName, "before-dom");
      pushTextCreationTrace("dom-attempt", `len=${textContents.length}`);
      await stabilizePhotoshopTextState(doc, "dom");
      const domLayer = await createDomTextLayer(layerName, textContents, bounds, doc);
      if (domLayer) {
        pushTextCreationTrace("dom-success", `${domLayer.name || "unnamed"} | id=${domLayer.id || "unknown"}`);
        return {
          layer: domLayer,
          errors
        };
      }

      pushTextCreationTrace("dom-empty", "no layer returned");
      await cleanupNonTextLayerByName(doc, layerName, "after-dom-empty");
      errors.push("DOM createTextLayer returned no layer.");
    } catch (error) {
      pushTextCreationTrace("dom-failed", describeErrorForDebug(error));
      await cleanupNonTextLayerByName(doc, layerName, "after-dom-failed");
      errors.push(`DOM createTextLayer failed: ${error.message || String(error)}`);
      console.log("DOM text layer creation failed after batchPlay fallbacks.", error);
    }
  }

  return {
    layer: null,
    errors
  };
}

async function warmupPhotoshopTextEngine(doc) {
  if (!doc) {
    return false;
  }

  const warmupName = `CBL Warmup ${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const warmupAttempts = [
    async () => createBareTextLayer(warmupName, doc),
    async () => createEmptyTextLayer(warmupName, "A", 1, doc, "", ""),
    async () => {
      if (typeof doc.createTextLayer !== "function") {
        return null;
      }

      const beforeActiveId = getActiveLayerId(doc);
      const beforeTextLayerIds = new Set(
        getAllTextLayers(doc)
          .map((layer) => layer && layer.id)
          .filter(Boolean)
      );
      const createdLayer = await doc.createTextLayer({
        name: warmupName,
        contents: "A",
        fontSize: 1,
        position: { x: 1, y: 1 }
      });

      return resolveCreatedDomTextLayer(doc, warmupName, beforeActiveId, beforeTextLayerIds, createdLayer);
    }
  ];

  for (let index = 0; index < warmupAttempts.length; index += 1) {
    let warmupLayer = null;

    try {
      pushTextCreationTrace("warmup-attempt", `${index + 1}/${warmupAttempts.length}`);
      await stabilizePhotoshopTextState(doc, `warmup-${index + 1}`);
      warmupLayer = await warmupAttempts[index]();

      if (!warmupLayer) {
        pushTextCreationTrace("warmup-empty", `${index + 1}/${warmupAttempts.length}`);
        await waitForMs(TEXT_ENGINE_WARMUP_DELAY_MS);
        continue;
      }

      try {
        warmupLayer.visible = false;
      } catch (error) {
        console.log("Could not hide the temporary warm-up text layer.", error);
      }

      await waitForMs(TEXT_ENGINE_WARMUP_DELAY_MS);

      if (warmupLayer.id) {
        await deleteLayerById(warmupLayer.id).catch((cleanupError) => {
          console.log("Could not remove the temporary warm-up text layer.", cleanupError);
        });
      }

      pushTextCreationTrace("warmup-success", `${index + 1}/${warmupAttempts.length}`);
      await stabilizePhotoshopTextState(doc, `warmup-${index + 1}-cleanup`);
      return true;
    } catch (error) {
      pushTextCreationTrace("warmup-failed", `${index + 1}/${warmupAttempts.length} | ${describeErrorForDebug(error)}`);
      console.log(`Text engine warm-up attempt ${index + 1} failed.`, error);
      await waitForMs(TEXT_ENGINE_WARMUP_RETRY_DELAY_MS);
    }
  }

  return false;
}

async function duplicateTextLayerTemplate(templateLayer, layerName, doc, templateInfo = null) {
  if (!templateLayer || typeof templateLayer.duplicate !== "function") {
    return null;
  }

  const beforeActiveId = getActiveLayerId(doc);
  const templateLayerId = templateLayer.id || null;
  let duplicatedLayer = null;

  try {
    if (templateInfo && String(templateInfo.source || "").startsWith("other")) {
      duplicatedLayer = await templateLayer.duplicate(doc);
    } else {
      duplicatedLayer = await templateLayer.duplicate();
    }
  } catch (error) {
    if (templateInfo && String(templateInfo.source || "").startsWith("other")) {
      try {
        duplicatedLayer = await templateLayer.duplicate();
      } catch (innerError) {
        console.log("Cross-document template duplication failed; trying to recover via active layer lookup.", innerError);
      }
    } else {
      console.log("Template text layer duplicate() call threw; trying to recover via active layer lookup.", error);
    }
  }

  let resolvedLayer = duplicatedLayer;
  if (resolvedLayer && templateLayerId && resolvedLayer.id === templateLayerId) {
    resolvedLayer = null;
  }

  if (!resolvedLayer && doc) {
    const activeLayer = getActiveTextLayer(doc);
    if (
      activeLayer &&
      activeLayer.id !== beforeActiveId &&
      (!templateLayerId || activeLayer.id !== templateLayerId)
    ) {
      resolvedLayer = activeLayer;
    }
  }

  if (resolvedLayer) {
    try {
      resolvedLayer.name = layerName;
    } catch (error) {
      console.log("Could not rename duplicated text layer directly.", error);
    }
    return resolvedLayer;
  }

  return null;
}

async function resolveCreatedDomTextLayer(doc, layerName, beforeActiveId = null, beforeTextLayerIds = null, createdLayer = null) {
  const priorIds = beforeTextLayerIds instanceof Set ? beforeTextLayerIds : new Set();

  for (let attempt = 0; attempt < DOM_TEXT_LAYER_RESOLVE_ATTEMPTS; attempt += 1) {
    if (createdLayer) {
      try {
        if (createdLayer.name !== layerName) {
          createdLayer.name = layerName;
        }
      } catch (error) {
        console.log("Could not rename DOM-created text layer directly.", error);
      }

      try {
        if (createdLayer.textItem) {
          return createdLayer;
        }
      } catch (error) {
        // Keep polling until Photoshop fully exposes the new layer.
      }
    }

    const activeTextLayer = getActiveTextLayer(doc);
    if (activeTextLayer && activeTextLayer.id !== beforeActiveId) {
      try {
        activeTextLayer.name = layerName;
      } catch (error) {
        console.log("Could not rename DOM-created text layer directly.", error);
      }
      return activeTextLayer;
    }

    try {
      const activeLayer = doc && doc.activeLayers && doc.activeLayers.length ? doc.activeLayers[0] : null;
      if (activeLayer && activeLayer.name === layerName && activeLayer.id && !isTextLayer(activeLayer)) {
        pushTextCreationTrace("dom-active-nontext-layer", `id=${activeLayer.id || "unknown"}`);
        await deleteLayerById(activeLayer.id).catch((cleanupError) => {
          console.log("Could not remove active non-text layer created during text creation.", cleanupError);
        });
      }
    } catch (error) {
      console.log("Could not inspect active layer while resolving DOM text layer.", error);
    }

    const namedLayer = findLayerByName(doc, layerName);
    if (namedLayer && isTextLayer(namedLayer)) {
      return namedLayer;
    } else if (namedLayer && namedLayer.id) {
      pushTextCreationTrace("dom-nontext-layer", `id=${namedLayer.id || "unknown"}`);
      await deleteLayerById(namedLayer.id).catch((cleanupError) => {
        console.log("Could not remove non-text layer created during text creation.", cleanupError);
      });
    }

    const newTextLayer = getAllTextLayers(doc).find((layer) => layer && layer.id && !priorIds.has(layer.id));
    if (newTextLayer) {
      try {
        newTextLayer.name = layerName;
      } catch (error) {
        console.log("Could not rename recovered DOM-created text layer.", error);
      }
      return newTextLayer;
    }

    if (attempt < DOM_TEXT_LAYER_RESOLVE_ATTEMPTS - 1) {
      await waitForMs(DOM_TEXT_LAYER_RESOLVE_DELAY_MS);
    }
  }

  return null;
}

function buildInitialTextStyle(fontSize, requestedFontName = "", includeFontDescriptor = false) {
  const resolvedSize = Math.max(1, Number(fontSize) || 12);
  const textStyle = {
    _obj: "textStyle",
    size: {
      _unit: "pixelsUnit",
      _value: resolvedSize
    },
    impliedFontSize: {
      _unit: "pixelsUnit",
      _value: resolvedSize
    }
  };

  if (includeFontDescriptor) {
    const fontResult = resolveFontReference(requestedFontName);
    const resolvedFont = fontResult && fontResult.resolved
      ? getFontByPostScriptName(fontResult.resolved)
      : null;

    if (resolvedFont && resolvedFont.postScriptName) {
      textStyle.fontPostScriptName = resolvedFont.postScriptName;
      textStyle.fontName = (resolvedFont.name || resolvedFont.family || resolvedFont.postScriptName || "").trim();

      if (resolvedFont.style) {
        textStyle.fontStyleName = String(resolvedFont.style).trim();
      }
    }
  }

  return textStyle;
}

function buildCurrentTextStyleDescriptor(textItem, fallbackSize = 12, styleOptions = {}) {
  const characterStyle = textItem && textItem.characterStyle ? textItem.characterStyle : null;
  const requestedSize = Number(styleOptions && styleOptions.fontSize);
  const currentSize = Number(characterStyle && characterStyle.size);
  const currentFontCandidates = [
    styleOptions && styleOptions.requestedFontName,
    characterStyle && characterStyle.fontPostScriptName,
    characterStyle && characterStyle.font,
    characterStyle && characterStyle.fontName
  ]
    .map((value) => String(value || "").trim())
    .filter(Boolean);
  const requestedFontName = currentFontCandidates[0] || "";
  const textStyle = buildInitialTextStyle(
    Number.isFinite(requestedSize) && requestedSize > 0
      ? requestedSize
      : (Number.isFinite(currentSize) && currentSize > 0 ? currentSize : fallbackSize),
    requestedFontName,
    Boolean(requestedFontName)
  );

  try {
    const requestedLeading = Number(styleOptions && styleOptions.leadingPx);
    const currentLeading = Number(characterStyle && characterStyle.leading);
    if (Number.isFinite(requestedLeading) && requestedLeading > 0) {
      // Photoshop ignores an explicit leading while Auto leading is on, so
      // the Leading slider had no effect on Shape Fit text.
      textStyle.autoLeading = false;
      textStyle.leading = {
        _unit: "pixelsUnit",
        _value: requestedLeading
      };
    } else if (Number.isFinite(currentLeading) && currentLeading > 0) {
      textStyle.leading = {
        _unit: "pixelsUnit",
        _value: currentLeading
      };
    }
  } catch (error) {
    console.log("Could not preserve the current leading while resizing the paragraph box.", error);
  }

  try {
    const requestedColor = buildRgbColorDescriptor(styleOptions && styleOptions.requestedColorHex);
    const color = characterStyle && characterStyle.color ? characterStyle.color : null;
    const red = Number(color && color.red);
    const green = Number(color && color.green);
    const blue = Number(color && color.blue);
    if (requestedColor) {
      textStyle.color = requestedColor;
    } else if (Number.isFinite(red) && Number.isFinite(green) && Number.isFinite(blue)) {
      textStyle.color = {
        _obj: "RGBColor",
        red,
        green,
        blue
      };
    }
  } catch (error) {
    console.log("Could not preserve the current text color while resizing the paragraph box.", error);
  }

  return textStyle;
}

function buildInitialParagraphStyle(textLength) {
  return [
    {
      _obj: "paragraphStyleRange",
      from: 0,
      to: textLength,
      paragraphStyle: {
        _obj: "paragraphStyle"
      }
    }
  ];
}

async function createDomTextLayer(layerName, textContents, bounds, doc) {
  if (!doc || typeof doc.createTextLayer !== "function") {
    return null;
  }

  const beforeActiveId = getActiveLayerId(doc);
  const beforeTextLayerIds = new Set(
    getAllTextLayers(doc)
      .map((layer) => layer && layer.id)
      .filter(Boolean)
  );
  const outerBounds = getParagraphOuterBounds(bounds);
  const centerX = Math.round(outerBounds.left + outerBounds.width / 2);
  const centerY = Math.round(outerBounds.top + outerBounds.height / 2);
  pushTextCreationTrace("dom-create", `center=${centerX},${centerY} | textLen=${textContents.length}`);
  const createdLayer = await doc.createTextLayer({
    name: layerName,
    contents: textContents || " ",
    fontSize: 12,
    position: {
      x: centerX,
      y: centerY
    }
  });

  const resolvedLayer = await resolveCreatedDomTextLayer(doc, layerName, beforeActiveId, beforeTextLayerIds, createdLayer);
  pushTextCreationTrace("dom-resolve", resolvedLayer ? `id=${resolvedLayer.id || "unknown"}` : "no-layer");
  return resolvedLayer;
}

async function deleteLayerById(layerId) {
  const result = await action.batchPlay(
    [
      {
        _obj: "delete",
        _target: [{ _ref: "layer", _id: layerId }],
        _options: {
          dialogOptions: "silent"
        }
      }
    ],
    {
      immediateRedraw: true
    }
  );

  const firstResult = result && result[0];
  if (firstResult && firstResult._obj === "error") {
    throw new Error(firstResult.message || "Photoshop failed to remove the layer.");
  }
}

async function createBareTextLayer(layerName, doc) {
  const beforeActiveId = getActiveLayerId(doc);
  const beforeTextLayerIds = new Set(
    getAllTextLayers(doc)
      .map((layer) => layer && layer.id)
      .filter(Boolean)
  );
  pushTextCreationTrace("bare-create", layerName);

  const result = await action.batchPlay(
    [
      {
        _obj: "make",
        _target: [{ _ref: "textLayer" }],
        using: {
          _obj: "textLayer",
          name: layerName
        },
        _options: {
          dialogOptions: "silent"
        }
      }
    ],
    {
      immediateRedraw: true
    }
  );

  const firstResult = result && result[0];
  if (firstResult && firstResult._obj === "error") {
    throw new Error(describeBatchPlayFailure(firstResult, "Photoshop failed to create a bare text layer."));
  }

  const activeTextLayer = getActiveTextLayer(doc);
  if (activeTextLayer && activeTextLayer.id !== beforeActiveId) {
    try {
      activeTextLayer.name = layerName;
    } catch (error) {
      console.log("Could not rename bare-created text layer directly.", error);
    }
    return activeTextLayer;
  }

  const namedLayer = findLayerByName(doc, layerName);
  if (namedLayer && namedLayer.textItem) {
    return namedLayer;
  } else if (namedLayer && namedLayer.id) {
    pushTextCreationTrace("bare-nontext-layer", `id=${namedLayer.id || "unknown"}`);
    await deleteLayerById(namedLayer.id).catch((cleanupError) => {
      console.log("Could not remove non-text bare-created layer.", cleanupError);
    });
  }

  const newTextLayer = getAllTextLayers(doc).find((layer) => layer && layer.id && !beforeTextLayerIds.has(layer.id));
  if (newTextLayer) {
    try {
      newTextLayer.name = layerName;
    } catch (error) {
      console.log("Could not rename recovered bare-created text layer.", error);
    }
    return newTextLayer;
  }

  return null;
}

async function createPointTextLayer(layerName, textContents, bounds, doc, options = {}) {
  const beforeActiveId = getActiveLayerId(doc);
  const beforeTextLayerIds = new Set(
    getAllTextLayers(doc)
      .map((layer) => layer && layer.id)
      .filter(Boolean)
  );
  const outerBounds = getParagraphOuterBounds(bounds);
  const centerX = Math.round(outerBounds.left + outerBounds.width / 2);
  const centerY = Math.round(outerBounds.top + outerBounds.height / 2);
  const coordinateUnit = options && options.unit === "pointsUnit" ? "pointsUnit" : "pixelsUnit";
  const coordinateX = coordinateUnit === "pointsUnit" ? pixelsToPoints(centerX, doc && doc.resolution) : centerX;
  const coordinateY = coordinateUnit === "pointsUnit" ? pixelsToPoints(centerY, doc && doc.resolution) : centerY;
  const safeText = String(textContents || "A") || "A";
  const textLength = Math.max(1, safeText.length);
  pushTextCreationTrace("point-create", `center=${centerX},${centerY} | unit=${coordinateUnit} | textLen=${textLength}`);

  const result = await action.batchPlay(
    [
      {
        _obj: "make",
        _target: [{ _ref: "textLayer" }],
        using: {
          _obj: "textLayer",
          name: layerName,
          textKey: safeText,
          textClickPoint: {
            _obj: "paint",
            horizontal: {
              _unit: coordinateUnit,
              _value: coordinateX
            },
            vertical: {
              _unit: coordinateUnit,
              _value: coordinateY
            }
          },
          paragraphStyleRange: buildInitialParagraphStyle(textLength)
        },
        _options: {
          dialogOptions: "silent"
        }
      }
    ],
    {
      immediateRedraw: true
    }
  );

  const firstResult = result && result[0];
  if (firstResult && firstResult._obj === "error") {
    throw new Error(describeBatchPlayFailure(firstResult, "Photoshop failed to create a point text layer."));
  }

  return resolveCreatedDomTextLayer(doc, layerName, beforeActiveId, beforeTextLayerIds);
}

async function createLayerTargetPointTextLayer(layerName, textContents, bounds, doc) {
  const beforeActiveId = getActiveLayerId(doc);
  const beforeTextLayerIds = new Set(
    getAllTextLayers(doc)
      .map((layer) => layer && layer.id)
      .filter(Boolean)
  );
  const outerBounds = getParagraphOuterBounds(bounds);
  const centerX = Math.round(outerBounds.left + outerBounds.width / 2);
  const centerY = Math.round(outerBounds.top + outerBounds.height / 2);
  const safeText = String(textContents || "A") || "A";
  const textLength = Math.max(1, safeText.length);
  pushTextCreationTrace("layer-point-create", `center=${centerX},${centerY} | textLen=${textLength}`);

  const result = await action.batchPlay(
    [
      {
        _obj: "make",
        _target: [{ _ref: "layer" }],
        using: {
          _obj: "textLayer",
          name: layerName,
          textKey: safeText,
          textClickPoint: {
            _obj: "paint",
            horizontal: {
              _unit: "pixelsUnit",
              _value: centerX
            },
            vertical: {
              _unit: "pixelsUnit",
              _value: centerY
            }
          },
          paragraphStyleRange: buildInitialParagraphStyle(textLength)
        },
        _options: {
          dialogOptions: "silent"
        }
      }
    ],
    {
      immediateRedraw: true
    }
  );

  const firstResult = result && result[0];
  if (firstResult && firstResult._obj === "error") {
    throw new Error(describeBatchPlayFailure(firstResult, "Photoshop failed to create a layer-target point text layer."));
  }

  return resolveCreatedDomTextLayer(doc, layerName, beforeActiveId, beforeTextLayerIds);
}

async function createBoxTextLayer(layerName, textContents, fontSize, bounds, doc, requestedFontName = "", requestedColorHex = "") {
  const beforeActiveId = getActiveLayerId(doc);
  const paragraphOuterBounds = getParagraphOuterBounds(bounds);
  const paragraphBoxWidth = getParagraphTextBoxWidth(paragraphOuterBounds);
  const paragraphBoxHeight = getParagraphTextBoxHeight(paragraphOuterBounds, fontSize);
  const widthPoints = pixelsToPoints(paragraphBoxWidth, doc.resolution);
  const heightPoints = pixelsToPoints(paragraphBoxHeight, doc.resolution);
  const textStyle = buildInitialTextStyle(fontSize, requestedFontName);
  pushTextCreationTrace(
    "box-create",
    `px=${Math.round(paragraphBoxWidth)}x${Math.round(paragraphBoxHeight)} | pt=${Math.round(widthPoints)}x${Math.round(heightPoints)} | font=${requestedFontName || "default"} | color=${requestedColorHex || "default"}`
  );

  const result = await action.batchPlay(
    [
      {
        _obj: "make",
        _target: [{ _ref: "textLayer" }],
        using: {
          _obj: "textLayer",
          antiAlias: {
            _enum: "antiAliasType",
            _value: "antiAliasSmooth"
          },
          orientation: {
            _enum: "orientation",
            _value: "horizontal"
          },
          textGridding: {
            _enum: "textGridding",
            _value: "none"
          },
          name: layerName,
          textKey: textContents,
          textShape: [
            {
              _obj: "textShape",
              textType: {
                _enum: "textType",
                _value: "box"
              },
              orientation: {
                _enum: "orientation",
                _value: "horizontal"
              },
              bounds: {
                _obj: "rectangle",
                top: {
                  _unit: "pointsUnit",
                  _value: 0
                },
                left: {
                  _unit: "pointsUnit",
                  _value: 0
                },
                right: {
                  _unit: "pointsUnit",
                  _value: widthPoints
                },
                bottom: {
                  _unit: "pointsUnit",
                  _value: heightPoints
                }
              }
            }
          ],
          textStyleRange: [
            {
              _obj: "textStyleRange",
              from: 0,
              to: textContents.length,
              textStyle
            }
          ],
          paragraphStyleRange: buildInitialParagraphStyle(textContents.length)
        },
        _options: {
          dialogOptions: "silent"
        }
      }
    ],
    {
      immediateRedraw: true
    }
  );

  const firstResult = result && result[0];
  if (firstResult && firstResult._obj === "error") {
    throw new Error(describeBatchPlayFailure(firstResult, "Photoshop failed to create a box text layer."));
  }

  const activeLayer = doc.activeLayers && doc.activeLayers.length ? doc.activeLayers[0] : null;
  if (activeLayer && activeLayer.name === layerName && activeLayer.textItem) {
    return activeLayer;
  }

  const namedLayer = findLayerByName(doc, layerName);
  if (namedLayer && namedLayer.textItem) {
    return namedLayer;
  }

  const afterActiveId = getActiveLayerId(doc);
  if (activeLayer && activeLayer.textItem && afterActiveId !== beforeActiveId) {
    return activeLayer;
  }

  return null;
}

async function createEmptyTextLayer(layerName, textContents, fontSize, doc, requestedFontName = "", requestedColorHex = "") {
  const beforeActiveId = getActiveLayerId(doc);
  const textStyle = buildInitialTextStyle(fontSize, requestedFontName);
  pushTextCreationTrace(
    "plain-create",
    `font=${Math.round(Number(fontSize) || 0)} | textLen=${textContents.length} | face=${requestedFontName || "default"} | color=${requestedColorHex || "default"}`
  );
  const result = await action.batchPlay(
    [
      {
        _obj: "make",
        _target: [{ _ref: "textLayer" }],
        using: {
          _obj: "textLayer",
          antiAlias: {
            _enum: "antiAliasType",
            _value: "antiAliasSmooth"
          },
          orientation: {
            _enum: "orientation",
            _value: "horizontal"
          },
          textGridding: {
            _enum: "textGridding",
            _value: "none"
          },
          name: layerName,
          textKey: textContents,
          textStyleRange: [
            {
              _obj: "textStyleRange",
              from: 0,
              to: textContents.length,
              textStyle
            }
          ],
          paragraphStyleRange: buildInitialParagraphStyle(textContents.length)
        },
        _options: {
          dialogOptions: "silent"
        }
      }
    ],
    {
      immediateRedraw: true
    }
  );

  const firstResult = result && result[0];
  if (firstResult && firstResult._obj === "error") {
    throw new Error(describeBatchPlayFailure(firstResult, "Photoshop failed to create a text layer."));
  }

  const activeLayer = doc.activeLayers && doc.activeLayers.length ? doc.activeLayers[0] : null;
  if (activeLayer && activeLayer.name === layerName && activeLayer.textItem) {
    return activeLayer;
  }

  const namedLayer = findLayerByName(doc, layerName);
  if (namedLayer && namedLayer.textItem) {
    return namedLayer;
  }

  const afterActiveId = getActiveLayerId(doc);
  if (activeLayer && activeLayer.textItem && afterActiveId !== beforeActiveId) {
    return activeLayer;
  }

  return null;
}

async function setParagraphTextBoxSize(layer, widthPx, heightPx, textContents, styleOptions = {}) {
  const textLength = Math.max(1, String(textContents || "").length);
  const preservedTextStyle = buildCurrentTextStyleDescriptor(
    layer && layer.textItem ? layer.textItem : null,
    12,
    styleOptions
  );
  const result = await action.batchPlay(
    [
      {
        _obj: "set",
        _target: [{ _ref: "textLayer", _id: layer.id }],
        to: {
          _obj: "textLayer",
          textKey: textContents,
          textStyleRange: buildTextStyleRanges(preservedTextStyle, textLength, styleOptions),
          paragraphStyleRange: buildInitialParagraphStyle(textLength),
          textShape: [
            {
              _obj: "textShape",
              textType: {
                _enum: "textType",
                _value: "box"
              },
              orientation: {
                _enum: "orientation",
                _value: "horizontal"
              },
              bounds: {
                _obj: "rectangle",
                top: {
                  _unit: "pointsUnit",
                  _value: 0
                },
                left: {
                  _unit: "pointsUnit",
                  _value: 0
                },
                right: {
                  _unit: "pointsUnit",
                  _value: pixelsToPoints(widthPx, app.activeDocument.resolution)
                },
                bottom: {
                  _unit: "pointsUnit",
                  _value: pixelsToPoints(heightPx, app.activeDocument.resolution)
                }
              }
            }
          ]
        },
        _options: {
          dialogOptions: "silent"
        }
      }
    ],
    {
      immediateRedraw: true
    }
  );

  const firstResult = result && result[0];
  if (firstResult && firstResult._obj === "error") {
    throw new Error(firstResult.message || "Photoshop failed to resize the text box.");
  }

  tryApplyCenterParagraphAlignment(layer && layer.textItem ? layer.textItem : null);
}

// One style range for the whole text, or alternating regular/bold ranges
// when styleOptions.boldRuns is given. Bold uses the family's bold font if
// one was found, otherwise Photoshop's faux bold.
function buildTextStyleRanges(baseStyle, textLength, styleOptions = {}) {
  const boldRuns = Array.isArray(styleOptions.boldRuns) ? styleOptions.boldRuns : [];
  if (!boldRuns.length) {
    return [{ _obj: "textStyleRange", from: 0, to: textLength, textStyle: baseStyle }];
  }

  const boldStyle = { ...baseStyle };
  if (styleOptions.boldFontPostScriptName) {
    boldStyle.fontPostScriptName = styleOptions.boldFontPostScriptName;
    delete boldStyle.fontName;
    delete boldStyle.fontStyleName;
  } else {
    boldStyle.syntheticBold = true;
  }

  const ranges = [];
  let position = 0;
  boldRuns.forEach((run) => {
    const from = Math.max(position, Math.min(textLength, run.from));
    const to = Math.max(from, Math.min(textLength, run.to));
    if (from > position) {
      ranges.push({ _obj: "textStyleRange", from: position, to: from, textStyle: baseStyle });
    }
    if (to > from) {
      ranges.push({ _obj: "textStyleRange", from, to, textStyle: boldStyle });
    }
    position = to;
  });
  if (position < textLength) {
    ranges.push({ _obj: "textStyleRange", from: position, to: textLength, textStyle: baseStyle });
  }
  return ranges;
}

async function setTextLayerCharacterStyle(layer, textContents, styleOptions = {}) {
  if (!layer || !layer.id) {
    return;
  }

  const safeContents = String(textContents || "");
  const textLength = Math.max(1, safeContents.length);
  const textStyle = buildCurrentTextStyleDescriptor(
    layer && layer.textItem ? layer.textItem : null,
    Number(styleOptions && styleOptions.fontSize) || 12,
    styleOptions
  );

  const result = await action.batchPlay(
    [
      {
        _obj: "set",
        _target: [{ _ref: "textLayer", _id: layer.id }],
        to: {
          _obj: "textLayer",
          textKey: safeContents,
          textStyleRange: [
            {
              _obj: "textStyleRange",
              from: 0,
              to: textLength,
              textStyle
            }
          ]
        },
        _options: {
          dialogOptions: "silent"
        }
      }
    ],
    {
      immediateRedraw: true
    }
  );

  const firstResult = result && result[0];
  if (firstResult && firstResult._obj === "error") {
    throw new Error(firstResult.message || "Photoshop failed to apply the text style.");
  }
}

async function setTextLayerColor(layer, colorHex, textContents = "") {
  if (!layer || !layer.id) {
    return;
  }

  const colorDescriptor = buildRgbColorDescriptor(colorHex);
  if (!colorDescriptor) {
    return;
  }

  const safeContents = String(textContents || "");
  const result = await action.batchPlay(
    [
      {
        _obj: "set",
        _target: [{ _ref: "textLayer", _id: layer.id }],
        to: {
          _obj: "textLayer",
          textKey: safeContents,
          textStyleRange: [
            {
              _obj: "textStyleRange",
              from: 0,
              to: safeContents.length,
              textStyle: {
                _obj: "textStyle",
                color: colorDescriptor
              }
            }
          ]
        },
        _options: {
          dialogOptions: "silent"
        }
      }
    ],
    {
      immediateRedraw: true
    }
  );

  const firstResult = result && result[0];
  if (firstResult && firstResult._obj === "error") {
    throw new Error(firstResult.message || "Photoshop failed to apply the text color.");
  }
}

function getActiveLayerId(doc) {
  if (!doc.activeLayers || !doc.activeLayers.length || !doc.activeLayers[0]) {
    return null;
  }

  return doc.activeLayers[0].id || null;
}

async function snugParagraphTextBox(
  layer,
  textItem,
  fontSize,
  textContents,
  lineSpacingPercent,
  paragraphFitResult = null,
  requestedFontName = "",
  requestedTextColorHex = ""
) {
  const baseMeasuredBounds = paragraphFitResult && paragraphFitResult.measuredBounds
    ? cloneBounds(paragraphFitResult.measuredBounds)
    : cloneBounds(layer.boundsNoEffects || layer.bounds);
  if (baseMeasuredBounds.width < 1 || baseMeasuredBounds.height < 1) {
    return null;
  }

  const lines = String(textContents || "")
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const lineCount = Math.max(1, lines.length);
  const longestLineLength = lines.reduce((max, line) => Math.max(max, line.length), 0);
  const estimatedLineHeight = Math.max(fontSize * 0.94, fontSize * (lineSpacingPercent / 100) * 0.88);
  const estimatedVisualLineCount = Math.max(1, Math.round(baseMeasuredBounds.height / Math.max(estimatedLineHeight, 1)));
  const visuallySingleLine = estimatedVisualLineCount <= 1;
  const visuallyDoubleLine = estimatedVisualLineCount <= 2;
  const compactSingleLine = lineCount === 1 && longestLineLength <= 12 && visuallySingleLine;
  const compactDoubleLine = lineCount === 2 && longestLineLength <= 9 && visuallyDoubleLine;
  const punctuationHeavySingleLine = compactSingleLine && /[.!?,…]/.test(lines[0] || "");
  const horizontalPadding = compactSingleLine
    ? Math.max(10, Math.round(fontSize * (punctuationHeavySingleLine ? 0.58 : 0.52)))
    : compactDoubleLine
      ? Math.max(10, Math.round(fontSize * 0.5))
      : Math.max(12, Math.round(fontSize * 0.46));
  const verticalPadding = compactSingleLine
    ? Math.max(4, Math.round(fontSize * 0.14))
    : compactDoubleLine
      ? Math.max(6, Math.round(fontSize * 0.18))
      : Math.max(8, Math.round(fontSize * 0.22));
  const widthSafetyPadding = Math.max(2, Math.round(fontSize * 0.04));
  const heightSafetyPadding = Math.max(2, Math.round(fontSize * 0.05));
  const targetBounds = paragraphFitResult && paragraphFitResult.targetBounds
    ? cloneBounds(paragraphFitResult.targetBounds)
    : null;
  const safeTargetWidth = Math.max(1, targetBounds ? targetBounds.width : baseMeasuredBounds.width);
  const safeTargetHeight = Math.max(1, targetBounds ? targetBounds.height : baseMeasuredBounds.height);
  const widthFill = Math.max(0, Math.min(1.4, baseMeasuredBounds.width / safeTargetWidth));
  const heightFill = Math.max(0, Math.min(1.4, baseMeasuredBounds.height / safeTargetHeight));
  const aspect = safeTargetWidth / Math.max(safeTargetHeight, 1);
  const tallBubbleBias = aspect < 0.95
    ? Math.max(0, Math.min(1, (0.95 - aspect) / 0.95))
    : 0;
  const finalHorizontalPadding = Math.max(
    8,
    Math.round(
      fontSize * Math.max(0.18, Math.min(0.36, 0.2 + widthFill * 0.16 + tallBubbleBias * 0.02))
    )
  );
  const finalVerticalPadding = Math.max(
    8,
    Math.round(
      fontSize * Math.max(0.24, Math.min(0.46, 0.26 + heightFill * 0.14 + tallBubbleBias * 0.04))
    )
  );
  const finalWidthSafetyPadding = Math.max(2, Math.round(fontSize * 0.03));
  const finalHeightSafetyPadding = Math.max(2, Math.round(fontSize * 0.04));
  const buildSnugBoxFromBounds = (measuredBounds) => ({
    width: Math.max(
      12,
      Math.round(measuredBounds.width + finalHorizontalPadding * 2 + finalWidthSafetyPadding)
    ),
    height: Math.max(
      12,
      Math.round(measuredBounds.height + finalVerticalPadding * 2 + finalHeightSafetyPadding)
    )
  });
  let { width: snugWidth, height: snugHeight } = buildSnugBoxFromBounds(baseMeasuredBounds);

  await setParagraphTextBoxSize(layer, snugWidth, snugHeight, textContents, {
    fontSize,
    requestedFontName,
    requestedColorHex: requestedTextColorHex,
    leadingPx: fontSize * (lineSpacingPercent / 100)
  });
  textItem.contents = textContents;
  tryApplyCenterParagraphAlignment(textItem);
  try {
    textItem.paragraphStyle.hyphenation = true;
  } catch (error) {
    console.log("Could not preserve hyphenation while applying the snug paragraph box.", error);
  }
  applyTextSizing(textItem, fontSize, lineSpacingPercent);

  const settledMeasuredBounds = cloneBounds(layer.boundsNoEffects || layer.bounds);
  if (settledMeasuredBounds.width >= 1 && settledMeasuredBounds.height >= 1) {
    const refinedBox = buildSnugBoxFromBounds(settledMeasuredBounds);
    const widthDelta = Math.abs(refinedBox.width - snugWidth);
    const heightDelta = Math.abs(refinedBox.height - snugHeight);

    if (widthDelta > 2 || heightDelta > 2) {
      snugWidth = refinedBox.width;
      snugHeight = refinedBox.height;
      await setParagraphTextBoxSize(layer, snugWidth, snugHeight, textContents, {
        fontSize,
        requestedFontName,
        requestedColorHex: requestedTextColorHex,
        leadingPx: fontSize * (lineSpacingPercent / 100)
      });
      textItem.contents = textContents;
      tryApplyCenterParagraphAlignment(textItem);
      try {
        textItem.paragraphStyle.hyphenation = true;
      } catch (error) {
        console.log("Could not preserve hyphenation while refining the snug paragraph box.", error);
      }
      applyTextSizing(textItem, fontSize, lineSpacingPercent);
    }
  }

  return {
    width: snugWidth,
    height: snugHeight
  };
}

async function centerLayerInBounds(layer, targetBounds) {
  const bounds = layer.boundsNoEffects || layer.bounds;
  const layerCenterX = bounds.left + bounds.width / 2;
  const layerCenterY = bounds.top + bounds.height / 2;
  const targetCenterX = targetBounds.left + targetBounds.width / 2;
  const targetCenterY = targetBounds.top + targetBounds.height / 2;

  await layer.translate(targetCenterX - layerCenterX, targetCenterY - layerCenterY);
}

async function applyOpticalTextOffset(layer, targetBounds, textContents, fontSize = 0) {
  if (!layer || !targetBounds) {
    return;
  }

  const lines = String(textContents || "")
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    return;
  }

  const aspect = targetBounds.width / Math.max(targetBounds.height, 1);
  const singleLine = lines.length === 1;
  const shortDoubleLine = lines.length === 2 && lines.every((line) => line.length <= 8);
  const compactText = lines.join("").replace(/[^A-Za-z0-9]/g, "");
  const veryShortSingle = singleLine && compactText.length <= 6;
  const shortSingle = singleLine && compactText.length <= 10;

  let xOffset = 0;
  let yOffset = 0;
  if (veryShortSingle && aspect < 0.95) {
    xOffset = Math.max(1, Math.min(targetBounds.width * 0.035, Math.max(fontSize * 0.1, 3)));
    yOffset = Math.max(3, Math.min(targetBounds.height * 0.05, Math.max(fontSize * 0.16, 5)));
  } else if (shortSingle && aspect < 0.92) {
    xOffset = Math.max(1, Math.min(targetBounds.width * 0.025, Math.max(fontSize * 0.08, 2)));
    yOffset = Math.max(2, Math.min(targetBounds.height * 0.035, Math.max(fontSize * 0.12, 4)));
  } else if (shortDoubleLine && aspect < 0.72) {
    yOffset = Math.max(1, Math.min(targetBounds.height * 0.02, Math.max(fontSize * 0.06, 2)));
  }

  if (!xOffset && !yOffset) {
    return;
  }

  await layer.translate(xOffset, yOffset);
}

function wrapForBubble(text, bubbleWidth, bubbleHeight, fontSize = 24) {
  const candidates = getWrapCandidatesForBubble(text, bubbleWidth, bubbleHeight, fontSize);
  if (!candidates.length) {
    return text;
  }

  return candidates[0];
}

function getWrapCandidatesForBubble(text, bubbleWidth, bubbleHeight, fontSize = 24) {
  const normalizedText = normalizeWrapSourceTextSafe(text);
  const words = tokenizeWordsForWrapSafe(normalizedText);
  if (words.length <= 1) {
    return [normalizedText];
  }

  const avgCharWidth = Math.max(fontSize * 0.52, 1);
  const aspect = bubbleWidth / Math.max(bubbleHeight, 1);
  const tallBubbleBias = aspect < 0.82 ? (0.82 - aspect) / 0.82 : 0;
  const widthTightening = 1 - tallBubbleBias * 0.26;
  const centerCharsPerLine = Math.max(2, Math.floor((bubbleWidth / avgCharWidth) * widthTightening));
  const estimatedLineCount = Math.max(
    2,
    Math.ceil(normalizedText.length / Math.max(centerCharsPerLine * (0.9 - tallBubbleBias * 0.1), 1))
  );
  const preferredExtraLines = Math.max(1, Math.round(1 + tallBubbleBias * 2));
  const maxLines = Math.min(words.length + 2, Math.max(estimatedLineCount + preferredExtraLines, 5));
  const candidates = new Set([normalizedText]);
  const boxWidthRatios = tallBubbleBias > 0
    ? [1.12, 1.04, 1, 0.92, 0.84, 0.76]
    : [1.08, 1.02, 1, 0.92, 0.84];

  for (let lineCount = estimatedLineCount; lineCount <= maxLines; lineCount += 1) {
    const defaultProfile = buildLineWidthProfile(lineCount, centerCharsPerLine, tallBubbleBias);
    const narrowProfile = defaultProfile.map((value) => Math.max(2, Math.round(value * 0.93)));
    const tallProfile = defaultProfile.map((value, index) => {
      const middle = (lineCount - 1) / 2;
      const distance = Math.abs(index - middle) / Math.max(middle, 1);
      const extraTaper = 1 - distance * 0.1;
      return Math.max(2, Math.round(value * extraTaper));
    });

    candidates.add(wrapIntoProfile(words, defaultProfile));
    candidates.add(wrapIntoProfile(words, narrowProfile));
    candidates.add(wrapIntoProfile(words, tallProfile));
  }

  boxWidthRatios.forEach((ratio) => {
    const targetChars = Math.max(2, Math.round(centerCharsPerLine * ratio));
    candidates.add(wrapIntoBoxWidth(words, targetChars));
  });

  [...candidates].forEach((candidate) => {
    const lineTargets = buildLineWidthProfile(
      candidate.split(/\r\n|\r|\n/).length,
      centerCharsPerLine,
      tallBubbleBias
    );
    addHyphenationVariantsForCandidate(candidate, lineTargets).forEach((variant) => {
      candidates.add(variant);
    });
  });

  const profileCache = new Map();
  const rankedCandidates = [...candidates]
    .filter(Boolean)
    .map((candidate) => {
      const lineCount = candidate.split(/\r\n|\r|\n/).length;
      let profile = profileCache.get(lineCount);
      if (!profile) {
        profile = buildLineWidthProfile(lineCount, centerCharsPerLine, tallBubbleBias);
        profileCache.set(lineCount, profile);
      }

      return {
        candidate,
        score: scoreWrappedCandidate(candidate, aspect, centerCharsPerLine, profile, tallBubbleBias)
      };
    })
    .sort((left, right) => left.score - right.score)
    .slice(0, MAX_WRAP_CANDIDATES)
    .map((entry) => entry.candidate);

  return rankedCandidates.length ? rankedCandidates : [normalizedText];
}

function buildLineWidthProfile(lineCount, centerCharsPerLine, tallBubbleBias = 0) {
  if (lineCount <= 1) {
    return [centerCharsPerLine];
  }

  const minRatio = 0.7 - tallBubbleBias * 0.18;
  const maxRatio = 1.05 - tallBubbleBias * 0.1;
  const profile = [];

  for (let index = 0; index < lineCount; index += 1) {
    const position = lineCount === 1 ? 0.5 : index / (lineCount - 1);
    const distanceFromCenter = Math.abs(position - 0.5) / 0.5;
    const contourRatio = minRatio + (maxRatio - minRatio) * Math.pow(1 - distanceFromCenter, 0.7);
    profile.push(Math.max(3, Math.round(centerCharsPerLine * contourRatio)));
  }

  return profile;
}

function normalizeWrapSourceTextSafe(text) {
  return (text || "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?\u2026])/g, "$1")
    .trim();
}

function tokenizeWordsForWrapSafe(text) {
  const rawTokens = (text || "").split(/\s+/).filter(Boolean);
  const tokens = [];

  rawTokens.forEach((token) => {
    if (!tokens.length) {
      tokens.push(token);
      return;
    }

    if (/^[,.;:!?\u2026]+$/.test(token)) {
      tokens[tokens.length - 1] = `${tokens[tokens.length - 1]}${token}`;
      return;
    }

    tokens.push(token);
  });

  return tokens;
}

function wrapIntoProfile(words, lineWidths) {
  const lines = [];
  let current = "";
  let lineIndex = 0;

  words.forEach((word) => {
    let remainingWord = word;

    while (remainingWord) {
      const targetChars = lineWidths[Math.min(lineIndex, lineWidths.length - 1)];
      const trial = current ? `${current} ${remainingWord}` : remainingWord;

      if (!current || trial.length <= targetChars || lineIndex >= lineWidths.length - 1) {
        current = trial;
        remainingWord = "";
        continue;
      }

      if (!current) {
        const split = hyphenateWordToFit(remainingWord, targetChars);
        if (split) {
          lines.push(split.head);
          remainingWord = split.tail;
          lineIndex += 1;
          continue;
        }
      }

      lines.push(current);
      current = "";
      lineIndex += 1;
    }
  });

  if (current) {
    lines.push(current);
  }

  return rebalanceWrappedLines(lines, lineWidths).join("\r");
}

function wrapIntoBoxWidth(words, targetChars) {
  const lines = [];
  let current = "";

  words.forEach((word) => {
    let remainingWord = word;

    while (remainingWord) {
      const trial = current ? `${current} ${remainingWord}` : remainingWord;

      if (!current || trial.length <= targetChars) {
        current = trial;
        remainingWord = "";
        continue;
      }

      if (!current) {
        const split = hyphenateWordToFit(remainingWord, targetChars);
        if (split) {
          lines.push(split.head);
          remainingWord = split.tail;
          continue;
        }
      }

      lines.push(current);
      current = "";
    }
  });

  if (current) {
    lines.push(current);
  }

  return rebalanceWrappedLines(lines, new Array(lines.length).fill(targetChars)).join("\r");
}

function rebalanceWrappedLines(lines, lineWidths) {
  if (lines.length <= 1) {
    return lines;
  }

  const balanced = [...lines];

  for (let index = 0; index < balanced.length - 1; index += 1) {
    const currentTarget = lineWidths[Math.min(index, lineWidths.length - 1)];
    const nextTarget = lineWidths[Math.min(index + 1, lineWidths.length - 1)];
    const currentWords = balanced[index].split(" ");
    const nextWords = balanced[index + 1].split(" ");

    while (currentWords.length > 1 && currentWords.join(" ").length > currentTarget + 2) {
      nextWords.unshift(currentWords.pop());
      if (nextWords.join(" ").length > nextTarget + 4) {
        currentWords.push(nextWords.shift());
        break;
      }
    }

    balanced[index] = currentWords.join(" ");
    balanced[index + 1] = nextWords.join(" ");
  }

  let changed = true;
  let passCount = 0;

  while (changed && passCount < 4) {
    changed = false;
    passCount += 1;

    for (let index = 0; index < balanced.length - 1; index += 1) {
      const currentTarget = lineWidths[Math.min(index, lineWidths.length - 1)];
      const currentWords = balanced[index].split(" ").filter(Boolean);
      const nextWords = balanced[index + 1].split(" ").filter(Boolean);

      if (!currentWords.length || !nextWords.length) {
        continue;
      }

      const currentText = currentWords.join(" ");
      const currentNormalized = currentText.replace(/[^A-Za-z0-9]/g, "");
      const currentIsShortSingle = currentWords.length === 1 && currentNormalized.length <= 4;
      const nextStartsShort = nextWords[0].replace(/[^A-Za-z0-9]/g, "").length <= 4;
      const allowedOverflow = currentIsShortSingle || nextStartsShort ? 5 : 2;

      const mergedText = `${currentText} ${nextWords[0]}`.trim();
      if (mergedText.length <= currentTarget + allowedOverflow) {
        currentWords.push(nextWords.shift());
        balanced[index] = currentWords.join(" ");
        balanced[index + 1] = nextWords.join(" ");
        changed = true;
      }
    }

    for (let index = balanced.length - 1; index > 0; index -= 1) {
      if (!balanced[index]) {
        balanced.splice(index, 1);
      }
    }
  }

  for (let index = balanced.length - 1; index > 0; index -= 1) {
    const previousWords = balanced[index - 1].split(" ").filter(Boolean);
    const currentWords = balanced[index].split(" ").filter(Boolean);

    if (previousWords.length < 2 || currentWords.length !== 1) {
      continue;
    }

    const currentNormalized = currentWords[0].replace(/[^A-Za-z0-9]/g, "");
    if (currentNormalized.length > 4) {
      continue;
    }

    const previousTarget = lineWidths[Math.min(index - 1, lineWidths.length - 1)];
    const currentTarget = lineWidths[Math.min(index, lineWidths.length - 1)];
    const movedWord = previousWords[previousWords.length - 1];
    const previousCandidate = previousWords.slice(0, -1).join(" ");
    const currentCandidate = `${movedWord} ${currentWords.join(" ")}`.trim();

    if (!previousCandidate) {
      continue;
    }

    if (
      previousCandidate.length <= previousTarget + 2 &&
      currentCandidate.length <= currentTarget + 6
    ) {
      balanced[index - 1] = previousCandidate;
      balanced[index] = currentCandidate;
    }
  }

  return balanced;
}

function addHyphenationVariantsForCandidate(candidate, lineTargets) {
  const lines = candidate.split(/\r\n|\r|\n/);
  const variants = new Set();

  lines.forEach((line, index) => {
    const trimmed = (line || "").trim();
    if (!trimmed || /\s/.test(trimmed)) {
      return;
    }

    const targetChars = lineTargets[Math.min(index, lineTargets.length - 1)] || trimmed.length;
    if (trimmed.length < Math.max(6, targetChars - 3)) {
      return;
    }

    const splitTargets = [
      Math.max(4, targetChars - 2),
      Math.max(4, targetChars - 1),
      Math.max(4, targetChars)
    ];

    splitTargets.forEach((splitTarget) => {
      const split = hyphenateWordToFit(trimmed, splitTarget);
      if (!split) {
        return;
      }

      const variantLines = [...lines];
      variantLines.splice(index, 1, split.head, split.tail);
      variants.add(
        rebalanceWrappedLines(
          variantLines,
          duplicateLineTargetForSplit(lineTargets, index)
        ).join("\r")
      );
    });
  });

  return [...variants];
}

function duplicateLineTargetForSplit(lineTargets, index) {
  const duplicated = [...lineTargets];
  const target = lineTargets[Math.min(index, lineTargets.length - 1)] || lineTargets[lineTargets.length - 1] || 8;
  duplicated.splice(index, 0, target);
  return duplicated;
}

function hyphenateWordToFit(word, targetChars) {
  if (word.length < 6 || targetChars < 4) {
    return null;
  }

  const parts = splitHyphenationPartsSafe(word);
  if (!parts) {
    return null;
  }

  const { leading, core, trailing } = parts;
  const maxHeadLength = Math.min(core.length - 3, targetChars - leading.length - 1);
  const minHeadLength = Math.max(3, Math.min(5, maxHeadLength));

  if (maxHeadLength < minHeadLength) {
    return null;
  }

  for (let splitIndex = maxHeadLength; splitIndex >= minHeadLength; splitIndex -= 1) {
    const head = core.slice(0, splitIndex);
    const tail = core.slice(splitIndex);

    if (tail.length >= 3) {
      return {
        head: `${leading}${head}-`,
        tail: `${tail}${trailing}`
      };
    }
  }

  return null;
}

function splitHyphenationPartsSafe(word) {
  const match = (word || "").match(/^([^A-Za-z]*)([A-Za-z]+)([^A-Za-z]*)$/);
  if (!match) {
    return null;
  }

  const leading = match[1] || "";
  const core = match[2] || "";
  const trailing = match[3] || "";

  if (core.length < 6) {
    return null;
  }

  if (/['\u2019-]/.test(core)) {
    return null;
  }

  return {
    leading,
    core,
    trailing
  };
}

function getWrapPunctuationPenalty(lines) {
  return lines.reduce((sum, line) => {
    const trimmed = (line || "").trim();
    if (!trimmed) {
      return sum + 8;
    }

    let penalty = 0;
    if (/^[,.;:!?\u2026)\]}]/.test(trimmed)) {
      penalty += 28;
    }
    if (/^[,.;:!?\u2026]+$/.test(trimmed)) {
      penalty += 36;
    }
    return sum + penalty;
  }, 0);
}

function scoreWrappedCandidate(candidate, targetAspect, targetCharsPerLine, profile, tallBubbleBias = 0) {
  const lines = candidate.split(/\r\n|\r|\n/);
  const lengths = lines.map((line) => line.length);
  const longest = Math.max(...lengths);
  const shortest = Math.min(...lengths);
  const average = lengths.reduce((sum, length) => sum + length, 0) / lengths.length;
  const raggedness = lengths.reduce((sum, length) => sum + Math.abs(length - average), 0);
  const aspect = longest / Math.max(lines.length * 7, 1);
  const aspectPenalty = Math.abs(aspect - targetAspect) * 16;
  const widowPenalty = shortest < average * 0.45 ? 10 : 0;
  const widthPenalty = Math.max(0, longest - targetCharsPerLine) * 3;
  const contourPenalty = lengths.reduce((sum, length, index) => {
    const target = profile[Math.min(index, profile.length - 1)] || targetCharsPerLine;
    return sum + Math.abs(length - target) * 1.6;
  }, 0);
  const punctuationPenalty = lines.reduce((sum, line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return sum + 8;
    }

    let penalty = 0;
    if (/^[,.;:!?…)\]}]/.test(trimmed)) {
      penalty += 28;
    }
    if (/^[,.;:!?…]+$/.test(trimmed)) {
      penalty += 36;
    }
    return sum + penalty;
  }, 0);
  const protectedPunctuationPenalty = getWrapPunctuationPenalty(lines);
  const preferredLineCount = Math.max(2, Math.round(2.3 + tallBubbleBias * 1.5));
  const lineCountPenalty =
    Math.abs(lines.length - preferredLineCount) * 7 +
    Math.max(0, lines.length - preferredLineCount) * 20;
  const horizontalUnderfillPenalty = lengths.reduce((sum, length, index) => {
    const target = profile[Math.min(index, profile.length - 1)] || targetCharsPerLine;
    const deficit = Math.max(0, target - length - 1);
    return sum + deficit * 1.25;
  }, 0);
  const shortLinePenalty = lines.reduce((sum, line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return sum;
    }

    const words = trimmed.split(/\s+/);
    const normalized = trimmed.replace(/[^A-Za-z0-9]/g, "");

    if (words.length === 1 && normalized.length <= 3) {
      return sum + 30;
    }

    if (words.length === 1 && normalized.length <= 5 && lines.length >= 4) {
      return sum + 14;
    }

    return sum;
  }, 0);
  const isolatedWordRunPenalty = lines.reduce((sum, line, index) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return sum;
    }

    const words = trimmed.split(/\s+/);
    const normalized = trimmed.replace(/[^A-Za-z0-9]/g, "");
    if (!(words.length === 1 && normalized.length <= 5)) {
      return sum;
    }

    const prev = index > 0 ? lines[index - 1].trim().split(/\s+/).length : 99;
    const next = index < lines.length - 1 ? lines[index + 1].trim().split(/\s+/).length : 99;
    return sum + (prev === 1 || next === 1 ? 20 : 10);
  }, 0);
  const usefulHyphenationBonus = lines.reduce((sum, line, index) => {
    const trimmed = (line || "").trim();
    if (!/-$/.test(trimmed)) {
      return sum;
    }

    const nextLine = index < lines.length - 1 ? lines[index + 1].trim() : "";
    const nextNormalized = nextLine.replace(/[^A-Za-z0-9]/g, "");
    return sum + (nextNormalized.length >= 3 ? 22 : 10);
  }, 0);

  return (
    raggedness +
    aspectPenalty +
    widowPenalty +
    widthPenalty +
    contourPenalty +
    punctuationPenalty +
    protectedPunctuationPenalty +
    lineCountPenalty +
    horizontalUnderfillPenalty +
    shortLinePenalty +
    isolatedWordRunPenalty -
    usefulHyphenationBonus
  );
}

entrypoints.setup({
  panels: {
    comicBubbleLettererPanel: {
      create(rootNode) {
        safeRenderPanel(rootNode);
      },
      show(rootNode) {
        if (!state.elements) {
          safeRenderPanel(rootNode);
        }
      }
    }
  }
});
