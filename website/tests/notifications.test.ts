import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { Env } from "../functions/_lib/db";
import { createSessionCookie } from "../functions/_lib/session";
import { deliverReplyDm, replyLink } from "../functions/_lib/discord-notifications";
import { onRequestPost as postComment } from "../functions/api/comments/index";
import { onRequestGet as getNotifications } from "../functions/api/notifications";
import { onRequestGet as getPreferences, onRequestPatch as savePreferences } from "../functions/api/notifications/preferences";
import { onRequestPost as sendTest } from "../functions/api/notifications/test";

const CHAPTER = "read/gsgw/0";
const schema = readFileSync("functions/schema.sql", "utf8");
const migration = readFileSync("functions/migrations/0005_notification_preferences.sql", "utf8");

async function fixture(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(schema);
  db.exec(`INSERT INTO users (id, provider, provider_user_id, login) VALUES
    (1, 'discord', '111111111111111111', 'reader'),
    (2, 'github', '222222222', 'commenter'),
    (3, 'discord', '333333333333333333', 'other-reader');`);
  const env: Env = {
    SESSION_SECRET: "test-session-secret-not-a-real-credential",
    DISCORD_BOT_TOKEN: "fake-bot-token",
    DISCORD_CLIENT_ID: "test-app",
    DISCORD_CLIENT_SECRET: "fake-client-secret",
    GITHUB_CLIENT_ID: "",
    GITHUB_CLIENT_SECRET: "",
    DB: {
      prepare(sql: string) {
        const statement = db.prepare(sql);
        const prepared = (params: SQLInputValue[]) => ({
          bind: (...next: SQLInputValue[]) => prepared(next),
          first: async () => statement.get(...params) ?? null,
          all: async () => ({ results: statement.all(...params) }),
          run: async () => {
            const result = statement.run(...params);
            return { success: true, meta: { last_row_id: Number(result.lastInsertRowid), changes: Number(result.changes) } };
          },
        });
        return prepared([]);
      },
    } as unknown as Env["DB"],
  };
  const cookies = new Map<number, string>();
  for (const id of [1, 2, 3]) cookies.set(id, (await createSessionCookie(env.SESSION_SECRET, id, false)).split(";")[0]);
  const pending: Promise<unknown>[] = [];
  function context(path: string, userId: number | null = 1, method = "GET", body?: unknown, extraHeaders: Record<string, string> = {}) {
    return {
      env,
      request: new Request(`http://localhost:8789${path}`, {
        method,
        headers: { ...(userId ? { Cookie: cookies.get(userId)! } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...extraHeaders },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    };
  }
  function root(userId = 1, parentId: number | null = null) {
    return Number(db.prepare("INSERT INTO comments (chapter, user_id, parent_id, body) VALUES (?, ?, ?, 'parent comment')").run(CHAPTER, userId, parentId).lastInsertRowid);
  }
  function optIn(userId = 1) {
    db.prepare("INSERT INTO notification_preferences (user_id, discord_dm_enabled) VALUES (?, 1)").run(userId);
  }
  const requests: { url: string; body: any; authorization: string | null }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit) => {
    requests.push({ url: String(input), body: JSON.parse(String(init.body)), authorization: new Headers(init.headers).get("Authorization") });
    return Response.json({ id: String(input).endsWith("/channels") ? "444444444444444444" : "555555555555555555" });
  });
  return { db, env, context, pending, root, optIn, requests };
}

test("migration adds default-off preferences without changing existing comments and can be reapplied", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(schema.replace(/CREATE TABLE IF NOT EXISTS notification_preferences \([\s\S]*?\);/, ""));
    db.exec("INSERT INTO users (provider, provider_user_id, login) VALUES ('discord', '123', 'reader')");
    db.exec("INSERT INTO comments (chapter, user_id, body) VALUES ('read/gsgw/0', 1, 'kept')");
    db.exec(migration);
    db.exec(migration);
    db.exec("INSERT INTO notification_preferences (user_id) VALUES (1)");
    assert.equal(db.prepare("SELECT discord_dm_enabled FROM notification_preferences").get()?.discord_dm_enabled, 0);
    assert.equal(db.prepare("SELECT body FROM comments").get()?.body, "kept");
  } finally { db.close(); }
});

