/**
 * VEFIVE — ACT 3, DESCENT TO THE WAREHOUSE
 *
 * A real 3D scene: world-space geometry, a perspective camera on a keyframed
 * flight path, per-face shading, painter's-algorithm depth sorting. Rendered
 * through Canvas 2D because the whole scene is flat-shaded convex boxes and a
 * ground plane — there is no texture, no shadow map and no lighting model here
 * that would earn the cost of a WebGL context.
 *
 * WHY 3D RATHER THAN FAKED PERSPECTIVE
 * The first version of this act drew receding bands and scaled rectangles. It
 * reads as flat because it IS flat — nothing in it knows where anything else
 * is in space, so parallax between near and far objects is wrong, buildings
 * cannot turn as you pass them, and the "descent" is a scale animation wearing
 * a costume. Once the camera is real, all of that falls out for free: the
 * ground converges correctly, near sheds slide past faster than far ones, and
 * the hero building rotates into a three-quarter view because the camera
 * genuinely moves around it.
 *
 * WHY 3D ALSO SOLVES THE PROBLEM THE VIDEO MODELS COULDN'T
 * Two AI-video passes at this shot produced a forward DOLLY at constant
 * altitude instead of a descent — the camera pitch barely moved between first
 * and last frame. Here the pitch is a keyframed number: 62 degrees down at the
 * start, 3 degrees at the end. It cannot come out as level flight, because the
 * angle is computed rather than inferred.
 *
 * COORDINATE SYSTEM
 *   +X right, +Y up, +Z forward (away from camera). Ground plane at Y = 0.
 *   The hero warehouse sits at the origin; the camera flies in from -Z.
 * Metres throughout, so the building is 70 x 45 x 13 because that is roughly
 * what an 18-tonne-fleet distribution unit actually measures.
 */

const DEG = Math.PI / 180;

const DEFAULTS = {
  fovY:      52 * DEG,
  near:      1.2,
  /* Flat colour, hard edges, no fine gradients — 1.25x is indistinguishable
     from 2x here and costs a fraction of the pixels. */
  maxDpr:    1.25,
  fieldStep: 90,     /* metres per field patch */
  fieldFar:  3200,   /* how far out to lay ground patches */
};

/* THE CAMERA FLIGHT.
   Pitch is the load-bearing number: it is what makes this a descent rather
   than a fly-toward. It starts steeply down and levels off as height is lost,
   which is the same "descent slows and levels off" the plan asks for.
   x/yaw put the camera off-axis so the building resolves into a three-quarter
   view rather than a flat elevation. */
const CAM = [
  { at: 0.00, x:  -20, y: 620, z: -2600, pitch: 62 * DEG },
  { at: 0.30, x:  -34, y: 300, z: -1650, pitch: 46 * DEG },
  { at: 0.60, x:  -44, y: 118, z:  -640, pitch: 26 * DEG },
  { at: 0.82, x:  -40, y:  30, z:  -170, pitch:  9 * DEG },
  { at: 1.00, x:  -30, y:   7, z:   -52, pitch:  2 * DEG },
];

/* Overcast: light comes from the whole sky, so faces differ by only a little,
   and the top face is clearly brightest because the sky is above. Big
   face-to-face contrast would read as direct sun and break the weather. */
const SHADE = { top: 1.00, front: 0.86, side: 0.74 };

const SKY_COLOR = '#D6DADE';   /* the exact colour descent.js hands off on */

