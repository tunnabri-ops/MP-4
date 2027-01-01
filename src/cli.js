#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const core = require('./core');
const proc = require('./proc');

const HELP = `MP-4 — process memory inspector (zero dependencies)

Usage:
  node src/cli.js top [--limit 20] [--sort rss|cpu|vsize] [--filter name] [--json]
  node src/cli.js show <pid> [--json]
  node src/cli.js system [--json]
  node src/cli.js watch [--interval 2] [--count 5] [--limit 10]
  node src/cli.js snapshot <file.json>
  node src/cli.js diff <before.json> <after.json> [--json]
  node src/cli.js serve [--port 8080]
  node src/cli.js mcp
`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (key === 'json') flags.json = true;
      else flags[key] = argv[++i];
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function printProcesses(processes) {
  console.log('PID'.padEnd(8) + 'RSS'.padStart(10) + 'VSIZE'.padStart(11) + 'THR'.padStart(5) + '  NAME');
  for (const p of processes) {
    console.log(
      String(p.pid).padEnd(8) +
        core.formatBytes(p.rssBytes).padStart(10) +
        core.formatBytes(p.vsizeBytes || 0).padStart(11) +
        String(p.threads ?? '-').padStart(5) +
        `  ${p.comm}`,
    );
  }
}

function printSystem(s) {
  console.log(`Platform   ${s.platform} (${s.cpuCount} CPUs, ${s.processCount} processes)`);
  console.log(`Memory     ${core.formatBytes(s.usedBytes)} used of ${core.formatBytes(s.totalBytes)} (${s.usedPercent}%), ${core.formatBytes(s.freeBytes)} free`);
  if (s.availableBytes) console.log(`Available  ${core.formatBytes(s.availableBytes)}`);
  if (s.swapTotalBytes) console.log(`Swap       ${core.formatBytes(s.swapTotalBytes - s.swapFreeBytes)} used of ${core.formatBytes(s.swapTotalBytes)}`);
  console.log(`Load       ${s.loadAverage.join(' / ')}`);
  console.log(`Uptime     ${Math.floor(s.uptimeSeconds / 3600)}h ${Math.floor((s.uptimeSeconds % 3600) / 60)}m`);
}

function printDetail(d) {
  console.log(`${d.comm} (pid ${d.pid}, ppid ${d.ppid}, state ${d.state || '-'}, ${d.threads ?? '-'} threads)`);
  if (d.cmdline) console.log(`Command    ${d.cmdline}`);
  console.log(`RSS        ${core.formatBytes(d.rssBytes)}${d.peakRssBytes ? ` (peak ${core.formatBytes(d.peakRssBytes)})` : ''}`);
  console.log(`Virtual    ${core.formatBytes(d.vsizeBytes || 0)}`);
  if (d.pssBytes) console.log(`PSS        ${core.formatBytes(d.pssBytes)}`);
  console.log(`Swap       ${core.formatBytes(d.swapBytes || 0)}`);
  if (d.maps) {
    console.log(`Maps       ${d.maps.regions} regions, ${core.formatBytes(d.maps.totalBytes)} mapped, ${core.formatBytes(d.maps.writableBytes)} writable, ${core.formatBytes(d.maps.executableBytes)} executable`);
    for (const [name, c] of Object.entries(d.maps.byCategory).sort((a, b) => b[1].bytes - a[1].bytes)) {
      console.log(`  ${name.padEnd(12)} ${String(c.regions).padStart(5)} regions  ${core.formatBytes(c.bytes)}`);
    }
    console.log('  Top mapped paths:');
    for (const t of d.maps.topPaths.slice(0, 8)) {
      console.log(`    ${core.formatBytes(t.bytes).padStart(10)}  ${t.path}`);
    }
  } else if (d.mapsNote || d.note) {
    console.log(d.mapsNote || d.note);
  }
}

async function main(argv) {
  const [command, ...rest] = argv;
  const { positional, flags } = parseArgs(rest);
  const json = (data) => console.log(JSON.stringify(data, null, 2));

  switch (command) {
    case 'top': {
      const list = core.sortProcesses(
        proc.listProcesses(),
        flags.sort || 'rss',
        Number(flags.limit) || 20,
        flags.filter || '',
      );
      return flags.json ? json({ processes: list }) : printProcesses(list);
    }
    case 'show': {
      if (!positional[0]) throw new Error('usage: show <pid>');
      const detail = proc.processDetail(positional[0]);
      return flags.json ? json(detail) : printDetail(detail);
    }
    case 'system': {
      const s = proc.systemMetrics();
      return flags.json ? json(s) : printSystem(s);
    }
    case 'watch': {
      const interval = Math.max(1, Number(flags.interval) || 2);
      const count = Math.max(1, Number(flags.count) || 5);
      for (let i = 0; i < count; i += 1) {
        console.log(`\n— ${new Date().toISOString()} —`);
        printProcesses(core.sortProcesses(proc.listProcesses(), 'rss', Number(flags.limit) || 10));
        if (i < count - 1) await new Promise((r) => setTimeout(r, interval * 1000));
      }
      return undefined;
    }
    case 'snapshot': {
      if (!positional[0]) throw new Error('usage: snapshot <file.json>');
      const snap = proc.takeSnapshot();
      fs.writeFileSync(positional[0], JSON.stringify(snap, null, 2));
      console.log(`Wrote ${snap.processes.length} processes to ${positional[0]}`);
      return undefined;
    }
    case 'diff': {
      if (positional.length < 2) throw new Error('usage: diff <before.json> <after.json>');
      const before = JSON.parse(fs.readFileSync(positional[0], 'utf8'));
      const after = JSON.parse(fs.readFileSync(positional[1], 'utf8'));
      const diff = core.diffSnapshots(before, after);
      if (flags.json) return json(diff);
      console.log(`Over ${diff.secondsBetween}s: net ${core.formatBytes(Math.abs(diff.totalDeltaBytes))} ${diff.totalDeltaBytes >= 0 ? 'growth' : 'shrinkage'}, ${diff.started.length} started, ${diff.exited.length} exited`);
      for (const g of diff.grown.slice(0, 15)) {
        const sign = g.deltaBytes >= 0 ? '+' : '-';
        console.log(`  ${sign}${core.formatBytes(Math.abs(g.deltaBytes)).padStart(9)}  pid ${g.pid}  ${g.comm}`);
      }
      return undefined;
    }
    case 'serve':
      return require('./server').serve(Number(flags.port) || 8080);
    case 'mcp':
      return require('./mcp').runMcp();
    default:
      console.log(HELP);
      if (command && command !== 'help' && command !== '--help') process.exitCode = 1;
      return undefined;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`error: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, HELP };
