import test from 'node:test';
import assert from 'node:assert/strict';
import { videoId } from './youtube.js';

test('reads the id from a stored video link', () => {
  assert.equal(videoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
});

test('plays nothing for anything else', () => {
  for (const url of ['', undefined, 'https://evil.example/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&autoplay=1', 'https://www.youtube.com/watch?v=short']) {
    assert.equal(videoId(url), null);
  }
});
