import type { Env, UserRow } from "./db";
import { first } from "./db";

export async function notificationPreferences(env: Env, user: UserRow) {
  const row = await first<{ discord_dm_enabled: number }>(
    env,
    "SELECT discord_dm_enabled FROM notification_preferences WHERE user_id = ?",
    [user.id],
  );
  return {
    discordDmEnabled: user.provider === "discord" && row?.discord_dm_enabled === 1,
    discordDmAvailable: user.provider === "discord" && !!env.DISCORD_BOT_TOKEN,
  };
}
