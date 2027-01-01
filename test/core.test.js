'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/core');
const proc = require('../src/proc');
const { createServer } = require('../src/server');
const mcp = require('../src/mcp');
const { parseArgs } = require('../src/cli');

const MAPS = [
  '55c100000000-55c100021000 r-xp 00000000 08:01 1234 /usr/bin/node',
  '55c100221000-55c100222000 r--p 00021000 08:01 1234 /usr/bin/node',
  '55c100500000-55c100900000 rw-p 00000000 00:00 0 [heap]',
  '7f0000000000-7f0000100000 rw-p 00000000 00:00 0',
  '7ffd00000000-7ffd00210000 rw-p 00000000 00:00 0 [stack]',
  '7ffd00210000-7ffd00213000 r-xp 00000000 00:00 0 [vdso]',
  'garbage line',
].join('\n');

test('formatBytes scales units', () => {
  assert.equal(core.formatBytes(0), '0 B');
  assert.equal(core.formatBytes(512), '512 B');
  assert.equal(core.formatBytes(1536), '1.5 KiB');
  assert.equal(core.formatBytes(5 * 1024 ** 3), '5.0 GiB');
  assert.equal(core.formatBytes(-1), '0 B');
});

test('parseMaps reads regions and skips junk', () => {
  const regions = core.parseMaps(MAPS);
  assert.equal(regions.length, 6);
  assert.equal(regions[0].path, '/usr/bin/node');
  assert.equal(regions[0].size, 0x21000);
  assert.equal(regions[3].path, '');
});

test('categoriseRegion classifies paths', () => {
  assert.equal(core.categoriseRegion({ path: '[heap]' }), 'heap');
  assert.equal(core.categoriseRegion({ path: '[stack:123]' }), 'stack');
  assert.equal(core.categoriseRegion({ path: '[vdso]' }), 'kernel');
  assert.equal(core.categoriseRegion({ path: '/lib/libc.so' }), 'file');
  assert.equal(core.categoriseRegion({ path: '' }), 'anonymous');
});

test('summarizeMaps totals and groups', () => {
  const s = core.summarizeMaps(core.parseMaps(MAPS));
  assert.equal(s.regions, 6);
  assert.equal(s.byCategory.heap.bytes, 0x400000);
  assert.equal(s.byCategory.file.regions, 2);
  assert.ok(s.writableBytes > 0);
  assert.ok(s.executableBytes > 0);
  assert.equal(s.topPaths[0].path, '[heap]');
});

test('parseKeyValueKb converts kB to bytes', () => {
  const out = core.parseKeyValueKb('VmRSS:\t  102400 kB\nThreads:\t7\nName:\tnode\n');
  assert.equal(out.VmRSS, 102400 * 1024);
  assert.equal(out.Threads, 7);
  assert.equal(out.Name, 'node');
});

test('parseStat handles comm with spaces and parens', () => {
  const line = '42 (my (odd) proc) S 1 42 42 0 -1 4194304 100 0 0 0 10 5 0 0 20 0 3 0 999 50000000 2500';
  const stat = core.parseStat(line);
  assert.equal(stat.pid, 42);
  assert.equal(stat.comm, 'my (odd) proc');
  assert.equal(stat.ppid, 1);
  assert.equal(stat.numThreads, 3);
  assert.equal(stat.rssPages, 2500);
});

test('parseStat rejects junk', () => {
  assert.equal(core.parseStat('nonsense'), null);
});

