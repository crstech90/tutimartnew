// Public catalogue + customer section
const router = require('express').Router();
const { q, one, tx } = require('../db');
const u = require('../util');
const { settings, withItems, changeStatus, ORDER_SELECT } = require('../orders');

const VISIBLE = "p.active=1 AND p.admin_blocked=0 AND s_u.status='active' AND c.active=1";
const PRODUCT_FROM = `FROM products p JOIN users s_u ON s_u.id=p.seller_id JOIN sellers s ON s.user_id=p.seller_id
  JOIN categories c ON c.id=p.category_id`;

router.get('/config', async (req, res) => {
  const s = await settings();
  res.json({
    business_name: s.business_name, support_phone: s.support_phone,
    delivery_fee: Number(s.delivery_fee), free_delivery_above: Number(s.free_delivery_above),
    gpay_enabled: Boolean(s.upi_id),
    pincodes: await q('SELECT pincode,area FROM pincodes WHERE active=1 ORDER BY pincode'),
  });
});

router.get('/categories', async (req, res) => res.json(await q('SELECT id,name FROM categories WHERE active=1 ORDER BY id')));

router.get('/products', async (req, res) => {
  const where = [VISIBLE];
  const params = [];
  if (req.query.category) { where.push('p.category_id=?'); params.push(u.int(req.query.category, 'Category')); }
  if (req.query.search) { where.push('p.name LIKE ?'); params.push(`%${String(req.query.search).slice(0, 50).replace(/[\\%_]/g, '\\$&')}%`); }
  const page = u.int(req.query.page || 1, 'Page', { min: 1 });
  res.json(await q(`SELECT p.id,p.name,p.price,p.mrp,p.image_url,s.shop_name ${PRODUCT_FROM}
    WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT 20 OFFSET ?`, [...params, (page - 1) * 20]));
});

router.get('/products/:id', async (req, res) => {
  const product = await one(`SELECT p.id,p.name,p.description,p.price,p.mrp,p.image_url,s.shop_name,c.name AS category ${PRODUCT_FROM}
    WHERE p.id=? AND ${VISIBLE}`, [req.params.id]);
  if (!product) u.fail('Product not available', 404);
  product.variants = await q('SELECT id,size,color,stock FROM variants WHERE product_id=? ORDER BY id', [product.id]);
  res.json(product);
});

const customer = u.auth('customer');

router.get('/addresses', customer, async (req, res) => res.json(await q('SELECT id,name,phone,line1,area,pincode FROM addresses WHERE user_id=? ORDER BY id DESC', [req.user.id])));

router.post('/addresses', customer, async (req, res) => {
  const b = req.body;
  const pin = u.pincode(b.pincode);
  if (!(await one('SELECT 1 FROM pincodes WHERE pincode=? AND active=1', [pin]))) u.fail('Sorry, we deliver only in Tuticorin areas for now');
  const r = await q('INSERT INTO addresses (user_id,name,phone,line1,area,pincode) VALUES (?,?,?,?,?,?)',
    [req.user.id, u.str(b.name, 'Name', { max: 100 }), u.phone(b.phone), u.str(b.line1, 'Door no / street', { min: 3 }), u.str(b.area, 'Area', { max: 100 }), pin]);
  res.status(201).json({ id: r.insertId });
});

