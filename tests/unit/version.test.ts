import { describe, it, expect, vi, beforeEach } from "vitest";

const fetchLatestWaWebVersionMock = vi.fn();
const fetchLatestBaileysVersionMock = vi.fn();

vi.mock("@whiskeysockets/baileys", () => ({
  fetchLatestWaWebVersion: fetchLatestWaWebVersionMock,
  fetchLatestBaileysVersion: fetchLatestBaileysVersionMock,
}));

describe("WhatsApp Version Resolver", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("prefers live WA Web version when isLatest is true", async () => {
    fetchLatestWaWebVersionMock.mockResolvedValue({ version: [2, 3000, 1057913156], isLatest: true });
    const { resolveWhatsAppVersion } = await import("../../src/core/whatsapp/version.js");

    const version = await resolveWhatsAppVersion();
    expect(version).toEqual([2, 3000, 1057913156]);
    expect(fetchLatestBaileysVersionMock).not.toHaveBeenCalled();
  });

  it("falls back to Baileys manifest when live WA Web check fails", async () => {
    fetchLatestWaWebVersionMock.mockRejectedValue(new Error("network timeout"));
    fetchLatestBaileysVersionMock.mockResolvedValue({
      version: [2, 3000, 1057620564],
      isLatest: true,
    });
    const { resolveWhatsAppVersion } = await import("../../src/core/whatsapp/version.js");

    const version = await resolveWhatsAppVersion();
    expect(version).toEqual([2, 3000, 1057620564]);
  });

  it("returns undefined gracefully if both remote lookups fail", async () => {
    fetchLatestWaWebVersionMock.mockRejectedValue(new Error("offline"));
    fetchLatestBaileysVersionMock.mockRejectedValue(new Error("offline"));
    const { resolveWhatsAppVersion } = await import("../../src/core/whatsapp/version.js");

    const version = await resolveWhatsAppVersion();
    expect(version).toBeUndefined();
  });
});
