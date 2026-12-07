const { z } = require('zod');

const createUserSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2),
  password: z.string().min(8),
});

const orderItemSchema = z.object({
  sku: z.string(),
  quantity: z.number().int().positive(),
  price: z.number().nonnegative(),
});

const orderSchema = z.object({
  userId: z.string(),
  items: z.array(orderItemSchema).min(1),
});

function validateCreateUser(body) {
  const result = createUserSchema.safeParse(body);
  if (result.success) return { ok: true, value: result.data };
  return { ok: false, issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
}

function validateOrder(body) {
  const result = orderSchema.safeParse(body);
  if (result.success) return { ok: true, value: result.data };
  return { ok: false, issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
}

module.exports = { validateCreateUser, validateOrder };
