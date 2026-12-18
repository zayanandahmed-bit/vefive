/**
 * VEFIVE — SCROLL-SCRUBBED FRAME SEQUENCE PLAYER
 *
 * Every act from 2 onward is a pre-rendered image sequence scrubbed by scroll.
 * This is the engine that runs all of them. ~940 frames across 5 sequences.
 *
 * Three things make or break a player like this, and all three are handled here
 * rather than left to the browser:
 *
 * 1. LOADING ORDER. Loading 0,1,2,3... means the act is unusable until the last
 *    frame lands — scroll past the loaded range and you hit a wall. This loads a
 *    COARSE PASS first (every Nth frame), so the entire act is scrubbable end to
 *    end almost immediately at low temporal resolution, then fills in the gaps.
 *    The shot gets smoother as you watch it instead of appearing all at once.
 *
 * 2. DECODE. A loaded image is not a drawable image. drawImage on an undecoded
 *    AVIF blocks the main thread for 10-20ms at 1080p, which is a dropped frame
 *    every single time — the exact stutter these sites are notorious for. We
 *    decode a window AHEAD of the playhead, in the direction of travel.
 *
 * 3. GAPS. When the requested frame genuinely is not ready, holding the last
 *    drawn frame or blanking both read as breakage. We draw the NEAREST ready
 *    frame instead, so the shot keeps moving and merely looks less smooth.
 *
 * Memory: frames are held as HTMLImageElement, not ImageBitmap. ImageBitmap
 * pins full decoded RGBA — 340 frames at 1920x1080 is ~2.8GB and will kill a
 * tab. Image elements let the browser evict decoded data under pressure while
 * keeping the (tiny) compressed source, and unload() drops even that.
 */

const DEFAULTS = {
  decodeAhead: 12,   /* frames to keep decoded in front of the playhead */
  coarseStep:  8,    /* first pass takes every Nth frame */
  concurrency: 6,    /* parallel requests; more just queues in the browser */
  fit:        'cover',
};

/* Frame states. A plain typed array rather than objects — this is read on every
   draw and walked outward on every gap. */
const NONE = 0, LOADING = 1, READY = 2, FAILED = 3;

