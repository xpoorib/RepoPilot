// sample-api entry point: wires plugins, routes and error handling.
const fastify = require('fastify');
const { userRoutes } = require('./routes/users');
const { orderRoutes } = require('./routes/orders');
const { healthRoutes } = require('./routes/health');

// TODO: add request tracing middleware before the routes are registered.
function buildServer(options = {}) {
  const app = fastify({ logger: options.logger ?? false });

  app.register(userRoutes, { prefix: '/users' });
  app.register(orderRoutes, { prefix: '/orders' });
  app.register(healthRoutes, { prefix: '/health' });

  app.setErrorHandler((error, request, reply) => {
    if (error.validation) {
      reply.status(400).send({ error: 'validation_failed', details: error.validation });
      return;
    }
    request.log.error(error);
    reply.status(500).send({ error: 'internal_error' });
  });

  return app;
}

module.exports = { buildServer };
