/**
 * VEFIVE — ROAD ACT
 * Top-down truck driving on a narrow black road with sharp 90° turns.
 * Pure white background, minimalist UC-style.
 */

export function initRoad(canvas) {
  const ctx = canvas.getContext('2d');
  let w, h, dpr, progress = 0;

  /* ── Road path: sharp 90° turns ─────────────────────────────────── */
  const ROAD_W = 52;           // road width in world units
  const TRUCK_L = 38;          // truck length
  const TRUCK_W = 18;          // truck width
  const CONTAINER_L = 24;
  const CONTAINER_W = 16;

  // Path waypoints in world coords — truck follows these
  // 3 sharp 90° turns: down → right → down → right → down
  const PATH = [
    { x: 300,  y: -100 },     // start (off-screen top)
    { x: 300,  y: 500 },      // turn 1: go right
    { x: 900,  y: 500 },      // turn 2: go down
    { x: 900,  y: 1000 },     // turn 3: go right
    { x: 1500, y: 1000 },     // end
    { x: 1500, y: 1500 },     // continue off
  ];

  function segmentLengths() {
    const lens = [];
    for (let i = 1; i < PATH.length; i++) {
      const dx = PATH[i].x - PATH[i - 1].x;
      const dy = PATH[i].y - PATH[i - 1].y;
      lens.push(Math.sqrt(dx * dx + dy * dy));
    }
    return lens;
  }

  const SEGS = segmentLengths();
  const TOTAL_LEN = SEGS.reduce((a, b) => a + b, 0);

  // Get position + angle along path at distance d (0..TOTAL_LEN)
  function posAtDist(d) {
    d = Math.max(0, Math.min(TOTAL_LEN, d));
    let acc = 0;
    for (let i = 0; i < SEGS.length; i++) {
      if (acc + SEGS[i] >= d) {
        const t = (d - acc) / SEGS[i];
        const x = PATH[i].x + (PATH[i + 1].x - PATH[i].x) * t;
        const y = PATH[i].y + (PATH[i + 1].y - PATH[i].y) * t;
        const angle = Math.atan2(
          PATH[i + 1].y - PATH[i].y,
          PATH[i + 1].x - PATH[i].x
        );
        return { x, y, angle };
      }
      acc += SEGS[i];
    }
    const last = PATH[PATH.length - 1];
    return { x: last.x, y: last.y, angle: Math.PI / 2 };
  }

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    w = r.width; h = r.height;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }

  function draw() {
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    // Pure white background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Truck position along path
    const dist = progress * TOTAL_LEN * 0.85 + TOTAL_LEN * 0.08;
    const truck = posAtDist(dist);

    // Camera: follow truck, centered on screen
    const camX = truck.x;
    const camY = truck.y;

    // Scale so road looks good on screen
    const scale = Math.min(w, h) / 500;

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(scale, scale);
    ctx.translate(-camX, -camY);

    // ── Draw road as filled rects per segment (clean sharp corners) ──
    const hw = ROAD_W / 2;
    for (let i = 0; i < PATH.length - 1; i++) {
      const a = PATH[i], b = PATH[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const horiz = Math.abs(dx) > Math.abs(dy);

      // Shadow
      ctx.fillStyle = 'rgba(0,0,0,0.06)';
      if (horiz) {
        const x0 = Math.min(a.x, b.x) - hw, x1 = Math.max(a.x, b.x) + hw;
        ctx.fillRect(x0 + 3, a.y - hw - 1 + 3, x1 - x0, ROAD_W + 2);
      } else {
        const y0 = Math.min(a.y, b.y) - hw, y1 = Math.max(a.y, b.y) + hw;
        ctx.fillRect(a.x - hw - 1 + 3, y0 + 3, ROAD_W + 2, y1 - y0);
      }

      // Road fill
      ctx.fillStyle = '#1a1a1a';
      if (horiz) {
        const x0 = Math.min(a.x, b.x) - hw, x1 = Math.max(a.x, b.x) + hw;
        ctx.fillRect(x0, a.y - hw, x1 - x0, ROAD_W);
      } else {
        const y0 = Math.min(a.y, b.y) - hw, y1 = Math.max(a.y, b.y) + hw;
        ctx.fillRect(a.x - hw, y0, ROAD_W, y1 - y0);
      }
    }

    // Edge lines (white stripes along road edges)
    ctx.strokeStyle = '#444';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < PATH.length - 1; i++) {
      const a = PATH[i], b = PATH[i + 1];
      const horiz = Math.abs(b.x - a.x) > Math.abs(b.y - a.y);
      if (horiz) {
        const x0 = Math.min(a.x, b.x) - hw, x1 = Math.max(a.x, b.x) + hw;
        for (const ey of [a.y - hw + 2, a.y + hw - 2]) {
          ctx.beginPath(); ctx.moveTo(x0, ey); ctx.lineTo(x1, ey); ctx.stroke();
        }
      } else {
        const y0 = Math.min(a.y, b.y) - hw, y1 = Math.max(a.y, b.y) + hw;
        for (const ex of [a.x - hw + 2, a.x + hw - 2]) {
          ctx.beginPath(); ctx.moveTo(ex, y0); ctx.lineTo(ex, y1); ctx.stroke();
        }
      }
    }

    // Center dashes
    ctx.strokeStyle = '#555555';
    ctx.lineWidth = 2;
    ctx.setLineDash([16, 20]);
    ctx.beginPath();
    ctx.moveTo(PATH[0].x, PATH[0].y);
    for (let i = 1; i < PATH.length; i++) ctx.lineTo(PATH[i].x, PATH[i].y);
    ctx.stroke();
    ctx.setLineDash([]);

    // ── Draw truck ──
    ctx.save();
    ctx.translate(truck.x, truck.y);
    ctx.rotate(truck.angle);

    // Truck shadow
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    roundRect(ctx, -TRUCK_L / 2 + 2, -TRUCK_W / 2 + 2, TRUCK_L, TRUCK_W, 3);
    ctx.fill();

    // Truck body (white cab)
    ctx.fillStyle = '#f0f0f0';
    roundRect(ctx, -TRUCK_L / 2, -TRUCK_W / 2, TRUCK_L, TRUCK_W, 3);
    ctx.fill();
    ctx.strokeStyle = '#cccccc';
    ctx.lineWidth = 1;
    roundRect(ctx, -TRUCK_L / 2, -TRUCK_W / 2, TRUCK_L, TRUCK_W, 3);
    ctx.stroke();

    // Cab (front section, darker)
    ctx.fillStyle = '#e0e0e0';
    roundRect(ctx, TRUCK_L / 2 - 12, -TRUCK_W / 2 + 1, 11, TRUCK_W - 2, 2);
    ctx.fill();

    // Windshield
    ctx.fillStyle = '#88bbdd';
    roundRect(ctx, TRUCK_L / 2 - 10, -TRUCK_W / 2 + 3, 4, TRUCK_W - 6, 1);
    ctx.fill();

    // Container on the back (colorful)
    ctx.fillStyle = '#C2551F'; // VEFIVE orange
    roundRect(ctx, -TRUCK_L / 2 + 2, -CONTAINER_W / 2, CONTAINER_L, CONTAINER_W, 2);
    ctx.fill();

    // Container ridges
    ctx.strokeStyle = 'rgba(0,0,0,0.2)';
    ctx.lineWidth = 0.5;
    for (let i = 0; i < 5; i++) {
      const lx = -TRUCK_L / 2 + 4 + i * 5;
      ctx.beginPath();
      ctx.moveTo(lx, -CONTAINER_W / 2 + 1);
      ctx.lineTo(lx, CONTAINER_W / 2 - 1);
      ctx.stroke();
    }

    // Wheels (4 corners)
    ctx.fillStyle = '#333';
    const wheelPositions = [
      { x: TRUCK_L / 2 - 5, y: -TRUCK_W / 2 - 1 },
      { x: TRUCK_L / 2 - 5, y: TRUCK_W / 2 + 1 },
      { x: -TRUCK_L / 2 + 6, y: -TRUCK_W / 2 - 1 },
      { x: -TRUCK_L / 2 + 6, y: TRUCK_W / 2 + 1 },
      { x: -TRUCK_L / 2 + 12, y: -TRUCK_W / 2 - 1 },
      { x: -TRUCK_L / 2 + 12, y: TRUCK_W / 2 + 1 },
    ];
    for (const wh of wheelPositions) {
      roundRect(ctx, wh.x - 3, wh.y - 1.5, 6, 3, 1);
      ctx.fill();
    }

    ctx.restore();

    ctx.restore();
    ctx.restore();
  }

  function drawOffsetPath(offset) {
    ctx.beginPath();
    for (let i = 0; i < PATH.length - 1; i++) {
      const dx = PATH[i + 1].x - PATH[i].x;
      const dy = PATH[i + 1].y - PATH[i].y;
      const len = Math.sqrt(dx * dx + dy * dy);
      // perpendicular normal
      const nx = -dy / len * offset;
      const ny = dx / len * offset;
      if (i === 0) ctx.moveTo(PATH[i].x + nx, PATH[i].y + ny);
      ctx.lineTo(PATH[i + 1].x + nx, PATH[i + 1].y + ny);
    }
    ctx.stroke();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  const ro = new ResizeObserver(() => { resize(); draw(); });
  ro.observe(canvas);
  resize();

  return {
    setProgress(p) { progress = Math.max(0, Math.min(1, p)); },
    render() { draw(); },
    resize() { resize(); },
  };
}
