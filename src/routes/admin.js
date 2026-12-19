const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { q, one, tx } = require('../db');
const u = require('../util');
const { settings, withItems, changeStatus, ORDER_SELECT, REFUND_DUE_SQL } = require('../orders');
const { summary } = require('./seller');

router.use(u.auth('admin'));
const ok = (res) => res.json({ ok: true });

router.get('/dashboard', async (req, res) => {
  const n = async (sql) => Number((await one(sql)).n || 0);
  res.json({
    customers: await n("SELECT COUNT(*) n FROM users WHERE role='customer'"),
    sellers: await n("SELECT COUNT(*) n FROM users WHERE role='seller'"),
    sellers_pending: await n("SELECT COUNT(*) n FROM users WHERE role='seller' AND status='pending'"),
    products: await n('SELECT COUNT(*) n FROM products'),
    open_orders: await n("SELECT COUNT(*) n FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED')"),
    delivered_sales: await n("SELECT SUM(items_total) n FROM orders WHERE status='DELIVERED'"),
    commission_earned: await n("SELECT SUM(ROUND(items_total*commission_pct/100,2)) n FROM orders WHERE status='DELIVERED'"),
    payments_to_verify: await n("SELECT COUNT(*) n FROM checkouts WHERE payment_status='SUBMITTED'"),
    refunds_due: await n(`SELECT COUNT(*) n FROM checkouts c WHERE ${REFUND_DUE_SQL} > 0`),
  });
});

router.get('/users', async (req, res) => {
  const role = req.query.role === 'seller' ? 'seller' : 'customer';
  const users = await q(`SELECT u.id,u.name,u.phone,u.status,u.created_at,s.shop_name,s.shop_address,s.pincode,s.gstin,s.upi_id
    FROM users u LEFT JOIN sellers s ON s.user_id=u.id WHERE u.role=? ORDER BY u.status='pending' DESC, u.id DESC LIMIT 500`, [role]);
  if (role === 'seller') for (const s of users) Object.assign(s, await summary(s.id));
  res.json(users);
});

router.post('/users/:id/status', async (req, res) => {
  if (!['active', 'blocked'].includes(req.body.status)) u.fail('Invalid status');
  await q("UPDATE users SET status=? WHERE id=? AND role<>'admin'", [req.body.status, req.params.id]);
  ok(res);
});

// No SMS/OTP service is connected, so admin resets forgotten passwords.
router.post('/users/:id/password', async (req, res) => {
  const hash = await bcrypt.hash(u.password(req.body.password), 10);
  await q("UPDATE users SET password_hash=?, token_version=token_version+1 WHERE id=? AND role<>'admin'", [hash, req.params.id]);
  ok(res);
});

router.post('/payouts', async (req, res) => {
  const id = u.int(req.body.seller_id, 'Seller', { min: 1, max: 2147483647 });
  const amount = u.money(req.body.amount, 'Amount', { min: 1 });
  await tx(async (run) => {
    const [seller] = await run("SELECT id FROM users WHERE id=? AND role='seller' FOR UPDATE", [id]);
    if (!seller) u.fail('Seller not found', 404);
    if (amount > (await summary(id)).balance) u.fail('Amount is more than the balance due to this seller');
    await run('INSERT INTO payouts (seller_id,amount,note) VALUES (?,?,?)', [id, amount, u.optional(req.body.note, 'Note')]);
  });
  ok(res);
});

router.get('/products', async (req, res) => res.json(await q(`SELECT p.id,p.name,p.price,p.image_url,p.active,p.admin_blocked,s.shop_name,c.name AS category,
  (SELECT COALESCE(SUM(stock),0) FROM variants v WHERE v.product_id=p.id) AS stock
  FROM products p JOIN sellers s ON s.user_id=p.seller_id JOIN categories c ON c.id=p.category_id ORDER BY p.id DESC LIMIT 500`)));

router.post('/products/:id/block', async (req, res) => {
  await q('UPDATE products SET admin_blocked=? WHERE id=?', [req.body.blocked ? 1 : 0, req.params.id]);
  ok(res);
});

router.get('/orders', async (req, res) => res.json(await withItems(await q(`${ORDER_SELECT} ORDER BY o.id DESC LIMIT 300`))));

