import os
import re
import json
import html
import unicodedata
import shutil
import subprocess
import zipfile
import imagesize
import urllib.parse
from pathlib import Path
from io import BytesIO
from PIL import Image
from concurrent.futures import ProcessPoolExecutor, as_completed

import frontmatter
import build_library



# =========================================================
# PATHS
# =========================================================

SCRIPT_DIR = Path(__file__).parent.resolve()
REPO_ROOT = SCRIPT_DIR.parent

TEMPLATE_PATH = REPO_ROOT / "website/src/lib/reader/template.svelte"
META_OUTPUT_PATH = REPO_ROOT / "website/src/lib/meta.json"

OUTPUT_ROOT = REPO_ROOT / "website/src/routes/(reader)/read/"

DISCUSSION_MAP_PATH = SCRIPT_DIR / "discussion_map.json"

def load_discussion_map():
    if DISCUSSION_MAP_PATH.exists():
        return json.loads(DISCUSSION_MAP_PATH.read_text(encoding="utf-8"))
    return {}

def get_discussion_number(discussion_map, book_id, book_tl, slug):
    pathname = f"read/{book_id}/{urllib.parse.quote(book_tl)}/{slug}"
    return discussion_map.get(pathname, 0)


# =========================================================
# CACHES
# =========================================================

IMAGE_SIZE_CACHE = {}


# =========================================================
# PRECOMPILED REGEX
# =========================================================

IMG_TAG_RE = re.compile(r"<img [^>]+>")
SRC_RE = re.compile(r'src="([^"]+)"')
IMG_TITLE_SIZE_RE = re.compile(r'\btitle="(\d+(?:\.\d+)?(?:px|%))"', re.IGNORECASE)

SHAKE_RE = re.compile(r"%%(.*?)%%", re.DOTALL)
SHAKE_CHAR_RE = re.compile(r"%~(.*?)~%", re.DOTALL)
SHAKE_CHAR_WORD_RE = re.compile(r"%~w\s*(.*?)\s*w~%", re.DOTALL)
WAVE_RE = re.compile(r"%\^(.*?)\^%", re.DOTALL)
WAVE_WORD_RE = re.compile(r"%\^w\s*(.*?)\s*w\^%", re.DOTALL)

DISTORT_RE = re.compile(r"@@([^@]+)@@", re.DOTALL)
DISTORT_WORD_RE = re.compile(r"@@w\s*(.*?)\s*w@@", re.DOTALL)
SUBTLEDISTORT_RE = re.compile(r"@_@(.+?)@_@", re.DOTALL)
SUBTLEDISTORT_WORD_RE = re.compile(r"@_@w\s*(.*?)\s*w@_@", re.DOTALL)
GLITCH_D_RE = re.compile(r"@d@(.+?)@d@", re.DOTALL)
GROW_RE = re.compile(r"#\^#(.+?)#\^#", re.DOTALL)
GROW_WORD_RE = re.compile(r"#\^#w\s*(.*?)\s*w#\^#", re.DOTALL)
SHRINK_RE = re.compile(r"#v#(.+?)#v#", re.DOTALL)
SHRINK_WORD_RE = re.compile(r"#v#w\s*(.*?)\s*w#v#", re.DOTALL)

SMOKE_RE = re.compile(r"\$s(.+?)s\$", re.DOTALL)
AURORA_RE = re.compile(r"\$a(.+?)a\$", re.DOTALL)
GOLD_RE = re.compile(r"\$g(.+?)g\$", re.DOTALL)
SPARKLE_RE = re.compile(r"\$\*(.+?)\*\$", re.DOTALL)
MOON_RE = re.compile(r"\$\((.+?)\)\$", re.DOTALL)
SILVER_RE = re.compile(r"\$ag(.+?)ag\$", re.DOTALL)
OUTLINE_WHITE_RE = re.compile(r"\$wo(.+?)wo\$", re.DOTALL)
OUTLINE_BLACK_RE = re.compile(r"\$bo(.+?)bo\$", re.DOTALL)
HEX_COLOR_RE = re.compile(r"#hx\(([^)]+)\)(.*?)hx#", re.DOTALL)
HEX_OUTLINE_RE = re.compile(r"\$hxo\(([^)]+)\)(.*?)hxo#", re.DOTALL)
HEX_AURORA_RE = re.compile(r"\$hxa\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxa\$", re.DOTALL)
HEX_AURORA_STATIC_RE = re.compile(r"\$hxas\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxas\$", re.DOTALL)
HEX_AURORA_UP_RE = re.compile(r"\$hxau\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxau\$", re.DOTALL)
HEX_AURORA_UP_STATIC_RE = re.compile(r"\$hxaus\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxaus\$", re.DOTALL)

SCROLL_LEFT_RE = re.compile(r"\|<(.+?)<\|", re.DOTALL)
SCROLL_RIGHT_RE = re.compile(r"\|>(.+?)>\|", re.DOTALL)
TRANSITION_TEXT_RE = re.compile(r"\|t\s*(?:\(([^)]*)\))?\s*(.*?)\s*t\|", re.DOTALL)

FONT_SIZE_RE = re.compile(r"#\^(\d+(?:\.\d+)?)\s*(.+?)\s*\^#", re.DOTALL)

FOOTNOTE_RE = re.compile(r"\[(\d+)\]\{([^}]+)\}", re.DOTALL)

TRIPLE_STRIKE_RE = re.compile(r"<ts>([\s\S]*?)</ts>", re.DOTALL)

TWITTER_URL_RE = re.compile(
    r'https?://(?:x|twitter)\.com/(\w+)/status/(\d+)(?:/photo/(\d+))?[^\s<>"\']*'
)

VISIBLE_HR_RE = re.compile(r"^~~~(?=\s*$)", re.MULTILINE)
INVISIBLE_HR_RE = re.compile(r"^~\^~(?=\s*$)", re.MULTILINE)

STYLE_BLOCK_RE = re.compile(r'^[ \t]*\{style="([^"]*)"\}\s*$')

WIKI_WINDOW_RE = re.compile(r"\+[-+]+\n(.*?)\n[-+]+\+", re.DOTALL)
BLACK_WINDOW_RE = re.compile(r"\+[=]+\n(.*?)\n[=]+\+", re.DOTALL)
SYSTEM_WINDOW_RE = re.compile(r"\+[~]+\n(.*?)\n[~]+\+", re.DOTALL)
PLAIN_WINDOW_RE = re.compile(r"\+\$\n(.*?)\n\$\+", re.DOTALL)
BARE_WINDOW_RE = re.compile(r"\+\.(?:[ \t]+(true))?\n(.*?)\n\.\+", re.DOTALL)

RECORD_WINDOW_RE = re.compile(r"&[-]+\n(.*?)\n[-]+&", re.DOTALL)
FOLLOWUP_WINDOW_RE = re.compile(r"\+\$\n(.*?)\n-\$", re.DOTALL)
AMPERSAND_WINDOW_RE = re.compile(r"&\$\n(.*?)\n\$&", re.DOTALL)

NEW_PAGE_WINDOW_RE = re.compile(r"<pagebreak>[ \t]*\n(.*?)\n[ \t]*<\/pagebreak>", re.DOTALL)

NOTE_WINDOW_RE = re.compile(r"![-]+(?:[ \t]+(plaintext|bracket))?\n(.*?)\n[-]+!", re.DOTALL)
STICKY_WINDOW_RE = re.compile(r"!\$(?:[ \t]+(left))?\n(.*?)\n\$!", re.DOTALL)
PAPER_BOAT_WINDOW_RE = re.compile(r"!pb(?: (?P<doc>doc))?\n(.*?)\npb!", re.DOTALL)
BRAUN_WINDOW_RE = re.compile(r"!\[\n(.*?)\n\]!", re.DOTALL)
BRAUN_TV_TEXT_RE = re.compile(r'\$[Bb][Rr][Tt](?:[ \t]+(?P<nosp>nosp))?\n(?P<inner>.*?)\n[Bb][Rr][Tt]\$', re.DOTALL)
BRAUN_DOLL_TEXT_RE = re.compile(r"\$[Bb][Rr][Dd]\n(.*?)\n[Bb][Rr][Dd]\$", re.DOTALL)
PADDING_WINDOW_RE = re.compile(r"\$p(?:[ \t]+class=\"([\w-]+)\")?\n(.*?)\np\$", re.DOTALL)

DEBUT_WINDOW_RE = re.compile(r"★-(/?)([^\n]*)\n(.*?)\n(/?)-★", re.DOTALL)
DEBUT_ALERT_RE = re.compile(r"★!(/?)([^\n]*)\n(.*?)\n(/?)!★", re.DOTALL)
DEBUT_ACHIEVE_RE = re.compile(r"★=(/?)[ \t]*\n(.*?)\n(/?)=★", re.DOTALL)
SMS_WINDOW_RE = re.compile(r"★:\n([\s\S]*?)\n:★", re.DOTALL)
COMMENT_WINDOW_RE = re.compile(r"★\$[ \t]*\n([\s\S]*?)\n\$★", re.DOTALL)


_OVERLONG_CH = "\u200d"
_PREPEND_RANGES = [
    (0x600, 0x605),
    (0x6DD, 0x6DD),
    (0x70F, 0x70F),
    (0x890, 0x891),
    (0x8E2, 0x8E2),
    (0xD4E, 0xD4E),
    (0x110BD, 0x110BD),
    (0x110CD, 0x110CD),
    (0x111C2, 0x111C3),
    (0x1193F, 0x1193F),
    (0x11941, 0x11941),
    (0x11A3A, 0x11A3A),
    (0x11A84, 0x11A89),
    (0x11D46, 0x11D46),
    (0x11F02, 0x11F02),
    (0x11F04, 0x11F0D),
]


def _gc(ch):
    return unicodedata.category(ch)


def _is_ri(ch):
    return 0x1F1E6 <= ord(ch) <= 0x1F1FF


def _is_prepend(ch):
    cp = ord(ch)
    return any(start <= cp <= end for start, end in _PREPEND_RANGES)


