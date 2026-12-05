const { HttpError } = require('../middleware/errors');

function pickFields(input, fields) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Resource fields must be a JSON object');
  }
  return Object.fromEntries(
    fields.filter(field => Object.hasOwn(input, field)).map(field => [field, input[field]])
  );
}

function addressFields(input) {
  return pickFields(input, ['line1', 'line2', 'city', 'county', 'zip']);
}

function updateFields(fields) {
  if (!Object.keys(fields).length) throw new HttpError(400, 'Provide at least one editable field');
  return fields;
}

// Express 4 requires async rejections to be forwarded explicitly.
function route(handler) {
  return (req, res, next) => handler(req, res).catch(next);
}

function containsText(value) {
  const text = typeof value === 'string' ? value : '';
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

function isObjectId(value) {
  return typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
}

function requireObjectId(req, res, next) {
  if (!isObjectId(req.params.id)) return next(new HttpError(400, 'Invalid MongoDB ObjectId'));
  next();
}

module.exports = { pickFields, addressFields, updateFields, route, containsText, isObjectId, requireObjectId };
