import { useEffect, useState } from 'react';
import { tenantSettingsAPI } from '../../services/api';
import { useBrand } from '../../context/BrandContext';
import BrandLogo from '../../components/BrandLogo';
import { logoPngBase64 } from '../../utils/photo';
import { LIGHT_PRESETS, DARK_PRESETS } from '../../utils/themePresets';
import { accentGradientCss, inkFor, contrastRatio, DEFAULT_ACCENT } from '../../utils/brand';

const inputClass = 'border rounded-xl px-3 py-2.5 dark:bg-gray-900 dark:border-gray-700 dark:text-gray-100 w-full';
const labelClass = 'block text-sm text-gray-600 dark:text-gray-300 mb-1';
const isHex = (v) => /^#[0-9a-fA-F]{6}$/.test(v || '');
const THEME_KEYS = ['darkBg', 'darkFg', 'darkCard', 'lightBg', 'lightFg', 'lightCard'];
// The look the app has with no choice made, shown in the pickers so "empty" is not a mystery.
const THEME_DEFAULTS = { darkBg: '#11150B', darkFg: '#ECF0DF', darkCard: '#191D13', lightBg: '#F7FBEB', lightFg: '#11150B', lightCard: '#FFFFFF' };
const DIRECTIONS = [
  { angle: 90, label: 'Left to right' },
  { angle: 135, label: 'Diagonal' },
  { angle: 180, label: 'Top to bottom' },
];

