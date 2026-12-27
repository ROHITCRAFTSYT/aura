import { isIP } from "node:net";
import { MAX_MESSAGES, MAX_MESSAGE_CHARS, MAX_TEXT_CHARS } from "@/lib/chatLimits";
import type { ChatMessage, Difficulty } from "@/lib/types";

const LOCAL_HOST = /(^|\.)(localhost|local|internal|home\.arpa)$/;

function isPrivateIPv4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0)) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return isPrivateIPv4(ip);
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIPv4(mapped[1]);
  // Only global unicast (2000::/3) is a public destination.
  return !/^[23]/.test(v6);
}

/**
 * Whether the relay may call this user-supplied base URL. The route runs on
 * our server, so without this check anyone could aim it at internal hosts.
 */
export async function isAllowedBaseUrl(
  baseUrl: string,
  resolve: (host: string) => Promise<string[]>,
  allowLocal: boolean,
): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (allowLocal) return url.protocol === "https:" || url.protocol === "http:";
  if (url.protocol !== "https:") return false;

  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (LOCAL_HOST.test(host)) return false;
  if (isIP(host)) return !isPrivateAddress(host);
  try {
    const addresses = await resolve(host);
    return addresses.length > 0 && !addresses.some(isPrivateAddress);
  } catch {
    return false;
  }
}

export function cleanText(value: unknown): string {
  return typeof value === "string" ? value.slice(0, MAX_TEXT_CHARS) : "";
}

/** Keep well-formed turns only, newest last, starting with a user turn. */
export function cleanMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  const turns = value
    .filter(
      (m): m is ChatMessage =>
        typeof m === "object" &&
        m !== null &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim() !== "",
    )
    .slice(-MAX_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));
  const firstUser = turns.findIndex((m) => m.role === "user");
  return firstUser === -1 ? [] : turns.slice(firstUser);
}

export function cleanDifficulty(value: unknown): Difficulty {
  return value === "gentle" || value === "challenge" ? value : "real";
}

/** Sliding one-minute window per client, held in memory per server instance. */
export function createRateLimiter(perMinute: number, maxClients = 5_000) {
  const hits = new Map<string, number[]>();
  return (client: string, now = Date.now()): boolean => {
    const recent = (hits.get(client) ?? []).filter((t) => t > now - 60_000);
    const allowed = recent.length < perMinute;
    hits.delete(client);
    hits.set(client, allowed ? [...recent, now] : recent);
    if (hits.size > maxClients) hits.delete(hits.keys().next().value as string);
    return allowed;
  };
}
