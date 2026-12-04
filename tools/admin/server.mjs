import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collections, compareArticles, detail, imagePath, normalizeCheckoutFees, normalizePoster, normalizeRecord, pageRedirects, recordImages, render, snapshot, verifyArticleCover, webCatalog } from './content.mjs';
import { ordersApi } from '../../orders/api.js';
import { verifiedOrderUser } from '../../orders/session.js';
import { buildImageVariants, imageManifest, prepareImage, uploadRoles } from './images.mjs';
import { contentSlug, contentSlugs, pageRoute, pageSlugs, route } from './public/slug.js';
import { annotateCopy, copyFields, editCopy, pageBody, pageFile, sitePages } from './site-copy.mjs';
import { runtimeVersion } from './runtime.mjs';

const admin = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(admin, '../..');
const publishedPath = 'tools/admin/published.json';
const local = path.join(admin, '.local');
const draftFile = path.join(local, 'draft.json');
const port = Number(process.env.NIJIEHON_ADMIN_PORT || 5621);
const origin = `http://127.0.0.1:${port}`;
const loadedRuntime = runtimeVersion();
const hash = content => createHash('sha256').update(content).digest('hex');
const json = data => `${JSON.stringify(data, null, 2)}\n`;
const readSite = file => readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' };
const adminFiles = new Map([['/', 'index.html'], ['/app.js', 'app.js'], ['/admin.css', 'admin.css'], ['/slug.js', 'slug.js'], ['/purchase-options.js', 'purchase-options.js'], ['/variant-editor.js', 'variant-editor.js'], ['/site-copy-editor.js', 'site-copy-editor.js']]);
const publicPath = /^(?:[a-z0-9-]+\.(?:html|css|js)|assets\/(?:[a-z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:js|css|jpg|png|webp|woff2))$/;
const variantPath = /^assets\/responsive\/[a-f0-9]{24}-card-\d+\.webp$/;
const retiredPath = /^(?:product|guide)-[a-z0-9]+(?:-[a-z0-9]+)*\.html$/;
const deleteEndpoints = new Map([['/api/delete-product', 'products'], ['/api/delete-article', 'articles']]);
const adminTokenFile = path.join(local, 'order-admin-token');
let previewOrders;

function previewOrderDatabase() {
  if (previewOrders) return previewOrders;
  mkdirSync(local, { recursive: true });
  const sqlite = new DatabaseSync(path.join(local, 'preview-orders.sqlite'));
  const columns = sqlite.prepare('PRAGMA table_info(orders)').all();
  if (columns.length && !columns.some(column => column.name === 'user_id')) {
    sqlite.exec(readSite('orders/migrations/0001-account-checkout.sql'));
  }
  if (columns.length && !columns.some(column => column.name === 'cancelled_at')) {
    sqlite.exec(readSite('orders/migrations/0002-order-cancellation.sql'));
  }
  sqlite.exec(readSite('orders/schema.sql'));
  sqlite.exec(readSite('orders/migrations/0003-commerce-monitoring.sql'));
  previewOrders = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const bind = (...values) => ({
        first: () => statement.get(...values),
        all: () => ({ results: statement.all(...values) }),
        run: () => ({ meta: { changes: statement.run(...values).changes } })
      });
      return { ...bind(), bind };
    }
  };
  return previewOrders;
}

function normalizeData(data) {
  data.poster = normalizePoster(data.poster);
  data.checkoutFees = normalizeCheckoutFees(data.checkoutFees);
  data.products = data.products.map(item => normalizeRecord('products', item));
  data.articles = data.articles.map(item => {
    const article = normalizeRecord('articles', item);
    // Keep the cover previously shown automatically, now as an editable body block.
    if (Object.hasOwn(item, 'weight') && article.image && article.blocks.length < 100 &&
        !article.blocks.some(block => block.type === 'cover' || block.image === article.image)) {
      article.blocks.unshift({ type: 'cover', caption: '' });
    }
    return article;
  }).sort(compareArticles);
  if (data.retired.some(name => !retiredPath.test(name))) throw new Error('已发布数据中包含无效的历史地址。');
  for (const collection of collections) {
    const names = data[collection].flatMap(pageSlugs);
    if (new Set(names).size !== names.length) throw new Error('已保存数据中包含重复的网址标识。');
  }
  return data;
}

function published() {
  const text = readSite(publishedPath);
  return { data: normalizeData(JSON.parse(text)), base: hash(text) };
}

