/**
 * VEFIVE — ACT 10, THE PULL-BACK REVEAL
 *
 * The camera retreats from the doorstep it spent nine acts reaching, and as it
 * climbs, every other run the fleet makes lights up behind it — region by
 * region — until the whole country is covered.
 *
 * THIS ACT IS THE ARGUMENT
 * Everything before it says "your delivery matters". This says "and there are
 * hundreds of them". The reveal only lands because the visitor has just spent
 * the entire journey following ONE consignment to ONE kerb: the fan of routes
 * means nothing without that, which is why it is the last act and not the first.
 *
 * IT GOES DARK ON PURPOSE
 * Act 1 opens on a globe in space. Closing on a dark coverage map puts the two
 * ends of the journey in the same key — the same geography, the same accent,
 * the same near-black — so the whole thing reads as one loop rather than a
 * sequence that ran out. The daylight the middle acts live in is the middle.
 *
 * ROUTES LIGHT IN WAVES, NEAREST FIRST
 * Lighting all thirty at once is a firework: it reads as decoration and the eye
 * has nowhere to go. In waves outward from the depot it reads as reach, and
 * each wave lands its own beat — which is what "a beat every screen" means in
 * the plan.
 */

import { clamp01, lerp, sampleTrack, smooth } from './gfx3d.js?v=2';
import { LAND_MASK_W, LAND_MASK_H, LAND_MASK_SRC } from './data/land-mask.js';
import { UK_MASK_W, UK_MASK_H, UK_BOUNDS, UK_MASK_SRC } from './data/uk-mask.js?v=1';

const DEFAULTS = { maxDpr: 1.25, dotStep: 5 };

export const DEPOT = { lon: -0.9027, lat: 52.2405 };

/* Real destinations, grouped into the waves they light in. Wave order is by
   distance from the depot, so the fan grows outward. */
const DESTS = [
  /* wave 0 — the Midlands, the runs that go out every day */
  { w: 0, lon: -1.8904, lat: 52.4862 },   // Birmingham
  { w: 0, lon: -1.1398, lat: 52.6369 },   // Leicester
  { w: 0, lon: -1.4659, lat: 52.9228 },   // Derby
  { w: 0, lon: -1.1581, lat: 52.9548 },   // Nottingham
  { w: 0, lon: -1.5197, lat: 52.4068 },   // Coventry
  { w: 0, lon: -0.2405, lat: 52.5695 },   // Peterborough

  /* wave 1 — the South East and London */
  { w: 1, lon: -0.1276, lat: 51.5072 },   // London
  { w: 1, lon: -1.2577, lat: 51.7520 },   // Oxford
  { w: 1, lon:  0.1218, lat: 52.2053 },   // Cambridge
  { w: 1, lon: -0.9781, lat: 51.4543 },   // Reading
  { w: 1, lon:  1.1495, lat: 52.0567 },   // Ipswich
  { w: 1, lon:  1.2974, lat: 52.6309 },   // Norwich

  /* wave 2 — the North West and Yorkshire */
  { w: 2, lon: -2.2426, lat: 53.4808 },   // Manchester
  { w: 2, lon: -2.9916, lat: 53.4084 },   // Liverpool
  { w: 2, lon: -1.5491, lat: 53.8008 },   // Leeds
  { w: 2, lon: -1.4701, lat: 53.3811 },   // Sheffield
  { w: 2, lon: -2.1830, lat: 53.0000 },   // Stoke
  { w: 2, lon: -0.3367, lat: 53.7457 },   // Hull
  { w: 2, lon: -0.5405, lat: 53.2307 },   // Lincoln
  { w: 2, lon: -2.7000, lat: 53.7590 },   // Preston

  /* wave 3 — the South West and Wales */
  { w: 3, lon: -2.5879, lat: 51.4545 },   // Bristol
  { w: 3, lon: -3.1791, lat: 51.4816 },   // Cardiff
  { w: 3, lon: -3.9436, lat: 51.6214 },   // Swansea
  { w: 3, lon: -1.4044, lat: 50.9097 },   // Southampton
  { w: 3, lon: -1.0873, lat: 50.8198 },   // Portsmouth
  { w: 3, lon: -0.1372, lat: 50.8225 },   // Brighton
  { w: 3, lon: -3.5339, lat: 50.7184 },   // Exeter
  { w: 3, lon: -4.1427, lat: 50.3755 },   // Plymouth

  /* wave 4 — the North East and Scotland */
  { w: 4, lon: -1.6178, lat: 54.9783 },   // Newcastle
  { w: 4, lon: -1.2340, lat: 54.5742 },   // Middlesbrough
  { w: 4, lon: -2.9330, lat: 54.8925 },   // Carlisle
  { w: 4, lon: -3.1883, lat: 55.9533 },   // Edinburgh
  { w: 4, lon: -4.2518, lat: 55.8642 },   // Glasgow
  { w: 4, lon: -2.0943, lat: 57.1497 },   // Aberdeen
  { w: 4, lon: -4.2247, lat: 57.4778 },   // Inverness
];

