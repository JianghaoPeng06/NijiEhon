import { paymentConfig as config } from './payment-config.js';
import { money } from './shop.js';

const cny = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', currencyDisplay: 'code' });

function paymentAmount(cents, id) {
  return id === 'usdt' ? `${(cents / 100).toFixed(2)} USDT` : cny.format(Math.round(cents * config.cnyPerUsd) / 100);
}

async function copyText(value) {
  try { await navigator.clipboard.writeText(value); return true; }
  catch { return false; }
}

function showQr(container, channel) {
  if (container.hasChildNodes()) return;
  container.dataset.source = channel.qr || '';
  const current = () => container.dataset.source === (channel.qr || '');
  const unavailable = () => { if (current()) container.textContent = '收款码暂不可用，请核对页面上的付款信息。'; };
  if (!channel.qr) { unavailable(); return; }
  container.textContent = '正在加载收款码…';
  const image = new Image(230, 230);
  image.alt = channel.label + '收款二维码';
  image.className = 'support-qr';
  image.onload = () => { if (current()) container.replaceChildren(image); };
  image.onerror = unavailable;
  image.src = new URL(channel.qr, document.baseURI);
}

export function mountChannels(root, { order = false, onSelect } = {}) {
  const payment = root.querySelector('[data-payment]');
  const addressInput = payment.querySelector('[data-wallet-address]');
  const walletPanel = payment.querySelector('[data-wallet]');
  const walletStatus = payment.querySelector('[data-no-wallet]');
  const qr = walletPanel.querySelector('[data-qr]');
  const networkSelect = payment.querySelector('[data-usdt-network]');
  const networkLabel = payment.querySelector('[data-active-network]');
  const usdtPanel = payment.querySelector('[data-method="usdt"]');
  const channels = {
    wechat: { label: '微信', enabled: !order && config.wechatEnabled, qr: config.wechatQr },
    alipay: { label: '支付宝', enabled: !order && config.alipayEnabled, qr: config.alipayQr },
    usdt: { label: 'USDT', enabled: true }
  };
  const panels = [...payment.querySelectorAll('[data-method]')];
  const currentNetwork = () => config.usdtNetworks[order ? selection?.network : networkSelect.value];
  const canRegister = id => channels[id]?.enabled && (id !== 'usdt' || !!addressInput.value);
  let selection;
  payment.querySelector('[data-copy-wallet]').addEventListener('click', async () => {
    const status = walletPanel.querySelector('[data-copy-status]');
    if (await copyText(addressInput.value)) status.textContent = '已复制钱包地址。';
    else {
      addressInput.select();
      status.textContent = '请手动复制已选中的钱包地址。';
    }
  });

  function renderWallet() {
    const network = currentNetwork();
    const receiver = order ? selection?.address || '' : network?.address || '';
    if (addressInput.value !== receiver) {
      delete qr.dataset.source;
      qr.replaceChildren();
      walletPanel.querySelector('[data-copy-status]').textContent = '';
    }
    addressInput.value = receiver;
    if (networkLabel) networkLabel.textContent = network?.label || '';
    walletPanel.querySelector('[data-network-warning]').textContent =
      network ? `⚠ 仅向此地址发送 ${network.label} 网络的 USDT。转错网络可能导致资产无法找回。` : '';
    walletPanel.hidden = !receiver;
    walletStatus.hidden = !!receiver;
    walletStatus.textContent = order && selection && !receiver
      ? '这是预览订单，可用模拟 TxID 测试凭证，请勿转账。'
      : '此网络的收款地址暂未配置。';
    if (usdtPanel.open && receiver && receiver === network?.address) showQr(qr, network);
  }
  networkSelect?.addEventListener('change', () => { renderWallet(); onSelect?.('usdt'); });

  for (const panel of panels) {
    const id = panel.dataset.method;
    const channel = channels[id];
    const summary = panel.querySelector('summary');
    panel.querySelector('[data-coming-soon]').hidden = !!channel.enabled;
    summary.addEventListener('click', event => {
      if (summary.getAttribute('aria-disabled') === 'true') event.preventDefault();
    });
    panel.addEventListener('toggle', () => {
      if (!panel.open) return;
      if (!channel.enabled || !(selection?.cents > 0)) { panel.open = false; return; }
      for (const other of panels) if (other !== panel) other.open = false;
      if (!canRegister(id)) return;
      onSelect?.(id);
      if (id === 'usdt') renderWallet();
      else showQr(panel.querySelector('[data-qr]'), channel);
    });
  }

  return {
    channels, canRegister, currentNetwork,
    update(next) {
      if (selection?.orderId !== next?.orderId) for (const panel of panels) panel.open = false;
      selection = next;
      const ready = next?.cents > 0;
      renderWallet();
      payment.hidden = !next || next.cents === 0 || (order && ['paid', 'fulfilled'].includes(next.status));
      payment.querySelector('[data-payment-hint]').textContent = ready
        ? '展开已开放的付款方式查看收款信息。' : '请先选择或输入支持金额。';
      for (const panel of panels) {
        const id = panel.dataset.method;
        const enabled = ready && channels[id].enabled;
        panel.querySelector('summary').setAttribute('aria-disabled', String(!enabled));
        if (!enabled) panel.open = false;
        else panel.querySelector('[data-method-amount]').textContent = paymentAmount(next.cents, id);
      }
    }
  };
}