def _is_control(ch):
    cat = _gc(ch)
    if cat == "Cc":
        return True
    if cat == "Cf":
        return ord(ch) in (0x200B, 0x200E, 0x200F, 0xFEFF) or 0xFFF9 <= ord(ch) <= 0xFFFB
    return False


def _is_extend(ch):
    cat = _gc(ch)
    if cat in ("Mn", "Me"):
        return True
    if 0x1F3FB <= ord(ch) <= 0x1F3FF:
        return True
    if cat == "Cf":
        return not _is_prepend(ch)
    return False


def _hangul_type(ch):
    cp = ord(ch)
    if 0x1100 <= cp <= 0x115F or 0xA960 <= cp <= 0xA97C:
        return "L"
    if 0x1160 <= cp <= 0x11A7 or 0xD7B0 <= cp <= 0xD7C6:
        return "V"
    if 0x11A8 <= cp <= 0x11FF or 0xD7CB <= cp <= 0xD7FB:
        return "T"
    if 0xAC00 <= cp <= 0xD7A3:
        return "LV" if (cp - 0xAC00) % 28 == 0 else "LVT"
    return None


def _no_break(prev, ch, ri_count):
    # GB3: CR x LF
    if prev == "\r" and ch == "\n":
        return True
    # GB4/GB5: break around control / CR / LF
    if _is_control(prev) or _is_control(ch):
        return False
    # GB6/GB7/GB8: Hangul syllable composition
    pt, ct = _hangul_type(prev), _hangul_type(ch)
    if pt == "L" and ct in ("L", "V", "LV", "LVT"):
        return True
    if pt in ("LV", "V") and ct in ("V", "T"):
        return True
    if pt in ("LVT", "T") and ct == "T":
        return True
    # GB9: x Extend (also treats ZWJ as extend-like so it glues to previous)
    if _is_extend(ch) or ch == _OVERLONG_CH:
        return True
    # GB9a: x SpacingMark
    if _gc(ch) == "Mc":
        return True
    # GB9b: Prepend x
    if _is_prepend(prev):
        return True
    # GB11 (approx): ZWJ x emoji/pictograph — keeps ZWJ sequences together
    if prev == _OVERLONG_CH and not ch.isspace() and not _is_control(ch):
        return True
    # GB12/GB13: pair regional indicators
    if _is_ri(prev) and _is_ri(ch) and ri_count % 2 == 1:
        return True
    return False


def grapheme_clusters(text):
    clusters = []
    ri_count = 0
    for ch in text:
        if not clusters:
            clusters.append(ch)
            ri_count = 1 if _is_ri(ch) else 0
            continue
        if _no_break(clusters[-1][-1], ch, ri_count):
            clusters[-1] += ch
            if _is_ri(ch):
                ri_count += 1
        else:
            clusters.append(ch)
            ri_count = 1 if _is_ri(ch) else 0
    return clusters


_ENTITY_RE = re.compile(r"&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});")


def _split_text_part(part):
    tokens = []
    last = 0
    for m in _ENTITY_RE.finditer(part):
        if m.start() > last:
            tokens.extend(grapheme_clusters(part[last:m.start()]))
        tokens.append(m.group(0))
        last = m.end()
    if last < len(part):
        tokens.extend(grapheme_clusters(part[last:]))
    return tokens


def _is_spacelike(token):
    if token == " ":
        return True
    if token.startswith("&") and token.endswith(";"):
        decoded = html.unescape(token)
        return decoded != token and decoded.isspace()
    return False


def character_fade_replacer(direction):
    def replace(match):
        parts = re.split(r"(<[^>]+>)", match.group(1))
        characters = []
        for part in parts:
            if part.startswith("<") and part.endswith(">"):
                characters.append(part)
            else:
                characters.extend(_split_text_part(part))
        visible_count = sum(not char.startswith("<") and not _is_spacelike(char) for char in characters)
        visible_index = 0
        faded = []

        for char in characters:
            if char.startswith("<") and char.endswith(">"):
                faded.append(char)
                continue
            if _is_spacelike(char):
                faded.append(char)
                continue

            progress = visible_index / (visible_count - 1) if visible_count > 1 else 0
            visible_index += 1
            opacity = 1 - progress if direction == "right" else progress
            faded.append(f'<span class="fade-char" style="--fade-opacity:{opacity:.2f}">{char}</span>')

        return f'<span class="text-fade-{direction}">{"".join(faded)}</span>'

    return replace


SIMPLE_REPLACEMENTS = [
    (TRANSITION_TEXT_RE, lambda m: transition_replacer(m)),
    (FONT_SIZE_RE, lambda m: f'<span style="font-size:{m.group(1)}em">{m.group(2)}</span>'),


    (re.compile(r"(?<!\\)_(.*?)(?<!\\)_", re.DOTALL), r"[\1]{.underline}"),


    (re.compile(r"@ll@(.*?)@ll@", re.DOTALL), r'<span class="mono mono-left">\1</span>'),
    (re.compile(r"@cc@(.*?)@cc@", re.DOTALL), r'<span class="mono mono-center">\1</span>'),
    (re.compile(r"@rr@(.*?)@rr@", re.DOTALL), r'<span class="mono mono-right">\1</span>'),

    (re.compile(r"@l@(.*?)@l@", re.DOTALL), r'<span class="align-left">\1</span>'),
    (re.compile(r"@c@(.*?)@c@", re.DOTALL), r'<span class="align-center">\1</span>'),
    (re.compile(r"@r@(.*?)@r@", re.DOTALL), r'<span class="align-right">\1</span>'),

    (re.compile(r"#r(.*?)r#", re.DOTALL), r'<span class="text-red">\1</span>'),
    (re.compile(r"#b(.*?)b#", re.DOTALL), r'<span class="text-blue">\1</span>'),
    (re.compile(r"#y(.*?)y#", re.DOTALL), r'<span class="text-yellow">\1</span>'),
    (re.compile(r"#p(.*?)p#", re.DOTALL), r'<span class="text-magenta">\1</span>'),
    (re.compile(r"#g(.*?)g#", re.DOTALL), r'<span class="text-green">\1</span>'),
    (re.compile(r"#o(.*?)o#", re.DOTALL), r'<span class="text-orange">\1</span>'),
    (re.compile(r"#lp(.*?)lp#", re.DOTALL), r'<span class="text-light-purple">\1</span>'),
    (re.compile(r"#cy(.*?)cy#", re.DOTALL), r'<span class="text-cyan">\1</span>'),
    (re.compile(r"#d(.*?)d#", re.DOTALL), r'<span class="text-base-content">\1</span>'),
    (re.compile(r"#f#(.*?)#f#", re.DOTALL), r'<span class="text-faded">\1</span>'),
    (re.compile(r"#wh(.*?)wh#", re.DOTALL), r'<span class="wiki-header">\1</span>'),
    (re.compile(r"(?<!\\)\-#\s*(.+?)\s*#-(?!\\)", re.DOTALL), r'<span class="text-sub">\1</span>'),
    (re.compile(r"#\*(?!\*)(.*?)\*#", re.DOTALL), r'<span class="text-large">\1</span>'),

    (re.compile(r"#><(.*?)><#", re.DOTALL), r'<span class="text-large-centered">\1</span>'),

    (re.compile(r";r(.*?)r;", re.DOTALL), r'<span class="hl-red">\1</span>'),
    (re.compile(r";b(.*?)b;", re.DOTALL), r'<span class="hl-blue">\1</span>'),
    (re.compile(r";y(.*?)y;", re.DOTALL), r'<span class="hl-yellow">\1</span>'),
    # Neither end of a purple highlight may consume part of &nbsp;.
    (re.compile(r"(?<!&nbsp);p(.*?)(?<!&nbs)p;", re.DOTALL), r'<span class="hl-magenta">\1</span>'),
    (re.compile(r";g(.*?)g;", re.DOTALL), r'<span class="hl-green">\1</span>'),
    (re.compile(r";o(.*?)o;", re.DOTALL), r'<span class="hl-orange">\1</span>'),

    (re.compile(r"\$Eb(.*?)Eb\$", re.DOTALL), r'<span class="eb-garamond">\1</span>'),
    (re.compile(r"\$lat(.*?)lat\$", re.DOTALL), r'<span class="lato">\1</span>'),
    (re.compile(r"\$fox(.*?)fox\$", re.DOTALL), r'<span class="fox">\1</span>'),
    (re.compile(r"\$tf(.*?)tf\$", re.DOTALL), r'<span class="chungju-kimsaeng">\1</span>'),
    (re.compile(r"\$vcr(.*?)vcr\$", re.DOTALL), r'<span class="vcr-osd-mono">\1</span>'),
    (re.compile(r"\$Bh(.*?)Bh\$", re.DOTALL), r'<span class="braun-handwriting">\1</span>'),
    (re.compile(r"\$wo(.*?)wo\$", re.DOTALL), r'<span class="outline-white">\1</span>'),
    (re.compile(r"\$bo(.*?)bo\$", re.DOTALL), r'<span class="outline-black">\1</span>'),
    (re.compile(r"\$ssr(.*?)ssr\$", re.DOTALL), r'<span class="noto-sans">\1</span>'),
    (re.compile(r"\$NE(.*?)NE\$", re.DOTALL), r'<span class="noto-emoji">\1</span>'),
    (re.compile(r"\$soc(.*?)soc\$", re.DOTALL), r'<span class="kcc-an-changho">\1</span>'),
    (re.compile(r"\$clu(.*?)clu\$", re.DOTALL), r'<span class="diphylleia">\1</span>'),
    (re.compile(r"\$osh(.*?)osh\$", re.DOTALL), r'<span class="crimson-old-style">\1</span>'),
    (re.compile(r"\$cri(.*?)cri\$", re.DOTALL), r'<span class="macho">\1</span>'),
    (re.compile(r"\$c(.*?)c\$", re.DOTALL), r'<span class="contaminated">\1</span>'),
    (re.compile(r"\$sst(.*?)sst\$", re.DOTALL), r'<span class="nanum-barun-gothic">\1</span>'),
    (re.compile(r"\$ips(.*?)ips\$", re.DOTALL), r'<span class="ibm-plex-sans">\1</span>'),
    (re.compile(r"\$gps(.*?)gps\$", re.DOTALL), r'<span class="tenada">\1</span>'),
    (re.compile(r"\$tt(.*?)tt\$", re.DOTALL), r'<span class="mbc-1961">\1</span>'),
    (re.compile(r"\$hac(.*?)hac\$", re.DOTALL), r'<span class="choi-hand">\1</span>'),
    (re.compile(r"\$hne(.*?)hne\$", re.DOTALL), r'<span class="incheongyoyugsimin">\1</span>'),
    (re.compile(r"\$hd(.*?)hd\$", re.DOTALL), r'<span class="kccimkwontaek">\1</span>'),
    (re.compile(r"\$h(?!x)(.*?)h\$", re.DOTALL), r'<span class="paulo-bittencourt">\1</span>'),
    (re.compile(r"\$jt(?!x)(.*?)jt\$", re.DOTALL), r'<span class="judgement">\1</span>'),
    (re.compile(r"\$bdt(?!x)(.*?)bdt\$", re.DOTALL), r'<span class="bluedragon">\1</span>'),    
    (re.compile(r"\$lop(.*?)lop\$", re.DOTALL), r'<span class="lop">\1</span>'),
    (re.compile(r"\$smm(.*?)smm\$", re.DOTALL), r'<span class="monastery">\1</span>'),
    (re.compile(r"\$wnt(.*?)wnt\$", re.DOTALL), r'<span class="wash">\1</span>'),
    (re.compile(r"\$tst(.*?)tst\$", re.DOTALL), r'<span class="train-station">\1</span>'),
    (re.compile(r"\$100y(.*?)100y\$", re.DOTALL), r'<span class="joseon-100year">\1</span>'),
    (re.compile(r"\$hsb(.*?)hsb\$", re.DOTALL), r'<span class="twinklecasino">\1</span>'),
    (re.compile(r"\$hlr(.*?)hlr\$", re.DOTALL), r'<span class="hanbitlibrary">\1</span>'),
    (re.compile(r"\$bgc(.*?)bgc\$", re.DOTALL), r'<span class="birthdaygift">\1</span>'),

]

