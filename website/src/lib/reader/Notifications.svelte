<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "@iconify/svelte";
  import { page } from "$app/state";
  import { browser } from "$app/environment";
  import { afterNavigate } from "$app/navigation";
  import Avatar from "./Avatar.svelte";
  import * as api from "./comments-api";
  import chapterMeta from "../meta.json";

  type Variant = "home" | "reader";
  type Mode = "notifications" | "announcements";

  type AnnouncementAttachment = { url: string; filename: string; contentType?: string | null; width?: number | null; height?: number | null };
  type AnnouncementEmbed = { title?: string | null; description?: string | null; url?: string | null; image?: string | null; thumbnail?: string | null };
  type Announcement = { title: string; date: string; short: string; long?: string; author?: string; tags?: string[]; messageId?: string; discordUrl?: string; attachments?: AnnouncementAttachment[]; embeds?: AnnouncementEmbed[] };

  let {
    variant = "reader",
    initialMode = "notifications",
    announcements = [],
    compact = false,
  }: {
    variant?: Variant;
    initialMode?: Mode;
    announcements?: Announcement[];
    compact?: boolean;
  } = $props();

  const isHome = $derived(variant === "home");
  const homeThemeStyle = "--color-base-100: #0d0d0d; --color-base-200: #1a1a1a; --color-base-300: #262626; --color-base-content: #ffffff; --color-primary: #fb8462; --color-primary-content: #0d0d0d;";

  type NotificationItem = {
    id: string;
    actor: string;
    avatarUrl: string | null;
    bookLabel: string;
    chapterLabel: string;
    chapterHref: string;
    commentId: number;
    excerpt: string;
    createdAtLabel: string;
  };

  const ANNOUNCEMENT_SEEN_KEY = "gsgw-last-announcement";
  const MODE_KEY = "gsgw-notification-mode";

  type NotificationState = { readIds: string[]; dismissedIds: string[] };
  const emptyNotificationState: NotificationState = { readIds: [], dismissedIds: [] };

  let notificationsModal = $state<HTMLDialogElement | null>(null);
  let subscribeModal = $state<HTMLDialogElement | null>(null);
  let mode = $state<Mode>(initialMode);
  let hasAnnouncementUnread = $state(false);
  let me = $state<api.Me | null>(null);
  let meReady = $state(false);
  let meAvatarBroken = $state(false);
  let expandedAnnouncement = $state<number | null>(null);
  let notificationState = $state<NotificationState>({ ...emptyNotificationState });
  let notificationItems = $state<NotificationItem[]>([]);
  let notificationsLoading = $state(false);
  let notificationsError = $state("");
  let notificationsLoadPromise: Promise<boolean> | null = null;
  let refreshPromise: Promise<boolean> | null = null;
  let lastRefresh = 0;
  let mounted = false;
  let lastPathname = "";
  let panelRequestId = 0;
  let dialogError = $state("");

  let deliveryPreferences = $state<api.NotificationPreferences | null>(null);
  let discordDraft = $state(false);
  let prefsLoading = $state(false);
  let prefsSaving = $state(false);
  let prefsError = $state("");
  let testSending = $state(false);
  let testResult = $state("");

  const notifications = $derived(
    notificationItems
      .filter((notification) => !notificationState.dismissedIds.includes(notification.id))
  );
  const unreadCount = $derived(
    notifications.filter((notification) => !notificationState.readIds.includes(notification.id)).length
  );
  const hasUnread = $derived(unreadCount > 0);
  const hasReadNotifications = $derived(
    notifications.some((notification) => notificationState.readIds.includes(notification.id)),
  );
  const returnTo = $derived(page.url.pathname + (browser ? page.url.search + page.url.hash : ""));
  const isSubscribed = $derived(deliveryPreferences?.discordDmEnabled ?? false);
  const latestAnnouncementId = $derived(announcements[0]?.messageId ?? null);
  const canToggle = $derived(variant === "home" && announcements.length > 0);
  const showDot = $derived(hasUnread || (canToggle && hasAnnouncementUnread));

  onMount(() => {
    mounted = true;
    lastPathname = page.url.pathname;
    const savedMode = storedMode();
    if (savedMode === "notifications" || (savedMode === "announcements" && canToggle)) mode = savedMode;
    refreshAnnouncementUnread();
    void refreshNotifications();

    const refresh = () => {
      if (!document.hidden) void refreshNotifications();
    };
    const refreshPreferences = () => { void refreshNotifications(true); };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key?.startsWith("gsgw-notification-state:") || event.key === ANNOUNCEMENT_SEEN_KEY) {
        refresh();
      }
    };
    const poll = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("storage", handleStorage);
    window.addEventListener("gsgw-notifications-refresh", refresh);
    window.addEventListener("gsgw-notification-preferences-refresh", refreshPreferences);

    return () => {
      mounted = false;
      panelRequestId++;
      window.clearInterval(poll);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("gsgw-notifications-refresh", refresh);
      window.removeEventListener("gsgw-notification-preferences-refresh", refreshPreferences);
    };
  });

  afterNavigate(() => {
    if (!mounted || lastPathname === page.url.pathname) return;
    lastPathname = page.url.pathname;
    void refreshNotifications();
  });

  function notificationStateKey(userId: number) {
    return `gsgw-notification-state:${userId}`;
  }

  function storedMode(): Mode | null {
    try {
      const value = localStorage.getItem(MODE_KEY);
      return value === "notifications" || value === "announcements" ? value : null;
    } catch {
      return null;
    }
  }

  function persistMode(nextMode: Mode) {
    if (!canToggle) return;
    try {
      localStorage.setItem(MODE_KEY, nextMode);
    } catch {}
  }

  function loadNotificationState(userId: number | null) {
    if (!userId) {
      notificationState = { ...emptyNotificationState };
      return;
    }
    try {
      const raw = localStorage.getItem(notificationStateKey(userId));
      const saved = raw ? JSON.parse(raw) as Partial<NotificationState> : {};
      notificationState = {
        readIds: Array.isArray(saved.readIds) ? saved.readIds.filter((id): id is string => typeof id === "string") : [],
        dismissedIds: Array.isArray(saved.dismissedIds) ? saved.dismissedIds.filter((id): id is string => typeof id === "string") : [],
      };
    } catch {
      notificationState = { ...emptyNotificationState };
    }
  }

  function saveNotificationState() {
    if (!me) return;
    try {
      localStorage.setItem(notificationStateKey(me.id), JSON.stringify(notificationState));
    } catch {}
  }

  function refreshAnnouncementUnread() {
    let lastSeen: string | null = null;
    try { lastSeen = localStorage.getItem(ANNOUNCEMENT_SEEN_KEY); } catch {}
    hasAnnouncementUnread = Boolean(latestAnnouncementId && latestAnnouncementId !== lastSeen);
  }

  async function loadMe() {
    try {
      const res = await api.getMe();
      if (!mounted) return;
      if (me?.id !== res.user?.id) {
        notificationItems = [];
        deliveryPreferences = null;
        discordDraft = false;
        prefsError = "";
        testResult = "";
      }
      me = res.user;
      loadNotificationState(me?.id ?? null);
    } catch {
      if (!mounted) return;
      me = null;
      notificationItems = [];
      deliveryPreferences = null;
      loadNotificationState(null);
    } finally {
      if (mounted) meReady = true;
    }
  }

  function refreshNotifications(force = false): Promise<boolean> {
    if (refreshPromise) return refreshPromise;
    if (!mounted || document.hidden || (!force && Date.now() - lastRefresh < 1000)) return Promise.resolve(false);
    lastRefresh = Date.now();
    const request = (async () => {
      await loadMe();
      if (!mounted || !me) return false;
      return await loadNotifications();
    })();
    refreshPromise = request;
    void request.finally(() => {
      if (refreshPromise === request) refreshPromise = null;
    });
    return request;
  }

  function notificationChapterInfo(chapter: string) {
    const segments = chapter.split("/").filter(Boolean);
    const bookSlug = segments[1] ?? "";
    const chapterSlug = segments.at(-1) ?? "";
    const bookLabels: Record<string, string> = {
      gsgw: "GSGW",
      manwha: "GSGW Manwha",
      debut: "Debut Or Die",
      uder: "Darkness Exploration Records",
    };
    const gsgwShortPath = bookSlug === "gsgw" && segments.length === 3;
    const canonicalChapter = gsgwShortPath
      ? `read/gsgw/fantl/${chapterSlug}`
      : chapter;
    const encodedChapter = canonicalChapter.split("/").map(encodeURIComponent).join("/");

    let chapterTitle = "";
    type ChapterMetaEntry = { title?: string; slug?: string };
    const meta = chapterMeta as unknown as {
      gsgw?: Record<string, ChapterMetaEntry[]>;
      manwha?: Record<string, ChapterMetaEntry[]>;
      debut?: Record<string, ChapterMetaEntry[]>;
      uder?: { records?: ChapterMetaEntry[] };
    };
    if (bookSlug === "gsgw") {
      const tl = segments.length === 4 ? segments[2] : "fantl";
      chapterTitle = meta.gsgw?.[tl]?.find((item) => item.slug === chapterSlug)?.title ?? "";
    } else if (bookSlug === "manwha") {
      const tl = segments.length === 4 ? segments[2] : "flame comics";
      chapterTitle = meta.manwha?.[tl]?.find((item) => item.slug === chapterSlug)?.title ?? "";
    } else if (bookSlug === "debut") {
      const tl = segments.length === 4 ? segments[2] : "debutformatted";
      chapterTitle = meta.debut?.[tl]?.find((item) => item.slug === chapterSlug)?.title ?? "";
    } else if (bookSlug === "uder") {
      chapterTitle = meta.uder?.records?.find((item) => item.slug === chapterSlug)?.title ?? "";
    }

    const normalizedTitle = chapterTitle === `Chapter ${chapterSlug}` ? "" : chapterTitle;
    const chapterLabel = normalizedTitle
      ? `Ch. ${chapterSlug} - ${normalizedTitle}`
      : `Ch. ${chapterSlug}`;

    return {
      bookLabel: bookLabels[bookSlug] ?? bookSlug.toUpperCase(),
      chapterLabel,
      chapterHref: `/${encodedChapter}#comments`,
    };
  }

  function notificationTime(value: string) {
    const iso = value.includes("T") ? value : value.replace(" ", "T") + "Z";
    const timestamp = new Date(iso).getTime();
    if (Number.isNaN(timestamp)) return value;
    const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 14) return `${days}d ago`;
    return new Date(timestamp).toLocaleDateString();
  }

  function mapNotification(notification: api.UserNotification): NotificationItem {
    const chapterInfo = notificationChapterInfo(notification.chapter);
    return {
      id: String(notification.id),
      actor: notification.actor,
      avatarUrl: notification.avatarUrl,
      ...chapterInfo,
      commentId: notification.commentId,
      excerpt: notification.excerpt,
      createdAtLabel: notificationTime(notification.createdAt),
    };
  }

  function loadNotifications(): Promise<boolean> {
    if (notificationsLoadPromise) return notificationsLoadPromise;
    if (!me) return Promise.resolve(false);

    notificationsLoading = true;
    notificationsError = "";
    const userId = me.id;
    const request = (async () => {
      try {
        const result = await api.getNotifications();
        if (!mounted || me?.id !== userId) return false;
        notificationItems = result.notifications.map(mapNotification);
        deliveryPreferences = result.preferences;
        if (!subscribeModal?.open) discordDraft = result.preferences.discordDmEnabled;
        return true;
      } catch (e) {
        notificationsError = e instanceof Error ? e.message : "Failed to load notifications";
        return false;
      } finally {
        notificationsLoading = false;
      }
    })();
    notificationsLoadPromise = request;
    void request.finally(() => {
      if (notificationsLoadPromise === request) notificationsLoadPromise = null;
    });
    return request;
  }

  function showDialog(dialog: HTMLDialogElement | null): boolean {
    dialogError = "";
    if (dialog?.open) return true;
    try {
      if (!dialog?.isConnected) throw new Error("Dialog is not connected");
      dialog.showModal();
      return true;
    } catch (error) {
      console.error("Unable to open notifications dialog", error);
      dialogError = "Couldn’t open this panel. Please try again.";
      return false;
    }
  }

  function openNotifications(nextMode: Mode = "notifications") {
    if (canToggle) {
      mode = storedMode() ?? nextMode;
      persistMode(mode);
    } else {
      mode = "notifications";
    }
    // Keep showModal in the click handler, before account or network awaits.
    if (showDialog(notificationsModal)) refreshPanel();
  }

  function refreshPanel() {
    const requestId = ++panelRequestId;
    if (mode === "announcements") markSeen();
    void refreshNotifications(true).then((loaded) => {
      if (loaded && mounted && requestId === panelRequestId && notificationsModal?.open && mode === "notifications") markSeen();
    });
  }

  function markSeen() {
    if (mode === "notifications") {
      const readIds = new Set(notificationState.readIds);
      for (const notification of notifications) readIds.add(notification.id);
      notificationState = { ...notificationState, readIds: [...readIds] };
      saveNotificationState();
    } else {
      try { if (latestAnnouncementId) localStorage.setItem(ANNOUNCEMENT_SEEN_KEY, latestAnnouncementId); } catch {}
      hasAnnouncementUnread = false;
    }
  }

  function switchMode(nextMode: Mode) {
    mode = nextMode;
    persistMode(mode);
    refreshPanel();
  }

  function toggleAnnouncement(index: number) {
    expandedAnnouncement = expandedAnnouncement === index ? null : index;
  }

  function discordInlineParts(text: string) {
    const tokenPattern = /(@GSGW Releases|@DoD Releases?|\*\*[^\n]+?\*\*|__[^\n]+?__|~~[^\n]+?~~|\*[^\n*]+?\*|_[^\n_]+?_|`[^\n`]+?`|\[[^\]]+\]\(https?:\/\/(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))+\))/g;
    return text.split(tokenPattern).filter(Boolean).map((part) => {
      if (part === "@GSGW Releases" || part === "@DoD Release" || part === "@DoD Releases") return { type: "releaseRole", text: part };
      if (part.startsWith("**") && part.endsWith("**")) return { type: "bold", text: part.slice(2, -2) };
      if (part.startsWith("__") && part.endsWith("__")) return { type: "underline", text: part.slice(2, -2) };
      if (part.startsWith("~~") && part.endsWith("~~")) return { type: "strike", text: part.slice(2, -2) };
      if (part.startsWith("*") && part.endsWith("*")) return { type: "italic", text: part.slice(1, -1) };
      if (part.startsWith("_") && part.endsWith("_")) return { type: "italic", text: part.slice(1, -1) };
      if (part.startsWith("`") && part.endsWith("`")) return { type: "code", text: part.slice(1, -1) };
      const link = part.match(/^\[([^\]]+)\]\((https?:\/\/(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))+)\)$/);
      if (link) return { type: "link", text: link[1], url: link[2].replace(/\\([()])/g, "$1") };
      return { type: "text", text: part };
    });
  }
  function clearAll() {
    const readIds = new Set(notificationState.readIds);
    const dismissedIds = new Set(notificationState.dismissedIds);
    for (const notification of notifications) {
      if (readIds.has(notification.id)) dismissedIds.add(notification.id);
    }
    notificationState = { ...notificationState, dismissedIds: [...dismissedIds] };
    saveNotificationState();
  }

  function openSubscribe() {
    prefsError = "";
    testResult = "";
    discordDraft = isSubscribed;
    if (showDialog(subscribeModal) && me) void loadDeliveryPreferences();
  }

  async function loadDeliveryPreferences() {
    if (!me) return;
    const userId = me.id;
    prefsLoading = true;
    try {
      const result = await api.getNotificationPreferences();
      if (!mounted || me?.id !== userId) return;
      deliveryPreferences = result;
      discordDraft = result.discordDmEnabled;
    } catch (cause) {
      prefsError = cause instanceof Error ? cause.message : "Couldn't load preferences";
    } finally {
      prefsLoading = false;
    }
  }

  async function persistPrefs(enabled: boolean): Promise<boolean> {
    if (!me || prefsSaving) return false;
    const userId = me.id;
    prefsSaving = true;
    prefsError = "";
    testResult = "";
    try {
      const result = await api.saveNotificationPreferences(enabled);
      if (!mounted || me?.id !== userId) return false;
      deliveryPreferences = result;
      discordDraft = result.discordDmEnabled;
      window.dispatchEvent(new Event("gsgw-notification-preferences-refresh"));
      return true;
    } catch (cause) {
      prefsError = cause instanceof Error ? cause.message : "Couldn't save preferences";
      showDialog(subscribeModal);
      return false;
    } finally {
      prefsSaving = false;
    }
  }

  async function savePrefs() {
    if (await persistPrefs(discordDraft)) subscribeModal?.close();
  }

  async function unsubscribe() {
    await persistPrefs(false);
  }

  async function sendTestDm() {
    if (testSending || !me) return;
    const userId = me.id;
    testSending = true;
    testResult = "";
    prefsError = "";
    try {
      await api.sendTestDm();
      if (mounted && me?.id === userId) testResult = "Test DM sent. Check Discord.";
    } catch (cause) {
      if (mounted && me?.id === userId) prefsError = cause instanceof Error ? cause.message : "Couldn't send the test DM";
    } finally {
      testSending = false;
    }
  }

  function handleMeAvatarBroken() {
    if (meAvatarBroken) return;
    meAvatarBroken = true;
    window.location.href = api.logoutUrl(returnTo);
  }

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }
</script>

{#snippet discordText(text: string)}
  <span>
    {#each text.split("\n") as line, lineIndex}
      {#if lineIndex > 0}<br />{/if}
      {@const isSubtext = line.startsWith("-# ")}
      {@const readerHeading = line.match(/^#\*\s*(.*?)\s*\*#$/)}
        <span class={readerHeading ? "whitespace-pre-wrap block text-base font-bold text-primary my-1" : isSubtext ? "whitespace-pre-wrap text-[10px] text-base-content/60" : "whitespace-pre-wrap"}>
          {#each discordInlineParts(readerHeading ? readerHeading[1] : isSubtext ? line.slice(3) : line) as part}
            {#if part.type === "releaseRole"}<span class="inline-flex items-center rounded px-1.5 py-0.5 font-semibold bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">{part.text}</span>
            {:else if part.type === "bold"}<strong class="font-bold text-base-content/90">{part.text}</strong>
            {:else if part.type === "italic"}<em>{part.text}</em>
            {:else if part.type === "underline"}<u>{part.text}</u>
            {:else if part.type === "strike"}<s>{part.text}</s>
            {:else if part.type === "code"}<code class="rounded bg-base-300/40 px-1 py-0.5 font-mono text-[0.9em]">{part.text}</code>
            {:else if part.type === "link"}<a href={part.url} target="_blank" rel="noopener noreferrer" class="text-primary hover:underline">{part.text}</a>
            {:else}{part.text}{/if}
          {/each}
        </span>
    {/each}
  </span>
{/snippet}

{#snippet userChip()}
  {#if me}
    <div class="inline-flex items-center gap-2 rounded-full border border-base-content/10 bg-base-200/60 py-1 pl-1 pr-1.5">
      <Avatar src={me.avatarUrl} alt="" class="ring-1 ring-base-content/10" size={1.5} loading="eager" onbroken={handleMeAvatarBroken} />
      <span class="max-w-[10rem] truncate text-xs font-semibold leading-none text-base-content/90">{me.displayName}</span>
      <button
        type="button"
        class="flex size-6 shrink-0 items-center justify-center rounded-full text-base-content/40 transition-colors hover:bg-error/10 hover:text-error"
        title="Sign out"
        aria-label="Sign out"
        onclick={() => (window.location.href = api.logoutUrl(returnTo))}
      >
        <Icon icon="lucide:log-out" class="size-3.5" />
      </button>
    </div>
  {:else if isHome && meReady}
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="mr-1 text-[11px] text-white/45">Sign in:</span>
      <button type="button" class="inline-flex items-center gap-1.5 rounded-full border border-[#5865F2]/30 bg-[#5865F2]/10 py-1 pl-1.5 pr-2.5 text-xs font-semibold text-[#5865F2] transition-colors hover:bg-[#5865F2]/20" onclick={() => (window.location.href = api.loginUrl(returnTo))}>
        <Icon icon="mdi:discord" class="size-3.5" />
        Discord
      </button>
      <button type="button" class="inline-flex items-center gap-1.5 rounded-full border border-base-content/20 bg-base-content/5 py-1 pl-1.5 pr-2.5 text-xs font-semibold text-base-content/80 transition-colors hover:bg-base-content/10" onclick={() => (window.location.href = api.githubLoginUrl(returnTo))}>
        <Icon icon="mdi:github" class="size-3.5" />
        GitHub
      </button>
    </div>
  {:else if isHome}
    <div class="h-8 w-36 animate-pulse rounded-full bg-white/5"></div>
  {/if}
{/snippet}

{#snippet headerControls()}
  <div class="flex items-center gap-2 shrink-0 {isHome ? '' : 'ml-auto'}">
    {#if mode === "notifications" && isSubscribed}
      <button type="button" onclick={unsubscribe} disabled={prefsSaving} class="btn btn-ghost btn-xs rounded-full text-base-content/55 hover:text-error">{prefsSaving ? "Saving…" : "Unsubscribe"}</button>
    {/if}
    <button
      type="button"
      onclick={openSubscribe}
      disabled={!meReady || prefsSaving}
      aria-label="Reply notification preferences"
      title="Reply notification preferences"
      class="btn btn-xs rounded-full border border-primary/20 bg-primary/10 text-primary hover:bg-primary/20"
    >
      <Icon icon={isSubscribed ? "lucide:settings-2" : "lucide:bell-plus"} class="size-3.5" />
      <span>{isSubscribed ? "Manage" : "Subscribe"}</span>
    </button>
    <form method="dialog">
      <button class="btn btn-ghost btn-xs btn-circle {isHome ? 'text-white/50 hover:text-white' : 'text-base-content/50 hover:text-primary'}" aria-label="Close">
        <Icon icon="mdi:close" class="size-4" />
      </button>
    </form>
  </div>
{/snippet}

{#if variant === "home"}
  <div class="tooltip relative" data-tip="Announcements & Notifications">
    <button onclick={() => openNotifications(canToggle ? "announcements" : "notifications")} class="btn btn-square btn-lg md:btn-xl bg-black/60 hover:bg-warning/20 border border-white/10 hover:border-warning/40 text-warning/80 hover:text-warning shadow-lg backdrop-blur-md transition-all duration-300 relative" aria-label="Open announcements and notifications">
      <Icon icon="mdi:bell-outline" class="size-5 md:size-7" />
      {#if showDot}
        <span class="absolute top-2 right-2 inline-block w-2 h-2 rounded-full bg-warning animate-pulse shadow-[0_0_6px_2px_rgba(255,224,102,0.45)] pointer-events-none"></span>
      {/if}
    </button>
  </div>
{:else if compact}
  <button
    type="button"
    onclick={() => openNotifications("notifications")}
    class="relative flex size-7 shrink-0 items-center justify-center rounded-lg text-base-content/30 transition-colors hover:bg-base-content/5 hover:text-warning"
    aria-label={hasUnread ? `Open notifications, ${unreadCount} unread` : "Open notifications"}
    title="Notifications"
  >
    <Icon icon="mdi:bell-outline" class="size-4" />
    <span class="pointer-events-none absolute top-0 right-0 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-[8px] font-bold leading-none text-primary-content opacity-80 shadow-sm ring-1 ring-base-200">
      {#if hasUnread}
        {unreadCount > 9 ? "9+" : unreadCount}
      {:else}
        <span class="size-1 rounded-full bg-primary-content"></span>
      {/if}
    </span>
  </button>
{:else}
  <button
    type="button"
    onclick={() => openNotifications("notifications")}
    class="flex w-full items-center gap-2 border-b border-base-content/10 px-4 py-3 text-left transition-colors hover:bg-base-content/[0.02] sm:px-8"
    aria-label="Open notifications"
  >
    <div class="relative shrink-0">
      <Icon icon="mdi:bell-outline" class="size-4 text-base-content/30" />
      {#if hasUnread}
        <span class="absolute -top-1 -right-1 inline-block w-2 h-2 rounded-full bg-warning animate-pulse shadow-[0_0_6px_2px_rgba(255,224,102,0.45)] pointer-events-none"></span>
      {/if}
    </div>
    <span class="font-mono text-xs font-bold uppercase tracking-widest text-base-content/30">Notifications</span>
    {#if hasUnread}
      <span class="rounded-full bg-warning/15 px-2 py-0.5 font-mono text-[10px] font-bold text-warning">New</span>
    {/if}
    <span class="ml-auto text-xs text-base-content/40">Replies to your comments</span>
    <Icon icon="material-symbols:chevron-right-rounded" class="size-5 text-base-content/30" />
  </button>
{/if}

{#if dialogError}
  <p role="alert" class="mt-2 text-xs text-error">{dialogError}</p>
{/if}

<dialog bind:this={notificationsModal} class="notification-modal modal {isHome ? 'backdrop:!bg-black/60 backdrop:!backdrop-blur-sm' : ''} modal-bottom sm:modal-middle">
  <div class="modal-box {variant === 'reader' ? 'not-prose' : ''} text-left normal-case tracking-normal font-normal {isHome ? 'text-white bg-[#0d0d0d]/95 border-[#fb8462]/15' : 'text-base-content bg-base-100 border-base-content/10'} border p-0 rounded-2xl shadow-2xl overflow-hidden max-h-[85dvh] flex flex-col" style={isHome ? homeThemeStyle : undefined}>
    <div class="relative shrink-0 border-b {isHome ? 'border-white/5' : 'border-base-content/10 bg-base-100/95 backdrop-blur'}">
      {#if !isHome}<div class="pointer-events-none absolute inset-0 bg-gradient-to-br from-primary/5 via-transparent to-secondary/5"></div>{/if}
      <div class="relative space-y-4 p-5 sm:p-6">
        {#if isHome}
          <div class="flex items-start justify-between gap-3">
            {@render userChip()}
            {@render headerControls()}
          </div>
        {:else if me}
          {@render userChip()}
        {/if}

        <div class="flex items-center gap-2 flex-wrap">
          <Icon icon="mdi:bell-outline" class="size-5 text-primary shrink-0" />
          {#if canToggle}
            <button
              type="button"
              onclick={() => switchMode("notifications")}
              class="text-lg font-bold transition-colors {mode === 'notifications' ? 'text-primary' : 'text-base-content/35 hover:text-base-content/60'} {hasUnread ? 'underline decoration-primary/40 underline-offset-4' : ''}"
            >
              Notifications
            </button>
            <span class="text-lg font-bold text-base-content/20">/</span>
            <button
              type="button"
              onclick={() => switchMode("announcements")}
              class="text-lg font-bold transition-colors {mode === 'announcements' ? 'text-primary' : 'text-base-content/35 hover:text-base-content/60'} {hasAnnouncementUnread ? 'underline decoration-primary/40 underline-offset-4' : ''}"
            >
              Announcements
            </button>
          {:else}
            <span class="text-lg font-bold text-primary">Notifications</span>
          {/if}
          {#if mode === "notifications" && notifications.length > 0}
            <span class="rounded-full bg-base-200/60 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums text-base-content/60">{notifications.length}</span>
          {/if}
          {#if mode === "notifications" && hasReadNotifications}
            <button type="button" onclick={clearAll} class="text-[11px] font-medium text-base-content/40 transition-colors hover:text-error">Clear all</button>
          {/if}

          {#if !isHome}
            {@render headerControls()}
          {/if}
        </div>

        {#if isHome}
          <p class="text-xs text-white/45 m-0">{mode === "notifications" ? "When someone replies to your comments, it shows up here." : "Recent site and release announcements."}</p>
        {/if}
      </div>
    </div>

    <div class="p-4 sm:p-6 overflow-y-auto">
      <div class="space-y-3" hidden={mode !== "notifications"}>
        {#if (!meReady || notificationsLoading) && notifications.length === 0}
          <div class="py-10 text-center">
            <span class="loading loading-spinner loading-sm text-primary"></span>
            <p class="mt-3 text-xs text-base-content/45">Loading notifications…</p>
          </div>
        {:else if notificationsError && notifications.length === 0}
          <div class="py-8 text-center">
            <p class="text-sm font-medium text-base-content/70">Couldn’t load notifications</p>
            <button type="button" onclick={loadNotifications} class="mt-2 text-xs font-semibold text-primary hover:text-primary/80">Try again</button>
          </div>
        {:else if notifications.length === 0}
          <div class="py-10 text-center">
            <div class="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-base-200/60 text-base-content/25">
              <Icon icon="lucide:bell-off" class="size-6" />
            </div>
            <p class="text-sm font-medium text-base-content/70">{me ? "No visible notifications" : "Sign in to see notifications"}</p>
            <p class="mt-1 text-xs text-base-content/40">{me ? "Replies to your comments will appear here." : "Replies to your comments will appear here after you sign in."}</p>
          </div>
        {:else}
          {#each notifications as n (n.id)}
            <a href={n.chapterHref} onclick={() => notificationsModal?.close()} class="group block w-full text-left p-3 rounded-xl border border-base-content/10 bg-base-200/40 hover:bg-base-200/60 hover:border-primary/20 transition-colors">
              <div class="flex gap-3">
                <Avatar src={n.avatarUrl} alt="" class="ring-1 ring-base-content/10 mt-0.5" size={2} />
                <div class="min-w-0 flex-1">
                  <div class="flex items-start justify-between gap-3">
                    <p class="text-sm text-base-content/90 leading-snug">
                      <span class="font-semibold text-base-content">{n.actor}</span>
                      <span class="text-base-content/65"> replied to your comment</span>
                    </p>
                    <span class="shrink-0 text-[10px] font-mono text-base-content/35">{n.createdAtLabel}</span>
                  </div>
                  <p class="mt-1 text-[11px] font-medium text-primary/80">
                    <span class="font-mono font-bold text-base-content/60">{n.bookLabel}</span>
                    <span class="mx-1 text-base-content/25">·</span>
                    <span>{n.chapterLabel}</span>
                  </p>
                  <p class="mt-1.5 text-xs text-base-content/55 line-clamp-2">"{n.excerpt}"</p>
                  <span class="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-primary/70 group-hover:text-primary transition-colors">
                    Open comment
                    <Icon icon="mdi:arrow-right" class="size-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </div>
            </a>
          {/each}
        {/if}
        {#if notificationsError && notifications.length > 0}
          <p class="text-center text-xs text-error/80">Couldn’t refresh notifications.</p>
        {/if}
      </div>

      <div class="space-y-3" hidden={mode !== "announcements"}>
        {#each announcements as a, i}
          <article class="group w-full text-left flex flex-col gap-1 p-3 rounded-xl border border-base-content/10 bg-base-200/40 hover:bg-base-200/60 transition-colors">
            <button type="button" onclick={() => toggleAnnouncement(i)} aria-expanded={expandedAnnouncement === i} class="w-full text-left flex flex-col gap-1">
              <span class="flex items-center justify-between gap-3 w-full">
                <span class="text-sm font-semibold leading-tight text-base-content">
                  {#if a.tags?.length}{a.tags.join(" • ")}&nbsp;&nbsp;&nbsp;{/if}[<time>{new Date(`${a.date}T00:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}</time>]
                </span>
              </span>
              <span class="block text-xs text-base-content/75">{@render discordText(a.short)}</span>
              {#if a.long && a.long !== a.short}
                <span class="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-primary mt-0.5">
                  <Icon icon="mdi:chevron-down" class="size-3.5 transition-transform duration-300 {expandedAnnouncement === i ? 'rotate-180' : ''}" />
                  {expandedAnnouncement === i ? 'Show less' : 'Read more'}
                </span>
              {/if}
            </button>
            {#if expandedAnnouncement === i}
              {#if a.long}
                <div class="text-xs text-base-content/75 border-t border-base-content/10 pt-2 mt-1">{@render discordText(a.long)}</div>
              {/if}
              {#if a.author || a.discordUrl}
                <div class="flex items-center justify-between gap-3 w-full border-t border-base-content/10 pt-2 mt-1">
                  {#if a.author}<span class="text-[10px] text-base-content/60">Posted by {a.author}</span>{:else}<span></span>{/if}
                  {#if a.discordUrl}
                    <a href={a.discordUrl} target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[10px] font-semibold text-primary hover:text-primary/80">
                      View on Discord
                      <Icon icon="mdi:open-in-new" class="size-3" />
                    </a>
                  {/if}
                </div>
              {/if}
              {#if a.embeds?.length}
                <div class="flex flex-col gap-2 w-full mt-1">
                  {#each a.embeds as embed}
                    <div class="overflow-hidden rounded-lg border border-base-content/10 bg-base-300/30">
                      {#if embed.image}<img src={embed.image} alt="" class="w-full max-h-72 object-cover" loading="lazy" />{/if}
                      <div class="flex gap-3 p-3">
                        <div class="min-w-0 flex-1">
                          {#if embed.title}
                            {#if embed.url}<a href={embed.url} target="_blank" rel="noopener noreferrer" class="text-xs font-semibold text-primary hover:underline">{embed.title}</a>
                            {:else}<p class="text-xs font-semibold text-base-content m-0">{embed.title}</p>{/if}
                          {/if}
                          {#if embed.description}<p class="text-[11px] text-base-content/75 whitespace-pre-wrap mt-1 line-clamp-4 m-0">{embed.description}</p>{/if}
                          {#if embed.url && !embed.title}
                            <a href={embed.url} target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[10px] font-semibold text-primary hover:text-primary/80 mt-1">Open link <Icon icon="mdi:open-in-new" class="size-3" /></a>
                          {/if}
                        </div>
                        {#if embed.thumbnail}<img src={embed.thumbnail} alt="" class="size-16 shrink-0 rounded-md object-cover bg-base-300/30" loading="lazy" />{/if}
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}
              {#if a.attachments?.length}
                <div class="flex flex-col gap-2 w-full mt-1">
                  {#each a.attachments as attachment}
                    {#if attachment.contentType?.startsWith("image/")}
                      <a href={attachment.url} target="_blank" rel="noopener noreferrer" class="block overflow-hidden rounded-lg border border-base-content/10">
                        <img src={attachment.url} alt={attachment.filename || "Announcement attachment"} class="w-full max-h-72 object-contain bg-base-300/30" loading="lazy" />
                      </a>
                    {:else}
                      <a href={attachment.url} target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[10px] text-primary hover:text-primary/80">
                        <Icon icon="mdi:paperclip" class="size-3" />{attachment.filename || "Attachment"}
                      </a>
                    {/if}
                  {/each}
                </div>
              {/if}
            {/if}
          </article>
        {:else}
          <p class="text-xs text-center text-base-content/60 py-4">No announcements right now.</p>
        {/each}
      </div>
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<dialog use:portal bind:this={subscribeModal} class="modal {isHome ? 'backdrop:!bg-black/60 backdrop:!backdrop-blur-sm' : ''} modal-bottom sm:modal-middle">
  <div class="modal-box not-prose {isHome ? 'text-white bg-[#0d0d0d]/95 border-[#fb8462]/15' : 'text-base-content bg-base-100 border-base-content/10'} border max-w-md p-0 rounded-2xl shadow-2xl overflow-hidden" style={isHome ? homeThemeStyle : undefined}>
    <div class="relative border-b {isHome ? 'border-white/5' : 'border-base-content/10 bg-base-100/95 backdrop-blur'}">
      {#if !isHome}<div class="pointer-events-none absolute inset-0 bg-gradient-to-br from-primary/5 via-transparent to-secondary/5"></div>{/if}
      <div class="relative p-5 flex items-center justify-between gap-3">
        <div>
          <span class="text-base font-bold text-primary flex items-center gap-2">
            <Icon icon="lucide:bell-plus" class="size-4" />
            Reply notification preferences
          </span>
          <p class="mt-1 text-xs text-base-content/45 m-0">Choose where to receive updates when someone replies to your comment.</p>
        </div>
        <form method="dialog">
          <button class="btn btn-ghost btn-xs btn-circle {isHome ? 'text-white/50 hover:text-white' : 'text-base-content/50 hover:text-primary'}" aria-label="Close">
            <Icon icon="mdi:close" class="size-4" />
          </button>
        </form>
      </div>
    </div>

    <div class="p-5 space-y-3">
      {#if !me}
        <p class="text-sm text-base-content/70">Sign in with Discord to receive reply DMs.</p>
        <a href={api.loginUrl(returnTo)} class="btn btn-sm border-primary/30 bg-primary/15 text-primary">
          <Icon icon="mdi:discord" class="size-4" /> Sign in with Discord
        </a>
      {:else if me.provider !== "discord"}
        <p class="text-sm text-base-content/70">Discord DMs are available for comments posted with a Discord account. You're currently signed in with {me.provider}.</p>
        <a href={api.loginUrl(returnTo)} class="btn btn-sm border-primary/30 bg-primary/15 text-primary">Sign in with Discord</a>
      {:else if prefsLoading}
        <p class="text-sm text-base-content/60" role="status">Loading preferences…</p>
      {:else}
        <button
          type="button"
          onclick={() => { discordDraft = !discordDraft; testResult = ""; }}
          disabled={prefsSaving || testSending || !deliveryPreferences || (!deliveryPreferences.discordDmAvailable && !discordDraft)}
          aria-pressed={discordDraft}
          aria-label="Discord DM"
          class="w-full text-left rounded-xl border p-4 transition-all disabled:cursor-not-allowed disabled:opacity-50 {discordDraft ? 'border-primary/40 bg-primary/10 ring-1 ring-primary/20' : 'border-base-content/10 bg-base-200/40 hover:bg-base-200/60'}"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="flex size-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Icon icon="mdi:discord" class="size-5" />
            </div>
            <span class="mt-1 inline-flex size-5 items-center justify-center rounded-full border {discordDraft ? 'border-primary bg-primary text-primary-content' : 'border-base-content/20 text-transparent'}">
              <Icon icon="mdi:check" class="size-3.5" />
            </span>
          </div>
          <p class="mt-3 text-sm font-semibold text-base-content">Discord DM</p>
          <p class="mt-1 text-xs leading-relaxed text-base-content/50">Receive a direct message with a reply preview and chapter link when someone replies to your comment.</p>
        </button>
        {#if deliveryPreferences && !deliveryPreferences.discordDmAvailable}
          <p class="text-xs text-base-content/60">Discord DMs are currently unavailable. You can still turn off a saved subscription.</p>
        {:else}
          <p class="text-xs leading-relaxed text-base-content/50">Saved to your Discord account across devices. You must share a server with the bot and allow direct messages from server members. In-site notifications stay available if Discord can't deliver a DM.</p>
        {/if}
        {#if isSubscribed && deliveryPreferences?.discordDmAvailable}
          <button type="button" onclick={sendTestDm} disabled={testSending || prefsSaving || discordDraft !== isSubscribed} class="btn btn-ghost btn-sm text-primary">
            {testSending ? "Sending…" : "Send test DM"}
          </button>
        {/if}
      {/if}
      {#if prefsError}
        <p class="text-xs text-error" role="alert">{prefsError}</p>
        {#if !deliveryPreferences && me}
          <button type="button" onclick={loadDeliveryPreferences} disabled={prefsLoading} class="btn btn-ghost btn-xs">Retry</button>
        {/if}
      {/if}
      {#if testResult}<p class="text-xs text-success" role="status">{testResult}</p>{/if}
    </div>

    <div class="p-5 pt-0 flex items-center justify-end gap-2">
      <form method="dialog">
        <button class="btn btn-ghost btn-sm text-base-content/60 hover:text-primary">Cancel</button>
      </form>
      <button type="button" onclick={savePrefs} disabled={!me || me.provider !== "discord" || prefsLoading || prefsSaving || testSending || !deliveryPreferences || discordDraft === isSubscribed} class="btn btn-sm border-primary/30 bg-primary/15 text-primary hover:bg-primary/25 hover:border-primary/40">
        {prefsSaving ? "Saving…" : "Save preferences"}
      </button>
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<style>
  /* Hide before the closed dialog falls into the transformed comments container. */
  .notification-modal:not([open]) {
    transition: none;
    visibility: hidden;
  }
</style>
