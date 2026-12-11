import fs from "node:fs";
import { useMultiFileAuthState, type AuthenticationState } from "@whiskeysockets/baileys";
import { PATHS } from "../config/env.js";
import { logger } from "../utils/logger.js";

const LOCK_RETRY_CODES = new Set(["EBUSY", "EPERM"]);
const MAX_LOCK_RETRIES = 4;
const BASE_RETRY_DELAY_MS = 50;

function isTransientFileLockError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null | undefined)?.code;
  return typeof code === "string" && LOCK_RETRY_CODES.has(code);
}

async function withFileLockRetry<T>(operation: () => Promise<T> | T): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err) {
      attempt += 1;
      if (!isTransientFileLockError(err) || attempt >= MAX_LOCK_RETRIES) {
        throw err;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, BASE_RETRY_DELAY_MS * Math.pow(2, attempt - 1))
      );
    }
  }
}

export interface AuthStateWrapper {
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  isRegistered: boolean;
  clearAuth: () => void;
}

export async function loadAuthState(authDir: string = PATHS.AUTH_DIR): Promise<AuthStateWrapper> {
  fs.mkdirSync(authDir, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const originalSetKeys = state.keys.set.bind(state.keys);
  state.keys.set = (data) => withFileLockRetry(() => originalSetKeys(data));
  const safeSaveCreds = () => withFileLockRetry(() => saveCreds());

  const isRegistered = Boolean(state.creds?.registered);

  const clearAuth = () => {
    try {
      fs.rmSync(authDir, { recursive: true, force: true });
      fs.mkdirSync(authDir, { recursive: true });
      logger.info({ authDir }, "Cleared authentication credentials directory");
    } catch (err) {
      logger.error({ err }, "Failed to clear auth directory");
    }
  };

  return {
    state,
    saveCreds: safeSaveCreds,
    isRegistered,
    clearAuth,
  };
}
