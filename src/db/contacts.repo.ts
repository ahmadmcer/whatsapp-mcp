import type { Database } from "better-sqlite3";
import { LIMITS } from "../config/constants.js";
import { clampLimit } from "./database.js";

export interface ContactRecord {
  jid: string;
  name?: string | null;
  notifyName?: string | null;
  verifiedName?: string | null;
  statusText?: string | null;
  updatedAt?: number;
}

export interface ListContactsOptions {
  query?: string;
  limit?: number;
}

interface ContactRow {
  jid: string;
  name: string | null;
  notify_name: string | null;
  verified_name: string | null;
  status_text: string | null;
  updated_at: number;
}

export class ContactsRepository {
  constructor(private db: Database) {}

  upsertContact(contact: ContactRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO contacts (jid, name, notify_name, verified_name, status_text, updated_at)
      VALUES (@jid, @name, @notifyName, @verifiedName, @statusText, @updatedAt)
      ON CONFLICT(jid) DO UPDATE SET
        name = COALESCE(excluded.name, contacts.name),
        notify_name = COALESCE(excluded.notify_name, contacts.notify_name),
        verified_name = COALESCE(excluded.verified_name, contacts.verified_name),
        status_text = COALESCE(excluded.status_text, contacts.status_text),
        updated_at = excluded.updated_at
    `);

    stmt.run({
      jid: contact.jid,
      name: contact.name ?? null,
      notifyName: contact.notifyName ?? null,
      verifiedName: contact.verifiedName ?? null,
      statusText: contact.statusText ?? null,
      updatedAt: contact.updatedAt ?? Date.now(),
    });
  }

  getContact(jid: string): ContactRecord | null {
    const row = this.db.prepare("SELECT * FROM contacts WHERE jid = ?").get(jid) as
      | ContactRow
      | undefined;
    return row ? this.mapRow(row) : null;
  }

  listContacts(options: ListContactsOptions = {}): ContactRecord[] {
    const limit = clampLimit(
      options.limit,
      LIMITS.DEFAULT_CONTACT_LIST_LIMIT,
      LIMITS.MAX_CONTACT_LIST_LIMIT
    );
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (options.query) {
      conditions.push("(name LIKE ? OR notify_name LIKE ? OR jid LIKE ?)");
      params.push(`%${options.query}%`, `%${options.query}%`, `%${options.query}%`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const sql = `
      SELECT * FROM contacts
      ${whereClause}
      ORDER BY COALESCE(name, notify_name) ASC
      LIMIT ?
    `;
    params.push(limit);

    const rows = this.db.prepare(sql).all(...params) as ContactRow[];
    return rows.map((r) => this.mapRow(r));
  }

  private mapRow(row: ContactRow): ContactRecord {
    return {
      jid: row.jid,
      name: row.name,
      notifyName: row.notify_name,
      verifiedName: row.verified_name,
      statusText: row.status_text,
      updatedAt: row.updated_at,
    };
  }
}
