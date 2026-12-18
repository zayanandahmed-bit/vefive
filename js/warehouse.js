/**
 * VEFIVE — ACTS 4 AND 5
 *   Act 4  the VEFIVE letter smash        (the hero moment)
 *   Act 5  doors open, camera pushes in   (exterior grey -> interior white)
 *
 * These are one module because they are one continuous shot in one scene. The
 * camera never cuts: it arrives on the elevation Act 3 hands over, holds while
 * the letters tear off the racking uprights and slam together, then pushes
 * through the opening doors into the building.
 *
 * HOW THE LETTERS ARE DRAWN
 * Real BT Steinhart glyphs, rasterised once to offscreen canvases, then drawn
 * as textured quads positioned in world space. Canvas 2D has no projective
 * texture mapping, so gfx3d.drawTexturedQuad fits an affine transform per
 * triangle — see the note there for why that is honest rather than a fudge.
 * The "extrusion" is the same bitmap drawn again, darker, offset along the
 * depth axis. It is not a real solid, but at these angles a real extrude would
 * differ by a few pixels of chamfer and cost an outline-tessellation pipeline.
 *
 * THE FIVE THINGS THE PLAN SAYS MAKE OR BREAK THE SMASH
 *   1 overshoot then a SECOND, smaller bounce   -> settle() below
 *   2 stagger the arrival, outer letters first  -> DETACH_ORDER
 *   3 deformation short and violent             -> squash peaks for ~2 frames
 *   4 hold the impact frame                     -> IMPACT window is 0.08 wide
 *   5 frame density                             -> this is code, so it is
 *     resolution-independent and costs no render budget at all
 */

import {
  DEG, hash, smooth, clamp01, lerp, sampleTrack,
  makeView, project, focalFor, shade, quad, box, paint, SHADE, drawTexturedQuad,
} from './gfx3d.js?v=2';

const DEFAULTS = {
  fovY:   52 * DEG,
  near:   0.6,
  maxDpr: 1.25,
};

/* The building Act 3 arrives on, in the same world coordinates. */
const HERO = { x: 0, z: 0, w: 52, d: 38, h: 14 };

const SKY = '#D6DADE';

/* Act 4 opens exactly where Act 3 ended, then creeps in during the hold and
   commits through the doors. The final key is INSIDE the building. */
/* The smash needs a STABLE frame. An earlier pass crept the camera in through
   the whole act and by the impact it was 18m from a 52m wall — the elevation
   filled the frame edge to edge at a steep angle and the wordmark landed as a
   distorted smear. The camera now squares up early and essentially holds for
   the whole of Act 4, then commits only once the letters have settled. */
const CAM = [
  { at: 0.00, x: -30, y:  7,   z: -52,  pitch:  2 * DEG },   /* Act 3's last frame */
  { at: 0.26, x: -14, y:  8,   z: -48,  pitch:  1 * DEG },   /* square up, then hold */
  { at: 0.70, x:  -6, y:  8,   z: -44,  pitch:  0 },         /* barely moves: the letters move */
  { at: 0.84, x:   0, y:  6.4, z: -36,  pitch:  0 },         /* lined up on the centre door */
  { at: 0.93, x:   0, y:  5,   z: -24,  pitch:  0 },         /* crossing the threshold, under the lintel */
  { at: 1.00, x:   0, y:  5.5, z: -13,  pitch: -1 * DEG },   /* inside, with the aisle running ahead */
];

/* Letters are bolted one per racking bay across the elevation. Outer pairs
   shear first, so the ripple visibly travels inward. */
const WORD = 'VEFIVE';
const DETACH_ORDER = [0, 5, 1, 4, 2, 3];

/* Beat sheet, in act-4 progress. Act 4 owns 0 -> 0.70 of this module; Act 5
   (doors and push-in) owns 0.70 -> 1. */
