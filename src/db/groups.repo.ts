import type { Database, Statement } from "better-sqlite3";

export interface GroupParticipant {
  id: string;
  admin?: "admin" | "superadmin" | null;
}

export interface GroupMetadataRecord {
  jid: string;
  subject: string;
  description?: string | null;
  ownerJid?: string | null;
  creationTimestamp?: number;
  participants: GroupParticipant[];
  updatedAt?: number;
}

interface GroupRow {
  jid: string;
  subject: string;
  description: string | null;
  owner_jid: string | null;
  creation_timestamp: number;
  participants_json: string | null;
  updated_at: number;
}

export class GroupsRepository {
  private readonly upsertStmt: Statement;
  private readonly getStmt: Statement;
  private readonly listStmt: Statement;

  constructor(private db: Database) {
    this.upsertStmt = this.db.prepare(`
      INSERT INTO groups_metadata (jid, subject, description, owner_jid, creation_timestamp, participants_json, updated_at)
      VALUES (@jid, @subject, @description, @ownerJid, @creationTimestamp, @participantsJson, @updatedAt)
      ON CONFLICT(jid) DO UPDATE SET
        subject = excluded.subject,
        description = excluded.description,
        owner_jid = excluded.owner_jid,
        creation_timestamp = excluded.creation_timestamp,
        participants_json = excluded.participants_json,
        updated_at = excluded.updated_at
    `);
    this.getStmt = this.db.prepare("SELECT * FROM groups_metadata WHERE jid = ?");
    this.listStmt = this.db.prepare("SELECT * FROM groups_metadata ORDER BY subject ASC");
  }

  upsertGroup(group: GroupMetadataRecord): void {
    this.upsertStmt.run({
      jid: group.jid,
      subject: group.subject,
      description: group.description ?? null,
      ownerJid: group.ownerJid ?? null,
      creationTimestamp: group.creationTimestamp ?? 0,
      participantsJson: JSON.stringify(group.participants || []),
      updatedAt: group.updatedAt ?? Date.now(),
    });
  }

  getGroup(jid: string): GroupMetadataRecord | null {
    const row = this.getStmt.get(jid) as GroupRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  listGroups(): GroupMetadataRecord[] {
    const rows = this.listStmt.all() as GroupRow[];
    return rows.map((r) => this.mapRow(r));
  }

  private mapRow(row: GroupRow): GroupMetadataRecord {
    let participants: GroupParticipant[] = [];
    try {
      if (row.participants_json) {
        participants = JSON.parse(row.participants_json) as GroupParticipant[];
      }
    } catch {
      participants = [];
    }

    return {
      jid: row.jid,
      subject: row.subject,
      description: row.description,
      ownerJid: row.owner_jid,
      creationTimestamp: row.creation_timestamp,
      participants,
      updatedAt: row.updated_at,
    };
  }
}
