const PROB_THRESHOLD = 0.0001;

// deterministic splitmix64 prng for 64-bit zobrist table generation
let prng_seed = 0x853c49e6748fea9bn;
function splitmix64() {
  prng_seed = (prng_seed + 0x9e3779b97f4a7c15n) & 0xFFFFFFFFFFFFFFFFn;
  let z = prng_seed;
  z = (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n & 0xFFFFFFFFFFFFFFFFn;
  z = (z ^ (z >> 27n)) * 0x94d049bb133111ebn & 0xFFFFFFFFFFFFFFFFn;
  return (z ^ (z >> 31n)) & 0xFFFFFFFFFFFFFFFFn;
}

const MAX_ZOBRIST_EXP = 32;

// 16 cells x 32 tile exponent values (0..31)
const ZOBRIST_TABLE = [];
for (let pos = 0; pos < 16; pos++) {
  const row = [];
  for (let exp = 0; exp < MAX_ZOBRIST_EXP; exp++) {
    row.push(splitmix64());
  }
  ZOBRIST_TABLE.push(row);
}

function compute_zobrist_hash(board) {
  let h = 0n;
  let idx = 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const v = board[r][c];
      let exp = v > 0 ? Math.round(Math.log2(v)) : 0;
      if (exp < 0) exp = 0;
      if (exp >= MAX_ZOBRIST_EXP) exp = MAX_ZOBRIST_EXP - 1;
      h ^= ZOBRIST_TABLE[idx][exp];
      idx++;
    }
  }
  return h;
}

// 131,072 entries (2^17) direct-mapped transposition table
const TT_SIZE = 131072;
const TT_MASK = 131071n;

const tt_keys = new BigUint64Array(TT_SIZE);
const tt_depths = new Int8Array(TT_SIZE);
const tt_values = new Float64Array(TT_SIZE);
const tt_probs = new Float32Array(TT_SIZE);
const tt_age = new Uint8Array(TT_SIZE);

let current_search_age = 1;
let tt_hits_count = 0;
let nodes_evaluated = 0;
let last_move_time_ms = 0;
let last_search_depth = 3;

let last_directional_telemetry = {
  up: null,
  right: null,
  down: null,
  left: null,
  best_dir: -1,
  raw: [null, null, null, null]
};

const EMBEDDED_WASM_B64 = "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";

const WASM_BINARY_PATH = 'wasm/engine.b09c83f8.wasm';

let wasm_exports = null;
let wasm_ready = false;
let wasm_init_promise = null;

async function init_wasm() {
  if (wasm_ready) return true;
  if (wasm_init_promise) return wasm_init_promise;

  wasm_init_promise = (async () => {
    try {
      let bytes = null;
      try {
        const wasmUrl = (typeof importScripts === 'function') ? '../' + WASM_BINARY_PATH : WASM_BINARY_PATH;
        const response = await fetch(wasmUrl);
        if (response && response.ok) {
          bytes = await response.arrayBuffer();
        }
      } catch (_) {}

      if (!bytes && typeof EMBEDDED_WASM_B64 === 'string' && EMBEDDED_WASM_B64.length > 0) {
        const bin_str = atob(EMBEDDED_WASM_B64);
        const len = bin_str.length;
        const u8 = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          u8[i] = bin_str.charCodeAt(i);
        }
        bytes = u8.buffer;
      }

      if (!bytes) {
        throw new Error('wasm binary not available');
      }

      const { instance } = await WebAssembly.instantiate(bytes, {});
      wasm_exports = instance.exports;
      if (wasm_exports.wasm_init) {
        wasm_exports.wasm_init();
      }
      wasm_ready = true;
      return true;
    } catch (err) {
      console.warn('wasm search engine unavailable, using javascript fallback:', err);
      wasm_ready = false;
      return false;
    }
  })();

  return wasm_init_promise;
}

if (typeof window !== 'undefined' && typeof importScripts !== 'function') {
  init_wasm();
}

function get_search_depth_wasm(board) {
  const empty = get_empty_cells(board).length;
  return empty <= 4 ? 6 : 5;
}

function rank_tile_score(r) {
  return r === 0 ? 0 : (r * Math.pow(2, r));
}

function eval_line_exps(c0, c1, c2, c3) {
  const a0 = rank_tile_score(c0);
  const a1 = rank_tile_score(c1);
  const a2 = rank_tile_score(c2);
  const a3 = rank_tile_score(c3);

  // descending (left to right)
  let score_desc = a0;
  score_desc += (a0 >= a1) ? (a0 + a1) : ((a0 - a1) * 12);
  if (a0 === a1 && a0 > 0) score_desc += a0;
  score_desc += (a1 >= a2) ? (a1 + a2) : ((a1 - a2) * 12);
  if (a1 === a2 && a1 > 0) score_desc += a1;
  score_desc += (a2 >= a3) ? (a2 + a3) : ((a2 - a3) * 12);
  if (a2 === a3 && a2 > 0) score_desc += a2;
  return score_desc;
}

