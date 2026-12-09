"use strict";

// Run with: node --test tests/queue.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { getAdjacentPageStart, getPageProgress, parseEntries } = require("../queue");

const PRESETS = [
  { trigger: "$", fontName: "FontA" },
  { trigger: "%", fontName: "FontB" }
];

const SCRIPT = [
  "#$#1",
  "",
  "%",
  "text one",
  "",
  "text two",
  "",
  "$",
  "text three",
  "",
  "## a note",
  "#$#2",
  "four",
  "five"
].join("\n");

test("#$# lines mark pages and are not queued", () => {
  const entries = parseEntries(SCRIPT, PRESETS, "##");
  assert.deepEqual(entries.map((entry) => entry.text), ["text one", "text two", "text three", "four", "five"]);
  assert.deepEqual(entries.map((entry) => entry.page), ["1", "1", "1", "2", "2"]);
  assert.equal(entries[0].fontName, "FontB", "presets still apply after a page marker");
  assert.equal(entries[2].fontName, "FontA");
});

test("page progress counts the strings left on the current page", () => {
  const entries = parseEntries(SCRIPT, PRESETS, "##");
  assert.deepEqual(getPageProgress(entries, 0), { page: "1", remaining: 3, total: 3 });
  assert.deepEqual(getPageProgress(entries, 2), { page: "1", remaining: 1, total: 3 });
  assert.deepEqual(getPageProgress(entries, 3), { page: "2", remaining: 2, total: 2 });
  assert.equal(getPageProgress(entries, 5), null, "past the end");
});

test("lines before the first page marker have no page", () => {
  const entries = parseEntries("intro line\n#$# 3\nthird page line", PRESETS, "##");
  assert.equal(entries[0].page, null);
  assert.equal(getPageProgress(entries, 0), null);
  assert.equal(entries[1].page, "3", "spaces after #$# are ignored");
});

test("#%# also marks pages", () => {
  const entries = parseEntries("#%#1\nfirst\n#%#2\nsecond\nthird", PRESETS, "##");
  assert.equal(entries.length, 3, "#%# lines are not queued");
  assert.deepEqual(getPageProgress(entries, 0), { page: "1", remaining: 1, total: 1 });
  assert.deepEqual(getPageProgress(entries, 1), { page: "2", remaining: 2, total: 2 });
});

test("page jumps go to the first line of the next or previous page", () => {
  const script = ["intro", "#$#1", "a", "b", "#$#2", "c", "#$#3", "d", "e"].join("\n");
  const entries = parseEntries(script, PRESETS, "##");
  // intro (no page) | 1: a b | 2: c | 3: d e
  assert.deepEqual(entries.map((entry) => entry.text), ["intro", "a", "b", "c", "d", "e"]);
  assert.equal(getAdjacentPageStart(entries, 2, 1), 3, "from b to page 2");
  assert.equal(getAdjacentPageStart(entries, 3, 1), 4, "from c to page 3");
  assert.equal(getAdjacentPageStart(entries, 4, 1), -1, "no page after the last");
  assert.equal(getAdjacentPageStart(entries, 5, -1), 3, "from e back to page 2");
  assert.equal(getAdjacentPageStart(entries, 2, -1), 0, "from page 1 back to the lines before it");
  assert.equal(getAdjacentPageStart(entries, 0, -1), -1, "nothing before the first line");
});
