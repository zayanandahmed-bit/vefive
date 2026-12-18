/**
 * VEFIVE — ACT 3, CARGO PLANE
 *
 * A cargo aircraft mid-flight. Camera orbits OUTSIDE the hull — never enters
 * it. Swings to the rear to reveal the open cargo ramp and the freight inside,
 * then climbs over, the plane accelerates away, ocean fills the frame.
 *
 * Built with shaped quads rather than box-only geometry: the fuselage tapers
 * at both ends, wings are swept, the hull has panel lines. Atmospheric haze
 * fades distant geometry toward the sky colour for depth.
 */

import {
  DEG, clamp01, lerp, smooth, sampleTrack, makeView, focalFor, quad, box, paint, shade, SHADE, hash,
} from './gfx3d.js?v=65';

const DEFAULTS = { fovY: 50 * DEG, near: 0.3, maxDpr: 1.25 };
const ORANGE = '#C2551F';

/* ─── PLANE POSITION ──────────────────────────────────────────────────────── */
/* Slow drift until p=0.72, then the plane accelerates away into the distance */
function planePos(p) {
  const drift = p < 0.72 ? p * 6 : 6 * 0.72 + (p - 0.72) * 200;
  return { x: 0, y: 0, z: -drift };
}

/* ─── CAMERA ──────────────────────────────────────────────────────────────── */
const CAM = [
  { at: 0.00, x:   5, y: -2,   z:  20 },   /* behind-starboard, slightly below */
  { at: 0.12, x:   9, y: -0.5, z:  14 },   /* swinging wider */
  { at: 0.24, x:  13, y:  1,   z:   4 },   /* alongside, seeing the fuselage */
  { at: 0.36, x:  12, y:  1.5, z:  -6 },   /* past midpoint */
  { at: 0.46, x:   7, y:  1,   z:  20 },   /* swinging back to stern */
  { at: 0.56, x:   0, y:  1.5, z:  24 },   /* dead astern — HOLD SHOT */
  { at: 0.66, x:  -2, y:  8,   z:  18 },   /* climbing */
  { at: 0.74, x:   0, y:  18,  z:   8 },   /* above it */
  { at: 0.82, x:   0, y:  30,  z:  -4 },   /* high, plane pulling away */
  { at: 1.00, x:   0, y:  42,  z: -12 },
];

const TGT = [
  { at: 0.00, x: 0, y: 1.5, z:  0 },
  { at: 0.24, x: 0, y: 1.8, z: -4 },
  { at: 0.46, x: 0, y: 0.8, z:  6 },    /* cargo bay */
  { at: 0.56, x: 0, y: 0.6, z:  4 },    /* into the hold */
  { at: 0.66, x: 0, y: 0,   z:  0 },
  { at: 0.82, x: 0, y: 0,   z:  0 },
  { at: 1.00, x: 0, y: 0,   z: -40 },
];

/* ─── COLOURS ─────────────────────────────────────────────────────────────── */
const SKY_TOP   = [155, 182, 214];
const SKY_BOT   = [200, 214, 228];
const HAZE      = [188, 202, 218];  /* distant geometry fades to this */
const CLOUD_COL = '#D6DADE';
const WATER     = { deep: [28,62,92], mid: [38,85,125], lite: [55,110,155] };

/* ─── FUSELAGE SHAPE ──────────────────────────────────────────────────────── */
/* Cross-section stations along the fuselage, from nose to tail.
   Each station: { z, w (half-width), h (height), yOff (vertical offset) }
   These define an octagonal cross-section at each point, giving a tapered,
   shaped fuselage instead of a box. */
const STATIONS = [
  { z: -19,  w: 0.4,  h: 0.6,  yo: 1.8 },  /* nose tip */
  { z: -17,  w: 0.9,  h: 1.2,  yo: 1.5 },
  { z: -15,  w: 1.5,  h: 2.2,  yo: 1.0 },
  { z: -13,  w: 1.8,  h: 3.0,  yo: 0.4 },  /* cockpit */
  { z: -10,  w: 1.9,  h: 3.5,  yo: 0.1 },
  { z:  -5,  w: 1.9,  h: 3.6,  yo: 0 },    /* max section */
  { z:   0,  w: 1.9,  h: 3.6,  yo: 0 },
  { z:   5,  w: 1.9,  h: 3.6,  yo: 0 },
  { z:  10,  w: 1.9,  h: 3.6,  yo: 0 },
  { z:  12,  w: 1.8,  h: 3.4,  yo: 0.1 },  /* taper toward tail */
  { z:  14,  w: 1.5,  h: 2.8,  yo: 0.3 },  /* rear, ramp starts here */
];