test("preferences require sign-in, start off, persist per account, and can be disabled", async (t) => {
  const f = await fixture(t);
  assert.equal((await getPreferences(f.context("/api/notifications/preferences", null))).status, 401);
  assert.equal((await savePreferences(f.context("/api/notifications/preferences", null, "PATCH", { discordDmEnabled: true }))).status, 401);
  assert.deepEqual(await (await getPreferences(f.context("/api/notifications/preferences"))).json(), { discordDmEnabled: false, discordDmAvailable: true });
  assert.equal((await savePreferences(f.context("/api/notifications/preferences", 1, "PATCH", { discordDmEnabled: true, userId: 3 }))).status, 200);
  assert.equal((await (await getPreferences(f.context("/api/notifications/preferences"))).json()).discordDmEnabled, true);
  assert.equal((await (await getPreferences(f.context("/api/notifications/preferences", 3))).json()).discordDmEnabled, false);
  delete f.env.DISCORD_BOT_TOKEN;
  assert.equal((await savePreferences(f.context("/api/notifications/preferences", 1, "PATCH", { discordDmEnabled: false }))).status, 200);
  assert.equal((await (await getPreferences(f.context("/api/notifications/preferences"))).json()).discordDmEnabled, false);
  assert.equal(f.requests.length, 0, "Saving consent must not itself send a message");
});

test("preference writes reject invalid input, cross-origin requests, GitHub opt-in, and unavailable bot", async (t) => {
  const f = await fixture(t);
  const write = (body: unknown, userId = 1, headers = {}) => savePreferences(f.context("/api/notifications/preferences", userId, "PATCH", body, headers));
  assert.equal((await write({ discordDmEnabled: "true" })).status, 400);
  assert.equal((await write(null)).status, 400);
  assert.equal((await write({ discordDmEnabled: true }, 1, { Origin: "https://other.example" })).status, 403);
  assert.equal((await write({ discordDmEnabled: true }, 1, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await write({ discordDmEnabled: true }, 2)).status, 400);
  delete f.env.DISCORD_BOT_TOKEN;
  assert.equal((await write({ discordDmEnabled: true })).status, 503);
});

test("reply creates an in-site notification and one DM for the opted-in parent author", async (t) => {
  const f = await fixture(t);
  f.optIn();
  const parentId = f.root();
  const response = await postComment(f.context("/api/comments", 2, "POST", { chapter: CHAPTER, parentId, body: "Hello @everyone **reader** <@111111111111111111>" }));
  assert.equal(response.status, 201);
  const { comment } = await response.json();
  await Promise.all(f.pending);
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[0].url, "https://discord.com/api/v10/users/@me/channels");
  assert.equal(f.requests[0].body.recipient_id, "111111111111111111");
  assert.equal(f.requests[1].authorization, "Bot fake-bot-token");
  assert.equal(f.requests[1].url, "https://discord.com/api/v10/channels/444444444444444444/messages");
  assert.deepEqual(f.requests[1].body.allowed_mentions, { parse: [] });
  assert.equal(f.requests[1].body.nonce, `reply-${comment.id}`);
  assert.equal(f.requests[1].body.enforce_nonce, true);
  assert.equal(f.requests[1].body.embeds[0].url, "http://localhost:8789/read/gsgw/fantl/0#comments");
  assert.ok(f.requests[1].body.embeds[0].description.includes("\\*\\*reader\\*\\*"));
  const notifications = await (await getNotifications(f.context("/api/notifications"))).json();
  assert.equal(notifications.notifications[0].commentId, comment.id);
  assert.equal(notifications.preferences.discordDmEnabled, true);
});

test("nested replies notify only the immediate parent author", async (t) => {
  const f = await fixture(t);
  f.optIn(1);
  f.optIn(3);
  const rootId = f.root(1);
  const parentId = f.root(3, rootId);
  assert.equal((await postComment(f.context("/api/comments", 2, "POST", { chapter: CHAPTER, parentId, body: "nested reply" }))).status, 201);
  await Promise.all(f.pending);
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[0].body.recipient_id, "333333333333333333");
  assert.equal(f.db.prepare("SELECT recipient_user_id FROM notifications").get()?.recipient_user_id, 3);
});

test("top-level posts, self-replies, unsubscribed users, and GitHub recipients produce no DM", async (t) => {
  const f = await fixture(t);
  f.optIn(1);
  // Even a stale or manually inserted preference cannot send a DM to a GitHub ID.
  f.optIn(2);
  const cases = [
    { actor: 2, parentId: null },
    { actor: 1, parentId: f.root(1) },
    { actor: 2, parentId: f.root(3) },
    { actor: 1, parentId: f.root(2) },
  ];
  for (const { actor, parentId } of cases) {
    assert.equal((await postComment(f.context("/api/comments", actor, "POST", { chapter: CHAPTER, parentId, body: "test reply" }))).status, 201);
  }
  await Promise.all(f.pending);
  assert.equal(f.requests.length, 0);
});

