import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { baileysClient } from "../../core/baileys.js";
import { jsonToolResult, runToolAction } from "./response.js";

export function registerGroupTools(server: McpServer): void {
  server.tool(
    "list_groups",
    "Lists all joined WhatsApp groups with participant counts and metadata.",
    {},
    async () => {
      const groups = baileysClient.groupsRepo.listGroups();
      return jsonToolResult({ count: groups.length, groups });
    }
  );

  server.tool(
    "get_group_metadata",
    "Retrieves full group metadata, including description, owner, creation date, and participant member list with admin privileges.",
    {
      groupJid: z.string().describe("Group JID (e.g. '120363025441234567@g.us')"),
    },
    async ({ groupJid }) =>
      runToolAction("Failed to fetch group metadata", () => baileysClient.getGroupMetadata(groupJid))
  );

  server.tool(
    "create_group",
    "Creates a new WhatsApp group with specified title and initial member phone numbers or JIDs.",
    {
      subject: z.string().describe("Group subject/name (up to 100 characters)"),
      participants: z
        .array(z.string())
        .describe("Array of participant phone numbers with country codes or JIDs to add to the new group"),
    },
    async ({ subject, participants }) =>
      runToolAction("Failed to create group", () => baileysClient.createGroup(subject, participants))
  );

  server.tool(
    "manage_group_participants",
    "Adds, removes, promotes to admin, or demotes from admin participants in a WhatsApp group.",
    {
      groupJid: z.string().describe("Target group JID"),
      action: z
        .enum(["add", "remove", "promote", "demote"])
        .describe("Action to perform on the specified participants"),
      participants: z.array(z.string()).describe("Array of participant phone numbers or JIDs"),
    },
    async ({ groupJid, action, participants }) =>
      runToolAction(`Failed to ${action} participants`, () =>
        baileysClient.manageGroupParticipants(groupJid, action, participants)
      )
  );

  server.tool(
    "get_group_invite_link",
    "Gets or regenerates an invite link URL (https://chat.whatsapp.com/...) for a group.",
    {
      groupJid: z.string().describe("Target group JID"),
      revoke: z
        .boolean()
        .optional()
        .describe("If true, revokes the current invite link and generates a new one"),
    },
    async ({ groupJid, revoke }) =>
      runToolAction("Failed to get group invite link", async () => {
        const inviteLink = await baileysClient.getGroupInviteCode(groupJid, revoke);
        return { groupJid, inviteLink };
      })
  );
}