# A sub-text note that is a paragraph's only content becomes a block so it can
# keep the default line height instead of inheriting the reader's line height.
STANDALONE_TEXTSUB_RE = re.compile(
    r'<p>\s*<span class="text-sub">(.*?)</span>\s*</p>', re.DOTALL
)

GAUGE_RE = re.compile(
    r'<pre class="gauge">(.*?)</pre>', re.DOTALL
)


# =========================================================
# IMAGE PROCESSING
# =========================================================

IMG_STORAGE_DIR = REPO_ROOT / "website/static/assets/images/static-illustrations"
IMG_PUBLIC_PREFIX = "/assets/images/static-illustrations"

ILLUSTRATIONS_SRC = REPO_ROOT / "images" / "gsgw" / "illustrations"


def copy_illustrations():
    if not ILLUSTRATIONS_SRC.exists():
        print(f"Illustrations source not found: {ILLUSTRATIONS_SRC}")
        return
    IMG_STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    count = 0
    for img_file in ILLUSTRATIONS_SRC.glob("*.webp"):
        dest = IMG_STORAGE_DIR / img_file.name
        if not dest.exists() or img_file.stat().st_mtime > dest.stat().st_mtime:
            shutil.copy2(str(img_file), str(dest))
            count += 1
    if count:
        print(f"Copied {count} illustration(s) to {IMG_STORAGE_DIR}")


def get_image_size_cached(path):
    cached = IMAGE_SIZE_CACHE.get(path)

    if cached:
        return cached

    try:
        size = imagesize.get(path)
        IMAGE_SIZE_CACHE[path] = size
        return size
    except:
        return None


def process_html_images(html_content):

    def replacer(match):
        full_tag = match.group(0)

        src_match = SRC_RE.search(full_tag)

        if not src_match:
            return full_tag

        original_src = src_match.group(1)

        image_filename = Path(original_src).name
        webp_filename = Path(image_filename).with_suffix(".webp")

        local_image_path = IMG_STORAGE_DIR / webp_filename

        new_src = f"{IMG_PUBLIC_PREFIX}/{webp_filename}"

        new_tag = full_tag.replace(original_src, new_src)

        # optional resized illustration: title="40%" / title="240px"
        title_size = IMG_TITLE_SIZE_RE.search(new_tag)
        if title_size:
            width = title_size.group(1)
            new_tag = IMG_TITLE_SIZE_RE.sub("", new_tag)
            new_tag = new_tag.replace("<img", f'<img style="width:{width}"', 1)
            return new_tag

        if local_image_path.exists():

            size = get_image_size_cached(local_image_path)

            if size:
                width, height = size

                if 'width=' not in new_tag:
                    new_tag = new_tag.replace(
                        "<img",
                        f'<img width="{width}" height="{height}"',
                        1
                    )

        return new_tag

    return IMG_TAG_RE.sub(replacer, html_content)


# =========================================================
# HELPERS
# =========================================================

def escape_markdown_except_bold(text):

    html_placeholders = {}

    def save_html(m):
        key = f"\x00HTML{len(html_placeholders)}\x00"
        html_placeholders[key] = m.group(0)
        return key

    text = re.sub(r'<[a-zA-Z][^>]*>.*?</[a-zA-Z][^>]*>', save_html, text, flags=re.DOTALL)
    text = re.sub(r'<[a-zA-Z][^>]*/>', save_html, text)

    text = re.sub(r'!\[[^\]]*\]\([^)]*\)', save_html, text)

    text = re.sub(r'(?<!\\)\[', r'\\[', text)
    text = re.sub(r'(?<!\\)\]', r'\\]', text)

    text = re.sub(r'(?<!\\)\(', r'\\(', text)
    text = re.sub(r'(?<!\\)\)', r'\\)', text)

    text = re.sub(r'(?<!\\)_', r'\\_', text)

    text = re.sub(r'(?m)^(?<!\\):(?=\s)', r'\\:', text)
    text = re.sub(r'(?m)^(?<!\\)#(?=\s)', r'\\#', text)
    text = re.sub(r'(?m)^(?<!\\)>(?=\s)', r'\\>', text)

    for key, val in html_placeholders.items():
        text = text.replace(key, val)

    return text


# =========================================================
# TWITTER URL PROCESSING
# =========================================================

def process_twitter_urls(content):
    def replacer(match):
        username = match.group(1)
        tweet_id = match.group(2)
        photo_idx = match.group(3)
        attrs = f'data-user="{username}" data-tweet-id="{tweet_id}"'
        if photo_idx:
            attrs += f' data-photo="{photo_idx}"'
        return (
            f'<div class="twitter-embed" {attrs}>'
            f'<div class="twitter-embed-loading">Loading…</div>'
            f'</div>'
        )
    return TWITTER_URL_RE.sub(replacer, content)


# =========================================================
# EFFECT REPLACERS
# =========================================================

def _wrap_word_spans(tokens):
    """Wrap words while balancing inline formatting across word boundaries."""
    out = []
    run = []
    open_tags = []

    for token in tokens:
        if token == " ":
            if run:
                closes = "".join(f"</{name}>" for name, _ in reversed(open_tags))
                out.append(f'<span class="word">{"".join(run)}{closes}</span>')
                run = []
            out.append(" ")
        else:
            # Reopen the active color/font tags inside the next word wrapper.
            if not run:
                run.extend(tag for _, tag in open_tags)
            run.append(token)
            opening = re.fullmatch(r"<([a-z][\w-]*)(?:\s[^>]*)?>", token, re.I)
            closing = re.fullmatch(r"</([a-z][\w-]*)\s*>", token, re.I)
            if (opening and not re.search(r"/\s*>$", token)
                    and opening[1].lower() not in {"br", "hr", "img", "input", "wbr"}):
                open_tags.append((opening[1], token))
            elif closing and open_tags and open_tags[-1][0].lower() == closing[1].lower():
                open_tags.pop()

    if run:
        out.append(f'<span class="word">{"".join(run)}</span>')
    return out



def shake_char_replacer(match, word_level=False):

    text = match.group(1)

    out = []

    for i, c in enumerate(text):

        if c == " ":
            out.append(" ")
            continue

        out.append(
            f'<span class="shake" '
            f'style="animation-delay:-{(i * 0.05) % 0.5:.2f}s">{c}</span>'
        )

    if word_level:
        out = _wrap_word_spans(out)

    return "".join(out)


def wave_char_replacer(match, word_level=False):

    text = match.group(1)

    out = []

    length = len(text)

    for i, c in enumerate(text):

        if c == " ":
            out.append(" ")
            continue

        delay = ((length - 1 - i) * 0.05) % 0.5

        out.append(
            f'<span class="wave-up" '
            f'style="animation-delay:-{delay:.2f}s">{c}</span>'
        )

    if word_level:
        out = _wrap_word_spans(out)

    return "".join(out)


def distorted_replacer(match, word_level=False):

    inner = match.group(1)

    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)
    inner = re.sub(r"#f>#(.*?)#f>#", character_fade_replacer("right"), inner, flags=re.DOTALL)
    inner = re.sub(r"#f<#(.*?)#f<#", character_fade_replacer("left"), inner, flags=re.DOTALL)

    parts = re.split(r"(<[^>]+>)", inner)

    chars = []

    idx = 0

    for part in parts:

        if part.startswith("<") and part.endswith(">"):
            chars.append(part)
            continue

        for c in part:

            if c == " ":
                chars.append(" ")
                continue

            chars.append(
                f'<span class="char">{c}</span>'
            )

            idx += 1

    if word_level:
        chars = _wrap_word_spans(chars)

    return (
        f'<span class="glitch-text">'
        f'{"".join(chars)}'
        f'</span>'
    )


def glitch_d_replacer(match):

    inner = match.group(1)

    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)

    plain = re.sub(r"<[^>]+>", "", inner)

    return f'<span class="glitch-d" data-text="{plain}">{inner}</span>'


