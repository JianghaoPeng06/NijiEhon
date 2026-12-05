import { canKeepCartOption, matchesCartOption, money, quantityWithinLimits, stockLabels, updateCart } from './shop.js';
import { recordCommerceEvent } from './commerce.js';
import { validateFields } from './form-feedback.js';

const form = document.querySelector('[data-purchase]');
const quantity = form.elements.quantity;
const total = form.querySelector('output');
const button = form.querySelector('button[type="submit"]');
const [decrease, increase] = form.querySelectorAll('[data-quantity-step]');
const status = form.querySelector('[role="status"]');
const slug = form.dataset.purchase;
const title = document.querySelector('.product-information h1').textContent;
const options = JSON.parse(form.dataset.options);
const groups = [...form.querySelectorAll('[data-dimension]')];
const delivery = form.querySelector('[data-delivery]');
const singleChannel = delivery.querySelector('[data-single-channel]');
const unitPrice = form.querySelector('[data-unit-price]');
validateFields(form, { 'purchase-quantity': '数量应为 1 到 99 的整数。' });
if (!form.matches('[data-draft-preview], [data-view-only]')) recordCommerceEvent('product_view');

function setNote(selector, text) {
  const element = form.querySelector(selector);
  if (!element) return;
  element.textContent = text || '';
  element.hidden = !text;
}

function renderSelection(changedGroup = groups.length) {
  let matches = options;
  for (const [d, group] of groups.entries()) {
    const preferred = matches.find(option => option.stock === 'available') || matches[0];
    const current = group.querySelector('input:checked');
    const allowed = new Set(matches.map(option => option.selections[d]));
    const value = current && d <= changedGroup && allowed.has(Number(current.value)) ? Number(current.value) : preferred?.selections[d];
    for (const input of group.querySelectorAll('input')) {
      const index = Number(input.value);
      const branch = matches.filter(option => option.selections[d] === index);
      const available = branch.filter(option => option.stock === 'available');
      input.disabled = !branch.length;
      input.checked = index === value;
      input.parentElement.hidden = index === -1 && !branch.length;
      const prices = (available.length ? available : branch).map(option => option.cents).filter(cents => cents !== null);
      const price = prices.length ? money(Math.min(...prices)) + (Math.min(...prices) !== Math.max(...prices) ? ' 起' : '') : '';
      const stock = branch.length && branch.every(option => option.stock === branch[0].stock) ? stockLabels[branch[0].stock] : '';
      const state = input.parentElement.querySelector('[data-choice-stock]');
      input.parentElement.querySelector('[data-choice-price]').textContent = price;
      state.textContent = stock || (input.disabled ? '暂不可选' : '');
      state.classList.toggle('shop-stock', !!stock);
    }
    group.hidden = matches.every(option => option.selections[d] === -1);
    if (value !== undefined) matches = matches.filter(option => option.selections[d] === value);
  }
  const channels = matches;
  const option = channels.find(option => option.fulfillment === form.elements.fulfillment.value) || channels[0];
  const pending = stockLabels[option?.stock];
  form.toggleAttribute('data-pending-selection', !!pending);
  for (const input of delivery.querySelectorAll('input')) {
    input.disabled = !channels.some(match => match.fulfillment === input.value);
    input.parentElement.hidden = input.disabled || channels.length === 1;
    input.checked = input.value === option?.fulfillment;
  }
  singleChannel.hidden = channels.length > 1;
  singleChannel.textContent = option?.channelLabel || '暂无可用交付渠道';
  setNote('[data-variant-note]', option?.note);
  setNote('[data-channel-note]', option?.deliveryNote);
  const price = !option ? '—' : option.cents === null ? '价格待公布' : money(option.cents);
  if (unitPrice) unitPrice.textContent = price;
  const count = quantityWithinLimits(quantity.value);
  total.value = option?.cents != null ? money(option.cents * count) : price;
  quantity.disabled = !option;
  decrease.disabled = !option || count <= Number(quantity.min);
  increase.disabled = !option || count >= Number(quantity.max);
  let restriction = '';
  if (form.hasAttribute('data-draft-preview')) restriction = '这是后台预览。';
  else if (form.hasAttribute('data-view-only')) restriction = '草稿商品可查看规格与价格。';
  else if (form.hasAttribute('data-sample')) restriction = '此商品为展示样例。';
  status.textContent = restriction;
  delete status.dataset.tone;
  if (!option) status.textContent += '暂无可选规格。';
  else if (pending) status.textContent += '可先加入购物车，恢复可售后再结算。';
  else if (option.cents === null) status.textContent += '价格待公布。';
  button.disabled = !!restriction || !canKeepCartOption(option) || !quantity.validity.valid;
  return option;
}

form.addEventListener('change', event => {
  const group = event.target.closest('[data-dimension]');
  renderSelection(group ? Number(group.dataset.dimension) : groups.length);
});
quantity.addEventListener('input', () => renderSelection());
for (const step of [decrease, increase]) {
  step.addEventListener('click', () => {
    quantity.value = quantityWithinLimits(quantityWithinLimits(quantity.value) + Number(step.dataset.quantityStep));
    quantity.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
form.addEventListener('submit', event => {
  event.preventDefault();
  const option = renderSelection();
  if (button.disabled) return;
  const count = quantity.valueAsNumber;
  const variant = option.name;
  try {
    let limitReached = false;
    updateCart(items => {
      const line = items.find(item => item.slug === slug && matchesCartOption(item, option));
      if (!line) items.push({ slug, title, variant, optionId: option.id, quantity: count, selected: true });
      else if (line.quantity + count > 99) {
        limitReached = true;
        return false;
      }
      else {
        line.optionId = option.id;
        line.variant = variant;
        line.quantity += count;
        line.selected = true;
      }
    });
    status.textContent = limitReached ? '此规格在购物车中最多可放 99 件。' : `已将 ${count} 件「${variant}」加入购物车。`;
    status.dataset.tone = limitReached ? 'error' : 'success';
    if (!limitReached) recordCommerceEvent('add_to_cart');
  } catch {
    status.textContent = '购物车暂时无法保存，请检查浏览器的站点存储设置。';
    status.dataset.tone = 'error';
  }
});
window.addEventListener('pageshow', () => renderSelection());
const requestedId = new URLSearchParams(location.search).get('option');
const requested = options.find(option => option.id === requestedId && option.stock === 'available' && option.cents > 0);
if (requested) {
  for (const [index, group] of groups.entries()) {
    group.querySelector(`input[value="${requested.selections[index]}"]`).checked = true;
  }
  form.elements.fulfillment.value = requested.fulfillment;
}
renderSelection();
