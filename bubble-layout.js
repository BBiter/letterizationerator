"use strict";

// Shape-aware bubble layout solver.
//
// Pure logic (no Photoshop calls) so it can be unit-tested in Node.
// The bubble is described as a "profile": one horizontal span per pixel row
// band. A profile can come from the real selection mask, or be synthesized as
// a superellipse inscribed in the bubble bounds when no mask is available.
//
// The solver picks the largest font size, line count, line breaks and block
// position whose every line fits inside the bubble span at that line's height,
// so lines naturally form the stacked oval/diamond shape letterers use.

const DEFAULT_METRICS = Object.freeze({
  pxPerSize: 1,
  charWidthEm: 0.6,
  inkHeightEm: 0.74
});

const WIDE_CHARS = new Set(["M", "W", "m", "w", "@", "%"]);
const NARROW_CHARS = new Set(["I", "i", "l", "j", "1", "!", "|", "'", "’", ".", ",", ":", ";"]);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function measureTextUnits(text) {
  let units = 0;
  for (const char of String(text || "")) {
    if (/\s/.test(char)) {
      units += 0.36;
    } else if (WIDE_CHARS.has(char)) {
      units += 1.25;
    } else if (NARROW_CHARS.has(char)) {
      units += 0.42;
    } else if (/[A-Z0-9]/.test(char)) {
      units += 1;
    } else if (/[a-z]/.test(char)) {
      units += 0.86;
    } else if (/[?\-—–"]/.test(char)) {
      units += 0.7;
    } else if (/[…]/.test(char)) {
      units += 1;
    } else {
      units += 0.85;
    }
  }
  return units;
}

function tokenizeWords(text) {
  const normalized = String(text || "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?…])/g, "$1")
    .trim();
  if (!normalized) {
    return [];
  }

  const tokens = [];
  normalized.split(" ").forEach((token) => {
    if (tokens.length && /^[,.;:!?…—\-]+$/.test(token)) {
      tokens[tokens.length - 1] += token;
    } else {
      tokens.push(token);
    }
  });
  return tokens;
}

function createProfile(top, rowHeight, lefts, rights) {
  const rowCount = lefts.length;
  let bodyWeight = 0;
  let bodyY = 0;
  let bodyX = 0;
  let firstFilledRow = -1;
  let lastFilledRow = -1;

  for (let row = 0; row < rowCount; row += 1) {
    const width = rights[row] - lefts[row];
    if (!(width > 0)) {
      continue;
    }
    if (firstFilledRow < 0) firstFilledRow = row;
    lastFilledRow = row;
    // Weight by width^2 so thin tails barely pull the body center.
    const weight = width * width;
    bodyWeight += weight;
    bodyY += weight * (top + (row + 0.5) * rowHeight);
    bodyX += weight * ((lefts[row] + rights[row]) / 2);
  }

  return {
    top,
    rowHeight,
    rowCount,
    bottom: top + rowCount * rowHeight,
    lefts,
    rights,
    bodyCenterX: bodyWeight > 0 ? bodyX / bodyWeight : NaN,
    bodyCenterY: bodyWeight > 0 ? bodyY / bodyWeight : top + (rowCount * rowHeight) / 2,
    // Height of the bubble itself (rows that contain it).
    filledHeight: firstFilledRow >= 0 ? (lastFilledRow - firstFilledRow + 1) * rowHeight : rowCount * rowHeight
  };
}

function buildEllipseProfile(bounds, options = {}) {
  const exponent = Number(options.exponent) || 2.3;
  const height = Math.max(1, bounds.height);
  const rowCount = clamp(Math.round(options.rowCount || height), 16, 400);
  const rowHeight = height / rowCount;
  const halfWidth = bounds.width / 2;
  const halfHeight = height / 2;
  const centerX = bounds.left + halfWidth;
  const lefts = new Float64Array(rowCount);
  const rights = new Float64Array(rowCount);

  for (let row = 0; row < rowCount; row += 1) {
    // Use the row edge farthest from center so the span is safe for the whole row.
    const rowTop = row * rowHeight - halfHeight;
    const rowBottom = rowTop + rowHeight;
    const dy = Math.max(Math.abs(rowTop), Math.abs(rowBottom)) / halfHeight;
    const ratio = dy >= 1 ? 0 : Math.pow(1 - Math.pow(dy, exponent), 1 / exponent);
    const span = halfWidth * ratio;
    lefts[row] = span > 0 ? centerX - span : NaN;
    rights[row] = span > 0 ? centerX + span : NaN;
  }

  return createProfile(bounds.top, rowHeight, lefts, rights);
}

// data: single-channel selection mask (0-255), width x height, covering
// sourceBounds in document pixels (it may be downsampled).
function buildMaskProfile(data, width, height, sourceBounds, threshold = 128) {
  const scaleX = sourceBounds.width / Math.max(1, width);
  const scaleY = sourceBounds.height / Math.max(1, height);
  const centerColumn = Math.floor(width / 2);

  // Magic Wand selections often have small unselected holes inside the bubble
  // (specks, leftover gray pixels, stray lines). Gaps up to this size are
  // treated as part of the bubble rather than as its edge.
  const maxGap = Math.max(2, Math.round(width * 0.35));
  const rawLefts = new Float64Array(height).fill(NaN);
  const rawRights = new Float64Array(height).fill(NaN);

  for (let row = 0; row < height; row += 1) {
    const offset = row * width;
    const runs = [];
    let runStart = -1;

    for (let col = 0; col <= width; col += 1) {
      const inside = col < width && data[offset + col] >= threshold;
      if (inside && runStart < 0) {
        runStart = col;
      } else if (!inside && runStart >= 0) {
        const last = runs[runs.length - 1];
        if (last && runStart - last.end - 1 <= maxGap) {
          last.end = col - 1;
        } else {
          runs.push({ start: runStart, end: col - 1 });
        }
        runStart = -1;
      }
    }

    let best = null;
    let bestScore = -Infinity;
    runs.forEach((run) => {
      // Prefer long runs, and runs near the middle of the bubble.
      const length = run.end - run.start + 1;
      const distance = centerColumn < run.start
        ? run.start - centerColumn
        : (centerColumn > run.end ? centerColumn - run.end : 0);
      const score = length - distance * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = run;
      }
    });

    if (best) {
      rawLefts[row] = best.start;
      rawRights[row] = best.end + 1;
    }
  }

  // Median over a few rows removes one-row notches and holes that run across
  // a whole row, while keeping the real outline.
  const radius = Math.max(1, Math.round(height * 0.015));
  const lefts = new Float64Array(height);
  const rights = new Float64Array(height);
  const median = (values) => {
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  };

  for (let row = 0; row < height; row += 1) {
    const windowLefts = [];
    const windowRights = [];
    for (let other = row - radius; other <= row + radius; other += 1) {
      if (other >= 0 && other < height && Number.isFinite(rawLefts[other])) {
        windowLefts.push(rawLefts[other]);
        windowRights.push(rawRights[other]);
      }
    }
    // Keep empty rows empty at the top and bottom edges of the bubble.
    if (!Number.isFinite(rawLefts[row]) && windowLefts.length <= radius) {
      lefts[row] = NaN;
      rights[row] = NaN;
      continue;
    }
    lefts[row] = sourceBounds.left + median(windowLefts) * scaleX;
    rights[row] = sourceBounds.left + median(windowRights) * scaleX;
  }

  return createProfile(sourceBounds.top, scaleY, lefts, rights);
}

// Intersection of the row spans covering [top, bottom]; null if any row is
// outside the profile or empty.
function querySpan(profile, top, bottom) {
  const firstRow = Math.floor((top - profile.top) / profile.rowHeight);
  const lastRow = Math.ceil((bottom - profile.top) / profile.rowHeight) - 1;
  if (firstRow < 0 || lastRow >= profile.rowCount || lastRow < firstRow) {
    return null;
  }

  let left = -Infinity;
  let right = Infinity;
  for (let row = firstRow; row <= lastRow; row += 1) {
    const rowLeft = profile.lefts[row];
    const rowRight = profile.rights[row];
    if (!(rowRight > rowLeft)) {
      return null;
    }
    left = Math.max(left, rowLeft);
    right = Math.min(right, rowRight);
  }

  return right > left ? { left, right } : null;
}

function getBlockAxis(profile, blockTop, blockBottom) {
  const firstRow = clamp(Math.floor((blockTop - profile.top) / profile.rowHeight), 0, profile.rowCount - 1);
  const lastRow = clamp(Math.ceil((blockBottom - profile.top) / profile.rowHeight) - 1, 0, profile.rowCount - 1);
  let weight = 0;
  let sum = 0;
  for (let row = firstRow; row <= lastRow; row += 1) {
    const width = profile.rights[row] - profile.lefts[row];
    if (width > 0) {
      weight += width * width;
      sum += width * width * ((profile.lefts[row] + profile.rights[row]) / 2);
    }
  }
  return weight > 0 ? sum / weight : profile.bodyCenterX;
}

const DANGLING_LINE_END_RE = /^(a|an|the)$/i;

function isShortWordLine(text) {
  return !/\s/.test(text) && text.replace(/[^A-Za-z0-9]/g, "").length <= 3;
}

// Hyphenation scoring. A hyphen must buy a clearly bigger size or better
// shape: HYPHEN_PENALTY is added to the layout score as-is (not averaged per
// line), and stacked hyphens on consecutive lines cost extra.
const HYPHEN_PENALTY = 20;
const STACKED_HYPHEN_PENALTY = 40;
const COMPOUND_BREAK_PENALTY = 6;
// Splitting a bubble's last word is avoided unless it buys a lot of size
// (e.g. YOUR- / SELF... in a tall, narrow bubble).
const LAST_WORD_HYPHEN_PENALTY = 30;
const MIN_HYPHENATED_WORD_LETTERS = 7;

// Romanized Japanese (romaji) breaks between syllables (morae), e.g.
// HA-ZU-KI. Returns null when the word is not plain romaji, so English
// words never get these breaks. Long vowels and a syllable-final N stay
// with the syllable before them.
const ROMAJI_ONSETS = [
  "kky", "ssh", "tch", "tts", "ppy",
  "ky", "gy", "sh", "ch", "ny", "hy", "by", "py", "my", "ry", "ts", "dz",
  "k", "g", "s", "z", "j", "t", "d", "n", "h", "b", "p", "m", "y", "r", "w", "f", "v"
];

function getRomajiBreakPoints(word) {
  const lower = String(word || "").toLowerCase();
  if (!/^[a-z]+$/.test(lower)) {
    return null;
  }

  const starts = [];
  let index = 0;
  while (index < lower.length) {
    const start = index;
    const rest = lower.slice(index);
    // Doubled consonant (small tsu): the first letter closes the syllable
    // before it, as in HAK-KOU.
    if (/^([kstpgzdbcfhjmrvw])\1/.test(rest) && starts.length) {
      index += 1;
      continue;
    }
    // Syllable-final N (before a consonant or at the end).
    if (rest[0] === "n" && (rest.length === 1 || !/[aeiouy]/.test(rest[1])) && starts.length) {
      index += 1;
      continue;
    }
    const onset = ROMAJI_ONSETS.find((candidate) => rest.startsWith(candidate) && /[aeiou]/.test(rest[candidate.length] || "")) || "";
    const vowelAt = index + onset.length;
    if (!/[aeiou]/.test(lower[vowelAt] || "")) {
      return null;
    }
    index = vowelAt + 1;
    // A repeated vowel or "ou"/"ei" extends the syllable (TOU, KEI).
    while (index < lower.length && /[aeiou]/.test(lower[index]) &&
      (lower[index] === lower[index - 1] || /^(ou|ei)$/.test(lower.slice(index - 1, index + 1)))) {
      index += 1;
    }
    starts.push(start);
  }

  return starts.slice(1);
}

// Letter positions where a word part may take a hyphen: English patterns
// for words of 7+ letters, romaji syllables for names and other Japanese
// words of 4+ letters (at least 3 letters before the break, 2 after).
function getPartBreakPoints(core, getBreakPoints, allowRomaji = true) {
  if (core.length >= MIN_HYPHENATED_WORD_LETTERS) {
    const english = getBreakPoints(core);
    if (english.length) {
      return english;
    }
  }
  if (allowRomaji && core.length >= 4) {
    const romaji = getRomajiBreakPoints(core);
    if (romaji) {
      return romaji.filter((position) => position >= 3 && core.length - position >= 2);
    }
  }
  return [];
}

// Splits one word into pieces a line may break between.
//   join "hyphen":   break inside a word, adds a hyphen at the line end
//   join "existing": break after an existing hyphen (IORI-|KUN), adds nothing
//   join "space":    end of the word
// Compounds break at a hyphen with 3+ letters on both sides, so stutters
// stay attached (S-SORRY, I-I'M never break), and each part can also be
// hyphenated inside: H-HAZUKI-SAN can break as H-HAZU- / KI-SAN.
function splitWordIntoPieces(word, getBreakPoints, allowBreaks) {
  if (!allowBreaks || !getBreakPoints || /['’]/.test(word)) {
    return [{ text: word, join: "space", wholeWord: true }];
  }

  const parts = word.split("-");
  const letters = (part) => part.replace(/[^A-Za-z]/g, "").length;
  const fragments = [];
  // Syllable breaks only for names (Capitalized) and words with an honorific,
  // so English words like BANANA never become BANA-NA.
  const allowRomaji = parts.length > 1 &&
    parts.some((part) => /^(san|kun|chan|sama|senpai|sensei|dono|tan|chin|nee|nii)\W*$/i.test(part));

  parts.forEach((part, partIndex) => {
    const isLastPart = partIndex === parts.length - 1;
    const match = part.match(/^([^A-Za-z]*)([A-Za-z]*)([^A-Za-z]*)$/);
    const pieces = [];
    if (match && match[2]) {
      const [, leading, core, trailing] = match;
      let from = 0;
      getPartBreakPoints(core, getBreakPoints, allowRomaji || /^[A-Z][a-z]+$/.test(core)).forEach((position) => {
        pieces.push(core.slice(from, position));
        from = position;
      });
      pieces.push(core.slice(from));
      pieces[0] = leading + pieces[0];
      pieces[pieces.length - 1] += trailing;
    } else {
      pieces.push(part);
    }
    pieces.forEach((text, pieceIndex) => {
      const isLastPiece = pieceIndex === pieces.length - 1;
      fragments.push({
        text: isLastPiece && !isLastPart ? `${text}-` : text,
        join: isLastPiece ? (isLastPart ? "space" : "existing") : "hyphen"
      });
    });

    // A hyphen that may not break (stutters, short parts) glues the last
    // fragment of this part to the first fragment of the next.
    if (!isLastPart) {
      const canBreak = letters(part) >= 3 && letters(parts[partIndex + 1]) >= 3;
      if (!canBreak) {
        fragments[fragments.length - 1].join = "glue";
      }
    }
  });

  const merged = [];
  fragments.forEach((fragment) => {
    const previous = merged[merged.length - 1];
    if (previous && previous.join === "glue") {
      previous.text += fragment.text;
      previous.join = fragment.join;
    } else {
      merged.push({ ...fragment });
    }
  });

  if (merged.length === 1) {
    return [{ text: word, join: "space", wholeWord: true }];
  }
  return merged.map((fragment) => ({ ...fragment, wholeWord: false }));
}

// Pieces of the last word are marked so splitting it costs extra.
function buildLayoutItems(words, getBreakPoints) {
  const items = [];
  words.forEach((word, wordIndex) => {
    const pieces = splitWordIntoPieces(word, getBreakPoints, true);
    pieces.forEach((piece) => {
      items.push({
        text: piece.text,
        join: piece.join,
        wholeWord: piece.wholeWord,
        inLastWord: wordIndex === words.length - 1,
        units: measureTextUnits(piece.text)
      });
    });
  });
  return items;
}

// Break items into exactly `lineCount` lines; line i must be <= available[i].
// Minimizes how far each line is from filling its share of the bubble, which
// pulls the text into the bubble's shape. Breaking inside a word adds a
// hyphen and a penalty.
function breakItemsIntoLines(items, itemWidths, spaceWidth, hyphenWidth, available) {
  const itemCount = items.length;
  const lineCount = available.length;
  if (lineCount > itemCount) {
    return null;
  }

  const breakKind = (end) => (end < itemCount ? items[end - 1].join : "space");
  const breakPenalty = (start, end) => {
    const kind = breakKind(end);
    if (kind === "hyphen") {
      return HYPHEN_PENALTY +
        (start > 0 && breakKind(start) === "hyphen" ? STACKED_HYPHEN_PENALTY : 0) +
        (items[end - 1].inLastWord ? LAST_WORD_HYPHEN_PENALTY : 0);
    }
    return kind === "existing" ? COMPOUND_BREAK_PENALTY : 0;
  };

  const INF = Number.POSITIVE_INFINITY;
  const cost = [];
  const choice = [];
  for (let line = 0; line <= lineCount; line += 1) {
    cost.push(new Float64Array(itemCount + 1).fill(INF));
    choice.push(new Int32Array(itemCount + 1).fill(-1));
  }
  cost[0][0] = 0;

  for (let line = 1; line <= lineCount; line += 1) {
    const limit = available[line - 1];
    const remainingLines = lineCount - line;
    for (let end = line; end <= itemCount - remainingLines; end += 1) {
      let width = breakKind(end) === "hyphen" ? hyphenWidth : 0;
      for (let start = end - 1; start >= line - 1; start -= 1) {
        width += itemWidths[start] + (start < end - 1 && items[start].join === "space" ? spaceWidth : 0);
        if (width > limit) {
          break;
        }
        const previous = cost[line - 1][start];
        if (previous === INF) {
          continue;
        }
        // A single line has no shape to follow, so it carries no slack cost;
        // otherwise it would be pulled toward narrow parts of the bubble.
        const slack = lineCount > 1 ? (limit - width) / limit : 0;
        let lineCost = slack * slack * 100;
        if (lineCount > 1 && end - start === 1 && items[start].wholeWord && isShortWordLine(items[start].text)) {
          lineCost += 25;
        }
        if (end < itemCount && items[end - 1].wholeWord && DANGLING_LINE_END_RE.test(items[end - 1].text)) {
          lineCost += 12;
        }
        const total = previous + lineCost + breakPenalty(start, end);
        if (total < cost[line][end]) {
          cost[line][end] = total;
          choice[line][end] = start;
        }
      }
    }
  }

  if (cost[lineCount][itemCount] === INF) {
    return null;
  }

  const lines = [];
  const widths = [];
  let penalty = 0;
  let hyphenCount = 0;
  let end = itemCount;
  for (let line = lineCount; line >= 1; line -= 1) {
    const start = choice[line][end];
    let text = "";
    let width = 0;
    for (let index = start; index < end; index += 1) {
      text += items[index].text;
      width += itemWidths[index];
      if (index < end - 1 && items[index].join === "space") {
        text += " ";
        width += spaceWidth;
      }
    }
    if (breakKind(end) === "hyphen") {
      text += "-";
      width += hyphenWidth;
      hyphenCount += 1;
    }
    penalty += breakPenalty(start, end);
    lines.unshift(text);
    widths.unshift(width);
    end = start;
  }

  return {
    lines,
    widths,
    cost: cost[lineCount][itemCount] - penalty,
    penalty,
    hyphenCount
  };
}

// Word-only line breaking (no hyphenation).
function breakIntoLines(words, wordWidths, spaceWidth, available) {
  const items = words.map((text) => ({ text, join: "space", wholeWord: true }));
  return breakItemsIntoLines(items, wordWidths, spaceWidth, 0, available);
}

function layoutAtSize(items, spaceUnits, profile, size, options) {
  const { metrics, leadingRatio } = options;
  const px = size * metrics.pxPerSize;
  const lineStep = px * leadingRatio;
  const inkHeight = px * metrics.inkHeightEm;
  const unitWidth = px * metrics.charWidthEm;
  const marginX = Math.max(options.minMarginPx, px * options.marginXEm);
  const marginY = Math.max(options.minMarginPx * 0.75, px * options.marginYEm);
  // Pad estimated widths: per-line estimates can be off by a few percent even
  // after calibration, and that error lands right on the outline.
  const itemWidths = items.map((item) => item.units * unitWidth * options.widthSafety);
  const spaceWidth = spaceUnits * unitWidth * options.widthSafety;
  const hyphenWidth = options.hyphenUnits * unitWidth * options.widthSafety;
  // The narrowest any line can be: the widest unbreakable piece.
  const longestWord = Math.max(...itemWidths.map((width, index) =>
    width + (items[index].join === "hyphen" ? hyphenWidth : 0)
  ));
  const totalWidth = itemWidths.reduce((sum, width) => sum + width, 0) +
    spaceWidth * items.filter((item, index) => index < items.length - 1 && item.join === "space").length;
  const profileHeight = profile.bottom - profile.top;
  const maxLines = Math.min(items.length, options.maxLines);
  let best = null;

  for (let lineCount = 1; lineCount <= maxLines; lineCount += 1) {
    const blockHeight = (lineCount - 1) * lineStep + inkHeight;
    if (blockHeight + marginY * 2 > profileHeight) {
      break;
    }

    const minCenter = profile.top + marginY + blockHeight / 2;
    const maxCenter = profile.bottom - marginY - blockHeight / 2;
    // Skew is applied afterwards (shiftLayoutVertically), so it never changes
    // the size or line breaks.
    const targetCenter = profile.bodyCenterY;
    const preferredCenter = clamp(targetCenter, minCenter, maxCenter);
    const centerSet = new Set([preferredCenter]);
    for (let step = 0; step < options.positionSamples; step += 1) {
      const t = options.positionSamples === 1 ? 0.5 : step / (options.positionSamples - 1);
      centerSet.add(minCenter + (maxCenter - minCenter) * t);
    }
    // Try the bubble's center first and move outward. The first position that
    // works for this line count wins, so text only leaves the center when it
    // cannot fit there.
    const centers = [...centerSet].sort(
      (a, b) => Math.abs(a - preferredCenter) - Math.abs(b - preferredCenter)
    );

    for (const centerY of centers) {
      const blockTop = centerY - blockHeight / 2;
      const axisX = getBlockAxis(profile, blockTop, blockTop + blockHeight);
      const available = [];
      let usable = true;

      for (let line = 0; line < lineCount; line += 1) {
        const lineTop = blockTop + line * lineStep;
        const span = querySpan(profile, lineTop - marginY, lineTop + inkHeight + marginY);
        if (!span) {
          usable = false;
          break;
        }
        const halfWidth = Math.min(axisX - span.left, span.right - axisX) - marginX;
        if (halfWidth * 2 < longestWord * 0.5) {
          usable = false;
          break;
        }
        available.push(halfWidth * 2);
      }

      if (!usable) {
        continue;
      }
      const capacity = available.reduce((sum, width) => sum + width, 0);
      if (capacity < totalWidth || Math.max(...available) < longestWord) {
        continue;
      }

      const broken = breakItemsIntoLines(items, itemWidths, spaceWidth, hyphenWidth, available);
      if (!broken) {
        continue;
      }

      // Off-center placement costs more than a slightly smaller size (see
      // sizePenalty in solveBubbleLayout), so centered layouts win.
      const offset = (centerY - targetCenter) / Math.max(lineStep, 1);
      const score = broken.cost / lineCount + broken.penalty + offset * offset * 300;
      const candidate = {
        score,
        size,
        lines: broken.lines,
        lineWidths: broken.widths,
        available,
        centerX: axisX,
        centerY,
        blockWidth: Math.max(...broken.widths),
        blockHeight,
        lineStep,
        px,
        hyphenCount: broken.hyphenCount
      };
      if (!best || score < best.score) {
        best = candidate;
      }
      break;
    }
  }

  return best;
}

// Centering skew: move a finished layout up (+) or down (-) by a fraction of
// the bubble's height, keeping its size and lines. It moves as far toward
// the target as it can while every line still fits, so the slider is
// predictable and stops at the bubble edge.
function shiftLayoutVertically(layout, profile, options) {
  if (!options.verticalSkew) {
    return layout;
  }
  const inkHeight = layout.px * options.metrics.inkHeightEm;
  const marginX = Math.max(options.minMarginPx, layout.px * options.marginXEm);
  const marginY = Math.max(options.minMarginPx * 0.75, layout.px * options.marginYEm);
  const target = layout.centerY - options.verticalSkew * profile.filledHeight;

  const placementAt = (centerY) => {
    const blockTop = centerY - layout.blockHeight / 2;
    const axisX = getBlockAxis(profile, blockTop, blockTop + layout.blockHeight);
    for (let line = 0; line < layout.lines.length; line += 1) {
      const lineTop = blockTop + line * layout.lineStep;
      const span = querySpan(profile, lineTop - marginY, lineTop + inkHeight + marginY);
      if (!span) return null;
      const halfWidth = Math.min(axisX - span.left, span.right - axisX) - marginX;
      if (layout.lineWidths[line] / 2 > halfWidth) return null;
    }
    return { centerX: axisX, centerY };
  };

  // Binary search for the farthest point toward the target that still fits.
  const at = (fraction) => placementAt(layout.centerY + (target - layout.centerY) * fraction);
  let placement = at(1);
  if (!placement) {
    let low = 0;
    let high = 1;
    for (let iteration = 0; iteration < 14; iteration += 1) {
      const middle = (low + high) / 2;
      const candidate = at(middle);
      if (candidate) {
        low = middle;
        placement = candidate;
      } else {
        high = middle;
      }
    }
  }
  return placement ? { ...layout, ...placement } : layout;
}

function solveBubbleLayout(text, profile, options = {}) {
  const resolved = {
    minSize: Math.max(1, Number(options.minSize) || 8),
    maxSize: Math.max(1, Number(options.maxSize) || 60),
    leadingRatio: Math.max(0.5, Number(options.leadingRatio) || 1.15),
    metrics: { ...DEFAULT_METRICS, ...(options.metrics || {}) },
    marginXEm: options.marginXEm === undefined ? 0.45 : options.marginXEm,
    marginYEm: options.marginYEm === undefined ? 0.3 : options.marginYEm,
    widthSafety: options.widthSafety === undefined ? 1.04 : Math.max(1, Number(options.widthSafety) || 1),
    minMarginPx: Math.max(0, Number(options.minMarginPx) || 0),
    maxLines: options.maxLines || 12,
    // Fraction of the bubble's height to move the text: + up, - down.
    verticalSkew: clamp(Number(options.verticalSkew) || 0, -0.45, 0.45),
    // Fraction of the largest size that fits (1 = largest).
    sizeScale: clamp(Number(options.sizeScale) || 1, 0.2, 1),
    positionSamples: options.positionSamples || 11,
    // Accept a slightly smaller size when it buys a much better shape.
    sizeTolerance: options.sizeTolerance === undefined ? 0.1 : options.sizeTolerance,
    // word -> allowed break points, or null to never hyphenate.
    hyphenate: typeof options.hyphenate === "function" ? options.hyphenate : null,
    hyphenUnits: measureTextUnits("-")
  };
  const words = tokenizeWords(text);
  if (!words.length) {
    return null;
  }

  const items = buildLayoutItems(words, resolved.hyphenate);
  const spaceUnits = measureTextUnits(" ");
  const minSize = Math.min(resolved.minSize, resolved.maxSize);
  let scanMaxSize = resolved.maxSize;

  // Size below 100%: solve at 100% first, then lay out again with the cap
  // lowered to that size times the scale, so line breaks are chosen for the
  // smaller size.
  if (resolved.sizeScale < 1) {
    const full = solveBubbleLayout(text, profile, { ...options, sizeScale: 1, verticalSkew: 0 });
    if (full && full.fits) {
      scanMaxSize = Math.max(minSize, Math.floor(full.size * resolved.sizeScale));
    }
  }

  let firstFitSize = 0;
  let best = null;

  for (let size = scanMaxSize; size >= minSize; size -= 1) {
    if (firstFitSize && size < firstFitSize * (1 - resolved.sizeTolerance)) {
      break;
    }
    const layout = layoutAtSize(items, spaceUnits, profile, size, resolved);
    if (!layout) {
      continue;
    }
    if (!firstFitSize) {
      firstFitSize = size;
    }
    const sizePenalty = (1 - size / firstFitSize) * 250;
    layout.totalScore = layout.score + sizePenalty;
    if (!best || layout.totalScore < best.totalScore) {
      best = layout;
    }
  }

  if (best) {
    const shifted = shiftLayoutVertically(best, profile, resolved);
    return { ...shifted, text: shifted.lines.join("\r"), fits: true, widthSafety: resolved.widthSafety };
  }

  // Nothing fits even at the minimum size: fall back to an even wrap at the
  // minimum size, centered on the body, and let the caller report overflow.
  const px = minSize * resolved.metrics.pxPerSize;
  const unitWidth = px * resolved.metrics.charWidthEm;
  const profileWidth = Number.isFinite(profile.bodyCenterX)
    ? Math.max(...Array.from(profile.rights).filter(Number.isFinite)) -
      Math.min(...Array.from(profile.lefts).filter(Number.isFinite))
    : 100;
  const targetWidth = Math.max(unitWidth * 4, profileWidth * 0.7);
  const lines = [];
  let current = "";
  words.forEach((word) => {
    const trial = current ? `${current} ${word}` : word;
    if (current && measureTextUnits(trial) * unitWidth > targetWidth) {
      lines.push(current);
      current = word;
    } else {
      current = trial;
    }
  });
  if (current) {
    lines.push(current);
  }
  const lineWidths = lines.map((line) => measureTextUnits(line) * unitWidth);
  const lineStep = px * resolved.leadingRatio;
  return {
    size: minSize,
    lines,
    lineWidths,
    text: lines.join("\r"),
    centerX: Number.isFinite(profile.bodyCenterX) ? profile.bodyCenterX : 0,
    centerY: profile.bodyCenterY,
    blockWidth: Math.max(...lineWidths),
    blockHeight: (lines.length - 1) * lineStep + px * resolved.metrics.inkHeightEm,
    lineStep,
    px,
    fits: false
  };
}

// ---------------------------------------------------------------------------
// Linked bubbles
//
// One Magic Wand click on linked bubbles selects all of them as one shape.
// These helpers find the narrow necks between them and return one profile
// per bubble ("lobe"), in reading order.

// Binary mask with enclosed holes filled: anything unselected that cannot
// reach the image border through unselected pixels is a hole in the bubble.
function binarizeAndFillHoles(data, width, height, threshold) {
  const size = width * height;
  const inside = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) {
    inside[index] = data[index] >= threshold ? 1 : 0;
  }

  const outside = new Uint8Array(size);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  const seed = (index) => {
    if (!inside[index] && !outside[index]) {
      outside[index] = 1;
      queue[tail] = index;
      tail += 1;
    }
  };
  for (let x = 0; x < width; x += 1) {
    seed(x);
    seed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    seed(y * width);
    seed(y * width + width - 1);
  }
  while (head < tail) {
    const index = queue[head];
    head += 1;
    const x = index % width;
    if (x > 0) seed(index - 1);
    if (x < width - 1) seed(index + 1);
    if (index >= width) seed(index - width);
    if (index < size - width) seed(index + width);
  }

  for (let index = 0; index < size; index += 1) {
    if (!inside[index] && !outside[index]) {
      inside[index] = 1;
    }
  }
  return inside;
}

// Approximate distance (in mask pixels) from each inside pixel to the nearest
// outside pixel or image edge, using a two-pass 3-4 chamfer transform.
function distanceTransform(mask, width, height, edgeIsOutside = true) {
  const size = width * height;
  const dist = new Float32Array(size);
  const big = 1e9;
  for (let index = 0; index < size; index += 1) {
    dist[index] = mask[index] ? big : 0;
  }
  const edge = edgeIsOutside ? 0 : big;
  const at = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? edge : dist[y * width + x]);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!dist[index]) continue;
      dist[index] = Math.min(
        dist[index],
        at(x - 1, y) + 3,
        at(x, y - 1) + 3,
        at(x - 1, y - 1) + 4,
        at(x + 1, y - 1) + 4
      );
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const index = y * width + x;
      if (!dist[index]) continue;
      dist[index] = Math.min(
        dist[index],
        at(x + 1, y) + 3,
        at(x, y + 1) + 3,
        at(x + 1, y + 1) + 4,
        at(x - 1, y + 1) + 4
      );
    }
  }
  for (let index = 0; index < size; index += 1) {
    dist[index] /= 3;
  }
  return dist;
}

