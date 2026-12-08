import { getContentType, type WAMessage, type proto } from "@whiskeysockets/baileys";
import type { MessageRecord, MessagesRepository } from "../../db/messages.repo.js";
import { isGroupJid, toJid } from "../../utils/jid.js";
import type { ChatRecord } from "../../db/chats.repo.js";

export interface ExtractedMessageContent {
  messageType: string;
  textContent: string | null;
  mediaMime: string | null;
  originalFileName?: string;
}

type MessageExtractor = (msg: proto.IMessage) => Omit<ExtractedMessageContent, "messageType"> & {
  messageType?: string;
};

const MESSAGE_EXTRACTORS: Record<string, MessageExtractor> = {
  conversation: (m) => ({
    messageType: "text",
    textContent: m.conversation || null,
    mediaMime: null,
  }),
  extendedTextMessage: (m) => ({
    messageType: "text",
    textContent: m.extendedTextMessage?.text || null,
    mediaMime: null,
  }),
  imageMessage: (m) => ({
    messageType: "image",
    textContent: m.imageMessage?.caption || null,
    mediaMime: m.imageMessage?.mimetype || "image/jpeg",
  }),
  videoMessage: (m) => ({
    messageType: "video",
    textContent: m.videoMessage?.caption || null,
    mediaMime: m.videoMessage?.mimetype || "video/mp4",
  }),
  audioMessage: (m) => ({
    messageType: "audio",
    textContent: null,
    mediaMime: m.audioMessage?.mimetype || "audio/ogg",
  }),
  documentMessage: (m) => ({
    messageType: "document",
    textContent: m.documentMessage?.fileName || m.documentMessage?.caption || null,
    mediaMime: m.documentMessage?.mimetype || "application/octet-stream",
    originalFileName: m.documentMessage?.fileName || undefined,
  }),
  stickerMessage: (m) => ({
    messageType: "sticker",
    textContent: null,
    mediaMime: m.stickerMessage?.mimetype || "image/webp",
  }),
  reactionMessage: (m) => ({
    messageType: "reaction",
    textContent: m.reactionMessage?.text || null,
    mediaMime: null,
  }),
};

/**
 * Extracts normalized content type, text, mime type, and filename from a Baileys message payload.
 */
export function extractMessageContent(message: proto.IMessage | null | undefined): ExtractedMessageContent {
  if (!message) {
    return { messageType: "other", textContent: null, mediaMime: null };
  }

  const contentType = getContentType(message);
  const extractor = contentType ? MESSAGE_EXTRACTORS[contentType] : undefined;
  if (extractor) {
    const extracted = extractor(message);
    return {
      messageType: extracted.messageType || contentType || "other",
      textContent: extracted.textContent,
      mediaMime: extracted.mediaMime,
      originalFileName: extracted.originalFileName,
    };
  }

  return {
    messageType: contentType || "other",
    textContent: null,
    mediaMime: null,
  };
}

/**
 * Converts a raw Baileys WAMessage into a normalized MessageRecord for persistence.
 */
export function normalizeWhatsAppMessage(msg: WAMessage): MessageRecord | null {
  if (!msg.key || !msg.message) return null;

  const chatJid = toJid(msg.key.remoteJid || "");
  const messageId = msg.key.id || "";
  if (!chatJid || !messageId) return null;

  const fromMe = Boolean(msg.key.fromMe);
  const senderJid = msg.key.participant ? toJid(msg.key.participant) : chatJid;
  const timestamp = msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now();
  const extracted = extractMessageContent(msg.message);

  return {
    id: messageId,
    chatJid,
    senderJid,
    timestamp,
    fromMe,
    messageType: extracted.messageType,
    textContent: extracted.textContent,
    mediaMime: extracted.mediaMime,
    rawPayload: JSON.stringify(msg),
    status: fromMe ? "sent" : "received",
  };
}

/**
 * Builds an updated chat metadata record when a message arrives or is sent.
 */
export function buildChatUpdateFromMessage(
  msg: WAMessage,
  record: MessageRecord,
  existingChat: ChatRecord | null
): ChatRecord {
  const unreadCount = record.fromMe ? 0 : (existingChat?.unreadCount || 0) + 1;
  return {
    jid: record.chatJid,
    name: msg.pushName || existingChat?.name || undefined,
    unreadCount,
    lastMessageTimestamp: record.timestamp,
    isGroup: isGroupJid(record.chatJid),
  };
}

/**
 * Loads and parses a previously stored raw WAMessage to satisfy Baileys quoted-reply options.
 */
export function loadQuotedMessage(
  messagesRepo: MessagesRepository,
  chatJid: string,
  quotedMessageId?: string
): WAMessage | undefined {
  if (!quotedMessageId) return undefined;
  const raw = messagesRepo.getRawMessage(chatJid, quotedMessageId);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as WAMessage;
  } catch {
    return undefined;
  }
}
