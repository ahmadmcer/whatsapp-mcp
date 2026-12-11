import type { Database, Statement } from "better-sqlite3";
import { LIMITS } from "../config/constants.js";
import { isGroupJid } from "../utils/jid.js";
import { clampLimit } from "./database.js";

export interface ChatRecord {
  jid: string;
  name?: string | null;
  unreadCount?: number;
  lastMessageTimestamp?: number;
  isGroup?: boolean;
  isArchived?: boolean;
  isPinned?: boolean;
  updatedAt?: number;
}

export interface ChatTimestampUpdate {
  jid: string;
  timestamp: number;
}

export interface ListChatsOptions {
  limit?: number;
  query?: string;
  unreadOnly?: boolean;
}

interface ChatRow {
  jid: string;
  name: string | null;
  unread_count: number;
  last_message_timestamp: number;
  is_group: number;
  is_archived: number;
  is_pinned: number;
  updated_at: number;
}

export class ChatsRepository {
  private readonly upsertStmt: Statement;
  private readonly ensureTimestampStmt: Statement;
  private readonly getStmt: Statement;
  private readonly markReadStmt: Statement;

  constructor(private db: Database) {
    this.upsertStmt = this.db.prepare(`
      INSERT INTO chats (jid, name, unread_count, last_message_timestamp, is_group, is_archived, is_pinned, updated_at)
      VALUES (@jid, @name, @unreadCount, @lastMessageTimestamp, @isGroup, @isArchived, @isPinned, @updatedAt)
      ON CONFLICT(jid) DO UPDATE SET
        name = COALESCE(excluded.name, chats.name),
        unread_count = COALESCE(excluded.unread_count, chats.unread_count),
        last_message_timestamp = MAX(chats.last_message_timestamp, excluded.last_message_timestamp),
        is_group = COALESCE(excluded.is_group, chats.is_group),
        is_archived = COALESCE(excluded.is_archived, chats.is_archived),
        is_pinned = COALESCE(excluded.is_pinned, chats.is_pinned),
        updated_at = excluded.updated_at
    `);

    this.ensureTimestampStmt = this.db.prepare(`
      INSERT INTO chats (jid, unread_count, last_message_timestamp, is_group, updated_at)
      VALUES (@jid, 0, @timestamp, @isGroup, @updatedAt)
      ON CONFLICT(jid) DO UPDATE SET
        last_message_timestamp = MAX(chats.last_message_timestamp, excluded.last_message_timestamp),
        updated_at = excluded.updated_at
      WHERE excluded.last_message_timestamp > chats.last_message_timestamp
    `);

    this.getStmt = this.db.prepare("SELECT * FROM chats WHERE jid = ?");
    this.markReadStmt = this.db.prepare(
      "UPDATE chats SET unread_count = 0, updated_at = ? WHERE jid = ?"
    );
  }

  private runUpsert(chat: ChatRecord, now: number): void {
    this.upsertStmt.run({
      jid: chat.jid,
      name: chat.name ?? null,
      unreadCount: chat.unreadCount ?? 0,
      lastMessageTimestamp: chat.lastMessageTimestamp ?? 0,
      isGroup: chat.isGroup ? 1 : 0,
      isArchived: chat.isArchived ? 1 : 0,
      isPinned: chat.isPinned ? 1 : 0,
      updatedAt: chat.updatedAt ?? now,
    });
  }

  upsertChat(chat: ChatRecord): void {
    this.runUpsert(chat, Date.now());
  }

  upsertChatsBatch(chats: ChatRecord[]): void {
    if (chats.length === 0) return;
    const now = Date.now();
    this.db.transaction((items: ChatRecord[]) => {
      for (const chat of items) {
        this.runUpsert(chat, now);
      }
    })(chats);
  }

  ensureChatTimestampsBatch(updates: ChatTimestampUpdate[]): void {
    if (updates.length === 0) return;
    const now = Date.now();
    this.db.transaction((items: ChatTimestampUpdate[]) => {
      for (const item of items) {
        this.ensureTimestampStmt.run({
          jid: item.jid,
          timestamp: item.timestamp,
          isGroup: isGroupJid(item.jid) ? 1 : 0,
          updatedAt: now,
        });
      }
    })(updates);
  }

  getChat(jid: string): ChatRecord | null {
    const row = this.getStmt.get(jid) as ChatRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  listChats(options: ListChatsOptions = {}): ChatRecord[] {
    const limit = clampLimit(options.limit, LIMITS.DEFAULT_CHAT_LIST_LIMIT, LIMITS.MAX_CHAT_LIST_LIMIT);
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (options.unreadOnly) {
      conditions.push("unread_count > 0");
    }

    if (options.query) {
      conditions.push("(name LIKE ? OR jid LIKE ?)");
      params.push(`%${options.query}%`, `%${options.query}%`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const sql = `
      SELECT * FROM chats
      ${whereClause}
      ORDER BY last_message_timestamp DESC
      LIMIT ?
    `;

    params.push(limit);
    const rows = this.db.prepare(sql).all(...params) as ChatRow[];
    return rows.map((r) => this.mapRow(r));
  }

  markChatRead(jid: string): void {
    this.markReadStmt.run(Date.now(), jid);
  }

  private mapRow(row: ChatRow): ChatRecord {
    return {
      jid: row.jid,
      name: row.name,
      unreadCount: row.unread_count,
      lastMessageTimestamp: row.last_message_timestamp,
      isGroup: Boolean(row.is_group),
      isArchived: Boolean(row.is_archived),
      isPinned: Boolean(row.is_pinned),
      updatedAt: row.updated_at,
    };
  }
}
