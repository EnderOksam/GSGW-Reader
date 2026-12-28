import { currentUser } from "../_lib/auth";
import type { Env } from "../_lib/db";
import { all } from "../_lib/db";
import { error, json } from "../_lib/http";
import { notificationPreferences } from "../_lib/notification-preferences";

interface NotificationRow {
  id: number;
  reply_comment_id: number;
  chapter: string;
  excerpt: string;
  created_at: string;
  actor: string;
  avatar_url: string | null;
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const env = context.env as Env;
  const user = await currentUser(context);
  if (!user) return error("Sign in required", 401);

  const rows = await all<NotificationRow>(
    env,
    `SELECT n.id,
            n.reply_comment_id,
            n.created_at,
            reply.chapter,
            substr(reply.body, 1, 240) AS excerpt,
            COALESCE(NULLIF(actor.display_name, ''), actor.login) AS actor,
            actor.avatar_url
     FROM notifications n
     JOIN comments reply ON reply.id = n.reply_comment_id
     JOIN users actor ON actor.id = reply.user_id
     WHERE n.recipient_user_id = ?
       AND n.created_at >= datetime('now', '-14 days')
       AND reply.deleted = 0
     ORDER BY n.created_at DESC, n.id DESC`,
    [user.id],
  );

  const notifications = rows.map((row) => ({
    id: row.id,
    commentId: row.reply_comment_id,
    chapter: row.chapter,
    actor: row.actor,
    avatarUrl: row.avatar_url,
    excerpt: row.excerpt,
    createdAt: row.created_at,
  }));
  return json({ notifications, preferences: await notificationPreferences(env, user) });
};
