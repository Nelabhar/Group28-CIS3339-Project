const express = require('express');
const { Types } = require('mongoose');
const { events, clients, services } = require('../models/models');
const { requireAuth, requireRole } = require('../auth/authMiddleWare');
const withOrg = require('../auth/withOrg');
const { HttpError, requireObjectBody } = require('../middleware/errors');
const { pickFields, addressFields, updateFields, route, containsText, isObjectId, requireObjectId } = require('./resourceFields');
const router = express.Router();
const editor = requireRole('editor');

function eventFields(body) {
  return {
    ...pickFields(body, ['name', 'date', 'description', 'services']),
    ...(Object.hasOwn(body, 'address') && { address: addressFields(body.address) })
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

function distinctReferences(ids) {
  if (!Array.isArray(ids) || !ids.every(isObjectId)) {
    throw new HttpError(400, 'Resource references must be an array of MongoDB ObjectIds');
  }
  return [...new Set(ids.map(id => id.toLowerCase()))];
}

async function checkServices(data, req) {
  if (!Object.hasOwn(data, 'services')) return;
  const ids = distinctReferences(data.services);
  const count = await services.countDocuments(withOrg({ _id: { $in: ids } }, req));
  if (count !== ids.length) throw new HttpError(404, 'Service not found');
}

router.get('/', requireAuth, route(async (req, res) => {
  await sendEvents({}, req, res);
}));

router.get('/id/:id', requireAuth, requireObjectId, route(async (req, res) => {
  const event = await events.findOne(withOrg({ _id: req.params.id }, req)).lean();
  if (!event) throw new HttpError(404, 'Event not found');
  const [visible] = await visibleEvents([event], req);
  res.json(visible);
}));

router.get('/search', requireAuth, route(async (req, res) => {
  const { searchBy, name, eventDate } = req.query;
  if (searchBy === 'name') return sendEvents({ name: containsText(name) }, req, res);
  if (searchBy === 'date' && typeof eventDate === 'string') return sendEvents({ date: eventDate }, req, res);
  throw new HttpError(400, 'invalid searchBy or event date');
}));

async function clientEvents(req, res, registered) {
  const id = req.params.id;
  if (!(await clients.exists(withOrg({ _id: id }, req, 'orgs')))) throw new HttpError(404, 'Client not found');
  await sendEvents({ attendees: registered ? id : { $nin: [id] } }, req, res);
}

router.get('/client/:id', requireAuth, requireObjectId, route(async (req, res) => clientEvents(req, res, true)));
router.get('/client/:id/not-registered', requireAuth, requireObjectId, route(async (req, res) => clientEvents(req, res, false)));

router.get('/attendees/:id', requireAuth, requireObjectId, route(async (req, res) => {
  const event = await events.findOne(withOrg({ _id: req.params.id }, req)).select('attendees');
  if (!event) throw new HttpError(404, 'Event not found');
  const attendees = await clients.find(withOrg({ _id: { $in: event.attendees ?? [] } }, req, 'orgs')).lean();
  res.json(attendees.map(client => ({ ...client, orgs: [req.user.orgId] })));
}));

router.get('/service/:id', requireAuth, requireObjectId, route(async (req, res) => {
  const id = req.params.id;
  if (!(await services.exists(withOrg({ _id: id }, req)))) throw new HttpError(404, 'Service not found');
  res.json(await events.find(withOrg({ services: id }, req)).select('_id name date address.line1').lean());
}));

router.get('/attendance', requireAuth, route(async (req, res) => {
  const twoMonthsAgo = new Date();
  twoMonthsAgo.setMonth(twoMonthsAgo.getMonth() - 2);
  const records = await events.find(withOrg({ date: { $gte: twoMonthsAgo } }, req)).sort({ date: 1 }).lean();
  res.json(await visibleEvents(records, req));
}));

router.post('/', requireAuth, editor, requireObjectBody, route(async (req, res) => {
  const data = eventFields(req.body);
  await checkServices(data, req);
  if (Object.hasOwn(req.body, 'attendees')) {
    const attendees = distinctReferences(req.body.attendees);
    const count = await clients.countDocuments(withOrg({ _id: { $in: attendees } }, req, 'orgs'));
    if (count !== attendees.length) throw new HttpError(404, 'Client not found');
    data.attendees = attendees;
  }
  await events.create(withOrg(data, req));
  res.status(200).send('New event created successfully');
}));

router.put('/update/:id', requireAuth, editor, requireObjectId, requireObjectBody, route(async (req, res) => {
  const data = eventFields(req.body);
  await checkServices(data, req);
  // The frontend sends the entire event. Attendance changes go through registration routes.
  const event = await events.findOneAndUpdate(
    withOrg({ _id: req.params.id }, req), updateFields(data), { runValidators: true }
  );
  if (!event) throw new HttpError(404, 'Event not found');
  res.status(200).send('Event updated successfully');
}));

async function changeAttendance(req, res, register) {
  const { event, client } = req.query;
  if (!isObjectId(event) || !isObjectId(client)) {
    throw new HttpError(400, 'Event and client must be valid MongoDB ObjectIds');
  }
  if (!(await clients.exists(withOrg({ _id: client }, req, 'orgs')))) {
    throw new HttpError(404, 'Event or client not found');
  }

  const filter = withOrg({ _id: event }, req);
  const clientId = new Types.ObjectId(client);
  const update = register ? { $addToSet: { attendees: clientId } } : { $pull: { attendees: clientId } };
  // The atomic operation returns the state just before this request's write.
  const prior = await events.findOneAndUpdate(filter, update, { returnDocument: 'before' })
    .select('attendees').lean();
  if (!prior) throw new HttpError(404, 'Event or client not found');
  const wasRegistered = (prior.attendees ?? []).some(id => String(id) === String(clientId));
  if (register && wasRegistered) return res.json({ message: 'Already registered' });
  if (!register && !wasRegistered) return res.json({ message: 'Not registered' });
  res.json({ eventId: prior._id, clientId });
}

router.put('/register', requireAuth, editor, route(async (req, res) => changeAttendance(req, res, true)));
router.put('/deregister', requireAuth, editor, route(async (req, res) => changeAttendance(req, res, false)));

router.delete('/:id', requireAuth, editor, requireObjectId, route(async (req, res) => {
  const filter = withOrg({ _id: req.params.id }, req);
  if (await events.findOneAndDelete({ ...filter, 'attendees.0': { $exists: false } })) {
    return res.status(200).send('Event deleted successfully');
  }
  if (!(await events.exists(filter))) throw new HttpError(404, 'Event not found');
  throw new HttpError(400, "Event has attendees and can't be deleted.");
}));

module.exports = router;
