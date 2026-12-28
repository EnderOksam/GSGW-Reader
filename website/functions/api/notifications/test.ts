import { currentUser } from "../../_lib/auth";
import { run, type Env } from "../../_lib/db";
import { DiscordDmError, sendDiscordDm } from "../../_lib/discord-notifications";
import { error, json } from "../../_lib/http";

export const onRequestPost = async (context: any): Promise<Response> => {
  const env = context.env as Env;
  const origin = context.request.headers.get("Origin");
  if (origin && origin !== new URL(context.request.url).origin) return error("Invalid origin", 403);
  if (!context.request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) {
    return error("JSON required", 415);
  }
  const user = await currentUser(context);
  if (!user) return error("Sign in required", 401);
  if (user.provider !== "discord") return error("Sign in with Discord to test DMs", 400);
  if (!env.DISCORD_BOT_TOKEN) return error("Discord DMs are currently unavailable", 503);
  const now = Math.floor(Date.now() / 1000);
  const claimed = await run(env,
    `UPDATE notification_preferences SET last_test_at = ?
     WHERE user_id = ? AND discord_dm_enabled = 1 AND last_test_at <= ?`,
    [now, user.id, now - 60],
  );
  if (Number(claimed.meta?.changes) !== 1) return error("Save Discord DM preferences first, then wait a minute between tests", 429);
  try {
    await sendDiscordDm(env.DISCORD_BOT_TOKEN, user.provider_user_id, {
      content: "Ireum test: Discord reply notifications are connected. You'll receive a DM when someone replies to your comment. You can turn these off in the website's notification preferences.",
    });
    return json({ sent: true });
  } catch (cause) {
    if (cause instanceof DiscordDmError && cause.code === 50007) {
      return error("Discord couldn't deliver the DM. Allow direct messages from server members and make sure you share a server with the bot, then try again.", 502);
    }
    return error("Couldn't send the test DM. Please try again later.", 502);
  }
};
