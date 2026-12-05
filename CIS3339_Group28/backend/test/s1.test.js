const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { before, after, test } = require('node:test');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const dbName = 'cis3339_group28_s1_' + randomBytes(8).toString('hex');
const uri = 'mongodb://127.0.0.1:27017/' + dbName;
const orgA = new mongoose.Types.ObjectId();
const orgB = new mongoose.Types.ObjectId();
const allowedOrigin = 'http://localhost:5173';
const password = randomBytes(24).toString('hex');
process.env.MONGO_URL = uri;
process.env.ORG_ID = String(orgA);
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.CORS_ORIGIN = allowedOrigin;

const app = require('../app');
const { orgs, users, clients, events, services } = require('../models/models');
let server;
let base;
let editor;
let viewer;
let clientA;
let clientB;
let shared;
let serviceA;
let serviceB;
let eventA;
let eventB;

function request(path, { token, method = 'GET', body, headers = {} } = {}) {
  return fetch(base + path, {
    method,
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body && { 'Content-Type': 'application/json' }),
      ...headers
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(5000)
  });
}

function login(username, candidate = password) {
  return request('/users/login', { method: 'POST', body: { username, password: candidate } });
}

function clientData(name, orgs, zip) {
  return { firstName: name, lastName: 'Fixture', phoneNumber: { primary: '5555550100' }, address: { city: 'Houston', zip }, orgs };
}

before(async () => {
  mongoose.set('strictQuery', false);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  assert.equal(mongoose.connection.db.databaseName, dbName);
  await orgs.create([{ _id: orgA, name: 'Tenant A' }, { _id: orgB, name: 'Tenant B' }]);
  const hash = await bcrypt.hash(password, 10);
  await users.create([
    { _id: new mongoose.Types.ObjectId(), username: 'editor', password: hash, role: 'editor', org: orgA },
    { _id: new mongoose.Types.ObjectId(), username: 'viewer', password: hash, role: 'viewer', org: orgA },
    { _id: new mongoose.Types.ObjectId(), username: 'other', password: hash, role: 'editor', org: orgB }
  ]);
  [clientA, clientB, shared] = await clients.create([
    clientData('Local', [orgA], '77001'),
    clientData('Foreign', [orgB], '77009'),
    clientData('Shared', [orgA, orgB], '77001')
  ]);
  [serviceA, serviceB] = await services.create([{ name: 'Local service', org: orgA }, { name: 'Foreign service', org: orgB }]);
  [eventA, eventB] = await events.create([
    { name: 'Local event', date: new Date(), org: orgA, attendees: [clientB._id], services: [serviceA._id, serviceB._id] },
    { name: 'Foreign event', date: new Date(), org: orgB, attendees: [clientB._id], services: [serviceB._id] }
  ]);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
  editor = (await (await login('editor')).json()).token;
  viewer = (await (await login('viewer')).json()).token;
});

after(async () => {
  try {
    if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (mongoose.connection.db?.databaseName === dbName) await mongoose.connection.dropDatabase();
  } finally {
    await mongoose.disconnect();
  }
});

test('editor and viewer authenticate, and signed tokens carry their role and tenant', async () => {
  for (const role of ['editor', 'viewer']) {
    const result = await login(role);
    assert.equal(result.status, 200);
    const {token} = await result.json();
    const claims = jwt.verify(token, process.env.JWT_SECRET);
    assert.equal(claims.role, role);
    assert.equal(claims.name, role);
    assert.equal(claims.orgId, String(orgA));
    assert.ok(claims.exp > claims.iat);
  }
  assert.equal((await login('other')).status, 400);
});

test('unknown username and wrong password have the same API response', async () => {
  for (const [name, candidate] of [['unknown', password], ['viewer', 'incorrect']]) {
    const result = await login(name, candidate);
    assert.equal(result.status, 400);
    assert.deepEqual(await result.json(), { message: 'Invalid username or password' });
  }
});

