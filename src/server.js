const config = require('./config');
const initDb = require('./init-db');

initDb()
  .then(() => require('./app').listen(config.port, () => {
    console.log(`API    : http://localhost:${config.port}/api`);
    console.log(`Admin  : http://localhost:${config.port}/admin/`);
    console.log(`Seller : http://localhost:${config.port}/seller/`);
	console.log(`Network: http://192.168.1.35:${config.port}`);
  }))
  .catch((e) => { console.error('Could not start:', e.message || e.code); process.exit(1); });
