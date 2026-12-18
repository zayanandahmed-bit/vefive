/**
 * VEFIVE — ACT 2, ATMOSPHERE ENTRY AND CLOUD PUNCH-THROUGH
 *
 * Draws over the Act 1 globe canvas. Takes the camera from orbit down through
 * the atmosphere and into cloud, ending on a flat overcast white-out that the
 * rendered frames pick up from.
 *
 * WHY THIS IS CODE AND NOT A RENDER
 * The plan flags Act 2 as "the act most likely to look cheap", because everyone
 * has seen the Google Earth zoom and low-res terrain gives it away instantly.
 * The give-away is always the same: terrain rendered at an altitude where the
 * model has no detail to show. If the code globe carries the shot until cloud
 * closes over the frame, the render never has to draw terrain at that altitude
 * at all — it opens below the cloud deck, where detail exists. The weakest part
 * of the sequence simply stops existing rather than being mitigated.
 *
 * EVERYTHING HERE IS A PURE FUNCTION OF SCROLL POSITION
 * This is scrubbed, not played. A cloud layer whose position depends on elapsed
 * time, or a motion blur built from a trail buffer, looks correct going forward
 * and wrong the instant the visitor scrolls back up. So layer depth is derived
 * from progress, and the blur is derived from scroll VELOCITY — the distance
 * travelled since the last frame — which is exact in both directions and
 * naturally goes to zero when the visitor stops.
 */

const DEFAULTS = {
  layers:      9,
  spriteSize:  512,
  /* How many cloud "shells" the camera passes through over the act. Higher
     reads as faster travel without changing the actual scroll length. */
  travel:      3.2,
  minScale:    0.16,   /* sprite scale at the far plane, in viewport heights */
  maxScale:    7.5,    /* sprite scale as it passes the camera */
  blurSamples: 7,      /* cap; actual count scales with velocity */
  blurGain:    38,     /* how much velocity turns into smear */
  /* This layer is soft noise, a flat sky wash and a flat white-out — there is
     no detail here that a higher backing store could preserve, so it renders at
     1x. On a retina screen that is a quarter of the pixels, and this is a
     full-viewport layer being redrawn and recomposited every frame. */
  maxDpr:      1,
};

/* Sky colour through the descent: space, then upper atmosphere, then the
   overcast British daylight the render opens in. Positions are in act progress. */
/* Alpha stays well below 1 for the whole descent. This layer is HAZE, not a
   curtain: pushing it to full opacity erases the globe long before the cloud
   deck is thick enough to justify it, and the shot turns into a flat blue
   rectangle with a pale UK stencilled on it. The clouds do the occluding, and
   the white-out closes the frame. */
const SKY = [
  { at: 0.00, c: [16, 17, 18],    a: 0.00 },
  { at: 0.20, c: [24, 40, 84],    a: 0.30 },
  { at: 0.45, c: [86, 118, 164],  a: 0.46 },
  { at: 0.70, c: [162, 178, 194], a: 0.55 },
  { at: 1.00, c: [214, 218, 222], a: 0.60 },
];

