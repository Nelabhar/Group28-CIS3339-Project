const { Types } = require('mongoose');

function withOrg(filter, req, membershipField = 'org') {
  // Aggregation does not cast string IDs, so use an ObjectId for every filter.
  return { ...filter, [membershipField]: new Types.ObjectId(req.user.orgId) };
}

module.exports = withOrg;
