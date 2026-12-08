import fs from "node:fs";
import path from "node:path";
import DatabaseConstructor, { type Database } from "better-sqlite3";
import { SCHEMA_SQL } from "./schema.js";
import { PATHS } from "../config/env.js";
import { logger } from "../utils/logger.js";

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

export function initDatabase(dbPath: string = PATHS.DB_FILE): Database {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseConstructor(dbPath);

  // WAL mode for high concurrency and performance
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");

  db.exec(SCHEMA_SQL);

  logger.debug({ dbPath }, "Initialized SQLite database with WAL mode");
  return db;
}
