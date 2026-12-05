const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { before, after, test } = require('node:test');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const database = 'cis3339_group28_b1_' + randomBytes(8).toString('hex');
const uri = 'mongodb://127.0.0.1:27017/' + database;
const orgA = new mongoose.Types.ObjectId();
const orgB = new mongoose.Types.ObjectId();
process.env.MONGO_URL = uri;
process.env.ORG_ID = String(orgA);
process.env.JWT_SECRET = randomBytes(32).toString('hex');

const app = require('../app');
const { clients, events } = require('../models/models');
const sign = (role, orgId) => jwt.sign({ role, orgId: String(orgId) }, process.env.JWT_SECRET, { expiresIn: 600 });
const editor = sign('editor', orgA);
const otherEditor = sign('editor', orgB);
const viewer = sign('viewer', orgA);
let server;
let base;
let local;
let foreign;
let shared;

function newClient(firstName, orgs) {
  return clients.create({
    firstName, lastName: 'Fixture', phoneNumber: { primary: '5555550100' },
    address: { city: 'Houston' }, orgs
  });
}

function newEvent(org = orgA, attendees = []) {
  return events.create({ org, attendees, name: 'Registration fixture', date: new Date() });
}

before(async () => {
  mongoose.set('strictQuery', false);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  assert.equal(mongoose.connection.db.databaseName, database);
  [local, foreign, shared] = await Promise.all([
    newClient('Local', [orgA]), newClient('Foreign', [orgB]), newClient('Shared', [orgA, orgB])
  ]);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  try {
    if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (mongoose.connection.db?.databaseName === database) await mongoose.connection.dropDatabase();
  } finally {
    await mongoose.disconnect();
  }
});

function request(path, { token = editor, method = 'GET', body } = {}) {
  return fetch(base + path, {
    method,
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body !== undefined && { 'Content-Type': 'application/json' })
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000)
  });
}

function attendance(action, event, client, token = editor) {
  const query = new URLSearchParams({ event, client });
  return request('/events/' + action + '?' + query, { token, method: 'PUT' });
}

async function expectJson(response, status, body) {
  assert.equal(response.status, status);
  assert.match(response.headers.get('content-type'), /^application\/json\b/);
  assert.deepEqual(await response.json(), body);
}

async function attendeeIds(event) {
  return (await events.findById(event.id)).attendees.map(String);
}

test('registration returns the created link and a repeated request keeps one attendee', async () => {
  const event = await newEvent();
  await expectJson(await attendance('register', event.id, local.id), 200, { eventId: event.id, clientId: local.id });
  await expectJson(await attendance('register', event.id, local.id.toUpperCase()), 200, { message: 'Already registered' });
  assert.deepEqual(await attendeeIds(event), [local.id]);
});

test('concurrent registration requests create one link', async () => {
  const event = await newEvent();
  const responses = await Promise.all(Array.from({ length: 12 }, () => attendance('register', event.id, local.id)));
  const bodies = await Promise.all(responses.map(response => {
    assert.equal(response.status, 200);
    return response.json();
  }));
  assert.deepEqual(bodies.filter(body => !body.message), [{ eventId: event.id, clientId: local.id }]);
  assert.deepEqual(bodies.filter(body => body.message), Array.from({ length: 11 }, () => ({ message: 'Already registered' })));
  assert.deepEqual(await attendeeIds(event), [local.id]);
});

test('deregistration returns the removed link and preserves other attendees', async () => {
  const event = await newEvent(orgA, [local._id, shared._id]);
  await expectJson(await attendance('deregister', event.id, local.id), 200, { eventId: event.id, clientId: local.id });
  await expectJson(await attendance('deregister', event.id, local.id), 200, { message: 'Not registered' });
  assert.deepEqual(await attendeeIds(event), [shared.id]);
  assert.ok(await clients.exists({ _id: local.id }));
});

test('deregistering a client who never registered succeeds without changing the event', async () => {
  const event = await newEvent(orgA, [shared._id]);
  await expectJson(await attendance('deregister', event.id, local.id), 200, { message: 'Not registered' });
  assert.deepEqual(await attendeeIds(event), [shared.id]);
});

test('concurrent deregistration removes all existing copies exactly once', async () => {
  const event = await newEvent(orgA, [local._id, local._id, shared._id]);
  const responses = await Promise.all([
    attendance('deregister', event.id, local.id),
    attendance('deregister', event.id, local.id)
  ]);
  for (const response of responses) assert.equal(response.status, 200);
  const bodies = await Promise.all(responses.map(response => response.json()));
  assert.deepEqual(bodies.filter(body => body.eventId), [{ eventId: event.id, clientId: local.id }]);
  assert.deepEqual(bodies.filter(body => body.message), [{ message: 'Not registered' }]);
  assert.deepEqual(await attendeeIds(event), [shared.id]);
});

test('registration and deregistration reject malformed, missing, or repeated query identifiers', async () => {
  const event = await newEvent();
  for (const action of ['register', 'deregister']) {
    const err = { error: 'Event and client must be valid MongoDB ObjectIds' };
    await expectJson(await attendance(action, 'invalid-event', local.id), 400, err);
    await expectJson(await attendance(action, event.id, 'invalid-client'), 400, err);
    await expectJson(await request('/events/' + action + '?event=' + event.id, { method: 'PUT' }), 400, err);
    await expectJson(await request('/events/' + action + '?event=' + event.id + '&client=' + local.id + '&client=' + shared.id,
      { method: 'PUT' }), 400, err);
  }
  assert.deepEqual(await attendeeIds(event), []);
});

