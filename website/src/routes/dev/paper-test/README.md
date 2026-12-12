This isolated development route is prerendered at `/dev/paper-test/`. It deliberately
uses the root layout, like the other standalone `/dev` tools, to avoid mounting the
website layout's animated background shader and blur or the reader's settings,
comments, navigation, and effects. It is not linked from public navigation.

Open `/dev/paper-test/?mode=A&count=35&theme=dark`. Modes A–E, counts 10/25/35, and
themes dark/light are supported. Query parameters override this page's own saved
settings. Applying a selection performs a full document navigation. No workload
is mounted until the query/storage selection has resolved; only the requested
number of windows in the selected mode is mounted. Reader settings are neither
read nor written. JavaScript is required for the interactive workload.

`chapter-280.json` is a static fixture of all 35 paper interiors and 199 ordinary
paragraphs preceding them from the generated Chapter 280 HTML. Its source chapter
is `chapters/gsgw/fantl/0281.md` (the filename is offset from the chapter number).
Handwriting (Caveat), italics, right alignment, intentional blank paragraphs,
line breaks, nonbreaking spaces, and faded text are preserved. Other window types,
illustrations, effects, chapter chrome, and prose after the last paper are omitted.
The fixture does not require generated chapter routes to exist during a build.

`paper-test.css` copies the production paper section of
`src/lib/reader/reader-windows.css`, replacing its container selector with the
test-only scope. A has the original rules; B disables only its filter; C disables
the paper and corner clip paths; D disables both. The local reader geometry uses
the default Libron 25px / 450 weight / 1.8 line height, 0.5315 font-size adjustment,
reader container/card padding, solid background, and prose typography. Themes use
the reader's sunset (default dark) and light palettes from the existing app CSS.

E keeps the same dimensions, padding, text layout, white paper, and 36px fold.
Overlapping rectangular background layers leave a real transparent corner cutout.
A hard gradient paints the triangular fold with the original left/bottom borders.
A positioned empty span paints the paper above a lower rectangular pseudo-element
with a standard `box-shadow`, covering its inner shadow edge. This adds one small
DOM element per paper, without a filter, clip path, mask, transform, animation, or
explicit compositor promotion. The shadow near the cutout approximates the
original rather than tracing its entire alpha silhouette. Lower rendering cost
and crash resistance are hypotheses to confirm on actual iPhones.

Manual verification: test all five modes at each count, check both themes at
mobile widths, reload/reopen query URLs, and copy/edit the report. On an iPhone,
take at least three consecutive native screenshots in each mode at the same
scroll position; repeat farther down the sample and in Safari and Brave. Desktop
browser screenshots and responsive sizing cannot reproduce iOS's native screenshot
pipeline or prove the crash is fixed. Record failures in the report before moving
to the next mode, and copy notes before applying another selection.
