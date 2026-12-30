import { writable } from "svelte/store";

export const brokenAvatars = writable<Set<string>>(new Set());

const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#e5e7eb"/><circle cx="32" cy="25" r="11" fill="#9ca3af"/><path d="M12 64c0-12 9-20 20-20s20 8 20 20z" fill="#9ca3af"/></svg>`;
export const DEFAULT_AVATAR_SRC = `data:image/svg+xml,${encodeURIComponent(icon)}`;

export function markAvatarBroken(src: string): void {
  brokenAvatars.update((broken) => {
    if (broken.has(src)) return broken;
    const next = new Set(broken);
    next.add(src);
    return next;
  });
}
