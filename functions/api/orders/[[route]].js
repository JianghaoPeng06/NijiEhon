import { catalog } from '../../../catalog.js';
import { checkoutFees } from '../../../checkout-fees.js';
import { ordersApi } from '../../../orders/api.js';
import { verifiedOrderUser } from '../../../orders/session.js';

export function onRequest({ request, env }) {
  return ordersApi(request, {
    db: env.ORDERS_DB,
    getCatalog: () => catalog,
    getFees: () => checkoutFees,
    adminToken: env.ORDER_ADMIN_TOKEN, getUser: verifiedOrderUser
  });
}
