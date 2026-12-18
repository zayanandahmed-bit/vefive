/**
 * VEFIVE — ACT 7, DEPARTURE
 *
 * One vehicle pulls out of the bay, through the right-hand roller door and
 * away down the access road. The camera follows it out, then breaks off and
 * climbs, handing Act 8 an aerial with the truck already running below.
 *
 * PITCH IS DERIVED HERE, NOT KEYFRAMED
 * Every act so far keyframes pitch, because the subject is static and the
 * camera's job is a designed move. This act's subject MOVES, and by the end the
 * camera is 30m up and 60m back — a keyframed angle that was right for one
 * position is wrong for the next, and the truck slides out of frame. So pitch
 * is computed each frame from the camera and the truck: the vehicle stays
 * framed no matter how the position keys are tuned afterwards.
 *
 * The two tracks are deliberately independent. The truck's path is a vehicle
 * doing a plausible thing; the camera's path is a camera doing a cinematic
 * thing. Tying the camera rigidly to the truck gives a video-game chase cam.
 */

import {
  DEG, clamp01, lerp, sampleTrack, makeView, focalFor, quad, box, paint, shade, SHADE,
} from './gfx3d.js?v=2';
import { HERO, DOORS, DOOR_H, BAY_X, BAY_Z, emitTruck, emitShell, emitRacking } from './fleet.js?v=1';

const DEFAULTS = { fovY: 52 * DEG, near: 0.5, maxDpr: 1.25 };

const SKY = '#D6DADE';

/* The vehicle that leaves. It starts in the right-hand bay and drifts a metre
   and a half across as it lines up on the door — which is what a driver does,
   and which stops the exit reading as a rail. */
const TRUCK_PATH = [
  { at: 0.00, x: 18,   z:   9 },
  { at: 0.20, x: 17.6, z:   2 },
  { at: 0.42, x: 16.2, z: -18 },   /* in the doorway */
  { at: 0.62, x: 16,   z: -40 },   /* out on the apron */
  { at: 1.00, x: 13,   z: -150 },  /* away down the access road */
];

/* The camera trails it out, then breaks off and climbs. */
/* THE CAMERA MUST NOT SHARE SPACE WITH THE TRUCK.
   The first pass tracked the vehicle out through the door on nearly the same
   line, and around the halfway mark the camera ended up a metre above the body
   and three metres to its side — so the shot became the truck's own roof,
   filling the entire frame as a flat pale plane. Diagnosed by sampling the
   canvas: the mystery colour was rgb(236,236,240), which is exactly the body's
   top-face shade.
   The camera now holds wide and low while the vehicle passes on its right,
   THEN follows and climbs. Lateral separation is ~8m throughout the pass. */
const CAM = [
  { at: 0.00, x:   9, y:  3.6, z:   -6 },   /* Act 6's last frame */
  { at: 0.30, x:   9, y:  3.6, z:   -9 },   /* holds; the truck goes by on the right */
  { at: 0.55, x:  11, y:  5.0, z:  -20 },   /* picks it up and follows out */
  { at: 0.75, x:  14, y: 13,   z:  -44 },   /* lifting off the apron */
  { at: 1.00, x:  20, y: 36,   z: -102 },   /* climbing away, handing to Act 8 */
];