def subtle_replacer(match, word_level=False):

    inner = match.group(1)

    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)

    inner = re.sub(r"\$\$(.+?)\$\$", r'<span class="handwritten">\1</span>', inner)
    inner = re.sub(r"\$lat(.+?)lat\$", r'<span class="lato">\1</span>', inner)
    inner = re.sub(r"\$fox(.+?)fox\$", r'<span class="fox">\1</span>', inner)
    inner = re.sub(r"\$Eb(.+?)Eb\$", r'<span class="eb-garamond">\1</span>', inner)
    inner = re.sub(r"\$wo(.+?)wo\$", r'<span class="outline-white">\1</span>', inner)
    inner = re.sub(r"\$bo(.+?)bo\$", r'<span class="outline-black">\1</span>', inner)
    inner = re.sub(r"\$tf(.+?)tf\$", r'<span class="chungju-kimsaeng">\1</span>', inner)
    inner = re.sub(r"\$vcr(.+?)vcr\$", r'<span class="vcr-osd-mono">\1</span>', inner)
    inner = re.sub(r"\$Bh(.+?)Bh\$", r'<span class="braun-handwriting">\1</span>', inner)
    inner = re.sub(r"\$ssr(.+?)ssr\$", r'<span class="noto-sans">\1</span>', inner)
    inner = re.sub(r"\$NE(.+?)NE\$", r'<span class="noto-emoji">\1</span>', inner)
    inner = re.sub(r"\$soc(.+?)soc\$", r'<span class="kcc-an-changho">\1</span>', inner)
    inner = re.sub(r"\$clu(.+?)clu\$", r'<span class="diphylleia">\1</span>', inner)
    inner = re.sub(r"\$osh(.+?)osh\$", r'<span class="crimson-old-style">\1</span>', inner)
    inner = re.sub(r"\$cri(.+?)cri\$", r'<span class="macho">\1</span>', inner)
    inner = re.sub(r"\$c(.+?)c\$", r'<span class="contaminated">\1</span>', inner)
    inner = re.sub(r"\$sst(.+?)sst\$", r'<span class="nanum-barun-gothic">\1</span>', inner)
    inner = re.sub(r"\$ips(.+?)ips\$", r'<span class="ibm-plex-sans">\1</span>', inner)
    inner = re.sub(r"\$gps(.+?)gps\$", r'<span class="tenada">\1</span>', inner)
    inner = re.sub(r"\$tt(.*?)tt\$", r'<span class="mbc-1961">\1</span>', inner)
    inner = re.sub(r"\$hac(.*?)hac\$", r'<span class="choi-hand">\1</span>', inner)
    inner = re.sub(r"\$hne(.*?)hne\$", r'<span class="incheongyoyugsimin">\1</span>', inner)
    inner = re.sub(r"\$hd(.*?)hd\$", r'<span class="kccimkwontaek">\1</span>', inner)
    inner = re.sub(r"\$h(?!x)(.+?)h\$", r'<span class="paulo-bittencourt">\1</span>', inner)
    inner = re.sub(r"\$jt(?!x)(.+?)jt\$", r'<span class="judgement">\1</span>', inner)
    inner = re.sub(r"\$lop(.*?)lop\$", r'<span class="lop">\1</span>', inner)
    inner = re.sub(r"\$smm(.*?)smm\$", r'<span class="monastery">\1</span>', inner)
    inner = re.sub(r"\$wnt(.*?)wnt\$", r'<span class="wash">\1</span>', inner)
    inner = re.sub(r"\$tst(.*?)tst\$", r'<span class="train-station">\1</span>', inner)
    inner = re.sub(r"\$100y(.*?)100y\$", r'<span class="joseon-100year">\1</span>', inner)
    inner = re.sub(r"\$hsb(.*?)hsb\$", r'<span class="twinklecasino">\1</span>', inner)
    inner = re.sub(r"\$hlr(.*?)hlr\$", r'<span class="hanbitlibrary">\1</span>', inner)
    inner = re.sub(r"\$bgc(.*?)bgc\$", r'<span class="birthdaygift">\1</span>', inner)


    inner = re.sub(r"#r(.+?)r#", r'<span class="text-red">\1</span>', inner)
    inner = re.sub(r"#b(.+?)b#", r'<span class="text-blue">\1</span>', inner)
    inner = re.sub(r"#y(.+?)y#", r'<span class="text-yellow">\1</span>', inner)
    inner = re.sub(r"#p(.+?)p#", r'<span class="text-magenta">\1</span>', inner)
    inner = re.sub(r"#g(.+?)g#", r'<span class="text-green">\1</span>', inner)
    inner = re.sub(r"#o(.+?)o#", r'<span class="text-orange">\1</span>', inner)
    inner = re.sub(r"#lp(.+?)lp#", r'<span class="text-light-purple">\1</span>', inner)
    inner = re.sub(r"#cy(.+?)cy#", r'<span class="text-cyan">\1</span>', inner)
    inner = re.sub(r"#d(.+?)d#", r'<span class="text-base-content">\1</span>', inner)
    inner = re.sub(r"#f#(.+?)#f#", r'<span class="text-faded">\1</span>', inner)

    inner = re.sub(r";r(.+?)r;", r'<span class="hl-red">\1</span>', inner)
    inner = re.sub(r";b(.+?)b;", r'<span class="hl-blue">\1</span>', inner)
    inner = re.sub(r";y(.+?)y;", r'<span class="hl-yellow">\1</span>', inner)
    inner = re.sub(r"(?<!&nbsp);p(.+?)(?<!&nbs)p;", r'<span class="hl-magenta">\1</span>', inner)
    inner = re.sub(r";g(.+?)g;", r'<span class="hl-green">\1</span>', inner)
    inner = re.sub(r";o(.+?)o;", r'<span class="hl-orange">\1</span>', inner)

    parts = re.split(r"(<[^>]+>)", inner)

    chars = []

    idx = 0

    for part in parts:

        if part.startswith("<") and part.endswith(">"):
            chars.append(part)
            continue

        for c in part:

            if c == " ":
                chars.append(" ")
                continue

            chars.append(
                f'<span class="char">{c}</span>'
            )

            idx += 1

    if word_level:
        chars = _wrap_word_spans(chars)

    return (
        f'<span class="glitch-subtle">'
        f'{"".join(chars)}'
        f'</span>'
    )


def smoke_replacer(match):

    inner = match.group(1)

    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)

    return f'<span class="smoke-text">{inner}</span>'


def aurora_replacer(match):

    inner = match.group(1)

    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)

    return f'<span class="aurora-text">{inner}</span>'


def hex_aurora_replacer(match):

    inner = match.group(4)

    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)

    return (
        f'<span class="hex-aurora" '
        f'style="--ha-c1:{match.group(1)};--ha-c2:{match.group(2)};--ha-c3:{match.group(3)}">'
        f'{inner}</span>'
    )


def hex_aurora_static_replacer(match):

    inner = match.group(4)

    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)

    return (
        f'<span class="hex-aurora-static" '
        f'style="--ha-c1:{match.group(1)};--ha-c2:{match.group(2)};--ha-c3:{match.group(3)}">'
        f'{inner}</span>'
    )


def hex_aurora_up_replacer(match):

    inner = match.group(4)

    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)

    return (
        f'<span class="hex-aurora-up" '
        f'style="--ha-c1:{match.group(1)};--ha-c2:{match.group(2)};--ha-c3:{match.group(3)}">'
        f'{inner}</span>'
    )


def hex_aurora_up_static_replacer(match):

    inner = match.group(4)

    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)

    return (
        f'<span class="hex-aurora-up-static" '
        f'style="--ha-c1:{match.group(1)};--ha-c2:{match.group(2)};--ha-c3:{match.group(3)}">'
        f'{inner}</span>'
    )


def silver_replacer(match):

    inner = match.group(1)

    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)

    return f'<span class="silver-text">{inner}</span>'


def grow_replacer(match, word_level=False):

    inner = match.group(1)

    length = len(inner)

    chars = []

    for i, c in enumerate(inner):

        if c == " ":
            chars.append(" ")
            continue

        scale = 1 + (i / max(length - 1, 1)) * 0.6

        chars.append(
            f'<span class="grow-char" '
            f'style="font-size:{scale:.2f}em">{c}</span>'
        )

    if word_level:
        chars = _wrap_word_spans(chars)

    return f'<span class="text-grow">{"".join(chars)}</span>'


def shrink_replacer(match, word_level=False):

    inner = match.group(1)

    length = len(inner)

    chars = []

    for i, c in enumerate(inner):

        if c == " ":
            chars.append(" ")
            continue

        scale = 1.4 - (i / max(length - 1, 1)) * 0.4

        chars.append(
            f'<span class="grow-char" '
            f'style="font-size:{scale:.2f}em">{c}</span>'
        )

    if word_level:
        chars = _wrap_word_spans(chars)

    return f'<span class="text-grow">{"".join(chars)}</span>'


# =========================================================
# WINDOW REPLACERS
# =========================================================

def scrub_window_inner(inner):

    inner = fix_underline(inner)
    inner = escape_markdown_except_bold(inner)
    inner = re.sub(r"\*\*\*(.+?)\*\*\*", r"<strong><em>\1</em></strong>", inner, flags=re.DOTALL)
    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner, flags=re.DOTALL)
    return inner


def make_window(class_name, inner, extra_class=None, *, style=None):

    inner = scrub_window_inner(inner)
    if class_name == "alert-window":
        # Match the editor's inline italics without relying on Pandoc to parse
        # Markdown inside the comment/reply HTML elements.
        inner = re.sub(r"\*(.+?)\*", r"<em>\1</em>", inner)

    cls = class_name

    if extra_class:
        cls += f" {extra_class}"

    dotted = " ".join(f".{c.lstrip('.')}" for c in cls.split())
    dotted += " .ibooks-dark-theme-use-custom-text-color"
    if style:
        dotted += f' style="{html.escape(style, quote=True)}"'

    return f'\n::: {{{dotted}}}\n{inner}\n:::\n'


def scare_zone_replacer(match):

    inner = re.sub(r"\n+", "\n\n", match.group(1))
    inner = scrub_window_inner(inner)

    return (
        "\n::::: {.scare-zone}\n"
        ":::: {.scare-window}\n"
        "::: {.scare-page}\n"
        + inner + "\n"
        ":::\n"
        "::::\n"
        ":::::\n"
    )


