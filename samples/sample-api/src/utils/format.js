// Formatting helpers shared by all routes.

function formatUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    createdAt: user.createdAt ?? null,
  };
}

function formatOrder(order) {
  return {
    id: order.id,
    userId: order.userId,
    items: order.items,
    totals: order.totals,
  };
}

// NOTE: duplicated helper - also present in pagination.js
function padNumber(value, width) {
  let text = String(value);
  while (text.length < width) {
    text = '0' + text;
  }
  return text;
}

function formatCurrency(amount, currency = 'USD') {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
}

module.exports = { formatUser, formatOrder, padNumber, formatCurrency };
