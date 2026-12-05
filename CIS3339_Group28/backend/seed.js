// Seed script: prepares the MongoDB database so the app can be used right away.
//
//   npm run seed           -> creates the org and the two login accounts, and adds
//                             sample services/clients/events if the database has none
//   npm run seed -- --reset -> same, but first deletes this org's services, clients and events
//
// It is safe to run more than once: the org and the users are updated in place
// (upsert) instead of being duplicated.
//
// Login accounts created (all lowercase):
//   admin / admin  -> role "editor" (can add, edit and delete)
//   user  / user   -> role "viewer" (read only)

require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const { orgs, users, services, clients, events } = require('./models/models');

const { MONGO_URL, ORG_ID } = process.env;
const ORG_NAME = process.env.ORG_NAME || 'Group 28 Community Center';
const RESET = process.argv.includes('--reset');

// the two accounts required for grading
const ACCOUNTS = [
  { username: 'admin', password: 'admin', role: 'editor' },
  { username: 'user', password: 'user', role: 'viewer' }
];

// returns a date that is `days` away from today (negative = in the past)
function daysFromToday(days) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

async function seedOrgAndUsers(orgId) {
  // organization (the backend reads its name from here for the page header)
  await orgs.updateOne({ _id: orgId }, { $set: { name: ORG_NAME } }, { upsert: true });
  console.log(`Org ready: "${ORG_NAME}" (${orgId})`);

  // login accounts, with bcrypt-hashed passwords (plain passwords are never stored)
  for (const account of ACCOUNTS) {
    const hash = await bcrypt.hash(account.password, 10);
    const existing = await users.findOne({ username: account.username, org: orgId });
    if (existing) {
      await users.updateOne(
        { _id: existing._id },
        { $set: { password: hash, role: account.role } }
      );
    } else {
      await users.create({
        _id: new mongoose.Types.ObjectId(),
        username: account.username,
        password: hash,
        role: account.role,
        org: orgId
      });
    }
    console.log(`User ready: ${account.username} (${account.role})`);
  }
}

async function seedSampleData(orgId) {
  if (RESET) {
    await Promise.all([
      services.deleteMany({ org: orgId }),
      clients.deleteMany({ orgs: orgId }),
      events.deleteMany({ org: orgId })
    ]);
    console.log('Removed existing services, clients and events for this org');
  }

  const alreadyHasData =
    (await services.countDocuments({ org: orgId })) > 0 ||
    (await clients.countDocuments({ orgs: orgId })) > 0 ||
    (await events.countDocuments({ org: orgId })) > 0;
  if (alreadyHasData) {
    console.log('Sample data skipped: the database already has services/clients/events');
    return;
  }

  const [pantry, health, tutoring] = await services.insertMany([
    { name: 'Food Pantry', description: 'Free groceries for families', status: 'Active', org: orgId },
    { name: 'Health Screening', description: 'Blood pressure and glucose checks', status: 'Active', org: orgId },
    { name: 'Youth Tutoring', description: 'After-school homework help', status: 'Inactive', org: orgId }
  ]);

  const address = (line1, zip) => ({ line1, line2: '', city: 'Houston', county: 'Harris', zip });
  const people = await clients.insertMany([
    { firstName: 'Maria', middleName: '', lastName: 'Garcia', email: 'maria.garcia@example.com', phoneNumber: { primary: '7135550101', alternate: '' }, address: address('101 Main St', '77004'), orgs: [orgId] },
    { firstName: 'James', middleName: 'A', lastName: 'Nguyen', email: 'james.nguyen@example.com', phoneNumber: { primary: '7135550102', alternate: '' }, address: address('202 Elm St', '77004'), orgs: [orgId] },
    { firstName: 'Aisha', middleName: '', lastName: 'Khan', email: 'aisha.khan@example.com', phoneNumber: { primary: '7135550103', alternate: '' }, address: address('303 Oak Ave', '77002'), orgs: [orgId] },
    { firstName: 'Daniel', middleName: '', lastName: 'Smith', email: 'daniel.smith@example.com', phoneNumber: { primary: '7135550104', alternate: '' }, address: address('404 Pine Rd', '77021'), orgs: [orgId] },
    { firstName: 'Sofia', middleName: 'L', lastName: 'Martinez', email: 'sofia.martinez@example.com', phoneNumber: { primary: '7135550105', alternate: '' }, address: address('505 Cedar Ln', '77002'), orgs: [orgId] }
  ]);
  const ids = people.map((p) => p._id);

  const venue = { line1: '4800 Calhoun Rd', line2: '', city: 'Houston', county: 'Harris', zip: '77004' };
  // dates are relative to today so the dashboard (last two months) always has data
  await events.insertMany([
    { org: orgId, name: 'Community Health Fair', description: 'Free screenings and health info', date: daysFromToday(-40), services: [health._id], address: venue, attendees: [ids[0], ids[1], ids[2]] },
    { org: orgId, name: 'Monthly Food Drive', description: 'Grocery distribution', date: daysFromToday(-12), services: [pantry._id], address: venue, attendees: [ids[0], ids[3], ids[4], ids[2]] },
    { org: orgId, name: 'Winter Resource Day', description: 'Food and health services in one place', date: daysFromToday(20), services: [pantry._id, health._id], address: venue, attendees: [ids[1]] },
    { org: orgId, name: 'Back-to-School Night', description: 'Tutoring sign-ups (no attendees yet)', date: daysFromToday(45), services: [tutoring._id], address: venue, attendees: [] }
  ]);

  console.log(`Sample data added: 3 services, ${people.length} clients, 4 events`);
}

async function main() {
  if (!MONGO_URL || !ORG_ID) {
    console.error('Missing MONGO_URL or ORG_ID. Create backend/.env first (see .env.example).');
    process.exit(1);
  }
  if (!mongoose.Types.ObjectId.isValid(ORG_ID) || String(ORG_ID).length !== 24) {
    console.error('ORG_ID must be a 24-character hex id, e.g. 64e0380b3cc28d087655693b');
    process.exit(1);
  }

  mongoose.set('strictQuery', false);
  await mongoose.connect(MONGO_URL);
  console.log('Connected to MongoDB');

  const orgId = new mongoose.Types.ObjectId(ORG_ID);
  await seedOrgAndUsers(orgId);
  await seedSampleData(orgId);

  await mongoose.disconnect();
  console.log('Done. Log in with admin/admin (editor) or user/user (viewer).');
}

main().catch(async (err) => {
  console.error('Seeding failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
