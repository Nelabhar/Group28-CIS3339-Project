function pickFields(input, fields) {
  return Object.fromEntries(
    fields.filter(field => Object.hasOwn(input, field)).map(field => [field, input[field]])
  );
}

function addressFields(input) {
  return pickFields(input, ['line1', 'line2', 'city', 'county', 'zip']);
}

// Express 4 requires async rejections to be forwarded explicitly.
function route(handler) {
  return (req, res, next) => handler(req, res).catch(next);
}

function containsText(value) {
  const text = typeof value === 'string' ? value : '';
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

module.exports = { pickFields, addressFields, route, containsText };
