require('dotenv').config();
const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const { orgs, users, services, clients, events } = require('./models/models');

class InitError extends Error {}

function configuration(env) {
  const { MONGO_URL, ORG_ID, JWT_SECRET } = env;
  if (!MONGO_URL || !ORG_ID || !JWT_SECRET?.trim()) {
    throw new InitError('MONGO_URL, ORG_ID, and JWT_SECRET are required');
  }
  if (!/^[a-f0-9]{24}$/i.test(ORG_ID)) {
    throw new InitError('ORG_ID must be a 24-character hexadecimal ObjectId');
  }
  try {
    if (!/^mongodb(?:\+srv)?:\/\/[^/?#]+\/[^/?#]+(?:\?|$)/.test(MONGO_URL)) throw Error();
    const name = new mongoose.mongo.MongoClient(MONGO_URL).options.dbName;
    if (!name || ['admin', 'config', 'local'].includes(name)) throw Error();
  } catch {
    throw new InitError('MONGO_URL must be a valid MongoDB URI with an explicit application database');
  }
  if (env.PORT !== undefined && (!/^\d+$/.test(env.PORT) || Number(env.PORT) < 1 || Number(env.PORT) > 65535)) {
    throw new InitError('PORT must be between 1 and 65535');
  }
  if (env.CORS_ORIGIN !== undefined) {
    try {
      const origin = new URL(env.CORS_ORIGIN);
      if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== env.CORS_ORIGIN) throw Error();
    } catch {
      throw new InitError('CORS_ORIGIN must be an exact HTTP or HTTPS origin without a trailing slash');
    }
  }
  const accounts = [
    { username: env.SEED_EDITOR_USERNAME ?? 'admin', password: env.SEED_EDITOR_PASSWORD ?? 'admin', role: 'editor' },
    { username: env.SEED_VIEWER_USERNAME ?? 'user', password: env.SEED_VIEWER_PASSWORD ?? 'user', role: 'viewer' }
  ];
  if (accounts[0].username === accounts[1].username || accounts.some(({ username, password }) =>
    !username.trim() || !password || Buffer.byteLength(password, 'utf8') > 72)) {
    throw new InitError('Seed accounts need distinct nonempty usernames and passwords of 1 to 72 bytes');
  }

  return { uri: MONGO_URL, orgId: new mongoose.Types.ObjectId(ORG_ID),
    name: env.ORG_NAME?.trim() || 'Group 28 Community Center', accounts };
}

async function initializeCollections() {
  for (const model of [orgs, users, services, clients, events]) {
    try {
      await model.createCollection();
    } catch (error) {
      if (error.code !== 48) throw error;
    }
  }
  await users.collection.createIndex({ org: 1, username: 1 }, {
    name: 'unique_org_username',
    unique: true,
    partialFilterExpression: { org: { $type: 'objectId' }, username: { $type: 'string' } }
  });
  console.log('Collections and indexes ready.');
}

async function insertIfMissing(model, filter, values) {
  try {
    const result = await model.updateOne(filter, { $setOnInsert: values }, { upsert: true, runValidators: true });
    return result.upsertedCount === 1;
  } catch (error) {
    // Another invocation may have inserted the same identity while this upsert ran.
    if (error.code === 11000 && await model.exists(filter)) return false;
    throw error;
  }
}

async function seedAccounts(orgId, accounts) {
  const incompatible = [];
  for (const { username, password, role } of accounts) {
    const filter = { org: orgId, username };
    let user = await users.findOne(filter).lean();
    let created = false;
    if (!user) {
      created = await insertIfMissing(users, filter, {
        _id: new mongoose.Types.ObjectId(), role, password: await bcrypt.hash(password, 10)
      });
      user = await users.findOne(filter).lean();
    }
    console.log('Demo ' + role + ' account: ' + (created ? 'created' : 'already existed') + '.');
    if (user?.role !== role || !(await bcrypt.compare(password, user.password || ''))) {
      incompatible.push(role);
    }
  }
  return incompatible;
}

function daysFromToday(days) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

async function seedSampleData(orgId) {
  async function installSamples(model, records, tenantField, keyField) {
    const collection = model.collection.name;
    const installed = [];
    let created = 0;
    for (const record of records) {
      const key = record[keyField];
      const hash = createHash('sha256').update(JSON.stringify([String(orgId), collection, key])).digest('hex');
      const id = new mongoose.Types.ObjectId(hash.slice(0, 24));
      const scope = { [tenantField]: orgId };
      const filter = { _id: id, ...scope };
      let match = await model.findOne(filter).select('_id').lean();
      if (!match) {
        // Reuse recognizable fixtures from the original seed without editing them.
        const legacy = await model.find({ ...scope, [keyField]: key }).select('_id').limit(2).lean();
        if (legacy.length > 1) {
          // An overlapping run can have inserted the deterministic record after our first read.
          match = legacy.find(item => item._id.equals(id));
          if (!match) throw new InitError('Ambiguous sample records in ' + collection + '; resolve duplicates before retrying');
        } else if (legacy.length === 1) {
          [match] = legacy;
        } else {
          if (await insertIfMissing(model, filter, record)) created++;
          match = { _id: id };
        }
      }
      installed.push(match);
    }
    console.log(collection + ': ' + created + ' created, ' + (records.length - created) + ' already existed.');
    return installed;
  }

  const [pantry, health, tutoring] = await installSamples(services, [
    { name: 'Food Pantry', description: 'Free groceries for families', status: 'Active', org: orgId },
    { name: 'Health Screening', description: 'Blood pressure and glucose checks', status: 'Active', org: orgId },
    { name: 'Youth Tutoring', description: 'After-school homework help', status: 'Inactive', org: orgId }
  ], 'org', 'name');

  const address = (line1, zip) => ({ line1, line2: '', city: 'Houston', county: 'Harris', zip });
  const people = await installSamples(clients, [
    { firstName: 'Maria', middleName: '', lastName: 'Garcia', email: 'maria.garcia@example.com', phoneNumber: { primary: '7135550101', alternate: '' }, address: address('101 Main St', '77004'), orgs: [orgId] },
    { firstName: 'James', middleName: 'A', lastName: 'Nguyen', email: 'james.nguyen@example.com', phoneNumber: { primary: '7135550102', alternate: '' }, address: address('202 Elm St', '77004'), orgs: [orgId] },
    { firstName: 'Aisha', middleName: '', lastName: 'Khan', email: 'aisha.khan@example.com', phoneNumber: { primary: '7135550103', alternate: '' }, address: address('303 Oak Ave', '77002'), orgs: [orgId] },
    { firstName: 'Daniel', middleName: '', lastName: 'Smith', email: 'daniel.smith@example.com', phoneNumber: { primary: '7135550104', alternate: '' }, address: address('404 Pine Rd', '77021'), orgs: [orgId] },
    { firstName: 'Sofia', middleName: 'L', lastName: 'Martinez', email: 'sofia.martinez@example.com', phoneNumber: { primary: '7135550105', alternate: '' }, address: address('505 Cedar Ln', '77002'), orgs: [orgId] }
  ], 'orgs', 'email');
  const ids = people.map((p) => p._id);

  const venue = { line1: '4800 Calhoun Rd', line2: '', city: 'Houston', county: 'Harris', zip: '77004' };
  // dates are relative to today so the dashboard (last two months) always has data
  await installSamples(events, [
    { org: orgId, name: 'Community Health Fair', description: 'Free screenings and health info', date: daysFromToday(-40), services: [health._id], address: venue, attendees: [ids[0], ids[1], ids[2]] },
    { org: orgId, name: 'Monthly Food Drive', description: 'Grocery distribution', date: daysFromToday(-12), services: [pantry._id], address: venue, attendees: [ids[0], ids[3], ids[4], ids[2]] },
    { org: orgId, name: 'Winter Resource Day', description: 'Food and health services in one place', date: daysFromToday(20), services: [pantry._id, health._id], address: venue, attendees: [ids[1]] },
    { org: orgId, name: 'Back-to-School Night', description: 'Tutoring sign-ups (no attendees yet)', date: daysFromToday(45), services: [tutoring._id], address: venue, attendees: [] }
  ], 'org', 'name');
}

async function main() {
  if (process.argv.length > 2) throw new InitError('Initialization takes no arguments. The legacy --reset option has been removed.');
  const { uri, orgId, name, accounts } = configuration(process.env);
  mongoose.set('strictQuery', false);
  await mongoose.connect(uri, { autoCreate: false, serverSelectionTimeoutMS: 5000 });
  try {
    try {
      await initializeCollections();
    } catch (error) {
      if (error.code === 11000) throw new InitError('Duplicate organization usernames prevent creation of the unique account index');
      throw error;
    }
    const created = await insertIfMissing(orgs, { _id: orgId }, { name });
    console.log('Organization: ' + (created ? 'created' : 'already existed') + '.');
    const incompatible = await seedAccounts(orgId, accounts);
    await seedSampleData(orgId);
    if (incompatible.length) {
      throw new InitError('Existing demo accounts were preserved but do not match the configured role or password: ' + incompatible.join(', '));
    }
    console.log('Database initialization complete. Both demo accounts match the configured roles and passwords.');
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(error => {
  console.error('Database initialization failed: ' +
    (error instanceof InitError ? error.message : 'could not connect or write to the configured MongoDB database'));
  process.exitCode = 1;
});
