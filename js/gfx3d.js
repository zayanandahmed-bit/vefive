/**
 * VEFIVE — SHARED 3D CORE
 *
 * The projection, geometry emitters and depth sort used by every 3D act.
 * Extracted from estate.js once a second act (the warehouse) needed the same
 * camera: two copies of a perspective transform is two places for the pitch
 * sign to drift, and a camera that disagrees between acts breaks the one thing
 * this whole journey is selling — that it is a single continuous move.
 *
 * COORDINATE SYSTEM (shared by all acts)
 *   +X right, +Y up, +Z forward, away from the camera. Ground plane at Y = 0.
 *   Units are metres.
 */

export const DEG = Math.PI / 180;

/* Deterministic hash. The `>>>` shifts and Math.imul are load-bearing: with an
   arithmetic `>>`, bit 31 XORs with itself and the output silently caps at 0.5.
   That bug produced completely empty cloud sprites in descent.js. */
export function hash(x, y, seed) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export const smooth = (t) => t * t * (3 - 2 * t);
export const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
export const lerp = (a, b, t) => a + (b - a) * t;

/* Sample a keyframe track. Keys are {at, ...numbers}; every numeric field is
   interpolated, so a track can carry position, angle, or anything else. */
export function sampleTrack(keys, p) {
  let lo = keys[0], hi = keys[keys.length - 1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (p >= keys[i].at && p <= keys[i + 1].at) { lo = keys[i]; hi = keys[i + 1]; break; }
  }
  if (p <= keys[0].at) { lo = hi = keys[0]; }
  if (p >= keys[keys.length - 1].at) { lo = hi = keys[keys.length - 1]; }
  const span = (hi.at - lo.at) || 1;
  const t = smooth(clamp01((p - lo.at) / span));
  const out = {};
  for (const k in lo) if (k !== 'at') out[k] = lerp(lo[k], hi[k], t);
  return out;
}

/**
 * Build the per-frame view. `target` is what the camera points at — yaw is
 * DERIVED from it rather than keyframed, so an act stays framed on its subject
 * however the position keys are later tuned.
 */
export function makeView(cam, target, w, h, focal, near = 1.2) {
  const yaw = Math.atan2(target.x - cam.x, target.z - cam.z);
  return {
    cam, w, h, focal, near,
    cy: Math.cos(yaw), sy: Math.sin(yaw),
    cp: Math.cos(cam.pitch), sp: Math.sin(cam.pitch),
  };
}

/** World point -> CAMERA space. Kept separate from the perspective divide so
 *  polygons can be clipped while they still have a meaningful z. */
export function toCam(v, px, py, pz) {
  const rx = px - v.cam.x, ry = py - v.cam.y, rz = pz - v.cam.z;
  const x1 = rx * v.cy - rz * v.sy;
  const z1 = rx * v.sy + rz * v.cy;
  /* pitch about X — the term that makes a descent look like one */
  return { x: x1, y: ry * v.cp + z1 * v.sp, z: -ry * v.sp + z1 * v.cp };
}

/** Camera space -> screen. */
export function toScreen(v, c) {
  return { x: v.w / 2 + (c.x / c.z) * v.focal, y: v.h / 2 - (c.y / c.z) * v.focal, z: c.z };
}

/** World point -> screen, or null behind the near plane. */
export function project(v, px, py, pz) {
  const c = toCam(v, px, py, pz);
  if (c.z < v.near) return null;
  return toScreen(v, c);
}

/** Focal length for a vertical field of view. */
export const focalFor = (h, fovY) => (h / 2) / Math.tan(fovY / 2);

/** Grey with a hint of blue, which is what overcast light actually looks like. */
export function shade(base, k) {
  const c = Math.round(base * k);
  return `rgb(${c},${c},${Math.min(255, c + 4)})`;
}

/**
 * Emit one polygon, CLIPPED against the near plane rather than dropped.
 *
 * Dropping a whole face because one vertex is behind the camera is fine while
 * the camera is outside the geometry, and catastrophic the moment it is inside
 * it. A floor, ceiling or side wall spans from in front of the camera to behind
 * it, so every one of them fails the test at once — the interior acts rendered
 * as vehicles floating in white with no room around them, because the room had
 * been silently discarded.
 *
 * Sutherland-Hodgman against the single plane z = near: walk the edges, keep
 * vertices in front, and where an edge crosses, insert the intersection.
 */