const SCORE_MAP_DESC = new Float64Array(65536);

for (let i = 0; i < 65536; i++) {
  SCORE_MAP_DESC[i] = eval_line_exps(i & 0xF, (i >> 4) & 0xF, (i >> 8) & 0xF, (i >> 12) & 0xF);
}

function cell_exp(v) {
  if (v <= 0) return 0;
  if (v < 0x40000000 && (v & (v - 1)) === 0) return 31 - Math.clz32(v);
  return Math.round(Math.log2(v));
}

function eval_line_fast(e0, e1, e2, e3) {
  const mask = e0 | e1 | e2 | e3;
  if (mask >= 0 && mask < 16) {
    return SCORE_MAP_DESC[e0 | (e1 << 4) | (e2 << 8) | (e3 << 12)];
  }
  return eval_line_exps(e0, e1, e2, e3);
}

const EVAL_EXPS = new Int32Array(16);

function evaluate_board(board) {
  let idx = 0;
  let total_score = 0;
  for (let r = 0; r < 4; r++) {
    const row = board[r];
    const e0 = cell_exp(row[0]);
    const e1 = cell_exp(row[1]);
    const e2 = cell_exp(row[2]);
    const e3 = cell_exp(row[3]);
    EVAL_EXPS[idx] = e0;
    EVAL_EXPS[idx + 1] = e1;
    EVAL_EXPS[idx + 2] = e2;
    EVAL_EXPS[idx + 3] = e3;
    idx += 4;
    total_score += eval_line_fast(e0, e1, e2, e3);
  }

  for (let c = 0; c < 4; c++) {
    total_score += eval_line_fast(
      EVAL_EXPS[c],
      EVAL_EXPS[c + 4],
      EVAL_EXPS[c + 8],
      EVAL_EXPS[c + 12]
    );
  }

  return total_score;
}

function get_search_depth(board) {
  const empty = get_empty_cells(board).length;
  return empty <= 4 ? 4 : 3;
}

const ANCHOR_PENALTY = 1e10;
const GAME_OVER_PENALTY = 2e8;

function board_max_exp(board) {
  let max_e = 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const e = cell_exp(board[r][c]);
      if (e > max_e) max_e = e;
    }
  }
  return max_e;
}

function is_search_anchor_violation(old_board, new_board) {
  const old_corner = cell_exp(old_board[0][0]);
  const new_corner = cell_exp(new_board[0][0]);
  return old_corner >= 6 && new_corner < old_corner && old_corner === board_max_exp(old_board);
}

function expectimax_max(board, depth, prob) {
  if (is_game_over(board)) {
    nodes_evaluated++;
    return evaluate_board(board) - GAME_OVER_PENALTY;
  }
  if (depth <= 0) {
    nodes_evaluated++;
    return evaluate_board(board);
  }

  const hash = compute_zobrist_hash(board);
  const tt_idx = Number(hash & TT_MASK);

  if (tt_age[tt_idx] !== 0 && tt_keys[tt_idx] === hash && tt_depths[tt_idx] >= depth && tt_probs[tt_idx] >= prob * (1.0 - 1e-6)) {
    tt_hits_count++;
    return tt_values[tt_idx];
  }

  let best = -Infinity;
  let has_valid_move = false;

  const search_dirs = [0, 3, 1, 2];
  for (let i = 0; i < 4; i++) {
    const dir = search_dirs[i];
    const res = move(board, dir);
    if (!res.moved) continue;
    has_valid_move = true;

    const penalty = is_search_anchor_violation(board, res.board) ? -ANCHOR_PENALTY : 0;
    const val = penalty + expectimax_chance(res.board, depth - 1, prob);
    if (val > best) best = val;
  }

  const final_val = has_valid_move ? best : (evaluate_board(board) - GAME_OVER_PENALTY);

  if (tt_age[tt_idx] !== 0 && tt_keys[tt_idx] === hash) {
    if (depth > tt_depths[tt_idx] || (depth === tt_depths[tt_idx] && prob > tt_probs[tt_idx])) {
      tt_depths[tt_idx] = depth;
      tt_values[tt_idx] = final_val;
      tt_probs[tt_idx] = prob;
      tt_age[tt_idx] = current_search_age;
    }
  } else if (tt_age[tt_idx] !== current_search_age || depth >= tt_depths[tt_idx]) {
    tt_keys[tt_idx] = hash;
    tt_depths[tt_idx] = depth;
    tt_values[tt_idx] = final_val;
    tt_probs[tt_idx] = prob;
    tt_age[tt_idx] = current_search_age;
  }

  return final_val;
}

