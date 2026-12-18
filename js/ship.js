/**
 * VEFIVE — ACT 4, CONTAINER SHIP
 *
 * A loaded container vessel on open water. Camera descends from the airplane
 * act's altitude (matching seamlessly — same ocean, same water colours), orbits
 * the ship above the deck line, and exits with a fade to the estate.
 *
 * Hull is shaped with tapered bow and stern quads, not a box. Containers are
 * individually coloured TEUs stacked realistically. Ocean has wave texture,
 * wake geometry, and atmospheric haze for depth.
 */

import {
  DEG, clamp01, lerp, smooth, sampleTrack, makeView, focalFor, quad, box, paint, shade, SHADE, hash,
} from './gfx3d.js?v=65';

const DEFAULTS = { fovY: 48 * DEG, near: 1.0, maxDpr: 1.25 };
const ORANGE   = '#C2551F';
const CLOUD_COL = '#D6DADE';

/* ─── SHIP ────────────────────────────────────────────────────────────────── */
const HULL_L = 160, HULL_W = 26, HULL_H = 14;
const DECK_Y = -4 + HULL_H;  /* waterline at y=0 */

/* Container: standard TEU */
const CTR = { w: 2.44, d: 6.1, h: 2.59 };

const CTR_COLS = [
  '#B83230', '#2856A4', '#2E7D32', '#D4A017',
  '#1565C0', '#C62828', '#EF6C00', '#37474F',
  '#00695C', '#6A1B9A', '#1B5E20', '#E65100',
  '#AD1457', '#4E342E', '#283593',
];

/* ─── WATER COLOURS ───────────────────────────────────────────────────────── */
const W = { deep: [28,62,92], mid: [38,85,125], lite: [55,110,155] };
const SKY_TOP = [155, 182, 214];
const SKY_BOT = [200, 214, 228];
const HAZE    = [188, 202, 218];

/* ─── CAMERA ──────────────────────────────────────────────────────────────── */
const CAM = [
  { at: 0.00, x:   0, y: 200, z: 350  },   /* very high and far — ship is tiny dot below */
  { at: 0.10, x: -80, y: 140, z: 250  },   /* descending, ship growing */
  { at: 0.22, x:-180, y:  60, z: 100  },   /* port quarter, full vessel visible */
  { at: 0.36, x:-160, y:  35, z:  50  },   /* port beam, containers legible */
  { at: 0.48, x:-100, y:  25, z: -80  },   /* sweeping fwd around bow */
  { at: 0.60, x:  25, y:  22, z:-130  },   /* bow-on view */
  { at: 0.72, x: 120, y:  26, z: -30  },   /* starboard beam */
  { at: 0.84, x: 110, y:  35, z:  60  },   /* pulling aft and up */
  { at: 1.00, x:  70, y:  45, z: 100  },   /* wide and high for exit */
];

const TGT = [
  { at: 0.00, x: 0, y:  0, z:   0 },   /* looking at ship from way above */
  { at: 0.15, x: 0, y:  8, z:   0 },
  { at: 0.30, x: 0, y: 10, z:  10 },
  { at: 0.50, x: 0, y:  8, z: -25 },
  { at: 0.75, x: 0, y: 10, z:   0 },
  { at: 1.00, x: 0, y:  8, z:   0 },
];

