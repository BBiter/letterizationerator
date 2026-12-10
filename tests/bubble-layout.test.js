"use strict";

// Run with: node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildEllipseProfile,
  buildMaskProfile,
  breakIntoLines,
  measureTextUnits,
  querySpan,
  solveBubbleLayout,
  tokenizeWords
} = require("../bubble-layout");

const METRICS = { pxPerSize: 1, charWidthEm: 0.6, inkHeightEm: 0.74 };

function lineWidthPx(line, size, metrics = METRICS) {
  return measureTextUnits(line) * size * metrics.pxPerSize * metrics.charWidthEm;
}

function assertLayoutInsideProfile(layout, profile, metrics = METRICS) {
  const px = layout.size * metrics.pxPerSize;
  const inkHeight = px * metrics.inkHeightEm;
  const blockTop = layout.centerY - layout.blockHeight / 2;
  layout.lines.forEach((line, index) => {
    const top = blockTop + index * layout.lineStep;
    const span = querySpan(profile, top, top + inkHeight);
    assert.ok(span, `line ${index} "${line}" is outside the bubble`);
    const half = lineWidthPx(line, layout.size, metrics) / 2;
    assert.ok(layout.centerX - half >= span.left - 0.5, `line "${line}" crosses the left edge`);
    assert.ok(layout.centerX + half <= span.right + 0.5, `line "${line}" crosses the right edge`);
  });
}

function makeEllipseMask(width, height, withTail) {
  const data = new Uint8Array(width * height);
  const cx = width / 2;
  const radiusX = width / 2 - 1;
  const bodyHeight = withTail ? height * 0.7 : height;
  const cy = bodyHeight / 2;
  const radiusY = bodyHeight / 2 - 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = (x - cx) / radiusX;
      const dy = (y - cy) / radiusY;
      let inside = dx * dx + dy * dy <= 1;
      if (withTail && y >= bodyHeight - 4) {
        const tailHalf = Math.max(0, 6 - (y - bodyHeight) / 6);
        inside = inside || Math.abs(x - cx * 1.2) < tailHalf;
      }
      if (inside) {
        data[y * width + x] = 255;
      }
    }
  }
  return data;
}

test("tokenizeWords glues stray punctuation to the previous word", () => {
  assert.deepEqual(tokenizeWords("Wait ... what ?"), ["Wait...", "what?"]);
  assert.deepEqual(tokenizeWords("  hello\r\nthere  "), ["hello", "there"]);
});

test("breakIntoLines respects every line's limit", () => {
  const words = ["aaa", "bbb", "ccc", "ddd"];
  const widths = [30, 30, 30, 30];
  const result = breakIntoLines(words, widths, 10, [40, 80, 40]);
  assert.ok(result);
  assert.deepEqual(result.lines, ["aaa", "bbb ccc", "ddd"]);
  assert.equal(breakIntoLines(words, widths, 10, [20, 20, 20, 20]), null);
});

test("multi-line text forms a wide middle and narrower ends", () => {
  const profile = buildEllipseProfile({ left: 0, top: 0, width: 300, height: 300 });
  const layout = solveBubbleLayout(
    "I told you already, we are not going back to that place tonight.",
    profile,
    { minSize: 10, maxSize: 60, metrics: METRICS, minMarginPx: 8 }
  );
  assert.ok(layout.fits);
  assert.ok(layout.lines.length >= 3);
  const widths = layout.lines.map((line) => lineWidthPx(line, layout.size));
  const middle = Math.max(...widths.slice(1, -1));
  assert.ok(middle >= widths[0], "middle line should be at least as wide as the first");
  assert.ok(middle >= widths[widths.length - 1], "middle line should be at least as wide as the last");
  assertLayoutInsideProfile(layout, profile);
});