test('registration and deregistration return 404 for nonexistent clients or events', async () => {
  const event = await newEvent();
  const missing = String(new mongoose.Types.ObjectId());
  for (const action of ['register', 'deregister']) {
    for (const [eventId, clientId] of [[event.id, missing], [missing, local.id]]) {
      await expectJson(await attendance(action, eventId, clientId), 404, { error: 'Event or client not found' });
    }
  }
  assert.deepEqual(await attendeeIds(event), []);
});

test('cross-organization event and client requests cannot change attendance', async () => {
  const eventA = await newEvent(orgA, [local._id]);
  const eventB = await newEvent(orgB, [foreign._id]);
  for (const action of ['register', 'deregister']) {
    for (const [event, client] of [[eventA, foreign], [eventB, local]]) {
      await expectJson(await attendance(action, event.id, client.id), 404, { error: 'Event or client not found' });
    }
  }
  assert.deepEqual(await attendeeIds(eventA), [local.id]);
  assert.deepEqual(await attendeeIds(eventB), [foreign.id]);
});

test('both attendance routes require authentication and editor permissions', async () => {
  const event = await newEvent(orgA, [shared._id]);
  for (const action of ['register', 'deregister']) {
    await expectJson(await attendance(action, event.id, local.id, null), 401, { error: 'Authentication required' });
    await expectJson(await attendance(action, event.id, local.id, viewer), 403, { error: 'Forbidden' });
  }
  assert.deepEqual(await attendeeIds(event), [shared.id]);
});

test('each member organization can register a shared client for its own events only', async () => {
  const eventA = await newEvent();
  const eventB = await newEvent(orgB);
  for (const [event, token] of [[eventA, editor], [eventB, otherEditor]]) {
    await expectJson(await attendance('register', event.id, shared.id, token), 200, { eventId: event.id, clientId: shared.id });
  }
  await expectJson(await attendance('deregister', eventB.id, shared.id), 404, { error: 'Event or client not found' });
  await expectJson(await attendance('deregister', eventA.id, shared.id), 200, { eventId: eventA.id, clientId: shared.id });
  assert.deepEqual(await attendeeIds(eventA), []);
  assert.deepEqual(await attendeeIds(eventB), [shared.id]);
  assert.deepEqual((await clients.findById(shared.id)).orgs.map(String), [String(orgA), String(orgB)]);
});

test('event creation deduplicates attendee IDs and rejects invalid or out-of-organization references', async () => {
  const data = { name: 'Validated event creation', date: new Date().toISOString() };
  const created = await request('/events', { method: 'POST', body: { ...data, attendees: [local.id, local.id.toUpperCase()] } });
  assert.equal(created.status, 200);
  assert.equal(await created.text(), 'New event created successfully');
  const event = await events.findOne({ name: data.name });
  assert.deepEqual(await attendeeIds(event), [local.id]);

  const name = 'Rejected event creation';
  for (const [attendees, status, error] of [
    [[foreign.id], 404, 'Client not found'],
    [[String(new mongoose.Types.ObjectId())], 404, 'Client not found'],
    [['invalid'], 400, 'Resource references must be an array of MongoDB ObjectIds']
  ]) {
    await expectJson(await request('/events', { method: 'POST', body: { ...data, name, attendees } }), status, { error });
  }
  assert.equal(await events.countDocuments({ name }), 0);
});

test('event updates cannot replace attendance or apply attendee operators', async () => {
  const event = await newEvent(orgA, [local._id]);
  const update = await request('/events/update/' + event.id, { method: 'PUT',
    body: { name: 'Renamed', attendees: [foreign.id, foreign.id], $push: { attendees: shared.id } } });
  assert.equal(update.status, 200);
  assert.equal(await update.text(), 'Event updated successfully');
  assert.equal((await events.findById(event.id)).name, 'Renamed');
  assert.deepEqual(await attendeeIds(event), [local.id]);
  await expectJson(await request('/events/update/' + event.id, { method: 'PUT', body: { attendees: [] } }),
    400, { error: 'Provide at least one editable field' });
  assert.deepEqual(await attendeeIds(event), [local.id]);
});

test('client and event deletion guards protect a registration until it is removed', async () => {
  const disposable = await newClient('Disposable', [orgA]);
  const event = await newEvent();
  await expectJson(await attendance('register', event.id, disposable.id), 200,
    { eventId: event.id, clientId: disposable.id });
  await expectJson(await request('/clients/' + disposable.id, { method: 'DELETE' }), 406,
    { error: "Client is signed up for events and can't be deleted." });
  await expectJson(await request('/events/' + event.id, { method: 'DELETE' }), 400,
    { error: "Event has attendees and can't be deleted." });
  assert.deepEqual(await attendeeIds(event), [disposable.id]);
  await expectJson(await attendance('deregister', event.id, disposable.id), 200,
    { eventId: event.id, clientId: disposable.id });
  assert.equal((await request('/clients/' + disposable.id, { method: 'DELETE' })).status, 200);
  assert.equal((await request('/events/' + event.id, { method: 'DELETE' })).status, 200);
  assert.equal(await clients.findById(disposable.id), null);
  assert.equal(await events.findById(event.id), null);
});
