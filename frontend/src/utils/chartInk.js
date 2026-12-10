// Axis, grid and tooltip colours for the current theme. Charts draw with raw colours, not Tailwind classes, so they read the same
// CSS variables the rest of the interface uses (a gym's own page colours included) when they draw.
const rgb = (name, fallback) => `rgb(${(getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback).split(/\s+/).join(',')})`;

export const chartInk = (theme) => (theme === 'dark'
  ? { muted: rgb('--gray-300', '194 202 178'), grid: rgb('--gray-700', '52 58 44'), tooltip: rgb('--gray-800', '25 29 19'), border: rgb('--gray-600', '66 73 56'), cursor: rgb('--gray-800', '25 29 19') }
  : { muted: rgb('--gray-500', '101 109 88'), grid: rgb('--gray-200', '222 230 206'), tooltip: rgb('--white', '255 255 255'), border: rgb('--gray-300', '194 202 178'), cursor: rgb('--gray-100', '236 240 223') });
