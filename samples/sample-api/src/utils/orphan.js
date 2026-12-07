// Nothing imports this module: the analyzer should flag it as potentially unused.
function legacySlugify(input) {
  return String(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

module.exports = { legacySlugify };
