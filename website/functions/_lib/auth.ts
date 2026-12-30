import { ADMIN_DISCORD_IDS } from "./admins";
import type { Env, UserRow } from "./db";
import { first, run } from "./db";
import {
  avatarUrl as discordAvatarUrl,
  displayName as discordDisplayName,
  fetchUser as fetchDiscordUser,
} from "./discord";
import {
  avatarUrl as githubAvatarUrl,
  displayName as githubDisplayName,
  fetchUser as fetchGitHubUser,
} from "./github";
import { hasRepoScope } from "./scopes";
import { readSession } from "./session";

export function isAdmin(user: UserRow | null): boolean {
  return !!user && user.provider === "discord" && ADMIN_DISCORD_IDS.includes(user.provider_user_id);
}

export async function currentUser(context: any): Promise<UserRow | null> {
  const env = context.env as Env;
  if (!env.SESSION_SECRET) return null;
  const session = await readSession(context.request, env.SESSION_SECRET);
  if (!session) return null;
  const user = await first<UserRow>(
    env,
    "SELECT id, provider, provider_user_id, login, display_name, avatar_url, is_legacy, access_token, token_scopes FROM users WHERE id = ?",
    [session.uid]
  );
  return user ?? null;
}

export async function refreshUserProfile(env: Env, user: UserRow): Promise<UserRow | null> {
  const token = user.access_token;
  if (!token) return null;

  if (user.provider === "discord") {
    const profile = await fetchDiscordUser(token);
    const login = profile.username;
    const displayName = discordDisplayName(profile);
    const avatarUrl = discordAvatarUrl(profile);
    await run(
      env,
      "UPDATE users SET login = ?, display_name = ?, avatar_url = ? WHERE id = ?",
      [login, displayName, avatarUrl, user.id]
    );
    return { ...user, login, display_name: displayName, avatar_url: avatarUrl };
  }

  if (user.provider === "github") {
    const { user: profile, scopes } = await fetchGitHubUser(token);
    const login = profile.login;
    const displayName = githubDisplayName(profile);
    const avatarUrl = githubAvatarUrl(profile);
    const tokenScopes = scopes.length ? scopes.join(",") : user.token_scopes ?? null;
    await run(
      env,
      "UPDATE users SET login = ?, display_name = ?, avatar_url = ?, token_scopes = ? WHERE id = ?",
      [login, displayName, avatarUrl, tokenScopes, user.id]
    );
    return { ...user, login, display_name: displayName, avatar_url: avatarUrl, token_scopes: tokenScopes };
  }

  return null;
}

export function publicUser(user: UserRow | null) {
  if (!user) return null;
  return {
    id: user.id,
    login: user.login,
    displayName: user.display_name || user.login,
    avatarUrl: user.avatar_url,
    provider: user.provider,
    isLegacy: user.is_legacy === 1,
    isAdmin: isAdmin(user),
    canPush: user.provider === "github" && hasRepoScope(user.token_scopes),
  };
}
