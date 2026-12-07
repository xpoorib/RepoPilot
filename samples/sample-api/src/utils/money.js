const { roundTo } = require('./math');

function calculateTotals(items) {
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const tax = roundTo(subtotal * 0.2, 2);
  return { subtotal: roundTo(subtotal, 2), tax, total: roundTo(subtotal + tax, 2) };
}

module.exports = { calculateTotals };
