import { paymentConfig as config } from './payment-config.js';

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

export function mountChannels(root, { order = false, onNetwork } = {}) {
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
    const receiver = order || selection?.network === networkSelect.value ? selection?.address || '' : '';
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
      : selection?.error || '正在读取收款信息…';
    if (usdtPanel.open && receiver && receiver === network?.address) showQr(qr, network);
  }
  networkSelect?.addEventListener('change', () => { renderWallet(); onNetwork?.(networkSelect.value); });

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
      if (id === 'usdt') {
        renderWallet();
        if (networkSelect) onNetwork?.(networkSelect.value);
      }
      else showQr(panel.querySelector('[data-qr]'), channel);
    });
  }

  return {
    update(next) {
      if (!next || selection?.orderId !== next?.orderId) for (const panel of panels) panel.open = false;
      selection = next;
      const ready = next?.cents > 0;
      renderWallet();
      payment.hidden = !next || next.cents === 0 || (order && next.status !== 'awaiting_payment');
      payment.querySelector('[data-payment-hint]').textContent = ready
        ? order ? '使用钱包或交易所扫码，也可复制地址。转完后在下方提交 TxID。' : '展开付款方式，选择网络后查看收款信息。'
        : '请先选择或输入支持金额。';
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
