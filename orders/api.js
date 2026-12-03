import { newOrderId } from '../order.js';
import { paymentConfig } from '../payment-config.js';

const hex64 = /^[a-f0-9]{64}$/i;
const orderNumber = /^NJ-\d{8}-[0-9A-F]{16}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  return {
    orderId: row.order_id, items: JSON.parse(row.items), subtotal: row.subtotal, tax: row.tax,
    shippingFee: row.shipping_fee, cents: row.total, network: row.network, networkLabel: paymentConfig.usdtNetworks[row.network]?.label,
    address: row.receiver, status: row.status, txid: row.txid
  };
}

async function readBody(request) {
  const reader = request.body?.getReader();
  requireValue(reader, '请求缺少数据。');
  const decoder = new TextDecoder();
  let body = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    body += decoder.decode(value, { stream: true });
    if (body.length > 32000) {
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

export async function ordersApi(request, { db, getCatalog, getFees, adminToken, localAdmin = false, preview = false }) {
  try {
    const url = new URL(request.url);
    const route = url.pathname.replace(/^\/(?:preview\/)?api\/orders\/?/, '');
    const admin = route === 'admin' || route === 'status';
    if (admin) requireValue(localAdmin || await authorized(request, adminToken), '请使用已授权的订单后台。', 401);
    if (!db) return response({ error: '订单服务暂未启用，请联系本站。' }, 503);
    const findByKey = key => db.prepare('SELECT * FROM orders WHERE checkout_key = ?').bind(key).first();

    if (route === 'admin' && request.method === 'GET') {
      const term = text(url.searchParams.get('q')).slice(0, 254);
      const result = term
        ? await db.prepare(`SELECT * FROM orders WHERE order_id = upper(?) OR email = ? COLLATE NOCASE
            OR txid = lower(?) OR settled_txid = lower(?) ORDER BY created_at DESC LIMIT 50`).bind(term, term, term, term).all()
        : await db.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT 50').all();
      return response({ orders: result.results.map(row => ({
        ...publicOrder(row), email: row.email, shipping: row.shipping,
        settledTxid: row.settled_txid, createdAt: row.created_at, updatedAt: row.updated_at
      })) });
    }

    if (request.method !== 'POST' || !['', 'proof', 'lookup', 'status'].includes(route)) return response({ error: '找不到此订单操作。' }, 404);
    if (!admin) requireValue(request.headers.get('Origin') === url.origin, '请从本站结算页操作。', 403);
    const payload = await readBody(request);
    const now = new Date().toISOString();

    if (route === 'status') {
      const orderId = text(payload.orderId);
      requireValue(orderNumber.test(orderId), '订单号格式无效。');
      const row = await db.prepare('SELECT status, txid, total FROM orders WHERE order_id = ?').bind(orderId).first();
      requireValue(row, '找不到此订单。', 404);
      if (payload.status === 'paid' && row.status === 'pending_review' && row.txid) {
        requireValue(payload.txid === row.txid, '交易凭证已更新，请刷新并重新核对。', 409);
        const result = await db.prepare(`UPDATE OR IGNORE orders SET status = 'paid', settled_txid = txid, updated_at = ?
          WHERE order_id = ? AND status = 'pending_review' AND txid = ?`).bind(now, orderId, row.txid).run();
        requireValue(result.meta.changes, '此笔交易已核对给其他订单，或订单状态已更新。', 409);
      } else if (payload.status === 'fulfilled' && row.status === 'paid') {
        const result = await db.prepare("UPDATE orders SET status = 'fulfilled', updated_at = ? WHERE order_id = ? AND status = 'paid'")
          .bind(now, orderId).run();
        requireValue(result.meta.changes, '订单状态已更新，请刷新后重试。', 409);
      } else {
        throw new OrderError(409, '订单状态已更新，请刷新后重试。');
      }
      return response({ status: payload.status });
    }

    const token = text(payload.key).toLowerCase();
    requireValue(hex64.test(token), '结算会话无效，请重新下单。');
    const key = await hash(token);
    const existing = await findByKey(key);
    if (route === 'lookup') {
      requireValue(existing?.order_id === payload.orderId, '找不到此订单或结算会话已变更。', 404);
      return response(publicOrder(existing));
    }
    if (route === 'proof') {
      requireValue(existing?.order_id === payload.orderId, '找不到此订单或结算会话已变更。', 404);
      const txid = text(payload.txid).replace(/^0x/i, '').toLowerCase();
      requireValue(hex64.test(txid), '请输入完整的交易哈希。');
      if (existing.txid === txid) return response(publicOrder(existing));
      requireValue(['awaiting_payment', 'pending_review'].includes(existing.status), '此订单已完成付款核对。', 409);
      const result = await db.prepare(`UPDATE orders SET status = 'pending_review', txid = ?, updated_at = ?
        WHERE checkout_key = ? AND status IN ('awaiting_payment', 'pending_review')`).bind(txid, now, key).run();
      requireValue(result.meta.changes, '订单状态已更新。', 409);
      return response(publicOrder(await findByKey(key)));
    }

    const email = text(payload.email);
    const shipping = text(payload.shipping);
    requireValue(email.length <= 254 && emailPattern.test(email), '请输入有效的交付邮箱。');
    requireValue(shipping.length <= 600, '收货地址太长。');
    const network = text(payload.network);
    requireValue(Object.hasOwn(paymentConfig.usdtNetworks, network), '请选择本站支持的 USDT 网络。');
    const fingerprint = await hash(JSON.stringify([payload.lines, email, shipping, payload.expectedCents, network]));
    if (existing) {
      requireValue(existing.request_fingerprint === fingerprint, '清单已变更，请重新下单。', 409);
      return response(publicOrder(existing));
    }
    const items = getItems(payload.lines, await getCatalog());
    const physical = items.some(item => item.fulfillment === 'physical');
    requireValue(!physical || shipping, '请填写收件人、电话和完整收货地址。');
    const { taxRate, shippingUsd } = await getFees();
    const subtotal = items.reduce((sum, item) => sum + item.cents * item.quantity, 0);
    const tax = Math.round(subtotal * Math.round(taxRate * 100) / 10000);
    const shippingFee = physical ? Math.round(shippingUsd * 100) : 0;
    const total = subtotal + tax + shippingFee;
    requireValue(total === payload.expectedCents, '结算金额已变更，请刷新购物车后重新确认。', 409);
    const receiver = preview ? '' : paymentConfig.usdtNetworks[network].address;
    requireValue(preview || total === 0 || receiver, '所选网络暂不可用，请联系本站。', 503);
    const orderId = newOrderId();
    await db.prepare(`INSERT INTO orders
      (order_id, checkout_key, request_fingerprint, email, shipping, items, subtotal, tax, shipping_fee, total, network, receiver,
       status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(checkout_key) DO NOTHING`).bind(
      orderId, key, fingerprint, email, physical ? shipping : '', JSON.stringify(items), subtotal, tax, shippingFee,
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