function labelComponents(isInside, width, height) {
  const size = width * height;
  const labels = new Int32Array(size).fill(-1);
  const sizes = [];
  const queue = new Int32Array(size);
  for (let start = 0; start < size; start += 1) {
    if (labels[start] >= 0 || !isInside(start)) continue;
    const label = sizes.length;
    let head = 0;
    let tail = 0;
    labels[start] = label;
    queue[tail] = start;
    tail += 1;
    while (head < tail) {
      const index = queue[head];
      head += 1;
      const x = index % width;
      const neighbors = [
        x > 0 ? index - 1 : -1,
        x < width - 1 ? index + 1 : -1,
        index >= width ? index - width : -1,
        index < size - width ? index + width : -1
      ];
      for (const next of neighbors) {
        if (next >= 0 && labels[next] < 0 && isInside(next)) {
          labels[next] = label;
          queue[tail] = next;
          tail += 1;
        }
      }
    }
    sizes.push(tail);
  }
  return { labels, sizes };
}

// Returns an array of Uint8Array masks, one per lobe (a single entry when the
// shape has no clear neck).
function splitMaskIntoLobes(mask, width, height) {
  const size = width * height;
  let total = 0;
  for (let index = 0; index < size; index += 1) {
    total += mask[index];
  }
  if (!total) {
    return [];
  }

  const dist = distanceTransform(mask, width, height);
  let maxDist = 0;
  for (let index = 0; index < size; index += 1) {
    if (dist[index] > maxDist) maxDist = dist[index];
  }

  for (const fraction of [0.2, 0.3, 0.4, 0.5, 0.6]) {
    const radius = maxDist * fraction;
    const { labels, sizes } = labelComponents((index) => dist[index] > radius, width, height);
    if (sizes.length < 2) {
      continue;
    }

    // Keep cores that are real bubbles: each must be much thicker than the
    // neck that separated them (radius), not just a bump on the outline.
    const coreMaxDist = new Float32Array(sizes.length);
    for (let index = 0; index < size; index += 1) {
      const label = labels[index];
      if (label >= 0 && dist[index] > coreMaxDist[label]) coreMaxDist[label] = dist[index];
    }
    const keep = [];
    sizes.forEach((_, label) => {
      if (coreMaxDist[label] >= radius * 1.6 && coreMaxDist[label] >= maxDist * 0.35) {
        keep.push(label);
      }
    });
    if (keep.length < 2) {
      continue;
    }

    // Grow the kept cores back out over the full shape (geodesic BFS), so
    // every selected pixel belongs to the nearest lobe.
    const owner = new Int32Array(size).fill(-1);
    const queue = new Int32Array(size);
    let head = 0;
    let tail = 0;
    keep.forEach((label, lobeIndex) => {
      for (let index = 0; index < size; index += 1) {
        if (labels[index] === label) {
          owner[index] = lobeIndex;
          queue[tail] = index;
          tail += 1;
        }
      }
    });
    while (head < tail) {
      const index = queue[head];
      head += 1;
      const x = index % width;
      const neighbors = [
        x > 0 ? index - 1 : -1,
        x < width - 1 ? index + 1 : -1,
        index >= width ? index - width : -1,
        index < size - width ? index + width : -1
      ];
      for (const next of neighbors) {
        if (next >= 0 && owner[next] < 0 && mask[next]) {
          owner[next] = owner[index];
          queue[tail] = next;
          tail += 1;
        }
      }
    }

    const lobes = keep.map(() => new Uint8Array(size));
    const areas = keep.map(() => 0);
    for (let index = 0; index < size; index += 1) {
      if (owner[index] >= 0) {
        lobes[owner[index]][index] = 1;
        areas[owner[index]] += 1;
      }
    }
    const kept = lobes.filter((_, lobeIndex) => areas[lobeIndex] >= total * 0.12);
    if (kept.length >= 2) {
      return kept;
    }
  }

  return splitOverlappingRecursively(mask, width, height, total, 0);
}

