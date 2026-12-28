import { currentUser } from "../../_lib/auth";
import type { Env } from "../../_lib/db";
import { run } from "../../_lib/db";
import { error, json, readJson } from "../../_lib/http";
import { notificationPreferences } from "../../_lib/notification-preferences";

export const onRequestGet = async (context: any): Promise<Response> => {
  const user = await currentUser(context);
  if (!user) return error("Sign in required", 401);
  return json(await notificationPreferences(context.env, user));
};

export const onRequestPatch = async (context: any): Promise<Response> => {
  const env = context.env as Env;
  const origin = context.request.headers.get("Origin");
  if (origin && origin !== new URL(context.request.url).origin) return error("Invalid origin", 403);
  if (!context.request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) {
    return error("JSON required", 415);
  }
  const user = await currentUser(context);
  if (!user) return error("Sign in required", 401);
  const payload = await readJson<{ discordDmEnabled?: boolean }>(context.request);
  if (typeof payload?.discordDmEnabled !== "boolean") return error("Invalid preference");
  if (payload.discordDmEnabled) {
    if (user.provider !== "discord") return error("Sign in with Discord to enable DMs", 400);
    if (!env.DISCORD_BOT_TOKEN) return error("Discord DMs are currently unavailable", 503);
  }
  await run(
    env,
    `INSERT INTO notification_preferences (user_id, discord_dm_enabled) VALUES (?, ?)
     ON CONFLICT (user_id) DO UPDATE SET discord_dm_enabled = excluded.discord_dm_enabled,
       updated_at = datetime('now')`,
    [user.id, payload.discordDmEnabled ? 1 : 0],
  );
  return json(await notificationPreferences(env, user));
};
