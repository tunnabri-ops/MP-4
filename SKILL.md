# MP-4 — agent skill

Inspect process memory on this machine with MP-4 (zero dependencies,
Node.js 18+). Read-only: it never kills or modifies processes.

## When to use

- "What is eating my RAM?" → `node src/cli.js top --limit 15`
- "Why is process X so big?" → `node src/cli.js show <pid> --json`
  (map summary shows heap vs file-backed vs anonymous growth)
- "Is something leaking?" → snapshot, wait, snapshot, `diff`
- Machine overview → `node src/cli.js system --json`

## MCP

`node src/cli.js mcp` exposes `system_metrics`, `top_processes`,
`process_detail` and `memory_growth` over stdio.

## Limits

Memory maps are Linux-only (`/proc`); other Unix systems get `ps` data.
Other users' maps may be unreadable. No heap dumps or allocation traces.
