/**
 * VEFIVE — ACT 9, THE DELIVERY
 *
 * The map zooms hard into the drop, dissolves, and we are on the kerb with the
 * vehicle. This is the bottom of the whole journey: everything since the globe
 * has been getting closer to this one doorstep, and Act 10 turns straight round
 * and pulls back out of it.
 *
 * WHY THE STREET RUNS ALONG Z
 * fleet.emitTruck builds a vehicle with its nose at -Z, and gfx3d's box emitter
 * is axis-aligned — there is no rotation in the pipeline. Laying the street
 * along Z instead of X means the parked vehicle needs no rotation at all, and
 * the camera looking down the road gets a three-quarter of it for free. The
 * alternative was adding arbitrary rotation to every box in the engine to
 * support one shot.
 *
 * THE MAP AND THE STREET ARE CROSS-DISSOLVED THROUGH AN OFFSCREEN BUFFER
 * The obvious approach — set globalAlpha and draw the 3D pass over the map —
 * blends every face separately, so wherever two faces overlap the blend
 * compounds and the scene shows its own hidden geometry through itself. The 3D
 * frame is composited opaque into a buffer first, then that single image is
 * blended once.
 */

import {
  DEG, clamp01, lerp, sampleTrack, smooth,
  makeView, focalFor, quad, box, paint, shade, SHADE,
} from './gfx3d.js?v=2';
import { emitTruck, TRUCK } from './fleet.js?v=1';
import { LAND_MASK_W, LAND_MASK_H, LAND_MASK_SRC } from './data/land-mask.js';
import { UK_MASK_W, UK_MASK_H, UK_BOUNDS, UK_MASK_SRC } from './data/uk-mask.js?v=1';

const DEFAULTS = { fovY: 52 * DEG, near: 0.4, maxDpr: 1.25, dotStep: 5 };

const DROP = { lon: -2.2426, lat: 53.4808 };

/* The map keeps zooming from where Act 8 left it, straight into the pin. */
const VIEW = [
  { at: 0.00, lat: 52.88,   lon: -1.58,   scale:  258 },
  { at: 0.30, lat: 53.30,   lon: -2.05,   scale: 1400 },
  { at: 0.52, lat: DROP.lat, lon: DROP.lon, scale: 26000 },
];

/* Street scene. The vehicle is parked at the kerb; the camera comes down out of
   the sky and settles into a low three-quarter on it. */
const TRUCK_X = 3.4, TRUCK_Z = 0;

const CAM = [
  { at: 0.44, x: 22, y: 120, z: -46 },
  { at: 0.68, x: 19, y:  38, z: -34 },
  { at: 0.86, x: 16, y:  11, z: -24 },
  { at: 1.00, x: 13, y:   2.6, z: -16 },
];

const SKY   = '#D6DADE';
const SEA   = '#E9ECEE';
const LAND  = '183,191,197';
const COAST = '138,148,156';
const ROUTE = '255,90,31';

