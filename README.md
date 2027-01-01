# MP-4

A zero-dependency process memory inspector for Node.js 18+. See which
processes are eating RAM, look inside one process's memory map, and hunt
leaks by diffing snapshots — from the terminal, a local dashboard, or an
AI assistant over MCP.

Inspired by [donnascottp228/mempeek](https://github.com/donnascottp228/mempeek),
a fast CLI for inspecting process memory maps and system metrics. MP-4 is
an original, independent implementation.

## Quick start

```bash
git clone https://github.com/tunnabri-ops/MP-4.git
cd MP-4
node src/cli.js top            # biggest processes by resident memory
node src/cli.js system         # machine memory, load, uptime
node src/cli.js serve          # dashboard at http://127.0.0.1:8080
```

No install step and no dependencies.

## Commands

```bash
node src/cli.js top [--limit 20] [--sort rss|vsize|cpu] [--filter name] [--json]
node src/cli.js show <pid> [--json]     # RSS, peak, PSS, swap, threads, map summary
node src/cli.js system [--json]
node src/cli.js watch [--interval 2] [--count 5] [--limit 10]
node src/cli.js snapshot before.json    # save all processes + RSS
node src/cli.js diff before.json after.json [--json]   # who grew, started, exited
node src/cli.js serve [--port 8080]     # local dashboard + JSON API
node src/cli.js mcp                     # MCP stdio server for AI assistants
```

### Leak hunt in 30 seconds

```bash
node src/cli.js snapshot a.json
sleep 60
node src/cli.js snapshot b.json
node src/cli.js diff a.json b.json
# Over 60s: net 212 MiB growth, 1 started, 0 exited
#   +212 MiB  pid 1234  node
```

### What `show` tells you

On Linux, `show <pid>` reads `/proc/<pid>/maps` and summarises it:
region count, total mapped, writable vs executable bytes, a breakdown by
category (heap, stack, file-backed, anonymous, kernel), the top mapped
paths, plus RSS, peak RSS, PSS (from `smaps_rollup`) and swap. That is
usually enough to tell whether growth is heap, a memory-mapped file, or
thread stacks.

## Dashboard and API

`serve` binds to `127.0.0.1` only. The page auto-refreshes every 3
seconds, filters by name or pid, and clicking a row shows that process's
detail. The same data is JSON:

| Endpoint | Description |
|---|---|
| `GET /api/system` | Memory, load, uptime, process count |
| `GET /api/processes?limit=30&sort=rss&filter=node` | Process list |
| `GET /api/process/<pid>` | One process, with map summary on Linux |

## MCP server

`node src/cli.js mcp` speaks MCP over stdio with four read-only tools:
`system_metrics`, `top_processes`, `process_detail`, and
`memory_growth` (two snapshots a few seconds apart, diffed). Point any
MCP client at it:

```json
{ "command": "node", "args": ["/path/to/MP-4/src/cli.js", "mcp"] }
```

See [SKILL.md](SKILL.md) for agent usage notes.

## Platform notes and limits

- **Linux** is the full-featured path: `/proc` gives RSS, virtual size,
  swap, threads, command line, PSS and the memory-map summary. Maps of
  processes owned by other users may not be readable; MP-4 says so
  instead of failing.
- **macOS / other Unix**: process list, CPU% and RSS come from `ps`;
  memory maps are Linux-only and reported as unavailable.
- CPU% on Linux needs two samples, so `top --sort cpu` is meaningful on
  the `ps` path; on Linux sort by `rss` or `vsize` and use `watch` /
  `diff` for change over time.
- This is an inspector, not a profiler: no heap dumps, no allocation
  traces, no killing processes. It reads; it never modifies anything.

## Development

```bash
npm test    # node --test, 19 tests, no dependencies to install
```

Layout: `src/core.js` (pure parsers/summarisers), `src/proc.js`
(`/proc` + `ps` readers), `src/cli.js`, `src/server.js`, `src/mcp.js`,
`public/index.html` (dashboard).

## License

MIT — see [LICENSE](LICENSE).
