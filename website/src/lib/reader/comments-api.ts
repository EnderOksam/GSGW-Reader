export interface CommentAuthor {
  id: number;
  login: string;
  displayName: string;
  avatarUrl: string | null;
  provider: string;
  isLegacy: boolean;
}

export interface Reaction {
  emoji: string;
  count: number;
  mine: boolean;
  users: string[];
}

export interface Comment {
  id: number;
  chapter: string;
  parentId: number | null;
  body: string;
  isLegacy: boolean;
  createdAt: string;
  updatedAt: string | null;
  edited: boolean;
  author: CommentAuthor;
  reactions: Reaction[];
}

export interface Me {
  id: number;
  login: string;
  displayName: string;
  avatarUrl: string | null;
  provider: string;
  isLegacy: boolean;
  isAdmin: boolean;
}

export interface UserNotification {
  id: number;
  commentId: number;
  chapter: string;
  actor: string;
  avatarUrl: string | null;
  excerpt: string;
  createdAt: string;
}

export interface NotificationsResponse {
  notifications: UserNotification[];
}

const base = "";
const AUTH_HINT_COOKIE = "gsgw_authed";
const AVATAR_LOGOUT_KEY = "gsgw-avatar-logout-at";
let mePromise: Promise<{ user: Me | null }> | null = null;
let refreshPromise: Promise<{ user: Me | null }> | null = null;

export function hasAuthHint(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.split(";").some((part) => part.trim().startsWith(`${AUTH_HINT_COOKIE}=1`));
}

function clearAuthHint(): void {
  mePromise = null;
  if (typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${AUTH_HINT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

export function invalidateMe(): void {
  mePromise = null;
}

export const COMMENTS_DOWN_MESSAGE = "Comments are down for a bit they will be back soon.";

export function isCommentsDownError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message === COMMENTS_DOWN_MESSAGE || ((error as { status?: number }).status ?? 0) >= 500;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    ...init,
  });
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      const err = new Error(
        res.status >= 500 || res.ok ? COMMENTS_DOWN_MESSAGE : `Request failed (${res.status})`
      ) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
  }
  if (!res.ok) {
    if (res.status === 401) clearAuthHint();
    const message =
      res.status >= 500
        ? COMMENTS_DOWN_MESSAGE
        : (data && data.error) || `Request failed (${res.status})`;
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export function getMe(): Promise<{ user: Me | null }> {
  if (!hasAuthHint()) return Promise.resolve({ user: null });
  if (!mePromise) {
    mePromise = request<{ user: Me | null }>("/api/me")
      .then((res) => {
        if (!res.user) clearAuthHint();
        return res;
      })
      .catch((error) => {
        mePromise = null;
        throw error;
      });
  }
  return mePromise;
}

export function refreshMe(): Promise<{ user: Me | null }> {
  if (!hasAuthHint()) return Promise.resolve({ user: null });
  if (!refreshPromise) {
    refreshPromise = request<{ user: Me | null }>("/api/me", { method: "POST" })
      .then((res) => {
        if (!res.user) clearAuthHint();
        else mePromise = Promise.resolve(res);
        return res;
      })
      .catch((error) => {
        mePromise = null;
        throw error;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

export function allowAvatarLogoutRetry(): boolean {
  try {
    const last = Number(sessionStorage.getItem(AVATAR_LOGOUT_KEY) || "0");
    if (Date.now() - last < 120_000) return false;
    sessionStorage.setItem(AVATAR_LOGOUT_KEY, String(Date.now()));
  } catch {}
  return true;
}

export function getNotifications(): Promise<NotificationsResponse> {
  return request("/api/notifications");
}

export interface CommentCounts {
  total: number;
  roots: number;
  replies: number;
}

export interface RootCommentsResponse extends CommentCounts {
  comments: Comment[];
  replyCounts: Record<string, number>;
}

export function getCommentCount(chapter: string): Promise<CommentCounts> {
  return request(`/api/comments?chapter=${encodeURIComponent(chapter)}&scope=count`);
}

export function getRootComments(chapter: string): Promise<RootCommentsResponse> {
  return request(`/api/comments?chapter=${encodeURIComponent(chapter)}&scope=roots`);
}

export function getComments(chapter: string): Promise<{ comments: Comment[]; total: number }> {
  return request(`/api/comments?chapter=${encodeURIComponent(chapter)}`);
}

export function getReplies(id: number): Promise<{ comments: Comment[]; total: number }> {
  return request(`/api/comments/${id}/replies`);
}

export function postComment(chapter: string, body: string, parentId: number | null): Promise<{ comment: Comment }> {
  return request("/api/comments", {
    method: "POST",
    body: JSON.stringify({ chapter, body, parentId }),
  });
}

export function editComment(id: number, body: string): Promise<{ ok: boolean }> {
  return request(`/api/comments/${id}`, { method: "PATCH", body: JSON.stringify({ body }) });
}

export function deleteComment(id: number): Promise<{ ok: boolean }> {
  return request(`/api/comments/${id}`, { method: "DELETE" });
}

export function toggleReaction(id: number, emoji: string): Promise<{ reactions: Reaction[] }> {
  return request(`/api/comments/${id}/reactions/${encodeURIComponent(emoji)}`, { method: "POST" });
}

export function getChapterReactions(chapter: string): Promise<{ reactions: Reaction[] }> {
  return request(`/api/chapter-reactions?chapter=${encodeURIComponent(chapter)}`);
}

export function toggleChapterReaction(
  chapter: string,
  emoji: string
): Promise<{ reactions: Reaction[] }> {
  return request("/api/chapter-reactions", {
    method: "POST",
    body: JSON.stringify({ chapter, emoji }),
  });
}

export function getCounts(chapters: string[]): Promise<{ counts: Record<string, number> }> {
  return request(`/api/counts?chapters=${encodeURIComponent(chapters.join(","))}`);
}

export function loginUrl(returnTo: string): string {
  return `/api/auth/discord?returnTo=${encodeURIComponent(returnTo)}`;
}

export function githubLoginUrl(returnTo: string): string {
  return `/api/auth/github?returnTo=${encodeURIComponent(returnTo)}`;
}

export function logoutUrl(returnTo: string): string {
  return `/api/auth/logout?returnTo=${encodeURIComponent(returnTo)}`;
}
