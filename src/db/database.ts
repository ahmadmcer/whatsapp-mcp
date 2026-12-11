import fs from "node:fs";
import path from "node:path";
import DatabaseConstructor, { type Database } from "better-sqlite3";
import { BASE_SCHEMA_SQL, FTS_SCHEMA_SQL } from "./schema.js";
import { PATHS } from "../config/env.js";
import { logger } from "../utils/logger.js";

const FTS_EXTERNAL_CONTENT_PATTERN = /content\s*=\s*['"]?messages['"]?/i;

/**
 * Clamps an optional user-provided pagination limit to [1, maxLimit].
 */
export function clampLimit(
  value: number | undefined,
  defaultLimit: number,
  maxLimit: number
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return defaultLimit;
  }
  return Math.max(1, Math.min(Math.floor(value), maxLimit));
}

function migrateMessagesFtsIfNeeded(db: Database): void {
  const ftsTable = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts'")
    .get() as { sql: string | null } | undefined;

  const updateTrigger = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'trg_messages_au'")
    .get() as { sql: string | null } | undefined;

  if (!ftsTable) {
    db.exec(FTS_SCHEMA_SQL);
    const hasMessages = Boolean(db.prepare("SELECT 1 FROM messages LIMIT 1").get());
    if (hasMessages) {
      db.exec("INSERT INTO messages_fts(messages_fts) VALUES('rebuild');");
    }
    return;
  }

  const hasLegacyFtsTable = Boolean(
    ftsTable.sql && !FTS_EXTERNAL_CONTENT_PATTERN.test(ftsTable.sql)
  );
  const hasLegacyUpdateTrigger = Boolean(
    updateTrigger?.sql && !updateTrigger.sql.includes("'delete'")
  );

  if (hasLegacyFtsTable || hasLegacyUpdateTrigger) {
    logger.info("Migrating messages_fts to external-content FTS5 index");
    db.transaction(() => {
      db.exec(`
        DROP TRIGGER IF EXISTS trg_messages_ai;
        DROP TRIGGER IF EXISTS trg_messages_ad;
        DROP TRIGGER IF EXISTS trg_messages_au;
        DROP TABLE IF EXISTS messages_fts;
      `);
      db.exec(FTS_SCHEMA_SQL);
      db.exec("INSERT INTO messages_fts(messages_fts) VALUES('rebuild');");
    })();
    logger.info("Completed messages_fts external-content migration");
    return;
  }

  db.exec(FTS_SCHEMA_SQL);
}

export function initDatabase(dbPath: string = PATHS.DB_FILE): Database {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseConstructor(dbPath);

  // WAL mode for high concurrency and performance
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");

  db.exec(BASE_SCHEMA_SQL);
  migrateMessagesFtsIfNeeded(db);

  logger.debug({ dbPath }, "Initialized SQLite database with WAL mode");
  return db;
}