export function initDescent(canvas, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const ctx = canvas.getContext('2d', { alpha: true });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let dpr = 1, w = 0, h = 0;
  let progress = 0, prevProgress = 0, velocity = 0;
  let sprites = [];

  /* ── cloud sprites ────────────────────────────────────────────────── */

  /* Deterministic value noise. A seeded hash rather than Math.random so the
     sprites are identical on every load — a hero act that looks different each
     refresh is a bug, not a feature. */
  /* NOTE the >>> shifts and Math.imul, both load-bearing.
     With an arithmetic `>>`, bit 31 of `n >> 16` is the sign bit of n, so
     `n ^ (n >> 16)` XORs the top bit with itself and it is ALWAYS zero — the
     hash silently caps at 0.5, the fBm never reaches the cloud threshold, and
     every sprite comes out completely empty. Math.imul keeps the multiply in
     32-bit; plain `*` overflows to a double and throws the mixing away. */
  const hash = (x, y, seed) => {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };

  const smooth = (t) => t * t * (3 - 2 * t);

  function valueNoise(x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = smooth(x - xi), yf = smooth(y - yi);
    const a = hash(xi, yi, seed),       b = hash(xi + 1, yi, seed);
    const c = hash(xi, yi + 1, seed),   d = hash(xi + 1, yi + 1, seed);
    return (a + (b - a) * xf) + ((c + (d - c) * xf) - (a + (b - a) * xf)) * yf;
  }

  /* One cloud mass: fBm, thresholded so it has torn edges rather than reading
     as a soft blob, and faded radially so the sprite has no visible boundary. */
  function makeSprite(seed) {
    const S = cfg.spriteSize;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    const img = g.createImageData(S, S);
    const d = img.data;
    const half = S / 2;

    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        let n = 0, amp = 0.5, freq = 3.2 / S;
        for (let o = 0; o < 5; o++) {
          n += valueNoise(x * freq, y * freq, seed + o * 91) * amp;
          amp *= 0.5; freq *= 2.07;
        }
        /* The radial falloff is applied as a BIAS ON THE THRESHOLD, not as a
           multiply on the finished alpha. Multiplying fades the sprite out
           smoothly toward its rim, which draws a perfect circle in the sky —
           and once a few of these overlap the shot is visibly made of discs.
           Raising the threshold toward the rim instead makes the noise fail it
           progressively, so the sprite tears itself apart into wisps and has
           no detectable boundary at all. */
        const dx = (x - half) / half, dy = (y - half) / half;
        const r = Math.sqrt(dx * dx + dy * dy);
        const bias = smooth(Math.min(1, Math.max(0, (r - 0.12) / 0.88))) * 0.60;

        /* Divisor is the fBm's ACTUAL range above the threshold (measured
           0.48..0.78), not a guess — normalising by a wider span caps the
           cloud cores at partial opacity and they read as smoke. */
        let v = (n - 0.48 - bias) / 0.30;
        v = v <= 0 ? 0 : v > 1 ? 1 : v;
        v *= v * (3 - 2 * v);

        const i = (y * S + x) * 4;
        d[i] = d[i + 1] = d[i + 2] = 255;
        d[i + 3] = (v * 255) | 0;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  function buildSprites() {
    sprites = [makeSprite(11), makeSprite(523), makeSprite(1607)];
  }

  /* ── layer maths ──────────────────────────────────────────────────── */

  /* Each layer's depth is a pure function of progress: 0 at the far plane,
     1 as it passes the camera, wrapping so layers recycle. */
  const depthOf = (i, p) => {
    const d = p * cfg.travel + i / cfg.layers;
    return d - Math.floor(d);
  };

  /* Exponential, because constant velocity toward a plane makes apparent size
     grow exponentially. Linear scaling reads as a zoom, not as travel. */
  const scaleOf = (depth) =>
    cfg.minScale * Math.pow(cfg.maxScale / cfg.minScale, depth);

  /* Layers fade in from the far plane and blow out as they pass the lens. */
  const alphaOf = (depth, density) => {
    const inRamp  = Math.min(1, depth / 0.18);
    const outRamp = depth > 0.88 ? Math.max(0, (1 - depth) / 0.12) : 1;
    return inRamp * outRamp * density;
  };

  /* Off-centre placement per layer, fixed per index so it never jitters. */
  const offsetOf = (i) => {
    const a = hash(i, 7, 3) * Math.PI * 2;
    const r = 0.10 + hash(i, 13, 5) * 0.30;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  };

  /* ── sky ──────────────────────────────────────────────────────────── */

  function skyAt(p) {
    let lo = SKY[0], hi = SKY[SKY.length - 1];
    for (let i = 0; i < SKY.length - 1; i++) {
      if (p >= SKY[i].at && p <= SKY[i + 1].at) { lo = SKY[i]; hi = SKY[i + 1]; break; }
    }
    const span = hi.at - lo.at || 1;
    const t = Math.min(1, Math.max(0, (p - lo.at) / span));
    return {
      c: [0, 1, 2].map(k => Math.round(lo.c[k] + (hi.c[k] - lo.c[k]) * t)),
      a: lo.a + (hi.a - lo.a) * t,
    };
  }

  /* Cloud density: nothing in orbit, thickening through entry, solid at the
     hand-off so the render can open on flat overcast. */
  const densityAt = (p) =>
    p < 0.12 ? 0
      : p < 0.48 ? (p - 0.12) / 0.36
      : 1;

  /* The last stretch blows out to flat white — this is the cut point. Anything
     the render opens on must match this value exactly or the seam shows. */
  const whiteoutAt = (p) => (p < 0.86 ? 0 : Math.min(1, (p - 0.86) / 0.14));

  /* ── draw ─────────────────────────────────────────────────────────── */

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, cfg.maxDpr);
    const r = canvas.getBoundingClientRect();
    w = r.width; h = r.height;
    canvas.width  = Math.ceil(w * dpr);
    canvas.height = Math.ceil(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function draw() {
    if (w <= 0 || h <= 0 || !sprites.length) return;
    ctx.clearRect(0, 0, w, h);

    const p = progress;
    const sky = skyAt(p);
    if (sky.a > 0) {
      ctx.globalAlpha = sky.a;
      ctx.fillStyle = `rgb(${sky.c[0]},${sky.c[1]},${sky.c[2]})`;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }

    const density = densityAt(p);
    if (density > 0) {
      const cx = w / 2, cy = h / 2;
      /* Velocity-driven motion blur. Sampling BACKWARD along the path the layer
         just travelled, which is what a real shutter integrates. */
      const samples = reduced
        ? 1
        : Math.max(1, Math.min(cfg.blurSamples, Math.round(Math.abs(velocity) * cfg.blurGain)));
      const back = velocity * 0.9;   /* how far back the shutter reaches */

      for (let i = 0; i < cfg.layers; i++) {
        const sprite = sprites[i % sprites.length];
        const off = offsetOf(i);
        for (let s = 0; s < samples; s++) {
          /* each sample is the layer as it was a fraction of a frame ago */
          const sp = p - back * (s / samples);
          const depth = depthOf(i, sp);
          const a = alphaOf(depth, density);
          if (a <= 0.002) continue;
          const size = scaleOf(depth) * h;
          ctx.globalAlpha = a / samples;
          ctx.drawImage(
            sprite,
            cx + off.x * size - size / 2,
            cy + off.y * size - size / 2,
            size, size,
          );
        }
      }
      ctx.globalAlpha = 1;
    }

    const wo = whiteoutAt(p);
    if (wo > 0) {
      ctx.globalAlpha = wo;
      ctx.fillStyle = '#D6DADE';
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
  }

  const ro = new ResizeObserver(() => { resize(); draw(); });
  ro.observe(canvas);
  resize();
  buildSprites();

  return {
    setProgress(p) { progress = Math.max(0, Math.min(1, p)); },
    /* No internal loop — the page's single scroll driver calls this once per
       frame, so this layer and the globe under it always render the same
       moment. Velocity is measured between calls rather than integrated, so a
       scrub in either direction produces the right smear and a stopped page
       produces none. */
    render() {
      velocity = progress - prevProgress;
      prevProgress = progress;
      draw();
    },
    /* See estate.js — this layer is also display-toggled, so it needs a
       synchronous re-measure at the moment it is revealed rather than waiting
       for the ResizeObserver to catch up a frame or more later. */
    resize() { resize(); },
    /* The exact colour the rendered frames must open on. Kept here so the seam
       is defined in one place rather than guessed at in Blender. */
    get handoffColor() { return '#D6DADE'; },
    destroy() { ro.disconnect(); },
  };
}
