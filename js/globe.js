/**
 * VEFIVE — ACT 1 GLOBE
 *
 * Canvas 2D orthographic dot globe. No Three.js, no WebGL, no CDN.
 *
 * Why 2D and not WebGL: this globe is a single static camera looking at one
 * hemisphere. There is no lighting model, no texture, no depth buffer to earn
 * back the cost of a GL context. ~7k fillRects per frame runs at 60fps and the
 * whole act ships in ~28KB instead of ~600KB of Three.
 *
 * The one non-obvious rule of this file: brightness falls off with angular
 * distance from the UK in GLOBE space, not screen space. The falloff is bolted
 * to the geography, so the British Isles stay lit as the sphere turns and the
 * rest of the world sits near the floor value. That is the act's whole idea —
 * "UK-centric, not equatorial" — and it stops working the moment this is
 * measured from the screen centre instead.
 */

import { LAND_MASK_W, LAND_MASK_H, LAND_MASK_SRC } from './data/land-mask.js';

const DEG = Math.PI / 180;

/* The depot. Everything geographic in Act 1 radiates from here. */
export const DEPOT = { lon: -0.9027, lat: 52.2405, name: 'NORTHAMPTON' };

/* Destinations for the domestic arcs. Real coordinates — the arc geometry is
   great-circle, so wrong coordinates would visibly bend wrong. */
const CITIES = [
  { lon: -0.1276, lat: 51.5072, name: 'LONDON'     },
  { lon: -2.2426, lat: 53.4808, name: 'MANCHESTER' },
  { lon: -1.5491, lat: 53.8008, name: 'LEEDS'      },
  { lon: -3.1883, lat: 55.9533, name: 'EDINBURGH'  },
  { lon: -1.8904, lat: 52.4862, name: 'BIRMINGHAM' },
  { lon: -2.5879, lat: 51.4545, name: 'BRISTOL'    },
  { lon: -4.2518, lat: 55.8642, name: 'GLASGOW'    },
  { lon:  1.2974, lat: 52.6309, name: 'NORWICH'    },
  { lon: -3.1791, lat: 51.4816, name: 'CARDIFF'    },
  { lon: -1.4044, lat: 50.9097, name: 'SOUTHAMPTON'},
];

const DEFAULTS = {
  /* Fibonacci-sphere candidate count. Land keeps ~29% of these. */
  points:      30000,
  /* Candidates for the dense UK pass, spread over a 9-degree spherical CAP
     centred on the British Isles — not over the whole globe and then filtered.
     The bbox is 0.22% of the sphere, so a global pass would need ~1.8 million
     candidates to put 4,000 dots on Britain. The cap gets there with 15,000. */
  ukPoints:    30000,
  ukCap:       9 * Math.PI / 180,
  dot:         1.45,    /* CSS px at the sub-solar point; shrinks toward the limb */
  ukDot:       1.55,
  /* Idle motion is an OSCILLATION, not a rotation. Act 1's whole premise is
     that the UK is the subject; a constant spin turns the planet's back on it
     within half a minute. This drifts +/- swing either side of the opening
     orientation and never loses the subject. It fades out as the scroll takes
     over — two things moving the camera at once reads as drift, not intent. */
  swing:       7 * Math.PI / 180,
  /* Radians of phase per SECOND, not per frame. Frame-counted animation runs
     at double speed on a 120Hz display and half speed on a 30Hz one — the idle
     drift, the depot pulse and the arc pulses were all doing exactly that. */
  swingSpeed:  0.13,

  /* THE ACT 1 CAMERA MOVE.
     At rest we are parked off the Atlantic, looking at the planet three-quarter
     on: Europe and Africa carry the frame and the UK sits up and to the left,
     lit but oblique. Scrolling tilts the globe onto the UK and pushes in at the
     same time, so the act ends looking straight down at the British Isles with
     the camera already committed to the descent Act 2 completes.

     Starting UK-facing would waste the move — there would be nothing to tilt
     TO, and the dive into Act 2 would begin from a static frame. */
  fromView:    { lon: -38, lat: 14 },
  toView:      { lon: DEPOT.lon, lat: DEPOT.lat },
  zoom:        3.4,     /* radius multiplier at the end of the act */
  tilt:        9 * DEG, /* how far above centre the target sits at rest — the
                           move drives this to 0 as it locks on */
  /* The globe drifts to screen centre as it locks on, so the descent that
     follows starts from the middle of the frame rather than off to one side. */
  centerTo:    { x: 0.5, y: 0.46 },
  falloff:     44 * DEG,/* sigma of the brightness bell, angular */
  floor:       0.16,    /* the rest of the world never goes fully black */
  radiusRatio: 0.40,    /* sphere radius as a fraction of viewport height */
  /* Arc stand-off, in radii. Proportional to span with a floor: a flat
     multiplier that suits an intercontinental arc leaves a Northampton-to-
     Birmingham hop lying inside the landmass, invisible. These are domestic
     routes on a globe — the floor is what makes them read at all. */
  arcLiftBase: 0.022,
  arcLiftSpan: 0.55,
  /* Sphere centre in viewport fractions. Pushed right and up so the headline
     block on the left sits on clean black — the globe is the backdrop, it does
     not get to compete with the H1. */
  center:      { x: 0.76, y: 0.50 },
  /* Backing-store resolution cap. The globe is a field of ~1.5px dots, so 1.5x
     keeps them crisp while cutting 44% of the pixels a retina display would
     otherwise rasterise AND upload to the compositor every single frame. */
  maxDpr:      1.5,
};

