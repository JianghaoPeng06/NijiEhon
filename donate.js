import { mountPayment } from './payment.js';

const page = document.querySelector('[data-support]');

if (new URLSearchParams(location.search).has('orderId')) {
  location.replace(new URL('cart.html', document.baseURI));
} else {
  const updatePayment = mountPayment(page);
  const amounts = [...page.querySelectorAll('[data-amount]')];
  const custom = page.querySelector('[data-custom-amount]');

  function setAmount(value) {
    updatePayment({ cents: value === null ? null : Math.round(value * 100) });
  }

  function readCustom() {
    setAmount(custom.value && custom.validity.valid ? custom.valueAsNumber : null);
    if (custom.validity.badInput || (custom.value && !custom.validity.valid)) {
      page.querySelector('[data-payment-hint]').textContent = '请输入 0.01 至 999999.99 USD，最多两位小数。';
    }
  }

  amounts.forEach(button => button.addEventListener('click', () => {
    amounts.forEach(preset => preset.setAttribute('aria-pressed', String(button === preset)));
    const isCustom = button.dataset.amount === 'custom';
    custom.parentElement.hidden = !isCustom;
    if (isCustom) {
      custom.focus();
      readCustom();
    } else {
      setAmount(Number(button.dataset.amount));
    }
  }));
  custom.addEventListener('input', readCustom);
  page.querySelector('[data-donation-intro]').hidden = false;
  page.querySelector('[data-donation]').hidden = false;
  setAmount(null);
}
