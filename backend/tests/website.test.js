const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { websiteFiles } = require('../utils/website');

describe('serving the built website', () => {
  let dist; let app;
  beforeAll(() => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'assets', 'index-Ab12Cd34.js'), 'console.log(1)');
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html>');
    fs.writeFileSync(path.join(dist, 'sw.js'), '// worker');
    app = express();
    app.use(websiteFiles(dist));
    app.get('*', (req, res) => res.send('the page'));
  });
  afterAll(() => fs.rmSync(dist, { recursive: true, force: true }));

  it('lets browsers keep fingerprinted files for a year without asking again', async () => {
    const res = await request(app).get('/assets/index-Ab12Cd34.js');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('has browsers check the page and the service worker every time', async () => {
    expect((await request(app).get('/index.html')).headers['cache-control']).toBe('public, max-age=0');
    expect((await request(app).get('/sw.js')).headers['cache-control']).toBe('no-cache');
  });

  it('answers a missing asset with 404, not the home page, and does not let that be remembered', async () => {
    const res = await request(app).get('/assets/index-OLD00000.js');
    expect(res.status).toBe(404);
    expect(res.headers['cache-control']).toBe('no-store');
    expect((await request(app).get('/members')).text).toBe('the page');
  });
});
