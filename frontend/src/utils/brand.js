// Turns a gym's brand colour into the three CSS variables the theme uses.
const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = ([r, g, b]) => {
  const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const toHsl = ([r, g, b]) => {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min; const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
};
const fromHsl = ([h, s, l]) => {
  const k = (n) => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [0, 8, 4].map((n) => Math.round(f(n) * 255));
};
const contrastOnWhite = (rgb) => 1.05 / (luminance(rgb) + 0.05);

/** The colour darkened (same hue, same richness) until it reads on white at 4.5:1: for text, chart lines and focus rings in the light theme. */
export const strongAccent = (rgb) => {
  if (contrastOnWhite(rgb) >= 4.5) return rgb;
  const [h, s, l] = toHsl(rgb);
  for (let lightness = Math.min(l, 0.55); lightness > 0.05; lightness -= 0.005) {
    const out = fromHsl([h, s, lightness]);
    if (contrastOnWhite(out) >= 4.5) return out;
  }
  return [0, 0, 0];
};

const mixWithWhite = (rgb, t) => rgb.map((v) => Math.round(v + (255 - v) * t));

export const DEFAULT_ACCENT = '#B6F23C';

const isHex = (v) => /^#[0-9a-fA-F]{6}$/.test(v || '');

/** Text colour (as an rgb triplet) for the accent: dark only when BOTH gradient ends are bright. */
export const inkFor = (hex, hex2) => {
  const lums = [hex, hex2].filter(isHex).map((h) => luminance(hexToRgb(h)));
  return lums.length && Math.min(...lums) > 0.4 ? '11 14 5' : '255 255 255';
};

/** The CSS the accent fill uses: a linear gradient when there is a second colour, else flat. */
export const accentGradientCss = (color, color2, angle = 135) => {
  const from = isHex(color) ? color : DEFAULT_ACCENT;
  return isHex(color2) ? `linear-gradient(${angle}deg, ${from}, ${color2})` : from;
};

/**
 * Sets (or, with no colour, resets) the accent. With a second colour, every accent-filled
 * surface becomes a linear gradient (see .bg-accent in index.css). Text on the accent is black
 * or white, judged on the average of the two colours so it stays readable across the gradient.
 */
export function applyAccent(hex, hex2, angle = 135) {
  const root = document.documentElement.style;
  const keys = ['--accent', '--accent-strong', '--accent-2', '--accent-hover', '--accent-ink', '--accent-angle'];
  if (!isHex(hex)) {
    keys.forEach((k) => root.removeProperty(k));
    return;
  }
  const rgb = hexToRgb(hex);
  const rgb2 = isHex(hex2) ? hexToRgb(hex2) : rgb;
  const mid = rgb.map((v, i) => Math.round((v + rgb2[i]) / 2));
  root.setProperty('--accent', rgb.join(' '));
  root.setProperty('--accent-strong', strongAccent(mid).join(' '));
  root.setProperty('--accent-2', rgb2.join(' '));
  root.setProperty('--accent-angle', `${angle}deg`);
  root.setProperty('--accent-hover', mixWithWhite(mid, 0.25).join(' '));
  root.setProperty('--accent-ink', inkFor(hex, hex2));
}

// ---- page colours (background and text, per theme) -----------------------------------------------------------------------------
// The whole interface is written in `gray-*` shades. Those shades are CSS variables (tailwind.config.js), so a gym that picks a
// background and a text colour gets the full ramp between them, and every page follows without being touched.
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

/** Contrast ratio (1 to 21) between two #rrggbb colours. */
export const contrastRatio = (a, b) => {
  const [hi, lo] = [luminance(hexToRgb(a)), luminance(hexToRgb(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/**
 * The gray-50..950 ramp as rgb triplets. Dark theme: 900 is the page, 950 the menu and top bar (a little deeper), 800 cards,
 * 700 lines, 100 the text. Light theme: 50 is the page, 200 lines, 900 the text. The shades between fade from one colour to the other.
 */
export const themeRamp = (bgHex, fgHex, mode, cardHex) => {
  const [bg, fg] = [hexToRgb(bgHex), hexToRgb(fgHex)];
  const t = mode === 'dark'
    ? { 900: 0, 800: 0.07, 700: 0.15, 600: 0.28, 500: 0.42, 400: 0.58, 300: 0.72, 200: 0.86, 100: 1, 50: 1 }
    : { 50: 0, 100: 0.04, 200: 0.1, 300: 0.22, 400: 0.42, 500: 0.6, 600: 0.72, 700: 0.82, 800: 0.9, 900: 1, 950: 1 };
  const ramp = Object.fromEntries(Object.entries(t).map(([shade, k]) => [shade, mix(bg, fg, k)]));
  if (mode === 'dark') ramp[950] = mix(bg, [0, 0, 0], 0.35);
  // `white` is the colour of cards and panels in the light theme (bg-white) and of light-on-dark text (text-white), so no screen
  // carries a fixed white. In the dark theme it is the text colour; a chosen card colour there replaces the gray-800 card instead.
  if (mode === 'dark') {
    ramp.white = fg;
    if (isHex(cardHex)) ramp[800] = hexToRgb(cardHex);
  } else if (isHex(cardHex)) ramp.white = hexToRgb(cardHex);
  else ramp.white = luminance(bg) > 0.5 ? mix(bg, [255, 255, 255], 0.75) : mix(bg, fg, 0.07);
  return ramp;
};

const rule = (selector, ramp) => `${selector}{${[...SHADES.filter((s) => ramp[s]).map((s) => `--gray-${s}:${ramp[s].join(' ')}`), `--white:${ramp.white.join(' ')}`].join(';')}}`;

let themeSheet = null;

/**
 * Applies (or, with nothing chosen, removes) the gym's page colours. The selectors beat the defaults in index.css in both themes.
 * A constructed stylesheet, not a <style> tag: the site's Content-Security-Policy refuses inline style elements, but allows styles
 * set through the stylesheet API. (Browsers without it simply keep the default look.)
 */
export function applyTheme(theme) {
  const css = [];
  if (isHex(theme?.lightBg) && isHex(theme?.lightFg)) css.push(rule('html:not(.dark)', themeRamp(theme.lightBg, theme.lightFg, 'light', theme.lightCard)));
  if (isHex(theme?.darkBg) && isHex(theme?.darkFg)) css.push(rule('html.dark', themeRamp(theme.darkBg, theme.darkFg, 'dark', theme.darkCard)));
  if (typeof CSSStyleSheet === 'undefined' || !('adoptedStyleSheets' in document)) return;
  const others = document.adoptedStyleSheets.filter((sheet) => sheet !== themeSheet);
  if (!css.length) { themeSheet = null; document.adoptedStyleSheets = others; return; }
  if (!themeSheet) themeSheet = new CSSStyleSheet();
  themeSheet.replaceSync(css.join(' '));
  document.adoptedStyleSheets = [...others, themeSheet];
}
