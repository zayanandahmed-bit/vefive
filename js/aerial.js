/**
 * VEFIVE — ACT 8, AERIAL AND THE ROUTE
 *
 * The camera leaves the estate behind and rises until the ground becomes a map,
 * then the run draws itself from the depot to the drop.
 *
 * THE GEOGRAPHY IS THE SAME DATA AS ACT 1
 * This samples the identical Natural Earth land mask the globe uses. Not for
 * tidiness — a visitor has already spent two acts looking at that coastline.
 * Redrawing Britain from a different source, even a good one, gives a subtly
 * different shape at the moment they are most primed to notice.
 *
 * DOTS ARE SAMPLED IN SCREEN SPACE, NOT WORLD SPACE
 * A lat/lon grid of points that get projected makes dot density explode as you
 * zoom out and collapse as you zoom in. This grid is fixed ON THE SCREEN and
 * each point inverse-projects to a lat/lon to test the mask, so the texture is
 * identical at every altitude and the cost is constant however far we pull back.
 *
 * THE ROUTE IS A REAL CORRIDOR
 * Not a bezier between two pins. The waypoints below trace the M1 then the M6,
 * which is how this run is actually driven, and they sum to 130 miles — the
 * real road distance. A smooth curve between endpoints measures 102 miles and
 * looks like an airline route, which is the opposite of what this business does.
 */

import { clamp01, lerp, sampleTrack, smooth } from './gfx3d.js?v=2';
import { LAND_MASK_W, LAND_MASK_H, LAND_MASK_SRC } from './data/land-mask.js';
import { UK_MASK_W, UK_MASK_H, UK_BOUNDS, UK_MASK_SRC } from './data/uk-mask.js?v=1';

const DEFAULTS = { maxDpr: 1.25, dotStep: 5 };

/* M1 to M6. Real coordinates. */
const ROUTE_PTS = [
  { lon: -0.9027, lat: 52.2405, name: 'NORTHAMPTON' },
  { lon: -1.2650, lat: 52.3705 },
  { lon: -1.7060, lat: 52.5040 },
  { lon: -2.1170, lat: 52.8070 },
  { lon: -2.3730, lat: 53.3020 },
  { lon: -2.2426, lat: 53.4808, name: 'MANCHESTER' },
];
const MILES = 130;              /* computed from the polyline, road-factored */

/* Framed so the route fills a real share of the frame AND the Welsh coast,
   Irish Sea and the Wash stay in shot. An earlier pass stopped at 205px/deg,
   which is 450km of pure inland Midlands — nothing for the country to be
   recognised by, so the map read as noise with a line on it. */
const VIEW = [
  { at: 0.00, lat: 52.2405, lon: -0.9027, scale: 2600 },
  { at: 0.40, lat: 52.55,   lon: -1.25,   scale:  700 },
  { at: 1.00, lat: 52.88,   lon: -1.58,   scale:  258 },
];

const SEA    = '#E9ECEE';
const LAND   = '183,191,197';
const COAST  = '138,148,156';
const ROUTE  = '255,90,31';
const INK    = '#101112';

