importScripts('game.js', 'ai.js');

const ready_promise = init_wasm();

self.onmessage = async (e) => {
  const { id, board } = e.data;
  try {
    await ready_promise;
    const best_dir = ai_best_move(board);
    const stats = get_last_search_stats();
    self.postMessage({ id, best_dir, stats });
  } catch (err) {
    self.postMessage({
      id,
      error: err && err.message ? err.message : String(err || 'worker search error')
    });
  }
};