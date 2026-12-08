import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { baileysClient } from "../../core/baileys.js";
import { runToolAction } from "./response.js";

export function registerMediaTools(server: McpServer): void {
  server.tool(
    "download_media",
    "Decrypts and downloads media (image, video, audio, document) from an inbound WhatsApp message to local storage, returning metadata, file path, and optional base64 for images under 1MB.",
    {
      chatJid: z.string().describe("Chat JID or sender phone number"),
      messageId: z.string().describe("The ID of the message containing media"),
      includeBase64: z
        .boolean()
        .optional()
        .describe("If true and media is an image < 1MB, includes base64 data URI directly in output for multimodal vision models"),
    },
    async ({ chatJid, messageId, includeBase64 }) =>
      runToolAction("Failed to download media", () =>
        baileysClient.downloadMedia(chatJid, messageId, includeBase64)
      )
  );
}
