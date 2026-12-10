const Tenant = require('../models/Tenant');
const { BadRequest } = require('./query');

// Names that would be confusing or dangerous as a gym's address: infrastructure hosts,
// look-alikes people could be phished with, and our own routes.
const RESERVED = new Set([
  'www', 'api', 'app', 'admin', 'administrator', 'root', 'mail', 'email', 'smtp', 'imap', 'ftp', 'ns1', 'ns2',
  'cdn', 'static', 'assets', 'dashboard', 'login', 'signin', 'signup', 'register', 'support', 'help', 'status',
  'billing', 'payments', 'secure', 'account', 'accounts', 'flexhub', 'fitzyclub', 'fitzy', 'platform', 'staging', 'dev', 'test', 'demo',
  'health', 'privacy', 'terms', 'blog', 'docs',
]);

const REDIRECT_DAYS = 90;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/; // 3-30 chars, no leading/trailing hyphen

/** Normalises and validates a subdomain label; throws BadRequest with a showable message. */
const cleanSlug = (value) => {
  const slug = String(value ?? '').trim().toLowerCase();
  if (!SLUG_RE.test(slug)) throw new BadRequest('Address must be 3-30 characters: lowercase letters, numbers and hyphens, not starting or ending with a hyphen.');
  if (slug.includes('--')) throw new BadRequest('Address cannot contain two hyphens in a row.');
  if (RESERVED.has(slug)) throw new BadRequest('That address is reserved. Please choose another.');
  return slug;
};

/** True if nobody uses the slug now, nor holds it as a redirect that is still running. */
const isSlugFree = async (slug, exceptTenantId) => {
  const now = new Date();
  const clash = await Tenant.exists({
    ...(exceptTenantId ? { _id: { $ne: exceptTenantId } } : {}),
    $or: [{ slug }, { previousSlugs: { $elemMatch: { slug, until: { $gt: now } } } }],
  });
  return !clash;
};

/**
 * Renames a tenant's address (mutates the document; caller saves). The old address keeps
 * redirecting for REDIRECT_DAYS so bookmarks, installed web apps and links in messages do not
 * die, and nobody else can claim it in that window (they could intercept the old links).
 * Returns true when something changed.
 */
const changeSlug = async (tenant, requested) => {
  const slug = cleanSlug(requested);
  if (slug === tenant.slug) return false;
  if (!(await isSlugFree(slug, tenant._id))) throw new BadRequest('That address is already taken.');
  const now = Date.now();
  tenant.previousSlugs = (tenant.previousSlugs || [])
    .filter((p) => p.until.getTime() > now && p.slug !== slug)
    .concat({ slug: tenant.slug, until: new Date(now + REDIRECT_DAYS * 86400000) });
  tenant.slug = slug;
  return true;
};

const baseDomain = () => (process.env.BASE_DOMAIN || '').trim().toLowerCase().replace(/^\./, '');

/** "ironhub.example.com" -> "ironhub" when BASE_DOMAIN=example.com; otherwise null. */
const labelFromHost = (hostname) => {
  const base = baseDomain();
  const host = String(hostname || '').toLowerCase();
  if (!base || !host.endsWith(`.${base}`)) return null;
  const label = host.slice(0, -(base.length + 1));
  return label && !label.includes('.') ? label : null;
};

// ---- brand colour ------------------------------------------------------------------------
const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex) => {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** The accent is a button/nav background on the near-black theme, so it must stand out from it. */
const cleanBrandColor = (value) => {
  if (value === '' || value === null || value === undefined) return '';
  const hex = String(value).trim().toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(hex)) throw new BadRequest('Colour must look like #C8F83A.');
  if (contrast(hex, '#0A0C10') < 3) throw new BadRequest('That colour is too dark to read on the dark theme. Pick a brighter one.');
  return hex;
};

