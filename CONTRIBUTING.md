# Contributing to `@ahmadmcer/whatsapp-mcp`

Thank you for your interest in improving `whatsapp-mcp`! This guide explains how to set up your local development environment, maintain architectural and security invariants, and submit clean pull requests.

---

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [Development Prerequisites](#development-prerequisites)
- [Local Setup](#local-setup)
- [Architecture Principles](#architecture-principles)
- [Quality Gates & Testing](#quality-gates--testing)
- [Git & Commit Standards](#git--commit-standards)
- [Pull Request Checklist](#pull-request-checklist)

---

## Code of Conduct

All contributors and maintainers are expected to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Development Prerequisites

- **Node.js**: 20.x, 22.x (LTS recommended), or newer
- **npm**: 10.x or newer (npm 12+ respects `allowScripts` in `package.json`)
- **Native Build Tools** *(only needed if prebuilt `better-sqlite3` binaries are unavailable for your platform)*: Python 3 and a C++ compiler toolchain (`node-gyp`)

---

## Local Setup

1. Fork and clone the repository:

   ```bash
   git clone https://github.com/ahmadmcer/whatsapp-mcp.git
   cd whatsapp-mcp
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Verify the toolchain before making changes:

   ```bash
   npm run typecheck
   npm run build
   npm test
   ```

4. *(Optional)* Pair a disposable/test WhatsApp account for manual verification:

   ```bash
   npm run build
   node dist/index.js login
   ```

> **WARNING**: Never commit `auth_info/`, `data/`, `logs/`, `.env`, or `*.pid` files. Always keep real WhatsApp session credentials local.

---

## Architecture Principles

When adding or modifying features, adhere to the core invariants defined in our ADRs ([ADR-0001](docs/adr/0001-sqlite-storage-and-transport-architecture.md), [ADR-0002](docs/adr/0002-daemon-first-http-architecture.md)):

1. **Daemon-First Transport**: New clients should connect over Streamable HTTP (`/mcp`) rather than adding `stdio`-only assumptions. Keep `stdout` strictly free of non-JSON-RPC logs so legacy `--transport stdio` compatibility remains unbroken.
2. **Modular Boundaries**:
   - Transport & CLI entrypoints belong in `src/index.ts`, `src/cli/`, and `src/mcp/transports/`.
   - MCP schema/validation and shared JSON formatting belong in `src/mcp/tools/` using [response.ts](src/mcp/tools/response.ts).
   - Baileys socket management, protocol resolution, and message parsing belong in `src/core/` and `src/core/whatsapp/`.
   - Persistence queries and typed row mappers belong in `src/db/*.repo.ts` (never embed SQL in tool handlers).
3. **Anti-Ban Protection**: All outbound message or media dispatches MUST flow through `RateLimiterQueue` (`src/core/rate-limiter.ts`) and preserve `dryRun` simulation support.
4. **Filesystem & Security Boundaries**: Media read/write operations MUST sanitize JIDs/IDs and enforce `path.resolve` containment inside `PATHS.MEDIA_DIR`.

---

## Quality Gates & Testing

All pull requests are validated via [GitHub Actions CI](.github/workflows/ci.yml) on Node.js 22.x. Run every gate locally before pushing:

```bash
# 1. Strict TypeScript check
npm run typecheck

# 2. Bundle ESM outputs and declaration files via tsup
npm run build

# 3. Run targeted or full Vitest suites
npx vitest run tests/unit/message-parser.test.ts
npm test
```

When adding new behavior or fixing bugs:
- Add unit tests under `tests/unit/` for pure domain logic, parsers, limits, and utilities.
- Add integration tests under `tests/integration/` for HTTP transport routing, authentication middleware, or MCP tool registration.
- Do **not** couple automated tests to a live WhatsApp Web socket connection.

---

## Git & Commit Standards

1. **Branching**: Branch from an up-to-date `main` branch using a descriptive prefix (`feat/`, `fix/`, `refactor/`, `docs/`, `test/`, `chore/`):

   ```bash
   git checkout main && git pull origin main
   git checkout -b fix/42-reconnect-backoff
   ```

2. **Atomic & Conventional Commits**: Follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/):
   - Format: `<type>(<scope>): <imperative lowercase summary>` (max 72 chars)
   - Allowed types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`
   - Keep commits atomic (one logical change per commit) and record breaking changes with `!` or `BREAKING CHANGE:`.

3. **Changelog Updates**: Add user-facing summaries under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md) when appropriate.

---

## Pull Request Checklist

- [ ] Code compiles cleanly (`npm run typecheck` and `npm run build`)
- [ ] New and existing tests pass (`npm test`)
- [ ] `git diff` audited for secrets, local paths, or sensitive files (`auth_info/`, `.env`, `*.db`)
- [ ] Documentation ([README.md](README.md), ADRs, PRD, or `CHANGELOG.md`) updated if behavior or CLI flags changed
- [ ] Pull Request kept focused and linked to any related issue (e.g. `Closes #12`)
