const orderDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

export function newOrderId() {
  const date = orderDate.format(new Date()).replaceAll('-', '');
  const random = Array.from(crypto.getRandomValues(new Uint8Array(8)),
    byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `NJ-${date}-${random}`;
}

export function orderItemLabel(item) {
  return `${item.name} · ${item.option} · ${item.channel} × ${item.quantity}`;
}
