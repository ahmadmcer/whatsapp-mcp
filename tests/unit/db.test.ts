import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import DatabaseConstructor from "better-sqlite3";
import { initDatabase } from "../../src/db/database.js";
import { ChatsRepository } from "../../src/db/chats.repo.js";
import { MessagesRepository } from "../../src/db/messages.repo.js";
import { ContactsRepository } from "../../src/db/contacts.repo.js";
import { GroupsRepository } from "../../src/db/groups.repo.js";

describe("SQLite Database & Repositories", () => {
  let tempDbPath: string;
  let db: ReturnType<typeof initDatabase>;
  let chatsRepo: ChatsRepository;
  let messagesRepo: MessagesRepository;
  let contactsRepo: ContactsRepository;
  let groupsRepo: GroupsRepository;

  beforeEach(() => {
    tempDbPath = path.join(os.tmpdir(), `test-wa-${Date.now()}-${Math.random().toString(36).substring(7)}.db`);
    db = initDatabase(tempDbPath);
    chatsRepo = new ChatsRepository(db);
    messagesRepo = new MessagesRepository(db);
    contactsRepo = new ContactsRepository(db);
    groupsRepo = new GroupsRepository(db);
  });

  afterEach(() => {
    db.close();
    try {
      if (fs.existsSync(tempDbPath)) fs.unlinkSync(tempDbPath);
      const wal = `${tempDbPath}-wal`;
      if (fs.existsSync(wal)) fs.unlinkSync(wal);
      const shm = `${tempDbPath}-shm`;
      if (fs.existsSync(shm)) fs.unlinkSync(shm);
    } catch {
      // Ignored
    }
  });

  describe("Chats Repository", () => {
    it("upserts and lists chats in descending order of last message", () => {
      chatsRepo.upsertChat({
        jid: "user1@s.whatsapp.net",
        name: "Alice",
        unreadCount: 2,
        lastMessageTimestamp: 1000,
        isGroup: false,
      });

      chatsRepo.upsertChat({
        jid: "user2@s.whatsapp.net",
        name: "Bob",
        unreadCount: 0,
        lastMessageTimestamp: 2000,
        isGroup: false,
      });

      const chats = chatsRepo.listChats({ limit: 10 });
      expect(chats).toHaveLength(2);
      expect(chats[0].name).toBe("Bob");
      expect(chats[1].name).toBe("Alice");

      const unreadChats = chatsRepo.listChats({ unreadOnly: true });
      expect(unreadChats).toHaveLength(1);
      expect(unreadChats[0].name).toBe("Alice");
    });
  });

  describe("Messages Repository", () => {
    it("saves and retrieves raw proto message for Baileys retry lookups", () => {
      const rawPayload = JSON.stringify({ conversation: "Hello World" });
      messagesRepo.upsertMessage({
        id: "msg-001",
        chatJid: "user1@s.whatsapp.net",
        senderJid: "user1@s.whatsapp.net",
        timestamp: 1000,
        fromMe: false,
        messageType: "text",
        textContent: "Hello World",
        rawPayload,
      });

      const raw = messagesRepo.getRawMessage("user1@s.whatsapp.net", "msg-001");
      expect(raw).toBe(rawPayload);
    });

    it("retrieves surrounding message context accurately", () => {
      const chatJid = "user1@s.whatsapp.net";
      for (let i = 1; i <= 7; i++) {
        messagesRepo.upsertMessage({
          id: `msg-${i}`,
          chatJid,
          senderJid: chatJid,
          timestamp: 1000 + i * 10,
          fromMe: i % 2 === 0,
          messageType: "text",
          textContent: `Message ${i}`,
        });
      }

      const context = messagesRepo.getMessageContext(chatJid, "msg-4", 2);
      expect(context.targetMessage?.id).toBe("msg-4");
      expect(context.beforeMessages).toHaveLength(2);
      expect(context.beforeMessages.map((m) => m.id)).toEqual(["msg-2", "msg-3"]);
      expect(context.afterMessages).toHaveLength(2);
      expect(context.afterMessages.map((m) => m.id)).toEqual(["msg-5", "msg-6"]);
    });

    it("performs full-text search across indexed messages", () => {
      const chatJid = "user1@s.whatsapp.net";
      messagesRepo.upsertMessage({
        id: "msg-apple",
        chatJid,
        senderJid: chatJid,
        timestamp: 1010,
        fromMe: false,
        messageType: "text",
        textContent: "Remember to buy fresh apples from the store",
      });

      messagesRepo.upsertMessage({
        id: "msg-banana",
        chatJid,
        senderJid: chatJid,
        timestamp: 1020,
        fromMe: false,
        messageType: "text",
        textContent: "We also need yellow bananas today",
      });

      const searchResults = messagesRepo.searchMessages("apples");
      expect(searchResults).toHaveLength(1);
      expect(searchResults[0].id).toBe("msg-apple");
    });

    it("updates external-content FTS5 index when message text changes and ignores identical re-upserts", () => {
      const chatJid = "user1@s.whatsapp.net";
      const record = {
        id: "msg-edit-1",
        chatJid,
        senderJid: chatJid,
        timestamp: 2000,
        fromMe: false,
        messageType: "text",
        textContent: "initial pineapple draft",
        rawPayload: '{"k":1}',
      };
      messagesRepo.upsertMessage(record);
      expect(messagesRepo.searchMessages("pineapple")).toHaveLength(1);

      // Identical re-upsert keeps FTS intact
      messagesRepo.upsertMessage({ ...record });
      expect(messagesRepo.searchMessages("pineapple")).toHaveLength(1);

      // Updated textContent replaces FTS entry
      messagesRepo.upsertMessage({
        ...record,
        textContent: "revised mango message",
      });
      expect(messagesRepo.searchMessages("pineapple")).toHaveLength(0);
      const updated = messagesRepo.searchMessages("mango");
      expect(updated).toHaveLength(1);
      expect(updated[0].id).toBe("msg-edit-1");
    });

    it("supports batch upserts and ensures chat timestamps without inflating unread counts", () => {
      chatsRepo.upsertChatsBatch([
        {
          jid: "chat1@s.whatsapp.net",
          name: "Chat One",
          unreadCount: 1,
          lastMessageTimestamp: 1000,
          isGroup: false,
        },
      ]);

      messagesRepo.upsertMessagesBatch([
        {
          id: "b1",
          chatJid: "chat1@s.whatsapp.net",
          senderJid: "chat1@s.whatsapp.net",
          timestamp: 1500,
          fromMe: false,
          messageType: "text",
          textContent: "batch message one",
        },
        {
          id: "b2",
          chatJid: "120363999@g.us",
          senderJid: "member@s.whatsapp.net",
          timestamp: 2500,
          fromMe: false,
          messageType: "text",
          textContent: "batch group message",
        },
      ]);

      chatsRepo.ensureChatTimestampsBatch([
        { jid: "chat1@s.whatsapp.net", timestamp: 1500 },
        { jid: "120363999@g.us", timestamp: 2500 },
      ]);

      const chat1 = chatsRepo.getChat("chat1@s.whatsapp.net");
      expect(chat1?.unreadCount).toBe(1);
      expect(chat1?.name).toBe("Chat One");
      expect(chat1?.lastMessageTimestamp).toBe(1500);

      const groupChat = chatsRepo.getChat("120363999@g.us");
      expect(groupChat?.isGroup).toBe(true);
      expect(groupChat?.unreadCount).toBe(0);
      expect(groupChat?.lastMessageTimestamp).toBe(2500);

      expect(messagesRepo.searchMessages("batch")).toHaveLength(2);
    });

    it("migrates legacy standalone messages_fts schema to external-content FTS5", () => {
      const legacyPath = path.join(
        os.tmpdir(),
        `test-wa-legacy-${Date.now()}-${Math.random().toString(36).substring(7)}.db`
      );
      const legacyDb = new DatabaseConstructor(legacyPath);
      legacyDb.exec(`
        CREATE TABLE chats (jid TEXT PRIMARY KEY, name TEXT, unread_count INTEGER DEFAULT 0, last_message_timestamp INTEGER DEFAULT 0, is_group INTEGER DEFAULT 0, is_archived INTEGER DEFAULT 0, is_pinned INTEGER DEFAULT 0, updated_at INTEGER NOT NULL);
        CREATE TABLE messages (id TEXT NOT NULL, chat_jid TEXT NOT NULL, sender_jid TEXT NOT NULL, timestamp INTEGER NOT NULL, from_me INTEGER DEFAULT 0, message_type TEXT DEFAULT 'text', text_content TEXT, media_path TEXT, media_mime TEXT, raw_payload TEXT, status TEXT DEFAULT 'received', PRIMARY KEY (chat_jid, id));
        CREATE TABLE contacts (jid TEXT PRIMARY KEY, name TEXT, notify_name TEXT, verified_name TEXT, status_text TEXT, updated_at INTEGER NOT NULL);
        CREATE TABLE groups_metadata (jid TEXT PRIMARY KEY, subject TEXT NOT NULL, description TEXT, owner_jid TEXT, creation_timestamp INTEGER, participants_json TEXT, updated_at INTEGER NOT NULL);
        CREATE VIRTUAL TABLE messages_fts USING fts5(message_id UNINDEXED, chat_jid UNINDEXED, text_content);
        CREATE TRIGGER trg_messages_ai AFTER INSERT ON messages BEGIN
          INSERT INTO messages_fts(message_id, chat_jid, text_content) VALUES (new.id, new.chat_jid, coalesce(new.text_content, ''));
        END;
        CREATE TRIGGER trg_messages_ad AFTER DELETE ON messages BEGIN
          DELETE FROM messages_fts WHERE message_id = old.id AND chat_jid = old.chat_jid;
        END;
        CREATE TRIGGER trg_messages_au AFTER UPDATE ON messages BEGIN
          DELETE FROM messages_fts WHERE message_id = old.id AND chat_jid = old.chat_jid;
          INSERT INTO messages_fts(message_id, chat_jid, text_content) VALUES (new.id, new.chat_jid, coalesce(new.text_content, ''));
        END;
        INSERT INTO messages (id, chat_jid, sender_jid, timestamp, from_me, message_type, text_content, status)
        VALUES ('leg-1', 'u@s.whatsapp.net', 'u@s.whatsapp.net', 1234, 0, 'text', 'legacy searchable phrase', 'received');
      `);
      legacyDb.close();

      const migratedDb = initDatabase(legacyPath);
      try {
        const ftsSchema = migratedDb
          .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts'")
          .get() as { sql: string };
        expect(ftsSchema.sql).toContain("content='messages'");

        const migratedRepo = new MessagesRepository(migratedDb);
        const hits = migratedRepo.searchMessages("searchable");
        expect(hits).toHaveLength(1);
        expect(hits[0].id).toBe("leg-1");

        migratedRepo.upsertMessage({
          id: "leg-1",
          chatJid: "u@s.whatsapp.net",
          senderJid: "u@s.whatsapp.net",
          timestamp: 1234,
          fromMe: false,
          messageType: "text",
          textContent: "updated post-migration phrase",
        });
        expect(migratedRepo.searchMessages("searchable")).toHaveLength(0);
        expect(migratedRepo.searchMessages("post-migration")).toHaveLength(1);
      } finally {
        migratedDb.close();
        for (const suffix of ["", "-wal", "-shm"]) {
          if (fs.existsSync(`${legacyPath}${suffix}`)) {
            fs.unlinkSync(`${legacyPath}${suffix}`);
          }
        }
      }
    });
  });

  describe("Contacts and Groups Repositories", () => {
    it("upserts and finds contacts by name or query", () => {
      contactsRepo.upsertContact({
        jid: "12345@s.whatsapp.net",
        name: "Charlie Brown",
        notifyName: "Charlie",
      });

      const results = contactsRepo.listContacts({ query: "Brown" });
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe("Charlie Brown");
    });

    it("upserts and retrieves group metadata", () => {
      groupsRepo.upsertGroup({
        jid: "120363025@g.us",
        subject: "Project Core Team",
        description: "Coordination group",
        ownerJid: "user1@s.whatsapp.net",
        creationTimestamp: 1000,
        participants: [
          { id: "user1@s.whatsapp.net", admin: "admin" },
          { id: "user2@s.whatsapp.net", admin: null },
        ],
      });

      const group = groupsRepo.getGroup("120363025@g.us");
      expect(group).not.toBeNull();
      expect(group?.subject).toBe("Project Core Team");
      expect(group?.participants).toHaveLength(2);
    });
  });
});
