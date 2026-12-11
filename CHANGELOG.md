# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.1] - 2026-12-11

### Changed

- Migrated `messages_fts` to an external-content FTS5 virtual table (`content='messages'`, `content_rowid='rowid'`) with automatic startup schema migration, eliminating full-table FTS5 scans on message updates and reducing index storage duplication.
- Cached SQLite prepared statements across repositories, added transaction-batched upserts, and processed `messaging-history.set` in chunked async batches (`500` records per transaction) with event-loop yields so MCP/HTTP endpoints and WhatsApp WebSocket keepalives remain responsive during large syncs.

### Fixed

- Fixed severe event-loop blocking and MCP request timeouts triggered when processing large WhatsApp history sync payloads containing tens of thousands of messages.
- Fixed history sync message ingestion from inflating chat unread counts or overwriting chat display names with sender push names, and improved FTS5 query sanitization for hyphenated search terms.
- Added bounded retry handling with exponential backoff for transient `EBUSY`/`EPERM` file lock errors during Baileys multi-file auth key and credential writes on Windows/OneDrive.

## [1.1.0] - 2026-12-08

### Added

- Background daemon management directly via CLI: `--daemon` / `-d` to spawn a detached server process, `whatsapp-mcp status` to inspect live PID, uptime, HTTP endpoints, and WhatsApp socket state, and `whatsapp-mcp stop` to shut down the background process cleanly.
- Configurable bind host via `-H, --host <address>` (`HOST` environment variable, defaulting to `0.0.0.0`) for local and Tailscale/LAN multi-device access.
- Dynamic WhatsApp Web protocol version negotiation (`fetchLatestWaWebVersion` with `fetchLatestBaileysVersion` fallback) on startup and reconnect.
- Extended diagnostic payload on `GET /health` exposing server `uptime`, `pid`, `transport`, and WhatsApp connection summary.
- Modular internal architecture separating `src/core/whatsapp/version.ts`, `src/core/whatsapp/message-parser.ts`, and `src/mcp/tools/response.ts`.
- Strict TypeScript checking (`npm run typecheck`) across source modules and CI workflow.

### Changed

- Transitioned default transport protocol from `stdio` to Daemon-First Streamable HTTP (`/mcp`, Spec 2025-03-26) and legacy SSE (`/sse`, Spec 2024-11-05) on port `3000` so multiple AI agents share a single WhatsApp WebSocket, rate-limiter queue, and SQLite WAL connection without triggering socket conflict loops (`statusCode: 440`).
- Upgraded `@whiskeysockets/baileys` to `^7.1.1` and aligned `better-sqlite3` to `^12.11.1` for full Node.js compatibility and clean dependency resolution.
- Scoped Baileys protocol logs via child logger level (`warn` by default) and wired graceful Baileys socket and SQLite database shutdown on `SIGINT`/`SIGTERM`.
- Added strict row typing and `clampLimit()` pagination bounds validation across SQLite repositories (`chats`, `contacts`, `groups`, `messages`).

### Deprecated

- Running via `--transport stdio` is deprecated and emits a stderr warning recommending Daemon-First HTTP (`serverUrl`) configuration; support remains temporarily for single-agent backward compatibility.

### Removed

- Removed unused `src/mcp/transports/sse.ts` re-export stub (SSE endpoints continue to be served through `src/mcp/transports/http.ts`).

### Fixed

- Fixed persistent `statusCode: 405` (`Connection Failure`) errors caused by outdated hardcoded Baileys Web protocol versions.
- Fixed `get_contact_profile` status retrieval (`fetchStatus`) to read the `USyncQueryResultList[]` structure returned by Baileys v7.
- Fixed Streamable HTTP `GET /mcp` and `POST /mcp` responses for expired or unknown `Mcp-Session-Id` headers to return HTTP `404` (`-32001 Session not found`), enabling automatic client session re-initialization after server restarts.
- Guarded `messaging-history.set` chat and contact sync loops against nullable JIDs and serialized `BaileysClient.start()` to prevent overlapping sockets.

### Security

- Added optional endpoint authentication via `--api-key <token>` (or `MCP_API_KEY` / `WHATSAPP_MCP_TOKEN`) validating `Authorization: Bearer <token>` and `x-api-key` headers while leaving `/health` accessible.

## [1.0.2] - 2026-11-07

### Added

- Interactive CLI login subcommand (`whatsapp-mcp login` and `whatsapp-mcp-login` binary) supporting terminal ASCII QR code scanning and 8-digit phone pairing codes via `npx`.

## [1.0.1] - 2026-11-07

### Fixed

- Removed leading `./` from `package.json` `bin` entries (`dist/index.js`, `dist/login.js`) so npm preserves executable CLI shims on publish.

## [1.0.0] - 2026-11-07

### Added

- 19 WhatsApp MCP tool primitives covering authentication (`get_connection_status`, `request_pairing_code`, `logout`), chat history and search (`list_chats`, `get_chat_history`, `get_message_context`, `search_messages`, `mark_chat_read`), messaging (`send_message`, `send_media`, `react_to_message`), media decryption (`download_media`), contacts (`list_contacts`, `get_contact_profile`), and group management (`list_groups`, `get_group_metadata`, `create_group`, `manage_group_participants`, `get_group_invite_link`).
- Embedded SQLite storage (`better-sqlite3` with WAL mode) indexing chats, messages, contacts, groups, FTS5 full-text message search, and Baileys Signal retry message lookups (`getMessage`).
- Anti-ban rate-limiter queue simulating `composing` presence with 1000-3000ms randomized jitter and `dryRun` mode for outbound actions.
- Path-safe inbound and outbound media pipeline storing decrypted media in `data/media/` with optional base64 output for images under 1MB.
- Concurrent dual-mode transport combining Stdio with Streamable HTTP (`/mcp`) and SSE (`/sse`), plus PM2 `ecosystem.config.cjs` support.
- Persistent `~/.whatsapp-mcp/` data directory resolution when invoked via `npx` or global npm installs.
- Strict `stdout` isolation redirecting `console.log`/`console.info` and structured Pino logs to `stderr` and `logs/whatsapp-mcp.log`.

[Unreleased]: https://github.com/ahmadmcer/whatsapp-mcp/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/ahmadmcer/whatsapp-mcp/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/ahmadmcer/whatsapp-mcp/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/ahmadmcer/whatsapp-mcp/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/ahmadmcer/whatsapp-mcp/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/ahmadmcer/whatsapp-mcp/releases/tag/v1.0.0
