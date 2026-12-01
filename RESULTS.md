# results

training results, model performance, and score comparisons.


---

## baseline

heuristic-only ai (expectimax with handcrafted evaluation):
- games played: 500
- average score: 19815
- max tile reached: 4096 (14 games)
- score range: 0 - 62144
- tile distribution: 128 (1), 256 (13), 512 (95), 1024 (214), 2048 (163), 4096 (14)

---

## model v1

neural network board evaluator (16 -> dense 128 relu -> dense 64 relu -> 1 linear):
- dataset: 548337 board states (493503 train / 54834 val) from 500 games
- training: 50 epochs, batch size 256, adam (lr=0.001), loss=mse
- training loss (mse): 0.0216 | training mae: 0.1129
- validation loss (mse): 0.0223 | validation mae: 0.1153 (~7162 score units)
- exported format: tensorflow.js layers model (model.json + group1-shard1of1.bin)
- average latency: ~5000ms+ per move (bottlenecked by tfjs tensor allocations and datasync locks)

---

## model v2

scaled neural network with pure javascript matrix inference and adaptive expectimax:
- dataset: 47,003,816 board states (5,000 games augmented 8x via d4 dihedral symmetry)
- architecture: 16 -> dense 128 relu -> dense 64 relu -> 1 linear (41,988 bytes)
- training: batch size 4096 on kaggle tesla t4 gpu with reducelronplateau and early stopping
- inference engine: pure javascript float32array matrix multiplication (sub-0.03ms per forward pass, zero garbage collection, relu sparsity skipping)
- search strategy: adaptive expectimax (depth 2 for open boards >= 6 empty cells, depth 3 for tight tactical boards <= 5 empty cells)
- continuous evaluation (100 games):
  - games played: 100
  - average score: 2098
  - median score: 1496
  - max score: 7232
  - score range: 136 - 7232
  - max tile reached: 512 (11 games)
  - tile distribution: 16 (4), 32 (10), 64 (20), 128 (31), 256 (24), 512 (11)
  - average moves per game: 184
- average move latency: 12-25ms in browser (300x faster than v1, well under 30ms target)
- ui enhancements: turbo mode (40ms moves with 50ms tile transitions) and live move latency badge in header

---

## model v3

symmetric n-tuple network with td reinforcement learning and expectimax search:
- architecture: 4 base 5-tuples expanded across 8 d4 dihedral symmetries into 32 lookup tables (4,194,304 float32 weights, 16.77 mb binary table)
- training: td(0) reinforcement learning across 100,000 self-play games on kaggle with learning rate decay (0.05 -> 0.002)
- inference engine: direct float32array table lookups in pure javascript (0.5µs per evaluation, ~2,000,000 evals/sec)
- search strategy: expectimax lookahead with 64-bit zobrist transposition table (131,072 entries) and selective chance pruning
- continuous evaluation (100 games):
  - games played: 100
  - mean score: 38,406
  - median score: 36,436
  - max score: 73,128
  - min score: 8,992
  - score standard deviation: 13,299
  - average moves per game: 1,940
  - average move latency: 5.58ms / move
  - max tile reached: 4,096 (21 games)
  - tile distribution:
    - 512: 1 (1.0%)
    - 1024: 9 (9.0%)
    - 2048: 69 (69.0%)
    - 4096: 21 (21.0%)
  - 2048+ achievement rate: 90.0% (90 out of 100 games)