// Three or more bubbles drawn together: after a cut, each piece may still
// hold two bubbles, so pieces are checked again (up to four pieces).
function splitOverlappingRecursively(mask, width, height, total, depth) {
  const pieces = depth < 2 ? splitOverlappingBubbles(mask, width, height, total, depth > 0) : null;
  if (!pieces) {
    return [mask];
  }
  const result = [];
  pieces.forEach((piece) => {
    let pieceTotal = 0;
    for (let index = 0; index < piece.length; index += 1) pieceTotal += piece[index] ? 1 : 0;
    result.push(...splitOverlappingRecursively(piece, width, height, pieceTotal, depth + 1));
  });
  return result;
}

// Two bubbles drawn overlapping (no thin neck) still leave two deep inward
// corners where their outlines meet. Find the deficiency regions between the
// shape and its convex hull, take the deepest point of each, and try cutting
// between pairs of them. A cut is accepted when it is short compared with the
// two pieces it makes and both pieces are substantial. Tails, wide ovals and
// burst bubbles fail one of those tests.
// The mask with every part narrower than 2 * radius shaved off (a
// morphological opening): thin tails and spikes disappear, bubble bodies
// keep their shape and their inward corners.
function removeThinParts(mask, width, height, radius) {
  const size = width * height;
  const inner = distanceTransform(mask, width, height, false);
  const core = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) {
    // Distance 0 means "not core", so the complement transform below
    // measures distance to the nearest core pixel.
    core[index] = inner[index] > radius ? 0 : 1;
  }
  const toCore = distanceTransform(core, width, height, false);
  const opened = new Uint8Array(size);
  let count = 0;
  for (let index = 0; index < size; index += 1) {
    if (mask[index] && toCore[index] <= radius + 0.5) {
      opened[index] = 1;
      count += 1;
    }
  }
  return { opened, count };
}

