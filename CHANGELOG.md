# Changelog

## 1.0.0 — 2027-01-01

- Initial release: `top`, `show`, `system`, `watch`, `snapshot`, `diff`,
  `serve` (dashboard + JSON API) and `mcp` commands, zero dependencies.
- Linux `/proc` reader with memory-map summary (heap/stack/file/anonymous
  breakdown, top mapped paths, PSS); `ps` fallback on other Unix systems.
- 19 automated tests.
