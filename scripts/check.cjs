const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
assert(/^\d+\.\d+\.\d+$/.test(version), 'VERSION must be semantic x.y.z');
if (process.env.GITHUB_REF_TYPE === 'tag') assert.equal(process.env.GITHUB_REF_NAME, 'v' + version, 'Tag must match VERSION');
for (const file of ['site.js', 'favorites.js', 'media.js', 'product.js', 'shop.js', 'cart.js', 'checkout.js', 'checkout-fees.js', 'commerce.js', 'address.js', 'account-orders.js', 'catalog.js', 'auth.js', 'auth-config.js', 'clock.js', 'donate.js', 'order.js', 'order-client.js', 'payment.js', 'payment-config.js', 'orders/api.js', 'orders/session.js', 'functions/api/orders/[[route]].js', 'tools/admin/images.mjs', 'tools/admin/public/app.js', 'tests/auth-browser.cjs']) {
  execFileSync(process.execPath, ['--check', path.join(root, file)]);
}
const pages = fs.readdirSync(root).filter(file => file.endsWith('.html'));
const origin = 'https://nijiehon.com';
const published = JSON.parse(fs.readFileSync(path.join(root, 'tools/admin/published.json'), 'utf8'));
const indexable = new Set(['index.html', 'products.html', 'research.html', 'terms.html', 'privacy.html', 'statement.html', 'design.html', 'usage-guides.html']);
const expectedRedirects = [];
for (const [items, prefix] of [[published.products, 'product'], [published.articles, 'guide']]) {
  for (const item of items) {
    const current = item.pageSlug ?? item.slug;
    const target = `${prefix}-${current}`;
    if (item.status === 'published') indexable.add(target + '.html');
    for (const alias of new Set([item.slug, ...(item.pageAliases || [])])) {
      if (alias === current) continue;
      const source = `${prefix}-${alias}`;
      assert(pages.includes(source + '.html'), `Missing redirect page: ${source}`);
      for (const entry of [source + '.html', source, source + '/']) expectedRedirects.push(`/${entry} /${target} 301`);
    }
  }
}
const redirects = fs.readFileSync(path.join(root, '_redirects'), 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
assert.deepEqual(redirects.sort(), expectedRedirects.sort(), 'Page redirects must point directly to the current URLs');
const canonical = file => `${origin}/${file === 'index.html' ? '' : file.slice(0, -5)}`;
const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
const sitemapUrls = Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), match => match[1]);
assert.deepEqual(sitemapUrls.sort(), Array.from(indexable, canonical).sort(), 'Sitemap must list each public canonical URL exactly once');
const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
assert(robots.split(/\r?\n/).includes(`Sitemap: ${origin}/sitemap.xml`), 'robots.txt must link to the production sitemap');
assert(pages.includes('404.html'), 'Cloudflare Pages requires a root 404.html for unmatched routes');
for (const file of indexable) assert(pages.includes(file), `Missing published page: ${file}`);
const brandParts = '<span class="brand-mark" aria-hidden="true">𒀭</span><span class="brand-wordmark">NIJIEHON</span>';
let fullPages = 0;
function checkReference(file, reference) {
  if (!reference || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(reference)) return;
  const target = reference.split(/[?#]/)[0];
  if (!target) return;
  const decoded = decodeURIComponent(target);
  let resolved = decoded.startsWith('/') ? path.resolve(root, '.' + decoded) : path.resolve(path.dirname(path.join(root, file)), decoded);
  assert(resolved === root || resolved.startsWith(root + path.sep), `Reference outside site: ${file} → ${target}`);
  if (!path.extname(resolved) && !fs.existsSync(resolved)) resolved += '.html';
  assert(fs.existsSync(resolved), `Missing resource: ${file} → ${target}`);
}
for (const file of pages) {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  for (const match of html.matchAll(/\b(?:src|href)="([^"]*)"/g)) checkReference(file, match[1]);
  for (const [, srcset] of html.matchAll(/\bsrcset="([^"]*)"/g)) {
    for (const candidate of srcset.split(',')) checkReference(file, candidate.trim().split(/\s+/)[0]);
  }
  const head = html.slice(0, html.indexOf('</head>'));
  const canonicals = Array.from(head.matchAll(/<link rel="canonical" href="([^"]+)">/g), match => match[1]);
  const noindex = Array.from(head.matchAll(/<meta name="robots" content="noindex">/g));
  if (indexable.has(file)) {
    assert.deepEqual(canonicals, [canonical(file)], `Wrong canonical URL: ${file}`);
    assert.match(head, /<meta name="description" content="[^"]+">/, `Missing description: ${file}`);
    assert.equal(noindex.length, 0, `Public page has noindex: ${file}`);
  } else {
    assert.equal(canonicals.length, 0, `Unexpected canonical URL: ${file}`);
    assert.equal(noindex.length, 1, `Expected one noindex tag: ${file}`);
  }
  if (html.includes('src="site.js"') || file === '404.html') {
    assert(html.includes('href="assets/brand.css"'), `Missing shared branding stylesheet: ${file}`);
    assert(html.includes(`<a class="brand" href="./">${brandParts}</a>`), `Wrong header branding: ${file}`);
  }
  if (!html.includes('src="site.js"')) continue;
  fullPages++;
  for (const marker of ['<summary>关于</summary><div>', '<b>关于</b>']) {
    const menu = html.split(marker)[1]?.split('</div>')[0] || '';
    assert.deepEqual([...menu.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(([, href, title]) => [href, title]),
      [['terms', '服务条款'], ['privacy', '隐私政策'], ['statement', '声明'], ['design', '设计规范']], `Unexpected About menu: ${file}`);
  }
  for (const marker of ['<summary>产品</summary><div>', '<b>产品</b>']) {
    const menu = html.split(marker)[1]?.split('</div>')[0] || '';
    assert(menu.includes('<a href="products">浏览产品</a>\n<a href="usage-guides">使用指南</a>'), `Missing Products guide link: ${file}`);
  }
  for (const script of ['auth-config.js', 'assets/vendor/supabase-2.119.2.js', 'auth.js']) assert(html.includes(`src="${script}"`), `Missing ${script}: ${file}`);
  assert(html.includes(`aria-label="网站版本 v${version}"`), `Wrong footer version: ${file}`);
  assert(html.includes('<p class="footer-copyright">NIJIEHON '), `Wrong footer branding: ${file}`);
  assert(!html.includes('前往邮箱登录演示'), `Legacy demo login: ${file}`);
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size, `Duplicate IDs: ${file}`);
}
const admin = fs.readFileSync(path.join(root, 'tools/admin/public/index.html'), 'utf8');
assert(admin.includes('href="/preview/assets/brand.css"') && admin.includes(`<div class="brand">${brandParts}</div>`), 'Wrong admin header branding');
for (const file of ['style.css', 'assets/brand.css', 'assets/fonts.css']) {
  const css = fs.readFileSync(path.join(root, file), 'utf8');
  for (const match of css.matchAll(/url\(["']?([^\s"')]+)["']?\)/g)) checkReference(file, match[1]);
}
assert(!fs.readFileSync(path.join(root, 'site.js'), 'utf8').includes('demoEmail'), 'Demo authentication must not return');
console.log(`PASS: v${version}; ${pages.length} HTML pages (${fullPages} shared layouts); ${sitemapUrls.length} canonical URLs; JavaScript syntax and local assets.`);
