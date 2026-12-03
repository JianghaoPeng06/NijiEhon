import { mountChannels } from './payment.js';
import { observeOrderSession, orderRequest } from './order-client.js';
import { paymentConfig } from './payment-config.js';

const page = document.querySelector('[data-support]');
const previousOrder = new URLSearchParams(location.search).get('orderId');

if (previousOrder !== null) {
  const url = new URL('cart.html#checkout-title', document.baseURI);
  if (/^NJ-\d{8}-[0-9A-F]{16}$/.test(previousOrder)) url.searchParams.set('order', previousOrder);
  location.replace(url);
} else if (paymentConfig.donationsEnabled) {
  const find = selector => page.querySelector(selector);
  const amounts = [...page.querySelectorAll('[data-amount]')];
  const custom = find('[data-custom-amount]');
  let session;
  let cents = null;
  let receiver;
  let request = 0;
  const { update } = mountChannels(page, {
    async onNetwork(network) {
      if (!session?.account || !cents || (receiver?.network === network && receiver.address)) return;
      const version = ++request;
      receiver = { network };
      update({ cents, ...receiver });
      try {
        const data = await orderRequest(session, '/donation', { network });
        if (request !== version) return;
        receiver = data;
      } catch (error) {
        if (request !== version) return;
        receiver = { network, error: error.message };
      }
      update({ cents, ...receiver });
    }
  });

  function setAmount(value) {
    cents = value === null ? null : Math.round(value * 100);
    if (session?.account) update({ cents, ...receiver });
  }

  function readCustom() {
    setAmount(custom.value && custom.validity.valid ? custom.valueAsNumber : null);
    if (custom.validity.badInput || (custom.value && !custom.validity.valid)) {
      find('[data-payment-hint]').textContent = '请输入 0.01 至 999999.99 USD，最多两位小数。';
    }
  }

  amounts.forEach(button => button.addEventListener('click', () => {
    amounts.forEach(preset => preset.setAttribute('aria-pressed', String(button === preset)));
    const isCustom = button.dataset.amount === 'custom';
    custom.parentElement.hidden = !isCustom;
    if (isCustom) {
      custom.focus();
      readCustom();
    } else setAmount(Number(button.dataset.amount));
  }));
  custom.addEventListener('input', readCustom);

  observeOrderSession(next => {
    const previous = session;
    session = next;
    if (previous?.account?.id === next.account?.id && previous?.ready === next.ready) return;
    request++;
    receiver = null;
    cents = null;
    amounts.forEach(button => button.setAttribute('aria-pressed', 'false'));
    custom.value = '';
    custom.parentElement.hidden = true;
    update(next.account ? { cents } : null);
    find('[data-donation]').hidden = !next.account;
    find('[data-donation-login]').hidden = !!next.account || !next.ready;
  });
}
