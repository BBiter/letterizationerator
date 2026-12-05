"use strict";

function createTextFitUtils() {
  const MIN_PARAGRAPH_TEXT_BOX_WIDTH = 24;
  const MIN_PARAGRAPH_TEXT_BOX_HEIGHT = 36;

  function clampNumber(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function getAspectBias(bounds) {
    const aspect = bounds.width / Math.max(bounds.height, 1);
    const tallBubbleBias = aspect < 0.95
      ? clampNumber((0.95 - aspect) / 0.95, 0, 1)
      : 0;
    const wideBubbleBias = aspect > 1.05
      ? clampNumber((aspect - 1.05) / 1.45, 0, 1)
      : 0;

    return {
      aspect,
      tallBubbleBias,
      wideBubbleBias
    };
  }

  function buildSafeBounds(bounds, widthScale, heightScale, verticalCenterWeight = 0.5) {
    const safeWidth = Math.max(10, bounds.width * widthScale);
    const safeHeight = Math.max(10, bounds.height * heightScale);
    const horizontalInset = (bounds.width - safeWidth) / 2;
    const verticalInset = bounds.height - safeHeight;
    const normalizedWeight = clampNumber(verticalCenterWeight, 0, 1);
    const topInset = verticalInset * normalizedWeight;
    const bottomInset = verticalInset - topInset;

    return {
      left: bounds.left + horizontalInset,
      top: bounds.top + topInset,
      right: bounds.right - horizontalInset,
      bottom: bounds.bottom - bottomInset,
      width: safeWidth,
      height: safeHeight
    };
  }

  function cloneBounds(bounds) {
    const left = Number(bounds.left) || 0;
    const top = Number(bounds.top) || 0;
    const right = Number(bounds.right) || 0;
    const bottom = Number(bounds.bottom) || 0;

    return {
      left,
      top,
      right,
      bottom,
      width: Math.max(0, Number(bounds.width) || right - left),
      height: Math.max(0, Number(bounds.height) || bottom - top)
    };
  }

  function insetBounds(bounds, padding) {
    const left = bounds.left + padding;
    const top = bounds.top + padding;
    const right = bounds.right - padding;
    const bottom = bounds.bottom - padding;

    return {
      left,
      top,
      right,
      bottom,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top)
    };
  }

  function getSafeTextBounds(bounds) {
    const { tallBubbleBias, wideBubbleBias } = getAspectBias(bounds);
    const widthScale = clampNumber(0.78 + wideBubbleBias * 0.04 - tallBubbleBias * 0.03, 0.72, 0.84);
    const heightScale = clampNumber(0.58 - tallBubbleBias * 0.06 - wideBubbleBias * 0.03, 0.48, 0.62);
    return buildSafeBounds(bounds, widthScale, heightScale, 0.5);
  }

  function getParagraphSafeTextBounds(bounds) {
    const { tallBubbleBias, wideBubbleBias } = getAspectBias(bounds);
    const widthScale = clampNumber(0.8 + wideBubbleBias * 0.04 - tallBubbleBias * 0.015, 0.74, 0.86);
    const heightScale = clampNumber(0.6 - tallBubbleBias * 0.02 - wideBubbleBias * 0.02, 0.52, 0.66);
    return buildSafeBounds(bounds, widthScale, heightScale, 0.5);
  }

  function getParagraphOuterBounds(bounds) {
    return cloneBounds(bounds && bounds.outerBounds ? bounds.outerBounds : bounds);
  }

  function getParagraphFitBounds(bounds) {
    return cloneBounds(bounds && bounds.paragraphBounds ? bounds.paragraphBounds : bounds);
  }

  function getSearchMaxSize(userMaxFontSize, bounds) {
    const dynamicMax = Math.round(Math.min(bounds.width * 0.65, bounds.height * 0.58));
    return Math.max(userMaxFontSize, dynamicMax, 48);
  }

  function getParagraphTextBoxWidth(bounds) {
    const { tallBubbleBias, wideBubbleBias } = getAspectBias(bounds);
    const widthScale = clampNumber(0.78 + wideBubbleBias * 0.04 - tallBubbleBias * 0.01, 0.7, 0.84);
    return Math.max(
      MIN_PARAGRAPH_TEXT_BOX_WIDTH,
      Math.round(bounds.width * 0.34),
      Math.round(bounds.width * widthScale)
    );
  }

  function getParagraphCandidateWidths(bounds, baseWidth = 0) {
    const { tallBubbleBias, wideBubbleBias } = getAspectBias(bounds);
    const resolvedBaseWidth = Math.max(
      MIN_PARAGRAPH_TEXT_BOX_WIDTH,
      Number(baseWidth) || getParagraphTextBoxWidth(bounds)
    );
    const relaxedWidth = Math.max(
      resolvedBaseWidth,
      Math.round(bounds.width * clampNumber(0.82 + wideBubbleBias * 0.02 - tallBubbleBias * 0.01, 0.74, 0.87))
    );
    const candidateSet = new Set();

    [
      Math.round(resolvedBaseWidth * 0.96),
      resolvedBaseWidth,
      Math.max(Math.round(resolvedBaseWidth * 1.06), relaxedWidth)
    ].forEach((width) => {
      const clamped = Math.max(
        MIN_PARAGRAPH_TEXT_BOX_WIDTH,
        Math.min(Math.round(bounds.width * 0.84), Math.round(width))
      );
      candidateSet.add(clamped);
    });

    return [...candidateSet].sort((left, right) => left - right);
  }

  function getParagraphTextBoxHeight(bounds, fontSize = 0) {
    return Math.max(
      MIN_PARAGRAPH_TEXT_BOX_HEIGHT,
      Math.round(bounds.height * 4),
      Math.round(bounds.height + fontSize * 10)
    );
  }

  function pixelsToPoints(pixelValue, resolution) {
    return (pixelValue / resolution) * 72;
  }

  function getFitTolerance(targetBounds, scale = 1) {
    const aspect = targetBounds.width / Math.max(targetBounds.height, 1);
    const tallBubbleBias = aspect < 0.92 ? (0.92 - aspect) / 0.92 : 0;
    const toleranceScale = Math.max(0.05, Number(scale) || 1);

    return {
      width: Math.max(4, targetBounds.width * (0.12 + tallBubbleBias * 0.08) * toleranceScale),
      height: Math.max(4, targetBounds.height * (0.08 + tallBubbleBias * 0.06) * toleranceScale)
    };
  }

  function fitsInside(sourceBounds, targetBounds, toleranceScale = 1) {
    const tolerance = getFitTolerance(targetBounds, toleranceScale);
    return (
      sourceBounds.width <= targetBounds.width + tolerance.width &&
      sourceBounds.height <= targetBounds.height + tolerance.height
    );
  }

  function measureOverflow(sourceBounds, targetBounds, toleranceScale = 1) {
    const tolerance = getFitTolerance(targetBounds, toleranceScale);
    const horizontalOverflow = Math.max(0, sourceBounds.width - (targetBounds.width + tolerance.width));
    const verticalOverflow = Math.max(0, sourceBounds.height - (targetBounds.height + tolerance.height));
    return horizontalOverflow * 2 + verticalOverflow;
  }

  function measureFitQuality(sourceBounds, targetBounds, fontSize, toleranceScale = 1) {
    const tolerance = getFitTolerance(targetBounds, toleranceScale);
    const { tallBubbleBias } = getAspectBias(targetBounds);
    const usableWidth = targetBounds.width + tolerance.width * 0.45;
    const usableHeight = targetBounds.height + tolerance.height * 0.25;
    const widthFill = clampNumber(sourceBounds.width / Math.max(usableWidth, 1), 0, 1.4);
    const heightFill = clampNumber(sourceBounds.height / Math.max(usableHeight, 1), 0, 1.4);
    const targetWidthFill = clampNumber(0.68 + tallBubbleBias * 0.04, 0.62, 0.76);
    const targetHeightFill = clampNumber(0.54 + tallBubbleBias * 0.04, 0.48, 0.62);
    const widthDelta = widthFill - targetWidthFill;
    const heightDelta = heightFill - targetHeightFill;
    const widthPenalty = Math.abs(widthDelta) * 88 + Math.max(0, widthDelta) * 54;
    const heightPenalty = Math.abs(heightDelta) * 118 + Math.max(0, heightDelta) * 88;
    const underfillPenalty =
      Math.max(0, targetWidthFill - widthFill - 0.08) * 48 +
      Math.max(0, targetHeightFill - heightFill - 0.07) * 42;

    return fontSize * 0.16 - widthPenalty - heightPenalty - underfillPenalty;
  }

  return {
    cloneBounds,
    fitsInside,
    getParagraphFitBounds,
    getParagraphOuterBounds,
    getParagraphCandidateWidths,
    getParagraphSafeTextBounds,
    getParagraphTextBoxHeight,
    getParagraphTextBoxWidth,
    getSafeTextBounds,
    getSearchMaxSize,
    insetBounds,
    measureFitQuality,
    measureOverflow,
    pixelsToPoints
  };
}

module.exports = {
  createTextFitUtils
};
