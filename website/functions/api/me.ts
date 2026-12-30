import { currentUser, publicUser, refreshUserProfile } from "../_lib/auth";
import type { Env, UserRow } from "../_lib/db";
import { error, json } from "../_lib/http";

export const onRequestGet = async (context: any): Promise<Response> => {
  const user = await currentUser(context);
  return json({ user: publicUser(user) });
};

export const onRequestPost = async (context: any): Promise<Response> => {
  const env = context.env as Env;
  const user = await currentUser(context);
  if (!user) return error("Sign in required", 401);

  let updated: UserRow | null;
  try {
    updated = await refreshUserProfile(env, user);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const status = Number(message.match(/\((\d{3})\)/)?.[1] ?? 0);
    if (status === 401 || status === 403) return error("Sign in required", 401);
    console.error("[me] profile refresh failed", message);
    return error("Profile refresh failed", 502);
  }
  if (!updated) return error("Sign in required", 401);
  return json({ user: publicUser(updated) });
};
