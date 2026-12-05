const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { once } = require('node:events');
const { resolve } = require('node:path');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const { promisify } = require('node:util');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const exec = promisify(execFile);
const backend = resolve(__dirname, '..');
const commands = require('../package.json').scripts;
mongoose.set('strictQuery', false);

async function fixture(t) {
  const name = 'cis3339_group28_d1_' + randomBytes(8).toString('hex');
  const orgId = new mongoose.Types.ObjectId();
  const env = {
    ...process.env,
    MONGO_URL: 'mongodb://127.0.0.1:27017/' + name,
    ORG_ID: String(orgId),
    JWT_SECRET: randomBytes(32).toString('hex'),
    PORT: '3000',
    CORS_ORIGIN: 'http://localhost:5173',
    ORG_NAME: 'D1 Test Organization',
    SEED_EDITOR_USERNAME: 'admin',
    SEED_EDITOR_PASSWORD: 'admin',
    SEED_VIEWER_USERNAME: 'user',
    SEED_VIEWER_PASSWORD: 'user'
  };
  const connection = mongoose.createConnection(env.MONGO_URL, { serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    try {
      if (connection.db?.databaseName === name) await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  });
  await connection.asPromise();
  const db = connection.db;
  assert.equal(db.databaseName, name);
  assert.deepEqual(await db.listCollections().toArray(), []);

  async function run({ settings = {}, command = 'db:init', args = [] } = {}) {
    assert.equal(commands[command], 'node seed.js');
    assert.ok(settings.MONGO_URL === undefined || settings.MONGO_URL === '' ||
      settings.MONGO_URL === 'invalid-mongodb-uri' || settings.MONGO_URL === 'mongodb://127.0.0.1:27017');
    const npm = process.env.npm_execpath;
    const argv = npm ? [npm, 'run', command, '--', ...args] : ['seed.js', ...args];
    try {
      const result = await exec(process.execPath, argv, { cwd: backend, env: { ...env, ...settings }, timeout: 20000 });
      return { code: 0, ...result };
    } catch (error) {
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  }
  return { db, env, orgId, run };
}

async function counts(db) {
  const result = {};
  for (const collection of ['org', 'users', 'clients', 'services', 'events']) {
    result[collection] = await db.collection(collection).countDocuments();
  }
  return result;
}

test('db:init creates the required collections, account index, and configured organization', async t => {
  const { db, orgId, run } = await fixture(t);
  const result = await run();
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Organization: created/);
  assert.deepEqual((await db.listCollections({}, { nameOnly: true }).toArray()).map(item => item.name).sort(),
    ['clients', 'events', 'org', 'services', 'users']);
  assert.deepEqual(await counts(db), { org: 1, users: 2, clients: 5, services: 3, events: 4 });
  for (const collection of ['org', 'users', 'clients', 'services', 'events']) {
    assert.ok((await db.collection(collection).indexes()).some(index => index.name === '_id_'));
  }
  const accountIndex = (await db.collection('users').indexes()).find(index => index.name === 'unique_org_username');
  assert.equal(accountIndex?.unique, true);
  assert.deepEqual(accountIndex.key, { org: 1, username: 1 });
  assert.equal((await db.collection('org').findOne({ _id: orgId })).name, 'D1 Test Organization');
  await assert.rejects(db.collection('users').insertOne({ org: orgId, username: 'admin' }), { code: 11000 });
});

test('initialized demo accounts store bcrypt hashes and both can sign in through S1', async t => {
  const { db, env, orgId, run } = await fixture(t);
  const result = await run();
  assert.equal(result.code, 0, result.stderr);

  for (const [username, role] of [['admin', 'editor'], ['user', 'viewer']]) {
    const account = await db.collection('users').findOne({ username, org: orgId });
    assert.equal(account.role, role);
    assert.match(account.password, /^\$2[ab]\$10\$/);
    assert.ok(await bcrypt.compare(username, account.password));
  }

  process.env.MONGO_URL = env.MONGO_URL;
  process.env.ORG_ID = env.ORG_ID;
  process.env.JWT_SECRET = env.JWT_SECRET;
  const app = require('../app');
  await mongoose.connect(env.MONGO_URL, { serverSelectionTimeoutMS: 5000 });
  try {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      for (const [username, role] of [['admin', 'editor'], ['user', 'viewer']]) {
        const response = await fetch('http://127.0.0.1:' + server.address().port + '/users/login', {
          method: 'POST', body: JSON.stringify({ username, password: username }),
          headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000)
        });
        assert.equal(response.status, 200);
        const { token } = await response.json();
        assert.equal(jwt.verify(token, env.JWT_SECRET).role, role);
        assert.equal(jwt.verify(token, env.JWT_SECRET).orgId, String(orgId));
      }
    } finally {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  } finally {
    await mongoose.connection.close();
  }
});

