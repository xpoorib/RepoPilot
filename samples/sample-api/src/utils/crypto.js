const crypto = require('node:crypto');

// Used only by tests, kept to exercise the "test-only module" rule.
function hashPassword(password, salt = 'static-salt-for-sample') {
  return crypto.createHash('sha256').update(salt + password).digest('hex');
}

function randomToken(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

module.exports = { hashPassword, randomToken };
