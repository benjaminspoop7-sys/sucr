# Sucr UI/UX review — visual and motion upgrades (2026-11-16)

Method: the real renderer (`app/src/renderer/app.css`, 3553 lines, plus
`index.html` / `sucr.ts`) measured by grep, not impression; each finding is
tagged **confirmed** (a counted site with line numbers) or **hypothesis**
(worth a look, not proven). The Stageshow hero demo
(`~/.qoder/skills/stageshow/examples/sucr/`) was built as the animated
proof-of-upgrade: it embodies the patterns proposed here and passes the
stageshow gate (`examples/sucr/REHEARSAL.md`). No production code was changed
by this review.

**Platform scope (ruled 2026-11-16): Sucr is Windows-only — no macOS, no
Linux.** The packaging already reflects it (`src-tauri/tauri.conf.json` bundle
`targets: ["nsis"]`, no `dmg`/`appimage`/`deb`). Every recommendation below
assumes Fluent/Win32 conventions: native caption buttons (min/max/close on the
right, close-red on hover), a 32px titlebar, square-ish 8px window corners —
not macOS traffic lights. The Stageshow demo was re-chromed to match: its
`Window` now wears a Windows caption bar (the kit's `Window` is macOS-only, so
this is a `.su`-scoped override). One optional cleanup: `paths.rs` still keeps
a macOS/Linux `default_dir` fallback (paths.rs:293–300) and a `#[cfg(unix)]`
test — harmless dead branches on a Windows-only build; removing them is a
tested-logic refactor, not owed by this decision.

## Already strong (confirmed — do not spend bytes here)

- **Token discipline.** 53 `var(--dur-*)` uses; easing is tokenized except the
  4 recorded flick exceptions (OPEN-3 class in MOTION.md: `ease-in-out` ×2,
  `ease` ×2).
- **No `transition: all` anywhere** (0 sites).
- **Reduced motion is a system, not a list.** One media block for the
  pre-attribute gap + one blanket `html[data-motion="reduced"]` collapse
  (app.css:3013–3040), with the single `.tabs` exemption documented and
  justified. Durations collapse rather than vanish, so fill-forwards end
  states still land. This is better than per-component fallback lists.
- **Numbers are tabular** at 12+ sites; the rate/byte figures already roll.
- **The wave signature exists on the real rails** (`wave-travel`, guarded) —
  the demo's hero bar is a translation of the product, not an invention.
- Flat surfaces, hairlines, no gradients or glow — matches the taste rule.

## Findings and proposals (ranked)

1. **Layout-property transitions — 7 sites (confirmed).** `width`/`left`
   animate layout every frame: app.css:1163, 1279, 1663, 3139 (rails),
   1313 (`left`), 2039 and 2236 (rail hover-expand, `width` + `transform`).
   Proposal: progress rails → `transform: scaleX` with `transform-origin:
   left` (a pure bar has no text to reflow; the paint stays on the compositor
   and the filled edge stops quantizing at odd widths). The nav pill's `left`
   → `translateX`. Keep `width` only where content must reflow (the rail
   expand at 2039/2236), or convert it too after checking the label behavior.
   Cost: CSS prose — 0 B at the 512 B granularity.
2. **Bare durations — 8 sites (confirmed).** `180ms` ×5, `140ms` ×2, `tabTap
   180ms` (app.css:122, 172, 2236, 2264, 2276, 2288, 2324–2325). Proposal:
   promote to the existing duration tokens so pacing stays retunable in one
   place. 0 B.
3. **`will-change` is absent everywhere (confirmed: 0 sites).** The
   perpetually-animating decorations (`wireShimmer`, `ekgCleanTrace`,
   `sunSpinFlare`, `suckerBlockRipple`) repaint inside the main layer.
   **Hypothesis** (not measured here): the 2–3 that visibly run during an
   active download would glide better on their own layer. Needs one frame-time
   pass on the Dev build before adding anything; spray is worse than none.
   The stageshow gate independently flagged this class once ("steps in its
   box … give it or a parent a lasting layer").
4. **One-lit-color audit (hypothesis).** The demo proved the rule reads: the
   accent leads, success green is reserved for finished states, and the eye
   lands on the result. Proposal: sweep the app's color sites for any hue
   competing on the active row (route stripes are the known exception — they
   carry attribution data, so they stay).
5. **Done-state crossfade (pattern, from the demo).** The demo swaps the live
   rate for the Done badge inside one grid cell — neither pops, the cell never
   resizes. The real row's finished state should be checked against this
   (**unverified** what the shipped row does today — read the row's done CSS
   before proposing a change).
6. **Caption changes should move, not replace (confirmed in the demo).** The
   gate caught two "same-box content change" swaps in the demo until they were
   wrapped in a crossfade (`Swap`). Any app string that changes meaning on the
   active row (e.g. "single stream" → "2 routes") deserves the same
   crossfade-plus-width-ease rather than a text replace.

## What the demo embodies

Surface steps for depth on black; one accent leading on the live wave only;
green reserved for done; mono tabular figures that roll and never rewind in
view; the bond beat answered by the combined rate, not a toast; the reset with
a visible cause (the finished file leaves the list). Its gate residuals are
all kit-internal families documented in `REHEARSAL.md`.

## Suggested next steps (Dev build, per the standing rule)

- Items 1–2 are mechanical, 0 B, low risk: do them in one Dev-build batch and
  document before the next manual Alpha.
- Item 3 needs a measurement pass first (frame times with and without the
  layers, rotated, medians).
- Items 4–6 are reads of specific sites, not rewrites.
