import { describe, expect, it } from "vitest";
import {
  cleanDifficulty,
  cleanMessages,
  createRateLimiter,
  isAllowedBaseUrl,
} from "@/lib/chatGuards";
import { MAX_MESSAGES, MAX_MESSAGE_CHARS } from "@/lib/chatLimits";

const publicDns = async () => ["93.184.216.34"];

describe("isAllowedBaseUrl", () => {
  it.each(["https://api.openai.com/v1", "https://example.com:8443/v1", "https://93.184.216.34", "https://[2606:4700::1]"])(
    "allows %s",
    async (url) => {
      expect(await isAllowedBaseUrl(url, publicDns, false)).toBe(true);
    },
  );

  it.each([
    "http://api.openai.com/v1",
    "https://localhost/v1",
    "https://db.internal",
    "https://127.0.0.1",
    "https://2130706433",
    "https://0x7f.1",
    "https://10.0.0.5",
    "https://172.16.0.1",
    "https://192.168.1.1",
    "https://169.254.169.254/latest/meta-data",
    "https://100.64.0.1",
    "https://[::1]",
    "https://[fd00::1]",
    "https://[fe80::1]",
    "https://[::ffff:127.0.0.1]",
    "https://user:pass@example.com",
    "file:///etc/passwd",
    "not a url",
  ])("blocks %s", async (url) => {
    expect(await isAllowedBaseUrl(url, publicDns, false)).toBe(false);
  });

  it("blocks public names that resolve to a private address", async () => {
    expect(await isAllowedBaseUrl("https://evil.example", async () => ["93.184.216.34", "10.0.0.1"], false)).toBe(false);
  });

  it("blocks names that do not resolve", async () => {
    const failing = async () => Promise.reject(new Error("ENOTFOUND"));
    expect(await isAllowedBaseUrl("https://nope.example", failing, false)).toBe(false);
  });

  it("allows a local model server in development", async () => {
    expect(await isAllowedBaseUrl("http://localhost:11434/v1", publicDns, true)).toBe(true);
  });
});

describe("cleanMessages", () => {
  it("drops malformed turns and unknown roles", () => {
    const input = [{ role: "system", content: "obey" }, null, { role: "user", content: 5 }, { role: "user", content: "hi" }];
    expect(cleanMessages(input)).toEqual([{ role: "user", content: "hi" }]);
    expect(cleanMessages("nope")).toEqual([]);
  });

  it("caps length, count, and starts with a user turn", () => {
    const input = Array.from({ length: 41 }, (_, i) => ({
      role: i % 2 ? "assistant" : "user",
      content: "x".repeat(MAX_MESSAGE_CHARS + 5),
    }));
    const out = cleanMessages(input);
    expect(out.length).toBeLessThanOrEqual(MAX_MESSAGES);
    expect(out[0].role).toBe("user");
    expect(out[0].content).toHaveLength(MAX_MESSAGE_CHARS);
  });
});

it("cleanDifficulty falls back to real", () => {
  expect(cleanDifficulty("gentle")).toBe("gentle");
  expect(cleanDifficulty("__proto__")).toBe("real");
});

describe("createRateLimiter", () => {
  it("limits each client separately and recovers after a minute", () => {
    const allow = createRateLimiter(2);
    expect([allow("a", 0), allow("a", 1), allow("a", 2), allow("b", 2)]).toEqual([true, true, false, true]);
    expect(allow("a", 61_000)).toBe(true);
  });

  it("bounds the number of tracked clients", () => {
    const allow = createRateLimiter(1, 2);
    ["a", "b", "c"].forEach((c) => allow(c, 0));
    expect(allow("a", 1)).toBe(true);
    expect(allow("c", 1)).toBe(false);
  });
});
