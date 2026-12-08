import { Command } from "commander";
import { createMcpServer } from "./mcp/server.js";
import { startStdioTransport } from "./mcp/transports/stdio.js";
import { startHttpTransport, type StartedHttpServer } from "./mcp/transports/http.js";
import { runInteractiveLogin } from "./cli/login.js";
import { startDaemon, stopDaemon, getDaemonStatus } from "./cli/daemon.js";
import { baileysClient } from "./core/baileys.js";
import { CONFIG } from "./config/env.js";
import { logger } from "./utils/logger.js";

const program = new Command();

function redirectConsoleToStderr(): void {
  console.log = (...args: unknown[]) => console.error(...args);
  console.info = (...args: unknown[]) => console.error(...args);
}

program
  .name(CONFIG.SERVER_NAME)
  .version(CONFIG.SERVER_VERSION)
  .description("WhatsApp Model Context Protocol (MCP) server integrated with Baileys")
  .option("-d, --daemon", "Run server as a detached background daemon process")
  .option(
    "-t, --transport <type>",
    "MCP transport protocol: http (default), sse, or stdio (deprecated)",
    CONFIG.DEFAULT_TRANSPORT
  )
  .option(
    "-p, --port <number>",
    "Port for HTTP daemon (Streamable HTTP /mcp & SSE /sse)",
    String(CONFIG.DEFAULT_PORT)
  )
  .option(
    "-H, --host <address>",
    "Host address to bind HTTP daemon (e.g. 0.0.0.0 or 127.0.0.1)",
    CONFIG.DEFAULT_HOST
  )
  .option(
    "-k, --api-key <token>",
    "Optional API key token required in Authorization or x-api-key header",
    CONFIG.API_KEY
  )
  .action(async (options) => {
    try {
      const port = Number.parseInt(options.port, 10) || CONFIG.DEFAULT_PORT;
      const host = options.host || CONFIG.DEFAULT_HOST;
      const apiKey = options.apiKey || CONFIG.API_KEY;
      const transportType = (options.transport || CONFIG.DEFAULT_TRANSPORT).toLowerCase();

      if (options.daemon) {
        await startDaemon({ port, host, apiKey });
        return;
      }

      logger.info(
        { transportType, host, port, apiKeySet: Boolean(apiKey) },
        "Starting WhatsApp MCP server"
      );

      baileysClient.start().catch((err) => {
        logger.error({ err }, "Initial WhatsApp socket start failed (will retry or wait for auth)");
      });

      let httpServerHandle: StartedHttpServer | undefined;

      if (transportType === "stdio") {
        redirectConsoleToStderr();
        const server = createMcpServer();
        await startStdioTransport(server);

        try {
          httpServerHandle = await startHttpTransport(port, host, apiKey);
          logger.info({ port, host }, "Exposed concurrent HTTP transport for remote access");
        } catch (httpErr) {
          logger.warn(
            { err: httpErr },
            "Could not bind HTTP port for remote access, continuing on Stdio"
          );
        }
      } else {
        httpServerHandle = await startHttpTransport(port, host, apiKey);
      }

      const shutdown = async () => {
        logger.info("Gracefully shutting down WhatsApp MCP server");
        await baileysClient.stop();
        if (httpServerHandle) {
          await httpServerHandle.close();
        }
        try {
          baileysClient.db.close();
        } catch {
          // Ignore if already closed
        }
        process.exit(0);
      };

      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    } catch (err) {
      logger.error({ err }, "Fatal error starting WhatsApp MCP server");
      process.exit(1);
    }
  });

program
  .command("status")
  .description("Check the running status of the WhatsApp MCP background daemon")
  .option("-p, --port <number>", "Port to probe (defaults to port saved in PID file)")
  .option("-H, --host <address>", "Host to probe (defaults to host saved in PID file)")
  .action(async (options) => {
    try {
      const port = options.port ? Number.parseInt(options.port, 10) : undefined;
      await getDaemonStatus(port, options.host);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("Status check failed:", message);
      process.exit(1);
    }
  });

program
  .command("stop")
  .description("Stop the running WhatsApp MCP background daemon process")
  .action(async () => {
    try {
      await stopDaemon();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("Failed to stop daemon:", message);
      process.exit(1);
    }
  });

program
  .command("login")
  .description("Interactive terminal login for WhatsApp Web (QR code or pairing code)")
  .action(async () => {
    try {
      await runInteractiveLogin();
    } catch (err) {
      console.error("Login failed:", err);
      process.exit(1);
    }
  });

program.parse(process.argv);
