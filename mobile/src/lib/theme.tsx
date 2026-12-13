import { createContext, Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { View, useColorScheme } from 'react-native';
import { store } from './storage';

export type Scheme = 'dark' | 'light';
/** What the person chose. Dark unless they say otherwise; 'system' follows the phone. */
export type Appearance = 'dark' | 'light' | 'system';
const PREF_KEY = 'flexhub.appearance';

// Pulse: olive-black by default, warm paper and ink in light. Lime is the one accent, used as a *fill*; `link` is the
// readable-on-surface version. Same values as the web app (frontend/src/index.css).
const dark = {
  bg: '#14180F',
  card: '#1C2016',
  surface2: '#262B1E',
  line: 'rgba(255,255,255,0.08)',
  lineStrong: 'rgba(255,255,255,0.18)',
  ink: '#F4F5EF',
  muted: '#C2CAB2',
  faint: '#98A18A',
  accent: '#B6F23C',
  accentInk: '#14180F',
  accentSoft: 'rgba(182,242,60,0.12)',
  link: '#B6F23C',
  brand: '#B6F23C',
  success: '#3DDC97',
  successSoft: 'rgba(61,220,151,0.14)',
  warn: '#FFB547',
  warnSoft: 'rgba(255,181,71,0.14)',
  danger: '#FF6B7A',
  dangerSoft: 'rgba(255,107,122,0.14)',
  info: '#7AA2FF',
  infoSoft: 'rgba(122,162,255,0.14)',
  violet: '#A596FF',
  overlay: 'rgba(0,0,0,0.65)',
  tabBar: '#0B0F07',
  gradA: '#B6F23C',
  gradB: '#B6F23C',
  gradInk: '#14180F',
};

const light: typeof dark = {
  bg: '#F4F5EF',
  card: '#FFFFFF',
  surface2: '#ECEEE5',
  line: '#DDE0D3',
  lineStrong: 'rgba(20,24,15,0.24)',
  ink: '#14180F',
  muted: '#545B4A',
  faint: '#5F6753',
  accent: '#B6F23C',
  accentInk: '#14180F',
  accentSoft: 'rgba(110,160,0,0.14)',
  link: '#3F6A00',
  brand: '#14180F',
  success: '#0A7A4B',
  successSoft: 'rgba(10,122,75,0.12)',
  warn: '#8A4B00',
  warnSoft: 'rgba(138,75,0,0.12)',
  danger: '#B3261E',
  dangerSoft: 'rgba(179,38,30,0.10)',
  info: '#2F5FD0',
  infoSoft: 'rgba(47,95,208,0.10)',
  violet: '#6A55E0',
  overlay: 'rgba(20,24,15,0.45)',
  tabBar: '#FFFFFF',
  gradA: '#B6F23C',
  gradB: '#B6F23C',
  gradInk: '#14180F',
};

const PALETTES = { dark, light };
let current: Scheme = 'dark';

// `colors` always reads the live palette. ThemeProvider remounts the tree when the scheme
// changes, so plain `colors.x` reads at render time are always current: no hook needed.
export const colors = new Proxy({} as typeof dark, {
  get: (_t, key: string) => PALETTES[current][key as keyof typeof dark],
});

export const isDark = () => current === 'dark';

type AppearanceCtx = { appearance: Appearance; setAppearance: (a: Appearance) => void };
const AppearanceContext = createContext<AppearanceCtx>({ appearance: 'dark', setAppearance: () => {} });
export const useAppearance = () => useContext(AppearanceContext);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [appearance, setAppearanceState] = useState<Appearance>('dark');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    store.get(PREF_KEY).then((v) => { if (v === 'light' || v === 'system' || v === 'dark') setAppearanceState(v); }).catch(() => {}).finally(() => setLoaded(true));
  }, []);

  const scheme: Scheme = appearance === 'system' ? (system === 'light' ? 'light' : 'dark') : appearance;
  current = scheme;

  const value = useMemo<AppearanceCtx>(() => ({
    appearance,
    setAppearance: (a) => { setAppearanceState(a); store.set(PREF_KEY, a).catch(() => {}); },
  }), [appearance]);

  // Wait for the saved choice so a light-mode user does not see a dark flash on every launch.
  if (!loaded) return <View style={{ flex: 1, backgroundColor: PALETTES.dark.bg }} />;
  return <AppearanceContext.Provider value={value}><Fragment key={scheme}>{children}</Fragment></AppearanceContext.Provider>;
}

export const radius = { sm: 10, md: 14, lg: 20, xl: 28, pill: 999 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 };
