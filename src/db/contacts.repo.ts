import type { Database, Statement } from "better-sqlite3";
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
  private readonly upsertStmt: Statement;
  private readonly getStmt: Statement;

  constructor(private db: Database) {
    this.upsertStmt = this.db.prepare(`
      INSERT INTO contacts (jid, name, notify_name, verified_name, status_text, updated_at)
      VALUES (@jid, @name, @notifyName, @verifiedName, @statusText, @updatedAt)
      ON CONFLICT(jid) DO UPDATE SET
        name = COALESCE(excluded.name, contacts.name),
        notify_name = COALESCE(excluded.notify_name, contacts.notify_name),
        verified_name = COALESCE(excluded.verified_name, contacts.verified_name),
        status_text = COALESCE(excluded.status_text, contacts.status_text),
        updated_at = excluded.updated_at
    `);

    this.getStmt = this.db.prepare("SELECT * FROM contacts WHERE jid = ?");
  }

  private runUpsert(contact: ContactRecord, now: number): void {
    this.upsertStmt.run({
      jid: contact.jid,
      name: contact.name ?? null,
      notifyName: contact.notifyName ?? null,
      verifiedName: contact.verifiedName ?? null,
      statusText: contact.statusText ?? null,
      updatedAt: contact.updatedAt ?? now,
    });
  }

  upsertContact(contact: ContactRecord): void {
    this.runUpsert(contact, Date.now());
  }

  upsertContactsBatch(contacts: ContactRecord[]): void {
    if (contacts.length === 0) return;
    const now = Date.now();
    this.db.transaction((items: ContactRecord[]) => {
      for (const contact of items) {
        this.runUpsert(contact, now);
      }
    })(contacts);
  }

  getContact(jid: string): ContactRecord | null {
    const row = this.getStmt.get(jid) as ContactRow | undefined;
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