export function initEstate(canvas, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const ctx = canvas.getContext('2d', { alpha: false });

  let dpr = 1, w = 0, h = 0, focal = 1;
  let progress = 0;

  /* ── deterministic noise, same construction as globe.js / descent.js ──── */
  const hash = (x, y, seed) => {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };

  /* ── keyframe sampling ────────────────────────────────────────────────── */
  const smooth = (t) => t * t * (3 - 2 * t);

  function camAt(p) {
    let lo = CAM[0], hi = CAM[CAM.length - 1];
    for (let i = 0; i < CAM.length - 1; i++) {
      if (p >= CAM[i].at && p <= CAM[i + 1].at) { lo = CAM[i]; hi = CAM[i + 1]; break; }
    }
    const t = smooth(Math.min(1, Math.max(0, (p - lo.at) / ((hi.at - lo.at) || 1))));
    return {
      x: lo.x + (hi.x - lo.x) * t,
      y: lo.y + (hi.y - lo.y) * t,
      z: lo.z + (hi.z - lo.z) * t,
      pitch: lo.pitch + (hi.pitch - lo.pitch) * t,
    };
  }

  /* ── the scene ────────────────────────────────────────────────────────── */

  /* Proportions matter more than realism here. A 70m-wide, 13m-tall unit is
     5.4:1 — to make it fill the frame vertically the camera has to be so close
     that it runs off both sides. 52 x 14 is still an honest distribution unit
     and it actually composes. */
  const HERO = { x: 0, z: 0, w: 52, d: 38, h: 14 };

  /* Neighbouring units, laid out along an access road so the estate reads as a
     planned development rather than scattered boxes. */
  /* Neighbouring units. They straddle the approach in Z as well as flanking
     the hero, so there is an estate to fly over rather than one that only
     exists once you have arrived. */
  const sheds = [];
  for (let i = 0; i < 26; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const rank = Math.floor(i / 2);
    sheds.push({
      x: side * (130 + hash(i, 1, 3) * 130) + (hash(i, 9, 17) - 0.5) * 70,
      z: -560 + rank * 150 + hash(i, 2, 7) * 80,
      w: 38 + hash(i, 3, 11) * 46,
      d: 26 + hash(i, 4, 13) * 32,
      h: 7 + hash(i, 5, 19) * 6,
      tone: 0.92 + hash(i, 6, 23) * 0.14,
    });
  }

  /* ── projection ───────────────────────────────────────────────────────── */

  /* Camera yaw is derived, not keyframed: it always points at the hero
     building, so the approach stays framed on the subject no matter how the
     position keys are tuned later. */
  function makeView(cam) {
    const yaw = Math.atan2(HERO.x - cam.x, HERO.z - cam.z);
    return {
      cam,
      cy: Math.cos(yaw), sy: Math.sin(yaw),
      cp: Math.cos(cam.pitch), sp: Math.sin(cam.pitch),
    };
  }

  /* World point -> screen. Returns null behind the near plane so callers can
     drop the face rather than draw a vertex mirrored through the camera. */
  function project(v, px, py, pz) {
    let rx = px - v.cam.x, ry = py - v.cam.y, rz = pz - v.cam.z;
    /* yaw about Y */
    const x1 =  rx * v.cy - rz * v.sy;
    const z1 =  rx * v.sy + rz * v.cy;
    /* pitch about X — this is the term that makes a descent look like one */
    const y2 =  ry * v.cp + z1 * v.sp;
    const z2 = -ry * v.sp + z1 * v.cp;
    if (z2 < cfg.near) return null;
    return { x: w / 2 + (x1 / z2) * focal, y: h / 2 - (y2 / z2) * focal, z: z2 };
  }

  const shade = (base, k) => {
    const c = Math.round(base * k);
    return `rgb(${c},${c},${Math.min(255, c + 4)})`;
  };

  function quad(list, v, pts, fill) {
    const p = [];
    for (const [x, y, z] of pts) {
      const s = project(v, x, y, z);
      if (!s) return;              /* any vertex behind the camera: drop it */
      p.push(s);
    }
    let d = 0;
    for (const s of p) d += s.z;
    list.push({ p, fill, depth: d / p.length });
  }

  /* A box contributes its top and the two faces that face the camera. Back
     faces are never emitted, so there is nothing for the painter's algorithm
     to get wrong inside a single box. */
  function box(list, v, b, base) {
    const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2;
    const z0 = b.z - b.d / 2, z1 = b.z + b.d / 2;
    const y1 = b.h;

    quad(list, v, [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], shade(base, SHADE.top));

    /* near face in Z */
    if (v.cam.z < z0) {
      quad(list, v, [[x0, 0, z0], [x1, 0, z0], [x1, y1, z0], [x0, y1, z0]], shade(base, SHADE.front));
    } else if (v.cam.z > z1) {
      quad(list, v, [[x0, 0, z1], [x1, 0, z1], [x1, y1, z1], [x0, y1, z1]], shade(base, SHADE.front));
    }
    /* near face in X */
    if (v.cam.x < x0) {
      quad(list, v, [[x0, 0, z0], [x0, 0, z1], [x0, y1, z1], [x0, y1, z0]], shade(base, SHADE.side));
    } else if (v.cam.x > x1) {
      quad(list, v, [[x1, 0, z0], [x1, 0, z1], [x1, y1, z1], [x1, y1, z0]], shade(base, SHADE.side));
    }
  }

  /* ── sizing ───────────────────────────────────────────────────────────── */
  function resize() {
    dpr = Math.min(devicePixelRatio || 1, cfg.maxDpr);
    const r = canvas.getBoundingClientRect();
    w = r.width; h = r.height;
    canvas.width  = Math.ceil(w * dpr);
    canvas.height = Math.ceil(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    focal = (h / 2) / Math.tan(cfg.fovY / 2);
  }

  /* ── draw ─────────────────────────────────────────────────────────────── */
  function draw() {
    if (w <= 0 || h <= 0) return;
    const cam = camAt(progress);
    const v = makeView(cam);

    /* Sky fills everything first. The ground is then painted over it, so any
       ground quad dropped at the near plane leaves sky rather than a hole. */
    ctx.fillStyle = SKY_COLOR;
    ctx.fillRect(0, 0, w, h);

    /* The horizon in this projection sits at cy - tan(pitch)*focal. Filling
       below it gives a solid ground that the patches only need to texture. */
    const horizonY = h / 2 - Math.tan(cam.pitch) * focal;
    const tarmac = Math.min(1, Math.max(0, (progress - 0.5) / 0.34));
    if (horizonY < h) {
      /* This underlay has to travel with the patches drawn on top of it. Left
         as a fixed farmland green it shows through wherever a near patch is
         clipped at the near plane, so the last shot of the act ends up with a
         grey estate standing on a green field. */
      const g0 = [154, 160, 140], g1 = [150, 152, 154];
      const c = g0.map((v, i) => Math.round(v + (g1[i] - v) * tarmac));
      ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      ctx.fillRect(0, Math.max(0, horizonY), w, h - Math.max(0, horizonY));
    }

    const faces = [];

    /* ground patches — a field grid, tinted per cell so it reads as farmland
       near the top of the act and as hardstanding by the end */
    /* THE PATCH GRID IS DERIVED FROM WHAT THE CAMERA CAN ACTUALLY SEE.
       Two earlier attempts got this wrong in opposite directions. Pinning the
       near edge to a fixed world Z left the entire visible ground outside the
       grid at altitude. Scaling the step with height then over-corrected: at
       620m it produced 540-metre fields, so the opening frame was three flat
       green slabs rather than farmland.
       Solving the view frustum against the ground plane fixes both at once —
       near and far edge come from the pitch, and the step is chosen to put a
       roughly constant number of field rows on screen at every altitude. */
    const halfY = cfg.fovY / 2;
    const halfX = Math.atan(Math.tan(halfY) * (w / h));
    const angNear = cam.pitch + halfY;
    const angFar  = cam.pitch - halfY;
    const nearDist = cam.y / Math.tan(Math.max(angNear, 0.02));
    /* Looking at or above the horizon, the ground runs to infinity — clamp it
       to something a person could actually resolve. */
    const farDist = angFar > 0.02
      ? Math.min(cam.y / Math.tan(angFar), 4200)
      : 4200;

    const S = Math.min(400, Math.max(70, farDist / 22));
    const spanX = Math.min(2600, farDist * Math.tan(halfX) + 240);
    const i0 = Math.floor((cam.x - spanX) / S),          i1 = Math.ceil((cam.x + spanX) / S);
    const k0 = Math.floor((cam.z + nearDist - S) / S),   k1 = Math.ceil((cam.z + farDist) / S);
    for (let i = i0; i < i1; i++) {
      for (let k = k0; k < k1; k++) {
        const n = hash(i, k, 31);
        const field = [104 + n * 44, 116 + n * 40, 80 + n * 34];
        const hard  = [150 + n * 22, 152 + n * 20, 152 + n * 20];
        const c = field.map((f, j) => Math.round(f + (hard[j] - f) * tarmac));
        quad(faces, v,
          [[i * S, 0, k * S], [(i + 1) * S, 0, k * S], [(i + 1) * S, 0, (k + 1) * S], [i * S, 0, (k + 1) * S]],
          `rgb(${c[0]},${c[1]},${c[2]})`);
      }
    }

    /* Apron markings. Purely compositional: the final framing leaves roughly a
       third of the frame as ground in front of the building, and an unbroken
       field of flat colour there reads as an unfinished render rather than a
       yard. These also give the eye something to measure the perspective
       against, which is what sells the space as three-dimensional. */
    if (tarmac > 0.05) {
      const mark = `rgba(232,232,228,${(0.42 * tarmac).toFixed(3)})`;
      const yardZ = HERO.z - HERO.d / 2;
      /* bay lines running away from the building face */
      for (let i = -5; i <= 5; i++) {
        const x = HERO.x + i * 7.5;
        quad(faces, v, [[x - 0.16, 0.02, yardZ - 34], [x + 0.16, 0.02, yardZ - 34],
                        [x + 0.16, 0.02, yardZ - 12], [x - 0.16, 0.02, yardZ - 12]], mark);
      }
      /* kerb line parallel to the elevation */
      quad(faces, v, [[HERO.x - 46, 0.02, yardZ - 10.4], [HERO.x + 46, 0.02, yardZ - 10.4],
                      [HERO.x + 46, 0.02, yardZ - 10.0], [HERO.x - 46, 0.02, yardZ - 10.0]], mark);
    }

    for (const s of sheds) box(faces, v, s, 196 * s.tone);
    box(faces, v, HERO, 214);

    /* painter's algorithm: far first */
    faces.sort((a, b) => b.depth - a.depth);
    for (const f of faces) {
      ctx.fillStyle = f.fill;
      ctx.beginPath();
      ctx.moveTo(f.p[0].x, f.p[0].y);
      for (let i = 1; i < f.p.length; i++) ctx.lineTo(f.p[i].x, f.p[i].y);
      ctx.closePath();
      ctx.fill();
    }

    drawHeroDetail(v);

    /* CLOUD EXIT.
       Act 2 ends inside cloud on a flat #D6DADE white-out. Act 3's first frame
       is a steep look-down with the horizon off the top of the screen, so
       without this the journey cuts straight from flat white to a full frame
       of green field — the one hard cut in an otherwise continuous camera.
       Holding the hand-off colour over the opening and dissolving it out reads
       as dropping through the cloud base, which is where this act starts
       anyway. */
    const exit = 1 - Math.min(1, progress / 0.16);
    if (exit > 0) {
      ctx.globalAlpha = exit * exit * (3 - 2 * exit);
      ctx.fillStyle = SKY_COLOR;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
  }

  /* Doors, plinth and cladding seams, drawn in world space on the hero's front
     face so they sit in correct perspective instead of being pasted onto a
     screen-space rectangle. Only worth drawing once we are close enough to
     read them. */
  function drawHeroDetail(v) {
    const t = Math.max(0, Math.min(1, (progress - 0.62) / 0.3));
    if (t <= 0) return;
    const x0 = HERO.x - HERO.w / 2, z0 = HERO.z - HERO.d / 2;
    const face = (ax, ay, bx, by, fill) => {
      const pts = [[x0 + ax, ay, z0], [x0 + bx, ay, z0], [x0 + bx, by, z0], [x0 + ax, by, z0]];
      const p = [];
      for (const [px, py, pz] of pts) {
        const s = project(v, px, py, pz);
        if (!s) return;
        p.push(s);
      }
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(p[0].x, p[0].y);
      for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
      ctx.closePath();
      ctx.fill();
    };

    ctx.globalAlpha = t;
    face(0, 0, HERO.w, 1.6, '#9A9DA1');                    /* plinth */
    /* two roller doors, 5m wide, 5.5m high, on the front elevation */
    face(14, 1.6, 19, 7.1, '#4B4E53');
    face(40, 1.6, 45, 7.1, '#4B4E53');
    /* cladding seams */
    for (let i = 1; i < 5; i++) {
      const y = 1.6 + (HERO.h - 1.6) * (i / 5);
      face(0, y, HERO.w, y + 0.12, 'rgba(150,152,156,0.55)');
    }
    ctx.globalAlpha = 1;
  }

  const ro = new ResizeObserver(() => { resize(); draw(); });
  ro.observe(canvas);
  resize();

  return {
    setProgress(p) { progress = Math.max(0, Math.min(1, p)); },
    render() { draw(); },
    /* Re-measure on demand. The observer is asynchronous, and this layer gets
       flipped out of display:none the moment its act begins — the first frame
       after that reveal would otherwise draw against stale dimensions. */
    resize() { resize(); },
    /* Where the hero building actually lands on screen at the end of the act,
       MEASURED from the projection rather than declared. Act 4 opens on this,
       so it has to be whatever the camera really produces. */
    get finalRect() {
      const v = makeView(camAt(1));
      const xs = [], ys = [];
      for (const dx of [-1, 1]) for (const dy of [0, 1]) for (const dz of [-1, 1]) {
        const s = project(v, HERO.x + dx * HERO.w / 2, dy * HERO.h, HERO.z + dz * HERO.d / 2);
        if (s) { xs.push(s.x); ys.push(s.y); }
      }
      if (!xs.length) return null;
      return {
        left:   +(Math.min(...xs) / w).toFixed(3),
        right:  +(Math.max(...xs) / w).toFixed(3),
        top:    +(Math.min(...ys) / h).toFixed(3),
        bottom: +(Math.max(...ys) / h).toFixed(3),
      };
    },
    destroy() { ro.disconnect(); },
  };
}