test('sample events point only to valid in-organization services and unique clients', async t => {
  const { db, orgId, run } = await fixture(t);
  const result = await run();
  assert.equal(result.code, 0, result.stderr);
  const people = await db.collection('clients').find({ orgs: orgId }).toArray();
  const offerings = await db.collection('services').find({ org: orgId }).toArray();
  const calendar = await db.collection('events').find({ org: orgId }).toArray();
  assert.equal(people.length, 5);
  assert.equal(offerings.length, 3);
  assert.equal(calendar.length, 4);
  const clientIds = new Set(people.map(p => String(p._id)));
  const serviceIds = new Set(offerings.map(service => String(service._id)));
  let attendees = 0;
  for (const event of calendar) {
    assert.ok(event.date instanceof Date);
    const ids = event.attendees.map(String);
    assert.equal(ids.length, new Set(ids).size);
    assert.ok(ids.every(id => clientIds.has(id)));
    assert.ok(event.services.every(id => serviceIds.has(String(id))));
    attendees += ids.length;
  }
  assert.equal(attendees, 8);
});

test('repeated initialization and the seed alias preserve every existing document', async t => {
  const { db, run } = await fixture(t);
  const initial = await run();
  assert.equal(initial.code, 0, initial.stderr);
  const snapshot = async () => Promise.all(
    ['org', 'users', 'clients', 'services', 'events'].map(name => db.collection(name).find().sort({ _id: 1 }).toArray())
  );
  const before = await snapshot();
  const repeated = await run({ command: 'seed' });
  assert.equal(repeated.code, 0, repeated.stderr);
  assert.match(repeated.stdout, /Organization: already existed/);
  assert.match(repeated.stdout, /events: 0 created, 4 already existed/);
  assert.deepEqual(await snapshot(), before);
});

test('partial legacy data is adopted and missing fixtures are filled without overwriting existing records', async t => {
  const { db, orgId, run } = await fixture(t);
  const retainedOrg = { _id: orgId, name: 'Renamed Organization' };
  const pantry = { _id: new mongoose.Types.ObjectId(), org: orgId, name: 'Food Pantry', status: 'Inactive' };
  const customService = { _id: new mongoose.Types.ObjectId(), org: orgId, name: 'Team-created service' };
  const maria = { _id: new mongoose.Types.ObjectId(), orgs: [orgId], firstName: 'Renamed', lastName: 'Garcia',
    email: 'maria.garcia@example.com', address: { city: 'Houston' }, phoneNumber: { primary: '5555550100' } };
  const existingEvent = { _id: new mongoose.Types.ObjectId(), name: 'Community Health Fair', org: orgId,
    date: new Date('2024-01-01T00:00:00Z'), attendees: [], services: [] };
  await db.collection('org').insertOne(retainedOrg);
  await db.collection('services').insertMany([pantry, customService]);
  await db.collection('clients').insertOne(maria);
  await db.collection('events').insertOne(existingEvent);
  const result = await run();
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /events: 3 created, 1 already existed/);
  assert.deepEqual(await counts(db), { org: 1, users: 2, clients: 5, services: 4, events: 4 });
  for (const [collection, document] of [['org', retainedOrg], ['services', pantry], ['services', customService],
    ['clients', maria], ['events', existingEvent]]) {
    assert.deepEqual(await db.collection(collection).findOne({ _id: document._id }), document);
  }
  const drive = await db.collection('events').findOne({ name: 'Monthly Food Drive', org: orgId });
  assert.ok(drive.attendees.some(id => id.equals(maria._id)));
  assert.deepEqual(drive.services, [pantry._id]);
});