test("short text is centered and not pushed toward an edge", () => {
  const bounds = { left: 40, top: 100, width: 200, height: 160 };
  const profile = buildEllipseProfile(bounds);
  const layout = solveBubbleLayout("HI!", profile, { minSize: 10, maxSize: 40, metrics: METRICS });
  assert.equal(layout.lines.length, 1);
  assert.ok(Math.abs(layout.centerX - 140) < 1);
  assert.ok(Math.abs(layout.centerY - 180) < 2);
  assert.equal(layout.size, 40, "short text should reach the max size in a roomy bubble");
});

test("multi-line text stays vertically centered in plain bubbles of any shape", () => {
  const cases = [
    ["There!", { left: 600, top: 650, width: 120, height: 150 }],
    ["In that case...", { left: 615, top: 560, width: 150, height: 110 }],
    ["Ahaha~ it's no big deal.", { left: 285, top: 10, width: 80, height: 170 }],
    ["N-no, I don't look at you that way...", { left: 660, top: 300, width: 110, height: 220 }],
    ["Every guy out there's dying to get his hands on these~", { left: 0, top: 0, width: 140, height: 240 }]
  ];
  cases.forEach(([text, bounds]) => {
    const layout = solveBubbleLayout(text, buildEllipseProfile(bounds), {
      minSize: 4, maxSize: 60, metrics: METRICS, minMarginPx: 6
    });
    const bubbleCenterY = bounds.top + bounds.height / 2;
    const bubbleCenterX = bounds.left + bounds.width / 2;
    assert.ok(layout.fits, text);
    // A tight fit may nudge the block a little to fit a wide line; never more
    // than a quarter line.
    assert.ok(Math.abs(layout.centerY - bubbleCenterY) <= layout.lineStep * 0.25, `${text}: centerY ${layout.centerY} vs ${bubbleCenterY}`);
    assert.ok(Math.abs(layout.centerX - bubbleCenterX) <= 1, `${text}: centerX ${layout.centerX} vs ${bubbleCenterX}`);
  });
});

test("bigger bubbles get bigger text", () => {
  const text = "You were dirty talking with a friend?";
  const small = solveBubbleLayout(text, buildEllipseProfile({ left: 0, top: 0, width: 180, height: 200 }), {
    minSize: 8, maxSize: 120, metrics: METRICS
  });
  const large = solveBubbleLayout(text, buildEllipseProfile({ left: 0, top: 0, width: 360, height: 400 }), {
    minSize: 8, maxSize: 120, metrics: METRICS
  });
  assert.ok(large.size > small.size * 1.6);
});

test("layout does not depend on document units once calibrated", () => {
  const text = "You were dirty talking with a friend?";
  const profile = buildEllipseProfile({ left: 0, top: 0, width: 260, height: 300 });
  const pixelLayout = solveBubbleLayout(text, profile, { minSize: 4, maxSize: 80, metrics: METRICS });
  const pointMetrics = { ...METRICS, pxPerSize: 2 };
  const pointLayout = solveBubbleLayout(text, profile, { minSize: 2, maxSize: 40, metrics: pointMetrics });
  assert.deepEqual(pointLayout.lines, pixelLayout.lines);
  assert.ok(Math.abs(pointLayout.size * 2 - pixelLayout.size) <= 1);
});

test("a selection mask with a tail keeps text in the bubble body", () => {
  const maskWidth = 120;
  const maskHeight = 170;
  const data = makeEllipseMask(maskWidth, maskHeight, true);
  const profile = buildMaskProfile(data, maskWidth, maskHeight, {
    left: 0, top: 0, width: maskWidth * 2, height: maskHeight * 2
  });
  const layout = solveBubbleLayout("Over here, look at this!", profile, {
    minSize: 8, maxSize: 80, metrics: METRICS, minMarginPx: 6
  });
  assert.ok(layout.fits);
  const bodyCenterY = maskHeight * 2 * 0.7 / 2;
  assert.ok(Math.abs(layout.centerY - bodyCenterY) < layout.lineStep, "text should sit in the body, not drift into the tail");
  assertLayoutInsideProfile(layout, profile);
});

