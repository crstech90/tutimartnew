// Creates the database, tables, default data and the first admin. Safe to run again.
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const config = require('./config');

async function initDb() {
  const { database, ...server } = config.db;
  const conn = await mysql.createConnection({ ...server, multipleStatements: true });
  try {
    if (!/^\w+$/.test(database)) throw new Error('DB_NAME may contain only letters, numbers and _');
    const [found] = await conn.query('SHOW DATABASES LIKE ?', [database]);
    if (!found.length) await conn.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4`);
    await conn.query(`USE \`${database}\``);
    // Default categories/pincodes are inserted only on the very first run, so admin deletions stay deleted.
    const [tables] = await conn.query("SHOW TABLES LIKE 'settings'");
    let sql = fs.readFileSync(path.join(__dirname, '../sql/schema.sql'), 'utf8');
    if (tables.length) sql = sql.slice(0, sql.indexOf('INSERT IGNORE'));
    await conn.query(sql);

    const [admins] = await conn.query("SELECT id FROM users WHERE role='admin' LIMIT 1");
    if (!admins.length) {
      const { name, phone, password } = config.admin;
      if (!/^[6-9]\d{9}$/.test(phone || '') || (password || '').length < 8) {
        throw new Error('Set ADMIN_PHONE (10 digits) and ADMIN_PASSWORD (8+ characters) in .env');
      }
      if (config.production && password === 'Admin@12345') throw new Error('Change ADMIN_PASSWORD before running in production');
      await conn.query("INSERT INTO users (role,name,phone,password_hash) VALUES ('admin',?,?,?)",
        [name, phone, await bcrypt.hash(password, 10)]);
      console.log(`Admin account created. Login phone: ${phone}`);
    }
  } finally {
    await conn.end();
  }
}

module.exports = initDb;
if (require.main === module) initDb().then(() => console.log('Database ready'), (e) => { console.error(e.message); process.exit(1); });
