<script lang="ts">
  import Icon from "@iconify/svelte";
  import { fade } from "svelte/transition";
  import { tick } from "svelte";
  import { toCanvas } from "html-to-image";
  import { readerState } from "$lib/reader.svelte";
  import ReferencePanel from "./ReferencePanel.svelte";
  import DebutReferencePanel from "./DebutReferencePanel.svelte";
  import readerCss from "../../routes/(reader)/reader.css?inline";
  import readerWindowsCss from "./reader-windows.css?raw";
  import { searchChapterContent, renderSnippet as renderSearchSnippet, storeSnippetTarget } from "$lib/content-search";
  import type { ContentMatch } from "$lib/content-search";
  import { browser } from "$app/environment";
  import { goto } from "$app/navigation";
  import gsgwAltTextData from "$lib/alttext.json";
  import debutAltTextData from "$lib/dodalttext.json";
  import WindowToggle from "./WindowToggle.svelte";
  import MarginToggle from "./MarginToggle.svelte";
  import WindowSample from "./WindowSample.svelte";
  import TextEffectsPreview from "./TextEffectsPreview.svelte";
  import { windowsItems } from "./windows-catalog";
  import IllustrationIcon from "./IllustrationIcon.svelte";
  import { ARTISTS } from "$lib/artists";
  import { setDisabledArtists } from "./twitter-embeds";
  import { editorChapterHref } from "$lib/editor-link";

  // --- Types ---
  interface Chapter {
    title: string;
    slug: string | number;
    illustration?: boolean;
  }

  // --- Props ---
  // Using Svelte 5 $props for reactive input
  let { prefs, bookSlug, bookData, navState = $bindable(), currentChapter = 0, chaptersForTL = [], currentIndex = 0, currentTL = "", nextInfoDialog = undefined as HTMLDialogElement | undefined } = $props();
  const totalChapters = $derived(chaptersForTL.length);
  const editorHref = $derived(editorChapterHref(bookSlug, currentTL, currentChapter));
  const alttextData = $derived(bookSlug === "debut" ? debutAltTextData : gsgwAltTextData);
  const alttextFile = $derived(bookSlug === "debut" ? "dodalttext.md" : "alttext.md");
  const alttextSelections = $derived(bookSlug === "debut" ? readerState.debutAltTextSelections : readerState.altTextSelections);

  // --- State ---
  // Store dialog references in a reactive object for element binding
  let modals = $state({
    chapter: null as HTMLDialogElement | null,
    settings: null as HTMLDialogElement | null,
    edit: null as HTMLDialogElement | null,
    snippet: null as HTMLDialogElement | null,
    altText: null as HTMLDialogElement | null,
    windowSettings: null as HTMLDialogElement | null,
    artists: null as HTMLDialogElement | null,
  });

  let snippetToast = $state(false);
  let snippetTimer: ReturnType<typeof setTimeout> | null = null;
  let capturedHtml = $state("");
  let snippetCaptureId = $state(0);
  let snippetPreviewEl: HTMLElement | null = $state(null);
  let snippetOuterEl: HTMLElement | null = $state(null);
  let snippetImageUrl = $state("");
  let snippetBlob: Blob | null = null;
  const snippetWarmedImages = new Set<string>();
  let snippetActionError = $state("");
  $effect(() => {
    const url = snippetImageUrl;
    return () => { if (url) URL.revokeObjectURL(url); };
  });
  let snippetLoading = $state(false);
  let snippetError = $state("");
  function loadSnippetPref<T>(key: string, fallback: T): T {
    if (!browser) return fallback;
    try {
      const saved = localStorage.getItem("snippetPrefs");
      if (saved) return (JSON.parse(saved)[key] ?? fallback) as T;
    } catch { /* ignore */ }
    return fallback;
  }
  let snippetShowDomain = $state(loadSnippetPref("showDomain", true));
  let snippetShowChapter = $state(loadSnippetPref("showChapter", true));
  let snippetShowShadow = $state(loadSnippetPref("showShadow", true));
  $effect(() => {
    const d = snippetShowDomain, c = snippetShowChapter, s = snippetShowShadow;
    if (browser) localStorage.setItem("snippetPrefs", JSON.stringify({ showDomain: d, showChapter: c, showShadow: s }));
  });
  let snippetCopied = $state(false);
  let snippetPrimaryColor = $state("oklch(var(--p))");

  const WINDOW_SETTINGS_DEFAULTS = { customTextColors: true, braunColor: false, brightGrayText: false, dmbDerStyle: true, paperStyle: true, animatedText: true, miscStyle: true, crtStyle: true, debutStyle: true, debutOct: true, boldLarge: true, hrStars: false, scareScrollLock: true, windowGutter: -32, textGutter: 0 };
  const TEXT_GUTTER_MIN = -68;
  const WINDOW_GUTTER_MIN = -50;
  function loadWindowSettings(): typeof WINDOW_SETTINGS_DEFAULTS {
    if (!browser) return { ...WINDOW_SETTINGS_DEFAULTS };
    try {
      const saved = localStorage.getItem("windowSettings");
      if (saved) {
        const merged = { ...WINDOW_SETTINGS_DEFAULTS, ...JSON.parse(saved) };
        merged.textGutter = Math.max(TEXT_GUTTER_MIN, merged.textGutter ?? 0);
        merged.windowGutter = Math.max(WINDOW_GUTTER_MIN, merged.windowGutter ?? WINDOW_SETTINGS_DEFAULTS.windowGutter);
        return merged;
      }
    } catch { /* ignore */ }
    return { ...WINDOW_SETTINGS_DEFAULTS };
  }
  let windowSettings = $state(loadWindowSettings());
  function resetWindowSettings() {
    windowSettings = { ...WINDOW_SETTINGS_DEFAULTS };
  }

  function isArtistDisabled(user: string) {
    return (prefs.config.disabledArtists ?? []).includes(user);
  }
  function setArtistEnabled(user: string, enabled: boolean) {
    const disabled = new Set<string>(prefs.config.disabledArtists ?? []);
    if (enabled) disabled.delete(user);
    else disabled.add(user);
    prefs.config.disabledArtists = [...disabled];
  }
  function enableAllArtists() {
    prefs.config.disabledArtists = [];
  }
  $effect(() => {
    setDisabledArtists(prefs.config.disabledArtists ?? []);
  });
  const WINDOW_SETTING_ATTRS = [
    { attr: "data-ws-no-text-color", get: (s: typeof windowSettings) => !s.customTextColors },
    { attr: "data-ws-no-braun-color", get: (s: typeof windowSettings) => !s.braunColor },
    { attr: "data-ws-bright-gray-text", get: (s: typeof windowSettings) => s.brightGrayText },
    { attr: "data-ws-dmb-plaintext", get: (s: typeof windowSettings) => !s.dmbDerStyle },
    { attr: "data-ws-paper-plaintext", get: (s: typeof windowSettings) => !s.paperStyle },
    { attr: "data-ws-misc-plaintext", get: (s: typeof windowSettings) => !s.miscStyle },
    { attr: "data-ws-crt-plaintext", get: (s: typeof windowSettings) => !s.crtStyle },
    { attr: "data-ws-debut-plaintext", get: (s: typeof windowSettings) => !s.debutStyle },
    { attr: "data-ws-debut-original", get: (s: typeof windowSettings) => !s.debutOct },
    { attr: "data-ws-no-anim", get: (s: typeof windowSettings) => !s.animatedText },
    { attr: "data-ws-no-bold-large", get: (s: typeof windowSettings) => !s.boldLarge },
    { attr: "data-ws-hr-stars", get: (s: typeof windowSettings) => s.hrStars },
    { attr: "data-ws-no-scare-lock", get: (s: typeof windowSettings) => !s.scareScrollLock },
  ] as const;
  $effect(() => {
    if (browser) {
      localStorage.setItem("windowSettings", JSON.stringify(windowSettings));
      for (const { attr, get } of WINDOW_SETTING_ATTRS) {
        document.documentElement.toggleAttribute(attr, get(windowSettings));
      }
      document.documentElement.style.setProperty("--window-gutter", `${windowSettings.windowGutter}px`);
      document.documentElement.style.setProperty("--text-gutter", `${windowSettings.textGutter}px`);
    }
  });

  const winBySyntax = Object.fromEntries(windowsItems.map((i) => [i.syntax, i]));
  const DMB_PAIRS = [
    { main: "+-...-+", followup: "+$...$+" },
    { main: "&-...-&", followup: "&$...$&" },
  ];
  const PAPER_WINDOWS = ["!-...-!", "!$...$!", "!pb...pb!"];
  const CRT_WINDOWS = ["![...]!", "+=...=+"];
  const MISC_WINDOWS = ["+. .+", "+~...~+", "★:...:★", "★$...$★"];
  const DEBUT_WINDOWS = ["★-...-★", "★!...!★", "★=...=★", "}text}", "{text{", "}[!]text}", "{[!]text{"];
  const windowPad = $derived(Math.max(0, -windowSettings.windowGutter) + 24);
  const textPad = $derived(Math.max(0, -windowSettings.textGutter) + 24);

  const winGroupVisible: Record<string, boolean> = $state({
    dmb: false,
    paper: false,
    crt: false,
    misc: false,
    debut: false,
  });
  const textEffectVisible: Record<string, boolean> = $state({
    colors: false,
    "bright-gray": false,
    braun: false,
    animated: false,
    bold: false,
    margins: false,
    divider: false,
  });

  // --- Selection cache (iOS coyote time) ---
  let cachedSelectionHtml = $state("");
  let selectionCacheExpiry: ReturnType<typeof setTimeout> | null = null;

  function clearSelectionCache() {
    cachedSelectionHtml = "";

    if (selectionCacheExpiry) {
      clearTimeout(selectionCacheExpiry);
      selectionCacheExpiry = null;
    }
  }

  function selectionHtml(range: Range, article: HTMLElement): string {
    let content: Node = range.cloneContents();
    let parent = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? range.commonAncestorContainer as HTMLElement
      : range.commonAncestorContainer.parentElement;

    // cloneContents omits shared ancestors, including the window around its text.
    while (parent && parent !== article) {
      const shell = parent.cloneNode(false) as HTMLElement;
      if (parent.matches(".wiki-window:not(.no-meta), .record-window:not(.no-meta), .note-window:not(.no-meta)")) {
        const metadata = parent.querySelector("p");
        if (metadata && !range.intersectsNode(metadata)) shell.classList.add("no-meta");
      }
      shell.appendChild(content);
      content = shell;
      parent = parent.parentElement;
    }

    const wrapper = document.createElement("div");
    wrapper.appendChild(content);
    return wrapper.innerHTML;
  }

  $effect(() => {
    function onSelectionChange() {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return;

      const range = selection.getRangeAt(0);
      const container = range.commonAncestorContainer;
      const el = container.nodeType === 1 ? container as HTMLElement : container.parentElement;
      const article = el?.closest("article");
      if (!article) return;

      cachedSelectionHtml = selectionHtml(range, article);

      if (selectionCacheExpiry) clearTimeout(selectionCacheExpiry);
      selectionCacheExpiry = setTimeout(() => { cachedSelectionHtml = ""; }, 3000);
    }

    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      if (selectionCacheExpiry) clearTimeout(selectionCacheExpiry);
    };
  });

  const BOOK_NAMES: Record<string, string> = {
    gsgw: "Got Dropped into a Ghost Story, Still Gotta Work",
    debut: "Debut or Die",
  };

  const snippetBookName = $derived(BOOK_NAMES[bookSlug] ?? bookSlug);
  const snippetChapterTitle = $derived.by(() => {
    const ch = chaptersForTL[currentIndex];
    if (!ch) return "";
    return ch.title === `Chapter ${ch.slug}` ? String(ch.slug) : `${ch.slug} - ${ch.title}`;
  });

  async function handleCapture() {
    if (snippetLoading || modals.snippet?.open) return;

    const selection = window.getSelection();

    if (selection && !selection.isCollapsed && selection.rangeCount) {
      const range = selection.getRangeAt(0);
      const container = range.commonAncestorContainer;
      const el = container.nodeType === 1
        ? container as HTMLElement
        : container.parentElement;

      const article = el?.closest("article");
      if (!article) return;

      capturedHtml = selectionHtml(range, article);

      clearSelectionCache();
      selection.removeAllRanges();
    } else if (cachedSelectionHtml) {
      capturedHtml = cachedSelectionHtml;
      clearSelectionCache();
    } else {
      snippetToast = true;
      if (snippetTimer) clearTimeout(snippetTimer);
      snippetTimer = setTimeout(() => {
        snippetToast = false;
      }, 2000);
      return;
    }

    snippetLoading = true;
    snippetImageUrl = "";
    snippetBlob = null;
    snippetError = "";
    snippetActionError = "";
    snippetCopied = false;

    try {
      snippetCaptureId += 1;
      modals.snippet?.showModal();

      await tick();
      await applyReaderStyles();

      if (modals.snippet?.open) {
        await renderSnippet();
      }
    } catch (e) {
      console.error("Failed to capture snippet:", e);
      snippetError = e instanceof Error
        ? e.message
        : "Failed to capture snippet.";
    } finally {
      snippetLoading = false;
    }
  }

  async function applyReaderStyles() {
    if (!snippetPreviewEl) return;

    const readerBgEl = document.querySelector<HTMLElement>(".bg-base-100");
    if (readerBgEl) {
      const cs = getComputedStyle(readerBgEl);
      snippetPreviewEl.style.background = cs.backgroundColor;
    }
    const readerArticle = document.querySelector("article.reader-container") ?? document.querySelector("article.chapter-content");
    if (readerArticle) {
      const cs = getComputedStyle(readerArticle);
      snippetPreviewEl.style.fontFamily = cs.fontFamily;
      snippetPreviewEl.style.fontSize = cs.fontSize;
      snippetPreviewEl.style.fontWeight = cs.fontWeight;
      snippetPreviewEl.style.color = cs.color;
      snippetPreviewEl.style.lineHeight = cs.lineHeight;
      snippetPreviewEl.style.textAlign = cs.textAlign;
      // These rules are inherited from the chapter layout in the reader, but
      // the off-screen snippet lives outside that wrapper.
      snippetPreviewEl.style.overflowWrap = cs.overflowWrap;
      snippetPreviewEl.style.wordBreak = cs.wordBreak;
      snippetPreviewEl.style.hyphens = cs.hyphens;
      const chapterSize = cs.getPropertyValue("--chapter-size").trim();
      const chapterFont = cs.getPropertyValue("--chapter-font").trim();
      const chapterStrikeWidth = cs.getPropertyValue("--chapter-strike-width").trim();
      const chapterStrikeGap = cs.getPropertyValue("--chapter-strike-gap").trim();
      const chapterWeight = cs.getPropertyValue("--chapter-weight").trim();
      const chapterLh = cs.getPropertyValue("--chapter-lh").trim();
      if (chapterSize) snippetPreviewEl.style.setProperty("--chapter-size", chapterSize);
      if (chapterFont) snippetPreviewEl.style.setProperty("--chapter-font", chapterFont);
      if (chapterStrikeWidth) snippetPreviewEl.style.setProperty("--chapter-strike-width", chapterStrikeWidth);
      if (chapterStrikeGap) snippetPreviewEl.style.setProperty("--chapter-strike-gap", chapterStrikeGap);
      if (chapterWeight) snippetPreviewEl.style.setProperty("--chapter-weight", chapterWeight);
      if (chapterLh) snippetPreviewEl.style.setProperty("--chapter-lh", chapterLh);

      snippetPreviewEl.style.paddingLeft = cs.paddingLeft;
      snippetPreviewEl.style.paddingRight = cs.paddingRight;
      const borderX = parseFloat(getComputedStyle(snippetPreviewEl).borderLeftWidth) + parseFloat(getComputedStyle(snippetPreviewEl).borderRightWidth);
      snippetPreviewEl.style.maxWidth = "none";
      snippetPreviewEl.style.width = `${Math.max(320, readerArticle.getBoundingClientRect().width + borderX)}px`;
      if (snippetOuterEl) {
        snippetOuterEl.style.width = `${parseFloat(getComputedStyle(snippetPreviewEl).width) + 40}px`;
      }
    }

    if (snippetOuterEl) {
      for (const { attr, get } of WINDOW_SETTING_ATTRS) {
        snippetOuterEl.toggleAttribute(attr, get(windowSettings));
      }
    }

    const primaryEl = document.querySelector<HTMLElement>(".text-primary");
    if (primaryEl) {
      snippetPrimaryColor = getComputedStyle(primaryEl).color;
    }

    let styleEl = snippetPreviewEl.querySelector("style#snippet-injected-css");
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "snippet-injected-css";
      snippetPreviewEl.prepend(styleEl);
    }
    const winPins = ["bare-window", "wiki-window", "plain-window"]
      .map((sel) => {
        const w = readerArticle!.querySelector(`.${sel}`);
        return w ? `.snippet-preview .${sel} { max-width: ${w.getBoundingClientRect().width}px !important; }` : "";
      })
      .filter(Boolean)
      .join("\n");

    const notPadded = ["padding-window", "braun-tv-text", "braun-doll-text"]
      .map((cls) => `:not(.${cls})`)
      .join("");
    // $p / $Brt / $Brd carry all of their above-and-below spacing from `padding: 1em 0`
    const windowCss = `
      .snippet-preview .padding-window,
      .snippet-preview .braun-tv-text,
      .snippet-preview .braun-doll-text { padding: 1em 0 !important; }
      .snippet-preview .braun-tv-text.nosp { padding: 0 !important; }
      .snippet-preview .braun-tv-text {
        font-weight: 700;
        font-size: 1.15em;
        color: light-dark(oklch(0.62 0.09 337.9), color-mix(in oklch, var(--color-base-content) 60%, oklch(0.865 0.049 337.9)));
      }
      .snippet-preview .braun-doll-text {
        color: light-dark(oklch(0.532 0.077 62.8), color-mix(in oklch, var(--color-base-content) 45%, oklch(0.532 0.077 62.8)));
      }
      .snippet-preview .padding-window p,
      .snippet-preview .braun-tv-text p,
      .snippet-preview .braun-doll-text p { margin: 0 0 1em; }
      .snippet-preview .padding-window p:last-child,
      .snippet-preview .braun-tv-text p:last-child,
      .snippet-preview .braun-doll-text p:last-child { margin-bottom: 0; }
      [data-ws-no-braun-color] .snippet-preview .braun-tv-text,
      [data-ws-no-braun-color] .snippet-preview .braun-doll-text { color: inherit; }
      /* Let the window's own padding be the only vertical space around it. Without this
         the preceding paragraph's margin stacks on top of padding-top, so the gap above
         is twice the gap below and the block reads as having space only before it. */
      .snippet-preview > .snippet-content > *:has(+ .padding-window),
      .snippet-preview > .snippet-content > *:has(+ .braun-tv-text),
      .snippet-preview > .snippet-content > *:has(+ .braun-doll-text) { margin-bottom: 0 !important; }
      .snippet-preview > .snippet-content > .padding-window + *,
      .snippet-preview > .snippet-content > .braun-tv-text + *,
      .snippet-preview > .snippet-content > .braun-doll-text + * { margin-top: 0 !important; }
    `;
    // Mobile rasterization drops shadows; replace them with effects that survive. Scoped to the preview only.
    const rasterSafeCss = `
      /* Oct window — inner border rendering fix */
      .snippet-preview .debut-window-oct
      .debut-window-surface::after {
        --oct-line: 1.5px !important;
      }
      /* System window — snippet rendering fix */
      .snippet-preview .system-window.system-window {
        box-shadow: none !important;
        filter: drop-shadow(0 0 10px rgba(0, 0, 0, 0.6));
      }
      .snippet-preview .system-window.system-window::before {
        box-shadow: none !important;
        border: 5px solid oklch(0.55 0 0) !important;
        box-sizing: border-box;
      }
      /* Smoke text — snippet rendering fix */
      .snippet-preview .smoke-text {
        text-shadow: none !important;
        -webkit-text-stroke: 0 !important;
        filter:
          drop-shadow(0.06em 0 0 oklch(0.65 0.18 85 / .9))
          drop-shadow(-0.06em 0 0 oklch(0.65 0.18 85 / .9))
          drop-shadow(0 0.06em 0 oklch(0.65 0.18 85 / .9))
          drop-shadow(0 -0.06em 0 oklch(0.65 0.18 85 / .9));
      }
      /* Gradient text — snippet compatibility */
      .snippet-preview :is(
        .moon-text,
        .gold-text,
        .silver-text,
        .hex-aurora,
        .hex-aurora-static,
        .hex-aurora-up,
        .hex-aurora-up-static
      ) {
        background: none !important;
        -webkit-background-clip: border-box !important;
        background-clip: border-box !important;
        -webkit-text-fill-color: currentColor !important;
        -webkit-text-stroke: 0 !important;
        text-stroke: 0 !important;
        animation: none !important;
      }

      /* Moon */
      .snippet-preview .moon-text {
        color: #c5dfed !important;
        filter:
          drop-shadow(0 0 1px #527e99)
          drop-shadow(0 0 3px #527e99);
      }

      /* Gold */
      .snippet-preview .gold-text {
        color: #d4af37 !important;
      }

      /* Silver */
      .snippet-preview .silver-text {
        color: #c0c0c0 !important;
      }
      /* Custom Hex Aurora */
      .snippet-preview :is(
        .hex-aurora,
        .hex-aurora-static,
        .hex-aurora-up,
        .hex-aurora-up-static
      ) {
        color: var(--ha-c2, #8ccfc2) !important;
      }

      /* Keep captures consistent with the reader's text color preference. */
      [data-ws-no-text-color] .snippet-preview :is(
        .smoke-text,
        .moon-text,
        .gold-text,
        .silver-text,
        .hex-aurora,
        .hex-aurora-static,
        .hex-aurora-up,
        .hex-aurora-up-static
      ) {
        color: inherit !important;
        filter: none !important;
      }

      /* Preserve decorative moons and stars */
      .snippet-preview :is(
        .moon-text,
        .gold-text,
        .silver-text
      )::before,
      .snippet-preview :is(
        .moon-text,
        .gold-text,
        .silver-text
      )::after {
        animation: none !important;
        -webkit-text-fill-color: currentColor !important;
      }
      .snippet-preview .moon-text::before,
      .snippet-preview .moon-text::after {
        animation: none !important;
      }
      /* hex-outline keeps its text-stroke */
      .snippet-preview .hex-outline { text-shadow: none !important; }

      /* glow text -> drop-shadow */
      .snippet-preview .black-window { text-shadow: none !important; }
      .snippet-preview .black-window p {
        filter: drop-shadow(0 0 6px oklch(0.95 0 0 / 0.55)) drop-shadow(0 0 12px oklch(0.95 0 0 / 0.25));
      }
      .snippet-preview .braun-screen { text-shadow: none !important; }
      .snippet-preview .braun-screen p {
        filter: drop-shadow(0 0 4px oklch(0.95 0 0 / 0.35)) drop-shadow(0 0 10px oklch(0.95 0 0 / 0.12));
      }

      /* window shadows -> outline / drop-shadow */
      .snippet-preview .wiki-window,
      .snippet-preview .record-window,
      .snippet-preview .plain-window,
      .snippet-preview .followup-window {
        box-shadow: none !important;
        filter: drop-shadow(0 4px 12px oklch(0 0 0 / 0.35));
      }
      .snippet-preview .bare-window { box-shadow: none !important; }
      .snippet-preview .note-window {
        box-shadow: none !important;
        filter: drop-shadow(-4px 4px 0 oklch(0.75 0.12 90)) drop-shadow(0 4px 12px oklch(0 0 0 / 0.12));
      }
      .snippet-preview .sticky-window {
        box-shadow: none !important;
        filter: drop-shadow(-3px 3px 0 oklch(0.75 0.12 90)) drop-shadow(0 4px 12px oklch(0 0 0 / 0.12));
      }
      .snippet-preview .paper-boat { /* already raster-safe */ }
      .snippet-preview .black-window { box-shadow: none !important; }
      .snippet-preview .braun-screen {
        box-shadow: none !important;
        border-color: oklch(0.3 0.02 50);
      }
      .snippet-preview .sms-window.sms-window {
        box-shadow: none !important;
        outline: 6px solid oklch(0.3 0 0);
        overflow: visible !important;
      }
      .snippet-preview .sms-window.sms-window::before {
        content: "";
        position: absolute;
        inset: -8px;
        border: 2px solid oklch(0.35 0 0);
        border-radius: 20px;
        pointer-events: none;
      }

      /* reader.css windows */
      body .snippet-preview .debut-window.debut-window {
        box-shadow: none !important;
        filter: drop-shadow(0 0 8px rgba(255,255,255,.3)) drop-shadow(0 0 16px rgba(170,210,255,.18));
      }
      body .snippet-preview .debut-window.debut-window .debut-window-title {
        box-shadow: none !important;
        filter: drop-shadow(0 0 6px rgba(255,255,255,.3));
      }
      body .snippet-preview .debut-alert.debut-alert {
        box-shadow: none !important;
        filter: drop-shadow(0 0 8px rgba(255,50,80,.45)) drop-shadow(0 0 16px rgba(255,50,80,.2));
      }
      body .snippet-preview .debut-achievement {
        box-shadow: none !important;
        filter: drop-shadow(0 0 8px rgba(100,160,255,.35)) drop-shadow(0 0 16px rgba(100,160,255,.18));
      }
      body .snippet-preview .debut-achievement-list {
        box-shadow: none !important;
        filter: drop-shadow(0 0 6px rgba(100,160,255,.25));
      }
      body .snippet-preview .debut-achievement-sub-left,
      body .snippet-preview .debut-achievement-sub-right,
      body .snippet-preview .alert-sub-left,
      body .snippet-preview .alert-sub-right { box-shadow: none !important; }
      body .snippet-preview .alert-window.alert-window {
        box-shadow: none !important;
        outline: 6px solid oklch(0.75 0 0);
        border: 2px solid oklch(0.4 0 0);
        overflow: visible !important;
      }
      body .snippet-preview .alert-window.alert-window::before {
        content: "";
        position: absolute;
        inset: -8px;
        border: 2px solid oklch(0.4 0 0);
        border-radius: 20px;
        pointer-events: none;
      }
      .snippet-preview .fn-tip { box-shadow: none !important; }
    `;
    styleEl.textContent = readerCss + "\n" + readerWindowsCss + "\n" + `
      .snippet-preview { --text-gutter: 0px; --window-gutter: 0px; }
      .snippet-preview > .snippet-content { display: flow-root; }
      .snippet-preview > .snippet-content > :first-child${notPadded} { margin-top: 0 !important; }
      .snippet-preview > .snippet-content > :last-child${notPadded} { margin-bottom: 0 !important; }
      /* Balance text-line leading against a final box, with or without a footer. */
      .snippet-preview:has(> .snippet-content > p:first-child):has(> .snippet-content > div:last-child${notPadded}) {
        --snippet-edge-leading: max(0px, (var(--chapter-lh, 1.8) - 1) * var(--chapter-size, 18px) * .5);
      }
      .snippet-preview:has(> .snippet-content:last-child) {
        padding-bottom: calc(1.25em + var(--snippet-edge-leading, 0px)) !important;
      }
      .snippet-preview p { margin-bottom: 1.1em; }
      .snippet-preview p:last-child { margin-bottom: 0; }
      :where(.snippet-preview) .text-faded { opacity: 0.35; }
      ${windowCss}
      ${winPins}
      ${rasterSafeCss}
    `;
    // The SVG export has no body ancestor, so preserve oct variables that its
    // border pseudo-elements would otherwise lose when the CSS is cloned.
    const octProperties = ["--oct-cut", "--debut-oct-corner", "--debut-oct-background", "--debut-oct-border", "--debut-oct-inner-border", "--debut-oct-glow", "--debut-oct-inset-glow"];
    for (const el of snippetPreviewEl.querySelectorAll<HTMLElement>(".debut-window-oct")) {
      // A selection starting inside the window can omit its empty frame.
      if (!el.querySelector(":scope > .debut-window-frame")) {
        el.insertAdjacentHTML("afterbegin", '<div class="debut-window-frame" aria-hidden="true"><span class="debut-window-surface"></span></div>');
      }
      for (const prop of octProperties) el.style.removeProperty(prop);
      const style = getComputedStyle(el);
      const values = octProperties.map((prop) => ({ prop, value: style.getPropertyValue(prop) }));
      for (const { prop, value } of values) {
        if (value) el.style.setProperty(prop, value);
      }
    }
    // Refresh computed layout without replacing Svelte-managed nodes.
    void snippetPreviewEl.offsetHeight;
    // Belt and braces: these three windows get all of their spacing from padding, and
    // they're the only windows with no other visual treatment.
    for (const el of snippetPreviewEl.querySelectorAll<HTMLElement>(".padding-window, .braun-tv-text, .braun-doll-text")) {
      const padding = el.matches(".braun-tv-text.nosp") ? "0" : "1em";
      el.style.setProperty("padding-top", padding, "important");
      el.style.setProperty("padding-bottom", padding, "important");
    }
  }

  // Cap canvas area for iOS.
  const MAX_CANVAS_AREA = 16_000_000;
  function snippetPixelRatio(el: HTMLElement, desired = 2): number {
    const rect = el.getBoundingClientRect();
    const area = Math.max(1, rect.width) * Math.max(1, rect.height);
    if (!area) return desired;
    return Math.max(1, Math.min(desired, Math.sqrt(MAX_CANVAS_AREA / area)));
  }

  // Uniform pixels mean an empty raster; tainted canvases can't be read.
  function canvasIsBlank(canvas: HTMLCanvasElement): boolean {
    if (!canvas.width || !canvas.height) return true;
    try {
      const sample = document.createElement("canvas");
      sample.width = 32;
      sample.height = 32;
      const ctx = sample.getContext("2d");
      if (!ctx) return false;
      ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
      const { data } = ctx.getImageData(0, 0, sample.width, sample.height);
      for (let i = 4; i < data.length; i += 4) {
        if (
          Math.abs(data[i] - data[0]) > 2 ||
          Math.abs(data[i + 1] - data[1]) > 2 ||
          Math.abs(data[i + 2] - data[2]) > 2 ||
          Math.abs(data[i + 3] - data[3]) > 2
        ) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  let snippetRendering = false;

  async function renderSnippet() {
    if (!snippetOuterEl || snippetRendering ||
        !modals.snippet?.open) return;

    snippetRendering = true;
    snippetImageUrl = "";
    snippetBlob = null;
    snippetActionError = "";
    snippetLoading = true;
    snippetError = "";
    await tick();

    try {
      await document.fonts.ready;
      // Load off-screen illustrations before measuring and capturing the snippet.
      const images = Array.from(snippetOuterEl.querySelectorAll<HTMLImageElement>("img"));
      await Promise.all(images.map(async (img) => {
        img.loading = "eager";
        await img.decode();
      }));
      const imageSources = images.map((img) => img.currentSrc || img.src);
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const warmImageCapture = isIOS && imageSources.some((src) => !snippetWarmedImages.has(src));
      const readerBgEl = document.querySelector<HTMLElement>(".bg-base-100");
      const bg = readerBgEl ? getComputedStyle(readerBgEl).backgroundColor : "#0d0d0d";
      const options = {
        pixelRatio: snippetPixelRatio(snippetOuterEl, 2),
        backgroundColor: bg,
        style: { borderRadius: "0" },
      };

      let canvas = await toCanvas(snippetOuterEl, options);
      if (warmImageCapture || canvasIsBlank(canvas)) {
        // Safari can omit an illustration on its first SVG capture even after decode().
        // Release the discarded raster before making the one permitted retry.
        canvas.width = 0;
        canvas.height = 0;
        await new Promise<void>((resolve) => setTimeout(resolve, 150));
        canvas = await toCanvas(snippetOuterEl, options);
      }
      if (canvasIsBlank(canvas)) {
        canvas.width = 0;
        canvas.height = 0;
        snippetImageUrl = "";
        snippetError = "The capture came out empty. Please try again.";
        return;
      }
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Couldn't prepare the snippet image.")), "image/png");
      });
      canvas.width = 0;
      canvas.height = 0;
      if (!modals.snippet?.open) return;

      snippetBlob = blob;
      snippetImageUrl = URL.createObjectURL(blob);
      for (const src of imageSources) snippetWarmedImages.add(src);
    } catch (e) {
      console.error("Failed to render snippet:", e);
      snippetImageUrl = "";
      snippetError = e instanceof Error ? e.message : "Failed to render snippet.";
    } finally {
      snippetRendering = false;
      snippetLoading = false;
    }
  }

  function onSnippetToggle() {
    snippetCopied = false;
    renderSnippet();
  }

  async function copySnippet() {
    if (!snippetImageUrl || !snippetBlob) return;
    snippetCopied = false;
    snippetActionError = "";
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
      snippetActionError = "Image copying isn't available here. Try Save, or press and hold the preview.";
      return;
    }
    try {
      // Keep the clipboard write inside the click gesture, including on Safari.
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": snippetBlob }),
      ]);
      snippetCopied = true;
      setTimeout(() => { snippetCopied = false; }, 2000);
    } catch (e) {
      console.error("Failed to copy snippet:", e);
      snippetActionError = "Couldn't copy the image. Try Save, or press and hold the preview.";
    }
  }

  async function downloadSnippet() {
    if (!snippetImageUrl || !snippetBlob) return;

    snippetActionError = "";

    const isIOS =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" &&
        navigator.maxTouchPoints > 1);

    if (isIOS && navigator.share && navigator.canShare) {
      const file = new File(
        [snippetBlob],
        "snippet.png",
        { type: "image/png" }
      );

      if (navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (e) {
          if (e instanceof Error &&
              e.name === "AbortError") return;

          console.warn("Image sharing failed:", e);
        }
      }
    }

    // Standard download fallback
    const link = document.createElement("a");
    link.download = "snippet.png";
    link.href = snippetImageUrl;
    link.hidden = true;

    (modals.snippet ?? document.body).appendChild(link);
    link.click();
    link.remove();
  }

  // --- Constants: Themes ---
  const PRIORITY_THEMES = ["ireum-pages", "sunset", "scp-foundation", "scp-foundation-dark", "light", "retro", "night", "business", "cupcake", "black"];
  const ALL_THEMES = [
    "ireum-pages",
    "sunset", "scp-foundation", "scp-foundation-dark", "light", "dark", "cupcake", "bumblebee", "emerald", "corporate",
    "synthwave", "retro", "cyberpunk", "valentine", "halloween", "garden",
    "forest", "aqua", "lofi", "pastel", "fantasy", "wireframe", "black",
    "luxury", "dracula", "cmyk", "autumn", "business", "acid", "lemonade",
    "night", "coffee", "winter", "dim", "nord",
  ];
  const MISC_THEMES = ALL_THEMES.filter((t) => !PRIORITY_THEMES.includes(t));

  // --- Constants: Fonts ---
  const BOOK_FONTS = ["Alegreya", "Bookerly", "Libron", "Roboto", "monospace", "Merriweather"];
  const SYSTEM_FONTS = [
    "EB Garamond", "Crimson Pro", "Georgia", "Verdana", "Arial", "sans-serif",
    "Times New Roman", "serif", "Helvetica", "Tahoma", "system-ui",
    "Trebuchet MS", "Courier New",
  ];

  // --- Logic: Derivations ---
  function tlDir(book: string, tl: string): string {
    if (book === "debut" && tl === "debutplaintxt") return "DebutPlainTxt";
    if (book === "debut" && tl === "debutformatted") return "DebutFormatted";
    if (book === "debut" && tl === "español") return "Español";
    if (book === "gsgw" && tl === "mtl") return "MTL";
    return tl;
  }
  // Automatically updates the list whenever searchQuery or selectedTL changes
  const chapterList = $derived.by(() => {
    const chapters: Chapter[] = bookData[bookSlug]?.[navState.selectedTL] || [];
    const q = navState.searchQuery.toLowerCase();
    return chapters.filter(
      (ch) => ch.title.toLowerCase().includes(q) || ch.slug.toString().includes(q)
    );
  });

  const totalAllChapters = $derived(
    Object.values(bookData[bookSlug] || {}).reduce((sum: number, tl: any) => sum + tl.length, 0)
  );
  const totalCurrentTL = $derived(
    (bookData[bookSlug]?.[navState.selectedTL] || []).length
  );
  const isSearching = $derived(navState.searchQuery.trim().length > 0);

  let contentMatches = $state<Map<string, ContentMatch>>(new Map());
  let isSearchingContent = $state(false);
  let contentSearchAbort: AbortController | null = null;
  let contentSearchTimeout: ReturnType<typeof setTimeout> | null = null;

  const isTempBook = $derived(bookSlug === "uder" || bookSlug === "manwha");

  const displayList = $derived.by(() => {
    if (!isSearching) return chapterList;
    const seen = new Set(chapterList.map((c) => c.slug.toString()));
    const allChapters: Chapter[] = bookData[bookSlug]?.[navState.selectedTL] || [];
    const extra: Chapter[] = [];
    for (const slug of contentMatches.keys()) {
      if (!seen.has(slug)) {
        const ch = allChapters.find((c) => c.slug.toString() === slug);
        if (ch) extra.push(ch);
      }
    }
    return [...chapterList, ...extra];
  });

  $effect(() => {
    const q = navState.searchQuery;
    const chapters: Chapter[] = bookData[bookSlug]?.[navState.selectedTL] || [];
    const titleSlugMatches = chapters.filter(
      (ch) => ch.title.toLowerCase().includes(q.toLowerCase()) || ch.slug.toString().includes(q)
    );
    if (contentSearchAbort) contentSearchAbort.abort();
    if (contentSearchTimeout) clearTimeout(contentSearchTimeout);
    contentMatches = new Map();
    isSearchingContent = false;

    if (q.length >= 3 && titleSlugMatches.length < 3 && !isTempBook) {
      const timeout = setTimeout(() => {
        contentSearchAbort = new AbortController();
        isSearchingContent = true;
        searchChapterContent(
          q, chapters, titleSlugMatches, bookSlug, navState.selectedTL,
          (matches) => { contentMatches = matches; },
          () => { isSearchingContent = true; },
          () => { isSearchingContent = false; },
          contentSearchAbort.signal,
        );
      }, 500);
      contentSearchTimeout = timeout;
    }
    return () => {
      if (contentSearchAbort) contentSearchAbort.abort();
      if (contentSearchTimeout) clearTimeout(contentSearchTimeout);
    };
  });

  // --- UI Actions ---
  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      // Close all modals before entering fullscreen for a cleaner transition
      modals.chapter?.close();
      modals.settings?.close();
      modals.edit?.close();
      document.documentElement.requestFullscreen().then(() => {
        (screen.orientation as { lock?: (o: string) => Promise<void>; unlock?: () => void } | null)?.lock?.("portrait").catch(() => {});
      }).catch(console.error);
    } else {
      document.exitFullscreen().then(() => {
        screen.orientation?.unlock?.();
      }).catch(console.error);
    }
  }
  const openTOC = () => {
    modals.chapter?.showModal();
    setTimeout(() => {
      modals.chapter
        ?.querySelector(".ch-active")
        ?.scrollIntoView({ block: "center" });
      (modals.chapter?.querySelector("input[type=search]") as HTMLInputElement)?.blur();
    }, 0);
  };
  
  const openSettings = () => modals.settings?.showModal();
  const openEdit = () => modals.edit?.showModal();
  const openAltText = () => modals.altText?.showModal();