export function quad(list, v, pts, fill) {
  const poly = pts.map(([x, y, z]) => toCam(v, x, y, z));
  const kept = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ain = a.z >= v.near, bin = b.z >= v.near;
    if (ain) kept.push(a);
    if (ain !== bin) {
      const t = (v.near - a.z) / (b.z - a.z);
      kept.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: v.near });
    }
  }
  if (kept.length < 3) return;
  let d = 0;
  for (const c of kept) d += c.z;
  list.push({ p: kept.map(c => toScreen(v, c)), fill, depth: d / kept.length });
}

/* Overcast: light arrives from the whole sky, so faces differ only a little and
   the top is clearly brightest. Big face-to-face contrast reads as direct sun
   and breaks the weather. */
export const SHADE = { top: 1.00, front: 0.86, side: 0.74, back: 0.80 };

/**
 * A box, emitting its top and only the two side faces that point at the camera.
 * Back faces are never emitted, so the painter's algorithm has nothing to get
 * wrong inside a single box.
 */
export function box(list, v, b, base) {
  const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2;
  const z0 = b.z - b.d / 2, z1 = b.z + b.d / 2;
  const y0 = b.y || 0, y1 = (b.y || 0) + b.h;

  quad(list, v, [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], shade(base, SHADE.top));

  if (v.cam.z < z0) {
    quad(list, v, [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], shade(base, SHADE.front));
  } else if (v.cam.z > z1) {
    quad(list, v, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], shade(base, SHADE.front));
  }
  if (v.cam.x < x0) {
    quad(list, v, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], shade(base, SHADE.side));
  } else if (v.cam.x > x1) {
    quad(list, v, [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], shade(base, SHADE.side));
  }
}

/** Painter's algorithm: far first, then paint. */
export function paint(ctx, list) {
  list.sort((a, b) => b.depth - a.depth);
  for (const f of list) {
    ctx.fillStyle = f.fill;
    ctx.beginPath();
    ctx.moveTo(f.p[0].x, f.p[0].y);
    for (let i = 1; i < f.p.length; i++) ctx.lineTo(f.p[i].x, f.p[i].y);
    ctx.closePath();
    ctx.fill();
  }
}

/**
 * Draw a bitmap onto an arbitrary projected quad.
 *
 * Canvas 2D has no projective texture mapping, so this splits the quad into two
 * triangles and fits an affine transform to each. That IS correct for a
 * triangle — three points determine an affine map exactly — so the only error
 * is that a projective quad is not the union of two affine triangles. At the
 * angles these letters are seen from, the seam is invisible; head-on it is
 * exact. Clipping to the triangle stops the two halves bleeding over each
 * other where the fit diverges.
 */
export function drawTexturedQuad(ctx, img, p, alpha = 1) {
  const iw = img.width, ih = img.height;
  const tri = (a, b, c, ua, va, ub, vb, uc, vc) => {
    const det = (ub - ua) * (vc - va) - (uc - ua) * (vb - va);
    if (!det) return;
    const m11 = ((vc - va) * (b.x - a.x) - (vb - va) * (c.x - a.x)) / det;
    const m12 = ((vc - va) * (b.y - a.y) - (vb - va) * (c.y - a.y)) / det;
    const m21 = ((ub - ua) * (c.x - a.x) - (uc - ua) * (b.x - a.x)) / det;
    const m22 = ((ub - ua) * (c.y - a.y) - (uc - ua) * (b.y - a.y)) / det;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y);
    ctx.closePath(); ctx.clip();
    ctx.transform(m11, m12, m21, m22, a.x - m11 * ua - m21 * va, a.y - m12 * ua - m22 * va);
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  };
  tri(p[0], p[1], p[2], 0, 0, iw, 0, iw, ih);
  tri(p[0], p[2], p[3], 0, 0, iw, ih, 0, ih);
}
