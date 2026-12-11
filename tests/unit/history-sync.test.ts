import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import type { WAMessage } from "@whiskeysockets/baileys";

describe("BaileysClient chunked history sync persistence", () => {
  let tempDbPath: string;
  let originalEnvDb: string | undefined;

  beforeEach(() => {
    originalEnvDb = process.env.WHATSAPP_DB_FILE;
    tempDbPath = path.join(
      os.tmpdir(),
      `test-wa-sync-${Date.now()}-${Math.random().toString(36).substring(7)}.db`
    );
    process.env.WHATSAPP_DB_FILE = tempDbPath;
    vi.resetModules();
  });

  afterEach(() => {
    if (originalEnvDb === undefined) {
      delete process.env.WHATSAPP_DB_FILE;
    } else {
      process.env.WHATSAPP_DB_FILE = originalEnvDb;
    }

    for (const suffix of ["", "-wal", "-shm"]) {
      const target = `${tempDbPath}${suffix}`;
      try {
        if (fs.existsSync(target)) fs.unlinkSync(target);
      } catch {
        // Ignored
      }
    }
  });

  it("persists large history sync batches in chunks without blocking the event loop", async () => {
    const { BaileysClient } = await import("../../src/core/baileys.js");
    const client = new BaileysClient();

    try {
      const totalMessages = 1250;
      const chatJid = "628111222333@s.whatsapp.net";
      const messages: WAMessage[] = Array.from({ length: totalMessages }, (_, idx) => ({
        key: {
          remoteJid: chatJid,
          id: `HIST-${idx}`,
          fromMe: false,
        },
        messageTimestamp: 1700000000 + idx,
        pushName: "Sender",
        message: { conversation: `History message number ${idx}` },
      }));

      let timerFiredDuringSync = false;
      const timer = setTimeout(() => {
        timerFiredDuringSync = true;
      }, 0);

      await client.persistHistorySync({
        chats: [
          {
            id: chatJid,
            name: "Alice",
            unreadCount: 2,
            conversationTimestamp: 1700000100,
          },
        ],
        contacts: [{ id: chatJid, name: "Alice" }],
        messages,
        isLatest: true,
      });

      clearTimeout(timer);
      expect(timerFiredDuringSync).toBe(true);

      const chat = client.chatsRepo.getChat(chatJid);
      expect(chat?.name).toBe("Alice");
      expect(chat?.unreadCount).toBe(2);
      expect(chat?.lastMessageTimestamp).toBe((1700000000 + totalMessages - 1) * 1000);

      const results = client.messagesRepo.searchMessages("number", { limit: 100 });
      expect(results).toHaveLength(100);

      // Re-sync identical messages to verify idempotent update performance
      await client.persistHistorySync({
        chats: [],
        contacts: [],
        messages,
        isLatest: true,
      });
      expect(client.messagesRepo.getMessage(chatJid, "HIST-0")?.textContent).toBe(
        "History message number 0"
      );
    } finally {
      await client.stop();
      client.db.close();
    }
  });
});
