import type { Database, Statement } from "better-sqlite3";
import { LIMITS } from "../config/constants.js";
import { clampLimit } from "./database.js";

export interface MessageRecord {
  id: string;
  chatJid: string;
  senderJid: string;
  timestamp: number;
  fromMe: boolean;
  messageType?: string;
  textContent?: string | null;
  mediaPath?: string | null;
  mediaMime?: string | null;
  rawPayload?: string | null;
  status?: string;
}

export interface ListMessagesOptions {
  limit?: number;
  beforeTimestamp?: number;
  beforeId?: string;
}

export interface MessageContextResult {
  targetMessage: MessageRecord | null;
  beforeMessages: MessageRecord[];
  afterMessages: MessageRecord[];
}

export interface SearchMessagesOptions {
  chatJid?: string;
  limit?: number;
}

interface MessageRow {
  id: string;
  chat_jid: string;
  sender_jid: string;
  timestamp: number;
  from_me: number;
  message_type: string;
  text_content: string | null;
  media_path: string | null;
  media_mime: string | null;
  raw_payload: string | null;
  status: string;
}

export class MessagesRepository {
  private readonly upsertStmt: Statement;
  private readonly getStmt: Statement;
  private readonly getRawStmt: Statement;
  private readonly beforeStmt: Statement;
  private readonly afterStmt: Statement;

  constructor(private db: Database) {
    this.upsertStmt = this.db.prepare(`
      INSERT INTO messages (
        id, chat_jid, sender_jid, timestamp, from_me, message_type, text_content, media_path, media_mime, raw_payload, status
      )
      VALUES (
        @id, @chatJid, @senderJid, @timestamp, @fromMe, @messageType, @textContent, @mediaPath, @mediaMime, @rawPayload, @status
      )
      ON CONFLICT(chat_jid, id) DO UPDATE SET
        timestamp = excluded.timestamp,
        message_type = excluded.message_type,
        text_content = COALESCE(excluded.text_content, messages.text_content),
        media_path = COALESCE(excluded.media_path, messages.media_path),
        media_mime = COALESCE(excluded.media_mime, messages.media_mime),
        raw_payload = COALESCE(excluded.raw_payload, messages.raw_payload),
        status = excluded.status
      WHERE
        messages.timestamp IS NOT excluded.timestamp
        OR messages.message_type IS NOT excluded.message_type
        OR COALESCE(excluded.text_content, messages.text_content) IS NOT messages.text_content
        OR COALESCE(excluded.media_path, messages.media_path) IS NOT messages.media_path
        OR COALESCE(excluded.media_mime, messages.media_mime) IS NOT messages.media_mime
        OR COALESCE(excluded.raw_payload, messages.raw_payload) IS NOT messages.raw_payload
        OR messages.status IS NOT excluded.status
    `);

    this.getStmt = this.db.prepare("SELECT * FROM messages WHERE chat_jid = ? AND id = ?");
    this.getRawStmt = this.db.prepare(
      "SELECT raw_payload FROM messages WHERE chat_jid = ? AND id = ?"
    );
    this.beforeStmt = this.db.prepare(`
      SELECT * FROM messages
      WHERE chat_jid = ? AND timestamp <= ? AND id != ?
      ORDER BY timestamp DESC
      LIMIT ?
    `);
    this.afterStmt = this.db.prepare(`
      SELECT * FROM messages
      WHERE chat_jid = ? AND timestamp >= ? AND id != ?
      ORDER BY timestamp ASC
      LIMIT ?
    `);
  }

  private runUpsert(msg: MessageRecord): void {
    this.upsertStmt.run({
      id: msg.id,
      chatJid: msg.chatJid,
      senderJid: msg.senderJid,
      timestamp: msg.timestamp,
      fromMe: msg.fromMe ? 1 : 0,
      messageType: msg.messageType ?? "text",
      textContent: msg.textContent ?? null,
      mediaPath: msg.mediaPath ?? null,
      mediaMime: msg.mediaMime ?? null,
      rawPayload: msg.rawPayload ?? null,
      status: msg.status ?? "received",
    });
  }

  upsertMessage(msg: MessageRecord): void {
    this.runUpsert(msg);
  }

  upsertMessagesBatch(messages: MessageRecord[]): void {
    if (messages.length === 0) return;
    this.db.transaction((items: MessageRecord[]) => {
      for (const msg of items) {
        this.runUpsert(msg);
      }
    })(messages);
  }

