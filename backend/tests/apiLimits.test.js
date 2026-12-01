// How many requests are accepted: each signed-in person has their own allowance, signed-out requests share one per address,
// and one ceiling covers everything from an address. The whole file runs with rate limiting on (set before the app loads).
process.env.FORCE_RATE_LIMIT = 'on';
const express = require('express');
const jwt = require('jsonwebtoken');
const { app, request, connect, disconnect, seedTenant, auth, PASSWORD } = require('./helpers');
const { apiLimits } = require('../utils/apiLimits');

// A small app with small allowances, so the edges can be reached in a few requests.
const small = ({ anonymous = 3, perPerson = 5, perAddress = 14 } = {}) => {
  const saved = { ...process.env };
  Object.assign(process.env, { RATE_LIMIT_ANONYMOUS: String(anonymous), RATE_LIMIT_PER_PERSON: String(perPerson), RATE_LIMIT_PER_ADDRESS: String(perAddress) });
  const a = express();
  a.set('trust proxy', 1);
  a.use('/api', ...apiLimits());
  a.use((req, res) => res.json({ ok: true }));
  ['RATE_LIMIT_ANONYMOUS', 'RATE_LIMIT_PER_PERSON', 'RATE_LIMIT_PER_ADDRESS'].forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
  return a;
};
const token = (id, extra = {}, options = { expiresIn: '5m' }) => jwt.sign({ id, actorType: 'user', ...extra }, process.env.JWT_SECRET, options);
const many = async (a, n, { as, from = '203.0.113.1', path = '/api/things' } = {}) => {
  const codes = [];
  for (let i = 0; i < n; i += 1) {
    const r = request(a).get(path).set('X-Forwarded-For', from);
    if (as) r.set('Authorization', `Bearer ${as}`);
    codes.push((await r).status);
  }
  return codes;
};
const ok = (codes) => codes.filter((c) => c === 200).length;

describe('the allowances', () => {
  beforeAll(() => { process.env.JWT_SECRET = process.env.JWT_SECRET || 'limit-test-secret-limit-test-secret'; });

  it('signed-out requests share one allowance per address', async () => {
    const a = small();
    expect(await many(a, 5)).toEqual([200, 200, 200, 429, 429]);
    expect(await many(a, 1, { from: '203.0.113.2' })).toEqual([200]);
  });

  it('each signed-in person has their own, even from the same address', async () => {
    const a = small();
    expect(ok(await many(a, 7, { as: token('person-a') }))).toBe(5);
    expect(ok(await many(a, 5, { as: token('person-b') }))).toBe(5);
    // a member with the same id as a staff user is someone else
    expect(ok(await many(a, 1, { as: token('person-a', { actorType: 'member' }) }))).toBe(1);
  });

  it('running out as one person does not stop signed-out requests or other people', async () => {
    const a = small();
    await many(a, 6, { as: token('busy') });
    expect(await many(a, 1)).toEqual([200]);
    expect(await many(a, 1, { as: token('calm') })).toEqual([200]);
  });

  it('a new token for the same person does not start a new allowance', async () => {
    const a = small();
    await many(a, 5, { as: token('same', { sid: '1' }) });
    expect(await many(a, 1, { as: token('same', { sid: '2' }) })).toEqual([429]);
  });

  it('a forged, expired or other kind of token counts as signed out', async () => {
    const a = small();
    const forged = jwt.sign({ id: 'x1', actorType: 'user' }, 'not-the-secret');
    const expired = token('x2', {}, { expiresIn: -10 });
    const pass = jwt.sign({ sub: 'x3', purpose: 'checkin' }, process.env.JWT_SECRET);
    const codes = [];
    for (const as of [forged, expired, pass, 'nonsense']) codes.push(...await many(a, 1, { as }));
    expect(codes).toEqual([200, 200, 200, 429]); // all four drew on the one signed-out allowance of three
  });

  it('everything from one address stops at the ceiling, however many people it claims to be', async () => {
    const a = small({ perAddress: 8 });
    const codes = [];
    for (let i = 0; i < 12; i += 1) codes.push(...await many(a, 1, { as: token(`crowd-${i}`) }));
    expect(ok(codes)).toBe(8);
    expect(await many(a, 1, { as: token('somewhere-else'), from: '203.0.113.9' })).toEqual([200]);
  });

  it("WhatsApp's delivery reports are held to the ceiling only", async () => {
    const a = small({ perAddress: 8 });
    const codes = await many(a, 10, { path: '/api/whatsapp/hook/abc' });
    expect(ok(codes)).toBe(8);
  });

  it('says how to wait when it refuses', async () => {
    const a = small({ anonymous: 1 });
    await many(a, 1);
    const r = await request(a).get('/api/things').set('X-Forwarded-For', '203.0.113.1');
    expect(r.status).toBe(429);
    expect(r.body.message).toMatch(/wait a few minutes/);
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('on the real server', () => {
  let t;
  beforeAll(async () => { await connect(); t = await seedTenant('limits'); }, 90000);
  afterAll(async () => { await disconnect(); });

  it('gives a signed-in person the larger allowance and a visitor the smaller one', async () => {
    expect((await request(app).get('/api/auth/me').set(auth(t.managerToken))).headers['ratelimit-limit']).toBe('600');
    expect((await request(app).get('/api/auth/me')).headers['ratelimit-limit']).toBe('300');
  });

  it('does not count successful session renewals against the refresh limit, but does count refused ones', async () => {
    const login = await request(app).post('/api/auth/login').set('X-Client', 'native').send({ email: t.admin.email, password: PASSWORD });
    let { refreshToken } = login.body;
    const left = [];
    for (let i = 0; i < 3; i += 1) {
      const r = await request(app).post('/api/auth/refresh').set('X-Client', 'native').send({ refreshToken });
      expect(r.status).toBe(200);
      refreshToken = r.body.refreshToken;
      left.push(r.headers['ratelimit-remaining']);
    }
    expect(left).toEqual(['119', '119', '119']);
    // Refused attempts do count: each one leaves one fewer. (Not run all the way to 120: the count going down is the point.)
    const refused = [];
    for (let i = 0; i < 3; i += 1) {
      const r = await request(app).post('/api/auth/refresh').set('X-Client', 'native').send({ refreshToken: `guess-${i}` });
      refused.push(`${r.status}:${r.headers['ratelimit-remaining']}`);
    }
    // (the three successful renewals above gave their places back, so guessing starts from the full 120)
    expect(refused).toEqual(['401:119', '401:118', '401:117']);
  }, 60000);
});
