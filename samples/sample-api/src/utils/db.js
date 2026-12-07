// Tiny database health probe. The sample never connects to a real database.
const state = { connected: true };

async function checkDatabase() {
  return state.connected ? 'up' : 'down';
}

function setConnected(value) {
  state.connected = Boolean(value);
}

module.exports = { checkDatabase, setConnected };