// cornersOnly: for a piece that has already been cut, only cut between two
// sharp inward kinks. A seam between two bubbles has a corner at each end;
// a jag in a rough outline has one, and the hull method would cut from it
// straight across a single bubble.
function splitOverlappingBubbles(mask, width, height, total, cornersOnly = false) {
  // Find the seam corners on the mask without its tails: a long tail sticks
  // out past the bubbles, and the notch at its base would look like another
  // seam corner. The cut itself is made on the real mask, so the tail stays
  // with its bubble.
  const shaved = removeThinParts(mask, width, height, Math.max(2, Math.sqrt(total) * 0.035));
  const shape = shaved.count >= total * 0.7 ? shaved.opened : mask;
  return (!cornersOnly && splitAtHullDefects(mask, shape, width, height, total)) ||
    splitAtSharpCorners(mask, shape, width, height, total);
}

// Walks the outline and returns the sharp inward kinks. Bubble outlines only
// bend outward, so a sharp inward kink is where two bubbles' outlines cross
// (tails are shaved off before this). A kink must also dip well inward:
// the wobbles of a rough, hand-drawn outline turn sharply at low resolution
// but barely dip. Unlike hull depth, this also finds a
// seam corner that sits in the same hollow as another one, as when three
// bubbles stand in a row.
function findSharpInwardCorners(shape, width, height, scale) {
  const { labels, sizes } = labelComponents((index) => shape[index] === 1, width, height);
  if (!sizes.length) return [];
  let largest = 0;
  sizes.forEach((count, label) => { if (count > sizes[largest]) largest = label; });
  const inside = (x, y) => x >= 0 && y >= 0 && x < width && y < height && labels[y * width + x] === largest;

  let start = -1;
  for (let index = 0; index < width * height; index += 1) {
    if (labels[index] === largest) { start = index; break; }
  }
  if (start < 0) return [];
  // Moore-neighbour tracing, clockwise on screen.
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const contour = [];
  let x = start % width;
  let y = Math.floor(start / width);
  let dir = 0;
  const limit = width * height * 4;
  for (let steps = 0; steps < limit; steps += 1) {
    contour.push([x, y]);
    let moved = false;
    for (let turn = 0; turn < 8; turn += 1) {
      const next = (dir + 6 + turn) % 8;
      const nx = x + dirs[next][0];
      const ny = y + dirs[next][1];
      if (inside(nx, ny)) {
        x = nx; y = ny; dir = next; moved = true;
        break;
      }
    }
    if (!moved || (x === start % width && y === Math.floor(start / width) && contour.length > 2)) break;
  }
  const count = contour.length;
  const span = Math.max(3, Math.round(scale * 0.05));
  if (count < span * 4) return [];

  let signedArea = 0;
  for (let i = 0; i < count; i += 1) {
    const [ax, ay] = contour[i];
    const [bx, by] = contour[(i + 1) % count];
    signedArea += ax * by - bx * ay;
  }
  const orientation = Math.sign(signedArea) || 1;
  const inwardTurn = contour.map((point, i) => {
    const [ax, ay] = contour[(i - span + count) % count];
    const [bx, by] = contour[(i + span) % count];
    const v1x = point[0] - ax;
    const v1y = point[1] - ay;
    const v2x = bx - point[0];
    const v2y = by - point[1];
    const cross = v1x * v2y - v1y * v2x;
    const dot = v1x * v2x + v1y * v2y;
    return -orientation * Math.atan2(cross, dot);
  });

  const corners = [];
  for (let i = 0; i < count; i += 1) {
    const turn = inwardTurn[i];
    if (turn < 0.75) continue;
    let isPeak = true;
    for (let offset = 1; offset <= span && isPeak; offset += 1) {
      if (inwardTurn[(i + offset) % count] > turn || inwardTurn[(i - offset + count) % count] >= turn) isPeak = false;
    }
    if (!isPeak) continue;
    // How far the kink dips inward below the chord across it: real seams
    // dip a lot, wobbles in a rough hand-drawn outline barely at all.
    const [ax, ay] = contour[(i - span * 2 + count * 2) % count];
    const [bx, by] = contour[(i + span * 2) % count];
    const chord = Math.hypot(bx - ax, by - ay) || 1;
    const notch = orientation * ((bx - ax) * (contour[i][1] - ay) - (by - ay) * (contour[i][0] - ax)) / chord;
    if (notch < scale * 0.025) continue;
    corners.push({ x: contour[i][0], y: contour[i][1], turn, notch });
  }
  return corners;
}