const WAVES = 5;

/* Pull back from the kerb at Manchester to the whole of Britain. */
const VIEW = [
  { at: 0.00, lat: 53.4808, lon: -2.2426, scale: 26000 },
  { at: 0.16, lat: 53.4600, lon: -2.2000, scale:  1600 },
  { at: 0.34, lat: 53.1000, lon: -1.9000, scale:   300 },
  { at: 0.60, lat: 53.6000, lon: -2.4000, scale:   140 },
  /* Stops where Britain FILLS the height rather than floating in ocean. At 74
     px/deg the frame held 11 degrees of latitude and 34 of longitude — the
     country became a small shape adrift in empty sea with the fan barely
     legible on it. The viewport is 1.76:1 and Britain is tall, so wide margins
     are unavoidable; the height is what has to be filled. */
  { at: 1.00, lat: 54.3000, lon: -2.6000, scale:    92 },
];

const ROUTE = '255,90,31';

export function initCoverage(canvas, opts = {}) {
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

  const isLand = (lon, lat) => {
    if (uk && lon >= UK_BOUNDS.w && lon <= UK_BOUNDS.e && lat >= UK_BOUNDS.s && lat <= UK_BOUNDS.n) {
      const mx = ((lon - UK_BOUNDS.w) / (UK_BOUNDS.e - UK_BOUNDS.w) * UK_MASK_W) | 0;
      const my = ((UK_BOUNDS.n - lat) / (UK_BOUNDS.n - UK_BOUNDS.s) * UK_MASK_H) | 0;
      if (mx >= 0 && my >= 0 && mx < UK_MASK_W && my < UK_MASK_H) return uk[(my * UK_MASK_W + mx) * 4] > 127;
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

  const mix = (a, b, t) => a.map((v, i) => Math.round(lerp(v, b[i], t)));

  function draw() {
    if (w <= 0 || h <= 0) return;
    const p = progress;
    const v = sampleTrack(VIEW, p);
    const kx = v.scale * Math.cos(v.lat * Math.PI / 180);
    const fwd = (lon, lat) => ({ x: w / 2 + (lon - v.lon) * kx, y: h / 2 - (lat - v.lat) * v.scale });
    const inv = (x, y) => ({ lon: v.lon + (x - w / 2) / kx, lat: v.lat - (y - h / 2) / v.scale });

    /* Daylight into night as we climb away. The middle of the journey lives in
       overcast grey; the two ends live in the dark. */
    const night = smooth(clamp01((p - 0.10) / 0.42));
    const bg   = mix([214, 218, 222], [14, 16, 19], night);
    const land = mix([183, 191, 197], [52, 60, 68], night);
    const coast= mix([138, 148, 156], [86, 98, 110], night);

    ctx.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
    ctx.fillRect(0, 0, w, h);

    if (world || uk) {
      const s = cfg.dotStep, edges = [];
      ctx.fillStyle = `rgb(${land[0]},${land[1]},${land[2]})`;
      for (let y = 0; y < h + s; y += s) {
        for (let x = 0; x < w + s; x += s) {
          const g = inv(x, y);
          if (!isLand(g.lon, g.lat)) continue;
          const r = inv(x + s, y), d = inv(x, y + s);
          if (!isLand(r.lon, r.lat) || !isLand(d.lon, d.lat)) { edges.push(x, y); continue; }
          ctx.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
        }
      }
      ctx.fillStyle = `rgb(${coast[0]},${coast[1]},${coast[2]})`;
      for (let i = 0; i < edges.length; i += 2) ctx.fillRect(edges[i] - 1.8, edges[i + 1] - 1.8, 3.6, 3.6);
    }

    /* ── the fan ─────────────────────────────────────────────────────────
       Waves open between 0.24 and 0.92, each taking a share of that span, so
       the last one lands with enough act left to hold the finished picture. */
    const a = fwd(DEPOT.lon, DEPOT.lat);
    ctx.lineCap = 'round';

    for (const d of DESTS) {
      const start = 0.24 + (d.w / WAVES) * 0.56;
      const t = clamp01((p - start) / 0.15);
      if (t <= 0) continue;

      const b = fwd(d.lon, d.lat);
      const mxp = (a.x + b.x) / 2, myp = (a.y + b.y) / 2;
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      /* bow each arc away from the depot so overlapping runs separate instead
         of stacking into one thick smear down the middle of the country */
      const cx = mxp - (dy / len) * len * 0.14;
      const cy = myp + (dx / len) * len * 0.14;

      const N = 34, pts = [];
      for (let i = 0; i <= N * t; i++) {
        const q = i / N, iq = 1 - q;
        pts.push({
          x: iq * iq * a.x + 2 * iq * q * cx + q * q * b.x,
          y: iq * iq * a.y + 2 * iq * q * cy + q * q * b.y,
        });
      }
      if (pts.length < 2) continue;

      ctx.strokeStyle = `rgba(${ROUTE},${(0.16 * t).toFixed(3)})`;
      ctx.lineWidth = 5;
      stroke(pts);
      ctx.strokeStyle = `rgba(${ROUTE},${(0.92 * t).toFixed(3)})`;
      ctx.lineWidth = 1.5;
      stroke(pts);

      if (t >= 1) {
        ctx.beginPath(); ctx.arc(b.x, b.y, 2.6, 0, 6.2832);
        ctx.fillStyle = `rgb(${ROUTE})`; ctx.fill();
      } else {
        const head = pts[pts.length - 1];
        ctx.beginPath(); ctx.arc(head.x, head.y, 3.4, 0, 6.2832);
        ctx.fillStyle = `rgb(${ROUTE})`; ctx.fill();
      }
    }

    /* the depot, which everything radiates from */
    const pulse = (Math.sin(p * 34) + 1) * 0.5;
    ctx.beginPath(); ctx.arc(a.x, a.y, 9 + pulse * 8, 0, 6.2832);
    ctx.fillStyle = `rgba(${ROUTE},${0.20 * (1 - pulse)})`; ctx.fill();
    ctx.beginPath(); ctx.arc(a.x, a.y, 5.5, 0, 6.2832);
    ctx.fillStyle = `rgb(${ROUTE})`; ctx.fill();
    ctx.beginPath(); ctx.arc(a.x, a.y, 2.2, 0, 6.2832);
    ctx.fillStyle = '#FDFDFD'; ctx.fill();

    /* vignette, heavier as it darkens, so the fan sits in a pool of light */
    const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.28, w / 2, h / 2, Math.max(w, h) * 0.8);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, `rgba(0,0,0,${(0.10 + night * 0.34).toFixed(3)})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);

    /* Act 9 hands over on daylight street grey. */
    const enter = 1 - clamp01(p / 0.08);
    if (enter > 0) {
      ctx.globalAlpha = smooth(enter);
      ctx.fillStyle = '#8E9295';
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
  }

  function stroke(pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }

  const ro = new ResizeObserver(() => { resize(); draw(); });
  ro.observe(canvas);
  resize();

  return {
    setProgress(p) { progress = clamp01(p); },
    render() { draw(); },
    resize() { resize(); },
    get destinations() { return DESTS.length; },
    destroy() { ro.disconnect(); },
  };
}