function state() {
  const current = published();
  if (!existsSync(draftFile)) return { ...current, revision: current.base };
  const saved = JSON.parse(readFileSync(draftFile, 'utf8'));
  if (saved.base !== current.base) throw new Error('已发布内容已从别的来源更新。本机草稿保存在 tools/admin/.local/draft.json，请先合并或移出草稿文件。');
  const data = normalizeData(saved.data);
  const order = new Map(current.data.products.map((item, index) => [item.slug, index]));
  data.products.sort((a, b) => (order.get(a.slug) ?? order.size) - (order.get(b.slug) ?? order.size));
  return { ...saved, data };
}

function atomicWrite(file, contents) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, contents, { flag: 'wx' });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

function saveDraft(saved) {
  saved.revision = randomUUID();
  atomicWrite(draftFile, json(saved));
}

function sitePage(id) {
  if (!Object.hasOwn(sitePages, id)) throw new Error('找不到此站点文案页面。');
  return sitePages[id];
}

function siteCopy(saved, id) {
  const page = sitePage(id);
  const source = pageBody(page, readSite);
  const base = hash(source);
  const draft = saved.siteDrafts?.[id];
  if (draft && draft.base !== base) throw new Error(`「${page.title}」的源文件已更新，请先合并本机草稿。`);
  return { page, source, base, content: draft?.content ?? source };
}

function siteFiles(saved) {
  return new Map(Object.keys(saved.siteDrafts || {}).filter(id => Object.hasOwn(sitePages, id)).map(id => {
    const { page, content } = siteCopy(saved, id);
    return [page.file, pageFile(page, content, readSite)];
  }));
}

function asset(image) {
  if (!imagePath.test(image)) throw new Error('图片地址无效。');
  const staged = path.join(local, 'uploads', path.basename(image));
  return image.startsWith('assets/content/') && existsSync(staged) ? staged : path.join(root, image);
}

const stagedVariant = file => path.join(local, 'responsive', path.basename(file));
const stagedMetadata = image => path.join(local, 'uploads', path.basename(image) + '.json');

function variantAsset(file) {
  const deployed = path.join(root, file);
  return existsSync(deployed) ? deployed : stagedVariant(file);
}

function imageVariants(data, item) {
  const manifest = existsSync(path.join(root, imageManifest)) ? JSON.parse(readSite(imageManifest)) : {};
  const images = new Set([data.poster.image, ...collections.flatMap(collection => data[collection].flatMap(recordImages)), ...recordImages(item || {})]);
  for (const image of images) {
    const metadata = stagedMetadata(image);
    if (existsSync(metadata)) manifest[image] = { ...manifest[image], ...JSON.parse(readFileSync(metadata)) };
  }
  return manifest;
}

function verifyImage(image) {
  if (image && !existsSync(asset(image))) throw new Error('图片文件不存在，请重新选择。');
}

async function generate(saved, publishDraft = true) {
  const data = publishDraft ? snapshot(saved.data, published().data) : saved.data;
  if (publishDraft) for (const article of data.articles) verifyArticleCover(article);
  const { files, manifest } = await buildImageVariants(data, asset, file => existsSync(variantAsset(file)));
  if (publishDraft && state().revision !== saved.revision) throw new Error('生成时内容已更新，请重新生成网站。');
  for (const image of Object.values(manifest)) {
    for (const variant of image.card || []) {
      const file = variant.path;
      if (!files.has(file) && !existsSync(path.join(root, file))) files.set(file, readFileSync(stagedVariant(file)));
    }
  }
  for (const image of new Set([data.poster.image, ...collections.flatMap(collection => data[collection].flatMap(recordImages))])) {
    verifyImage(image);
    if (publishDraft && image.startsWith('assets/content/')) files.set(image, readFileSync(asset(image)));
  }
  files.set(imageManifest, json(manifest));
  const revisedSources = publishDraft ? siteFiles(saved) : new Map();
  for (const [file, contents] of revisedSources) files.set(file, contents);
  for (const [file, contents] of render(data, file => revisedSources.get(file) ?? readSite(file), manifest)) files.set(file, contents);
  if (publishDraft) files.set(publishedPath, json(data));
  const changed = [];
  try {
    for (const [name, contents] of files) {
      const file = path.join(root, name);
      const previous = existsSync(file) ? readFileSync(file) : null;
      const bytes = Buffer.from(contents);
      if (previous?.equals(bytes)) continue;
      atomicWrite(file, bytes);
      changed.push({ name, file, previous });
    }
    execFileSync(process.execPath, ['scripts/check.cjs'], { cwd: root, stdio: 'pipe', timeout: 30000 });
    if (publishDraft && existsSync(draftFile)) {
      const { siteDrafts, ...remaining } = saved;
      atomicWrite(draftFile, json({ ...remaining, base: hash(files.get(publishedPath)) }));
    }
    return changed.map(item => item.name);
  } catch (error) {
    for (const { file, previous } of changed.reverse()) {
      if (previous) atomicWrite(file, previous);
      else rmSync(file, { force: true });
    }
    throw new Error(`生成未完成。${error.stderr?.toString().trim().split('\n')[0] || error.message}`);
  }
}

