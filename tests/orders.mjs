import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ordersApi } from '../orders/api.js';
import { paymentConfig } from '../payment-config.js';

test('verified checkout, order ownership, saved delivery details and payment matching', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../orders/schema.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../orders/migrations/0003-commerce-monitoring.sql', import.meta.url), 'utf8'));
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
  const options = [
    { id: 'ship', name: '实体', channelLabel: '寄送', fulfillment: 'physical', cents: 300, stock: 'available' },
    { id: 'free', name: '免费', channelLabel: '线上', fulfillment: 'digital', cents: 0, stock: 'available' }
  ];
  const email = 'test@example.com';
  let catalogUnavailable = false;
  const api = async (route = '', body, admin = false, origin = 'https://shop.test', identity = 'alice') => {
    const request = new Request('https://shop.test/api/orders' + route, {
      method: body ? 'POST' : 'GET',
      headers: { Origin: origin, ...(admin ? { Authorization: 'Bearer ' + paidToken } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const result = await ordersApi(request, {
      db, adminToken: paidToken, preview: catalogUnavailable,
      getUser: () => identity ? { id: identity, email: identity === 'alice' ? email : 'other@example.com' } : null,
      getCatalog: () => {
        if (catalogUnavailable) throw new Error('Catalog unavailable');
        return [{ slug: 'product', title: '测试商品', status: 'published', options }];
      },
      getFees: () => ({ taxRate: 8.25, shippingUsd: 1.25 })
    });
    return { status: result.status, body: result.status === 204 ? null : await result.json() };
  };
  const request = {
    key: 'a'.repeat(64), method: 'usdt', network: 'erc20', email: 'unverified@example.com',
    expectedCents: 450, lines: [{ slug: 'product', optionId: 'ship', quantity: 1 }]
  };
  assert.deepEqual((await api('/admin', undefined, true)).body.orders, []);
  assert.equal((await api('', request, false, 'https://shop.test', null)).status, 401);
  assert.equal((await api('/donation', { network: 'trc20' }, false, 'https://shop.test', null)).status, 401);
  const donation = await api('/donation', { network: 'trc20' });
  if (paymentConfig.donationsEnabled) assert.equal(donation.body.address, paymentConfig.usdtNetworks.trc20.address);
  else {
    assert.equal(donation.status, 503);
    assert.equal(donation.body.address, undefined);
  }
  assert.equal((await api('', request, false, 'https://other.test')).status, 403);
  assert.equal((await api('', request)).status, 400);
  const address = { recipient: '收件人', phone: '123', country: '国家', city: '城市', street: '街道' };
  const saved = await api('/shipping', { address });
  assert.equal(saved.status, 200);
  request.addressRevision = saved.body.revision;
  assert.equal((await api('/shipping', undefined, false, 'https://shop.test', 'bob')).body.address, null);
  assert.equal((await api('', { ...request, addressRevision: 'other' })).status, 409);
  assert.equal((await api('', { ...request, method: 'wechat' })).status, 400);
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
  assert.equal((await api('/lookup', { orderId: created.body.orderId }, false, 'https://shop.test', 'bob')).status, 404);
  assert.equal((await api('/lookup', { orderId: created.body.orderId })).body.orderId, created.body.orderId);
  assert.equal((await api('/mine')).body.orders[0].orderId, created.body.orderId);
  assert.deepEqual((await api('/mine', undefined, false, 'https://shop.test', 'bob')).body.orders, []);
  assert.equal((await api('/admin')).status, 401);
  const txid = '9'.repeat(64);
  const proof = { key: request.key, orderId: created.body.orderId, txid: '0x' + txid };
  assert.equal((await api('/proof', proof)).body.status, 'pending_review');
  assert.equal((await api('/cancel', { orderId: created.body.orderId })).status, 409);
  const adminOrder = (await api('/admin?q=' + txid, undefined, true)).body.orders[0];
  assert.equal(adminOrder.email, email);
  assert(adminOrder.shipping.includes(address.phone));
  assert.equal((await api('/status', { orderId: created.body.orderId, status: 'paid' })).status, 401);
  assert.equal((await api('/status', { orderId: created.body.orderId, status: 'fulfilled' }, true)).status, 409);
  assert.equal((await api('/status', { orderId: created.body.orderId, status: 'paid', txid: '7'.repeat(64) }, true)).status, 409);
  assert.equal((await api('/status', { orderId: created.body.orderId, status: 'paid', txid }, true)).status, 200);
  assert.equal((await api('/cancel', { orderId: created.body.orderId })).status, 409);
  assert.equal((await api('/status', { orderId: created.body.orderId, status: 'fulfilled' }, true)).status, 200);
  assert.equal((await api('/cancel', { orderId: created.body.orderId })).status, 409);
  const second = await api('', { ...request, key: 'b'.repeat(64) });
  await api('/proof', { key: 'b'.repeat(64), orderId: second.body.orderId, txid });
  assert.equal((await api('/status', { orderId: second.body.orderId, status: 'paid', txid }, true)).status, 409);
  const trc = await api('', { ...request, key: 'd'.repeat(64), network: 'trc20' });
  assert.equal(trc.body.address, paymentConfig.usdtNetworks.trc20.address);
  const cancel = { orderId: trc.body.orderId };
  assert.equal((await api('/cancel', cancel, false, 'https://shop.test', 'bob')).status, 404);
  assert.equal((await api('/cancel', cancel, false, 'https://shop.test', null)).status, 401);
  assert.equal((await api('/cancel', cancel, false, 'https://other.test')).status, 403);
  const cancelled = await api('/cancel', cancel);
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.status, 'cancelled');
  assert.equal(cancelled.body.address, '');
  assert.equal(cancelled.body.email, email);
  assert(cancelled.body.cancelledAt);
  assert.deepEqual((await api('/cancel', cancel)).body, cancelled.body);
  assert.equal((await api('/lookup', cancel)).body.status, 'cancelled');
  assert.equal((await api('/proof', { ...cancel, txid })).status, 409);
  assert.equal((await api('/mine')).body.orders.find(order => order.orderId === cancel.orderId).status, 'cancelled');
  const cancelledAdmin = (await api('/admin?q=' + cancel.orderId, undefined, true)).body.orders[0];
  assert.equal(cancelledAdmin.status, 'cancelled');
  assert.equal(cancelledAdmin.address, paymentConfig.usdtNetworks.trc20.address);
  assert.equal((await api('', { ...request, key: 'd'.repeat(64), network: 'trc20' })).body.status, 'cancelled');

  const free = await api('', { ...request, key: 'e'.repeat(64), expectedCents: 0,
    lines: [{ slug: 'product', optionId: 'free', quantity: 1 }] });
  assert.equal(free.body.status, 'paid');
  assert.equal((await api('/cancel', { orderId: free.body.orderId })).body.status, 'cancelled');
  assert.equal((await api('/status', { orderId: free.body.orderId, status: 'fulfilled' }, true)).status, 409);

  const race = await api('', { ...request, key: 'f'.repeat(64) });
  const raceOrder = { orderId: race.body.orderId };
  const operations = await Promise.all([api('/cancel', raceOrder), api('/proof', { ...raceOrder, txid })]);
  assert.deepEqual(operations.map(result => result.status).sort(), [200, 409]);
  assert.equal((await api('/lookup', raceOrder)).body.status, operations[0].status === 200 ? 'cancelled' : 'pending_review');
  assert.equal((await api('/monitor')).status, 401);
  assert.equal((await api('/events', { event: 'product_view' }, false, 'https://other.test')).status, 403);
  assert.equal((await api('/events', { event: 'product_view', email })).status, 400);
  for (const event of ['product_view', 'product_view', 'add_to_cart', 'checkout_start']) {
    assert.equal((await api('/events', { event }, false, 'https://shop.test', null)).status, 204);
  }
  catalogUnavailable = true;
  assert.equal((await api('', { ...request, key: '0'.repeat(64) })).status, 503);
  catalogUnavailable = false;
  sqlite.prepare('UPDATE orders SET updated_at = ? WHERE order_id = ?')
    .run(new Date(Date.now() - 25 * 3600000).toISOString(), second.body.orderId);
  const { body: { counts, queue } } = await api('/monitor', undefined, true);
  assert.deepEqual(counts, {
    product_view: 2, add_to_cart: 1, checkout_start: 1, order_created: 5,
    payment_verified: 1, order_fulfilled: 1, order_api_error: 1
  });
  assert.equal(queue.pending, 1 + Number(operations[1].status === 200));
  assert.equal(queue.overdue, 1);
  assert.deepEqual(sqlite.prepare('PRAGMA table_info(commerce_counts)').all().map(column => column.name), ['day', 'event', 'count']);

  const unpaid = await api('', { ...request, key: '8'.repeat(64) });
  const expiredId = { orderId: unpaid.body.orderId };
  assert.equal(Date.parse(unpaid.body.paymentDueAt) - Date.parse(unpaid.body.createdAt), 24 * 3600000);
  sqlite.prepare('UPDATE orders SET created_at = ? WHERE order_id = ?')
    .run(new Date(Date.now() - 25 * 3600000).toISOString(), expiredId.orderId);
  const expired = (await api('/lookup', expiredId)).body;
  assert.equal(expired.status, 'expired');
  assert.equal(expired.address, '');
  assert.equal((await api('/mine')).body.orders.find(order => order.orderId === expiredId.orderId).status, 'expired');
  assert.equal((await api('/cancel', expiredId)).status, 409);
  const lateProof = { ...expiredId, txid: '8'.repeat(64) };
  assert.equal((await api('/proof', lateProof, false, 'https://shop.test', 'bob')).status, 404);
  assert.equal((await api('/proof', lateProof)).body.status, 'pending_review');
  assert.equal((await api('/status', { ...lateProof, status: 'paid' }, true)).body.status, 'paid');
  sqlite.close();
});