export default function Branding() {
  const { setBrand } = useBrand();
  const [info, setInfo] = useState(null);
  const [form, setForm] = useState({ color: '', color2: '', gradientAngle: 135, logoUrl: '', displayName: '', tagline: '', slug: '', darkBg: '', darkFg: '', darkCard: '', lightBg: '', lightFg: '', lightCard: '' });
  const [logoBusy, setLogoBusy] = useState(false);
  const [message, setMessage] = useState(null); // { ok, text }
  const [busy, setBusy] = useState(false);

  const load = (data) => {
    setInfo(data);
    setForm({ color: data.brand.color, color2: data.brand.color2 || '', gradientAngle: data.brand.gradientAngle || 135, logoUrl: data.brand.logoUrl, displayName: data.brand.displayName || '', tagline: data.brand.tagline, slug: data.slug, ...Object.fromEntries(THEME_KEYS.map((k) => [k, data.brand.theme?.[k] || ''])) });
  };
  useEffect(() => { tenantSettingsAPI.getBranding().then((r) => load(r.data)); }, []);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const payload = { color: form.color, color2: form.color2, gradientAngle: form.gradientAngle, logoUrl: form.logoUrl, displayName: form.displayName, tagline: form.tagline, theme: Object.fromEntries(THEME_KEYS.map((k) => [k, form[k]])) };
      if (info.canChangeAddress && form.slug !== info.slug) payload.slug = form.slug;
      const { data } = await tenantSettingsAPI.updateBranding(payload);
      load(data);
      setBrand(data.public);
      const moved = payload.slug ? ` Your new address is ${data.slug}.${data.baseDomain || ''}. The old one keeps working for ${data.redirectDays} days.` : '';
      setMessage({ ok: true, text: `Saved.${moved}` });
    } catch (err) {
      setMessage({ ok: false, text: err.response?.data?.message || 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  const chooseLogo = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoBusy(true);
    setMessage(null);
    try {
      const { data } = await tenantSettingsAPI.uploadLogo(await logoPngBase64(file));
      load(data);
      setBrand(data.public);
      setMessage({ ok: true, text: 'Logo updated.' });
    } catch (err) {
      setMessage({ ok: false, text: err.response?.data?.message || err.message || 'Could not upload the logo.' });
    } finally {
      setLogoBusy(false);
    }
  };
  const removeLogo = async () => {
    setLogoBusy(true);
    setMessage(null);
    try {
      const { data } = await tenantSettingsAPI.removeLogo();
      load(data);
      setBrand(data.public);
      setMessage({ ok: true, text: 'Logo removed.' });
    } catch (err) {
      setMessage({ ok: false, text: err.response?.data?.message || 'Could not remove the logo.' });
    } finally {
      setLogoBusy(false);
    }
  };

  if (!info) return <div className="p-6 text-gray-500 dark:text-gray-400">Loading...</div>;
  const uploaded = info.brand.hasLogoFile;
  // What the menu and login page will show if saved now: the uploaded logo (as served) wins over a pasted link.
  const logoShown = uploaded ? info.public.logoUrl : form.logoUrl;
  const previewBrand = { name: form.displayName.trim() || info.name, tagline: form.tagline, logoUrl: logoShown, customBrand: !!(form.displayName.trim() || logoShown) };
  const previewFill = accentGradientCss(form.color || DEFAULT_ACCENT, form.color2, form.gradientAngle);
  // Both colours of a theme together, and readable: the server enforces the same rules.
  const themeProblem = (mode, name) => {
    const [bg, fg] = [form[`${mode}Bg`], form[`${mode}Fg`]];
    if (!bg && !fg) return form[`${mode}Card`] ? `For the ${name}, set the background and text colour before a card colour.` : null;
    if (!isHex(bg) || !isHex(fg)) return `For the ${name}, set both the background and the text colour, or clear both.`;
    if (contrastRatio(bg, fg) < 4.5) return `In the ${name}, the text is too close to the background to read. Pick colours that contrast more.`;
    const card = form[`${mode}Card`];
    if (card && !isHex(card)) return `The card colour for the ${name} must look like #112233.`;
    return card && contrastRatio(card, fg) < 4.5 ? `In the ${name}, the text is too close to the card colour to read. Pick colours that contrast more.` : null;
  };
  const problems = [themeProblem('dark', 'dark theme'), themeProblem('light', 'light theme')].filter(Boolean);
  const origin = info.baseDomain ? `https://${form.slug || 'your-gym'}.${info.baseDomain}` : null;

  return (
    <div className="p-6 space-y-6 max-w-2xl">
      <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">Branding &amp; Address</h1>
      <p className="text-sm text-gray-600 dark:text-gray-300">Make the website your own: your name, logo, colour and tagline appear on your login page and in the menu. Leave them empty to keep the FitzyClub look.</p>

      <form onSubmit={save} className="bg-white dark:bg-gray-800 dark:border dark:border-gray-700 p-4 rounded-2xl shadow space-y-4">
        <div className="rounded-xl bg-gray-900 p-4" aria-label="Preview of your menu and login header">
          <BrandLogo brand={previewBrand} size={44} tagline onDark />
        </div>
        <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">{previewBrand.customBrand ? 'This is how your menu and login page will look.' : 'You have not set your own name or logo, so the FitzyClub logo is shown.'}</p>
        <div>
          <label htmlFor="b-name" className={labelClass}>Name shown <span className="text-gray-500">(max 40, leave empty to use "{info.name}")</span></label>
          <input id="b-name" maxLength={40} placeholder={info.name} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} className={inputClass} />
        </div>
        <div>
          <span className={labelClass}>Logo</span>
          <div className="flex flex-wrap items-center gap-3">
            <label className={`cursor-pointer rounded-xl border px-4 py-2 text-sm font-semibold dark:border-gray-600 dark:text-gray-100 ${logoBusy ? 'opacity-50' : ''}`}>
              {logoBusy ? 'Working...' : uploaded ? 'Replace logo' : 'Upload logo'}
              <input type="file" accept="image/png,image/jpeg,image/webp" disabled={logoBusy} onChange={chooseLogo} className="sr-only" />
            </label>
            {uploaded && <button type="button" onClick={removeLogo} disabled={logoBusy} className="text-sm text-gray-600 dark:text-gray-300 underline">Remove logo</button>}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">PNG, JPEG or WebP, at least 64 x 64 pixels. A transparent PNG looks best on the dark menu. Uploading saves straight away.</p>
        </div>
        <div>
          <label htmlFor="b-color" className={labelClass}>Accent colour</label>
          <div className="flex items-center gap-3">
            <input type="color" aria-label="Pick colour" value={/^#[0-9a-fA-F]{6}$/.test(form.color) ? form.color : '#C8F83A'} onChange={(e) => setForm({ ...form, color: e.target.value.toUpperCase() })} className="h-11 w-14 rounded-lg bg-transparent" />
            <input id="b-color" placeholder="#96D947" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} className={inputClass} />
            {form.color && <button type="button" onClick={() => setForm({ ...form, color: '' })} className="text-sm text-gray-600 dark:text-gray-300 underline whitespace-nowrap">Use default</button>}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Used for buttons and the selected menu item. Bright colours work best on the dark theme.</p>
        </div>
        <div>
          <label htmlFor="b-color2" className={labelClass}>Second colour <span className="text-gray-500">(optional, makes a gradient)</span></label>
          <div className="flex items-center gap-3">
            <input type="color" aria-label="Pick second colour" disabled={!isHex(form.color)} value={isHex(form.color2) ? form.color2 : '#37D67A'} onChange={(e) => setForm({ ...form, color2: e.target.value.toUpperCase() })} className="h-11 w-14 rounded-lg bg-transparent disabled:opacity-40" />
            <input id="b-color2" placeholder="#37D67A" disabled={!isHex(form.color)} value={form.color2} onChange={(e) => setForm({ ...form, color2: e.target.value })} className={`${inputClass} disabled:opacity-60`} />
            {form.color2 && <button type="button" onClick={() => setForm({ ...form, color2: '' })} className="text-sm text-gray-600 dark:text-gray-300 underline whitespace-nowrap">Flat colour</button>}
          </div>
          {!isHex(form.color) && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Pick the first colour above to add a gradient.</p>}
          {isHex(form.color2) && (
            <div className="mt-3 space-y-2">
              <div role="radiogroup" aria-label="Gradient direction" className="flex flex-wrap gap-2">
                {DIRECTIONS.map((d) => (
                  <button key={d.angle} type="button" role="radio" aria-checked={form.gradientAngle === d.angle} onClick={() => setForm({ ...form, gradientAngle: d.angle })} className={`rounded-lg border px-3 py-1.5 text-sm ${form.gradientAngle === d.angle ? 'border-accent text-gray-900 dark:text-gray-100 font-semibold' : 'border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300'}`}>
                    {d.label}
                  </button>
                ))}
              </div>
              <div aria-hidden="true" className="h-10 rounded-xl" style={{ backgroundImage: accentGradientCss(form.color, form.color2, form.gradientAngle) }} />
            </div>
          )}
        </div>
        <fieldset className="space-y-4 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
          <legend className="px-1 text-sm font-semibold text-gray-800 dark:text-gray-100">Page colours</legend>
          <p className="text-xs text-gray-500 dark:text-gray-400">Choose the background and the text colour for each theme. Cards, panels and pop-ups follow the background unless you pick a card colour too; lines and softer text are worked out for you. Leave both empty to keep the FitzyClub look. Members follow their own light or dark setting, so you can style both.</p>
          {[['dark', 'Dark theme'], ['light', 'Light theme']].map(([mode, title]) => {
            const [bg, fg] = [form[`${mode}Bg`], form[`${mode}Fg`]];
            const shownBg = isHex(bg) ? bg : THEME_DEFAULTS[`${mode}Bg`];
            const shownFg = isHex(fg) ? fg : THEME_DEFAULTS[`${mode}Fg`];
            return (
              <div key={mode} className="space-y-2">
                <div className="text-sm font-medium text-gray-700 dark:text-gray-200">{title}</div>
                <div role="group" aria-label={`${title} presets`} className="flex flex-wrap gap-2">
                  {(mode === 'dark' ? DARK_PRESETS : LIGHT_PRESETS).map((p) => {
                    const on = form[`${mode}Bg`] === p.bg && form[`${mode}Fg`] === p.fg && form[`${mode}Card`] === p.card;
                    const swatchBg = p.bg || THEME_DEFAULTS[`${mode}Bg`];
                    return (
                      <button key={p.name} type="button" aria-pressed={on} onClick={() => setForm({ ...form, [`${mode}Bg`]: p.bg, [`${mode}Fg`]: p.fg, [`${mode}Card`]: p.card })}
                        className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${on ? 'border-accent-strong font-semibold text-gray-900 dark:border-accent dark:text-gray-100' : 'border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-200'}`}>
                        <span aria-hidden="true" className="flex h-5 w-8 overflow-hidden rounded border border-black/10">
                          <span className="h-full w-1/2" style={{ backgroundColor: swatchBg }} />
                          <span className="h-full w-1/2" style={{ backgroundColor: p.fg || THEME_DEFAULTS[`${mode}Fg`] }} />
                        </span>
                        {p.name}
                      </button>
                    );
                  })}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  {[['Bg', 'Background', bg], ['Fg', 'Text colour', fg], ['Card', 'Cards & panels (optional)', form[`${mode}Card`]]].map(([part, label, value]) => {
                    const key = `${mode}${part}`;
                    return (
                      <div key={key}>
                        <label htmlFor={`b-${key}`} className={labelClass}>{label}</label>
                        <div className="flex items-center gap-2">
                          <input type="color" aria-label={`${title} ${label.toLowerCase()} picker`} value={isHex(value) ? value : THEME_DEFAULTS[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value.toUpperCase() })} className="h-11 w-14 rounded-lg bg-transparent" />
                          <input id={`b-${key}`} placeholder={THEME_DEFAULTS[key]} value={value} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputClass} />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div aria-hidden="true" className="rounded-xl border border-black/10 px-4 py-3 text-sm" style={{ backgroundColor: shownBg, color: shownFg }}>
                  <strong>Sample heading</strong>
                  <div style={{ opacity: 0.75 }}>This is how text will look on your {title.toLowerCase()} background.</div>
                  <div className="mt-2 rounded-lg px-3 py-2" style={{ backgroundColor: isHex(form[`${mode}Card`]) ? form[`${mode}Card`] : undefined, border: '1px solid currentColor' }}>A card or panel</div>
                </div>
                {(bg || fg) && <button type="button" onClick={() => setForm({ ...form, [`${mode}Bg`]: '', [`${mode}Fg`]: '', [`${mode}Card`]: '' })} className="text-sm text-gray-600 dark:text-gray-300 underline">Use the default {title.toLowerCase()}</button>}
              </div>
            );
          })}
          {problems.map((p) => <p key={p} role="alert" className="text-sm text-red-700 dark:text-red-400">{p}</p>)}
        </fieldset>
        <div>
          <label htmlFor="b-logo" className={labelClass}>Or a logo link (https) <span className="text-gray-500">{uploaded ? '(an uploaded logo is used instead)' : ''}</span></label>
          <input id="b-logo" placeholder="https://yourgym.com/logo.png" value={form.logoUrl} onChange={(e) => setForm({ ...form, logoUrl: e.target.value })} className={inputClass} />
        </div>
        <div>
          <label htmlFor="b-tag" className={labelClass}>Tagline <span className="text-gray-500">(max 80)</span></label>
          <input id="b-tag" maxLength={80} value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} className={inputClass} />
        </div>

        <div>
          <label htmlFor="b-slug" className={labelClass}>Web address</label>
          {info.baseDomain ? (
            <div className="flex items-center gap-2">
              <input id="b-slug" value={form.slug} disabled={!info.canChangeAddress} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} className={`${inputClass} ${!info.canChangeAddress ? 'opacity-60' : ''}`} />
              <span className="text-gray-600 dark:text-gray-300 whitespace-nowrap">.{info.baseDomain}</span>
            </div>
          ) : (
            <p className="text-sm text-gray-600 dark:text-gray-300">Gym addresses are not switched on for this installation.</p>
          )}
          {!info.canChangeAddress && info.baseDomain && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Changing your address is not enabled for your gym. Ask your platform administrator.</p>}
          {info.canChangeAddress && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Lowercase letters, numbers and hyphens. After a change, the old address keeps working for {info.redirectDays} days. Tell your staff and members the new link.</p>}
          {info.previousAddresses.length > 0 && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Still redirecting: {info.previousAddresses.map((p) => `${p.slug}.${info.baseDomain} (until ${new Date(p.until).toLocaleDateString()})`).join(', ')}</p>}
        </div>

        {origin && <p className="text-xs text-gray-500 dark:text-gray-400 truncate">Your address: {origin}</p>}

        <div className="flex items-center gap-3">
          <span className="rounded-xl px-4 py-2 font-semibold text-sm" style={{ backgroundImage: previewFill, color: `rgb(${inkFor(form.color || DEFAULT_ACCENT, form.color2)})` }}>Button preview</span>
          <span className="text-xs text-gray-500 dark:text-gray-400">How buttons and the selected menu item will look.</span>
        </div>

        {message && <div role="status" className={`text-sm ${message.ok ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}>{message.text}</div>}
        <button type="submit" disabled={busy || problems.length > 0} className="bg-accent-strong text-white rounded px-4 py-2 dark:bg-accent dark:text-accent-ink dark:font-semibold dark:hover:bg-accent-hover disabled:opacity-50">{busy ? 'Saving...' : 'Save'}</button>
      </form>
    </div>
  );
}
