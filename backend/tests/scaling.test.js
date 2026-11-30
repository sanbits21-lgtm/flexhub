// Things that matter when the server is busy: unique invoice numbers, password work off the main thread, and running several
// server processes that share one set of rate-limit counters. No database needed except where a test says so.
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const path = require('path');
const bcrypt = require('bcryptjs');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const request = require('supertest');
const passwords = require('../utils/passwords');
const { newInvoiceNumber } = require('../utils/invoiceNumber');
const { createCounters, serve, ClusterStore, sharedStore } = require('../utils/clusterRateStore');
const { workerCount } = require('../cluster');

describe('invoice numbers', () => {
  it('stay different when many are made within the same millisecond', () => {
    const made = Array.from({ length: 20000 }, newInvoiceNumber);
    expect(new Set(made).size).toBe(made.length);
    expect(made[0]).toMatch(/^INV-[0-9A-Z]+$/);
  });
});

describe('password hashing in threads', () => {
  it('writes ordinary bcrypt hashes and accepts ones written before', async () => {
    const hashed = await passwords.hash('correct horse 42');
    expect(await bcrypt.compare('correct horse 42', hashed)).toBe(true);
    expect(await passwords.compare('correct horse 42', bcrypt.hashSync('correct horse 42', 10))).toBe(true);
    expect(await passwords.compare('wrong', hashed)).toBe(false);
  });

  it('answers a crowd of sign-ins correctly, each with its own answer', async () => {
    const hashed = await passwords.hash('pw-right-1');
    const answers = await Promise.all(Array.from({ length: 24 }, (_, i) => passwords.compare(i % 3 === 0 ? 'pw-right-1' : `nope-${i}`, hashed)));
    expect(answers).toEqual(Array.from({ length: 24 }, (_, i) => i % 3 === 0));
  });

  it('leaves the main thread free while it works', async () => {
    const hashed = await passwords.hash('busy');
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 5);
    const started = Date.now();
    await Promise.all(Array.from({ length: 12 }, () => passwords.compare('busy', hashed)));
    clearInterval(timer);
    // On the main thread bcrypt would hold timers back for most of this time.
    expect(ticks).toBeGreaterThan((Date.now() - started) / 5 / 3);
  });

  it('rejects things that are not text, as bcrypt does', async () => {
    await expect(passwords.compare(undefined, 'x')).rejects.toThrow();
    await expect(passwords.hash(undefined)).rejects.toThrow();
  });

  it('can be switched off', async () => {
    process.env.PASSWORD_THREADS = '0';
    try {
      expect(passwords.threadCount()).toBe(0);
    } finally { delete process.env.PASSWORD_THREADS; }
  });
});

describe('how many server processes', () => {
  it('is one unless asked for more', () => {
    for (const v of [undefined, '', '0', '1', '-3', 'lots']) expect(workerCount(v)).toBe(1);
    expect(workerCount('4')).toBe(4);
    expect(workerCount('500')).toBe(32);
    expect(workerCount('auto')).toBeGreaterThanOrEqual(1);
  });
});

describe('shared rate-limit counters', () => {
  it('start again after the window', () => {
    let t = 1000;
    const c = createCounters(() => t);
    expect(c.increment('a', 100).totalHits).toBe(1);
    expect(c.increment('a', 100).totalHits).toBe(2);
    c.decrement('a');
    expect(c.increment('a', 100).totalHits).toBe(2);
    t += 101;
    expect(c.increment('a', 100).totalHits).toBe(1);
    t += 101;
    c.sweep();
    expect(c.size()).toBe(0);
  });

  it('are not used outside a cluster', () => expect(sharedStore('api')).toEqual({}));

  it('hold one limit across two processes', async () => {
    // Two apps stand in for two workers; messages go to one set of counters and back, as between real processes.
    const counters = createCounters();
    const channel = new EventEmitter();
    channel.isConnected = () => true;
    channel.send = (reply) => setImmediate(() => process.emit('message', reply));
    serve(channel, counters);
    const toPrimary = { send: (m) => setImmediate(() => channel.emit('message', m)) };
    const worker = () => {
      const app = express();
      app.use(rateLimit({ windowMs: 60000, max: 4, store: new ClusterStore('login', toPrimary), validate: false }));
      app.get('/', (req, res) => res.send('ok'));
      return app;
    };
    const [one, two] = [worker(), worker()];
    const statuses = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await request(i % 2 ? one : two).get('/')).status);
    expect(statuses).toEqual([200, 200, 200, 200, 429, 429]);
    process.removeAllListeners('message');
  });
});

describe('a real server with two processes', () => {
  const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
  const get = (port, url) => new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: url, agent: false }, (res) => { res.resume(); res.on('end', () => resolve(res)); });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('timeout')));
  });
  const { testUri } = require('./helpers');
  let child; let out = ''; let port;

  const until = async (check, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (check()) return; await new Promise((r) => setTimeout(r, 200)); }
    throw new Error(`timed out. Server said:\n${out}`);
  };

  beforeAll(async () => {
    port = await freePort();
    child = spawn(process.execPath, ['server.js'], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, NODE_ENV: 'test', FORCE_RATE_LIMIT: 'on', CLUSTER_WORKERS: '2', PORT: String(port), MONGODB_URI: testUri(), JWT_SECRET: 'x'.repeat(40), EXPIRY_NOTICES: 'off', WHATSAPP_AUTO: 'off', ALERTS: 'off', SUPER_ADMIN_EMAIL: '' },
    });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    await until(() => (out.match(/Server running on port/g) || []).length === 2, 60000);
  }, 70000);

  afterAll(() => { if (child && child.exitCode === null) child.kill(); });

  it('answers, counting every request against one limit', async () => {
    expect((await get(port, '/health')).statusCode).toBe(200);
    const left = [];
    for (let i = 0; i < 6; i += 1) left.push(Number((await get(port, '/api/nothing-here')).headers['ratelimit-remaining']));
    // One shared count goes down by one each time; two separate counts would repeat numbers.
    expect(left).toEqual([299, 298, 297, 296, 295, 294]);
  }, 30000);
});