test('parsePsOutput reads ps rows', () => {
  const rows = core.parsePsOutput('  101     1  2.5  204800 /usr/bin/node\n  202     1  0.0    1024 bash\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].rssBytes, 204800 * 1024);
  assert.equal(rows[0].cpuPercent, 2.5);
});

test('sortProcesses sorts, filters and limits', () => {
  const list = [
    { pid: 1, comm: 'alpha', rssBytes: 10, cpuPercent: 1 },
    { pid: 2, comm: 'beta', rssBytes: 30, cpuPercent: 9 },
    { pid: 3, comm: 'alphabet', rssBytes: 20, cpuPercent: 5 },
  ];
  assert.deepEqual(core.sortProcesses(list, 'rss', 2).map((p) => p.pid), [2, 3]);
  assert.deepEqual(core.sortProcesses(list, 'cpu', 3).map((p) => p.pid), [2, 3, 1]);
  assert.deepEqual(core.sortProcesses(list, 'rss', 10, 'alpha').map((p) => p.pid), [3, 1]);
  assert.deepEqual(core.sortProcesses(list, 'rss', 10, '2').map((p) => p.pid), [2]);
});

test('systemSummary computes used percent', () => {
  const s = core.systemSummary({
    totalBytes: 1000, freeBytes: 250, loadAverage: [1.234, 0.5, 0.1],
    uptimeSeconds: 3661.6, cpuCount: 4, platform: 'linux x64',
  });
  assert.equal(s.usedBytes, 750);
  assert.equal(s.usedPercent, 75);
  assert.deepEqual(s.loadAverage, [1.23, 0.5, 0.1]);
  assert.equal(s.uptimeSeconds, 3662);
});

test('diffSnapshots finds growth, starts and exits', () => {
  const before = { takenAt: 1000, processes: [
    { pid: 1, comm: 'a', rssBytes: 100 },
    { pid: 2, comm: 'b', rssBytes: 200 },
    { pid: 3, comm: 'c', rssBytes: 300 },
  ] };
  const after = { takenAt: 11000, processes: [
    { pid: 1, comm: 'a', rssBytes: 400 },
    { pid: 2, comm: 'b', rssBytes: 200 },
    { pid: 4, comm: 'd', rssBytes: 50 },
  ] };
  const diff = core.diffSnapshots(before, after);
  assert.equal(diff.secondsBetween, 10);
  assert.deepEqual(diff.grown.map((g) => [g.pid, g.deltaBytes]), [[1, 300]]);
  assert.deepEqual(diff.started.map((p) => p.pid), [4]);
  assert.deepEqual(diff.exited.map((p) => p.pid), [3]);
  assert.equal(diff.totalDeltaBytes, 300);
});

test('listProcesses returns this process with RSS', () => {
  const list = proc.listProcesses();
  assert.ok(list.length > 0);
  const self = list.find((p) => p.pid === process.pid);
  assert.ok(self, 'own pid listed');
  assert.ok(self.rssBytes > 0);
});

test('processDetail describes this process', () => {
  const detail = proc.processDetail(process.pid);
  assert.equal(detail.pid, process.pid);
  assert.ok(detail.rssBytes > 0);
  if (process.platform === 'linux') {
    assert.ok(detail.maps.regions > 0);
    assert.ok(detail.maps.totalBytes >= detail.rssBytes / 2);
  }
});

test('processDetail rejects bad pids', () => {
  assert.throws(() => proc.processDetail('abc'), /invalid pid/);
  assert.throws(() => proc.processDetail(99999999), /no such process/);
});

test('systemMetrics is coherent', () => {
  const s = proc.systemMetrics();
  assert.ok(s.totalBytes > 0);
  assert.ok(s.usedPercent >= 0 && s.usedPercent <= 100);
  assert.ok(s.processCount > 0);
});

test('takeSnapshot captures processes', () => {
  const snap = proc.takeSnapshot();
  assert.ok(snap.takenAt > 0);
  assert.ok(snap.processes.some((p) => p.pid === process.pid));
});

test('parseArgs separates flags', () => {
  const { positional, flags } = parseArgs(['123', '--json', '--limit', '5']);
  assert.deepEqual(positional, ['123']);
  assert.equal(flags.json, true);
  assert.equal(flags.limit, '5');
});

test('MCP tools list and system_metrics call', async () => {
  assert.equal(mcp.TOOLS.length, 4);
  const data = await mcp.callTool('system_metrics');
  assert.ok(data.totalBytes > 0);
  const top = await mcp.callTool('top_processes', { limit: 3 });
  assert.ok(top.processes.length <= 3);
  await assert.rejects(() => mcp.callTool('nope'), /unknown tool/);
});

test('HTTP API serves system, processes, detail and 404', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /MP-4/);
    const sys = await (await fetch(`${base}/api/system`)).json();
    assert.ok(sys.totalBytes > 0);
    const procs = await (await fetch(`${base}/api/processes?limit=5`)).json();
    assert.ok(procs.processes.length <= 5);
    const detail = await (await fetch(`${base}/api/process/${process.pid}`)).json();
    assert.equal(detail.pid, process.pid);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
    assert.equal((await fetch(`${base}/api/process/99999999`)).status, 400);
  } finally {
    server.close();
  }
});