// Cuts between two sharp inward kinks when both pieces are rounded, solid
// bubbles. Clouds and bursts have many kinks and are left whole.
function splitAtSharpCorners(mask, shape, width, height, total) {
  const corners = findSharpInwardCorners(shape, width, height, Math.sqrt(total));
  if (corners.length < 2 || corners.length > 6) {
    return null;
  }
  let best = null;
  for (let i = 0; i < corners.length; i += 1) {
    for (let j = i + 1; j < corners.length; j += 1) {
      const a = corners[i];
      const b = corners[j];
      const cutLength = Math.hypot(b.x - a.x, b.y - a.y);
      if (cutLength < 2 || (best && cutLength >= best.cutLength)) continue;
      const samples = Math.ceil(cutLength);
      let insideSamples = 0;
      for (let step = 0; step <= samples; step += 1) {
        const t = step / samples;
        if (mask[Math.round(a.y + (b.y - a.y) * t) * width + Math.round(a.x + (b.x - a.x) * t)]) insideSamples += 1;
      }
      if (insideSamples < (samples + 1) * 0.9) continue;
      const pieces = cutMaskAlongSegment(mask, width, height, a, b);
      if (!pieces) continue;
      const smaller = Math.min(pieces.areas[0], pieces.areas[1]);
      if (smaller < total * 0.15 || cutLength > Math.sqrt(smaller) * 2) continue;
      const rounded = pieces.masks.every((piece, index) =>
        pieceFullness(piece, pieces.areas[index], width, height, a, b) >= 0.8);
      if (!rounded) continue;
      best = { cutLength, pieces };
    }
  }
  return best ? best.pieces.masks : null;
}

