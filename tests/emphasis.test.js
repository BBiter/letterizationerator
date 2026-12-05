"use strict";

// Run with: node --test tests/emphasis.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  flagsToRuns,
  hasEmphasisMarkup,
  mapFlagsToLayout,
  normalizeWithFlags,
  parseEmphasis
} = require("../emphasis");
const { buildEllipseProfile, solveBubbleLayout } = require("../bubble-layout");
const { createHyphenator } = require("../hyphenate");

const METRICS = { pxPerSize: 1, charWidthEm: 0.6, inkHeightEm: 0.74 };

function boldWords(text, flags) {
  return flagsToRuns(flags).map((run) => text.slice(run.from, run.to));
}

test("asterisks mark bold and are removed", () => {
  const parsed = parseEmphasis("We are *NOT* going *back there*!");
  assert.equal(parsed.text, "We are NOT going back there!");
  assert.deepEqual(boldWords(parsed.text, parsed.bold), ["NOT", "back there"]);
});

test("an escaped asterisk stays literal and is not bold", () => {
  const parsed = parseEmphasis(String.raw`It costs \*5 *now*`);
  assert.equal(parsed.text, "It costs *5 now");
  assert.deepEqual(boldWords(parsed.text, parsed.bold), ["now"]);
  assert.equal(hasEmphasisMarkup(String.raw`only \*escaped`), false);
  assert.equal(hasEmphasisMarkup("a *bold* word"), true);
});

test("normalizing spaces keeps each character's bold flag", () => {
  const parsed = parseEmphasis("  Wait   *what* ?  ");
  const normalized = normalizeWithFlags(parsed.text, parsed.bold);
  assert.equal(normalized.text, "Wait what?");
  assert.deepEqual(boldWords(normalized.text, normalized.flags), ["what"]);
});

test("bold follows words through line breaks and hyphenation", () => {
  const parsed = parseEmphasis("Iori's *only* interested in *mine*, y'know!");
  const normalized = normalizeWithFlags(parsed.text, parsed.bold);
  const layout = solveBubbleLayout(
    normalized.text,
    buildEllipseProfile({ left: 50, top: 30, width: 195, height: 360 }, { exponent: 3 }),
    { minSize: 8, maxSize: 90, metrics: METRICS, hyphenate: createHyphenator() }
  );
  const flags = mapFlagsToLayout(normalized.text, normalized.flags, layout.text);
  assert.equal(flags.length, layout.text.length);
  assert.deepEqual(boldWords(layout.text, flags), ["only", "mine"]);
});

test("a bold word split by a hyphen stays bold on both lines, hyphen included", () => {
  const flat = "Iori's only interested in mine, y'know!";
  const flags = [...flat].map((_, index) => index >= 12 && index < 22); // "interested"
  const layoutText = "Iori's\ronly\rinter-\rested\rin mine,\ry'know!";
  const mapped = mapFlagsToLayout(flat, flags, layoutText);
  assert.deepEqual(boldWords(layoutText, mapped), ["inter-", "ested"]);
});

test("existing-hyphen breaks and glued punctuation map cleanly", () => {
  const flat = "Lucky guy, Iori-kun!";
  const flags = [...flat].map((_, index) => index >= 11); // "Iori-kun!"
  const layoutText = "Lucky guy,\rIori-\rkun!";
  const mapped = mapFlagsToLayout(flat, flags, layoutText);
  assert.deepEqual(boldWords(layoutText, mapped), ["Iori-", "kun!"]);
});
