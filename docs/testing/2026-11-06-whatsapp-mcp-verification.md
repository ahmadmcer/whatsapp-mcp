# Test Plan: WhatsApp MCP Server Verification

- **Status**: Active
- **Updated**: 2026-12-08

---

## 1. Scope & Strategy
Follow the Testing Trophy:
- **Unit Tests**: JID utilities, SQLite database schema, pagination limit clamping, WA Web version resolver, message parser, rate limiter jitter/queue logic, media path sanitization, and daemon PID lifecycle.
- **Integration Tests**: MCP tool registration across all 19 primitives, mock dispatch (`dryRun`), Streamable HTTP handshake (`/mcp`), `GET /health` diagnostics, and optional API key enforcement (`401` vs authenticated `200`).
- **Manual Verification**: Interactive CLI login (`npx @ahmadmcer/whatsapp-mcp login`), daemon commands (`--daemon`, `status`, `stop`), live WhatsApp Web connection, and real message flow with `dryRun` and real sends.

## 2. Test Execution
- Typecheck: `npm run typecheck` (`tsc --noEmit`)
- Build: `npm run build` (`tsup` ESM + `.d.ts` compilation check)
- Framework: Vitest (`npm test`, configured with `fileParallelism: false` and `singleFork: true`)

## 3. Success Criteria
- 100% pass rate on all automated unit and integration test suites (9 test files, 35 tests).
- Clean TypeScript check and build with zero errors.
- Successful MCP server initialization over Streamable HTTP (`/mcp`) and legacy SSE (`/sse`), returning HTTP 404 on unknown/expired session IDs.
