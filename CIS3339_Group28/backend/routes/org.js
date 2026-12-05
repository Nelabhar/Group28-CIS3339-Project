const express = require('express');
const { orgs } = require('../models/models');
const { HttpError } = require('../middleware/errors');
const { route } = require('./resourceFields');
const router = express.Router();

router.get('/', route(async (req, res) => {
  const organization = await orgs.findById(process.env.ORG_ID).select('name');
  if (!organization) throw new HttpError(404, 'Organization not found');
  res.json(organization.name);
}));

module.exports = router;
