// Always read backend/.env, whatever folder the hosting starts the app from.
require('dotenv').config({ path: require('path').join(__dirname, '../.env'), quiet: true });
const env = process.env;

if (!env.JWT_SECRET || env.JWT_SECRET.length < 16) throw new Error('Set JWT_SECRET in backend/.env (at least 16 characters)');
if (env.NODE_ENV === 'production' && env.JWT_SECRET.startsWith('change-this')) throw new Error('Change JWT_SECRET before running in production');

module.exports = {
  port: Number(env.PORT || 4000),
  production: env.NODE_ENV === 'production',
  jwtSecret: env.JWT_SECRET,
  db: {
    host: env.DB_HOST || '127.0.0.1',
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER || 'root',
    password: env.DB_PASSWORD || '',
    database: env.DB_NAME || 'tutimart',
    // MySQL 8 password login without TLS. Safe only when the database is on the same server.
    allowPublicKeyRetrieval: env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL
      ? env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true'
      : ['127.0.0.1', 'localhost'].includes(env.DB_HOST || '127.0.0.1'),
  },
  admin: { name: env.ADMIN_NAME || 'Admin', phone: env.ADMIN_PHONE, password: env.ADMIN_PASSWORD },
};