/* Where the world pass stops and the dense pass takes over. Generous — includes
   Shetland and the Scillies so nothing clips at the seam. */
const UK = { w: -11.0, e: 2.6, s: 49.5, n: 61.2 };

/* Centre of the dense cap: roughly the centroid of the British Isles, not the
   depot, so Shetland and Cornwall are equidistant from the cap edge. */
const UK_CENTRE = { lon: -4.0, lat: 54.6 };

const COLOR = {
  land:   '253,253,253',
  uk:     '253,253,253',
  arc:    '255,90,31',    /* --secondary */
  ocean:  '#14161A',
  limb:   '27,52,255',    /* --primary, motion only — this is the atmosphere */
};

export function initGlobe(canvas, opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const ctx = canvas.getContext('2d', { alpha: true });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let dpr = 1, w = 0, h = 0, cx0 = 0, cy0 = 0, R0 = 0;
  let points = [], ukPointsArr = [], arcs = [];
  let ready = false, time = 0;

  /* persistent draw scratch — see the note in draw() */
  const BUCKETS = 7;
  const bins = Array.from({ length: BUCKETS }, () => []);
  let spinOffset = 0, progress = 0;

  /* ── geometry helpers ─────────────────────────────────────────────── */

  const toVec = (lon, lat) => {
    const p = lat * DEG, l = lon * DEG;
    const c = Math.cos(p);
    return { x: c * Math.sin(l), y: Math.sin(p), z: c * Math.cos(l) };
  };

  const cross = (a, b) => ({
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  });
  const norm = (a) => {
    const m = Math.hypot(a.x, a.y, a.z) || 1;
    return { x: a.x / m, y: a.y / m, z: a.z / m };
  };

  const depotVec     = toVec(DEPOT.lon, DEPOT.lat);
  const ukCentreVec  = toVec(UK_CENTRE.lon, UK_CENTRE.lat);

  const angBetween = (a, b) =>
    Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z)));

  /* Angular distance from the depot, used for the brightness bell. */
  const angFromDepot = (v) => angBetween(v, depotVec);

  /* ── land sampling ────────────────────────────────────────────────── */

  function buildFrom(maskData) {
    const isLand = (lon, lat) => {
      const mx = ((lon + 180) / 360 * LAND_MASK_W) | 0;
      const my = ((90 - lat) / 180 * LAND_MASK_H) | 0;
      if (mx < 0 || my < 0 || mx >= LAND_MASK_W || my >= LAND_MASK_H) return false;
      return maskData[(my * LAND_MASK_W + mx) * 4] > 127;
    };

    /* Fibonacci sphere — even spacing, no pole clumping. A naive lat/lon grid
       piles dots at the poles and reads as a hairnet. */
    const GA = Math.PI * (3 - Math.sqrt(5));
    const world = [];
    for (let i = 0; i < cfg.points; i++) {
      const y = 1 - (i / (cfg.points - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const th = GA * i;
      const x = Math.cos(th) * r, z = Math.sin(th) * r;
      const lat = Math.asin(y) / DEG;
      const lon = Math.atan2(x, z) / DEG;
      if (!isLand(lon, lat)) continue;
      const v = { x, y, z };
      /* Carve out exactly the shape the dense pass fills — the same spherical
         CAP, tested the same way. Excluding a lat/lon bbox instead leaves the
         two passes disagreeing about where the boundary is: a crescent that
         neither pass covers, and a crescent both do. Under Act 2's push-in that
         mismatch resolves into a hard circular seam ringing the British Isles,
         which is the single most obviously-wrong thing on screen. */
      if (angBetween(v, ukCentreVec) < cfg.ukCap) continue;
      world.push({ v, a: bell(angFromDepot(v)) });
    }

    /* Dense UK pass — Fibonacci over a spherical cap, then rotated onto the
       British Isles. Even spacing, and the density is set by cap area rather
       than by how much of a global point cloud happens to land on Britain. */
    const uk = [];
    for (const v of fibCap(ukCentreVec, cfg.ukCap, cfg.ukPoints)) {
      const lat = Math.asin(Math.max(-1, Math.min(1, v.y))) / DEG;
      const lon = Math.atan2(v.x, v.z) / DEG;
      if (!isLand(lon, lat)) continue;
      /* Matching the geometry removes the hole; it does not remove the density
         STEP, because this pass is far denser than the world pass. Fading the
         outer rim lets one blend into the other instead of butting against it. */
      const t = angBetween(v, ukCentreVec) / cfg.ukCap;
      const fade = t < 0.82 ? 1 : Math.max(0, (1 - t) / 0.18);
      uk.push({ v, a: fade });
    }

    points = world;
    ukPointsArr = uk;
    arcs = CITIES.map((c, i) => ({
      pts: greatCircle(depotVec, toVec(c.lon, c.lat), 42),
      phase: i / CITIES.length,
      city: c,
    }));
    ready = true;
  }

  const bell = (d) => {
    const t = d / cfg.falloff;
    return cfg.floor + (1 - cfg.floor) * Math.exp(-t * t);
  };

  /* Evenly spaced points inside a spherical cap of half-angle `half` around
     `centre`. Built at the +Z pole, where a cap is just a band of z, then
     rotated into place through an orthonormal basis. */
  function fibCap(centre, half, n) {
    const GA = Math.PI * (3 - Math.sqrt(5));
    const zMin = Math.cos(half);
    /* any vector not parallel to the centre works as the seed for the basis */
    const seed = Math.abs(centre.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const u = norm(cross(seed, centre));
    const v = cross(centre, u);
    const out = [];
    for (let i = 0; i < n; i++) {
      const z = zMin + (1 - zMin) * (i / (n - 1));
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      const th = GA * i;
      const a = Math.cos(th) * r, b = Math.sin(th) * r;
      out.push({
        x: a * u.x + b * v.x + z * centre.x,
        y: a * u.y + b * v.y + z * centre.y,
        z: a * u.z + b * v.z + z * centre.z,
      });
    }
    return out;
  }

  const liftFor = (om) => cfg.arcLiftBase + cfg.arcLiftSpan * om;

  /* Slerp between two unit vectors, lifted off the sphere by a sine so the arc
     stands proud in the middle and lands flush at both ends. */
  function greatCircle(a, b, n) {
    const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
    const om = Math.acos(dot), so = Math.sin(om);
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      let x, y, z;
      if (so < 1e-6) { x = a.x; y = a.y; z = a.z; }
      else {
        const A = Math.sin((1 - t) * om) / so, B = Math.sin(t * om) / so;
        x = a.x * A + b.x * B; y = a.y * A + b.y * B; z = a.z * A + b.z * B;
      }
      const lift = 1 + Math.sin(t * Math.PI) * liftFor(om);
      out.push({ x: x * lift, y: y * lift, z: z * lift });
    }
    return out;
  }

  /* ── sizing ───────────────────────────────────────────────────────── */

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, cfg.maxDpr);
    const r = canvas.getBoundingClientRect();
    w = r.width; h = r.height;
    canvas.width = Math.ceil(w * dpr);
    canvas.height = Math.ceil(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx0 = w * cfg.center.x;
    cy0 = h * cfg.center.y;
    R0 = h * cfg.radiusRatio;
  }

  /* ── draw ─────────────────────────────────────────────────────────── */

  function project(v, ry, rx, R, cx, cy) {
    /* spin about Y, then tilt about X */
    const cosY = Math.cos(ry), sinY = Math.sin(ry);
    const x1 = v.x * cosY + v.z * sinY;
    const z1 = -v.x * sinY + v.z * cosY;
    const cosX = Math.cos(rx), sinX = Math.sin(rx);
    const y2 = v.y * cosX - z1 * sinX;
    const z2 = v.y * sinX + z1 * cosX;
    return { x: cx + x1 * R, y: cy - y2 * R, z: z2 };
  }

  function draw() {
    ctx.clearRect(0, 0, w, h);
    /* A zero-sized canvas (hidden act, display:none ancestor, pre-layout first
       paint) makes R0 zero, which turns the gradient's stop positions into NaN
       and throws out of the rAF loop — taking the whole globe down for good. */
    if (!ready || w <= 0 || h <= 0 || R0 <= 0) return;

    /* ── the camera ──────────────────────────────────────────────────────
       Everything here is linear in `progress`. Scrubbed motion is never eased —
       the easing law puts the ease on the SCROLL (Lenis), not on the thing the
       scroll drives. Easing both makes the move feel like it is fighting you.

       Tilt and push-in run on the same parameter deliberately: the globe turns
       onto the UK *while* closing on it, which is one camera move, not two. */
    /* Progress can run PAST 1: Act 2 keeps driving this globe while the
       atmosphere layer builds over it, so the descent stays one continuous
       camera rather than a cut. Only the ZOOM is allowed to keep going — the
       lock-on is finished at 1, and letting the rotation lerp overshoot would
       swing the camera straight back off the UK just as we arrive at it. */
    const p    = progress;
    const pRot = Math.min(1, p);
    const R    = R0 * (1 + (cfg.zoom - 1) * p);

    /* Y first, then X. Solving the X rotation for z=1 gives rx = target
       latitude; subtracting the tilt lands the target that many degrees ABOVE
       centre. Flipping this sign points the camera at the Arctic and the
       British Isles slide off the top of the sphere. */
    const lon = cfg.fromView.lon + (cfg.toView.lon - cfg.fromView.lon) * pRot;
    const lat = cfg.fromView.lat + (cfg.toView.lat - cfg.fromView.lat) * pRot;

    /* the idle swing fades out as the scroll move takes the wheel */
    const ry = -lon * DEG + spinOffset * (1 - pRot);
    const rx =  lat * DEG - cfg.tilt * (1 - pRot);

    /* and the sphere slides to centre frame as it locks on */
    const cx = cx0 + (w * cfg.centerTo.x - cx0) * pRot;
    const cy = cy0 + (h * cfg.centerTo.y - cy0) * pRot;

    /* How far in we are. Used for things that are OBJECTS in the scene — the
       depot pin, the route lines — which should get bigger as we approach.
       Capped so they do not swell into blobs by the end of the push-in. */
    const grow = Math.min(R / R0, 2.2);

    /* Land dots deliberately do NOT scale with the zoom.
       At the opening radius the UK's dot lattice is finer than the dots
       themselves, so Britain reads as a solid silhouette - the right read at
       ~100px wide. Holding dot size fixed while the sphere grows lets the
       lattice open up underneath them, so the landmass RESOLVES from a
       silhouette into a dot matrix as the camera closes in. Scaling them with R
       keeps the fill ratio constant and throws that away: Britain stays a white
       blob for the whole act and the approach reads as a flat zoom.
       The world pass gets a gentle, capped growth only so it does not shred
       into loose specks while it fades out. */
    const worldGrow = Math.min(1 + (R / R0 - 1) * 0.45, 1.9);

    /* Atmosphere first, sphere on top of it. A radial gradient fills its whole
       inner disc with stop 0, so trying to draw a rim by starting the gradient
       at 0.97R washes the entire globe in that colour. Drawing the halo
       underneath and letting the opaque sphere mask it is both correct and
       cheaper than compositing a ring. */
    const HALO = R * 1.26;
    const atm = ctx.createRadialGradient(cx, cy, 0, cx, cy, HALO);
    const rim = R / HALO;
    atm.addColorStop(0,          `rgba(${COLOR.limb},0.34)`);
    atm.addColorStop(rim,        `rgba(${COLOR.limb},0.34)`);
    atm.addColorStop(rim + 0.05, `rgba(${COLOR.limb},0.10)`);
    atm.addColorStop(1,          `rgba(${COLOR.limb},0)`);
    ctx.fillStyle = atm;
    ctx.beginPath(); ctx.arc(cx, cy, HALO, 0, 6.2832); ctx.fill();

    /* ocean body — opaque, so it masks the halo's interior */
    const body = ctx.createRadialGradient(cx - R * 0.4, cy - R * 0.45, R * 0.05, cx, cy, R * 1.05);
    body.addColorStop(0, '#1C1F26');
    body.addColorStop(1, COLOR.ocean);
    ctx.fillStyle = body;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.fill();

    /* World dots, bucketed by alpha to keep state changes down.
       The buckets are allocated ONCE and emptied per frame. Rebuilding seven
       arrays and pushing ~9k objects into them every frame is a steady stream
       of garbage, and the collector pays for it in exactly the pauses that read
       as the animation "sticking" for a moment. */
    for (const b of bins) b.length = 0;
    /* Cull before binning. Deep in the Act 2 push-in the sphere is many times
       the viewport, so the large majority of these project off screen — binning
       and then drawing them is pure waste at exactly the moment the frame is
       most expensive. */
    const M = 8;
    for (const p of points) {
      const s = project(p.v, ry, rx, R, cx, cy);
      if (s.z <= 0.02) continue;
      if (s.x < -M || s.y < -M || s.x > w + M || s.y > h + M) continue;
      const a = p.a * (0.35 + 0.65 * s.z);
      const b = Math.min(BUCKETS - 1, (a * BUCKETS) | 0);
      bins[b].push(s);
    }
    /* As the camera commits, the rest of the world gives up the frame. By the
       end of the act only Britain is left lit, which is the state Act 2's dive
       needs to open from. */
    const worldFade = 1 - pRot * 0.75;
    for (let b = 0; b < BUCKETS; b++) {
      if (!bins[b].length) continue;
      ctx.fillStyle = `rgba(${COLOR.land},${(((b + 0.5) / BUCKETS) * worldFade).toFixed(3)})`;
      for (const s of bins[b]) {
        const d = cfg.dot * worldGrow * (0.6 + 0.4 * s.z);
        ctx.fillRect(s.x - d / 2, s.y - d / 2, d, d);
      }
    }

    /* THE UK, WITH LEVEL OF DETAIL.
       The dense pass exists for the end of Act 2, where Britain fills the
       frame. In Act 1 it is about 57px tall, so all ~9,500 dots pile onto the
       same few hundred pixels — an order of magnitude of drawing that changes
       nothing on screen and costs most of the frame.

       SUBSAMPLE BY STRIDE, NEVER BY PREFIX.
       fibCap walks z monotonically from the cap rim to its centre, so the list
       is ordered by distance from the middle. Taking the first N points
       therefore returns an ANNULUS, not a sample of the cap: the rim is drawn,
       the centre is not, and a hole opens in the middle of the UK that seals
       itself as the zoom pushes the LOD back to 1. Striding keeps the full
       radial range and, because consecutive indices are a golden angle apart in
       azimuth, stays evenly spread rather than forming spokes. */
    const lod    = Math.max(0.16, Math.min(1, (R / R0) / 4));
    const stride = Math.max(1, Math.round(1 / lod));
    const shown  = 1 / stride;

    let curA = -1;
    for (let k = 0; k < ukPointsArr.length; k += stride) {
      const p = ukPointsArr[k];
      const s = project(p.v, ry, rx, R, cx, cy);
      if (s.z <= 0.02) continue;
      if (s.x < -M || s.y < -M || s.x > w + M || s.y > h + M) continue;
      const a = Math.round(p.a * 20) / 20;      /* bucket, to limit state changes */
      if (a !== curA) { curA = a; ctx.fillStyle = `rgba(${COLOR.uk},${a})`; }
      /* Dots grow slightly as the lattice thins, so a lower LOD still reads as
         a solid silhouette rather than a sparse stipple. */
      const d = cfg.ukDot * (0.6 + 0.4 * s.z) / Math.sqrt(shown);
      ctx.fillRect(s.x - d / 2, s.y - d / 2, d, d);
    }

    /* domestic arcs, with a pulse running depot → destination */
    const t = time * 0.36;
    ctx.lineCap = 'round';
    for (const arc of arcs) {
      const proj = arc.pts.map(v => project(v, ry, rx, R, cx, cy));
      /* an arc is only drawn where it is on the near side */
      ctx.lineWidth = 1.2 * grow;
      ctx.strokeStyle = `rgba(${COLOR.arc},0.42)`;
      strokeVisible(proj);

      const head = ((t + arc.phase) % 1);
      const i0 = Math.max(0, Math.floor((head - 0.16) * proj.length));
      const i1 = Math.min(proj.length, Math.ceil(head * proj.length));
      if (i1 - i0 > 1) {
        ctx.lineWidth = 2.2 * grow;
        ctx.strokeStyle = `rgba(${COLOR.arc},0.95)`;
        strokeVisible(proj.slice(i0, i1));
      }
    }

    /* depot pin — the one fixed point the whole site radiates from */
    const dp = project(depotVec, ry, rx, R, cx, cy);
    if (dp.z > 0) {
      const pulse = (Math.sin(time * 2.7) + 1) * 0.5;
      ctx.beginPath();
      ctx.arc(dp.x, dp.y, (3.5 + pulse * 7) * grow, 0, 6.2832);
      ctx.fillStyle = `rgba(${COLOR.arc},${0.28 * (1 - pulse)})`;
      ctx.fill();
      /* dark collar first — a 3px orange dot on a field of white dots reads as
         a stray pixel without it */
      ctx.beginPath();
      ctx.arc(dp.x, dp.y, 5.5 * grow, 0, 6.2832);
      ctx.fillStyle = COLOR.ocean;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(dp.x, dp.y, 3.2 * grow, 0, 6.2832);
      ctx.fillStyle = `rgb(${COLOR.arc})`;
      ctx.fill();
    }
  }

  function strokeVisible(proj) {
    ctx.beginPath();
    let pen = false;
    for (const s of proj) {
      if (s.z <= 0) { pen = false; continue; }
      if (!pen) { ctx.moveTo(s.x, s.y); pen = true; }
      else ctx.lineTo(s.x, s.y);
    }
    ctx.stroke();
  }

  /* ── loop ─────────────────────────────────────────────────────────── */


  const ro = new ResizeObserver(() => { resize(); draw(); });
  ro.observe(canvas);

  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = LAND_MASK_W; c.height = LAND_MASK_H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    buildFrom(g.getImageData(0, 0, LAND_MASK_W, LAND_MASK_H).data);
    draw();
  };
  img.src = LAND_MASK_SRC;

  resize();

  return {
    /* 0 → 1 across Act 1's scroll. Act 2 takes over from 1. */
    setProgress(p) { progress = p; },
    /* Draw one frame. `now` is a timestamp in ms (the rAF argument). There is
       no internal loop — the page's single scroll driver calls this, so every
       layer on screen is guaranteed to be rendering the same moment. */
    render(now = 0) {
      time = now / 1000;
      spinOffset = reduced ? 0 : Math.sin(time * cfg.swingSpeed) * cfg.swing;
      draw();
    },
    get stats() { return { world: points.length, uk: ukPointsArr.length }; },
    /* Camera state, for checking what the act is actually doing rather than
       what it was meant to do. */
    get camera() {
      const R = R0 * (1 + (cfg.zoom - 1) * progress);
      const lod = Math.max(0.16, Math.min(1, (R / R0) / 4));
      return { progress, R0, R, lod, stride: Math.max(1, Math.round(1 / lod)),
               w, h, cx0, cy0, ready };
    },
    destroy() { ro.disconnect(); },
  };
}
