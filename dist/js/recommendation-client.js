/**
 * Server-mode host for the existing ballistic search worker.
 *
 * The authoritative match still runs on the server. This worker only evaluates
 * the player-facing force recommendation against a replica of the same map and
 * crater mask, keeping the multi-trajectory sweep out of the animation frame.
 */
export async function startRecommendationWorker({ mapId, getCraters, isCurrent }) {
  if (typeof Worker !== 'function' || window.__GUNNY_SEARCH__) return null;
  const response = await fetch(`data/${mapId}.fore.map?v=53`);
  if (!response.ok) throw new Error(`recommendation map: HTTP ${response.status}`);
  const map = await response.arrayBuffer();
  if (!isCurrent()) return null;
  const worker = new Worker(new URL('./search-worker.js?v=72', import.meta.url), { type: 'module' });
  const state = {
    ready: false, recSeq: 0, hashSeq: 0, applied: 0,
    pendingRec: new Map(), pendingHash: new Map(),
  };

  const sync = (craters = getCraters() || []) => {
    if (!state.ready) return;
    if (craters.length === state.applied) return;
    const reset = craters.length < state.applied;
    const list = craters.slice(reset ? 0 : state.applied).map(({ x, y, artId, kind }) => ({
      x, y, art: artId, kind,
    }));
    state.applied = craters.length;
    worker.postMessage({ type: 'craters', reset, list });
  };

  const fail = (reason) => {
    console.warn('recommendation worker disabled', reason);
    state.ready = false;
    if (window.__GUNNY_SEARCH__?.worker === worker) delete window.__GUNNY_SEARCH__;
    for (const done of state.pendingRec.values()) done(null);
    state.pendingRec.clear();
    for (const done of state.pendingHash.values()) done(null);
    state.pendingHash.clear();
    try { worker.terminate(); } catch { /* already stopped */ }
  };

  worker.onmessage = (event) => {
    const msg = event.data || {};
    if (msg.type === 'ready') {
      state.ready = true;
      sync();
      return;
    }
    if (msg.type === 'init-error' || msg.type === 'craters-error') {
      fail(msg.error);
      return;
    }
    if (msg.type === 'rec') {
      const done = state.pendingRec.get(msg.id);
      if (done) {
        state.pendingRec.delete(msg.id);
        done(msg.value || null);
      }
      return;
    }
    if (msg.type === 'hash') {
      const done = state.pendingHash.get(msg.id);
      if (done) {
        state.pendingHash.delete(msg.id);
        done(msg.value || null);
      }
    }
  };
  worker.onerror = (event) => fail(event?.message || 'worker error');

  window.__GUNNY_SEARCH__ = {
    worker,
    dispose() {
      worker.terminate();
      delete window.__GUNNY_SEARCH__;
    },
    ready: () => state.ready,
    sync,
    recommend(request, done) {
      if (!state.ready) { done(null); return; }
      sync();
      const id = (state.recSeq += 1);
      state.pendingRec.set(id, done);
      worker.postMessage({ type: 'rec', id, request });
    },
    hash() {
      return new Promise((resolve) => {
        if (!state.ready) { resolve(null); return; }
        const id = (state.hashSeq += 1);
        state.pendingHash.set(id, resolve);
        worker.postMessage({ type: 'hash', id });
      });
    },
  };

  worker.postMessage({ type: 'init', ai: false, mapId, map }, [map]);
  return window.__GUNNY_SEARCH__;
}
