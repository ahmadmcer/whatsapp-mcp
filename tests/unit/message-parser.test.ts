import { describe, it, expect } from "vitest";
import type { WAMessage } from "@whiskeysockets/baileys";
import {
  buildChatUpdateFromMessage,
  extractMessageContent,
  normalizeWhatsAppMessage,
} from "../../src/core/whatsapp/message-parser.js";
import { clampLimit } from "../../src/db/database.js";

describe("WhatsApp Message Parser & DB Limit Helpers", () => {
  it("extracts text, media mime, document filenames, and reactions cleanly", () => {
    expect(extractMessageContent({ conversation: "hello" })).toEqual({
      messageType: "text",
      textContent: "hello",
      mediaMime: null,
      originalFileName: undefined,
    });

    expect(
      extractMessageContent({
        documentMessage: { fileName: "report.pdf", mimetype: "application/pdf", caption: "Q4" },
      })
    ).toEqual({
      messageType: "document",
      textContent: "report.pdf",
      mediaMime: "application/pdf",
      originalFileName: "report.pdf",
    });

    expect(extractMessageContent({ reactionMessage: { text: "🔥" } })).toEqual({
      messageType: "reaction",
      textContent: "🔥",
      mediaMime: null,
      originalFileName: undefined,
    });
  });

  it("normalizes WAMessage into database MessageRecord and ChatRecord update", () => {
    const waMessage: WAMessage = {
      key: { remoteJid: "6281234567890@s.whatsapp.net", id: "MSG-1", fromMe: false },
      messageTimestamp: 1700000000,
      pushName: "Budi",
      message: { imageMessage: { caption: "Photo", mimetype: "image/png" } },
    };

    const record = normalizeWhatsAppMessage(waMessage);
    expect(record).not.toBeNull();
    expect(record?.chatJid).toBe("6281234567890@s.whatsapp.net");
    expect(record?.messageType).toBe("image");
    expect(record?.textContent).toBe("Photo");
    expect(record?.mediaMime).toBe("image/png");
    expect(record?.timestamp).toBe(1700000000 * 1000);

    const chatUpdate = buildChatUpdateFromMessage(waMessage, record!, {
      jid: "6281234567890@s.whatsapp.net",
      unreadCount: 2,
    });
    expect(chatUpdate.unreadCount).toBe(3);
    expect(chatUpdate.name).toBe("Budi");
  });

  it("clamps pagination limits safely within [1, maxLimit]", () => {
    expect(clampLimit(undefined, 25, 100)).toBe(25);
    expect(clampLimit(Number.NaN, 25, 100)).toBe(25);
    expect(clampLimit(0, 25, 100)).toBe(1);
    expect(clampLimit(-5, 25, 100)).toBe(1);
    expect(clampLimit(500, 25, 100)).toBe(100);
    expect(clampLimit(42.9, 25, 100)).toBe(42);
  });
});
