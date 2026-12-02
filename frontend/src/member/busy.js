export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const hourLabel = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;
export const LEVEL = {
  quiet: { text: 'Quiet', tone: 'success' },
  moderate: { text: 'Moderate', tone: 'warn' },
  busy: { text: 'Busy', tone: 'danger' },
};
