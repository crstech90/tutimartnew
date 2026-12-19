// End-to-end API test. Uses (and DELETES) a separate database called <DB_NAME>_test.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
require('dotenv').config({ quiet: true });

process.env.DB_NAME = `${process.env.DB_NAME || 'tutimart'}_test`;
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';
process.env.NODE_ENV = 'test';
process.env.AUTH_LIMIT = '1000';
Object.assign(process.env, { ADMIN_PHONE: '9000000000', ADMIN_PASSWORD: 'Admin@12345' });

const mysql = require('mysql2/promise');
const config = require('../src/config');
const initDb = require('../src/init-db');
let server, base, pool, q;

async function dropDb() {
  const { database, ...s } = config.db;
  const c = await mysql.createConnection(s);
  await c.query(`DROP DATABASE IF EXISTS \`${database}\``);
  await c.end();
}

before(async () => {
  await dropDb();
  await initDb();
  ({ pool, q } = require('../src/db'));
  server = require('../src/app').listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); await pool.end(); await dropDb(); });

async function api(method, path, { token, body, status = 200 } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const data = await r.json();
  assert.equal(r.status, status, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
}
const login = async (phone, password) => (await api('POST', '/auth/login', { body: { phone, password } })).token;
const stock = async (id) => (await q('SELECT stock FROM variants WHERE id=?', [id]))[0].stock;

let admin, seller, seller2, customer, other, variant, variant2, address, productId;
const shop = { role: 'seller', password: 'Passw0rd!', shop_name: 'Pearl Textiles', shop_address: '1 Beach Road', pincode: '628001' };

test('registration, approval and role protection', async () => {
  admin = await login('9000000000', 'Admin@12345');
  const s = await api('POST', '/auth/register', { body: { ...shop, name: 'Selvi', phone: '9111111111' }, status: 201 });
  seller = s.token;
  assert.equal(s.user.status, 'pending');
  await api('GET', '/seller/products', { token: seller, status: 403 });
  await api('POST', `/admin/users/${s.user.id}/status`, { token: admin, body: { status: 'active' } });
  await api('GET', '/seller/products', { token: seller });

  const c = await api('POST', '/auth/register', { body: { role: 'admin', name: 'Kumar', phone: '9222222222', password: 'Passw0rd!' }, status: 201 });
  assert.equal(c.user.role, 'customer', 'nobody can register as admin');
  customer = c.token;
  await api('GET', '/admin/dashboard', { token: customer, status: 403 });
  await api('GET', '/admin/dashboard', { status: 401 });
  await api('POST', '/auth/register', { body: { name: 'Dup', phone: '9222222222', password: 'Passw0rd!' }, status: 409 });
  await api('POST', '/auth/register', { body: { ...shop, name: 'Far', phone: '9333333333', pincode: '600001' }, status: 400 });
  await api('POST', '/auth/login', { body: { phone: '9222222222', password: 'wrong-pass' }, status: 401 });
});

test('products, second seller and image upload', async () => {
  const body = { category_id: 1, name: 'Silk Saree', price: 300, mrp: 500, variants: [{ size: 'Free', color: 'Red', stock: 5 }] };
  productId = (await api('POST', '/seller/products', { token: seller, body, status: 201 })).id;
  await api('POST', '/seller/products', { token: seller, body: { ...body, price: -1 }, status: 400 });
  variant = (await api('GET', `/products/${productId}`)).variants[0].id;

  const s2 = await api('POST', '/auth/register', { body: { ...shop, name: 'Mani', phone: '9444444444' }, status: 201 });
  seller2 = s2.token;
  await api('POST', `/admin/users/${s2.user.id}/status`, { token: admin, body: { status: 'active' } });
  const p2 = (await api('POST', '/seller/products', { token: seller2, body: { ...body, name: 'Shirt', price: 100, mrp: null, variants: [{ size: 'M', stock: 10 }] }, status: 201 })).id;
  variant2 = (await api('GET', `/products/${p2}`)).variants[0].id;
  await api('PUT', `/seller/products/${productId}`, { token: seller2, body, status: 404 });

  const send = (bytes) => {
    const form = new FormData();
    form.append('image', new Blob([bytes]), 'a.png');
    return fetch(`${base}/seller/products/${productId}/image`, { method: 'POST', headers: { Authorization: `Bearer ${seller}` }, body: form });
  };
  assert.equal((await send(Buffer.from('<script>alert(1)</script>'))).status, 400);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpS0wAAAABJRU5ErkJggg==', 'base64');
  const r = await send(png);
  assert.equal(r.status, 200);
  require('fs').unlinkSync(require('path').join(__dirname, '..', (await r.json()).image_url));
});

test('Cash on Delivery order: totals, stock, status steps, earnings, payout', async () => {
  await api('POST', '/addresses', { token: customer, body: { name: 'K', phone: '9222222222', line1: '5 Main St', area: 'Chennai', pincode: '600001' }, status: 400 });
  address = (await api('POST', '/addresses', { token: customer, body: { name: 'Kumar', phone: '9222222222', line1: '5 Main St', area: 'Millerpuram', pincode: '628008' }, status: 201 })).id;
  await api('POST', '/checkout', { token: customer, body: { address_id: address, payment_method: 'COD', items: [{ variant_id: variant, qty: 6 }] }, status: 400 });
  assert.equal(await stock(variant), 5);

  const r = await api('POST', '/checkout', { token: customer, body: { address_id: address, payment_method: 'COD', items: [{ variant_id: variant, qty: 1, price: 1 }] }, status: 201 });
  assert.equal(r.total, 340, '300 + 40 delivery; price sent by phone is ignored');
  assert.equal(await stock(variant), 4);

  const [order] = await api('GET', '/seller/orders', { token: seller });
  await api('POST', `/seller/orders/${order.id}/status`, { token: seller2, body: { status: 'CONFIRMED' }, status: 404 });
  await api('POST', `/seller/orders/${order.id}/status`, { token: seller, body: { status: 'DELIVERED' }, status: 400 });
  for (const status of ['CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED']) await api('POST', `/seller/orders/${order.id}/status`, { token: seller, body: { status } });
  await api('POST', `/orders/${order.id}/cancel`, { token: customer, status: 400 });

  const sum = await api('GET', '/seller/summary', { token: seller });
  assert.equal(sum.earnings, 270);
  await api('POST', '/admin/payouts', { token: admin, body: { seller_id: order.seller_id, amount: 999 }, status: 400 });
  await api('POST', '/admin/payouts', { token: admin, body: { seller_id: order.seller_id, amount: 270 } });
  assert.equal((await api('GET', '/seller/summary', { token: seller })).balance, 0);
});

test('Google Pay order: UPI link, verification, split by seller, refunds', async () => {
  const order = { address_id: address, payment_method: 'GPAY', items: [{ variant_id: variant, qty: 1 }, { variant_id: variant2, qty: 1 }] };
  await api('POST', '/checkout', { token: customer, body: order, status: 400 }); // no UPI ID configured yet
  await api('PUT', '/admin/settings', { token: admin, body: { business_name: 'Tuti Mart', upi_id: 'shop@okaxis', delivery_fee: 40, free_delivery_above: 499, commission_pct: 10 } });
  const c = await api('POST', '/checkout', { token: customer, body: order, status: 201 });
  assert.equal(c.total, 440);
  assert.equal(c.upi.query, `pa=shop@okaxis&pn=Tuti%20Mart&am=440.00&cu=INR&tn=Order%20${c.checkout_id}`);

  const mine = (await api('GET', '/orders', { token: customer })).filter((o) => o.checkout_id === c.checkout_id);
  assert.equal(mine.length, 2, 'one order per seller');
  const a = mine.find((o) => o.items_total === 300);
  const b = mine.find((o) => o.items_total === 100);
  await api('POST', `/seller/orders/${a.id}/status`, { token: seller, body: { status: 'CONFIRMED' }, status: 400 });
  await api('POST', `/checkout/${c.checkout_id}/utr`, { token: customer, body: { utr: '123' }, status: 400 });
  await api('POST', `/checkout/${c.checkout_id}/utr`, { token: customer, body: { utr: '111122223333' } });
  await api('POST', `/admin/payments/${c.checkout_id}/verify`, { token: admin, body: { approve: false } });
  await api('POST', `/checkout/${c.checkout_id}/utr`, { token: customer, body: { utr: '444455556666' } });
  await api('POST', `/admin/payments/${c.checkout_id}/verify`, { token: admin, body: { approve: true } });
  await api('POST', `/seller/orders/${a.id}/status`, { token: seller, body: { status: 'CONFIRMED' } });

  const due = async () => (await api('GET', '/admin/payments', { token: admin })).find((p) => p.id === c.checkout_id).refund_due;
  const before = await stock(variant2);
  await api('POST', `/orders/${b.id}/cancel`, { token: customer });
  assert.equal(await stock(variant2), before + 1);
  assert.equal(await due(), 100);
  await api('POST', `/admin/payments/${c.checkout_id}/refunded`, { token: admin });
  await api('POST', `/orders/${a.id}/cancel`, { token: customer });
  assert.equal(await due(), 340, 'rest of the money including delivery fee');
  await api('POST', `/admin/payments/${c.checkout_id}/refunded`, { token: admin });
  assert.equal(await due(), 0);
});

test('two buyers cannot take the same last item', async () => {
  await q('UPDATE variants SET stock=1 WHERE id=?', [variant]);
  const place = () => fetch(`${base}/checkout`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${customer}` }, body: JSON.stringify({ address_id: address, payment_method: 'COD', items: [{ variant_id: variant, qty: 1 }] }) });
  const results = (await Promise.all([place(), place(), place()])).map((r) => r.status).sort();
  assert.deepEqual(results, [201, 400, 400]);
  assert.equal(await stock(variant), 0);
});

test('blocking, password reset and privacy', async () => {
  other = (await api('POST', '/auth/register', { body: { name: 'Other', phone: '9555555555', password: 'Passw0rd!' }, status: 201 })).token;
  assert.deepEqual(await api('GET', '/orders', { token: other }), []);
  const [o] = await api('GET', '/orders', { token: customer });
  await api('POST', `/orders/${o.id}/cancel`, { token: other, status: 404 });
  const users = await api('GET', '/admin/users?role=customer', { token: admin });
  const id = users.find((x) => x.phone === '9555555555').id;
  await api('POST', `/admin/users/${id}/password`, { token: admin, body: { password: 'NewPassw0rd' } });
  await api('GET', '/orders', { token: other, status: 401 });
  other = await login('9555555555', 'NewPassw0rd');
  await api('POST', `/admin/users/${id}/status`, { token: admin, body: { status: 'blocked' } });
  await api('GET', '/orders', { token: other, status: 403 });
  await api('GET', '/admin/dashboard', { token: admin });
  await api('GET', '/admin/orders', { token: admin });
  await api('GET', '/admin/users?role=seller', { token: admin });
  await api('GET', '/admin/products', { token: admin });
});
