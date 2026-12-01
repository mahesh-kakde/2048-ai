const Game = (() => {
  const MAX_TELEMETRY_EVENTS = 50;
  const telemetry_state = {
    engine_mode: 'initializing',
    storage_degraded: false,
    error_count: 0,
    moves_human: 0,
    moves_ai: 0,
    ai_total_ms: 0,
    ai_max_ms: 0,
    events: []
  };
  let storage_notified = false;
  let global_handlers_bound = false;

  function record_telemetry(type, detail) {
    if (telemetry_state.events.length >= MAX_TELEMETRY_EVENTS) {
      telemetry_state.events.shift();
    }
    telemetry_state.events.push({
      type,
      detail: detail ? String(detail) : '',
      ts: Date.now()
    });
  }

  function notify_storage_degraded() {
    telemetry_state.storage_degraded = true;
    if (!storage_notified) {
      storage_notified = true;
      record_telemetry('storage_degraded', 'localStorage unavailable');
      if (typeof UI !== 'undefined' && typeof UI.show_status === 'function') {
        UI.show_status('storage unavailable: best score saved for this session only', 'warn');
      }
    }
  }

  function report_error(source, err) {
    telemetry_state.error_count++;
    const msg = err && err.message ? err.message : String(err || 'unknown error');
    record_telemetry(source, msg);
    if (typeof UI !== 'undefined' && typeof UI.show_status === 'function') {
      UI.show_status('runtime error recovered; game state preserved', 'error');
    }
  }

  function storage_get(key) {
    try {
      if (typeof localStorage === 'undefined') {
        telemetry_state.storage_degraded = true;
        return null;
      }
      return localStorage.getItem(key);
    } catch (_) {
      telemetry_state.storage_degraded = true;
      return null;
    }
  }

  function storage_set(key, val) {
    try {
      if (typeof localStorage === 'undefined') {
        notify_storage_degraded();
        return;
      }
      localStorage.setItem(key, String(val));
    } catch (_) {
      notify_storage_degraded();
    }
  }

  function storage_remove(key) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.removeItem(key);
    } catch (_) {
      telemetry_state.storage_degraded = true;
    }
  }

  const AI_WORKER_PATH = 'js/ai_worker.js';
  let board = null;
  let score = 0;
  const parsed_best = parseInt(storage_get('2048-best'), 10);
  let best = Number.isFinite(parsed_best) && parsed_best > 0 ? parsed_best : 0;
  let game_over = false;
  let input_locked = false;
  let ai_playing = false;
  let ai_timer_id = null;
  let ai_raf_id = null;
  let ai_run_token = 0;
  let game_over_timer_id = null;
  let input_lock_timer_id = null;

  function clear_ai_timer() {
    if (ai_timer_id !== null) {
      clearTimeout(ai_timer_id);
      ai_timer_id = null;
    }
    if (ai_raf_id !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(ai_raf_id);
      ai_raf_id = null;
    }
  }

  function clear_game_over_timer() {
    if (game_over_timer_id !== null) {
      clearTimeout(game_over_timer_id);
      game_over_timer_id = null;
    }
  }

  function clear_input_lock_timer() {
    if (input_lock_timer_id !== null) {
      clearTimeout(input_lock_timer_id);
      input_lock_timer_id = null;
    }
  }

  const ai_btn = document.getElementById('ai-btn');
  const speed_btn = document.getElementById('speed-btn');
  const new_game_btn = document.getElementById('new-game-btn');
  const retry_btn = document.getElementById('retry-btn');
  let turbo_mode = false;
  let pending_save = false;
  let pending_best = false;
  let ai_save_counter = 0;

  function flush_storage() {
    if (pending_best) {
      pending_best = false;
      storage_set('2048-best', best);
    }
    if (pending_save) {
      pending_save = false;
      save_state();
    }
  }

  function clear_saved_state() {
    if (storage_get('2048-state') !== null) {
      storage_remove('2048-state');
    }
  }

  function save_state() {
    if (!board || game_over) {
      clear_saved_state();
      return;
    }
    storage_set('2048-state', JSON.stringify({ board, score }));
  }

  function load_saved_state() {
    const raw = storage_get('2048-state');
    if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return null;
      if (!Number.isInteger(data.score) || data.score < 0 || !Number.isSafeInteger(data.score)) return null;
      if (!Array.isArray(data.board) || data.board.length !== 4) return null;
      let non_zero = 0;
      const clean_board = [];
      for (let r = 0; r < 4; r++) {
        const row = data.board[r];
        if (!Array.isArray(row) || row.length !== 4) return null;
        const clean_row = [];
        for (let c = 0; c < 4; c++) {
          const v = row[c];
          if (!Number.isSafeInteger(v) || v < 0) return null;
          if (v !== 0) {
            const valid_pow = v >= 2 && (v < 0x40000000 ? (v & (v - 1)) === 0 : Number.isInteger(Math.log2(v)));
            if (!valid_pow) return null;
            non_zero++;
          }
          clean_row.push(v);
        }
        clean_board.push(clean_row);
      }
      if (non_zero === 0 || is_game_over(clean_board)) return null;
      return { board: clean_board, score: data.score };
    } catch (_) {
      return null;
    }
  }

  function do_move(direction) {
    if (game_over || (!ai_playing && input_locked)) return;

    const result = typeof trace_move === 'function' ? trace_move(board, direction) : move(board, direction);
    if (!result.moved) return;

    if (!ai_playing) {
      clear_input_lock_timer();
      input_locked = true;
      input_lock_timer_id = setTimeout(() => {
        input_lock_timer_id = null;
        input_locked = false;
      }, 50);
    }

    board = result.board;
    score += result.score;
    if (ai_playing) {
      telemetry_state.moves_ai++;
    } else {
      telemetry_state.moves_human++;
      if (typeof UI.update_latency === 'function') UI.update_latency(null);
      if (typeof UI.update_decision_hud === 'function') UI.update_decision_hud(null);
    }

    const s = spawn(board);
    board = s.board;

    if (score > best) {
      best = score;
      if (ai_playing) {
        pending_best = true;
      } else {
        pending_best = false;
        storage_set('2048-best', best);
      }
    }

    UI.update_score(score);
    UI.update_best(best);
    UI.render(board, s.pos, result.merges || null, result.movements || null);

    if (is_game_over(board)) {
      game_over = true;
      pending_save = false;
      ai_save_counter = 0;
      if (pending_best) {
        pending_best = false;
        storage_set('2048-best', best);
      }
      clear_saved_state();
      clear_game_over_timer();
      game_over_timer_id = setTimeout(() => {
        game_over_timer_id = null;
        if (game_over) {
          UI.show_message('game over');
          if (typeof UI.announce === 'function') UI.announce(`game over, final score ${score}`);
        }
      }, 300);
    } else if (!ai_playing) {
      pending_save = false;
      save_state();
    } else {
      pending_save = true;
      ai_save_counter++;
      if (ai_save_counter >= 12) {
        ai_save_counter = 0;
        flush_storage();
      }
    }
  }

  function apply_board_state(next_board, next_score) {
    board = next_board;
    score = next_score;
    if (score > best) {
      best = score;
      storage_set('2048-best', best);
    }
    game_over = false;
    input_locked = false;
    ai_playing = false;
    ai_btn.textContent = 'let ai play';
    if (ai_btn && ai_btn.classList) ai_btn.classList.remove('btn-ai-active');
    if (ai_btn && ai_btn.setAttribute) ai_btn.setAttribute('aria-pressed', 'false');
    if (typeof UI.update_latency === 'function') UI.update_latency(null);
    if (typeof UI.update_decision_hud === 'function') UI.update_decision_hud(null);
    UI.hide_message();
    UI.update_score(score);
    UI.update_best(best);
    UI.render(board, null, null);
  }

  function new_game(skip_announce) {
    ai_run_token++;
    clear_ai_timer();
    clear_game_over_timer();
    clear_input_lock_timer();
    pending_save = false;
    ai_save_counter = 0;
    if (pending_best) {
      pending_best = false;
      storage_set('2048-best', best);
    }
    clear_saved_state();
    apply_board_state(create_board(), 0);
    if (!skip_announce && typeof UI.announce === 'function') UI.announce('new game started');
  }

  let last_focused_el = null;

  function is_modal_open() {
    const modal_overlay = document.getElementById('modal-overlay');
    return Boolean(modal_overlay && modal_overlay.classList.contains('active'));
  }

  function close_modal() {
    const modal_overlay = document.getElementById('modal-overlay');
    if (!modal_overlay || !modal_overlay.classList.contains('active')) return;
    modal_overlay.classList.remove('active');
    modal_overlay.setAttribute('aria-hidden', 'true');
    if (last_focused_el && typeof last_focused_el.focus === 'function') {
      last_focused_el.focus();
    }
    last_focused_el = null;
  }

  function trap_modal_focus(e) {
    const modal_el = document.getElementById('modal');
    if (!modal_el || typeof modal_el.querySelectorAll !== 'function') return;
    const focusables = Array.from(
      modal_el.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
    ).filter(el => !el.disabled && (!el.getAttribute || el.getAttribute('tabindex') !== '-1') && (!el.getClientRects || el.getClientRects().length > 0));
    if (focusables.length === 0) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function handle_key(e) {
    const modal_open = is_modal_open();
    if (e.key === 'Escape') {
      close_modal();
      return;
    }
    if (e.key === 'Tab' && modal_open) {
      trap_modal_focus(e);
      return;
    }
    if (modal_open || ai_playing || e.ctrlKey || e.metaKey || e.altKey) return;
    const map = {
      ArrowUp: 0, w: 0, W: 0,
      ArrowRight: 1, d: 1, D: 1,
      ArrowDown: 2, s: 2, S: 2,
      ArrowLeft: 3, a: 3, A: 3
    };
    if (map[e.key] !== undefined) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      do_move(map[e.key]);
    }
  }

  // touch/swipe support
  let touch_start_x = 0;
  let touch_start_y = 0;
  let touch_active = false;

  function handle_touch_start(e) {
    if (ai_playing || is_modal_open() || !e.touches || e.touches.length !== 1) {
      touch_active = false;
      return;
    }
    const t = e.touches[0];
    touch_start_x = t.clientX;
    touch_start_y = t.clientY;
    touch_active = true;
  }

  function handle_touch_cancel() {
    touch_active = false;
  }

  function handle_touch_end(e) {
    if (!touch_active || ai_playing || is_modal_open() || !e.changedTouches || e.changedTouches.length === 0) {
      touch_active = false;
      return;
    }
    touch_active = false;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch_start_x;
    const dy = t.clientY - touch_start_y;
    const min_swipe = 30;

    if (Math.abs(dx) < min_swipe && Math.abs(dy) < min_swipe) return;

    if (Math.abs(dx) > Math.abs(dy)) {
      do_move(dx > 0 ? 1 : 3);
    } else {
      do_move(dy > 0 ? 2 : 0);
    }
  }

  function toggle_speed() {
    turbo_mode = !turbo_mode;
    if (speed_btn) {
      speed_btn.textContent = turbo_mode ? 'speed: turbo' : 'speed: normal';
      speed_btn.classList.toggle('btn-turbo', turbo_mode);
      if (speed_btn.setAttribute) speed_btn.setAttribute('aria-pressed', turbo_mode ? 'true' : 'false');
    }
    if (typeof UI.set_turbo === 'function') UI.set_turbo(turbo_mode);
  }

  function can_use_async_ai() {
    if (typeof AI === 'undefined' || typeof AI.best_move_async !== 'function') return false;
    if (typeof Worker !== 'function') return false;
    if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') return false;
    return true;
  }

  function stop_ai_ui(clear_hud) {
    ai_run_token++;
    clear_ai_timer();
    ai_playing = false;
    ai_save_counter = 0;
    flush_storage();
    ai_btn.textContent = 'let ai play';
    if (ai_btn && ai_btn.classList) ai_btn.classList.remove('btn-ai-active');
    if (ai_btn && ai_btn.setAttribute) ai_btn.setAttribute('aria-pressed', 'false');
    if (typeof UI.update_latency === 'function') UI.update_latency(null);
    if (clear_hud && typeof UI.update_decision_hud === 'function') UI.update_decision_hud(null);
  }

  function apply_ai_decision(dir, stats) {
    if (dir === -1) {
      stop_ai_ui(true);
      return false;
    }

    if (stats) {
      if (typeof stats.time_ms === 'number' && Number.isFinite(stats.time_ms)) {
        telemetry_state.ai_total_ms += stats.time_ms;
        if (stats.time_ms > telemetry_state.ai_max_ms) {
          telemetry_state.ai_max_ms = stats.time_ms;
        }
      }
      telemetry_state.engine_mode = stats.source === 'wasm-expectimax' ? 'wasm' : 'js-fallback';
      if (typeof UI.update_latency === 'function') {
        UI.update_latency(stats.time_ms);
      }
      if (typeof UI.update_decision_hud === 'function') UI.update_decision_hud(stats.directional);
    }

    do_move(dir);
    if (!ai_playing || game_over) {
      stop_ai_ui(false);
      return false;
    }
    return true;
  }

  function wait_for_step_frame(delay_ms, token) {
    return new Promise((resolve) => {
      const finish = () => {
        if (token !== ai_run_token || !ai_playing || game_over) {
          resolve(false);
          return;
        }
        if (typeof requestAnimationFrame === 'function') {
          ai_raf_id = requestAnimationFrame(() => {
            ai_raf_id = null;
            resolve(token === ai_run_token && ai_playing && !game_over);
          });
        } else {
          resolve(true);
        }
      };

      if (delay_ms <= 0) {
        finish();
      } else {
        ai_timer_id = setTimeout(() => {
          ai_timer_id = null;
          finish();
        }, delay_ms);
      }
    });
  }

  async function ai_step_async(token) {
    try {
      let pending = AI.best_move_async(board, AI_WORKER_PATH);
      while (token === ai_run_token && ai_playing && !game_over) {
        const res = await pending;
        if (token !== ai_run_token || !ai_playing || game_over) return;

        const rendered_at = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        if (!apply_ai_decision(res.dir, res.stats)) return;

        // prefetch next move in worker while the current move animates
        const next_search = AI.best_move_async(board, AI_WORKER_PATH);
        const min_delay = turbo_mode ? 68 : 200;
        const now_ms = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        const remaining = Math.max(0, min_delay - (now_ms - rendered_at));
        const keep_going = await wait_for_step_frame(remaining, token);
        if (!keep_going) return;
        pending = next_search;
      }
    } catch (err) {
      if (token !== ai_run_token) return;
      stop_ai_ui(false);
      report_error('ai_step_error', err);
    }
  }

  function toggle_ai() {
    if (typeof ai_best_move !== 'function' && !can_use_async_ai()) return;

    ai_run_token++;
    clear_ai_timer();
    clear_input_lock_timer();
    input_locked = false;

    if (ai_playing) {
      stop_ai_ui(false);
      return;
    }

    if (game_over) return;

    ai_playing = true;
    ai_btn.textContent = 'stop ai';
    if (ai_btn && ai_btn.classList) ai_btn.classList.add('btn-ai-active');
    if (ai_btn && ai_btn.setAttribute) ai_btn.setAttribute('aria-pressed', 'true');
    if (can_use_async_ai()) {
      ai_step_async(ai_run_token);
    } else {
      ai_step();
    }
  }

  function ai_step() {
    clear_ai_timer();
    if (!ai_playing || game_over) {
      stop_ai_ui(false);
      return;
    }

    let dir = -1;
    try {
      dir = ai_best_move(board);
    } catch (err) {
      stop_ai_ui(false);
      report_error('ai_step_error', err);
      return;
    }

    const stats = typeof get_last_search_stats === 'function' ? get_last_search_stats() : null;
    if (!apply_ai_decision(dir, stats)) return;

    const delay = turbo_mode ? 68 : 200;
    ai_timer_id = setTimeout(ai_step, delay);
  }

  function init() {
    document.addEventListener('keydown', handle_key);
    const board_el = document.getElementById('board');
    const touch_target = (board_el && board_el.parentElement) || board_el;
    if (touch_target) {
      touch_target.addEventListener('touchstart', handle_touch_start, { passive: true });
      touch_target.addEventListener('touchend', handle_touch_end, { passive: true });
      touch_target.addEventListener('touchcancel', handle_touch_cancel, { passive: true });
    }

    new_game_btn.addEventListener('click', () => new_game(false));
    retry_btn.addEventListener('click', () => new_game(false));
    ai_btn.addEventListener('click', toggle_ai);
    if (speed_btn) speed_btn.addEventListener('click', toggle_speed);

    const info_btn = document.getElementById('info-btn');
    const modal_overlay = document.getElementById('modal-overlay');
    const modal_close_btn = document.getElementById('modal-close');

    info_btn.addEventListener('click', () => {
      last_focused_el = document.activeElement || info_btn;
      modal_overlay.classList.add('active');
      modal_overlay.setAttribute('aria-hidden', 'false');
      if (modal_close_btn && typeof modal_close_btn.focus === 'function') {
        modal_close_btn.focus();
      }
    });
    modal_close_btn.addEventListener('click', close_modal);
    modal_overlay.addEventListener('click', e => {
      if (e.target === modal_overlay) close_modal();
    });

    const tab_btns = Array.from(document.querySelectorAll('.modal-tab'));
    function activate_tab(btn) {
      tab_btns.forEach(b => {
        const selected = b === btn;
        b.classList.toggle('active', selected);
        b.setAttribute('aria-selected', selected ? 'true' : 'false');
        b.setAttribute('tabindex', selected ? '0' : '-1');
      });
      document.querySelectorAll('.modal-tab-content').forEach(c => {
        c.classList.remove('active');
        c.setAttribute('aria-hidden', 'true');
      });
      const tab_id = 'tab-' + btn.getAttribute('data-tab');
      const target = document.getElementById(tab_id);
      if (target) {
        target.classList.add('active');
        target.setAttribute('aria-hidden', 'false');
      }
    }

    tab_btns.forEach((btn, idx) => {
      btn.addEventListener('click', () => activate_tab(btn));
      btn.addEventListener('keydown', e => {
        let target_idx = -1;
        if (e.key === 'ArrowRight') target_idx = (idx + 1) % tab_btns.length;
        else if (e.key === 'ArrowLeft') target_idx = (idx - 1 + tab_btns.length) % tab_btns.length;
        else if (e.key === 'Home') target_idx = 0;
        else if (e.key === 'End') target_idx = tab_btns.length - 1;
        if (target_idx !== -1) {
          e.preventDefault();
          const next_btn = tab_btns[target_idx];
          if (next_btn) {
            activate_tab(next_btn);
            if (typeof next_btn.focus === 'function') next_btn.focus();
          }
        }
      });
    });

    const status_close_btn = document.getElementById('status-close');
    if (status_close_btn && typeof UI.hide_status === 'function') {
      status_close_btn.addEventListener('click', UI.hide_status);
    }

    if (!global_handlers_bound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      global_handlers_bound = true;
      window.addEventListener('error', e => {
        report_error('window_error', (e && (e.error || e.message)) || 'script error');
      });
      window.addEventListener('unhandledrejection', e => {
        report_error('unhandled_rejection', (e && e.reason) || 'rejected promise');
      });
      window.addEventListener('pagehide', flush_storage);
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) flush_storage();
        });
      }
    }

    // purge obsolete v3/v4 prototype storage left in returning visitors' browsers
    try {
      if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase('2048_ai_db');
    } catch (_) {}
    storage_remove('2048-tuple-games-learned');

    const saved = load_saved_state();
    if (saved) {
      apply_board_state(saved.board, saved.score);
    } else {
      new_game(true);
    }

    if (telemetry_state.storage_degraded) {
      notify_storage_degraded();
    }

    if (typeof init_wasm === 'function') {
      Promise.resolve(init_wasm()).then(ok => {
        telemetry_state.engine_mode = ok ? 'wasm' : 'js-fallback';
        record_telemetry('wasm_init', ok ? 'ready' : 'fallback');
        if (!ok && typeof UI.show_status === 'function') {
          UI.show_status('wasm unavailable: running javascript search fallback', 'warn');
        }
      }).catch(err => {
        telemetry_state.engine_mode = 'js-fallback';
        report_error('wasm_init_error', err);
      });
    }
  }

  function get_telemetry() {
    return {
      engine_mode: telemetry_state.engine_mode,
      storage_degraded: telemetry_state.storage_degraded,
      error_count: telemetry_state.error_count,
      moves_human: telemetry_state.moves_human,
      moves_ai: telemetry_state.moves_ai,
      avg_ai_ms: telemetry_state.moves_ai > 0 ? Number((telemetry_state.ai_total_ms / telemetry_state.moves_ai).toFixed(2)) : 0,
      max_ai_ms: Number(telemetry_state.ai_max_ms.toFixed(2)),
      events: telemetry_state.events.map(ev => ({ ...ev }))
    };
  }

  function clear_telemetry() {
    telemetry_state.error_count = 0;
    telemetry_state.events = [];
  }

// expose do_move and board for ai module
  return { init, do_move, get_board: () => board, is_over: () => game_over, get_telemetry, clear_telemetry };
})();

if (typeof window !== 'undefined') {
  window.Game = Game;
  window.Telemetry = {
    get_report: Game.get_telemetry,
    clear: Game.clear_telemetry
  };
}
Game.init();