  getMessage(chatJid: string, id: string): MessageRecord | null {
    const row = this.getStmt.get(chatJid, id) as MessageRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  getRawMessage(chatJid: string, id: string): string | null {
    const row = this.getRawStmt.get(chatJid, id) as { raw_payload: string | null } | undefined;
    return row?.raw_payload ?? null;
  }

  listMessages(chatJid: string, options: ListMessagesOptions = {}): MessageRecord[] {
    const limit = clampLimit(
      options.limit,
      LIMITS.DEFAULT_MESSAGE_HISTORY_LIMIT,
      LIMITS.MAX_MESSAGE_HISTORY_LIMIT
    );
    const conditions: string[] = ["chat_jid = ?"];
    const params: unknown[] = [chatJid];

    if (options.beforeTimestamp) {
      conditions.push("timestamp < ?");
      params.push(options.beforeTimestamp);
    }

    const sql = `
      SELECT * FROM messages
      WHERE ${conditions.join(" AND ")}
      ORDER BY timestamp DESC
      LIMIT ?
    `;
    params.push(limit);

    const rows = this.db.prepare(sql).all(...params) as MessageRow[];
    return rows.reverse().map((r) => this.mapRow(r));
  }

  getMessageContext(
    chatJid: string,
    messageId: string,
    contextSize: number = LIMITS.DEFAULT_CONTEXT_SIZE
  ): MessageContextResult {
    const boundedSize = clampLimit(
      contextSize,
      LIMITS.DEFAULT_CONTEXT_SIZE,
      LIMITS.MAX_CONTEXT_SIZE
    );
    const target = this.getMessage(chatJid, messageId);

    if (!target) {
      return { targetMessage: null, beforeMessages: [], afterMessages: [] };
    }

    const beforeRows = this.beforeStmt.all(
      chatJid,
      target.timestamp,
      target.id,
      boundedSize
    ) as MessageRow[];

    const afterRows = this.afterStmt.all(
      chatJid,
      target.timestamp,
      target.id,
      boundedSize
    ) as MessageRow[];

    return {
      targetMessage: target,
      beforeMessages: beforeRows.reverse().map((r) => this.mapRow(r)),
      afterMessages: afterRows.map((r) => this.mapRow(r)),
    };
  }

  searchMessages(query: string, options: SearchMessagesOptions = {}): MessageRecord[] {
    const limit = clampLimit(options.limit, LIMITS.DEFAULT_SEARCH_LIMIT, LIMITS.MAX_SEARCH_LIMIT);
    const cleanedQuery = query.replace(/[^\w\s]/gi, " ").replace(/\s+/g, " ").trim();
    if (!cleanedQuery) return [];

    let sql = `
      SELECT m.* FROM messages m
      JOIN messages_fts fts ON m.rowid = fts.rowid
      WHERE messages_fts MATCH ?
    `;
    const params: unknown[] = [`${cleanedQuery}*`];

    if (options.chatJid) {
      sql += " AND m.chat_jid = ?";
      params.push(options.chatJid);
    }

    sql += " ORDER BY m.timestamp DESC LIMIT ?";
    params.push(limit);

    try {
      const rows = this.db.prepare(sql).all(...params) as MessageRow[];
      return rows.map((r) => this.mapRow(r));
    } catch {
      let fallbackSql = "SELECT * FROM messages WHERE text_content LIKE ?";
      const fallbackParams: unknown[] = [`%${query}%`];
      if (options.chatJid) {
        fallbackSql += " AND chat_jid = ?";
        fallbackParams.push(options.chatJid);
      }
      fallbackSql += " ORDER BY timestamp DESC LIMIT ?";
      fallbackParams.push(limit);
      const fallbackRows = this.db.prepare(fallbackSql).all(...fallbackParams) as MessageRow[];
      return fallbackRows.map((r) => this.mapRow(r));
    }
  }

  private mapRow(row: MessageRow): MessageRecord {
    return {
      id: row.id,
      chatJid: row.chat_jid,
      senderJid: row.sender_jid,
      timestamp: row.timestamp,
      fromMe: Boolean(row.from_me),
      messageType: row.message_type,
      textContent: row.text_content,
      mediaPath: row.media_path,
      mediaMime: row.media_mime,
      rawPayload: row.raw_payload,
      status: row.status,
    };
  }
}
