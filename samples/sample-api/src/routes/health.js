const { checkDatabase } = require('../utils/db');

async function healthRoutes(app) {
  app.get('/', async () => ({
    status: 'ok',
    uptime: process.uptime(),
    database: await checkDatabase(),
  }));
}

module.exports = { healthRoutes };