function splitAtHullDefects(mask, shape, width, height, total) {
  const size = width * height;
  const boundary = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!shape[index]) continue;
      if (
        x === 0 || y === 0 || x === width - 1 || y === height - 1 ||
        !shape[index - 1] || !shape[index + 1] || !shape[index - width] || !shape[index + width]
      ) {
        boundary.push([x, y]);
      }
    }
  }
  if (boundary.length < 8) {
    return null;
  }

  const hull = convexHull(boundary);
  if (hull.length < 3) {
    return null;
  }

  // Deficiency: inside the hull but not selected.
  const insideHull = (x, y) => {
    for (let i = 0; i < hull.length; i += 1) {
      const [ax, ay] = hull[i];
      const [bx, by] = hull[(i + 1) % hull.length];
      if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < -0.5) {
        return false;
      }
    }
    return true;
  };
  const deficiency = new Uint8Array(size);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!shape[index] && insideHull(x + 0.5, y + 0.5)) deficiency[index] = 1;
    }
  }
  const { labels, sizes } = labelComponents((index) => deficiency[index] === 1, width, height);
  if (sizes.length < 2) {
    return null;
  }

  const hullDistance = (x, y) => {
    let best = Infinity;
    for (let i = 0; i < hull.length; i += 1) {
      const [ax, ay] = hull[i];
      const [bx, by] = hull[(i + 1) % hull.length];
      const dx = bx - ax;
      const dy = by - ay;
      const lengthSquared = dx * dx + dy * dy || 1;
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / lengthSquared, 0, 1);
      best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
    }
    return best;
  };

  // Deepest boundary pixel next to each deficiency region.
  const scale = Math.sqrt(total);
  const minDepth = scale * 0.06;
  const defects = new Map();
  boundary.forEach(([x, y]) => {
    const neighbors = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
    for (const [nx, ny] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const label = labels[ny * width + nx];
      if (label < 0) continue;
      const depth = hullDistance(x + 0.5, y + 0.5);
      const current = defects.get(label);
      if (!current || depth > current.depth) {
        defects.set(label, { x, y, depth });
      }
    }
  });
  const deep = [...defects.values()]
    .filter((defect) => defect.depth >= minDepth)
    .sort((a, b) => b.depth - a.depth)
    .slice(0, 8);
  if (deep.length < 2) {
    return null;
  }

  // Two overlapping bubbles leave two deep inward corners that stand out;
  // bursts and spiky shout bubbles leave many of similar depth. When the two
  // deepest corners stand out (any others, such as a small tail notch, are
  // less than half as deep), a much longer cut between them is allowed if
  // the smaller piece is rounded like a bubble rather than tapering like a
  // tail (see pieceFullness): bubbles that sit side by side, or overlap
  // broadly, have a long seam between those corners.
  const dominantPair = deep.length === 2 || deep[2].depth < deep[1].depth * 0.5;

  let best = null;
  for (let i = 0; i < deep.length; i += 1) {
    for (let j = i + 1; j < deep.length; j += 1) {
      const a = deep[i];
      const b = deep[j];
      const cutLength = Math.hypot(b.x - a.x, b.y - a.y);
      if (cutLength < 2) continue;

      // The cut must run through the bubble, not across empty space.
      const samples = Math.ceil(cutLength);
      let insideSamples = 0;
      for (let step = 0; step <= samples; step += 1) {
        const t = step / samples;
        const sx = Math.round(a.x + (b.x - a.x) * t);
        const sy = Math.round(a.y + (b.y - a.y) * t);
        if (mask[sy * width + sx]) insideSamples += 1;
      }
      if (insideSamples < (samples + 1) * 0.9) continue;

      const pieces = cutMaskAlongSegment(mask, width, height, a, b);
      if (!pieces) continue;
      const smaller = Math.min(pieces.areas[0], pieces.areas[1]);
      if (smaller < total * 0.15) continue;
      const smallerMask = pieces.areas[0] <= pieces.areas[1] ? pieces.masks[0] : pieces.masks[1];
      const roundedPiece = dominantPair && i === 0 && j === 1 && pieceFullness(smallerMask, smaller, width, height, a, b) >= 0.8;
      const maxCutRatio = roundedPiece ? 2 : 1;
      if (cutLength > Math.sqrt(smaller) * maxCutRatio) continue;
      if (!best || cutLength < best.cutLength) {
        best = { cutLength, pieces };
      }
    }
  }

  return best ? best.pieces.masks : null;
}

