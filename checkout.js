import { mountChannels } from './payment.js';
import { paymentConfig } from './payment-config.js';
import { observeOrderSession, orderRequest, orderStatusLabels } from './order-client.js';
import { orderItemLabel } from './order.js';
import { money } from './shop.js';
import { recordCommerceEvent } from './commerce.js';
import { setButtonPending, validateFields } from './form-feedback.js';

const cacheKey = 'nijiehon.checkout-order.v3';
const attemptKey = 'nijiehon.checkout-attempt';
const steps = ['method', 'network', 'delivery', 'review'];
const deadlineFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short'
});
const instructions = {
  awaiting_payment: '请在付款截止时间前核对网络与金额并转账，然后提交完整 TxID。',
  expired: '付款入口已关闭，请勿再转账。如果已经转账，仍可在下方补交 TxID，等待人工核账。',
  pending_review: '我们已收到付款凭证，正在核对到账。请勿重复转账。',
  paid: '订单正在准备交付。你可以在这里查看进度。',
  fulfilled: '订单已交付。如需查询或补发，可联系订单支持。',
  cancelled: '此订单已关闭，请勿继续向原收款地址转账。如已转账，请带上 TxID 联系订单支持。'
};
const orderTones = { awaiting_payment: 'info', expired: 'warning', pending_review: 'info', paid: 'success', fulfilled: 'success' };
const newCheckoutKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  byte => byte.toString(16).padStart(2, '0')).join('');

function readStorage(key) {
  try { return JSON.parse(sessionStorage.getItem(key)); }
  catch { return null; }
}

function saveStorage(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); }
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

function orderLink(id) {
  return 'cart?' + new URLSearchParams({ order: id }) + '#checkout-title';
}