def braun_text_replacer(class_name):
    def replacer(match):
        inner = re.sub(r"\n+", "\n\n", match.groupdict().get("inner", match.group(1)))
        extra_class = "nosp" if match.groupdict().get("nosp") else None
        return f"\n{make_window(class_name, inner, extra_class)}\n"
    return replacer


def padding_window_replacer(match):
    extra_class = match.group(1)
    # Resolve hard breaks before expanding the remaining paragraph boundaries.
    # Pairs of backslashes are escaped literals; only an unpaired one breaks.
    inner = re.sub(r"(?<!\\)((?:\\\\)*)\\\n", r"\1<br />", match.group(2))
    inner = re.sub(r"\n+", "\n\n", inner)
    return f'\n{make_window("padding-window", inner, extra_class)}\n'


def wiki_window_replacer(match):

    inner = match.group(1)

    if inner.lstrip().startswith("\\"):
        idx = inner.find("\\")
        inner = inner[:idx] + inner[idx + 1:]
        return make_window("wiki-window", inner, "no-meta")

    return make_window("wiki-window", inner)


def system_window_replacer(match):

    inner = match.group(1)

    if inner.lstrip().startswith("\\"):
        idx = inner.find("\\")
        inner = inner[:idx] + inner[idx + 1:]
        return make_window("system-window", inner, "no-fl-dividers")

    return make_window("system-window", inner)


def record_window_replacer(match):

    inner = match.group(1)

    if inner.lstrip().startswith("\\"):
        idx = inner.find("\\")
        inner = inner[:idx] + inner[idx + 1:]
        return make_window("record-window", inner, "no-meta")

    return make_window("record-window", inner)


def note_window_replacer(match):

    extra_class = match.group(1)
    inner = match.group(2)

    if inner.lstrip().startswith("\\"):
        idx = inner.find("\\")
        inner = inner[:idx] + inner[idx + 1:]
        extra_class = " ".join(filter(None, [extra_class, "no-meta"]))

    return make_window("note-window", inner, extra_class)


def debut_subs_replacer(text):
    """Convert }text} and {text{ sub markers (with optional [!] alert prefix)
    into their debut-achievement / alert-sub spans. Used across all debut
    star windows so clickable option entries render everywhere."""
    def sub_left(match):
        inner = match.group(1).strip()
        if inner.startswith("[!]"):
            return f'<span class="alert-sub alert-sub-left">{inner[3:].strip()}</span>'
        return f'<span class="debut-achievement-sub debut-achievement-sub-left">{inner}</span>'

    def sub_right(match):
        inner = match.group(1).strip()
        if inner.startswith("[!]"):
            return f'<span class="alert-sub alert-sub-right">{inner[3:].strip()}</span>'
        return f'<span class="debut-achievement-sub debut-achievement-sub-right">{inner}</span>'

    text = re.sub(r"\}([^\n}]+)\}", sub_left, text)
    text = re.sub(r"\{([^\n{]+)\{", sub_right, text)
    return text


def debut_alert_color(mods):
    """Accept a single hex accent, never arbitrary CSS from opening markers."""
    return build_library.debut_alert_color_style(mods)


def debut_window_replacer(match):
    open_slash = (match.group(1) or "").strip()
    mods = match.group(2) or ""
    inner = match.group(3)
    close_slash = (match.group(4) or "").strip()
    lines = inner.split("\n")
    title = lines[0].strip()
    if title.startswith("\\"):
        title = ""
        lines[0] = lines[0][1:] if lines[0].startswith("\\") else lines[0]
        lines[0] = lines[0].strip()
    body_lines = []
    for line in (lines[1:] if title else lines):
        if line.startswith("\\"):
            body_lines.append(line[1:])
        else:
            m = re.match(r"^\s*\[(.+?)\]\s*$", line)
            if m:
                body_lines.append(f'<div class="debut-window-label">{m.group(1)}</div>')
            else:
                body_lines.append(line)
    body = "\n".join(body_lines).strip()
    title_html = f'<div class="debut-window-title">{title}</div>\n\n' if title else ""
    classes = ["debut-window"]
    is_oct = bool(open_slash or close_slash or re.search(r"\boct\b", mods, re.IGNORECASE))
    if is_oct:
        classes.append("debut-window-oct")
    frame = '<div class="debut-window-frame" aria-hidden="true"><span class="debut-window-surface"></span></div>\n\n' if is_oct else ""
    return make_window(" ".join(classes), frame + debut_subs_replacer(title_html + body))


def debut_alert_replacer(match):
    open_slash = (match.group(1) or "").strip()
    mods = match.group(2) or ""
    inner = match.group(3).strip()
    close_slash = (match.group(4) or "").strip()
    inner = debut_subs_replacer(inner)
    is_oct = bool(open_slash or close_slash)
    classes = ["debut-alert"]
    # Check for centering marker
    if inner.startswith("::c::"):
        inner = inner[5:].strip()
        classes.append("debut-alert-center")
    if is_oct:
        classes.append("debut-window-oct")
    frame = '<div class="debut-window-frame" aria-hidden="true"><span class="debut-window-surface"></span></div>\n\n' if is_oct else ""
    style = debut_alert_color(mods) if not is_oct else None
    return make_window(" ".join(classes), frame + debut_subs_replacer(inner), style=style)




def _process_achievement_body(body_raw: str) -> str:
    def repl_block(m):
        inner = m.group(1)
        items = [l.strip() for l in inner.split("\n") if l.strip()]
        if not items:
            return ""
        parts = []
        for i, item in enumerate(items):
            parts.append(f'<div class="debut-achievement-list-item">{item}</div>')
            if i < len(items) - 1:
                parts.append('<div class="debut-achievement-list-divider"></div>')
        return '<div class="debut-achievement-list">\n' + "\n".join(parts) + '\n</div>'

    body = re.sub(r"\[\s*\n([\s\S]*?)\n\s*\]", repl_block, body_raw)
    body = re.sub(r"^\s*\[(.+?)\]\s*$", lambda m: f'<div class="debut-achievement-list">\n<div class="debut-achievement-list-item">{m.group(1)}</div>\n</div>', body, flags=re.MULTILINE)
    return body
def debut_achieve_replacer(match):
    open_slash = (match.group(1) or "").strip()
    inner = match.group(2)
    close_slash = (match.group(3) or "").strip()
    lines = inner.split("\n")
    title = lines[0].strip()
    if title.startswith("\\"):
        title = ""
        lines[0] = lines[0].replace("\\", "", 1).strip()
    body_raw = "\n".join(lines[1:] if title else lines).strip()
    body = _process_achievement_body(body_raw)
    title_html = f'<div class="debut-window-title">{title}</div>\n\n' if title else ""
    is_oct = bool(open_slash or close_slash)
    classes = ["debut-achievement"]
    if is_oct:
        classes.append("debut-window-oct")
    frame = '<div class="debut-window-frame" aria-hidden="true"><span class="debut-window-surface"></span></div>\n\n' if is_oct else ""
    return make_window(" ".join(classes), frame + debut_subs_replacer(title_html + body))


# =========================================================
# FOOTNOTES
# =========================================================

# The same custom-tag replacements the main pipeline applies to
# chapter text, kept here so footnote content gets identical
# formatting when it is rendered into the tooltip and the bottom card.
FOOTNOTE_TAG_REPLACEMENTS = [
    (re.compile(r"\$\$(.*?)\$\$", re.DOTALL), r'<span class="handwritten">\1</span>'),
    (re.compile(r"\$s(.+?)s\$", re.DOTALL), lambda m: smoke_replacer(m)),
    (re.compile(r"\$a(.+?)a\$", re.DOTALL), lambda m: aurora_replacer(m)),
    (re.compile(r"\$g(.+?)g\$", re.DOTALL), r'<span class="gold-text">\1</span>'),
    (re.compile(r"\$\*(.+?)\*\$", re.DOTALL), r'<span class="sparkle-text">\1</span>'),
    (re.compile(r"\$\((.+?)\)\$", re.DOTALL), r'<span class="moon-text">\1</span>'),
    (re.compile(r"\$ag(.+?)ag\$", re.DOTALL), lambda m: silver_replacer(m)),
    (re.compile(r"\$wo(.+?)wo\$", re.DOTALL), r'<span class="outline-white">\1</span>'),
    (re.compile(r"\$bo(.+?)bo\$", re.DOTALL), r'<span class="outline-black">\1</span>'),
    (re.compile(r"\$lat(.+?)lat\$", re.DOTALL), r'<span class="lato">\1</span>'),
    (re.compile(r"\$sst(.+?)sst\$", re.DOTALL), r'<span class="nanum-barun-gothic">\1</span>'),
    (re.compile(r"\$ips(.+?)ips\$", re.DOTALL), r'<span class="ibm-plex-sans">\1</span>'),
    (re.compile(r"\$lop(.*?)lop\$", re.DOTALL), r'<span class="lop">\1</span>'),
    (re.compile(r"\$smm(.*?)smm\$", re.DOTALL), r'<span class="monastery">\1</span>'),
    (re.compile(r"\$wnt(.*?)wnt\$", re.DOTALL), r'<span class="wash">\1</span>'),
    (re.compile(r"\$tst(.*?)tst\$", re.DOTALL), r'<span class="train-station">\1</span>'),
    (re.compile(r"\$100y(.*?)100y\$", re.DOTALL), r'<span class="joseon-100year">\1</span>'),
    (re.compile(r"\$hsb(.*?)hsb\$", re.DOTALL), r'<span class="twinklecasino">\1</span>'),
    (re.compile(r"\$hlr(.*?)hlr\$", re.DOTALL), r'<span class="hanbitlibrary">\1</span>'),
    (re.compile(r"\$bgc(.*?)bgc\$", re.DOTALL), r'<span class="birthdaygift">\1</span>'),
    (re.compile(r"#hx\(([^)]+)\)(.*?)hx#", re.DOTALL),
     lambda m: f'<span style="color:{m.group(1)}">{m.group(2)}</span>'),
    (re.compile(r"\$hxo\(([^)]+)\)(.*?)hxo#", re.DOTALL),
     lambda m: f'<span class="hex-outline{" ch1-darkness-title" if " ".join(m.group(2).split()) == "[Prophecy of the Apocalypse: Darkness Exploration Records]" else ""}" style="--hxo-color:{m.group(1)}">{m.group(2)}</span>'),
    (re.compile(r"\$hxa\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxa\$", re.DOTALL),
     lambda m: hex_aurora_replacer(m)),
    (re.compile(r"\$hxas\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxas\$", re.DOTALL),
     lambda m: hex_aurora_static_replacer(m)),
    (re.compile(r"\$hxau\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxau\$", re.DOTALL),
     lambda m: hex_aurora_up_replacer(m)),
    (re.compile(r"\$hxaus\(([^)]+)\)\(([^)]+)\)\(([^)]+)\)(.*?)hxaus\$", re.DOTALL),
     lambda m: hex_aurora_up_static_replacer(m)),
    (re.compile(r"\|<(.+?)<\|", re.DOTALL), lambda m: scroll_replacer(m, "left")),
    (re.compile(r"\|>(.+?)>\|", re.DOTALL), lambda m: scroll_replacer(m, "right")),
]


