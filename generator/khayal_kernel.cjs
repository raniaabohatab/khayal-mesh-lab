/* Khayal geometry kernel, extracted from the Khayal web app by extract_kernel.mjs.
   Pattern rules -> strap centre-lines -> printable 2D panel -> 3D mesh. Units are millimetres.
   Do not edit by hand: re-run extract_kernel.mjs after changing Khayal. */
const KG = (() => {
  const C = (typeof ClipperLib !== 'undefined') ? ClipperLib : require('clipper-lib');
  const S = 1000;               // Clipper works in integers: 1 mm = 1000 units
  const PI = Math.PI;

  // ---------- tilings ----------
  const octa = (cx, cy, c) => { const a = c / (1 + Math.SQRT2), R = a / (2 * Math.sin(PI / 8));
    return [...Array(8)].map((_, k) => { const g = PI / 8 + k * PI / 4; return [cx + R * Math.cos(g), cy + R * Math.sin(g)]; }); };
  const square = (cx, cy, c) => { const a = c / (1 + Math.SQRT2), d = a / Math.SQRT2;
    return [[cx + d, cy], [cx, cy + d], [cx - d, cy], [cx, cy - d]]; };
  const sq = (cx, cy, c) => [[cx - c / 2, cy - c / 2], [cx + c / 2, cy - c / 2], [cx + c / 2, cy + c / 2], [cx - c / 2, cy + c / 2]];
  const ngon = (cx, cy, R, n, g0) => [...Array(n)].map((_, k) => { const g = g0 + k * 2 * PI / n; return [cx + R * Math.cos(g), cy + R * Math.sin(g)]; });
  const hexagon = (cx, cy, s) => [...Array(6)].map((_, k) => { const g = PI / 6 + k * PI / 3; return [cx + s * Math.cos(g), cy + s * Math.sin(g)]; });

  // Hankin "polygons in contact": two rays leave every edge midpoint at angle theta and stop where they meet.
  function hankin(tile, thetaDeg) {
    const th = thetaDeg * PI / 180, n = tile.length, mids = [], dirs = [];
    for (let k = 0; k < n; k++) { const a = tile[k], b = tile[(k + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      mids.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); dirs.push([(b[0] - a[0]) / L, (b[1] - a[1]) / L]); }
    const rot = (v, g) => [Math.cos(g) * v[0] - Math.sin(g) * v[1], Math.sin(g) * v[0] + Math.cos(g) * v[1]];
    const segs = [];
    for (let k = 0; k < n; k++) {
      const p = mids[k], q = mids[(k + 1) % n], u = rot(dirs[k], th), v = rot([-dirs[(k + 1) % n][0], -dirs[(k + 1) % n][1]], -th);
      const det = -u[0] * v[1] + v[0] * u[1]; if (Math.abs(det) < 1e-12) continue;
      const dx = q[0] - p[0], dy = q[1] - p[1], s = (dx * -v[1] + v[0] * dy) / det, t = (u[0] * dy - u[1] * dx) / det;
      if (s < 0 || t < 0) continue;
      const x = [p[0] + s * u[0], p[1] + s * u[1]];
      segs.push([p, x], [q, x]);
    }
    return segs;
  }

  /* centre-lines covering the box [x0,x1]x[y0,y1].
     p = {kind, spacing, theta, rotation, bead}; spacing = horizontal repeat in mm */
  function latticeVec(kind, c) { // the repeat of each pattern, before turning
    return kind === 'sixfold' || kind === 'twelvefold' ? [[c, 0], [c / 2, c * Math.sqrt(3) / 2]] : [[c, 0], [0, c]];
  }
  function centerlines(p, box) {
    const [x0, y0, x1, y1] = box, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const R = Math.hypot(x1 - x0, y1 - y0) / 2 + 2 * p.spacing;  // cover the box at any rotation
    const segs = [], beads = [];
    const c = p.spacing;
    if (p.kind === 'sixfold' && Math.abs(p.theta - 30) < 0.6) p = { ...p, theta: 30.6 }; // 30° makes the rays parallel
    if (p.kind === 'eightfold') {
      const n = Math.ceil(R / c) + 1;
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        const X = i * c, Y = j * c;
        segs.push(...hankin(octa(X, Y, c), p.theta), ...hankin(square(X + c / 2, Y + c / 2, c), p.theta));
      }
    } else if (p.kind === 'sixfold') {
      const s = c / Math.sqrt(3), dy = 1.5 * s, nj = Math.ceil(R / dy) + 1, ni = Math.ceil(R / c) + 2;
      for (let j = -nj; j <= nj; j++) for (let i = -ni; i <= ni; i++)
        segs.push(...hankin(hexagon(i * c + (j & 1 ? c / 2 : 0), j * dy, s), p.theta));
    } else if (p.kind === 'cross') { // square tiling: four-point stars and crosses
      const n = Math.ceil(R / c) + 1;
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) segs.push(...hankin(sq(i * c + c / 2, j * c + c / 2, c), p.theta));
    } else if (p.kind === 'twelvefold') { // 3.12.12 tiling: twelve-point rosettes with small stars between
      const rd = c / 2, a = c * Math.tan(PI / 12), Rd = a / (2 * Math.sin(PI / 12)), rt = a / Math.sqrt(3), v2 = [c / 2, c * Math.sqrt(3) / 2];
      const nj = Math.ceil(R / v2[1]) + 1, ni = Math.ceil(R / c) + 2;
      for (let j = -nj; j <= nj; j++) for (let i = -ni - j; i <= ni - j; i++) {
        const X = i * c + j * v2[0], Y = j * v2[1];
        if (Math.abs(X) > R + 2 * c) continue;
        segs.push(...hankin(ngon(X, Y, Rd, 12, PI / 12), p.theta));
        segs.push(...hankin(ngon(X + rd, Y + rd / Math.sqrt(3), rt, 3, PI / 6), p.theta), ...hankin(ngon(X + c, Y + 2 * rd / Math.sqrt(3), rt, 3, PI / 2), p.theta));
      }
    } else if (p.kind === 'trellis') { // Moroccan trellis: mirrored waves that close into lanterns
      const n = Math.ceil(R / c) + 2, L = n * c, A = c * Math.max(0.05, (p.theta - 30) / 90), st = c / 18;
      for (let i = -n; i <= n; i++) for (const sgn of [1, -1]) {
        let prev = null;
        for (let y = -L; y <= L + 1e-9; y += st) { const t = (y / c) * 2 * PI, x = i * c + c / 4 + sgn * A * Math.sign(Math.sin(t)) * Math.pow(Math.abs(Math.sin(t)), 0.7);
          const pt = [sgn > 0 ? x : x - c / 2, y]; if (prev) segs.push([prev, pt]); prev = pt; }
      }
    } else { // spindles: turned-wood grid, bars with a bead at every crossing and a smaller one between
      const n = Math.ceil(R / c) + 1, L = n * c;
      for (let i = -n; i <= n; i++) { segs.push([[i * c, -L], [i * c, L]], [[-L, i * c], [L, i * c]]); }
      const b = (p.bead || 0) * c / 2;
      if (b > 0) for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        beads.push([i * c, j * c, b]);
        beads.push([i * c + c / 2, j * c, b * 0.62], [i * c, j * c + c / 2, b * 0.62]);
      }
    }
    // rotate around origin, then move origin to the panel centre (a star sits in the middle)
    const g = (p.rotation || 0) * PI / 180, cg = Math.cos(g), sg = Math.sin(g), sy = 1; // the repeat is never stretched
    const tf = ([x, y0]) => { const y = y0 * sy; return [cx + cg * x - sg * y, cy + sg * x + cg * y]; };
    const inBox = (a, b) => Math.max(a[0], b[0]) >= x0 - c && Math.min(a[0], b[0]) <= x1 + c && Math.max(a[1], b[1]) >= y0 - c && Math.min(a[1], b[1]) <= y1 + c;
    const out = [];
    for (const [a, b] of segs) { const A = tf(a), B = tf(b); if (inBox(A, B)) out.push([A, B]); }
    const bo = beads.map(([x, y, r]) => { const [X, Y] = tf([x, y]); return [X, Y, r]; })
      .filter(([x, y]) => x > x0 - c && x < x1 + c && y > y0 - c && y < y1 + c);
    return { segs: out, beads: bo };
  }

  // ---------- Clipper helpers ----------
  const toC = poly => poly.map(([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) }));
  const fromC = path => path.map(q => [q.X / S, q.Y / S]);
  function circle(cx, cy, r, n = 48) { return [...Array(n)].map((_, k) => [cx + r * Math.cos(2 * PI * k / n), cy + r * Math.sin(2 * PI * k / n)]); }
  function roundRect(w, h, r, n = 12) {
    r = Math.min(r, w / 2 - 1e-6, h / 2 - 1e-6); const pts = [];
    const cs = [[w - r, r, -PI / 2], [w - r, h - r, 0], [r, h - r, PI / 2], [r, r, PI]];
    for (const [x, y, a0] of cs) for (let k = 0; k <= n; k++) { const a = a0 + (PI / 2) * k / n; pts.push([x + r * Math.cos(a), y + r * Math.sin(a)]); }
    return pts;
  }
  function boolOp(type, subj, clip) {
    const c = new C.Clipper(); c.AddPaths(subj, C.PolyType.ptSubject, true); if (clip) c.AddPaths(clip, C.PolyType.ptClip, true);
    const out = new C.Paths(); c.Execute(type, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero); return out;
  }
  function offset(paths, d, open) {
    const co = new C.ClipperOffset(2, 0.04 * S);
    co.AddPaths(paths, C.JoinType.jtRound, open ? C.EndType.etOpenRound : C.EndType.etClosedPolygon);
    const out = new C.Paths(); co.Execute(out, d * S); return out;
  }
  const area = paths => paths.reduce((s, p) => s + C.Clipper.Area(p), 0) / (S * S);

  // ---------- objects ----------
  /* Each object: a flat outline (mm), a frame/lip, thickness, and how it is bent into 3D.
     wrap objects (ring, lamp) are cylinders: the panel width is the circumference, and the
     repeat is stretched slightly so a whole number of repeats meets at the seam. */
  // default drawn outline: a pointed Cairene arch, in 0..1 of a 120 mm square
  const ARCH = (() => { // two circular arcs meeting in a point, standing on straight sides
    const L = 0.18, R = 0.82, y0 = 0.56, r = 0.42, pts = [[L, 0.04], [R, 0.04]];
    const top = Math.acos((0.5 - (R - r)) / r);
    for (let k = 0; k <= 16; k++) { const a = top * k / 16; pts.push([R - r + r * Math.cos(a), y0 + r * Math.sin(a)]); }
    for (let k = 15; k >= 0; k--) { const a = top * k / 16; pts.push([L + r - r * Math.cos(a), y0 + r * Math.sin(a)]); }
    return pts; })();
  // window outlines (0..1, y up), after the arches of Cairo, Fez and Granada
  const bez = (p0, p1, p2, p3, n = 24) => [...Array(n)].map((_, k) => { const t = k / n, m = 1 - t; return [m * m * m * p0[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * p3[0], m * m * m * p0[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * p3[1]]; });
  const SHAPES = {
    pointed: null, // the default ARCH
    round: [[0.15, 0], [0.85, 0], ...[...Array(33)].map((_, k) => { const g = k * PI / 32; return [0.5 + 0.35 * Math.cos(g), 0.62 + 0.35 * Math.sin(g)]; }).slice(0), [0.15, 0]].slice(0, -1),
    ogee: [[0.15, 0], [0.85, 0], [0.85, 0.5], ...bez([0.85, 0.5], [0.85, 0.82], [0.5, 0.74], [0.5, 1]), ...bez([0.5, 1], [0.5, 0.74], [0.15, 0.82], [0.15, 0.5]), [0.15, 0.5]].filter((v, i, a) => i === 0 || v[0] !== a[i - 1][0] || v[1] !== a[i - 1][1]),
    lobed: [[0.2, 0], [0.8, 0], ...[...Array(121)].map((_, k) => { const g = k * PI / 120, r = 0.3 + 0.06 * Math.abs(Math.sin(5 * g)); return [0.5 + r * Math.cos(g), 0.5 + r * Math.sin(g) * 1.35]; })],
    horseshoe: [[0.3, 0], [0.7, 0], ...[...Array(61)].map((_, k) => { const g = -0.95 + k * (PI + 1.9) / 60; return [0.5 + 0.36 * Math.cos(g), 0.6 + 0.36 * Math.sin(g)]; })],
    lantern: [[0.5, 0], ...bez([0.5, 0], [0.62, 0.08], [0.85, 0.2], [0.85, 0.5]), ...bez([0.85, 0.5], [0.85, 0.8], [0.62, 0.92], [0.5, 1]), ...bez([0.5, 1], [0.38, 0.92], [0.15, 0.8], [0.15, 0.5]), ...bez([0.15, 0.5], [0.15, 0.2], [0.38, 0.08], [0.5, 0])].slice(1),
  };
  const OBJECTS = {
    pendant: { name: 'Pendant', short: 'Pendant', note: 'jewellery', w: 32, h: 32, thick: 1.6, lip: 0.7, spacing: 7, minBar: 0.5, minHole: 0.6, bend: 'flat', hang: true,
      def: [[0.5, 0.97], [0.93, 0.62], [0.76, 0.06], [0.24, 0.06], [0.07, 0.62]],
      outline(p) { const b = p && p.border && p.border.length > 2 ? p.border : this.def; return [b.map(([x, y]) => [x * this.w, y * this.h])]; } },
    earring: { name: 'Earrings', short: 'Earrings', note: 'jewellery, a pair', w: 22, h: 36, thick: 1.2, lip: 0.6, spacing: 6, minBar: 0.5, minHole: 0.6, bend: 'flat', hang: true,
      def: [[0.5, 0.98], [0.95, 0.58], [0.66, 0.03], [0.34, 0.03], [0.05, 0.58]],
      outline(p) { const b = p && p.border && p.border.length > 2 ? p.border : this.def; return [b.map(([x, y]) => [x * this.w, y * this.h])]; } },
    ring: { name: 'Ring', short: 'Ring', note: 'jewellery', w: 2 * PI * 9.4, h: 8, thick: 1.4, soft: true, dome: 0.7, lip: 0.9, spacing: 7.4, minBar: 0.5, minHole: 0.6, bend: 'wrap', sides: 'tb',
      outline() { return [[[0, 0], [this.w, 0], [this.w, this.h], [0, this.h]]]; } },
    coaster: { name: 'Coaster', short: 'Coaster', note: 'tile', minBar: 0.8, minHole: 1.2, w: 96, h: 96, thick: 3, lip: 3, spacing: 16, bend: 'flat',
      outline() { return [roundRect(this.w, this.h, 8)]; } },
    grille: { name: 'Speaker grille', short: 'Grille', note: 'Sada', minBar: 0.8, minHole: 1.2, w: 160, h: 90, thick: 2.4, lip: 3, spacing: 22, bend: 'arc', curve: 0.6,
      outline() { return [roundRect(this.w, this.h, 12)]; } },
    custom: { name: 'Your shape', short: 'Draw', note: 'your outline', minBar: 0.8, minHole: 1.2, w: 120, h: 120, thick: 2.4, lip: 2.5, spacing: 14, bend: 'flat',
      outline(p) { const b = (p && p.border && p.border.length > 2) ? p.border : ARCH; return [b.map(([x, y]) => [x * this.w, y * this.h])]; } },
    swatch: { name: 'Pattern swatch', short: 'Swatch', note: 'flat', minBar: 0.4, minHole: 0.5, w: 120, h: 120, thick: 2, lip: 1, spacing: 24, bend: 'flat',
      outline() { return [[[0, 0], [this.w, 0], [this.w, this.h], [0, this.h]]]; } },
    lamp: { name: 'Lamp shade', short: 'Lamp', note: 'Shams', minBar: 0.8, minHole: 1.2, w: 2 * PI * 46, h: 150, thick: 2, lip: 4, spacing: 24, bend: 'wrap', sides: 'tb',
      outline() { return [[[0, 0], [this.w, 0], [this.w, this.h], [0, this.h]]]; } },
  };

  /* Build the printable 2D panel.
     p = {kind, spacing, strokePct, beadPct, theta, rotation}; returns ex-polygons + measurements */
  function panel(p, objKey, opts = {}) {
    const o0 = OBJECTS[objKey], o = (p.thick || p.W || p.H) ? { ...o0 } : o0;
    if (p.thick) o.thick = p.thick;
    if (p.W) o.w = o0.bend === 'wrap' ? PI * p.W : p.W; // for rings and shades, width is the diameter
    if (p.H) o.h = p.H;
    let spacing = p.spacing;
    let rotation = p.rotation || 0;
    if (o.bend === 'wrap') { const n = Math.max(3, Math.round(o.w / spacing)); spacing = o.w / n; rotation = 0; }
    const stroke = Math.max(0.2, spacing * p.strokePct / 100);
    const q = { kind: p.kind, spacing, theta: p.theta, rotation, bead: (p.beadPct || 0) / 100 };
    const outline = o.outline(p).map(toC);
    // inner region: a lip all round, or only top and bottom for cylinders so the lattice runs through the seam
    let inner;
    if (o.sides === 'tb') inner = [toC([[-1, o.lip], [o.w + 1, o.lip], [o.w + 1, o.h - o.lip], [-1, o.h - o.lip]])];
    else inner = offset(outline, -o.lip, false);
    const pd = opts.raw ? (opts.pad || 0) : 0;
    let { segs, beads } = centerlines(q, [-pd, -pd, o.w + pd, o.h + pd]);
    const tilesOn = p.style === 'tiles' && !opts.raw; // pieces: the spaces between the lines become solid tiles
    const cells = !tilesOn && p.edge === 'cells' && o.bend === 'flat' && !opts.raw && p.kind !== 'trellis' && p.kind !== 'spindles'; // keep whole units inside the outline, no frame
    if (cells) {
      const poly = o.outline(p)[0];
      const inP = (x, y) => { let c2 = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c2 = !c2; } return c2; };
      segs = segs.filter(([a2, b2]) => inP((a2[0] + b2[0]) / 2, (a2[1] + b2[1]) / 2));
      beads = beads.filter(([x, y]) => inP(x, y));
      if (p.kind !== 'spindles') { // trim lines that end loose, so only closed units remain
        const key = q => Math.round(q[0] * 200) + ',' + Math.round(q[1] * 200);
        for (let it = 0; it < 40; it++) {
          const deg = new Map(); segs.forEach(([a2, b2]) => { for (const q of [a2, b2]) { const k = key(q); deg.set(k, (deg.get(k) || 0) + 1); } });
          const keep = segs.filter(([a2, b2]) => deg.get(key(a2)) > 1 && deg.get(key(b2)) > 1);
          if (keep.length === segs.length) break; segs = keep;
        }
      }
    }
    if (p.forces && p.forces.length) ({ segs, beads } = warp(segs, beads, p.forces, o, spacing));
    // thicken every centre-line into a strap: round ends, round joins, all unioned in one pass
    let straps = offset(segs.map(s => toC(s)), stroke / 2, true);
    if (beads.length) straps = boolOp(C.ClipType.ctUnion, straps, beads.map(([x, y, r]) => toC(circle(x, y, r, 28))));
    if (p.stamps && p.stamps.length) { // elements placed by hand: sizes follow the repeat, so they carry from object to object
      const band = (pts, w) => { const co = new C.ClipperOffset(2, 0.04 * S); co.AddPath(toC(pts), C.JoinType.jtRound, C.EndType.etClosedLine); const out = new C.Paths(); co.Execute(out, w / 2 * S); return out; };
      const star = (cx, cy, R, k, inr, rot = 0) => Array.from({ length: 2 * k }, (_, i) => { const a = rot + i * PI / k + PI / 2, r = i % 2 ? R * inr : R; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
      // elements marked "every tile" are copied by the pattern's own repeat across the whole part
      const [u0, w0] = latticeVec(p.kind, spacing).map(([vx, vy]) => [vx, vy]), gr = rotation * PI / 180, cr = Math.cos(gr), sr = Math.sin(gr);
      const u = [cr * u0[0] - sr * u0[1], sr * u0[0] + cr * u0[1]], w = [cr * w0[0] - sr * w0[1], sr * w0[0] + cr * w0[1]];
      const det = u[0] * w[1] - u[1] * w[0];
      const copies = (st) => {
        const x = st.x * o.w, y = st.y * o.h;
        if (st.rep === false) return [[0, 0]];
        const out = [], m = Math.ceil(Math.hypot(o.w, o.h) / spacing) + 2;
        for (let i = -m; i <= m; i++) for (let j = -m; j <= m; j++) { const dx = i * u[0] + j * w[0], dy = i * u[1] + j * w[1];
          if (x + dx > -spacing && x + dx < o.w + spacing && y + dy > -spacing && y + dy < o.h + spacing) out.push([dx, dy]); }
        return det ? out : [[0, 0]];
      };
      const sw = stroke * (p.stampW ?? 1); // added shapes have their own line width
      const thinLine = (a, b) => offset([toC([a, b])], sw / 2, true);
      for (const st of p.stamps) {
        const R = (st.size || 0.6) * spacing, add = [], cut = [];
        let holes = null;
        if (st.type === 'divide') { // the openings as they stand now
          const g = spacing * 2, box = [toC([[-g, -g], [o.w + g, -g], [o.w + g, o.h + g], [-g, o.h + g]])];
          holes = boolOp(C.ClipType.ctDifference, box, straps).filter(hp => Math.abs(C.Clipper.Area(hp)) < spacing * spacing * 1.5 * S * S);
        }
        const holeAt = (cx, cy) => { const pt = { X: Math.round(cx * S), Y: Math.round(cy * S) }; return holes.find(hp => C.Clipper.PointInPolygon(pt, hp) === 1); };
        for (const [dx, dy] of copies(st)) {
          const cx = st.x * o.w + dx, cy = st.y * o.h + dy;
          if (st.type === 'divide') {
            const hp = holeAt(cx, cy); if (!hp) continue;
            // cell division: lines from the middle of the opening out to its corners
            let poly = C.Clipper.CleanPolygon(hp, stroke * 0.35 * S).map(q => [q.X / S, q.Y / S]);
            if (poly.length < 3) continue;
            let mx = 0, my = 0, A = 0;
            for (let i = 0; i < poly.length; i++) { const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length], c = x1 * y2 - x2 * y1; A += c; mx += (x1 + x2) * c; my += (y1 + y2) * c; }
            mx /= 3 * A; my /= 3 * A;
            const sgn = Math.sign(A), n = poly.length;
            let tips = poly.filter((q, i) => { const a = poly[(i + n - 1) % n], b = poly[(i + 1) % n]; return sgn * ((q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0])) > 0; });
            while (tips.length > 4) tips = tips.filter((_, i) => i % 2 === 0);
            for (const q of tips) add.push(...offset([toC([[mx, my], [q[0] + (q[0] - mx) * 0.06, q[1] + (q[1] - my) * 0.06]])], sw * 0.36, true));
            continue;
          }
          if (st.type === 'dot') add.push(toC(circle(cx, cy, R * 0.5, 40)));
          else if (st.type === 'ring') add.push(...band(circle(cx, cy, R, 64), sw));
          else if (st.type === 'star') add.push(...band(star(cx, cy, R, 8, 0.62), sw));
          else if (st.type === 'window') { cut.push(toC(circle(cx, cy, R, 64))); add.push(...band(circle(cx, cy, R, 64), sw * 1.2)); }
          else if (st.type === 'line') add.push(...thinLine([cx, cy], [st.x2 * o.w + dx, st.y2 * o.h + dy]));
        }
        if (cut.length) straps = boolOp(C.ClipType.ctDifference, straps, cut);
        if (add.length) straps = boolOp(C.ClipType.ctUnion, straps, add);
      }
    }
    if (opts.raw) { // the whole pattern over the part's box, for drawing behind the border
      const box = [toC([[-pd, -pd], [o.w + pd, -pd], [o.w + pd, o.h + pd], [-pd, o.h + pd]])];
      const r = { straps: boolOp(C.ClipType.ctIntersection, straps, box).map(fromC), outline: outline.map(fromC), w: o.w, h: o.h };
      if (p.style === 'tiles') r.pieces = boolOp(C.ClipType.ctDifference, box, straps).filter(hp => Math.abs(C.Clipper.Area(hp)) > stroke * stroke * 0.8 * S * S).map(fromC);
      return r;
    }
    let lattice;
    if (tilesOn) {
      const box = [toC([[-spacing, -spacing], [o.w + spacing, -spacing], [o.w + spacing, o.h + spacing], [-spacing, o.h + spacing]])];
      let tiles = boolOp(C.ClipType.ctDifference, box, straps).map(fromC).filter(t => polyArea(t) > stroke * stroke * 0.8);
      const ptIn = (poly, x, y) => { let c2 = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c2 = !c2; } return c2; };
      const cen = t => { let ax = 0, ay = 0, A = 0; for (let i = 0; i < t.length; i++) { const [x1, y1] = t[i], [x2, y2] = t[(i + 1) % t.length], k = x1 * y2 - x2 * y1; A += k; ax += (x1 + x2) * k; ay += (y1 + y2) * k; } return A ? [ax / (3 * A), ay / (3 * A)] : t[0]; };
      if (o.bend === 'flat') { const poly = o.outline(p)[0]; tiles = tiles.filter(t => { const [x, y] = cen(t); return ptIn(poly, x, y) && t.every(([x2, y2]) => x2 > -0.01 && y2 > -0.01 && x2 < o.w + 0.01 && y2 < o.h + 0.01); }); }
      if (o.soft) { const rr = stroke * 0.5; tiles = tiles.flatMap(t => offset(offset([toC(t)], -rr, false), rr, false).map(fromC)).filter(t => t.length > 2); } // softer, rounder pieces
      let tileC = tiles.map(toC);
      if (o.bend !== 'flat') tileC = boolOp(C.ClipType.ctIntersection, tileC, inner);
      // a small bridge across every line, at its middle, where pieces sit on both sides
      const bw = Math.max(o.minBar, stroke * 0.7), bridges = [];
      // a short bar between each pair of neighbouring pieces, at their closest points, so the piece holds together
      const bb = tiles.map(t => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of t) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; });
      const reach = stroke * 2.1;
      for (let i = 0; i < tiles.length; i++) for (let j = i + 1; j < tiles.length; j++) {
        const A = bb[i], B = bb[j]; if (A[0] - reach > B[2] || B[0] - reach > A[2] || A[1] - reach > B[3] || B[1] - reach > A[3]) continue;
        let best = 1e9, P = null, Q = null;
        for (const a2 of tiles[i]) for (const b2 of tiles[j]) { const d = (a2[0] - b2[0]) ** 2 + (a2[1] - b2[1]) ** 2; if (d < best) { best = d; P = a2; Q = b2; } }
        best = Math.sqrt(best); if (best > reach || best < 1e-6) continue;
        const ux = (Q[0] - P[0]) / best, uy = (Q[1] - P[1]) / best, e = Math.min(0.35, stroke * 0.4), hw = bw / 2, nx = -uy, ny = ux;
        const p0 = [P[0] - ux * e, P[1] - uy * e], q0 = [Q[0] + ux * e, Q[1] + uy * e];
        bridges.push(toC([[p0[0] + nx * hw, p0[1] + ny * hw], [q0[0] + nx * hw, q0[1] + ny * hw], [q0[0] - nx * hw, q0[1] - ny * hw], [p0[0] - nx * hw, p0[1] - ny * hw]]));
      }
      lattice = boolOp(C.ClipType.ctUnion, tileC, bridges);
      if (o.soft) { const rc = stroke * 0.38; lattice = offset(offset(lattice, rc, false), -rc, false); } // round the gaps' corners too
      if (o.bend !== 'flat') lattice = boolOp(C.ClipType.ctIntersection, lattice, inner);
    } else lattice = cells ? boolOp(C.ClipType.ctIntersection, straps, offset(outline, spacing * 0.6, false)) : boolOp(C.ClipType.ctIntersection, straps, inner);
    const latticeArea = area(lattice), innerArea = area(inner);
    let frame = cells || (tilesOn && o.bend === 'flat') ? [] : boolOp(C.ClipType.ctDifference, outline, inner);
    if (o.sides === 'tb') frame = boolOp(C.ClipType.ctIntersection, frame, outline);
    let solid = boolOp(C.ClipType.ctUnion, lattice, frame);
    if (o.extras) solid = boolOp(C.ClipType.ctUnion, solid, o.extras(p).map(toC));
    if (o.holes) solid = boolOp(C.ClipType.ctDifference, solid, o.holes(p).map(toC));
    if (o.sides === 'tb') solid = boolOp(C.ClipType.ctIntersection, solid, outline); // cut exactly at the seam
    // design rule: openings narrower than minHole become solid (they cannot print and would clog)
    const minHole = opts.minHole ?? o.minHole ?? 1.2;
    solid = offset(offset(solid, 0.004, false), -0.004, false); // heal hairline touches (no T-junctions)
    solid = C.Clipper.CleanPolygons(solid, 2);
    const tree = new C.PolyTree(), cl = new C.Clipper();
    cl.AddPaths(solid, C.PolyType.ptSubject, true); cl.Execute(C.ClipType.ctUnion, tree, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    let ex = C.JS.PolyTreeToExPolygons(tree);
    let filled = 0, openings = 0, filledArea = 0;
    for (const e of ex) {
      e.holes = e.holes.filter(hl => {
        // a hole survives if it still exists after shrinking by half the minimum width
        const keep = offset([hl], -minHole / 2, false).length > 0 && Math.abs(C.Clipper.Area(hl)) / (S * S) > 0.2;
        if (!keep) { filled++; filledArea += Math.abs(C.Clipper.Area(hl)) / (S * S); } else openings++;
        return keep;
      });
    }
    if (ex.length > 1) { // loose islands (a dot inside an opening, say) would fall out of the print, so keep what is attached
      const ar = e => Math.abs(C.Clipper.Area(e.outer)), big = Math.max(...ex.map(ar));
      ex = ex.filter(e => ar(e) >= big * 0.06);
    }
    if (cells && ex.length > 1) { ex.sort((m, n) => Math.abs(C.Clipper.Area(n.outer)) - Math.abs(C.Clipper.Area(m.outer))); ex = [ex[0]]; } // one piece, nothing loose
    ex = ex.map(e => ({ outer: fromC(e.outer), holes: e.holes.map(fromC) }));
    let loop = null;
    if (o.hang && ex.length) { // hang it through one of its own openings, the one nearest the top, over the bar above it
      const outer = ex[0].outer, cx0 = o.w / 2;
      const upTo = (hx, hy) => { let best = null; for (let i = 0; i < outer.length; i++) { const a = outer[i], b = outer[(i + 1) % outer.length];
        if ((a[0] - hx) * (b[0] - hx) > 0 || a[0] === b[0]) continue; const y = a[1] + (b[1] - a[1]) * (hx - a[0]) / (b[0] - a[0]); if (y > hy && (best === null || y < best)) best = y; } return best; };
      let pick = null;
      for (const e of ex) for (const hl of e.holes) {
        if (polyArea(hl) < 0.8) continue;
        const t = hl.reduce((b, q) => q[1] > b[1] ? q : b, hl[0]), ey = upTo(t[0], t[1]);
        if (ey === null || ey - t[1] > spacing * 0.9) continue;
        const score = t[1] - 0.35 * Math.abs(t[0] - cx0);
        if (!pick || score > pick.score) pick = { score, x: t[0], y: (t[1] + ey) / 2, r: (ey - t[1]) / 2 + 0.45 };
      }
      if (pick) loop = [pick.x, pick.y, pick.r];
    }
    const solidArea = ex.reduce((s, e) => s + polyArea(e.outer) - e.holes.reduce((a, hl) => a + polyArea(hl), 0), 0);
    return {
      ex, obj: o, objKey, stroke, spacing, rotation, segs,
      loop,
      openArea: Math.max(0, 1 - (latticeArea + filledArea) / innerArea), openings, filled, bodies: ex.length,
      massG: solidArea * o.thick / 1000 * 1.24, w: o.w, h: o.h,
    };
  }
  /* Forces, like the pull and push points of a generative jewellery app: each one moves the
     lattice near it. pull draws straps in, push spreads them, swirl turns them round.
     f = {x, y} in 0..1 of the panel, type, and strength 0..1. Reach grows with strength. */
  function warp(segs, beads, forces, o, spacing) {
    const F = forces.map(f => { const dx = (f.dx || 0) * o.w, dy = (f.dy || 0) * o.h, L = Math.hypot(dx, dy);
      return { x: f.x * o.w, y: f.y * o.h, type: f.type, k: f.k ?? 0.6, dx, dy, R: f.type === 'drag' ? Math.max(spacing * 1.3, L * 1.15) * (0.7 + 0.6 * (f.k ?? 0.6)) : spacing * (1.4 + 2.2 * (f.k ?? 0.6)) }; });
    const move = ([x, y]) => {
      let dx = 0, dy = 0;
      for (const f of F) {
        const ux = x - f.x, uy = y - f.y, r = Math.hypot(ux, uy) || 1e-9, fall = Math.exp(-((r / f.R) ** 2));
        const m = Math.min(f.k * f.R * 0.22 * fall, 0.5 * r);
        if (f.type === 'drag') { dx += f.dx * fall; dy += f.dy * fall; }
        else if (f.type === 'pull') { dx -= m * ux / r; dy -= m * uy / r; }
        else if (f.type === 'push') { const q = f.k * f.R * 0.3 * fall; dx += q * ux / r; dy += q * uy / r; }
        else { const a = (f.type === 'unswirl' ? -1.3 : 1.3) * f.k * fall, c = Math.cos(a), s = Math.sin(a); dx += (c * ux - s * uy) - ux; dy += (s * ux + c * uy) - uy; }
      }
      return [x + dx, y + dy];
    };
    const step = spacing / 7, out = [];
    for (const [a, b] of segs) { // split each strap so it can bend smoothly
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / step)), line = [];
      for (let i = 0; i <= n; i++) line.push(move([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]));
      out.push(line);
    }
    return { segs: out, beads: beads.map(([x, y, r]) => { const [X, Y] = move([x, y]); return [X, Y, r]; }) };
  }
  function polyArea(pts) { let a = 0; for (let i = 0, n = pts.length; i < n; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n]; a += x1 * y2 - x2 * y1; } return Math.abs(a / 2); }

  // ---------- SVG ----------
  function svg(pn, color = '#5b1025') {
    const d = pn.ex.map(e => [e.outer, ...e.holes].map(r => 'M' + r.map(([x, y]) => `${x.toFixed(3)} ${(pn.h - y).toFixed(3)}`).join('L') + 'Z').join('')).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${pn.w.toFixed(2)}mm" height="${(pn.h + (pn.obj.extras ? 8 : 0)).toFixed(2)}mm" viewBox="0 ${pn.obj.extras ? -8 : 0} ${pn.w.toFixed(3)} ${(pn.h + (pn.obj.extras ? 8 : 0)).toFixed(3)}"><path fill="${color}" fill-rule="evenodd" d="${d}"/></svg>`;
  }

  // ---------- mesh (positions as a flat Float32Array of triangles) ----------
  function subdivide(pos, maxLen) {
    const out = []; const stack = [];
    for (let i = 0; i < pos.length; i += 9) stack.push(pos.slice(i, i + 9));
    const d2 = (t, a, b) => (t[a * 3] - t[b * 3]) ** 2 + (t[a * 3 + 1] - t[b * 3 + 1]) ** 2 + (t[a * 3 + 2] - t[b * 3 + 2]) ** 2;
    const m2 = maxLen * maxLen;
    while (stack.length) {
      const t = stack.pop(); const e = [d2(t, 0, 1), d2(t, 1, 2), d2(t, 2, 0)];
      const k = e.indexOf(Math.max(...e));
      if (e[k] <= m2) { out.push(...t); continue; }
      const a = k, b = (k + 1) % 3, c = (k + 2) % 3;
      const P = i => [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]];
      const A = P(a), B = P(b), Cc = P(c), M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2];
      const tri = (x, y, z) => [...x, ...y, ...z];
      stack.push(tri(A, M, Cc), tri(M, B, Cc));
    }
    return out;
  }
  function bend(pos, pn) {
    const o = pn.obj, W = pn.w, T = o.thick;
    if (o.bend === 'arc') {
      const arc = o.curve * PI / 2, R = W / arc;
      for (let i = 0; i < pos.length; i += 3) { const x = pos[i] - W / 2, z = pos[i + 2] - T / 2, phi = x / R, r = R + z;
        pos[i] = r * Math.sin(phi) + W / 2; pos[i + 2] = r * Math.cos(phi) - R; }
    } else if (o.bend === 'wrap') {
      const R = W / (2 * PI), D = o.dome || 0, H = pn.h;
      for (let i = 0; i < pos.length; i += 3) { const phi = pos[i] / R, u = 2 * pos[i + 1] / H - 1, r = R + pos[i + 2] * (1 + D / T * Math.max(0, 1 - u * u)); // a domed outside, round like a comfort-fit band
        pos[i] = r * Math.cos(phi); pos[i + 2] = r * Math.sin(phi); }
    }
    return pos;
  }

  // ---------- STL (binary) ----------
  function stl(pos) {
    const n = pos.length / 9, buf = new ArrayBuffer(84 + 50 * n), dv = new DataView(buf);
    const head = 'Khayal lattice, units mm'; for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
    dv.setUint32(80, n, true);
    for (let t = 0; t < n; t++) {
      const o = 84 + 50 * t, p = pos.subarray ? pos.subarray(t * 9, t * 9 + 9) : pos.slice(t * 9, t * 9 + 9);
      const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2], vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
      dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
      for (let k = 0; k < 9; k++) dv.setFloat32(o + 12 + 4 * k, p[k], true);
    }
    return new Uint8Array(buf);
  }

  // split triangles along x until no edge spans more than L before bending; a split depends only on its edge, so shared edges split alike and the mesh stays closed
  function refineX(pos, L) {
    let cur = pos;
    for (let it = 0; it < 14; it++) {
      const out = []; let changed = false;
      for (let t = 0; t < cur.length; t += 9) {
        const V = [[cur[t], cur[t + 1], cur[t + 2]], [cur[t + 3], cur[t + 4], cur[t + 5]], [cur[t + 6], cur[t + 7], cur[t + 8]]];
        const f = [0, 1, 2].map(i => Math.abs(V[i][0] - V[(i + 1) % 3][0]) > L);
        const n = f[0] + f[1] + f[2];
        if (!n) { out.push(...V[0], ...V[1], ...V[2]); continue; }
        changed = true;
        const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
        let r = f[0] && !f[2] ? 0 : f[1] && !f[0] ? 1 : f[2] && !f[1] ? 2 : 0; // first flagged edge in winding order
        if (n === 3) r = 0;
        const A = V[r], B = V[(r + 1) % 3], C = V[(r + 2) % 3], m1 = mid(A, B);
        const tri = (...p) => p.forEach(q => out.push(...q));
        if (n === 1) tri(A, m1, C, m1, B, C);
        else if (n === 2) { const m2 = mid(B, C); tri(m1, B, m2, A, m1, m2, A, m2, C); }
        else { const m2 = mid(B, C), m3 = mid(C, A); tri(A, m1, m3, m1, B, m2, m3, m2, C, m1, m2, m3); }
      }
      cur = new Float32Array(out);
      if (!changed) break;
    }
    return cur;
  }
  /* The solid for a bent part, before bending. The flat part is cut into vertical strips of width <= L and each strip's
     faces are triangulated on their own, so no triangle spans more than L across the bend. Strip seams fall on
     points added to every outline, so the strips meet without cracks and the walls follow the outline. */
  function stripSolid(pn, L, triangulate) {
    for (const off of [0, 0.37, 0.61, 0.19]) { const r = stripTry(pn, L, triangulate, off); if (r.ok) return r.out; if (off === 0.19) return r.out; }
  }
  function stripTry(pn, L, triangulate, off) {
    const W = pn.w, T = pn.obj.thick, n = Math.max(1, Math.ceil(W / L)), X = k => k === 0 || k === n ? Math.round(k * W / n * S) : Math.round((k + off) * W / n * S);
    let ok = true;
    const rings = [];
    pn.ex.forEach(e => { rings.push({ r: e.outer, hole: false }); e.holes.forEach(hl => rings.push({ r: hl, hole: true })); });
    const out = [];
    const seamY = new Map(); // crossing points on each seam, so both strips agree to the micron
    const snap = p => { const ys = seamY.get(p[0]); if (!ys) return p; let best = p[1], d = 31; for (const y of ys) { const e = Math.abs(y - p[1]); if (e < d) { d = e; best = y; } } if (d === 31) ok = false; return [p[0], best, p[2]]; };
    const tri = (a, b, c) => { a = snap(a); b = snap(b); c = snap(c);
      const same = (p, q) => p[0] === q[0] && p[1] === q[1] && p[2] === q[2]; if (same(a, b) || same(b, c) || same(a, c)) return;
      out.push(a[0] / S, a[1] / S, a[2], b[0] / S, b[1] / S, b[2], c[0] / S, c[1] / S, c[2]); };
    const paths = rings.map(({ r, hole }) => {
      const seam = new Set(); for (let k = 0; k <= n; k++) seam.add(X(k));
      let ri = r.map(([x, y]) => { let xi = Math.round(x * S); if (seam.has(xi) && xi !== X(0) && xi !== X(n)) xi += 1; return [xi, Math.round(y * S)]; }); // no outline point sits on a strip seam
      const ar = ri.reduce((s, p, i) => { const q = ri[(i + 1) % ri.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
      if ((ar > 0) === hole) ri = ri.reverse(); // outlines anticlockwise, holes clockwise
      const o = [];
      for (let i = 0; i < ri.length; i++) {
        const a = ri[i], b = ri[(i + 1) % ri.length]; o.push(a);
        if (a[0] === b[0]) continue;
        const lo = Math.min(a[0], b[0]), hi = Math.max(a[0], b[0]), ks = [];
        for (let k = 0; k <= n; k++) { const x = X(k); if (x > lo && x < hi) ks.push(x); }
        if (b[0] < a[0]) ks.reverse();
        ks.forEach(x => { const y = Math.round(a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])); o.push([x, y]); if (!seamY.has(x)) seamY.set(x, []); seamY.get(x).push(y); });
      }
      return o.map(([x, y]) => ({ X: x, Y: y }));
    });
    for (let k = 0; k < n; k++) { // faces, one strip at a time
      const x0 = X(k), x1 = X(k + 1), B = 1e9;
      const c = new C.Clipper(); c.PreserveCollinear = true;
      c.AddPaths(paths, C.PolyType.ptSubject, true); c.AddPath([{ X: x0, Y: -B }, { X: x1, Y: -B }, { X: x1, Y: B }, { X: x0, Y: B }], C.PolyType.ptClip, true);
      const tree = new C.PolyTree(); c.Execute(C.ClipType.ctIntersection, tree, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
      C.JS.PolyTreeToExPolygons(tree).forEach(e => {
        const outer = e.outer.map(p => [p.X, p.Y]), holes = e.holes.map(hl => hl.map(p => [p.X, p.Y]));
        const wrapEnds = false; // each end of a wrapped part gets its own wall, so both halves of the seam are closed
        [[outer, false], ...holes.map(hl => [hl, true])].forEach(([r0, hole]) => { // walls, from the same outline as the faces
          const ar = r0.reduce((s2, p, i) => { const q = r0[(i + 1) % r0.length]; return s2 + p[0] * q[1] - q[0] * p[1]; }, 0);
          const r = (ar > 0) === hole ? r0.slice().reverse() : r0;
          for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length];
            if (a[0] === b[0] && (a[0] === x0 || a[0] === x1) && (wrapEnds || (a[0] !== X(0) && a[0] !== X(n)))) continue; // a seam, not an edge
            tri([a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], T]); tri([a[0], a[1], 0], [b[0], b[1], T], [a[0], a[1], T]); }
        });
        const { pts, faces } = triangulate(outer, holes);
        faces.forEach(([i, j, m]) => { let a = pts[i], b = pts[j], d = pts[m];
          if ((b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1]) < 0) [b, d] = [d, b];
          tri([a[0], a[1], T], [b[0], b[1], T], [d[0], d[1], T]); tri([a[0], a[1], 0], [d[0], d[1], 0], [b[0], b[1], 0]); });
      });
    }
    return { out: new Float32Array(out), ok };
  }
  function densify(pts, maxLen) {
    const out = [];
    for (let i = 0, n = pts.length; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.ceil(L / maxLen);
      // the triangulator drops exactly collinear points, which would leave cracks after bending,
      // so each added point is nudged 1 micron off the line, alternately to each side
      const nx = -(b[1] - a[1]) / (L || 1), ny = (b[0] - a[0]) / (L || 1);
      for (let j = 0; j < k; j++) { const e = j ? (j % 2 ? 0.001 : -0.001) : 0;
        out.push([a[0] + (b[0] - a[0]) * j / k + nx * e, a[1] + (b[1] - a[1]) * j / k + ny * e]); }
    }
    return out;
  }
  const bendStep = pn => pn.obj.bend === 'arc' ? 2.5 : pn.objKey === 'ring' ? 0.5 : 2.5;
  return { OBJECTS, ARCH, SHAPES, latticeVec, warp, refineX, stripSolid, panel, densify, bendStep, centerlines, hankin, octa, square, hexagon, svg, subdivide, bend, stl, roundRect, circle };
})();
if (typeof module !== 'undefined') module.exports = KG;
