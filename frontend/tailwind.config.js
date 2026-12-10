/** @type {import('tailwindcss').Config} */
// `gray` is remapped (not a new name) so every existing gray-* / dark:gray-* class picks up the same olive-tinted surfaces,
// read from CSS variables so a gym can set its own page colours (utils/brand.js). Defaults live in index.css.
// The surfaces:
// dark theme 950 = menu and top bar, 900 = page, 800 = card, 700 = lines/hover; light theme 50 = page, 200 = lines.
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        gray: Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((n) => [n, `rgb(var(--gray-${n}) / <alpha-value>)`])),
        white: 'rgb(var(--white) / <alpha-value>)',
        accent: { DEFAULT: 'rgb(var(--accent) / <alpha-value>)', strong: 'rgb(var(--accent-strong) / <alpha-value>)', hover: 'rgb(var(--accent-hover) / <alpha-value>)', ink: 'rgb(var(--accent-ink) / <alpha-value>)' },
        red: { 400: '#FF6B7A' },
        green: { 400: '#3DDC97' },
        amber: { 400: '#FFB547' },
      },
      borderRadius: { lg: '0.75rem', xl: '1rem', '2xl': '1.5rem' },
      fontFamily: {
        sans: ['"Geist Sans"', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        headline: ['"Space Grotesk"', '"Geist Sans"', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