// Page colours: a background and a text colour for each theme. Text must stay readable on its background (4.5:1), so a gym cannot
// pick, say, grey on grey and lock its own staff and members into an unreadable app. Both colours of a theme are set together or not at all.
const THEME_KEYS = ['darkBg', 'darkFg', 'darkCard', 'lightBg', 'lightFg', 'lightCard'];
const cleanThemeHex = (value, label) => {
  if (value === '' || value === null || value === undefined) return '';
  const hex = String(value).trim().toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(hex)) throw new BadRequest(`${label} must look like #112233.`);
  return hex;
};
const cleanTheme = (patch, current = {}) => {
  const out = {};
  THEME_KEYS.forEach((k) => { out[k] = patch && patch[k] !== undefined ? cleanThemeHex(patch[k], 'A page colour') : current[k] || ''; });
  [['dark', 'dark theme'], ['light', 'light theme']].forEach(([m, name]) => {
    const [bg, fg] = [out[`${m}Bg`], out[`${m}Fg`]];
    if (!!bg !== !!fg) throw new BadRequest(`For the ${name}, set both the background and the text colour, or neither.`);
    if (bg && contrast(bg, fg) < 4.5) throw new BadRequest(`In the ${name}, the text colour is too close to the background to read. Pick colours that contrast more.`);
    // The card colour (panels, tables, pop-ups) is optional; when set, text must be readable on it too.
    const card = out[`${m}Card`];
    if (card && !bg) throw new BadRequest(`For the ${name}, set the background and text colour before a card colour.`);
    if (card && contrast(card, fg) < 4.5) throw new BadRequest(`In the ${name}, the text colour is too close to the card colour to read. Pick colours that contrast more.`);
  });
  return out;
};

const cleanLogoUrl = (value) => {
  if (value === '' || value === null || value === undefined) return '';
  const url = String(value).trim();
  if (url.length > 500 || !/^https:\/\/[^\s"'<>]+$/i.test(url)) throw new BadRequest('Logo must be an https:// link to an image.');
  return url;
};

const GRADIENT_ANGLES = [90, 135, 180]; // left to right, diagonal, top to bottom
const cleanGradientAngle = (value) => {
  const n = Number(value);
  if (!GRADIENT_ANGLES.includes(n)) throw new BadRequest('Gradient direction must be one of 90, 135 or 180.');
  return n;
};

const brandColors = (tenant) => ({
  color: tenant.brand?.color || '',
  // A gradient needs a start colour too; without one the second colour is ignored.
  color2: tenant.brand?.color ? tenant.brand?.color2 || '' : '',
  gradientAngle: tenant.brand?.gradientAngle || 135,
  // Only present when the gym chose page colours, so the default look costs nothing extra on every page load.
  ...(THEME_KEYS.some((k) => tenant.brand?.theme?.[k]) ? { theme: Object.fromEntries(THEME_KEYS.map((k) => [k, tenant.brand.theme[k] || ''])) } : {}),
});

// The logo to show: an uploaded one (served by /api/public/logo, the file name doubles as a cache-buster) wins over a pasted link.
const logoOf = (tenant) => (tenant.brand?.logoFile ? `/api/public/logo/${tenant.slug}?v=${tenant.brand.logoFile.slice(-12, -4)}` : tenant.brand?.logoUrl || '');

const publicBrand = (tenant) => ({
  name: tenant.brand?.displayName || tenant.name,
  slug: tenant.slug,
  ...brandColors(tenant),
  logoUrl: logoOf(tenant),
  tagline: tenant.brand?.tagline || '',
  // False means "show the FitzyClub identity as it is": no own name and no own logo.
  customBrand: !!(tenant.brand?.displayName || tenant.brand?.logoFile || tenant.brand?.logoUrl),
});

module.exports = { logoOf, cleanSlug, changeSlug, isSlugFree, labelFromHost, baseDomain, cleanBrandColor, cleanGradientAngle, cleanTheme, brandColors, cleanLogoUrl, publicBrand, REDIRECT_DAYS, RESERVED };
