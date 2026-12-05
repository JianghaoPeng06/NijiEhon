import { catalog } from './catalog.js';
import { canKeepCartOption, handleQuantityStep, matchesCartOption, money, observeCart, quantityWithinLimits, readCart, stockLabels, syncQuantityStepper, updateCart } from './shop.js';
import { mountCheckout, requestedOrderId } from './checkout.js';

const products = new Map(catalog.map(item => [item.slug, item]));
const cartCount = document.querySelector('[data-cart-count]');
const page = document.querySelector('[data-cart]');

function canKeepOption(product, option) {
  return product?.status === 'published' && !product.sample && canKeepCartOption(option);
}

function sameLine(line, reference) {
  if (line.slug !== reference.slug) return false;
  if (line.optionId || reference.optionId) return line.optionId === reference.optionId;
  return line.variant === reference.variant;
}

function optionLabel(option) {
  return option.name + ' · ' + option.channelLabel;
}

function cartLines() {
  return readCart().map(line => {
    const product = products.get(line.slug);
    const option = product?.options.find(option => matchesCartOption(line, option));
    const retained = canKeepOption(product, option);
    return { line, product, option, retained, available: retained && option.stock === 'available' };
  });
}

if (cartCount) {
  observeCart(() => {
    try {
      const count = readCart().reduce((sum, line) => sum + line.quantity, 0);
      cartCount.textContent = count ? `购物车里有 ${count} 件商品` : '购物车是空的';
    } catch {
      cartCount.textContent = '暂时无法读取购物车。';
    }
  });
}

