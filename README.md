# Letterizationerator

A Photoshop plugin for comic and manga lettering. Paste a script, select a speech bubble, and press **Paste**: the plugin places the next line of the script into the bubble, picks the line breaks and font size to fit the bubble's shape, and centers it. It can also fill a whole page of marked bubbles in one go.

## Requirements

- Adobe Photoshop 2024 (25.0) or later. Earlier versions lack the selection features the plugin relies on.
- The fonts your script uses, installed on your computer.

## Install

**From a release:** download the `.ccx` file and double-click it. Creative Cloud installs the plugin; open it from **Plugins › Letterizationerator**.

**From source (development):**

1. Install Adobe's [UXP Developer Tool](https://developer.adobe.com/photoshop/uxp/2022/guides/devtool/).
2. Click **Add Plugin** and choose this folder's `manifest.json`.
3. Click **Load**. The panel appears in Photoshop.

## Using it

1. Paste your script into the **Script** box on the **Letter** tab. Every non-empty line is one bubble.
2. In Photoshop, select the inside of a bubble (Magic Wand works well).
3. Press **Paste**. The line is placed and the queue moves to the next line.

**Several bubbles at once:** select a bubble and press **Mark**, repeat for each bubble, then press **Run sequence**. **Auto** marks each new selection automatically. Linked bubbles selected with one click are split and marked as separate bubbles.

The Letter tab shows the current line, its page, and the next few lines. **‹ / ›** step through the queue one line at a time and **« / »** jump to the first line of the previous or next page, and **Jump** scrolls the script to the current line, which is also highlighted. **Lock** keeps the queue position when you click elsewhere in the script.

## Script syntax

```text
#$#12
$ #FFFFFF
This line uses the $ font, in white
So does this one

## This note is ignored

%
This line uses the % font. *This* word is bold.
```

| Syntax | Meaning |
|---|---|
| `#$#12` or `#%#12` | Starts page 12. The Letter tab shows how many lines are left on the page. |
| `$` on its own line | Switches to the font set for `$` (see **Fonts**) for the lines below. |
| `$ #FF0000` | Same, and colors the lines below. |
| `## note` | Ignored. The ignore prefix can be changed on the Fonts tab. |
| `*word*` | Bold. Uses the font's Bold style if installed, otherwise faux bold. `\*` is a literal asterisk. |

## Tabs

**Letter:** the queue, Paste, the sequence controls, the script and the status. **Copy Status** / **Show Status** give the full status text, including a `Fit:` line per bubble that is useful when reporting problems.

**Fit:**

- **Padding:** space between the text and the bubble outline.
- **Font Size:** 100% is the largest size that fits; lower values shrink the text and re-break its lines.
- **Leading:** line spacing, for prefixes that have no leading of their own.
- **Centering:** moves text up or down by a share of each bubble's height.
- **Shape Fit:** fits line breaks and size to the bubble's real shape. Off uses a simpler rectangle fitter.
- **Hyphenate:** lets long words, and Japanese names by syllable (`H-HAZU-` / `KI-SAN`), break when that fits the bubble clearly better.
- **Even sizes:** after Run sequence, caps each font at the median size of its bubbles for a consistent page.
- **One-step undo:** each paste is one entry in the History panel.
- **Min / Max size.**

**Fonts:** font sets (switch, save, and create/rename/clear/delete from the **…** menu), the default font for lines without a prefix, and the **prefix font map**. Each prefix row has a symbol, a font, **Copy** (takes the font and leading from the selected text layer) and remove. The tab also holds the ignore prefix and the layer name prefix.

## How fitting works

The plugin reads the selected bubble's shape (falling back to an oval inside its bounds), measures the font with a few quick test renders, and solves for the largest size at which every line fits the bubble at that line's height. That produces the stacked, rounded line shape letterers use, keeps text out of tails, and centers it in the bubble body. Fonts are measured once per document, so later bubbles are fast.

Odd bubble shapes can still need a manual touch-up.

## Development

Plain JavaScript, no build step.

| File | Purpose |
|---|---|
| `manifest.json`, `index.html`, `bootstrap.js` | Plugin entry |
| `main.js` | Panel UI and Photoshop logic |
| `styles.css` | Panel styles |
| `script-editor.*` | The script box (runs in a webview) |
| `bubble-layout.js` | Shape-aware layout solver and bubble shape reading |
| `hyphenate.js`, `hyphenation-en-us.js` | Hyphenation |
| `emphasis.js` | `*bold*` markup |
| `queue.js` | Script parsing |
| `font-presets.js`, `text-fit.js` | Font lookup and the simpler fitter |

Tests (Node 18+):

```sh
node --test tests/bubble-layout.test.js tests/emphasis.test.js tests/queue.test.js
```

## Credits

Hyphenation uses the TeX US English hyphenation patterns (`hyphenation-en-us.js`), Copyright (C) 1990, 2004, 2005 Gerard D.C. Kuiken, from the [hyph-utf8](https://github.com/hyphenation/tex-hyphen) project: "Copying and distribution of this file, with or without modification, are permitted in any medium without royalty provided the copyright notice and this notice are preserved."

## License

Copyright (C) 2026 bikkie.biter

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; see [LICENSE](LICENSE) for the full text.
