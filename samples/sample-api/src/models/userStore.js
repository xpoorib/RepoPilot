// In-memory user store used by the sample.
const { createStore } = require('../utils/store');

const userStore = createStore('users');

module.exports = { userStore };
