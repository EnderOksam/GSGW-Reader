<script lang="ts">
  import { onMount, tick } from 'svelte';
  import '../../../app.css';
  import './paper-test.css';
  import chapter from './chapter-280.json';

  const modes = [
    { id: 'A', name: 'Original', description: 'Exact production paper styling: drop shadow and both polygon clips.' },
    { id: 'B', name: 'No Shadow', description: 'Remove only filter: drop-shadow(). Keep both polygon clips.' },
    { id: 'C', name: 'No Clipping', description: 'Remove clip-path from the paper and its folded corner. Keep the drop shadow.' },
    { id: 'D', name: 'Neither', description: 'Remove the drop shadow and both clip-path properties.' },
    { id: 'E', name: 'Optimized', description: 'Paint the cut corner and fold with backgrounds; use a small box-shadow surface, with no filter or clip-path.' },
  ] as const;
  type Mode = (typeof modes)[number]['id'];
  const storageKey = 'paper-render-test-v1';
  const counts = [10, 25, 35];

  let mode = $state<Mode>('A');
  let count = $state(35);
  let theme = $state('dark');
  let pendingMode = $state<Mode>('A');
  let pendingCount = $state(35);
  let pendingTheme = $state('dark');
  let ready = $state(false);
  let fontsReady = $state(false);
  let report = $state('');
  let copyStatus = $state('');
  let reportField: HTMLTextAreaElement;
  const activeMode = $derived(modes.find((item) => item.id === mode)!);

  function validMode(value: unknown): Mode {
    const candidate = typeof value === 'string' ? value.toUpperCase() : '';
    return modes.some((item) => item.id === candidate) ? candidate as Mode : 'A';
  }

  onMount(() => {
    async function initialize() {
      let saved: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
        if (parsed && typeof parsed === 'object') saved = parsed;
      } catch { /* URL selection works even when storage is unavailable. */ }

      const url = new URL(window.location.href);
      mode = validMode(url.searchParams.get('mode') ?? saved.mode);
      const requestedCount = Number(url.searchParams.get('count') ?? saved.count);
      count = counts.includes(requestedCount) ? requestedCount : 35;
      theme = (url.searchParams.get('theme') ?? saved.theme) === 'light' ? 'light' : 'dark';
      pendingMode = mode;
      pendingCount = count;
      pendingTheme = theme;

      url.searchParams.set('mode', mode);
      url.searchParams.set('count', String(count));
      url.searchParams.set('theme', theme);
      // Preserve the crash-recovery URL without triggering a second render/navigation.
      window.history.replaceState(window.history.state, '', url);
      try { localStorage.setItem(storageKey, JSON.stringify({ mode, count, theme })); } catch {}

      report = `iOS Paper Window Rendering Test
iPhone model:
iOS version:
Browser + version (Safari / Brave):
Window count: ${count}
Theme: ${theme}
Active mode: ${mode} — ${activeMode.name}
Recovery URL: ${url.href}
Position tested (top / middle / bottom, window number):

For each screenshot write OK / reloaded / crashed / not tested.
A — Original:    #1 ___  #2 ___  #3 ___
B — No Shadow:   #1 ___  #2 ___  #3 ___
C — No Clipping: #1 ___  #2 ___  #3 ___
D — Neither:     #1 ___  #2 ___  #3 ___
E — Optimized:   #1 ___  #2 ___  #3 ___

[ ] Took at least three consecutive native screenshots per tested mode
[ ] Repeated at the same scroll position, count, and theme
[ ] Tested Safari
[ ] Tested Brave
Visual differences / reloads / “A problem repeatedly occurred” / other notes:
`;
      // Do not mount a default-mode workload before resolving URL/storage settings.
      ready = true;
      await tick();
      await document.fonts.ready;
      fontsReady = true;
    }
    void initialize();
  });

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(report);
      copyStatus = 'Copied. Paste the results into your reply.';
    } catch {
      reportField.focus();
      reportField.select();
      copyStatus = 'Select and copy the results below using the iPhone text menu.';
    }
  }
</script>

<svelte:head>
  <title>iOS Paper Window Rendering Test</title>
  <meta name="robots" content="noindex, nofollow" />
  <meta name="description" content="Isolated iPhone screenshot test for paper window rendering." />
</svelte:head>

