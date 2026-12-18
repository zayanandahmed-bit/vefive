/**
 * VEFIVE — text scatter / dissolve on cursor
 *
 * Hovering a heading breaks it into particles. The cursor exerts a force on
 * them; gravity pulls them down; they spring back home when the cursor leaves.
 *
 * Same engine as the footer particle wordmark — one system, two uses.
 *
 * HOW IT WORKS
 *   1. Render the element's text to an offscreen canvas at DPR
 *   2. Sample the alpha channel on a grid -> particle "home" positions
 *   3. Hide the DOM text, draw particles to an overlay canvas
 *   4. Per frame: cursor force + gravity + spring-home + friction
 *
 * Usage:  <h1 data-scatter>Every mile accounted for</h1>
 */

/* Tuned on the live prototype and signed off — do not change without re-testing. */
const DEFAULTS = {
  // tileSize is BOTH the sampling pitch and the draw size, so tiles are
  // CONTIGUOUS with no gaps and no overlap. Each tile is a real crop of the
  // rendered glyph bitmap (antialiasing included) — not a solid-colour dot.
  // At rest, tiles reconstruct the source pixel-for-pixel; only once
  // disturbed do they read as fragments of the letterform breaking apart.
  tileSize:      7,
  radius:        150,   // px of cursor influence
  strength:      4.1,   // POSITIVE = shatter outward · NEGATIVE = pull into cursor
  gravity:       0.32,  // downward acceleration once disturbed
  friction:      0.90,
  spring:        0.055, // pull back to home position
  settleEpsilon: 0.35,
  maxParticles:  22000,
};

export function initTextScatter(opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const targets = [...document.querySelectorAll('[data-scatter]')];
  if (!targets.length) return null;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const mouse = { x: -9999, y: -9999 };
  window.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; }, { passive: true });

  // THE STUCK-FOREVER FIX.
  // If the pointer leaves the browser window fast — up towards the tab bar,
  // off the screen edge, alt-tabbing away — the browser stops sending
  // mousemove entirely. There is no event that fires "you left the window."
  // mouse.x/y simply freeze at the last position, which is very often still
  // inside a heading's hover zone (headings sit near the top of the page),
  // so the text stays dissolved forever with nothing to un-stick it.
  //
  // Fix: explicitly detect "left the document" and "lost focus", and force
  // the tracked position off-screen so every instance's geometric hover test
  // goes false on the very next frame.
  const forceAway = () => { mouse.x = -1e6; mouse.y = -1e6; };
  document.addEventListener('mouseout', e => { if (!e.relatedTarget) forceAway(); }, { passive: true });
  window.addEventListener('blur', forceAway);
  document.addEventListener('visibilitychange', () => { if (document.hidden) forceAway(); });

  const instances = targets.map(el => new Scatter(el, cfg, dpr, mouse));

  // One instance throwing must not kill the shared loop. Without this guard an
  // exception inside update() stops requestAnimationFrame being re-queued and
  // every heading on the page freezes mid-dissolve, with no console error that
  // obviously points here.
  let raf = requestAnimationFrame(function tick() {
    for (const i of instances) {
      try { i.update(); }
      catch (err) {
        console.error('[text-scatter] update failed, disabling instance', i.el, err);
        try { i.reset(); i.destroy(); } catch {}
        instances.splice(instances.indexOf(i), 1);
      }
    }
    raf = requestAnimationFrame(tick);
  });

  return {
    set(k, v) { cfg[k] = v; },
    destroy() { cancelAnimationFrame(raf); instances.forEach(i => i.destroy()); },
  };
}

class Scatter {
  constructor(el, cfg, dpr, mouse) {
    this.el = el; this.cfg = cfg; this.dpr = dpr; this.mouse = mouse;
    this.active = false; this.disturbed = false; this.built = false;
    this.particles = [];

    // BLEED: with a tight line-height (h1 is 0.83) the glyphs overflow ABOVE and
    // below the element's border box. A canvas sized to the box clips the tops
    // of the letters off. Inset the canvas negatively so it extends past the
    // element on all sides, and offset all drawing by the same amount.
    this.bleed = 0;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'scatter-canvas';
    Object.assign(this.canvas.style, {
      position: 'absolute', pointerEvents: 'none', opacity: '0',
    });
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    // NOTE: deliberately NOT using mouseenter/mouseleave to drive state.
    // A missed mouseleave — fast pointer, window blur, reflow, element removal —
    // would leave the text permanently dissolved. Hover is derived geometrically
    // in update() instead, which is self-correcting.
    this.ro = new ResizeObserver(() => { this.built = false; });
    this.ro.observe(el);
  }

