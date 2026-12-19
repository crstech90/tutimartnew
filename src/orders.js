// Order rules shared by customer, seller and admin routes.
const { q, tx } = require('./db');
const { fail } = require('./util');

const FLOW = ['PLACED', 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED'];

async function settings(run = q) {
  return Object.fromEntries((await run('SELECT k,v FROM settings')).map((r) => [r.k, r.v]));
}

// Attach items (and refund due) to a list of order rows.
async function withItems(orders) {
  if (!orders.length) return orders;
  const items = await q('SELECT order_id,product_name,size,color,price,qty FROM order_items WHERE order_id IN (?)', [orders.map((o) => o.id)]);
  return orders.map((o) => ({ ...o, items: items.filter((i) => i.order_id === o.id) }));
}

// Money to give back to a customer who paid by UPI and then had orders cancelled.
const REFUND_DUE_SQL = `CASE WHEN c.payment_status='VERIFIED' THEN GREATEST(0,
  (SELECT CASE WHEN SUM(x.status<>'CANCELLED')=0 THEN c.total
          ELSE SUM(CASE WHEN x.status='CANCELLED' THEN x.items_total ELSE 0 END) END
   FROM orders x WHERE x.checkout_id=c.id) - c.refunded) ELSE 0 END`;

const ORDER_SELECT = `SELECT o.id,o.checkout_id,o.status,o.items_total,o.commission_pct,o.created_at,o.delivered_at,
  c.payment_method,c.payment_status,c.total AS checkout_total,c.delivery_fee,c.utr,
  c.ship_name,c.ship_phone,c.ship_address,c.ship_pincode,s.shop_name,o.seller_id,
  ${REFUND_DUE_SQL} AS refund_due
  FROM orders o JOIN checkouts c ON c.id=o.checkout_id JOIN sellers s ON s.user_id=o.seller_id`;

// Move an order forward one step, or cancel it. `by` is customer | seller | admin.
async function changeStatus(orderId, to, by, userId) {
  return tx(async (run) => {
    const [ref] = await run('SELECT checkout_id FROM orders WHERE id=?', [orderId]);
    if (!ref) fail('Order not found', 404);
    // Lock the checkout first so payment checks and cancellations cannot overlap.
    const [checkout] = await run('SELECT * FROM checkouts WHERE id=? FOR UPDATE', [ref.checkout_id]);
    const [order] = await run('SELECT * FROM orders WHERE id=? FOR UPDATE', [orderId]);
    if (by === 'seller' && order.seller_id !== userId) fail('Order not found', 404);
    if (by === 'customer' && checkout.customer_id !== userId) fail('Order not found', 404);
    if (['DELIVERED', 'CANCELLED'].includes(order.status)) fail(`Order is already ${order.status.toLowerCase()}`);

    if (to === 'CANCELLED') {
      const allowed = { customer: ['PLACED', 'CONFIRMED'], seller: ['PLACED', 'CONFIRMED', 'PACKED'], admin: FLOW }[by];
      if (!allowed.includes(order.status)) fail('This order can no longer be cancelled');
      const items = await run('SELECT variant_id,qty FROM order_items WHERE order_id=?', [orderId]);
      for (const i of items) await run('UPDATE variants SET stock=stock+? WHERE id=?', [i.qty, i.variant_id]);
    } else {
      if (by === 'customer') fail('Not allowed', 403);
      if (FLOW.indexOf(to) !== FLOW.indexOf(order.status) + 1) fail(`Next step after ${order.status} is ${FLOW[FLOW.indexOf(order.status) + 1]}`);
      if (checkout.payment_method === 'GPAY' && checkout.payment_status !== 'VERIFIED') fail('Wait until admin verifies the Google Pay payment');
    }
    await run("UPDATE orders SET status=?, delivered_at=IF(?='DELIVERED',NOW(),delivered_at) WHERE id=?", [to, to, orderId]);

    // An unpaid checkout with every order cancelled needs no payment any more.
    const [left] = await run("SELECT COUNT(*) AS n FROM orders WHERE checkout_id=? AND status<>'CANCELLED'", [checkout.id]);
    if (!left.n && ['AWAITING', 'REJECTED'].includes(checkout.payment_status)) {
      await run("UPDATE checkouts SET payment_status='CANCELLED' WHERE id=?", [checkout.id]);
    }
  });
}

module.exports = { FLOW, settings, withItems, changeStatus, ORDER_SELECT, REFUND_DUE_SQL };