test('missing, invalid, expired, and old JWTs are rejected', async () => {
  const expired = jwt.sign({ role: 'editor', orgId: String(orgA) }, process.env.JWT_SECRET, { expiresIn: -1 });
  const old = jwt.sign({ role: 'editor' }, process.env.JWT_SECRET, { expiresIn: 60 });
  for (const token of [undefined, 'invalid', expired, old]) {
    assert.equal((await request('/clients', { token })).status, 401);
  }
  assert.equal((await request('/clients', { headers: { Authorization: 'Basic ' + editor } })).status, 401);
  assert.equal((await request('/events/attendance')).status, 401);
  assert.equal((await request('/clients/byzip')).status, 401);
});

test('viewer can read all three resource types and dashboard data', async () => {
  for (const path of ['/clients', '/events', '/services', '/clients/byzip', '/events/attendance']) {
    assert.equal((await request(path, { token: viewer })).status, 200);
  }
});

test('viewer cannot create, update, delete, register, or deregister', async () => {
  for (const [prefix, id] of [['clients', clientA.id], ['events', eventA.id], ['services', serviceA.id]]) {
    for (const [method, path] of [['POST', prefix], ['PUT', prefix + '/update/' + id], ['DELETE', prefix + '/' + id]]) {
      assert.equal((await request('/' + path, { token: viewer, method, body: {} })).status, 403);
    }
  }
  for (const action of ['register', 'deregister']) {
    assert.equal((await request('/events/' + action + '?event=' + eventA.id + '&client=' + clientA.id,
      { token: viewer, method: 'PUT' })).status, 403);
  }
});

test('editor can create, update, and delete owned resources and cannot replace tenant fields', async () => {
  for (const [prefix, model, data, updateStatus] of [
    ['services', services, { name: 'Editor service', org: orgB }, 201],
    ['events', events, { name: 'Editor event', date: new Date(), org: orgB }, 200],
    ['clients', clients, clientData('Editor client', [orgB], '77001'), 201]
  ]) {
    assert.equal((await request('/' + prefix, { token: editor, method: 'POST', body: data })).status, 200);
    const row = await model.findOne(prefix === 'clients' ? { firstName: data.firstName } : { name: data.name });
    assert.ok(row);
    assert.equal(String(prefix === 'clients' ? row.orgs[0] : row.org), String(orgA));
    const update = prefix === 'clients' ? { firstName: 'Updated', orgs: [orgB] } : { name: 'Updated', org: orgB };
    assert.equal((await request('/' + prefix + '/update/' + row.id, { token: editor, method: 'PUT', body: update })).status, updateStatus);
    const updated = await model.findById(row.id);
    assert.equal(prefix === 'clients' ? updated.firstName : updated.name, 'Updated');
    assert.equal(String(prefix === 'clients' ? updated.orgs[0] : updated.org), String(orgA));
    assert.equal((await request('/' + prefix + '/' + row.id, { token: editor, method: 'DELETE' })).status, 200);
    assert.equal(await model.findById(row.id), null);
  }
});

test('foreign resource detail, update and delete are denied', async () => {
  for (const [path, record, model] of [['clients', clientB, clients], ['events', eventB, events], ['services', serviceB, services]]) {
    assert.equal((await request('/' + path + '/id/' + record.id, { token: viewer })).status, 404);
    assert.equal((await request('/' + path + '/update/' + record.id, { token: editor, method: 'PUT', body: { name: 'Changed', firstName: 'Changed' } })).status, 404);
    assert.equal((await request('/' + path + '/' + record.id, { token: editor, method: 'DELETE' })).status, 404);
    const persisted = await model.findById(record.id);
    assert.equal(path === 'clients' ? persisted.firstName : persisted.name, path === 'clients' ? record.firstName : record.name);
  }
});

test('lists, searches, related records and dashboard omit foreign data and references', async () => {
  for (const [path, external] of [['clients', clientB], ['events', eventB], ['services', serviceB]]) {
    const result = await request('/' + path, { token: viewer });
    assert.equal(result.status, 200);
    assert.ok(!(await result.json()).some(row => row._id === external.id));
    const search = await request('/' + path + '/search?searchBy=name&name=Foreign&firstName=Foreign', { token: viewer });
    assert.equal(search.status, 200);
    assert.deepEqual(await search.json(), []);
  }
  const zip = await request('/clients/byzip', { token: viewer });
  assert.deepEqual(await zip.json(), [{ _id: '77001', count: 2 }]);
  const attendance = await (await request('/events/attendance', { token: viewer })).json();
  assert.deepEqual(attendance.map(e => e._id), [eventA.id]);
  assert.deepEqual(attendance[0].attendees, []);
  assert.deepEqual(attendance[0].services, [serviceA.id]);
  assert.deepEqual(await (await request('/events/attendees/' + eventA.id, { token: viewer })).json(), []);
  for (const path of ['/events/client/' + clientB.id, '/events/client/' + clientB.id + '/not-registered',
    '/events/service/' + serviceB.id, '/events/attendees/' + eventB.id]) {
    assert.equal((await request(path, { token: viewer })).status, 404);
  }
});