export function initAerial(canvas, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const ctx = canvas.getContext('2d', { alpha: false });

  let dpr = 1, w = 0, h = 0, progress = 0;
  let world = null, uk = null;

  function load(src, W, H, set) {
    const im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(im, 0, 0);
      set(g.getImageData(0, 0, W, H).data);
      draw();
    };
    im.src = src;
  }
  load(LAND_MASK_SRC, LAND_MASK_W, LAND_MASK_H, d => { world = d; });
  load(UK_MASK_SRC,   UK_MASK_W,   UK_MASK_H,   d => { uk = d; });

  /* Prefer the fine regional mask wherever it has coverage, fall back to the
     global one outside it. Both come from the same source and the same
     projection convention, so the seam at the region edge is a change of
     resolution, not a change of coastline. */
  const isLand = (lon, lat) => {
    if (uk && lon >= UK_BOUNDS.w && lon <= UK_BOUNDS.e && lat >= UK_BOUNDS.s && lat <= UK_BOUNDS.n) {
      const mx = ((lon - UK_BOUNDS.w) / (UK_BOUNDS.e - UK_BOUNDS.w) * UK_MASK_W) | 0;
      const my = ((UK_BOUNDS.n - lat) / (UK_BOUNDS.n - UK_BOUNDS.s) * UK_MASK_H) | 0;
      if (mx >= 0 && my >= 0 && mx < UK_MASK_W && my < UK_MASK_H) {
        return uk[(my * UK_MASK_W + mx) * 4] > 127;
      }
    }
    if (!world) return false;
    const mx = ((lon + 180) / 360 * LAND_MASK_W) | 0;
    const my = ((90 - lat) / 180 * LAND_MASK_H) | 0;
    if (mx < 0 || my < 0 || mx >= LAND_MASK_W || my >= LAND_MASK_H) return false;
    return world[(my * LAND_MASK_W + mx) * 4] > 127;
  };

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, cfg.maxDpr);
    const r = canvas.getBoundingClientRect();
    w = r.width; h = r.height;
    canvas.width  = Math.ceil(w * dpr);
    canvas.height = Math.ceil(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /* Equirectangular about the view centre, longitude corrected by cos(lat).
     At 53N that factor is 0.6 — the difference between a recognisable country
     and a wide smear. */
  function makeProj(v) {
    const kx = v.scale * Math.cos(v.lat * Math.PI / 180);
    return {
      fwd: (lon, lat) => ({ x: w / 2 + (lon - v.lon) * kx, y: h / 2 - (lat - v.lat) * v.scale }),
      inv: (x, y) => ({ lon: v.lon + (x - w / 2) / kx, lat: v.lat - (y - h / 2) / v.scale }),
    };
  }

  /* Land, plus a darker pass wherever a sample borders sea. The edge pass is
     what turns a field of dots into a coastline you can read a country from —
     without it the landmass has no outline and Britain is a texture, not a
     shape. Costs one extra mask lookup per sample. */
  function terrain(proj) {
    const s = cfg.dotStep;
    const edges = [];
    ctx.fillStyle = `rgb(${LAND})`;
    for (let y = 0; y < h + s; y += s) {
      for (let x = 0; x < w + s; x += s) {
        const g = proj.inv(x, y);
        if (!isLand(g.lon, g.lat)) continue;
        const r = proj.inv(x + s, y), d = proj.inv(x, y + s);
        if (!isLand(r.lon, r.lat) || !isLand(d.lon, d.lat)) { edges.push(x, y); continue; }
        ctx.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
      }
    }
    ctx.fillStyle = `rgb(${COAST})`;
    for (let i = 0; i < edges.length; i += 2) ctx.fillRect(edges[i] - 1.8, edges[i + 1] - 1.8, 3.6, 3.6);
  }

  /* Faint graticule — a degree grid. Gives the map a sense of scale and stops
     the empty sea reading as blank canvas. */
  function graticule(proj, v) {
    ctx.strokeStyle = 'rgba(16,17,18,0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let lat = 48; lat <= 60; lat++) {
      const a = proj.fwd(-12, lat);
      if (a.y < -20 || a.y > h + 20) continue;
      ctx.moveTo(0, a.y); ctx.lineTo(w, a.y);
    }
    for (let lon = -12; lon <= 6; lon++) {
      const a = proj.fwd(lon, 55);
      if (a.x < -20 || a.x > w + 20) continue;
      ctx.moveTo(a.x, 0); ctx.lineTo(a.x, h);
    }
    ctx.stroke();
  }

  /* Resample the corridor into a dense polyline so it can be drawn to any
     fraction of its length. */
  function corridor(proj) {
    const raw = ROUTE_PTS.map(p => proj.fwd(p.lon, p.lat));
    const out = [];
    for (let i = 0; i < raw.length - 1; i++) {
      const a = raw[i], b = raw[i + 1];
      const n = 24;
      for (let k = 0; k < n; k++) {
        const t = k / n;
        out.push({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
      }
    }
    out.push(raw[raw.length - 1]);
    return out;
  }

  function label(text, x, y, align = 'left', alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '12px "BT Steinhart Mono", ui-monospace, monospace';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0.16em';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function draw() {
    if (w <= 0 || h <= 0) return;
    const p = progress;
    const v = sampleTrack(VIEW, p);
    const proj = makeProj(v);

    ctx.fillStyle = SEA;
    ctx.fillRect(0, 0, w, h);
    graticule(proj, v);
    if (world || uk) terrain(proj);

    const pts = corridor(proj);
    const drawn = clamp01((p - 0.26) / 0.56);
    const cut = Math.max(2, Math.floor(pts.length * drawn));
    const live = pts.slice(0, cut);

    /* the whole run, ghosted, so the line has somewhere to go */
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.setLineDash([5, 7]);
    ctx.strokeStyle = 'rgba(16,17,18,0.16)';
    ctx.lineWidth = 1.4;
    stroke(pts);
    ctx.setLineDash([]);

    if (drawn > 0) {
      ctx.strokeStyle = `rgba(${ROUTE},0.22)`;
      ctx.lineWidth = 9;
      stroke(live);
      ctx.strokeStyle = `rgb(${ROUTE})`;
      ctx.lineWidth = 3;
      stroke(live);

      /* the vehicle, with a pulse so the eye finds it */
      const head = live[live.length - 1];
      const pulse = (Math.sin(p * 46) + 1) * 0.5;
      ctx.beginPath(); ctx.arc(head.x, head.y, 7 + pulse * 5, 0, 6.2832);
      ctx.fillStyle = `rgba(${ROUTE},${0.22 * (1 - pulse)})`; ctx.fill();
      ctx.beginPath(); ctx.arc(head.x, head.y, 5, 0, 6.2832);
      ctx.fillStyle = `rgb(${ROUTE})`; ctx.fill();
      ctx.beginPath(); ctx.arc(head.x, head.y, 2, 0, 6.2832);
      ctx.fillStyle = '#FDFDFD'; ctx.fill();
    }

    /* ends */
    const a = pts[0], b = pts[pts.length - 1];
    pin(a, '#FDFDFD', INK);
    label('NORTHAMPTON', a.x + 14, a.y + 1, 'left', clamp01((p - 0.14) / 0.1));
    label('DEPOT', a.x + 14, a.y + 16, 'left', clamp01((p - 0.18) / 0.1) * 0.5);

    const arrived = clamp01((drawn - 0.96) / 0.04);
    pin(b, arrived > 0.5 ? `rgb(${ROUTE})` : '#FDFDFD', INK);
    label('MANCHESTER', b.x - 14, b.y - 1, 'right', clamp01((p - 0.5) / 0.12));
    label('DROP', b.x - 14, b.y + 15, 'right', clamp01((p - 0.54) / 0.12) * 0.5);

    /* running distance, counting with the line */
    const miles = Math.round(MILES * drawn);
    ctx.save();
    ctx.globalAlpha = clamp01((p - 0.3) / 0.1);
    ctx.font = '700 64px "BT Steinhart", Arial, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = INK;
    ctx.fillText(String(miles), 64, h - 92);
    ctx.restore();
    label('MILES, DEPOT TO DROP', 64, h - 62, 'left', clamp01((p - 0.3) / 0.1) * 0.55);

    /* vignette, so the frame has a centre */
    const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.32, w / 2, h / 2, Math.max(w, h) * 0.78);
    vg.addColorStop(0, 'rgba(16,17,18,0)');
    vg.addColorStop(1, 'rgba(16,17,18,0.12)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);

    /* Act 7 hands over on flat daylight tarmac; dissolving the map up out of
       that colour keeps the altitude change from reading as a cut. */
    const enter = 1 - clamp01(p / 0.13);
    if (enter > 0) {
      ctx.globalAlpha = smooth(enter);
      ctx.fillStyle = '#9DA1A4';
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
  }

  function stroke(pts) {
    if (pts.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }

  function pin(s, fill, ring) {
    ctx.beginPath(); ctx.arc(s.x, s.y, 7, 0, 6.2832);
    ctx.fillStyle = ring; ctx.fill();
    ctx.beginPath(); ctx.arc(s.x, s.y, 4, 0, 6.2832);
    ctx.fillStyle = fill; ctx.fill();
  }

  const ro = new ResizeObserver(() => { resize(); draw(); });
  ro.observe(canvas);
  resize();

  return {
    setProgress(p) { progress = clamp01(p); },
    render() { draw(); },
    resize() { resize(); },
    destroy() { ro.disconnect(); },
  };
}