const ARRIVE = 0.16;   /* wordmark reads clean and static */
const DETACH = 0.30;   /* bolt plates shear, letters peel off */
const SLAM   = 0.52;   /* accelerate to centre frame */
const IMPACT = 0.60;   /* maximum compression */
const HOLD   = 0.70;   /* settled wordmark holds */

export function initWarehouse(canvas, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const ctx = canvas.getContext('2d', { alpha: false });

  let dpr = 1, w = 0, h = 0, focal = 1, progress = 0;
  let glyphs = [], glyphH = 0, ready = false;

  /* ── glyph rasterisation ──────────────────────────────────────────────── */

  /* One canvas per letter, sized to the ink. Rasterised once: re-rendering
     text every frame would mean six measureText + fillText calls per frame for
     no gain, and the bitmaps are what get transformed anyway. */
  function buildGlyphs() {
    const PX = 200;
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = `700 ${PX}px "BT Steinhart", Arial, sans-serif`;

    glyphs = [...WORD].map((ch) => {
      const m = probe.measureText(ch);
      const asc = m.actualBoundingBoxAscent, desc = m.actualBoundingBoxDescent;
      const cw = Math.ceil(m.width) + 8, chh = Math.ceil(asc + desc) + 8;
      const c = document.createElement('canvas');
      c.width = cw; c.height = chh;
      const g = c.getContext('2d');
      g.font = probe.font;
      g.fillStyle = '#fff';
      g.textBaseline = 'alphabetic';
      g.fillText(ch, 4, asc + 4);
      return { ch, img: c, aspect: cw / chh };
    });
    glyphH = 1;
    ready = true;
  }

  /* Fonts must be loaded before measuring, or every glyph is rasterised from
     the fallback and the wordmark is silently the wrong typeface. */
  if (document.fonts && document.fonts.load) {
    document.fonts.load('700 200px "BT Steinhart"').then(buildGlyphs).catch(buildGlyphs);
  } else {
    buildGlyphs();
  }

  /* ── the smash ────────────────────────────────────────────────────────── */

  /* Real mass overshoots, comes back past rest, and settles on a smaller second
     oscillation. A single ease-out reads as rubber; five oscillations read as
     jelly. Two, decaying hard, is what steel does. */
  function settle(t) {
    if (t >= 1) return 1;
    const d = Math.exp(-5.2 * t);
    return 1 - d * Math.cos(7.6 * t);
  }

  const LETTER_H = 2.6;                  /* metres, cap height on the facade */
  const BAY = HERO.w / (WORD.length + 1);

  /* Where a letter sits at rest on the elevation, before anything moves. */
  function homeOf(i) {
    return {
      x: HERO.x - HERO.w / 2 + BAY * (i + 1),
      y: 10.2,
      z: HERO.z - HERO.d / 2 - 0.35,    /* proud of the wall, on the uprights */
    };
  }

  /* Final resting place: the six letters closed up into a tight wordmark.
     Packed by each glyph's OWN width, not a constant pitch. A fixed slot width
     assumes every letter is the same size — with real type an I is a third the
     width of a V, so the constant-pitch version left craters around the I and
     drove the V and E straight through each other. */
  const TRACK = 0.90;            /* slight negative tracking: they hit hard */
  function slotLayout() {
    const widths = glyphs.map(g => LETTER_H * g.aspect * TRACK);
    const total = widths.reduce((a, b) => a + b, 0);
    const out = []; let cursor = HERO.x - total / 2;
    for (const wd of widths) { out.push(cursor + wd / 2); cursor += wd; }
    return out;
  }
  let slotsX = null;
  function slotOf(i) {
    if (!slotsX) slotsX = slotLayout();
    return { x: slotsX[i], y: 10.2, z: HERO.z - HERO.d / 2 - 0.35 };
  }

  function letterState(i, p) {
    const g = glyphs[i];
    const wRest = LETTER_H * g.aspect;
    const home = homeOf(i);
    const slot = slotOf(i);

    if (p <= ARRIVE) return { ...home, w: wRest, h: LETTER_H, squash: 1, on: 1 };

    /* stagger: position in DETACH_ORDER decides when this letter lets go */
    const rank = DETACH_ORDER.indexOf(i);
    const stagger = (rank / (WORD.length - 1)) * 0.10;
    const t0 = DETACH + stagger;
    const t1 = IMPACT;

    if (p < t0) return { ...home, w: wRest, h: LETTER_H, squash: 1, on: 1 };

    const flight = clamp01((p - t0) / (t1 - t0));
    /* accelerate: slow shear off the bolts, then genuinely quick */
    const f = flight * flight * flight;
    const x = lerp(home.x, slot.x, f);
    const y = lerp(home.y, slot.y, f);
    const z = lerp(home.z, slot.z, f);

    if (p < IMPACT) {
      /* stretch along the travel direction as it accelerates */
      const s = 1 + flight * 0.16;
      return { x, y, z, w: wRest * s, h: LETTER_H / s, squash: s, on: 1 };
    }

    /* impact and settle */
    const after = (p - IMPACT) / (HOLD - IMPACT);
    const s = settle(clamp01(after));
    /* Short and violent: the compression is gone within a fraction of the
       settle window, then the letter just rings. */
    const punch = Math.exp(-9 * clamp01(after)) * 0.30;
    return {
      x: slot.x, y: slot.y, z: slot.z,
      w: wRest * (1 + punch), h: LETTER_H * (1 - punch * 0.8),
      squash: s, on: 1,
    };
  }

  /* ── doors ────────────────────────────────────────────────────────────── */

  /* THE CENTRE DOOR EXISTS BECAUSE THE CAMERA GOES THROUGH IT.
     With only the two flanking doors the push-in ran at x = 0, straight at the
     pier between them — the shot ended nose-first against a blank wall with an
     open door visible off at the frame edge. The opening the camera uses has to
     be on the camera's own axis. */
  const DOORS = [
    { cx: -16, w: 8 },
    { cx:   0, w: 12 },
    { cx:  16, w: 8 },
  ];
  /* Tall enough to clear the camera as it crosses: the lintel has to sit above
     eye height or the push-through clips the header. */
  const DOOR_H = 7.6;

  /* 0 shut, 1 fully up. Act 5's first move. */
  const doorLift = (p) => smooth(clamp01((p - 0.80) / 0.14));

  /* ── drawing ──────────────────────────────────────────────────────────── */

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, cfg.maxDpr);
    const r = canvas.getBoundingClientRect();
    w = r.width; h = r.height;
    canvas.width  = Math.ceil(w * dpr);
    canvas.height = Math.ceil(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    focal = focalFor(h, cfg.fovY);
  }

  function draw() {
    if (w <= 0 || h <= 0) return;
    const p = progress;
    const cam = sampleTrack(CAM, p);
    const v = makeView(cam, { x: HERO.x, z: HERO.z }, w, h, focal, cfg.near);

    ctx.fillStyle = SKY;
    ctx.fillRect(0, 0, w, h);

    const horizonY = h / 2 - Math.tan(cam.pitch) * focal;
    if (horizonY < h) {
      ctx.fillStyle = '#96999C';
      ctx.fillRect(0, Math.max(0, horizonY), w, h - Math.max(0, horizonY));
    }

    const faces = [];
    const inside = cam.z > HERO.z - HERO.d / 2;

    if (!inside) {
      /* apron markings, same yard the previous act ends on */
      const yardZ = HERO.z - HERO.d / 2;
      const mark = 'rgba(232,232,228,0.40)';
      for (let i = -5; i <= 5; i++) {
        const x = HERO.x + i * 7.5;
        quad(faces, v, [[x - 0.16, 0.02, yardZ - 34], [x + 0.16, 0.02, yardZ - 34],
                        [x + 0.16, 0.02, yardZ - 12], [x - 0.16, 0.02, yardZ - 12]], mark);
      }
      buildingExterior(faces, v, p);
    }

    interior(faces, v, p);
    paint(ctx, faces);

    if (!inside) letters(v, p);

    /* Blown-out white as the camera crosses the threshold. The plan asks for
       exterior grey giving way to interior white; doing it as an exposure lift
       rather than a colour swap keeps it reading as one continuous shot. */
    /* An exposure FLASH at the threshold, not a white veil. Held at full
       strength to the end it simply erases the interior — the last frame of the
       act was a near-white rectangle with the racking barely visible through
       it. Peaking on the crossing and decaying afterwards is what an iris
       actually does coming out of grey daylight into a lit building. */
    const cross = clamp01((p - 0.86) / 0.07);
    const decay = clamp01((p - 0.93) / 0.07);
    const bloom = cross * (1 - decay * 0.72);
    if (bloom > 0.002) {
      ctx.globalAlpha = bloom * 0.55;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
  }

  /* Front wall drawn as panels either side of, above and below the doors, so
     the openings are real holes rather than dark rectangles painted on. */
  function buildingExterior(faces, v, p) {
    const z0 = HERO.z - HERO.d / 2;
    const x0 = HERO.x - HERO.w / 2, x1 = HERO.x + HERO.w / 2;
    const wall = shade(214, SHADE.front);
    const lift = doorLift(p);

    box(faces, v, HERO, 214);

    /* re-draw the front face in pieces so door openings can be cut out */
    const seg = (a, b, yb, yt, fill) =>
      quad(faces, v, [[a, yb, z0 - 0.02], [b, yb, z0 - 0.02],
                      [b, yt, z0 - 0.02], [a, yt, z0 - 0.02]], fill);

    let cursor = x0;
    for (const d of DOORS) {
      seg(cursor, d.cx - d.w / 2, 0, HERO.h, wall);
      /* header above the opening */
      seg(d.cx - d.w / 2, d.cx + d.w / 2, DOOR_H, HERO.h, wall);
      /* the shutter itself, sliding up into the header */
      const top = DOOR_H * (1 - lift);
      if (top > 0.05) seg(d.cx - d.w / 2, d.cx + d.w / 2, 0, top, '#4B4E53');
      /* the opening behind it */
      if (lift > 0.01) seg(d.cx - d.w / 2, d.cx + d.w / 2, top, DOOR_H, '#2A2D31');
      cursor = d.cx + d.w / 2;
    }
    seg(cursor, x1, 0, HERO.h, wall);
    seg(x0, x1, 0, 1.6, '#9A9DA1');   /* plinth across the whole elevation */
  }

  /* Interior: bright floor, racking bays, and the roller-door light spilling
     in. Kept simple — Act 6 is the interior act, this is only the reveal. */
  function interior(faces, v, p) {
    const zBack  = HERO.z + HERO.d / 2;
    const zFront = HERO.z - HERO.d / 2;
    const x0 = HERO.x - HERO.w / 2, x1 = HERO.x + HERO.w / 2;

    /* Floor, back wall and side walls. Without the side walls the interior has
       no edges and reads as objects floating in white rather than a room. */
    quad(faces, v, [[x0, 0.01, zFront], [x1, 0.01, zFront], [x1, 0.01, zBack], [x0, 0.01, zBack]], '#E4E5E7');
    quad(faces, v, [[x0, 0, zBack], [x1, 0, zBack], [x1, HERO.h, zBack], [x0, HERO.h, zBack]], '#D2D4D6');
    quad(faces, v, [[x0, 0, zFront], [x0, 0, zBack], [x0, HERO.h, zBack], [x0, HERO.h, zFront]], '#DBDDDF');
    quad(faces, v, [[x1, 0, zFront], [x1, 0, zBack], [x1, HERO.h, zBack], [x1, HERO.h, zFront]], '#DBDDDF');
    /* roof, so the top of frame is not open sky once we are inside */
    quad(faces, v, [[x0, HERO.h, zFront], [x1, HERO.h, zFront], [x1, HERO.h, zBack], [x0, HERO.h, zBack]], '#EFF0F1');

    /* Racking runs. Uprights in the standard UK orange the plan wants — this
       is where the accent colour first exists as a physical object rather than
       a UI fill — with beams across them so a run reads as racking. */
    const ORANGE = '#C2551F';
    /* Runs are placed either side of a central aisle rather than on a regular
       pitch across the floor. On a regular pitch one run sits dead ahead of the
       camera and blocks the shot the moment we are through the doors. */
    for (const rx of [x0 + 8, x0 + 17, x1 - 23, x1 - 14]) {
      for (let bay = 0; bay < 3; bay++) {
        const rz = zFront + 15 + bay * 8.5;
        box(faces, v, { x: rx,     z: rz, w: 0.45, d: 0.45, h: 9.5 }, 190);
        box(faces, v, { x: rx + 6, z: rz, w: 0.45, d: 0.45, h: 9.5 }, 190);
        for (const bh of [3.1, 6.2, 9.2]) {
          quad(faces, v, [[rx, bh, rz], [rx + 6, bh, rz], [rx + 6, bh - 0.28, rz], [rx, bh - 0.28, rz]], ORANGE);
        }
      }
    }
  }

  /* ── the wordmark ─────────────────────────────────────────────────────── */

  function letters(v, p) {
    if (!ready) return;
    /* clears the frame just before the doors take over */
    const vis = 1 - clamp01((p - 0.76) / 0.08);
    if (vis <= 0) return;

    const drawn = [];
    for (let i = 0; i < glyphs.length; i++) {
      const st = letterState(i, p);
      const hw = st.w / 2, ht = st.h / 2;
      const corners = [
        [st.x - hw, st.y + ht, st.z], [st.x + hw, st.y + ht, st.z],
        [st.x + hw, st.y - ht, st.z], [st.x - hw, st.y - ht, st.z],
      ];
      const pr = [];
      for (const [x, y, z] of corners) {
        const s = project(v, x, y, z);
        if (!s) { pr.length = 0; break; }
        pr.push(s);
      }
      if (pr.length !== 4) continue;
      drawn.push({ pr, img: glyphs[i].img, depth: (pr[0].z + pr[2].z) / 2, st });
    }
    drawn.sort((a, b) => b.depth - a.depth);

    for (const d of drawn) {
      /* extrusion: the same bitmap, darker, pushed back along depth. Drawn
         first so the face lands on top of it. */
      const off = 6;
      const back = d.pr.map(s => ({ x: s.x, y: s.y + off * 0.34, z: s.z }));
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#3C4046';
      drawTexturedQuadTinted(ctx, d.img, back, '#3C4046', vis);
      drawTexturedQuadTinted(ctx, d.img, d.pr, '#63686F', vis);
      ctx.restore();
    }
  }

  /* The glyph bitmaps are white, so a tint pass gives the steel its colour
     without rasterising six more canvases per colour. */
  const tintCache = new Map();
  function tinted(img, colour) {
    const key = colour + '@' + img.width + 'x' + img.height;
    let c = tintCache.get(key);
    if (c && c.src === img) return c.canvas;
    const t = document.createElement('canvas');
    t.width = img.width; t.height = img.height;
    const g = t.getContext('2d');
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = colour;
    g.fillRect(0, 0, t.width, t.height);
    tintCache.set(key + img.width, { src: img, canvas: t });
    return t;
  }
  function drawTexturedQuadTinted(ctx, img, pts, colour, alpha) {
    drawTexturedQuad(ctx, tinted(img, colour), pts, alpha);
  }

  const ro = new ResizeObserver(() => { resize(); draw(); });
  ro.observe(canvas);
  resize();

  return {
    setProgress(p) { progress = clamp01(p); },
    render() { draw(); },
    resize() { resize(); },
    get ready() { return ready; },
    destroy() { ro.disconnect(); },
  };
}
