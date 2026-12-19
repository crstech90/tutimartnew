// Optional demo data for trying the app. Do NOT run on your live server.
const bcrypt = require('bcryptjs');
const config = require('./config');
const initDb = require('./init-db');
const { pool, q, one } = require('./db');

(async () => {
  if (config.production) throw new Error('Demo data is blocked in production');
  await initDb();
  if (await one("SELECT 1 FROM users WHERE phone='9000000001'")) return console.log('Demo data already present');
  const hash = await bcrypt.hash('Demo@12345', 10);
  const add = async (role, name, phone) => (await q('INSERT INTO users (role,name,phone,password_hash) VALUES (?,?,?,?)', [role, name, phone, hash])).insertId;
  const seller = await add('seller', 'Demo Seller', '9000000001');
  await q("INSERT INTO sellers (user_id,shop_name,shop_address,pincode) VALUES (?,'Demo Textiles','12 Sample Street, Tuticorin','628001')", [seller]);
  await add('customer', 'Demo Customer', '9000000002');
  for (const [cat, name, price, mrp, sizes] of [
    ['Sarees', 'Cotton Saree', 450, 699, ['Free']],
    ['Kurtis', 'Printed Kurti', 299, 499, ['M', 'L', 'XL']],
    ['Men Shirts', 'Formal Shirt', 549, 799, ['38', '40', '42']],
    ['Kids Wear', 'Kids Frock', 349, 450, ['2-3Y', '4-5Y']],
  ]) {
    const { id: category } = await one('SELECT id FROM categories WHERE name=?', [cat]);
    const p = await q('INSERT INTO products (seller_id,category_id,name,description,price,mrp) VALUES (?,?,?,?,?,?)', [seller, category, name, `Demo ${name.toLowerCase()}`, price, mrp]);
    for (const size of sizes) await q('INSERT INTO variants (product_id,size,stock) VALUES (?,?,20)', [p.insertId, size]);
  }
  console.log('Demo data added. Seller 9000000001, Customer 9000000002, password Demo@12345');
})().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => pool.end());
