<script lang="ts">
  import { onMount, tick } from "svelte";
  import Icon from "@iconify/svelte";
  import { page } from "$app/state";
  import { escapeHtml, renderMarkdown } from "./markdown-lite";
  import Avatar from "./Avatar.svelte";
  import CommentComposer from "./CommentComposer.svelte";
  import * as api from "./comments-api";
  import type { Comment } from "./comments-api";
  import { ALLOWED_REACTIONS as EMOJIS } from "../../../functions/_lib/reactions";

  interface CommentNode extends Comment {
    children: CommentNode[];
  }

  let {
    chapter,
    count = $bindable(0),
    me = $bindable<api.Me | null>(null),
    meReady = $bindable(false),
    down = $bindable(false),
  }: { chapter: string; count?: number; me?: api.Me | null; meReady?: boolean; down?: boolean } = $props();

  const VISIBLE_REPLIES = 2;

  let comments = $state<Comment[]>([]);
  let chapterReactions = $state<api.Reaction[]>([]);
  let loadingCount = $state(true);
  let loadingComments = $state(false);
  let loaded = $state(false);
  let error = $state("");
  let replyTo = $state<number | null>(null);
  let editingId = $state<number | null>(null);
  let editDraft = $state("");
  let pickerFor = $state<number | null>(null);
  let chapterPicker = $state(false);
  let sort = $state<"new" | "old">("new");
  let authError = $state<string | null>(null);
  let highlightId = $state<number | null>(null);
  let collapsed = $state<Record<number, boolean>>({});
  let expandedMore = $state<Record<number, boolean>>({});
  let counts = $state<api.CommentCounts>({ total: 0, roots: 0, replies: 0 });
  let isMobile = $state(false);
  const indentCap = $derived(isMobile ? 3 : 4);

  const returnTo = $derived(page.url.pathname);

  function timeOf(iso: string): number {
    const normalized = iso.includes("T") ? iso : iso.replace(" ", "T") + "Z";
    const t = new Date(normalized).getTime();
    return Number.isNaN(t) ? 0 : t;
  }

  function byOldest(a: Comment, b: Comment): number {
    const diff = timeOf(a.createdAt) - timeOf(b.createdAt);
    return diff !== 0 ? diff : a.id - b.id;
  }

  function buildTree(list: Comment[]): CommentNode[] {
    const nodes = new Map<number, CommentNode>();
    for (const c of list) nodes.set(c.id, { ...c, children: [] });
    const roots: CommentNode[] = [];
    for (const c of [...list].sort(byOldest)) {
      const node = nodes.get(c.id)!;
      const parent = c.parentId != null ? nodes.get(c.parentId) : null;
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
    return roots;
  }

  const commentTree = $derived(buildTree(comments));
  const topLevel = $derived(
    [...commentTree].sort((a, b) => (sort === "old" ? byOldest(a, b) : byOldest(b, a))),
  );

  function visibleChildren(node: CommentNode): CommentNode[] {
    return expandedMore[node.id] ? node.children : node.children.slice(0, VISIBLE_REPLIES);
  }

  function isCollapsed(node: CommentNode): boolean {
    return collapsed[node.id] ?? node.children.length > VISIBLE_REPLIES;
  }

  function renderCommentBody(node: CommentNode, parent: CommentNode | null): string {
    const html = renderMarkdown(node.body);
    if (!parent || parent.author.id === node.author.id) return html;
    const mention = `<span class="cmt-mention">@${escapeHtml(parent.author.displayName)}</span> `;
    return html.startsWith("<p>") ? `<p>${mention}${html.slice(3)}` : `${mention}${html}`;
  }

  function relTime(iso: string): string {
    const then = timeOf(iso);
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

  function recalcCounts() {
    let rootCount = 0;
    let replyCount = 0;
    for (const c of comments) {
      if (c.parentId == null) rootCount++;
      else replyCount++;
    }
    counts = { total: comments.length, roots: rootCount, replies: replyCount };
    count = comments.length;
  }

  function reset() {
    comments = [];
    chapterReactions = [];
    collapsed = {};
    expandedMore = {};
    loadingComments = false;
    loaded = false;
    me = null;
    meReady = false;
    replyTo = null;
    editingId = null;
    pickerFor = null;
    chapterPicker = false;
    error = "";
    down = false;
    highlightId = null;
  }

  async function initChapter() {
    reset();
    loadingCount = true;
    try {
      const [meRes, countRes, reactRes] = await Promise.all([
        api.getMe(),
        api.getCommentCount(chapter),
        api.getChapterReactions(chapter).catch(() => ({ reactions: [] as api.Reaction[] })),
      ]);
      me = meRes.user;
      counts = countRes;
      count = countRes.total;
      chapterReactions = reactRes.reactions;
    } catch (e) {
      error = e instanceof Error ? e.message : "Failed to load comments";
      down = api.isCommentsDownError(e);
    } finally {
      loadingCount = false;
      meReady = true;
    }
  }

  async function refreshComments() {
    const res = await api.getComments(chapter);
    comments = res.comments;
    recalcCounts();
    down = false;
  }

  async function showComments() {
    if (loaded || loadingComments) return;
    loadingComments = true;
    error = "";
    try {
      await refreshComments();
      loaded = true;
    } catch (e) {
      error = e instanceof Error ? e.message : "Failed to load comments";
      down = api.isCommentsDownError(e);
    } finally {
      loadingComments = false;
    }
  }

  $effect(() => {
    chapter;
    initChapter();
  });

  onMount(() => {
    authError = new URLSearchParams(window.location.search).get("auth_error");
    const mq = window.matchMedia("(max-width: 639px)");
    const updateMobile = () => (isMobile = mq.matches);
    updateMobile();
    mq.addEventListener("change", updateMobile);
    const id = setInterval(async () => {
      if (document.hidden || editingId !== null || !loaded) return;
      try {
        const res = await api.getCommentCount(chapter);
        if (res.total !== counts.total) {
          counts = res;
          count = res.total;
          try {
            await refreshComments();
          } catch (e) {
            if (api.isCommentsDownError(e)) down = true;
          }
        }
      } catch (e) {
        if (api.isCommentsDownError(e)) down = true;
      }
    }, 60000);
    return () => {
      clearInterval(id);
      mq.removeEventListener("change", updateMobile);
    };
  });

  function removeLocalSubtree(id: number) {
    const ids = new Set<number>();
    const stack = [id];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (ids.has(cur)) continue;
      ids.add(cur);
      for (const c of comments) if (c.parentId === cur) stack.push(c.id);
    }
    comments = comments.filter((c) => !ids.has(c.id));
    recalcCounts();
  }

  async function postNew(body: string) {
    try {
      const { comment } = await api.postComment(chapter, body, null);
      if (loaded) {
        comments = [...comments, comment];
      } else {
        try {
          const res = await api.getComments(chapter);
          comments = res.comments;
        } catch {
          comments = [comment];
        }
        loaded = true;
      }
      recalcCounts();
      window.dispatchEvent(new Event("gsgw-notifications-refresh"));
    } catch (e) {
      if (api.isCommentsDownError(e)) down = true;
      throw e;
    }
  }

  async function postReply(parentId: number, body: string) {
    try {
      const { comment } = await api.postComment(chapter, body, parentId);
      comments = [...comments, comment];
      collapsed = { ...collapsed, [parentId]: false };
      expandedMore = { ...expandedMore, [parentId]: true };
      replyTo = null;
      recalcCounts();
      const id = comment?.id;
      if (id) {
        await tick();
        document
          .querySelector(`[data-cmt-id="${id}"]`)
          ?.scrollIntoView({ block: "center", behavior: "smooth" });
        highlightId = id;
        setTimeout(() => {
          if (highlightId === id) highlightId = null;
        }, 1800);
      }
      window.dispatchEvent(new Event("gsgw-notifications-refresh"));
    } catch (e) {
      if (api.isCommentsDownError(e)) down = true;
      throw e;
    }
  }

  async function reactChapter(emoji: string) {
    if (!me) {
      error = "Sign in to react.";
      return;
    }
    try {
      const { reactions } = await api.toggleChapterReaction(chapter, emoji);
      chapterReactions = reactions;
      chapterPicker = false;
    } catch (e) {
      error = e instanceof Error ? e.message : "Failed to react";
      if (api.isCommentsDownError(e)) down = true;
    }
  }

  async function react(id: number, emoji: string) {
    if (!me) {
      error = "Sign in to react.";
      return;
    }
    try {
      const { reactions } = await api.toggleReaction(id, emoji);
      comments = comments.map((c) => (c.id === id ? { ...c, reactions } : c));
      pickerFor = null;
    } catch (e) {
      error = e instanceof Error ? e.message : "Failed to react";
      if (api.isCommentsDownError(e)) down = true;
    }
  }

  function startEdit(comment: Comment) {
    editingId = comment.id;
    editDraft = comment.body;
  }

  async function saveEdit() {
    if (editingId === null) return;
    const body = editDraft.trim();
    if (!body) return;
    const id = editingId;
    try {
      await api.editComment(id, body);
      comments = comments.map((c) => (c.id === id ? { ...c, body, edited: true } : c));
      editingId = null;
    } catch (e) {
      error = e instanceof Error ? e.message : "Failed to edit";
      if (api.isCommentsDownError(e)) down = true;
    }
  }

  async function removeComment(id: number) {
    if (!confirm("Delete this comment?")) return;
    try {
      await api.deleteComment(id);
      try {
        await refreshComments();
      } catch {
        removeLocalSubtree(id);
      }
    } catch (e) {
      error = e instanceof Error ? e.message : "Failed to delete";
      if (api.isCommentsDownError(e)) down = true;
    }
  }
</script>

{#snippet reactionPills(reactions: api.Reaction[], onToggle: (emoji: string) => void)}
  {#each reactions.filter((r) => r.count > 0) as reaction (reaction.emoji)}
    <button
      type="button"
      class="inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors {reaction.mine
        ? 'border-primary/50 bg-primary/10 text-primary'
        : 'border-base-content/10 bg-base-200/60 text-base-content/70 hover:border-primary/30 hover:bg-base-200'}"
      title={(reaction.users ?? []).join(", ")}
      onclick={() => onToggle(reaction.emoji)}
    >
      <span class="text-sm leading-none">{reaction.emoji}</span>
      <span class="tabular-nums">{reaction.count}</span>
    </button>
  {/each}
{/snippet}

{#snippet commentNode(node: CommentNode, depth: number, parent: CommentNode | null)}
  {@const isRoot = depth === 0}
  {@const hasChildren = node.children.length > 0}
  {@const hiddenCount = Math.max(0, node.children.length - VISIBLE_REPLIES)}
  <li data-depth={depth} class="relative">
    <article
      data-cmt-id={node.id}
      class="group rounded-2xl border border-base-content/10 bg-base-100 shadow-sm transition-colors hover:border-base-content/20 {isRoot
        ? 'p-3.5 sm:p-4'
        : 'p-3 sm:p-3.5'} {highlightId === node.id ? 'cmt-flash' : ''}"
    >
      <div class="flex items-start gap-2.5 sm:gap-3">
        <Avatar src={node.author.avatarUrl} alt="" class="mt-0.5 ring-1 ring-base-content/10" size={2} />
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
          </div>
        </div>
      </div>

      {#if editingId === node.id}
        <div class="mt-2">
          <textarea
            bind:value={editDraft}
            rows="2"
            maxlength="4000"
            class="block w-full resize-none rounded-xl border border-base-content/15 bg-base-200/50 px-3 py-2 text-sm leading-relaxed text-base-content outline-none focus:border-primary/50"
          ></textarea>
          <div class="mt-1.5 flex gap-1.5">
            <button
              type="button"
              class="rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-primary-content transition-colors hover:bg-primary/90"
              onclick={saveEdit}
            >
              Save
            </button>
            <button
              type="button"
              class="rounded-lg px-3 py-1 text-xs font-medium text-base-content/60 transition-colors hover:bg-base-content/5"
              onclick={() => (editingId = null)}
            >
              Cancel
            </button>
          </div>
        </div>
      {:else}
        <div
          class="md mt-2 break-words text-sm leading-6 text-base-content/90 {isRoot
            ? 'sm:text-[15px] sm:leading-7'
            : ''}"
        >
          {@html renderCommentBody(node, parent)}
        </div>
      {/if}

      <div class="mt-2.5 flex flex-wrap items-center gap-1">
        {@render reactionPills(node.reactions, (emoji) => react(node.id, emoji))}

        <button
          type="button"
          class="inline-flex size-8 items-center justify-center rounded-full text-base-content/45 transition-colors hover:bg-base-content/5 hover:text-primary {pickerFor ===
          node.id
            ? 'bg-primary/10 text-primary'
            : ''}"
          title="Add reaction"
          aria-label="Add reaction"
          onclick={() => (pickerFor = pickerFor === node.id ? null : node.id)}
        >
          <Icon icon="lucide:smile-plus" class="size-4" />
        </button>

        {#if me}
          <button
            type="button"
            class="inline-flex min-h-8 items-center rounded-full px-2.5 py-1.5 text-xs font-semibold text-base-content/50 transition-colors hover:bg-base-content/5 hover:text-base-content/85 {replyTo ===
            node.id
              ? 'text-primary'
              : ''}"
            onclick={() => (replyTo = replyTo === node.id ? null : node.id)}
          >
            Reply
          </button>
        {/if}

        {#if me && me.id === node.author.id}
          <button
            type="button"
            class="inline-flex size-8 items-center justify-center rounded-full text-base-content/40 transition-colors hover:bg-base-content/5 hover:text-primary"
            title="Edit comment"
            aria-label="Edit comment"
            onclick={() => startEdit(node)}
          >
            <Icon icon="lucide:pencil" class="size-4" />
          </button>
        {/if}

        {#if me && (me.isAdmin || me.id === node.author.id)}
          <button
            type="button"
            class="inline-flex size-8 items-center justify-center rounded-full text-base-content/40 transition-colors hover:bg-error/10 hover:text-error"
            title="Delete comment"
            aria-label="Delete comment"
            onclick={() => removeComment(node.id)}
          >
            <Icon icon="lucide:trash-2" class="size-4" />
          </button>
        {/if}
      </div>

      {#if pickerFor === node.id}
        <div class="mt-2 flex flex-wrap gap-0.5 rounded-xl border border-base-content/10 bg-base-200/50 p-1">
          {#each EMOJIS as emoji (emoji)}
            <button
              type="button"
              class="rounded-lg px-2.5 py-2 text-base leading-none transition-colors hover:bg-base-200"
              onclick={() => react(node.id, emoji)}
            >
              {emoji}
            </button>
          {/each}
        </div>
      {/if}

      {#if replyTo === node.id && me}
        <div class="mt-2.5">
          <CommentComposer
            autofocus
            placeholder={`Reply to ${node.author.displayName}…`}
            submitLabel="Reply"
            onSubmit={async (body) => postReply(node.id, body)}
            onCancel={() => (replyTo = null)}
          />
        </div>
      {/if}

      {#if hasChildren}
        <button
          type="button"
          class="-ml-2 mt-1.5 inline-flex min-h-8 items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold transition-colors {isCollapsed(
            node,
          )
            ? 'text-primary/85 hover:bg-primary/10 hover:text-primary'
            : 'text-base-content/40 hover:bg-base-content/5 hover:text-base-content/70'}"
          aria-expanded={!isCollapsed(node)}
          onclick={() => (collapsed[node.id] = !isCollapsed(node))}
        >
          <Icon
            icon={isCollapsed(node) ? "lucide:chevron-down" : "lucide:chevron-up"}
            class="size-4"
          />
          {#if isCollapsed(node)}
            {node.children.length} {node.children.length === 1 ? "reply" : "replies"}
          {:else}
            Hide {node.children.length} {node.children.length === 1 ? "reply" : "replies"}
          {/if}
        </button>
      {/if}
    </article>

    {#if hasChildren && !isCollapsed(node)}
      <div class={depth < indentCap ? 'relative ml-2.5 pt-2 sm:ml-3' : 'pt-2'}>
        {#if depth < indentCap}
          <button
            type="button"
            class="thread-rail"
            aria-label="Collapse thread"
            onclick={() => (collapsed[node.id] = true)}
          ></button>
        {/if}
        <ul class="comment-list list-none space-y-4 {depth < indentCap ? 'pl-2 sm:pl-2.5' : ''}">
          {#each visibleChildren(node) as child (child.id)}
            {@render commentNode(child, depth + 1, node)}
          {/each}
        </ul>
        {#if hiddenCount > 0 && !expandedMore[node.id]}
          <div class={depth < indentCap ? 'pl-2 sm:pl-2.5' : ''}>
            <button
              type="button"
              class="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-base-content/10 bg-base-100 px-4 py-3 text-xs font-semibold text-primary/85 shadow-sm transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-primary"
              onclick={() => (expandedMore[node.id] = true)}
            >
              <Icon icon="lucide:chevron-down" class="size-4" />
              Show {hiddenCount} more {hiddenCount === 1 ? "reply" : "replies"}
            </button>
          </div>
        {/if}
      </div>
    {/if}
  </li>
{/snippet}

{#if authError}
  <div class="mb-4 flex items-start gap-2.5 rounded-xl border border-error/25 bg-error/10 px-4 py-3 text-sm text-error">
    <Icon icon="lucide:alert-circle" class="mt-0.5 size-4 shrink-0" />
    <span>{authError === "state" ? "Sign-in session expired. Please try again." : "Sign-in failed. Please try again."}</span>
  </div>
{/if}

{#if error}
  <div class="mb-4 flex items-start gap-2.5 rounded-xl border border-error/25 bg-error/10 px-4 py-2.5 text-sm text-error">
    <Icon icon="lucide:alert-circle" class="mt-0.5 size-4 shrink-0" />
    <span>{error}</span>
  </div>
{/if}

{#if chapterReactions.some((r) => r.count > 0) || me}
  <div class="mb-5">
    <div class="flex flex-wrap items-center justify-center gap-1.5">
      {@render reactionPills(chapterReactions, reactChapter)}
      {#if me}
        <button
          type="button"
          class="inline-flex items-center rounded-full border p-2 transition-colors {chapterPicker
            ? 'border-primary/40 text-primary'
            : 'border-base-content/10 bg-base-200/50 text-base-content/45 hover:border-primary/30 hover:text-primary'}"
          onclick={() => (chapterPicker = !chapterPicker)}
          aria-label="React to this chapter"
        >
          <Icon icon="lucide:smile-plus" class="size-4" />
        </button>
      {/if}
      {#if chapterReactions.length === 0}
        <span class="px-1 text-xs text-base-content/40">React to this chapter</span>
      {/if}
    </div>
    {#if chapterPicker}
      <div class="mx-auto mt-2 flex w-fit flex-wrap justify-center gap-0.5 rounded-xl border border-base-content/10 bg-base-200/40 p-1.5">
        {#each EMOJIS as emoji (emoji)}
          <button
            type="button"
            class="rounded-lg px-2 py-1.5 text-base leading-none transition-colors hover:bg-base-200"
            onclick={() => reactChapter(emoji)}
          >
            {emoji}
          </button>
        {/each}
      </div>
    {/if}
  </div>
{/if}

{#if me}
  <div class="mb-5 flex gap-2.5 sm:gap-3">
    <Avatar src={me.avatarUrl} alt="" class="hidden ring-2 ring-base-content/10 sm:block" loading="eager" />
    <div class="min-w-0 flex-1">
      <CommentComposer placeholder="Write a comment…" submitLabel="Comment" onSubmit={postNew} />
    </div>
  </div>
{/if}

{#if loaded}
  <div class="mb-4 flex items-center justify-end gap-3">
    <div class="inline-flex rounded-lg border border-base-content/10 bg-base-200/50 p-0.5 text-xs" role="group" aria-label="Sort comments">
      <button
        type="button"
        class="rounded-md px-2.5 py-1 font-medium transition-colors {sort === 'new'
          ? 'bg-base-100 text-base-content shadow-sm'
          : 'text-base-content/50 hover:text-base-content'}"
        aria-pressed={sort === "new"}
        onclick={() => (sort = "new")}
      >
        Newest
      </button>
      <button
        type="button"
        class="rounded-md px-2.5 py-1 font-medium transition-colors {sort === 'old'
          ? 'bg-base-100 text-base-content shadow-sm'
          : 'text-base-content/50 hover:text-base-content'}"
        aria-pressed={sort === "old"}
        onclick={() => (sort = "old")}
      >
        Oldest
      </button>
    </div>
  </div>
{/if}

{#if !loaded}
  {#if loadingCount}
    <div class="py-8 text-center text-sm text-base-content/40">Loading comments…</div>
  {:else if down}
    <!-- The "comments down message" is shown in the banner so no need to load the message box again. -->
  {:else if counts.total === 0}
    <div class="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-base-content/15 py-10 text-center">
      <Icon icon="lucide:message-square-dashed" class="size-6 text-base-content/25" />
      <p class="text-sm text-base-content/45">No comments yet. Be the first!</p>
    </div>
  {:else}
    <div class="flex flex-col items-center gap-1.5 rounded-2xl border border-dashed border-base-content/15 py-8 text-center">
      <button
        type="button"
        class="inline-flex items-center gap-2 rounded-xl border border-base-content/10 bg-base-100 px-4 py-2.5 text-sm font-semibold text-base-content transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-60"
        onclick={showComments}
        disabled={loadingComments}
      >
        {#if loadingComments}
          <Icon icon="svg-spinners:180-ring" class="size-4" />
        {:else}
          <Icon icon="lucide:message-square" class="size-4" />
        {/if}
        Show {counts.total} {counts.total === 1 ? "comment" : "comments"}
      </button>
      {#if counts.replies > 0}
        <p class="text-xs text-base-content/45">
          includes {counts.replies} {counts.replies === 1 ? "reply" : "replies"}
        </p>
      {/if}
    </div>
  {/if}
{:else if topLevel.length === 0}
  <div class="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-base-content/15 py-10 text-center">
    <Icon icon="lucide:message-square-dashed" class="size-6 text-base-content/25" />
    <p class="text-sm text-base-content/45">No comments yet. Be the first!</p>
  </div>
{:else}
  <ul class="comment-list list-none space-y-7">
    {#each topLevel as root (root.id)}
      {@render commentNode(root, 0, null)}
    {/each}
  </ul>
{/if}

<style>
  ul.comment-list,
  ul.comment-list ul {
    list-style: none;
  }
  .thread-rail {
    position: absolute;
    left: 0;
    top: -1px;
    bottom: 0;
    width: 8px;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
  }
  @media (min-width: 640px) {
    .thread-rail {
      width: 10px;
    }
  }
  .thread-rail::before {
    content: "";
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 2px;
    border-radius: 999px;
    background: color-mix(in oklab, var(--color-base-content) 15%, transparent);
    transition:
      background-color 0.15s ease,
      box-shadow 0.15s ease;
  }
  .thread-rail:hover::before,
  .thread-rail:focus-visible::before {
    background: color-mix(in oklab, var(--color-primary) 60%, transparent);
    box-shadow: 0 0 8px color-mix(in oklab, var(--color-primary) 35%, transparent);
    outline: none;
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
