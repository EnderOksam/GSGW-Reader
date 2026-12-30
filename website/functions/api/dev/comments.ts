import type { Env } from "../../_lib/db";
import { all, first } from "../../_lib/db";
import { json } from "../../_lib/http";

interface TotalsRow {
  comments: number;
  discord: number;
  github: number;
  chapters: number;
  users: number;
}

interface ChapterRow {
  chapter: string;
  total: number;
  discord: number;
  github: number;
  lastAt: string | null;
}

interface CountRow {
  chapter: string;
  count: number;
}

interface RecentRow {
  id: number;
  chapter: string;
  parent_id: number | null;
  body: string;
  is_legacy: number;
  created_at: string;
  login: string;
  display_name: string | null;
  avatar_url: string | null;
  provider: string;
  user_is_legacy: number;
}

interface DashboardUserRow {
  id: number;
  login: string;
  display_name: string | null;
  avatar_url: string | null;
  provider: string;
  is_legacy: number;
  comments: number;
  chapters: number;
  last_at: string | null;
  last_chapter: string | null;
}

const SEARCH_RESULT_LIMIT = 200;
const MAX_CHAPTER_SLUGS = 80;

function likePattern(input: string): string {
  return `%${input.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

async function reactionCountsFor(env: Env, rows: RecentRow[]): Promise<Map<number, number>> {
  const reactionCounts = new Map<number, number>();
  for (let i = 0; i < rows.length; i += 100) {
    const batch = rows.slice(i, i + 100);
    const placeholders = batch.map(() => "?").join(",");
    const counts = await all<{ comment_id: number; count: number }>(
      env,
      `SELECT comment_id, COUNT(*) AS count FROM reactions
       WHERE comment_id IN (${placeholders})
       GROUP BY comment_id`,
      batch.map((r) => r.id)
    );
    for (const row of counts) reactionCounts.set(row.comment_id, row.count);
  }
  return reactionCounts;
}

function mapComment(row: RecentRow, reactionCounts: Map<number, number>) {
  return {
    id: row.id,
    chapter: row.chapter,
    parentId: row.parent_id,
    body: row.body,
    isLegacy: row.is_legacy === 1,
    createdAt: row.created_at,
    author: {
      login: row.login,
      displayName: row.display_name || row.login,
      avatarUrl: row.avatar_url,
      provider: row.provider,
      isLegacy: row.user_is_legacy === 1,
    },
    reactionCount: reactionCounts.get(row.id) ?? 0,
  };
}

export const onRequestGet = async (context: any): Promise<Response> => {
  const env = context.env as Env;
  const url = new URL(context.request.url);
  const rawLimit = Number(url.searchParams.get("limit") || "100");
  const limit = Math.min(Math.max(Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 100, 1), 300);
  const rawOffset = Number(url.searchParams.get("offset") || "0");
  const offset = Math.max(0, Number.isFinite(rawOffset) ? Math.floor(rawOffset) : 0);
  const scope = url.searchParams.get("scope");
  const q = (url.searchParams.get("q") || "").trim().slice(0, 200);
  const userIdRaw = url.searchParams.get("userId");
  const userId = userIdRaw && /^\d+$/.test(userIdRaw) ? Number(userIdRaw) : null;
  const providerParam = url.searchParams.get("provider");
  const provider =
    providerParam === "discord" || providerParam === "github" ? providerParam : null;
  const chapterSlugs = Array.from(
    new Set(
      (url.searchParams.get("chapters") || "")
        .split(",")
        .map((slug) => slug.trim())
        .filter(Boolean)
    )
  ).slice(0, MAX_CHAPTER_SLUGS);
  const searching = q.length > 0 || userId !== null;

  if (scope === "all") {
    const conditions = ["c.deleted = 0"];
    const params: unknown[] = [];
    if (provider) {
      conditions.push("u.provider = ?");
      params.push(provider);
    }
    const totalRow = await first<{ count: number }>(
      env,
      `SELECT COUNT(*) AS count
       FROM comments c
       JOIN users u ON u.id = c.user_id
       WHERE ${conditions.join(" AND ")}`,
      params
    );
    const rows = await all<RecentRow>(
      env,
      `SELECT c.id, c.chapter, c.parent_id, c.body, c.is_legacy, c.created_at,
              u.login, u.display_name, u.avatar_url, u.provider, u.is_legacy AS user_is_legacy
       FROM comments c
       JOIN users u ON u.id = c.user_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const counts = await reactionCountsFor(env, rows);
    return json({
      comments: rows.map((row) => mapComment(row, counts)),
      total: totalRow?.count ?? 0,
      offset,
      limit,
    });
  }

  if (searching) {
    const conditions = ["c.deleted = 0"];
    const params: unknown[] = [];
    if (provider) {
      conditions.push("u.provider = ?");
      params.push(provider);
    }
    if (userId !== null) {
      conditions.push("c.user_id = ?");
      params.push(userId);
    }
    if (q) {
      const like = likePattern(q);
      const ors = [
        "c.body LIKE ? ESCAPE '\\'",
        "c.chapter LIKE ? ESCAPE '\\'",
        "u.login LIKE ? ESCAPE '\\'",
        "COALESCE(u.display_name, '') LIKE ? ESCAPE '\\'",
      ];
      params.push(like, like, like, like);
      if (chapterSlugs.length > 0) {
        ors.push(`c.chapter IN (${chapterSlugs.map(() => "?").join(",")})`);
        params.push(...chapterSlugs);
      }
      conditions.push(`(${ors.join(" OR ")})`);
    }
    const resultRows = await all<RecentRow>(
      env,
      `SELECT c.id, c.chapter, c.parent_id, c.body, c.is_legacy, c.created_at,
              u.login, u.display_name, u.avatar_url, u.provider, u.is_legacy AS user_is_legacy
       FROM comments c
       JOIN users u ON u.id = c.user_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT ?`,
      [...params, SEARCH_RESULT_LIMIT]
    );
    const resultCounts = await reactionCountsFor(env, resultRows);
    return json({ results: resultRows.map((row) => mapComment(row, resultCounts)) });
  }

  const totalsRow = await first<{ comments: number; discord: number; github: number; chapters: number; users: number }>(
    env,
    `SELECT
       COUNT(*) AS comments,
       COALESCE(SUM(CASE WHEN u.provider = 'discord' THEN 1 ELSE 0 END), 0) AS discord,
       COALESCE(SUM(CASE WHEN u.provider = 'github' THEN 1 ELSE 0 END), 0) AS github,
       COUNT(DISTINCT c.chapter) AS chapters,
       COUNT(DISTINCT c.user_id) AS users
     FROM comments c
     JOIN users u ON u.id = c.user_id
     WHERE c.deleted = 0`
  );

  const reactionTotal = await first<{ count: number }>(
    env,
    `SELECT COUNT(*) AS count FROM reactions r JOIN comments c ON c.id = r.comment_id WHERE c.deleted = 0`
  );
  const chapterReactionTotal = await first<{ count: number }>(
    env,
    `SELECT COUNT(*) AS count FROM chapter_reactions`
  );

  const chapterRows = await all<ChapterRow>(
    env,
    `SELECT
       c.chapter AS chapter,
       COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN u.provider = 'discord' THEN 1 ELSE 0 END), 0) AS discord,
       COALESCE(SUM(CASE WHEN u.provider = 'github' THEN 1 ELSE 0 END), 0) AS github,
       MAX(c.created_at) AS lastAt
     FROM comments c
     JOIN users u ON u.id = c.user_id
     WHERE c.deleted = 0
     GROUP BY c.chapter
     ORDER BY total DESC, c.chapter ASC`
  );

  const commentReactionRows = await all<CountRow>(
    env,
    `SELECT c.chapter AS chapter, COUNT(*) AS count
     FROM reactions r
     JOIN comments c ON c.id = r.comment_id
     WHERE c.deleted = 0
     GROUP BY c.chapter`
  );
  const chapterReactionRows = await all<CountRow>(
    env,
    `SELECT chapter, COUNT(*) AS count FROM chapter_reactions GROUP BY chapter`
  );

  const reactionsByChapter = new Map<string, number>();
  for (const row of commentReactionRows) reactionsByChapter.set(row.chapter, row.count);
  const chapterReactionsByChapter = new Map<string, number>();
  for (const row of chapterReactionRows) chapterReactionsByChapter.set(row.chapter, row.count);

  const chapters = chapterRows.map((row) => ({
    chapter: row.chapter,
    total: row.total,
    discord: row.discord,
    github: row.github,
    reactions: reactionsByChapter.get(row.chapter) ?? 0,
    chapterReactions: chapterReactionsByChapter.get(row.chapter) ?? 0,
    lastAt: row.lastAt,
  }));

  const userRows = await all<DashboardUserRow>(
    env,
    `WITH latest AS (
       SELECT user_id, chapter,
              ROW_NUMBER() OVER (
                PARTITION BY user_id
                ORDER BY created_at DESC, id DESC
              ) AS rn
       FROM comments
       WHERE deleted = 0
     )
     SELECT u.id AS id, u.login AS login, u.display_name AS display_name,
            u.avatar_url AS avatar_url, u.provider AS provider, u.is_legacy AS is_legacy,
            COUNT(*) AS comments,
            COUNT(DISTINCT c.chapter) AS chapters,
            MAX(c.created_at) AS last_at,
            latest.chapter AS last_chapter
     FROM comments c
     JOIN users u ON u.id = c.user_id
     LEFT JOIN latest ON latest.user_id = u.id AND latest.rn = 1
     WHERE c.deleted = 0
     GROUP BY u.id
     ORDER BY comments DESC, u.login ASC`
  );

  const users = userRows.map((row) => ({
    id: row.id,
    login: row.login,
    displayName: row.display_name || row.login,
    avatarUrl: row.avatar_url,
    provider: row.provider,
    isLegacy: row.is_legacy === 1,
    comments: row.comments,
    chapters: row.chapters,
    lastAt: row.last_at,
    lastChapter: row.last_chapter,
  }));

  const recentRows = await all<RecentRow>(
    env,
    `SELECT c.id, c.chapter, c.parent_id, c.body, c.is_legacy, c.created_at,
            u.login, u.display_name, u.avatar_url, u.provider, u.is_legacy AS user_is_legacy
     FROM comments c
     JOIN users u ON u.id = c.user_id
     WHERE c.deleted = 0
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT ?`,
    [limit]
  );
  const recentCounts = await reactionCountsFor(env, recentRows);
  const recent = recentRows.map((row) => mapComment(row, recentCounts));

  return json({
    totals: {
      comments: totalsRow?.comments ?? 0,
      discord: totalsRow?.discord ?? 0,
      github: totalsRow?.github ?? 0,
      chapters: totalsRow?.chapters ?? 0,
      users: totalsRow?.users ?? 0,
      reactions: reactionTotal?.count ?? 0,
      chapterReactions: chapterReactionTotal?.count ?? 0,
    },
    chapters,
    users,
    recent,
  });
};
