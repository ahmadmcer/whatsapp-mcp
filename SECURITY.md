# Security Policy

## Supported Versions

Security updates and bug fixes are actively provided for the following release series:

| Version | Supported | Notes |
| :------ | :-------- | :---- |
| `1.1.x` | Yes | Current Daemon-First release line |
| `1.0.x` | Security fixes only | Legacy line; upgrading to `1.1.x` is recommended |

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

If you discover a security vulnerability (for example: path traversal in media handling, authentication bypass on the HTTP transport, credential leakage in logs/MCP outputs, or arbitrary code execution), please report it privately:

1. **GitHub Security Advisories** *(Preferred)*: Open a private draft advisory under the repository's **Security** tab (`https://github.com/ahmadmcer/whatsapp-mcp/security/advisories/new`).
2. **Direct Email**: Send details to `ahmadmcer@users.noreply.github.com` with the subject `[SECURITY] whatsapp-mcp vulnerability report`.

Please include:
- Affected version(s) and environment (OS, Node.js version, transport mode).
- Clear reproduction steps or a minimal proof-of-concept.
- Potential impact and any suggested remediation if known.

We aim to acknowledge reports within **48 hours** and coordinate disclosure once a patch is verified.

---

## Security Architecture & Deployment Hardening

`whatsapp-mcp` handles personal WhatsApp Signal encryption keys and private message history. Follow these practices in production and remote deployments:

1. **Never Expose Unauthenticated HTTP Ports to the Public Internet**:
   - By default, the daemon binds to `0.0.0.0:3000`.
   - For remote access, prefer an encrypted private mesh network such as **Tailscale** or SSH tunneling, or restrict binding with `--host 127.0.0.1`.
   - When exposing the HTTP endpoint across untrusted networks, always pass `--api-key <strong-token>` (or set `MCP_API_KEY`) so `/mcp` and `/sse` require `Authorization: Bearer <token>` or `x-api-key`.
2. **Protect Local Credential & Database Directories**:
   - Session keys (`auth_info/`), SQLite message history (`data/whatsapp.db`), and cached media (`data/media/`) reside in `./` (source checkouts) or `~/.whatsapp-mcp/` (`npx` runs).
   - Ensure filesystem permissions restrict access to the host user running the daemon, and verify these directories remain excluded in `.gitignore`.
3. **Directory Traversal & Input Validation**:
   - All MCP tool inputs are validated with Zod schemas, and media saves enforce `path.resolve` containment inside `PATHS.MEDIA_DIR`.
4. **Threat Model Reference**:
   - See [STRIDE Threat Model](docs/security/2026-11-06-whatsapp-mcp-security.md) for boundary and mitigation analysis.
