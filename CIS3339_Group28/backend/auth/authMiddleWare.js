const jwt = require('jsonwebtoken');

const TOKEN_ALGORITHM = 'HS256';
const ROLES = ['editor', 'viewer'];

function requireAuth(req, res, next) {
  const match = /^Bearer ([^\s]+)$/i.exec(req.get('Authorization') || '');
  if (match) {
    try {
      const user = jwt.verify(match[1], process.env.JWT_SECRET, {
        algorithms: [TOKEN_ALGORITHM]
      });
      if (user && Number.isFinite(user.exp) && typeof user.orgId === 'string' &&
          /^[a-f0-9]{24}$/i.test(user.orgId) &&
          ROLES.includes(user.role)) {
        req.user = user;
        return next();
      }
    } catch {
      // Invalid signatures and expired tokens receive the same response.
    }
  }
  return res.status(401).json({ message: 'Authentication required' });
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ message: 'Authentication required' });
    if (req.user.role !== role) return res.status(403).json({ message: 'Forbidden' });
    next();
  };
}

module.exports = { requireAuth, requireRole, TOKEN_ALGORITHM, ROLES };
