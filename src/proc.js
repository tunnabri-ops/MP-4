'use strict';

const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const core = require('./core');

const PAGE_SIZE = 4096; // x86_64 / arm64 default; RSS from status is preferred when present

function readFileOrNull(path) {
  try {
    return fs.readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function listLinuxProcesses() {
  const processes = [];
  let entries;
  try {
    entries = fs.readdirSync('/proc');
  } catch {
    return processes;
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const statText = readFileOrNull(`/proc/${entry}/stat`);
    if (!statText) continue; // process exited mid-scan
    const stat = core.parseStat(statText);
    if (!stat) continue;
    const statusText = readFileOrNull(`/proc/${entry}/status`);
    const status = statusText ? core.parseKeyValueKb(statusText) : {};
    processes.push({
      pid: stat.pid,
      ppid: stat.ppid,
      comm: stat.comm,
      state: stat.state,
      threads: stat.numThreads,
      rssBytes: status.VmRSS || stat.rssPages * PAGE_SIZE,
      vsizeBytes: status.VmSize || stat.vsizeBytes,
      swapBytes: status.VmSwap || 0,
      cpuPercent: null, // needs two samples; use watch for rates
    });
  }
  return processes;
}

function listPsProcesses() {
  try {
    const out = execFileSync('ps', ['-axo', 'pid=,ppid=,%cpu=,rss=,comm='], {
      encoding: 'utf8',
      timeout: 5000,
    });
    return core.parsePsOutput(out).map((p) => ({ ...p, state: null, threads: null, vsizeBytes: null, swapBytes: null }));
  } catch {
    return [];
  }
}

function listProcesses() {
  if (process.platform === 'linux') return listLinuxProcesses();
  return listPsProcesses();
}

function processDetail(pid) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id <= 0) throw new Error(`invalid pid: ${pid}`);
  if (process.platform !== 'linux') {
    const found = listProcesses().find((p) => p.pid === id);
    if (!found) throw new Error(`no such process: ${id}`);
    return { ...found, maps: null, note: 'memory maps are Linux-only (/proc); showing ps data' };
  }
  const statText = readFileOrNull(`/proc/${id}/stat`);
  if (!statText) throw new Error(`no such process: ${id} (or not readable)`);
  const stat = core.parseStat(statText);
  const status = core.parseKeyValueKb(readFileOrNull(`/proc/${id}/status`) || '');
  const cmdline = (readFileOrNull(`/proc/${id}/cmdline`) || '').split('\0').filter(Boolean).join(' ');
  const mapsText = readFileOrNull(`/proc/${id}/maps`);
  const rollup = core.parseKeyValueKb(readFileOrNull(`/proc/${id}/smaps_rollup`) || '');
  return {
    pid: stat.pid,
    ppid: stat.ppid,
    comm: stat.comm,
    cmdline: cmdline || stat.comm,
    state: stat.state,
    threads: stat.numThreads,
    rssBytes: status.VmRSS || stat.rssPages * PAGE_SIZE,
    vsizeBytes: status.VmSize || stat.vsizeBytes,
    swapBytes: status.VmSwap || 0,
    peakRssBytes: status.VmHWM || null,
    pssBytes: rollup.Pss || null,
    maps: mapsText ? core.summarizeMaps(core.parseMaps(mapsText)) : null,
    mapsNote: mapsText ? null : 'maps not readable (owned by another user?)',
  };
}

function systemMetrics() {
  const summary = core.systemSummary({
    totalBytes: os.totalmem(),
    freeBytes: os.freemem(),
    loadAverage: os.loadavg(),
    uptimeSeconds: os.uptime(),
    cpuCount: os.cpus().length,
    platform: `${os.platform()} ${os.arch()}`,
  });
  if (process.platform === 'linux') {
    const meminfo = core.parseKeyValueKb(readFileOrNull('/proc/meminfo') || '');
    summary.availableBytes = meminfo.MemAvailable || null;
    summary.cachedBytes = meminfo.Cached || null;
    summary.swapTotalBytes = meminfo.SwapTotal || 0;
    summary.swapFreeBytes = meminfo.SwapFree || 0;
  }
  summary.processCount = listProcesses().length;
  return summary;
}

function takeSnapshot() {
  return {
    takenAt: Date.now(),
    host: os.hostname(),
    processes: listProcesses().map(({ pid, comm, rssBytes }) => ({ pid, comm, rssBytes })),
  };
}

module.exports = { listProcesses, processDetail, systemMetrics, takeSnapshot };
