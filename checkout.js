import { mountChannels } from './payment.js';
import { paymentConfig } from './payment-config.js';
import { observeOrderSession, orderRequest, orderStatusLabels } from './order-client.js';
import { orderItemLabel } from './order.js';
import { money } from './shop.js';

const cacheKey = 'nijiehon.checkout-order.v3';
const steps = ['method', 'network', 'delivery', 'review'];
const newCheckoutKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  byte => byte.toString(16).padStart(2, '0')).join('');

function recentOrder() {
  try { return JSON.parse(sessionStorage.getItem(cacheKey)); }
  catch { return null; }
}

function rememberOrder(order) {
  try { sessionStorage.setItem(cacheKey, JSON.stringify(order)); }
  catch { /* Orders remain available in the signed-in account. */ }
}

function shippingText(address) {
  return address ? [address.recipient, [address.country, address.region, address.city, address.postal].filter(Boolean).join(' '),
    address.street, address.phone].join('\n') : '';
}

export const requestedOrderId = () => {
  const id = new URLSearchParams(location.search).get('order');
  return /^NJ-\d{8}-[0-9A-F]{16}$/.test(id || '') ? id : null;
};

export function mountCheckout(checkout, requestedId) {
  const find = selector => checkout.querySelector(selector);
  const { update: updatePayment } = mountChannels(find('[data-payment-root]'), { order: true });
  const createForm = find('[data-order-form]');
  const proofForm = find('[data-order-proof-form]');
  const createButton = createForm.querySelector('button');
  const proofButton = proofForm.querySelector('button');
  const login = find('[data-checkout-login]');
  const loginLink = find('[data-checkout-sign-in]');
  const methodOptions = find('[data-method-options]');
  const addressEditor = find('.checkout-address');
  const status = find('[data-order-status]');
  const proofStatus = find('[data-proof-status]');
  const txid = proofForm.elements.txid;
  const panels = [...checkout.querySelectorAll('[data-step]')];
  const chosen = type => find(`input[name="checkout-${type}"]:checked`)?.value;
  const setText = (selector, value) => { find(selector).textContent = value; };
  let quote;
  let order;
  let session;
  let shipping;
  let step = 'method';
  let lookupVersion = 0;
  let loadingOrder = false;
  let pending;
  let stored = recentOrder();
  if (requestedId) loginLink.href = 'index.html?' + new URLSearchParams({ next: 'checkout', order: requestedId }) + '#login';

  function shippingAvailable() {
    return shipping?.id === session?.account?.id && shipping.ready && shipping.revision && !shipping.editing;
  }

  function renderSummary() {
    const current = order || quote;
    const summary = find('[data-checkout-summary]');
    summary.hidden = !current;
    if (!current) return;
    for (const items of checkout.querySelectorAll('[data-checkout-order] ul, [data-review-items]')) {
      items.replaceChildren(...current.items.map(item => {
        const row = document.createElement('li');
        row.textContent = orderItemLabel(item);
        return row;
      }));
    }
    setText('[data-checkout-subtotal]', money(current.subtotal));
    setText('[data-checkout-tax]', current.tax ? money(current.tax) + (order ? '' : `（${checkout.dataset.taxRate}%）`) :
      order ? money(0) : checkout.dataset.taxPromo === 'true' ? '0% · 限时免费' : '0%');
    setText('[data-checkout-shipping]', current.shippingFee ? money(current.shippingFee) : 'Free');
    setText('[data-checkout-total]', money(current.cents));
    setText('[data-review-fees]', `商品 ${money(current.subtotal)} · 税费 ${money(current.tax)} · 运费 ${money(current.shippingFee)}`);
  }

  function render() {
    const account = session?.account;
    const free = quote?.cents === 0;
    const guest = !account;
    const checkoutOpen = !!quote && !order && !loadingOrder && !requestedId;
    const summaries = {
      method: 'USDT',
      network: paymentConfig.usdtNetworks[chosen('network')]?.label || '',
      delivery: account?.email || ''
    };
    const stepsList = find('[data-order-create]');
    stepsList.hidden = !checkoutOpen || (guest && free);
    login.hidden = !!account || !(quote || requestedId);
    loginLink.hidden = !session?.ready;
    if (!session?.ready) setText('#checkout-login-title', '正在确认登录状态');
    else setText('#checkout-login-title', '登录后继续结算');
    methodOptions.disabled = guest;
    const currentIndex = steps.indexOf(step);
    for (const panel of panels) {
      const id = panel.dataset.step;
      const active = id === step && checkoutOpen;
      const completed = !guest && steps.indexOf(id) < currentIndex;
      panel.hidden = free && (id === 'method' || id === 'network');
      if (active && !guest) panel.setAttribute('aria-current', 'step');
      else panel.removeAttribute('aria-current');
      panel.querySelector('[data-step-content]').hidden = !active || (guest && id !== 'method');
      panel.querySelector('button').hidden = !completed;
      const summary = panel.querySelector('[data-step-summary]');
      summary.hidden = !completed;
      summary.textContent = summaries[id] || '';
    }
    setText('[data-checkout-email]', account?.email || '');
    addressEditor.hidden = !quote?.physical;
    find('[data-digital-delivery]').hidden = !!quote?.physical;
    const continueMethod = find('[data-step-next="network"]');
    continueMethod.hidden = guest;
    continueMethod.disabled = guest || chosen('method') !== 'usdt';
    find('[data-step-next="delivery"]').disabled = guest || !chosen('network');
    find('[data-step-next="review"]').disabled = guest || (!!quote?.physical && !shippingAvailable());
    setText('[data-review-method]', free ? '无需付款' : ['USDT', summaries.network].filter(Boolean).join(' · '));
    setText('[data-review-email]', account?.email || '');
    setText('[data-review-shipping]', shippingText(shipping?.address));
    setText('[data-review-total]', quote ? money(quote.cents) : '');
    find('[data-review-shipping-row]').hidden = !quote?.physical;
    setText('[data-review-instructions]', free ? '确认后，你可以在「我的订单」查看交付进度。' :
      '确认下单后会显示收款码。转账和提交凭证均可从本页继续。');
    find('[data-order-reference]').hidden = !order;
    setText('[data-order-id]', order?.orderId || '');
    setText('[data-confirmation-status]', order ? orderStatusLabels[order.status] || '' : '');
    find('[data-order-proof]').hidden = !order || !['awaiting_payment', 'pending_review'].includes(order.status);
    proofButton.textContent = order?.status === 'pending_review' ? '更新 TxID' : '提交 TxID';
    updatePayment(order || null);
    renderSummary();
  }

  function openStep(next) {
    if (!session?.account || !quote || order) return;
    step = next;
    status.textContent = '';
    render();
    find(`#checkout-${next}`).focus();
  }

  checkout.addEventListener('click', event => {
    const { stepNext, stepEdit } = event.target.dataset;
    if (stepNext || stepEdit) openStep(stepNext || stepEdit);
  });
  checkout.addEventListener('change', event => {
    if (event.target.matches('.checkout-choices input')) render();
  });

  document.addEventListener('nijiehon:shipping-address', event => {
    const wasOnReview = step === 'review' && quote?.physical && !order;
    const revisionChanged = shipping?.revision !== event.detail.revision || event.detail.editing;
    shipping = event.detail;
    if (wasOnReview && revisionChanged) {
      openStep('delivery');
      status.textContent = '收货地址已变更，请重新核对。';
    } else render();
  });
  document.dispatchEvent(new Event('nijiehon:request-shipping-address'));

  async function restore() {
    const version = ++lookupVersion;
    const current = session;
    const id = requestedId || (stored?.signature === quote?.signature && stored?.accountId === current?.account?.id ? stored?.orderId : null);
    loadingOrder = !!id && !!current?.account;
    render();
    if (!loadingOrder) return;
    status.textContent = '正在读取订单…';
    try {
      const result = await orderRequest(current, '/lookup', { orderId: id });
      if (lookupVersion !== version) return;
      order = result;
      txid.value = order.txid || '';
      if (requestedId) find('#checkout-title').textContent = '订单详情';
      status.textContent = '';
    } catch (error) {
      if (lookupVersion !== version) return;
      status.textContent = error.message;
    } finally {
      if (lookupVersion === version) {
        loadingOrder = false;
        render();
        if (order?.status === 'awaiting_payment') find('[data-method="usdt"]').open = true;
      }
    }
  }

  observeOrderSession(next => {
    const previous = session;
    session = next;
    if (previous?.account?.id === next.account?.id && previous?.ready === next.ready) return;
    order = null;
    step = quote?.cents === 0 ? 'delivery' : 'method';
    pending = null;
    status.textContent = '';
    proofStatus.textContent = '';
    checkout.querySelectorAll('.checkout-choices input').forEach(radio => { radio.checked = false; });
    restore();
  });

  createForm.addEventListener('submit', async event => {
    event.preventDefault();
    const current = session;
    if (!current?.account || !quote || step !== 'review' || order || createButton.disabled) return;
    const selected = quote;
    const free = selected.cents === 0;
    if (selected.physical && !shippingAvailable()) { openStep('delivery'); return; }
    if (!free && !chosen('network')) { openStep('network'); return; }
    const payload = {
      lines: selected.items.map(({ slug, optionId, quantity }) => ({ slug, optionId, quantity })),
      addressRevision: selected.physical ? shipping.revision : '',
      expectedCents: selected.cents, method: 'usdt', network: free ? 'trc20' : chosen('network')
    };
    const fingerprint = JSON.stringify(payload);
    if (pending?.fingerprint !== fingerprint) pending = { fingerprint, key: newCheckoutKey() };
    createButton.disabled = true;
    status.textContent = '正在保存订单…';
    try {
      const result = await orderRequest(current, '', { ...payload, key: pending.key });
      stored = { signature: selected.signature, accountId: current.account.id, orderId: result.orderId };
      rememberOrder(stored);
      if (current.account.id === session?.account?.id && selected === quote) {
        order = result;
        status.textContent = '';
        render();
        find('[data-order-reference] h3').focus();
        if (order.cents > 0) find('[data-method="usdt"]').open = true;
      }
    } catch (error) {
      if (current.account.id === session?.account?.id) status.textContent = error.message;
    } finally {
      createButton.disabled = false;
    }
  });

  proofForm.addEventListener('submit', async event => {
    event.preventDefault();
    const current = session;
    const id = order?.orderId;
    if (!id || !current?.account || proofButton.disabled) return;
    proofButton.disabled = true;
    proofStatus.textContent = '正在提交付款凭证…';
    try {
      const result = await orderRequest(current, '/proof', { orderId: id, txid: txid.value.trim() });
      if (order?.orderId === id && session?.account?.id === current.account.id) {
        order = result;
        render();
        proofStatus.textContent = '凭证已提交。你可以在「我的订单」查看进度。';
      }
    } catch (error) {
      if (session?.account?.id === current.account.id) proofStatus.textContent = error.message;
    } finally {
      proofButton.disabled = false;
    }
  });

  return next => {
    if (next === quote) return;
    quote = next;
    if (requestedId) { render(); return; }
    order = null;
    step = quote?.cents === 0 ? 'delivery' : 'method';
    status.textContent = '';
    restore();
  };
}