test("specks and stray lines inside a Magic Wand selection do not shrink the text", () => {
  const maskWidth = 120;
  const maskHeight = 160;
  const clean = makeEllipseMask(maskWidth, maskHeight, false);
  const holey = Uint8Array.from(clean);
  // Scattered specks across the interior.
  for (let y = 20; y < maskHeight - 20; y += 7) {
    for (let x = 25; x < maskWidth - 25; x += 11) {
      holey[y * maskWidth + x] = 0;
      holey[y * maskWidth + x + 1] = 0;
    }
  }
  // A full-width unselected line through the middle row.
  for (let x = 0; x < maskWidth; x += 1) {
    holey[80 * maskWidth + x] = 0;
  }
  const sourceBounds = { left: 0, top: 0, width: maskWidth * 2, height: maskHeight * 2 };
  const text = "Ahaha- it's no big deal";
  const options = { minSize: 8, maxSize: 80, metrics: METRICS, minMarginPx: 6 };
  const cleanLayout = solveBubbleLayout(text, buildMaskProfile(clean, maskWidth, maskHeight, sourceBounds), options);
  const holeyLayout = solveBubbleLayout(text, buildMaskProfile(holey, maskWidth, maskHeight, sourceBounds), options);
  assert.ok(holeyLayout.fits);
  assert.ok(holeyLayout.size >= cleanLayout.size * 0.9, `holey ${holeyLayout.size} vs clean ${cleanLayout.size}`);
  assert.ok(holeyLayout.lines.length >= 2);
  assert.ok(Math.abs(holeyLayout.centerY - cleanLayout.centerY) < holeyLayout.lineStep);
});

test("text that cannot fit returns a min-size fallback flagged as not fitting", () => {
  const profile = buildEllipseProfile({ left: 0, top: 0, width: 40, height: 40 });
  const layout = solveBubbleLayout("This is far too much text for a tiny bubble to ever hold.", profile, {
    minSize: 12, maxSize: 30, metrics: METRICS
  });
  assert.equal(layout.fits, false);
  assert.equal(layout.size, 12);
  assert.ok(layout.lines.length >= 2);
});

test("solver stays fast on long dialogue", () => {
  const profile = buildEllipseProfile({ left: 0, top: 0, width: 600, height: 500 });
  const text = "This is a much longer piece of dialogue that keeps going on and on, the way some characters do when they really need to explain the whole plan in one breath.";
  const started = Date.now();
  const layout = solveBubbleLayout(text, profile, { minSize: 8, maxSize: 120, metrics: METRICS });
  assert.ok(layout.fits);
  assert.ok(Date.now() - started < 1000);
});

// --- Linked bubbles -------------------------------------------------------

const { buildMaskProfiles } = require("../bubble-layout");

function paintEllipse(data, width, cx, cy, rx, ry) {
  const height = data.length / width;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) data[y * width + x] = 255;
    }
  }
}

function paintNeck(data, width, x0, y0, x1, y1, half) {
  const steps = 200;
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    const cx = x0 + (x1 - x0) * t;
    const cy = y0 + (y1 - y0) * t;
    for (let y = Math.floor(cy - half); y <= Math.ceil(cy + half); y += 1) {
      for (let x = Math.floor(cx - half); x <= Math.ceil(cx + half); x += 1) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= half * half) data[y * width + x] = 255;
      }
    }
  }
}

const SOURCE = (width, height) => ({ left: 0, top: 0, width, height });

