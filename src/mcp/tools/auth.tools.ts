import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { baileysClient } from "../../core/baileys.js";
import { jsonToolResult, runToolAction, toolErrorResult } from "./response.js";

export function registerAuthTools(server: McpServer): void {
  server.tool(
    "get_connection_status",
    "Returns current WhatsApp connection state ('connected', 'connecting', 'qr_ready', 'disconnected', 'logged_out'), active pairing code / QR availability, and connected user info.",
    {},
    async () => jsonToolResult(baileysClient.getStatus())
  );

  server.tool(
    "request_pairing_code",
    "Requests an 8-digit WhatsApp pairing code for linking a device via phone number instead of scanning a QR code.",
    {
      phoneNumber: z
        .string()
        .describe("Your WhatsApp phone number including country code with digits only (e.g. '15551234567' or '6281234567890')"),
    },
    async ({ phoneNumber }) =>
      runToolAction("Failed to request pairing code", async () => {
        const code = await baileysClient.requestPairingCode(phoneNumber);
        return {
          success: true,
          pairingCode: code,
          message: `Enter code ${code} on your phone under WhatsApp -> Linked Devices -> Link with Phone Number.`,
        };
      })
  );

  server.tool(
    "logout",
    "Logs out the active WhatsApp session and clears local credential files.",
    {
      confirm: z.boolean().describe("Must be true to confirm logout and credential removal"),
    },
    async ({ confirm }) => {
      if (!confirm) {
        return toolErrorResult("Logout cancelled", new Error("confirm must be set to true."));
      }

      await baileysClient.logout();
      return jsonToolResult({ success: true, message: "Logged out and credentials cleared." });
    }
  );
}