function convexHull(points) {
  const sorted = points
    .map(([x, y]) => [x + 0.5, y + 0.5])
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const point = sorted[index];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
    upper.push(point);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

// Removes a thin strip along segment a-b, labels what is left, and, if
// exactly two big pieces remain, gives the strip pixels back to the nearest
// piece. Returns { masks, areas } or null.
// How fully a piece fills the box spanned by the cut (a-b) and the piece's
// reach away from the cut: area / (cut length x reach). A tail tapers to a
// point (about 0.5, like a triangle); a bubble is rounded (about 1 or more).
function pieceFullness(pieceMask, pieceArea, width, height, a, b) {
  const cutLength = Math.hypot(b.x - a.x, b.y - a.y);
  if (cutLength < 1 || pieceArea <= 0) {
    return 0;
  }
  const normalX = -(b.y - a.y) / cutLength;
  const normalY = (b.x - a.x) / cutLength;
  let reach = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pieceMask[y * width + x]) {
        const distance = Math.abs((x - a.x) * normalX + (y - a.y) * normalY);
        if (distance > reach) reach = distance;
      }
    }
  }
  return reach > 0 ? pieceArea / (cutLength * reach) : 0;
}

function cutMaskAlongSegment(mask, width, height, a, b) {
  const size = width * height;
  const cut = Uint8Array.from(mask);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  // Extend slightly past both ends so the strip reaches the outline.
  const extend = 3;
  const steps = Math.ceil((length + extend * 2) * 2);
  for (let step = 0; step <= steps; step += 1) {
    const t = -extend / length + (step / steps) * (1 + (extend * 2) / length);
    const cx = a.x + dx * t;
    const cy = a.y + dy * t;
    for (let oy = -1; oy <= 1; oy += 1) {
      for (let ox = -1; ox <= 1; ox += 1) {
        const x = Math.round(cx) + ox;
        const y = Math.round(cy) + oy;
        if (x >= 0 && y >= 0 && x < width && y < height) cut[y * width + x] = 0;
      }
    }
  }

  const { labels, sizes } = labelComponents((index) => cut[index] === 1, width, height);
  const big = sizes
    .map((count, label) => ({ count, label }))
    .filter((entry) => entry.count >= size * 0.0005)
    .sort((left, right) => right.count - left.count);
  if (big.length !== 2) {
    return null;
  }

  const owner = new Int32Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  for (let index = 0; index < size; index += 1) {
    const label = labels[index];
    if (label === big[0].label || label === big[1].label) {
      owner[index] = label === big[0].label ? 0 : 1;
      queue[tail] = index;
      tail += 1;
    }
  }
  while (head < tail) {
    const index = queue[head];
    head += 1;
    const x = index % width;
    const neighbors = [
      x > 0 ? index - 1 : -1,
      x < width - 1 ? index + 1 : -1,
      index >= width ? index - width : -1,
      index < size - width ? index + width : -1
    ];
    for (const next of neighbors) {
      if (next >= 0 && owner[next] < 0 && mask[next]) {
        owner[next] = owner[index];
        queue[tail] = next;
        tail += 1;
      }
    }
  }

  const masks = [new Uint8Array(size), new Uint8Array(size)];
  const areas = [0, 0];
  for (let index = 0; index < size; index += 1) {
    if (owner[index] >= 0) {
      masks[owner[index]][index] = 1;
      areas[owner[index]] += 1;
    }
  }
  return { masks, areas };
}

