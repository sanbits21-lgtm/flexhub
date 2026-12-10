import test from 'node:test';
import assert from 'node:assert/strict';
import { strongAccent } from './brand.js';

// The accent that is readable on white (text, chart lines, focus rings in the light theme), derived from any brand colour.
const lum = ([r, g, b]) => { const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const contrastOnWhite = (rgb) => 1.05 / (lum(rgb) + 0.05);

test('lime, the default brand colour, is darkened until it reads on white (4.5:1) and stays green', () => {
  const lime = [200, 248, 58];
  assert.ok(contrastOnWhite(lime) < 2); // as it is, it is washed out on white
  const out = strongAccent(lime);
  assert.ok(contrastOnWhite(out) >= 4.5, `contrast ${contrastOnWhite(out)}`);
  assert.ok(out[1] > out[0] && out[1] > out[2], 'still green');
});

test('a colour that already reads on white is left exactly as it is', () => {
  assert.deepEqual(strongAccent([37, 99, 235]), [37, 99, 235]); // a strong blue
  assert.deepEqual(strongAccent([21, 128, 61]), [21, 128, 61]);
});

test('any brand colour a gym might pick comes out readable', () => {
  for (const rgb of [[255, 214, 10], [255, 255, 255], [250, 204, 21], [244, 114, 182], [34, 211, 238], [163, 230, 53], [255, 140, 0]]) {
    const out = strongAccent(rgb);
    assert.ok(contrastOnWhite(out) >= 4.5, `${rgb} -> ${out} gives ${contrastOnWhite(out).toFixed(2)}`);
    out.forEach((v) => assert.ok(Number.isInteger(v) && v >= 0 && v <= 255));
  }
});

import { themeRamp, contrastRatio } from './brand.js';

test('contrast: black on white is 21, a colour with itself is 1', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#FFFFFF')), 21);
  assert.equal(contrastRatio('#336699', '#336699'), 1);
});

test('the dark ramp starts at the chosen background and ends at the chosen text colour', () => {
  const r = themeRamp('#101820', '#F0F0F0', 'dark');
  assert.deepEqual(r[900], [16, 24, 32]);
  assert.deepEqual(r[100], [240, 240, 240]);
  assert.ok(r[950][0] < r[900][0], 'the menu is deeper than the page');
  assert.ok(r[800][0] > r[900][0] && r[700][0] > r[800][0], 'cards and lines step toward the text');
});

test('the light ramp starts at the chosen background and ends at the chosen text colour', () => {
  const r = themeRamp('#FFF8EE', '#2B1B10', 'light');
  assert.deepEqual(r[50], [255, 248, 238]);
  assert.deepEqual(r[900], [43, 27, 16]);
  assert.ok(r[500][0] < r[200][0], 'softer text sits between page and text colour');
});

test('white follows the theme: a light page lightens toward white, a dark one stays the text colour, a chosen card colour wins', () => {
  const light = themeRamp('#FFF8EE', '#2B1B10', 'light');
  assert.ok(light.white[0] >= 255 - 2 && light.white[2] > 238, 'cream page: cards are a lighter cream');
  assert.deepEqual(themeRamp('#FFF8EE', '#2B1B10', 'light', '#FFFFFF').white, [255, 255, 255]);
  assert.deepEqual(themeRamp('#101820', '#F0F0F0', 'dark').white, [240, 240, 240]);
  assert.deepEqual(themeRamp('#101820', '#F0F0F0', 'dark', '#223344')[800], [34, 51, 68]);
});

import { LIGHT_PRESETS, DARK_PRESETS } from './themePresets.js';

test('every ready-made page colour set is readable: text on the page and on the cards at 4.5:1 or better', () => {
  for (const p of [...LIGHT_PRESETS, ...DARK_PRESETS].filter((x) => x.bg)) {
    assert.ok(contrastRatio(p.bg, p.fg) >= 4.5, `${p.name}: text on page`);
    assert.ok(contrastRatio(p.card, p.fg) >= 4.5, `${p.name}: text on cards`);
  }
});
