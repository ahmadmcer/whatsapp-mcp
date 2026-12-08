---
name: Bug Report
about: Create a report to help diagnose and fix a bug in whatsapp-mcp
title: "[BUG] "
labels: bug
---

## Describe the Bug

A clear description of what went wrong.

## Steps to Reproduce

1. Start daemon / command used (e.g. `npx -y @ahmadmcer/whatsapp-mcp --daemon`)
2. MCP client or tool invoked (e.g. Antigravity, Cursor, `send_message`)
3. Observed error or unexpected behavior

## Expected Behavior

What should have happened instead.

## Environment

- **whatsapp-mcp version**: (e.g. `1.1.0`)
- **Node.js version**: (e.g. `v22.x` / `v26.x`)
- **OS**: (e.g. Windows 11 / Ubuntu 24.04 / macOS)
- **Transport**: Streamable HTTP (`/mcp`) / SSE (`/sse`) / Deprecated Stdio

## Logs / Diagnostics

Paste `whatsapp-mcp status` or relevant redacted entries from `logs/whatsapp-mcp.log` (remove phone numbers or private message content).
