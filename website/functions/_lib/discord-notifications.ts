import type { Env } from "./db";
import { first } from "./db";

const API = "https://discord.com/api/v10";

export class DiscordDmError extends Error {
  constructor(public status: number, public code?: number) {
    // Never include the bot token, message body, or Discord response body in logs.
    super(`Discord DM request failed (${status}${code ? `, code ${code}` : ""})`);
  }
}

async function botPost(token: string, path: string, body: unknown): Promise<{ id: string }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(`${API}${path}`, {
      method: "POST",
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5_000),
    });
    const data = await response.json().catch(() => ({})) as { id?: string; code?: number; retry_after?: number };
    if (response.ok && typeof data.id === "string" && /^\d+$/.test(data.id)) return { id: data.id };
    // Honor a short rate limit once. Longer waits are left to Discord; in-site
    // notifications remain available even when the DM cannot be delivered.
    const retryAfter = Number(response.headers.get("Retry-After") ?? data.retry_after);
    if (response.status === 429 && attempt === 0 && retryAfter > 0 && retryAfter <= 5) {
      await new Promise((resolve) => setTimeout(resolve, Math.ceil(retryAfter * 1000)));
      continue;
    }
    throw new DiscordDmError(response.ok ? 502 : response.status, data.code);
  }
  throw new DiscordDmError(429);
}

export async function sendDiscordDm(token: string, recipientId: string, message: Record<string, unknown>) {
  if (!/^\d+$/.test(recipientId)) throw new DiscordDmError(400);
  const channel = await botPost(token, "/users/@me/channels", { recipient_id: recipientId });
  return await botPost(token, `/channels/${channel.id}/messages`, {
    ...message,
    allowed_mentions: { parse: [] },
  });
}

function escapeMarkdown(value: string): string {
  return value.replace(/([\\`*_{}\[\]()~|<>])/g, "\\$1");
}

export function replyLink(origin: string, chapter: string): string {
  const canonical = chapter.replace(/^read\/gsgw\/(\d+)$/, "read/gsgw/fantl/$1");
  const path = canonical.split("/").filter(Boolean).map((segment) =>
    segment === "." || segment === ".." ? "_" : encodeURIComponent(segment),
  ).join("/");
  return `${new URL(origin).origin}/${path}#comments`;
}

export async function deliverReplyDm(env: Env, commentId: number, origin: string): Promise<void> {
  if (!env.DISCORD_BOT_TOKEN) return;
  try {
    // Recheck consent when delivery runs. Only the immediate parent's author
    // receives a DM, including when a reply is nested inside another reply.
    const reply = await first<{
      provider_user_id: string;
      actor: string;
      body: string;
      chapter: string;
    }>(env, `SELECT recipient.provider_user_id,
                   COALESCE(NULLIF(actor.display_name, ''), actor.login) AS actor,
                   reply.body, reply.chapter
            FROM comments reply
            JOIN comments parent ON parent.id = reply.parent_id
            JOIN notifications n ON n.reply_comment_id = reply.id AND n.recipient_user_id = parent.user_id
            JOIN users recipient ON recipient.id = parent.user_id
            JOIN users actor ON actor.id = reply.user_id
            JOIN notification_preferences prefs ON prefs.user_id = recipient.id
            WHERE reply.id = ? AND reply.deleted = 0 AND reply.is_legacy = 0
              AND parent.deleted = 0 AND parent.user_id <> reply.user_id
              AND recipient.provider = 'discord' AND prefs.discord_dm_enabled = 1`, [commentId]);
    if (!reply) return;
    const link = replyLink(origin, reply.chapter);
    const excerpt = reply.body.length > 240 ? `${reply.body.slice(0, 240)}…` : reply.body;
    await sendDiscordDm(env.DISCORD_BOT_TOKEN, reply.provider_user_id, {
      embeds: [{
        title: "New reply on Ireum",
        description: `**${escapeMarkdown(reply.actor.slice(0, 80))}** replied to your comment.\n\n${escapeMarkdown(excerpt)}`,
        url: link,
        color: 0xfb8462,
        footer: { text: "Manage Discord DMs in the website's notification preferences." },
      }],
      nonce: `reply-${commentId}`,
      enforce_nonce: true,
    });
  } catch (cause) {
    // A failed DM must never make a successfully posted comment appear to fail.
    console.warn("Reply DM could not be delivered", {
      commentId,
      status: cause instanceof DiscordDmError ? cause.status : "unavailable",
      code: cause instanceof DiscordDmError ? cause.code : undefined,
    });
  }
}
