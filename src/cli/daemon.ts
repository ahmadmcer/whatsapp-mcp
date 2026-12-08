import fs from "node:fs";
import path from "node:path";
import { spawn, execSync } from "node:child_process";
import { CONFIG, PATHS, PACKAGE_ROOT } from "../config/env.js";
import { DAEMON } from "../config/constants.js";

export interface DaemonInfo {
  pid: number;
  port: number;
  host: string;
  startedAt: number;
  apiKeySet: boolean;
}

interface HealthResponse {
  uptime?: number;
  pid?: number;
  whatsapp?: {
    status?: string;
    user?: { phoneNumber?: string } | null;
  };
}

function resolveClientHost(host: string): string {
  return host === "0.0.0.0" ? "127.0.0.1" : host;
}

function formatUptime(uptimeSec: number): string {
  const hours = Math.floor(uptimeSec / 3600);
  const minutes = Math.floor((uptimeSec % 3600) / 60);
  const seconds = uptimeSec % 60;
  return `${hours}h ${minutes}m ${seconds}s`;
}

async function probeHealth(host: string, port: number): Promise<HealthResponse | null> {
  const healthUrl = `http://${resolveClientHost(host)}:${port}/health`;
  try {
    const res = await fetch(healthUrl, {
      signal: AbortSignal.timeout(DAEMON.HEALTH_CHECK_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as HealthResponse;
  } catch {
    return null;
  }
}

function printEndpointDetails(params: {
  title: string;
  pid: number | string;
  host: string;
  port: number;
  uptimeSec?: number;
  whatsappStatus?: string;
  whatsappPhone?: string;
  includePaths?: boolean;
  apiKeySet?: boolean;
}): void {
  const clientHost = resolveClientHost(params.host);
  console.log(`\x1b[32m${params.title}\x1b[0m`);
  console.log(`  PID:             ${params.pid}`);
  if (params.uptimeSec !== undefined) {
    console.log(`  Uptime:          ${formatUptime(params.uptimeSec)}`);
  }
  console.log(`  Host:            ${params.host}`);
  console.log(`  Port:            ${params.port}`);
  console.log(`  Streamable HTTP: http://${clientHost}:${params.port}/mcp`);
  console.log(`  SSE Endpoint:    http://${clientHost}:${params.port}/sse`);
  console.log(`  Health Check:    http://${clientHost}:${params.port}/health`);
  if (params.whatsappStatus) {
    console.log(`  WhatsApp Status: ${params.whatsappStatus}`);
  }
  if (params.whatsappPhone) {
    console.log(`  WhatsApp User:   ${params.whatsappPhone}`);
  }
  if (params.apiKeySet) {
    console.log("  Security:        API Key / Bearer token authentication enabled");
  }
  if (params.includePaths) {
    console.log(`  Log File:        ${PATHS.LOG_FILE}`);
    console.log(`  PID File:        ${PATHS.PID_FILE}`);
  }
}

export function isProcessAlive(pid: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function readPidFile(): DaemonInfo | null {
  try {
    if (!fs.existsSync(PATHS.PID_FILE)) {
      return null;
    }
    const raw = fs.readFileSync(PATHS.PID_FILE, "utf-8").trim();
    if (!raw) return null;
    return JSON.parse(raw) as DaemonInfo;
  } catch {
    return null;
  }
}

export function writePidFile(data: DaemonInfo): void {
  fs.mkdirSync(path.dirname(PATHS.PID_FILE), { recursive: true });
  fs.writeFileSync(PATHS.PID_FILE, JSON.stringify(data, null, 2), "utf-8");
}

export function removePidFile(): void {
  try {
    if (fs.existsSync(PATHS.PID_FILE)) {
      fs.unlinkSync(PATHS.PID_FILE);
    }
  } catch {
    // Ignore error if already deleted
  }
}

export async function startDaemon(options: {
  port: number;
  host: string;
  apiKey?: string;
}): Promise<void> {
  const existing = readPidFile();
  if (existing && isProcessAlive(existing.pid)) {
    console.log(
      `\x1b[33mWhatsApp MCP daemon is already running (PID: ${existing.pid}) on http://${existing.host}:${existing.port}\x1b[0m`
    );
    console.log("To check status: whatsapp-mcp status");
    console.log("To stop daemon:  whatsapp-mcp stop");
    return;
  }

  removePidFile();
  fs.mkdirSync(path.dirname(PATHS.LOG_FILE), { recursive: true });

  let entryScript = path.join(PACKAGE_ROOT, "dist", "index.js");
  if (!fs.existsSync(entryScript)) {
    entryScript = path.resolve(process.argv[1]);
  }

  const childArgs = [
    entryScript,
    "--transport",
    "http",
    "--port",
    String(options.port),
    "--host",
    options.host,
  ];

  const trimmedKey = options.apiKey?.trim();
  if (trimmedKey) {
    childArgs.push("--api-key", trimmedKey);
  }

  const child = spawn(process.execPath, childArgs, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env },
  });

  if (!child.pid) {
    console.error("\x1b[31mFailed to spawn background daemon process.\x1b[0m");
    process.exit(1);
  }

  writePidFile({
    pid: child.pid,
    port: options.port,
    host: options.host,
    startedAt: Date.now(),
    apiKeySet: Boolean(trimmedKey),
  });

  child.unref();
  console.log(`Starting WhatsApp MCP server daemon (PID: ${child.pid})...`);

  let started = false;
  for (let i = 0; i < DAEMON.STARTUP_POLL_ATTEMPTS; i++) {
    await new Promise((resolve) => setTimeout(resolve, DAEMON.STARTUP_POLL_INTERVAL_MS));
    if (await probeHealth(options.host, options.port)) {
      started = true;
      break;
    }
  }

  if (started) {
    printEndpointDetails({
      title: "✔ WhatsApp MCP daemon is active and running in background!",
      pid: child.pid,
      host: options.host,
      port: options.port,
      includePaths: true,
      apiKeySet: Boolean(trimmedKey),
    });
    console.log("");
    console.log("Commands:");
    console.log("  Check status:    whatsapp-mcp status");
    console.log("  Stop daemon:     whatsapp-mcp stop");
  } else {
    console.log(
      `\x1b[33mDaemon process spawned (PID: ${child.pid}), but health check did not respond yet.\x1b[0m`
    );
    console.log(`Check logs for details: ${PATHS.LOG_FILE}`);
  }
}

export async function stopDaemon(): Promise<void> {
  const existing = readPidFile();
  if (!existing) {
    console.log("No running WhatsApp MCP daemon found (no PID file present).");
    return;
  }

  const { pid } = existing;
  if (!isProcessAlive(pid)) {
    removePidFile();
    console.log(`Cleaned up stale PID file (process with PID ${pid} was no longer running).`);
    return;
  }

  console.log(`Stopping WhatsApp MCP daemon (PID: ${pid})...`);

  try {
    if (process.platform === "win32") {
      try {
        execSync(`taskkill /pid ${pid} /T /F`, { stdio: "ignore" });
      } catch {
        process.kill(pid, "SIGTERM");
      }
    } else {
      process.kill(pid, "SIGTERM");
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Failed to terminate process ${pid}: ${message}`);
  }

  for (let i = 0; i < DAEMON.STOP_POLL_ATTEMPTS; i++) {
    if (!isProcessAlive(pid)) break;
    await new Promise((r) => setTimeout(r, DAEMON.STOP_POLL_INTERVAL_MS));
  }

  removePidFile();
  console.log(`\x1b[32m✔ WhatsApp MCP daemon (PID: ${pid}) has stopped.\x1b[0m`);
}

export async function getDaemonStatus(customPort?: number, customHost?: string): Promise<void> {
  const existing = readPidFile();

  if (!existing) {
    const probePort = customPort || CONFIG.DEFAULT_PORT;
    const probeHost = customHost || "127.0.0.1";
    const health = await probeHealth(probeHost, probePort);

    if (health) {
      printEndpointDetails({
        title: "WhatsApp MCP Server Status: ACTIVE (Managed via PM2 / Service)",
        pid: health.pid ?? "external",
        host: probeHost,
        port: probePort,
        uptimeSec: health.uptime ?? 0,
        whatsappStatus: health.whatsapp?.status || "unknown",
        whatsappPhone: health.whatsapp?.user?.phoneNumber,
      });
      return;
    }

    console.log("\x1b[33mWhatsApp MCP daemon is NOT running.\x1b[0m");
    console.log("To start daemon in background: whatsapp-mcp --daemon");
    console.log("To run in foreground:          whatsapp-mcp");
    return;
  }

  const { pid, port, host, startedAt, apiKeySet } = existing;
  const targetPort = customPort || port;
  const targetHost = customHost || host;

  if (!isProcessAlive(pid)) {
    console.log(`\x1b[31mWhatsApp MCP daemon process (PID: ${pid}) is NOT alive.\x1b[0m`);
    console.log("Stale PID file detected. Run 'whatsapp-mcp stop' to clean up.");
    return;
  }

  const health = await probeHealth(targetHost, targetPort);
  if (health) {
    printEndpointDetails({
      title: "WhatsApp MCP Daemon Status: ACTIVE",
      pid,
      host: targetHost,
      port: targetPort,
      uptimeSec: health.uptime ?? Math.floor((Date.now() - startedAt) / 1000),
      whatsappStatus: health.whatsapp?.status || "unknown",
      whatsappPhone: health.whatsapp?.user?.phoneNumber,
      includePaths: true,
      apiKeySet,
    });
    return;
  }

  console.log(
    `\x1b[33mWhatsApp MCP daemon process (PID: ${pid}) is running, but HTTP endpoint is unreachable.\x1b[0m`
  );
  console.log(`Check logs: ${PATHS.LOG_FILE}`);
}