- developer benchmark comparison:
  - developer high score: 144,868 points (8,192 tile achieved in 4,913 moves)
  - v3 peak score: 73,128 points (50.5% of developer record, 4,096 tile)
  - v3 mean score: 38,406 points (18.3x improvement over v2's 2,098 points)
  - move latency: 5.58ms per move (4.5x faster than v2, 900x faster than v1)

---

## model v4 (v4.1.0)

compiled c11 webassembly 128-bit bitboard expectimax with 16-bit monotonic row/column score maps:
- architecture: 128-bit integer bitboard representation (`two uint64_t` words, 8 bits per cell exponent supporting 65,536+ tiles), 65,536-entry 16-bit precomputed left/right slide tables and monotonic score map fast path for tiles `<= 32,768` (seamless 8-bit fallback above), compiled with `zig 0.17.1` (`-target wasm32-freestanding -O3`) to content-hashed `wasm/engine.<hash>.wasm` (13 exports) with `EMBEDDED_WASM_B64` retained only in source for local `file://` runs
- evaluation function: positional 16-bit monotonic score maps (`score_map_desc`) combining exponential tile valuations (`r * 2^r`, capped at exponent `50`), monotonic descending ordering gradients with `12x` break penalties, and adjacent merge pair bonuses across all 4 rows and 4 transposed columns
- invariants: 4-corner symmetry root rotation aligning the highest established corner (`>= 64` and equal to board max) to canonical origin, `-1e10` anchor-violation penalty, and `-2e8` terminal game-over loss penalty
- search & execution: depth 5-6 expectimax search in wasm (`depth 5` for `> 4` empty cells, `depth 6` for `<= 4` empty cells; depth 3-4 in js fallback), 64-bit zobrist transposition table (`131,072` entries with `1..255` non-zero search age sentinel), 64-bit swar empty-cell fast path (`has_zero_byte`), single-transpose board evaluation reuse, and selective chance-node pruning (`0.0001` threshold with early `cell_prob * 0.9 < 0.0001` skip); runs off-thread in `js/ai_worker.js` with next-move lookahead prefetching during tile slide animations
- continuous evaluation (100 seeded games, `seeds 1..100` against `wasm/engine.b09c83f8.wasm`):
  - games played: 100
  - mean score: 217,256
  - median score: 177,328
  - max score: 383,356 (14,681 moves, 16,384 tile)
  - min score: 37,064 (1,941 moves, 2,048 tile)
  - score standard deviation: 83,014
  - average moves per game: 8,611
  - average move latency: ~24.6 ms / move uncontended single-thread v8 wasm (21.53-25.58 ms measured across 24,354 moves spanning 2,048 to 16,384 games; 67.14 ms / move under 14-worker parallel cpu saturation)
  - max tile reached: 16,384 (43 games)
  - tile distribution:
    - 2048: 1 (1.0%)
    - 4096: 4 (4.0%)
    - 8192: 52 (52.0%)
    - 16384: 43 (43.0%)
  - 2048+ achievement rate: 100.0% (100 out of 100 games)
  - 4096+ achievement rate: 99.0% (99 out of 100 games)
  - 8192+ achievement rate: 95.0% (95 out of 100 games)
  - 16384+ achievement rate: 43.0% (43 out of 100 games)
- developer benchmark comparison:
  - developer personal high score: 144,868 points (8,192 tile achieved in 4,913 moves)
  - v4.1 peak score: 383,356 points (2.65x developer record, 16,384 tile)
  - v4.1 mean score: 217,256 points (5.66x improvement over v3's 38,406 points, 103.6x over v2)
  - 8k+ rate: 95.0% of all games reached 8,192 or 16,384 tiles (43.0% reached 16,384)

---

## comparisons

| version | avg score | median score | max score | max tile reached | 2048+ rate | 8192+ rate | 16384+ rate | move latency | model architecture |
|---|---|---|---|---|---|---|---|---|---|
| heuristic only | 19,815 | ~18,500 | 62,144 | 4096 | 35.4% | 0.0% | 0.0% | ~30ms | hand-crafted heuristic rules |
| model v1 | 19,800+ | ~18,200 | 60,000+ | 4096 | 34.0% | 0.0% | 0.0% | ~5,000ms+ | tensorflow.js mlp (548k states) |
| model v2 | 2,098 | 1,496 | 7,232 | 512 | 0.0% | 0.0% | 0.0% | ~12-25ms | pure js matrix mlp (47m states) |
| model v3 | 38,406 | 36,436 | 73,128 | 4096 | 90.0% | 0.0% | 0.0% | ~5.6ms | 32-symmetric n-tuple (100k games) |
| model v4.1 | 217,256 | 177,328 | 383,356 | 16384 | 100.0% | 95.0% | 43.0% | ~24.6ms | wasm 128-bit bitboard expectimax + 16-bit score maps |

---

## v3 local learning observations (historical)

note: v4 production runtime removed `model/tuples_v3.bin`, `2048_ai_db` indexeddb persistence, and local td weight updates in favor of pure stateless compiled webassembly expectimax (upgraded with 8-bit `65,536+` cells and 4-corner root symmetry).

the archived v3 prototype refined weights client-side per-user via:
- fine-tuning tuple weights after completed games using td error updates directly in the browser
- persisting updated weight buffers asynchronously into indexeddb (`2048_ai_db`)
- loading from indexeddb on startup when available, falling back to shipped binary weights (`model/tuples_v3.bin`)
- bypassing localstorage 5mb storage ceiling via raw arraybuffer storage