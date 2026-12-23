// Batch exporter: runs Khayal's geometry kernel headless and writes one binary STL per design.
//
// usage: node export.mjs jobs.jsonl out_dir
//   each line of jobs.jsonl: {"id": "pendant_000", "obj": "pendant", "p": {kind, spacing, strokePct, theta, ...}}
//   writes out_dir/<id>.stl and appends one JSON line per design to out_dir/meta.jsonl
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as THREE from 'three';

const require = createRequire(import.meta.url);
const KG = require('./khayal_kernel.cjs');

// The two helpers below mirror the Khayal app's 3D view (buildPositions, finishBent),
// which lives outside the kernel because it needs three.js.
function buildPositions(pn) {
  if (pn.obj.bend !== 'flat') { // bent parts: strip-triangulated so the faces follow the curve
    const pos = KG.stripSolid(pn, KG.bendStep(pn), (outer, holes) => {
      const o = outer.map(([x, y]) => new THREE.Vector2(x, y));
      const hs = holes.map(hl => hl.map(([x, y]) => new THREE.Vector2(x, y)));
      const faces = THREE.ShapeUtils.triangulateShape(o, hs); // may reverse o and hs in place; read them after
      return { pts: [...o, ...hs.flat()].map(v => [v.x, v.y]), faces };
    });
    let P2 = pos;
    if (pn.obj.dome) { // fine rows across the band, so the domed outside comes out round
      const sw = a => { for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; } return a; };
      P2 = sw(Array.from(KG.refineX(sw(Array.from(pos)), pn.h / 10)));
    }
    KG.bend(P2, pn);
    return finishBent(P2);
  }
  const shapes = pn.ex.map(e => {
    const s = new THREE.Shape(e.outer.map(([x, y]) => new THREE.Vector2(x, y)));
    e.holes.forEach(hl => s.holes.push(new THREE.Path(hl.map(([x, y]) => new THREE.Vector2(x, y)))));
    return s;
  });
  const g = new THREE.ExtrudeGeometry(shapes, { depth: pn.obj.thick, bevelEnabled: false, curveSegments: 1 });
  const pos = new Float32Array((g.index ? g.toNonIndexed() : g).attributes.position.array);
  g.dispose();
  return pos;
}

function finishBent(pos) { // bending can turn the part inside out: flip every face if the signed volume is negative
  let v = 0;
  for (let i = 0; i < pos.length; i += 9)
    v += pos[i] * (pos[i + 4] * pos[i + 8] - pos[i + 5] * pos[i + 7]) - pos[i + 1] * (pos[i + 3] * pos[i + 8] - pos[i + 5] * pos[i + 6]) + pos[i + 2] * (pos[i + 3] * pos[i + 7] - pos[i + 4] * pos[i + 6]);
  if (v < 0) for (let i = 0; i < pos.length; i += 9) for (let j = 0; j < 3; j++) { const t = pos[i + 3 + j]; pos[i + 3 + j] = pos[i + 6 + j]; pos[i + 6 + j] = t; }
  return pos;
}

// Same rule as the app: each object has its own repeat size, and lines never go below the minimum bar.
function fitTo(p, obj) {
  const o = KG.OBJECTS[obj];
  return { ...p, spacing: p.spacing ?? o.spacing, strokePct: Math.min(35, Math.max(p.strokePct, Math.ceil(o.minBar * 112 / (p.spacing ?? o.spacing)))) };
}

const [jobsFile, outDir] = process.argv.slice(2);
if (!jobsFile || !outDir) { console.error('usage: node export.mjs jobs.jsonl out_dir'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const metaPath = path.join(outDir, 'meta.jsonl');
const jobs = fs.readFileSync(jobsFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const out = fs.openSync(metaPath, 'a');
let ok = 0, failed = 0;
for (const job of jobs) {
  const p = job.fit === false ? job.p : fitTo(job.p, job.obj);
  const t0 = performance.now();
  try {
    const pn = KG.panel(p, job.obj);
    const t1 = performance.now();
    const pos = buildPositions(pn);
    const t2 = performance.now();
    const stl = KG.stl(pos);
    fs.writeFileSync(path.join(outDir, `${job.id}.stl`), stl);
    const o = pn.obj;
    fs.writeSync(out, JSON.stringify({
      id: job.id, obj: job.obj, ...p, ok: true,
      triangles: pos.length / 9, openings: pn.openings, filled: pn.filled, bodies: pn.bodies, seam_welded: pn.seamWelded ?? null,
      open_area: pn.openArea, mass_pla_g_2d: pn.massG, w: pn.w, h: pn.h, stroke_mm: pn.stroke,
      spacing_mm: pn.spacing, thick_mm: o.thick, bend: o.bend, min_bar_rule: o.minBar, min_hole_rule: o.minHole,
      ms_panel: t1 - t0, ms_mesh: t2 - t1, ms_total: performance.now() - t0,
    }) + '\n');
    ok++;
  } catch (e) {
    fs.writeSync(out, JSON.stringify({ id: job.id, obj: job.obj, ...p, ok: false, error: String(e && e.message || e) }) + '\n');
    failed++;
  }
}
fs.closeSync(out);
console.log(`exported ${ok} designs, ${failed} failed -> ${outDir}`);
