import { channelLabels, normalizeOptions } from './public/purchase-options.js';
import { pageRoute, pageSlugs, route, slugPattern } from './public/slug.js';
import { stockLabels } from '../../shop.js';
import { paymentConfig } from '../../payment-config.js';

export const collections = ['products', 'articles'];
const currency = 'USD';
export const imagePath = /^assets\/(?:placeholders\/[a-z0-9-]+\.(?:jpg|png|webp)|station\.jpg|content\/[a-f0-9]{64}\.(?:jpg|png|webp))$/;
const formatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'numeric', day: 'numeric' });
const blockTypes = ['text', 'heading', 'subheading', 'list', 'ordered', 'quote', 'image', 'cover', 'divider', 'html'];
const usd = new Intl.NumberFormat('zh-CN', { style: 'currency', currency, currencyDisplay: 'code' });

function field(value, label, max, required = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  if ((required && !text) || text.length > max) throw new Error(`${label}需要${required ? ' 1 至' : '不超过'} ${max} 个字符。`);
  return text;
}

function choice(value, options, label) {
  if (!options.includes(value)) throw new Error(`${label}无效。`);
  return value;
}

function slug(value) {
  const name = field(value, '网址标识', 60, true);
  if (!slugPattern.test(name)) throw new Error('网址标识只能用小写字母、数字和单个连字符。');
  return name;
}

function image(value) {
  if (value && !imagePath.test(value)) throw new Error('请选择后台上传的图片。');
  return value || '';
}

export function normalizePoster(values) {
  if (!values.image) throw new Error('请选择首页海报图片。');
  return { image: image(values.image), alt: field(values.alt, '图片描述', 180, true), position: choice(values.position, ['top', 'center', 'bottom'], '裁切位置') };
}

export function normalizeCheckoutFees(values = { taxRate: 0, taxPromo: true, shippingUsd: 0 }) {
  const { taxRate, taxPromo, shippingUsd } = values;
  const validMoney = (value, max) => Number.isFinite(value) && value >= 0 && value <= max &&
    Number(value.toFixed(2)) === value;
  if (!validMoney(taxRate, 100)) throw new Error('税率须为 0 至 100%，最多两位小数。');
  if (!validMoney(shippingUsd, 999999.99)) throw new Error('运费须为 0 至 999999.99 USD，最多两位小数。');
  if (typeof taxPromo !== 'boolean') throw new Error('请选择是否显示免税提示。');
  return { taxRate, taxPromo, shippingUsd };
}

