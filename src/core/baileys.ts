import makeWASocket, {
  DisconnectReason,
  type AnyMessageContent,
  type BaileysEventMap,
  type Contact,
  type GroupMetadata,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import { EventEmitter } from "node:events";
import type { Database } from "better-sqlite3";
import { loadAuthState } from "./auth.js";
import { rateLimiter } from "./rate-limiter.js";
import { mediaManager, type OutboundMediaType, type SavedMediaResult } from "./media.js";
import { resolveWhatsAppVersion } from "./whatsapp/version.js";
import {
  buildChatUpdateFromMessage,
  loadQuotedMessage,
  normalizeWhatsAppMessage,
} from "./whatsapp/message-parser.js";
import { initDatabase } from "../db/database.js";
import { ChatsRepository, type ChatRecord } from "../db/chats.repo.js";
import { MessagesRepository, type MessageRecord } from "../db/messages.repo.js";
import { ContactsRepository, type ContactRecord } from "../db/contacts.repo.js";
import { GroupsRepository, type GroupMetadataRecord } from "../db/groups.repo.js";
import { isGroupJid, jidToPhoneNumber, toJid } from "../utils/jid.js";
import { RECONNECT } from "../config/constants.js";
import { logger } from "../utils/logger.js";

const HISTORY_SYNC_CHUNK_SIZE = 500;

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "qr_ready"
  | "logged_out";

export interface UserSessionInfo {
  jid: string;
  name?: string;
  phoneNumber?: string;
}

export interface ConnectionStateSnapshot {
  status: ConnectionStatus;
  qr: string | null;
  pairingCode: string | null;
  user: UserSessionInfo | null;
}

export interface SendMessageResult {
  id?: string | null;
  chatJid: string;
  status: "sent";
  timestamp: number;
  mediaType?: OutboundMediaType;
}

export interface ReactionResult {
  success: boolean;
  chatJid: string;
  messageId: string;
  emoji: string;
  resultKey?: string | null;
}

export class BaileysClient extends EventEmitter {
  private sock: WASocket | null = null;
  private startPromise: Promise<void> | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private status: ConnectionStatus = "disconnected";
  private latestQr: string | null = null;
  private pairingCode: string | null = null;
  private userInfo: UserSessionInfo | null = null;
  private reconnectAttempts = 0;
  private isExplicitStop = false;
  private historySyncQueue: Promise<void> = Promise.resolve();

  public readonly db: Database = initDatabase();
  public readonly chatsRepo = new ChatsRepository(this.db);
  public readonly messagesRepo = new MessagesRepository(this.db);
  public readonly contactsRepo = new ContactsRepository(this.db);
  public readonly groupsRepo = new GroupsRepository(this.db);

  getStatus(): ConnectionStateSnapshot {
    return {
      status: this.status,
      qr: this.latestQr,
      pairingCode: this.pairingCode,
      user: this.userInfo,
    };
  }

  getSocket(): WASocket | null {
    return this.sock;
  }

  private setStatus(status: ConnectionStatus): void {
    this.status = status;
    this.emit("status", status);
  }

  private requireSocket(): WASocket {
    if (!this.sock) {
      throw new Error("WhatsApp socket not connected");
    }
    return this.sock;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  async start(): Promise<void> {
    if (this.status === "connected" && this.sock) {
      return;
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.clearReconnectTimer();
    this.isExplicitStop = false;

    this.startPromise = this.connectSocket().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  async stop(): Promise<void> {
    this.isExplicitStop = true;
    this.clearReconnectTimer();

    if (this.sock) {
      const currentSock = this.sock;
      this.sock = null;
      try {
        currentSock.end(undefined);
      } catch (err) {
        logger.debug({ err }, "Ignored error while ending WhatsApp socket");
      }
    }

    await this.historySyncQueue;
    this.setStatus("disconnected");
  }

  private async connectSocket(): Promise<void> {
    this.setStatus("connecting");

    const [{ state, saveCreds, clearAuth }, version] = await Promise.all([
      loadAuthState(),
      resolveWhatsAppVersion(),
    ]);

    const baileysLogger = logger.child(
      { module: "baileys" },
      { level: process.env.BAILEYS_LOG_LEVEL || "warn" }
    );

    const sock = makeWASocket({
      auth: state,
      logger: baileysLogger,
      ...(version ? { version } : {}),
      printQRInTerminal: false,
      browser: ["whatsapp-mcp", "Chrome", "1.0.0"],
      getMessage: async (key) => {
        if (!key.remoteJid || !key.id) return undefined;
        const raw = this.messagesRepo.getRawMessage(key.remoteJid, key.id);
        if (!raw) return undefined;
        try {
          return JSON.parse(raw);
        } catch {
          return undefined;
        }
      },
      cachedGroupMetadata: async (jid) => {
        const group = this.groupsRepo.getGroup(jid);
        return (group as unknown as GroupMetadata) || undefined;
      },
    });

    this.sock = sock;
    this.bindSocketEvents(sock, saveCreds, clearAuth);
  }

  private bindSocketEvents(
    sock: WASocket,
    saveCreds: () => Promise<void>,
    clearAuth: () => void
  ): void {
    sock.ev.on("creds.update", () => {
      if (this.sock === sock) {
        saveCreds().catch((err) => {
          logger.error({ err }, "Failed saving WhatsApp credentials");
        });
      }
    });

    sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
      if (this.sock !== sock) return;

      if (qr) {
        this.latestQr = qr;
        this.setStatus("qr_ready");
        this.emit("qr", qr);
      }

      if (connection === "open") {
        this.latestQr = null;
        this.pairingCode = null;
        this.reconnectAttempts = 0;

        const userJid = sock.user?.id ? toJid(sock.user.id.split(":")[0]) : "unknown";
        this.userInfo = {
          jid: userJid,
          name: sock.user?.name || undefined,
          phoneNumber: jidToPhoneNumber(userJid) || undefined,
        };

        logger.info({ user: this.userInfo }, "Connected to WhatsApp successfully");
        this.emit("connected", this.userInfo);
        this.setStatus("connected");
      }

      if (connection === "close") {
        const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;

        logger.warn(
          { statusCode, error: lastDisconnect?.error, isLoggedOut },
          "WhatsApp connection closed"
        );

        this.sock = null;

        if (isLoggedOut) {
          this.userInfo = null;
          this.latestQr = null;
          clearAuth();
          this.setStatus("logged_out");
        } else if (!this.isExplicitStop) {
          this.setStatus("disconnected");
          this.scheduleReconnect();
        }
      }
    });

    sock.ev.on("messages.upsert", ({ messages }) => {
      if (messages.length === 0) return;
      if (messages.length === 1) {
        this.processIncomingMessage(messages[0]);
        return;
      }
      this.db.transaction((batch: WAMessage[]) => {
        for (const msg of batch) {
          this.processIncomingMessage(msg);
        }
      })(messages);
    });

    sock.ev.on("messaging-history.set", (payload) => {
      logger.info(
        {
          chatsCount: payload.chats.length,
          contactsCount: payload.contacts.length,
          messagesCount: payload.messages.length,
          isLatest: payload.isLatest,
        },
        "Received history sync from WhatsApp"
      );

      this.enqueueHistorySync(() => this.persistHistorySync(payload));
    });

    sock.ev.on("contacts.upsert", (contacts) => {
      this.upsertContacts(contacts);
    });

    sock.ev.on("group-participants.update", async ({ id }) => {
      try {
        const metadata = await sock.groupMetadata(id);
        this.cacheGroupMetadata(metadata);
      } catch (err) {
        logger.debug({ err, groupJid: id }, "Could not refresh group metadata on participants update");
      }
    });
  }

  async requestPairingCode(phoneNumber: string): Promise<string> {
    if (!this.sock) {
      await this.start();
    }

    const cleanNumber = phoneNumber.replace(/\D/g, "");
    if (!cleanNumber) {
      throw new Error("Invalid phone number. Provide numbers with country code (e.g. 15551234567)");
    }

    const sock = this.requireSocket();
    const code = await sock.requestPairingCode(cleanNumber);
    this.pairingCode = code;
    this.emit("pairingCode", code);
    return code;
  }

  async logout(): Promise<void> {
    this.isExplicitStop = true;
    this.clearReconnectTimer();

    if (this.sock) {
      try {
        await this.sock.logout();
      } catch (err) {
        logger.warn({ err }, "Error during socket logout call");
      }
    }

    await this.historySyncQueue;
    const { clearAuth } = await loadAuthState();
    clearAuth();
    this.userInfo = null;
    this.latestQr = null;
    this.sock = null;
    this.setStatus("logged_out");
  }

  async sendMessage(
    recipient: string,
    text: string,
    options: { quotedMessageId?: string; mentions?: string[]; dryRun?: boolean } = {}
  ): Promise<SendMessageResult> {
    const targetJid = toJid(recipient);
    const payload: AnyMessageContent = {
      text,
      mentions: options.mentions?.map(toJid),
    };

    return this.sendQueuedPayload(targetJid, payload, {
      quotedMessageId: options.quotedMessageId,
      dryRun: options.dryRun,
    });
  }

  async sendMedia(
    recipient: string,
    mediaPathOrUrl: string,
    mediaType: OutboundMediaType,
    options: { caption?: string; quotedMessageId?: string; dryRun?: boolean } = {}
  ): Promise<SendMessageResult> {
    const targetJid = toJid(recipient);
    const content = mediaManager.resolveOutboundMedia(mediaPathOrUrl, mediaType, options.caption);

    const result = await this.sendQueuedPayload(targetJid, content, {
      quotedMessageId: options.quotedMessageId,
      dryRun: options.dryRun,
    });
    return { ...result, mediaType };
  }

  private async sendQueuedPayload(
    targetJid: string,
    payload: AnyMessageContent,
    options: { quotedMessageId?: string; dryRun?: boolean }
  ): Promise<SendMessageResult> {
    return rateLimiter.executeWithSimulation({
      recipientJid: targetJid,
      dryRun: options.dryRun,
      sendComposing: async (jid) => {
        if (this.sock) await this.sock.sendPresenceUpdate("composing", jid);
      },
      action: async () => {
        const sock = this.requireSocket();
        const quoted = loadQuotedMessage(this.messagesRepo, targetJid, options.quotedMessageId);
        const result = await sock.sendMessage(targetJid, payload, { quoted });
        if (result) {
          this.processIncomingMessage(result);
        }
        return {
          id: result?.key.id,
          chatJid: targetJid,
          status: "sent",
          timestamp: Date.now(),
        };
      },
    });
  }

  async reactToMessage(chat: string, messageId: string, emoji: string): Promise<ReactionResult> {
    const chatJid = toJid(chat);
    const sock = this.requireSocket();

    const message = this.messagesRepo.getMessage(chatJid, messageId);
    const result = await sock.sendMessage(chatJid, {
      react: {
        text: emoji,
        key: {
          remoteJid: chatJid,
          id: messageId,
          fromMe: message ? message.fromMe : false,
        },
      },
    });

    return {
      success: true,
      chatJid,
      messageId,
      emoji,
      resultKey: result?.key.id,
    };
  }

  async downloadMedia(
    chat: string,
    messageId: string,
    includeBase64 = false
  ): Promise<SavedMediaResult> {
    const chatJid = toJid(chat);
    const sock = this.requireSocket();

    const raw = this.messagesRepo.getRawMessage(chatJid, messageId);
    if (!raw) throw new Error(`Message ${messageId} not found in chat ${chatJid}`);

    const msg: WAMessage = JSON.parse(raw);
    const saved = await mediaManager.downloadAndSaveMedia(msg, sock, includeBase64);

    this.messagesRepo.upsertMessage({
      id: messageId,
      chatJid,
      senderJid: msg.key.participant || chatJid,
      timestamp: Number(msg.messageTimestamp) * 1000 || Date.now(),
      fromMe: Boolean(msg.key.fromMe),
      mediaPath: saved.filePath,
      mediaMime: saved.mimeType,
      rawPayload: raw,
    });

    return saved;
  }

  async getGroupMetadata(group: string): Promise<GroupMetadata | GroupMetadataRecord> {
    const groupJid = toJid(group);
    if (!isGroupJid(groupJid)) {
      throw new Error(`${groupJid} is not a valid WhatsApp group JID`);
    }

    if (this.sock) {
      try {
        const metadata = await this.sock.groupMetadata(groupJid);
        this.cacheGroupMetadata(metadata);
        return metadata;
      } catch (err) {
        logger.debug({ err, groupJid }, "Could not fetch live group metadata, using cached");
      }
    }

    const cached = this.groupsRepo.getGroup(groupJid);
    if (!cached) throw new Error(`Group metadata for ${groupJid} not found`);
    return cached;
  }

  async createGroup(subject: string, participants: string[]): Promise<GroupMetadata> {
    const sock = this.requireSocket();
    return sock.groupCreate(subject, participants.map(toJid));
  }

  async manageGroupParticipants(
    group: string,
    action: "add" | "remove" | "promote" | "demote",
    participants: string[]
  ): Promise<unknown> {
    const groupJid = toJid(group);
    const sock = this.requireSocket();
    return sock.groupParticipantsUpdate(groupJid, participants.map(toJid), action);
  }

  async getGroupInviteCode(group: string, revoke = false): Promise<string> {
    const groupJid = toJid(group);
    const sock = this.requireSocket();
    if (revoke) {
      await sock.groupRevokeInvite(groupJid);
    }
    const code = await sock.groupInviteCode(groupJid);
    return `https://chat.whatsapp.com/${code}`;
  }

  private enqueueHistorySync(task: () => Promise<void>): void {
    this.historySyncQueue = this.historySyncQueue
      .then(task)
      .catch((err) => {
        logger.error({ err }, "Failed persisting WhatsApp history sync");
      });
  }

  private async persistInChunks<T>(
    items: readonly T[],
    chunkSize: number,
    persistBatch: (batch: T[]) => void
  ): Promise<void> {
    for (let i = 0; i < items.length; i += chunkSize) {
      if (this.isExplicitStop) return;
      persistBatch(items.slice(i, i + chunkSize));
      if (i + chunkSize < items.length) {
        await yieldToEventLoop();
      }
    }
  }

  /**
   * Persists history sync payloads in chunked SQLite transactions while yielding
   * between chunks so HTTP/MCP requests and WhatsApp heartbeats stay responsive.
   */
  public async persistHistorySync(
    payload: Pick<
      BaileysEventMap["messaging-history.set"],
      "chats" | "contacts" | "messages" | "isLatest"
    >
  ): Promise<void> {
    const startedAt = Date.now();
    const { chats, contacts, messages, isLatest } = payload;

    await this.persistInChunks(chats, HISTORY_SYNC_CHUNK_SIZE, (chunk) => {
      const records: ChatRecord[] = [];
      for (const chat of chunk) {
        if (!chat.id) continue;
        records.push({
          jid: chat.id,
          name: chat.name || undefined,
          unreadCount: chat.unreadCount ?? 0,
          lastMessageTimestamp: Number(chat.conversationTimestamp || 0) * 1000 || 0,
          isGroup: isGroupJid(chat.id),
          isArchived: Boolean(chat.archived),
          isPinned: Boolean(chat.pinned),
        });
      }
      this.chatsRepo.upsertChatsBatch(records);
    });

    if (this.isExplicitStop) return;
    await this.persistInChunks(contacts, HISTORY_SYNC_CHUNK_SIZE, (chunk) => {
      this.upsertContacts(chunk);
    });

    if (this.isExplicitStop) return;
    await this.persistInChunks(messages, HISTORY_SYNC_CHUNK_SIZE, (chunk) => {
      const messageRecords: MessageRecord[] = [];
      const chatLatestTimestamps = new Map<string, number>();

      for (const msg of chunk) {
        const record = normalizeWhatsAppMessage(msg);
        if (!record) continue;
        messageRecords.push(record);

        const prevTs = chatLatestTimestamps.get(record.chatJid) ?? 0;
        if (record.timestamp > prevTs) {
          chatLatestTimestamps.set(record.chatJid, record.timestamp);
        }
      }

      this.messagesRepo.upsertMessagesBatch(messageRecords);
      if (chatLatestTimestamps.size > 0) {
        const timestampUpdates = Array.from(chatLatestTimestamps, ([jid, timestamp]) => ({
          jid,
          timestamp,
        }));
        this.chatsRepo.ensureChatTimestampsBatch(timestampUpdates);
      }
    });

    if (!this.isExplicitStop) {
      logger.info(
        {
          chatsCount: chats.length,
          contactsCount: contacts.length,
          messagesCount: messages.length,
          isLatest,
          durationMs: Date.now() - startedAt,
        },
        "Completed history sync persistence"
      );
    }
  }

  private upsertContacts(contacts: Contact[]): void {
    const records: ContactRecord[] = [];
    for (const contact of contacts) {
      if (!contact.id) continue;
      records.push({
        jid: contact.id,
        name: contact.name || undefined,
        notifyName: contact.notify || undefined,
        verifiedName: contact.verifiedName || undefined,
      });
    }
    this.contactsRepo.upsertContactsBatch(records);
  }

  private processIncomingMessage(msg: WAMessage): void {
    const record = normalizeWhatsAppMessage(msg);
    if (!record) return;

    this.messagesRepo.upsertMessage(record);

    const existingChat = this.chatsRepo.getChat(record.chatJid);
    this.chatsRepo.upsertChat(buildChatUpdateFromMessage(msg, record, existingChat));
  }

  private cacheGroupMetadata(metadata: GroupMetadata | null | undefined): void {
    if (!metadata || !metadata.id) return;
    this.groupsRepo.upsertGroup({
      jid: metadata.id,
      subject: metadata.subject,
      description: metadata.desc || undefined,
      ownerJid: metadata.owner || undefined,
      creationTimestamp: metadata.creation ? metadata.creation * 1000 : undefined,
      participants: (metadata.participants || []).map((p) => ({
        id: p.id,
        admin: p.admin === "admin" || p.admin === "superadmin" ? p.admin : null,
      })),
    });
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    this.reconnectAttempts += 1;
    const delay = Math.min(
      RECONNECT.INITIAL_DELAY_MS * Math.pow(RECONNECT.FACTOR, this.reconnectAttempts - 1),
      RECONNECT.MAX_DELAY_MS
    );

    logger.info({ attempt: this.reconnectAttempts, delayMs: delay }, "Scheduling WhatsApp reconnect");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.isExplicitStop && this.status !== "connected") {
        this.start().catch((err) => {
          logger.error({ err }, "Reconnect attempt failed");
        });
      }
    }, delay);
  }
}

export const baileysClient = new BaileysClient();
