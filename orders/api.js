import { newOrderId } from '../order.js';
import { paymentConfig } from '../payment-config.js';

const hex64 = /^[a-f0-9]{64}$/i;
const orderNumber = /^NJ-\d{8}-[0-9A-F]{16}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const addressFields = { recipient: 100, phone: 40, country: 80, region: 80, city: 80, postal: 24, street: 200 };
const browserEvents = new Set(['product_view', 'add_to_cart', 'checkout_start']);
const orderRoutes = new Set(['', 'proof', 'lookup', 'cancel', 'mine', 'shipping', 'status', 'admin']);
const paymentWindowMs = 24 * 60 * 60 * 1000;

function incrementCommerceCount(db, event) {
  return db.prepare(`INSERT INTO commerce_counts (day, event, count) VALUES (date('now', '+8 hours'), ?, 1)
    ON CONFLICT(day, event) DO UPDATE SET count = count + 1`).bind(event).run();
}

function response(payload, status = 200) {
  return Response.json(payload, { status, headers: { 'Cache-Control': 'no-store' } });
}

class OrderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireValue(condition, message, status = 400) {
  if (!condition) throw new OrderError(status, message);
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

async function hash(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function authorized(request, secret) {
  if (!secret || secret.length < 32) return false;
  const supplied = request.headers.get('Authorization') ?? '';
  const [actual, expected] = await Promise.all([hash(supplied), hash('Bearer ' + secret)]);
  let difference = 0;
  for (let i = 0; i < actual.length; i++) difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

function getItems(lines, catalog) {
  requireValue(Array.isArray(lines) && lines.length > 0 && lines.length <= 100, '请选择要结算的商品。');
  const products = new Map(catalog.map(product => [product.slug, product]));
  return lines.map(line => {
    requireValue(line && Number.isInteger(line.quantity) && line.quantity >= 1 && line.quantity <= 99, '商品数量有误。');
    const product = products.get(line.slug);
    const option = product?.options.find(item => item.id === line.optionId);
    requireValue(product?.status === 'published' && !product.sample && option?.stock === 'available' &&
      Number.isSafeInteger(option.cents) && option.cents >= 0, '所选规格已变更，请刷新购物车后重试。', 409);
    return {
      slug: product.slug, optionId: option.id, name: product.title, option: option.name,
      channel: option.channelLabel, fulfillment: option.fulfillment, quantity: line.quantity, cents: option.cents
    };
  });
}

function publicOrder(row) {
  const deadline = Date.parse(row.created_at) + paymentWindowMs;
  const expired = row.status === 'awaiting_payment' && deadline <= Date.now();
  return {
    orderId: row.order_id, items: JSON.parse(row.items), subtotal: row.subtotal, tax: row.tax,
    shippingFee: row.shipping_fee, cents: row.total, network: row.network, networkLabel: paymentConfig.usdtNetworks[row.network]?.label,
    address: row.cancelled_at || expired ? '' : row.receiver,
    status: row.cancelled_at ? 'cancelled' : expired ? 'expired' : row.status, txid: row.txid, createdAt: row.created_at,
    paymentDueAt: row.total > 0 && Number.isFinite(deadline) ? new Date(deadline).toISOString() : null,
    cancelledAt: row.cancelled_at
  };
}

function customerOrder(row) {
  return { ...publicOrder(row), email: row.email, shipping: row.shipping };
}

async function readBody(request, limit = 32000) {
  const reader = request.body?.getReader();
  requireValue(reader, '请求缺少数据。');
  const decoder = new TextDecoder();
  let body = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    body += decoder.decode(value, { stream: true });
    if (body.length > limit) {
      await reader.cancel();
      throw new OrderError(413, '提交的数据太大。');
    }
  }
  try {
    const value = JSON.parse(body + decoder.decode());
    requireValue(value && typeof value === 'object' && !Array.isArray(value), '提交格式无效。');
    return value;
  } catch {
    throw new OrderError(400, '提交格式无效。');
  }
}

function normalizeAddress(values) {
  requireValue(values && typeof values === 'object', '请填写收货地址。');
  return Object.fromEntries(Object.entries(addressFields).map(([name, limit]) => {
    const value = text(values[name]);
    requireValue(value.length <= limit && (value || name === 'region' || name === 'postal'), '请完整填写收件人、电话和地址。');
    return [name, value];
  }));
}

function formatShipping(address) {
  return [address.recipient, [address.country, address.region, address.city, address.postal].filter(Boolean).join(' '),
    address.street, address.phone].join('\n');
}

export async function ordersApi(request, options) {
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/(?:preview\/)?api\/orders\/?/, '');
  const result = await handleOrders(request, url, route, options);
  if (result.status >= 500 && orderRoutes.has(route)) {
    const { db, preview } = options;
    if (!preview) console.error(JSON.stringify({ event: 'order_api_error', route: route || 'create', status: result.status }));
    try { if (db) await incrementCommerceCount(db, 'order_api_error'); }
    catch { /* The application log still records failures when D1 is unavailable. */ }
  }
  return result;
}

async function handleOrders(request, url, route, { db, getCatalog, getFees, getUser, adminToken, localAdmin = false, preview = false }) {
  try {
    const admin = route === 'admin' || route === 'status' || route === 'monitor';
    if (admin) requireValue(localAdmin || await authorized(request, adminToken), '请使用已授权的订单后台。', 401);
    if (!db) return response({ error: '订单服务暂未启用，请通过 Telegram 联系本站。' }, 503);

    if (route === 'events' && request.method === 'POST') {
      requireValue(request.headers.get('Origin') === url.origin, '请从本站页面操作。', 403);
      const event = await readBody(request, 128);
      requireValue(browserEvents.has(event?.event) && Object.keys(event).length === 1, '无法识别此统计事件。');
      await incrementCommerceCount(db, event.event);
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    }

    if (route === 'monitor' && request.method === 'GET') {
      const cutoff = new Date(Date.now() - 86400000).toISOString();
      const [counters, queue] = await Promise.all([
        db.prepare(`SELECT event, sum(count) AS count FROM commerce_counts WHERE day >= date('now', '+8 hours', '-6 days')
          GROUP BY event`).all(),
        db.prepare(`SELECT count(*) AS pending, count(CASE WHEN updated_at <= ? THEN 1 END) AS overdue,
          min(updated_at) AS oldest FROM orders WHERE status = 'pending_review' AND cancelled_at IS NULL`).bind(cutoff).first()
      ]);
      return response({ counts: Object.fromEntries(counters.results.map(row => [row.event, row.count])), queue });
    }
    const findByKey = key => db.prepare('SELECT * FROM orders WHERE checkout_key = ?').bind(key).first();

    if (route === 'admin' && request.method === 'GET') {
      const term = text(url.searchParams.get('q')).slice(0, 254);
      const result = term
        ? await db.prepare(`SELECT * FROM orders WHERE order_id = upper(?) OR email = ? COLLATE NOCASE
            OR txid = lower(?) OR settled_txid = lower(?) ORDER BY created_at DESC LIMIT 50`).bind(term, term, term, term).all()
        : await db.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT 50').all();
      return response({ orders: result.results.map(row => ({
        ...customerOrder(row), address: row.receiver,
        settledTxid: row.settled_txid, createdAt: row.created_at, updatedAt: row.updated_at
      })) });
    }

    const get = request.method === 'GET' && ['mine', 'shipping'].includes(route);
    const post = request.method === 'POST' && ['', 'proof', 'lookup', 'cancel', 'status', 'shipping', 'donation'].includes(route);
    if (!get && !post) return response({ error: '找不到此订单操作。' }, 404);
    if (post && !admin) requireValue(request.headers.get('Origin') === url.origin, '请从本站页面操作。', 403);
    const user = admin ? null : await getUser(request);
    if (!admin) requireValue(user, '请先登录已验证邮箱的账号。', 401);
    const payload = post ? await readBody(request) : null;
    const now = new Date().toISOString();

    if (route === 'mine') {
      const result = await db.prepare(`SELECT * FROM orders WHERE user_id = ? OR
        (user_id IS NULL AND email = ? COLLATE NOCASE) ORDER BY created_at DESC LIMIT 50`).bind(user.id, user.email).all();
      return response({ orders: result.results.map(publicOrder) });
    }

    const savedAddress = () => db.prepare('SELECT address, updated_at FROM shipping_addresses WHERE user_id = ?').bind(user.id).first();
    if (route === 'shipping') {
      if (post && payload.remove === true) {
        await db.prepare('DELETE FROM shipping_addresses WHERE user_id = ?').bind(user.id).run();
      } else if (post) {
        const address = normalizeAddress(payload.address);
        await db.prepare(`INSERT INTO shipping_addresses (user_id, address, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET address = excluded.address, updated_at = excluded.updated_at`)
          .bind(user.id, JSON.stringify(address), now).run();
      }
      const row = await savedAddress();
      return response({ address: row ? JSON.parse(row.address) : null, revision: row?.updated_at || '' });
    }

    if (route === 'donation') {
      requireValue(paymentConfig.donationsEnabled, '赞赏支付暂未开放。', 503);
      const network = text(payload.network);
      requireValue(Object.hasOwn(paymentConfig.usdtNetworks, network), '请选择本站支持的 USDT 网络。');
      return response({ network, address: paymentConfig.usdtNetworks[network].address });
    }

    if (route === 'status') {
      const orderId = text(payload.orderId);
      requireValue(orderNumber.test(orderId), '订单号格式无效。');
      const row = await db.prepare('SELECT status, txid, cancelled_at FROM orders WHERE order_id = ?').bind(orderId).first();
      requireValue(row, '找不到此订单。', 404);
      requireValue(!row.cancelled_at, '此订单已取消。', 409);
      if (payload.status === 'paid' && row.status === 'pending_review' && row.txid) {
        requireValue(payload.txid === row.txid, '交易凭证已更新，请刷新并重新核对。', 409);
        const result = await db.prepare(`UPDATE OR IGNORE orders SET status = 'paid', settled_txid = txid, updated_at = ?
          WHERE order_id = ? AND cancelled_at IS NULL AND status = 'pending_review' AND txid = ?`).bind(now, orderId, row.txid).run();
        requireValue(result.meta.changes, '此笔交易已核对给其他订单，或订单状态已更新。', 409);
      } else if (payload.status === 'fulfilled' && row.status === 'paid') {
        const result = await db.prepare(`UPDATE orders SET status = 'fulfilled', updated_at = ?
          WHERE order_id = ? AND cancelled_at IS NULL AND status = 'paid'`)
          .bind(now, orderId).run();
        requireValue(result.meta.changes, '订单状态已更新，请刷新后重试。', 409);
      } else {
        throw new OrderError(409, '订单状态已更新，请刷新后重试。');
      }
      return response({ status: payload.status });
    }

    if (['lookup', 'proof', 'cancel'].includes(route)) {
      const id = text(payload.orderId);
      requireValue(orderNumber.test(id), '订单号格式无效。');
      const owned = 'order_id = ? AND (user_id = ? OR (user_id IS NULL AND email = ? COLLATE NOCASE))';
      const bindings = [id, user.id, user.email];
      const matchOrder = () => db.prepare(`SELECT * FROM orders WHERE ${owned}`).bind(...bindings).first();
      const existing = await matchOrder();
      requireValue(existing, '找不到此账号的订单。', 404);
      if (route === 'lookup') return response(customerOrder(existing));
      if (route === 'cancel') {
        if (existing.cancelled_at) return response(customerOrder(existing));
        const paymentCutoff = new Date(Date.parse(now) - paymentWindowMs).toISOString();
        const result = await db.prepare(`UPDATE orders SET cancelled_at = ?, updated_at = ?
          WHERE ${owned} AND cancelled_at IS NULL AND txid IS NULL
          AND ((status = 'awaiting_payment' AND julianday(created_at) > julianday(?)) OR (status = 'paid' AND total = 0))`)
          .bind(now, now, ...bindings, paymentCutoff).run();
        const updated = await matchOrder();
        if (updated?.status === 'awaiting_payment' && !updated.cancelled_at) {
          requireValue(publicOrder(updated).status !== 'expired', '此订单的付款时间已结束。已转账可在订单详情补交 TxID。', 409);
        }
        requireValue(result.meta.changes || updated?.cancelled_at, '此订单已进入付款核对或交付，请刷新订单详情。', 409);
        return response(customerOrder(updated));
      }
      requireValue(!existing.cancelled_at, '此订单已取消。如已转账，请从订单详情联系支持。', 409);
      const txid = text(payload.txid).replace(/^0x/i, '').toLowerCase();
      requireValue(hex64.test(txid), '请输入完整的交易哈希。');
      if (existing.txid === txid) return response(customerOrder(existing));
      requireValue(['awaiting_payment', 'pending_review'].includes(existing.status), '此订单已完成付款核对。', 409);
      const result = await db.prepare(`UPDATE orders SET status = 'pending_review', txid = ?, updated_at = ?
        WHERE ${owned} AND cancelled_at IS NULL AND status IN ('awaiting_payment', 'pending_review')`).bind(txid, now, ...bindings).run();
      requireValue(result.meta.changes, '订单状态已更新，请刷新订单详情。', 409);
      return response(customerOrder(await matchOrder()));
    }

    const token = text(payload.key).toLowerCase();
    requireValue(hex64.test(token), '结算会话无效，请重新下单。');
    const key = await hash(`${user.id}:${token}`);
    const existing = await findByKey(key);
    const email = text(user.email);
    requireValue(email.length <= 254 && emailPattern.test(email), '请为账号设置已验证的邮箱。');
    const network = text(payload.network);
    requireValue(payload.method === 'usdt', '请选择已开放的付款方式。');
    requireValue(Object.hasOwn(paymentConfig.usdtNetworks, network), '请选择本站支持的 USDT 网络。');
    const fingerprint = await hash(JSON.stringify([payload.lines, email, payload.addressRevision, payload.expectedCents, network]));
    if (existing) {
      requireValue(existing.request_fingerprint === fingerprint, '清单已变更，请重新下单。', 409);
      return response(publicOrder(existing));
    }
    const items = getItems(payload.lines, await getCatalog());
    const physical = items.some(item => item.fulfillment === 'physical');
    const saved = physical ? await savedAddress() : null;
    requireValue(!physical || saved?.address, '请先保存收件人、电话和完整收货地址。');
    requireValue(!physical || saved.updated_at === payload.addressRevision, '收货地址已更新，请返回交付信息重新核对。', 409);
    const shipping = saved ? formatShipping(JSON.parse(saved.address)) : '';
    const { taxRate, shippingUsd } = await getFees();
    const subtotal = items.reduce((sum, item) => sum + item.cents * item.quantity, 0);
    const tax = Math.round(subtotal * Math.round(taxRate * 100) / 10000);
    const shippingFee = physical ? Math.round(shippingUsd * 100) : 0;
    const total = subtotal + tax + shippingFee;
    requireValue(total === payload.expectedCents, '结算金额已变更，请刷新购物车后重新确认。', 409);
    const receiver = preview ? '' : paymentConfig.usdtNetworks[network].address;
    requireValue(preview || total === 0 || receiver, '所选网络暂不可用，请通过 Telegram 联系本站。', 503);
    const orderId = newOrderId();
    await db.prepare(`INSERT INTO orders
      (order_id, checkout_key, request_fingerprint, user_id, email, shipping, items, subtotal, tax, shipping_fee, total, network, receiver,
       status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(checkout_key) DO NOTHING`).bind(
      orderId, key, fingerprint, user.id, email, shipping, JSON.stringify(items), subtotal, tax, shippingFee,
      total, network, receiver, total > 0 ? 'awaiting_payment' : 'paid', now, now
    ).run();
    const stored = await findByKey(key);
    requireValue(stored?.request_fingerprint === fingerprint, '清单已变更，请重新下单。', 409);
    return response(publicOrder(stored), stored.order_id === orderId ? 201 : 200);
  } catch (error) {
    if (error instanceof OrderError) return response({ error: error.message }, error.status);
    return response({ error: '订单服务暂不可用，请稍后重试。' }, 503);
  }
}
