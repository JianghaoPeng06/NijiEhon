import { observeOrderSession, orderRequest, orderStatusLabels } from './order-client.js';
import { money } from './shop.js';

const page = document.querySelector('#account-orders');
const list = page.querySelector('[data-account-order-list]');
const status = page.querySelector('[data-account-order-status]');
const login = page.querySelector('[data-order-login]');
const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium' });
let session;
let request = 0;

function orderItem(order) {
  const row = document.createElement('li');
  const body = document.createElement('div');
  const title = document.createElement('strong');
  const details = document.createElement('p');
  const goods = document.createElement('p');
  const link = document.createElement('a');
  title.textContent = order.orderId;
  details.className = 'shop-hint';
  details.textContent = [date.format(new Date(order.createdAt)), money(order.cents), orderStatusLabels[order.status]].join(' · ');
  goods.textContent = order.items.map(item => `${item.name} × ${item.quantity}`).join('、');
  link.href = 'cart?' + new URLSearchParams({ order: order.orderId }) + '#checkout-title';
  link.className = 'pill';
  link.textContent = order.status === 'awaiting_payment' || (order.status === 'paid' && order.cents === 0)
    ? '管理订单' : order.status === 'expired' ? '查看订单或补交凭证' : '查看订单';
  body.append(title, details, goods);
  row.append(body, link);
  return row;
}

observeOrderSession(async next => {
  const previous = session;
  session = next;
  if (previous?.ready === next.ready && previous?.account?.id === next.account?.id) return;
  const version = ++request;
  list.replaceChildren();
  login.hidden = !next.ready || !!next.account;
  if (!next.account) {
    status.textContent = next.ready ? '登录后可查看付款和交付进度。' : '正在确认登录状态…';
    return;
  }
  status.textContent = '正在读取订单…';
  try {
    const { orders } = await orderRequest(next, '/mine');
    if (request !== version) return;
    list.replaceChildren(...orders.map(orderItem));
    status.textContent = orders.length ? '' : '你还没有订单。';
  } catch (error) {
    if (request === version) status.textContent = error.message;
  }
});
