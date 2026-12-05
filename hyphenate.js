"use strict";

// Liang's hyphenation algorithm (the one TeX uses), driven by the bundled
// US English patterns in hyphenation-en-us.js.

const { PATTERNS, EXCEPTIONS } = require("./hyphenation-en-us");

function parsePatterns(patternText) {
  const patterns = new Map();
  let maxLength = 0;

  patternText.trim().split(/\s+/).forEach((pattern) => {
    const letters = pattern.replace(/[0-9]/g, "");
    const digits = new Array(letters.length + 1).fill(0);
    let position = 0;
    for (const char of pattern) {
      if (char >= "0" && char <= "9") {
        digits[position] = Number(char);
      } else {
        position += 1;
      }
    }
    patterns.set(letters, digits);
    maxLength = Math.max(maxLength, letters.length);
  });

  return { patterns, maxLength };
}

function parseExceptions(exceptions) {
  const map = new Map();
  (exceptions || []).forEach((entry) => {
    const word = entry.replace(/-/g, "");
    const breaks = [];
    let index = 0;
    for (const char of entry) {
      if (char === "-") {
        breaks.push(index);
      } else {
        index += 1;
      }
    }
    map.set(word, breaks);
  });
  return map;
}

// Returns a function word -> sorted letter indices where a hyphen may go
// (a break before letter k). Only plain letters are handled; anything else
// returns no breaks.
function createHyphenator(options = {}) {
  const leftMin = options.leftMin || 3;
  const rightMin = options.rightMin || 3;
  const { patterns, maxLength } = parsePatterns(options.patterns || PATTERNS);
  const exceptions = parseExceptions(options.exceptions || EXCEPTIONS);
  const cache = new Map();

  return function getBreakPoints(word) {
    const lower = String(word || "").toLowerCase();
    if (!/^[a-z]+$/.test(lower) || lower.length < leftMin + rightMin) {
      return [];
    }
    if (cache.has(lower)) {
      return cache.get(lower);
    }

    let breaks;
    if (exceptions.has(lower)) {
      breaks = exceptions.get(lower);
    } else {
      const padded = `.${lower}.`;
      const values = new Array(padded.length + 1).fill(0);
      for (let start = 0; start < padded.length; start += 1) {
        const limit = Math.min(padded.length, start + maxLength);
        for (let end = start + 1; end <= limit; end += 1) {
          const digits = patterns.get(padded.slice(start, end));
          if (!digits) continue;
          for (let offset = 0; offset < digits.length; offset += 1) {
            if (digits[offset] > values[start + offset]) {
              values[start + offset] = digits[offset];
            }
          }
        }
      }
      breaks = [];
      // values[k + 1] is the gap before letter k of the word.
      for (let k = 1; k < lower.length; k += 1) {
        if (values[k + 1] % 2 === 1) {
          breaks.push(k);
        }
      }
    }

    const allowed = breaks.filter((k) => k >= leftMin && lower.length - k >= rightMin);
    cache.set(lower, allowed);
    return allowed;
  };
}

module.exports = {
  createHyphenator
};
