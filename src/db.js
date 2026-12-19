const mysql = require('mysql2/promise');
const config = require('./config');

const pool = mysql.createPool({ ...config.db, connectionLimit: 10, decimalNumbers: true, charset: 'utf8mb4' });

const q = async (sql, params = []) => (await pool.query(sql, params))[0];
const one = async (sql, params = []) => (await q(sql, params))[0];

// Run several statements as one all-or-nothing transaction.
async function tx(fn) {
  const c = await pool.getConnection();
  const run = async (sql, params = []) => (await c.query(sql, params))[0];
  try {
    await c.beginTransaction();
    const result = await fn(run);
    await c.commit();
    return result;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

module.exports = { pool, q, one, tx };
