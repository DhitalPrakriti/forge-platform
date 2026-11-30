import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/forge/[...path]/route";
const context = (path: string) => ({
  params: Promise.resolve({ path: path.split("/") }),
});
describe("same-origin backend proxy", () => {
  it("uses the browser Host for loopback origin checking and forwards only context headers", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response('{"id":"created"}', {
        status: 201,
        headers: { "X-Trace-ID": "trace-1" },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const request = new NextRequest("http://localhost:3100/api/forge/agents", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3100",
        origin: "http://127.0.0.1:3100",
        "X-Organization-ID": "org-a",
        "Idempotency-Key": "key-1",
        cookie: "private=cookie",
      },
      body: '{"name":"Agent"}',
    });
    const result = await POST(request, context("agents"));
    expect(result.status).toBe(201);
    expect(result.headers.get("X-Trace-ID")).toBe("trace-1");
    const [url, init] = fetch.mock.calls[0];
    expect(url.pathname).toBe("/api/v1/agents");
    expect(init.headers.get("X-Organization-ID")).toBe("org-a");
    expect(init.headers.get("Idempotency-Key")).toBe("key-1");
    expect(init.headers.has("cookie")).toBe(false);
  });
  it("rejects cross-origin mutations before forwarding them", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const result = await POST(
      new NextRequest("http://localhost:3100/api/forge/agents", {
        method: "POST",
        headers: { origin: "https://unrelated.example" },
      }),
      context("agents"),
    );
    expect(result.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not forward arbitrary routes", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const result = await GET(
      new NextRequest("http://localhost:3100/api/forge/secrets"),
      context("secrets"),
    );
    expect(result.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("sanitizes upstream connection errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockRejectedValue(
          new Error("internal credential-bearing diagnostics"),
        ),
    );
    const result = await GET(
      new NextRequest("http://localhost:3100/api/forge/health/ready"),
      context("health/ready"),
    );
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain("credential-bearing");
  });
});

it("forwards reviewer credentials only to approval and resume actions", async () => {
  const fetch = vi
    .fn()
    .mockImplementation(() => Promise.resolve(new Response("{}")));
  vi.stubGlobal("fetch", fetch);
  for (const path of [
    "approvals/11111111-1111-4111-8111-111111111111/approve",
    "runs/11111111-1111-4111-8111-111111111111/resume",
    "agents",
  ]) {
    await POST(
      new NextRequest(`http://localhost:3100/api/forge/${path}`, {
        method: "POST",
        headers: { authorization: "Bearer local-test-credential" },
      }),
      context(path),
    );
    const init = fetch.mock.calls.at(-1)![1];
    expect(init.headers.get("Authorization")).toBe(
      path === "agents" ? null : "Bearer local-test-credential",
    );
  }
});

it("forwards workspace run history with pagination and organization context", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response("[]"));
  vi.stubGlobal("fetch", fetch);
  const result = await GET(
    new NextRequest("http://localhost:3000/api/forge/runs?limit=20&offset=20", {
      headers: { "X-Organization-ID": "workspace-a" },
    }),
    context("runs"),
  );
  expect(result.status).toBe(200);
  const [url, init] = fetch.mock.calls[0];
  expect(url.pathname).toBe("/api/v1/runs");
  expect(url.search).toBe("?limit=20&offset=20");
  expect(init.headers.get("X-Organization-ID")).toBe("workspace-a");
  expect(init.cache).toBe("no-store");
});

it("forwards only the reviewer session cookie and returns login cookies", async () => {
  const fetch = vi.fn().mockImplementation(() =>
    Promise.resolve(
      new Response("{}", {
        headers: {
          "Set-Cookie":
            "forge_reviewer_session=test; HttpOnly; SameSite=Strict; Path=/",
        },
      }),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  const result = await POST(
    new NextRequest("http://localhost:3000/api/forge/reviewer/session", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        cookie: "forge_reviewer_session=old; unrelated=private",
      },
      body: "{}",
    }),
    context("reviewer/session"),
  );
  expect(result.headers.get("set-cookie")).toContain("HttpOnly");
  expect(fetch.mock.calls[0][1].headers.get("cookie")).toBe(
    "forge_reviewer_session=old",
  );
  expect(fetch.mock.calls[0][1].headers.get("origin")).toBe(
    "http://localhost:3000",
  );
});

it("blocks session mutations without Origin before calling the backend", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const result = await POST(
    new NextRequest("http://localhost:3000/api/forge/reviewer/session", {
      method: "POST",
      body: "{}",
    }),
    context("reviewer/session"),
  );
  expect(result.status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["reviewer/invitation", "reviewer/account"])(
  "requires an origin and forwards enrollment requests for %s",
  async (path) => {
    const fetch = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    const url = `http://localhost:3000/api/forge/${path}`;
    const body = JSON.stringify({ invitation: "disposable-test-invitation" });
    const missingOrigin = await POST(
      new NextRequest(url, { method: "POST", body }),
      context(path),
    );
    expect(missingOrigin.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    const response = await POST(
      new NextRequest(url, {
        method: "POST",
        body,
        headers: {
          origin: "http://localhost:3000",
          cookie: "forge_reviewer_session=unrelated",
        },
      }),
      context(path),
    );
    expect(response.status).toBe(200);
    expect(fetch.mock.calls[0][0].pathname).toBe(`/api/v1/${path}`);
    expect(fetch.mock.calls[0][1].body).toBe(body);
    expect(fetch.mock.calls[0][1].headers.get("cookie")).toBeNull();
    expect(fetch.mock.calls[0][1].headers.get("origin")).toBe(
      "http://localhost:3000",
    );
  },
);

it("forwards the workspace session on regular API reads and origin-checked writes", async () => {
  const fetch = vi
    .fn()
    .mockImplementation(() => Promise.resolve(new Response("{}")));
  vi.stubGlobal("fetch", fetch);
  const url = "http://localhost:3000/api/forge/agents";
  const cookie = "forge_reviewer_session=test; unrelated=private";
  const headers = { cookie, "X-Organization-ID": "workspace-a" };
  const read = await GET(new NextRequest(url, { headers }), context("agents"));
  expect(read.status).toBe(200);
  expect(fetch.mock.calls[0][1].headers.get("cookie")).toBe(
    "forge_reviewer_session=test",
  );
  const missingOrigin = await POST(
    new NextRequest(url, { method: "POST", headers, body: "{}" }),
    context("agents"),
  );
  expect(missingOrigin.status).toBe(403);
  expect(fetch).toHaveBeenCalledTimes(1);
  const write = await POST(
    new NextRequest(url, {
      method: "POST",
      headers: { ...headers, origin: "http://localhost:3000" },
      body: "{}",
    }),
    context("agents"),
  );
  expect(write.status).toBe(200);
  expect(fetch.mock.calls[1][1].headers.get("origin")).toBe(
    "http://localhost:3000",
  );
});