test('a conflicting demo account is preserved and reported without silently resetting its password or role', async t => {
  const { db, orgId, run } = await fixture(t);
  const admin = { _id: new mongoose.Types.ObjectId(), org: orgId, username: 'admin',
    role: 'viewer', password: await bcrypt.hash(randomBytes(20).toString('hex'), 10) };
  await db.collection('users').insertOne(admin);
  const result = await run();
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Existing demo accounts were preserved.*editor/);
  assert.deepEqual(await db.collection('users').findOne({ _id: admin._id }), admin);
  assert.equal(await db.collection('users').countDocuments({ org: orgId }), 2);
});

test('the same fixture identities can be initialized separately for two organizations', async t => {
  const { db, orgId, run } = await fixture(t);
  const first = await run();
  assert.equal(first.code, 0, first.stderr);
  const otherOrg = new mongoose.Types.ObjectId();
  const before = await db.collection('events').find({ org: orgId }).sort({ _id: 1 }).toArray();
  const second = await run({ settings: { ORG_ID: String(otherOrg), ORG_NAME: 'Second Organization' } });
  assert.equal(second.code, 0, second.stderr);
  assert.deepEqual(await counts(db), { org: 2, users: 4, clients: 10, services: 6, events: 8 });
  assert.deepEqual(await db.collection('events').find({ org: orgId }).sort({ _id: 1 }).toArray(), before);
  const other = await db.collection('events').findOne({ org: otherOrg, name: 'Monthly Food Drive' });
  assert.equal(await db.collection('clients').countDocuments({ _id: { $in: other.attendees }, orgs: otherOrg }), 4);
  assert.equal(await db.collection('clients').countDocuments({ _id: { $in: other.attendees }, orgs: orgId }), 0);
  assert.equal(await db.collection('services').countDocuments({ _id: { $in: other.services }, org: otherOrg }), 1);
  assert.equal(await db.collection('services').countDocuments({ _id: { $in: other.services }, org: orgId }), 0);
});

test('invalid or missing settings and reset flags fail before modifying the target', async t => {
  const { db, run } = await fixture(t);
  for (const [settings, message] of [
    [{ MONGO_URL: '' }, /MONGO_URL, ORG_ID, and JWT_SECRET are required/],
    [{ JWT_SECRET: '' }, /MONGO_URL, ORG_ID, and JWT_SECRET are required/],
    [{ ORG_ID: 'not-an-id' }, /24-character hexadecimal/],
    [{ MONGO_URL: 'invalid-mongodb-uri' }, /explicit application database/],
    [{ MONGO_URL: 'mongodb://127.0.0.1:27017' }, /explicit application database/],
    [{ PORT: '65536' }, /PORT must be between/],
    [{ CORS_ORIGIN: 'http://localhost:5173/' }, /exact HTTP or HTTPS origin/],
    [{ SEED_VIEWER_USERNAME: 'admin' }, /distinct nonempty usernames/]
  ]) {
    const result = await run({ settings });
    assert.equal(result.code, 1);
    assert.match(result.stderr, message);
  }
  const reset = await run({ command: 'seed', args: ['--reset'] });
  assert.equal(reset.code, 1);
  assert.match(reset.stderr, /legacy --reset option has been removed/);
  assert.deepEqual(await db.listCollections().toArray(), []);
});
