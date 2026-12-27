import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns/promises", () => {
  const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
  return { lookup, default: { lookup } };
});

const CHECKIN = { reflection: "You sound tired.", grounding: "Take three slow breaths." };
const fetchMock = vi.fn();

function post(body: unknown, ip = "203.0.113.1") {
  return new Request("http://test/api/chat", {
    method: "POST",
    headers: { "x-forwarded-for": `9.9.9.9, ${ip}` },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function anthropicReply() {
  return Response.json({
    content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(CHECKIN) }],
  });
}

const checkin = { mode: "checkin", mood: 2, energy: 2 };
const userKey = (baseUrl: string, extra = {}) => ({
  ...checkin,
  ai: { kind: "anthropic", apiKey: "user-key", model: "", baseUrl, ...extra },
});

async function loadRoute() {
  vi.resetModules();
  return (await import("@/app/api/chat/route")).POST;
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => anthropicReply());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/chat", () => {
  it("answers from the built-in fallback without any key", async () => {
    const POST = await loadRoute();
    const body = await (await POST(post(checkin))).json();
    expect(body.source).toBe("fallback");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["null", "[]", "{bad json", '{"mode":"practice","messages":[null,{"role":"user"}]}', '{"mode":"decode","text":7}'])(
    "survives malformed input %s",
    async (raw) => {
      const POST = await loadRoute();
      const res = await POST(post(raw));
      expect(res.status).toBe(200);
      expect((await res.json()).source).toBe("fallback");
    },
  );

  it("rejects oversized bodies", async () => {
    const POST = await loadRoute();
    expect((await POST(post({ mode: "decode", text: "x".repeat(520_000) }))).status).toBe(413);
  });

  it("never calls an internal base URL", async () => {
    const POST = await loadRoute();
    const body = await (await POST(post(userKey("https://169.254.169.254")))).json();
    expect(body.source).toBe("fallback");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("relays to a public provider without following redirects", async () => {
    const POST = await loadRoute();
    const body = await (await POST(post(userKey("https://api.anthropic.com")))).json();
    expect(body).toEqual({ mode: "checkin", source: "ai", data: CHECKIN });
    expect(fetchMock.mock.calls[0][1].redirect).toBe("error");
  });

  it.each(["", "claude-3-5-sonnet-latest"])("replaces the retired default model %j", async (model) => {
    const POST = await loadRoute();
    await POST(post(userKey("https://api.anthropic.com", { model })));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe("claude-sonnet-5-6");
  });

  it("limits how fast one visitor can spend the server key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "server-key");
    const POST = await loadRoute();
    for (let i = 0; i < 25; i++) await POST(post(checkin));
    expect(fetchMock).toHaveBeenCalledTimes(20);
    const other = await (await POST(post(checkin, "203.0.113.2"))).json();
    expect(other.source).toBe("ai");
  });
});
