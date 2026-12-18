/**
 * VEFIVE — SCROLL DRIVER
 *
 * ONE requestAnimationFrame for the whole page, and one smoothed value that
 * every scrubbed layer reads from.
 *
 * WHY A SHARED DRIVER RATHER THAN A LOOP PER LAYER
 * Each layer running its own rAF looks harmless and is not. The callbacks fire
 * in registration order, so a layer that renders before the scroll is sampled
 * draws with LAST frame's position while its neighbour draws with this one.
 * The globe and the cloud deck then disagree by a frame, every frame, which
 * reads as judder that no amount of optimisation will remove. Sample once,
 * render everything, in order.
 *
 * WHY THE VALUE IS SMOOTHED
 * A wheel or trackpad does not deliver continuous motion — it delivers lumps,
 * and some frames get no scroll event at all. Bound straight to raw scroll
 * position, a scrubbed sequence advances in visible steps and stalls between
 * them. Easing the driven value toward the real one turns those lumps into
 * continuous travel, and lets the shot glide to a stop instead of snapping.
 * This is the single biggest factor in whether a scroll journey feels
 * expensive or cheap, and it is not something the renderer can fix.
 *
 * The smoothing is FRAME-RATE INDEPENDENT. A plain `v += (target - v) * 0.1`
 * converges twice as fast on a 120Hz display as on a 60Hz one, so the same
 * page feels different on different machines. The exponential form below
 * depends only on elapsed time.
 */

export function createDriver(opts = {}) {
  const {
    el,
    /* Seconds for the driven value to close ~63% of the gap. Lower is snappier,
       higher is more cinematic. 0.10 is close to Lenis's default feel. */
    tau = 0.10,
  } = opts;

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const listeners = [];
  let target = 0, value = 0, velocity = 0;
  let raf = 0, lastNow = 0, started = false;

  function measure() {
    const r = el.getBoundingClientRect();
    const travel = r.height - innerHeight;
    return travel > 0 ? Math.max(0, Math.min(1, -r.top / travel)) : 0;
  }

  function frame(now) {
    /* dt is clamped: a backgrounded tab resumes with a huge gap, and an
       unclamped dt would teleport the journey to its target in one frame. */
    const dt = lastNow ? Math.min(0.05, (now - lastNow) / 1000) : 1 / 60;
    lastNow = now;

    target = measure();
    const prev = value;
    value = reduced ? target : value + (target - value) * (1 - Math.exp(-dt / tau));
    velocity = value - prev;

    for (const cb of listeners) cb({ u: value, du: velocity, dt, now, target });
    raf = requestAnimationFrame(frame);
  }

  return {
    onFrame(cb) { listeners.push(cb); return this; },
    start() {
      if (started) return this;
      started = true;
      /* Seed the driven value at the real position so a reload part-way down
         the page opens on the right frame instead of easing in from the top. */
      value = target = measure();
      raf = requestAnimationFrame(frame);
      return this;
    },
    get value() { return value; },
    stop() { cancelAnimationFrame(raf); started = false; },
  };
}
