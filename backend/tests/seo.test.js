const fs = require('fs');
const path = require('path');
const { app, request, connect, disconnect, seedTenant } = require('./helpers');

const BASE = 'seo-test.example';
let t;
beforeAll(async () => { process.env.BASE_DOMAIN = BASE; await connect(); t = await seedTenant('seo'); }, 120000);
afterAll(async () => { delete process.env.BASE_DOMAIN; await disconnect(); });
const main = (p) => request(app).get(p).set('Host', BASE);
const gym = (p) => request(app).get(p).set('Host', `${t.tenant.slug}.${BASE}`);

describe('llms.txt', () => {
  it('is a real text file on the main address, and says only what the page says', async () => {
    const res = await main('/llms.txt');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    expect(res.text).toMatch(/^# FitzyClub/);
    expect(res.text).toContain('https://fitzyclub.com/signup');
    expect(res.text).not.toMatch(/<html|\[ADD/i); // not the app's page, and no unfilled placeholder
  });
  it('is not served on a gym address', async () => {
    expect((await gym('/llms.txt')).status).toBe(404);
  });
});

describe('robots.txt', () => {
  it('keeps login and dashboard out, welcomes the named AI crawlers, and lists the sitemap', async () => {
    const { text } = await main('/robots.txt');
    expect(text).toMatch(/Disallow: \/login/);
    expect(text).toMatch(/Disallow: \/dashboard/);
    expect(text).toMatch(/Allow: \/signup/);
    for (const bot of ['ClaudeBot', 'GPTBot', 'OAI-SearchBot', 'PerplexityBot', 'Google-Extended', 'Bingbot']) {
      expect(text).toMatch(new RegExp(`User-agent: ${bot}\nAllow: /\n`));
    }
    expect(text).toMatch(/Sitemap: https?:\/\/.*\/sitemap\.xml/);
  });
  it('still blocks everything on a gym address', async () => {
    expect((await gym('/robots.txt')).text).toMatch(/Disallow: \/\n/);
  });
});

describe('the landing page head', () => {
  let html;
  beforeAll(async () => { html = (await main('/')).text; });
  it('has full addresses for the share image, canonical and url, and no leftover placeholder', () => {
    const origin = `http://${BASE}`;
    expect(html).toContain(`<link rel="canonical" href="${origin}/">`);
    expect(html).toContain(`<meta property="og:url" content="${origin}/">`);
    expect(html).toContain(`<meta property="og:image" content="${origin}/landing/img/dashboard.jpg">`);
    expect(html).toContain(`<meta name="twitter:image" content="${origin}/landing/img/dashboard.jpg">`);
    expect(html).toMatch(/<meta name="twitter:title"/);
    expect(html).not.toContain('__ORIGIN__');
  });
  it('has valid structured data, and its FAQ is the FAQ on the page', () => {
    const json = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1];
    const graph = JSON.parse(json)['@graph'];
    expect(graph.map((n) => n['@type'])).toEqual(['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage']);
    const questions = graph[3].mainEntity;
    expect(questions).toHaveLength(7);
    const visible = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ');
    for (const q of questions) {
      expect(visible).toContain(q.name);
      expect(visible).toContain(q.acceptedAnswer.text);
    }
    expect(json).not.toMatch(/AggregateRating|Review|"offers"/); // nothing marked up that is not shown or confirmed
  });
  it('still has the one h1', () => {
    expect((html.match(/<h1[ >]/g) || []).length).toBe(1);
  });
});

const hasApp = fs.existsSync(path.join(__dirname, '../../frontend/dist/index.html'));
(hasApp ? describe : describe.skip)('the web app pages', () => {
  it('/signup can be indexed, with its own title, description and canonical', async () => {
    const res = await main('/signup');
    expect(res.status).toBe(200);
    expect(res.headers['x-robots-tag']).toBeUndefined();
    expect(res.text).toContain("<title>Start your gym's free trial | FitzyClub</title>");
    expect(res.text).toMatch(/<meta name="description" content="Register your gym/);
    expect(res.text).toContain(`<link rel="canonical" href="http://${BASE}/signup" />`);
  });
  it('login, dashboard and unknown addresses are noindex', async () => {
    for (const p of ['/login', '/dashboard', '/members', '/nope-xyz']) {
      const res = await main(p);
      expect(res.status).toBe(200);
      expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    }
  });
  it('a gym address is noindex everywhere, including /signup', async () => {
    expect((await gym('/signup')).headers['x-robots-tag']).toBe('noindex, nofollow');
  });
  it('a missing file is a real 404, not the app page', async () => {
    for (const p of ['/wp-login.php', '/missing.txt', '/ads.xml']) {
      const res = await main(p);
      expect(res.status).toBe(404);
      expect(res.text).not.toContain('<div id="root">');
    }
  });
  it('real files still work', async () => {
    expect((await main('/favicon.svg')).status).toBe(200);
    expect((await main('/sitemap.xml')).status).toBe(200);
    expect((await main('/robots.txt')).status).toBe(200);
  });
});