</script>

<!-- --- Navbar View --- -->
  {#if prefs.config.navbarVisible}
    <nav
    class="w-full bg-base-100/80 backdrop-blur-md border-b border-base-content/5 z-50 relative {prefs.config.navbarSticky ? 'sticky top-0' : ''}"
  >
    <!-- Mobile: 3-column layout -->
    <div class="flex sm:hidden items-center justify-between px-1 h-12 gap-0.5 overflow-x-auto [&::-webkit-scrollbar]:hidden">
      <!-- Left: Navigation -->
      <div class="flex items-center gap-0.5 shrink-0">
        <a
          href="/book/{bookSlug}"
          class="btn btn-ghost btn-sm btn-square rounded-xl"
          aria-label="Home"
        >
          <Icon icon="material-symbols:home-outline-rounded" class="size-5" />
        </a>
        <a
          href={currentIndex > 0 ? `/read/${bookSlug}/${currentTL}/${chaptersForTL[currentIndex - 1].slug}` : `/book/${bookSlug}`}
          class="btn btn-ghost btn-sm btn-square rounded-xl {currentIndex <= 0 ? 'opacity-40' : ''}"
          aria-label={currentIndex > 0 ? "Previous Chapter" : "Home"}
        >
          <Icon icon="mage:previous" class="size-5" />
        </a>
        <button
          onclick={() => {
            if (currentIndex < totalChapters - 1) {
              goto(`/read/${bookSlug}/${currentTL}/${chaptersForTL[currentIndex + 1].slug}`);
            } else {
              nextInfoDialog?.showModal();
            }
          }}
          class="btn btn-ghost btn-sm btn-square rounded-xl"
          aria-label="Next Chapter"
        >
          <Icon icon="mage:next" class="size-5" />
        </button>
      </div>

      <!-- Center: Contents -->
      <button onclick={openTOC} class="btn btn-outline btn-sm rounded-xl gap-1 px-2 shrink-0">
        <Icon icon="lucide:table-of-contents" class="size-4" />
        <span class="text-[11px] font-semibold">Contents</span>
      </button>

      <!-- Right: Actions -->
      <div class="flex items-center gap-0.5 shrink-0">
        <button
          onclick={() => document.getElementById("comments")?.scrollIntoView({ behavior: "smooth" })}
          class="btn btn-ghost btn-sm btn-square rounded-xl"
          aria-label="Comments"
        >
          <Icon icon="iconamoon:comment" class="size-5" />
        </button>
        {#if bookSlug === "gsgw" || bookSlug === "debut"}
          <button onclick={handleCapture} class="btn btn-ghost btn-sm btn-square rounded-xl" aria-label="Capture snippet">
            <Icon icon="mdi:camera-outline" class="size-5" />
          </button>
        {/if}
        <button onclick={openEdit} class="btn btn-ghost btn-sm btn-square rounded-xl" aria-label="Edit">
          <Icon icon="material-symbols:edit-outline-rounded" class="size-5" />
        </button>
        <button onclick={openSettings} class="btn btn-ghost btn-sm btn-square rounded-xl" aria-label="Settings">
          <Icon icon="material-symbols:settings-outline-rounded" class="size-5" />
        </button>
      </div>
    </div>

    <!-- Desktop: centered row with tooltips (original feel) -->
    <div class="hidden sm:flex items-center justify-center gap-2 h-12">
      <div class="tooltip tooltip-bottom" data-tip="Home (H)">
        <a href="/book/{bookSlug}" class="btn btn-ghost btn-sm btn-square rounded-xl" aria-label="Home">
          <Icon icon="material-symbols:home-outline-rounded" class="size-6" />
        </a>
      </div>

      <div class="tooltip tooltip-bottom" data-tip="Previous (P)">
        <a
          href={currentIndex > 0 ? `/read/${bookSlug}/${currentTL}/${chaptersForTL[currentIndex - 1].slug}` : '#'}
          class="btn btn-ghost btn-sm btn-square rounded-xl {!currentIndex ? 'opacity-20 pointer-events-none' : ''}"
          aria-label="Previous Chapter"
        >
          <Icon icon="mage:previous" class="size-5" />
        </a>
      </div>

      <div class="tooltip tooltip-bottom" data-tip="Comments (C)">
        <button
          onclick={() => document.getElementById("comments")?.scrollIntoView({ behavior: "smooth" })}
          class="btn btn-ghost btn-sm btn-square rounded-xl"
          aria-label="Comments"
        >
          <Icon icon="iconamoon:comment" class="size-6" />
        </button>
      </div>

      <div class="tooltip tooltip-bottom" data-tip="Next (N)">
        <button
          onclick={() => {
            if (currentIndex < totalChapters - 1) {
              goto(`/read/${bookSlug}/${currentTL}/${chaptersForTL[currentIndex + 1].slug}`);
            } else {
              nextInfoDialog?.showModal();
            }
          }}
          class="btn btn-ghost btn-sm btn-square rounded-xl"
          aria-label="Next Chapter"
        >
          <Icon icon="mage:next" class="size-5" />
        </button>
      </div>

      <div class="w-px h-4 bg-base-content/10 mx-1"></div>

      <div class="tooltip tooltip-bottom" data-tip="Table of Contents (T)">
      <button onclick={openTOC} class="btn btn-outline btn-sm rounded-xl gap-1.5 px-3">
          <Icon icon="lucide:table-of-contents" class="size-5" />
          <span class="text-xs font-semibold">Contents</span>
        </button>
      </div>

      <div class="w-px h-4 bg-base-content/10 mx-1"></div>

      {#if bookSlug === "gsgw" || bookSlug === "debut"}
        <div class="tooltip tooltip-bottom" data-tip="Capture text snippet">
          <button onclick={handleCapture} class="btn btn-ghost btn-sm btn-square rounded-xl" aria-label="Capture snippet">
            <Icon icon="mdi:camera-outline" class="size-6" />
          </button>
        </div>
      {/if}

      <div class="tooltip tooltip-bottom" data-tip="Edit (E)">
        <button onclick={openEdit} class="btn btn-ghost btn-sm btn-square rounded-xl" aria-label="Edit">
          <Icon icon="material-symbols:edit-outline-rounded" class="size-6" />
        </button>
      </div>

      <div class="tooltip tooltip-bottom" data-tip="Settings (S)">
        <button onclick={openSettings} class="btn btn-ghost btn-sm btn-square rounded-xl" aria-label="Settings">
          <Icon icon="material-symbols:settings-outline-rounded" class="size-6" />
        </button>
      </div>
    </div>
  </nav>
{:else}
  <!-- Mini Fab button when navbar is hidden -->
  <button
    class="fixed top-4 right-4 z-50 btn btn-circle btn-ghost bg-base-100/80 backdrop-blur-md shadow-lg border border-base-content/10"
    onclick={() => (prefs.config.navbarVisible = true)}
  >
    <Icon icon="material-symbols:menu-rounded" class="size-6" />
  </button>
{/if}

<!-- --- Book-specific reference panels --- -->
{#if prefs.config.referenceVisible}
  {#if bookSlug === "gsgw"}
    <ReferencePanel {currentChapter} bind:referenceVisible={prefs.config.referenceVisible} />
  {:else if bookSlug === "debut"}
    <DebutReferencePanel {currentChapter} bind:referenceVisible={prefs.config.referenceVisible} />
  {/if}
{/if}

<!-- --- Modal: Table of Contents --- -->
<dialog bind:this={modals.chapter} class="modal modal-bottom sm:modal-middle">
  <div class="modal-box bg-base-100 p-0 rounded-t-2xl sm:rounded-box max-h-[80vh] flex flex-col shadow-2xl overflow-hidden">
    <div class="relative">
      <div class="absolute inset-0 bg-gradient-to-br from-primary/5 via-transparent to-secondary/5"></div>
      <div class="relative sticky top-0 z-10 bg-base-100/95 backdrop-blur border-b border-base-content/10">
        <div class="flex items-center justify-between px-5 pt-4 pb-3">
          <span class="font-bold text-lg text-primary flex items-center gap-2"><Icon icon="lucide:table-of-contents" class="size-5" /> Contents</span>
          <span class="text-xs font-mono text-base-content/30">
            {#if isSearching}
              {displayList.length} found
            {:else}
              {totalCurrentTL}/{totalAllChapters} chapters
            {/if}
          </span>
        </div>
        <div class="flex gap-2 px-5 pb-4 flex-wrap">
          <input
            type="search"
            bind:value={navState.searchQuery}
            placeholder="Search..."
            class="input input-bordered input-sm shrink rounded-full focus:input-primary min-w-0 flex-[2]"
          />
          <select
            class="select select-bordered select-sm rounded-full focus:select-primary flex-1 min-w-[7rem]"
            bind:value={navState.selectedTL}
          >
            {#each Object.keys(bookData[bookSlug] || {}) as tl}
              <option value={tl}>{tl.toUpperCase()}</option>
            {/each}
          </select>
        </div>
      </div>
    </div>

    <div class="overflow-y-auto overscroll-contain p-2">
      {#if isSearchingContent}
        <div class="flex items-center gap-2 px-3 py-2 text-xs text-base-content/50">
          <span class="loading loading-spinner loading-xs"></span>
          Searching chapter content...
        </div>
      {/if}
      {#each displayList as ch, i}
        {@const isActive = readerState.ch_meta.slug == ch.slug}
        {@const contentMatch = contentMatches.get(ch.slug.toString())}
        <a
          href="/read/{bookSlug}/{navState.selectedTL}/{ch.slug}"
          class="flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all duration-150 {isActive ? 'ch-active bg-primary/10 ring-1 ring-primary/20' : 'hover:bg-base-200/60'}"
          onclick={() => modals.chapter?.close()}
        >
          <span class="shrink-0 w-7 h-7 rounded-lg flex items-center justify-center text-xs font-mono font-bold {isActive ? 'bg-primary text-primary-content' : 'bg-base-200 text-base-content/40'}">
            {ch.slug}
          </span>
          <span class="truncate text-base {isActive ? 'text-primary' : 'text-base-content/70'}">{ch.title}</span>
          {#if (bookSlug === "gsgw" || bookSlug === "debut") && ch.illustration}
            <IllustrationIcon class="size-4 shrink-0 {isActive ? 'text-primary' : 'text-base-content/70'}" />
          {/if}
          {#if isActive}
            <Icon icon="mdi:play-circle" class="size-4 shrink-0 text-primary/50" />
          {/if}
        </a>
        {#if contentMatch}
          <button
            type="button"
            class="ml-10 mr-2 mb-2 mt-0.5 px-3 py-2 rounded-lg bg-base-200/40 border border-base-content/5 block transition-colors text-left cursor-pointer hover:bg-base-200/60"
            onclick={(e) => {
              e.stopPropagation();
              storeSnippetTarget(contentMatch.snippet, navState.searchQuery);
              window.location.href = `/read/${bookSlug}/${navState.selectedTL}/${ch.slug}`;
            }}
          >
            <p class="text-[11px] leading-[1.7] text-base-content/50 whitespace-pre-line [&_strong]:text-base-content/65 [&_strong]:font-semibold [&_em]:italic [&_em]:text-base-content/50 [&_u]:decoration-base-content/25">{@html renderSearchSnippet(contentMatch.snippet, navState.searchQuery)}</p>
          </button>
        {/if}
      {/each}
      {#if displayList.length === 0}
        <div class="py-12 text-center">
          <Icon icon="mdi:magnify-close" class="size-8 mx-auto mb-2 text-base-content/20" />
          <p class="text-sm text-base-content/40">No chapters found</p>
        </div>
      {/if}
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<!-- --- Modal: Settings --- -->
<dialog bind:this={modals.settings} class="modal sm:modal-middle modal-bottom">
  <div class="modal-box bg-base-100 p-0 rounded-box shadow-2xl overflow-hidden">
    <div class="relative">
      <div class="absolute inset-0 bg-gradient-to-br from-primary/5 via-transparent to-secondary/5"></div>
      <div class="relative flex justify-between items-center px-6 py-4 border-b border-base-content/10">
        <span class="font-bold text-lg flex items-center gap-2 text-primary">
          <Icon icon="material-symbols:settings-outline-rounded" /> Settings
        </span>
        <div class="flex gap-2">
          <button class="btn btn-sm btn-ghost text-error rounded-full" onclick={() => prefs.reset()}>Reset</button>
          <form method="dialog">
            <button class="btn btn-sm btn-circle btn-ghost" aria-label="Close">
              <Icon icon="mdi:close" class="size-4" />
            </button>
          </form>
        </div>
      </div>
    </div>

    <div class="overflow-y-auto overscroll-contain max-h-[70vh]">
      <div class="p-5 space-y-6">
        <!-- Appearance -->
        <div class="rounded-2xl bg-base-200/40 border border-base-content/5 p-4 space-y-4">
          <div class="flex items-center gap-2">
            <Icon icon="mdi:palette-outline" class="size-4 text-primary/60" />
            <span class="text-xs font-bold uppercase tracking-widest text-base-content/40">Appearance</span>
          </div>

          <div class="form-control gap-1.5">
            <label class="label-text text-xs font-medium">Theme</label>
            <select class="select select-bordered select-sm w-full rounded-xl" bind:value={prefs.config.theme}>
              <optgroup label="Recommended">
                {#each PRIORITY_THEMES as t}
                  <option value={t}>{t === "ireum-pages" ? "Ireum Pages" : t === "scp-foundation" ? "SCP Foundation" : t === "scp-foundation-dark" ? "SCP Foundation Dark" : t.charAt(0).toUpperCase() + t.slice(1)}</option>
                {/each}
              </optgroup>
              <optgroup label="Other">
                {#each MISC_THEMES as t}
                  <option value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
                {/each}
              </optgroup>
            </select>
          </div>

          <div class="form-control gap-1.5">
            <label class="label-text text-xs font-medium">Font</label>
            <select class="select select-bordered select-sm w-full rounded-xl" bind:value={prefs.config.font}>
              {#each [BOOK_FONTS, SYSTEM_FONTS] as group, i}
                <optgroup label={i === 0 ? "Book Fonts" : "System Fonts"}>
                  {#each group as f}
                    <option value={f} style="font-family: {f}">{f}</option>
                  {/each}
                </optgroup>
              {/each}
            </select>
          </div>

          <div class="flex items-center justify-between gap-3">
            <span class="min-w-0 truncate text-sm font-medium">Twitter (X) Illustrations</span>
            <div class="flex items-center gap-2">
              <div class="flex shrink-0 rounded-full bg-base-100 p-0.5 ring-1 ring-base-content/10">
                {#each ["default", "minimal", "off"] as style}
                  <button
                    class="rounded-full px-3 py-1 text-xs font-semibold transition-colors {prefs.config.illustrationStyle === style ? 'bg-primary text-primary-content shadow-sm' : 'text-base-content/50 hover:text-base-content'}"
                    onclick={() => (prefs.config.illustrationStyle = style)}
                  >
                    {style.charAt(0).toUpperCase() + style.slice(1)}
                  </button>
                {/each}
              </div>
              <button
                class="shrink-0 rounded-md p-1.5 transition-colors text-base-content/30 hover:text-base-content/70"
                title="Illustration settings"
                aria-label="Illustration settings"
                onclick={() => modals.artists?.showModal()}
              >
                <Icon icon="mdi:cog-outline" class="size-4" />
              </button>
            </div>
          </div>
        </div>

        <!-- Readability -->
        <div class="rounded-2xl bg-base-200/40 border border-base-content/5 p-4 space-y-4">
          <div class="flex items-center gap-2">
            <Icon icon="mdi:text-box-outline" class="size-4 text-primary/60" />
            <span class="text-xs font-bold uppercase tracking-widest text-base-content/40">Readability</span>
          </div>

          <div class="grid grid-cols-2 gap-4">
            <div class="form-control gap-1.5">
              <label class="label-text text-xs font-medium flex justify-between">
                <span>Size</span>
                <span class="text-base-content/30 font-mono">{prefs.config.fontSize}px</span>
              </label>
              <input type="range" min="12" max="32" class="range range-xs range-primary" bind:value={prefs.config.fontSize} />
            </div>
            <div class="form-control gap-1.5">
              <label class="label-text text-xs font-medium flex justify-between">
                <span>Height</span>
                <span class="text-base-content/30 font-mono">{prefs.config.lineHeight}</span>
              </label>
              <input type="range" min="1.2" max="2.5" step="0.1" class="range range-xs range-secondary" bind:value={prefs.config.lineHeight} />
            </div>
          </div>

          <div class="form-control gap-1.5">
            <label class="label-text text-xs font-medium">Alignment</label>
            <div class="join w-full">
              {#each ["left", "center", "right", "justify"] as align}
                <button
                  class="join-item btn btn-xs grow rounded-xl {prefs.config.textAlign === align ? 'btn-primary' : 'btn-ghost bg-base-200'}"
                  onclick={() => (prefs.config.textAlign = align)}
                >
                  <Icon icon="material-symbols:format-align-{align}" />
                </button>
              {/each}
            </div>
          </div>
          <div class="grid grid-cols-2 gap-2">
            {#if (bookSlug === "gsgw" || bookSlug === "debut") && alttextData.variants.length > 0}
              <button class="btn btn-outline btn-primary btn-sm rounded-xl gap-2" onclick={() => { modals.settings?.close(); modals.altText?.showModal(); }}>
                <Icon icon="material-symbols:translate" class="size-4" /> Alt Text
              </button>
            {/if}
            <button class="btn btn-outline btn-secondary btn-sm rounded-xl gap-2" onclick={() => { modals.settings?.close(); modals.windowSettings?.showModal(); }}>
              <Icon icon="material-symbols:window-outline" class="size-4" /> Window Settings
            </button>
          </div>
        </div>

        <!-- Display -->
        <div class="rounded-2xl bg-base-200/40 border border-base-content/5 p-4 space-y-3">
          <div class="flex items-center gap-2">
            <Icon icon="mdi:fullscreen-outline" class="size-4 text-primary/60" />
            <span class="text-xs font-bold uppercase tracking-widest text-base-content/40">Display</span>
          </div>
          <button class="btn btn-outline btn-primary btn-sm w-full rounded-xl gap-2" onclick={toggleFullscreen}>
            <Icon icon="material-symbols:fullscreen" class="size-4" /> Toggle Fullscreen
          </button>
          <label class="flex items-center justify-between cursor-pointer">
            <span class="text-sm">Sticky navbar</span>
            <input type="checkbox" class="toggle toggle-primary toggle-sm" bind:checked={prefs.config.navbarSticky} />
          </label>
          <label class="flex items-center justify-between cursor-pointer">
            <span class="text-sm">Show navbar</span>
            <input type="checkbox" class="toggle toggle-primary toggle-sm" bind:checked={prefs.config.navbarVisible} />
          </label>
          {#if bookSlug === "gsgw" || bookSlug === "debut"}
            <label class="flex items-center justify-between cursor-pointer">
              <span class="text-sm">Show Reference panel</span>
              <input type="checkbox" class="toggle toggle-primary toggle-sm" bind:checked={prefs.config.referenceVisible} />
            </label>
          {/if}
          <div class="form-control gap-1.5">
            <label class="label-text text-xs font-medium">Scroll Gradient</label>
            <div class="flex w-full rounded-full bg-base-100 p-0.5 ring-1 ring-base-content/10">
              {#each ["none", "low", "medium", "high"] as level}
                <button
                  class="flex-1 rounded-full px-3 py-1 text-xs font-semibold transition-colors {prefs.config.scrollGradient === level ? 'bg-primary text-primary-content shadow-sm' : 'text-base-content/50 hover:text-base-content'}"
                  onclick={() => (prefs.config.scrollGradient = level)}
                >
                  {level.charAt(0).toUpperCase() + level.slice(1)}
                </button>
              {/each}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<!-- --- Modal: Contribute --- -->
<dialog bind:this={modals.edit} class="modal modal-bottom sm:modal-middle">
  <div class="modal-box bg-base-100 p-0 rounded-box shadow-2xl overflow-hidden max-w-sm mx-auto">
    <div class="relative">
      <div class="absolute inset-0 bg-gradient-to-br from-primary/5 via-transparent to-secondary/5"></div>
      <div class="relative flex items-center justify-between px-6 py-4 border-b border-base-content/10">
        <span class="font-bold text-lg text-primary flex items-center gap-2">
          <Icon icon="material-symbols:edit-outline-rounded" class="size-5" /> Contribute
        </span>
        <form method="dialog">
          <button class="btn btn-sm btn-circle btn-ghost" aria-label="Close">
            <Icon icon="mdi:close" class="size-4" />
          </button>
        </form>
      </div>
    </div>
    <div class="p-5 space-y-3">
      <a href="https://github.com/EnderOksam/GSGW-Reader/blob/main/contributing.md" target="_blank" class="group flex items-center gap-4 p-4 rounded-2xl border border-base-content/5 bg-base-200/30 hover:bg-base-200/60 transition-colors">
        <div class="shrink-0 w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
          <Icon icon="mdi:book-open-page-variant" class="size-5 text-primary" />
        </div>
        <div class="min-w-0">
          <span class="block text-sm font-semibold">Read the Guide</span>
          <span class="block text-xs text-base-content/40 mt-0.5">Learn how to make edits to chapters</span>
        </div>

      </a>
      {#if editorHref}
        <a
          href={editorHref}
          class="group flex items-center gap-4 p-4 rounded-2xl border border-base-content/5 bg-base-200/30 hover:bg-base-200/60 transition-colors"
        >
          <div class="shrink-0 w-10 h-10 rounded-xl bg-secondary/10 flex items-center justify-center">
            <Icon icon="material-symbols:edit-outline-rounded" class="size-5 text-secondary" />
          </div>
          <div class="min-w-0">
            <span class="block text-sm font-semibold">Edit in Web Editor</span>
            <span class="block text-xs text-base-content/40 mt-0.5">Open this chapter in the built-in editor</span>
          </div>
        </a>
      {/if}
        <a
          href="https://github.com/EnderOksam/GSGW-Reader/blob/main/chapters/{bookSlug}/{tlDir(bookSlug, currentTL)}/{(Number(currentChapter) + (bookSlug === 'debut' ? 0 : 1)).toString().padStart(4, '0')}.md"
          target="_blank"
          rel="noopener noreferrer"
          class="group flex items-center gap-4 p-4 rounded-2xl border border-base-content/5 bg-base-200/30 hover:bg-base-200/60 transition-colors"
        >
          <div class="shrink-0 w-10 h-10 rounded-xl bg-secondary/10 flex items-center justify-center">
            <Icon icon="mdi:github" class="size-5 text-secondary" />
          </div>
          <div class="min-w-0">
            <span class="block text-sm font-semibold">Edit on GitHub</span>
            <span class="block text-xs text-base-content/40 mt-0.5">Make changes to this chapter</span>
          </div>
        </a>
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<!-- --- Modal: Alt Text --- -->
<dialog bind:this={modals.altText} class="modal modal-bottom sm:modal-middle">
  <div class="modal-box bg-base-100 p-0 rounded-t-2xl sm:rounded-box shadow-2xl overflow-hidden">
    <div class="relative">
      <div class="absolute inset-0 bg-gradient-to-br from-primary/8 via-transparent to-secondary/5"></div>
      <div class="relative flex justify-between items-center px-6 py-4 border-b border-base-content/10">
        <div class="flex items-center gap-2">
          <Icon icon="material-symbols:translate" class="size-5 text-primary" />
          <span class="font-bold text-lg text-primary">Alt Text</span>
        </div>
        <div class="flex items-center gap-2">
          <a
            href={`https://github.com/EnderOksam/GSGW-Reader/blob/main/chapters/${bookSlug}/${alttextFile}`}
            target="_blank"
            class="btn btn-ghost btn-xs rounded-lg gap-1 text-base-content/40 hover:text-primary"
          >
            <Icon icon="mdi:github" class="size-3.5" />
            <span class="text-[10px]">Edit</span>
          </a>
          <form method="dialog">
            <button class="btn btn-sm btn-circle btn-ghost" aria-label="Close">
              <Icon icon="mdi:close" class="size-4" />
            </button>
          </form>
        </div>
      </div>
    </div>

    <div class="overflow-y-auto overscroll-contain max-h-[70vh]">
      <div class="p-5 space-y-4">
        {#if alttextData.variants.length === 0}
          <div class="py-10 text-center">
            <div class="w-14 h-14 rounded-2xl bg-base-200/60 flex items-center justify-center mx-auto mb-3">
              <Icon icon="material-symbols:translate" class="size-7 text-base-content/20" />
            </div>
            <p class="text-sm font-medium text-base-content/50 mb-1">No variants yet</p>
            <p class="text-xs text-base-content/30">Add word replacements in chapters/{bookSlug}/{alttextFile}</p>
          </div>
        {:else}
          <p class="text-[11px] text-base-content/40 leading-relaxed">Some words differ across translations. Pick your preferred version for each group.</p>

          <div class="space-y-3">
            {#each alttextData.variants as variant}
              {@const selected = alttextSelections[variant.name]}
              <div class="group rounded-xl border transition-colors {selected ? 'bg-primary/5 border-primary/20' : 'bg-base-200/30 border-base-content/5 hover:border-base-content/10'}">
                <div class="p-3.5 space-y-2.5">
                  <div class="flex items-center gap-2">
                    <span class="text-sm font-semibold leading-tight">{variant.name}</span>
                    {#if variant.description}
                      <span class="text-[10px] text-base-content/40 italic">({variant.description})</span>
                    {/if}
                    {#if selected}
                      <span class="size-1.5 rounded-full bg-primary shrink-0"></span>
                    {/if}
                  </div>

                  <div class="flex flex-wrap gap-1.5">
                    {#each variant.options as option}
                      {@const isActive = selected === option}
                      <button
                        class="px-3 py-1.5 rounded-lg text-xs font-medium transition-all {isActive ? 'bg-primary text-primary-content shadow-sm shadow-primary/20' : 'bg-base-200/60 text-base-content/60 hover:bg-base-200 hover:text-base-content/80'}"
                        onclick={() => {
                          const sel = { ...alttextSelections };
                          if (isActive) {
                            delete sel[variant.name];
                          } else {
                            sel[variant.name] = option;
                          }
                          if (bookSlug === "debut") {
                            readerState.debutAltTextSelections = sel;
                            if (browser) localStorage.setItem("debutAltTextSelections", JSON.stringify(sel));
                          } else {
                            readerState.altTextSelections = sel;
                            if (browser) localStorage.setItem("altTextSelections", JSON.stringify(sel));
                          }
                        }}
                      >
                        {option}
                      </button>
                    {/each}
                  </div>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<!-- --- Modal: Window Settings --- -->
<dialog bind:this={modals.windowSettings} class="modal modal-bottom sm:modal-middle">
  <div class="modal-box bg-base-100 p-0 rounded-t-2xl sm:rounded-box shadow-2xl overflow-hidden">
    <div class="relative">
      <div class="absolute inset-0 bg-gradient-to-br from-primary/8 via-transparent to-secondary/5"></div>
      <div class="relative flex justify-between items-center px-6 py-4 border-b border-base-content/10">
        <div class="flex items-center gap-2">
          <Icon icon="material-symbols:window-outline" class="size-5 text-primary" />
          <span class="font-bold text-lg text-primary">Window Settings</span>
        </div>
        <div class="flex gap-2">
          <button class="btn btn-sm btn-ghost text-error rounded-full" onclick={resetWindowSettings}>Reset</button>
          <form method="dialog">
            <button class="btn btn-sm btn-circle btn-ghost" aria-label="Close">
              <Icon icon="mdi:close" class="size-4" />
            </button>
          </form>
        </div>
      </div>
    </div>

    <div class="overflow-y-auto overscroll-contain max-h-[70vh] p-5">
      <div class="space-y-2">
        <div class="flex items-center gap-2 pt-1">
          <span class="text-[11px] font-bold uppercase tracking-widest text-base-content/40">Windows</span>
          <div class="h-px flex-1 bg-base-content/10"></div>
        </div>
        <WindowToggle
          label="DMB/DER windows"
          labels={["Styled", "Plaintext"]}
          value={windowSettings.dmbDerStyle}
          onChange={(v) => (windowSettings.dmbDerStyle = v)}
          previewShown={winGroupVisible.dmb}
          onEyeClick={() => (winGroupVisible.dmb = !winGroupVisible.dmb)}
        />
        {#if winGroupVisible.dmb}
          {#each DMB_PAIRS as pair}
            <WindowSample
              label={winBySyntax[pair.main].name}
              cls={winBySyntax[pair.main].cls}
              html={winBySyntax[pair.main].html}
              pad={windowPad}
              followup={winBySyntax[pair.followup]}
            />
          {/each}
        {/if}
        <WindowToggle
          label="Paper windows"
          labels={["Styled", "Plaintext"]}
          value={windowSettings.paperStyle}
          onChange={(v) => (windowSettings.paperStyle = v)}
          previewShown={winGroupVisible.paper}
          onEyeClick={() => (winGroupVisible.paper = !winGroupVisible.paper)}
        />
        {#if winGroupVisible.paper}
          {#each PAPER_WINDOWS as key}
            <WindowSample label={winBySyntax[key].name} cls={winBySyntax[key].cls} html={winBySyntax[key].html} pad={windowPad} />
          {/each}
        {/if}
        <WindowToggle
          label="CRT windows"
          labels={["Styled", "Plaintext"]}
          value={windowSettings.crtStyle}
          onChange={(v) => (windowSettings.crtStyle = v)}
          previewShown={winGroupVisible.crt}
          onEyeClick={() => (winGroupVisible.crt = !winGroupVisible.crt)}
        />
        {#if winGroupVisible.crt}
          {#each CRT_WINDOWS as key}
            <WindowSample label={winBySyntax[key].name} cls={winBySyntax[key].cls} html={winBySyntax[key].html} pad={windowPad} />
          {/each}
        {/if}
        <WindowToggle
          label="Misc windows"
          labels={["Styled", "Plaintext"]}
          value={windowSettings.miscStyle}
          onChange={(v) => (windowSettings.miscStyle = v)}
          previewShown={winGroupVisible.misc}
          onEyeClick={() => (winGroupVisible.misc = !winGroupVisible.misc)}
        />
        {#if winGroupVisible.misc}
          {#each MISC_WINDOWS as key}
            <WindowSample label={winBySyntax[key].name} cls={winBySyntax[key].cls} html={winBySyntax[key].html} pad={windowPad} />
          {/each}
        {/if}
        <WindowToggle
          label="Debut windows"
          labels={["Styled", "Plaintext"]}
          value={windowSettings.debutStyle}
          onChange={(v) => (windowSettings.debutStyle = v)}
          previewShown={winGroupVisible.debut}
          onEyeClick={() => (winGroupVisible.debut = !winGroupVisible.debut)}
        />
        {#if winGroupVisible.debut}
          {#each DEBUT_WINDOWS as key}
            {@const sample = winBySyntax[windowSettings.debutStyle ? key.replace("...", "/.../") : key]}
            <div class="debut-setting-preview">
              <WindowSample label={winBySyntax[key].name} cls={sample.cls} html={sample.html} pad={windowPad} />
            </div>
          {/each}
        {/if}
        <MarginToggle
          label="Window side margins"
          value={windowSettings.windowGutter}
          onChange={(v) => (windowSettings.windowGutter = v)}
          min={WINDOW_GUTTER_MIN}
          presets={[
            { label: "Default", value: -32 },
            { label: "Compact", value: 28 },
          ]}
        />
        <div class="flex items-center gap-2 pt-4">
          <span class="text-[11px] font-bold uppercase tracking-widest text-base-content/40">Text</span>
          <div class="h-px flex-1 bg-base-content/10"></div>
        </div>
        <WindowToggle
          label="Custom text colors"
          value={windowSettings.customTextColors}
          onChange={(v) => (windowSettings.customTextColors = v)}
          previewShown={textEffectVisible.colors}
          onEyeClick={() => (textEffectVisible.colors = !textEffectVisible.colors)}
        />
        {#if textEffectVisible.colors}
          <TextEffectsPreview kind="colors" pad={textPad} />
        {/if}
        <WindowToggle
          label="Bright gray text"
          value={windowSettings.brightGrayText}
          onChange={(v) => (windowSettings.brightGrayText = v)}
          previewShown={textEffectVisible["bright-gray"]}
          onEyeClick={() => (textEffectVisible["bright-gray"] = !textEffectVisible["bright-gray"])}
        />
        {#if textEffectVisible["bright-gray"]}
          <TextEffectsPreview kind="bright-gray" pad={textPad} />
        {/if}
        <WindowToggle
          label="Braun text"
          value={windowSettings.braunColor}
          onChange={(v) => (windowSettings.braunColor = v)}
          previewShown={textEffectVisible.braun}
          onEyeClick={() => (textEffectVisible.braun = !textEffectVisible.braun)}
        />
        {#if textEffectVisible.braun}
          <TextEffectsPreview kind="braun" pad={textPad} />
        {/if}
        <WindowToggle
          label="Animated text"
          value={windowSettings.animatedText}
          onChange={(v) => (windowSettings.animatedText = v)}
          previewShown={textEffectVisible.animated}
          onEyeClick={() => (textEffectVisible.animated = !textEffectVisible.animated)}
        />
        {#if textEffectVisible.animated}
          <TextEffectsPreview kind="animated" pad={textPad} />
        {/if}
        <WindowToggle
          label="Bold text enlargement"
          value={windowSettings.boldLarge}
          onChange={(v) => (windowSettings.boldLarge = v)}
          previewShown={textEffectVisible.bold}
          onEyeClick={() => (textEffectVisible.bold = !textEffectVisible.bold)}
        />
        {#if textEffectVisible.bold}
          <TextEffectsPreview kind="bold" pad={textPad} />
        {/if}
        <MarginToggle
          label="Text side margins"
          value={windowSettings.textGutter}
          onChange={(v) => (windowSettings.textGutter = v)}
          min={TEXT_GUTTER_MIN}
          presets={[
            { label: "Default", value: 0 },
            { label: "Compact", value: 40 },
          ]}
          previewShown={textEffectVisible.margins}
          onEyeClick={() => (textEffectVisible.margins = !textEffectVisible.margins)}
        />
        {#if textEffectVisible.margins}
          <TextEffectsPreview kind="margins" pad={textPad} />
        {/if}
        <div class="flex items-center gap-2 pt-4">
          <span class="text-[11px] font-bold uppercase tracking-widest text-base-content/40">Misc.</span>
          <div class="h-px flex-1 bg-base-content/10"></div>
        </div>
        {#if bookSlug === "debut"}
          <WindowToggle
            label="DoD window shape"
            labels={["Octagonal", "Rectangular"]}
            value={windowSettings.debutOct}
            onChange={(v) => (windowSettings.debutOct = v)}
          />
        {/if}
        <WindowToggle
          label="Divider type"
          labels={["* * *", "Line"]}
          value={windowSettings.hrStars}
          onChange={(v) => (windowSettings.hrStars = v)}
          previewShown={textEffectVisible.divider}
          onEyeClick={() => (textEffectVisible.divider = !textEffectVisible.divider)}
        />
        {#if textEffectVisible.divider}
          <TextEffectsPreview kind="divider" pad={0} />
        {/if}
        <WindowToggle
          label="Scare page scroll lock"
          labels={["On", "Off"]}
          value={windowSettings.scareScrollLock}
          onChange={(v) => (windowSettings.scareScrollLock = v)}
        />
      </div>
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<!-- --- Modal: Illustration Artists --- -->
<dialog bind:this={modals.artists} class="modal modal-bottom sm:modal-middle">
  <div class="modal-box bg-base-100 p-0 rounded-t-2xl sm:rounded-box shadow-2xl overflow-hidden">
    <div class="relative">
      <div class="absolute inset-0 bg-gradient-to-br from-primary/8 via-transparent to-secondary/5"></div>
      <div class="relative flex justify-between items-center px-6 py-4 border-b border-base-content/10">
        <div class="flex items-center gap-2">
          <Icon icon="mdi:palette-outline" class="size-5 text-primary" />
          <span class="font-bold text-lg text-primary">Illustrations</span>
        </div>
        <div class="flex gap-2">
          <button class="btn btn-sm btn-ghost text-error rounded-full" onclick={enableAllArtists}>Enable All</button>
          <form method="dialog">
            <button class="btn btn-sm btn-circle btn-ghost" aria-label="Close">
              <Icon icon="mdi:close" class="size-4" />
            </button>
          </form>
        </div>
      </div>
    </div>

    <div class="overflow-y-auto overscroll-contain max-h-[70vh] p-5">
      <div class="space-y-2">
        {#each ARTISTS as user}
          <WindowToggle
            label={`@${user}`}
            labels={["Enabled", "Disabled"]}
            value={!isArtistDisabled(user)}
            onChange={(enabled) => setArtistEnabled(user, enabled)}
          />
        {/each}
      </div>
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<!-- Hidden renderer (off-screen, used by html-to-image). Kept OUTSIDE the <dialog> so the modal-box scale/transform and 512px max-width don't shrink the card. -->
{#key snippetCaptureId}
<div class="fixed left-[-9999px] top-0 pointer-events-none">
  <!-- Outer wrapper: controls padding + rounding of the final image -->
  <div
    bind:this={snippetOuterEl}
    style="padding: 20px; border-radius: 16px; width: 640px; position: relative;"
  >
    {#if snippetShowShadow}
      <!-- Gradient shadow layers (html-to-image drops box-shadow when rasterizing on iOS, gradients render) -->
      <div style="position: absolute; inset: 0; pointer-events: none;">
        <div style="position: absolute; left: 0; right: 0; bottom: 0; height: 20px; border-radius: 0 0 16px 16px; background: linear-gradient(to top, rgba(0,0,0,0.20), rgba(0,0,0,0.08) 55%, transparent);"></div>
        <div style="position: absolute; left: 0; right: 0; top: 0; height: 20px; border-radius: 16px 16px 0 0; background: linear-gradient(to bottom, rgba(0,0,0,0.10), transparent);"></div>
        <div style="position: absolute; top: 0; bottom: 0; right: 0; width: 20px; border-radius: 0 16px 16px 0; background: linear-gradient(to left, rgba(0,0,0,0.10), transparent);"></div>
        <div style="position: absolute; top: 0; bottom: 0; left: 0; width: 20px; border-radius: 16px 0 0 16px; background: linear-gradient(to right, rgba(0,0,0,0.10), transparent);"></div>
      </div>
    {/if}
    <!-- Inner card: the actual content card with shadow -->
    <div
      bind:this={snippetPreviewEl}
      class="reader-container snippet-preview"
      style="position: relative; z-index: 1; width: 600px; padding: 1.25em 2.25em 1.25em; border-radius: 12px; border: 1px solid color-mix(in oklch, currentColor 14%, transparent); --chapter-font: 'Alegreya', 'Nanum Barun Gothic', serif; --chapter-size: 18px; --chapter-weight: 450; --chapter-lh: 1.8; font-family: 'Reader Symbols', var(--chapter-font); font-size: var(--chapter-size); font-weight: var(--chapter-weight); line-height: var(--chapter-lh);"
    >
      <div class="snippet-content">
        {@html capturedHtml}
      </div>

      {#if snippetShowDomain || snippetShowChapter}
        <div style="display: flex; justify-content: space-between; align-items: baseline; margin-top: calc(var(--chapter-size, 18px) * 1.25 + var(--snippet-edge-leading, 0px)); padding-top: 0.75em; border-top: 1px solid currentColor; font-family: 'Inter', ui-sans-serif, system-ui, sans-serif; font-size: 11px; letter-spacing: 0.01em; line-height: 1.3;">
          {#if snippetShowDomain}
            <span style="text-decoration: underline; text-underline-offset: 2px; color: {snippetPrimaryColor}; font-weight: 700; white-space: nowrap; flex-shrink: 0; word-break: normal; overflow-wrap: normal;">ireum.pages.dev</span>
          {:else}
            <span></span>
          {/if}
          {#if snippetShowChapter}
            <span style="text-align: right; font-weight: 700; flex: 1 1 auto; min-width: 0;">
              {#if snippetShowDomain}
                <span style="margin: 0 0.4em; opacity: 0.4;">/</span>
              {/if}
              {snippetBookName} &middot; {snippetChapterTitle}
            </span>
          {/if}
        </div>
      {/if}
    </div>
  </div>
</div>
{/key}

<!-- --- Modal: Captured Snippet --- -->
<dialog bind:this={modals.snippet} class="modal modal-bottom sm:modal-middle">
  <div class="modal-box bg-base-100 rounded-box p-0 overflow-hidden shadow-2xl max-w-lg">

    <!-- Header -->
    <div class="relative overflow-hidden">
      <div class="absolute inset-0 bg-gradient-to-br from-primary/5 via-transparent to-secondary/5"></div>
      <div class="relative flex items-center justify-between px-6 py-4">
        <div>
          <span class="text-primary font-semibold" style="font-size: 1.15rem;">Snippet</span>
          {#if snippetChapterTitle}
            <p class="text-xs text-base-content/40 mt-0.5 max-w-[260px] truncate">{snippetChapterTitle}</p>
          {/if}
        </div>
        <form method="dialog">
          <button class="btn btn-sm btn-circle btn-ghost" aria-label="Close">
            <Icon icon="mdi:close" class="size-4" />
          </button>
        </form>
      </div>
    </div>

    <!-- Preview area -->
    <div class="px-5 pb-2 max-h-[55vh] overflow-y-auto overscroll-contain rounded-xl">
      {#if snippetLoading}
        <div class="flex flex-col items-center justify-center py-14 gap-3">
          <div class="relative">
            <Icon icon="mdi:loading" class="size-6 animate-spin text-primary/60" />
            <div class="absolute inset-0 size-6 animate-ping text-primary/20">
              <Icon icon="mdi:loading" class="size-6" />
            </div>
          </div>
          <span class="text-xs text-base-content/40 font-medium">Rendering preview...</span>
        </div>
      {:else if snippetImageUrl}
        <img src={snippetImageUrl} alt="Captured snippet" class="w-full rounded-xl" />
      {:else if snippetError}
        <div class="flex flex-col items-center justify-center py-14 gap-3 text-center px-6">
          <Icon icon="mdi:alert-circle-outline" class="size-7 text-warning" />
          <span class="text-sm font-semibold text-base-content/80">Couldn't render the snippet</span>
          <span class="text-xs text-base-content/40 max-w-sm break-words">{snippetError}</span>
          <button
            onclick={renderSnippet}
            class="btn btn-sm rounded-full gap-1.5 btn-primary mt-2"
          >
            <Icon icon="mdi:refresh" class="size-3.5" />
            Try again
          </button>
        </div>
      {/if}
    </div>

    <!-- Toggle bar -->
    <!-- Toggle + action bar -->
    <div class="px-5 pt-3 pb-3 mt-1">
      <div class="flex flex-wrap items-center gap-2">
        <button
          onclick={() => { snippetShowDomain = !snippetShowDomain; onSnippetToggle(); }}
          disabled={snippetLoading}
          class="btn btn-xs rounded-full gap-1.5 {snippetShowDomain ? 'btn-primary' : 'btn-ghost bg-base-200/80 text-base-content/60'}"
        >
          <Icon icon="mdi:web" class="size-3.5" />
          Domain
        </button>
        <button
          onclick={() => { snippetShowChapter = !snippetShowChapter; onSnippetToggle(); }}
          disabled={snippetLoading}
          class="btn btn-xs rounded-full gap-1.5 {snippetShowChapter ? 'btn-primary' : 'btn-ghost bg-base-200/80 text-base-content/60'}"
        >
          <Icon icon="mdi:book-open-page-variant" class="size-3.5" />
          Chapter
        </button>
        <button
          onclick={() => { snippetShowShadow = !snippetShowShadow; onSnippetToggle(); }}
          disabled={snippetLoading}
          class="btn btn-xs rounded-full gap-1.5 {snippetShowShadow ? 'btn-primary' : 'btn-ghost bg-base-200/80 text-base-content/60'}"
        >
          <Icon icon="material-symbols:shadow" class="size-3.5" />
          Shadow
        </button>
        <div class="flex-1"></div>
        <div class="flex items-center gap-2">
          <button
            onclick={copySnippet}
            class="btn btn-xs rounded-full gap-1.5 btn-ghost bg-base-200/80 text-base-content/60"
            disabled={!snippetImageUrl || snippetLoading}
          >
            <Icon icon={snippetCopied ? "mdi:check" : "mdi:content-copy"} class="size-3.5 {snippetCopied ? 'text-success' : ''}" />
            {snippetCopied ? "Copied" : "Copy"}
          </button>
          <button
            onclick={downloadSnippet}
            class="btn btn-xs rounded-full gap-1.5 btn-ghost bg-base-200/80 text-base-content/60"
            disabled={!snippetImageUrl || snippetLoading}
          >
            <Icon icon="mdi:download" class="size-3.5" />
            Save
          </button>
        </div>
      </div>
      {#if snippetActionError}
        <p class="mt-2 text-xs text-warning" role="status">{snippetActionError}</p>
      {/if}
    </div>
  </div>
  <form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
{#if snippetToast}
  <div transition:fade={{ duration: 300 }} class="fixed top-14 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 bg-base-200/90 backdrop-blur-md border border-red-500/40 text-base-content/80 text-xs font-medium px-5 py-3 rounded-2xl shadow-xl shadow-red-500/10">
    <Icon icon="mdi:alert-circle-outline" class="size-4 text-red-400 shrink-0" />
    <span>Highlight text to take a snippet</span>
    <button onclick={() => { snippetToast = false; if (snippetTimer) clearTimeout(snippetTimer); }} class="btn btn-ghost btn-xs btn-square rounded-btn text-base-content/40 hover:text-base-content hover:bg-base-content/5 -mr-1">
      <Icon icon="mdi:close" class="size-3.5" />
    </button>
  </div>
{/if}