  /**
   * Sample the element's rendered text into particles.
   *
   * Positioning is anchored to REAL DOM measurements, not theoretical font
   * metrics. Canvas 2D's TextMetrics.fontBoundingBoxAscent/Descent are NOT
   * guaranteed to match the metrics the browser's own layout engine uses to
   * resolve CSS line-height — this is a known cross-engine inconsistency,
   * worse for custom webfonts. An earlier version derived the baseline from
   * those Canvas metrics; the math was internally consistent but measured
   * ~50px off from the real DOM text, because the metric SOURCE didn't match
   * what the browser actually laid out. Measuring the live DOM directly
   * sidesteps the mismatch entirely: it is the same engine, same content,
   * so there is nothing left to disagree.
   */
  build() {
    if (this.built) return;
    const el = this.el, cfg = this.cfg, dpr = this.dpr;
    const r = el.getBoundingClientRect();
    const boxW = r.width, boxH = r.height;
    if (!boxW || !boxH) return;

    const cs = getComputedStyle(el);
    const letterSpacing = parseFloat(cs.letterSpacing) || 0;
    const lines = this.readLines();

    // Split into per-line TEXT NODES so each line's real rect can be read.
    // A temporary clone (off-flow but positioned EXACTLY where the real
    // element sits) mirrors the element's box so wrapping/line-height
    // compute identically. It MUST sit at the same viewport coordinates as
    // `el` — the code below subtracts r.top/r.left from the clone's
    // children to get line positions relative to the element, and that only
    // works if both are measured in the same coordinate frame. An earlier
    // version parked the clone at top:0 (viewport top) while comparing
    // against `el`'s real position further down the page, which produced
    // a ~200px bogus offset.
    const clone = el.cloneNode(false);
    clone.removeAttribute('data-scatter');
    Object.assign(clone.style, {
      position: 'fixed', left: r.left + 'px', top: r.top + 'px',
      width: boxW + 'px', color: '', margin: '0',
    });
    const lineNodes = lines.map(line => {
      const span = document.createElement('span');
      span.style.display = 'block';
      span.textContent = line;
      clone.appendChild(span);
      return span;
    });
    document.body.appendChild(clone);

    const lineRects = lineNodes.map(span => {
      const rect = span.getBoundingClientRect();
      return { top: rect.top - r.top, height: rect.height };
    });
    clone.remove();

    // Bleed = however far the real ink extends past the box, on either edge.
    const inkTop    = Math.min(0, ...lineRects.map(l => l.top));
    const inkBottom = Math.max(boxH, ...lineRects.map(l => l.top + l.height));
    this.bleed = Math.ceil(Math.max(-inkTop, inkBottom - boxH) + 4); // +4px AA margin

    const b = this.bleed;
    this.w = boxW + b * 2;
    this.h = boxH + b * 2;

    Object.assign(this.canvas.style, {
      left:  `${-b}px`, top: `${-b}px`,
      width:  `${this.w}px`, height: `${this.h}px`,
    });
    this.canvas.width  = Math.ceil(this.w * dpr);
    this.canvas.height = Math.ceil(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Render the real text ONCE onto a source bitmap. This bitmap is kept
    // (this.glyphBitmap) and every particle draws a CROP of it — never a
    // solid fill — so antialiasing, curves and stroke weight all survive
    // into the scattered state instead of being replaced by flat squares.
    const glyph = document.createElement('canvas');
    glyph.width = this.canvas.width; glyph.height = this.canvas.height;
    const gctx = glyph.getContext('2d');
    gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    gctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    // Use the element's REAL text colour, not a hardcoded white, so a tile
    // is visually identical to the DOM text it replaces.
    gctx.fillStyle = cs.color || '#fff';
    // 'top' aligns to the font's em-box top, which sits within a couple of
    // px of the real ink top for a plain sans-serif — far closer than the
    // ~50px error the old baseline-metric approach produced — and we still
    // anchor to the MEASURED line top rather than trusting this blindly.
    gctx.textBaseline = 'top';

    lines.forEach((line, i) => {
      let x = b;
      const y = b + lineRects[i].top;
      for (const ch of line) {
        gctx.fillText(ch, x, y);
        x += gctx.measureText(ch).width + letterSpacing;
      }
    });
    this.glyphBitmap = glyph;

    // Tile the bitmap. tileDev is the tile's footprint in the SOURCE bitmap's
    // own device-pixel space; tileCss is what it occupies once drawn back at
    // the canvas's CSS scale — kept equal to gridless CSS px so tiles butt
    // up against each other exactly, no gaps, no overlap.
    const img = gctx.getImageData(0, 0, glyph.width, glyph.height).data;
    const tileCss = cfg.tileSize;
    const tileDev = Math.max(2, Math.round(tileCss * dpr));
    const parts = [];
    for (let py = 0; py < glyph.height; py += tileDev) {
      for (let px = 0; px < glyph.width; px += tileDev) {
        // Threshold deliberately low: skip only tiles with essentially no
        // ink, keep everything with real coverage so soft edges survive.
        let hit = false;
        for (let sy = 0; sy < tileDev && !hit; sy += 2) {
          for (let sx = 0; sx < tileDev && !hit; sx += 2) {
            const xx = px + sx, yy = py + sy;
            if (xx < glyph.width && yy < glyph.height &&
                img[(yy * glyph.width + xx) * 4 + 3] > 20) hit = true;
          }
        }
        if (!hit) continue;
        const hx = px / dpr, hy = py / dpr;
        parts.push({
          x: hx, y: hy, hx, hy, vx: 0, vy: 0,
          // source rect for drawImage, in the bitmap's own device pixels
          sx: px, sy: py, sw: Math.min(tileDev, glyph.width - px), sh: Math.min(tileDev, glyph.height - py),
        });
        if (parts.length >= cfg.maxParticles) break;
      }
      if (parts.length >= cfg.maxParticles) break;
    }
    this.particles = parts;
    this.tileCss = tileCss;
    this.built = true;
  }

  /**
   * Text content, split into visual lines by <br>.
   *
   * CRITICAL: text-transform is a CSS *rendering* property — it does not change
   * the underlying text. innerHTML returns "Every mile" even when the element
   * displays "EVERY MILE". Canvas fillText applies no CSS, so without this the
   * scattered text renders in the source casing: wrong case, narrower, and with
   * a smaller x-height, which reads as the word shrinking on hover.
   * Apply the computed transform manually so canvas matches the DOM exactly.
   */
  readLines() {
    const html = this.el.innerHTML.replace(/<canvas[\s\S]*?<\/canvas>/gi, '');
    const transform = getComputedStyle(this.el).textTransform;
    const applyTransform = (s) => {
      switch (transform) {
        case 'uppercase':  return s.toUpperCase();
        case 'lowercase':  return s.toLowerCase();
        case 'capitalize': return s.replace(/\b\p{L}/gu, c => c.toUpperCase());
        default:           return s;
      }
    };
    return html.split(/<br\s*\/?>/i)
      .map(s => s.replace(/<[^>]*>/g, '')
                 .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ')
                 .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
                 .trim())
      .filter(Boolean)
      .map(applyTransform);
  }

  update() {
    const cfg = this.cfg;
    const r = this.el.getBoundingClientRect();

    // offscreen — release everything and bail
    if (r.bottom < -200 || r.top > innerHeight + 200) {
      if (this.disturbed) this.reset();
      return;
    }

    // Hover test in ELEMENT space
    const ex = this.mouse.x - r.left, ey = this.mouse.y - r.top;

    // Geometric hover test, re-evaluated every frame. Self-correcting: if the
    // pointer leaves by ANY route the text always comes back.
    const pad = cfg.radius * 0.5;
    const inside = ex > -pad && ex < r.width + pad && ey > -pad && ey < r.height + pad;

    // Particle space is offset by the bleed, since the canvas is inset by -bleed
    const mx = ex + this.bleed, my = ey + this.bleed;

    if (inside && !this.built) this.build();
    if (!this.built || !this.particles.length) return;

    // The instant the pointer leaves, hand rendering straight back to the DOM.
    // Particles are drawn as squares, so even at rest they read as a dot-matrix
    // approximation of the type — letting them spring home on screen means you
    // watch a slightly-wrong version of the wordmark for half a second.
    // Snapping back is both crisper and truer to the typeface.
    if (!inside && this.disturbed) { this.reset(); return; }

    let moving = false;
    const R2 = cfg.radius * cfg.radius;

    for (const p of this.particles) {
      if (inside) {
        const dx = p.x - mx, dy = p.y - my;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2 && d2 > 0.01) {
          const d = Math.sqrt(d2);
          const f = (1 - d / cfg.radius) * cfg.strength;
          p.vx += (dx / d) * f;
          p.vy += (dy / d) * f;
          this.disturbed = true;
        }
      }
      if (this.disturbed) {
        p.vy += cfg.gravity * (inside ? 1 : 0.35);
        p.vx += (p.hx - p.x) * cfg.spring;
        p.vy += (p.hy - p.y) * cfg.spring;
        p.vx *= cfg.friction; p.vy *= cfg.friction;
        p.x += p.vx; p.y += p.vy;
        if (Math.abs(p.x - p.hx) > cfg.settleEpsilon ||
            Math.abs(p.y - p.hy) > cfg.settleEpsilon) moving = true;
      }
    }

    // safety net only — the leave case is handled above, instantly
    if (this.disturbed && !moving && !inside) this.reset();

    const showParticles = this.disturbed;
    this.canvas.style.opacity = showParticles ? '1' : '0';
    this.el.style.color = showParticles ? 'transparent' : '';

    if (!showParticles) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.w, this.h);
    // Each tile is a CROP of the real rendered glyph bitmap — this is what
    // keeps the effect looking like the actual typeface breaking apart
    // rather than a grid of flat-coloured squares. At rest (particles still
    // at their home x/y) this reconstructs the source pixel-for-pixel.
    const s = this.tileCss;
    for (const p of this.particles) {
      ctx.drawImage(this.glyphBitmap, p.sx, p.sy, p.sw, p.sh, p.x, p.y, s, s);
    }
  }

  /** snap home and hand rendering back to the DOM */
  reset() {
    this.disturbed = false;
    for (const p of this.particles) { p.x = p.hx; p.y = p.hy; p.vx = p.vy = 0; }
    this.canvas.style.opacity = '0';
    this.el.style.color = '';
  }

  destroy() {
    this.ro.disconnect();
    this.canvas.remove();
    this.el.style.color = '';
  }
}