def render_footnote_text(text):
    """Render footnote content with the same formatting as chapter text."""
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"\*(.+?)\*", r"<em>\1</em>", text)

    # Protect link URLs (which may contain _ [ ] ( ) etc.) from the tag
    # replacements below, then restore the built <a> tags afterwards.
    link_placeholders = {}

    def save_markdown_link(m):
        key = f"\x00FN-L{len(link_placeholders)}\x00"
        link_placeholders[key] = f'<a href="{m.group(2).strip()}">{m.group(1).strip()}</a>'
        return key

    def save_bare_url(m):
        key = f"\x00FN-L{len(link_placeholders)}\x00"
        url = m.group(1)
        link_placeholders[key] = f'<a href="{url}">{url}</a>'
        return key

    text = re.sub(r"(?<!!)\[([^\]]+)\]\(([^)]+)\)", save_markdown_link, text)
    text = re.sub(r"(?<![\"'>])(https?://[^\s<>\"')]+)", save_bare_url, text)

    for pattern, repl in SIMPLE_REPLACEMENTS:
        text = pattern.sub(repl, text)
    for pattern, repl in FOOTNOTE_TAG_REPLACEMENTS:
        text = pattern.sub(repl, text)
    text = fix_underline(text)
    text = text.replace('\n\n', '<br><br>')
    text = text.replace('\n', '<br>')

    for key, val in link_placeholders.items():
        text = text.replace(key, val)
    return text

def safe_html(text):
    """Escape HTML special characters but preserve existing HTML tags."""
    parts = re.split(r'(<[^>]*>)', text)
    result = []
    for i, part in enumerate(parts):
        if i % 2 == 1:
            result.append(part)
        else:
            result.append(html.escape(part))
    return ''.join(result)

def fix_underline(text):
    """Convert [text]{.underline} to <span class="underline">text</span>.
    Uses bracket-depth counting to correctly handle nested brackets."""
    while True:
        marker = "{.underline}"
        idx = text.find(marker)
        if idx == -1:
            break
        close_bracket = idx - 1
        if close_bracket < 0 or text[close_bracket] != "]":
            break
        depth = 1
        pos = close_bracket - 1
        while pos >= 0 and depth > 0:
            ch = text[pos]
            if ch == "]":
                depth += 1
            elif ch == "[":
                depth -= 1
            pos -= 1
        if depth != 0:
            break
        open_bracket = pos + 1
        inner = text[open_bracket + 1 : close_bracket]
        text = (
            text[:open_bracket]
            + '<span class="underline">'
            + inner
            + "</span>"
            + text[idx + len(marker) :]
        )
    return text


def sms_window_replacer(match):
    inner = match.group(1)
    lines = inner.split("\n")
    speaker_colors = {
        'PMD': '#FFF8D9', 'SAH': '#FFF0E1', 'BSJ': '#EDF5FF',
        'LSJ': '#F2ECFF', 'KRB': '#FDE8F1', 'CE': '#FFE5E5',
        'RCW': '#EAF8F2'
    }
    html_parts = []
    for raw in lines:
        trimmed = raw.strip()
        if not trimmed:
            continue
        dash_left = re.match(r"^[-–—]\s*(.+)", trimmed)
        dash_right = re.match(r"(.+)\s*[-–—]$", trimmed)
        if dash_left:
            content = dash_left.group(1)
            sp = re.match(r"^(PMD|SAH|BSJ|LSJ|KRB|CE|RCW):\s*", content)
            color = speaker_colors[sp.group(1)] if sp else None
            display = fix_underline(safe_html(content[sp.end():] if sp else content))
            style = f' style="background:{color};color:#222"' if color else ''
            html_parts.append(f'<div class="sms-bubble sms-left"{style}>{display}</div>')
        elif dash_right:
            content = dash_right.group(1)
            sp = re.match(r"^(PMD|SAH|BSJ|LSJ|KRB|CE|RCW):\s*", content)
            color = speaker_colors[sp.group(1)] if sp else None
            display = fix_underline(safe_html(content[sp.end():] if sp else content))
            style = f' style="background:{color};color:#222"' if color else ''
            html_parts.append(f'<div class="sms-bubble sms-right"{style}>{display}</div>')
        else:
            html_parts.append(f'<div class="sms-bubble sms-center">{fix_underline(safe_html(trimmed))}</div>')
    return make_window("sms-window", "\n\n".join(html_parts))


def escape_leading_block_markup(text: str) -> str:
    """Escape a leading character that pandoc would parse as block markup
    (bullet/numbered lists, headings, quotes) so description lines render
    as plain paragraphs instead of swallowing the rest of the window."""
    return re.sub(r"^([+*#>]|\d+[.)])(?=\s|$)", r"\\\1", text)


INNER_WINDOW_OPEN_RE = re.compile(r"^:::\s*\{\s*(\.[\w-]+(?:\s+\.[\w-]+)*)\s*\}\s*$")


def comment_window_replacer(match):
    inner = match.group(1)
    lines = inner.split("\n")
    title = ""
    desc_lines = []
    items = []
    in_comments = False
    nested_stack = []

    for raw in lines:
        line = raw.strip()
        
        open_m = INNER_WINDOW_OPEN_RE.match(line)
        if open_m:
            classes = " ".join(c.lstrip(".") for c in open_m.group(1).split())
            if not in_comments:
                nested_stack.append(classes)
                desc_lines.append(f'<div class="{classes}">')
            continue
        if line == ":::" and nested_stack and not in_comments:
            nested_stack.pop()
            desc_lines.append("</div>")
            continue
        if line.startswith("["):
            title = fix_underline(safe_html(line.strip()))
        elif line.startswith(":"):
            desc_lines = [escape_leading_block_markup(fix_underline(safe_html(line.replace(":", "", 1).strip())))]
        elif line.startswith("-") or line.startswith("\u2013") or line.startswith("\u2014"):
            in_comments = True
            content = re.sub(r"^[\u2014\u2013-]", "", line).strip()
            items.append((fix_underline(safe_html(content)), 0))
        elif line.startswith("\u2937") or line.startswith("\u2514") or line.startswith("\u221F"):
            in_comments = True
            depth = 0
            content = line
            while content.startswith("\u2937") or content.startswith("\u2514") or content.startswith("\u221F"):
                depth += 1
                content = re.sub(r"^[\u2937\u2514\u221F]", "", content).lstrip()
            if depth > 3:
                depth = 3
            items.append((fix_underline(safe_html(content.strip())), depth))
        elif line.startswith("\x00CW") and in_comments:
            items.append((line, None))
        elif line and not in_comments:
            desc_lines.append(escape_leading_block_markup(fix_underline(safe_html(line))))

    html_parts = []
    if title or desc_lines:
        html_parts.append('<div class="comment-post-header">')
        if title:
            html_parts.append(f'<div class="comment-post-title">{title}</div>')
        if desc_lines:
            html_parts.append('<div class="comment-post-desc">')
            html_parts.append("\n\n".join(desc_lines))
            html_parts.append('</div>')
        html_parts.append('</div>')
    if items:
        html_parts.append('<div class="comment-section">')
        for text, depth in items:
            if depth is None:
                html_parts.append(text)
            elif depth == 0:
                html_parts.append(f'<div class="comment">{text}</div>')
            else:
                html_parts.append(
                    f'<div class="comment-reply depth-{depth}">'
                    f'<span class="reply-icon">\u2937</span>'
                    f'<span class="reply-body">{text}</span></div>'
                )
        html_parts.append('</div>')
    classes = ["alert-window"]
    if getattr(match, "oct", False):
        classes.append("debut-window-oct")
    frame = '<div class="debut-window-frame" aria-hidden="true"><span class="debut-window-surface"></span></div>\n\n' if getattr(match, "oct", False) else ""
    return make_window(" ".join(classes), frame + "\n\n".join(html_parts),
                       "comment-window-left" if getattr(match, "left", False) else None)


def _comment_window_markers():
    return (
        re.compile(r"^[ \t]*★\$/?(?:[ \t]+left)?[ \t]*$", re.MULTILINE),
        re.compile(r"^[ \t]*/?\$★[ \t]*$", re.MULTILINE),
    )


def _outermost_comment_windows(text):
    """Return (open_start, open_end, close_start, close_end) spans of the
    top-level ★$ … $★ windows in text, using depth counting so a nested window
    pairs with its own closing marker instead of the first $★ it sees."""
    open_re, close_re = _comment_window_markers()
    opens = [(m.start(), m.end()) for m in open_re.finditer(text)]
    closes = [(m.start(), m.end()) for m in close_re.finditer(text)]
    stack = []
    result = []
    i = j = 0
    while i < len(opens) or j < len(closes):
        if j >= len(closes) or (i < len(opens) and opens[i][0] < closes[j][0]):
            stack.append(opens[i])
            i += 1
        else:
            if stack:
                open_start, open_end = stack.pop()
                if not stack:
                    result.append((open_start, open_end, closes[j][0], closes[j][1]))
            j += 1
    return result


