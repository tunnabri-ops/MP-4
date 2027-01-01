'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const core = require('./core');
const proc = require('./proc');

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function createServer() {
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(indexHtml);
      }
      if (url.pathname === '/api/system') return sendJson(res, 200, proc.systemMetrics());
      if (url.pathname === '/api/processes') {
        const limit = Math.min(200, Number(url.searchParams.get('limit')) || 30);
        const sort = url.searchParams.get('sort') || 'rss';
        const filter = url.searchParams.get('filter') || '';
        return sendJson(res, 200, {
          processes: core.sortProcesses(proc.listProcesses(), sort, limit, filter),
        });
      }
      const detail = /^\/api\/process\/(\d+)$/.exec(url.pathname);
      if (detail) return sendJson(res, 200, proc.processDetail(Number(detail[1])));
      return sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      return sendJson(res, 400, { error: String(err.message || err) });
    }
  });
}

function serve(port = 8080) {
  const server = createServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`MP-4 dashboard: http://127.0.0.1:${port}`);
  });
  return server;
}

module.exports = { createServer, serve };
