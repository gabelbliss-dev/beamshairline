'use strict';

const server = require('../server');

module.exports = (req, res) => {
  // vercel.json routes every /api/* URL through this standard function endpoint.
  // Restore the original path so the shared server can dispatch its existing routes.
  const incoming = new URL(req.url, 'http://localhost');
  const originalPath = incoming.searchParams.get('__vercel_path');
  if (originalPath !== null) {
    incoming.searchParams.delete('__vercel_path');
    req.url = `/api/${originalPath}${incoming.search}`;
  }
  return server(req, res);
};
