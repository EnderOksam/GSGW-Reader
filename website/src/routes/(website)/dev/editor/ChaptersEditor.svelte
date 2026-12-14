<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import { marked } from "marked";
  import Icon from "@iconify/svelte";
  import { slide } from "svelte/transition";
  import { tick } from "svelte";
  import { punctuationDisplay } from "./lib/smart-punctuation";
  import { preprocessMarkdown } from "./lib/editor-markdown";
  import { REPO, BRANCH, BOOKS, tlDir, fetchChapterList, fetchChapterFile, fetchChapterPreview, extractMeta } from "./lib/github-api";
  import { loadCache as loadChapterCache, saveCache as saveChapterCache, saveChapterEdit } from "./lib/chapter-cache";
  import { hydrateTwitterEmbeds } from "$lib/reader/twitter-embeds";
  import { randomizeAnimationDelays, observeAnimationVisibility } from "$lib/reader/randomize-animations";
  import { initFootnoteTooltips } from "$lib/reader/footnote-tooltips";
  import { initScareScroll } from "$lib/reader/scare-scroll";
  import { loadCustomTranslations, saveCustomTranslations, loadCustomChapterList, loadCustomChapterContent, saveCustomChapter, deleteCustomChapter, renameCustomTranslation, deleteCustomTranslation } from "./lib/custom-translations";
  import { importZip, createZip, downloadBlob } from "./lib/zip-tools";
  import { windowsItems } from "$lib/reader/windows-catalog";

  let {
    showMobileMenu = $bindable(false),
    currentBook = $bindable("gsgw"),
    selected = $bindable<string | null>(null),
    translation = $bindable("fantl"),
    dirty = $bindable<Set<string>>(new Set()),
    input = $bindable(""),
    isSourceTranslation = $bindable(true),
    initialChapter = null as string | null,
  } = $props();

  let customTranslations = $state<string[]>([]);
  let chapters = $state<string[]>([]);
  let filtered = $state<string[]>([]);
  let titles = $state<Map<string, string>>(new Map());
  let indices = $state<Map<string, string>>(new Map());
  let search = $state("");
  let loading = $state(true);
  let refreshing = $state(false);
  let error = $state("");
  let cache = $state<Map<string, string>>(new Map());
  let originalContent = $state<Map<string, string>>(new Map());
  let leftTab = $state<'chapters' | 'formatting'>('chapters');
  let rightTab = $state<'editor' | 'reader'>('editor');
  let formatSections = $state<Record<string, boolean>>({ 'Colors & Markdown': true, 'Fonts': true, 'Changing Text': true, 'windows': true });
  let expandedSyntax = $state<Record<string, boolean>>({});
  let windowViewMode = $state<Record<string, 'code' | 'preview'>>({});

  let activeTextarea: HTMLTextAreaElement | null = null;

  const AUTOSAVE_INTERVAL_MS = 5_000;
  let autosaveTimer: ReturnType<typeof setInterval> | null = null;
  let chapterLoading = false;
  let lastAutosavedFile = "";
  let lastAutosavedInput = "";
  let chapterListRequestId = 0;
  let refreshRequestId = 0;

  let readerPreviewOpen = $state(false);
  const PREVIEW_PRIORITY_THEMES = ["sunset", "light", "retro", "night", "business", "cupcake", "black"];
  const PREVIEW_ALL_THEMES = [
    "sunset", "light", "dark", "cupcake", "bumblebee", "emerald", "corporate",
    "synthwave", "retro", "cyberpunk", "valentine", "halloween", "garden",
    "forest", "aqua", "lofi", "pastel", "fantasy", "wireframe", "black",
    "luxury", "dracula", "cmyk", "autumn", "business", "acid", "lemonade",
    "night", "coffee", "winter", "dim", "nord",
  ];
  const PREVIEW_BOOK_FONTS = ["Alegreya", "Bookerly", "Libron", "Roboto", "monospace", "Merriweather"];
  const PREVIEW_SYSTEM_FONTS = [
    "EB Garamond", "Crimson Pro", "Georgia", "Verdana", "Arial", "sans-serif",
    "Times New Roman", "serif", "Helvetica", "Tahoma", "system-ui",
    "Trebuchet MS", "Courier New",
  ];
  const PREVIEW_ALIGNS = ["left", "center", "right", "justify"];
  let previewTheme = $state("sunset");
  let previewFont = $state("Alegreya");
  let previewFontSize = $state(18);
  let previewWeight = $state(450);
  let previewLineHeight = $state(1.8);
  let previewAlign = $state("left");

  function loadReaderPreviewDefaults() {
    try {
      const saved = JSON.parse(localStorage.getItem("readerSettings") || "{}");
      if (saved.theme && PREVIEW_ALL_THEMES.includes(saved.theme)) previewTheme = saved.theme;
      if (typeof saved.font === "string") previewFont = saved.font;
      if (Number.isFinite(Number(saved.fontSize))) previewFontSize = Number(saved.fontSize);
      if (Number.isFinite(Number(saved.fontWeight))) previewWeight = Number(saved.fontWeight);
      if (Number.isFinite(Number(saved.lineHeight))) previewLineHeight = Number(saved.lineHeight);
      if (PREVIEW_ALIGNS.includes(saved.textAlign)) previewAlign = saved.textAlign;
    } catch {}
  }

  async function insertFormatting(syntax: string) {
    if (!activeTextarea) return;
    const el = activeTextarea;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const current = input;
    const selected = current.slice(start, end);
    const hasPlaceholder = syntax.includes("text");
    const replacement = hasPlaceholder ? syntax.replace("text", selected || "text") : syntax;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const mdTop = mdScroll?.scrollTop ?? 0;
    const readerTop = readerScroll?.scrollTop ?? 0;
    input = before + replacement + after;
    await tick();
    el.focus();
    el.setSelectionRange(start + replacement.length, start + replacement.length);
    if (mdScroll) mdScroll.scrollTop = mdTop;
    if (readerScroll) readerScroll.scrollTop = readerTop;
  }
  async function insertWindow(item: any) {
    if (!activeTextarea) return;
    const el = activeTextarea;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const current = input;
    const selected = current.slice(start, end);
    let replacement: string;
    if (item.inline) {
      replacement = item.syntax.replace("text", selected || "text");
    } else {
      const code = item.code.replace(/\\n/g, "\n");
      const lines = code.split("\n");
      if (lines.length === 1) {
        replacement = code;
      } else {
        const inner = selected || lines.slice(1, -1).join("\n") || "window text";
        replacement = lines[0] + "\n" + inner + "\n" + lines[lines.length - 1];
      }
    }
    const before = current.slice(0, start);
    const after = current.slice(end);
    const mdTop = mdScroll?.scrollTop ?? 0;
    const readerTop = readerScroll?.scrollTop ?? 0;
    input = before + replacement + after;
    await tick();
    el.focus();
    el.setSelectionRange(start + replacement.length, start + replacement.length);
    if (mdScroll) mdScroll.scrollTop = mdTop;
    if (readerScroll) readerScroll.scrollTop = readerTop;
  }
  type WrapNode = { before: string; after: string };

  const WRAP_NODES_KEY = "gsgw-wrap-nodes";

  function loadWrapNodes(): { parent: WrapNode; children: WrapNode[] } {
    const empty = { parent: { before: "", after: "" }, children: [] as WrapNode[] };
    if (typeof localStorage === "undefined") return empty;
    try {
      const saved = localStorage.getItem(WRAP_NODES_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed.parent === "object" && parsed.parent !== null) {
          return {
            parent: {
              before: String(parsed.parent.before ?? ""),
              after: String(parsed.parent.after ?? ""),
            },
            children: Array.isArray(parsed.children)
              ? parsed.children.map((c: any) => ({ before: String(c?.before ?? ""), after: String(c?.after ?? "") }))
              : [],
          };
        }
      }
    } catch {}
    const parent = {
      before: localStorage.getItem("gsgw-wrap-before") ?? "",
      after: localStorage.getItem("gsgw-wrap-after") ?? "",
    };
    localStorage.removeItem("gsgw-wrap-before");
    localStorage.removeItem("gsgw-wrap-after");
    return { parent, children: [] };
  }

  const initialWrap = loadWrapNodes();
  let wrapParent = $state<WrapNode>(initialWrap.parent);
  let wrapChildren = $state<WrapNode[]>(initialWrap.children);

  $effect(() => {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(WRAP_NODES_KEY, JSON.stringify({ parent: wrapParent, children: wrapChildren }));
  });

  function addWrapChild() {
    wrapChildren = [...wrapChildren, { before: "", after: "" }];
  }

  function removeWrapChild(index: number) {
    wrapChildren = wrapChildren.filter((_, i) => i !== index);
  }

  async function insertWrap(node: WrapNode) {
    if (!activeTextarea) return;
    const el = activeTextarea;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const current = input;
    const selected = current.slice(start, end);
    const inner = selected || "text";
    const before = current.slice(0, start);
    const after = current.slice(end);
    const mdTop = mdScroll?.scrollTop ?? 0;
    const readerTop = readerScroll?.scrollTop ?? 0;
    input = before + node.before + inner + node.after + after;
    await tick();
    el.focus();
    el.setSelectionRange(start + node.before.length, start + node.before.length + inner.length);
    if (mdScroll) mdScroll.scrollTop = mdTop;
    if (readerScroll) readerScroll.scrollTop = readerTop;
  }
  let newTranslationName = $state("");
  let showManageTL = $state(false);
  let renameTL: string | null = $state(null);
  let renameTLValue = $state("");
  let mdScroll: HTMLElement | null = $state(null);
  let readerScroll: HTMLElement | null = $state(null);
  let scrollPositions = new Map<string, { md: number; reader: number }>();

  function isSourceTranslationFor(book: string, tl: string): boolean {
    return (BOOKS.find(b => b.slug === book)?.translations ?? []).includes(tl);
  }

  $effect(() => {
    isSourceTranslation = isSourceTranslationFor(currentBook, translation);
  });

  let body = $derived(preprocessMarkdown(input.replace(/^---[\s\S]*?---\n*/, ""), currentBook));
  let previewHtml = $derived.by(() => {
    if (!body) return "";
    try {
      const renderer = new marked.Renderer();
      renderer.image = ({ href, title, text }) => {
        const src = href.startsWith("http") || href.startsWith("/")
          ? href
          : `https://raw.githubusercontent.com/${REPO}/${BRANCH}/images/${currentBook === "debut" ? "dod" : "gsgw"}/illustrations/${href}`;
        const size = title && /^\d+(\.\d+)?(px|%)$/.test(title) ? title : "";
        const style = size ? ` style="width:${size}"` : "";
        const titleAttr = title && !size ? ` title="${title}"` : "";
        return `<img src="${src}" alt="${text}"${style}${titleAttr}>`;
      };
      return marked.parse(body, { renderer });
    } catch {
      return body;
    }
  });

  $effect(() => {
    if (!isSourceTranslation && selected && input) {
      const { title, index } = extractMeta(input);
      if (titles.get(selected) !== title || indices.get(selected) !== index) {
        const nt = new Map(titles);
        const ni = new Map(indices);
        if (title) nt.set(selected, title); else nt.delete(selected);
        if (index) ni.set(selected, index); else ni.delete(selected);
        titles = nt;
        indices = ni;
      }
    }
  });

  async function loadChapterList() {
    const requestId = ++chapterListRequestId;
    const book = currentBook;
    const tl = translation;
    const source = isSourceTranslationFor(book, tl);
    isSourceTranslation = source;
    loading = true;
    error = "";
    try {
      if (source) {
        const files = await fetchChapterList(book, tl);
        if (requestId !== chapterListRequestId) return;
        chapters = files;
        filtered = files;
        const tmap = new Map<string, string>();
        const imap = new Map<string, string>();
        await Promise.allSettled(files.map(async (f) => {
          const meta = await fetchChapterPreview(book, tl, f);
          if (meta.title) tmap.set(f, meta.title);
          if (meta.index) imap.set(f, meta.index);
        }));
        if (requestId !== chapterListRequestId) return;
        titles = tmap;
        indices = imap;
      } else {
        const files = loadCustomChapterList(tl);
        if (requestId !== chapterListRequestId) return;
        chapters = files;
        filtered = files;
        const tmap = new Map<string, string>();
        const imap = new Map<string, string>();
        for (const f of files) {
          const content = loadCustomChapterContent(tl, f);
          if (!content) continue;
          const meta = extractMeta(content);
          if (meta.title) tmap.set(f, meta.title);
          if (meta.index) imap.set(f, meta.index);
        }
        titles = tmap;
        indices = imap;
      }
    } catch (e: any) {
      if (requestId !== chapterListRequestId) return;
      error = e.message;
      chapters = [];
      filtered = [];
    } finally {
      if (requestId === chapterListRequestId) loading = false;
    }
  }

  function loadSandbox() {
    saveCurrent();
    selected = "sandbox";
    input = "";
  }

  async function loadChapter(file: string) {
    saveCurrent();
    selected = file;
    chapterLoading = true;
    const book = currentBook;
    const tl = translation;
    try {
      if (!isSourceTranslationFor(book, tl)) {
        const content = loadCustomChapterContent(tl, file);
        if (content !== null) {
          originalContent.set(file, content);
          input = content;
          requestAnimationFrame(() => restoreScrollPositions(file));
          return;
        }
        input = `// error: chapter "${file}" not found`;
        return;
      }
      const cached = cache.get(file);
      if (cached !== undefined) {
        input = cached;
        requestAnimationFrame(() => restoreScrollPositions(file));
        return;
      }
      try {
        const text = await fetchChapterFile(book, tl, file);
        originalContent.set(file, text);
        input = text;
        requestAnimationFrame(() => restoreScrollPositions(file));
      } catch (e: any) {
        input = `// error loading ${file}: ${e.message}`;
      }
    } finally {
      chapterLoading = false;
    }
  }

  let prevBook = currentBook;

  $effect(() => {
    if (currentBook !== prevBook) {
      saveCurrent();
      prevBook = currentBook;
      const tls = BOOKS.find(b => b.slug === currentBook)?.translations ?? [];
      if (!tls.includes(translation)) {
        translation = tls[0] ?? "fantl";
      }
      isSourceTranslation = isSourceTranslationFor(currentBook, translation);
      void refreshChapters();
    }
  });

  function handleTranslationChange() {
    saveCurrent();
    if (!isSourceTranslationFor(currentBook, translation) && !customTranslations.includes(translation)) {
      customTranslations = [...customTranslations, translation];
      saveCustomTranslations(customTranslations);
    }
    refreshChapters();
  }

  function confirmNewTranslation() {
    const name = newTranslationName.trim();
    if (!name) return;
    showManageTL = false;
    translation = name;
    if (!customTranslations.includes(translation)) {
      customTranslations = [...customTranslations, translation];
      saveCustomTranslations(customTranslations);
    }
    loadChapterList();
  }

  function startRename(tl: string) {
    renameTL = tl;
    renameTLValue = tl;
  }

  function confirmRename() {
    const old = renameTL;
    const newName = renameTLValue.trim();
    if (!old || !newName || newName === old) { renameTL = null; return; }
    if ((BOOKS.find(b => b.slug === currentBook)?.translations ?? []).includes(newName) || customTranslations.includes(newName)) {
      renameTLValue = old;
      renameTL = null;
      return;
    }
    renameCustomTranslation(old, newName);
    customTranslations = customTranslations.map(t => t === old ? newName : t);
    saveCustomTranslations(customTranslations);
    if (translation === old) {
      translation = newName;
      loadChapterList();
    }
    renameTL = null;
  }

  function deleteTL(tl: string) {
    if (!confirm(`Delete "${tl}" and all its chapters?`)) return;
    deleteCustomTranslation(tl);
    customTranslations = customTranslations.filter(t => t !== tl);
    saveCustomTranslations(customTranslations);
    if (translation === tl) {
      translation = "fantl";
      loadChapterList();
    }
  }

  async function refreshChapters() {
    const refreshId = ++refreshRequestId;
    refreshing = true;
    const cached = loadChapterCache();
    cache = cached.cache;
    originalContent = cached.originalContent;
    dirty = cached.dirty;
    try {
      await loadChapterList();
    } finally {
      if (refreshId === refreshRequestId) refreshing = false;
    }
  }

  export function handleImportZip(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    importZip(file).then(async (entries) => {
      if (!entries.length) { alert("No .md files found in zip."); return; }

      if (isSourceTranslation) {
        for (const e of entries) {
          cache.set(e.name, e.data);
          originalContent.set(e.name, e.data);
          dirty = new Set([...dirty, e.name]);
        }
        if (entries.some(e => !chapters.includes(e.name))) {
          const allFiles = new Set([...chapters, ...entries.map(e => e.name)]);
          chapters = [...allFiles].sort();
          filtered = [...allFiles].sort();
        }
      } else {
        const existing = loadCustomChapterList(translation);
        const allFiles = new Set([...existing, ...entries.map(e => e.name)]);
        for (const e of entries) {
          saveCustomChapter(translation, e.name, e.data);
        }
        chapters = [...allFiles].sort();
        filtered = [...allFiles].sort();
        if (entries.length === 1) {
          loadChapter(entries[0].name);
        }
      }
      saveChapterCache(cache, originalContent);
    }).catch((err) => {
      alert("Failed to import zip: " + (err instanceof Error ? err.message : String(err)));
    });
    (e.target as HTMLInputElement).value = "";
  }

  export function newChapter() {
    const nums = chapters.map(f => parseInt(f.match(/^(\d+)/)?.[1] ?? "0")).filter(n => !isNaN(n));
    const nextNum = nums.length ? Math.max(...nums) + 1 : 1;
    const name = String(nextNum).padStart(4, "0") + ".md";
    if (chapters.includes(name)) { alert(`"${name}" already exists.`); return; }
    const template = "---\ntitle: # chapter title\ncategory: # chapter number\ndiscussion: # same as chapter number\nindex: # same as chapter number\nsection: # part number\nslug: # same as chapter number\n---\n\n";
    if (isSourceTranslation) {
      cache.set(name, template);
      originalContent.set(name, template);
      dirty = new Set([...dirty, name]);
    } else {
      saveCustomChapter(translation, name, template);
    }
    chapters = [...chapters, name].sort();
    filtered = [...filtered, name].sort();
    input = template;
    selected = name;
  }

  export function deleteCurrentChapter() {
    if (!selected || selected === "sandbox") return;
    if (isSourceTranslation) { alert("Can only delete chapters from custom translations."); return; }
    if (!confirm(`Delete "${selected}" from "${translation}"?`)) return;
    deleteCustomChapter(translation, selected);
    cache.delete(selected);
    dirty = new Set([...dirty].filter(f => f !== selected));
    chapters = chapters.filter(f => f !== selected);
    filtered = filtered.filter(f => f !== selected);
    selected = null;
    input = "";
  }

  $effect(() => {
    const q = search.toLowerCase();
    filtered = chapters.filter((f) => {
      const title = titles.get(f)?.toLowerCase() || '';
      if (title.includes(q)) return true;
      const index = indices.get(f);
      if (index) {
        const chapterNum = currentBook === "debut" ? String(Number(index) + 1) : index;
        if (chapterNum.includes(q)) return true;
      }
      return false;
    });
  });

  $effect(() => {
    if (previewHtml) {
      hydrateTwitterEmbeds();
    }
  });

  // Match the reader: per-char animations need randomized animation-delays, or
  // every character animates in sync. Refresh visibility tracking after content
  // changes and when mobile/fullscreen previews mount; disconnect on teardown.
  $effect(() => {
    rightTab;
    readerPreviewOpen;
    if (previewHtml) {
      randomizeAnimationDelays();
      return observeAnimationVisibility();
    }
  });

  $effect(() => {
    if (window.innerWidth >= 768) return;
    if (rightTab === 'reader' && previewHtml) {
      hydrateTwitterEmbeds();
    }
  });

  $effect(() => {
    const scrollEls = [mdScroll, readerScroll];
    const cleanups: (() => void)[] = [];
    for (const el of scrollEls) {
      if (!el) continue;
      const article = el.querySelector<HTMLElement>("article.reader-container");
      if (!article) continue;
      cleanups.push(initFootnoteTooltips(article));
      cleanups.push(initScareScroll(el));
    }
    randomizeAnimationDelays();
    return () => cleanups.forEach((c) => c());
  });

  onMount(() => {
    const cached = loadChapterCache();
    cache = cached.cache;
    originalContent = cached.originalContent;
    dirty = cached.dirty;
    customTranslations = loadCustomTranslations();
    loadReaderPreviewDefaults();
    loadChapterList();
    if (initialChapter) void loadChapter(initialChapter);
    autosaveTimer = setInterval(autosave, AUTOSAVE_INTERVAL_MS);
    window.addEventListener("beforeunload", autosave);
    return () => {
      if (autosaveTimer) {
        clearInterval(autosaveTimer);
        autosaveTimer = null;
      }
      window.removeEventListener("beforeunload", autosave);
    };
  });

  onDestroy(() => {
    if (!chapterLoading) saveCurrent();
  });

  function saveScrollPositions(file: string) {
    if (!mdScroll || !readerScroll) return;
    scrollPositions.set(file, { md: mdScroll.scrollTop, reader: readerScroll.scrollTop });
  }

  function restoreScrollPositions(file: string) {
    const pos = scrollPositions.get(file);
    if (mdScroll) mdScroll.scrollTop = pos?.md ?? 0;
    if (readerScroll) readerScroll.scrollTop = pos?.reader ?? 0;
  }

  export function saveCurrent() {
    if (selected && selected !== "sandbox" && input) {
      saveScrollPositions(selected);
      if (!isSourceTranslation) {
        const result = saveChapterEdit(cache, originalContent, dirty, selected, input, false);
        dirty = result.dirty;
        saveCustomChapter(translation, selected, input);
        return;
      }
      const result = saveChapterEdit(cache, originalContent, dirty, selected, input, true);
      cache = result.cache;
      dirty = result.dirty;
      saveChapterCache(cache, originalContent);
    }
  }

  function autosave() {
    if (chapterLoading) return;
    if (!selected || selected === "sandbox" || !input) return;
    if (selected === lastAutosavedFile && input === lastAutosavedInput) return;
    saveCurrent();
    lastAutosavedFile = selected;
    lastAutosavedInput = input;
  }

  export function exportCurrentChapter() {
    if (!selected || selected === "sandbox" || !input) return;
    downloadBlob(new Blob([input]), `${translation}-${selected}`, "text/markdown");
  }

  export function exportAllEdited() {
    const entries: { name: string; data: string }[] = [];
    if (isSourceTranslation) {
      for (const file of dirty) {
        const content = cache.get(file);
        if (content) entries.push({ name: file, data: content });
      }
    } else {
      for (const file of chapters) {
        const content = loadCustomChapterContent(translation, file);
        if (content) entries.push({ name: file, data: content });
      }
    }
    if (!entries.length) return;
    const zip = createZip(entries);
    downloadBlob(zip as BlobPart, `${translation}-chapters.zip`, "application/zip");
  }

  export function collectDirtyFiles(): { book: string; translation: string; files: { name: string; content: string }[] } {
    const files: { name: string; content: string }[] = [];
    if (isSourceTranslation) {
      for (const file of dirty) {
        const content = cache.get(file);
        if (content !== undefined) files.push({ name: file, content });
      }
    }
    return { book: currentBook, translation, files };
  }

  export function getChapterDiffs(): { name: string; before: string; after: string }[] {
    const out: { name: string; before: string; after: string }[] = [];
    if (!isSourceTranslation) return out;
    for (const file of dirty) {
      const after = cache.get(file);
      if (after === undefined) continue;
      const before = originalContent.get(file) ?? "";
      out.push({ name: file, before, after });
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  export async function revertCurrentChapter() {
    if (!selected || selected === "sandbox") return;
    cache.delete(selected);
    dirty = new Set([...dirty].filter(f => f !== selected));
    scrollPositions.delete(selected);
    saveChapterCache(cache, originalContent);
    const orig = originalContent.get(selected);
    if (orig !== undefined) {
      input = orig;
    } else {
      try {
        const text = await fetchChapterFile(currentBook, translation, selected);
        originalContent.set(selected, text);
        input = text;
      } catch {}
    }
  }

  export async function revertAllChapters() {
    const wasDirty = dirty.has(selected || "");
    cache.clear();
    dirty = new Set();
    scrollPositions.clear();
    saveChapterCache(cache, originalContent);
    if (wasDirty && selected && selected !== "sandbox") {
      const orig = originalContent.get(selected);
      if (orig !== undefined) {
        input = orig;
      } else {
        try {
          const text = await fetchChapterFile(currentBook, translation, selected);
          originalContent.set(selected, text);
          input = text;
        } catch {}
      }
    }
  }

  export function openManageTL() {
    newTranslationName = "";
    renameTL = null;
    showManageTL = true;
  }

  function growPreview(): string {
    const t = "growing text";
    const len = t.length;
    return [...t].map((c, i) => {
      if (c === " ") return " ";
      const scale = 1 + (i / Math.max(len - 1, 1)) * 0.6;
      return `<span style="font-size:${scale.toFixed(2)}em">${c}</span>`;
    }).join("");
  }

  function shrinkPreview(): string {
    const t = "shrinking text";
    const len = t.length;
    return [...t].map((c, i) => {
      if (c === " ") return " ";
      const scale = 1.4 - (i / Math.max(len - 1, 1)) * 0.4;
      return `<span style="font-size:${scale.toFixed(2)}em">${c}</span>`;
    }).join("");
  }

  function wavePreview(): string {
    const t = "wave text";
    const len = t.length;
    return [...t].map((c, i) => {
      if (c === " ") return " ";
      const delay = ((len - 1 - i) * 0.05) % 0.5;
      return `<span class="wave-up" style="animation-delay:-${delay}s">${c}</span>`;
    }).join("");
  }

  function shakePerCharPreview(): string {
    const t = "shake text";
    return [...t].map((c, i) => {
      if (c === " ") return " ";
      return `<span class="shake" style="animation-delay:-${(i * 0.05) % 0.5}s">${c}</span>`;
    }).join("");
  }

  const fontItems = [
    { syntax: "$$ text $$", text: "handwritten script", cls: "handwritten", expandable: true },
    { syntax: "$h text h$", text: "handwritten text", cls: "paulo-bittencourt", expandable: true },
    { syntax: "$hac text hac$", text: "Agent Choi handwriting", cls: "choi-hand", expandable: true },
    { syntax: "$hne text hne$", text: "orientation handwriting", cls: "incheongyoyugsimin", expandable: true },
    { syntax: "$hd text hd$", text: "desperate handwriting", cls: "kccimkwontaek", expandable: true },


    { syntax: "$Eb text Eb$", text: "old style text", cls: "eb-garamond", expandable: true },
    { syntax: "$osh text osh$", text: "old style humanist", cls: "crimson-old-style", expandable: true },


    { syntax: "$ssr text ssr$", text: "sans serif regular", cls: "noto-sans", expandable: true },
    { syntax: "$sst text sst$", text: "sans serif thin", cls: "nanum-barun-gothic", expandable: true },
    { syntax: "$ips text ips$", text: "IBM Plex Sans", cls: "ibm-plex-sans", expandable: true },
    { syntax: "$lat text lat$", text: "document text", cls: "lato", expandable: true },


    { syntax: "$Bh text Bh$", text: "braun font", cls: "braun-handwriting", expandable: true },
    { syntax: "$fox text fox$", text: "fox counseling text", cls: "fox", expandable: true },
    { syntax: "$c text c$", text: "teacher contamination text", cls: "contaminated", expandable: true },
    { syntax: "$clu text clu$", text: "church of luminous unknown", cls: "diphylleia", expandable: true },
    { syntax: "$jt text jt$", text: "traditional brush text", cls: "judgement", expandable: true },
    { syntax: "$bdt text bdt$", text: "Blue Dragon text", cls: "bluedragon", expandable: true },
    { syntax: "$lop text lop$", text: "Lover of Paradise text", cls: "lop", expandable: true },
    { syntax: "$smm text smm$", text: "Monastery text", cls: "monastery", expandable: true },
    { syntax: "$wnt text wnt$", text: "Washing Note Text", cls: "wash", expandable: true },
    { syntax: "$tst text tst$", text: "Train Station Text", cls: "train-station", expandable: true },
    { syntax: "$100y text 100y$", text: "Weathered text", cls: "joseon-100year", expandable: true },
    { syntax: "$hsb text hsb$", text: "Ocean palace + Casino signs", cls: "twinklecasino", expandable: true },
    { syntax: "$hlr text hlr$", text: "Hanbit Library Rules", cls: "hanbitlibrary", expandable: true },
    { syntax: "$bgc text bgc$", text: "Toy Maker of the Cheerful Institute", cls: "birthdaygift", expandable: true },

    { syntax: "$gps text gps$", text: "retro stencil text", cls: "tenada", expandable: true },
    { syntax: "$tf text tf$", text: "brush modern", cls: "chungju-kimsaeng", expandable: true },
    { syntax: "$tt text tt$", text: "train sign", cls: "mbc-1961", expandable: true },
    { syntax: "$cri text cri$", text: "cheerful research inc.", cls: "macho", expandable: true },


    { syntax: "$NE text NE$", text: "noto emoji", cls: "noto-emoji", expandable: true, previewHtml: '<span class="noto-emoji">🥰🥸🤯🧐🤪🥱</span>' },
    { syntax: "$soc text soc$", text: "cursive script", cls: "kcc-an-changho", expandable: true },
    { syntax: "$vcr text vcr$", text: "vcr text", cls: "vcr-osd-mono", expandable: true },
  ];

  const colorsItems = [
    { syntax: "$wo text wo$", text: "white outline", cls: "text-black outline-white", expandable: true, previewHtml: '<span class="text-black" style="-webkit-text-stroke:0.15em white;text-stroke:0.15em white;paint-order:stroke fill;">text</span>' },
    { syntax: "$bo text bo$", text: "black outline", cls: "text-green outline-black", expandable: true, previewHtml: '<span class="text-green" style="-webkit-text-stroke:0.15em black;text-stroke:0.15em black;paint-order:stroke fill;">text</span>' },
    { syntax: "$hxo(#ff) text hxo#", text: "hex outline", cls: "hex-outline", expandable: true, previewHtml: '<span class="hex-outline hex-preview" style="--hxo-color:#ff6600">text</span>', meta: "replace #ffffff with any valid hex color" },
    { syntax: "#r text r#", text: "red text", cls: "text-red" },
    { syntax: "#o text o#", text: "orange text", cls: "text-orange" },
    { syntax: "#y text y#", text: "yellow text", cls: "text-yellow" },
    { syntax: "#g text g#", text: "green text", cls: "text-green" },
    { syntax: "#c ytext c y#", text: "cyan text", cls: "text-cyan" },
    { syntax: "#b text b#", text: "blue text", cls: "text-blue" },
    { syntax: "#lp text lp#", text: "purple text", cls: "text-light-purple" },
    { syntax: "#p text p#", text: "magenta text", cls: "text-magenta" },
    { syntax: "#d text d#", text: "black text", cls: "text-base-content" },
    { syntax: "#hx(#ffffff) text hx#", text: "hex text", cls: "text-base-content", expandable: true, previewHtml: '<span class="hex-preview">hex color text</span>', meta: "replace #ffffff with any valid hex number to change the text to this specific color" },
    { syntax: ";r text r;", text: "red highlight", cls: "hl-red" },
    { syntax: ";o text o;", text: "orange highlight", cls: "hl-orange" },
    { syntax: ";y text y;", text: "yellow highlight", cls: "hl-yellow" },
    { syntax: ";g text g;", text: "green highlight", cls: "hl-green" },
    { syntax: ";b text b;", text: "blue highlight", cls: "hl-blue" },
    { syntax: ";p text p;", text: "magenta highlight", cls: "hl-magenta" },
    { syntax: "**text**", text: "bold text", cls: "font-bold" },
    { syntax: "*text*", text: "italic text", cls: "italic" },
    { syntax: "_text_", text: "underline text", cls: "underline" },
    { syntax: "~~text~~", text: "strikethrough text", cls: "line-through text-base-content/50" },
    { syntax: "<ts>text</ts>", text: "triple strikethrough", cls: "triple-strike", expandable: true },
    { syntax: "$ag text ag$", text: "silver text", cls: "silver-text", expandable: true },
    { syntax: "$s text s$", text: "smoke text", cls: "smoke-text", expandable: true },
    { syntax: "$a text a$", text: "aurora text", cls: "aurora-text", expandable: true },
    { syntax: "$g text g$", text: "gold text", cls: "gold-text", expandable: true },
    { syntax: "$* text *$", text: "sparkle text", cls: "sparkle-text", expandable: true },
    { syntax: "$( text )$", text: "moon text", cls: "moon-text", expandable: true },
  ];

  const changingItems = [
    { syntax: "#* text *#", text: "large text", cls: "text-large", expandable: true },
    { syntax: "#>< text ><#", text: "large centered", cls: "text-large-centered", expandable: true },
    { syntax: "-# text #-", text: "small text", cls: "text-sub", expandable: true },
    { syntax: "#wh text wh#", text: "wiki header", cls: "wiki-header", expandable: true },
    { syntax: "#^# text #^#", text: "grow text", cls: "text-base-content/70", expandable: true, previewHtml: growPreview() },
    { syntax: "#v# text #v#", text: "shrink text", cls: "text-base-content/70", expandable: true, previewHtml: shrinkPreview() },
    { syntax: "#f# text #f#", text: "fade out", cls: "text-faded", expandable: true },
    { syntax: "#f># text #f>#", text: "fade right", cls: "text-fade-right", expandable: true },
    { syntax: "#f<# text #f<#", text: "fade left", cls: "text-fade-left", expandable: true },
    { syntax: "@l@ text @l@", text: "left align", cls: "text-left", expandable: true },
    { syntax: "@c@ text @c@", text: "center align", cls: "text-center", expandable: true },
    { syntax: "@r@ text @r@", text: "right align", cls: "text-right", expandable: true },
    { syntax: "@ll@ text @ll@", text: "mono left", cls: "mono mono-left", expandable: true },
    { syntax: "@cc@ text @cc@", text: "mono center", cls: "mono mono-center", expandable: true },
    { syntax: "@rr@ text @rr@", text: "mono right", cls: "mono mono-right", expandable: true },
    { syntax: "%% text %%", text: "shake block", cls: "shake", expandable: true },
    { syntax: "%~ text ~%", text: "shake per-char", cls: "shake", expandable: true, previewHtml: shakePerCharPreview() },
    { syntax: "%^ text ^%", text: "wave up", cls: "wave-up", expandable: true, previewHtml: wavePreview() },
    { syntax: "@@ text @@", text: "glitch heavy", cls: "glitch-text", expandable: true },
    { syntax: "@_@ text @_@", text: "glitch subtle", cls: "glitch-subtle", expandable: true },
    { syntax: "@d@ text @d@", text: "glitch digital", cls: "glitch-d", expandable: true, previewHtml: '<span class="glitch-d" data-text="glitch text">glitch text</span>' },
    { syntax: "|< text <|", text: "scroll left", cls: "scroll-wrap scroll-left", expandable: true },
    { syntax: "|> text >|", text: "scroll right", cls: "scroll-wrap scroll-right", expandable: true },
    { syntax: "|t a > b t|", text: "transition text", cls: "transition-text", expandable: true, meta: "add a time after |t to speed up or slow down the cycle, like |t(0.5s) a > b t|. Default is 1.6s." },
    { syntax: "#^2 text ^#", text: "custom text size", cls: "text-base-content/70", expandable: true, meta: "add a number after the first ^ to change the font size, like #^2.5text^# for 2.5x size" },

  ];

</script>

<div class="flex-1 flex flex-col min-h-0 min-w-0">
{#snippet section(title: string, items: { syntax: string; text: string; cls?: string; expandable?: boolean; previewHtml?: string; meta?: string }[])}
  {@const sectionId = title}
  {@const expandable = items.filter(i => i.expandable)}
  {@const regular = items.filter(i => !i.expandable)}
  <div class="bg-base-300/40 rounded-xl border border-base-content/10">
    <button onclick={() => formatSections[sectionId] = !formatSections[sectionId]} class="flex items-center gap-2 w-full px-3 py-2 text-left hover:bg-base-content/[3%] transition-colors">
      <Icon icon={formatSections[sectionId] ? "mdi:chevron-down" : "mdi:chevron-right"} class="size-3.5 text-base-content/30 shrink-0 transition-transform" />
      <span class="text-[10px] font-mono font-medium text-base-content/50 uppercase tracking-wider">{title}</span>
    </button>
    {#if !formatSections[sectionId]}
      <div class="px-2 pb-2 space-y-0.5">
        {#each regular as item}
          <button onclick={() => insertFormatting(item.syntax)} class="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-base-content/[3%] transition-colors cursor-pointer text-left">
            <span class="text-[10px] font-mono text-base-content/70 whitespace-nowrap shrink-0">{item.syntax}</span>
            <span class="text-[10px] text-base-content/15 shrink-0">→</span>
            <span class="text-[11px] {item.cls} truncate">{item.text}</span>
          </button>
        {/each}
        {#each expandable as item}
          <div class="rounded-lg overflow-hidden border border-base-content/5">
            <div class="flex items-center min-w-0">
              <button onclick={() => insertFormatting(item.syntax)} class="flex-1 flex items-center gap-2 px-2 py-1.5 text-left hover:bg-base-content/[3%] transition-colors cursor-pointer min-w-0">
                <span class="text-[10px] font-mono text-base-content/70 whitespace-nowrap shrink-0">{item.syntax}</span>
                <span class="text-[10px] text-base-content/15 shrink-0">→</span>
                <span class="text-[11px] text-base-content/50 truncate min-w-0" title="{item.text}">{item.text}</span>
              </button>
              <button onclick={() => expandedSyntax[item.syntax] = !expandedSyntax[item.syntax]} class="p-2 text-base-content/20 hover:text-base-content/40 transition-colors shrink-0" title="Preview">
                <Icon icon={expandedSyntax[item.syntax] ? "mdi:eye" : "mdi:eye-outline"} class="size-3.5" />
              </button>
            </div>
            {#if expandedSyntax[item.syntax]}
              <div class="px-3 py-3 bg-base-200/40 border-t border-base-content/5 {item.cls === 'text-left' ? 'text-left' : item.cls === 'text-right' ? 'text-right' : 'text-center'}">
                {#if item.meta}
                  <p class="text-[8px] font-mono text-base-content/30 mb-2 leading-relaxed text-left">{item.meta}</p>
                {/if}
                {#if item.previewHtml}
                  <span class="text-base">{@html item.previewHtml}</span>
                {:else}
                  <span class="text-base {item.cls}">{item.text} preview</span>
                {/if}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet customWrap()}
  <div class="space-y-2">
    <div class="bg-base-300/40 rounded-xl border border-base-content/10">
      <div class="px-3 py-2 flex items-center gap-2">
        <Icon icon="mdi:ray-start-arrow" class="size-3.5 text-base-content/30 shrink-0" />
        <span class="text-[10px] font-mono font-medium text-base-content/50 uppercase tracking-wider">Custom</span>
        <button
          onclick={addWrapChild}
          class="ml-auto p-1 rounded-lg text-base-content/30 hover:text-primary hover:bg-primary/10 transition-colors cursor-pointer shrink-0"
          title="Add custom wrap"
        >
          <Icon icon="mdi:plus" class="size-4" />
        </button>
      </div>
      <div class="px-2 pb-2 space-y-1">
        <div class="flex items-center gap-1">
          <input
            type="text"
            bind:value={wrapParent.before}
            placeholder="before"
            spellcheck="false"
            class="flex-1 min-w-0 bg-base-300/60 text-base-content/70 text-[11px] font-mono px-2 py-1.5 rounded-lg outline-none border border-base-content/10 placeholder:text-base-content/20 transition-colors focus:border-primary/30 focus:text-base-content/80"
          />
          <span class="text-[10px] font-mono text-base-content/30 shrink-0">text</span>
          <input
            type="text"
            bind:value={wrapParent.after}
            placeholder="after"
            spellcheck="false"
            class="flex-1 min-w-0 bg-base-300/60 text-base-content/70 text-[11px] font-mono px-2 py-1.5 rounded-lg outline-none border border-base-content/10 placeholder:text-base-content/20 transition-colors focus:border-primary/30 focus:text-base-content/80"
          />
        </div>
        <button
          onclick={() => insertWrap(wrapParent)}
          class="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-base-content/[3%] transition-colors cursor-pointer text-left"
        >
          <span class="text-[10px] font-mono text-base-content/15 shrink-0">{wrapParent.before || '‹'} text {wrapParent.after || '›'}</span>
          <span class="text-[10px] text-base-content/15 shrink-0">→</span>
          <span class="text-[11px] text-base-content/50 truncate">wrap selection</span>
        </button>
      </div>
    </div>
    {#each wrapChildren as _, i}
      <div class="bg-base-300/40 rounded-xl border border-base-content/10">
        <div class="px-3 py-2 flex items-center gap-2">
          <Icon icon="mdi:ray-start-arrow" class="size-3.5 text-base-content/30 shrink-0" />
          <span class="text-[10px] font-mono font-medium text-base-content/50 uppercase tracking-wider">Custom {i + 2}</span>
          <button
            onclick={() => removeWrapChild(i)}
            class="ml-auto p-1 rounded-lg text-base-content/30 hover:text-error hover:bg-error/10 transition-colors cursor-pointer shrink-0"
            title="Delete custom wrap"
          >
            <Icon icon="mdi:close" class="size-4" />
          </button>
        </div>
        <div class="px-2 pb-2 space-y-1">
          <div class="flex items-center gap-1">
            <input
              type="text"
              bind:value={wrapChildren[i].before}
              placeholder="before"
              spellcheck="false"
              class="flex-1 min-w-0 bg-base-300/60 text-base-content/70 text-[11px] font-mono px-2 py-1.5 rounded-lg outline-none border border-base-content/10 placeholder:text-base-content/20 transition-colors focus:border-primary/30 focus:text-base-content/80"
            />
            <span class="text-[10px] font-mono text-base-content/30 shrink-0">text</span>
            <input
              type="text"
              bind:value={wrapChildren[i].after}
              placeholder="after"
              spellcheck="false"
              class="flex-1 min-w-0 bg-base-300/60 text-base-content/70 text-[11px] font-mono px-2 py-1.5 rounded-lg outline-none border border-base-content/10 placeholder:text-base-content/20 transition-colors focus:border-primary/30 focus:text-base-content/80"
            />
          </div>
          <button
            onclick={() => insertWrap(wrapChildren[i])}
            class="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-base-content/[3%] transition-colors cursor-pointer text-left"
          >
            <span class="text-[10px] font-mono text-base-content/15 shrink-0">{wrapChildren[i].before || '‹'} text {wrapChildren[i].after || '›'}</span>
            <span class="text-[10px] text-base-content/15 shrink-0">→</span>
            <span class="text-[11px] text-base-content/50 truncate">wrap selection</span>
          </button>
        </div>
      </div>
    {/each}
  </div>
{/snippet}

<!-- ===== MOBILE LAYOUT (< lg) ===== -->
<div class="flex flex-1 lg:hidden min-h-0 p-2 gap-2">
  <div class="flex-1 flex flex-col min-w-0">
    <div class="flex gap-1 mb-2 shrink-0">
      <button onclick={() => rightTab = 'editor'} class="flex-1 text-[11px] font-mono font-medium tracking-wider py-2 rounded-xl transition-all active:scale-[0.97] {rightTab === 'editor' ? 'bg-primary/15 text-primary shadow-sm' : 'text-base-content/50 hover:text-base-content/70 hover:bg-base-content/5'}">Markdown</button>
      <button onclick={() => rightTab = 'reader'} class="flex-1 text-[11px] font-mono font-medium tracking-wider py-2 rounded-xl transition-all active:scale-[0.97] {rightTab === 'reader' ? 'bg-primary/15 text-primary shadow-sm' : 'text-base-content/50 hover:text-base-content/70 hover:bg-base-content/5'}">Reader</button>
    </div>
    {#if rightTab === 'editor'}
      <div class="flex-1 flex flex-col min-h-0 min-w-0">
        <div class="flex items-center gap-2 px-3 py-2 border-b border-base-content/10 bg-base-200/60 backdrop-blur-sm rounded-t-xl shrink-0">
          <span class="text-[10px] font-mono text-base-content/30 font-medium uppercase tracking-wider">markdown</span>
          {#if selected}
            <span class="text-[10px] font-mono text-base-content/20">·</span>
            <span class="text-[10px] font-mono text-base-content/25 truncate">{selected}</span>
          {/if}
        </div>
    <div class="punctuation-editor relative flex-1 min-h-0 overflow-hidden">
        <textarea use:punctuationDisplay={input} spellcheck="false" autocapitalize="off" autocomplete="off" bind:value={input} bind:this={mdScroll} onfocus={(e) => activeTextarea = e.currentTarget} placeholder="select a chapter to start editing..." class="w-full h-full font-mono text-sm leading-relaxed p-4 resize-none outline-none rounded-b-xl border-x border-b border-base-content/10 bg-base-300/60 text-base-content/80 placeholder:text-base-content/15 min-h-0 overflow-y-auto scrollbar-thin transition-colors focus:bg-base-300/80 focus:border-primary/20"></textarea>
    </div>
      </div>
    {:else}
      <div class="flex-1 flex flex-col min-h-0 min-w-0">
        <div class="flex items-center gap-2 px-3 py-2 border-b border-base-content/10 bg-base-200/60 backdrop-blur-sm rounded-t-xl shrink-0">
          <span class="text-[10px] font-mono text-base-content/30 font-medium uppercase tracking-wider">reader</span>
          {#if selected}
            <span class="text-[10px] font-mono text-base-content/20">·</span>
            <span class="text-[10px] font-mono text-base-content/25">{selected}</span>
          {/if}
          <button onclick={() => readerPreviewOpen = true} class="ml-auto text-base-content/40 hover:text-base-content active:scale-95 transition-all p-1 rounded-lg hover:bg-base-content/5" title="Reader preview">
            <Icon icon="material-symbols:fullscreen" class="size-4" />
          </button>
        </div>
        <div bind:this={readerScroll} class="flex-1 overflow-y-auto rounded-b-xl border-x border-b border-base-content/10 bg-base-300/60 scrollbar-thin">
<article class="reader-container chapter-content prose prose-lg md:prose-xl max-w-none wrap-break-word" style="--chapter-size: 18px; --chapter-weight: 450; --chapter-lh: 1.8; --chapter-indent: 0; --chapter-align: left; --chapter-hyphens: none;">
            {#if previewHtml}{@html previewHtml}{/if}
          </article>
        </div>
      </div>
    {/if}
  </div>
</div>

<!-- ===== DESKTOP LAYOUT (lg+) ===== -->
<div class="hidden lg:flex flex-1 gap-3 min-h-0 p-3">
  <div class="w-56 flex flex-col bg-base-200/80 backdrop-blur-sm rounded-xl border border-base-content/10 shrink-0 min-h-0 shadow-lg shadow-black/5">
    <div class="flex flex-col border-b border-base-content/10">
      <div class="flex gap-1.5 p-2 pb-1">
        <select bind:value={currentBook}  class="flex-1 bg-base-300/60 text-base-content/70 text-xs px-2.5 py-2 rounded-xl outline-none border border-base-content/10 transition-colors focus:border-primary/30 focus:text-base-content/80 cursor-pointer">
          {#each BOOKS as b}
            <option value={b.slug}>{b.slug}</option>
          {/each}
        </select>
        <select bind:value={translation} onchange={handleTranslationChange} class="flex-1 bg-base-300/60 text-base-content/70 text-xs px-2.5 py-2 rounded-xl outline-none border border-base-content/10 transition-colors focus:border-primary/30 focus:text-base-content/80 cursor-pointer">
          {#each (BOOKS.find(b => b.slug === currentBook)?.translations ?? []) as tl}
            <option value={tl}>{tl}</option>
          {/each}
          {#each customTranslations as t}
            <option value={t}>{t}</option>
          {/each}
        </select>
      </div>
      <div class="flex gap-1.5 px-2 pb-2 pt-0.5">
        <input type="text" bind:value={search} placeholder="search" class="flex-1 bg-base-300/60 text-base-content/70 text-xs px-3 py-2 rounded-xl outline-none border border-base-content/10 min-w-0 placeholder:text-base-content/20 transition-colors focus:border-primary/30 focus:text-base-content/80" />
        <button onclick={refreshChapters} disabled={refreshing} class="text-base-content/40 hover:text-base-content active:scale-95 transition-all p-2 rounded-xl hover:bg-base-content/5 disabled:text-base-content/15 disabled:hover:bg-transparent disabled:active:scale-100 disabled:cursor-not-allowed" title="Refresh chapters">
          <Icon icon={refreshing ? "mdi:loading" : "mdi:refresh"} class="size-3.5 {refreshing ? 'animate-spin' : ''}" />
        </button>
      </div>
    </div>
    <div class="flex-1 overflow-y-auto p-2 min-h-0 space-y-0.5 scrollbar-thin">
      <button onclick={loadSandbox} class="block w-full text-left text-xs px-3 py-2 rounded-xl hover:bg-base-content/5 active:scale-[0.98] transition-all {selected === 'sandbox' ? 'bg-primary/10 text-primary' : 'text-base-content/70'}">blank chapter</button>
      <div class="mx-1 my-1.5 border-t border-base-content/10"></div>
      {#if loading}
        <div class="flex items-center justify-center gap-2 py-6"><Icon icon="mdi:loading" class="size-4 text-base-content/50 animate-spin" /><span class="text-xs text-base-content/50">loading...</span></div>
      {:else if error}
        <p class="text-xs text-error/70 text-center py-6">{error}</p>
      {:else if filtered.length === 0}
        <p class="text-xs text-base-content/40 text-center py-6">none</p>
      {:else}
        {#each filtered as file}
          <button onclick={() => loadChapter(file)} title="{indices.has(file) ? 'ch' + (currentBook === "debut" ? Number(indices.get(file)) + 1 : indices.get(file)) : file}{titles.has(file) ? ' - ' + titles.get(file) : ''}{dirty.has(file) ? ' (modified)' : ''}" class="block w-full text-left text-xs px-3 py-2 rounded-xl active:scale-[0.98] transition-all whitespace-nowrap overflow-hidden text-ellipsis {selected === file ? 'bg-primary/10 text-base-content shadow-sm' : dirty.has(file) ? 'text-success hover:bg-base-content/5' : 'text-base-content/70 hover:bg-base-content/5'}">
            {#if indices.has(file)}<span class="font-medium">ch{currentBook === "debut" ? Number(indices.get(file)) + 1 : indices.get(file)}</span>{:else}<span class="font-medium">{file.replace('.md','')}</span>{/if}
            {#if titles.has(file)}<span class="text-base-content/50 ml-1">— {titles.get(file)}</span>{/if}
            {#if dirty.has(file)}<span class="text-success/60 ml-1">●</span>{/if}
          </button>
        {/each}
      {/if}
    </div>
  </div>
  <div class="flex-1 flex flex-col min-h-0 min-w-0">
    <div class="flex items-center gap-2 px-3 py-2 border-b border-base-content/10 bg-base-200/60 backdrop-blur-sm rounded-t-xl shrink-0">
      <span class="text-[10px] font-mono text-base-content/30 font-medium uppercase tracking-wider">markdown</span>
      {#if selected}
        <span class="text-[10px] font-mono text-base-content/20">·</span>
        <span class="text-[10px] font-mono text-base-content/25 truncate">{selected}</span>
      {/if}
    </div>
    <div class="punctuation-editor relative flex-1 min-h-0 overflow-hidden">
    <textarea use:punctuationDisplay={input} spellcheck="false" autocapitalize="off" autocomplete="off" bind:value={input} bind:this={mdScroll} onfocus={(e) => activeTextarea = e.currentTarget} placeholder="select a chapter to start editing..." class="w-full h-full font-mono text-sm leading-relaxed p-4 resize-none outline-none rounded-b-xl border-x border-b border-base-content/10 bg-base-300/60 text-base-content/80 placeholder:text-base-content/15 min-h-0 overflow-y-auto scrollbar-thin transition-colors focus:bg-base-300/80 focus:border-primary/20"></textarea>
    </div>
  </div>
  <div class="flex-1 flex flex-col min-h-0 min-w-0">
    <div class="flex items-center gap-2 px-3 py-2 border-b border-base-content/10 bg-base-200/60 backdrop-blur-sm rounded-t-xl shrink-0">
<span class="text-[10px] font-mono text-base-content/30 font-medium uppercase tracking-wider">reader</span>
{#if selected}
            <span class="text-[10px] font-mono text-base-content/20">·</span>
            <span class="text-[10px] font-mono text-base-content/25 truncate">{selected}</span>
          {/if}
        <button onclick={() => readerPreviewOpen = true} class="ml-auto text-base-content/40 hover:text-base-content active:scale-95 transition-all p-1 rounded-lg hover:bg-base-content/5" title="Reader preview">
          <Icon icon="material-symbols:fullscreen" class="size-4" />
        </button>
        </div>
      <div bind:this={readerScroll} class="flex-1 overflow-y-auto rounded-b-xl border-x border-b border-base-content/10 bg-base-300/60 scrollbar-thin">
        <article data-book={currentBook} class="reader-container chapter-content prose prose-lg md:prose-xl max-w-none wrap-break-word" style="--chapter-size: 18px; --chapter-weight: 450; --chapter-lh: 1.8; --chapter-indent: 0; --chapter-align: left; --chapter-hyphens: none;">
        {#if previewHtml}{@html previewHtml}{/if}
      </article>
    </div>
  </div>
  <div class="w-64 flex flex-col bg-base-200/60 rounded-xl border border-base-content/10 shrink-0 min-h-0 shadow-sm">
    <div class="flex items-center gap-2 px-3 py-2 border-b border-base-content/10 bg-base-200/60 backdrop-blur-sm rounded-t-xl shrink-0">
      <span class="text-[10px] font-mono text-base-content/30 font-medium uppercase tracking-wider">formatting</span>
    </div>
    <div class="flex-1 overflow-y-auto overflow-x-hidden scrollbar-thin p-2 space-y-2">

      {@render section("Colors & Markdown", colorsItems)}
      {@render section("Fonts", fontItems)}
      {@render section("Changing Text", changingItems)}

      <div class="bg-base-300/40 rounded-xl border border-base-content/10">
        <button onclick={() => formatSections['windows'] = !formatSections['windows']} class="flex items-center gap-2 w-full px-3 py-2 text-left hover:bg-base-content/[3%] transition-colors">
          <Icon icon={formatSections['windows'] ? "mdi:chevron-down" : "mdi:chevron-right"} class="size-3.5 text-base-content/30 shrink-0 transition-transform" />
          <span class="text-[10px] font-mono font-medium text-base-content/50 uppercase tracking-wider">Windows</span>
        </button>
        {#if !formatSections['windows']}
          <div class="px-2 pb-2 space-y-0.5">
            {#each windowsItems as item}
              <div class="rounded-lg overflow-hidden border border-base-content/5">
                <div class="flex items-center min-w-0">
                  <button onclick={() => insertWindow(item)} class="flex-1 flex items-center gap-2 px-2 py-1.5 text-left hover:bg-base-content/[3%] transition-colors cursor-pointer min-w-0" title="{item.name}">
                    <span class="text-[10px] font-mono text-base-content/70 whitespace-nowrap shrink-0">{item.syntax}</span>
                    <span class="text-[10px] text-base-content/15 shrink-0">→</span>
                    <span class="text-[11px] text-base-content/50 truncate min-w-0">{item.name}</span>
                  </button>
                  <button onclick={() => expandedSyntax[item.syntax] = !expandedSyntax[item.syntax]} class="p-2 text-base-content/20 hover:text-base-content/40 transition-colors shrink-0" title="Preview">
                    <Icon icon={expandedSyntax[item.syntax] ? "mdi:eye" : "mdi:eye-outline"} class="size-3.5" />
                  </button>
                </div>
                {#if expandedSyntax[item.syntax]}
                  <div class="px-3 py-2 bg-base-200/40 border-t border-base-content/5">
                    {#if item.meta}
                      <p class="text-[8px] font-mono text-base-content/30 mb-2 leading-relaxed">{item.meta}</p>
                    {/if}
                    <div class="flex items-center bg-base-300/60 rounded-lg p-0.5 mb-2">
                      <button onclick={() => windowViewMode[item.syntax] = 'code'} class="flex-1 text-[9px] font-mono py-1 rounded-md transition-all {windowViewMode[item.syntax] !== 'preview' ? 'bg-primary/15 text-primary shadow-sm' : 'text-base-content/40 hover:text-base-content/60'}">markdown</button>
                      <button onclick={() => windowViewMode[item.syntax] = 'preview'} class="flex-1 text-[9px] font-mono py-1 rounded-md transition-all {windowViewMode[item.syntax] === 'preview' ? 'bg-primary/15 text-primary shadow-sm' : 'text-base-content/40 hover:text-base-content/60'}">window</button>
                    </div>
                    {#if windowViewMode[item.syntax] === 'preview'}
                      <div class="reader-container text-[10px] p-2 rounded-lg bg-base-100/80 border border-base-content/5 scale-90 origin-top-left w-[111%]">
                        <div class="{item.cls}">{@html item.html}</div>
                      </div>
                    {:else}
                      <pre class="text-[9px] font-mono text-primary/60 bg-base-300/60 rounded-lg px-2 py-1.5 overflow-x-auto whitespace-pre">{item.code.replace(/\\n/g, '\n')}</pre>
                    {/if}
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      </div>

      {@render customWrap()}

    </div>
  </div>
</div>

<!-- ===== MOBILE MENU ===== -->
{#if showMobileMenu}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-40 lg:hidden"
    onclick={() => showMobileMenu = false}
    onkeydown={(e) => { if (e.key === "Escape") showMobileMenu = false; }}
    role="dialog"
    tabindex="-1"
  >
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
    <div class="absolute inset-0 bg-black/50 backdrop-blur-sm" onclick={() => showMobileMenu = false} role="button" tabindex="-1"></div>
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
    <div
      class="absolute left-0 top-0 bottom-0 w-72 max-w-[85vw] bg-base-300 border-r border-base-content/10 shadow-2xl shadow-black/30 flex flex-col animate-slide-in-left overflow-hidden"
      onclick={(e) => e.stopPropagation()}
      role="dialog"
      tabindex="-1"
    >
      <div class="flex items-center justify-between px-4 py-3 border-b border-base-content/10 shrink-0">
        <span class="text-[11px] font-mono text-base-content/40 font-medium uppercase tracking-wider">Menu</span>
        <button onclick={() => showMobileMenu = false} class="text-base-content/40 hover:text-base-content active:scale-95 transition-all p-2 rounded-xl hover:bg-base-content/5"><Icon icon="mdi:close" class="size-5" /></button>
      </div>
      <div class="flex gap-1 px-3 pt-3 shrink-0">
        <button onclick={() => leftTab = 'chapters'} class="flex-1 text-[11px] font-mono font-medium tracking-wider py-2 rounded-xl transition-all active:scale-[0.97] {leftTab === 'chapters' ? 'bg-primary/15 text-primary shadow-sm' : 'text-base-content/50 hover:text-base-content/70 hover:bg-base-content/5'}">Chapters</button>
        <button onclick={() => leftTab = 'formatting'} class="flex-1 text-[11px] font-mono font-medium tracking-wider py-2 rounded-xl transition-all active:scale-[0.97] {leftTab === 'formatting' ? 'bg-primary/15 text-primary shadow-sm' : 'text-base-content/50 hover:text-base-content/70 hover:bg-base-content/5'}">Formatting</button>
      </div>
      <div class="flex-1 min-h-0 px-3 pb-3 pt-2 flex flex-col overflow-hidden">
        {#if leftTab === 'chapters'}
          <div class="flex-1 min-h-0 flex flex-col bg-base-200/80 backdrop-blur-sm rounded-xl border border-base-content/10 shadow-lg overflow-hidden">
            <div class="flex-shrink-0 flex flex-col border-b border-base-content/10">
              <div class="flex gap-1.5 p-2 pb-1">
                <select bind:value={currentBook}  class="flex-1 bg-base-300/60 text-base-content/70 text-xs px-2.5 py-2 rounded-xl outline-none border border-base-content/10 transition-colors focus:border-primary/30 focus:text-base-content/80 cursor-pointer">
                  {#each BOOKS as b}
                    <option value={b.slug}>{b.slug}</option>
                  {/each}
                </select>
                <select bind:value={translation} onchange={handleTranslationChange} class="flex-1 bg-base-300/60 text-base-content/70 text-xs px-2.5 py-2 rounded-xl outline-none border border-base-content/10 transition-colors focus:border-primary/30 focus:text-base-content/80 cursor-pointer">
                  {#each (BOOKS.find(b => b.slug === currentBook)?.translations ?? []) as tl}
                    <option value={tl}>{tl}</option>
                  {/each}
                  {#each customTranslations as t}
                    <option value={t}>{t}</option>
                  {/each}
                </select>
              </div>
              <div class="flex gap-1.5 px-2 pb-2 pt-0.5">
                <input type="text" bind:value={search} placeholder="search" class="flex-1 bg-base-300/60 text-base-content/70 text-xs px-3 py-2 rounded-xl outline-none border border-base-content/10 min-w-0 placeholder:text-base-content/20 transition-colors focus:border-primary/30 focus:text-base-content/80" />
                <button onclick={refreshChapters} disabled={refreshing} class="text-base-content/40 hover:text-base-content active:scale-95 transition-all p-2 rounded-xl hover:bg-base-content/5 disabled:text-base-content/15 disabled:hover:bg-transparent disabled:active:scale-100 disabled:cursor-not-allowed" title="Refresh chapters">
                  <Icon icon={refreshing ? "mdi:loading" : "mdi:refresh"} class="size-3.5 {refreshing ? 'animate-spin' : ''}" />
                </button>
              </div>
            </div>
            <div class="flex-1 overflow-y-auto p-2 min-h-0 space-y-0.5 scrollbar-thin">
              <button onclick={() => { loadSandbox(); showMobileMenu = false; }} class="block w-full text-left text-xs px-3 py-2 rounded-xl active:scale-[0.98] transition-all {selected === 'sandbox' ? 'bg-primary/10 text-primary' : 'text-base-content/70 hover:bg-base-content/5'}">blank chapter</button>
              <div class="mx-1 my-1.5 border-t border-base-content/10"></div>
            {#if loading}
              <div class="flex items-center justify-center gap-2 py-6"><Icon icon="mdi:loading" class="size-4 text-base-content/50 animate-spin" /><span class="text-xs text-base-content/50">loading...</span></div>
            {:else if error}
              <p class="text-xs text-error/70 text-center py-6">{error}</p>
            {:else if filtered.length === 0}
              <p class="text-xs text-base-content/40 text-center py-6">none</p>
            {:else}
              {#each filtered as file}
                <button onclick={() => { loadChapter(file); showMobileMenu = false; }} title="{indices.has(file) ? 'ch' + (currentBook === "debut" ? Number(indices.get(file)) + 1 : indices.get(file)) : file}{titles.has(file) ? ' - ' + titles.get(file) : ''}{dirty.has(file) ? ' (modified)' : ''}" class="block w-full text-left text-xs px-3 py-2 rounded-xl active:scale-[0.98] transition-all whitespace-nowrap overflow-hidden text-ellipsis {selected === file ? 'bg-primary/10 text-base-content shadow-sm' : dirty.has(file) ? 'text-success hover:bg-base-content/5' : 'text-base-content/70 hover:bg-base-content/5'}">
                  {#if indices.has(file)}<span class="font-medium">ch{currentBook === "debut" ? Number(indices.get(file)) + 1 : indices.get(file)}</span>{:else}<span class="font-medium">{file.replace('.md','')}</span>{/if}
                  {#if titles.has(file)}<span class="text-base-content/50 ml-1">— {titles.get(file)}</span>{/if}
                  {#if dirty.has(file)}<span class="text-success/60 ml-1">●</span>{/if}
                </button>
              {/each}
            {/if}
          </div>
        </div>
      {:else}
        <div class="flex-1 min-h-0 flex flex-col bg-base-200/60 rounded-xl border border-base-content/10 overflow-y-auto overflow-x-hidden scrollbar-thin p-2 space-y-2">

          {@render section("Colors & Markdown", colorsItems)}
          {@render section("Fonts", fontItems)}
          {@render section("Changing Text", changingItems)}

          <div class="bg-base-300/40 rounded-xl border border-base-content/10 shrink-0">
            <button onclick={() => formatSections['windows'] = !formatSections['windows']} class="flex items-center gap-2 w-full px-3 py-2 text-left hover:bg-base-content/[3%] transition-colors">
              <Icon icon={formatSections['windows'] ? "mdi:chevron-down" : "mdi:chevron-right"} class="size-3.5 text-base-content/30 shrink-0 transition-transform" />
              <span class="text-[10px] font-mono font-medium text-base-content/50 uppercase tracking-wider">Windows</span>
            </button>
            {#if !formatSections['windows']}
              <div class="px-2 pb-2 space-y-0.5">
                {#each windowsItems as item}
                  <div class="rounded-lg overflow-hidden border border-base-content/5">
                    <div class="flex items-center min-w-0">
                      <button onclick={() => insertWindow(item)} class="flex-1 flex items-center gap-2 px-2 py-1.5 text-left hover:bg-base-content/[3%] transition-colors cursor-pointer min-w-0" title="{item.name}">
                        <span class="text-[10px] font-mono text-base-content/70 whitespace-nowrap shrink-0">{item.syntax}</span>
                        <span class="text-[10px] text-base-content/15 shrink-0">→</span>
                        <span class="text-[11px] text-base-content/50 truncate min-w-0">{item.name}</span>
                      </button>
                      <button onclick={() => expandedSyntax[item.syntax] = !expandedSyntax[item.syntax]} class="p-2 text-base-content/20 hover:text-base-content/40 transition-colors shrink-0" title="Preview">
                        <Icon icon={expandedSyntax[item.syntax] ? "mdi:eye" : "mdi:eye-outline"} class="size-3.5" />
                      </button>
                    </div>
                    {#if expandedSyntax[item.syntax]}
                      <div class="px-3 py-2 bg-base-200/40 border-t border-base-content/5">
                        {#if item.meta}
                          <p class="text-[8px] font-mono text-base-content/30 mb-2 leading-relaxed">{item.meta}</p>
                        {/if}
                        <div class="flex items-center bg-base-300/60 rounded-lg p-0.5 mb-2">
                          <button onclick={() => windowViewMode[item.syntax] = 'code'} class="flex-1 text-[9px] font-mono py-1 rounded-md transition-all {windowViewMode[item.syntax] !== 'preview' ? 'bg-primary/15 text-primary shadow-sm' : 'text-base-content/40 hover:text-base-content/60'}">markdown</button>
                          <button onclick={() => windowViewMode[item.syntax] = 'preview'} class="flex-1 text-[9px] font-mono py-1 rounded-md transition-all {windowViewMode[item.syntax] === 'preview' ? 'bg-primary/15 text-primary shadow-sm' : 'text-base-content/40 hover:text-base-content/60'}">window</button>
                        </div>
                        {#if windowViewMode[item.syntax] === 'preview'}
                          <div class="reader-container text-[10px] p-2 rounded-lg bg-base-100/80 border border-base-content/5 scale-90 origin-top-left w-[111%]">
                            <div class="{item.cls}">{@html item.html}</div>
                          </div>
                        {:else}
                          <pre class="text-[9px] font-mono text-primary/60 bg-base-300/60 rounded-lg px-2 py-1.5 overflow-x-auto whitespace-pre">{@html item.code.replace(/\\n/g, '\n')}</pre>
                        {/if}
                      </div>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          </div>

          {@render customWrap()}
        </div>
      {/if}
      </div>
    </div>
  </div>
{/if}

<!-- ===== MANAGE TRANSLATIONS MODAL ===== -->
{#if showManageTL}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-50 flex items-start justify-center pt-24 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
    onclick={() => showManageTL = false}
    onkeydown={(e) => { if (e.key === "Escape") showManageTL = false; }}
    role="dialog"
    tabindex="-1"
  >
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="bg-base-200/95 backdrop-blur-xl border border-base-content/10 rounded-2xl p-5 w-96 shadow-2xl shadow-black/30 max-h-[65vh] flex flex-col"
      onclick={(e) => e.stopPropagation()}
      role="group"
      tabindex="-1"
    >
      <h2 class="text-sm font-bold text-base-content/70 font-mono mb-4 tracking-wide">Manage Translations</h2>
      <div class="flex gap-2 mb-4">
        <input
          bind:value={newTranslationName}
          onkeydown={(e) => { if (e.key === "Enter") confirmNewTranslation(); }}
          placeholder="new translation name"
          class="flex-1 bg-base-300/60 text-base-content/70 text-xs px-3 py-2.5 rounded-xl outline-none border border-base-content/10 transition-colors focus:border-primary/30 placeholder:text-base-content/20"
        />
        <button onclick={confirmNewTranslation} disabled={!newTranslationName.trim()} class="btn btn-soft btn-xs btn-primary rounded-xl px-3">Add</button>
      </div>
      <div class="flex-1 overflow-y-auto space-y-0.5 scrollbar-thin">
        {#each customTranslations as tl}
          <div class="flex items-center gap-2 group px-2 py-1.5 rounded-xl hover:bg-base-content/5 transition-colors">
            {#if renameTL === tl}
              <!-- svelte-ignore a11y_autofocus -->
              <input
                bind:value={renameTLValue}
                onkeydown={(e) => { if (e.key === "Enter") confirmRename(); if (e.key === "Escape") renameTL = null; }}
                class="flex-1 bg-base-300/60 text-base-content/70 text-xs px-3 py-2 rounded-xl outline-none border border-primary/40 autofocus"
                autofocus
              />
              <button onclick={confirmRename} class="text-success/60 hover:text-success active:scale-95 transition-all p-1.5 rounded-lg" title="Save"><Icon icon="mdi:check" class="size-4" /></button>
              <button onclick={() => renameTL = null} class="text-base-content/30 hover:text-base-content/60 active:scale-95 transition-all p-1.5 rounded-lg" title="Cancel"><Icon icon="mdi:close" class="size-4" /></button>
            {:else}
              <span class="flex-1 text-xs text-base-content/60 font-mono truncate">{tl}</span>
              <button onclick={() => startRename(tl)} class="text-base-content/20 hover:text-base-content/60 active:scale-95 transition-all p-1.5 rounded-lg opacity-0 group-hover:opacity-100" title="Rename"><Icon icon="mdi:pencil-outline" class="size-3.5" /></button>
              <button onclick={() => deleteTL(tl)} class="text-error/30 hover:text-error active:scale-95 transition-all p-1.5 rounded-lg opacity-0 group-hover:opacity-100" title="Delete"><Icon icon="mdi:delete-outline" class="size-3.5" /></button>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}

{#if readerPreviewOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm animate-in fade-in duration-150"
    onclick={() => readerPreviewOpen = false}
    onkeydown={(e) => { if (e.key === "Escape") readerPreviewOpen = false; }}
    role="dialog"
    tabindex="-1"
  >
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="w-full h-full flex flex-col overflow-hidden bg-base-200"
      data-theme={previewTheme}
      onclick={(e) => e.stopPropagation()}
      role="group"
      tabindex="-1"
    >
      <div class="relative flex items-center gap-2 px-4 sm:px-6 py-3 border-b border-base-content/10 bg-base-300/50 shrink-0">
        <div class="absolute inset-0 bg-gradient-to-br from-primary/10 via-transparent to-secondary/5 pointer-events-none"></div>
        <div class="relative flex items-center gap-2 min-w-0">
          <Icon icon="material-symbols:fullscreen" class="size-4 text-primary shrink-0" />
          <span class="text-sm font-bold text-base-content/80">Reader Preview</span>
          {#if selected}
            <span class="text-xs text-base-content/40 truncate">· {selected}</span>
          {/if}
        </div>
        <button onclick={() => readerPreviewOpen = false} class="relative ml-auto btn btn-sm btn-circle btn-ghost" aria-label="Close preview">
          <Icon icon="mdi:close" class="size-4" />
        </button>
      </div>
      <div class="flex items-center gap-x-5 gap-y-3 flex-wrap px-4 sm:px-6 py-3 border-b border-base-content/10 bg-base-200/40 shrink-0">
        <div class="flex items-center gap-1.5 shrink-0 mr-1">
          <Icon icon="mdi:palette-outline" class="size-4 text-primary/60" />
          <span class="text-[10px] font-bold uppercase tracking-widest text-base-content/40">Appearance</span>
        </div>
        <label class="flex items-center gap-2">
          <span class="text-[10px] font-mono uppercase tracking-wider text-base-content/40">theme</span>
          <select class="select select-sm select-bordered rounded-xl text-xs" bind:value={previewTheme}>
            <optgroup label="Recommended">
              {#each PREVIEW_PRIORITY_THEMES as t}
                <option value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
              {/each}
            </optgroup>
            <optgroup label="Other">
              {#each PREVIEW_ALL_THEMES.filter((t) => !PREVIEW_PRIORITY_THEMES.includes(t)) as t}
                <option value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
              {/each}
            </optgroup>
          </select>
        </label>
        <label class="flex items-center gap-2">
          <span class="text-[10px] font-mono uppercase tracking-wider text-base-content/40">font</span>
          <select class="select select-sm select-bordered rounded-xl text-xs" bind:value={previewFont} style="font-family: {previewFont};">
            <optgroup label="Book Fonts">
              {#each PREVIEW_BOOK_FONTS as f}
                <option value={f}>{f}</option>
              {/each}
            </optgroup>
            <optgroup label="System Fonts">
              {#each PREVIEW_SYSTEM_FONTS as f}
                <option value={f}>{f}</option>
              {/each}
            </optgroup>
          </select>
        </label>
        <div class="w-px self-stretch bg-base-content/10"></div>
        <div class="flex items-center gap-1.5 shrink-0 mr-1">
          <Icon icon="mdi:text-box-outline" class="size-4 text-primary/60" />
          <span class="text-[10px] font-bold uppercase tracking-widest text-base-content/40">Readability</span>
        </div>
        <label class="flex items-center gap-2">
          <span class="text-[10px] font-mono uppercase tracking-wider text-base-content/40">size</span>
          <input type="range" min="12" max="32" class="range range-xs range-primary w-28" bind:value={previewFontSize} />
          <span class="text-[10px] font-mono text-base-content/30 w-8 text-right shrink-0">{previewFontSize}px</span>
        </label>
        <label class="flex items-center gap-2">
          <span class="text-[10px] font-mono uppercase tracking-wider text-base-content/40">height</span>
          <input type="range" min="1.2" max="2.5" step="0.1" class="range range-xs range-secondary w-28" bind:value={previewLineHeight} />
          <span class="text-[10px] font-mono text-base-content/30 w-8 text-right shrink-0">{previewLineHeight}</span>
        </label>
        <label class="flex items-center gap-2">
          <span class="text-[10px] font-mono uppercase tracking-wider text-base-content/40">align</span>
          <div class="join join-sm">
            {#each PREVIEW_ALIGNS as align}
              <button
                class="join-item btn btn-xs rounded-xl {previewAlign === align ? 'btn-primary' : 'btn-ghost bg-base-200'}"
                onclick={() => previewAlign = align}
              >
                <Icon icon="material-symbols:format-align-{align}" class="size-3" />
              </button>
            {/each}
          </div>
        </label>
      </div>
      <div class="flex-1 overflow-y-auto scrollbar-thin bg-base-300/60">
        <article data-book={currentBook} class="reader-container chapter-content prose prose-lg md:prose-xl max-w-none wrap-break-word" style="--chapter-font: {previewFont}, 'Nanum Barun Gothic', serif; --chapter-strike-width: {previewFont === 'Libron' ? '0.2ex' : '2px'}; --chapter-strike-gap: {previewFont === 'Libron' ? '0.3ex' : '16%'}; --chapter-size: {previewFontSize}px; --chapter-weight: {previewWeight}; --chapter-lh: {previewLineHeight}; --chapter-indent: 0; --chapter-align: {previewAlign}; --chapter-hyphens: none;">
        {#if previewHtml}{@html previewHtml}{:else}<p class="text-base-content/40 text-center">select a chapter to preview</p>{/if}
        </article>
      </div>
    </div>
  </div>
{/if}

<!-- ===== FOOTER ===== -->
<div class="flex items-center justify-between px-4 py-2 border-t border-base-content/10 bg-base-200/40 backdrop-blur-sm shrink-0">
  <span class="text-[10px] font-mono text-base-content/30">{currentBook} / {translation}{#if !isSourceTranslation} <span class="text-warning/50">(custom)</span>{/if}</span>
  <div class="flex items-center gap-3">
    {#if selected === "sandbox"}
      <span class="text-[10px] font-mono text-base-content/30">blank chapter</span>
    {:else if selected}
      {#if isSourceTranslation}
        <a
          href="https://github.com/{REPO}/edit/{BRANCH}/chapters/{currentBook}/{tlDir(currentBook, translation)}/{selected}"
          target="_blank"
          class="text-[10px] font-mono text-base-content/35 hover:text-primary active:scale-[0.97] transition-all"
        >↗ {selected}</a>
      {:else}
        <span class="text-[10px] font-mono text-warning/50">{selected}</span>
      {/if}
    {:else}
      <span class="text-[10px] font-mono text-base-content/25">no file</span>
    {/if}
  </div>
</div>
</div>

<style>
  .punctuation-editor :global(.punctuation-input) { color: transparent; caret-color: var(--color-base-content); }
  .punctuation-editor :global(.punctuation-input::selection) { color: var(--color-base-content); background: var(--color-primary); }
  .punctuation-editor :global(.punctuation-mirror) {
    position: absolute; top: 0; left: 0;
    border-style: solid; border-color: transparent;
    color: color-mix(in oklab, var(--color-base-content) 80%, transparent);
    white-space: pre-wrap; overflow-wrap: break-word; overflow: hidden;
    pointer-events: none; user-select: none;
  }
  .punctuation-editor :global(.punctuation-source) { position: relative; color: transparent; }
  .punctuation-editor :global(.punctuation-glyph) {
    position: absolute; inset: 0;
    color: color-mix(in oklab, var(--color-base-content) 80%, transparent); text-align: center;
  }
  .chapter-content {
    font-family: 'Reader Symbols', var(--chapter-font, 'Alegreya', serif);
    font-size: var(--chapter-size);
    line-height: var(--chapter-lh);
    text-align: var(--chapter-align);
    hyphens: var(--chapter-hyphens);
    font-weight: var(--chapter-weight, 400);
  }

  .chapter-content :global(p) {
    text-indent: var(--chapter-indent);
  }

  :global(.reader-container .debut-window.debut-window .debut-window-title) {
    position: absolute;
    top: -.6rem;
    left: 50%;
    transform: translateX(-50%);
    padding: .05rem .9rem;
    font-size: .75em;
    background: oklch(0.2 0.02 280);
    border: 2px solid rgba(255,255,255,.8);
    text-transform: uppercase;
    letter-spacing: .08em;
    font-weight: 700;
    text-align: center;
    white-space: nowrap;
    box-shadow: 0 0 10px rgba(255,255,255,.4), inset 0 0 8px rgba(255,255,255,.08);
  }
  :global(.reader-container .debut-achievement.debut-achievement .debut-window-title) {
    display: block;
    margin: 0 0 .75rem;
    padding: 0;
    font-size: 1em;
    font-weight: 400;
    text-align: center;
    color: inherit;
  }
  :global(.reader-container .debut-window-oct > .debut-window-frame) {
    display: none;
  }

  @supports (clip-path: polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0)) {
    :global(.reader-container .debut-window.debut-window.debut-window-oct),
    :global(.reader-container .debut-alert.debut-alert.debut-window-oct),
    :global(.reader-container .debut-achievement.debut-achievement.debut-window-oct) {
      --oct-cut: var(--debut-oct-corner, 20px);
      --debut-oct-background: oklch(0.2 0.02 280);
      --debut-oct-border: rgba(255, 255, 255, .85);
      --debut-oct-inner-border: rgba(255, 255, 255, .55);
      --debut-oct-glow:
        drop-shadow(0 0 5px rgba(255, 255, 255, .45))
        drop-shadow(0 0 12.5px rgba(170, 210, 255, .25));
      --debut-oct-inset-glow: inset 0 0 25px rgba(255, 255, 255, .08);
      isolation: isolate;
      background: transparent;
      border-color: transparent;
      box-shadow: none;
    }

    :global(.reader-container .debut-alert.debut-alert.debut-window-oct) {
      --debut-oct-background: oklch(0.4 0.2 20);
      --debut-oct-border: rgba(255, 120, 140, .9);
      --debut-oct-inner-border: rgba(255, 120, 140, .55);
      --debut-oct-glow:
        drop-shadow(0 0 5px rgba(255, 50, 80, .6))
        drop-shadow(0 0 12.5px rgba(255, 50, 80, .3));
      --debut-oct-inset-glow: inset 0 0 25px rgba(255, 50, 80, .12);
    }

    :global(.reader-container .debut-achievement.debut-achievement.debut-window-oct) {
      --debut-oct-background: oklch(0.35 0.06 250);
      --debut-oct-border: rgba(255, 255, 255, .85);
      --debut-oct-inner-border: rgba(255, 255, 255, .4);
      --debut-oct-glow:
        drop-shadow(0 0 5px rgba(100, 160, 255, .45))
        drop-shadow(0 0 12.5px rgba(100, 160, 255, .25));
      --debut-oct-inset-glow: inset 0 0 25px rgba(100, 160, 255, .08);
    }

    :global(.reader-container .debut-window.debut-window.debut-window-oct::before),
    :global(.reader-container .debut-alert.debut-alert.debut-window-oct::before),
    :global(.reader-container .debut-achievement.debut-achievement.debut-window-oct::before) {
      display: none;
    }

    :global(.reader-container .debut-window-oct > .debut-window-frame) {
      display: block;
      position: absolute;
      inset: -2px;
      z-index: -1;
      pointer-events: none;
      filter: var(--debut-oct-glow,
        drop-shadow(0 0 5px rgba(255, 255, 255, .45))
        drop-shadow(0 0 12.5px rgba(170, 210, 255, .25)));
    }

    :global(.reader-container .debut-window-oct .debut-window-surface) {
      display: block;
      position: absolute;
      inset: 0;
      background: var(--debut-oct-background, oklch(0.2 0.02 280));
      box-shadow: var(--debut-oct-inset-glow, inset 0 0 25px rgba(255, 255, 255, .08));
      clip-path: polygon(
        var(--oct-cut) 0, calc(100% - var(--oct-cut)) 0,
        100% var(--oct-cut), 100% calc(100% - var(--oct-cut)),
        calc(100% - var(--oct-cut)) 100%, var(--oct-cut) 100%,
        0 calc(100% - var(--oct-cut)), 0 var(--oct-cut));
    }

    :global(.reader-container .debut-window-oct .debut-window-surface::before),
    :global(.reader-container .debut-window-oct .debut-window-surface::after) {
      content: "";
      position: absolute;
      inset: 0;
      --oct-line: 2px;
      --oct-inside: max(0px, calc(var(--oct-cut) - var(--oct-line) * .5857864376));
      background: var(--debut-oct-border, rgba(255, 255, 255, .85));
      clip-path: polygon(evenodd,
        var(--oct-cut) 0, calc(100% - var(--oct-cut)) 0,
        100% var(--oct-cut), 100% calc(100% - var(--oct-cut)),
        calc(100% - var(--oct-cut)) 100%, var(--oct-cut) 100%,
        0 calc(100% - var(--oct-cut)), 0 var(--oct-cut), var(--oct-cut) 0,
        calc(var(--oct-line) + var(--oct-inside)) var(--oct-line),
        calc(100% - var(--oct-line) - var(--oct-inside)) var(--oct-line),
        calc(100% - var(--oct-line)) calc(var(--oct-line) + var(--oct-inside)),
        calc(100% - var(--oct-line)) calc(100% - var(--oct-line) - var(--oct-inside)),
        calc(100% - var(--oct-line) - var(--oct-inside)) calc(100% - var(--oct-line)),
        calc(var(--oct-line) + var(--oct-inside)) calc(100% - var(--oct-line)),
        var(--oct-line) calc(100% - var(--oct-line) - var(--oct-inside)),
        var(--oct-line) calc(var(--oct-line) + var(--oct-inside)),
        calc(var(--oct-line) + var(--oct-inside)) var(--oct-line));
    }

    :global(.reader-container .debut-window-oct .debut-window-surface::after) {
      inset: 10px;
      --oct-cut: max(0px, calc(var(--debut-oct-corner, 20px) - 10px * .5857864376));
      --oct-line: 1px;
      background: var(--debut-oct-inner-border, rgba(255, 255, 255, .55));
    }


    :global(.reader-container .debut-window.debut-window.debut-window-oct > .debut-window-title) {
      width: max-content;
      max-width: calc(100% + 5rem - var(--debut-oct-corner, 20px) * 2);
      white-space: normal;
      overflow-wrap: anywhere;
      background: var(--debut-oct-background, oklch(0.2 0.02 280));
      border: 0;
      box-shadow: var(--debut-oct-inset-glow, inset 0 0 8px rgba(255,255,255,.08));
      isolation: isolate;
      filter: drop-shadow(0 0 4px rgba(255,255,255,.35));
      --oct-cut: 8px;
      padding-top: calc(.05rem + 3px);
      padding-bottom: calc(.05rem + 3px);
      clip-path: polygon(
        var(--oct-cut) 0, calc(100% - var(--oct-cut)) 0,
        100% var(--oct-cut), 100% calc(100% - var(--oct-cut)),
        calc(100% - var(--oct-cut)) 100%, var(--oct-cut) 100%,
        0 calc(100% - var(--oct-cut)), 0 var(--oct-cut));
    }
    :global(.reader-container .debut-window.debut-window.debut-window-oct > .debut-window-title::before) {
      content: "";
      position: absolute;
      inset: 0;
      z-index: -1;
      --oct-line: 2px;
      --oct-inside: max(0px, calc(var(--oct-cut) - var(--oct-line) * .5857864376));
      background: var(--debut-oct-border, rgba(255,255,255,.85));
      clip-path: polygon(evenodd,
        var(--oct-cut) 0, calc(100% - var(--oct-cut)) 0,
        100% var(--oct-cut), 100% calc(100% - var(--oct-cut)),
        calc(100% - var(--oct-cut)) 100%, var(--oct-cut) 100%,
        0 calc(100% - var(--oct-cut)), 0 var(--oct-cut), var(--oct-cut) 0,
        calc(var(--oct-line) + var(--oct-inside)) var(--oct-line),
        calc(100% - var(--oct-line) - var(--oct-inside)) var(--oct-line),
        calc(100% - var(--oct-line)) calc(var(--oct-line) + var(--oct-inside)),
        calc(100% - var(--oct-line)) calc(100% - var(--oct-line) - var(--oct-inside)),
        calc(100% - var(--oct-line) - var(--oct-inside)) calc(100% - var(--oct-line)),
        calc(var(--oct-line) + var(--oct-inside)) calc(100% - var(--oct-line)),
        var(--oct-line) calc(100% - var(--oct-line) - var(--oct-inside)),
        var(--oct-line) calc(var(--oct-line) + var(--oct-inside)),
        calc(var(--oct-line) + var(--oct-inside)) var(--oct-line));
    }

    :global(.reader-container .debut-achievement.debut-achievement.debut-window-oct > .debut-window-title) {
      position: static;
      top: auto;
      left: auto;
      transform: none;
      display: block;
      width: auto;
      max-width: 100%;
      margin: 0 0 .75rem;
      padding: 0;
      background: transparent;
      border: 0;
      box-shadow: none;
      font-size: 1em;
      font-weight: 400;
      letter-spacing: normal;
      text-transform: none;
      text-align: center;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }

</style>
