const express = require('express');
const { Types } = require('mongoose');
const { events, clients, services } = require('../models/models');
const { requireAuth, requireRole } = require('../auth/authMiddleWare');
const withOrg = require('../auth/withOrg');
const { pickFields, addressFields, route, containsText } = require('./resourceFields');
const router = express.Router();
const editor = requireRole('editor');

router.use(requireAuth);

function isId(value) {
  return typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
}

function eventFields(body) {
  return {
    ...pickFields(body, ['name', 'date', 'description', 'services']),
    ...(body.address && { address: addressFields(body.address) })
  };
}

async function visibleEvents(records, req) {
  if (!records.length) return records;

  // Older event records may contain references outside the event's organization.
  const attendeeIds = records.flatMap(event => event.attendees ?? []);
  const serviceIds = records.flatMap(event => event.services ?? []);
  const [visibleClients, visibleServices] = await Promise.all([
    clients.find(withOrg({ _id: { $in: attendeeIds } }, req, 'orgs')).select('_id').lean(),
    services.find(withOrg({ _id: { $in: serviceIds } }, req)).select('_id').lean()
  ]);
  const allowedClients = new Set(visibleClients.map(client => String(client._id)));
  const allowedServices = new Set(visibleServices.map(service => String(service._id)));
  return records.map(event => ({
    ...event,
    attendees: (event.attendees ?? []).filter(id => allowedClients.has(String(id))),
    services: (event.services ?? []).filter(id => allowedServices.has(String(id)))
  }));
}

async function sendEvents(query, req, res) {
  res.json(await visibleEvents(await events.find(withOrg(query, req)).sort({ date: -1 }).lean(), req));
}

async function validReferences(ids, model, req, membershipField) {
  if (!Array.isArray(ids) || !ids.every(isId)) return false;
  const distinct = [...new Set(ids.map(id => id.toLowerCase()))];
  return (await model.countDocuments(withOrg({ _id: { $in: distinct } }, req, membershipField))) === distinct.length;
}

router.get('/', route(async (req, res) => {
  await sendEvents({}, req, res);
}));

router.get('/id/:id', route(async (req, res) => {
  const event = await events.findOne(withOrg({ _id: req.params.id }, req)).lean();
  if (!event) return res.status(404).send('Event not found');
  const [visible] = await visibleEvents([event], req);
  res.json(visible);
}));

router.get('/search', route(async (req, res) => {
  const { searchBy, name, eventDate } = req.query;
  if (searchBy === 'name') return sendEvents({ name: containsText(name) }, req, res);
  if (searchBy === 'date' && typeof eventDate === 'string') return sendEvents({ date: eventDate }, req, res);
  res.status(400).send('invalid searchBy or event date');
}));

async function clientEvents(req, res, registered) {
  const id = req.params.id;
  if (!(await clients.exists(withOrg({ _id: id }, req, 'orgs')))) return res.status(404).send('Client not found');
  await sendEvents({ attendees: registered ? id : { $nin: [id] } }, req, res);
}

router.get('/client/:id', route(async (req, res) => clientEvents(req, res, true)));
router.get('/client/:id/not-registered', route(async (req, res) => clientEvents(req, res, false)));

router.get('/attendees/:id', route(async (req, res) => {
  const event = await events.findOne(withOrg({ _id: req.params.id }, req)).select('attendees');
  if (!event) return res.status(404).send('Event not found');
  const attendees = await clients.find(withOrg({ _id: { $in: event.attendees ?? [] } }, req, 'orgs')).lean();
  res.json(attendees.map(client => ({ ...client, orgs: [req.user.orgId] })));
}));

router.get('/service/:id', route(async (req, res) => {
  const id = req.params.id;
  if (!(await services.exists(withOrg({ _id: id }, req)))) return res.status(404).send('Service not found');
  res.json(await events.find(withOrg({ services: id }, req)).select('_id name date address.line1').lean());
}));

router.get('/attendance', route(async (req, res) => {
  const twoMonthsAgo = new Date();
  twoMonthsAgo.setMonth(twoMonthsAgo.getMonth() - 2);
  const records = await events.find(withOrg({ date: { $gte: twoMonthsAgo } }, req)).sort({ date: 1 }).lean();
  res.json(await visibleEvents(records, req));
}));

router.post('/', editor, route(async (req, res) => {
  const data = eventFields(req.body);
  if ('services' in data && !(await validReferences(data.services, services, req))) {
    return res.status(404).send('Service not found');
  }
  if (Object.hasOwn(req.body, 'attendees')) {
    if (!(await validReferences(req.body.attendees, clients, req, 'orgs'))) return res.status(404).send('Client not found');
    data.attendees = req.body.attendees;
  }
  await events.create(withOrg(data, req));
  res.status(200).send('New event created successfully');
}));

router.put('/update/:id', editor, route(async (req, res) => {
  const data = eventFields(req.body);
  if ('services' in data && !(await validReferences(data.services, services, req))) {
    return res.status(404).send('Service not found');
  }
  // The frontend sends the entire event. Attendance changes go through registration routes.
  const event = await events.findOneAndUpdate(withOrg({ _id: req.params.id }, req), data, { runValidators: true });
  if (!event) return res.status(404).send('Event not found');
  res.status(200).send('Event updated successfully');
}));

async function changeAttendance(req, res, register) {
  const { event, client } = req.query;
  if (!isId(event) || !isId(client)) return res.status(404).send('Event or client not found');
  if (!(await clients.exists(withOrg({ _id: client }, req, 'orgs')))) {
    return res.status(404).send('Event or client not found');
  }

  const filter = withOrg({ _id: event }, req);
  const clientId = new Types.ObjectId(client);
  const update = register ? { $addToSet: { attendees: clientId } } : { $pull: { attendees: clientId } };
  const prior = await events.findOneAndUpdate(filter, update).select('attendees');
  if (!prior) return res.status(404).send('Event or client not found');
  if (register && (prior.attendees ?? []).some(id => String(id) === String(clientId))) {
    return res.status(400).send('Client already added to event');
  }
  res.send(register ? 'Client added to event' : 'Client deregistered with event');
}

router.put('/register', editor, route(async (req, res) => changeAttendance(req, res, true)));
router.put('/deregister', editor, route(async (req, res) => changeAttendance(req, res, false)));

router.delete('/:id', editor, route(async (req, res) => {
  const filter = withOrg({ _id: req.params.id }, req);
  if (await events.findOneAndDelete({ ...filter, 'attendees.0': { $exists: false } })) {
    return res.status(200).send('Event deleted successfully');
  }
  if (!(await events.exists(filter))) return res.status(404).send('Event not found');
  res.status(400).send("Event has attendees and can't be deleted.");
}));

module.exports = router;
