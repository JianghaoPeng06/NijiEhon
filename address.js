import { observeOrderSession, orderRequest } from './order-client.js';

const editor = document.querySelector('[data-address-editor]');
const prefix = 'nijiehon.shipping-address.v1.';
editor.innerHTML = `
<p data-address-guest class="shop-hint" hidden>登录后即可管理收货地址。<a class="shop-link" href="index.html#login">前往登录</a></p>
<div data-address-member hidden>
<p class="shop-hint" data-address-contact>订单联系邮箱 <strong data-address-email></strong></p>
<div data-address-saved hidden>
<address></address>
<div class="shop-actions">
<button type="button" data-edit-address>编辑地址</button>
<button type="button" data-remove-address>移除地址</button>
</div>
</div>
<form class="address-form" method="post" hidden>
<label>收件人<input name="recipient" autocomplete="shipping name" maxlength="100" required></label>
<label>联系电话<input name="phone" type="tel" autocomplete="shipping tel" maxlength="40" required></label>
<label>国家或地区<input name="country" autocomplete="shipping country-name" maxlength="80" required></label>
<label>省、州或地区（选填）<input name="region" autocomplete="shipping address-level1" maxlength="80"></label>
<label>城市<input name="city" autocomplete="shipping address-level2" maxlength="80" required></label>
<label>邮政编码（选填）<input name="postal" autocomplete="shipping postal-code" maxlength="24"></label>
<label class="address-street">详细地址<input name="street" autocomplete="shipping address-line1" maxlength="200" required></label>
<div class="shop-actions"><button class="dark" type="submit">保存地址</button><button type="button" data-cancel-address hidden>取消</button></div>
</form>
</div>
<p class="shop-status" role="status"></p>`;

const member = editor.querySelector('[data-address-member]');
const guest = editor.querySelector('[data-address-guest]');
const form = editor.querySelector('form');
const saved = editor.querySelector('[data-address-saved]');
const summary = editor.querySelector('address');
const cancel = editor.querySelector('[data-cancel-address]');
const edit = editor.querySelector('[data-edit-address]');
const remove = editor.querySelector('[data-remove-address]');
const status = editor.querySelector('[role="status"]');
const fields = [...form.querySelectorAll('input')];
let session;
let address;
let revision = '';
let request = 0;
let editing = false;
let loading = false;

function report() {
  document.dispatchEvent(new CustomEvent('nijiehon:shipping-address', { detail: {
    id: session?.account?.id, address, revision, ready: !loading, editing
  } }));
}
document.addEventListener('nijiehon:request-shipping-address', report);

function renderForm() {
  const showForm = editing && !loading;
  saved.hidden = showForm || !address || loading;
  form.hidden = !showForm;
  cancel.hidden = !address;
  summary.textContent = address ? [address.recipient, [address.country, address.region, address.city, address.postal].filter(Boolean).join(' '),
    address.street, address.phone].join('\n') : '';
  report();
}

function startEdit(initial = address) {
  fields.forEach(field => { field.value = initial?.[field.name] || ''; });
  editing = true;
  renderForm();
}

async function load() {
  const version = ++request;
  address = null;
  revision = '';
  loading = true;
  editing = false;
  status.textContent = '正在读取收货地址…';
  renderForm();
  try {
    const data = await orderRequest(session, '/shipping');
    if (version !== request) return;
    address = data.address;
    revision = data.revision;
    loading = false;
    status.textContent = '';
    if (!address) {
      let legacy;
      try { legacy = JSON.parse(localStorage.getItem(prefix + session.account.id)); } catch {}
      startEdit(legacy);
      if (legacy) status.textContent = '已带入此浏览器中的地址。保存后可在其他设备使用。';
    } else renderForm();
  } catch (error) {
    if (version !== request) return;
    loading = false;
    status.textContent = error.message;
    renderForm();
  }
}

async function update(payload) {
  const version = request;
  if (!session?.account || loading) return;
  loading = true;
  renderForm();
  try {
    const data = await orderRequest(session, '/shipping', payload);
    if (version !== request) return;
    address = data.address;
    revision = data.revision;
    editing = !address;
    if (!address) form.reset();
    try { localStorage.removeItem(prefix + session.account.id); } catch {}
    status.textContent = address ? '已保存到你的账号。' : '收货地址已移除。';
  } catch (error) {
    if (version === request) status.textContent = error.message;
  } finally {
    if (version === request) {
      loading = false;
      renderForm();
      (address && !editing ? edit : fields[0]).focus();
    }
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const values = Object.fromEntries(fields.map(field => [field.name, field.value.trim()]));
  const missing = fields.find(field => field.required && !values[field.name]);
  if (missing) { status.textContent = '请填写必填项。'; missing.focus(); return; }
  update({ address: values });
});
edit.addEventListener('click', () => { startEdit(); fields[0].focus(); });
cancel.addEventListener('click', () => { editing = false; renderForm(); edit.focus(); });
remove.addEventListener('click', () => update({ remove: true }));

observeOrderSession(next => {
  const previous = session;
  session = next;
  if (previous?.ready === next.ready && previous?.account?.id === next.account?.id) return;
  member.hidden = !next.account;
  guest.hidden = !!next.account || !next.ready;
  if (!next.account) {
    request++;
    loading = !next.ready;
    address = null;
    revision = '';
    editing = false;
    status.textContent = next.ready ? '' : '正在确认登录状态…';
    form.reset();
    renderForm();
    return;
  }
  editor.querySelector('[data-address-email]').textContent = next.account.email;
  load();
});
