// Video links on workout exercises. Only YouTube is accepted: the apps embed the player, and a link to anywhere else shown inside a
// gym's app would be a way to send members to any site at all.
const ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);

/** The video's id from any of the usual forms of a YouTube address, or null. */
const youtubeId = (value) => {
  if (typeof value !== 'string') return null;
  let url;
  const text = value.trim();
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') [id] = path;
  else if (HOSTS.has(host)) {
    if (path[0] === 'watch') id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live'].includes(path[0])) [, id] = path;
  }
  return id && ID.test(id) ? id : null;
};

/** The one form that is stored, whatever was pasted. */
const youtubeUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

module.exports = { youtubeId, youtubeUrl };