test("linked bubbles joined diagonally split into two, top bubble first", () => {
  const width = 200;
  const height = 240;
  const data = new Uint8Array(width * height);
  paintEllipse(data, width, 130, 55, 55, 42); // "In that case..." (top right)
  paintEllipse(data, width, 70, 170, 50, 60); // "There!" (bottom left)
  paintNeck(data, width, 110, 90, 85, 120, 7);
  const profiles = buildMaskProfiles(data, width, height, SOURCE(width, height));
  assert.equal(profiles.length, 2);
  assert.ok(profiles[0].bounds.top < profiles[1].bounds.top, "top bubble comes first");
  assert.ok(Math.abs(profiles[0].bodyCenterY - 55) < 8);
  assert.ok(Math.abs(profiles[1].bodyCenterY - 170) < 10);

  const first = solveBubbleLayout("In that case...", profiles[0], { minSize: 4, maxSize: 60, metrics: METRICS });
  const second = solveBubbleLayout("There!", profiles[1], { minSize: 4, maxSize: 60, metrics: METRICS });
  assert.ok(first.fits && second.fits);
  assert.ok(Math.abs(first.centerX - 130) < 6 && Math.abs(first.centerY - 55) < 8);
  assert.ok(Math.abs(second.centerX - 70) < 6 && Math.abs(second.centerY - 170) < 10);
});

test("side-by-side linked bubbles read right to left", () => {
  const width = 260;
  const height = 120;
  const data = new Uint8Array(width * height);
  paintEllipse(data, width, 60, 60, 55, 50);
  paintEllipse(data, width, 200, 60, 55, 50);
  paintNeck(data, width, 110, 60, 150, 60, 6);
  const profiles = buildMaskProfiles(data, width, height, SOURCE(width, height));
  assert.equal(profiles.length, 2);
  assert.ok(profiles[0].bounds.left > profiles[1].bounds.left, "right bubble comes first");
});

test("single bubbles are never split: oval, wide oval, tail, specks", () => {
  const shapes = [];
  const oval = new Uint8Array(160 * 120);
  paintEllipse(oval, 160, 80, 60, 75, 55);
  shapes.push([oval, 160, 120]);
  const wide = new Uint8Array(300 * 100);
  paintEllipse(wide, 300, 150, 50, 145, 45);
  shapes.push([wide, 300, 100]);
  shapes.push([makeEllipseMask(120, 170, true), 120, 170]);
  const specks = new Uint8Array(160 * 120);
  paintEllipse(specks, 160, 80, 60, 75, 55);
  for (let y = 20; y < 100; y += 6) for (let x = 20; x < 140; x += 9) specks[y * 160 + x] = 0;
  shapes.push([specks, 160, 120]);
  shapes.forEach(([data, width, height], index) => {
    const profiles = buildMaskProfiles(data, width, height, SOURCE(width, height));
    assert.equal(profiles.length, 1, `shape ${index} should stay one bubble`);
  });
});

// --- Overlapping bubbles (no thin neck) -----------------------------------

