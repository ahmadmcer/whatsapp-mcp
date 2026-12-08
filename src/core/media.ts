import fs from "node:fs";
import path from "node:path";
import {
  downloadMediaMessage,
  type AnyMessageContent,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import { PATHS } from "../config/env.js";
import { LIMITS } from "../config/constants.js";
import { logger } from "../utils/logger.js";
import { extractMessageContent } from "./whatsapp/message-parser.js";

export type OutboundMediaType = "image" | "video" | "audio" | "document" | "sticker";

export interface SaveMediaBufferOptions {
  chatJid: string;
  messageId: string;
  buffer: Buffer;
  mimeType: string;
  originalFileName?: string;
  includeBase64?: boolean;
}

export interface SavedMediaResult {
  filePath: string;
  mimeType: string;
  fileSize: number;
  fileName: string;
  base64Url?: string;
}

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "video/mp4": "mp4",
  "video/3gpp": "3gp",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "text/plain": "txt",
};

export class MediaManager {
  private readonly mediaDir: string;

  constructor(mediaDir: string = PATHS.MEDIA_DIR) {
    this.mediaDir = path.resolve(mediaDir);
    fs.mkdirSync(this.mediaDir, { recursive: true });
  }

  /**
   * Generates a safe file save path preventing directory traversal.
   */
  getSafeSavePath(chatJid: string, messageId: string, extension: string): string {
    if (
      chatJid.includes("..") ||
      messageId.includes("..") ||
      /[\/\\]/.test(chatJid) ||
      /[\/\\]/.test(messageId)
    ) {
      throw new Error("Invalid path parameters: Directory traversal attempt detected");
    }

    const sanitizedChat = chatJid.replace(/[^\w@.-]/g, "_");
    const sanitizedMsgId = messageId.replace(/[^\w.-]/g, "_");
    const targetDir = path.resolve(this.mediaDir, sanitizedChat);

    if (!targetDir.startsWith(this.mediaDir)) {
      throw new Error("Invalid target directory: Path traversal attempt detected");
    }

    fs.mkdirSync(targetDir, { recursive: true });

    const cleanExt = extension.replace(/[^\w]/g, "");
    const targetPath = path.resolve(targetDir, `${sanitizedMsgId}.${cleanExt}`);

    if (!targetPath.startsWith(this.mediaDir)) {
      throw new Error("Invalid file path: Path traversal attempt detected");
    }

    return targetPath;
  }

  /**
   * Saves a decrypted media buffer to disk and generates metadata.
   */
  async saveMediaBuffer(options: SaveMediaBufferOptions): Promise<SavedMediaResult> {
    const ext = this.getExtensionForMime(options.mimeType);
    const savePath = this.getSafeSavePath(options.chatJid, options.messageId, ext);

    await fs.promises.writeFile(savePath, options.buffer);
    const fileSize = options.buffer.length;
    const fileName = options.originalFileName || path.basename(savePath);

    let base64Url: string | undefined;
    if (
      options.includeBase64 &&
      options.mimeType.startsWith("image/") &&
      fileSize <= LIMITS.MAX_IMAGE_BASE64_BYTES
    ) {
      base64Url = `data:${options.mimeType};base64,${options.buffer.toString("base64")}`;
    }

    return {
      filePath: savePath,
      mimeType: options.mimeType,
      fileSize,
      fileName,
      base64Url,
    };
  }

  /**
   * Decrypts an inbound media message via Baileys and saves it locally.
   */
  async downloadAndSaveMedia(
    msg: WAMessage,
    sock?: Pick<WASocket, "updateMediaMessage"> | null,
    includeBase64 = false
  ): Promise<SavedMediaResult> {
    const chatJid = msg.key.remoteJid || "unknown";
    const messageId = msg.key.id || `msg-${Date.now()}`;

    const ctx = sock?.updateMediaMessage
      ? { logger, reuploadRequest: sock.updateMediaMessage.bind(sock) }
      : undefined;

    const buffer = await downloadMediaMessage(msg, "buffer", {}, ctx);

    const extracted = extractMessageContent(msg.message);

    return await this.saveMediaBuffer({
      chatJid,
      messageId,
      buffer,
      mimeType: extracted.mediaMime || "application/octet-stream",
      originalFileName: extracted.originalFileName,
      includeBase64,
    });
  }

  /**
   * Resolves an outbound media file or URL into a Baileys uploadable payload.
   */
  resolveOutboundMedia(
    mediaPathOrUrl: string,
    mediaType: OutboundMediaType,
    caption?: string
  ): AnyMessageContent {
    const isUrl = /^https?:\/\//i.test(mediaPathOrUrl);
    const mediaSource = { url: isUrl ? mediaPathOrUrl : path.resolve(mediaPathOrUrl) };

    const builders: Record<OutboundMediaType, () => AnyMessageContent> = {
      image: () => ({ image: mediaSource, caption }),
      video: () => ({ video: mediaSource, caption }),
      audio: () => ({ audio: mediaSource, ptt: false }),
      document: () => ({
        document: mediaSource,
        fileName: path.basename(mediaPathOrUrl),
        mimetype: "application/octet-stream",
        caption,
      }),
      sticker: () => ({ sticker: mediaSource }),
    };

    const builder = builders[mediaType];
    if (!builder) {
      throw new Error(`Unsupported media type: ${mediaType}`);
    }
    return builder();
  }

  getExtensionForMime(mime: string): string {
    const cleanMime = mime.split(";")[0].trim().toLowerCase();
    return MIME_EXTENSIONS[cleanMime] || "bin";
  }
}

export const mediaManager = new MediaManager();
