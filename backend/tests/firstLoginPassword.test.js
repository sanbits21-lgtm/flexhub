const { app, request, connect, disconnect, login, PASSWORD, uniq, auth } = require('./helpers');
const User = require('../models/User');
const { outbox } = require('../utils/mailer');

// A gym created from the Onboard form gets a random temporary password by email. It works as it is; changing it is encouraged, not forced.

let superAdmin;
beforeAll(async () => {
  await connect();
  const email = `${uniq('super')}@example.com`;
  await User.create({ name: 'Super', email, phone: '9000000000', password: PASSWORD, role: 'super-admin' });
  superAdmin = { token: await login(email) };
}, 60000);
afterAll(disconnect);
beforeEach(() => { outbox.length = 0; });

const payload = (label, admin = {}) => {
  const slug = uniq(label);
  return {
    name: `${label} Gym`, slug, contactEmail: `${slug}@example.com`, maxBranches: 1,
    admin: { name: `${label} owner`, email: `owner-${slug}@example.com`, phone: '9000000077', ...admin },
  };
};
const onboard = (body) => request(app).post('/api/tenants').set(auth(superAdmin.token)).send(body);
const tempPasswordFrom = (to) => outbox.filter((m) => m.to === to).pop()?.text.match(/temporary password (\S+)\./)?.[1];
const signIn = (email, password) => request(app).post('/api/auth/login').send({ email, password });

describe('onboarding a gym without a password', () => {
  it('emails a random password and never returns it', async () => {
    const body = payload('Welcome');
    const res = await onboard(body);
    expect(res.status).toBe(201);
    expect(res.body.welcomeEmailSent).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/password"?:\s*"[^"]/i);
    const mail = outbox.find((m) => m.to === body.admin.email);
    expect(mail.subject).toMatch(/Welcome/);
    expect(mail.text).toMatch(/Sign in: https?:\/\/\S+\/login/);   // a link to the sign-in page
    expect(mail.text).toMatch(/change it after you sign in/i);
    const pw = tempPasswordFrom(body.admin.email);
    expect(pw).toHaveLength(12);
    const owner = await User.findOne({ email: body.admin.email });
        expect(owner.role).toBe('tenant-admin');
  });

  it('makes a different password for every gym', async () => {
    const a = payload('PwA'); const b = payload('PwB');
    await onboard(a); await onboard(b);
    expect(tempPasswordFrom(a.admin.email)).not.toBe(tempPasswordFrom(b.admin.email));
  });

  it('refuses a bad admin email, and nothing is sent', async () => {
    const body = payload('Bad', { email: 'not-an-email' });
    const res = await onboard(body);
    expect(res.status).toBe(400);
    expect(outbox).toHaveLength(0);
  });

  it('refuses a taken address without sending an email', async () => {
    const body = payload('Dup');
    await onboard(body);
    outbox.length = 0;
    const again = await onboard({ ...body, admin: { ...body.admin, email: `second-${body.slug}@example.com` } });
    expect(again.status).toBe(409);
    expect(outbox).toHaveLength(0);
  });
});

describe('signing in with the emailed temporary password', () => {
  let body; let pw;
  beforeEach(async () => {
    body = payload('First');
    await onboard(body);
    pw = tempPasswordFrom(body.admin.email);
  });

  it('works, and the owner is not forced to change it: the app is fully usable', async () => {
    const res = await signIn(body.admin.email, pw);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('tenant-admin');
    expect((await request(app).get('/api/members').set(auth(res.body.token))).status).toBe(200);
    expect((await request(app).get('/api/branches').set(auth(res.body.token))).status).toBe(200);
  });

  it('keeps working on later sign-ins until they choose to change it', async () => {
    expect((await signIn(body.admin.email, pw)).status).toBe(200);
    expect((await signIn(body.admin.email, pw)).status).toBe(200);
  });

  it('refuses a wrong password', async () => {
    expect((await signIn(body.admin.email, 'wrong-password-1')).status).toBe(401);
  });

  it('can be changed whenever they like: the old one then stops and the new one works', async () => {
    const token = (await signIn(body.admin.email, pw)).body.token;
    const changed = await request(app).post('/api/auth/change-password').set(auth(token)).send({ currentPassword: pw, newPassword: 'A-Brand-New-Pass-77' });
    expect(changed.status).toBe(200);
    expect((await signIn(body.admin.email, pw)).status).toBe(401);
    expect((await signIn(body.admin.email, 'A-Brand-New-Pass-77')).status).toBe(200);
  });

  it('refuses a weak new password or the wrong current one', async () => {
    const token = (await signIn(body.admin.email, pw)).body.token;
    const change = (currentPassword, newPassword) => request(app).post('/api/auth/change-password').set(auth(token)).send({ currentPassword, newPassword });
    expect((await change(pw, 'short')).status).toBe(400);
    expect((await change(pw, 'password123')).status).toBe(400);
    expect((await change('not-the-one-1', 'A-Brand-New-Pass-77')).status).toBe(400);
    expect((await signIn(body.admin.email, pw)).status).toBe(200); // unchanged
  });
});

describe('other ways of creating accounts are unchanged', () => {
  it('a script that passes a password gets it, with no email', async () => {
    const body = payload('Scripted', { password: 'Orchid-Lantern-47!' });
    const res = await onboard(body);
    expect(res.status).toBe(201);
    expect(res.body.welcomeEmailSent).toBeNull();
    expect(outbox.find((m) => m.to === body.admin.email)).toBeUndefined();
    const signedIn = await signIn(body.admin.email, 'Orchid-Lantern-47!');
    expect(signedIn.status).toBe(200);
    expect((await request(app).get('/api/members').set(auth(signedIn.body.token))).status).toBe(200);
  });

  it('a script-supplied easy password is still refused', async () => {
    const res = await onboard(payload('Easy', { password: 'password123' }));
    expect(res.status).toBe(400);
  });

  it('people who were never flagged (super admin) sign in and work as before', async () => {
    expect((await request(app).get('/api/tenants').set(auth(superAdmin.token))).status).toBe(200);
  });
});
