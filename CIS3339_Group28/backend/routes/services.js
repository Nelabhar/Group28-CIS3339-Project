const express = require('express');
const { services, events } = require('../models/models');
const { requireAuth, requireRole } = require('../auth/authMiddleWare');
const withOrg = require('../auth/withOrg');
const { HttpError, requireObjectBody } = require('../middleware/errors');
const { pickFields, updateFields, route, containsText, requireObjectId } = require('./resourceFields');
const router = express.Router();
const editor = requireRole('editor');
const fields = ['name', 'description', 'status'];

router.get('/', requireAuth, route(async (req, res) => {
  res.json(await services.find(withOrg({}, req)).sort({ updatedAt: -1 }));
}));

router.get('/id/:id', requireAuth, requireObjectId, route(async (req, res) => {
  const service = await services.findOne(withOrg({ _id: req.params.id }, req));
  if (!service) throw new HttpError(404, 'Service not found');
  res.json(service);
}));

router.get('/search', requireAuth, route(async (req, res) => {
  const { searchBy } = req.query;
  if (!['name', 'description'].includes(searchBy)) throw new HttpError(400, 'invalid searchBy');
  res.json(await services.find(withOrg({ [searchBy]: containsText(req.query[searchBy]) }, req)));
}));

router.post('/', requireAuth, editor, requireObjectBody, route(async (req, res) => {
  await services.create(withOrg(pickFields(req.body, fields), req));
  res.status(200).send('New service created successfully');
}));

router.put('/update/:id', requireAuth, editor, requireObjectId, requireObjectBody, route(async (req, res) => {
  const service = await services.findOneAndUpdate(
    withOrg({ _id: req.params.id }, req), updateFields(pickFields(req.body, fields)), { runValidators: true }
  );
  if (!service) throw new HttpError(404, 'Service not found');
  res.status(201).send('Service updated successfully');
}));

router.delete('/:id', requireAuth, editor, requireObjectId, route(async (req, res) => {
  const filter = withOrg({ _id: req.params.id }, req);
  if (!(await services.exists(filter))) throw new HttpError(404, 'Service not found');
  if (await events.exists(withOrg({ services: req.params.id }, req))) {
    throw new HttpError(400, 'Service can not be deleted since it is being used by events.');
  }
  if (!(await services.findOneAndDelete(filter))) throw new HttpError(404, 'Service not found');
  res.status(200).send('Service deleted successfully');
}));

module.exports = router;