export function initAirplane(canvas, opts = {}) {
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

  /* ─── SKY ─────────────────────────────────────────────────────────────── */
  function drawSky(p) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    const cf = smooth(clamp01(p / 0.15));
    const wf = smooth(clamp01((p - 0.65) / 0.15));
    const t0 = [lerp(214, SKY_TOP[0], cf), lerp(218, SKY_TOP[1], cf), lerp(222, SKY_TOP[2], cf)];
    const b0 = [lerp(214, SKY_BOT[0], cf), lerp(218, SKY_BOT[1], cf), lerp(222, SKY_BOT[2], cf)];
    /* Mix water into the bottom as p grows */
    const br = Math.round(lerp(b0[0], WATER.deep[0], wf));
    const bg = Math.round(lerp(b0[1], WATER.deep[1], wf));
    const bb = Math.round(lerp(b0[2], WATER.deep[2], wf));
    grad.addColorStop(0, `rgb(${Math.round(t0[0])},${Math.round(t0[1])},${Math.round(t0[2])})`);
    grad.addColorStop(0.6, `rgb(${Math.round(b0[0])},${Math.round(b0[1])},${Math.round(b0[2])})`);
    grad.addColorStop(1, `rgb(${br},${bg},${bb})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  /* ─── CLOUD LAYERS ────────────────────────────────────────────────────── */
  function drawClouds(p) {
    /* Multiple cloud layers at different depths for parallax */
    const layers = [
      { count: 12, speed: 0.8, yBand: [0.15, 0.45], alpha: 0.18, rw: [120, 340], rh: [4, 14] },
      { count: 10, speed: 1.2, yBand: [0.3, 0.6],   alpha: 0.25, rw: [80, 250],  rh: [6, 20] },
      { count: 8,  speed: 1.8, yBand: [0.4, 0.7],   alpha: 0.15, rw: [60, 180],  rh: [3, 10] },
    ];
    const fadeOut = clamp01(1 - (p - 0.4) / 0.25);
    if (fadeOut <= 0) return;

    for (const L of layers) {
      ctx.globalAlpha = L.alpha * fadeOut;
      ctx.fillStyle = '#FFFFFF';
      for (let i = 0; i < L.count; i++) {
        const h1 = ((Math.imul(i + 1, 374761393) + Math.imul(L.count, 668265263)) >>> 0) / 4294967296;
        const h2 = ((Math.imul(i + 7, 1274126177) + Math.imul(L.count, 374761393)) >>> 0) / 4294967296;
        const h3 = ((Math.imul(i + 13, 668265263) + Math.imul(L.count, 1274126177)) >>> 0) / 4294967296;
        const drift = p * w * L.speed;
        const cx = ((h1 * w * 3 - drift) % (w * 2.5)) - w * 0.5;
        const cy = lerp(L.yBand[0], L.yBand[1], h2) * h;
        const rw = L.rw[0] + h3 * (L.rw[1] - L.rw[0]);
        const rh = L.rh[0] + h1 * (L.rh[1] - L.rh[0]);
        ctx.beginPath();
        ctx.ellipse(cx, cy, rw, rh, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  /* ─── WATER ───────────────────────────────────────────────────────────── */
  function drawWater(faces, v, p) {
    const alpha = clamp01((p - 0.62) / 0.12);
    if (alpha <= 0) return;
    const waterY = -22;
    const size = 60;
    for (let gx = -8; gx < 8; gx++) {
      for (let gz = -8; gz < 8; gz++) {
        const wx = gx * size, wz = gz * size - p * 40;
        const h1 = hash(gx + 500, gz + 500, 7);
        const c = h1 > 0.55 ? WATER.lite : h1 > 0.25 ? WATER.mid : WATER.deep;
        const v_ = Math.round((h1 - 0.5) * 18);
        quad(faces, v, [
          [wx, waterY, wz], [wx + size, waterY, wz],
          [wx + size, waterY, wz + size], [wx, waterY, wz + size],
        ], `rgba(${c[0]+v_},${c[1]+v_},${c[2]+v_},${alpha.toFixed(2)})`);
      }
    }
    /* Specular highlights */
    for (let i = 0; i < 18; i++) {
      const h1 = hash(i, 88, 5), h2 = hash(i, 66, 9);
      const sx = (h1 - 0.5) * 800, sz = (h2 - 0.5) * 800 - p * 40;
      quad(faces, v, [
        [sx, waterY + 0.15, sz], [sx + 20 + h1 * 30, waterY + 0.15, sz],
        [sx + 20 + h1 * 30, waterY + 0.15, sz + 1.5], [sx, waterY + 0.15, sz + 1.5],
      ], `rgba(200,225,240,${(alpha * 0.22).toFixed(2)})`);
    }
  }

  /* ─── FUSELAGE ────────────────────────────────────────────────────────── */
  function emitFuselage(faces, v, ax, ay, az) {
    /* Draw panels between stations — top, bottom, left, right */
    for (let i = 0; i < STATIONS.length - 1; i++) {
      const s0 = STATIONS[i], s1 = STATIONS[i + 1];
      const z0 = az + s0.z, z1 = az + s1.z;
      const y0b = ay + s0.yo, y1b = ay + s1.yo;
      const y0t = y0b + s0.h, y1t = y1b + s1.h;

      /* Top panel */
      quad(faces, v, [
        [-s0.w + ax, y0t, z0], [s0.w + ax, y0t, z0],
        [s1.w + ax, y1t, z1], [-s1.w + ax, y1t, z1],
      ], shade(232, 1.0));

      /* Bottom panel */
      quad(faces, v, [
        [-s0.w + ax, y0b, z0], [s0.w + ax, y0b, z0],
        [s1.w + ax, y1b, z1], [-s1.w + ax, y1b, z1],
      ], shade(200, 0.72));

      /* Left side */
      quad(faces, v, [
        [ax - s0.w, y0b, z0], [ax - s1.w, y1b, z1],
        [ax - s1.w, y1t, z1], [ax - s0.w, y0t, z0],
      ], shade(222, 0.82));

      /* Right side */
      quad(faces, v, [
        [ax + s0.w, y0b, z0], [ax + s1.w, y1b, z1],
        [ax + s1.w, y1t, z1], [ax + s0.w, y0t, z0],
      ], shade(222, 0.82));

      /* Panel line (every other segment) */
      if (i % 2 === 0) {
        for (const sx of [-1, 1]) {
          quad(faces, v, [
            [ax + sx * s0.w * 1.002, y0b + s0.h * 0.5 - 0.02, z0],
            [ax + sx * s1.w * 1.002, y1b + s1.h * 0.5 - 0.02, z1],
            [ax + sx * s1.w * 1.002, y1b + s1.h * 0.5 + 0.02, z1],
            [ax + sx * s0.w * 1.002, y0b + s0.h * 0.5 + 0.02, z0],
          ], 'rgba(0,0,0,0.06)');
        }
      }
    }

    /* VEFIVE orange stripe along the side */
    const stripeYoff = 1.6;
    const stripeH = 0.32;
    for (const sx of [-1, 1]) {
      const pts = [];
      for (const s of STATIONS) {
        if (s.z >= -13 && s.z <= 12) {
          pts.push({ z: az + s.z, x: ax + sx * s.w * 1.003, yb: ay + s.yo + stripeYoff, yt: ay + s.yo + stripeYoff + stripeH });
        }
      }
      for (let j = 0; j < pts.length - 1; j++) {
        quad(faces, v, [
          [pts[j].x, pts[j].yb, pts[j].z],
          [pts[j+1].x, pts[j+1].yb, pts[j+1].z],
          [pts[j+1].x, pts[j+1].yt, pts[j+1].z],
          [pts[j].x, pts[j].yt, pts[j].z],
        ], ORANGE);
      }
    }

    /* Cockpit windows */
    const nz = az - 16;
    quad(faces, v, [
      [ax - 0.65, ay + 2.3, nz - 0.02], [ax + 0.65, ay + 2.3, nz - 0.02],
      [ax + 0.65, ay + 2.9, nz - 0.02], [ax - 0.65, ay + 2.9, nz - 0.02],
    ], '#1E2E3E');
    /* Side windows */
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [ax + sx * 1.55, ay + 2.3, az - 15], [ax + sx * 1.55, ay + 2.3, az - 13.5],
        [ax + sx * 1.55, ay + 2.8, az - 13.5], [ax + sx * 1.55, ay + 2.8, az - 15],
      ], '#1E2E3E');
    }
  }

  /* ─── WINGS ───────────────────────────────────────────────────────────── */
  function emitWings(faces, v, ax, ay, az) {
    const wingY = ay + 4.0;
    const span = 15;  /* half-span */
    const sweep = 3;  /* how far back the tip is vs root */
    const rootC = 5.5, tipC = 2.8;  /* chord at root and tip */
    const thick = 0.45;

    for (const sx of [-1, 1]) {
      const rootX = ax + sx * 1.9;
      const tipX = ax + sx * span;
      const rootZ = az - 2;
      const tipZ = rootZ + sweep;

      /* Top surface */
      quad(faces, v, [
        [rootX, wingY + thick / 2, rootZ],
        [rootX, wingY + thick / 2, rootZ + rootC],
        [tipX, wingY + thick / 4, tipZ + tipC],
        [tipX, wingY + thick / 4, tipZ],
      ], shade(220, 1.0));

      /* Bottom surface */
      quad(faces, v, [
        [rootX, wingY - thick / 2, rootZ],
        [rootX, wingY - thick / 2, rootZ + rootC],
        [tipX, wingY - thick / 4, tipZ + tipC],
        [tipX, wingY - thick / 4, tipZ],
      ], shade(210, 0.72));

      /* Leading edge */
      quad(faces, v, [
        [rootX, wingY - thick / 2, rootZ],
        [tipX, wingY - thick / 4, tipZ],
        [tipX, wingY + thick / 4, tipZ],
        [rootX, wingY + thick / 2, rootZ],
      ], shade(215, 0.86));

      /* Trailing edge */
      quad(faces, v, [
        [rootX, wingY - thick / 2, rootZ + rootC],
        [tipX, wingY - thick / 4, tipZ + tipC],
        [tipX, wingY + thick / 4, tipZ + tipC],
        [rootX, wingY + thick / 2, rootZ + rootC],
      ], shade(210, 0.78));

      /* Engine pod under each wing */
      const engX = ax + sx * 6.5;
      const engZ = az - 3;
      box(faces, v, { x: engX, z: engZ, w: 1.5, d: 3.6, h: 1.4, y: ay + 2.6 }, 175);
      /* Intake ring */
      box(faces, v, { x: engX, z: engZ - 2.0, w: 1.7, d: 0.3, h: 1.6, y: ay + 2.5 }, 160);
      /* Prop disc — faint */
      quad(faces, v, [
        [engX - 1.5, ay + 1.8, engZ - 2.2], [engX + 1.5, ay + 1.8, engZ - 2.2],
        [engX + 1.5, ay + 4.8, engZ - 2.2], [engX - 1.5, ay + 4.8, engZ - 2.2],
      ], 'rgba(190,200,210,0.18)');

      /* Pylon connecting engine to wing */
      quad(faces, v, [
        [engX - 0.15, wingY - thick / 2, engZ - 0.5],
        [engX + 0.15, wingY - thick / 2, engZ - 0.5],
        [engX + 0.15, ay + 2.6 + 1.4, engZ - 0.5],
        [engX - 0.15, ay + 2.6 + 1.4, engZ - 0.5],
      ], shade(185, 0.8));
    }
  }

  /* ─── TAIL ────────────────────────────────────────────────────────────── */
  function emitTail(faces, v, ax, ay, az) {
    /* Vertical stabiliser — tapered like a real fin */
    const base = az + 12, top = az + 14;
    const bH = ay + 3.6, tH = ay + 9.5;
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [ax + sx * 0.12, bH, base], [ax + sx * 0.12, bH, base + 3],
        [ax + sx * 0.06, tH, top + 1.5], [ax + sx * 0.06, tH, top],
      ], shade(215, sx > 0 ? 0.82 : 0.76));
    }
    /* Fin top */
    quad(faces, v, [
      [ax - 0.06, tH, top], [ax + 0.06, tH, top],
      [ax + 0.06, tH, top + 1.5], [ax - 0.06, tH, top + 1.5],
    ], shade(220, 1.0));

    /* Horizontal stabilisers */
    for (const sx of [-1, 1]) {
      const hSpan = 5;
      const hRoot = az + 12.5, hTip = az + 14;
      const hY = ay + 8.8;
      quad(faces, v, [
        [ax, hY + 0.12, hRoot], [ax, hY + 0.12, hRoot + 2.5],
        [ax + sx * hSpan, hY + 0.06, hTip + 1.2], [ax + sx * hSpan, hY + 0.06, hTip],
      ], shade(212, 1.0));
      quad(faces, v, [
        [ax, hY - 0.12, hRoot], [ax, hY - 0.12, hRoot + 2.5],
        [ax + sx * hSpan, hY - 0.06, hTip + 1.2], [ax + sx * hSpan, hY - 0.06, hTip],
      ], shade(206, 0.72));
    }
  }

  /* ─── CARGO RAMP & HOLD ───────────────────────────────────────────────── */
  function emitCargo(faces, v, ax, ay, az) {
    const rearZ = az + 14;
    const rampLen = 6.5;
    const rampAng = 26 * DEG;
    const rampEndZ = rearZ + rampLen * Math.cos(rampAng);
    const rampEndY = ay - rampLen * Math.sin(rampAng);
    const rw = 1.45;

    /* Ramp surface */
    quad(faces, v, [
      [-rw + ax, ay + 0.05, rearZ], [rw + ax, ay + 0.05, rearZ],
      [rw + ax, rampEndY, rampEndZ], [-rw + ax, rampEndY, rampEndZ],
    ], shade(150, 0.92));

    /* Ramp side rails */
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [ax + sx * rw, ay, rearZ], [ax + sx * rw, ay + 0.35, rearZ],
        [ax + sx * rw, rampEndY + 0.3, rampEndZ], [ax + sx * rw, rampEndY, rampEndZ],
      ], shade(135, 0.75));
    }

    /* Hydraulic arms */
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [ax + sx * (rw - 0.15), ay + 2.8, rearZ - 0.3],
        [ax + sx * (rw - 0.15), ay + 2.8, rearZ - 0.1],
        [ax + sx * (rw - 0.15), rampEndY + 0.5, rampEndZ - 0.2],
        [ax + sx * (rw - 0.15), rampEndY + 0.5, rampEndZ - 0.4],
      ], '#555B62');
    }

    /* Interior bay — floor, ceiling, walls */
    const iw = 1.35;
    const bayFront = az - 4;
    quad(faces, v, [[ax-iw, ay+0.06, bayFront], [ax+iw, ay+0.06, bayFront], [ax+iw, ay+0.06, rearZ], [ax-iw, ay+0.06, rearZ]], '#9A9EA2');
    quad(faces, v, [[ax-iw, ay+3.3, bayFront], [ax+iw, ay+3.3, bayFront], [ax+iw, ay+3.3, rearZ], [ax-iw, ay+3.3, rearZ]], '#B4B8BC');
    for (const sx of [-1, 1]) {
      quad(faces, v, [[ax+sx*iw, ay+0.06, bayFront], [ax+sx*iw, ay+0.06, rearZ], [ax+sx*iw, ay+3.3, rearZ], [ax+sx*iw, ay+3.3, bayFront]], '#A8ACB0');
    }
    quad(faces, v, [[ax-iw, ay+0.06, bayFront], [ax+iw, ay+0.06, bayFront], [ax+iw, ay+3.3, bayFront], [ax-iw, ay+3.3, bayFront]], '#929699');

    /* Roller tracks */
    for (let i = -2; i <= 2; i++) {
      quad(faces, v, [
        [ax+i*0.5-0.04, ay+0.1, bayFront+1], [ax+i*0.5+0.04, ay+0.1, bayFront+1],
        [ax+i*0.5+0.04, ay+0.1, rearZ-0.4], [ax+i*0.5-0.04, ay+0.1, rearZ-0.4],
      ], '#6A6E72');
    }

    /* Cargo boxes on pallets */
    const crates = [
      { z: az + 9,  h: [1.1, 0.9, 0.7] },
      { z: az + 5,  h: [1.2, 1.0] },
      { z: az + 1,  h: [0.9, 1.1, 0.6] },
      { z: az - 2,  h: [1.3, 0.8] },
    ];
    const cols = ['#8B6914', '#C4A35A', '#5C4A1E', '#7A5818', '#A08050', '#6B5020'];

    for (let ci = 0; ci < crates.length; ci++) {
      const cr = crates[ci];
      /* Pallet */
      quad(faces, v, [
        [ax-1.1, ay+0.1, cr.z-1.1], [ax+1.1, ay+0.1, cr.z-1.1],
        [ax+1.1, ay+0.1, cr.z+1.1], [ax-1.1, ay+0.1, cr.z+1.1],
      ], '#8A7648');

      let sy = ay + 0.2;
      for (let bi = 0; bi < cr.h.length; bi++) {
        const bh = cr.h[bi];
        const bw = 2.0 - bi * 0.1;
        const bd = 2.0 - bi * 0.08;
        const col = cols[(ci * 3 + bi) % cols.length];
        const bx = ax + (bi % 2 ? 0.06 : -0.06);
        const bz = cr.z + (bi % 2 ? 0.04 : -0.04);

        const x0 = bx-bw/2, x1 = bx+bw/2, z0 = bz-bd/2, z1 = bz+bd/2;
        quad(faces, v, [[x0,sy+bh,z0],[x1,sy+bh,z0],[x1,sy+bh,z1],[x0,sy+bh,z1]], col);
        if (v.cam.z < z0) quad(faces, v, [[x0,sy,z0],[x1,sy,z0],[x1,sy+bh,z0],[x0,sy+bh,z0]], col);
        else if (v.cam.z > z1) quad(faces, v, [[x0,sy,z1],[x1,sy,z1],[x1,sy+bh,z1],[x0,sy+bh,z1]], col);
        if (v.cam.x > x1) quad(faces, v, [[x1,sy,z0],[x1,sy,z1],[x1,sy+bh,z1],[x1,sy+bh,z0]], col);
        else if (v.cam.x < x0) quad(faces, v, [[x0,sy,z0],[x0,sy,z1],[x0,sy+bh,z1],[x0,sy+bh,z0]], col);

        /* Strap */
        if (bh > 0.6 && v.cam.z > z1) {
          quad(faces, v, [[x0+0.04,sy+bh*0.45,z1+0.01],[x1-0.04,sy+bh*0.45,z1+0.01],[x1-0.04,sy+bh*0.55,z1+0.01],[x0+0.04,sy+bh*0.55,z1+0.01]], '#2C2818');
        }
        sy += bh + 0.03;
      }
    }

    /* Cargo net lines */
    for (let i = 0; i < 3; i++) {
      const nz = az - 2 + i * 5;
      for (const sx of [-1, 1]) {
        quad(faces, v, [
          [ax+sx*(iw-0.02), ay+0.3, nz-0.02], [ax+sx*(iw-0.02), ay+0.3, nz+0.02],
          [ax+sx*(iw-0.02), ay+3.0, nz+0.02], [ax+sx*(iw-0.02), ay+3.0, nz-0.02],
        ], ORANGE + '44');
      }
    }
  }

  /* ─── LANDING GEAR (stowed pods) ──────────────────────────────────────── */
  function emitGear(faces, v, ax, ay, az) {
    /* Main gear fairings under the fuselage */
    for (const sx of [-1, 1]) {
      box(faces, v, { x: ax + sx * 1.2, z: az - 2, w: 0.6, d: 2.2, h: 0.5, y: ay - 0.3 }, 190);
    }
  }

  /* ─── ATMOSPHERIC HAZE ────────────────────────────────────────────────── */
  function applyHaze(p) {
    /* Subtle fog that fades to sky colour at the edges, selling depth */
    const hazeAlpha = 0.08 + clamp01(p - 0.5) * 0.12;
    const grad = ctx.createRadialGradient(w/2, h/2, Math.min(w,h) * 0.15, w/2, h/2, Math.max(w,h) * 0.7);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(${HAZE[0]},${HAZE[1]},${HAZE[2]},${hazeAlpha.toFixed(2)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  /* ─── DRAW ────────────────────────────────────────────────────────────── */
  function draw() {
    if (w <= 0 || h <= 0) return;
    const p = progress;
    const plane = planePos(p);
    const camRaw = sampleTrack(CAM, p);
    const tgtRaw = sampleTrack(TGT, p);
    const cam = { x: camRaw.x, y: camRaw.y, z: camRaw.z };
    const tgt = { x: plane.x + tgtRaw.x, y: plane.y + tgtRaw.y, z: plane.z + tgtRaw.z };
    const flat = Math.max(1, Math.hypot(tgt.x - cam.x, tgt.z - cam.z));
    cam.pitch = Math.atan2(cam.y - tgt.y, flat);

    const v = makeView(cam, tgt, w, h, focal, cfg.near);

    drawSky(p);
    drawClouds(p);

    const faces = [];
    drawWater(faces, v, p);
    emitFuselage(faces, v, plane.x, plane.y, plane.z);
    emitWings(faces, v, plane.x, plane.y, plane.z);
    emitTail(faces, v, plane.x, plane.y, plane.z);
    emitGear(faces, v, plane.x, plane.y, plane.z);
    emitCargo(faces, v, plane.x, plane.y, plane.z);
    paint(ctx, faces);

    applyHaze(p);

    /* Cloud-exit hold */
    const carry = 1 - smooth(clamp01(p / 0.10));
    if (carry > 0) {
      ctx.globalAlpha = carry;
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
