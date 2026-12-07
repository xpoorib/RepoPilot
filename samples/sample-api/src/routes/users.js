const { UserService } = require('../services/userService');
const { validateCreateUser } = require('../utils/validation');
const { formatUser } = require('../utils/format');

// TODO: pagination is not implemented yet.
async function userRoutes(app) {
  const service = new UserService();

  app.get('/', async (request) => {
    const users = await service.list();
    return { data: users.map(formatUser) };
  });

  app.post('/', async (request, reply) => {
    const parsed = validateCreateUser(request.body);
    if (!parsed.ok) {
      reply.status(422).send({ error: 'invalid_user', issues: parsed.issues });
      return;
    }
    const user = await service.create(parsed.value);
    reply.status(201).send({ data: formatUser(user) });
  });

  app.get('/:id', async (request, reply) => {
    const user = await service.findById(request.params.id);
    if (!user) {
      reply.status(404).send({ error: 'not_found' });
      return;
    }
    return { data: formatUser(user) };
  });
}

module.exports = { userRoutes };
