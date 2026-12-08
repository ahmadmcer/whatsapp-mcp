import {
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  type WAVersion,
} from "@whiskeysockets/baileys";
import { RECONNECT } from "../../config/constants.js";
import { logger } from "../../utils/logger.js";

/**
 * Resolves a current WhatsApp Web protocol version to avoid 405 Connection Failure errors.
 * Prefers the live WhatsApp Web manifest, falling back to Baileys' remote/bundled version.
 */
export async function resolveWhatsAppVersion(): Promise<WAVersion | undefined> {
  try {
    const web = await fetchLatestWaWebVersion({
      signal: AbortSignal.timeout(RECONNECT.VERSION_FETCH_TIMEOUT_MS),
    });
    if (web.isLatest) {
      logger.info({ version: web.version }, "Resolved latest WhatsApp Web protocol version");
      return web.version;
    }
    logger.debug(
      { error: web.error, version: web.version },
      "WA Web version check returned non-latest; trying Baileys manifest"
    );
  } catch (err) {
    logger.debug({ err }, "Failed fetching live WhatsApp Web version");
  }

  try {
    const baileys = await fetchLatestBaileysVersion({
      signal: AbortSignal.timeout(RECONNECT.VERSION_FETCH_TIMEOUT_MS),
    });
    logger.info(
      { version: baileys.version, isLatest: baileys.isLatest },
      "Using Baileys fallback WhatsApp Web protocol version"
    );
    return baileys.version;
  } catch (err) {
    logger.warn({ err }, "Could not fetch remote WA version; using Baileys bundled default");
    return undefined;
  }
}
