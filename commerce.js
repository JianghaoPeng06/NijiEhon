export function recordCommerceEvent(event) {
  fetch(new URL('api/orders/events', document.baseURI), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event }),
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
    keepalive: true
  }).catch(() => {});
}
