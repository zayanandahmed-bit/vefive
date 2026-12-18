/**
 * VEFIVE — THE WORLD AND THE FLEET
 *
 * Shared scene constants and the vehicle emitter. Acts 3 to 8 all stand in the
 * same building on the same patch of ground, so the building's dimensions and
 * the truck's dimensions live in ONE place. Copying `HERO` into a third module
 * is how a warehouse ends up 52m wide in one act and 70m in the next, and the
 * whole journey only works because it is provably the same building.
 */

import { quad, box } from './gfx3d.js?v=2';

/* The unit. Metres. Chosen in Act 3 for framing reasons — see estate.js. */
export const HERO = { x: 0, z: 0, w: 52, d: 38, h: 14 };

/* Roller doors on the front elevation. The centre one exists because the
   camera drives through it in Act 5 and a truck drives out of the right-hand
   one in Act 7. */
export const DOORS = [
  { cx: -16, w: 8 },
  { cx:   0, w: 12 },
  { cx:  16, w: 8 },
];
export const DOOR_H = 7.6;

/* Five vehicles, nose-out toward the doors. */
export const BAY_X = [-18, -9, 0, 9, 18];
export const BAY_Z = 9;

/* An 18-tonne curtainside rigid: ~9.5m long, 2.55m wide, ~4m to the top of the
   body. Real numbers, because these share frames with 9.5m racking and a 14m
   building and anything eyeballed reads as a toy. */
export const TRUCK = {
  bodyW: 2.55, bodyD: 7.4, bodyH: 2.9, bodyY: 1.15,
  cabW:  2.5,  cabD:  2.2, cabH:  2.5, cabY:  0.55,
  wheelR: 0.52,
};

export const ORANGE = '#C2551F';

/**
 * One vehicle at (x, z), nose pointing at -Z.
 *
 * Boxes rather than a mesh: at every distance these are seen from, the
 * silhouette is the entire read — tall body, lower cab set forward, wheels
 * breaking the ground line. A mesh would cost an asset pipeline to deliver the
 * same handful of pixels.
 */
export function emitTruck(faces, v, x, z) {
  const T = TRUCK;

  box(faces, v, { x, z, w: T.bodyW, d: T.bodyD, h: T.bodyH, y: T.bodyY }, 236);

  /* curtain panels, a hair proud of the side, so the body reads as fabric over
     a frame rather than one flat slab */
  for (let s = 0; s < 3; s++) {
    const zz = z - T.bodyD / 2 + 1.2 + s * 2.4;
    for (const sx of [-1, 1]) {
      quad(faces, v, [
        [x + sx * (T.bodyW / 2 + 0.02), T.bodyY + 0.2, zz],
        [x + sx * (T.bodyW / 2 + 0.02), T.bodyY + 0.2, zz + 1.9],
        [x + sx * (T.bodyW / 2 + 0.02), T.bodyY + T.bodyH - 0.2, zz + 1.9],
        [x + sx * (T.bodyW / 2 + 0.02), T.bodyY + T.bodyH - 0.2, zz],
      ], 'rgba(0,0,0,0.05)');
    }
  }

  const cz = z - T.bodyD / 2 - T.cabD / 2 - 0.1;
  box(faces, v, { x, z: cz, w: T.cabW, d: T.cabD, h: T.cabH, y: T.cabY }, 208);

  /* windscreen */
  quad(faces, v, [
    [x - T.cabW / 2 + 0.15, T.cabY + T.cabH - 1.05, cz - T.cabD / 2 - 0.02],
    [x + T.cabW / 2 - 0.15, T.cabY + T.cabH - 1.05, cz - T.cabD / 2 - 0.02],
    [x + T.cabW / 2 - 0.15, T.cabY + T.cabH - 0.15, cz - T.cabD / 2 - 0.02],
    [x - T.cabW / 2 + 0.15, T.cabY + T.cabH - 0.15, cz - T.cabD / 2 - 0.02],
  ], '#3A4046');

  /* chassis band — grounds the vehicle without needing a shadow pass */
  box(faces, v, { x, z: z - 0.6, w: T.bodyW - 0.25, d: T.bodyD + 2.2, h: 0.55, y: 0.6 }, 96);

  for (const wz of [cz + 0.2, z + 1.0, z + 2.9]) {
    for (const sx of [-1, 1]) {
      box(faces, v, {
        x: x + sx * (T.bodyW / 2 - 0.12), z: wz,
        w: 0.34, d: T.wheelR * 2, h: T.wheelR * 2, y: 0,
      }, 74);
    }
  }
}

/** The shell: floor, back wall, side walls, roof. */
export function emitShell(faces, v) {
  const zB = HERO.z + HERO.d / 2, zF = HERO.z - HERO.d / 2;
  const x0 = HERO.x - HERO.w / 2, x1 = HERO.x + HERO.w / 2;
  quad(faces, v, [[x0, 0, zF], [x1, 0, zF], [x1, 0, zB], [x0, 0, zB]], '#CBCFD1');
  quad(faces, v, [[x0, 0, zB], [x1, 0, zB], [x1, HERO.h, zB], [x0, HERO.h, zB]], '#BDC1C4');
  quad(faces, v, [[x0, 0, zF], [x0, 0, zB], [x0, HERO.h, zB], [x0, HERO.h, zF]], '#B7BBBE');
  quad(faces, v, [[x1, 0, zF], [x1, 0, zB], [x1, HERO.h, zB], [x1, HERO.h, zF]], '#B7BBBE');
  quad(faces, v, [[x0, HERO.h, zF], [x1, HERO.h, zF], [x1, HERO.h, zB], [x0, HERO.h, zB]], '#F2F3F3');
}

/** Racking runs, either side of the central aisle. */
export function emitRacking(faces, v) {
  const x0 = HERO.x - HERO.w / 2, x1 = HERO.x + HERO.w / 2;
  for (const rx of [x0 + 7, x1 - 13]) {
    for (let bay = 0; bay < 2; bay++) {
      const rz = BAY_Z + 8 + bay * 8.5;
      box(faces, v, { x: rx,     z: rz, w: 0.45, d: 0.45, h: 9.5 }, 186);
      box(faces, v, { x: rx + 6, z: rz, w: 0.45, d: 0.45, h: 9.5 }, 186);
      for (const bh of [3.1, 6.2, 9.2]) {
        quad(faces, v, [[rx, bh, rz], [rx + 6, bh, rz], [rx + 6, bh - 0.28, rz], [rx, bh - 0.28, rz]], ORANGE);
      }
    }
  }
}