class _CommentWindowMatch:
    """Shim exposing match.group(1) to comment_window_replacer."""

    def __init__(self, text, left=False, oct=False):
        self._text = text
        self.left = left
        self.oct = oct

    def group(self, n=0):
        if n in (0, 1):
            return self._text
        return None


def replace_comment_windows(text, replacer):
    """Render every ★$ … $★ comment window in text to HTML.

    Unlike the old non-greedy regex, windows can nest: a ★$ $★ written inside
    another window's body is matched by depth counting, converted to HTML first,
    and then embedded into the outer window as a single-line token so the outer
    parser sees one line (it lands in the window's description area, or in the
    comment section if it appears after comment lines).
    """
    counter = [0]

    def mask(body):
        windows = _outermost_comment_windows(body)
        if not windows:
            return body, {}
        out = []
        last = 0
        tokens = {}
        for open_start, open_end, close_start, close_end in windows:
            out.append(body[last:open_start])
            inner = body[open_end:close_start]
            masked_inner, subs = mask(inner)
            open_text = body[open_start:open_end]
            left = open_text.strip().endswith("left")
            oct = "/" in open_text
            html = replacer(_CommentWindowMatch(masked_inner, left, oct))
            for key, val in subs.items():
                html = html.replace(key, val)
            counter[0] += 1
            key = f"\x00CW{counter[0]}\x00"
            tokens[key] = html
            out.append(key)
            last = close_end
        out.append(body[last:])
        return "".join(out), tokens

    masked, tokens = mask(text)
    for key, val in tokens.items():
        masked = masked.replace(key, val)
    return masked


# =========================================================
# MAIN CONVERTER
# =========================================================

def scroll_replacer(match, direction):
    inner = match.group(1)
    inner = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", inner)
    cls = "scroll-left" if direction == "left" else "scroll-right"
    return (
        f'<span class="scroll-wrap {cls}">'
        f'<span class="scroll-sizer"><span class="scroll-text">{inner}</span></span>'
        f'<span class="scroll-track">'
        f'<span class="scroll-text">{inner}</span>'
        f'<span class="scroll-text">{inner}</span>'
        f'</span></span>'
    )


def transition_replacer(match):
    duration = match.group(1)
    parts = [p.strip() for p in match.group(2).split(">")]
    if len(parts) > 6:
        return re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", parts[0])
    dur_style = ""
    if duration and re.fullmatch(r"\d+(\.\d+)?(ms|s)", duration):
        dur_style = f"--tt-slot:{duration};"
    items = "".join(
        '<span class="transition-item" style="--tt-i:%d">%s</span>' % (
            i,
            re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", p),
        )
        for i, p in enumerate(parts)
    )
    return (
        '<span class="transition-text" data-count="%d" style="%s--tt-count:%d">%s</span>'
        % (len(parts), dur_style, len(parts), items)
    )


def convert_chapter(content, *, chapter1_gsgw=False):

    content = build_library.resolve_dash_joiners(content)
    content = process_twitter_urls(content)

    # protect twitter-embed divs from SIMPLE_REPLACEMENTS
    tw_placeholders = {}
    def protect_twitter(text):
        def save(m):
            key = f"\x00TW{len(tw_placeholders)}\x00"
            tw_placeholders[key] = m.group(0)
            return key
        return re.sub(
            r'<div class="twitter-embed"[^>]*>.*?</div>\s*</div>',
            save,
            text,
            flags=re.DOTALL
        )
    content = protect_twitter(content)

    # transition text must be processed before any formatting tag is converted
    # to HTML (their <span> output contains ">" which would break the split)
    content = TRANSITION_TEXT_RE.sub(transition_replacer, content)

    footnotes = {}
    fn_placeholders = {}

    def footnote_ref_replacer(m):
        num = int(m.group(1))
        text = m.group(2)
        tip_html = render_footnote_text(text)
        key = f"\x00FN{len(fn_placeholders)}\x00"
        footnotes[num] = tip_html
        fn_placeholders[key] = (
            f'<span class="fn-ref" id="fn-ref-{num}" tabindex="0" role="button">'
            f'[{num}]<span class="fn-tip"><strong>{num}.</strong> {tip_html}</span></span>'
        )
        return key

    content = FOOTNOTE_RE.sub(footnote_ref_replacer, content)

    content = SHAKE_RE.sub(r'<span class="shake">\1</span>', content)

    content = SHAKE_CHAR_WORD_RE.sub(lambda m: shake_char_replacer(m, word_level=True), content)
    content = SHAKE_CHAR_RE.sub(shake_char_replacer, content)

    content = WAVE_WORD_RE.sub(lambda m: wave_char_replacer(m, word_level=True), content)
    content = WAVE_RE.sub(wave_char_replacer, content)

    content = VISIBLE_HR_RE.sub('<hr class="visible-hr">', content)
    content = INVISIBLE_HR_RE.sub('<hr class="invisible-hr">', content)

    content = SUBTLEDISTORT_WORD_RE.sub(lambda m: subtle_replacer(m, word_level=True), content)
    content = SUBTLEDISTORT_RE.sub(subtle_replacer, content)

    content = GROW_WORD_RE.sub(lambda m: grow_replacer(m, word_level=True), content)
    content = GROW_RE.sub(grow_replacer, content)

    content = SHRINK_WORD_RE.sub(lambda m: shrink_replacer(m, word_level=True), content)
    content = SHRINK_RE.sub(shrink_replacer, content)

    # protect markdown image syntax from SIMPLE_REPLACEMENTS
    img_placeholders = {}
    def protect_patterns(text):
        def save(key_store):
            def save_inner(m):
                key = f"\x00IMG{len(key_store)}\x00"
                key_store[key] = m.group(0)
                return key
            return save_inner
        text = re.sub(r'!\[.*?\]\(.*?\)', save(img_placeholders), text)
        return text
    content = protect_patterns(content)

    for pattern, repl in SIMPLE_REPLACEMENTS:
        content = pattern.sub(repl, content)

    content = TRIPLE_STRIKE_RE.sub(r'<span class="triple-strike">\1</span>', content)

    content = re.sub(r"\$\$(.*?)\$\$", r'<span class="handwritten">\1</span>', content, flags=re.DOTALL)

    content = SMOKE_RE.sub(smoke_replacer, content)

    content = AURORA_RE.sub(aurora_replacer, content)

    content = GOLD_RE.sub(r'<span class="gold-text">\1</span>', content)

    content = SPARKLE_RE.sub(r'<span class="sparkle-text">\1</span>', content)

    content = MOON_RE.sub(r'<span class="moon-text">\1</span>', content)

    content = SILVER_RE.sub(silver_replacer, content)

    content = OUTLINE_WHITE_RE.sub(r'<span class="outline-white">\1</span>', content)
    content = OUTLINE_BLACK_RE.sub(r'<span class="outline-black">\1</span>', content)

    content = HEX_COLOR_RE.sub(lambda m: f'<span style="color:{m.group(1)}">{m.group(2)}</span>', content)

    content = HEX_OUTLINE_RE.sub(
        lambda m: f'<span class="hex-outline{" ch1-darkness-title" if " ".join(m.group(2).split()) == "[Prophecy of the Apocalypse: Darkness Exploration Records]" else ""}" style="--hxo-color:{m.group(1)}">{m.group(2)}</span>',
        content
    )

    content = HEX_AURORA_RE.sub(hex_aurora_replacer, content)

    content = HEX_AURORA_STATIC_RE.sub(hex_aurora_static_replacer, content)

    content = HEX_AURORA_UP_RE.sub(hex_aurora_up_replacer, content)

    content = HEX_AURORA_UP_STATIC_RE.sub(hex_aurora_up_static_replacer, content)

    content = SCROLL_LEFT_RE.sub(lambda m: scroll_replacer(m, "left"), content)
    content = SCROLL_RIGHT_RE.sub(lambda m: scroll_replacer(m, "right"), content)

    # restore protected patterns
    for key, val in img_placeholders.items():
        content = content.replace(key, val)
    for key, val in tw_placeholders.items():
        content = content.replace(key, val)

    content = DISTORT_WORD_RE.sub(lambda m: distorted_replacer(m, word_level=True), content)
    content = DISTORT_RE.sub(distorted_replacer, content)

    content = GLITCH_D_RE.sub(glitch_d_replacer, content)

    content = re.sub(r"#f>#(.*?)#f>#", character_fade_replacer("right"), content, flags=re.DOTALL)
    content = re.sub(r"#f<#(.*?)#f<#", character_fade_replacer("left"), content, flags=re.DOTALL)

    content = WIKI_WINDOW_RE.sub(wiki_window_replacer, content)

    content = BLACK_WINDOW_RE.sub(
        lambda m: make_window("black-window", m.group(1)),
        content
    )

    content = SYSTEM_WINDOW_RE.sub(system_window_replacer, content)

    content = PLAIN_WINDOW_RE.sub(
        lambda m: make_window(
            "plain-window",
            m.group(1),
            "ch1-darkness-welcome"
            if chapter1_gsgw and "Welcome, Explorer of the Darkness." in m.group(1)
            else None,
        ),
        content
    )

    content = BARE_WINDOW_RE.sub(
        lambda m: make_window("bare-window", m.group(2), m.group(1)),
        content
    )

    content = RECORD_WINDOW_RE.sub(record_window_replacer, content)

    content = FOLLOWUP_WINDOW_RE.sub(
        lambda m: make_window("plain-window", m.group(1)),
        content
    )

    content = AMPERSAND_WINDOW_RE.sub(
        lambda m: make_window("followup-window", m.group(1)),
        content
    )

    content = NOTE_WINDOW_RE.sub(note_window_replacer, content)

    content = STICKY_WINDOW_RE.sub(
        lambda m: make_window("sticky-window", m.group(2), "align-left" if m.group(1) else None),
        content
    )

    content = PAPER_BOAT_WINDOW_RE.sub(
        lambda m: make_window("paper-boat", m.group(2), "paper-boat-nanum-barun-gothic" if m.group("doc") else None),
        content
    )

    content = BRAUN_WINDOW_RE.sub(
        lambda m: make_window("braun-screen", m.group(1)),
        content
    )

    content = BRAUN_TV_TEXT_RE.sub(braun_text_replacer("braun-tv-text"), content)
    content = BRAUN_DOLL_TEXT_RE.sub(braun_text_replacer("braun-doll-text"), content)
    content = PADDING_WINDOW_RE.sub(padding_window_replacer, content)

    content = NEW_PAGE_WINDOW_RE.sub(scare_zone_replacer, content)

    # star windows (debut-specific)
    content = DEBUT_ALERT_RE.sub(debut_alert_replacer, content)
    content = DEBUT_WINDOW_RE.sub(debut_window_replacer, content)
    content = DEBUT_ACHIEVE_RE.sub(debut_achieve_replacer, content)


    # sms and comment windows
    content = SMS_WINDOW_RE.sub(sms_window_replacer, content)
    content = replace_comment_windows(content, comment_window_replacer)

    # restore footnote placeholders (tooltip HTML) before pandoc
    for key, val in fn_placeholders.items():
        content = content.replace(key, val)

    # build footnotes HTML separately (rendered as a card in the layout)
    footnotes_html = ""
    if footnotes:
        lines = []
        for num in sorted(footnotes):
            lines.append(f'<li value="{num}" id="fn-{num}">{footnotes[num]} <a href="#fn-ref-{num}" class="fn-back" aria-label="Back to reference {num} in text">↩</a></li>')
        footnotes_html = '<div class="footnotes">\n<ol>\n' + '\n'.join(lines) + '\n</ol>\n</div>\n'

    try:
        proc = subprocess.run(
            ["pandoc", "--from", "markdown-definition_lists+smart-tex_math_dollars-subscript-superscript-citations-pipe_tables-grid_tables", "--to", "html", "--quiet"],
            input=content.encode("utf-8"),
            capture_output=True,
            timeout=120
        )
        if proc.returncode != 0:
            err = proc.stderr.decode().strip()
            print(f"Pandoc error: {err}")
            return f"<p>Error converting content: {err}</p>", footnotes_html
        html_out = proc.stdout.decode("utf-8")
        html_out = STANDALONE_TEXTSUB_RE.sub(
            r'<p class="text-sub-block"><span class="text-sub">\1</span></p>',
            html_out
        )
        html_out = GAUGE_RE.sub(
            lambda m: f'<pre class="gauge">{m.group(1).replace(chr(13), "").strip(chr(10))}</pre>',
            html_out
        )
        return process_html_images(html_out), footnotes_html
    except subprocess.TimeoutExpired:
        print("Pandoc timed out on a chapter — skipping")
        return "<p>Chapter skipped due to conversion timeout.</p>", footnotes_html


