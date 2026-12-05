// Class names shared by the dashboards, so every card, heading and badge looks the same.
export const surface = 'rounded-xl border border-gray-200 bg-white dark:border-gray-600 dark:bg-gray-800';
export const card = `${surface} p-5 sm:p-6`;
export const inner = 'rounded-lg border border-gray-200 bg-gray-100/60 dark:border-gray-600 dark:bg-gray-700/40';
export const heading = 'font-headline text-lg font-semibold tracking-tight text-gray-900 dark:text-gray-100';
export const muted = 'text-[13px] leading-snug text-gray-500 dark:text-gray-300';
export const textLink = 'shrink-0 text-xs font-medium text-accent-strong hover:underline dark:text-accent';
export const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-900 transition hover:border-accent-strong dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 dark:hover:border-accent';
export const primaryButton = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-accent-strong px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 dark:bg-accent dark:text-accent-ink';

const PILLS = {
  accent: 'bg-accent-strong/15 text-accent-strong dark:bg-accent/20 dark:text-accent',
  amber: 'bg-amber-500/15 text-amber-800 dark:bg-amber-400/20 dark:text-amber-300',
  red: 'bg-[#FFDAD6] text-[#93000A] dark:bg-[#93000A] dark:text-[#FFDAD6]',
  gray: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-200',
};
export const pill = (tone = 'accent') => `inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${PILLS[tone] || PILLS.gray}`;