export function initSequence(canvas, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const { count, src } = cfg;
  if (typeof count !== 'number' || typeof src !== 'function') {
    throw new Error('[sequence] `count` (number) and `src` (i => url) are required');
  }

  const ctx    = canvas.getContext('2d', { alpha: false });
  const imgs   = new Array(count);
  const state  = new Uint8Array(count);
  const decoded = new Uint8Array(count);

  let dpr = 1, w = 0, h = 0;
  let progress = 0, lastFrame = -1, dir = 1;
  let loadedCount = 0, started = false, raf = 0;
  let resolveReady;
  const firstReady = new Promise(r => { resolveReady = r; });

  /* ── loading ──────────────────────────────────────────────────────── */

  /* The order every frame gets requested in. Coarse pass first, then the
     midpoints between what we already have, repeatedly — a binary refinement.
     Frame 0 is forced to the very front because it is what the act opens on. */
  function buildOrder() {
    const seen = new Uint8Array(count);
    const order = [];
    const push = (i) => { if (i >= 0 && i < count && !seen[i]) { seen[i] = 1; order.push(i); } };

    push(0);
    push(count - 1);
    for (let i = 0; i < count; i += cfg.coarseStep) push(i);
    /* halve the gap each round until every frame is spoken for */
    for (let step = cfg.coarseStep >> 1; step >= 1; step >>= 1) {
      for (let i = step; i < count; i += step * 2) push(i);
    }
    for (let i = 0; i < count; i++) push(i);
    return order;
  }

  function loadOne(i) {
    return new Promise((resolve) => {
      if (state[i] !== NONE) return resolve();
      state[i] = LOADING;
      /* Resolve the URL ONCE. src() is caller-supplied and must be treated as
         having side effects — it may mint a signed or versioned URL — so the
         error path logs the url we actually requested rather than asking for
         a fresh one. */
      const url = src(i);
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        state[i] = READY;
        imgs[i] = img;
        loadedCount++;
        cfg.onProgress?.(loadedCount, count);
        if (i === 0) resolveReady();
        resolve();
      };
      img.onerror = () => {
        state[i] = FAILED;
        console.error('[sequence] frame failed to load:', url);
        resolve();
      };
      img.src = url;
    });
  }

  async function load() {
    if (started) return firstReady;
    started = true;
    const order = buildOrder();
    let cursor = 0;
    const worker = async () => {
      while (cursor < order.length) {
        const i = order[cursor++];
        await loadOne(i);
      }
    };
    /* Kick the workers off but do not await them — the act must be usable the
       moment frame 0 lands, not when the whole sequence has arrived. */
    Promise.all(Array.from({ length: cfg.concurrency }, worker))
      .then(() => cfg.onComplete?.());
    return firstReady;
  }

  /* ── frame selection ──────────────────────────────────────────────── */

  const clampFrame = (p) =>
    Math.max(0, Math.min(count - 1, Math.round(p * (count - 1))));

  /* Nearest READY frame to `want`, searching outward. Biased to look BACKWARD
     first: during a forward scrub the frame behind is closer to what the eye
     just saw, so falling back to it reads as a held beat rather than a jump. */
  function nearestReady(want) {
    if (state[want] === READY) return want;
    for (let d = 1; d < count; d++) {
      const back = want - d * dir, fwd = want + d * dir;
      if (back >= 0 && back < count && state[back] === READY) return back;
      if (fwd >= 0 && fwd < count && state[fwd] === READY) return fwd;
    }
    return -1;
  }

  /* Decode a window in front of the playhead so drawImage never has to. */
  function decodeAhead(from) {
    for (let n = 0; n <= cfg.decodeAhead; n++) {
      const i = from + n * dir;
      if (i < 0 || i >= count) break;
      if (state[i] !== READY || decoded[i]) continue;
      decoded[i] = 1;
      imgs[i].decode?.().catch(() => { decoded[i] = 0; });
    }
  }

  /* ── drawing ──────────────────────────────────────────────────────── */

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    w = r.width; h = r.height;
    canvas.width  = Math.ceil(w * dpr);
    canvas.height = Math.ceil(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lastFrame = -1;          /* force a redraw at the new size */
  }

  function paint(img) {
    const iw = img.naturalWidth, ih = img.naturalHeight;
    if (!iw || !ih) return;
    /* object-fit: cover. Frames are 16:9 and viewports are not, so something
       has to be cropped; cropping beats letterboxing for a full-bleed act. */
    const scale = cfg.fit === 'contain'
      ? Math.min(w / iw, h / ih)
      : Math.max(w / iw, h / ih);
    const dw = iw * scale, dh = ih * scale;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }

  function render(force = false) {
    const want = clampFrame(progress);
    const use  = nearestReady(want);
    if (use < 0) return;
    if (!force && use === lastFrame) return;
    lastFrame = use;
    paint(imgs[use]);
    decodeAhead(want);
  }

  /* One rAF, drawing only when the chosen frame actually changes. A sequence
     parked mid-scroll costs nothing. */
  function tick() {
    render();
    raf = requestAnimationFrame(tick);
  }

  const ro = new ResizeObserver(() => { resize(); render(true); });
  ro.observe(canvas);
  resize();
  if (cfg.autoLoad !== false) load();
  raf = requestAnimationFrame(tick);

  return {
    load,
    /* 0 → 1 across the act's scroll. */
    setProgress(p) {
      const next = Math.max(0, Math.min(1, p));
      if (next !== progress) dir = next > progress ? 1 : -1;
      progress = next;
    },
    render: () => render(true),
    ready: firstReady,
    get stats() {
      let d = 0;
      for (let i = 0; i < count; i++) if (decoded[i]) d++;
      return { count, loaded: loadedCount, decoded: d, frame: lastFrame };
    },
    /* Drop the sequence entirely — used when an act is far off screen. The
       compressed source is small, but 5 sequences held at once is not. */
    unload() {
      for (let i = 0; i < count; i++) {
        if (imgs[i]) { imgs[i].src = ''; imgs[i] = undefined; }
        state[i] = NONE; decoded[i] = 0;
      }
      loadedCount = 0; started = false; lastFrame = -1;
    },
    destroy() { cancelAnimationFrame(raf); ro.disconnect(); },
  };
}

/**
 * Pick the best image format the browser actually supports.
 * AVIF is roughly half the bytes of WebP at this kind of content, but Safari
 * only got it in 16.4 and it is worth not shipping a broken hero to anyone.
 */
export async function pickFormat(candidates = ['avif', 'webp']) {
  const PROBES = {
    avif: 'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAEAAAABAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQ0MAAAAABNjb2xybmNseAACAAIABoAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACVtZGF0EgAKCBgABogQEDQgMgkQAAAAB8dSLfI=',
    webp: 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==',
  };
  for (const f of candidates) {
    const ok = await new Promise((res) => {
      const img = new Image();
      img.onload = () => res(img.width > 0);
      img.onerror = () => res(false);
      img.src = PROBES[f];
    });
    if (ok) return f;
  }
  return candidates[candidates.length - 1];
}
