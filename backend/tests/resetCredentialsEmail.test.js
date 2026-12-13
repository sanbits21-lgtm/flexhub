const { app, request, connect, disconnect, seedTenant, createMember, createSuperAdmin, auth, uniq } = require('./helpers');
const Member = require('../models/Member');
const LoginAttempt = require('../models/LoginAttempt');
const { outbox } = require('../utils/mailer');

// When someone else gives a person a new temporary password, the person is emailed their username and that password.
// ("Forgot password" is different: it emails a link, never a password; see forgotPassword.test.js.)

let t; let su;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mailsTo = (to) => outbox.filter((m) => m.to === to);
const staffLogin = (email, password) => request(app).post('/api/auth/login').send({ email, password });
const memberLogin = (identifier, password) => request(app).post('/api/member-auth/login').send({ identifier, password });

beforeAll(async () => {
  await connect();
  await LoginAttempt.deleteMany({});
  t = await seedTenant('credmail');
  su = await createSuperAdmin();
}, 120000);
afterAll(async () => { await LoginAttempt.deleteMany({}); await disconnect(); });
beforeEach(async () => { outbox.length = 0; await LoginAttempt.deleteMany({}); });

describe('owner reset by platform staff', () => {
  it('emails the owner their email-as-username and the new password, and says so in the reply', async () => {
    const res = await request(app).post(`/api/tenants/${t.tenant._id}/tenant-admins/${t.admin._id}/reset-password`).set(auth(su.token));
    expect(res.status).toBe(200);
    expect(res.body.emailed).toBe(true);
    const [mail] = mailsTo(t.admin.email);
    expect(mail.text).toContain(t.admin.email);
    expect(mail.text).toContain(res.body.password);
    expect(mail.text).toMatch(/change the password/i);
    expect(mail.text).toMatch(/Sign in: https?:\/\//);
    expect((await staffLogin(t.admin.email, res.body.password)).status).toBe(200);
  });
});

describe('staff reset by their gym', () => {
  it('emails a trainer their details', async () => {
    const res = await request(app).post(`/api/staff/${t.trainer._id}/reset-password`).set(auth(t.managerToken));
    expect(res.status).toBe(200);
    expect(res.body.emailed).toBe(true);
    const [mail] = mailsTo(t.trainer.email);
    expect(mail.text).toContain(t.trainer.email);
    expect(mail.text).toContain(res.body.password);
    expect((await staffLogin(t.trainer.email, res.body.password)).status).toBe(200);
  });

  it('each reset emails its own new password', async () => {
    const a = await request(app).post(`/api/staff/${t.trainer._id}/reset-password`).set(auth(t.managerToken));
    const b = await request(app).post(`/api/staff/${t.trainer._id}/reset-password`).set(auth(t.managerToken));
    const texts = mailsTo(t.trainer.email).map((m) => m.text);
    expect(texts[0]).toContain(a.body.password);
    expect(texts[1]).toContain(b.body.password);
    expect(a.body.password).not.toBe(b.body.password);
  });

  it('a refused reset (wrong gym, not signed in) sends nothing', async () => {
    const other = await seedTenant('credother');
    expect((await request(app).post(`/api/staff/${t.trainer._id}/reset-password`).set(auth(other.adminToken))).status).toBe(404);
    expect((await request(app).post(`/api/staff/${t.trainer._id}/reset-password`).send()).status).toBe(401);
    await sleep(200);
    expect(mailsTo(t.trainer.email)).toHaveLength(0);
  });
});

describe('member app access from the front desk', () => {
  it('emails a member with an email address their member ID and password', async () => {
    const email = `${uniq('mem')}@example.com`;
    const m = await createMember(t.managerToken, { branchId: t.branch._id.toString(), planId: t.plan._id.toString(), name: 'Mailed Member', phone: '9690000011' });
    await Member.updateOne({ _id: m._id }, { email });
    outbox.length = 0;
    const res = await request(app).post(`/api/members/${m._id}/app-access`).set(auth(t.managerToken));
    expect(res.status).toBe(200);
    expect(res.body.emailed).toBe(true);
    const [mail] = mailsTo(email);
    expect(mail.text).toContain(res.body.memberCode);
    expect(mail.text).toContain(res.body.password);
    expect((await memberLogin(res.body.memberCode, res.body.password)).status).toBe(200);
  });

  it('a member with no email address still gets the password on screen, and nothing is sent', async () => {
    const m = await createMember(t.managerToken, { branchId: t.branch._id.toString(), planId: t.plan._id.toString(), name: 'No Email', phone: '9690000012' });
    expect((await Member.findById(m._id)).email).toBeFalsy();
    outbox.length = 0;
    const res = await request(app).post(`/api/members/${m._id}/app-access`).set(auth(t.managerToken));
    expect(res.status).toBe(200);
    expect(res.body.emailed).toBeNull();
    expect(res.body.password).toBeTruthy();
    expect(outbox).toHaveLength(0);
  });
});

describe('"Forgot password" still never emails a password', () => {
  it('sends a link only', async () => {
    await request(app).post('/api/auth/forgot-password').send({ email: t.trainer.email });
    let mail;
    for (let i = 0; i < 100 && !mail; i += 1) { mail = mailsTo(t.trainer.email)[0]; if (!mail) await sleep(50); }
    expect(mail.text).toMatch(/token=[0-9a-f]{64}/);
    expect(mail.text).not.toMatch(/temporary password/i);
  });
});