async function readBody(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error('上传内容超过大小限制。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function imageExtension(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  throw new Error('图片须为 JPEG、PNG 或 WebP。');
}

function send(response, status, type, content) {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(content);
}

const sendJson = (response, status, content) => send(response, status, 'application/json; charset=utf-8', JSON.stringify(content));

function staticFile(response, file) {
  if (!existsSync(file)) return send(response, 404, 'text/plain; charset=utf-8', '找不到页面或文件。');
  return send(response, 200, types[path.extname(file)], readFileSync(file));
}

function previewNotFound(response) {
  return send(response, 404, types['.html'], readSite('404.html').replace('<base href="/">', '<base href="/preview/">'));
}

function asPreview(collection, item, slug) {
  const publicItem = published().data[collection].find(record => record.slug === slug);
  return { ...item, preview: true, publicItem };
}

function preview(response, url, file) {
  if (file === 'robots.txt') return staticFile(response, path.join(root, file));
  const trailingSlash = /^(?:product|guide)-[a-z0-9-]+\/$/.test(file);
  if (trailingSlash) file = file.slice(0, -1);
  if (/^[a-z0-9-]+$/.test(file)) file += '.html';
  const isSitemap = file === 'sitemap.xml';
  if (file === '404.html' || (!isSitemap && !publicPath.test(file))) return previewNotFound(response);
  if (variantPath.test(file)) return staticFile(response, variantAsset(file));
  if (!isSitemap && !file.endsWith('.html') && !['site.js', 'catalog.js', 'checkout-fees.js'].includes(file)) return staticFile(response, imagePath.test(file) ? asset(file) : path.join(root, file));
  const saved = state();
  const data = snapshot(saved.data, published().data);
  if (url.searchParams.has('draft') && retiredPath.test(file)) {
    const collection = file.startsWith('product-') ? 'products' : 'articles';
    const item = saved.data[collection].find(record => pageRoute(collection, record) === file);
    if (item) return send(response, 200, types['.html'], detail(readSite(collection === 'products' ? 'products.html' : 'research.html'), collection, asPreview(collection, item, item.slug), data.products, data.articles, imageVariants(data, item)));
  }
  const targetPage = pageRedirects(data).get(file);
  if (targetPage) {
    response.writeHead(301, { Location: '/preview/' + targetPage.slice(0, -5) + url.search, 'Cache-Control': 'no-store' });
    return response.end();
  }
  if (trailingSlash) return previewNotFound(response);
  const revisedSources = siteFiles(saved);
  const id = file.slice(0, -5);
  let editingRevision;
  if (url.searchParams.get('edit') === 'copy' && Object.hasOwn(sitePages, id)) {
    const { page, content } = siteCopy(saved, id);
    revisedSources.set(page.file, pageFile(page, annotateCopy(page, content), readSite));
    editingRevision = hash(content);
  }
  let generated = render(data, file => revisedSources.get(file) ?? readSite(file), imageVariants(data)).get(file);
  if (generated && editingRevision) generated = generated.replace('<head>', `<head>\n<meta name="admin-copy-revision" content="${editingRevision}">`);
  if (generated !== undefined) return send(response, 200, types[path.extname(file)], generated);
  const target = path.join(root, file);
  if (retiredPath.test(file) || !existsSync(target)) return previewNotFound(response);
  return staticFile(response, target);
}

async function handle(request, response) {
  if (request.headers.host !== `127.0.0.1:${port}`) return sendJson(response, 403, { error: '请使用后台打印的本机地址。' });
  const url = new URL(request.url, origin);
  const endpoint = url.pathname;
  if (/^\/preview\/api\/orders(?:\/(?:proof|lookup|cancel|mine|shipping|donation|events))?$/.test(endpoint) ||
    ['/api/orders/admin', '/api/orders/status', '/api/orders/monitor'].includes(endpoint)) {
    const localAdmin = !endpoint.startsWith('/preview/');
    if (request.method !== 'GET' && request.headers.origin !== origin) {
      return sendJson(response, 403, { error: '请从本站页面操作。' });
    }
    const body = request.method === 'POST' ? await readBody(request, 32000) : undefined;
    let result;
    if (localAdmin && url.searchParams.get('mode') === 'production') {
      const token = process.env.NIJIEHON_ORDER_ADMIN_TOKEN || (existsSync(adminTokenFile) ? readFileSync(adminTokenFile, 'utf8').trim() : '');
      if (!token) return sendJson(response, 503, { error: '正式站管理密钥尚未配置。请先完成订单服务部署。' });
      const target = new URL(endpoint, 'https://nijiehon.com');
      if (url.searchParams.has('q')) target.searchParams.set('q', url.searchParams.get('q'));
      try {
        result = await fetch(target, { method: request.method, body, redirect: 'error',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000) });
      } catch {
        return sendJson(response, 502, { error: '无法连接正式站订单服务。' });
      }
      if (!result.headers.get('Content-Type')?.includes('application/json')) {
        return sendJson(response, 502, { error: '正式站订单服务尚未部署。' });
      }
    } else {
      const getSnapshot = () => snapshot(state().data, published().data);
      result = await ordersApi(new Request(url, { method: request.method, body, headers: request.headers }), {
        db: previewOrderDatabase(), localAdmin, preview: true, getUser: verifiedOrderUser,
        getCatalog: () => webCatalog(getSnapshot().products), getFees: () => getSnapshot().checkoutFees
      });
    }
    if (result.status === 204) { response.writeHead(204, { 'Cache-Control': 'no-store' }); return response.end(); }
    return send(response, result.status, 'application/json; charset=utf-8', await result.text());
  }
  if (request.method === 'GET') {
    if (adminFiles.has(endpoint)) return staticFile(response, path.join(admin, 'public', adminFiles.get(endpoint)));
    if (endpoint === '/api/health') return sendJson(response, 200, { service: 'nijiehon-admin', workspace: root, runtime: loadedRuntime, pid: process.pid });
    if (endpoint === '/api/state') {
      const pages = Object.entries(sitePages).map(([id, { title }]) => ({ id, title }));
      return sendJson(response, 200, { ...state(), sitePages: pages });
    }
    if (endpoint === '/api/site-page') {
      const id = url.searchParams.get('page');
      const { page, content } = siteCopy(state(), id);
      const { chapters } = copyFields(page, content);
      return sendJson(response, 200, { chapters, contentRevision: hash(content) });
    }
    if (endpoint.startsWith('/preview/')) return preview(response, url, endpoint.slice(9) || 'index.html');
  }
  const deletion = deleteEndpoints.get(endpoint);
  if (request.method !== 'POST' || (!deletion && !['/api/upload', '/api/save', '/api/generate', '/api/preview-article', '/api/preview-product'].includes(endpoint))) return sendJson(response, 404, { error: '找不到此操作。' });
  if (request.headers.origin !== origin) return sendJson(response, 403, { error: '请从后台页面操作。' });
  if (endpoint === '/api/upload') {
    const bytes = await readBody(request, 10 * 1024 * 1024);
    const name = `${hash(bytes)}.${imageExtension(bytes)}`;
    const image = `assets/content/${name}`;
    const purpose = url.searchParams.get('role') ?? 'article';
    if (!Object.hasOwn(uploadRoles, purpose)) throw new Error('无法识别图片用途。');
    const { entry, files } = await prepareImage(bytes, uploadRoles[purpose], file => existsSync(variantAsset(file)));
    for (const [file, contents] of files) atomicWrite(stagedVariant(file), contents);
    atomicWrite(path.join(local, 'uploads', name), bytes);
    const metadata = stagedMetadata(image);
    const earlier = existsSync(metadata) ? JSON.parse(readFileSync(metadata)) : {};
    atomicWrite(metadata, json({ ...earlier, ...entry }));
    const variants = entry.card || [];
    const display = variants.find(variant => variant.width >= 320) || variants.at(-1);
    return sendJson(response, 201, {
      image, original: { ...entry.original, bytes: bytes.length },
      ...(display ? { display: { ...display, bytes: statSync(variantAsset(display.path)).size } } : {})
    });
  }
  const payload = JSON.parse((await readBody(request, 1024 * 1024)).toString());
  const saved = state();
  const previewRequest = endpoint === '/api/preview-article' || endpoint === '/api/preview-product';
  if (!previewRequest && payload.revision !== saved.revision) return sendJson(response, 409, { error: '内容已在其他窗口修改。请复制未保存的文字，刷新后继续。' });
  if (deletion) {
    const list = saved.data[deletion];
    const index = list.findIndex(item => item.slug === payload.slug);
    if (index < 0) return sendJson(response, 404, { error: deletion === 'articles' ? '找不到要删除的文章。' : '找不到要删除的商品。' });
    const [item] = list.splice(index, 1);
    saved.data.retired.push(...pageSlugs(item).map(id => route(deletion, id)));
    if (deletion === 'products') {
      for (const article of saved.data.articles) article.related = article.related.filter(slug => slug !== payload.slug);
    }
    saveDraft(saved);
    const selected = list[Math.min(index, list.length - 1)]?.slug;
    return sendJson(response, 200, { ...saved, selected });
  }
  if (previewRequest) {
    const article = endpoint === '/api/preview-article';
    const collection = article ? 'articles' : 'products';
    const values = payload.values;
    const blocks = (values.blocks || []).filter(block => block.type !== 'cover' || values.image);
    const item = normalizeRecord(collection, { ...values, blocks, slug: 'preview', title: values.title?.trim() || (article ? '未命名文章' : '未命名商品'), status: 'draft' });
    const shell = readSite(article ? 'research.html' : 'products.html').replace('<head>', '<head>\n<base href="/preview/">').replace(/^<script defer src="(?:auth(?:-config)?\.js|assets\/vendor\/supabase-[^"]+\.js)"><\/script>\n/gm, '');
    const data = snapshot(saved.data, published().data);
    return sendJson(response, 200, { html: detail(shell, collection, asPreview(collection, item, payload.original), data.products, data.articles, imageVariants(data, item)) });
  }
  if (endpoint === '/api/save') {
    let selected;
    if (payload.collection === 'sitePages') {
      const { id, contentRevision, updates } = payload.values;
      const { page, content, source, base } = siteCopy(saved, id);
      if (contentRevision !== hash(content)) return sendJson(response, 409, { error: '页面文案已更新。请复制未保存的文字，刷新后继续。' });
      const edited = editCopy(page, content, updates);
      saved.siteDrafts ??= {};
      if (edited === source) delete saved.siteDrafts[id];
      else saved.siteDrafts[id] = { base, content: edited };
      saveDraft(saved);
      return sendJson(response, 200, { revision: saved.revision });
    } else if (payload.collection === 'poster') {
      saved.data.poster = normalizePoster(payload.values);
      verifyImage(saved.data.poster.image);
    } else if (payload.collection === 'checkoutFees') {
      saved.data.checkoutFees = normalizeCheckoutFees(payload.values);
    } else {
      if (!collections.includes(payload.collection)) throw new Error('无法识别内容类型。');
      const collection = payload.collection;
      const values = payload.values;
      const list = saved.data[collection];
      const index = list.findIndex(record => record.slug === payload.original);
      if (payload.original != null && index < 0) throw new Error('找不到要编辑的内容。');
      const existing = list[index];
      const reserved = contentSlugs(saved.data, collection, existing?.slug);
      const requested = values.pageSlug?.trim() || (existing ? (existing.pageSlug ?? existing.slug) : values.slug?.trim());
      const address = requested || contentSlug(collection, values.title || '', values.englishTitle || '', reserved);
      const history = existing ? pageSlugs(existing) : [];
      if (reserved.has(address) && !history.includes(address)) throw new Error('此网址标识已被使用，请换一个。');
      const item = normalizeRecord(collection, { ...values, slug: existing?.slug ?? address, pageSlug: address, pageAliases: history });
      if (collection === 'articles') verifyArticleCover(item);
      for (const image of recordImages(item)) verifyImage(image);
      if (index < 0) list.push(item);
      else list[index] = item;
      if (collection === 'articles') list.sort(compareArticles);
      selected = item.slug;
    }
    saveDraft(saved);
    return sendJson(response, 200, { ...saved, selected });
  }
  return sendJson(response, 200, { files: await generate(saved) });
}

if (process.argv.includes('--generate-published')) {
  console.log(JSON.stringify({ files: await generate(published(), false) }));
} else if (process.argv.includes('--generate')) {
  console.log(JSON.stringify({ files: await generate(state()) }));
} else {
  const server = createServer((request, response) => {
    handle(request, response).catch(error => {
      if (!response.headersSent) sendJson(response, 400, { error: error.message });
      else response.end();
    });
  });
  server.listen(port, '127.0.0.1', () => console.log(`NijiEhon 后台 ${origin}/`));
}
