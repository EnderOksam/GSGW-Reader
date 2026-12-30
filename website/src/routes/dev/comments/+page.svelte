<script lang="ts">
  import { onMount, tick } from "svelte";
  import Icon from "@iconify/svelte";
  import { page } from "$app/state";
  import book_meta from "$lib/meta.json";
  import * as api from "$lib/reader/comments-api";
  import Avatar from "$lib/reader/Avatar.svelte";
  import { escapeHtml, renderMarkdown } from "$lib/reader/markdown-lite";

  interface Totals {
    comments: number;
    discord: number;
    github: number;
    chapters: number;
    users: number;
    reactions: number;
    chapterReactions: number;
  }

  interface ChapterStat {
    chapter: string;
    total: number;
    discord: number;
    github: number;
    reactions: number;
    chapterReactions: number;
    lastAt: string | null;
  }

  interface Author {
    login: string;
    displayName: string;
    avatarUrl: string | null;
    provider: string;
    isLegacy: boolean;
  }

  interface RecentComment {
    id: number;
    chapter: string;
    parentId: number | null;
    body: string;
    isLegacy: boolean;
    createdAt: string;
    author: Author;
    reactionCount: number;
  }

  interface UserSummary {
    id: number;
    login: string;
    displayName: string;
    avatarUrl: string | null;
    provider: string;
    isLegacy: boolean;
    comments: number;
    chapters: number;
    lastAt: string | null;
    lastChapter: string | null;
  }

  interface Dashboard {
    totals: Totals;
    chapters: ChapterStat[];
    users: UserSummary[];
    recent: RecentComment[];
    results?: RecentComment[];
  }

  interface ThreadNode extends api.Comment {
    children: ThreadNode[];
  }

  const meta = book_meta as unknown as Record<string, any>;

  const titleMap = new Map<string, string>();
  function indexEntries(book: string, tl: string, entries: any[]) {
    for (const e of entries ?? []) {
      const label = [e.section, e.title].filter(Boolean).join(" · ");
      titleMap.set(`read/${book}/${tl}/${e.slug}`, label || String(e.slug));
    }
  }
  for (const e of meta["gsgw"]?.fantl ?? []) {
    const label = [e.section, e.title].filter(Boolean).join(" · ") || String(e.slug);
    titleMap.set(`read/gsgw/${e.slug}`, label);
    for (const tl of ["fantl", "mtl", "unformattedtl", "unfinishedtl"]) {
      titleMap.set(`read/gsgw/${tl}/${e.slug}`, label);
    }
  }
  for (const tl of Object.keys(meta["manwha"] ?? {})) indexEntries("manwha", tl, meta["manwha"][tl]);
  for (const tl of Object.keys(meta["debut"] ?? {})) indexEntries("debut", tl, meta["debut"][tl]);
  for (const r of meta["uder"]?.records ?? []) titleMap.set(`read/uder/${r.slug}`, r.title);

  function canonicalChapter(chapter: string): string {
    const match = chapter.match(/^read\/gsgw\/(\d+)$/);
    if (!match) return chapter;
    return `read/gsgw/fantl/${match[1]}`;
  }

  function titleOf(chapter: string): string {
    return titleMap.get(chapter) ?? titleMap.get(canonicalChapter(chapter)) ?? chapter;
  }
  function chapterHref(chapter: string): string {
    return "/" + canonicalChapter(chapter).split("/").map(encodeURIComponent).join("/");
  }
  function timeOf(value: string | null): number {
    if (!value) return 0;
    const iso = value.includes("T") ? value : value.replace(" ", "T") + "Z";
    const t = new Date(iso).getTime();
    return Number.isNaN(t) ? 0 : t;
  }
  function fmtDate(value: string | null): string {
    if (!value) return "";
    const d = new Date(timeOf(value));
    if (Number.isNaN(d.getTime())) return value;
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  function relTime(value: string | null): string {
    const then = timeOf(value);
    if (!then) return "";
    const diff = Math.max(0, Date.now() - then);
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d ago`;
    return new Date(then).toLocaleDateString();
  }

  function byOldest(a: api.Comment, b: api.Comment): number {
    const diff = timeOf(a.createdAt) - timeOf(b.createdAt);
    return diff !== 0 ? diff : a.id - b.id;
  }

  function buildThreadTree(list: api.Comment[]): ThreadNode[] {
    const nodes = new Map<number, ThreadNode>();
    for (const c of list) nodes.set(c.id, { ...c, children: [] });
    const roots: ThreadNode[] = [];
    for (const c of [...list].sort(byOldest)) {
      const node = nodes.get(c.id)!;
      const parent = c.parentId != null ? nodes.get(c.parentId) : null;
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
    return roots;
  }

  function commentHtml(node: ThreadNode, parent: ThreadNode | null): string {
    const html = renderMarkdown(node.body);
    if (!parent || parent.author.id === node.author.id) return html;
    const mention = `<span class="cmt-mention">@${escapeHtml(parent.author.displayName)}</span> `;
    return html.startsWith("<p>") ? `<p>${mention}${html.slice(3)}` : `${mention}${html}`;
  }

  let data = $state<Dashboard | null>(null);
  let loading = $state(true);
  let error = $state("");
  let provider = $state<"all" | "discord" | "github">("all");
  let query = $state("");
  let mobileTab = $state<"chapters" | "comments" | "users">("chapters");
  let selectedUser = $state<UserSummary | null>(null);
  let searchResults = $state<RecentComment[]>([]);
  let searching = $state(false);
  let searchError = $state("");
  let searchNonce = $state(0);
  let selectedChapter = $state<string | null>(null);
  let focusCommentId = $state<number | null>(null);
  let allCommentsOpen = $state(false);
  let allComments = $state<RecentComment[]>([]);
  let allCommentsTotal = $state(0);
  let allCommentsLoading = $state(false);
  let allCommentsLoadingMore = $state(false);
  let allCommentsError = $state("");
  let allUsersOpen = $state(false);
  let thread = $state<api.Comment[] | null>(null);
  let threadLoading = $state(false);
  let threadError = $state("");
  let me = $state<api.Me | null>(null);
  let meReady = $state(false);
  let meAvatarBroken = $state(false);

  async function handleMeAvatarBroken() {
    if (meAvatarBroken) return;
    meAvatarBroken = true;
    const previousAvatar = me?.avatarUrl;
    try {
      const res = await api.refreshMe();
      if (res.user) {
        me = res.user;
        if (res.user.avatarUrl !== previousAvatar) meAvatarBroken = false;
        return;
      }
    } catch (e) {
      if ((e as { status?: number }).status !== 401) return;
    }
    if (!api.allowAvatarLogoutRetry()) return;
    window.location.href = api.logoutUrl(page.url.pathname);
  }

  async function load() {
    loading = true;
    error = "";
    try {
      const res = await fetch("/api/dev/comments?limit=150", { credentials: "same-origin" });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      data = (await res.json()) as Dashboard;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    loading = false;
  }

  async function loadMe() {
    try {
      const res = await api.getMe();
      me = res.user;
    } catch {
      /* ignore */
    } finally {
      meReady = true;
    }
  }

  async function openChapter(chapter: string, commentId: number | null = null) {
    allCommentsOpen = false;
    allUsersOpen = false;
    selectedChapter = chapter;
    focusCommentId = commentId;
    threadLoading = true;
    threadError = "";
    thread = null;
    try {
      const res = await fetch(`/api/comments?chapter=${encodeURIComponent(chapter)}`, {
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const body = await res.json();
      thread = (body.comments ?? []) as api.Comment[];
      threadLoading = false;
      if (commentId !== null) {
        await tick();
        document
          .querySelector(`[data-thread-cmt="${commentId}"]`)
          ?.scrollIntoView({ block: "center" });
      }
    } catch (e) {
      threadError = e instanceof Error ? e.message : String(e);
      threadLoading = false;
    }
  }

  function closeThread() {
    selectedChapter = null;
    focusCommentId = null;
    thread = null;
    threadError = "";
  }

  function setProvider(value: "all" | "discord" | "github") {
    provider = value;
    if (selectedUser && value !== "all" && selectedUser.provider !== value) {
      selectedUser = null;
    }
  }

  function toggleUser(user: UserSummary) {
    if (selectedUser?.id === user.id) {
      selectedUser = null;
      return;
    }
    selectedUser = user;
    mobileTab = "comments";
  }

  async function loadAllComments(reset = false) {
    if (allCommentsLoading || allCommentsLoadingMore) return;
    if (reset) {
      allComments = [];
      allCommentsTotal = 0;
      allCommentsError = "";
      allCommentsLoading = true;
    } else {
      if (allComments.length >= allCommentsTotal) return;
      allCommentsLoadingMore = true;
    }
    const offset = reset ? 0 : allComments.length;
    try {
      const params = new URLSearchParams({
        scope: "all",
        limit: "100",
        offset: String(offset),
      });
      const res = await fetch(`/api/dev/comments?${params.toString()}`, {
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const body = (await res.json()) as { comments: RecentComment[]; total: number };
      allCommentsTotal = body.total ?? 0;
      allComments = reset ? body.comments ?? [] : [...allComments, ...(body.comments ?? [])];
    } catch (e) {
      allCommentsError = e instanceof Error ? e.message : String(e);
    } finally {
      allCommentsLoading = false;
      allCommentsLoadingMore = false;
    }
  }

  function openAllComments() {
    allUsersOpen = false;
    allCommentsOpen = true;
    loadAllComments(true);
  }

  function closeAllComments() {
    allCommentsOpen = false;
  }

  function openAllUsers() {
    allCommentsOpen = false;
    allUsersOpen = true;
  }

  function closeAllUsers() {
    allUsersOpen = false;
  }

  function clearUser() {
    selectedUser = null;
  }

  function retrySearch() {
    searchNonce += 1;
  }

  async function removeComment(id: number) {
    if (!confirm("Delete this comment?")) return;
    try {
      await api.deleteComment(id);
      if (selectedChapter) await openChapter(selectedChapter);
      await load();
    } catch (e) {
      threadError = e instanceof Error ? e.message : "Failed to delete";
    }
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (selectedChapter) closeThread();
    else if (allCommentsOpen) closeAllComments();
    else if (allUsersOpen) closeAllUsers();
  }

  $effect(() => {
    if (typeof document === "undefined") return;
    const open = selectedChapter !== null || allCommentsOpen || allUsersOpen;
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  });

  const filteredChapters = $derived.by(() => {
    const list = data?.chapters ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((c) => {
      if (provider === "discord" && c.discord === 0) return false;
      if (provider === "github" && c.github === 0) return false;
      if (q && !titleOf(c.chapter).toLowerCase().includes(q) && !c.chapter.toLowerCase().includes(q))
        return false;
      return true;
    });
  });

  const filteredRecent = $derived.by(() => {
    const list = data?.recent ?? [];
    if (provider === "all") return list;
    return list.filter((c) => c.author.provider === provider);
  });

  const filteredUsers = $derived.by(() => {
    const list = data?.users ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((u) => {
      if (provider !== "all" && u.provider !== provider) return false;
      if (q && !u.displayName.toLowerCase().includes(q) && !u.login.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  });

  const searchActive = $derived(query.trim().length > 0 || selectedUser !== null);
  const visibleSearchResults = $derived.by(() => {
    if (provider === "all") return searchResults;
    return searchResults.filter((c) => c.author.provider === provider);
  });
  const displayedComments = $derived.by(() =>
    searchActive ? visibleSearchResults : filteredRecent
  );

  $effect(() => {
    const q = query.trim();
    const user = selectedUser;
    const prov = provider;
    searchNonce;
    if (!data) return;
    if (!q && !user) {
      searchResults = [];
      searching = false;
      searchError = "";
      return;
    }
    let cancelled = false;
    searching = true;
    searchError = "";
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        params.set("limit", "150");
        if (q) {
          params.set("q", q);
          const lower = q.toLowerCase();
          const matchedChapters = new Set<string>();
          for (const [slug, title] of titleMap) {
            if (title.toLowerCase().includes(lower)) matchedChapters.add(slug);
          }
          if (matchedChapters.size > 0) {
            params.set("chapters", [...matchedChapters].slice(0, 80).join(","));
          }
        }
        if (user) params.set("userId", String(user.id));
        if (prov !== "all") params.set("provider", prov);
        const res = await fetch(`/api/dev/comments?${params.toString()}`, {
          credentials: "same-origin",
        });
        if (!res.ok) throw new Error(`Search failed (${res.status})`);
        const body = (await res.json()) as Dashboard;
        if (cancelled) return;
        searchResults = body.results ?? [];
      } catch (e) {
        if (cancelled) return;
        searchError = e instanceof Error ? e.message : String(e);
      } finally {
        if (!cancelled) searching = false;
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });

  const stats = $derived.by(() => {
    const t = data?.totals;
    if (!t) return [];
    return [
      { key: "comments", label: "Comments", value: t.comments, icon: "lucide:message-square", cls: "text-base-content/60" },
      { key: "discord", label: "Discord", value: t.discord, icon: "ic:baseline-discord", cls: "text-indigo-400" },
      { key: "github", label: "GitHub", value: t.github, icon: "mdi:github", cls: "text-base-content/60" },
      { key: "chapters", label: "Chapters", value: t.chapters, icon: "lucide:book-open", cls: "text-primary" },
      { key: "reactions", label: "Reactions", value: t.reactions + t.chapterReactions, icon: "lucide:smile-plus", cls: "text-amber-400" },
      { key: "users", label: "Users", value: t.users, icon: "lucide:users", cls: "text-emerald-400" },
    ];
  });

  const threadTree = $derived(buildThreadTree(thread ?? []));

  onMount(() => {
    load();
    loadMe();
  });
</script>

<svelte:head>
  <title>Comments Dashboard – GSGW-Reader</title>
</svelte:head>
<svelte:window onkeydown={onKeydown} />

<div class="min-h-dvh bg-base-200/40">
  <nav class="sticky top-0 z-40 border-b border-base-content/10 bg-base-100/85 backdrop-blur-md">
    <div class="mx-auto flex max-w-7xl items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
      <a
        href="/"
        class="flex size-9 shrink-0 items-center justify-center rounded-full text-base-content/60 transition-colors hover:bg-base-content/5 hover:text-base-content"
        aria-label="Home"
      >
        <Icon icon="material-symbols:home-outline-rounded" class="size-5" />
      </a>
      <div class="flex min-w-0 items-center gap-2">
        <Icon icon="lucide:message-square-text" class="size-5 shrink-0 text-primary" />
        <h1 class="truncate text-sm font-bold tracking-tight sm:text-base">Comments Dashboard</h1>
      </div>

      <div class="ml-auto flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          class="inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold text-base-content/60 transition-colors hover:bg-base-content/5 hover:text-base-content disabled:opacity-60"
          onclick={load}
          disabled={loading}
          title="Refresh"
          aria-label="Refresh"
        >
          <Icon icon="material-symbols:refresh" class="size-4 {loading ? 'animate-spin' : ''}" />
          <span class="hidden sm:inline">Refresh</span>
        </button>
        <span class="hidden h-5 w-px bg-base-content/10 sm:block"></span>

        {#if me}
          <div
            class="flex items-center gap-2 rounded-full border border-base-content/10 bg-base-100 py-1 pl-1 pr-1 shadow-sm"
          >
            <Avatar
              src={me.avatarUrl}
              alt=""
              class="shrink-0 ring-1 ring-base-content/10"
              size={1.5}
              loading="eager"
              onbroken={handleMeAvatarBroken}
            />
            <span class="hidden max-w-[9rem] truncate text-xs font-semibold leading-none text-base-content/90 sm:inline"
              >{me.displayName}</span
            >
            <button
              type="button"
              class="flex size-7 shrink-0 items-center justify-center rounded-full text-base-content/40 transition-colors hover:bg-error/10 hover:text-error"
              title="Sign out"
              aria-label="Sign out"
              onclick={() => (window.location.href = api.logoutUrl(page.url.pathname))}
            >
              <Icon icon="lucide:log-out" class="size-3.5" />
            </button>
          </div>
        {:else if meReady}
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1.5 rounded-full border border-[#5865F2]/30 bg-[#5865F2]/10 px-2 text-xs font-semibold text-[#5865F2] transition-colors hover:bg-[#5865F2]/20 sm:pl-1.5 sm:pr-2.5"
              title="Sign in with Discord"
              onclick={() => (window.location.href = api.loginUrl(page.url.pathname))}
            >
              <Icon icon="mdi:discord" class="size-3.5" />
              <span class="hidden sm:inline">Discord</span>
            </button>
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1.5 rounded-full border border-base-content/20 bg-base-content/5 px-2 text-xs font-semibold text-base-content/80 transition-colors hover:bg-base-content/10 sm:pl-1.5 sm:pr-2.5"
              title="Sign in with GitHub"
              onclick={() => (window.location.href = api.githubLoginUrl(page.url.pathname))}
            >
              <Icon icon="mdi:github" class="size-3.5" />
              <span class="hidden sm:inline">GitHub</span>
            </button>
          </div>
        {/if}
      </div>
    </div>
  </nav>

  <main class="mx-auto w-full max-w-7xl px-3 py-5 sm:px-6 sm:py-6">
    {#if error}
      <div
        class="mb-4 flex items-start gap-2.5 rounded-2xl border border-error/25 bg-error/10 px-4 py-3 text-sm text-error"
      >
        <Icon icon="lucide:alert-circle" class="mt-0.5 size-4 shrink-0" />
        <div class="min-w-0 flex-1">
          <p class="font-semibold">Couldn't load comments</p>
          <p class="mt-0.5 break-words text-error/80">{error}</p>
        </div>
        <button
          type="button"
          class="rounded-lg px-2.5 py-1 text-xs font-semibold text-error transition-colors hover:bg-error/10 disabled:opacity-60"
          onclick={load}
          disabled={loading}
        >
          Retry
        </button>
      </div>
    {/if}

    {#if data}
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-6">
        {#each stats as s}
          {@render statCard(
            s,
            s.key === "comments" ? openAllComments : s.key === "users" ? openAllUsers : null,
          )}
        {/each}
      </div>

      <div class="mt-4 flex flex-col gap-2.5 sm:mt-5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
        <div
          class="flex rounded-xl border border-base-content/10 bg-base-100 p-0.5 shadow-sm"
          role="group"
          aria-label="Filter by provider"
        >
          {#each [["all", "All"], ["discord", "Discord"], ["github", "GitHub"]] as [value, label]}
            <button
              type="button"
              class="flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors sm:flex-none {provider ===
              value
                ? 'bg-base-200 text-base-content shadow-sm'
                : 'text-base-content/50 hover:text-base-content'}"
              aria-pressed={provider === value}
              onclick={() => setProvider(value as "all" | "discord" | "github")}
            >
              {label}
            </button>
          {/each}
        </div>
        <label
          class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-base-content/10 bg-base-100 px-3 shadow-sm transition-colors focus-within:border-primary/40 sm:w-72 sm:flex-none"
        >
          <Icon icon="lucide:search" class="size-4 shrink-0 text-base-content/35" />
          <input
            type="search"
            class="h-9 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-base-content/35"
            placeholder="Search chapters, comments, or users…"
            bind:value={query}
          />
        </label>
        <span class="hidden font-mono text-xs text-base-content/40 sm:ml-auto sm:inline">
          {filteredChapters.length} / {data.chapters.length} chapters
        </span>
      </div>

      {#if selectedUser}
        <div class="mt-2.5 flex flex-wrap items-center gap-2">
          <span class="text-[10px] font-bold uppercase tracking-widest text-base-content/35">
            Filtering by user
          </span>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 py-0.5 pl-0.5 pr-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/15"
            title="Clear user filter"
            aria-label="Clear user filter: {selectedUser.displayName}"
            onclick={clearUser}
          >
            <Avatar src={selectedUser.avatarUrl} alt="" size={1.25} />
            <span class="max-w-[10rem] truncate">{selectedUser.displayName}</span>
            <Icon icon="lucide:x" class="size-3.5" />
          </button>
        </div>
      {/if}

      <div
        class="mt-3 grid grid-cols-3 gap-1 rounded-xl border border-base-content/10 bg-base-100 p-1 shadow-sm lg:hidden"
        role="tablist"
        aria-label="Dashboard sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "chapters"}
          class="inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors {mobileTab ===
          'chapters'
            ? 'bg-base-200 text-base-content shadow-sm'
            : 'text-base-content/50'}"
          onclick={() => (mobileTab = "chapters")}
        >
          <Icon icon="lucide:book-open" class="size-4 shrink-0" />
          <span class="truncate">Chapters</span>
          <span class="font-mono text-[10px] font-medium text-base-content/40">{filteredChapters.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "comments"}
          class="inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors {mobileTab ===
          'comments'
            ? 'bg-base-200 text-base-content shadow-sm'
            : 'text-base-content/50'}"
          onclick={() => (mobileTab = "comments")}
        >
          <Icon icon={searchActive ? "lucide:search" : "lucide:clock"} class="size-4 shrink-0" />
          <span class="truncate">{searchActive ? "Results" : "Recent"}</span>
          <span class="font-mono text-[10px] font-medium text-base-content/40">{displayedComments.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "users"}
          class="inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors {mobileTab ===
          'users'
            ? 'bg-base-200 text-base-content shadow-sm'
            : 'text-base-content/50'}"
          onclick={() => (mobileTab = "users")}
        >
          <Icon icon="lucide:users" class="size-4 shrink-0" />
          <span class="truncate">Users</span>
          <span class="font-mono text-[10px] font-medium text-base-content/40">{filteredUsers.length}</span>
        </button>
      </div>

      <div class="mt-3 grid grid-cols-1 gap-4 sm:mt-4 lg:grid-cols-12">
        <section class="lg:col-span-5 {mobileTab === 'chapters' ? '' : 'hidden lg:block'}">
          <div class="overflow-hidden rounded-2xl border border-base-content/10 bg-base-100 shadow-sm">
            <div class="flex items-center gap-2 border-b border-base-content/10 px-4 py-3">
              <Icon icon="lucide:book-open" class="size-4 text-base-content/30" />
              <h2 class="font-mono text-xs font-bold uppercase tracking-widest text-base-content/30">
                Chapters
              </h2>
              <span class="ml-auto font-mono text-[11px] text-base-content/35">
                {filteredChapters.length}
              </span>
            </div>
            <div class="divide-y divide-base-content/5 lg:max-h-[65vh] lg:overflow-y-auto">
              {#each filteredChapters as c (c.chapter)}
                <button
                  type="button"
                  class="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-base-content/5 {selectedChapter ===
                  c.chapter
                    ? 'bg-primary/10'
                    : ''}"
                  onclick={() => openChapter(c.chapter)}
                >
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-sm font-semibold leading-snug">{titleOf(c.chapter)}</div>
                    <div class="mt-0.5 flex items-center gap-1.5 truncate font-mono text-[11px] text-base-content/40">
                      <span class="truncate">{c.chapter}</span>
                      {#if c.lastAt}
                        <span class="shrink-0">· {fmtDate(c.lastAt)}</span>
                      {/if}
                    </div>
                  </div>
                  <div class="flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums">
                    {#if c.discord > 0}
                      <span
                        class="flex items-center gap-0.5 rounded-full bg-[#5865F2]/12 px-1.5 py-0.5 text-[#5865F2]"
                        title="Discord"
                      >
                        <Icon icon="mdi:discord" class="size-3" />{c.discord}
                      </span>
                    {/if}
                    {#if c.github > 0}
                      <span
                        class="flex items-center gap-0.5 rounded-full bg-base-content/8 px-1.5 py-0.5 text-base-content/60"
                        title="GitHub (legacy)"
                      >
                        <Icon icon="mdi:github" class="size-3" />{c.github}
                      </span>
                    {/if}
                    {#if c.chapterReactions > 0}
                      <span
                        class="flex items-center gap-0.5 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-amber-500"
                        title="Chapter reactions"
                      >
                        <Icon icon="lucide:flame" class="size-3" />{c.chapterReactions}
                      </span>
                    {/if}
                    <span class="w-8 text-right font-bold text-base-content/80">{c.total}</span>
                  </div>
                </button>
              {:else}
                <div class="px-4 py-10 text-center text-sm text-base-content/40">No chapters match.</div>
              {/each}
            </div>
          </div>
        </section>

        <section class="lg:col-span-4 {mobileTab === 'comments' ? '' : 'hidden lg:block'}">
          <div class="overflow-hidden rounded-2xl border border-base-content/10 bg-base-100 shadow-sm">
            <div class="flex items-center gap-2 border-b border-base-content/10 px-4 py-3">
              <Icon
                icon={searchActive ? "lucide:search" : "lucide:clock"}
                class="size-4 shrink-0 text-base-content/30"
              />
              <h2 class="truncate font-mono text-xs font-bold uppercase tracking-widest text-base-content/30">
                {#if selectedUser}
                  By {selectedUser.displayName}
                {:else if searchActive}
                  Search Results
                {:else}
                  Recent Comments
                {/if}
              </h2>
              {#if searching}
                <Icon icon="svg-spinners:180-ring" class="ml-auto size-3.5 shrink-0 text-base-content/35" />
              {:else}
                <span class="ml-auto font-mono text-[11px] text-base-content/35">
                  {displayedComments.length}
                </span>
              {/if}
            </div>
            {#if searchError}
              <div class="flex items-center gap-2 border-b border-error/20 bg-error/10 px-4 py-2 text-[11px] text-error">
                <Icon icon="lucide:alert-circle" class="size-3.5 shrink-0" />
                <span class="min-w-0 flex-1 truncate">{searchError}</span>
                <button type="button" class="shrink-0 font-semibold hover:underline" onclick={retrySearch}>
                  Retry
                </button>
              </div>
            {/if}
            <div class="divide-y divide-base-content/5 lg:max-h-[65vh] lg:overflow-y-auto">
              {#if searchActive && searching && displayedComments.length === 0}
                <div class="flex items-center justify-center gap-2 px-4 py-10 text-xs text-base-content/40">
                  <Icon icon="svg-spinners:180-ring" class="size-4" />
                  Searching…
                </div>
              {:else if displayedComments.length === 0}
                <div class="px-4 py-10 text-center text-sm text-base-content/40">
                  {searchActive ? "No comments match." : "No comments yet."}
                </div>
              {:else}
                {#each displayedComments as c (c.id)}
                  {@render commentRow(c)}
                {/each}
              {/if}
            </div>
          </div>
        </section>

        <section class="lg:col-span-3 {mobileTab === 'users' ? '' : 'hidden lg:block'}">
          <div class="overflow-hidden rounded-2xl border border-base-content/10 bg-base-100 shadow-sm">
            <div class="flex items-center gap-2 border-b border-base-content/10 px-4 py-3">
              <Icon icon="lucide:users" class="size-4 shrink-0 text-base-content/30" />
              <h2 class="font-mono text-xs font-bold uppercase tracking-widest text-base-content/30">
                Users
              </h2>
              <span class="ml-auto font-mono text-[11px] text-base-content/35">
                {filteredUsers.length}
              </span>
            </div>
            <div class="divide-y divide-base-content/5 lg:max-h-[65vh] lg:overflow-y-auto">
              {#each filteredUsers as u (u.id)}
                <button
                  type="button"
                  class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-base-content/5 {selectedUser?.id ===
                  u.id
                    ? 'bg-primary/10'
                    : ''}"
                  aria-pressed={selectedUser?.id === u.id}
                  title={u.lastChapter ? `${titleOf(u.lastChapter)} (${u.lastChapter})` : undefined}
                  onclick={() => toggleUser(u)}
                >
                  <Avatar src={u.avatarUrl} alt="" size={1.75} />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                      <span class="truncate text-sm font-semibold leading-tight">{u.displayName}</span>
                      {#if u.provider === "discord"}
                        <span
                          class="inline-flex shrink-0 items-center rounded-full bg-[#5865F2]/12 px-1.5 py-0.5 text-[#5865F2]"
                          title="Signed in with Discord"
                        >
                          <Icon icon="mdi:discord" class="size-3" />
                        </span>
                      {:else}
                        <span
                          class="inline-flex shrink-0 items-center rounded-full bg-base-content/8 px-1.5 py-0.5 text-base-content/60"
                          title="Signed in with GitHub"
                        >
                          <Icon icon="mdi:github" class="size-3" />
                        </span>
                      {/if}
                      {#if u.isLegacy}
                        <span
                          class="inline-flex shrink-0 items-center rounded-full bg-amber-500/15 px-1.5 py-0.5 text-amber-600"
                          title="Commented before the new comment system"
                        >
                          <Icon icon="lucide:history" class="size-3" />
                        </span>
                      {/if}
                    </div>
                    <div class="truncate font-mono text-[11px] text-base-content/40">@{u.login}</div>
                  </div>
                  <div class="shrink-0 text-right">
                    <div class="font-mono text-sm font-bold leading-tight tabular-nums">{u.comments}</div>
                    <div class="font-mono text-[10px] text-base-content/40">
                      {u.comments === 1 ? "comment" : "comments"}
                    </div>
                  </div>
                </button>
              {:else}
                <div class="px-4 py-10 text-center text-sm text-base-content/40">No users match.</div>
              {/each}
            </div>
          </div>
        </section>
      </div>
    {:else}
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-6">
        {#each Array(6) as _, i (i)}
          <div
            class="flex items-center gap-3 rounded-2xl border border-base-content/10 bg-base-100 px-3.5 py-3 shadow-sm"
          >
            <div class="size-9 shrink-0 rounded-xl bg-base-content/10 animate-pulse"></div>
            <div class="min-w-0 flex-1 space-y-1.5">
              <div class="h-2.5 w-16 rounded bg-base-content/10 animate-pulse"></div>
              <div class="h-4 w-10 rounded bg-base-content/10 animate-pulse"></div>
            </div>
          </div>
        {/each}
      </div>

      <div class="mt-4 flex flex-col gap-2.5 sm:mt-5 sm:flex-row sm:items-center sm:gap-3">
        <div class="h-9 w-full rounded-xl bg-base-content/10 animate-pulse sm:w-56"></div>
        <div class="h-9 w-full rounded-xl bg-base-content/10 animate-pulse sm:w-72"></div>
      </div>

      <div class="mt-3 grid grid-cols-1 gap-4 sm:mt-4 lg:grid-cols-12">
        <section class="lg:col-span-5">
          <div class="overflow-hidden rounded-2xl border border-base-content/10 bg-base-100 shadow-sm">
            <div class="flex items-center gap-2 border-b border-base-content/10 px-4 py-3">
              <Icon icon="lucide:book-open" class="size-4 text-base-content/30" />
              <h2 class="font-mono text-xs font-bold uppercase tracking-widest text-base-content/30">
                Chapters
              </h2>
            </div>
            <div class="lg:max-h-[65vh] lg:overflow-y-auto">
              {#each Array(8) as _, i (i)}
                <div class="flex items-center gap-3 border-b border-base-content/5 px-3.5 py-3">
                  <div class="min-w-0 flex-1 space-y-2">
                    <div class="h-3.5 w-3/4 rounded bg-base-content/10 animate-pulse"></div>
                    <div class="h-2.5 w-1/2 rounded bg-base-content/10 animate-pulse"></div>
                  </div>
                  <div class="h-5 w-10 shrink-0 rounded-full bg-base-content/10 animate-pulse"></div>
                </div>
              {/each}
            </div>
          </div>
        </section>

        <section class="hidden lg:col-span-4 lg:block">
          <div class="overflow-hidden rounded-2xl border border-base-content/10 bg-base-100 shadow-sm">
            <div class="flex items-center gap-2 border-b border-base-content/10 px-4 py-3">
              <Icon icon="lucide:clock" class="size-4 text-base-content/30" />
              <h2 class="font-mono text-xs font-bold uppercase tracking-widest text-base-content/30">
                Recent Comments
              </h2>
            </div>
            <div class="lg:max-h-[65vh] lg:overflow-y-auto">
              {#each Array(8) as _, i (i)}
                <div class="border-b border-base-content/5 px-4 py-3">
                  <div class="flex items-center gap-2">
                    <div class="size-6 shrink-0 rounded-full bg-base-content/10 animate-pulse"></div>
                    <div class="h-3 w-24 rounded bg-base-content/10 animate-pulse"></div>
                    <div class="ml-auto h-2.5 w-12 shrink-0 rounded bg-base-content/10 animate-pulse"></div>
                  </div>
                  <div class="mt-2 space-y-1.5">
                    <div class="h-2.5 w-full rounded bg-base-content/10 animate-pulse"></div>
                    <div class="h-2.5 w-5/6 rounded bg-base-content/10 animate-pulse"></div>
                  </div>
                </div>
              {/each}
            </div>
          </div>
        </section>

        <section class="hidden lg:col-span-3 lg:block">
          <div class="overflow-hidden rounded-2xl border border-base-content/10 bg-base-100 shadow-sm">
            <div class="flex items-center gap-2 border-b border-base-content/10 px-4 py-3">
              <Icon icon="lucide:users" class="size-4 text-base-content/30" />
              <h2 class="font-mono text-xs font-bold uppercase tracking-widest text-base-content/30">
                Users
              </h2>
            </div>
            <div class="lg:max-h-[65vh] lg:overflow-y-auto">
              {#each Array(7) as _, i (i)}
                <div class="flex items-center gap-2.5 border-b border-base-content/5 px-3.5 py-2.5">
                  <div class="size-7 shrink-0 rounded-full bg-base-content/10 animate-pulse"></div>
                  <div class="min-w-0 flex-1 space-y-1.5">
                    <div class="h-3 w-24 rounded bg-base-content/10 animate-pulse"></div>
                    <div class="h-2.5 w-16 rounded bg-base-content/10 animate-pulse"></div>
                  </div>
                  <div class="h-4 w-6 shrink-0 rounded bg-base-content/10 animate-pulse"></div>
                </div>
              {/each}
            </div>
          </div>
        </section>
      </div>
    {/if}
  </main>
</div>

{#snippet statCard(
  s: { key: string; label: string; value: number; icon: string; cls: string },
  onclick: (() => void) | null,
)}
  {#if onclick}
    <button
      type="button"
      class="group flex w-full items-center gap-3 rounded-2xl border border-base-content/10 bg-base-100 px-3.5 py-3 text-left shadow-sm transition-colors hover:border-primary/30 active:scale-[0.99]"
      title={s.key === "comments" ? "View all comments" : "View all users"}
      onclick={onclick}
    >
      <div class="grid size-9 shrink-0 place-items-center rounded-xl bg-base-content/5">
        <Icon icon={s.icon} class="size-4 {s.cls}" />
      </div>
      <div class="min-w-0 flex-1">
        <div class="truncate text-[10px] font-bold uppercase tracking-widest text-base-content/40">
          {s.label}
        </div>
        <div class="font-mono text-lg font-bold leading-tight tabular-nums">
          {s.value.toLocaleString()}
        </div>
      </div>
      <Icon
        icon="lucide:chevron-right"
        class="size-4 shrink-0 text-base-content/20 transition-colors group-hover:text-primary"
      />
    </button>
  {:else}
    <div
      class="flex items-center gap-3 rounded-2xl border border-base-content/10 bg-base-100 px-3.5 py-3 shadow-sm"
    >
      <div class="grid size-9 shrink-0 place-items-center rounded-xl bg-base-content/5">
        <Icon icon={s.icon} class="size-4 {s.cls}" />
      </div>
      <div class="min-w-0">
        <div class="truncate text-[10px] font-bold uppercase tracking-widest text-base-content/40">
          {s.label}
        </div>
        <div class="font-mono text-lg font-bold leading-tight tabular-nums">
          {s.value.toLocaleString()}
        </div>
      </div>
    </div>
  {/if}
{/snippet}

{#snippet commentRow(c: RecentComment)}
  <button
    type="button"
    class="block w-full px-4 py-3 text-left transition-colors hover:bg-base-content/5"
    onclick={() => openChapter(c.chapter, c.id)}
  >
    <div class="flex items-center gap-2">
      <Avatar src={c.author.avatarUrl} alt="" size={1.5} />
      <span class="truncate text-xs font-semibold">{c.author.displayName}</span>
      {#if c.author.provider === "discord"}
        <span
          class="inline-flex shrink-0 items-center rounded-full bg-[#5865F2]/12 px-1.5 py-0.5 text-[#5865F2]"
          title="Signed in with Discord"
        >
          <Icon icon="mdi:discord" class="size-3" />
        </span>
      {:else}
        <span
          class="inline-flex shrink-0 items-center rounded-full bg-base-content/8 px-1.5 py-0.5 text-base-content/60"
          title="Signed in with GitHub"
        >
          <Icon icon="mdi:github" class="size-3" />
        </span>
      {/if}
      {#if c.isLegacy}
        <span
          class="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-600"
          title="Commented before the new comment system"
        >
          <Icon icon="lucide:history" class="size-3" />
        </span>
      {/if}
      <span
        class="ml-auto shrink-0 font-mono text-[10px] text-base-content/40"
        title={fmtDate(c.createdAt)}
      >
        {relTime(c.createdAt)}
      </span>
    </div>
    <p class="mt-1.5 line-clamp-3 whitespace-pre-wrap break-words text-xs leading-relaxed text-base-content/75">
      {c.body}
    </p>
    <div class="mt-1.5 flex items-center gap-2 font-mono text-[10px] text-base-content/40">
      <span class="truncate" title={c.chapter}>{titleOf(c.chapter)}</span>
      {#if c.reactionCount > 0}
        <span class="ml-auto flex shrink-0 items-center gap-0.5">
          <Icon icon="lucide:smile" class="size-3" />{c.reactionCount}
        </span>
      {/if}
    </div>
  </button>
{/snippet}

{#snippet reactionPill(reaction: api.Reaction)}
  <span
    class="inline-flex min-h-7 items-center gap-1 rounded-full border border-base-content/10 bg-base-200/60 px-2.5 py-0.5 text-xs font-medium text-base-content/70"
    title={(reaction.users ?? []).join(", ")}
  >
    <span class="text-sm leading-none">{reaction.emoji}</span>
    <span class="tabular-nums">{reaction.count}</span>
  </span>
{/snippet}

{#snippet threadNode(node: ThreadNode, depth: number, parent: ThreadNode | null)}
  {@const isRoot = depth === 0}
  {@const indentCap = 3}
  <li data-depth={depth}>
    <article
      data-thread-cmt={node.id}
      class="rounded-2xl border border-base-content/10 bg-base-100 shadow-sm {isRoot
        ? 'p-3.5 sm:p-4'
        : 'p-3 sm:p-3.5'} {focusCommentId === node.id ? 'cmt-flash' : ''}"
    >
      <div class="flex items-start gap-2.5 sm:gap-3">
        <Avatar
          src={node.author.avatarUrl}
          alt=""
          class="mt-0.5 ring-1 ring-base-content/10"
          size={isRoot ? 2 : 1.75}
        />
        <div class="min-w-0 flex-1 pt-0.5">
          <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span class="text-sm font-semibold leading-none text-base-content">{node.author.displayName}</span>
            {#if node.author.provider === "discord"}
              <span
                class="inline-flex items-center gap-1 rounded-full bg-[#5865F2]/12 px-2 py-0.5 text-[10px] font-semibold leading-none text-[#5865F2]"
                title="Signed in with Discord"
              >
                <Icon icon="mdi:discord" class="size-3" /> Discord
              </span>
            {:else}
              <span
                class="inline-flex items-center gap-1 rounded-full bg-base-content/8 px-2 py-0.5 text-[10px] font-semibold leading-none text-base-content/60"
                title="Signed in with GitHub"
              >
                <Icon icon="mdi:github" class="size-3" /> GitHub
              </span>
            {/if}
            {#if node.author.isLegacy}
              <span
                class="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-600"
                title="Commented before the new comment system"
              >
                <Icon icon="lucide:history" class="size-3" /> legacy
              </span>
            {/if}
            <span class="text-xs text-base-content/40">{relTime(node.createdAt)}</span>
            {#if node.edited}<span class="text-xs text-base-content/35">· edited</span>{/if}
            {#if me?.isAdmin}
              <button
                type="button"
                class="ml-auto flex size-7 shrink-0 items-center justify-center rounded-full text-base-content/35 transition-colors hover:bg-error/10 hover:text-error"
                title="Delete comment"
                aria-label="Delete comment"
                onclick={() => removeComment(node.id)}
              >
                <Icon icon="lucide:trash-2" class="size-3.5" />
              </button>
            {/if}
          </div>

          <div
            class="md mt-2 break-words text-sm leading-6 text-base-content/90 {isRoot
              ? 'sm:text-[15px] sm:leading-7'
              : ''}"
          >
            {@html commentHtml(node, parent)}
          </div>

          {#if node.reactions.some((r) => r.count > 0)}
            <div class="mt-2.5 flex flex-wrap items-center gap-1">
              {#each node.reactions.filter((r) => r.count > 0) as r (r.emoji)}
                {@render reactionPill(r)}
              {/each}
            </div>
          {/if}
        </div>
      </div>
    </article>

    {#if node.children.length > 0}
      <div class={depth < indentCap ? 'ml-2.5 border-l border-base-content/10 pl-2 pt-3 sm:ml-4 sm:pl-3.5' : 'pt-3'}>
        <ul class="comment-list list-none space-y-3">
          {#each node.children as child (child.id)}
            {@render threadNode(child, depth + 1, node)}
          {/each}
        </ul>
      </div>
    {/if}
  </li>
{/snippet}

{#if allCommentsOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
    onclick={closeAllComments}
    role="presentation"
  >
    <div
      class="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-base-content/10 bg-base-200 shadow-2xl sm:max-h-[85dvh] sm:rounded-2xl"
      onclick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="All comments"
      tabindex="-1"
    >
      <div class="shrink-0 border-b border-base-content/10 bg-base-100 px-4 pb-3 pt-2.5 sm:px-5 sm:pb-4 sm:pt-4">
        <div class="mx-auto mb-2.5 h-1 w-9 rounded-full bg-base-content/15 sm:hidden"></div>
        <div class="flex items-center gap-2.5">
          <Icon icon="lucide:message-square-text" class="size-4 shrink-0 text-base-content/30" />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <h2 class="text-sm font-bold leading-tight sm:text-base">All comments</h2>
              <span class="font-mono text-xs leading-none text-base-content/35">
                {allCommentsTotal.toLocaleString()}
              </span>
            </div>
          </div>
          <button
            type="button"
            class="flex size-9 shrink-0 items-center justify-center rounded-full text-base-content/50 transition-colors hover:bg-base-content/5 hover:text-base-content"
            onclick={closeAllComments}
            aria-label="Close"
          >
            <Icon icon="lucide:x" class="size-5" />
          </button>
        </div>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4">
        {#if allCommentsError && allComments.length === 0}
          <div
            class="flex items-start gap-2.5 rounded-2xl border border-error/25 bg-error/10 px-4 py-3 text-sm text-error"
          >
            <Icon icon="lucide:alert-circle" class="mt-0.5 size-4 shrink-0" />
            <span class="min-w-0 flex-1">{allCommentsError}</span>
            <button
              type="button"
              class="shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors hover:bg-error/10"
              onclick={() => loadAllComments(true)}
            >
              Retry
            </button>
          </div>
        {:else if allCommentsLoading && allComments.length === 0}
          <div class="overflow-hidden rounded-2xl border border-base-content/10 bg-base-100 shadow-sm">
            {#each Array(6) as _, i (i)}
              <div class="border-b border-base-content/5 px-4 py-3 last:border-b-0">
                <div class="flex items-center gap-2">
                  <div class="size-6 shrink-0 rounded-full bg-base-content/10 animate-pulse"></div>
                  <div class="h-3 w-24 rounded bg-base-content/10 animate-pulse"></div>
                  <div class="ml-auto h-2.5 w-12 shrink-0 rounded bg-base-content/10 animate-pulse"></div>
                </div>
                <div class="mt-2 space-y-1.5">
                  <div class="h-2.5 w-full rounded bg-base-content/10 animate-pulse"></div>
                  <div class="h-2.5 w-5/6 rounded bg-base-content/10 animate-pulse"></div>
                </div>
              </div>
            {/each}
          </div>
        {:else if allComments.length === 0}
          <div
            class="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-base-content/15 bg-base-100/40 py-12 text-center"
          >
            <Icon icon="lucide:message-square-dashed" class="size-6 text-base-content/25" />
            <p class="text-sm text-base-content/45">No comments yet.</p>
          </div>
        {:else}
          {#if allCommentsError}
            <div
              class="mb-3 flex items-center gap-2 rounded-xl border border-error/25 bg-error/10 px-3 py-2 text-[11px] text-error"
            >
              <Icon icon="lucide:alert-circle" class="size-3.5 shrink-0" />
              <span class="min-w-0 flex-1 truncate">{allCommentsError}</span>
              <button
                type="button"
                class="shrink-0 font-semibold hover:underline"
                onclick={() => loadAllComments(false)}
              >
                Retry
              </button>
            </div>
          {/if}
          <div
            class="divide-y divide-base-content/5 overflow-hidden rounded-2xl border border-base-content/10 bg-base-100 shadow-sm"
          >
            {#each allComments as c (c.id)}
              {@render commentRow(c)}
            {/each}
          </div>
          <div class="mt-3 flex flex-col items-center gap-2">
            <span class="font-mono text-[11px] text-base-content/40">
              Showing {allComments.length.toLocaleString()} of {allCommentsTotal.toLocaleString()}
            </span>
            {#if allComments.length < allCommentsTotal}
              <button
                type="button"
                class="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-base-content/10 bg-base-100 px-4 py-2 text-xs font-semibold text-primary transition-colors hover:border-primary/30 hover:bg-primary/5 disabled:opacity-60"
                onclick={() => loadAllComments(false)}
                disabled={allCommentsLoadingMore}
              >
                {#if allCommentsLoadingMore}
                  <Icon icon="svg-spinners:180-ring" class="size-4" />
                {:else}
                  <Icon icon="lucide:chevron-down" class="size-4" />
                {/if}
                Load more
              </button>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if allUsersOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
    onclick={closeAllUsers}
    role="presentation"
  >
    <div
      class="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-base-content/10 bg-base-200 shadow-2xl sm:max-h-[85dvh] sm:rounded-2xl"
      onclick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="All users"
      tabindex="-1"
    >
      <div class="shrink-0 border-b border-base-content/10 bg-base-100 px-4 pb-3 pt-2.5 sm:px-5 sm:pb-4 sm:pt-4">
        <div class="mx-auto mb-2.5 h-1 w-9 rounded-full bg-base-content/15 sm:hidden"></div>
        <div class="flex items-center gap-2.5">
          <Icon icon="lucide:users" class="size-4 shrink-0 text-base-content/30" />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <h2 class="text-sm font-bold leading-tight sm:text-base">All users</h2>
              <span class="font-mono text-xs leading-none text-base-content/35">
                {(data?.users ?? []).length.toLocaleString()}
              </span>
            </div>
          </div>
          <button
            type="button"
            class="flex size-9 shrink-0 items-center justify-center rounded-full text-base-content/50 transition-colors hover:bg-base-content/5 hover:text-base-content"
            onclick={closeAllUsers}
            aria-label="Close"
          >
            <Icon icon="lucide:x" class="size-5" />
          </button>
        </div>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4">
        {#if (data?.users ?? []).length === 0}
          <div
            class="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-base-content/15 bg-base-100/40 py-12 text-center"
          >
            <Icon icon="lucide:users" class="size-6 text-base-content/25" />
            <p class="text-sm text-base-content/45">No users yet.</p>
          </div>
        {:else}
          <div
            class="divide-y divide-base-content/5 overflow-hidden rounded-2xl border border-base-content/10 bg-base-100 shadow-sm"
          >
            {#each data?.users ?? [] as u (u.id)}
              <button
                type="button"
                class="flex w-full items-center gap-2.5 px-3.5 py-3 text-left transition-colors hover:bg-base-content/5 {selectedUser?.id ===
                u.id
                  ? 'bg-primary/10'
                  : ''}"
                aria-pressed={selectedUser?.id === u.id}
                onclick={() => {
                  closeAllUsers();
                  toggleUser(u);
                }}
              >
                <Avatar src={u.avatarUrl} alt="" size={2} />
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="truncate text-sm font-semibold leading-tight">{u.displayName}</span>
                    {#if u.provider === "discord"}
                      <span
                        class="inline-flex shrink-0 items-center rounded-full bg-[#5865F2]/12 px-1.5 py-0.5 text-[#5865F2]"
                        title="Signed in with Discord"
                      >
                        <Icon icon="mdi:discord" class="size-3" />
                      </span>
                    {:else}
                      <span
                        class="inline-flex shrink-0 items-center rounded-full bg-base-content/8 px-1.5 py-0.5 text-base-content/60"
                        title="Signed in with GitHub"
                      >
                        <Icon icon="mdi:github" class="size-3" />
                      </span>
                    {/if}
                    {#if u.isLegacy}
                      <span
                        class="inline-flex shrink-0 items-center rounded-full bg-amber-500/15 px-1.5 py-0.5 text-amber-600"
                        title="Commented before the new comment system"
                      >
                        <Icon icon="lucide:history" class="size-3" />
                      </span>
                    {/if}
                  </div>
                  <div class="truncate font-mono text-[11px] text-base-content/40">@{u.login}</div>
                  {#if u.lastChapter}
                    <div class="mt-1 flex items-center gap-1 text-[11px] leading-tight text-base-content/50">
                      <Icon icon="lucide:book-open" class="size-3 shrink-0" />
                      <span class="truncate">{titleOf(u.lastChapter)}</span>
                    </div>
                  {/if}
                </div>
                <div class="shrink-0 text-right">
                  <div class="font-mono text-sm font-bold leading-tight tabular-nums">{u.comments}</div>
                  <div class="font-mono text-[10px] text-base-content/40">
                    {u.comments === 1 ? "comment" : "comments"}
                  </div>
                </div>
              </button>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if selectedChapter}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
    onclick={closeThread}
    role="presentation"
  >
    <div
      class="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-base-content/10 bg-base-200 shadow-2xl sm:max-h-[85dvh] sm:rounded-2xl"
      onclick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Chapter comments"
      tabindex="-1"
    >
      <div class="shrink-0 border-b border-base-content/10 bg-base-100 px-4 pb-3 pt-2.5 sm:px-5 sm:pb-4 sm:pt-4">
        <div class="mx-auto mb-2.5 h-1 w-9 rounded-full bg-base-content/15 sm:hidden"></div>
        <div class="flex items-start gap-2.5">
          <Icon icon="lucide:message-square-text" class="mt-1 size-4 shrink-0 text-base-content/30" />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span class="font-mono text-[10px] font-bold uppercase tracking-widest text-base-content/30">
                Comments
              </span>
              {#if thread}
                <span class="font-mono text-[10px] text-base-content/35">
                  {thread.length}
                </span>
              {/if}
            </div>
            <h2 class="mt-0.5 truncate text-sm font-bold sm:text-base">{titleOf(selectedChapter)}</h2>
            <a
              href={chapterHref(selectedChapter)}
              class="mt-0.5 block truncate font-mono text-[11px] text-primary hover:underline"
            >
              {selectedChapter}
            </a>
          </div>
          <div class="flex shrink-0 items-center gap-0.5">
            <a
              href={chapterHref(selectedChapter)}
              class="flex size-9 items-center justify-center rounded-full text-base-content/50 transition-colors hover:bg-base-content/5 hover:text-primary"
              title="Open chapter"
              aria-label="Open chapter"
            >
              <Icon icon="lucide:external-link" class="size-4" />
            </a>
            <button
              type="button"
              class="flex size-9 items-center justify-center rounded-full text-base-content/50 transition-colors hover:bg-base-content/5 hover:text-base-content"
              onclick={closeThread}
              aria-label="Close"
            >
              <Icon icon="lucide:x" class="size-5" />
            </button>
          </div>
        </div>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4">
        {#if threadLoading}
          <div class="space-y-3">
            {#each Array(3) as _, i (i)}
              <div class="rounded-2xl border border-base-content/10 bg-base-100 p-4 shadow-sm">
                <div class="flex items-start gap-3">
                  <div class="size-8 shrink-0 rounded-full bg-base-content/10 animate-pulse"></div>
                  <div class="min-w-0 flex-1 space-y-2">
                    <div class="h-3 w-28 rounded bg-base-content/10 animate-pulse"></div>
                    <div class="h-2.5 w-full rounded bg-base-content/10 animate-pulse"></div>
                    <div class="h-2.5 w-2/3 rounded bg-base-content/10 animate-pulse"></div>
                  </div>
                </div>
              </div>
            {/each}
          </div>
        {:else if threadError}
          <div
            class="flex items-start gap-2.5 rounded-2xl border border-error/25 bg-error/10 px-4 py-3 text-sm text-error"
          >
            <Icon icon="lucide:alert-circle" class="mt-0.5 size-4 shrink-0" />
            <span>{threadError}</span>
          </div>
        {:else if threadTree.length > 0}
          <ul class="comment-list list-none space-y-4">
            {#each threadTree as root (root.id)}
              {@render threadNode(root, 0, null)}
            {/each}
          </ul>
        {:else}
          <div
            class="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-base-content/15 bg-base-100/40 py-12 text-center"
          >
            <Icon icon="lucide:message-square-dashed" class="size-6 text-base-content/25" />
            <p class="text-sm text-base-content/45">No comments on this chapter.</p>
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  ul.comment-list,
  ul.comment-list ul {
    list-style: none;
  }
  .cmt-flash {
    animation: cmt-flash 1.8s ease-out;
  }
  @keyframes cmt-flash {
    0%,
    20% {
      background-color: color-mix(in oklab, var(--color-primary) 22%, transparent);
    }
    100% {
      background-color: transparent;
    }
  }
  .md :global(p) {
    margin: 0 0 0.5rem;
  }
  .md :global(p:last-child) {
    margin-bottom: 0;
  }
  .md :global(a) {
    color: var(--color-primary);
    text-decoration: underline;
    text-underline-offset: 2px;
    overflow-wrap: anywhere;
  }
  .md :global(a:hover) {
    text-decoration: none;
  }
  .md :global(.cmt-mention) {
    color: var(--color-primary);
    font-weight: 600;
  }
  .md :global(code) {
    background: color-mix(in oklab, currentColor 10%, transparent);
    padding: 0.1rem 0.3rem;
    border-radius: 0.25rem;
    font-size: 0.85em;
  }
  .md :global(del) {
    opacity: 0.6;
  }
  .md :global(strong) {
    font-weight: 600;
  }
  .md :global(blockquote) {
    margin: 0.5rem 0;
    padding: 0.1rem 0 0.1rem 0.8rem;
    border-left: 3px solid color-mix(in oklab, currentColor 25%, transparent);
    color: color-mix(in oklab, currentColor 72%, transparent);
  }
  .md :global(blockquote p) {
    margin: 0;
  }
  .md :global(blockquote blockquote) {
    margin: 0.4rem 0;
  }
  .md :global(pre) {
    margin: 0.5rem 0;
    padding: 0.6rem 0.75rem;
    border-radius: 0.5rem;
    background: color-mix(in oklab, currentColor 8%, transparent);
    overflow-x: auto;
  }
  .md :global(pre code) {
    background: none;
    padding: 0;
    border-radius: 0;
    font-size: 0.85em;
    white-space: pre;
  }
  .md :global(img) {
    max-width: 100%;
    height: auto;
    margin: 0.35rem 0;
    border-radius: 0.5rem;
    vertical-align: middle;
  }
  .md :global(ul),
  .md :global(ol) {
    margin: 0.4rem 0 0.5rem;
    padding-left: 1.4rem;
  }
  .md :global(ul) {
    list-style: disc;
  }
  .md :global(ol) {
    list-style: decimal;
  }
  .md :global(li) {
    margin: 0.15rem 0;
  }
  .md :global(li ul),
  .md :global(li ol) {
    margin: 0.15rem 0;
  }
  .md :global(li.cmt-task) {
    list-style: none;
    margin-left: -1.2rem;
  }
  .md :global(li.cmt-task input) {
    margin-right: 0.35rem;
    vertical-align: middle;
  }
  .md :global(h1),
  .md :global(h2),
  .md :global(h3),
  .md :global(h4),
  .md :global(h5),
  .md :global(h6) {
    margin: 0.7rem 0 0.35rem;
    font-weight: 600;
    line-height: 1.3;
  }
  .md :global(h1) {
    font-size: 1.25em;
  }
  .md :global(h2) {
    font-size: 1.15em;
  }
  .md :global(h3) {
    font-size: 1.05em;
  }
  .md :global(h1:first-child),
  .md :global(h2:first-child),
  .md :global(h3:first-child) {
    margin-top: 0;
  }
  .md :global(hr) {
    margin: 0.75rem 0;
    border: 0;
    border-top: 1px solid color-mix(in oklab, currentColor 18%, transparent);
  }
</style>
