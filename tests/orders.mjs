import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ordersApi } from '../orders/api.js';
import { paymentConfig } from '../payment-config.js';

test('order snapshots, retries, payment matching, and administrator access', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../orders/schema.sql', import.meta.url), 'utf8'));
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const bind = (...values) => ({
        first: () => statement.get(...values), all: () => ({ results: statement.all(...values) }),
        run: () => ({ meta: { changes: statement.run(...values).changes } })
      });
      return { ...bind(), bind };
    }
  };
  const paidToken = 'test-admin-session-00000000000000000000';
  const options = [{ id: 'ship', name: '实体', channelLabel: '寄送', fulfillment: 'physical', cents: 300, stock: 'available' }];
  const api = async (route = '', body, admin = false, origin = 'https://shop.test') => {
    const request = new Request('https://shop.test/api/orders' + route, {
      method: body ? 'POST' : 'GET',
      headers: { Origin: origin, ...(admin ? { Authorization: 'Bearer ' + paidToken } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const result = await ordersApi(request, {
      db, adminToken: paidToken,
      getCatalog: () => [{ slug: 'product', title: '测试商品', status: 'published', options }],
      getFees: () => ({ taxRate: 8.25, shippingUsd: 1.25 })
    });
    return { status: result.status, body: await result.json() };
  };
  const request = {
    key: 'a'.repeat(64), network: 'erc20', email: 'test@example.com',
    shipping: '收件人 123 某地', expectedCents: 450, lines: [{ slug: 'product', optionId: 'ship', quantity: 1 }]
  };
  assert.deepEqual((await api('/admin', undefined, true)).body.orders, []);
  assert.equal((await api('', request, false, 'https://other.test')).status, 403);
  assert.equal((await api('', { ...request, expectedCents: 1 })).status, 409);
  assert.equal((await api('', { ...request, network: 'other' })).status, 400);
  const created = await api('', request);
  assert.equal(created.status, 201);
  assert.equal(created.body.address, paymentConfig.usdtNetworks.erc20.address);
  assert.equal(created.body.tax, 25);
  assert.equal(created.body.shippingFee, 125);
  assert.equal(created.body.cents, 450);
  assert.equal(created.body.email, undefined);
  assert.equal((await api('', request)).body.orderId, created.body.orderId);
  assert.equal((await api('', { ...request, network: 'trc20' })).status, 409);
  assert.equal((await api('/lookup', { key: 'c'.repeat(64), orderId: created.body.orderId })).status, 404);
  assert.equal((await api('/lookup', { key: request.key, orderId: created.body.orderId })).body.orderId, created.body.orderId);
  assert.equal((await api('/admin')).status, 401);
  const txid = '9'.repeat(64);
  const proof = { key: request.key, orderId: created.body.orderId, txid: '0x' + txid };
  assert.equal((await api('/proof', proof)).body.status, 'pending_review');
  assert.equal((await api('/admin?q=' + txid, undefined, true)).body.orders[0].email, request.email);
  assert.equal((await api('/status', { orderId: created.body.orderId, status: 'paid' })).status, 401);
  assert.equal((await api('/status', { orderId: created.body.orderId, status: 'fulfilled' }, true)).status, 409);
  assert.equal((await api('/status', { orderId: created.body.orderId, status: 'paid', txid: '7'.repeat(64) }, true)).status, 409);
  assert.equal((await api('/status', { orderId: created.body.orderId, status: 'paid', txid }, true)).status, 200);
  assert.equal((await api('/status', { orderId: created.body.orderId, status: 'fulfilled' }, true)).status, 200);
  const second = await api('', { ...request, key: 'b'.repeat(64) });
  await api('/proof', { key: 'b'.repeat(64), orderId: second.body.orderId, txid });
  assert.equal((await api('/status', { orderId: second.body.orderId, status: 'paid', txid }, true)).status, 409);
  const trc = await api('', { ...request, key: 'd'.repeat(64), network: 'trc20' });
  assert.equal(trc.body.address, paymentConfig.usdtNetworks.trc20.address);
  sqlite.close();
});
