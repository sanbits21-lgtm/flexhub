/** @type {import('tailwindcss').Config} */
// `gray` is remapped (not a new name) so every existing gray-* / dark:gray-* class picks up the same olive-tinted surfaces:
// dark theme 950 = menu and top bar, 900 = page, 800 = card, 700 = lines/hover; light theme 50 = page, 200 = lines.
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        gray: {
          50: '#F7FBEB', 100: '#ECF0DF', 200: '#DEE6CE', 300: '#C2CAB2', 400: '#98A18A',
          500: '#656D58', 600: '#424938', 700: '#343A2C', 800: '#191D13', 900: '#11150B', 950: '#0B0F07',
        },
        accent: { DEFAULT: 'rgb(var(--accent) / <alpha-value>)', strong: 'rgb(var(--accent-strong) / <alpha-value>)', hover: 'rgb(var(--accent-hover) / <alpha-value>)', ink: 'rgb(var(--accent-ink) / <alpha-value>)' },
        red: { 400: '#FF6B7A' },
        green: { 400: '#3DDC97' },
        amber: { 400: '#FFB547' },
      },
      borderRadius: { xl: '0.75rem', '2xl': '1rem' },
      fontFamily: {
        sans: ['"Geist Sans"', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        headline: ['"Space Grotesk"', '"Geist Sans"', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
