const { userStore } = require('../models/userStore');
const { OrderService } = require('./orderService');
const { hashPassword } = require('../utils/crypto');

// Service layer for user use-cases.
class UserService {
  async list() {
    return userStore.all();
  }

  async findById(id) {
    return userStore.find(id);
  }

  async create(input) {
    const user = {
      id: userStore.nextId(),
      email: input.email,
      name: input.name,
      passwordHash: hashPassword(input.password),
    };
    userStore.save(user);
    return user;
  }

  async ordersFor(id) {
    // Circular service usage kept for reporting purposes in the sample.
    return new OrderService().listByUser(id);
  }
}

module.exports = { UserService };
