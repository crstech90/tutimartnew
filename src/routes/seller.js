const router = require('express').Router();
const { q, one, tx } = require('../db');
const u = require('../util');
const upload = require('../upload');
const { withItems, changeStatus, ORDER_SELECT } = require('../orders');

router.use(u.auth('seller'));

router.get('/profile', async (req, res) => res.json(await one('SELECT shop_name,shop_address,pincode,gstin,upi_id FROM sellers WHERE user_id=?', [req.user.id])));

router.put('/profile', async (req, res) => {
  const b = req.body;
  await q('UPDATE sellers SET shop_name=?,shop_address=?,gstin=?,upi_id=? WHERE user_id=?',
    [u.str(b.shop_name, 'Shop name', { min: 2, max: 150 }), u.str(b.shop_address, 'Shop address', { min: 5, max: 300 }),
      u.optional(b.gstin, 'GSTIN', 15), b.upi_id ? u.upi(b.upi_id) : null, req.user.id]);
  res.json({ ok: true });
});

router.use(u.approvedSeller);

router.get('/summary', async (req, res) => res.json(await summary(req.user.id)));

async function summary(id) {
  const o = await one(`SELECT COALESCE(SUM(status NOT IN ('DELIVERED','CANCELLED')),0) AS open_orders,
    COALESCE(SUM(status='DELIVERED'),0) AS delivered,
    COALESCE(SUM(IF(status='DELIVERED',items_total,0)),0) AS sales,
    COALESCE(SUM(IF(status='DELIVERED',ROUND(items_total*(100-commission_pct)/100,2),0)),0) AS earnings
    FROM orders WHERE seller_id=?`, [id]);
  const p = await one('SELECT COALESCE(SUM(amount),0) AS paid FROM payouts WHERE seller_id=?', [id]);
  const n = await one('SELECT COUNT(*) AS products FROM products WHERE seller_id=?', [id]);
  return {
    products: n.products, open_orders: Number(o.open_orders), delivered: Number(o.delivered),
    sales: Number(o.sales), earnings: Number(o.earnings), paid: Number(p.paid),
    balance: Math.round((Number(o.earnings) - Number(p.paid)) * 100) / 100,
  };
}

router.get('/products', async (req, res) => {
  const products = await q(`SELECT p.id,p.name,p.description,p.category_id,p.price,p.mrp,p.image_url,p.active,p.admin_blocked,c.name AS category
    FROM products p JOIN categories c ON c.id=p.category_id WHERE p.seller_id=? ORDER BY p.id DESC`, [req.user.id]);
  const variants = products.length ? await q('SELECT id,product_id,size,color,stock FROM variants WHERE product_id IN (?)', [products.map((p) => p.id)]) : [];
  res.json(products.map((p) => ({ ...p, variants: variants.filter((v) => v.product_id === p.id) })));
});

async function readProduct(b) {
  const price = u.money(b.price, 'Price', { min: 1 });
  const mrp = b.mrp ? u.money(b.mrp, 'MRP', { min: price }) : null;
  const category = u.int(b.category_id, 'Category', { min: 1 });
  if (!(await one('SELECT 1 FROM categories WHERE id=? AND active=1', [category]))) u.fail('Choose a category');
  if (!Array.isArray(b.variants) || !b.variants.length || b.variants.length > 40) u.fail('Add at least one size with stock');
  const variants = b.variants.map((v) => ({
    size: u.str(v.size, 'Size', { max: 20 }), color: u.optional(v.color, 'Colour', 30) || '', stock: u.int(v.stock, 'Stock'),
  }));
  if (new Set(variants.map((v) => `${v.size}|${v.color}`.toLowerCase())).size !== variants.length) u.fail('The same size and colour is listed twice');
  return { fields: [category, u.str(b.name, 'Product name', { min: 2, max: 150 }), u.optional(b.description, 'Description', 2000), price, mrp], variants };
}

// Sizes left out of an update are set to zero stock (kept for old order history).
async function saveVariants(run, productId, variants) {
  await run('UPDATE variants SET stock=0 WHERE product_id=?', [productId]);
  for (const v of variants) {
    await run('INSERT INTO variants (product_id,size,color,stock) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE stock=?',
      [productId, v.size, v.color, v.stock, v.stock]);
  }
}

router.post('/products', async (req, res) => {
  const { fields, variants } = await readProduct(req.body);
  const id = await tx(async (run) => {
    const r = await run('INSERT INTO products (category_id,name,description,price,mrp,seller_id) VALUES (?,?,?,?,?,?)', [...fields, req.user.id]);
    await saveVariants(run, r.insertId, variants);
    return r.insertId;
  });
  res.status(201).json({ id });
});

const ownProduct = async (req) => (await one('SELECT id FROM products WHERE id=? AND seller_id=?', [req.params.id, req.user.id])) || u.fail('Product not found', 404);

router.put('/products/:id', async (req, res) => {
  const { id } = await ownProduct(req);
  const { fields, variants } = await readProduct(req.body);
  await tx(async (run) => {
    await run('UPDATE products SET category_id=?,name=?,description=?,price=?,mrp=? WHERE id=?', [...fields, id]);
    await saveVariants(run, id, variants);
  });
  res.json({ ok: true });
});

router.post('/products/:id/active', async (req, res) => {
  const { id } = await ownProduct(req);
  await q('UPDATE products SET active=? WHERE id=?', [req.body.active ? 1 : 0, id]);
  res.json({ ok: true });
});

router.post('/products/:id/image', upload.parse, async (req, res) => {
  const { id } = await ownProduct(req);
  if (!req.file) u.fail('Choose a photo');
  const url = await upload.save(req.file);
  await q('UPDATE products SET image_url=? WHERE id=?', [url, id]);
  res.json({ image_url: url });
});

// Sellers do not see the UPI reference or the customer's full payment total.
router.get('/orders', async (req, res) => {
  const rows = await q(`${ORDER_SELECT} WHERE o.seller_id=? ORDER BY o.id DESC LIMIT 200`, [req.user.id]);
  res.json(await withItems(rows.map(({ utr, refund_due, checkout_total, delivery_fee, ...o }) => o)));
});

router.post('/orders/:id/status', async (req, res) => {
  await changeStatus(req.params.id, String(req.body.status), 'seller', req.user.id);
  res.json({ ok: true });
});

module.exports = router;
module.exports.summary = summary;
