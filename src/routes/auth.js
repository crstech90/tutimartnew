const router = require('express').Router();
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const { q, one, tx } = require('../db');
const u = require('../util');

// On cPanel (Passenger) every request appears to come from 127.0.0.1; the visitor's real address is in a Passenger header.
const limitKey = (req) => {
  const viaPassenger = typeof PhusionPassenger !== 'undefined' && req.headers['!~passenger-client-address'];
  return ipKeyGenerator(viaPassenger || req.ip || 'unknown');
};
const limiter = rateLimit({ keyGenerator: limitKey, validate: { ip: false, keyGeneratorIpFallback: false }, windowMs: 15 * 60 * 1000, limit: Number(process.env.AUTH_LIMIT || 30), message: { error: 'Too many attempts. Try again in 15 minutes.' } });

const publicUser = (x) => ({ id: x.id, role: x.role, name: x.name, phone: x.phone, status: x.status });

router.post('/register', limiter, async (req, res) => {
  const b = req.body;
  const role = b.role === 'seller' ? 'seller' : 'customer'; // admin can never be self-registered
  const name = u.str(b.name, 'Name', { min: 2, max: 100 });
  const mobile = u.phone(b.phone);
  const hash = await bcrypt.hash(u.password(b.password), 10);
  let shop;
  if (role === 'seller') {
    shop = [u.str(b.shop_name, 'Shop name', { min: 2, max: 150 }), u.str(b.shop_address, 'Shop address', { min: 5, max: 300 }),
      u.pincode(b.pincode), u.optional(b.gstin, 'GSTIN', 15), b.upi_id ? u.upi(b.upi_id) : null];
    if (!(await one('SELECT 1 FROM pincodes WHERE pincode=? AND active=1', [shop[2]]))) u.fail('Sellers are accepted only from our Tuticorin service area for now');
  }
  const id = await tx(async (run) => {
    const result = await run('INSERT INTO users (role,name,phone,password_hash,status) VALUES (?,?,?,?,?)',
      [role, name, mobile, hash, role === 'seller' ? 'pending' : 'active']);
    if (shop) await run('INSERT INTO sellers (user_id,shop_name,shop_address,pincode,gstin,upi_id) VALUES (?,?,?,?,?,?)', [result.insertId, ...shop]);
    return result.insertId;
  }).catch((e) => (e.code === 'ER_DUP_ENTRY' ? u.fail('This mobile number is already registered', 409) : Promise.reject(e)));
  const user = await one('SELECT * FROM users WHERE id=?', [id]);
  res.status(201).json({ token: u.sign(user), user: publicUser(user) });
});

router.post('/login', limiter, async (req, res) => {
  const user = await one('SELECT * FROM users WHERE phone=?', [String(req.body.phone || '')]);
  if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.password_hash))) u.fail('Wrong mobile number or password', 401);
  if (user.status === 'blocked') u.fail('Your account is blocked. Contact support.', 403);
  res.json({ token: u.sign(user), user: publicUser(user) });
});

router.get('/me', u.auth(), async (req, res) => res.json({ user: publicUser(req.user) }));

// Changing the password signs out all other devices.
router.post('/password', u.auth(), limiter, async (req, res) => {
  const row = await one('SELECT password_hash FROM users WHERE id=?', [req.user.id]);
  if (!(await bcrypt.compare(String(req.body.current || ''), row.password_hash))) u.fail('Current password is wrong');
  await q('UPDATE users SET password_hash=?, token_version=token_version+1 WHERE id=?', [await bcrypt.hash(u.password(req.body.next), 10), req.user.id]);
  const user = await one('SELECT * FROM users WHERE id=?', [req.user.id]);
  res.json({ token: u.sign(user) });
});

module.exports = router;
