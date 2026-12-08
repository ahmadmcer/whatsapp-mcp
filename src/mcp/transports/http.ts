import { randomUUID } from "node:crypto";
import type { Server as HttpServer } from "node:http";
import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import cors from "cors";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { createMcpServer } from "../server.js";
import { baileysClient } from "../../core/baileys.js";
import { logger } from "../../utils/logger.js";

export interface StartedHttpServer {
  server: HttpServer;
  close: () => Promise<void>;
}

function sendJsonRpcError(
  res: Response,
  httpStatus: number,
  code: number,
  message: string
): void {
  res.status(httpStatus).json({
    jsonrpc: "2.0",
    error: { code, message },
    id: null,
  });
}

function getSessionId(req: Request): string | undefined {
  const header = req.headers["mcp-session-id"];
  if (typeof header === "string" && header.length > 0) return header;
  if (typeof req.query.sessionId === "string" && req.query.sessionId.length > 0) {
    return req.query.sessionId;
  }
  return undefined;
}

function createAuthMiddleware(apiKey?: string): RequestHandler | null {
  const expectedToken = apiKey?.trim();
  if (!expectedToken) return null;

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.path === "/health") {
      next();
      return;
    }

    const authHeader = req.headers.authorization;
    const customHeader = req.headers["x-api-key"] as string | undefined;
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : customHeader?.trim() || authHeader?.trim();

    if (!token || token !== expectedToken) {
      sendJsonRpcError(res, 401, -32000, "Unauthorized: Invalid or missing API key token");
      return;
    }

    next();
  };
}

function registerStreamableRoutes(
  app: express.Express,
  transports: Map<string, StreamableHTTPServerTransport>
): void {
  app.post("/mcp", async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);

      if (sessionId) {
        const transport = transports.get(sessionId);
        if (!transport) {
          sendJsonRpcError(res, 404, -32001, "Session not found");
          return;
        }
        await transport.handleRequest(req, res, req.body);
        return;
      }

      const isInit = Array.isArray(req.body)
        ? req.body.some((m) => m?.method === "initialize")
        : req.body?.method === "initialize";

      if (!isInit) {
        sendJsonRpcError(
          res,
          400,
          -32000,
          "Bad Request: Mcp-Session-Id header is required for non-initialization requests"
        );
        return;
      }

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
      });

      transport.onclose = () => {
        if (transport.sessionId) {
          logger.info({ sessionId: transport.sessionId }, "Streamable HTTP session closed");
          transports.delete(transport.sessionId);
        }
      };

      const mcpServer = createMcpServer();
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);

      if (transport.sessionId) {
        transports.set(transport.sessionId, transport);
        logger.info({ sessionId: transport.sessionId }, "Streamable HTTP session initialized");
      } else {
        await transport.close().catch(() => undefined);
      }
    } catch (err) {
      logger.error({ err }, "Error handling MCP POST /mcp request");
      if (!res.headersSent) {
        sendJsonRpcError(res, 500, -32603, "Internal server error");
      }
    }
  });

  app.get("/mcp", async (req: Request, res: Response) => {
    const sessionId = getSessionId(req);
    if (!sessionId) {
      res.status(400).send("Bad Request: Mcp-Session-Id header is required for SSE stream.");
      return;
    }

    const transport = transports.get(sessionId);
    if (!transport) {
      logger.warn({ sessionId }, "GET /mcp requested for unknown or expired session, returning 404");
      sendJsonRpcError(res, 404, -32001, "Session not found");
      return;
    }

    await transport.handleRequest(req, res);
  });

  app.delete("/mcp", async (req: Request, res: Response) => {
    const sessionId = getSessionId(req);
    const transport = sessionId ? transports.get(sessionId) : undefined;
    if (!transport || !sessionId) {
      res.status(404).send("Session not found.");
      return;
    }

    await transport.close();
    transports.delete(sessionId);
    res.status(200).send("Session terminated.");
  });
}

function registerSseRoutes(
  app: express.Express,
  transports: Map<string, SSEServerTransport>
): void {
  app.get("/sse", async (_req: Request, res: Response) => {
    logger.info("New legacy SSE client connection received");
    const transport = new SSEServerTransport("/messages", res);
    const { sessionId } = transport;
    transports.set(sessionId, transport);

    transport.onclose = () => {
      logger.info({ sessionId }, "SSE client connection closed");
      transports.delete(sessionId);
    };

    const mcpServer = createMcpServer();
    await mcpServer.connect(transport);
  });

  app.post("/messages", async (req: Request, res: Response) => {
    const sessionId = req.query.sessionId as string;
    const transport = transports.get(sessionId);

    if (!transport) {
      res.status(404).json({ error: "Session not found" });
      return;
    }

    await transport.handlePostMessage(req, res, req.body);
  });
}

export function startHttpTransport(
  port: number,
  host = "0.0.0.0",
  apiKey?: string
): Promise<StartedHttpServer> {
  return new Promise((resolve) => {
    const app = express();

    app.use(
      cors({
        origin: "*",
        exposedHeaders: ["Mcp-Session-Id"],
        allowedHeaders: [
          "Content-Type",
          "mcp-session-id",
          "mcp-protocol-version",
          "last-event-id",
          "authorization",
          "x-api-key",
        ],
      })
    );

    app.use(express.json());

    const authMiddleware = createAuthMiddleware(apiKey);
    if (authMiddleware) {
      app.use(authMiddleware);
    }

    const streamableTransports = new Map<string, StreamableHTTPServerTransport>();
    const sseTransports = new Map<string, SSEServerTransport>();

    registerStreamableRoutes(app, streamableTransports);
    registerSseRoutes(app, sseTransports);

    app.get("/health", (_req: Request, res: Response) => {
      const waStatus = baileysClient.getStatus();
      res.json({
        status: "healthy",
        timestamp: Date.now(),
        uptime: Math.floor(process.uptime()),
        pid: process.pid,
        transport: "http",
        whatsapp: {
          status: waStatus.status,
          user: waStatus.user,
          hasPairingCode: Boolean(waStatus.pairingCode),
          hasQr: Boolean(waStatus.qr),
        },
      });
    });

    const httpServer = app.listen(port, host, () => {
      logger.info(
        { port, host },
        `WhatsApp MCP server running on HTTP (Streamable HTTP: http://${host}:${port}/mcp, SSE: http://${host}:${port}/sse)`
      );
      resolve({
        server: httpServer,
        close: async () => {
          const allTransports = [
            ...streamableTransports.values(),
            ...sseTransports.values(),
          ];
          await Promise.allSettled(allTransports.map((t) => t.close()));
          streamableTransports.clear();
          sseTransports.clear();

          await new Promise<void>((closeResolve) => {
            httpServer.close(() => closeResolve());
            httpServer.closeAllConnections?.();
          });
        },
      });
    });
  });
}

// Re-export alias for backward compatibility
export const startSseTransport = (serverOrPort: unknown, port?: number) => {
  const actualPort = typeof serverOrPort === "number" ? serverOrPort : port || 3000;
  return startHttpTransport(actualPort);
};