export function mountPayment(root) {
  const find = selector => root.querySelector(selector);
  const receipt = find('[data-payment-receipt]');
  const form = find('#payment-receipt');
  const { email, method, reference } = form.elements;
  const emailDraft = find('[data-email-draft]');
  const status = find('[data-receipt-status]');
  const manual = find('[data-manual-copy]');
  const bodyField = manual.querySelector('textarea');
  const destination = `mailto:${config.contactEmail}`;
  const contact = find('[data-payment-email]');
  let amount;
  const { channels, canRegister, currentNetwork, update } = mountChannels(root, {
    onSelect(id) { method.value = id; clearReceipt(); }
  });
  const subject = '[NijiEhon 赞赏记录]';
  contact.href = destination;
  contact.textContent = config.contactEmail;
  find('[data-email-label]').textContent = '接收回复的邮箱（必填）';
  find('[data-receipt-note]').textContent = '如需留下赞赏记录，可在付款后发送登记邮件。';

  function clearReceipt() {
    manual.hidden = true;
    bodyField.value = '';
    status.textContent = '';
    emailDraft.href = destination;
  }

  function emailBody() {
    if (amount == null) { status.textContent = '请先选择或输入支持金额。'; return ''; }
    if (!form.reportValidity()) return '';
    const lines = [
      `自愿赞赏金额：${money(amount)}`, `接收回复的邮箱：${email.value.trim()}`,
      `支付方式：${channels[method.value].label}${method.value === 'usdt' ? ' · ' + currentNetwork().label : ''}`,
      `应到账金额：${paymentAmount(amount, method.value)}`
    ];
    if (reference.value.trim()) lines.push(`付款时间或交易单号 / TxID：${reference.value.trim()}`);
    return lines.join('\r\n');
  }

  form.addEventListener('input', clearReceipt);
  form.addEventListener('submit', event => { event.preventDefault(); emailDraft.click(); });
  emailDraft.addEventListener('click', event => {
    const body = emailBody();
    if (!body) { event.preventDefault(); return; }
    emailDraft.href = `${destination}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    status.textContent = '请在邮件应用中发送草稿。';
  });
  find('[data-copy-receipt]').addEventListener('click', async () => {
    const body = emailBody();
    if (!body) return;
    bodyField.value = `收件人：${config.contactEmail}\n主题：${subject}\n\n${body}`;
    const copied = await copyText(bodyField.value);
    manual.hidden = copied;
    if (!copied) bodyField.select();
    status.textContent = copied ? '已复制，可粘贴到邮件中发送。' : '请手动复制下方文字并发送邮件。';
  });

  return next => {
    amount = next.cents;
    update(next);
    receipt.hidden = false;
    for (const option of method.options) if (option.value) option.disabled = !canRegister(option.value);
    const enabled = [...method.options].filter(option => option.value && !option.disabled);
    if (enabled.length === 1) method.value = enabled[0].value;
    clearReceipt();
  };
}