if (page) {
  const list = page.querySelector('.cart-items');
  const template = page.querySelector('[data-cart-item]');
  const empty = page.querySelector('.cart-empty');
  const checkout = page.querySelector('.checkout');
  const resumedId = requestedOrderId();
  page.querySelector('[data-cart-bag]').hidden = !!resumedId;
  const taxRate = Number(checkout.dataset.taxRate);
  const shippingCents = Math.round(Number(checkout.dataset.shippingUsd) * 100);
  const setCheckout = mountCheckout(checkout, resumedId);
  const status = page.querySelector('[data-cart-status]');
  const dialog = page.querySelector('#cart-edit');
  const editForm = dialog.querySelector('form');
  const editStatus = editForm.querySelector('[role="status"]');
  const variantSelect = editForm.elements.variant;
  const editQuantity = editForm.elements.quantity;
  let editing;
  let quote = null;
  let selection = '';

  function renderItem({ line, product, option, retained, available }, index) {
    const item = template.content.firstElementChild.cloneNode(true);
    item.dataset.index = index;
    item.dataset.slug = line.slug;
    item.dataset.variant = line.variant;
    item.dataset.optionId = line.optionId || '';
    const name = item.querySelector('.cart-item-title');
    name.textContent = product?.title || line.title;
    if (product) name.href = product.href ?? `product-${product.slug}`;
    const image = item.querySelector('img');
    if (product?.image) image.src = product.image;
    else image.hidden = true;
    const description = option ? optionLabel(option) : line.variant;
    item.querySelector('.cart-variant').textContent = description;
    const stock = item.querySelector('.shop-stock');
    stock.hidden = available;
    stock.textContent = product?.status === 'draft' ? '草稿 · 仅供浏览' :
      (stockLabels[option?.stock] || '此规格暂不可购买');
    item.querySelector('.cart-line-total').textContent = available ? money(option.cents * line.quantity) : '—';
    const checkbox = item.querySelector('[data-control="selected"]');
    checkbox.checked = available && line.selected;
    checkbox.disabled = !available;
    checkbox.setAttribute('aria-label', `结算 ${name.textContent} · ${description}`);
    const quantity = item.querySelector('[data-control="quantity"]');
    quantity.value = line.quantity;
    quantity.disabled = !retained;
    quantity.setAttribute('aria-label', `${name.textContent} · ${description}的数量`);
    syncQuantityStepper(quantity);
    const editButton = item.querySelector('[data-control="edit"]');
    editButton.disabled = !product?.options.some(option => canKeepOption(product, option));
    editButton.setAttribute('aria-label', `编辑 ${name.textContent} · ${description}的选项`);
    item.querySelector('[data-control="remove"]').setAttribute('aria-label', `移除 ${name.textContent} · ${description}`);
    return item;
  }

  function render() {
    if (resumedId) { checkout.hidden = false; return; }
    let lines;
    try { lines = cartLines(); }
    catch {
      list.replaceChildren();
      empty.hidden = checkout.hidden = true;
      quote = null;
      selection = '';
      setCheckout(null);
      status.textContent = '暂时无法读取购物车，请检查浏览器的站点存储设置。';
      return;
    }
    const active = document.activeElement;
    const focusIndex = active.closest('[data-index]')?.dataset.index;
    const focusControl = active.dataset.control;
    list.replaceChildren(...lines.map(renderItem));
    empty.hidden = lines.length > 0;
    checkout.hidden = !lines.length;
    status.textContent = '';
    if (focusIndex !== undefined && focusControl) {
      const row = list.children[Math.min(Number(focusIndex), lines.length - 1)];
      const control = row?.querySelector(`[data-control="${focusControl}"]`);
      const focus = control?.disabled && control.hasAttribute('data-quantity-step') ? row.querySelector('[data-control="quantity"]') : control;
      (focus || empty.querySelector('a')).focus();
    }
    const selected = lines.filter(item => item.available && item.line.selected);
    const physical = selected.some(item => item.option.fulfillment === 'physical');
    const subtotal = selected.reduce((sum, { line, option }) => sum + line.quantity * option.cents, 0);
    const tax = Math.round(subtotal * Math.round(taxRate * 100) / 10000);
    const shippingFee = physical ? shippingCents : 0;
    const total = subtotal + tax + shippingFee;
    const items = selected.map(({ line, product, option }) => ({
      name: product.title, option: option.name, channel: option.channelLabel,
      fulfillment: option.fulfillment, quantity: line.quantity, cents: option.cents,
      slug: line.slug, optionId: option.id
    }));
    const nextSelection = JSON.stringify([items, tax, shippingFee]);
    if (nextSelection !== selection) {
      quote = items.length ? { signature: nextSelection, items, physical, cents: total, subtotal, tax, shippingFee } : null;
      selection = nextSelection;
    }
    setCheckout(quote);
    const waiting = lines.some(item => item.retained && !item.available);
    checkout.querySelector('[data-checkout-note]').textContent = selected.length ? ''
      : waiting ? '待补货和筹备中的商品已保留，恢复可售后可计入结算。' : '请选择要结算的商品。';
  }

  function edit(control) {
    const reference = control.closest('[data-index]').dataset;
    updateCart(items => {
      const match = items.findIndex(item => sameLine(item, reference));
      if (match < 0) return;
      switch (control.dataset.control) {
        case 'remove': items.splice(match, 1); break;
        case 'quantity': items[match].quantity = quantityWithinLimits(control.value); break;
        case 'selected': items[match].selected = control.checked; break;
      }
    });
  }

  function currentEditOption() {
    return editing?.product.options.find(option => option.id === variantSelect.value);
  }

  function updateEditTotal() {
    const option = currentEditOption();
    const count = syncQuantityStepper(editQuantity);
    editForm.querySelector('output').value = option?.cents != null
      ? money(option.cents * count) : '价格待公布';
    editStatus.textContent = '';
  }

  function openEditor(control) {
    const reference = control.closest('[data-index]').dataset;
    const entry = cartLines().find(({ line }) => sameLine(line, reference));
    if (!entry?.product) return;
    const { line, product } = entry;
    const options = product.options.filter(option => canKeepOption(product, option));
    if (!options.length) return;
    editing = { ...line, product };
    editForm.querySelector('[data-edit-product]').textContent = product.title;
    variantSelect.replaceChildren(...options.map(option => new Option(
      [optionLabel(option), option.cents === null ? '价格待公布' : money(option.cents), stockLabels[option.stock]].filter(Boolean).join(' · '),
      option.id
    )));
    variantSelect.value = (options.find(option => matchesCartOption(line, option)) || options[0]).id;
    editQuantity.value = line.quantity;
    updateEditTotal();
    dialog.showModal();
  }

  editForm.addEventListener('input', updateEditTotal);
  editQuantity.parentElement.addEventListener('click', handleQuantityStep);
  editForm.addEventListener('submit', event => {
    event.preventDefault();
    const option = currentEditOption();
    if (!option || !canKeepOption(editing.product, option)) return;
    const count = editQuantity.valueAsNumber;
    let issue = '';
    try {
      updateCart(items => {
        const index = items.findIndex(item => sameLine(item, editing));
        if (index < 0) {
          issue = '这件商品已从购物车移除。';
          return false;
        }
        const line = items[index];
        const duplicate = items.find(item => item !== line && item.slug === editing.slug && matchesCartOption(item, option));
        if (duplicate && duplicate.quantity + count > 99) {
          issue = '合并后此规格会超过 99 件，请减少数量。';
          return false;
        }
        if (duplicate) {
          duplicate.optionId = option.id;
          duplicate.variant = option.name;
          duplicate.quantity += count;
          duplicate.selected ||= line.selected;
          items.splice(index, 1);
        } else {
          line.optionId = option.id;
          line.variant = option.name;
          line.quantity = count;
        }
      });
      if (issue) { editStatus.textContent = issue; return; }
      editing.optionId = option.id;
      editing.variant = option.name;
      dialog.close();
      status.textContent = '商品选项已更新。';
    } catch { editStatus.textContent = '购物车未能保存，请稍后再试。'; }
  });
  dialog.querySelector('[data-close-cart-edit]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (!editing) return;
    const row = [...list.children].find(item => sameLine(item.dataset, editing));
    (row?.querySelector('[data-control="edit"]') || list.querySelector('[data-control="edit"]:not(:disabled)') || empty.querySelector('a')).focus();
    editing = null;
  });

  function handle(event, selector) {
    const control = event.target.closest(selector);
    if (!control) return;
    try {
      if (control.dataset.control === 'edit') openEditor(control);
      else edit(control);
    }
    catch {
      render();
      status.textContent = '购物车未能保存，请稍后再试。';
    }
  }

  list.addEventListener('input', event => {
    if (event.target.matches('[data-control="quantity"]')) syncQuantityStepper(event.target);
  });
  list.addEventListener('change', event => handle(event, 'input[data-control]'));
  list.addEventListener('pointerdown', event => {
    const stepper = event.target.closest('[data-quantity-step]')?.parentElement;
    // Keep a typed value from replacing the cart row before the click runs.
    if (stepper?.querySelector('input') === document.activeElement) event.preventDefault();
  });
  list.addEventListener('click', event => {
    if (!handleQuantityStep(event, 'change')) handle(event, 'button[data-control]');
  });
  observeCart(render);
  page.removeAttribute('aria-busy');
}
