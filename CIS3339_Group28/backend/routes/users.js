const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { users } = require('../models/models');
const { TOKEN_ALGORITHM, ROLES } = require('../auth/authMiddleWare');
const router = express.Router();

// Use the seed's bcrypt work factor when a username is absent as well.
const dummyHash = bcrypt.hashSync('unused login timing placeholder', 10);

router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  const invalid = () => res.status(400).json({ message: 'Invalid username or password' });
  if (typeof username !== 'string' || typeof password !== 'string') return invalid();

  try {
    const user = await users.findOne({ username, org: process.env.ORG_ID });
    const isMatch = await bcrypt.compare(password, user?.password || dummyHash);
    if (!user?.org || !isMatch || !ROLES.includes(user.role)) return invalid();

    const token = jwt.sign(
      { name: user.username, role: user.role, orgId: user.org.toString() },
      process.env.JWT_SECRET,
      { algorithm: TOKEN_ALGORITHM, expiresIn: '30d' }
    );
    return res.json({ token });
  } catch {
    return res.status(500).send('Server error');
  }
});

module.exports = router;