function getLobeBox(mask, width, height) {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x]) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  return { left, top, right: right + 1, bottom: bottom + 1 };
}

// Manga reading order: top to bottom, and right to left for bubbles that sit
// side by side.
function compareReadingOrder(a, b) {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  const smallerHeight = Math.min(a.height, b.height);
  if (overlap > smallerHeight * 0.5) {
    return (b.left + b.width / 2) - (a.left + a.width / 2);
  }
  return (a.top + a.height / 2) - (b.top + b.height / 2);
}

// Builds one profile per bubble in the selection. Each profile carries
// `bounds` (document pixels) for its lobe. Profiles are in reading order.
function buildMaskProfiles(data, width, height, sourceBounds, threshold = 128) {
  const mask = binarizeAndFillHoles(data, width, height, threshold);
  const scaleX = sourceBounds.width / Math.max(1, width);
  const scaleY = sourceBounds.height / Math.max(1, height);

  const profiles = splitMaskIntoLobes(mask, width, height).map((lobe) => {
    const lobeData = new Uint8Array(lobe.length);
    for (let index = 0; index < lobe.length; index += 1) {
      lobeData[index] = lobe[index] ? 255 : 0;
    }
    const box = getLobeBox(lobe, width, height);
    const profile = buildMaskProfile(lobeData, width, height, sourceBounds, 128);
    profile.bounds = {
      left: sourceBounds.left + box.left * scaleX,
      top: sourceBounds.top + box.top * scaleY,
      right: sourceBounds.left + box.right * scaleX,
      bottom: sourceBounds.top + box.bottom * scaleY,
      width: (box.right - box.left) * scaleX,
      height: (box.bottom - box.top) * scaleY
    };
    return profile;
  });

  return profiles.sort((a, b) => compareReadingOrder(a.bounds, b.bounds));
}

module.exports = {
  DEFAULT_METRICS,
  buildEllipseProfile,
  buildMaskProfile,
  buildMaskProfiles,
  breakIntoLines,
  measureTextUnits,
  querySpan,
  solveBubbleLayout,
  tokenizeWords
};
