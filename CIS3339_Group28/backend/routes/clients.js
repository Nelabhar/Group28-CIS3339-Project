const express = require('express');
const { clients, events } = require('../models/models');
const { requireAuth, requireRole } = require('../auth/authMiddleWare');
const withOrg = require('../auth/withOrg');
const { HttpError, requireObjectBody } = require('../middleware/errors');
const { pickFields, addressFields, updateFields, route, containsText, requireObjectId } = require('./resourceFields');
const router = express.Router();
const editor = requireRole('editor');

function clientFields(body) {
  return {
    ...pickFields(body, ['firstName', 'middleName', 'lastName', 'email']),
    ...(Object.hasOwn(body, 'phoneNumber') && { phoneNumber: pickFields(body.phoneNumber, ['primary', 'alternate']) }),
    ...(Object.hasOwn(body, 'address') && { address: addressFields(body.address) })
  };
}

function visibleClient(client, req) {
  return { ...client, orgs: [req.user.orgId] };
}

// Shared client attributes are global. Only an exclusively owned client may be edited or deleted.
function ownedClient(req) {
  return withOrg({ _id: req.params.id, 'orgs.1': { $exists: false } }, req, 'orgs');
}

router.get('/', requireAuth, route(async (req, res) => {
  const records = await clients.find(withOrg({}, req, 'orgs')).lean();
  res.json(records.map(client => visibleClient(client, req)));
}));

router.get('/id/:id', requireAuth, requireObjectId, route(async (req, res) => {
  const client = await clients.findOne(withOrg({ _id: req.params.id }, req, 'orgs')).lean();
  if (!client) throw new HttpError(404, 'Client not found');
  res.json(visibleClient(client, req));
}));

router.get('/search', requireAuth, route(async (req, res) => {
  const { searchBy, firstName, lastName, phoneNumber } = req.query;
  const filter = {};
  if (searchBy === 'name') {
    if (firstName) filter.firstName = containsText(firstName);
    if (lastName) filter.lastName = containsText(lastName);
  } else if (searchBy === 'number') {
    if (phoneNumber) filter['phoneNumber.primary'] = containsText(phoneNumber);
  } else {
    throw new HttpError(400, 'invalid searchBy');
  }
  const records = await clients.find(withOrg(filter, req, 'orgs')).lean();
  res.json(records.map(client => visibleClient(client, req)));
}));

router.get('/byzip', requireAuth, route(async (req, res) => {
  const data = await clients.aggregate([
    { $match: withOrg({ 'address.zip': { $exists: true, $ne: '' } }, req, 'orgs') },
    { $group: { _id: '$address.zip', count: { $sum: 1 } } }
  ]);
  res.json(data);
}));

router.post('/', requireAuth, editor, requireObjectBody, route(async (req, res) => {
  const { orgs } = withOrg({}, req, 'orgs');
  await clients.create({ ...clientFields(req.body), orgs: [orgs] });
  res.status(200).send('New client created successfully');
}));

router.put('/update/:id', requireAuth, editor, requireObjectId, requireObjectBody, route(async (req, res) => {
  const client = await clients.findOneAndUpdate(
    ownedClient(req), updateFields(clientFields(req.body)), { runValidators: true }
  );
  if (!client) throw new HttpError(404, 'Client not found or shared with another organization');
  res.status(201).send('Client updated successfully');
}));

router.delete('/:id', requireAuth, editor, requireObjectId, route(async (req, res) => {
  const filter = ownedClient(req);
  if (!(await clients.exists(filter))) throw new HttpError(404, 'Client not found or shared with another organization');
  if (await events.exists(withOrg({ attendees: req.params.id }, req))) {
    throw new HttpError(406, "Client is signed up for events and can't be deleted.");
  }
  if (!(await clients.findOneAndDelete(filter))) throw new HttpError(404, 'Client not found');
  res.status(200).send('Client deleted successfully');
}));

module.exports = router;
