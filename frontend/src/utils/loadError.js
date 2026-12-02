// Was this error a page's code failing to arrive (offline, or the file was replaced by a new release while this tab stayed open)?
// Browsers each word it differently.
const PATTERNS = [
  /failed to fetch dynamically imported module/i, // Chrome, Edge
  /error loading dynamically imported module/i, // Firefox
  /importing a module script failed/i, // Safari
  /unable to preload css/i, // Vite, for a page's stylesheet
];

export const isLoadError = (error) => PATTERNS.some((p) => p.test(String(error?.message || '')));