export function initShip(canvas, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const ctx = canvas.getContext('2d', { alpha: false });

  let dpr = 1, w = 0, h = 0, focal = 1, progress = 0;

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, cfg.maxDpr);
    const r = canvas.getBoundingClientRect();
    w = r.width; h = r.height;
    canvas.width  = Math.ceil(w * dpr);
    canvas.height = Math.ceil(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    focal = focalFor(h, cfg.fovY);
  }

  /* ─── BACKGROUND ──────────────────────────────────────────────────────── */
  function drawBackground() {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, `rgb(${SKY_TOP[0]},${SKY_TOP[1]},${SKY_TOP[2]})`);
    grad.addColorStop(0.42, `rgb(${SKY_BOT[0]},${SKY_BOT[1]},${SKY_BOT[2]})`);
    grad.addColorStop(0.48, `rgb(${W.lite[0]},${W.lite[1]},${W.lite[2]})`);
    grad.addColorStop(0.7, `rgb(${W.mid[0]},${W.mid[1]},${W.mid[2]})`);
    grad.addColorStop(1, `rgb(${W.deep[0]},${W.deep[1]},${W.deep[2]})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  /* ─── OCEAN ───────────────────────────────────────────────────────────── */
  function emitOcean(faces, v) {
    const size = 60;
    for (let gx = -7; gx < 7; gx++) {
      for (let gz = -7; gz < 7; gz++) {
        const wx = gx * size, wz = gz * size;
        const h1 = hash(gx + 300, gz + 300, 13);
        const c = h1 > 0.55 ? W.lite : h1 > 0.25 ? W.mid : W.deep;
        const v_ = Math.round((h1 - 0.5) * 14);
        quad(faces, v, [
          [wx, 0, wz], [wx+size, 0, wz], [wx+size, 0, wz+size], [wx, 0, wz+size],
        ], `rgb(${c[0]+v_},${c[1]+v_},${c[2]+v_})`);
      }
    }
    /* Wave crests — thin lighter strips */
    for (let i = 0; i < 25; i++) {
      const h1 = hash(i, 44, 7), h2 = hash(i, 55, 11), h3 = hash(i, 66, 3);
      const sx = (h1 - 0.5) * 700, sz = (h2 - 0.5) * 700;
      const len = 12 + h3 * 35;
      quad(faces, v, [
        [sx, 0.08, sz], [sx+len, 0.08, sz], [sx+len, 0.08, sz+1.0], [sx, 0.08, sz+1.0],
      ], 'rgba(180,215,235,0.18)');
    }
  }

  /* ─── HULL ────────────────────────────────────────────────────────────── */
  function emitHull(faces, v) {
    const hullY = -4;
    const halfL = HULL_L / 2, halfW = HULL_W / 2;

    /* Main hull block — above the waterline portion */
    /* Port side */
    quad(faces, v, [
      [-halfW, hullY, -halfL], [-halfW, hullY, halfL],
      [-halfW, DECK_Y, halfL], [-halfW, DECK_Y, -halfL],
    ], '#2A2D30');
    /* Starboard */
    quad(faces, v, [
      [halfW, hullY, -halfL], [halfW, hullY, halfL],
      [halfW, DECK_Y, halfL], [halfW, DECK_Y, -halfL],
    ], '#2A2D30');

    /* Below waterline — red antifouling */
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [sx*halfW, hullY - 3, -halfL + 10], [sx*halfW, hullY - 3, halfL - 5],
        [sx*halfW, hullY,     halfL - 5],   [sx*halfW, hullY,     -halfL + 10],
      ], '#6B1E1E');
    }

    /* Waterline stripe */
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [sx*(halfW+0.1), -0.6, -halfL], [sx*(halfW+0.1), -0.6, halfL],
        [sx*(halfW+0.1), 0.3,  halfL],  [sx*(halfW+0.1), 0.3,  -halfL],
      ], '#1A1A1A');
    }

    /* Bow taper — triangular wedge narrowing to the front */
    const bowZ = -halfL;
    const bowTipZ = bowZ - 18;
    const bowW = halfW * 0.25;
    /* Port bow */
    quad(faces, v, [
      [-halfW, hullY, bowZ], [-bowW, hullY, bowTipZ],
      [-bowW, DECK_Y, bowTipZ], [-halfW, DECK_Y, bowZ],
    ], '#323538');
    /* Starboard bow */
    quad(faces, v, [
      [halfW, hullY, bowZ], [bowW, hullY, bowTipZ],
      [bowW, DECK_Y, bowTipZ], [halfW, DECK_Y, bowZ],
    ], '#323538');
    /* Bow front face */
    quad(faces, v, [
      [-bowW, hullY, bowTipZ], [bowW, hullY, bowTipZ],
      [bowW, DECK_Y + 1, bowTipZ], [-bowW, DECK_Y + 1, bowTipZ],
    ], '#3A3D40');
    /* Bow deck */
    quad(faces, v, [
      [-halfW, DECK_Y, bowZ], [halfW, DECK_Y, bowZ],
      [bowW, DECK_Y, bowTipZ], [-bowW, DECK_Y, bowTipZ],
    ], '#4A4E52');

    /* Stern — slightly rounded */
    const sternZ = halfL;
    const sternTipZ = sternZ + 6;
    quad(faces, v, [
      [-halfW, hullY, sternZ], [-halfW*0.9, hullY, sternTipZ],
      [-halfW*0.9, DECK_Y, sternTipZ], [-halfW, DECK_Y, sternZ],
    ], '#282B2E');
    quad(faces, v, [
      [halfW, hullY, sternZ], [halfW*0.9, hullY, sternTipZ],
      [halfW*0.9, DECK_Y, sternTipZ], [halfW, DECK_Y, sternZ],
    ], '#282B2E');
    quad(faces, v, [
      [-halfW*0.9, hullY, sternTipZ], [halfW*0.9, hullY, sternTipZ],
      [halfW*0.9, DECK_Y, sternTipZ], [-halfW*0.9, DECK_Y, sternTipZ],
    ], '#252830');

    /* Main deck */
    quad(faces, v, [
      [-halfW+1, DECK_Y+0.05, -halfL], [halfW-1, DECK_Y+0.05, -halfL],
      [halfW-1, DECK_Y+0.05, halfL],   [-halfW+1, DECK_Y+0.05, halfL],
    ], '#505458');

    /* Deck markings — container bay guides */
    for (let i = 0; i < 18; i++) {
      const mz = -halfL + 10 + i * 7.2;
      quad(faces, v, [
        [-halfW+3, DECK_Y+0.08, mz], [halfW-3, DECK_Y+0.08, mz],
        [halfW-3, DECK_Y+0.08, mz+0.15], [-halfW+3, DECK_Y+0.08, mz+0.15],
      ], 'rgba(255,255,255,0.08)');
    }

    /* Bulwark — raised edge around the deck */
    const bH = 1.5;
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [sx*(halfW-0.5), DECK_Y, -halfL], [sx*(halfW-0.5), DECK_Y, halfL],
        [sx*(halfW-0.5), DECK_Y+bH, halfL], [sx*(halfW-0.5), DECK_Y+bH, -halfL],
      ], '#3A3E42');
    }
  }

  /* ─── BRIDGE ──────────────────────────────────────────────────────────── */
  function emitBridge(faces, v) {
    const bz = 62;  /* aft of centre */

    /* Main structure — 4 tiers */
    const tiers = [
      { w: 18, d: 14, h: 5, base: 210 },
      { w: 16, d: 12, h: 4, base: 215 },
      { w: 14, d: 10, h: 3.5, base: 220 },
      { w: 10, d: 8,  h: 3, base: 225 },
    ];
    let ty = DECK_Y;
    for (const t of tiers) {
      box(faces, v, { x: 0, z: bz, w: t.w, d: t.d, h: t.h, y: ty }, t.base);
      ty += t.h;
    }

    /* Bridge windows — wide dark band on the top tier */
    const winY = ty - 3;
    const winZ = bz - 4.1;
    quad(faces, v, [
      [-4.5, winY + 0.5, winZ], [4.5, winY + 0.5, winZ],
      [4.5, winY + 2.2, winZ], [-4.5, winY + 2.2, winZ],
    ], '#0E1820');
    /* Side windows */
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [sx * 5.1, winY + 0.5, bz - 3], [sx * 5.1, winY + 0.5, bz + 3],
        [sx * 5.1, winY + 2.0, bz + 3], [sx * 5.1, winY + 2.0, bz - 3],
      ], '#0E1820');
    }

    /* Funnel */
    const fY = ty;
    box(faces, v, { x: 0, z: bz + 3, w: 5, d: 4, h: 7, y: fY }, 195);
    /* Funnel cap */
    box(faces, v, { x: 0, z: bz + 3, w: 5.3, d: 4.3, h: 1.8, y: fY + 5.5 }, 45);
    /* VEFIVE orange band */
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [sx*2.6, fY+1, bz+1], [sx*2.6, fY+1, bz+5],
        [sx*2.6, fY+4, bz+5], [sx*2.6, fY+4, bz+1],
      ], ORANGE);
    }

    /* Mast / antenna */
    box(faces, v, { x: 0, z: bz - 1, w: 0.3, d: 0.3, h: 6, y: ty }, 160);

    /* Radar platform */
    box(faces, v, { x: 0, z: bz - 1, w: 4, d: 0.4, h: 0.2, y: ty + 4 }, 180);
  }

  /* ─── CONTAINERS ──────────────────────────────────────────────────────── */
  function emitContainers(faces, v) {
    const cols = 8;
    const gap = 0.25;
    const totalW = cols * CTR.w + (cols - 1) * gap;
    const startX = -totalW / 2;

    /* Bay positions along the ship — fore hold and aft hold */
    const bays = [];
    /* Forward of bridge */
    for (let i = 0; i < 14; i++) bays.push(-68 + i * (CTR.d + 0.35));
    /* Aft of bridge */
    for (let i = 0; i < 4; i++) bays.push(72 + i * (CTR.d + 0.35));

    for (let bi = 0; bi < bays.length; bi++) {
      const bayZ = bays[bi];
      const maxTiers = 3 + Math.round(hash(bi, 0, 19) * 2.5);

      for (let col = 0; col < cols; col++) {
        const cx = startX + col * (CTR.w + gap) + CTR.w / 2;
        const h1 = hash(col, bi, 31);
        const colTiers = Math.max(0, maxTiers - (h1 > 0.78 ? 2 : h1 > 0.55 ? 1 : 0));
        if (colTiers <= 0) continue;

        for (let tier = 0; tier < colTiers; tier++) {
          const cy = DECK_Y + 0.2 + tier * (CTR.h + 0.06);
          const colIdx = Math.floor(hash(col, bi, tier + 41) * CTR_COLS.length);
          const c = CTR_COLS[colIdx];

          const x0 = cx - CTR.w / 2, x1 = cx + CTR.w / 2;
          const z0 = bayZ, z1 = bayZ + CTR.d;
          const y0 = cy, y1 = cy + CTR.h;

          /* Only emit camera-facing sides */
          quad(faces, v, [[x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1]], c);
          if (v.cam.z < z0) quad(faces, v, [[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0]], c);
          else if (v.cam.z > z1) quad(faces, v, [[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]], c);
          if (v.cam.x < x0) quad(faces, v, [[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0]], c);
          else if (v.cam.x > x1) quad(faces, v, [[x1,y0,z0],[x1,y0,z1],[x1,y1,z1],[x1,y1,z0]], c);
        }
      }
    }
  }

  /* ─── CRANES / DECK GEAR ──────────────────────────────────────────────── */
  function emitDeckGear(faces, v) {
    /* Gantry crane bases on the hatch coamings */
    const positions = [-55, -30, -5, 20];
    for (const gz of positions) {
      for (const sx of [-1, 1]) {
        box(faces, v, { x: sx * 10, z: gz, w: 0.8, d: 1.2, h: 4, y: DECK_Y }, 170);
      }
      /* Cross beam */
      box(faces, v, { x: 0, z: gz, w: 20, d: 0.6, h: 0.5, y: DECK_Y + 4 }, 165);
    }
  }

  /* ─── WAKE ────────────────────────────────────────────────────────────── */
  function emitWake(faces, v) {
    const sternZ = HULL_L / 2 + 8;

    /* Central wake — turbulent water behind the ship */
    for (let i = 0; i < 24; i++) {
      const dist = 6 + i * 10;
      const spread = 2 + dist * 0.06;
      const alpha = Math.max(0.03, 0.25 - i * 0.01);
      const wid = 3 + dist * 0.04;
      quad(faces, v, [
        [-wid, 0.06, sternZ + dist], [wid, 0.06, sternZ + dist],
        [wid, 0.06, sternZ + dist + 7], [-wid, 0.06, sternZ + dist + 7],
      ], `rgba(190,225,240,${alpha.toFixed(2)})`);
    }

    /* V-wake arms */
    for (let i = 0; i < 16; i++) {
      const dist = 15 + i * 14;
      const spread = dist * 0.14;
      const alpha = Math.max(0.02, 0.15 - i * 0.009);
      for (const sx of [-1, 1]) {
        quad(faces, v, [
          [sx * spread, 0.05, sternZ + dist],
          [sx * (spread + 2.5), 0.05, sternZ + dist],
          [sx * (spread + 3.5), 0.05, sternZ + dist + 10],
          [sx * (spread + 1.0), 0.05, sternZ + dist + 10],
        ], `rgba(170,210,230,${alpha.toFixed(2)})`);
      }
    }

    /* Bow wave */
    const bowZ = -HULL_L / 2 - 18;
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [sx * 3, 0.07, bowZ], [sx * 16, 0.07, bowZ + 22],
        [sx * 18, 0.07, bowZ + 30], [sx * 5, 0.07, bowZ + 6],
      ], 'rgba(200,230,245,0.14)');
    }
  }

  /* ─── HAZE ────────────────────────────────────────────────────────────── */
  function applyHaze() {
    const grad = ctx.createRadialGradient(w/2, h*0.4, Math.min(w,h)*0.1, w/2, h*0.4, Math.max(w,h)*0.8);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(${HAZE[0]},${HAZE[1]},${HAZE[2]},0.12)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  /* ─── DRAW ────────────────────────────────────────────────────────────── */
  function draw() {
    if (w <= 0 || h <= 0) return;
    const p = progress;

    const cam = sampleTrack(CAM, p);
    const tgt = sampleTrack(TGT, p);
    const flat = Math.max(1, Math.hypot(tgt.x - cam.x, tgt.z - cam.z));
    cam.pitch = Math.atan2(cam.y - tgt.y, flat);

    const v = makeView(cam, tgt, w, h, focal, cfg.near);

    drawBackground();

    const faces = [];
    emitOcean(faces, v);
    emitWake(faces, v);
    emitHull(faces, v);
    emitBridge(faces, v);
    emitContainers(faces, v);
    emitDeckGear(faces, v);
    paint(ctx, faces);

    applyHaze();

    /* Exit: fade to estate cloud colour */
    const exit = smooth(clamp01((p - 0.90) / 0.10));
    if (exit > 0) {
      ctx.globalAlpha = exit;
      ctx.fillStyle = CLOUD_COL;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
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