export function initDelivery(canvas, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const ctx = canvas.getContext('2d', { alpha: false });

  /* the buffer the street is composited into before it is blended over the map */
  const buf = document.createElement('canvas');
  const bctx = buf.getContext('2d', { alpha: false });

  let dpr = 1, w = 0, h = 0, focal = 1, progress = 0;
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
    buf.width = canvas.width; buf.height = canvas.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    focal = focalFor(h, cfg.fovY);
  }

  /* ── the map half ─────────────────────────────────────────────────────── */

  function drawMap(p) {
    const v = sampleTrack(VIEW, Math.min(p, 0.52));
    const kx = v.scale * Math.cos(v.lat * Math.PI / 180);
    const fwd = (lon, lat) => ({ x: w / 2 + (lon - v.lon) * kx, y: h / 2 - (lat - v.lat) * v.scale });
    const inv = (x, y) => ({ lon: v.lon + (x - w / 2) / kx, lat: v.lat - (y - h / 2) / v.scale });

    ctx.fillStyle = SEA;
    ctx.fillRect(0, 0, w, h);

    if (world || uk) {
      const s = cfg.dotStep, edges = [];
      ctx.fillStyle = `rgb(${LAND})`;
      for (let y = 0; y < h + s; y += s) {
        for (let x = 0; x < w + s; x += s) {
          const g = inv(x, y);
          if (!isLand(g.lon, g.lat)) continue;
          const r = inv(x + s, y), d = inv(x, y + s);
          if (!isLand(r.lon, r.lat) || !isLand(d.lon, d.lat)) { edges.push(x, y); continue; }
          ctx.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
        }
      }
      ctx.fillStyle = `rgb(${COAST})`;
      for (let i = 0; i < edges.length; i += 2) ctx.fillRect(edges[i] - 1.8, edges[i + 1] - 1.8, 3.6, 3.6);
    }

    /* the pin we are diving at, growing as we close on it */
    const s = fwd(DROP.lon, DROP.lat);
    const grow = 1 + clamp01((p - 0.2) / 0.3) * 5;
    const pulse = (Math.sin(p * 60) + 1) * 0.5;
    ctx.beginPath(); ctx.arc(s.x, s.y, (9 + pulse * 7) * grow, 0, 6.2832);
    ctx.fillStyle = `rgba(${ROUTE},${0.18 * (1 - pulse)})`; ctx.fill();
    ctx.beginPath(); ctx.arc(s.x, s.y, 6 * grow, 0, 6.2832);
    ctx.fillStyle = `rgb(${ROUTE})`; ctx.fill();
    ctx.beginPath(); ctx.arc(s.x, s.y, 2.4 * grow, 0, 6.2832);
    ctx.fillStyle = '#FDFDFD'; ctx.fill();
  }

  /* ── the street half ──────────────────────────────────────────────────── */

  function street(g, p) {
    const cam = sampleTrack(CAM, Math.max(p, 0.44));
    const tgt = { x: TRUCK_X, z: TRUCK_Z };
    const flat = Math.max(3, Math.hypot(tgt.x - cam.x, tgt.z - cam.z));
    cam.pitch = Math.atan2(cam.y - 2.0, flat) * 0.94;
    const v = makeView(cam, tgt, w, h, focal, cfg.near);

    g.fillStyle = SKY;
    g.fillRect(0, 0, w, h);
    const horizonY = h / 2 - Math.tan(cam.pitch) * focal;
    if (horizonY < h) {
      g.fillStyle = '#8E9295';
      g.fillRect(0, Math.max(0, horizonY), w, h - Math.max(0, horizonY));
    }

    const faces = [];
    const Z0 = -260, Z1 = 260;

    /* carriageway, kerb, pavement */
    quad(faces, v, [[-7, 0, Z0], [7, 0, Z0], [7, 0, Z1], [-7, 0, Z1]], '#7E8285');
    for (let i = 0; i < 60; i++) {
      const z = Z0 + i * 9;
      quad(faces, v, [[-0.18, 0.02, z], [0.18, 0.02, z], [0.18, 0.02, z + 4], [-0.18, 0.02, z + 4]], 'rgba(236,236,230,0.5)');
    }
    box(faces, v, { x: 7.4, z: 0, w: 0.8, d: Z1 - Z0, h: 0.16 }, 190);
    quad(faces, v, [[7.8, 0.16, Z0], [13, 0.16, Z0], [13, 0.16, Z1], [7.8, 0.16, Z1]], '#A9ADB0');
    box(faces, v, { x: -7.4, z: 0, w: 0.8, d: Z1 - Z0, h: 0.16 }, 190);
    quad(faces, v, [[-13, 0.16, Z0], [-7.8, 0.16, Z0], [-7.8, 0.16, Z1], [-13, 0.16, Z1]], '#A9ADB0');

    /* a terrace either side, so the street is a place and not a strip */
    for (let i = 0; i < 22; i++) {
      const z = Z0 + 40 + i * 22;
      box(faces, v, { x: 21, z, w: 15, d: 17, h: 9 + (i % 3) * 3.5 }, 202 - (i % 4) * 8);
      box(faces, v, { x: -21, z: z + 11, w: 15, d: 17, h: 8 + (i % 4) * 3 }, 198 - (i % 3) * 9);
    }

    /* street furniture along the near kerb, for scale and parallax */
    for (let i = 0; i < 14; i++) {
      const z = Z0 + 60 + i * 34;
      box(faces, v, { x: 9.2, z, w: 0.22, d: 0.22, h: 5.2 }, 150);
      box(faces, v, { x: 9.2, z, w: 1.5, d: 0.3, h: 0.22, y: 5.0 }, 150);
    }

    /* THE DELIVERY. A pallet down on the pavement beside an open curtain — the
       one moment the whole journey has been travelling toward, so it needs to
       be legible rather than implied. */
    emitTruck(faces, v, TRUCK_X, TRUCK_Z);
    /* curtain drawn back on the kerb side */
    quad(faces, v, [
      [TRUCK_X + TRUCK.bodyW / 2 + 0.03, TRUCK.bodyY + 0.15, TRUCK_Z - 1.4],
      [TRUCK_X + TRUCK.bodyW / 2 + 0.03, TRUCK.bodyY + 0.15, TRUCK_Z + 3.2],
      [TRUCK_X + TRUCK.bodyW / 2 + 0.03, TRUCK.bodyY + TRUCK.bodyH - 0.15, TRUCK_Z + 3.2],
      [TRUCK_X + TRUCK.bodyW / 2 + 0.03, TRUCK.bodyY + TRUCK.bodyH - 0.15, TRUCK_Z - 1.4],
    ], '#43484D');
    /* the pallet and its load, on the pavement */
    box(faces, v, { x: 9.0, z: 1.2, w: 1.2, d: 1.0, h: 0.14, y: 0.16 }, 168);
    box(faces, v, { x: 9.0, z: 1.2, w: 1.1, d: 0.9, h: 1.1, y: 0.30 }, 226);
    box(faces, v, { x: 9.0, z: 1.2, w: 1.12, d: 0.92, h: 0.06, y: 0.95 }, 255);

    paint(g, faces);
  }

  function draw() {
    if (w <= 0 || h <= 0) return;
    const p = progress;

    /* Map underneath for the first half, street over it for the second, with a
       dissolve where they meet. */
    const blend = smooth(clamp01((p - 0.42) / 0.16));

    if (blend < 1) drawMap(p);

    if (blend > 0) {
      street(bctx, p);
      ctx.save();
      ctx.globalAlpha = blend;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(buf, 0, 0);
      ctx.restore();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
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
