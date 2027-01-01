'use strict';

// Minimal MCP stdio server (JSON-RPC 2.0, newline-delimited).
const readline = require('node:readline');
const core = require('./core');
const proc = require('./proc');

const TOOLS = [
  {
    name: 'system_metrics',
    description: 'System memory, load average, uptime and process count for this machine.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'top_processes',
    description: 'Processes using the most resident memory (RSS), optionally filtered by name.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'How many processes (default 15)' },
        filter: { type: 'string', description: 'Substring of the process name, or a pid' },
      },
    },
  },
  {
    name: 'process_detail',
    description: 'Detail for one pid: RSS, virtual size, swap, threads, command line and memory-map summary (Linux).',
    inputSchema: {
      type: 'object',
      properties: { pid: { type: 'number' } },
      required: ['pid'],
    },
  },
  {
    name: 'memory_growth',
    description: 'Take two snapshots a few seconds apart and report which processes grew (leak hunt).',
    inputSchema: {
      type: 'object',
      properties: { seconds: { type: 'number', description: 'Gap between snapshots, 1-30 (default 3)' } },
    },
  },
];

async function callTool(name, args = {}) {
  if (name === 'system_metrics') return proc.systemMetrics();
  if (name === 'top_processes') {
    return { processes: core.sortProcesses(proc.listProcesses(), 'rss', args.limit || 15, args.filter || '') };
  }
  if (name === 'process_detail') return proc.processDetail(args.pid);
  if (name === 'memory_growth') {
    const seconds = Math.min(30, Math.max(1, Number(args.seconds) || 3));
    const before = proc.takeSnapshot();
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    return core.diffSnapshots(before, proc.takeSnapshot());
  }
  throw new Error(`unknown tool: ${name}`);
}

function runMcp(input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const reply = (result) => output.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\n`);
    const replyError = (message) =>
      output.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message } })}\n`);
    try {
      if (msg.method === 'initialize') {
        reply({
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'mp-4', version: '1.0.0' },
        });
      } else if (msg.method === 'tools/list') {
        reply({ tools: TOOLS });
      } else if (msg.method === 'tools/call') {
        const data = await callTool(msg.params.name, msg.params.arguments || {});
        reply({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
      } else if (msg.id !== undefined) {
        replyError(`unknown method: ${msg.method}`);
      }
    } catch (err) {
      if (msg.id !== undefined) replyError(String(err.message || err));
    }
  });
}

module.exports = { TOOLS, callTool, runMcp };