test('protected lookups use the authenticated claim instead of the instance organization', async () => {
  const tenantBToken = jwt.sign({ role: 'editor', orgId: String(orgB) }, process.env.JWT_SECRET, { expiresIn: 60 });
  const response = await request('/clients', { token: tenantBToken });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).map(client => client._id).sort(), [clientB.id, shared.id].sort());
  assert.equal((await request('/events/id/' + eventB.id, { token: tenantBToken })).status, 200);
  assert.equal((await request('/events/id/' + eventA.id, { token: tenantBToken })).status, 404);
});

test('shared clients are visible without disclosing other memberships and cannot be edited or deleted', async () => {
  const detail = await request('/clients/id/' + shared.id, { token: viewer });
  assert.equal(detail.status, 200);
  assert.deepEqual((await detail.json()).orgs, [String(orgA)]);
  assert.equal((await request('/clients/update/' + shared.id, { token: editor, method: 'PUT', body: { firstName: 'Changed' } })).status, 404);
  assert.equal((await request('/clients/' + shared.id, { token: editor, method: 'DELETE' })).status, 404);
  assert.equal((await clients.findById(shared.id)).firstName, 'Shared');
});

test('event create and update validate service and attendee references', async () => {
  const date = new Date();
  for (const refs of [{ services: [serviceB.id] }, { attendees: [clientB.id] }]) {
    const result = await request('/events', { token: editor, method: 'POST', body: { name: 'Disallowed event', date, ...refs } });
    assert.equal(result.status, 404);
  }
  assert.equal(await events.countDocuments({ name: 'Disallowed event' }), 0);
  assert.equal((await request('/events/update/' + eventA.id, { token: editor, method: 'PUT', body: { services: [serviceB.id] } })).status, 404);
  assert.equal((await request('/events/update/' + eventA.id, { token: editor, method: 'PUT', body: { services: [serviceA.id], attendees: [shared.id] } })).status, 200);
  const updated = await events.findById(eventA.id);
  assert.deepEqual(updated.services.map(String), [serviceA.id]);
  assert.deepEqual(updated.attendees.map(String), [clientB.id]);
});

test('registration and deregistration require both resources in the authenticated tenant', async () => {
  for (const action of ['register', 'deregister']) {
    for (const [event, client] of [[eventA.id, clientB.id], [eventB.id, clientA.id],
      [eventA.id, String(new mongoose.Types.ObjectId())]]) {
      assert.equal((await request('/events/' + action + '?event=' + event + '&client=' + client, { token: editor, method: 'PUT' })).status, 404);
    }
    const result = await request('/events/' + action + '?event=' + eventA.id + '&client=' + clientA.id, { token: editor, method: 'PUT' });
    assert.equal(result.status, 200);
    const stored = await events.findById(eventA.id);
    assert.equal(stored.attendees.some(id => id.equals(clientA._id)), action === 'register');
  }
});

test('only the configured CORS origin receives browser permission', async () => {
  const headers = { 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'authorization' };
  const permitted = await request('/events/register', { method: 'OPTIONS', headers: { ...headers, Origin: allowedOrigin } });
  assert.equal(permitted.status, 204);
  assert.equal(permitted.headers.get('access-control-allow-origin'), allowedOrigin);
  assert.match(permitted.headers.get('access-control-allow-headers'), /authorization/i);
  for (const origin of ['http://127.0.0.1:5173', 'https://other.example']) {
    const denied = await request('/events/register', { method: 'OPTIONS', headers: { ...headers, Origin: origin } });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    const actual = await request('/clients', { token: viewer, headers: { Origin: origin } });
    assert.equal(actual.headers.get('access-control-allow-origin'), null);
  }
});