# =========================================================
# BUILD TASK
# =========================================================

def process_task(task, template_str):

    html_content, footnotes_html = convert_chapter(
        task["content"], chapter1_gsgw=task.get("chapter1_gsgw", False)
    )

    safe_html = (
        html_content
        .replace("`", "\\`")
        .replace("${", "$\\{")
    )

    safe_footnotes = (
        footnotes_html
        .replace("`", "\\`")
        .replace("${", "$\\{")
    )

    meta_json = json.dumps(
        task["meta"],
        ensure_ascii=False
    )

    output = template_str.replace(
        "let ch_meta = null;",
        f"let ch_meta = {meta_json};"
    )

    output = output.replace(
        'let html_content = "";',
        f'let html_content = `{safe_html}`;'
    )

    output = output.replace(
        'let footnotes = "";',
        f'let footnotes = `{safe_footnotes}`;'
    )

    # pandoc emits CRLF on Windows; writing that in text mode would turn each
    # line into "\r\r\n" (i.e. a blank line) inside the generated pages.
    output = output.replace("\r\n", "\n")

    task["dest"].write_text(
        output,
        encoding="utf-8"
    )


# =========================================================
# THUMBNAIL EXTRACTION
# =========================================================

THUMB_W = 320
THUMB_H = 240

def extract_thumbnail(cbz_path, output_path, page_index=0):
    try:
        with zipfile.ZipFile(cbz_path, "r") as z:
            names = sorted(
                n for n in z.namelist()
                if not n.endswith("/") and re.search(r'\.(png|jpg|jpeg|webp)$', n, re.I)
            )
            if not names:
                return False
            idx = page_index % len(names)
            data = z.read(names[idx])
            img = Image.open(BytesIO(data))
            # Center crop to 4:3 then resize
            if img.width / img.height > 4 / 3:
                crop_w = int(img.height * 4 / 3)
                crop_h = img.height
            else:
                crop_w = img.width
                crop_h = int(img.width * 3 / 4)
            left = (img.width - crop_w) // 2
            top = (img.height - crop_h) // 2
            img = img.crop((left, top, left + crop_w, top + crop_h))
            img = img.resize((THUMB_W, THUMB_H), Image.LANCZOS)
            output_path.parent.mkdir(parents=True, exist_ok=True)
            img.save(output_path, "WEBP", quality=80)
            return True
    except Exception as e:
        print(f"  Thumbnail error for {cbz_path.name}: {e}")
        return False


def get_thumb_page_index(thumb_dir, slug):
    idx_path = thumb_dir / f"{slug}.txt"
    if idx_path.exists():
        try:
            return int(idx_path.read_text().strip())
        except (ValueError, OSError):
            pass
    return 0


def save_thumb_page_index(thumb_dir, slug, index):
    idx_path = thumb_dir / f"{slug}.txt"
    idx_path.parent.mkdir(parents=True, exist_ok=True)
    idx_path.write_text(str(index))


# =========================================================
# MAIN
# =========================================================

def main():

    if not TEMPLATE_PATH.exists():
        print(f"Template not found: {TEMPLATE_PATH}")
        return

    template_str = TEMPLATE_PATH.read_text(
        encoding="utf-8"
    )

    copy_illustrations()

    paths = []

    for root_name in ["chapters/gsgw", "chapters/manwha"]:
        root_path = (REPO_ROOT / root_name).resolve()
        if root_path.exists():
            for d in sorted(os.listdir(root_path)):
                if (root_path / d).is_dir():
                    paths.append(os.path.join(root_name, d))

    tasks_data = []

    meta_map = {}
    if META_OUTPUT_PATH.exists():
        try:
            meta_map = json.loads(META_OUTPUT_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass

    discussion_map = load_discussion_map()
    print(f"Loaded discussion map: {len(discussion_map)} entries")

    for p in paths:

        path = (REPO_ROOT / p).resolve()

        if not path.exists():
            continue

        master_path = path / "metadata.md"

        if not master_path.exists():
            continue

        master = frontmatter.load(master_path)

        bookID = master.get("metaBook", "gsgw")
        bookTL = master.get("metaTl", "fantl").lower()

        meta_map.setdefault(bookID, {})
        meta_map[bookID][bookTL] = []

        md_files = sorted(
            f for f in os.listdir(path)
            if f.endswith(".md") and f != "metadata.md"
        )
        cbz_files = sorted(
            f for f in os.listdir(path)
            if f.endswith(".cbz")
        )

        if md_files:
            for file in md_files:

                post = frontmatter.load(path / file)

                slug = post.metadata.get("slug")

                if not slug:
                    continue

                # Inject correct discussion number from map (0 = no mapping, use pathname fallback)
                correct_discussion = get_discussion_number(discussion_map, bookID, bookTL, slug)
                post.metadata["discussion"] = correct_discussion

                if TWITTER_URL_RE.search(post.content):
                    post.metadata["illustration"] = True

                meta_map[bookID][bookTL].append(post.metadata)

                out_dir = (
                    OUTPUT_ROOT
                    / str(bookID)
                    / str(bookTL)
                    / str(slug)
                )

                out_dir.mkdir(
                    parents=True,
                    exist_ok=True
                )

                tasks_data.append({
                    "content": post.content,
                    "chapter1_gsgw": bookID == "gsgw" and str(slug) == "1",
                    "meta": post.metadata,
                    "dest": out_dir / "+page.svelte"
                })

        elif cbz_files:
            thumbs_dir = REPO_ROOT / "chapters" / "manwha" / "thumbnails"
            static_thumbs_dir = (
                REPO_ROOT
                / "website" / "static"
                / "chapters" / "manwha"
                / "thumbnails"
            )

            for i, f in enumerate(cbz_files):
                try:
                    stem = Path(f).stem
                    slug = str(int(stem))
                except ValueError:
                    slug = str(i + 1)

                # Extract thumbnail (first page) — only if missing
                thumb_path = thumbs_dir / f"{slug}.webp"
                if not thumb_path.exists():
                    extract_thumbnail(path / f, thumb_path, 0)

                if thumb_path.exists():
                    static_thumbs_dir.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(str(thumb_path), str(static_thumbs_dir / f"{slug}.webp"))

                meta_map[bookID][bookTL].append({
                    "title": f"Chapter {slug}",
                    "category": f"Chapter {slug}",
                    "index": i,
                    "slug": slug,
                    "thumb": f"/chapters/manwha/thumbnails/{slug}.webp",
                })

    META_OUTPUT_PATH.write_text(
        json.dumps(meta_map, indent=2),
        encoding="utf-8"
    )

    build_library.build_alttext()
    build_library.build_characters()

    if not tasks_data:
        print("No chapters found.")
        return

    total = len(tasks_data)

    print(f"Starting build for {total} chapters...")

    workers = min(
        os.cpu_count() or 4,
        total
    )

    with ProcessPoolExecutor(max_workers=workers) as executor:

        futures = {
            executor.submit(
                process_task,
                task,
                template_str
            ): task
            for task in tasks_data
        }

        done = 0
        errors = 0

        for future in as_completed(futures):
            try:
                future.result()
            except Exception as e:
                task = futures[future]
                print(f"Failed: {task['dest'].name} — {e}")
                errors += 1

            done += 1

            if done % 10 == 0 or done == total:
                print(f"Generated {done}/{total} chapters ({errors} errors)...")

    print(f"Build complete with {errors} errors.")


if __name__ == "__main__":
    main()
