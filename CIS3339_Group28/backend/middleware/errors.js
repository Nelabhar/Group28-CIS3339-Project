const { Error: MongooseError } = require('mongoose');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireObjectBody(req, res, next) {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return next(new HttpError(400, 'Request body must be a JSON object'));
  }
  next();
}

function notFound(req, res, next) {
  next(new HttpError(404, 'Endpoint not found'));
}

function handleError(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err instanceof MongooseError.CastError) {
    const message = err.kind === 'ObjectId' ? 'Invalid MongoDB ObjectId' : 'Invalid resource data';
    return res.status(400).json({ error: message });
  }
  if (err instanceof MongooseError.ValidationError) {
    const missing = Object.values(err.errors).some(fieldError => fieldError.kind === 'required');
    return res.status(400).json({ error: missing ? 'Missing required resource fields' : 'Invalid resource data' });
  }
  if ((err.name === 'MongoServerError' && err.code === 121) || err instanceof URIError) {
    return res.status(400).json({ error: 'Invalid resource data' });
  }

  // Body-parser errors can contain the original request body. Only use fixed messages.
  const requestErrors = {
    'entity.parse.failed': [400, 'Malformed JSON request'],
    'entity.too.large': [413, 'Request body is too large'],
    'encoding.unsupported': [415, 'Unsupported request encoding'],
    'charset.unsupported': [415, 'Unsupported request character set'],
    'request.aborted': [400, 'Request was aborted'],
    'request.size.invalid': [400, 'Invalid request body size']
  };
  if (Object.hasOwn(requestErrors, err.type)) {
    const [status, message] = requestErrors[err.type];
    return res.status(status).json({ error: message });
  }

  return res.status(500).json({ error: 'Internal server error' });
}

module.exports = { HttpError, requireObjectBody, notFound, handleError };
