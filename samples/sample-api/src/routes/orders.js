const { OrderService } = require('../services/orderService');
const { validateOrder } = require('../utils/validation');
const { formatOrder } = require('../utils/format');
const { parsePagination } = require('../utils/pagination');

async function orderRoutes(app) {
  const service = new OrderService();

  app.get('/', async (request) => {
    const { limit, offset } = parsePagination(request.query);
    const orders = await service.list({ limit, offset });
    return { data: orders.map(formatOrder) };
  });

  app.post('/', async (request, reply) => {
    const parsed = validateOrder(request.body);
    if (!parsed.ok) {
      reply.status(422).send({ error: 'invalid_order', issues: parsed.issues });
      return;
    }
    const order = await service.create(parsed.value);
    reply.status(201).send({ data: formatOrder(order) });
  });
}

module.exports = { orderRoutes };
