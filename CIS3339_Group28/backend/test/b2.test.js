const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { before, after, test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const database = 'cis3339_group28_b2_' + randomBytes(8).toString('hex');
const uri = 'mongodb://127.0.0.1:27017/' + database;
const orgId = String(new mongoose.Types.ObjectId());
process.env.MONGO_URL = uri;
process.env.ORG_ID = orgId;
process.env.JWT_SECRET = randomBytes(32).toString('hex');

const app = require('../app');
const { users, orgs } = require('../models/models');
const sign = role => jwt.sign({ role, orgId }, process.env.JWT_SECRET, { expiresIn: 600 });
const editor = sign('editor');
const viewer = sign('viewer');
let server;
let base;

before(async () => {
  mongoose.set('strictQuery', false);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  assert.equal(mongoose.connection.db.databaseName, database);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});

async function cleanDatabase() {
  try {
    if (mongoose.connection.db?.databaseName === database) await mongoose.connection.dropDatabase();
  } finally {
    await mongoose.disconnect();
  }
}

after(async () => {
  try {
    if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } finally {
    await cleanDatabase();
  }
});

function request(path, { method = 'GET', token, body } = {}) {
  return fetch(base + path, {
    method,
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body !== undefined && { 'Content-Type': 'application/json' })
    },
    body,
    signal: AbortSignal.timeout(5000)
  });
}

async function expectError(path, options, status, message) {
  const res = await request(path, options);
  assert.equal(res.status, status);
  assert.match(res.headers.get('content-type'), /^application\/json\b/);
  assert.deepEqual(await res.json(), { error: message });
}

test('health reports a connected database without authentication', async () => {
  const res = await request('/health');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { status: 'ok', db: 'connected' });
});

test('rejects non-object bodies and invalid nested input', async () => {
  await expectError('/services', { token: editor, method: 'POST', body: '[]' }, 400,
    'Request body must be a JSON object');
  await expectError('/clients', { token: editor, method: 'POST',
    body: JSON.stringify({ phoneNumber: [] }) }, 400, 'Resource fields must be a JSON object');
  await expectError('/events/register?event=invalid&client=' + orgId, { token: editor, method: 'PUT' }, 400,
    'Event and client must be valid MongoDB ObjectIds');
  await expectError('/events', { token: editor, method: 'POST',
    body: JSON.stringify({ services: ['invalid'] }) }, 400, 'Resource references must be an array of MongoDB ObjectIds');
  await expectError('/services/update/' + orgId, { token: editor, method: 'PUT', body: '{}' }, 400,
    'Provide at least one editable field');
});

test('missing required fields and database cast errors yield safe validation errors', async () => {
  await expectError('/services', { token: editor, method: 'POST', body: '{}' }, 400,
    'Missing required resource fields');
  await expectError('/events/search?searchBy=date&eventDate=not-a-date', { token: viewer }, 400,
    'Invalid resource data');
});

test('invalid MongoDB ObjectIds return 400 and valid missing IDs return 404', async () => {
  await expectError('/clients/id/abcdefghijkl', { token: viewer }, 400, 'Invalid MongoDB ObjectId');
  await expectError('/clients/id/' + orgId, { token: viewer }, 404, 'Client not found');
  await expectError('/org', undefined, 404, 'Organization not found');
  await orgs.create({ _id: orgId, name: 'B2 test organization' });
  const res = await request('/org');
  assert.equal(res.status, 200);
  assert.equal(await res.json(), 'B2 test organization');
});

test('missing or invalid authentication and insufficient role all use the error envelope', async () => {
  await expectError('/clients', undefined, 401, 'Authentication required');
  await expectError('/events/attendance', { token: 'invalid-token' }, 401, 'Authentication required');
  await expectError('/services', { token: viewer, method: 'POST', body: '{}' }, 403, 'Forbidden');
});

test('malformed JSON produces a fixed 400 without reflecting request data', async () => {
  await expectError('/users/login', { method: 'POST', body: '{"password":"test-marker"' }, 400,
    'Malformed JSON request');
});

test('unknown endpoints, including paths under protected prefixes, return JSON 404', async () => {
  await expectError('/unknown', undefined, 404, 'Endpoint not found');
  await expectError('/clients/unknown', undefined, 404, 'Endpoint not found');
});

test('unexpected database errors return safe 500 without exposing raw error details', async t => {
  t.mock.method(users, 'findOne', () => {
    throw new mongoose.mongo.MongoServerError({ message: 'internal database detail and test credential marker', code: 123 });
  });
  await expectError('/users/login', { method: 'POST',
    body: JSON.stringify({ username: 'fixture', password: 'fixture' }) }, 500, 'Internal server error');
});

test('MongoDB document validation rejection returns safe JSON 400', async t => {
  t.mock.method(users, 'findOne', () => {
    throw new mongoose.mongo.MongoServerError({ message: 'internal validation details', code: 121 });
  });
  await expectError('/users/login', { method: 'POST',
    body: JSON.stringify({ username: 'fixture', password: 'fixture' }) }, 400, 'Invalid resource data');
});

test('health reports a disconnected database while the HTTP app is running', async () => {
  await cleanDatabase();
  const res = await request('/health');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok', db: 'disconnected' });
});
