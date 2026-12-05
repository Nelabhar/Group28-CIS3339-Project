const express = require('express');
const { services, events } = require('../models/models');
const { requireAuth, requireRole } = require('../auth/authMiddleWare');
const withOrg = require('../auth/withOrg');
const { pickFields, route, containsText } = require('./resourceFields');
const router = express.Router();
const editor = requireRole('editor');
const fields = ['name', 'description', 'status'];

router.use(requireAuth);

router.get('/', route(async (req, res) => {
  res.json(await services.find(withOrg({}, req)).sort({ updatedAt: -1 }));
}));

router.get('/id/:id', route(async (req, res) => {
  const service = await services.findOne(withOrg({ _id: req.params.id }, req));
  if (!service) return res.status(404).send('Service not found');
  res.json(service);
}));

router.get('/search', route(async (req, res) => {
  const { searchBy } = req.query;
  if (!['name', 'description'].includes(searchBy)) return res.status(400).send('invalid searchBy');
  res.json(await services.find(withOrg({ [searchBy]: containsText(req.query[searchBy]) }, req)));
}));

router.post('/', editor, route(async (req, res) => {
  await services.create(withOrg(pickFields(req.body, fields), req));
  res.status(200).send('New service created successfully');
}));

router.put('/update/:id', editor, route(async (req, res) => {
  const service = await services.findOneAndUpdate(
    withOrg({ _id: req.params.id }, req), pickFields(req.body, fields), { runValidators: true }
  );
  if (!service) return res.status(404).send('Service not found');
  res.status(201).send('Service updated successfully');
}));

router.delete('/:id', editor, route(async (req, res) => {
  const filter = withOrg({ _id: req.params.id }, req);
  if (!(await services.exists(filter))) return res.status(404).send('Service not found');
  if (await events.exists(withOrg({ services: req.params.id }, req))) {
    return res.status(400).send('Service can not be deleted since it is being used by events.');
  }
  if (!(await services.findOneAndDelete(filter))) return res.status(404).send('Service not found');
  res.status(200).send('Service deleted successfully');
}));

module.exports = router;
