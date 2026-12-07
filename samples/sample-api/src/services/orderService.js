const { orderStore } = require('../models/orderStore');
const { UserService } = require('./userService');
const { calculateTotals } = require('../utils/money');

class OrderService {
  async list({ limit = 50, offset = 0 } = {}) {
    return orderStore.page(limit, offset);
  }

  async listByUser(userId) {
    return orderStore.where((order) => order.userId === userId);
  }

  async create(input) {
    const order = {
      id: orderStore.nextId(),
      userId: input.userId,
      items: input.items,
      totals: calculateTotals(input.items),
    };
    orderStore.save(order);
    return order;
  }

  async ownerOf(orderId) {
    const order = orderStore.find(orderId);
    if (!order) return null;
    // Deliberate cycle: orderService -> userService -> orderService.
    return new UserService().findById(order.userId);
  }
}

module.exports = { OrderService };