export function initDeparture(canvas, opts = {}) {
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

  /* Front elevation, drawn in pieces so the door openings are real holes. In
     this act every door is already up — the building has been open since Act 5. */
  function exterior(faces, v) {
    const z0 = HERO.z - HERO.d / 2;
    const x0 = HERO.x - HERO.w / 2, x1 = HERO.x + HERO.w / 2;
    const wall = shade(214, SHADE.front);
    box(faces, v, HERO, 214);

    const seg = (a, b, yb, yt, fill) =>
      quad(faces, v, [[a, yb, z0 - 0.02], [b, yb, z0 - 0.02],
                      [b, yt, z0 - 0.02], [a, yt, z0 - 0.02]], fill);

    let cursor = x0;
    for (const d of DOORS) {
      seg(cursor, d.cx - d.w / 2, 0, HERO.h, wall);
      seg(d.cx - d.w / 2, d.cx + d.w / 2, DOOR_H, HERO.h, wall);
      seg(d.cx - d.w / 2, d.cx + d.w / 2, 0, DOOR_H, '#2A2D31');   /* open */
      cursor = d.cx + d.w / 2;
    }
    seg(cursor, x1, 0, HERO.h, wall);
    seg(x0, x1, 0, 1.6, '#9A9DA1');
  }

  /* Apron, access road and a hint of the estate, so climbing away has somewhere
     to climb away from. */
  function ground(faces, v, cam) {
    const yardZ = HERO.z - HERO.d / 2;
    quad(faces, v, [[-300, 0, yardZ - 400], [300, 0, yardZ - 400],
                    [300, 0, yardZ], [-300, 0, yardZ]], '#9DA1A4');

    const mark = 'rgba(232,232,228,0.42)';
    for (let i = -5; i <= 5; i++) {
      const x = HERO.x + i * 7.5;
      quad(faces, v, [[x - 0.16, 0.02, yardZ - 34], [x + 0.16, 0.02, yardZ - 34],
                      [x + 0.16, 0.02, yardZ - 12], [x - 0.16, 0.02, yardZ - 12]], mark);
    }
    /* the road the truck leaves on */
    quad(faces, v, [[8, 0.03, yardZ - 380], [22, 0.03, yardZ - 380],
                    [22, 0.03, yardZ - 20], [8, 0.03, yardZ - 20]], '#8E9295');
    for (let i = 0; i < 24; i++) {
      const z = yardZ - 30 - i * 14;
      quad(faces, v, [[14.8, 0.05, z], [15.2, 0.05, z], [15.2, 0.05, z - 6], [14.8, 0.05, z - 6]], mark);
    }
    /* neighbouring units, only worth drawing once we are outside and high */
    if (cam.y > 6) {
      for (let i = 0; i < 10; i++) {
        const side = i % 2 ? 1 : -1;
        box(faces, v, {
          x: side * (58 + (i % 3) * 26), z: yardZ - 60 - i * 46,
          w: 44 + (i % 4) * 9, d: 30, h: 8 + (i % 3) * 2,
        }, 198);
      }
    }
  }

  function draw() {
    if (w <= 0 || h <= 0) return;
    const p = progress;
    const cam = sampleTrack(CAM, p);
    const tk  = sampleTrack(TRUCK_PATH, p);

    /* Pitch that keeps the truck in frame: the angle down from the camera to
       roughly cab height, softened so the horizon is not pinned dead centre. */
    const dx = tk.x - cam.x, dz = tk.z - cam.z;
    const flat = Math.max(4, Math.hypot(dx, dz));
    cam.pitch = Math.atan2(cam.y - 2.4, flat) * 0.92;

    const v = makeView(cam, tk, w, h, focal, cfg.near);

    ctx.fillStyle = SKY;
    ctx.fillRect(0, 0, w, h);
    const horizonY = h / 2 - Math.tan(cam.pitch) * focal;
    if (horizonY < h) {
      ctx.fillStyle = '#9DA1A4';
      ctx.fillRect(0, Math.max(0, horizonY), w, h - Math.max(0, horizonY));
    }

    const faces = [];
    const inside = cam.z > HERO.z - HERO.d / 2;

    if (inside) {
      emitShell(faces, v);
      emitRacking(faces, v);
    } else {
      /* Outside, the shell must NOT be drawn. Its roof and floor span the whole
         building, so from the apron they project as enormous planes whose
         average depth beats the front wall's — the painter's sort puts them in
         front of the elevation and the shot becomes a pale wedge filling the
         frame. The open doors read as dark openings on their own. */
      ground(faces, v, cam);
      exterior(faces, v);
    }

    /* the four that stay put — only visible from inside */
    if (inside) for (const bx of BAY_X) if (bx !== 18) emitTruck(faces, v, bx, BAY_Z);
    /* and the one that goes */
    emitTruck(faces, v, tk.x, tk.z);

    paint(ctx, faces);

    /* Act 6 ends on a bright interior and this act starts there; the exposure
       settles as we come back out into overcast daylight. */
    const carry = 1 - clamp01(p / 0.14);
    if (carry > 0) {
      ctx.globalAlpha = carry * 0.34;
      ctx.fillStyle = '#FFFFFF';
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
    /* Act 8 opens on the truck already running — it needs to know where. */
    get truckAt1() { return sampleTrack(TRUCK_PATH, 1); },
    destroy() { ro.disconnect(); },
  };
}
