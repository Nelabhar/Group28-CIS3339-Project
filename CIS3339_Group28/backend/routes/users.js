const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { users } = require('../models/models');
const { TOKEN_ALGORITHM, ROLES } = require('../auth/authMiddleWare');
const { HttpError, requireObjectBody } = require('../middleware/errors');
const { route } = require('./resourceFields');
const router = express.Router();

// Use the seed's bcrypt work factor when a username is absent as well.
const dummyHash = bcrypt.hashSync('unused login timing placeholder', 10);

router.post('/login', requireObjectBody, route(async (req, res) => {
  const { username, password } = req.body;
  const invalid = () => new HttpError(400, 'Invalid username or password');
  if (typeof username !== 'string' || typeof password !== 'string') throw invalid();

  const user = await users.findOne({ username, org: process.env.ORG_ID });
  const isMatch = await bcrypt.compare(password, user?.password || dummyHash);
  if (!user?.org || !isMatch || !ROLES.includes(user.role)) throw invalid();

  const token = jwt.sign(
    { name: user.username, role: user.role, orgId: user.org.toString() },
    process.env.JWT_SECRET,
    { algorithm: TOKEN_ALGORITHM, expiresIn: '30d' }
  );
  res.json({ token });
}));

module.exports = router;
