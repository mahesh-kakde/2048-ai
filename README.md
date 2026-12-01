# 2048-ai

a browser-based 2048 game with an ai agent powered by compiled webassembly expectimax search and 16-bit monotonic evaluation. everything runs client-side in the browser -- no backend needed.

## what it is

play 2048 with keyboard arrow keys, `wasd`, or touch swipes on mobile, or hand control over to the ai. the ai runs off the main thread in a web worker using compiled webassembly expectimax search with 16-bit monotonic score maps, corner-anchor protection, terminal loss penalties, and selective chance pruning. everything runs directly in your browser.

## what's new in v4 (v4.1.1)

- **compiled webassembly 128-bit bitboard expectimax:** c11 search engine compiled with `zig 0.17.1` (`-target wasm32-freestanding -O3`) to content-hashed `wasm/engine.<hash>.wasm`, encoding `8`-bit `65,536+` tile exponents with `65,536`-entry 16-bit row lookup tables up to `32,768`, swar empty-cell fast paths, and a `131,072`-entry 64-bit zobrist cache (`ages 1-255`).
- **16-bit monotonic score maps (`r * 2^r`):** evaluates rows and transposed columns with a `65,536`-entry table rewarding descending gradients, merge pairs, and corner anchors while applying `12x` break penalties.
- **4-corner dynamic symmetry rotation & terminal guard:** detects the dominant established corner (`>= 64` matching board max), rotates it to canonical origin at search root, and applies `-1e10` anchor-violation and `-2e8` terminal game-over penalties.
- **off-thread web worker + prefetching:** executes depth `5-6` search inside `js/ai_worker.js` while overlapping next-move lookahead during tile slide animations, with automatic main-thread wasm (`EMBEDDED_WASM_B64` on `file://`) and depth `3-4` javascript fallback.
- **minimal ui, telemetry & hardened build:** matte light `#f6f6f4` palette with pine-teal accents, self-hosted `google sans`, normalized directional softmax hud (separating `blocked`, `danger`, and `forced` states), `localStorage` mid-game autosave, content-hashed `dist/` bundling, and strict `'self'` csp.

## what was new in v3

- **32-symmetric n-tuple network:** 4 base 5-tuples expanded across 8 d4 dihedral symmetries into 32 lookup tables (4,194,304 float32 weights, 16.77 mb binary table). *(preserved on historical `v3` branch; removed from current runtime)*
- **sub-microsecond pure javascript inference:** direct float32array table lookups running in ~0.5us per evaluation (~2,000,000 evaluations/second).
- **deep expectimax with 64-bit zobrist transposition table:** 131,072-entry transposition cache with 64-bit bitboard hashing and chance branch pruning.
- **client-side td fine-tuning via indexeddb:** archived experiment (`2048_ai_db`), automatically purged by v4 on startup in favor of stateless compiled webassembly lookahead.

## features

- keyboard arrow keys, `wasd` (without capturing `ctrl`/`meta`/`alt` shortcuts), and board-scoped mobile touch swipes (`touch-action: none`)
- mid-game `localStorage` persistence (`2048-best` and validated `2048-state` board/score restore)
- autonomous ai play with gpu-composited `translate3d` sliding and delayed merge/spawn choreography (`200ms` moves / `105ms` normal slide; `68ms` frame-aligned moves / `52ms` turbo slide) plus `prefers-reduced-motion` support
- live move latency indicator (`ms`) and 4-way decision telemetry displaying expected values and `100%`-normalized softmax probabilities (`danger` / `forced` risk flags)
- resilient runtime error recovery banner, storage degradation warnings, accessible dialog/tablist modal, and polite `aria-live` announcements
- compiled webassembly bitboard engine with web worker execution, `EMBEDDED_WASM_B64` offline fallback, and javascript expectimax fallback
- fully client-side static application -- no backend

## tech stack

- webassembly (c11 search engine compiled with `zig 0.17.1` to `wasm/engine.<hash>.wasm`)
- vanilla javascript + web workers (game/trace engine, off-thread expectimax, fallback search, ui)
- html5 + css3 (responsive single-screen grid layout, self-hosted `google sans`, wcag aa contrast, aria dialog/tablist, custom `404.html`)
- vercel static deployment (`node scripts/build_dist.js` -> `dist/` content hashing, strict `'self'` csp in `vercel.json`) + `scripts/build_wasm.js` + github actions ci

## how to run locally

1. clone the repo
   ```bash
   git clone https://github.com/mahesh-kakde/2048-ai.git
   cd 2048-ai
   ```

2. serve the files with any static server (or build `dist/` first)
   ```bash
   npm run build
   npx serve dist
   ```
   or serve the repository root directly with python:
   ```bash
   python -m http.server 8000
   ```
   (a local server is required for loading the web worker and fetching the hashed webassembly binary; `EMBEDDED_WASM_B64` fallback activates automatically on `file://` if allowed).

3. run automated checks, build, and tests
   ```bash
   npm run lint
   npm run build
   npm test
   npm run test:e2e   # requires playwright (runs automatically in github actions ci)
   npm run build:wasm # required only after editing wasm/engine.c (requires zig 0.17.1)
   ```

4. play with arrow keys, `wasd`, or touch swipes, or press "let ai play" to watch the ai.

## how the ai works

the ai uses **expectimax search** (`depth 5` when `> 4` cells are empty, `depth 6` when `<= 4` cells are empty in wasm; `depth 3-4` in js fallback). max nodes evaluate moves (`up`, `right`, `down`, `left`), while chance nodes average outcomes over random tile spawns (`90%` chance of a `2` tile, `10%` chance of a `4` tile across empty cells, pruning branches below `0.0001` probability).

board evaluations at leaf nodes are computed using **16-bit monotonic score maps**:
- a precomputed `65,536`-entry 16-bit score table (`score_map_desc`, `r * 2^r` up to exponent `50`) evaluates all 4 rows and 4 transposed columns up to `32,768`, with dynamic 8-bit evaluation and sliding fallback for `65,536+`.
- monotonic breaks apply a `12x` gradient penalty while equal adjacent tiles add merge bonuses, keeping high tiles ordered along edges.
- 4-corner symmetry rotation aligns the highest established corner (`>= 64`, matching board max) to canonical origin at search root, while moves that vacate it incur a `-1e10` anchor penalty and terminal dead ends incur a `-2e8` loss penalty.
- a `131,072`-entry 64-bit **zobrist transposition table** (`ages 1-255`, reserving `0` for untouched entries) caches subtree values with probability monotonicity guards.

## performance comparisons

| version | avg score | median score | max score | max tile reached | 2048+ rate | move latency | model architecture |
|---|---|---|---|---|---|---|---|
| heuristic only | 19,815 | ~18,500 | 62,144 | 4096 | 35.4% | ~30ms | hand-crafted heuristic rules |
| model v1 | 19,800+ | ~18,200 | 60,000+ | 4096 | 34.0% | ~5,000ms+ | tensorflow.js mlp (548k states) |
| model v2 | 2,098 | 1,496 | 7,232 | 512 | 0.0% | ~12-25ms | pure js matrix mlp (47m states) |
| model v3 | 38,406 | 36,436 | 73,128 | 4096 | 90.0% | ~5.6ms | 32-symmetric n-tuple (100k games) |
| model v4.1 | 217,256 | 177,328 | 383,356 | 16384 | 100.0% | ~24.6ms | wasm 128-bit bitboard expectimax + 16-bit score maps |

## live demo

[2048.maheshkakde.com](https://2048.maheshkakde.com)

## license

MIT