<main class="paper-test" data-theme={theme === 'light' ? 'light' : 'sunset'} data-mode={mode}>
  <header id="top" class="test-panel">
    <p class="eyebrow">Development · iOS rendering test</p>
    <h1>Paper Window Rendering Test</h1>
    <p>Compare the same Chapter 280 paper windows in five CSS modes. This page uses the reader’s default Libron font, 25px text, 1.8 line height, and solid reading background. Paper text retains its original handwriting, alignment, and line breaks.</p>

    <form method="GET" action="/dev/paper-test/" data-sveltekit-reload>
      <label>Test mode
        <select name="mode" bind:value={pendingMode} disabled={!ready}>
          {#each modes as item}
            <option value={item.id}>{item.id} — {item.name}</option>
          {/each}
        </select>
      </label>
      <label>Paper windows
        <select name="count" bind:value={pendingCount} disabled={!ready}>
          {#each counts as value}<option {value}>{value}</option>{/each}
        </select>
      </label>
      <label>Theme
        <select name="theme" bind:value={pendingTheme} disabled={!ready}>
          <option value="dark">Dark (reader default)</option>
          <option value="light">Light</option>
        </select>
      </label>
      <button type="submit" disabled={!ready}>Apply &amp; reload</button>
    </form>
    <p>Applying a selection reloads the page to start a fresh test. The URL and this page’s own saved settings preserve your selection after a reload or crash.</p>

    <p class="test-status" role="status">
      {#if ready}
        Active: <strong>{mode} — {activeMode.name}</strong> · {count} windows · {theme}.<br />
        {activeMode.description}<br />
        {fontsReady ? 'Fonts loaded — ready to test.' : 'Waiting for the reader fonts to load…'}
      {:else}
        Loading saved test settings…
      {/if}
    </p>
    <noscript>Enable JavaScript to select a mode and mount the test windows.</noscript>

    <h2>Test on your iPhone</h2>
    <ol>
      <li>Open in Safari or Brave. Start with 35 windows, apply mode A, and wait for “ready to test.”</li>
      <li>Scroll into the chapter so a paper window is visible. <strong>Take at least three consecutive native iPhone screenshots</strong> using the iPhone buttons or system screenshot gesture. Dismiss each thumbnail and continue without manually reloading.</li>
      <li>Record whether each screenshot succeeded, reloaded the page, or caused “A problem repeatedly occurred.” If a crash blocks testing, record the screenshot number and reopen the same URL.</li>
      <li>Repeat in modes B, C, D, and E at the same position, count, and theme. Try the middle and bottom of the chapter too. Repeat with 25 and 10 windows, and in the other browser.</li>
    </ol>
    <p>No screenshot detection runs on this page. Record your observations manually. Chapter excerpts contain story spoilers.</p>
    <nav aria-label="Test sections"><a href="#sample">Go to chapter sample</a><a href="#results">Go to results checklist</a></nav>
  </header>

  <section id="sample" class="sample" aria-label="Chapter 280 rendering sample">
    {#if ready}
      <div class="sample-heading">Mode {mode} — {activeMode.name} · {count} paper windows · <a href="#results">Results</a></div>
      <div class="reading-card">
        <div class="reading-padding">
          <div class="paper-content prose prose-lg md:prose-xl max-w-none">
            <article class="paper-chapter" aria-label="Chapter excerpt">
              {#each chapter.slice(0, count) as entry, index}
                {@html entry.before}
                <div class="paper-boat" data-window={index + 1}>
                  {#if mode === 'E'}<span class="paper-surface" aria-hidden="true"></span>{/if}
                  {@html entry.paper}
                </div>
              {/each}
            </article>
          </div>
        </div>
      </div>
      <p class="sample-end">End of {count}-window sample. <a href="#top">Return to controls</a></p>
    {/if}
  </section>

  <section id="results" class="test-panel" aria-labelledby="results-title">
    <h2 id="results-title">Results checklist</h2>
    <p>Edit the checklist below, then copy and send it back. Copy your notes before switching modes; applying a selection starts a new report. Use a separate report for each count, theme, and browser.</p>
    <label for="test-report">Your test results</label>
    <textarea id="test-report" bind:this={reportField} bind:value={report} rows="24" spellcheck="false" disabled={!ready}></textarea>
    <button type="button" onclick={copyReport} disabled={!ready}>Copy results</button>
    <p role="status">{copyStatus}</p>
    <a href="#sample">Return to chapter sample</a>
  </section>
</main>
