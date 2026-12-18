/**
 * VEFIVE — ACT 6, INSIDE THE BUILDING
 *
 * A lateral tracking shot across the loading bay: five 18-tonne curtainside
 * rigids nose-out toward the doors, racking behind them, stat counters running
 * over the top. The camera continues from exactly where Act 5 left it, so the
 * whole thing is still one move.
 *
 * WHY THE CAMERA TARGET IS KEYFRAMED HERE AND NOWHERE ELSE
 * Every act up to now points the camera at one fixed subject, so gfx3d derives
 * yaw from a constant. This act is a REVEAL — the subject is a row, not a
 * point, and the camera has to pan across it as it dollies. So the target gets
 * its own track and the yaw follows it. Keeping the target fixed would swing
 * the row through frame as the camera slid past, which reads as the building
 * rotating rather than the camera moving.
 *
 * FLEET GEOMETRY IS TO SCALE
 * An 18-tonne curtainside rigid is about 9.5m long, 2.55m wide and 4.0m to the
 * top of the body — those are the numbers below. It matters because the trucks
 * share a frame with 9.5m racking and a 14m building, and anything eyeballed
 * would immediately look like a toy parked next to real architecture.
 */

import {
  DEG, hash, smooth, clamp01, lerp, sampleTrack,
  makeView, project, focalFor, shade, quad, box, paint, SHADE,
} from './gfx3d.js?v=2';
import { HERO, BAY_X, BAY_Z, emitTruck, emitShell, emitRacking, ORANGE } from './fleet.js?v=1';

const DEFAULTS = { fovY: 52 * DEG, near: 0.5, maxDpr: 1.25 };

/* Continues from Act 5's final key (0, 5.5, -13). Dollies right and settles
   low, ending framed on the truck Act 7 will follow out of the door. */
/* Held further back than the first pass. Running the dolly out to x = 14 and
   looking further right still put the camera BESIDE the end of the row: the
   last truck went head-on, the rest fell out of frame left, and the right half
   of the shot was bare wall. Staying back keeps three or four vehicles in
   frame the whole way and still arrives on the one Act 7 follows out. */
const CAM = [
  { at: 0.00, x:   0, y: 5.5, z: -16, pitch: -1 * DEG },
  { at: 0.32, x: -14, y: 4.6, z:  -9, pitch:  1 * DEG },
  { at: 0.72, x:   0, y: 4.2, z:  -7, pitch:  1 * DEG },
  { at: 1.00, x:   9, y: 3.9, z:  -6, pitch:  1 * DEG },
];

/* Where the camera is looking. Leads the dolly so the row sweeps rather than
   swings. */
const TARGET = [
  { at: 0.00, x:   0, z: 22 },
  { at: 0.30, x:  -9, z:  9 },
  { at: 0.72, x:   3, z:  9 },
  { at: 1.00, x:  15, z:  9 },
];

export function initInterior(canvas, opts = {}) {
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

  function draw() {
    if (w <= 0 || h <= 0) return;
    const p = progress;
    const cam = sampleTrack(CAM, p);
    const tgt = sampleTrack(TARGET, p);
    const v = makeView(cam, tgt, w, h, focal, cfg.near);

    /* Interior daylight: bright, even, slightly cool. Blown-out white is the
       plan's word for it, but a literal white background removes every depth
       cue in the room, so the walls carry a little value separation. */
    ctx.fillStyle = '#E9EAEB';
    ctx.fillRect(0, 0, w, h);

    const faces = [];
    emitShell(faces, v);

    /* bay markings under each vehicle */
    for (const bx of BAY_X) {
      for (const sx of [-1, 1]) {
        quad(faces, v, [
          [bx + sx * 1.7 - 0.06, 0.01, BAY_Z - 5.2], [bx + sx * 1.7 + 0.06, 0.01, BAY_Z - 5.2],
          [bx + sx * 1.7 + 0.06, 0.01, BAY_Z + 4.4], [bx + sx * 1.7 - 0.06, 0.01, BAY_Z + 4.4],
        ], 'rgba(176,104,44,0.62)');
      }
    }

    emitRacking(faces, v);

    for (const bx of BAY_X) emitTruck(faces, v, bx, BAY_Z);

    paint(ctx, faces);

    /* Act 5 hands over mid-bloom; fading the last of it out here rather than
       cutting keeps the exposure continuous across the act boundary. */
    const carry = 1 - clamp01(p / 0.10);
    if (carry > 0) {
      ctx.globalAlpha = carry * 0.30;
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
    destroy() { ro.disconnect(); },
  };
}
