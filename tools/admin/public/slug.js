export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function uniqueSlug(label, readable, prefix, reserved) {
  if (!label) return '';
  const ascii = label.normalize('NFKD').toLowerCase().replace(/\p{Mark}/gu, '').replace(/[^a-z0-9]+/g, '-').slice(0, 52).replace(/^-|-$/g, '');
  let hash = 2166136261;
  for (const char of label) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  const base = ascii && readable ? ascii : `${prefix}-${(hash >>> 0).toString(36)}`;
  let result = base;
  for (let suffix = 2; reserved.has(result); suffix++) result = `${base}-${suffix}`;
  return result;
}

export function articleSlug(title, englishTitle, reserved) {
  const english = englishTitle.trim();
  const label = english || title.trim();
  return uniqueSlug(label, Boolean(english) || !/\p{Script=Han}/u.test(label), 'article', reserved);
}

export function productSlug(title, reserved) {
  return uniqueSlug(title.trim(), true, 'item', reserved);
}

export function route(collection, id) {
  return `${collection === 'articles' ? 'guide' : 'product'}-${id}.html`;
}

export function pageRoute(collection, item) {
  return route(collection, item.pageSlug ?? item.slug);
}

export function pageSlugs(item) {
  return [...new Set([item.slug, item.pageSlug, ...(item.pageAliases || [])].filter(Boolean))];
}

export function contentSlugs(data, collection, except) {
  const prefix = collection === 'articles' ? 'guide-' : 'product-';
  return new Set([
    ...data[collection].filter(item => item.slug !== except).flatMap(pageSlugs),
    ...data.retired.flatMap(name => name.startsWith(prefix) ? [name.slice(prefix.length, -5)] : [])
  ]);
}
