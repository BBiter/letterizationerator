"use strict";

// Bold emphasis markup for script lines: *word* or *a few words* is bold.
// A literal asterisk is written as \*. An unclosed * bolds to the end of
// the line.
//
// The fitter rearranges text (collapses spaces, turns spaces into line
// breaks, inserts hyphens), so bold is tracked as one flag per character and
// carried through each of those steps.

function parseEmphasis(text) {
  const source = String(text || "");
  let plain = "";
  const bold = [];
  let isBold = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "\\" && source[index + 1] === "*") {
      plain += "*";
      bold.push(isBold);
      index += 1;
      continue;
    }
    if (char === "*") {
      isBold = !isBold;
      continue;
    }
    plain += char;
    bold.push(isBold);
  }

  return { text: plain, bold };
}

function hasEmphasisMarkup(text) {
  return /(^|[^\\])\*/.test(String(text || ""));
}

// Same normalization the layout solver applies (collapse whitespace, trim,
// no space before , . ; : ! ? …), keeping each character's flag.
function normalizeWithFlags(text, flags) {
  const chars = [];
  const outFlags = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = /\s/.test(text[index]) ? " " : text[index];
    if (char === " " && (chars.length === 0 || chars[chars.length - 1] === " ")) {
      continue;
    }
    if (/[,.;:!?…]/.test(char) && chars[chars.length - 1] === " ") {
      chars.pop();
      outFlags.pop();
    }
    chars.push(char);
    outFlags.push(Boolean(flags[index]));
  }
  while (chars.length && chars[chars.length - 1] === " ") {
    chars.pop();
    outFlags.pop();
  }
  return { text: chars.join(""), flags: outFlags };
}

// Carries flags from the flat text onto the laid-out text. The layout may
// turn spaces into line breaks, drop spaces, or insert hyphens and breaks; an
// inserted character takes the flag of the character before it.
function mapFlagsToLayout(flatText, flatFlags, layoutText) {
  const flags = [];
  let flat = 0;
  for (let index = 0; index < layoutText.length; index += 1) {
    const char = layoutText[index];
    const flatChar = flatText[flat];
    const previous = flags.length ? flags[flags.length - 1] : Boolean(flatFlags[0]);
    if (flatChar !== undefined && (char === flatChar || (flatChar === " " && (char === "\r" || char === "\n")))) {
      // A space turned into a line break belongs to neither word.
      flags.push(char === "\r" || char === "\n" ? false : Boolean(flatFlags[flat]));
      flat += 1;
      continue;
    }
    if (flatChar === " ") {
      // The layout dropped this space (e.g. glued punctuation); retry the
      // same layout character against the next flat character.
      flat += 1;
      index -= 1;
      continue;
    }
    // Inserted hyphen or line break.
    flags.push(char === "\r" || char === "\n" ? false : previous);
  }
  return flags;
}

// [{ from, to }] ranges (to exclusive) where flags are true.
function flagsToRuns(flags) {
  const runs = [];
  let start = -1;
  for (let index = 0; index <= flags.length; index += 1) {
    const on = index < flags.length && flags[index];
    if (on && start < 0) {
      start = index;
    } else if (!on && start >= 0) {
      runs.push({ from: start, to: index });
      start = -1;
    }
  }
  return runs;
}

module.exports = {
  flagsToRuns,
  hasEmphasisMarkup,
  mapFlagsToLayout,
  normalizeWithFlags,
  parseEmphasis
};
