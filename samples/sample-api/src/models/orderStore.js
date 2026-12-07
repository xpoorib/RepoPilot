const { createStore } = require('../utils/store');

const orderStore = createStore('orders');

module.exports = { orderStore };
