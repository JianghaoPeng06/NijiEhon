import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { normalizeRecord, render } from '../tools/admin/content.mjs';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const data = JSON.parse(read('tools/admin/published.json'));
const product = { slug: 'branch-test', title: '测试商品', status: 'published', summary: '短简介', region: '全球', category: '测试', priceMode: 'priced' };
const dimensions = [{ name: '版本', values: ['纸质', '数字'] }, { name: '封面', values: ['精装', '平装'] }];
const variants = [
  { id: 'hard', selections: [0, 0], price: '19.99', channels: ['physical'], stock: 'available' },
  { id: 'soft', selections: [0, 1], price: '12', channels: ['physical'], stock: 'restock' },
  { id: 'digital', selections: [1, -1], price: '4.50', channels: ['digital', 'physical'], stock: 'available' }
];

test('sparse paths, skipped dimensions and channel-specific cart identities survive regeneration', () => {
  const item = normalizeRecord('products', { ...product, dimensions, variants });
  assert.deepEqual(normalizeRecord('products', item), item);
  const pages = render({ ...data, products: [item], articles: [], retired: [] }, read);
  const [entry] = JSON.parse(pages.get('catalog.js').split('export const catalog = ')[1].trim().slice(0, -1));
  assert.deepEqual(entry.options.map(o => [o.selections, o.id, o.cents, o.stock]), [
    [[0, 0], 'hard:physical', 1999, 'available'], [[0, 1], 'soft:physical', 1200, 'restock'],
    [[1, -1], 'digital:digital', 450, 'available'], [[1, -1], 'digital:physical', 450, 'available']
  ]);
});

test('reject duplicate paths, unknown selections, missing prices and empty channel lists', () => {
  for (const edit of [{ selections: [0, 0] }, { selections: [0, 2] }, { price: '' }, { channels: [] }]) {
    assert.throws(() => normalizeRecord('products', { ...product, dimensions, variants: [variants[0], { ...variants[1], ...edit }] }));
  }
});

test('older SIM configurations retain the price, delivery channel and cart lookup for each path', () => {
  const item = normalizeRecord('products', { ...product, priceMode: 'from', price: '15', variants: [
    { name: '未激活实体卡', price: '', fulfillment: 'physical' },
    { name: '包激活实体卡', price: '40', fulfillment: 'physical' },
    { name: '包激活 eSIM', price: '40', fulfillment: 'esim', stock: 'restock' }
  ] });
  assert.deepEqual(item.variants.map(row => [row.selections, row.price, row.legacyName, row.channels]), [
    [[0, 0], '15', '未激活实体卡', ['physical']], [[0, 1], '40', '包激活实体卡', ['physical']], [[1, 1], '40', '包激活 eSIM', ['digital']]
  ]);
  assert.equal(item.variants[2].stock, 'restock');
});
