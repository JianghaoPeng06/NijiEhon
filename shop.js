const cartKey = 'nijiehon.cart.v1';
const cartEvent = 'nijiehon:cart-change';
const usd = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'USD', currencyDisplay: 'code' });

export const money = cents => usd.format(cents / 100);
export const quantityWithinLimits = value => Math.min(99, Math.max(1, Math.trunc(Number(value) || 1)));
export const stockLabels = { planned: '筹备中', restock: '待补货' };

export function syncQuantityStepper(input) {
  const count = quantityWithinLimits(input.value);
  const [decrease, increase] = input.parentElement.querySelectorAll('[data-quantity-step]');
  decrease.disabled = input.disabled || count <= Number(input.min);
  increase.disabled = input.disabled || count >= Number(input.max);
  return count;
}

export function handleQuantityStep(event, updateEvent = 'input') {
  const button = event.target.closest('[data-quantity-step]');
  if (!button) return false;
  const input = button.parentElement.querySelector('input');
  if (button.disabled || input.disabled) return true;
  const focused = document.activeElement === button;
  const count = quantityWithinLimits(input.value) + Number(button.dataset.quantityStep);
  input.value = quantityWithinLimits(count);
  input.dispatchEvent(new Event(updateEvent, { bubbles: true }));
  if (focused && button.disabled && input.isConnected) input.focus();
  return true;
}

export function canKeepCartOption(option) {
  return !!option && (Object.hasOwn(stockLabels, option.stock) || (option.stock === 'available' && option.cents !== null));
}

export function matchesCartOption(line, option) {
  if (line.optionId) return line.optionId === option.id;
  return !!option.legacyName && (line.variant === option.legacyName ||
    option.id === 'legacy-' + encodeURIComponent(line.variant) + ':' + option.fulfillment);
}

export function readCart() {
  const items = JSON.parse(localStorage.getItem(cartKey) || '[]');
  if (!Array.isArray(items)) throw new Error('Invalid cart');
  return items.filter(item => item && typeof item.slug === 'string' && typeof item.variant === 'string' && typeof item.title === 'string')
    .map(item => ({ ...item, quantity: quantityWithinLimits(item.quantity), selected: item.selected !== false }));
}

export function updateCart(update) {
  const items = readCart();
  if (update(items) === false) return;
  localStorage.setItem(cartKey, JSON.stringify(items));
  document.dispatchEvent(new Event(cartEvent));
}

export function observeCart(render) {
  document.addEventListener(cartEvent, render);
  window.addEventListener('storage', event => {
    if (event.key === cartKey || event.key === null) render();
  });
  window.addEventListener('pageshow', render);
  render();
}
