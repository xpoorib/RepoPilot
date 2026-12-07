const test = require('node:test');
const assert = require('node:assert');
const { hashPassword } = require('../src/utils/crypto');
const { validateCreateUser } = require('../src/utils/validation');

test('hashPassword is deterministic for a fixed salt', () => {
  assert.equal(hashPassword('secret'), hashPassword('secret'));
});

test('validateCreateUser rejects short passwords', () => {
  const result = validateCreateUser({ email: 'a@b.co', name: 'Ada', password: 'short' });
  assert.equal(result.ok, false);
});