function legacyBlocks(text) {
  return (text || '').split(/\r?\n\s*\r?\n/).filter(Boolean).map(value => {
    const lines = value.split(/\r?\n/);
    if (lines.length === 1 && /^#{1,3} /.test(value)) return { type: 'heading', text: value.replace(/^#{1,3} /, '') };
    if (lines.every(line => /^[-*] /.test(line))) return { type: 'list', text: lines.map(line => line.slice(2)).join('\n') };
    if (lines.every(line => line.startsWith('> '))) return { type: 'quote', text: lines.map(line => line.slice(2)).join('\n') };
    return { type: 'text', text: value };
  });
}

function articleBlocks(values) {
  const blocks = values.blocks ?? legacyBlocks(values.body);
  if (!Array.isArray(blocks) || blocks.length > 100) throw new Error('正文最多可包含 100 个内容块。');
  const normalized = blocks.flatMap(block => {
    const type = choice(block.type, blockTypes, '正文块类型');
    if (type === 'image' || type === 'cover') {
      const caption = field(block.caption, '图注', 300);
      if (type === 'cover') {
        if (!values.image) throw new Error('正文使用了封面，请添加封面或移除该正文块。');
        return [{ type, caption }];
      }
      const source = image(block.image);
      if (!source) return [];
      return [{ type, image: source, alt: field(block.alt, '图片描述', 180), caption }];
    }
    if (type === 'divider') return [{ type }];
    const text = field(block.text, '正文块', type === 'heading' || type === 'subheading' ? 160 : 40000);
    return text ? [{ type, text }] : [];
  });
  if (normalized.reduce((length, block) => length + (block.text?.length || 0), 0) > 40000) throw new Error('正文总长度最多 40000 个字符。');
  return normalized;
}

export function normalizeRecord(collection, values) {
  const article = collection === 'articles';
  const status = choice(values.status, ['draft', 'published', 'archived'], '状态');
  const englishTitle = field(values.englishTitle, article ? '英文标题' : '英文商品名称', 100);
  const record = {
    slug: slug(values.slug), title: field(values.title, '标题', 100, true),
    summary: field(values.summary, '简介', 500, !article && status === 'published'),
    image: image(values.image), imageAlt: field(values.imageAlt, '图片描述', 180),
    keywords: field(values.keywords, '搜索关键词', 200), status
  };
  const pageSlug = values.pageSlug ? slug(values.pageSlug) : record.slug;
  const pageAliases = [...new Set((values.pageAliases || []).map(slug))].filter(alias => alias !== record.slug && alias !== pageSlug);
  if (pageSlug !== record.slug) record.pageSlug = pageSlug;
  if (pageAliases.length) record.pageAliases = pageAliases;
  if (article) {
    const blocks = articleBlocks(values);
    if (status === 'published' && !blocks.some(block => block.type !== 'divider')) throw new Error('发布文章至少需要一个正文内容块。');
    const rawTags = Array.isArray(values.tags) ? values.tags : (values.tags || '').split(/[,，、\n]/);
    const tags = [...new Set(rawTags.map(tag => field(tag, '标签', 24)).filter(Boolean))];
    if (tags.length > 12) throw new Error('每篇文章最多 12 个标签。');
    const date = values.date ? new Date(values.date) : null;
    if (!Number.isFinite(date?.getTime()) && (values.date || status === 'published')) throw new Error('请输入有效的发布时间。');
    const read = values.read === '' || values.read == null ? null : Number(values.read);
    if (read !== null && (!Number.isInteger(read) || read < 1 || read > 300)) throw new Error('阅读时间须为 1 至 300 分钟，或留空自动估算。');
    return { ...record, englishTitle, author: field(values.author, '作者', 80) || 'NIJIEHON', date: date ? date.toISOString() : '', read, pinned: values.pinned === true, tags, blocks, related: [...new Set((values.related || []).map(slug))] };
  }

  const region = field(values.region, '地区', 32, status === 'published');
  const category = field(values.category, '分类', 32, status === 'published');
  if (region === '全部' || category === '全部') throw new Error('「全部」保留给筛选按钮，请填写具体地区或分类。');
  const url = field(values.url, '官方网站', 2000);
  if (url) {
    const parsed = URL.parse(url);
    if (parsed?.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('官方网站需要使用有效的 HTTPS 链接。');
  }
  const priced = choice(values.priceMode || 'hidden', ['hidden', 'fixed', 'from', 'priced'], '价格类型') !== 'hidden';
  if (priced && values.currency && values.currency !== currency) throw new Error('商品统一使用美元，请以 USD 填写价格。');
  const { dimensions, variants } = normalizeOptions(values, priced);
  const priceMode = priced ? 'priced' : 'hidden';
  const unit = field(values.unit, '计价单位', 16);
  const highlights = field(values.highlights, '商品要点', 160).split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n');
  const weight = choice(Number(values.weight ?? 3), [1, 2, 3, 4, 5], '推荐权重');
  const images = values.images ?? [{ image: record.image, alt: record.imageAlt }, ...(values.gallery || [])];
  if (!Array.isArray(images) || images.length > 30) throw new Error('每件商品最多可添加 30 张图片。');
  const [cover, ...gallery] = images.filter(photo => photo.image).map(photo => ({
    image: image(photo.image), alt: field(photo.alt, '商品图片描述', 180)
  }));
  record.image = cover?.image || '';
  record.imageAlt = cover?.alt || '';
  return { ...record, ...(englishTitle ? { englishTitle } : {}), ...(gallery.length ? { gallery } : {}), ...(highlights ? { highlights } : {}), weight, region, category, url, currency, priceMode, unit, dimensions, variants, body: field(values.body, '商品说明', 40000), delivery: field(values.delivery, '交付方式', 150), notice: field(values.notice, '购买须知', 2000), sample: values.sample === true };
}

export function verifyArticleCover(item) {
  if (item.status === 'published' && !item.image) throw new Error(`请为《${item.title}》添加卡片封面后再发布。`);
}

export function recordImages(item) {
  return [item.image, ...(item.gallery || []).map(photo => photo.image), ...(item.blocks || []).filter(block => block.type === 'image').map(block => block.image)].filter(Boolean);
}

export function pageRedirects(data) {
  const redirects = new Map();
  for (const collection of collections) {
    for (const item of data[collection]) {
      const current = pageRoute(collection, item);
      for (const id of pageSlugs(item)) {
        const from = route(collection, id);
        if (from !== current) redirects.set(from, current);
      }
    }
  }
  return redirects;
}

export function compareArticles(a, b) {
  return b.date.localeCompare(a.date);
}

function recommendedProducts(products) {
  return products.filter(item => item.status === 'published').sort((a, b) => b.weight - a.weight).slice(0, 3);
}

export function visible(data, now = Date.now()) {
  return {
    products: data.products.filter(item => item.status !== 'archived'),
    articles: data.articles.filter(item => item.status === 'published' && Date.parse(item.date) <= now)
      .sort(compareArticles)
  };
}

export function snapshot(data, previous, now) {
  const active = visible(data, now);
  const paths = (records, collection) => records[collection].flatMap(item => pageSlugs(item).map(id => route(collection, id)));
  const names = collections.flatMap(collection => paths(active, collection));
  const old = collections.flatMap(collection => paths(previous, collection));
  return { poster: data.poster, checkoutFees: normalizeCheckoutFees(data.checkoutFees), ...active,
    retired: [...new Set([...previous.retired, ...data.retired, ...old])].filter(name => !names.includes(name)).sort() };
}

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = value => String(value ?? '').replace(/[&<>"']/g, char => entities[char]);

const siteOrigin = 'https://nijiehon.com';
const publicDescriptions = {
  'index.html': 'NIJIEHON 面向留学生及有海外生活需求的读者，整理海外通信、国际账号和数字工具的选择及使用指南。',
  'products.html': '按使用地区和类别浏览海外电话卡、账号和数字工具，了解服务特点、开通条件及官方办理渠道。',
  'usage-guides.html': '查看 NIJIEHON 实体 SIM 与 eSIM 的激活、兼容性、保号和故障排查指南。',
  'research.html': '阅读 NIJIEHON 的海外通信、账号和数字工具指南，了解海外号码选择、SIM 卡开通及日常使用。',
  'terms.html': '查看 NIJIEHON 服务条款，了解本站账号、下单与付款、交付、取消订单及售后规则。',
  'privacy.html': '了解 NIJIEHON 如何处理账号、收货地址、订单与付款凭证，以及如何提交个人信息权利请求。',
  'statement.html': '了解 NIJIEHON 指南的适用范围、第三方服务核对方式，以及本站订单、交付和赞赏的说明。',
  'design.html': '查看 NIJIEHON 界面设计规范，涵盖品牌、版式、图片、页面组件、交互与无障碍。'
};
const utilityPages = ['account.html', 'about.html', 'contact.html', 'search.html', 'donate.html', '404.html'];
const aboutLinks = [
  ['terms', '服务条款'],
  ['privacy', '隐私政策'],
  ['statement', '声明'],
  ['design', '设计规范']
].map(([href, label]) => `<a href="${href}">${label}</a>`).join('\n');

const canonicalUrl = file => `${siteOrigin}/${file === 'index.html' ? '' : file.replace(/\.html$/, '')}`;
const pageHref = file => file === 'index.html' ? './' : file.replace(/\.html$/, '');

function publicMarkup(html) {
  return html.replace(/(<a\b[^>]*\bhref=")([a-z0-9-]+\.html)(?=["?#])/g, (_, prefix, file) => prefix + pageHref(file))
    .replace(/(<summary>关于<\/summary><div>|<b>关于<\/b>)\n[\s\S]*?(?=<\/div>)/g, '$1\n' + aboutLinks + '\n')
    .replace(/(<a href="products">浏览产品<\/a>\n)(?:<a href="usage-guides">使用指南<\/a>\n)?(?=<a href="cart">购物车<\/a>)/g, '$1<a href="usage-guides">使用指南</a>\n')
    .replace(/<main(?: id="main-content" tabindex="-1")?>/, '<main id="main-content" tabindex="-1">')
    .replace(/(<body[^>]*>)(?!\s*<a class="skip-link")(?=[\s\S]*<main id="main-content")/, '$1\n<a class="skip-link" href="#main-content">跳到主要内容</a>')
    .replace(/^<input id="login-email"[^>]*>/m, input => `<div class="auth-field"><label for="login-email">电子邮箱</label>${input}</div>`)
    .replace(/^<input id="(login-password|login-password-confirm|login-code)"[^>]*>/gm, (input, id) =>
      `<label for="${id}">${{ 'login-password': '密码', 'login-password-confirm': '确认密码', 'login-code': '邮箱验证码' }[id]}</label>${input}`);
}

function preloadImage(html, image) {
  if (!image) return html;
  const preload = `<link rel="preload" as="image" href="${escape(image)}" fetchpriority="high" data-primary-image>`;
  return html.replace(/^<link[^>]+ data-primary-image>\n/gm, '')
    .replace(/<meta name="viewport"[^>]+>/, viewport => viewport + '\n' + preload);
}

function searchHead(html, file, description, shareTags = '') {
  const tags = description
    ? `<meta name="description" content="${escape(description.replace(/\s+/g, ' ').trim())}">\n<link rel="canonical" href="${canonicalUrl(file)}">`
    : '<meta name="robots" content="noindex">';
  return html.replace(/<\/title>(?:\n<!-- BEGIN ADMIN: seo -->[\s\S]*?<!-- END ADMIN: seo -->)?/,
    () => `</title>\n<!-- BEGIN ADMIN: seo -->\n${tags}${shareTags}\n<!-- END ADMIN: seo -->`);
}

function shareMetadata(item, file, description, article) {
  const tags = [
    ['og:type', article ? 'article' : 'website'],
    ['og:site_name', 'NIJIEHON'],
    ['og:url', canonicalUrl(file)],
    ['og:title', item.title],
    ['og:description', description],
    ['twitter:card', item.image ? 'summary_large_image' : 'summary']
  ];
  if (item.image) {
    tags.push(['og:image', new URL(item.image, siteOrigin).href], ['og:image:alt', item.imageAlt || item.title]);
  }
  return tags.map(([key, value]) =>
    `\n<meta ${key.startsWith('og:') ? 'property' : 'name'}="${key}" content="${escape(value)}">`).join('');
}

function sitemap(files) {
  const urls = files.map(file => `  <url><loc>${canonicalUrl(file)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

function articleMeta(item) {
  const parts = item.date ? formatter.formatToParts(new Date(item.date)) : [];
  const date = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const iso = parts.length ? `${date.year}-${date.month.padStart(2, '0')}-${date.day.padStart(2, '0')}` : '';
  const display = parts.length ? `<time datetime="${iso}">${date.year} 年 ${date.month} 月 ${date.day} 日</time> ` : '';
  const text = item.blocks.map(block => block.type === 'html' ? block.text.replace(/<[^>]*>/g, ' ') : block.text || block.caption || '').join(' ');
  const han = text.match(/\p{Script=Han}/gu) || [];
  const words = text.replace(/\p{Script=Han}/gu, ' ').match(/[\p{L}\p{N}]+/gu) || [];
  const minutes = item.read ?? Math.max(1, Math.ceil(han.length / 350 + words.length / 220));
  return `<span class="article-meta">${display}<span class="article-duration">${display ? '· ' : ''}约 ${minutes} 分钟阅读</span></span>`;
}

const cardSizes = {
  cover: '(max-width: 767px) 46vw, (max-width: 1376px) 32vw, 430px',
  mini: '(max-width: 767px) 36vw, 224px'
};

function imageTag(item, css, { images, priority = false, attributes = '' } = {}) {
  if (!item.image) return '';
  const sizes = cardSizes[css];
  const variants = sizes ? images?.[item.image]?.card || [] : [];
  const display = variants[0];
  const intrinsic = display || images?.[item.image]?.original;
  return `<img class="${css}" src="${escape(display?.path || item.image)}" alt="${escape(item.imageAlt)}"${intrinsic ? ` width="${intrinsic.width}" height="${intrinsic.height}"` : ''}${variants.length ? ` srcset="${variants.map(({ path, width }) => `${path} ${width}w`).join(', ')}" sizes="${sizes}"` : ''} ${priority ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"${attributes}>`;
}

function zoomableImage(item, css, attributes = '', options) {
  return `<a class="image-zoom" href="${escape(item.image)}" data-image-zoom aria-label="${escape(item.imageAlt ? `查看大图：${item.imageAlt}` : '查看大图')}"${attributes}>${imageTag(item, css, options)}</a>`;
}

function purchaseOptions(item) {
  return item.variants.flatMap(row => {
    const name = row.selections.map((index, d) => item.dimensions[d].values[index]).filter(Boolean).join(' / ') || '默认规格';
    return row.channels.map(fulfillment => ({
      id: row.id + ':' + fulfillment, name, selections: row.selections,
      cents: item.priceMode === 'hidden' || row.price === '' ? null : Math.round(Number(row.price) * 100),
      fulfillment, channelLabel: channelLabels[fulfillment], stock: row.stock,
      ...(row.note ? { note: row.note } : {}), ...(row.deliveryNote ? { deliveryNote: row.deliveryNote } : {}),
      ...(row.legacyChannel === fulfillment ? { legacyName: row.legacyName } : {})
    }));
  });
}

function productStructuredData(item, file, description) {
  if (item.sample || !item.image) return '';
  const url = canonicalUrl(file);
  const options = purchaseOptions(item);
  const offers = options.filter(option => option.stock === 'available' && option.cents > 0).map(option => ({
    '@type': 'Offer',
    name: `${option.name} · ${option.channelLabel}`,
    url: options.length === 1 ? url : `${url}?${new URLSearchParams({ option: option.id })}`,
    priceCurrency: currency,
    price: option.cents / 100,
    availability: 'https://schema.org/InStock'
  }));
  if (!offers.length) return '';
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: item.title,
    description: description.replace(/\s+/g, ' ').trim(),
    image: [item.image, ...(item.gallery || []).map(photo => photo.image)].map(image => new URL(image, siteOrigin).href),
    url,
    offers: offers.length === 1 ? offers[0] : offers
  };
  return `\n<script type="application/ld+json">\n${JSON.stringify(data, null, 2).replaceAll('<', '\\u003c')}\n</script>`;
}

export function webCatalog(products, images) {
  return products.map(item => ({
    slug: item.slug, href: pageHref(pageRoute('products', item)),
    title: item.title, image: images?.[item.image]?.card?.[0]?.path || item.image, status: item.status, sample: item.sample, options: purchaseOptions(item)
  }));
}

function displayPrice(item) {
  if (item.priceMode === 'hidden') return '价格待公布';
  const prices = item.variants.filter(option => option.price !== '').map(option => Number(option.price));
  if (!prices.length) return '价格待公布';
  return usd.format(Math.min(...prices)) + (Math.max(...prices) > Math.min(...prices) ? ' 起' : '') + (item.unit ? ' / ' + escape(item.unit) : '');
}

const bookmark = '<svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1Z"/></svg>';

function favoriteButton(collection, item, card = false) {
  const label = `收藏${collection === 'products' ? '商品' : '文章'}：${item.title}`;
  return `<button class="${card ? 'icon-button favorite-badge' : 'favorite-button'}" type="button" data-favorite="${route(collection, item.slug)}"${card ? ' data-saved-only' : ''} aria-label="${escape(label)}" title="${escape(label)}" aria-pressed="false" hidden>
${card ? bookmark : `<span data-favorite-text>收藏</span><span data-favorite-icon hidden>${bookmark}</span>`}
</button>`;
}

function favoriteMarker(collection, item) {
  return `<span class="favorite-badge" data-favorite-marker="${route(collection, item.slug)}" aria-hidden="true" hidden>${bookmark}</span>`;
}

function detailActions(collection, item) {
  if (item.preview && item.publicItem) return detailActions(collection, item.publicItem);
  if (item.preview) return '<div class="detail-actions"><button type="button" data-preview-action>分享</button><button type="button" class="favorite-button" data-preview-action>收藏</button></div>';
  return `<div class="detail-actions">
<button type="button" data-share="${canonicalUrl(pageRoute(collection, item))}" hidden>分享</button>
${favoriteButton(collection, item)}
</div>`;
}

function productCard(item, images, saved = false) {
  const href = route('products', item.slug);
  const price = item.priceMode === 'hidden' ? '' : `${item.sample ? '样例 · ' : ''}${displayPrice(item)}`;
  const metadata = [item.status === 'draft' ? '草稿 · 仅供浏览' : '', price].filter(Boolean).join(' · ');
  return `<div class="tile product-card" data-region="${escape(item.region)}" data-category="${escape(item.category)}"${saved ? ` data-favorite-item="${href}" hidden` : ''}>
<a class="tile-link" href="${pageRoute('products', item)}"><span class="card-visual">${imageTag({ ...item, imageAlt: '' }, 'cover', { images }) || '<span class="cover content-placeholder" aria-hidden="true"></span>'}${saved ? '' : favoriteMarker('products', item)}</span><span>${escape(item.title)}${metadata ? `<small class="article-meta">${metadata}</small>` : ''}</span></a>
${saved ? favoriteButton('products', item, true) : ''}
</div>`;
}

function articleCard(item, images, large = false, saved = false) {
  const size = large ? 'cover' : 'mini';
  const pin = item.pinned ? '<span class="article-pin">置顶</span>' : '';
  return `<a${large ? ' class="tile"' : ''} href="${pageRoute('articles', item)}">
<span class="card-visual">${imageTag({ ...item, imageAlt: '' }, size, { images }) || `<span class="${size} content-placeholder" aria-hidden="true"></span>`}${pin}${saved ? '' : favoriteMarker('articles', item)}</span>
<div><span class="article-title">${escape(item.title)}</span>${articleMeta(item)}</div>
</a>`;
}

function linkedText(text) {
  return escape(text).replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>');
}

function bodyBlock(block, item, { headingTag = 'h2', hero = false, sectionId = '', images } = {}) {
  switch (block.type) {
    case 'heading':
    case 'subheading': {
      const tag = block.type === 'heading' ? headingTag : 'h3';
      const anchor = sectionId ? ` id="${sectionId}" tabindex="-1"` : '';
      return `<${tag}${anchor}>${escape(block.text)}</${tag}>`;
    }
    case 'list':
    case 'ordered': {
      const tag = block.type === 'ordered' ? 'ol' : 'ul';
      const items = block.text.split(/\r?\n/).filter(line => line.trim()).map(line => `<li>${linkedText(line)}</li>`).join('');
      return `<${tag}>${items}</${tag}>`;
    }
    case 'divider': return '<hr>';
    case 'quote': return `<blockquote><p>${escape(block.text).replace(/\r?\n/g, '<br>')}</p></blockquote>`;
    case 'image':
    case 'cover': {
      const image = block.type === 'cover' ? item : { image: block.image, imageAlt: block.alt };
      return `<figure class="article-figure${hero ? ' article-hero' : ''}">${zoomableImage(image, 'article-image', '', { images, priority: hero })}${block.caption ? `<figcaption>${escape(block.caption)}</figcaption>` : ''}</figure>`;
    }
    case 'html': {
      const document = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https: data:; base-uri 'none'; form-action 'none'"><style>body{margin:0;display:flow-root;font:1rem/1.65 system-ui,sans-serif;color:#151516;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style><body>${block.text}</body></html>`;
      return `<iframe class="article-html" data-article-html title="文章 HTML 内容" sandbox="allow-same-origin" loading="lazy" srcdoc="${escape(document)}"></iframe>`;
    }
    default: return `<p>${linkedText(block.text).replace(/\r?\n/g, '<br>')}</p>`;
  }
}

function quantityStepper(id, value) {
  const input = id ? `id="${id}" name="quantity"` : 'data-control="quantity" aria-label="数量"';
  return `<div class="shop-quantity">
${id ? `<label for="${id}">数量</label>` : '<span>数量</span>'}
<div class="quantity-stepper">
<button type="button" data-quantity-step="-1"${id ? '' : ' data-control="quantity-down"'} aria-label="减少数量" disabled>−</button>
<input ${input} type="number" min="1" max="99" step="1"${value === undefined ? '' : ` value="${value}"`} inputmode="numeric"${id ? ' required' : ''}>
<button type="button" data-quantity-step="1"${id ? '' : ' data-control="quantity-up"'} aria-label="增加数量">+</button>
</div>
</div>`;
}

function purchaseForm(item) {
  const options = purchaseOptions(item);
  const initial = options.find(option => option.stock === 'available') || options[0];
  const viewOnly = item.status === 'draft';
  const cardNotes = item.dimensions.length === 1 && item.variants.some(variant => variant.note);
  const radio = (name, value, title, { checked, disabled, note, stock, hidden } = {}) => {
    const copy = note
      ? `<span class="purchase-option-copy"><span class="purchase-option-name">${escape(title)}</span><small class="purchase-option-note">${escape(note)}</small></span>`
      : `<span>${escape(title)}</span>`;
    const info = name.startsWith('dimension-') ? `<small class="purchase-option-price"><span data-choice-price></span><span data-choice-stock${stock ? ' class="shop-stock"' : ''}>${stock || ''}</span></small>` : '';
    return `<label class="purchase-option"${hidden ? ' hidden' : ''}><input type="radio" name="${name}" value="${value}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}>${copy}${info}</label>`;
  };
  let matches = options;
  const fields = item.dimensions.map((dimension, d) => {
    const used = new Set(options.map(option => option.selections[d]));
    const selected = initial.selections[d];
    const values = [...dimension.values, '不适用'].map((name, i) => {
      const index = i === dimension.values.length ? -1 : i;
      if (!used.has(index)) return '';
      const branch = matches.filter(option => option.selections[d] === index);
      const stock = branch.length && branch.every(option => option.stock === branch[0].stock) ? stockLabels[branch[0].stock] : '';
      return radio('dimension-' + d, index, name, {
        checked: selected === index, disabled: !branch.length,
        hidden: index === -1 && !branch.length, note: cardNotes ? branch[0]?.note : '', stock
      });
    }).join('');
    const skip = matches.every(option => option.selections[d] === -1);
    matches = matches.filter(option => option.selections[d] === selected);
    return `<fieldset class="purchase-options" data-dimension="${d}"${skip ? ' hidden' : ''}><legend>${escape(dimension.name)}</legend>${values}</fieldset>`;
  }).join('\n');
  const unitPrice = initial.cents === null ? '价格待公布' : usd.format(initial.cents / 100);
  return `<form class="purchase-form" method="post" data-purchase="${escape(item.slug)}" data-options="${escape(JSON.stringify(options))}"${stockLabels[initial.stock] ? ' data-pending-selection' : ''}${item.preview ? ' data-draft-preview' : ''}${viewOnly ? ' data-view-only' : ''}${item.sample ? ' data-sample' : ''}>
${fields}
${cardNotes ? '' : '<p class="shop-hint" data-variant-note hidden></p>'}
${item.priceMode !== 'hidden' ? `<p class="selected-price">组合单价 <strong data-unit-price>${unitPrice}</strong></p>` : ''}
${quantityStepper('purchase-quantity', 1)}
<fieldset class="purchase-options" data-delivery><legend>交付渠道</legend>
<p data-single-channel hidden></p>
${Object.entries(channelLabels).map(([key, name]) => radio('fulfillment', key, name, { checked: key === initial.fulfillment })).join('')}
<p class="shop-hint" data-channel-note hidden></p>
${item.delivery && !Object.values(channelLabels).includes(item.delivery) ? `<p class="shop-hint">交付说明 · ${escape(item.delivery)}</p>` : ''}
</fieldset>
<div class="purchase-total"><span>${item.sample ? '样例小计' : '商品小计'}</span><output aria-live="polite">${unitPrice}</output></div>
<div class="shop-actions"><button type="submit" class="shop-primary" disabled>${viewOnly ? '仅供浏览' : '加入购物车'}</button><a class="pill" href="cart.html">查看购物车</a></div>
<p class="shop-status" role="status"></p>
</form>`;
}

function recommendations(items, images) {
  const recommended = recommendedProducts(items);
  return recommended.length ? `<section class="shop-recommendations">
<div class="section-heading"><h2>你可能还喜欢</h2><a href="products.html">浏览产品</a></div>
${grid(recommended, item => productCard(item, images), 'grid')}
</section>` : '';
}

function productGallery(item, images) {
  if (!item.image) return '';
  const photos = [{ image: item.image, alt: item.imageAlt }, ...(item.gallery || [])];
  const multi = photos.length > 1;
  return `<section class="product-visual product-gallery" data-gallery aria-label="商品图片">
<div class="gallery-stage">${photos.map((photo, index) => zoomableImage({
    image: photo.image, imageAlt: photo.alt || `${item.title}${multi ? ` · 第 ${index + 1} 张` : ''}`
  }, 'product-image', ` data-gallery-slide${index ? ' hidden' : ''}`, { images, priority: index === 0 })).join('\n')}</div>
${multi ? `<div class="gallery-controls" hidden>
<button class="icon-button gallery-arrow" type="button" data-gallery-step="-1" aria-label="上一张图片" disabled></button>
<div class="gallery-dots" role="group" aria-label="选择商品图片">${photos.map((_, index) =>
    `<button type="button" data-gallery-index="${index}" aria-label="第 ${index + 1} 张图片" aria-pressed="${index === 0}"></button>`).join('')}</div>
<button class="icon-button gallery-arrow" type="button" data-gallery-step="1" aria-label="下一张图片"></button>
</div>
<span class="gallery-status" role="status"></span>` : ''}
</section>`;
}

function productIntro(item) {
  if (!item.highlights) return item.summary ? `<p class="product-intro">${escape(item.summary)}</p>` : '';
  const highlights = item.highlights.split('\n');
  const rows = highlights.map(line => line.match(/^(.+?)\s*｜\s*(.+)$/));
  if (rows.every(Boolean)) {
    return `<dl class="product-plan" aria-label="运营商套餐">${rows.map(([, label, value]) =>
      `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>`;
  }
  return `<ul class="product-highlights" role="list" aria-label="商品要点">${highlights.map(line => `<li>${escape(line)}</li>`).join('')}</ul>`;
}

function productDetails(item, products, articles, images) {
  const photo = productGallery(item, images);
  const info = [item.region, item.category].filter(Boolean).map(escape).join(' · ');
  const official = item.url ? `<a class="pill" href="${escape(item.url)}">前往官方网站 <svg class="external-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10"/></svg></a>` : '';
  const guides = articles.filter(article => article.related.includes(item.slug))
    .map(article => `<li><a href="${pageRoute('articles', article)}">${escape(article.title)}</a></li>`);
  return `<article class="product-detail${photo ? '' : ' product-detail-text'}">
${photo || ''}
<div class="product-information">
${info ? `<p class="product-kicker">${info}</p>` : ''}
<h1>${escape(item.title)}</h1>
${productIntro(item)}
<div class="product-offer">
<p class="product-price">${item.sample ? '<span>样例价格</span> ' : ''}${displayPrice(item)}</p>
${detailActions('products', item)}
</div>
${purchaseForm(item)}
${item.category === '通信' && item.status === 'published' ? '<p class="shop-hint">下单前请核对设备兼容性与使用地区。<a href="usage-guides">使用指南</a> · <a href="statement#sim-risks">使用风险与售后</a></p>' : ''}
${item.body ? `<section class="product-description"><h2>商品说明</h2><div class="content-body">${legacyBlocks(item.body).map(block => bodyBlock(block, item, { headingTag: 'h3' })).join('\n')}</div></section>` : ''}
${item.notice ? `<p class="product-notice"><strong>购买须知</strong> ${escape(item.notice).replace(/\r?\n/g, '<br>')}</p>` : ''}
${guides.length ? `<section class="product-description"><h2>相关使用指南</h2><ul>${guides.join('')}</ul></section>` : ''}
${official ? `<div class="content-actions">${official}</div>` : ''}
</div>
</article>
${recommendations(products.filter(product => product.slug !== item.slug), images)}`;
}

function articleDetails(item, products, images) {
  const year = item.date ? formatter.formatToParts(new Date(item.date)).find(part => part.type === 'year')?.value : '';
  const labels = [
    year ? `<li><time datetime="${year}">${year}</time></li>` : '',
    ...item.tags.filter(tag => tag !== year).map(tag => `<li>${escape(tag)}</li>`)
  ].join('');
  const related = item.related.map(id => products.find(product => product.slug === id)).filter(Boolean);
  const links = related.length ? `<nav class="content-actions" aria-label="相关产品">${related.map(product => `<a class="pill" href="${pageRoute('products', product)}">${escape(product.title)}</a>`).join('')}</nav>` : '';
  const first = item.blocks[0];
  const hero = ['image', 'cover'].includes(first?.type) ? bodyBlock(first, item, { hero: true, images }) : '';
  const sections = [];
  let sectionNumber = 0;
  let parentSection;
  const body = item.blocks.slice(hero ? 1 : 0).map(block => {
    if (block.type !== 'heading' && block.type !== 'subheading') return bodyBlock(block, item, { images });
    const sectionId = `article-section-${++sectionNumber}`;
    const section = { id: sectionId, text: escape(block.text), children: [] };
    if (block.type === 'subheading' && parentSection) parentSection.children.push(section);
    else sections.push(section);
    if (block.type === 'heading') parentSection = section;
    return bodyBlock(block, item, { sectionId });
  }).join('\n');
  const sectionLink = section => `<a href="#${section.id}">${section.text}</a>`;
  const outlineList = sectionNumber > 1 ? `<ul>
${sections.map(section => `<li>${sectionLink(section)}${section.children.length ? `<ul>${section.children.map(child => `<li>${sectionLink(child)}</li>`).join('')}</ul>` : ''}</li>`).join('\n')}
</ul>` : '';
  const outline = outlineList ? `<nav class="article-outline article-outline-desktop" aria-label="本文目录">
${outlineList}
</nav>
<nav class="article-outline article-outline-mobile" aria-label="本文目录" inert>
<div class="article-outline-panel">
<button class="article-outline-toggle" type="button" aria-expanded="false" aria-controls="article-outline-sections"><span>${sections[0].text}</span></button>
<button class="article-outline-close" type="button" aria-label="收起目录" hidden></button>
<div class="article-outline-sections" id="article-outline-sections" hidden>${outlineList}</div>
</div>
</nav>` : '';
  return `<article class="research-article">
<div class="article-toolbar"><a href="research.html">探索研究</a>${detailActions('articles', item)}</div>
<div class="article-header">
${articleMeta(item)}
<h1>${escape(item.title)}</h1>
${item.summary ? `<p class="article-intro">${escape(item.summary)}</p>` : ''}
</div>
${hero}
<div${outline ? ' class="article-layout"' : ''}>
${outline}
<div class="article-reading">
<div class="content-body">${body}</div>
${links}
</div>
</div>
<div class="article-end">
<div class="article-end-inner">
${labels ? `<ul class="article-tags" aria-label="发布年份与标签">${labels}</ul>` : ''}
<div class="article-author">
<h2>作者</h2>
<p>${escape(item.author)}</p>
</div>
</div>
</div>
</article>`;
}

function slot(text, name, value, js = false) {
  const open = js ? `  // BEGIN ADMIN: ${name}` : `<!-- BEGIN ADMIN: ${name} -->`;
  const close = js ? `  // END ADMIN: ${name}` : `<!-- END ADMIN: ${name} -->`;
  const start = text.indexOf(open);
  const end = text.indexOf(close);
  if (start < 0 || end <= start) throw new Error(`缺少生成标记 ${name}。`);
  return `${text.slice(0, start + open.length)}\n${value}\n${text.slice(end)}`;
}

function grid(items, render, className, fallback = '') {
  return items.length ? `<div class="${className}">\n${items.map(item => render(item)).join('\n')}\n</div>` : fallback;
}

function filters(items, key, label) {
  const options = ['全部', ...new Set(items.map(item => item[key]).filter(Boolean))];
  return `<fieldset data-filter="${key}">\n<legend>${label}</legend>\n${options.map((option, index) => `<button type="button" aria-pressed="${index === 0}" data-filter-value="${index ? escape(option) : ''}">${escape(option)}</button>`).join('\n')}\n</fieldset>`;
}

function pageShell(shell, title, content, scripts = '', parent = '') {
  return shell
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)} · NIJIEHON</title>`)
    .replace('</head>', scripts + '</head>')
    .replace(/<main\b[^>]*>[\s\S]*?<\/main>/, () => `<main>\n${content}\n</main>`)
    .replace(/(<nav class="footer-crumb"[^>]*>.*?)<span aria-current="page">[^<]*<\/span>/, (_, opening) => `${opening}${parent}<span aria-current="page">${escape(title)}</span>`);
}

const networkOptions = () => Object.entries(paymentConfig.usdtNetworks).map(([value, { label }]) =>
  `<option value="${escape(value)}">${escape(label)}</option>`).join('');

function paymentPanel(order = false) {
  return `<section class="support-panel support-payment" data-payment hidden aria-labelledby="payment-title">
<h${order ? '3' : '2'} id="payment-title">${order ? '完成付款' : '选择付款方式'}</h${order ? '3' : '2'}>
<p class="shop-hint" data-payment-hint></p>
<div class="support-methods">
${(order ? [['usdt', 'USDT']] : [['wechat', '微信赞赏码'], ['alipay', '支付宝'], ['usdt', 'USDT']]).map(([id, title]) => `<details class="support-method" name="payment-method" data-method="${id}">
<summary><span>${order ? '查看 USDT 收款信息' : title}</span><small data-coming-soon hidden>敬请期待</small></summary>
<div class="support-method-content">
<p>转账金额 <strong data-method-amount></strong></p>
${id === 'usdt' ? `${order ? '<p>付款网络 <strong data-active-network></strong></p>' : `<label class="support-field">付款网络<select data-usdt-network>${networkOptions()}</select></label>`}
<div data-wallet hidden>
<p class="support-warning"><strong data-network-warning></strong></p>
<div data-qr></div>
<label class="support-field">收款地址<input type="text" readonly data-wallet-address></label>
<button type="button" data-copy-wallet>复制钱包地址</button>
<p class="shop-hint" role="status" data-copy-status></p>
<p class="shop-hint">可使用支持所选网络的钱包或交易所账户。发送时请选择 USDT 和上方网络，核对收款地址及实际到账金额。</p>
<p class="shop-hint">请勿分享私钥或签署未知授权。网络费由发送端显示，转账后请等待到账确认。</p>
</div>
<p class="shop-hint" data-no-wallet>USDT 收款地址暂未配置，请先勿转账。</p>` : '<div data-qr></div>'}
</div>
</details>`).join('\n')}
</div>
</section>`;
}

function donationPayment() {
  if (paymentConfig.donationsEnabled) return `${paymentPanel()}\n<noscript><p>请启用 JavaScript 后使用赞赏。</p></noscript>`;
  return `<section class="support-panel" aria-labelledby="donation-paused-title">
<h2 id="donation-paused-title">赞赏支付暂未开放</h2>
<ul class="support-methods support-paused-methods" role="list" aria-label="赞赏支付方式">
${['微信赞赏码', '支付宝', 'USDT'].map(method => `<li><span>${method}</span><small>敬请期待</small></li>`).join('\n')}
</ul>
</section>`;
}

function checkoutStep(id, title, markup) {
  return `<li class="checkout-step" data-step="${id}">
<div class="checkout-step-heading">
<h3 id="checkout-${id}" tabindex="-1">${title}</h3>
<button class="checkout-change" type="button" data-step-edit="${id}" aria-label="修改${title}" hidden>修改</button>
</div>
<p class="checkout-step-summary" data-step-summary hidden></p>
<div class="checkout-step-content" data-step-content hidden>${markup}</div>
</li>`;
}

function cartPage(shell, products, fees, images) {
  return pageShell(shell, '购物车', `<div class="cart-page" data-cart aria-busy="true">
<div data-cart-bag>
<h1 id="cart-title" tabindex="-1">购物车</h1>
<p class="cart-loading">正在读取购物车…</p>
<noscript><p>请开启 JavaScript 查看购物车。</p></noscript>
<section class="cart-empty" aria-labelledby="cart-empty-title" hidden>
<h2 id="cart-empty-title">你的购物车是空的</h2>
<a class="pill shop-primary" href="products.html">浏览产品</a>
</section>
<ul class="cart-items" aria-label="购物车商品"></ul>
<template data-cart-item>
<li class="cart-item">
<input class="cart-choice" type="checkbox" data-control="selected">
<div class="cart-image"><img alt="" loading="lazy"></div>
<div class="cart-item-detail"><h2><a class="cart-item-title"></a></h2><p class="cart-variant"></p><p class="shop-stock" hidden></p></div>
<div class="cart-item-controls">
<strong class="cart-line-total"></strong>
${quantityStepper()}
<div class="cart-item-actions"><button type="button" data-control="edit" aria-haspopup="dialog" aria-controls="cart-edit">编辑选项</button><button type="button" data-control="remove">移除</button></div>
</div>
</li>
</template>
<dialog class="cart-dialog" id="cart-edit" aria-labelledby="cart-edit-title">
<div class="account-dialog-heading"><h2 id="cart-edit-title">编辑商品选项</h2><button type="button" class="icon-button" aria-label="关闭编辑窗口" data-close-cart-edit>×</button></div>
<form class="cart-edit-form" method="dialog">
<p class="shop-hint" data-edit-product></p>
<label>规格<select name="variant" required autofocus></select></label>
${quantityStepper('cart-edit-quantity')}
<div class="purchase-total"><span>商品小计</span><output aria-live="polite"></output></div>
<button class="shop-primary" type="submit">保存更改</button>
<p class="shop-status" role="status"></p>
</form>
</dialog>
<p class="shop-status" role="status" data-cart-status></p>
</div>
<section class="checkout" aria-labelledby="checkout-title" data-tax-rate="${fees.taxRate}" data-tax-promo="${fees.taxPromo}" data-shipping-usd="${fees.shippingUsd}" hidden>
<h2 id="checkout-title" tabindex="-1">结算</h2>
<p class="shop-hint" data-checkout-note></p>
<div class="checkout-grid">
<div class="checkout-flow">
<div data-checkout-start hidden>
<p>核对所选商品、规格和金额。准备好后继续结算。</p>
<a class="pill shop-primary" href="#checkout-title">继续结算</a>
</div>
<a href="#cart-title" data-checkout-back hidden>返回购物车修改商品</a>
<section class="checkout-login" aria-labelledby="checkout-login-title" data-checkout-login hidden>
<h3 id="checkout-login-title">登录后继续结算</h3>
<p>登录后可使用账号邮箱结账和查看订单。购物车会为你保留。</p>
<a class="pill shop-primary" href="index.html?next=checkout#login" data-checkout-sign-in hidden>登录</a>
</section>
<ol class="checkout-steps" aria-label="结算步骤" data-order-create hidden>
${checkoutStep('method', '付款方式', `
<fieldset class="checkout-choices" aria-labelledby="checkout-method" disabled data-method-options>
<label class="checkout-choice"><input type="radio" name="checkout-method" value="usdt"><span><strong>USDT</strong><small>通过钱包或交易所转账</small></span></label>
<label class="checkout-choice"><input type="radio" name="checkout-method" value="wechat" disabled><span><strong>微信支付</strong></span><small>敬请期待</small></label>
<label class="checkout-choice"><input type="radio" name="checkout-method" value="alipay" disabled><span><strong>支付宝</strong></span><small>敬请期待</small></label>
</fieldset>
<button class="shop-primary checkout-next" type="button" data-step-next="network" disabled>继续选择网络</button>`)}
${checkoutStep('network', '转账网络', `
<p>选择钱包或交易所支持的 USDT 网络。</p>
<fieldset class="checkout-choices" aria-labelledby="checkout-network">
${Object.entries(paymentConfig.usdtNetworks).map(([id, { label }]) => `<label class="checkout-choice"><input type="radio" name="checkout-network" value="${escape(id)}"><span><strong>${escape(label)}</strong></span></label>`).join('\n')}
</fieldset>
<button class="shop-primary checkout-next" type="button" data-step-next="delivery" disabled>继续确认交付信息</button>`)}
${checkoutStep('delivery', '交付信息', `
<div class="checkout-email"><span>账号邮箱</span><strong data-checkout-email></strong></div>
<p data-digital-delivery>线上商品将通过此邮箱交付。</p>
<section class="address-card checkout-address" aria-labelledby="checkout-address-title" hidden>
<div class="section-heading"><h4 id="checkout-address-title">收货地址</h4></div>
<p class="shop-hint">请保存收货地址和联系电话，再继续核对订单。</p>
<div data-address-editor></div>
</section>
<button class="shop-primary checkout-next" type="button" data-step-next="review">继续核对订单</button>`)}
${checkoutStep('review', '核对订单', `
<dl class="checkout-review">
<div class="checkout-review-products"><dt>所选商品</dt><dd><ul data-review-items></ul><small data-review-fees></small></dd></div>
<div><dt>付款方式</dt><dd data-review-method></dd></div>
<div><dt>交付邮箱</dt><dd data-review-email></dd></div>
<div data-review-shipping-row hidden><dt>收货地址</dt><dd data-review-shipping></dd></div>
<div><dt>应付合计</dt><dd data-review-total></dd></div>
</dl>
<p data-review-instructions>生成订单后，在本页查看收款信息。转账后提交 TxID。</p>
<p class="shop-hint">下单前请阅读<a href="terms">服务条款</a>、<a href="privacy">隐私政策</a>和<a href="statement">声明</a>，并核对交付范围与售后条件。</p>
<form data-order-form method="post">
<button class="shop-primary checkout-next" type="submit">确认下单</button>
</form>`)}
</ol>
<p class="shop-status" role="status" data-order-status></p>
<div data-existing-order hidden>
<p>这份清单已有一笔待处理订单。</p>
<a class="pill shop-primary" data-existing-order-link>查看并管理订单</a>
</div>
<div class="checkout-payment" data-payment-root>
<section class="support-panel checkout-confirmed" data-order-reference hidden>
<h3 data-confirmation-status tabindex="-1"></h3>
<p>订单编号 <strong data-order-id></strong></p>
<p data-order-instructions></p>
<dl class="checkout-review order-delivery">
<div><dt>付款方式</dt><dd data-order-method></dd></div>
<div data-payment-deadline-row hidden><dt>付款截止</dt><dd data-payment-deadline></dd></div>
<div><dt>交付邮箱</dt><dd data-order-email></dd></div>
<div data-order-shipping-row hidden><dt>收货地址</dt><dd data-order-shipping></dd></div>
<div data-order-txid-row hidden><dt>交易哈希（TxID）</dt><dd data-order-txid></dd></div>
</dl>
<div class="support-actions">
<a class="pill" href="account.html#account-orders">查看我的订单</a>
<a class="pill" href="cart.html#cart-title">返回购物车</a>
</div>
<div class="checkout-order-actions" data-order-actions hidden>
<div data-can-cancel hidden>
<p data-cancel-hint></p>
<button type="button" data-cancel-order>取消订单</button>
</div>
<a href="https://t.me/NijiEhon" data-order-help>通过 Telegram 联系订单支持</a>
</div>
</section>
${paymentPanel(true)}
<section class="support-panel" data-order-proof hidden aria-labelledby="receipt-title">
<h3 id="receipt-title">提交付款凭证</h3>
<p data-order-proof-hint></p>
<form class="support-form" data-order-proof-form method="post">
<div class="support-field"><label for="order-txid">交易哈希（TxID）</label><input id="order-txid" name="txid" maxlength="66" minlength="64" pattern="(?:0[xX])?[A-Fa-f0-9]{64}" autocomplete="off" spellcheck="false" required></div>
<div class="support-actions"><button type="submit" class="shop-primary">提交 TxID</button></div>
</form>
<p class="shop-status" role="status" data-proof-status></p>
</section>
</div>
<dialog class="cart-dialog" data-cancel-dialog aria-labelledby="cancel-order-title" aria-describedby="cancel-order-hint">
<h3 id="cancel-order-title">确认取消订单？</h3>
<p id="cancel-order-hint" data-cancel-description></p>
<form class="support-actions" data-cancel-form>
<button type="button" data-keep-order autofocus>保留订单</button>
<button type="submit" class="shop-primary">确认取消订单</button>
</form>
<p class="shop-status" role="status" data-cancel-status></p>
</dialog>
</div>
<aside class="checkout-summary" aria-labelledby="checkout-summary-title" data-checkout-summary>
<h3 id="checkout-summary-title">订单摘要</h3>
<div class="checkout-order" data-checkout-order>
<ul aria-label="所选商品"></ul>
</div>
<dl>
<div><dt>商品小计</dt><dd data-checkout-subtotal></dd></div>
<div><dt>税费</dt><dd data-checkout-tax></dd></div>
<div><dt>运费</dt><dd data-checkout-shipping></dd></div>
<div class="checkout-total"><dt data-checkout-total-label>应付合计</dt><dd data-checkout-total></dd></div>
</dl>
</aside>
</div>
</section>
</div>
${recommendations(products, images)}`,
  '<script type="module" src="cart.js"></script>\n<script type="module" src="address.js"></script>\n',
  '<a href="products.html">产品</a> / ');
}

function favoritesPage(shell, collection, items, images) {
  const product = collection === 'products';
  const title = product ? '商品收藏' : '收藏夹';
  const browse = product ? 'products.html' : 'research.html';
  const other = product ? 'favorite-articles.html' : 'favorite-products.html';
  const cards = product ? item => productCard(item, images, true) : item =>
    `<div class="tile favorite-article-card" data-favorite-item="${route('articles', item.slug)}" hidden>
${articleCard(item, images, true, true)}${favoriteButton('articles', item, true)}</div>`;
  return pageShell(shell, title, `<section class="favorites-page" data-favorites-list aria-labelledby="favorites-title">
<div class="section-heading"><h1 id="favorites-title" tabindex="-1">${title}</h1><a href="${other}">${product ? '收藏文章' : '收藏商品'}</a></div>
<div class="favorites-empty" data-favorites-empty>
<p>还没有收藏的${product ? '商品' : '文章'}。</p>
<a class="pill" href="${browse}">${product ? '浏览产品' : '探索研究'}</a>
</div>
${grid(items, cards, 'grid')}
</section>`, '', `<a href="${browse}">${product ? '产品' : '研究'}</a> / `);
}

export function detail(shell, collection, item, products, articles, images) {
  const article = collection === 'articles';
  const section = article ? '研究' : '产品';
  const list = article ? 'research.html' : 'products.html';
  const available = item.status !== 'archived' || item.preview;
  const content = !available ? `<article><h1>${escape(item.title)}</h1><p>这项内容目前未公开。</p></article>` : article ? articleDetails(item, products, images) : productDetails(item, products, articles || [], images);
  const extraScript = available && !article ? '<script type="module" src="product.js"></script>\n' : '';
  const firstBlock = article ? item.blocks?.[0] : null;
  const primaryImage = !article || firstBlock?.type === 'cover' ? item.image : firstBlock?.image;
  const html = publicMarkup(preloadImage(pageShell(shell, item.title, content, extraScript, `<a href="${list}">${section}</a> / `), primaryImage));
  if (!available || (item.preview && !item.publicItem)) return searchHead(html);
  const indexable = !item.preview && item.status === 'published';
  item = item.publicItem || item;
  const file = pageRoute(collection, item);
  const firstParagraph = article ? item.blocks.find(block => block.type === 'text')?.text : item.body;
  const excerpt = Array.from((firstParagraph || '').replace(/\s+/g, ' ').trim());
  const summary = item.summary || (excerpt.length > 160 ? excerpt.slice(0, 159).join('') + '…' : excerpt.join('')) || item.title;
  const productData = indexable && !article ? productStructuredData(item, file, summary) : '';
  return searchHead(html, file, indexable ? summary : '', shareMetadata(item, file, summary, article) + productData);
}

function redirectPage(file) {
  const href = pageHref(file);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0;url=${href}">
<title>网址已更新 · NIJIEHON</title>
</head>
<body><p><a href="${href}">打开页面</a></p></body>
</html>
`;
}

export function render(data, read, images) {
  const productsShell = read('products.html');
  const researchShell = read('research.html');
  const { products, articles, poster } = data;
  const researchArticles = articles.toSorted((a, b) => Number(b.pinned) - Number(a.pinned) || compareArticles(a, b));
  const pages = new Map();
  const banner = imageTag({ image: poster.image, imageAlt: poster.alt }, 'banner', {
    images, priority: true, attributes: poster.position === 'center' ? '' : ` style="object-position:center ${poster.position}"`
  });
  const card = item => productCard(item, images);
  let home = slot(preloadImage(read('index.html'), poster.image), 'poster', banner);
  home = slot(home, 'home-products', grid(recommendedProducts(products), card, 'grid', '<p>暂无上架产品。</p>'));
  pages.set('index.html', slot(home, 'home-articles', grid(researchArticles.slice(0, 6), item => articleCard(item, images), 'article-list home-article-list', '<p>暂无已发布文章。</p>')));
  pages.set('products.html', slot(productsShell, 'catalog', [
    filters(products, 'region', '使用地区'),
    filters(products, 'category', '产品分类'),
    `<p id="catalog-status" class="catalog-status" role="status">共 ${products.length} 项产品</p>`,
    grid(products, card, 'grid'),
    `<div id="empty" class="catalog-empty"${products.length ? ' hidden' : ''}><p>${products.length ? '找不到符合条件的产品。' : '暂无上架产品。'}</p>${products.length ? '<button type="button">清除筛选</button>' : ''}</div>`
  ].join('\n')));
  pages.set('cart.html', cartPage(productsShell, products, normalizeCheckoutFees(data.checkoutFees), images));
  pages.set('donate.html', slot(read('donate.html'), 'payment-methods', donationPayment()));
  pages.set('favorite-products.html', favoritesPage(productsShell, 'products', products, images));
  pages.set('favorite-articles.html', favoritesPage(researchShell, 'articles', articles, images));
  pages.set('catalog.js', `// Generated by tools/admin/content.mjs.\nexport const catalog = ${JSON.stringify(webCatalog(products, images), null, 2)};\n`);
  pages.set('checkout-fees.js', `// Generated by tools/admin/content.mjs.\nexport const checkoutFees = ${JSON.stringify(normalizeCheckoutFees(data.checkoutFees))};\n`);
  const researchCards = [
    grid(researchArticles.slice(0, 3), item => articleCard(item, images, true), 'grid', '<p>暂无已发布文章。</p>'),
    grid(researchArticles.slice(3), item => articleCard(item, images), 'article-list')
  ].filter(Boolean).join('\n');
  pages.set('research.html', slot(researchShell, 'research', researchCards));
  pages.set('design.html', pageShell(read('statement.html'), '设计规范', read('tools/admin/design.html').trim(), '<script type="module" src="design-demo.js"></script>\n'));
  pages.set('usage-guides.html', pageShell(productsShell, '使用指南', read('tools/admin/usage-guides.html').trim(), '', '<a href="products">产品</a> / '));
  const indexable = Object.keys(publicDescriptions);
  for (const collection of collections) {
    for (const item of data[collection]) {
      const file = pageRoute(collection, item);
      pages.set(file, detail(collection === 'products' ? productsShell : researchShell, collection, item, products, researchArticles, images));
      if (item.status === 'published') indexable.push(file);
    }
  }
  for (const name of data.retired) {
    const collection = name.startsWith('product-') ? 'products' : 'articles';
    pages.set(name, detail(collection === 'products' ? productsShell : researchShell, collection, { title: collection === 'products' ? '产品已下架' : '文章已撤下', status: 'archived' }, products));
  }
  const redirects = ['# Generated by tools/admin/content.mjs.'];
  for (const [from, to] of pageRedirects(data)) {
    pages.set(from, redirectPage(to));
    const path = from.slice(0, -5);
    redirects.push(...[from, path, path + '/'].map(source => `/${source} /${to.slice(0, -5)} 301`));
  }
  pages.set('_redirects', redirects.join('\n') + '\n');
  const search = collections.toReversed().flatMap(collection => data[collection].map(item => `  ${JSON.stringify([pageHref(pageRoute(collection, item)), item.title, collection === 'products' ? '产品' : '指南', [item.keywords, item.summary, item.category, item.region, item.author, ...(item.tags || [])].filter(Boolean).join(' ')])},`));
  search.unshift(`  ${JSON.stringify(['usage-guides', '使用指南', '指南', 'SIM eSIM 开卡 激活 续费 兼容性 无服务'])},`);
  pages.set('site.js', slot(read('site.js'), 'search', search.join('\n'), true));
  for (const [file, description] of Object.entries(publicDescriptions)) {
    pages.set(file, searchHead(pages.get(file) ?? read(file), file, description));
  }
  for (const file of [...utilityPages, 'cart.html', 'favorite-products.html', 'favorite-articles.html']) {
    pages.set(file, searchHead(pages.get(file) ?? read(file)));
  }
  pages.set('sitemap.xml', sitemap(indexable));
  for (const [file, contents] of pages) if (file.endsWith('.html')) pages.set(file, publicMarkup(contents));
  return pages;
}