router.delete('/addresses/:id', customer, async (req, res) => {
  await q('DELETE FROM addresses WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
  res.json({ ok: true });
});

// Place an order. Prices and stock always come from the database, never from the phone.
router.post('/checkout', customer, async (req, res) => {
  const { items, address_id, payment_method } = req.body;
  if (!['COD', 'GPAY'].includes(payment_method)) u.fail('Choose Cash on Delivery or Google Pay');
  if (!Array.isArray(items) || !items.length || items.length > 50) u.fail('Your cart is empty');
  const wanted = new Map();
  for (const i of items) {
    const id = u.int(i.variant_id, 'Item', { min: 1, max: 2147483647 });
    wanted.set(id, (wanted.get(id) || 0) + u.int(i.qty, 'Quantity', { min: 1, max: 10 }));
  }

  const checkoutId = await tx(async (run) => {
    const s = await settings(run);
    if (payment_method === 'GPAY' && !s.upi_id) u.fail('Google Pay is not available right now. Choose Cash on Delivery.');
    const [address] = await run('SELECT a.* FROM addresses a JOIN pincodes p ON p.pincode=a.pincode AND p.active=1 WHERE a.id=? AND a.user_id=?', [address_id, req.user.id]);
    if (!address) u.fail('Choose a delivery address in our service area');

    const lines = [];
    for (const id of [...wanted.keys()].sort((a, b) => a - b)) { // fixed lock order avoids deadlocks
      const qty = wanted.get(id);
      const [v] = await run(`SELECT v.id,v.size,v.color,v.stock,p.name,p.price,p.seller_id ${PRODUCT_FROM}
        JOIN variants v ON v.product_id=p.id WHERE v.id=? AND ${VISIBLE} FOR UPDATE`, [id]);
      if (!v) u.fail('An item in your cart is no longer available');
      if (v.stock < qty) u.fail(`Only ${v.stock} left of ${v.name} (${v.size})`);
      await run('UPDATE variants SET stock=stock-? WHERE id=?', [qty, id]);
      lines.push({ ...v, qty });
    }
    const paise = (list) => list.reduce((sum, l) => sum + Math.round(l.price * 100) * l.qty, 0);
    const itemsTotal = paise(lines) / 100;
    const fee = itemsTotal >= Number(s.free_delivery_above) ? 0 : Number(s.delivery_fee);
    const c = await run(`INSERT INTO checkouts (customer_id,payment_method,payment_status,items_total,delivery_fee,total,ship_name,ship_phone,ship_address,ship_pincode)
      VALUES (?,?,?,?,?,?,?,?,?,?)`, [req.user.id, payment_method, payment_method === 'COD' ? 'COD' : 'AWAITING', itemsTotal, fee,
      Math.round((itemsTotal + fee) * 100) / 100, address.name, address.phone, `${address.line1}, ${address.area}`, address.pincode]);

    for (const sellerId of new Set(lines.map((l) => l.seller_id))) {
      const mine = lines.filter((l) => l.seller_id === sellerId);
      const o = await run('INSERT INTO orders (checkout_id,seller_id,items_total,commission_pct) VALUES (?,?,?,?)',
        [c.insertId, sellerId, paise(mine) / 100, Number(s.commission_pct)]);
      for (const l of mine) {
        await run('INSERT INTO order_items (order_id,variant_id,product_name,size,color,price,qty) VALUES (?,?,?,?,?,?,?)',
          [o.insertId, l.id, l.name, l.size, l.color, l.price, l.qty]);
      }
    }
    return c.insertId;
  });
  res.status(201).json(await paymentInfo(checkoutId, req.user.id));
});

async function paymentInfo(checkoutId, customerId) {
  const c = await one('SELECT id AS checkout_id,total,payment_method,payment_status FROM checkouts WHERE id=? AND customer_id=?', [checkoutId, customerId]);
  if (!c) u.fail('Order not found', 404);
  if (c.payment_method === 'GPAY' && ['AWAITING', 'REJECTED'].includes(c.payment_status)) {
    const s = await settings();
    const params = new URLSearchParams({ pa: s.upi_id, pn: s.business_name, am: c.total.toFixed(2), cu: 'INR', tn: `Order ${c.checkout_id}` })
      .toString().replace(/\+/g, '%20').replace(/%40/g, '@');
    c.upi = { id: s.upi_id, name: s.business_name, query: params };
  }
  return c;
}

router.get('/checkout/:id/payment', customer, async (req, res) => res.json(await paymentInfo(req.params.id, req.user.id)));

// Customer sends the 12 digit UPI reference after paying. Admin checks it against the bank.
router.post('/checkout/:id/utr', customer, async (req, res) => {
  const utr = String(req.body.utr || '').trim();
  if (!/^\d{12}$/.test(utr)) u.fail('Enter the 12 digit UPI transaction ID (UTR) shown in Google Pay');
  const r = await q("UPDATE checkouts SET utr=?, payment_status='SUBMITTED' WHERE id=? AND customer_id=? AND payment_status IN ('AWAITING','REJECTED')",
    [utr, req.params.id, req.user.id]).catch((e) => (e.code === 'ER_DUP_ENTRY' ? u.fail('This transaction ID was already used', 409) : Promise.reject(e)));
  if (!r.affectedRows) u.fail('Payment cannot be submitted for this order');
  res.json({ ok: true });
});

router.get('/orders', customer, async (req, res) => {
  res.json(await withItems(await q(`${ORDER_SELECT} WHERE c.customer_id=? ORDER BY o.id DESC LIMIT 100`, [req.user.id])));
});

router.post('/orders/:id/cancel', customer, async (req, res) => {
  await changeStatus(req.params.id, 'CANCELLED', 'customer', req.user.id);
  res.json({ ok: true });
});

module.exports = router;
