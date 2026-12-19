const jwt = require('jsonwebtoken');
const config = require('./config');
const { one } = require('./db');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (message, status = 400) => { throw new HttpError(status, message); };

// Input checks
const str = (v, label, { min = 1, max = 200 } = {}) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length < min || s.length > max) fail(`${label} must be ${min}-${max} characters`);
  return s;
};
const optional = (v, label, max = 200) => (v === undefined || v === null || String(v).trim() === '' ? null : str(String(v), label, { max }));
const phone = (v) => (/^[6-9]\d{9}$/.test(String(v || '')) ? String(v) : fail('Enter a valid 10 digit mobile number'));
const pincode = (v) => (/^\d{6}$/.test(String(v || '')) ? String(v) : fail('Enter a 6 digit pincode'));
const password = (v) => (typeof v === 'string' && v.length >= 8 && v.length <= 72 ? v : fail('Password must be 8-72 characters'));
const upi = (v) => (/^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(String(v || '')) ? String(v) : fail('Enter a valid UPI ID, like name@okaxis'));
const int = (v, label, { min = 0, max = 100000 } = {}) => {
  const n = Number(v);
  if (v === '' || v === null || !Number.isInteger(n) || n < min || n > max) fail(`${label} must be a whole number from ${min} to ${max}`);
  return n;
};
const money = (v, label, { min = 0, max = 1000000 } = {}) => {
  const n = Number(v);
  if (v === '' || v === null || !Number.isFinite(n) || n < min || n > max) fail(`${label} must be an amount from ${min} to ${max}`);
  return Math.round(n * 100) / 100;
};

const sign = (user) => jwt.sign({ id: user.id, v: user.token_version }, config.jwtSecret, { expiresIn: '30d' });

// Requires a login with one of the given roles. Re-reads the user so blocking works immediately.
const auth = (...roles) => async (req, res, next) => {
  let payload;
  try {
    payload = jwt.verify((req.headers.authorization || '').replace(/^Bearer /, ''), config.jwtSecret);
  } catch {
    fail('Please log in again', 401);
  }
  const user = await one('SELECT id,role,name,phone,status,token_version FROM users WHERE id=?', [payload.id]);
  if (!user || user.token_version !== payload.v) fail('Please log in again', 401);
  if (user.status === 'blocked') fail('Your account is blocked. Contact support.', 403);
  if (roles.length && !roles.includes(user.role)) fail('Not allowed', 403);
  req.user = user;
  next();
};

const approvedSeller = (req, res, next) => (req.user.status === 'active' ? next() : fail('Your seller account is waiting for admin approval', 403));

module.exports = { HttpError, fail, str, optional, phone, pincode, password, upi, int, money, sign, auth, approvedSeller };
