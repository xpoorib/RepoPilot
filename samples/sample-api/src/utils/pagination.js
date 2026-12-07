const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const DEFAULT_OFFSET = 0;

function parsePagination(query) {
  const rawLimit = Number.parseInt(query?.limit ?? '', 10);
  const rawOffset = Number.parseInt(query?.offset ?? '', 10);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), MAX_LIMIT) : DEFAULT_LIMIT;
  const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : DEFAULT_OFFSET;
  return { limit, offset };
}

// NOTE: duplicated helper - also present in format.js
function padNumber(value, width) {
  let text = String(value);
  while (text.length < width) {
    text = '0' + text;
  }
  return text;
}

function formatPage(items, total, { limit, offset }) {
  return {
    data: items,
    meta: {
      total,
      limit,
      offset,
      page: Math.floor(offset / limit) + 1,
      label: 'page-' + padNumber(Math.floor(offset / limit) + 1, 3),
    },
  };
}

module.exports = { parsePagination, formatPage, padNumber };
