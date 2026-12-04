export const orderStatusLabels = {
  awaiting_payment: '待付款',
  expired: '付款已超时',
  pending_review: '等待核对到账',
  paid: '待交付',
  fulfilled: '已交付',
  cancelled: '已取消'
};

export function observeOrderSession(listener) {
  document.addEventListener('nijiehon:order-session', ({ detail }) => listener(detail));
  document.dispatchEvent(new Event('nijiehon:request-order-session'));
}

export async function orderRequest(session, route, payload) {
  const token = await session?.accessToken();
  if (!token) throw new Error('请登录后继续。');
  const url = new URL('api/orders' + route, document.baseURI);
  let result;
  try {
    result = await fetch(url, {
      headers: { Authorization: 'Bearer ' + token, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload ? { method: 'POST', body: JSON.stringify(payload) } : {})
    });
  } catch {
    throw new Error('暂时无法连接订单服务，请稍后重试。');
  }
  const data = await result.json().catch(() => ({ error: '订单服务暂不可用，请稍后重试。' }));
  if (!result.ok || data.error) throw new Error(data.error || '订单服务暂不可用。');
  return data;
}