function expectimax_chance(board, depth, prob) {
  const empty = get_empty_cells(board);
  if (empty.length === 0) {
    nodes_evaluated++;
    return evaluate_board(board);
  }

  let avg = 0.0;
  let weight_sum = 0.0;
  const cell_prob = prob / empty.length;
  if (cell_prob * 0.9 < PROB_THRESHOLD) {
    nodes_evaluated++;
    return evaluate_board(board);
  }

  for (let i = 0; i < empty.length; i++) {
    const [r, c] = empty[i];
    for (let t = 0; t < 2; t++) {
      const val = t === 0 ? 2 : 4;
      const tile_prob = t === 0 ? 0.9 : 0.1;
      const branch_prob = cell_prob * tile_prob;
      if (branch_prob < PROB_THRESHOLD) continue;

      board[r][c] = val;
      const child_val = expectimax_max(board, depth, branch_prob);
      board[r][c] = 0;
      avg += tile_prob * child_val;
      weight_sum += tile_prob;
    }
  }

  if (weight_sum > 0) return avg / weight_sum;
  nodes_evaluated++;
  return evaluate_board(board);
}

const CORNER_DIR_MAP = [
  [0, 1, 2, 3],
  [0, 3, 2, 1],
  [2, 1, 0, 3],
  [2, 3, 0, 1]
];

function orient_board(board, corner) {
  if (corner === 0) return board;
  const out = new Array(4);
  for (let r = 0; r < 4; r++) {
    const sr = (corner >= 2) ? (3 - r) : r;
    const src_row = board[sr];
    if (corner === 1 || corner === 3) {
      out[r] = [src_row[3], src_row[2], src_row[1], src_row[0]];
    } else {
      out[r] = [src_row[0], src_row[1], src_row[2], src_row[3]];
    }
  }
  return out;
}

function choose_anchor_corner(board) {
  const corners = [
    cell_exp(board[0][0]),
    cell_exp(board[0][3]),
    cell_exp(board[3][0]),
    cell_exp(board[3][3])
  ];
  let max_c = corners[0];
  for (let i = 1; i < 4; i++) {
    if (corners[i] > max_c) max_c = corners[i];
  }
  const max_board = board_max_exp(board);
  if (max_board < 6) return 0;

  const target_c = (max_c === max_board) ? max_c : -1;
  let best_corner = 0;
  let best_eval = -Infinity;
  for (let c = 0; c < 4; c++) {
    if (target_c === -1 || corners[c] === target_c) {
      const ev = evaluate_board(orient_board(board, c));
      if (ev > best_eval) {
        best_eval = ev;
        best_corner = c;
      }
    }
  }
  return best_corner;
}

