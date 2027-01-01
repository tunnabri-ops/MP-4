'use strict';

// Pure parsers and summarisers. Everything here takes text or plain
// objects, so it is fully testable without a live /proc.

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 ? String(Math.round(value)) : value.toFixed(value >= 100 ? 0 : 1);
  return `${rounded} ${units[unit]}`;
}

// One line of /proc/<pid>/maps:
// 55c1a2b00000-55c1a2c00000 r-xp 00000000 08:01 1234 /usr/bin/node
const MAPS_RE = /^([0-9a-f]+)-([0-9a-f]+)\s+([rwxps-]{4})\s+([0-9a-f]+)\s+(\S+)\s+(\d+)\s*(.*)$/i;

function parseMaps(text) {
  const regions = [];
  for (const line of String(text || '').split('\n')) {
    const m = MAPS_RE.exec(line.trim());
    if (!m) continue;
    const start = parseInt(m[1], 16);
    const end = parseInt(m[2], 16);
    regions.push({
      start: m[1],
      end: m[2],
      size: end - start,
      perms: m[3],
      offset: parseInt(m[4], 16),
      device: m[5],
      inode: Number(m[6]),
      path: (m[7] || '').trim(),
    });
  }
  return regions;
}

function categoriseRegion(region) {
  const p = region.path || '';
  if (p === '[heap]') return 'heap';
  if (p.startsWith('[stack')) return 'stack';
  if (p.startsWith('[vdso') || p.startsWith('[vvar') || p.startsWith('[vsyscall')) return 'kernel';
  if (p.startsWith('[')) return 'special';
  if (p.startsWith('/')) return 'file';
  if (p === '') return 'anonymous';
  return 'other';
}

function summarizeMaps(regions) {
  const byCategory = {};
  const byPath = new Map();
  let total = 0;
  let writable = 0;
  let executable = 0;
  for (const region of regions) {
    total += region.size;
    if (region.perms.includes('w')) writable += region.size;
    if (region.perms.includes('x')) executable += region.size;
    const category = categoriseRegion(region);
    byCategory[category] = byCategory[category] || { regions: 0, bytes: 0 };
    byCategory[category].regions += 1;
    byCategory[category].bytes += region.size;
    const key = region.path || '(anonymous)';
    const entry = byPath.get(key) || { path: key, regions: 0, bytes: 0 };
    entry.regions += 1;
    entry.bytes += region.size;
    byPath.set(key, entry);
  }
  return {
    regions: regions.length,
    totalBytes: total,
    writableBytes: writable,
    executableBytes: executable,
    byCategory,
    topPaths: [...byPath.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 15),
  };
}

// /proc/<pid>/status and /proc/meminfo share "Key: value kB" lines.
function parseKeyValueKb(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const m = /^([^:]+):\s+(\S+)(?:\s+(\S+))?/.exec(line);
    if (!m) continue;
    const key = m[1].trim();
    const num = Number(m[2]);
    if (Number.isFinite(num)) {
      out[key] = m[3] === 'kB' ? num * 1024 : num;
    } else {
      out[key] = m[2];
    }
  }
  return out;
}

// /proc/<pid>/stat: comm may contain spaces and parentheses, so split
// after the last ')'.
function parseStat(text) {
  const raw = String(text || '').trim();
  const open = raw.indexOf('(');
  const close = raw.lastIndexOf(')');
  if (open < 0 || close < 0) return null;
  const pid = Number(raw.slice(0, open).trim());
  const comm = raw.slice(open + 1, close);
  const rest = raw.slice(close + 2).split(/\s+/);
  // rest[0] is field 3 (state); field N is rest[N - 3].
  const num = (field) => Number(rest[field - 3]);
  return {
    pid,
    comm,
    state: rest[0],
    ppid: num(4),
    utimeTicks: num(14),
    stimeTicks: num(15),
    numThreads: num(20),
    startTicks: num(22),
    vsizeBytes: num(23),
    rssPages: num(24),
  };
}

function parsePsOutput(text) {
  // ps -axo pid=,ppid=,%cpu=,rss=,comm=  (rss in KiB)
  const processes = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/.exec(line);
    if (!m) continue;
    processes.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      cpuPercent: Number(m[3]),
      rssBytes: Number(m[4]) * 1024,
      comm: m[5].trim(),
    });
  }
  return processes;
}

function sortProcesses(processes, sortBy = 'rss', limit = 20, filter = '') {
  const needle = String(filter || '').toLowerCase();
  const key = sortBy === 'cpu' ? 'cpuPercent' : sortBy === 'vsize' ? 'vsizeBytes' : 'rssBytes';
  return processes
    .filter((p) => !needle || String(p.comm || '').toLowerCase().includes(needle) || String(p.pid) === needle)
    .slice()
    .sort((a, b) => (b[key] || 0) - (a[key] || 0))
    .slice(0, Math.max(1, limit));
}

function systemSummary({ totalBytes, freeBytes, loadAverage, uptimeSeconds, cpuCount, platform }) {
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  return {
    platform,
    cpuCount,
    totalBytes,
    freeBytes,
    usedBytes,
    usedPercent: totalBytes ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0,
    loadAverage: (loadAverage || []).map((n) => Math.round(n * 100) / 100),
    uptimeSeconds: Math.round(uptimeSeconds || 0),
  };
}

// Compare two snapshots ({takenAt, processes:[{pid,comm,rssBytes}]}) and
// report growth — the quick way to spot a leaking process.
function diffSnapshots(before, after) {
  const prev = new Map((before.processes || []).map((p) => [p.pid, p]));
  const grown = [];
  const started = [];
  const seen = new Set();
  for (const p of after.processes || []) {
    seen.add(p.pid);
    const old = prev.get(p.pid);
    if (!old) {
      started.push({ pid: p.pid, comm: p.comm, rssBytes: p.rssBytes });
    } else if (p.rssBytes !== old.rssBytes) {
      grown.push({
        pid: p.pid,
        comm: p.comm,
        beforeBytes: old.rssBytes,
        afterBytes: p.rssBytes,
        deltaBytes: p.rssBytes - old.rssBytes,
      });
    }
  }
  const exited = (before.processes || [])
    .filter((p) => !seen.has(p.pid))
    .map((p) => ({ pid: p.pid, comm: p.comm, rssBytes: p.rssBytes }));
  grown.sort((a, b) => b.deltaBytes - a.deltaBytes);
  return {
    secondsBetween: Math.round(((after.takenAt || 0) - (before.takenAt || 0)) / 1000),
    grown,
    started,
    exited,
    totalDeltaBytes: grown.reduce((sum, g) => sum + g.deltaBytes, 0),
  };
}

module.exports = {
  formatBytes,
  parseMaps,
  categoriseRegion,
  summarizeMaps,
  parseKeyValueKb,
  parseStat,
  parsePsOutput,
  sortProcesses,
  systemSummary,
  diffSnapshots,
};
