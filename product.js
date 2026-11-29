import { money, quantityWithinLimits, updateCart } from './shop.js';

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

function setNote(selector, text) {
  const element = form.querySelector(selector);
  element.textContent = text || '';
  element.hidden = !text;
}

function renderSelection(changedGroup = groups.length) {
  let matches = options;
  for (const [d, group] of groups.entries()) {
    const allowed = new Set(matches.map(option => option.selections[d]));
    const current = group.querySelector('input:checked');
    const preferred = matches.find(option => option.stock === 'available') || matches[0];
    const value = current && d <= changedGroup && allowed.has(Number(current.value)) ? Number(current.value) : preferred.selections[d];
    for (const input of group.querySelectorAll('input')) {
      const index = Number(input.value);
      input.disabled = input.parentElement.hidden = !allowed.has(index);
      input.checked = index === value;
      const info = input.parentElement.querySelector('[data-choice-info]');
      if (input.disabled) continue;
      const branch = matches.filter(option => option.selections[d] === index);
      const prices = branch.map(option => option.cents).filter(cents => cents !== null);
      const price = prices.length ? money(Math.min(...prices)) + (Math.min(...prices) !== Math.max(...prices) ? ' 起' : '') : '';
      const stock = branch.every(option => option.stock === 'restock') ? '等补货' : '';
      info.textContent = [price, stock].filter(Boolean).join(' · ');
    }
    group.hidden = allowed.size === 1 && value === -1;
    matches = matches.filter(option => option.selections[d] === value);
  }
  const option = matches.find(option => option.fulfillment === form.elements.fulfillment.value) || matches[0];
  for (const input of delivery.querySelectorAll('input')) {
    input.disabled = !matches.some(match => match.fulfillment === input.value);
    input.parentElement.hidden = input.disabled || matches.length === 1;
    input.checked = input.value === option.fulfillment;
  }
  singleChannel.hidden = matches.length !== 1;
  singleChannel.textContent = option.channelLabel;
  setNote('[data-variant-note]', option.note);
  setNote('[data-channel-note]', option.deliveryNote);
  if (unitPrice) unitPrice.textContent = money(option.cents);
  const count = quantityWithinLimits(quantity.value);
  total.value = option.cents === null ? '价格待公布' : money(option.cents * count);
  decrease.disabled = count <= Number(quantity.min);
  increase.disabled = count >= Number(quantity.max);
  status.textContent = '';
  if (form.hasAttribute('data-draft-preview')) status.textContent = '这是后台预览。';
  else if (form.hasAttribute('data-view-only')) status.textContent = '草稿商品可查看规格与价格。';
  else if (form.hasAttribute('data-sample')) status.textContent = '此商品为展示样例。';
  if (option.stock === 'restock') status.textContent += '此组合正在等补货。';
  else if (option.cents === null) status.textContent += '价格待公布。';
  button.disabled = !!status.textContent || !quantity.validity.valid;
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
    renderSelection();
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
      const line = items.find(item => item.slug === slug && (item.optionId ? item.optionId === option.id : item.variant === option.legacyName));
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
  } catch {
    status.textContent = '购物车暂时无法保存，请检查浏览器的站点存储设置。';
  }
});
window.addEventListener('pageshow', () => renderSelection());
renderSelection();
