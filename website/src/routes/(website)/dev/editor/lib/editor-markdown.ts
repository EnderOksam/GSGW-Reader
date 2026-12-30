import { replaceTwitterUrls } from "$lib/reader/twitter-embeds";
import { REPO, BRANCH } from "./github-api";

function makeWindow(cls: string, inner: string, extra?: string, style?: string): string {
  const cl = extra ? `${cls} ${extra}` : cls;
  return `\n<div class="${cl}"${style ? ` style="${style}"` : ""}>\n\n${inner}\n\n</div>\n`;
}

function debutAlertColor(mods: string): string | undefined {
  const color = mods.match(/(?:^|\s)color=(#[0-9a-fA-F]{8}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{4}|#[0-9a-fA-F]{3})(?=\s|$)/)?.[1];
  if (!color) return;
  const digits = color.length <= 5 ? [...color.slice(1, 4)].map(c => c + c).join("") : color.slice(1, 7);
  const linear = [0, 2, 4].map(i => {
    const value = parseInt(digits.slice(i, i + 2), 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  const luminance = linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
  const ink = (luminance + .05) / .05 >= 1.05 / (luminance + .05) ? "#000000" : "#ffffff";
  return `--debut-color:${color};--debut-solid-color:#${digits.toLowerCase()};--debut-solid-ink:${ink}`;
}

// Comment windows (★$ … $★) can nest: depth counting pairs each open marker
// with its own close marker, nested windows are rendered first, and each is
// masked as a single-line token while the enclosing window is parsed.
function processCommentWindows(s: string, book: string): string {
  const OPEN_RE = /^[ \t]*★\$\/?(?:[ \t]+left)?[ \t]*$/gm;
  const CLOSE_RE = /^[ \t]*\/?\$★\s*$/gm;
  let counter = 0;

  function markers(re: RegExp, text: string): [number, number][] {
    const positions: [number, number][] = [];
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) positions.push([m.index, m.index + m[0].length]);
    return positions;
  }

  function outermostWindows(text: string): [number, number, number, number][] {
    const opens = markers(OPEN_RE, text);
    const closes = markers(CLOSE_RE, text);
    const stack: [number, number][] = [];
    const result: [number, number, number, number][] = [];
    let i = 0;
    let j = 0;
    while (i < opens.length || j < closes.length) {
      if (j >= closes.length || (i < opens.length && opens[i][0] < closes[j][0])) {
        stack.push(opens[i]);
        i++;
      } else {
        if (stack.length) {
          const open = stack.pop() as [number, number];
          if (stack.length === 0) result.push([open[0], open[1], closes[j][0], closes[j][1]]);
        }
        j++;
      }
    }
    return result;
  }

  function renderWindow(body: string, left: boolean): string {
    const lines = body.split("\n");
    let title = "";
    let desc = "";
    const items: { text: string; depth: number }[] = [];
    let inComments = false;

    for (const raw of lines) {
      const line = raw.trim();
      if (line.startsWith("[")) {
        title = escapeHtml(imgInline(fmtInline(line.trim()), book));
      } else if (line.startsWith(":")) {
        desc = escapeHtml(imgInline(fmtInline(line.replace(/^:/, "").trim()), book));
      } else if (line.startsWith("-") || line.startsWith("\u2013") || line.startsWith("\u2014")) {
        inComments = true;
        const content = line.replace(/^[\u2014\u2013-]/, "").trim();
        items.push({ text: escapeHtml(imgInline(fmtInline(content), book)), depth: 0 });
      } else if (line.startsWith("\u2937") || line.startsWith("\u2514") || line.startsWith("\u221F")) {
        inComments = true;
        let depth = 0;
        let content = line;
        while (content.startsWith("\u2937") || content.startsWith("\u2514") || content.startsWith("\u221F")) {
          depth++;
          content = content.replace(/^[⤷└∟]/, "").trimStart();
        }
        if (depth > 3) depth = 3;
        items.push({ text: escapeHtml(imgInline(fmtInline(content.trim()), book)), depth });
      } else if (line.startsWith("\u0000CW") && inComments) {
        items.push({ text: line, depth: -1 });
      } else if (line && !inComments) {
        desc += (desc ? "</p>\n<p>" : "<p>") + escapeHtml(imgInline(fmtInline(line), book));
      }
    }

    let html = "";
    if (title || desc) {
      html += '<div class="comment-post-header">\n';
      if (title) html += `<div class="comment-post-title">${title}</div>\n`;
      if (desc) html += `<div class="comment-post-desc">${desc}</p></div>\n`;
      html += "</div>\n";
    }
    if (items.length) {
      html += '<div class="comment-section">\n';
      for (const item of items) {
        if (item.depth === -1) {
          html += `${item.text}\n`;
        } else if (item.depth === 0) {
          html += `<div class="comment">${item.text}</div>\n`;
        } else {
          html += `<div class="comment-reply depth-${item.depth}"><span class="reply-icon">⤷</span><span class="reply-body">${item.text}</span></div>\n`;
        }
      }
      html += "</div>\n";
    }
    return makeWindow("alert-window", html, left ? "comment-window-left" : undefined);
  }

  function mask(body: string): { text: string; tokens: Record<string, string> } {
    const windows = outermostWindows(body);
    if (windows.length === 0) return { text: body, tokens: {} };
    let out = "";
    let last = 0;
    const tokens: Record<string, string> = {};
    for (const [openStart, openEnd, closeStart, closeEnd] of windows) {
      out += body.slice(last, openStart);
      const inner = mask(body.slice(openEnd, closeStart));
      const left = body.slice(openStart, openEnd).trim().endsWith("left");
      let html = renderWindow(inner.text, left);
      for (const key in inner.tokens) html = html.split(key).join(inner.tokens[key]);
      counter++;
      const key = `\u0000CW${counter}\u0000`;
      tokens[key] = html;
      out += key;
      last = closeEnd;
    }
    out += body.slice(last);
    return { text: out, tokens };
  }

  const top = mask(s);
  let result = top.text;
  for (const key in top.tokens) result = result.split(key).join(top.tokens[key]);
  return result;
}

const BLOCK_TAG_RE = /^\s*<\/?(?:div|p|h[1-6]|ul|ol|li|table|blockquote|figure|hr|section|article|aside|details|pre)(?:\s|>|\/)/i;

function toParagraphs(inner: string): string {
  return inner
    .split(/\n+/)
    .filter(l => l.trim() !== "")
    .map(l => BLOCK_TAG_RE.test(l) ? l : `<p>${l}</p>`)
    .join("\n");
}

function escapeHtml(text: string): string {
  return text.split(/(<[^>]*>)/).map((part, i) => {
    if (i % 2 === 1) return part;
    return part.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }).join("");
}

function fmtInline(text: string): string {
  return text
    .replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>");
}

function glitchSubtleTokens(inner: string): string[] {
  inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

  inner = inner.replace(/\$ssr(.+?)ssr\$/gs, '<span class="noto-sans">$1</span>');
  inner = inner.replace(/\$sst(.+?)sst\$/gs, '<span class="nanum-barun-gothic">$1</span>');
  inner = inner.replace(/\$lat(.+?)lat\$/gs, '<span class="lato">$1</span>');
  inner = inner.replace(/\$ips(.+?)ips\$/gs, '<span class="ibm-plex-sans">$1</span>');

  inner = inner.replace(/\$Eb(.+?)Eb\$/gs, '<span class="eb-garamond">$1</span>');
  inner = inner.replace(/\$osh(.+?)osh\$/gs, '<span class="crimson-old-style">$1</span>');

  inner = inner.replace(/\$\$(.+?)\$\$/gs, '<span class="handwritten">$1</span>');
  inner = inner.replace(/\$h(?!x)(.+?)h\$/gs, '<span class="paulo-bittencourt">$1</span>');
  inner = inner.replace(/\$hac(.*?)hac\$/gs, '<span class="choi-hand">$1</span>'),
  inner = inner.replace(/\$hne(.*?)hne\$/gs, '<span class="incheongyoyugsimin">$1</span>'),
  inner = inner.replace(/\$hd(.*?)hd\$/gs, '<span class="kccimkwontaek">$1</span>'),

  inner = inner.replace(/\$c(.+?)c\$/gs, '<span class="contaminated">$1</span>');
  inner = inner.replace(/\$Bh(.+?)Bh\$/gs, '<span class="braun-handwriting">$1</span>');
  inner = inner.replace(/\$clu(.+?)clu\$/gs, '<span class="diphylleia">$1</span>');
  inner = inner.replace(/\$fox(.+?)fox\$/gs, '<span class="fox">$1</span>');
  inner = inner.replace(/\$jt(.+?)jt\$/gs, '<span class="judgement">$1</span>');
  inner = inner.replace(/\$bdt(.+?)bdt\$/gs, '<span class="bluedragon">$1</span>');
  inner = inner.replace(/\$lop(.*?)lop\$/gs, '<span class="lop">$1</span>');
  inner = inner.replace(/\$smm(.*?)smm\$/gs, '<span class="monastery">$1</span>');
  inner = inner.replace(/\$wnt(.*?)wnt\$/gs, '<span class="wash">$1</span>');
  inner = inner.replace(/\$tst(.*?)tst\$/gs, '<span class="train-station">$1</span>');
  inner = inner.replace(/\$100y(.*?)100y\$/gs, '<span class="joseon-100year">$1</span>');
  inner = inner.replace(/\$hsb(.*?)hsb\$/gs, '<span class="twinklecasino">$1</span>');
  inner = inner.replace(/\$hlr(.*?)hlr\$/gs, '<span class="hanbitlibrary">$1</span>');
  inner = inner.replace(/\$bgc(.*?)bgc\$/gs, '<span class="birthdaygift">$1</span>');

  inner = inner.replace(/\$cri(.+?)cri\$/gs, '<span class="macho">$1</span>');
  inner = inner.replace(/\$gps(.+?)gps\$/gs, '<span class="tenada">$1</span>');
  inner = inner.replace(/\$tf(.+?)tf\$/gs, '<span class="chungju-kimsaeng">$1</span>');
  inner = inner.replace(/\$tt(.*?)tt\$/gs, '<span class="mbc-1961">$1</span>'),

  inner = inner.replace(/\$soc(.+?)soc\$/gs, '<span class="kcc-an-changho">$1</span>');
  inner = inner.replace(/\$NE(.+?)NE\$/gs, '<span class="noto-emoji">$1</span>');

  inner = inner.replace(/\$vcr(.+?)vcr\$/gs, '<span class="vcr-osd-mono">$1</span>');
  inner = inner.replace(/\$wo(.+?)wo\$/gs, '<span class="outline-white">$1</span>');
  inner = inner.replace(/\$bo(.+?)bo\$/gs, '<span class="outline-black">$1</span>');

  inner = inner.replace(/#r(.+?)r#/gs, '<span class="text-red">$1</span>');
  inner = inner.replace(/#b(.+?)b#/gs, '<span class="text-blue">$1</span>');
  inner = inner.replace(/#y(.+?)y#/gs, '<span class="text-yellow">$1</span>');
  inner = inner.replace(/#p(.+?)p#/gs, '<span class="text-magenta">$1</span>');
  inner = inner.replace(/#g(.+?)g#/gs, '<span class="text-green">$1</span>');
  inner = inner.replace(/#o(.+?)o#/gs, '<span class="text-orange">$1</span>');
  inner = inner.replace(/#lp(.+?)lp#/gs, '<span class="text-light-purple">$1</span>');
  inner = inner.replace(/#cy(.+?)cy#/gs, '<span class="text-cyan">$1</span>');
  inner = inner.replace(/#d(.+?)d#/gs, '<span class="text-black">$1</span>');
  inner = inner.replace(/#f#(.+?)#f#/gs, '<span class="text-faded">$1</span>');

  inner = inner.replace(/;r(.+?)r;/gs, '<span class="hl-red">$1</span>');
  inner = inner.replace(/;b(.+?)b;/gs, '<span class="hl-blue">$1</span>');
  inner = inner.replace(/;y(.+?)y;/gs, '<span class="hl-yellow">$1</span>');
  inner = inner.replace(/(?<!&nbsp);p(.+?)(?<!&nbs)p;/gs, '<span class="hl-magenta">$1</span>');
  inner = inner.replace(/;g(.+?)g;/gs, '<span class="hl-green">$1</span>');
  inner = inner.replace(/;o(.+?)o;/gs, '<span class="hl-orange">$1</span>');

  return inner.split(/(<[^>]+>)/).flatMap((part: string) => {
    if (part.startsWith("<") && part.endsWith(">")) return [part];
    return [...part].map(c => c === " " ? " " : `<span class="char">${c}</span>`);
  });
}

function graphemeSplit(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    return [...segmenter.segment(text)].map(seg => seg.segment);
  }
  return [...text];
}

const HTML_ENTITY_RE = /&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});/g;

const WS_ENTITY_NAMES = new Set(["nbsp", "ensp", "emsp", "thinsp", "hairsp", "narrownbsp"]);

function isWhitespaceCodepoint(cp: number): boolean {
  return (
    cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x20 ||
    cp === 0x00a0 || cp === 0x1680 ||
    (cp >= 0x2000 && cp <= 0x200a) || cp === 0x2028 ||
    cp === 0x2029 || cp === 0x202f || cp === 0x205f || cp === 0x3000
  );
}

function isSpaceLike(token: string): boolean {
  if (token === " ") return true;
  if (!token.startsWith("&") || !token.endsWith(";")) return false;
  const body = token.slice(1, -1);
  if (body.startsWith("#x") || body.startsWith("#X")) {
    const cp = parseInt(body.slice(2), 16);
    return Number.isFinite(cp) && isWhitespaceCodepoint(cp);
  }
  if (body.startsWith("#")) {
    const cp = parseInt(body.slice(1), 10);
    return Number.isFinite(cp) && isWhitespaceCodepoint(cp);
  }
  return WS_ENTITY_NAMES.has(body);
}

function splitTextPart(part: string): string[] {
  const tokens: string[] = [];
  let last = 0;
  for (const match of part.matchAll(HTML_ENTITY_RE)) {
    const idx = match.index ?? 0;
    if (idx > last) tokens.push(...graphemeSplit(part.slice(last, idx)));
    tokens.push(match[0]);
    last = idx + match[0].length;
  }
  if (last < part.length) tokens.push(...graphemeSplit(part.slice(last)));
  return tokens;
}

function wrapWords(tokens: string[]): string {
  const out: string[] = [];
  let run: string[] = [];
  const openTags: { name: string; html: string }[] = [];
  // Balance formatting inside each word, then reopen it in the next word.
  // Otherwise a color/font span crossing a space also crosses .word spans.
  for (const token of tokens) {
    if (token === " ") {
      if (run.length) {
        const closes = openTags.slice().reverse().map(tag => `</${tag.name}>`).join("");
        out.push(`<span class="word">${run.join("")}${closes}</span>`);
        run = [];
      }
      out.push(" ");
    } else {
      if (!run.length) run.push(...openTags.map(tag => tag.html));
      run.push(token);
      const opening = /^<([a-z][\w-]*)(?:\s[^>]*)?>$/i.exec(token);
      const closing = /^<\/([a-z][\w-]*)\s*>$/i.exec(token);
      if (opening && !/\/\s*>$/.test(token) && !/^(?:br|hr|img|input|wbr)$/i.test(opening[1])) {
        openTags.push({ name: opening[1], html: token });
      } else if (closing && openTags.at(-1)?.name.toLowerCase() === closing[1].toLowerCase()) {
        openTags.pop();
      }
    }
  }
  if (run.length) out.push(`<span class="word">${run.join("")}</span>`);
  return out.join("");
}

function characterFade(inner: string, direction: "left" | "right"): string {
  const parts = inner.split(/(<[^>]+>)/);
  const characters = parts.flatMap(part => part.startsWith("<") && part.endsWith(">") ? [part] : splitTextPart(part));
  const visibleCount = characters.filter(char => !char.startsWith("<") && !isSpaceLike(char)).length;
  let visibleIndex = 0;

  const faded = characters.map(char => {
    if (char.startsWith("<") && char.endsWith(">")) return char;
    if (isSpaceLike(char)) return char;

    const progress = visibleCount > 1 ? visibleIndex / (visibleCount - 1) : 0;
    visibleIndex += 1;
    const opacity = direction === "right" ? 1 - progress : progress;
    return `<span class="fade-char" style="--fade-opacity:${opacity.toFixed(2)}">${char}</span>`;
  });

  return faded.join("");
}

function imgInline(text: string, book: string): string {
  return text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_m: string, alt: string, href: string) => {
    const src = href.startsWith("http") || href.startsWith("/")
      ? href
      : `https://raw.githubusercontent.com/${REPO}/${BRANCH}/images/${book === "debut" ? "dod" : "gsgw"}/illustrations/${href}`;
    return `<img src="${src}" alt="${alt.replace(/"/g, "&quot;")}" loading="lazy" onerror="this.style.display='none'">`;
  });
}

// Resolve innermost color pairs first, including repeated wrappers of one color.
function formatColors(text: string): string {
  const colors: [string, string][] = [
    ["r", "red"],
    ["b", "blue"],
    ["y", "yellow"],
    ["p", "magenta"],
    ["g", "green"],
    ["o", "orange"],
    ["lp", "light-purple"],
    ["cy", "cyan"],
    ["d", "black"],
  ];
  let previous: string;
  do {
    previous = text;
    for (const [marker, color] of colors) {
      const pair = new RegExp(`#${marker}((?:(?!#${marker})[\\s\\S])*?)${marker}#`, "g");
      text = text.replace(pair, `<span class="text-${color}">$1</span>`);
    }
  } while (text !== previous);
  return text;
}

const simpleInlineTags: [RegExp, string][] = [
  [/#\^(\d+(?:\.\d+)?)\s*(.*?)\s*\^#/gs, '<span style="font-size:$1em">$2</span>'],
  [/(?<!\\)_(.*?)(?<!\\)_/gs, '<span class="underline">$1</span>'],

  [/@ll@(.*?)@ll@/gs, '<span class="mono mono-left">$1</span>'],
  [/@cc@(.*?)@cc@/gs, '<span class="mono mono-center">$1</span>'],
  [/@rr@(.*?)@rr@/gs, '<span class="mono mono-right">$1</span>'],

  [/@l@(.*?)@l@/gs, '<span class="align-left">$1</span>'],
  [/@c@(.*?)@c@/gs, '<span class="align-center">$1</span>'],
  [/@r@(.*?)@r@/gs, '<span class="align-right">$1</span>'],

  [/#\*(?!\*)(.*?)\*#/gs, '<span class="text-large">$1</span>'],
  [/#><(.*?)><#/gs, '<span class="text-large-centered">$1</span>'],
  [/#f#(.*?)#f#/gs, '<span class="text-faded">$1</span>'],
  [/#wh(.*?)wh#/gs, '<span class="wiki-header">$1</span>'],
  
  [/(?<!\\)-#\s*(.+?)\s*#-(?!\\)/gs, '<span class="text-sub">$1</span>'],
  [/;r(.*?)r;/gs, '<span class="hl-red">$1</span>'],
  [/;b(.*?)b;/gs, '<span class="hl-blue">$1</span>'],
  [/;y(.*?)y;/gs, '<span class="hl-yellow">$1</span>'],
  // Neither end of a purple highlight may consume part of &nbsp;.
  [/(?<!&nbsp);p(.*?)(?<!&nbs)p;/gs, '<span class="hl-magenta">$1</span>'],
  [/;g(.*?)g;/gs, '<span class="hl-green">$1</span>'],
  [/;o(.*?)o;/gs, '<span class="hl-orange">$1</span>'],

  [/\$ssr(.*?)ssr\$/gs, '<span class="noto-sans">$1</span>'],
  [/\$sst(.*?)sst\$/gs, '<span class="nanum-barun-gothic">$1</span>'],
  [/\$lat(.*?)lat\$/gs, '<span class="lato">$1</span>'],
  [/\$ips(.*?)ips\$/gs, '<span class="ibm-plex-sans">$1</span>'],

  [/\$Eb(.*?)Eb\$/gs, '<span class="eb-garamond">$1</span>'],
  [/\$osh(.*?)osh\$/gs, '<span class="crimson-old-style">$1</span>'],

  [/\$\$(.*?)\$\$/gs, '<span class="handwritten">$1</span>'],
  [/\$h(?!x)(.*?)h\$/gs, '<span class="paulo-bittencourt">$1</span>'],
  [/\$hac(?!x)(.*?)hac\$/gs, '<span class="choi-hand">$1</span>'],
  [/\$hne(?!x)(.*?)hne\$/gs, '<span class="incheongyoyugsimin">$1</span>'],
  [/\$hd(?!x)(.*?)hd\$/gs, '<span class="kccimkwontaek">$1</span>'],
  
  [/\$c(.*?)c\$/gs, '<span class="contaminated">$1</span>'],
  [/\$Bh(.*?)Bh\$/gs, '<span class="braun-handwriting">$1</span>'],
  [/\$clu(.*?)clu\$/gs, '<span class="diphylleia">$1</span>'],
  [/\$fox(.*?)fox\$/gs, '<span class="fox">$1</span>'],
  [/\$jt(.*?)jt\$/gs, '<span class="judgement">$1</span>'],
  [/\$bdt(.*?)bdt\$/gs, '<span class="bluedragon">$1</span>'],
  [/\$lop(.*?)lop\$/gs, '<span class="lop">$1</span>'],
  [/\$smm(.*?)smm\$/gs, '<span class="monastery">$1</span>'],
  [/\$wnt(.*?)wnt\$/gs, '<span class="wash">$1</span>'],
  [/\$tst(.*?)tst\$/gs, '<span class="train-station">$1</span>'],
  [/\$100y(.*?)100y\$/gs, '<span class="joseon-100year">$1</span>'],
  [/\$hsb(.*?)hsb\$/gs, '<span class="twinklecasino">$1</span>'],
  [/\$hlr(.*?)hlr\$/gs, '<span class="hanbitlibrary">$1</span>'],
  [/\$bgc(.*?)bgc\$/gs, '<span class="birthdaygift">$1</span>'],

  [/\$tf(.*?)tf\$/gs, '<span class="chungju-kimsaeng">$1</span>'],
  [/\$tt(.*?)tt\$/gs, '<span class="mbc-1961">$1</span>'],
  [/\$cri(.*?)cri\$/gs, '<span class="macho">$1</span>'],
  [/\$gps(.*?)gps\$/gs, '<span class="tenada">$1</span>'],

  [/\$NE(.*?)NE\$/gs, '<span class="noto-emoji">$1</span>'],
  [/\$soc(.*?)soc\$/gs, '<span class="kcc-an-changho">$1</span>'],
  
  [/\$vcr(.*?)vcr\$/gs, '<span class="vcr-osd-mono">$1</span>'],
  [/\$wo(.*?)wo\$/gs, '<span class="outline-white">$1</span>'],
  [/\$bo(.*?)bo\$/gs, '<span class="outline-black">$1</span>'],
];

function renderFootnoteText(text: string): string {
  let s = text
    .replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>");

  const links: Record<string, string> = {};
  let linkId = 0;
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_: string, label: string, url: string) => {
    const key = `\u0000FN-L${linkId++}\u0000`;
    links[key] = `<a href="${url.trim()}">${label.trim()}</a>`;
    return key;
  });
  s = s.replace(/(?<!["'>])(https?:\/\/[^\s<>"')]+)/g, (url: string) => {
    const key = `\u0000FN-L${linkId++}\u0000`;
    links[key] = `<a href="${url}">${url}</a>`;
    return key;
  });

  s = formatColors(s);
  for (const [re, repl] of simpleInlineTags) {
    s = s.replace(re, repl);
  }
  s = s.replace(/~~(.+?)~~/g, "<del>$1</del>");
  s = s.replace(/\$s(.+?)s\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="smoke-text">${inner}</span>`;
  });
  s = s.replace(/\$a(.+?)a\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="aurora-text">${inner}</span>`;
  });
  s = s.replace(/\$g(.+?)g\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="gold-text">${inner}</span>`;
  });
  s = s.replace(/\$\*(.+?)\*\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="sparkle-text">${inner}</span>`;
  });
  s = s.replace(/\$\((.+?)\)\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="moon-wrap"><span class="moon-text">${inner}</span></span>`;
  });
  s = s.replace(/\$ag(.+?)ag\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="silver-text">${inner}</span>`;
  });
  s = s.replace(/#hx\(([^)]+)\)(.*?)hx#/gs, (_: string, color: string, content: string) => {
    return `<span style="color:${color}">${content}</span>`;
  });
  s = s.replace(/\$hxo\(([^)]+)\)(.*?)hxo#/gs, (_: string, color: string, content: string) => {
    return `<span class="hex-outline" style="--hxo-color:${color}">${content}</span>`;
  });
  s = s.replace(/\$hxa\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxa\$/gs, (_: string, c1: string, c2: string, c3: string, content: string) => {
    return `<span class="hex-aurora" style="--ha-c1:${c1};--ha-c2:${c2};--ha-c3:${c3}">${content}</span>`;
  });
  s = s.replace(/\$hxas\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxas\$/gs, (_: string, c1: string, c2: string, c3: string, content: string) => {
    return `<span class="hex-aurora-static" style="--ha-c1:${c1};--ha-c2:${c2};--ha-c3:${c3}">${content}</span>`;
  });
  s = s.replace(/\$hxau\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxau\$/gs, (_: string, c1: string, c2: string, c3: string, content: string) => {
    return `<span class="hex-aurora-up" style="--ha-c1:${c1};--ha-c2:${c2};--ha-c3:${c3}">${content}</span>`;
  });
  s = s.replace(/\$hxaus\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxaus\$/gs, (_: string, c1: string, c2: string, c3: string, content: string) => {
    return `<span class="hex-aurora-up-static" style="--ha-c1:${c1};--ha-c2:${c2};--ha-c3:${c3}">${content}</span>`;
  });
  s = s.replace(/\|<(.+?)<\|/gs, (_: string, text: string) => {
    const inner = text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="scroll-wrap scroll-left"><span class="scroll-sizer"><span class="scroll-text">${inner}</span></span><span class="scroll-track"><span class="scroll-text">${inner}</span><span class="scroll-text">${inner}</span></span></span>`;
  });
  s = s.replace(/\|>(.+?)>\|/gs, (_: string, text: string) => {
    const inner = text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="scroll-wrap scroll-right"><span class="scroll-sizer"><span class="scroll-text">${inner}</span></span><span class="scroll-track"><span class="scroll-text">${inner}</span><span class="scroll-text">${inner}</span></span></span>`;
  });
  for (const [key, val] of Object.entries(links)) {
    s = s.replace(key, val);
  }
  return s.replace(/\n\n/g, "<br><br>").replace(/\n/g, "<br>");
}

export function preprocessMarkdown(text: string, book: string = "gsgw"): string {
  let s = text.replace(/\r\n/g, "\n");
  // Decode the prefix before character effects can split an entity into letters.
  s = s.replace(/([-–—])&#8288;&nbsp;/g, "$1\u2060\u00a0");
  // Protect Markdown escapes before custom formatting turns text into HTML.
  // Restore as entities afterwards so literal punctuation cannot become markup.
  const escapedPunctuation: string[] = [];
  s = s.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, (_match, punctuation: string) => {
    const index = escapedPunctuation.push(`&#${punctuation.charCodeAt(0)};`) - 1;
    return `\u0000ESC${index}\u0000`;
  });

  // transition text — must run first so it splits on ">" before formatting
  // tags convert to HTML (which also contains ">")
  s = s.replace(/\|t\s*(?:\(([^)]*)\))?\s*(.*?)\s*t\|/gs, (_: string, dur: string, text: string) => {
    const parts = text.split(">").map(p => p.trim()).filter(Boolean);
    if (parts.length > 6) {
      return parts[0].replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    }
    const validDur = dur !== undefined && dur !== null && /^\d+(\.\d+)?(ms|s)$/.test(dur);
    const durStyle = validDur ? `--tt-slot:${dur};` : "";
    const items = parts
      .map((p, i) => `<span class="transition-item" style="--tt-i:${i}">${p.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")}</span>`)
      .join("");
    return `<span class="transition-text" data-count="${parts.length}" style="${durStyle}--tt-count:${parts.length}">${items}</span>`;
  });

  // illustration tags are handled by the template, not here

  s = s.replace(/%%(.*?)%%/gs, '<span class="shake">$1</span>');

  s = s.replace(/%~w\s*(.*?)\s*w~%/gs, (_: string, inner: string) => {
    const tokens = [...inner].map((c: string, i: number) =>
      c === " " ? " " : `<span class="shake" style="animation-delay:-${(i * 0.05) % 0.5}s">${c}</span>`
    );
    return wrapWords(tokens);
  });

  s = s.replace(/%~(.*?)~%/gs, (_: string, inner: string) => {
    return [...inner].map((c: string, i: number) =>
      c === " " ? " " : `<span class="shake" style="animation-delay:-${(i * 0.05) % 0.5}s">${c}</span>`
    ).join("");
  });

  s = s.replace(/%\^w\s*(.*?)\s*w\^%/gs, (_: string, inner: string) => {
    const len = inner.length;
    const tokens = [...inner].map((c: string, i: number) => {
      if (c === " ") return " ";
      const delay = ((len - 1 - i) * 0.05) % 0.5;
      return `<span class="wave-up" style="animation-delay:-${delay}s">${c}</span>`;
    });
    return wrapWords(tokens);
  });

  s = s.replace(/%\^(.*?)\^%/gs, (_: string, inner: string) => {
    const len = inner.length;
    return [...inner].map((c: string, i: number) => {
      if (c === " ") return " ";
      const delay = ((len - 1 - i) * 0.05) % 0.5;
      return `<span class="wave-up" style="animation-delay:-${delay}s">${c}</span>`;
    }).join("");
  });

  s = s.replace(/^~~~(?=\s*$)/gm, '<hr class="visible-hr">');
  s = s.replace(/^~\^~(?=\s*$)/gm, '<hr class="invisible-hr">');

  s = s.replace(/^[ \t]*\*([ \t]*\*){2,}[ \t]*$/gm, '<hr>');
  s = s.replace(/^[ \t]*-([ \t]*-){2,}[ \t]*$/gm, '<hr>');
  s = s.replace(/^[ \t]*_{3,}[ \t]*$/gm, '<hr>');

  s = s.replace(/@_@w\s*(.*?)\s*w@_@/gs, (_: string, inner: string) =>
    `<span class="glitch-subtle">${wrapWords(glitchSubtleTokens(inner))}</span>`);

  s = s.replace(/@_@(.+?)@_@/gs, (_: string, inner: string) =>
    `<span class="glitch-subtle">${glitchSubtleTokens(inner).join("")}</span>`);

  // These are inline effects. While typing, a missing closing marker must not
  // pair with a later paragraph and turn the intervening chapter into spans.
  s = s.replace(/#\^#w[ \t]*(.*?)[ \t]*w#\^#/g, (_: string, inner: string) => {
    const len = inner.length;
    const tokens = [...inner].map((c: string, i: number) => {
      if (c === " ") return " ";
      const scale = 1 + (i / Math.max(len - 1, 1)) * 0.6;
      return `<span class="grow-char" style="font-size:${scale.toFixed(2)}em">${c}</span>`;
    });
    return `<span class="text-grow">${wrapWords(tokens)}</span>`;
  });

  s = s.replace(/#\^#([^\n]+?)#\^#/g, (_: string, inner: string) => {
    const len = inner.length;
    const chars = [...inner].map((c: string, i: number) => {
      if (c === " ") return " ";
      const scale = 1 + (i / Math.max(len - 1, 1)) * 0.6;
      return `<span class="grow-char" style="font-size:${scale.toFixed(2)}em">${c}</span>`;
    });
    return `<span class="text-grow">${chars.join("")}</span>`;
  });

  s = s.replace(/#v#w[ \t]*(.*?)[ \t]*w#v#/g, (_: string, inner: string) => {
    const len = inner.length;
    const tokens = [...inner].map((c: string, i: number) => {
      if (c === " ") return " ";
      const scale = 1.4 - (i / Math.max(len - 1, 1)) * 0.4;
      return `<span class="grow-char" style="font-size:${scale.toFixed(2)}em">${c}</span>`;
    });
    return `<span class="text-grow">${wrapWords(tokens)}</span>`;
  });

  s = s.replace(/#v#([^\n]+?)#v#/g, (_: string, inner: string) => {
    const len = inner.length;
    const chars = [...inner].map((c: string, i: number) => {
      if (c === " ") return " ";
      const scale = 1.4 - (i / Math.max(len - 1, 1)) * 0.4;
      return `<span class="grow-char" style="font-size:${scale.toFixed(2)}em">${c}</span>`;
    });
    return `<span class="text-grow">${chars.join("")}</span>`;
  });

  // Footnotes — superscript reference with tooltip
  s = s.replace(/\[(\d+)\]\{([^}]+)\}/gs, (_: string, num: string, text: string) => {
    const tipHtml = renderFootnoteText(text);
    return `<span class="fn-ref" id="fn-ref-${num}" tabindex="0" role="button">[${num}]<span class="fn-tip"><strong>${num}.</strong> ${tipHtml}</span></span>`;
  });

  const placeholders = new Map<string, string>();
  let pid = 0;
  s = s.replace(/!\[.*?\]\(.*?\)/g, (m: string) => { const k = `\x00IMG${pid++}\x00`; placeholders.set(k, m); return k; });

  s = formatColors(s);
  for (const [re, repl] of simpleInlineTags) {
    s = s.replace(re, repl);
  }

  // Strikethrough — after inline tags so color/format markers inside are already wrapped
  s = s.replace(/~~(.+?)~~/g, "<del>$1</del>");

  // Triple strikethrough — after inline tags so inner formatting is already wrapped
  s = s.replace(/<ts>([\s\S]*?)<\/ts>/g, "<span class=\"triple-strike\">$1</span>");

  // Scroll text — duplicate content for seamless marquee loop
  s = s.replace(/\|<(.+?)<\|/gs, (_: string, text: string) => {
    const inner = text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="scroll-wrap scroll-left"><span class="scroll-sizer"><span class="scroll-text">${inner}</span></span><span class="scroll-track"><span class="scroll-text">${inner}</span><span class="scroll-text">${inner}</span></span></span>`;
  });
  s = s.replace(/\|>(.+?)>\|/gs, (_: string, text: string) => {
    const inner = text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="scroll-wrap scroll-right"><span class="scroll-sizer"><span class="scroll-text">${inner}</span></span><span class="scroll-track"><span class="scroll-text">${inner}</span><span class="scroll-text">${inner}</span></span></span>`;
  });

  for (const [key, val] of placeholders) {
    s = s.replace(key, val);
  }

  s = s.replace(/#hx\(([^)]+)\)(.*?)hx#/gs, (_: string, color: string, content: string) => {
    return `<span style="color:${color}">${content}</span>`;
  });

  s = s.replace(/\$hxo\(([^)]+)\)(.*?)hxo#/gs, (_: string, color: string, content: string) => {
    return `<span class="hex-outline" style="--hxo-color:${color}">${content}</span>`;
  });

  s = s.replace(/\$hxa\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxa\$/gs, (_: string, c1: string, c2: string, c3: string, content: string) => {
    return `<span class="hex-aurora" style="--ha-c1:${c1};--ha-c2:${c2};--ha-c3:${c3}">${content}</span>`;
  });

  s = s.replace(/\$hxas\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxas\$/gs, (_: string, c1: string, c2: string, c3: string, content: string) => {
    return `<span class="hex-aurora-static" style="--ha-c1:${c1};--ha-c2:${c2};--ha-c3:${c3}">${content}</span>`;
  });

  s = s.replace(/\$hxau\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxau\$/gs, (_: string, c1: string, c2: string, c3: string, content: string) => {
    return `<span class="hex-aurora-up" style="--ha-c1:${c1};--ha-c2:${c2};--ha-c3:${c3}">${content}</span>`;
  });

  s = s.replace(/\$hxaus\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxaus\$/gs, (_: string, c1: string, c2: string, c3: string, content: string) => {
    return `<span class="hex-aurora-up-static" style="--ha-c1:${c1};--ha-c2:${c2};--ha-c3:${c3}">${content}</span>`;
  });

  s = s.replace(/@@w\s*(.*?)\s*w@@/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    inner = inner.replace(/#f>#(.*?)#f>#/gs, (_match, fadeInner) => `<span class="text-fade-right">${characterFade(fadeInner, "right")}</span>`);
    inner = inner.replace(/#f<#(.*?)#f<#/gs, (_match, fadeInner) => `<span class="text-fade-left">${characterFade(fadeInner, "left")}</span>`);
    const tokens = inner.split(/(<[^>]+>)/).flatMap((part: string) => {
      if (part.startsWith("<") && part.endsWith(">")) return [part];
      return [...part].map(c => c === " " ? " " : `<span class="char">${c}</span>`);
    });
    return `<span class="glitch-text">${wrapWords(tokens)}</span>`;
  });

  s = s.replace(/@@([^@]+)@@/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    inner = inner.replace(/#f>#(.*?)#f>#/gs, (_match, fadeInner) => `<span class="text-fade-right">${characterFade(fadeInner, "right")}</span>`);
    inner = inner.replace(/#f<#(.*?)#f<#/gs, (_match, fadeInner) => `<span class="text-fade-left">${characterFade(fadeInner, "left")}</span>`);
    const chars = inner.split(/(<[^>]+>)/).flatMap((part: string) => {
      if (part.startsWith("<") && part.endsWith(">")) return [part];
      return [...part].map(c => c === " " ? " " : `<span class="char">${c}</span>`);
    });
    return `<span class="glitch-text">${chars.join("")}</span>`;
  });

  s = s.replace(/@d@(.+?)@d@/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    const plain = inner.replace(/<[^>]+>/g, "");
    return `<span class="glitch-d" data-text="${plain}">${inner}</span>`;
  });

  s = s.replace(/#f>#(.*?)#f>#/gs, (_match, inner) => `<span class="text-fade-right">${characterFade(inner, "right")}</span>`);
  s = s.replace(/#f<#(.*?)#f<#/gs, (_match, inner) => `<span class="text-fade-left">${characterFade(inner, "left")}</span>`);

  s = s.replace(/\$s(.+?)s\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="smoke-text">${inner}</span>`;
  });

  s = s.replace(/\$a(.+?)a\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="aurora-text">${inner}</span>`;
  });

  s = s.replace(/\$g(.+?)g\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="gold-text">${inner}</span>`;
  });

  s = s.replace(/\$\*(.+?)\*\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="sparkle-text">${inner}</span>`;
  });

  s = s.replace(/\$\((.+?)\)\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="moon-wrap"><span class="moon-text">${inner}</span></span>`;
  });

  s = s.replace(/\$ag(.+?)ag\$/gs, (_: string, inner: string) => {
    inner = inner.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    return `<span class="silver-text">${inner}</span>`;
  });

  s = s.replace(/\}([^}]+)\}/g, (_: string, content: string) => {
    const text = content.trim();
    if (text.startsWith("[!]")) return `<span class="alert-sub alert-sub-left">${text.slice(3).trim()}</span>`;
    return `<span class="debut-achievement-sub debut-achievement-sub-left">${text}</span>`;
  });
  s = s.replace(/\{([^{]+)\{/g, (_: string, content: string) => {
    const text = content.trim();
    if (text.startsWith("[!]")) return `<span class="alert-sub alert-sub-right">${text.slice(3).trim()}</span>`;
    return `<span class="debut-achievement-sub debut-achievement-sub-right">${text}</span>`;
  });

  s = s.replace(/\+[-+]+\n(.*?)\n[-+]+\+/gs, (_: string, inner: string) => {
    const noMeta = inner.trimStart().startsWith("\\");
    if (noMeta) inner = inner.replace("\\", "");
    return makeWindow("wiki-window", inner, noMeta ? "no-meta" : undefined);
  });

  s = s.replace(/\+[=]+\n(.*?)\n[=]+\+/gs, (_: string, inner: string) => makeWindow("black-window", inner));

  s = s.replace(/\+[~]+\n(.*?)\n[~]+\+/gs, (_: string, inner: string) => {
    const noFl = inner.trimStart().startsWith("\\");
    if (noFl) inner = inner.replace("\\", "");
    return makeWindow("system-window", inner, noFl ? "no-fl-dividers" : undefined);
  });

  s = s.replace(/\+\$\n(.*?)\n\$\+/gs, (_: string, inner: string) => makeWindow("plain-window", inner));

  s = s.replace(/\+\.(?:[ \t]+(true))?\n(.*?)\n\.\+/gs, (_: string, cls: string | undefined, inner: string) => makeWindow("bare-window", inner, cls));

  s = s.replace(/&[-]+\n(.*?)\n[-]+&/gs, (_: string, inner: string) => {
    const noMeta = inner.trimStart().startsWith("\\");
    if (noMeta) inner = inner.replace("\\", "");
    return makeWindow("record-window", inner, noMeta ? "no-meta" : undefined);
  });

  s = s.replace(/&\$\n(.*?)\n\$&/gs, (_: string, inner: string) => makeWindow("followup-window", inner));

  s = s.replace(/![-]+(?:[ \t]+(plaintext|bracket))?\n(.*?)\n[-]+!/gs, (_: string, cls: string | undefined, inner: string) => {
    const noMeta = inner.trimStart().startsWith("\\");
    if (noMeta) inner = inner.replace("\\", "");
    const extra = [cls, noMeta ? "no-meta" : undefined].filter(Boolean).join(" ");
    return makeWindow("note-window", inner, extra || undefined);
  });

  s = s.replace(/!\$(?:[ \t]+(left))?\n(.*?)\n\$!/gs, (_: string, left: string | undefined, inner: string) => makeWindow("sticky-window", inner, left ? "align-left" : undefined));

  s = s.replace(/!pb(?: (doc))?\n(.*?)\npb!/gs, (_: string, doc: string | undefined, inner: string) =>
    makeWindow("paper-boat", inner, doc ? "paper-boat-nanum-barun-gothic" : undefined));

  s = s.replace(/!\[\n(.*?)\n\]!/gs, (_: string, inner: string) => makeWindow("braun-screen", inner));

  s = s.replace(/\$Brt(?:[ \t]+(nosp))?\n(.*?)\nBrt\$/gis, (_: string, nosp: string | undefined, inner: string) => "\n" + makeWindow("braun-tv-text", toParagraphs(fmtInline(inner)), nosp ? "nosp" : undefined) + "\n");
  s = s.replace(/\$Brd\n(.*?)\nBrd\$/gis, (_: string, inner: string) => "\n" + makeWindow("braun-doll-text", toParagraphs(fmtInline(inner))) + "\n");
  s = s.replace(/\$p(?:[ \t]+class="([\w-]+)")?\n(.*?)\np\$/gs, (_: string, cls: string | undefined, inner: string) => {
    // Keep Markdown hard breaks inside one paragraph, including spanning italics.
    // Escaped backslashes have already been protected above.
    inner = inner.replace(/\\\n/g, "<br />");
    return "\n" + makeWindow("padding-window", toParagraphs(fmtInline(inner)), cls) + "\n";
  });

  s = s.replace(/★!(\/?)([^\n]*)\n(.*?)\n(\/?)!★/gs, (_: string, openSlash: string, mods: string, inner: string, closeSlash: string) => {
    const isOct = !!(openSlash || closeSlash);
    const classes = ["debut-alert"];
    inner = inner.trim();
    if (inner.startsWith("::c::")) {
      inner = inner.slice(5).trim();
      classes.push("debut-alert-center");
    }
    if (isOct) classes.push("debut-window-oct");
    const frame = isOct ? '<div class="debut-window-frame" aria-hidden="true"><span class="debut-window-surface"></span></div>\n\n' : "";
    return makeWindow(classes.join(" "), frame + inner, undefined, isOct ? undefined : debutAlertColor(mods));
  });

  s = s.replace(/★:\n([\s\S]*?)\n:★/gs, (_: string, inner: string) => {
    const SPEAKER_COLORS: Record<string, string> = {
      PMD: "#FFF8D9", SAH: "#FFF0E1", BSJ: "#EDF5FF",
      LSJ: "#F2ECFF", KRB: "#FDE8F1", CE: "#FFE5E5",
      RCW: "#EAF8F2"
    };
    const SPEAKERS = Object.keys(SPEAKER_COLORS);
    const DASH = "[-–—]";

    function parseLine(raw: string): string {
      const trimmed = raw.trim();
      if (!trimmed) return "";

      const dashPrefixRe = new RegExp(`^${DASH}\\s*(.+)`);
      const dashSuffixRe = new RegExp(`(.+)\\s*${DASH}$`);

      const isLeft = dashPrefixRe.test(trimmed);
      const isRight = !isLeft && dashSuffixRe.test(trimmed);

      let content = trimmed;
      if (isLeft) content = trimmed.replace(dashPrefixRe, "$1");
      else if (isRight) content = trimmed.replace(dashSuffixRe, "$1");

      const speakerRe = new RegExp(`^(${SPEAKERS.join("|")}):\\s*(.*)`);
      const sp = content.match(speakerRe);
      const speaker = sp?.[1] ?? null;
      const message = sp ? sp[2] : content;

      const color = speaker ? SPEAKER_COLORS[speaker] : null;
      const style = color ? ` style="background:${color};color:#222"` : "";
      const align = isLeft ? "sms-left" : isRight ? "sms-right" : "sms-center";

      return `<div class="sms-bubble ${align}"${style}>${escapeHtml(imgInline(fmtInline(message), book))}</div>`;
    }

    const bubbles = inner.split("\n").map(parseLine).filter(Boolean).join("\n");
    return makeWindow("sms-window", bubbles);
  });

  s = processCommentWindows(s, book);

  s = s.replace(/★=(\/?)[ \t]*\n(.*?)\n(\/?)=★/gs, (_: string, openSlash: string, inner: string, closeSlash: string) => {
    const isOct = !!(openSlash || closeSlash);
    const lines = inner.split("\n");
    let title = lines[0].trim();
    if (title.startsWith("\\")) {
      title = "";
      lines[0] = lines[0].replace("\\", "").trim();
    }
    const bodyRaw = (title ? lines.slice(1) : lines).join("\n").trim();
    const body = bodyRaw
      .replace(/\[\s*\n([\s\S]*?)\n\s*\]/g, (_m: string, inner: string) => {
        const items = inner.split("\n").map((l: string) => l.trim()).filter((l: string) => l);
        const itemHtml = items.map((item: string) =>
          `<div class="debut-achievement-list-item">${item}</div>`
        ).join("\n<div class=\"debut-achievement-list-divider\"></div>\n");
        return `<div class="debut-achievement-list">\n${itemHtml}\n</div>`;
      })
      .replace(/^\s*\[(.+?)\]\s*$/gm, (_m: string, content: string) => {
        return `<div class="debut-achievement-list">\n<div class="debut-achievement-list-item">${content}</div>\n</div>`;
      });
    const titleHtml = title ? `<div class="debut-window-title">${title}</div>\n\n` : "";
    const classes = ["debut-achievement"];
    if (isOct) classes.push("debut-window-oct");
    const frame = isOct ? '<div class="debut-window-frame" aria-hidden="true"><span class="debut-window-surface"></span></div>\n\n' : "";
    return makeWindow(classes.join(" "), frame + titleHtml + body);
  });

  s = s.replace(/★-(\/?)[ \t]*\n(.*?)\n(\/?)-★/gs, (_: string, openSlash: string, inner: string, closeSlash: string) => {
    const lines = inner.split("\n");
    let title = lines[0].trim();
    if (title.startsWith("\\")) {
      title = "";
      lines[0] = lines[0].replace("\\", "").trim();
    }
    const bodyLines = (title ? lines.slice(1) : lines).map((l: string) => {
      const m = l.match(/^\s*\[(.+?)\]\s*$/);
      if (m) return `<div class="debut-window-label">${m[1]}</div>`;
      return l;
    });
    const body = bodyLines.join("\n").trim();
    const titleHtml = title ? `<div class="debut-window-title">${title}</div>\n\n` : "";
    const isOct = !!(openSlash || closeSlash);
    const classes = ["debut-window"];
    if (isOct) classes.push("debut-window-oct");
    const frame = isOct ? '<div class="debut-window-frame" aria-hidden="true"><span class="debut-window-surface"></span></div>\n\n' : "";
    return makeWindow(classes.join(" "), frame + titleHtml + body);
  });

  s = s.replace(
  /<pagebreak>\n(.*?)\n<\/pagebreak>/gs,
  (_: string, inner: string) => {
    const processed = fmtInline(inner);
    return makeScarePage(
      toParagraphs(processed)
    );
  }
  ); 

  // Bold / italic — applied late so inner HTML from windows is untouched
  s = s.replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>");
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*(.+?)\*/g, "<em>$1</em>");

  s = replaceTwitterUrls(s);
  return s.replace(/\u0000ESC(\d+)\u0000/g, (_match, index: string) => escapedPunctuation[Number(index)]);
}

function makeScarePage(inner: string): string {
  return `
<div class="scare-zone">
  <div class="scare-window">
    <div class="scare-page">
      ${inner}
    </div>
  </div>
</div>
`;
}
