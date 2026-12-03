import { mountChannels } from './payment.js';
import { money } from './shop.js';

const cacheKey = 'nijiehon.checkout-order.v2';
const statusLabels = {
  awaiting_payment: '待付款',
  pending_review: '付款凭证已提交，等待人工核对',
  paid: '已确认，等待交付',
  fulfilled: '已交付'
};

function readRecentOrder() {
  try { return JSON.parse(sessionStorage.getItem(cacheKey)); }
  catch { return null; }
}

function cache(value) {
  try { sessionStorage.setItem(cacheKey, JSON.stringify(value)); }
  catch { /* The current page retains the reference. */ }
}

const newCheckoutKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  byte => byte.toString(16).padStart(2, '0')).join('');

async function orderRequest(route, payload) {
  const url = new URL('api/orders' + route, document.baseURI);
  let result;
  try {
    result = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
  } catch {
    throw new Error('暂时无法连接订单服务，请稍后重试。');
  }
  const data = await result.json().catch(() => ({ error: '订单服务暂不可用，请稍后重试。' }));
  if (!result.ok || !data.orderId) throw new Error(data.error || '订单服务暂不可用。');
  return data;
}

export function mountCheckout(checkout) {
  const find = selector => checkout.querySelector(selector);
  const { update } = mountChannels(find('[data-payment-root]'), { order: true });
  const create = find('[data-order-create]');
  const createForm = find('[data-order-form]');
  const proof = find('[data-order-proof]');
  const proofForm = find('[data-order-proof-form]');
  const createButton = createForm.querySelector('button[type=submit]');
  const proofButton = proofForm.querySelector('button[type=submit]');
  const reference = find('[data-order-reference]');
  const status = find('[data-order-status]');
  const proofStatus = find('[data-proof-status]');
  const { email, shipping, network } = createForm.elements;
  const { txid } = proofForm.elements;
  let quote;
  let recent = readRecentOrder();
  let pending;

  function active() {
    return quote && recent?.signature === quote.signature ? recent : null;
  }

  function show() {
    const order = active()?.order;
    create.hidden = !quote || !!order;
    reference.hidden = !order;
    if (order) reference.querySelector('[data-order-id]').textContent = order.orderId;
    proof.hidden = !order;
    proofForm.hidden = !order || !['awaiting_payment', 'pending_review'].includes(order.status);
    txid.value = order?.txid || '';
    proofStatus.textContent = order ? (statusLabels[order.status] || '') : '';
    shipping.required = !!quote?.physical;
    shipping.disabled = !quote?.physical;
    find('[data-shipping-details]').hidden = shipping.disabled;
    update(order || null);
  }

  function store(signature, key, order) {
    recent = { signature, key, order };
    cache(recent);
  }

  find('[data-use-saved-address]').addEventListener('click', () => {
    const address = find('[data-address-saved]:not([hidden]) address')?.textContent.trim();
    if (address) shipping.value = address;
    else status.textContent = '当前浏览器没有已保存的收货地址，请填写地址。';
    shipping.focus();
  });

  createForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!quote || createButton.disabled) return;
    const current = quote;
    const payload = {
      lines: current.items.map(({ slug, optionId, quantity }) => ({ slug, optionId, quantity })),
      email: email.value.trim(), shipping: current.physical ? shipping.value.trim() : '',
      expectedCents: current.cents, network: network.value
    };
    const fingerprint = JSON.stringify(payload);
    if (pending?.fingerprint !== fingerprint) pending = { fingerprint, key: newCheckoutKey() };
    const { key } = pending;
    createButton.disabled = true;
    status.textContent = '正在保存订单…';
    try {
      const order = await orderRequest('', { ...payload, key });
      store(current.signature, key, order);
      show();
      if (current !== quote) {
        status.textContent = `订单 ${order.orderId} 已按提交时的清单生成。恢复该清单可继续付款。`;
      } else {
        status.textContent = `订单 ${order.orderId} 已保存，应付 ${money(order.cents)}。`;
        if (order.cents > 0) find('[data-method="usdt"]').open = true;
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      createButton.disabled = false;
    }
  });

  proofForm.addEventListener('submit', async event => {
    event.preventDefault();
    const transfer = active();
    if (!transfer || proofButton.disabled) return;
    proofButton.disabled = true;
    proofStatus.textContent = '正在提交付款凭证…';
    try {
      const order = await orderRequest('/proof', { key: transfer.key, orderId: transfer.order.orderId, txid: txid.value.trim() });
      if (recent === transfer) { store(transfer.signature, transfer.key, order); show(); }
    } catch (error) {
      if (active() === transfer) proofStatus.textContent = error.message;
    } finally {
      proofButton.disabled = false;
    }
  });

  return next => {
    if (next === quote) return;
    quote = next;
    status.textContent = '';
    show();
    const restored = active();
    if (restored) {
      orderRequest('/lookup', { key: restored.key, orderId: restored.order.orderId }).then(order => {
        if (active() !== restored) return;
        store(restored.signature, restored.key, order);
        show();
      }).catch(error => {
        if (active() === restored) proofStatus.textContent = error.message;
      });
    }
  };
}
