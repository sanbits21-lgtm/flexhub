// The video id from a link the server has already checked and stored (https://www.youtube.com/watch?v=...). Anything else: none.
export const videoId = (url?: string | null) => /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/.exec(url || '')?.[1] ?? null;
