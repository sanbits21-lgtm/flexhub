// Serves the built website (frontend/dist).
const path = require('path');
const express = require('express');

const YEAR = 'public, max-age=31536000, immutable';

/**
 * Files under assets/ carry a fingerprint of their contents in the name (the build does that), so a browser may keep them for good
 * and never ask again. Everything else keeps its name from one release to the next and is checked each time. The service worker in
 * particular: a stale copy would keep serving its old bundle and people would never get a new release.
 */
const websiteFiles = (dist) => {
  const router = express.Router();
  const assets = path.join(dist, 'assets') + path.sep;
  router.use(express.static(dist, {
    setHeaders: (res, filePath) => {
      if (filePath.startsWith(assets)) res.setHeader('Cache-Control', YEAR);
      else if (path.basename(filePath) === 'sw.js') res.setHeader('Cache-Control', 'no-cache');
    },
  }));
  // A file that is not there (an earlier release's, asked for by a tab left open) is a 404. Answering with the home page instead
  // would hand the browser a web page where it expects a script.
  router.use('/assets', (req, res) => res.status(404).set('Cache-Control', 'no-store').type('text/plain').send('Not found'));
  return router;
};

module.exports = { websiteFiles };