function ai_best_move(board) {
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  nodes_evaluated = 0;
  tt_hits_count = 0;
  current_search_age = current_search_age === 255 ? 1 : current_search_age + 1;

  // 1. wasm expectimax search (depth 5-6)
  if (wasm_ready && wasm_exports && wasm_exports.wasm_get_board_ptr && wasm_exports.wasm_search_buf && wasm_exports.memory) {
    const search_depth = get_search_depth_wasm(board);
    last_search_depth = search_depth;

    const ptr = wasm_exports.wasm_get_board_ptr();
    const buf = new Uint8Array(wasm_exports.memory.buffer, ptr, 16);
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        buf[r * 4 + c] = cell_exp(board[r][c]);
      }
    }

    const best_dir = wasm_exports.wasm_search_buf(search_depth);

    nodes_evaluated = wasm_exports.wasm_get_nodes ? wasm_exports.wasm_get_nodes() : 0;
    tt_hits_count = wasm_exports.wasm_get_tt_hits ? wasm_exports.wasm_get_tt_hits() : 0;

    const dir_values = [null, null, null, null];
    for (let d = 0; d < 4; d++) {
      const valid = wasm_exports.wasm_is_dir_valid
        ? wasm_exports.wasm_is_dir_valid(d) !== 0
        : (wasm_exports.wasm_get_dir_val ? wasm_exports.wasm_get_dir_val(d) > -1e15 : false);
      dir_values[d] = (valid && wasm_exports.wasm_get_dir_val) ? wasm_exports.wasm_get_dir_val(d) : null;
    }

    last_directional_telemetry = {
      up: dir_values[0],
      right: dir_values[1],
      down: dir_values[2],
      left: dir_values[3],
      best_dir: best_dir,
      raw: dir_values,
      source: 'wasm-expectimax'
    };

    const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    last_move_time_ms = t1 - t0;
    return best_dir;
  }

  // fallback to javascript expectimax search
  const search_depth = get_search_depth(board);
  last_search_depth = search_depth;

  const corner = choose_anchor_corner(board);
  const canon_board = orient_board(board, corner);
  const dir_map = CORNER_DIR_MAP[corner];

  let best_dir = -1;
  let best_val = -Infinity;
  const dir_values = [null, null, null, null];

  const search_dirs = [0, 3, 1, 2];
  for (let i = 0; i < 4; i++) {
    const canon_dir = search_dirs[i];
    const orig_dir = dir_map[canon_dir];
    const result = move(canon_board, canon_dir);
    if (!result.moved) {
      dir_values[orig_dir] = null;
      continue;
    }

    const is_violation = is_search_anchor_violation(canon_board, result.board);
    const penalty = is_violation ? -ANCHOR_PENALTY : 0;

    const val = penalty + expectimax_chance(result.board, search_depth - 1, 1.0);
    dir_values[orig_dir] = val;

    if (val > best_val) {
      best_val = val;
      best_dir = orig_dir;
    }
  }

  last_directional_telemetry = {
    up: dir_values[0],
    right: dir_values[1],
    down: dir_values[2],
    left: dir_values[3],
    best_dir: best_dir,
    raw: dir_values,
    source: 'expectimax'
  };

  const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  last_move_time_ms = t1 - t0;
  return best_dir;
}

function get_directional_values() {
  return last_directional_telemetry;
}

function get_last_search_stats() {
  return {
    depth: last_search_depth,
    time_ms: last_move_time_ms,
    nodes: nodes_evaluated,
    tt_hits: tt_hits_count,
    directional: last_directional_telemetry,
    source: last_directional_telemetry.source || 'expectimax'
  };
}

let ai_worker = null;
let ai_worker_failed = false;
let worker_req_seq = 0;
const worker_pending = new Map();

function reset_worker(err) {
  if (ai_worker) {
    try { ai_worker.terminate(); } catch (_) {}
    ai_worker = null;
  }
  const pending = Array.from(worker_pending.values());
  worker_pending.clear();
  for (const p of pending) {
    p.reject(err || new Error('worker failed'));
  }
}

function ensure_worker(worker_path) {
  if (ai_worker || ai_worker_failed || typeof Worker !== 'function' || !worker_path) return ai_worker;
  if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') return null;
  try {
    const w = new Worker(worker_path);
    w.onmessage = (e) => {
      const msg = e && e.data;
      if (!msg || !worker_pending.has(msg.id)) return;
      const entry = worker_pending.get(msg.id);
      worker_pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(msg.error));
        return;
      }
      if (msg.stats) {
        last_search_depth = msg.stats.depth;
        last_move_time_ms = msg.stats.time_ms;
        nodes_evaluated = msg.stats.nodes;
        tt_hits_count = msg.stats.tt_hits;
        if (msg.stats.directional) {
          last_directional_telemetry = msg.stats.directional;
        }
      }
      entry.resolve({ dir: msg.best_dir, stats: msg.stats || get_last_search_stats() });
    };
    w.onerror = () => {
      ai_worker_failed = true;
      reset_worker(new Error('worker runtime error'));
    };
    w.onmessageerror = () => {
      ai_worker_failed = true;
      reset_worker(new Error('worker message error'));
    };
    ai_worker = w;
    return ai_worker;
  } catch (_) {
    ai_worker_failed = true;
    return null;
  }
}

async function best_move_async(board, worker_path) {
  const w = ensure_worker(worker_path);
  if (w) {
    try {
      return await new Promise((resolve, reject) => {
        const id = ++worker_req_seq;
        worker_pending.set(id, { resolve, reject });
        w.postMessage({ id, board });
      });
    } catch (_) {
      ai_worker_failed = true;
      reset_worker();
    }
  }
  await init_wasm();
  const dir = ai_best_move(board);
  return { dir, stats: get_last_search_stats() };
}

if (typeof window !== 'undefined') {
  window.ai_best_move = ai_best_move;
  window.get_directional_values = get_directional_values;
  window.get_last_search_stats = get_last_search_stats;
  window.init_wasm = init_wasm;
  window.AI = {
    best_move: ai_best_move,
    best_move_async,
    get_stats: get_last_search_stats,
    is_wasm_ready: () => wasm_ready,
    init_wasm
  };
}