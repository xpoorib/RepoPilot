// Generic in-memory collection used by the sample models.
function createStore(name) {
  const rows = new Map();
  let counter = 1;
  return {
    name,
    all: () => [...rows.values()],
    find: (id) => rows.get(String(id)) ?? null,
    where: (predicate) => [...rows.values()].filter(predicate),
    page: (limit, offset) => [...rows.values()].slice(offset, offset + limit),
    nextId: () => String(counter++),
    save(record) {
      rows.set(String(record.id), record);
      return record;
    },
    clear: () => rows.clear(),
  };
}

module.exports = { createStore };