function rasterize(width, height, inside) {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (inside(x + 0.5, y + 0.5)) data[y * width + x] = 255;
    }
  }
  return data;
}
const ellipseAt = (cx, cy, rx, ry) => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const roundedBox = (x0, y0, x1, y1, r) => (x, y) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const anyOf = (...shapes) => (x, y) => shapes.some((shape) => shape(x, y));
const triangle = (ax, ay, bx, by, cx, cy) => (x, y) => {
  const side = (px, py, qx, qy) => (qx - px) * (y - py) - (qy - py) * (x - px);
  const d1 = side(ax, ay, bx, by);
  const d2 = side(bx, by, cx, cy);
  const d3 = side(cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
const radial = (cx, cy, radiusAt) => (x, y) => Math.hypot(x - cx, y - cy) <= radiusAt(Math.atan2(y - cy, x - cx));

test("overlapping rounded boxes split into the two drawn boxes", () => {
  const size = 240;
  const data = rasterize(size, size, anyOf(roundedBox(110, 10, 200, 140, 18), roundedBox(40, 100, 130, 230, 18)));
  const profiles = buildMaskProfiles(data, size, size, SOURCE(size, size));
  assert.equal(profiles.length, 2);
  const [top, bottom] = profiles;
  assert.ok(Math.abs(top.bounds.left - 110) < 4 && Math.abs(top.bounds.top - 10) < 4, "top-right box first");
  assert.ok(Math.abs(bottom.bounds.left - 40) < 4 && Math.abs(bottom.bounds.bottom - 230) < 4);
  assert.ok(Math.abs(top.bodyCenterX - 155) < 10 && Math.abs(bottom.bodyCenterX - 85) < 10);
});

test("bursts, clouds, kidney ovals and big or wide tails stay one bubble", () => {
  const size = 240;
  const shapes = {
    burst: radial(120, 120, (a) => 70 + 45 * Math.abs(Math.cos(4 * a)) ** 4),
    spikes: radial(120, 120, (a) => 85 + 30 * Math.max(0, Math.cos(6 * a)) ** 3),
    cloud: radial(120, 120, (a) => 95 + 10 * Math.abs(Math.sin(5 * a))),
    kidney: (x, y) => ellipseAt(120, 120, 110, 80)(x, y) && !ellipseAt(120, 250, 60, 80)(x, y),
    roundedBox: roundedBox(20, 40, 220, 200, 30),
    wideTail: anyOf(ellipseAt(120, 90, 100, 70), triangle(60, 140, 180, 140, 120, 236)),
    hugeTail: anyOf(ellipseAt(120, 80, 100, 70), triangle(45, 120, 195, 120, 120, 238))
  };
  Object.entries(shapes).forEach(([name, inside]) => {
    const profiles = buildMaskProfiles(rasterize(size, size, inside), size, size, SOURCE(size, size));
    assert.equal(profiles.length, 1, `${name} should stay one bubble`);
  });
});

// --- Hyphenation ----------------------------------------------------------

const { createHyphenator } = require("../hyphenate");
const hyphenator = createHyphenator();

function showBreaks(word) {
  let text = "";
  let from = 0;
  hyphenator(word).forEach((position) => {
    text += `${word.slice(from, position)}-`;
    from = position;
  });
  return text + word.slice(from);
}

test("hyphenation points follow the TeX patterns with 3+ letters each side", () => {
  assert.equal(showBreaks("interested"), "inter-ested", "no 2-letter piece like in-");
  assert.equal(showBreaks("impossible"), "impos-si-ble");
  assert.equal(showBreaks("INTERESTING"), "INTER-EST-ING");
  assert.equal(showBreaks("table"), "table", "too short to break");
  assert.equal(showBreaks("project"), "project", "exception list says no break");
  assert.deepEqual(hyphenator("y'know"), [], "non-letters are never broken");
});

test("a long word in a tall narrow bubble is hyphenated to fill it", () => {
  const profile = buildEllipseProfile({ left: 50, top: 30, width: 195, height: 360 }, { exponent: 3 });
  const text = "Iori's only interested in mine, y'know!";
  const options = { minSize: 8, maxSize: 90, metrics: METRICS, minMarginPx: 9 };
  const plain = solveBubbleLayout(text, profile, options);
  const hyphenated = solveBubbleLayout(text, profile, { ...options, hyphenate: hyphenator });
  assert.ok(hyphenated.size >= plain.size * 1.12, `${hyphenated.size} vs ${plain.size}`);
  assert.ok(hyphenated.blockHeight > plain.blockHeight * 1.5, "fills the bubble vertically");
  assert.ok(hyphenated.lines.some((line) => /^INTER-$/i.test(line)), hyphenated.lines.join(" / "));
  assertLayoutInsideProfile(hyphenated, profile);
});

test("hyphenation is not used when it does not clearly help", () => {
  const cases = [
    ["I mean, you're one lucky guy, Iori-kun!", { left: 0, top: 0, width: 130, height: 130 }],
    ["You were dirty talking with a friend?", { left: 0, top: 0, width: 260, height: 300 }],
    ["I told you already, we are NOT going back to that place tonight no matter what he says.", { left: 0, top: 0, width: 420, height: 300 }]
  ];
  cases.forEach(([text, bounds]) => {
    const layout = solveBubbleLayout(text, buildEllipseProfile(bounds), {
      minSize: 6, maxSize: 90, metrics: METRICS, minMarginPx: 6, hyphenate: hyphenator
    });
    assert.equal(layout.hyphenCount, 0, layout.lines.join(" / "));
  });
});

test("stutters and names with short parts are never split", () => {
  const narrow = buildEllipseProfile({ left: 0, top: 0, width: 70, height: 260 });
  const options = { minSize: 4, maxSize: 90, metrics: METRICS, hyphenate: hyphenator };
  const stutter = solveBubbleLayout("S-s-seriously? I-I'm s-sorry!", narrow, options);
  // A stutter prefix never ends a line on its own (no "S-" or "I-" line ends).
  assert.ok(!stutter.lines.some((line) => /(^|[\s-])[A-Za-z]-$/.test(line)), stutter.lines.join(" / "));
  assert.ok(stutter.lines.join(" ").replace(/-\s/g, "-").includes("I-I'm"), stutter.lines.join(" / "));
});

test("the last word is split only when that buys a clearly bigger size", () => {
  const options = { minSize: 4, maxSize: 90, metrics: METRICS, hyphenate: hyphenator };
  const roomy = solveBubbleLayout("Absolutely unbelievable", buildEllipseProfile({ left: 0, top: 0, width: 200, height: 160 }), options);
  assert.ok(roomy.lines.includes("unbelievable"), roomy.lines.join(" / "));

  const narrow = buildEllipseProfile({ left: 0, top: 0, width: 70, height: 260 });
  const split = solveBubbleLayout("Absolutely unbelievable", narrow, options);
  const whole = solveBubbleLayout("Absolutely unbelievable", narrow, { ...options, hyphenate: null });
  if (!split.lines.includes("unbelievable")) {
    assert.ok(split.size > whole.size, `split at ${split.size} vs whole at ${whole.size}`);
  }
  assertLayoutInsideProfile(split, narrow);
});

// --- Fit adjustment sliders -----------------------------------------------

test("font size scale lowers the size and re-breaks lines for it", () => {
  const profile = buildEllipseProfile({ left: 0, top: 0, width: 200, height: 300 });
  const text = "I mean, you're one lucky guy!";
  const full = solveBubbleLayout(text, profile, { minSize: 6, maxSize: 90, metrics: METRICS });
  const smaller = solveBubbleLayout(text, profile, { minSize: 6, maxSize: 90, metrics: METRICS, sizeScale: 0.75 });
  assert.ok(smaller.size <= Math.floor(full.size * 0.75));
  assert.ok(smaller.size >= Math.floor(full.size * 0.75) - 2);
  assertLayoutInsideProfile(smaller, profile);
});

test("centering skew moves text up or down by a share of the bubble, never resizing it", () => {
  const bounds = { left: 0, top: 0, width: 200, height: 300 };
  const profile = buildEllipseProfile(bounds);
  const options = { minSize: 6, maxSize: 90, metrics: METRICS, sizeScale: 0.6 };
  const centered = solveBubbleLayout("Oh, really?", profile, options);
  const up = solveBubbleLayout("Oh, really?", profile, { ...options, verticalSkew: 0.1 });
  const down = solveBubbleLayout("Oh, really?", profile, { ...options, verticalSkew: -0.1 });
  assert.equal(up.size, centered.size);
  assert.equal(down.size, centered.size);
  assert.ok(Math.abs((centered.centerY - up.centerY) - 30) < 1, "10% of a 300px bubble is 30px up");
  assert.ok(Math.abs((down.centerY - centered.centerY) - 30) < 1, "and 30px down");
  assertLayoutInsideProfile(up, profile);
  assertLayoutInsideProfile(down, profile);
});

test("a large skew stops at the bubble edge and moves steadily as it grows", () => {
  const profile = buildEllipseProfile({ left: 0, top: 0, width: 200, height: 300 });
  let previous = Infinity;
  for (let skew = 0; skew <= 0.45; skew += 0.05) {
    const layout = solveBubbleLayout("I mean, you're one lucky guy!", profile, {
      minSize: 6, maxSize: 90, metrics: METRICS, verticalSkew: skew
    });
    assert.ok(layout.centerY <= previous + 0.01, `skew ${skew} moved back down`);
    assertLayoutInsideProfile(layout, profile);
    previous = layout.centerY;
  }
});

test("a stuttered name with an honorific breaks by syllable, keeping the stutter", () => {
  const profile = buildEllipseProfile({ left: 0, top: 0, width: 150, height: 330 }, { exponent: 2.6 });
  const options = { minSize: 6, maxSize: 90, metrics: METRICS, minMarginPx: 13, hyphenate: hyphenator };
  const layout = solveBubbleLayout("H-Hazuki-san, pace yourself...", profile, options);
  // Matches a letterer's hand fit: H-HAZU- / KI-SAN, / PACE / YOUR- / SELF...
  assert.equal(layout.lines[0], "H-Hazu-", layout.lines.join(" / "));
  assert.equal(layout.lines[1], "ki-san,", layout.lines.join(" / "));
  assert.ok(layout.size >= 26, `size ${layout.size}`);
  assert.ok(!layout.lines.some((line) => /^H-$/.test(line)), "the stutter stays attached");
  assertLayoutInsideProfile(layout, profile);
});

test("an L-shaped box stays one bubble", () => {
  const size = 240;
  const data = rasterize(size, size, anyOf(roundedBox(20, 20, 140, 220, 15), roundedBox(20, 150, 220, 220, 15)));
  assert.equal(buildMaskProfiles(data, size, size, SOURCE(size, size)).length, 1);
});

// Real Magic Wand silhouettes of linked bubbles (selection shape only, stored
// as runs of selected pixels per row).
const linkedMasks = require("./fixtures/linked-bubble-masks.json");

function decodeMask(entry) {
  const data = new Uint8Array(entry.width * entry.height);
  entry.rows.forEach((runs, y) => {
    runs.forEach(([start, length]) => data.fill(255, y * entry.width + start, y * entry.width + start + length));
  });
  return data;
}

test("real linked bubble selections split into their separate bubbles", () => {
  Object.entries(linkedMasks).forEach(([name, entry]) => {
    const profiles = buildMaskProfiles(decodeMask(entry), entry.width, entry.height, SOURCE(entry.width, entry.height));
    assert.equal(profiles.length, entry.pieces || 2, name);
  });
});

test("a small bubble overlapping a big one's corner splits off, with sharp corners", () => {
  const width = 300;
  const height = 400;
  const data = rasterize(width, height, anyOf(ellipseAt(130, 230, 110, 140), ellipseAt(230, 90, 55, 70)));
  const profiles = buildMaskProfiles(data, width, height, SOURCE(width, height));
  assert.equal(profiles.length, 2);
  const small = profiles.find((profile) => profile.bounds.left > 150);
  assert.ok(small, "the small top-right bubble is its own piece");
  assert.ok(Math.abs(small.bodyCenterY - 90) < 15);
});

test("a fat short tail stays attached to its bubble", () => {
  const width = 300;
  const height = 400;
  const data = rasterize(width, height, anyOf(ellipseAt(150, 170, 120, 110), triangle(90, 250, 210, 250, 150, 345)));
  assert.equal(buildMaskProfiles(data, width, height, SOURCE(width, height)).length, 1);
});

test("a rounded small bubble splits off even with a long seam, but a tapering tail does not", () => {
  const width = 300;
  const height = 400;
  // Small bubble tucked under a tall one: long, shallow seam.
  const pair = rasterize(width, height, anyOf(ellipseAt(175, 160, 110, 150), ellipseAt(85, 320, 65, 70)));
  assert.equal(buildMaskProfiles(pair, width, height, SOURCE(width, height)).length, 2);
  // A wide tail of similar size and seam length stays attached.
  const tail = rasterize(width, height, anyOf(ellipseAt(150, 150, 120, 90), triangle(80, 200, 220, 200, 150, 395)));
  assert.equal(buildMaskProfiles(tail, width, height, SOURCE(width, height)).length, 1);
});