export function mountCheckout(checkout, requestedId) {
  const find = selector => checkout.querySelector(selector);
  const { update: updatePayment } = mountChannels(find('[data-payment-root]'), { order: true });
  const createForm = find('[data-order-form]');
  const proofForm = find('[data-order-proof-form]');
  const createButton = createForm.querySelector('button');
  const proofButton = proofForm.querySelector('button');
  const cancelDialog = find('[data-cancel-dialog]');
  const cancelForm = find('[data-cancel-form]');
  const cancelButton = cancelForm.querySelector('[type=submit]');
  const cancelStatus = find('[data-cancel-status]');
  const login = find('[data-checkout-login]');
  const loginLink = find('[data-checkout-sign-in]');
  const methodOptions = find('[data-method-options]');
  const addressEditor = find('.checkout-address');
  const status = find('[data-order-status]');
  const proofStatus = find('[data-proof-status]');
  const txid = proofForm.elements.txid;
  validateFields(proofForm, { 'order-txid': '请粘贴钱包或交易所提供的完整 TxID。' });
  const panels = [...checkout.querySelectorAll('[data-step]')];
  const chosen = type => find(`input[name="checkout-${type}"]:checked`)?.value;
  const setText = (selector, value) => { find(selector).textContent = value; };
  const feedback = (element, message = '', tone = '') => {
    element.dataset.tone = tone;
    element.textContent = message;
  };
  let quote;
  let order;
  let session;
  let shipping;
  let step = 'method';
  let lookupVersion = 0;
  let loadingOrder = false;
  let checkoutStarted = location.hash === '#checkout-title';
  let existingOrder;
  let paymentTimer;
  let pending = readStorage(attemptKey);
  let stored = readStorage(cacheKey);
  if (requestedId) {
    loginLink.href = './?' + new URLSearchParams({ next: 'checkout', order: requestedId }) + '#login';
    setText('#checkout-title', '订单详情');
  }

  function shippingAvailable() {
    return shipping?.id === session?.account?.id && shipping.ready && shipping.revision && !shipping.editing;
  }

  function renderSummary() {
    const current = order || (!requestedId && quote);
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
    setText('[data-checkout-total-label]', order && order.status !== 'awaiting_payment' ? '订单金额' : '应付合计');
    setText('[data-review-fees]', `商品 ${money(current.subtotal)} · 税费 ${money(current.tax)} · 运费 ${money(current.shippingFee)}`);
  }

  function render() {
    clearTimeout(paymentTimer);
    const unpaid = order || existingOrder;
    if (unpaid?.status === 'awaiting_payment' && unpaid.paymentDueAt) {
      const remaining = Date.parse(unpaid.paymentDueAt) - Date.now();
      if (remaining > 0) paymentTimer = setTimeout(render, remaining);
      else if (remaining <= 0) {
        if (order) order = { ...order, status: 'expired', address: '' };
        else existingOrder = null;
        if (cancelDialog.open) cancelDialog.close();
      }
    }
    const account = session?.account;
    const free = quote?.cents === 0;
    const guest = !account;
    const checkoutOpen = checkoutStarted && !!quote && !existingOrder && !loadingOrder && !requestedId;
    const summaries = {
      method: 'USDT',
      network: paymentConfig.usdtNetworks[chosen('network')]?.label || '',
      delivery: account?.email || ''
    };
    const stepsList = find('[data-order-create]');
    stepsList.hidden = !checkoutOpen || guest;
    login.hidden = !!account || !(requestedId || (checkoutStarted && quote));
    find('[data-checkout-start]').hidden = checkoutStarted || !quote || !!requestedId;
    find('[data-checkout-back]').hidden = !checkoutStarted || !quote || !!requestedId;
    find('[data-existing-order]').hidden = !existingOrder || !checkoutStarted;
    if (existingOrder) find('[data-existing-order-link]').href = orderLink(existingOrder.orderId);
    loginLink.hidden = !session?.ready;
    if (!session?.ready) setText('#checkout-login-title', '正在确认登录状态');
    else setText('#checkout-login-title', requestedId ? '登录后查看订单' : '登录后继续结算');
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
      '付款入口在下单后开放 24 小时。到期后请勿再转账，已转账仍可在订单详情补交 TxID。');
    find('[data-order-reference]').hidden = !order;
    setText('[data-order-id]', order?.orderId || '');
    setText('[data-confirmation-status]', order ? orderStatusLabels[order.status] || '' : '');
    find('[data-confirmation-status]').dataset.tone = orderTones[order?.status] || '';
    const orderInstructions = order?.cents === 0 ? {
      paid: '此订单无需付款。你可以在这里查看交付进度。', cancelled: '此订单已关闭，本站将停止交付。'
    }[order.status] : '';
    setText('[data-order-instructions]', orderInstructions || instructions[order?.status] || '');
    setText('[data-order-method]', order ? order.cents ? `USDT · ${order.networkLabel}` : '无需付款' : '');
    const showDeadline = order?.paymentDueAt && ['awaiting_payment', 'expired'].includes(order.status);
    find('[data-payment-deadline-row]').hidden = !showDeadline;
    setText('[data-payment-deadline]', showDeadline ? deadlineFormat.format(new Date(order.paymentDueAt)) + '（北京时间）' : '');
    setText('[data-order-email]', order?.email || '');
    setText('[data-order-shipping]', order?.shipping || '');
    setText('[data-order-txid]', order?.txid || '');
    find('[data-order-shipping-row]').hidden = !order?.shipping;
    find('[data-order-txid-row]').hidden = !order?.txid;
    find('[data-order-proof]').hidden = !order || !['awaiting_payment', 'expired', 'pending_review'].includes(order.status);
    const lateProof = order?.status === 'expired';
    setText('#receipt-title', lateProof ? '补交付款凭证' : '提交付款凭证');
    setText('[data-order-proof-hint]', lateProof ? '仅在已转账时，填写钱包或交易所记录里的完整 TxID。本站将人工核查到账。' :
      '转账后，在钱包或交易所的交易记录中复制完整 TxID，粘贴到这里并提交。本站核对到账后安排交付。');
    if (!proofButton.hasAttribute('aria-busy')) {
      proofButton.textContent = order?.status === 'pending_review' ? '更新 TxID' : lateProof ? '补交 TxID' : '提交 TxID';
    }
    const canCancel = order && (order.status === 'awaiting_payment' || (order.status === 'paid' && order.cents === 0));
    find('[data-order-actions]').hidden = !order;
    find('[data-can-cancel]').hidden = !canCancel;
    setText('[data-cancel-hint]', order?.cents === 0 ? '交付前可取消此订单。' : '尚未转账时可取消。已转账请先提交 TxID。');
    if (order) find('[data-order-help]').href = `mailto:${paymentConfig.contactEmail}?subject=${encodeURIComponent('NIJIEHON 订单 ' + order.orderId)}`;
    updatePayment(order?.status === 'awaiting_payment' ? order : null);
    renderSummary();
  }

  function openStep(next) {
    if (!session?.account || !quote || existingOrder || order || !checkoutStarted) return;
    step = next;
    feedback(status);
    render();
    find(`#checkout-${next}`).focus();
  }

  checkout.addEventListener('click', event => {
    const start = event.target.closest('[data-checkout-start] a');
    if (start && quote && !checkoutStarted && !requestedId && !event.defaultPrevented &&
        !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      recordCommerceEvent('checkout_start');
    }
    const { stepNext, stepEdit } = event.target.dataset;
    if (stepNext || stepEdit) openStep(stepNext || stepEdit);
  });
  checkout.addEventListener('change', event => {
    if (event.target.matches('.checkout-choices input')) render();
  });
  window.addEventListener('hashchange', () => {
    if (requestedId) return;
    const started = location.hash === '#checkout-title';
    if (started === checkoutStarted) return;
    checkoutStarted = started;
    restore();
    if (started) find('#checkout-title').focus();
  });

  document.addEventListener('nijiehon:shipping-address', event => {
    const wasOnReview = step === 'review' && quote?.physical && !order;
    const revisionChanged = shipping?.revision !== event.detail.revision || event.detail.editing;
    shipping = event.detail;
    if (wasOnReview && revisionChanged) {
      openStep('delivery');
      feedback(status, '收货地址已变更，请重新核对。');
    } else render();
  });
  document.dispatchEvent(new Event('nijiehon:request-shipping-address'));

  async function restore() {
    const version = ++lookupVersion;
    const current = session;
    const id = requestedId || (checkoutStarted && stored?.signature === quote?.signature &&
      stored?.accountId === current?.account?.id ? stored?.orderId : null);
    existingOrder = null;
    loadingOrder = !!id && !!current?.account;
    feedback(status);
    render();
    if (!loadingOrder) return;
    feedback(status, '正在读取订单…');
    try {
      const result = await orderRequest(current, '/lookup', { orderId: id });
      if (lookupVersion !== version) return;
      if (requestedId) {
        order = result;
        txid.value = order.txid || '';
      } else if (['awaiting_payment', 'pending_review', 'paid'].includes(result.status)) existingOrder = result;
      feedback(status);
    } catch (error) {
      if (lookupVersion !== version) return;
      feedback(status, error.message, 'error');
    } finally {
      if (lookupVersion === version) {
        loadingOrder = false;
        render();
      }
    }
  }
  window.addEventListener('pageshow', event => { if (event.persisted) restore(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

  observeOrderSession(next => {
    const previous = session;
    session = next;
    if (previous?.account?.id === next.account?.id && previous?.ready === next.ready) return;
    order = null;
    step = quote?.cents === 0 ? 'delivery' : 'method';
    if (cancelDialog.open) cancelDialog.close();
    feedback(status);
    feedback(proofStatus);
    checkout.querySelectorAll('.checkout-choices input').forEach(radio => { radio.checked = false; });
    restore();
  });

  createForm.addEventListener('submit', async event => {
    event.preventDefault();
    const current = session;
    if (!current?.account || !checkoutStarted || !quote || step !== 'review' || existingOrder || order || createButton.disabled || createButton.hasAttribute('aria-busy')) return;
    const selected = quote;
    const free = selected.cents === 0;
    if (selected.physical && !shippingAvailable()) { openStep('delivery'); return; }
    if (!free && !chosen('network')) { openStep('network'); return; }
    const payload = {
      lines: selected.items.map(({ slug, optionId, quantity }) => ({ slug, optionId, quantity })),
      addressRevision: selected.physical ? shipping.revision : '',
      expectedCents: selected.cents, method: 'usdt', network: free ? 'trc20' : chosen('network')
    };
    const fingerprint = JSON.stringify([current.account.id, current.account.email, payload]);
    if (pending?.fingerprint !== fingerprint) {
      pending = { fingerprint, key: newCheckoutKey() };
      saveStorage(attemptKey, pending);
    }
    const finish = setButtonPending(createButton, '正在提交…');
    feedback(status, '正在保存订单…');
    try {
      const result = await orderRequest(current, '', { ...payload, key: pending.key });
      stored = { signature: selected.signature, accountId: current.account.id, orderId: result.orderId };
      saveStorage(cacheKey, stored);
      pending = null;
      saveStorage(attemptKey, null);
      if (current.account.id === session?.account?.id) {
        location.replace(orderLink(result.orderId));
      }
    } catch (error) {
      if (current.account.id === session?.account?.id) feedback(status, error.message, 'error');
    } finally {
      finish();
    }
  });

  proofForm.addEventListener('submit', async event => {
    event.preventDefault();
    const current = session;
    const id = order?.orderId;
    if (!id || !current?.account || proofButton.hasAttribute('aria-busy') || cancelButton.disabled) return;
    const finish = setButtonPending(proofButton, '正在提交…');
    feedback(proofStatus, '正在提交付款凭证…');
    try {
      const result = await orderRequest(current, '/proof', { orderId: id, txid: txid.value.trim() });
      if (order?.orderId === id && session?.account?.id === current.account.id) {
        order = result;
        feedback(proofStatus, '凭证已提交。你可以在「我的订单」查看进度。', 'success');
      }
    } catch (error) {
      if (session?.account?.id === current.account.id) feedback(proofStatus, error.message, 'error');
    } finally {
      finish();
      render();
    }
  });

  find('[data-cancel-order]').addEventListener('click', () => {
    if (!order || proofButton.hasAttribute('aria-busy')) return;
    cancelStatus.textContent = '';
    setText('[data-cancel-description]', order.cents === 0 ? '取消后，本站将停止交付。' :
      '仅在尚未转账时取消订单。取消后，请勿再向该订单转账。');
    cancelDialog.showModal();
  });
  find('[data-keep-order]').addEventListener('click', () => cancelDialog.close());
  cancelDialog.addEventListener('cancel', event => { if (cancelButton.disabled) event.preventDefault(); });
  cancelForm.addEventListener('submit', async event => {
    event.preventDefault();
    const current = session;
    const id = order?.orderId;
    if (!id || !current?.account || cancelButton.disabled) return;
    cancelButton.disabled = find('[data-keep-order]').disabled = true;
    cancelStatus.textContent = '正在取消订单…';
    try {
      const result = await orderRequest(current, '/cancel', { orderId: id });
      if (order?.orderId !== id || current.account.id !== session?.account?.id) return;
      order = result;
      if (stored?.orderId === id) {
        stored = null;
        saveStorage(cacheKey, null);
      }
      cancelDialog.close();
      render();
      find('[data-confirmation-status]').focus();
    } catch (error) {
      if (current.account.id === session?.account?.id) cancelStatus.textContent = error.message;
    } finally {
      cancelButton.disabled = find('[data-keep-order]').disabled = false;
    }
  });

  return next => {
    if (next === quote) return;
    quote = next;
    if (requestedId) { render(); return; }
    order = null;
    step = quote?.cents === 0 ? 'delivery' : 'method';
    feedback(status);
    restore();
  };
}