router.post('/orders/:id/status', async (req, res) => {
  await changeStatus(req.params.id, String(req.body.status), 'admin', req.user.id);
  ok(res);
});

router.get('/payments', async (req, res) => res.json(await q(`SELECT c.id,c.total,c.utr,c.payment_status,c.refunded,c.created_at,u.name,u.phone,
  ${REFUND_DUE_SQL} AS refund_due FROM checkouts c JOIN users u ON u.id=c.customer_id
  WHERE c.payment_method='GPAY' ORDER BY c.payment_status='SUBMITTED' DESC, c.id DESC LIMIT 300`)));

router.post('/payments/:id/verify', async (req, res) => {
  const status = req.body.approve ? 'VERIFIED' : 'REJECTED';
  const r = await q("UPDATE checkouts SET payment_status=?, utr=IF(?='REJECTED',NULL,utr) WHERE id=? AND payment_status='SUBMITTED'", [status, status, req.params.id]);
  if (!r.affectedRows) u.fail('This payment is not waiting for verification');
  // Rejected and every order already cancelled: nothing left to pay.
  await q(`UPDATE checkouts SET payment_status='CANCELLED' WHERE id=? AND payment_status='REJECTED'
    AND NOT EXISTS (SELECT 1 FROM orders WHERE checkout_id=checkouts.id AND status<>'CANCELLED')`, [req.params.id]);
  ok(res);
});

// Record that you sent the money back from your UPI app.
router.post('/payments/:id/refunded', async (req, res) => {
  await tx(async (run) => {
    await run('SELECT id FROM checkouts WHERE id=? FOR UPDATE', [req.params.id]);
    const [c] = await run(`SELECT ${REFUND_DUE_SQL} AS due FROM checkouts c WHERE c.id=?`, [req.params.id]);
    if (!c || !(c.due > 0)) u.fail('No refund is due');
    await run('UPDATE checkouts SET refunded=refunded+? WHERE id=?', [c.due, req.params.id]);
  });
  ok(res);
});

router.get('/categories', async (req, res) => res.json(await q('SELECT id,name,active FROM categories ORDER BY id')));
router.post('/categories', async (req, res) => {
  await q('INSERT INTO categories (name) VALUES (?) ON DUPLICATE KEY UPDATE active=1', [u.str(req.body.name, 'Category name', { min: 2, max: 80 })]);
  ok(res);
});
router.post('/categories/:id/active', async (req, res) => {
  await q('UPDATE categories SET active=? WHERE id=?', [req.body.active ? 1 : 0, req.params.id]);
  ok(res);
});

router.get('/pincodes', async (req, res) => res.json(await q('SELECT pincode,area,active FROM pincodes ORDER BY pincode')));
router.post('/pincodes', async (req, res) => {
  const area = u.str(req.body.area, 'Area', { min: 2, max: 100 });
  await q('INSERT INTO pincodes (pincode,area) VALUES (?,?) ON DUPLICATE KEY UPDATE area=?, active=1', [u.pincode(req.body.pincode), area, area]);
  ok(res);
});
router.post('/pincodes/:pin/active', async (req, res) => {
  await q('UPDATE pincodes SET active=? WHERE pincode=?', [req.body.active ? 1 : 0, req.params.pin]);
  ok(res);
});

router.get('/settings', async (req, res) => res.json(await settings()));
router.put('/settings', async (req, res) => {
  const b = req.body;
  const values = {
    business_name: u.str(b.business_name, 'Business name', { min: 2, max: 50 }),
    upi_id: b.upi_id ? u.upi(b.upi_id) : '',
    support_phone: b.support_phone ? u.phone(b.support_phone) : '',
    delivery_fee: String(u.money(b.delivery_fee, 'Delivery fee', { max: 1000 })),
    free_delivery_above: String(u.money(b.free_delivery_above, 'Free delivery above')),
    commission_pct: String(u.money(b.commission_pct, 'Commission %', { max: 90 })),
  };
  for (const [k, v] of Object.entries(values)) await q('UPDATE settings SET v=? WHERE k=?', [v, k]);
  ok(res);
});

module.exports = router;