test("delivery rechecks unsubscribe, deleted comments, and imported replies", async (t) => {
  const f = await fixture(t);
  f.optIn();
  const parentId = f.root();
  const id = f.root(2, parentId);
  f.db.prepare("INSERT INTO notifications (recipient_user_id, reply_comment_id, created_at) VALUES (1, ?, datetime('now'))").run(id);
  for (const sql of [
    "UPDATE notification_preferences SET discord_dm_enabled = 0",
    "UPDATE notification_preferences SET discord_dm_enabled = 1; UPDATE comments SET deleted = 1 WHERE id = " + id,
    "UPDATE comments SET deleted = 0, is_legacy = 1 WHERE id = " + id,
  ]) {
    f.db.exec(sql);
    await deliverReplyDm(f.env, id, "http://localhost:8789");
  }
  assert.equal(f.requests.length, 0);
});

test("blocked DMs and network failures leave the comment and in-site notification intact", async (t) => {
  const f = await fixture(t);
  f.optIn();
  const warnings: unknown[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => warnings.push(args));
  t.mock.method(globalThis, "fetch", async () => Response.json({ code: 50007, message: "private data" }, { status: 403 }));
  const parentId = f.root();
  for (const networkFailure of [false, true]) {
    if (networkFailure) t.mock.method(globalThis, "fetch", async () => { throw new Error("fake-bot-token private data"); });
    assert.equal((await postComment(f.context("/api/comments", 2, "POST", { chapter: CHAPTER, parentId, body: "saved reply" }))).status, 201);
    await Promise.all(f.pending);
  }
  assert.equal(f.db.prepare("SELECT count(*) AS count FROM notifications").get()?.count, 2);
  assert.equal(warnings.length, 2);
  assert.ok(!JSON.stringify(warnings).includes("private data"));
  assert.ok(!JSON.stringify(warnings).includes("fake-bot-token"));
});

test("short Discord rate limits are retried once using the server's delay", async (t) => {
  const f = await fixture(t);
  f.optIn();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return calls === 1 ? Response.json({ retry_after: 0.001 }, { status: 429 }) : Response.json({ id: "444444444444444444" });
  });
  const parentId = f.root();
  await postComment(f.context("/api/comments", 2, "POST", { chapter: CHAPTER, parentId, body: "reply" }));
  await Promise.all(f.pending);
  assert.equal(calls, 3);
});

test("long Discord rate limits do not cause rapid retries or failed comment posts", async (t) => {
  const f = await fixture(t);
  f.optIn();
  t.mock.method(console, "warn", () => {});
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return Response.json({ retry_after: 60 }, { status: 429 }); });
  const parentId = f.root();
  assert.equal((await postComment(f.context("/api/comments", 2, "POST", { chapter: CHAPTER, parentId, body: "reply" }))).status, 201);
  await Promise.all(f.pending);
  assert.equal(calls, 1);
});

test("test DM requires saved opt-in, sends only to the signed-in user, and is rate limited", async (t) => {
  const f = await fixture(t);
  const request = () => f.context("/api/notifications/test", 1, "POST", { recipientId: "333333333333333333" });
  assert.equal((await sendTest(f.context("/api/notifications/test", null, "POST", {}))).status, 401);
  assert.equal((await sendTest(f.context("/api/notifications/test", 2, "POST", {}))).status, 400);
  assert.equal((await sendTest(request())).status, 429);
  f.optIn();
  assert.equal((await sendTest(request())).status, 200);
  assert.equal(f.requests[0].body.recipient_id, "111111111111111111");
  assert.equal((await sendTest(request())).status, 429);
  assert.equal(f.requests.length, 2);
});

test("test DM reports blocked delivery without leaking API details", async (t) => {
  const f = await fixture(t);
  f.optIn();
  t.mock.method(globalThis, "fetch", async () => Response.json({ code: 50007, message: "private data" }, { status: 403 }));
  const response = await sendTest(f.context("/api/notifications/test", 1, "POST", {}));
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.match(body.error, /Allow direct messages/);
  assert.ok(!JSON.stringify(body).includes("private data"));
});

test("chapter links preserve the website origin and encode path segments", () => {
  assert.equal(replyLink("https://example.com", "read/debut/fan tl/12"), "https://example.com/read/debut/fan%20tl/12#comments");
  assert.equal(new URL(replyLink("https://example.com", "//evil.example/../?x=#y")).origin, "https://example.com");
});
