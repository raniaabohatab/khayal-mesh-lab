// Copies Khayal's geometry kernel (the `KG` module) out of the Khayal web app into
// khayal_kernel.cjs, so the same pattern rules and mesh code can run headless in Node.
//
// usage: node extract_kernel.mjs [path/to/khayal/index.html]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = process.argv[2] || path.join(os.homedir(), 'Desktop/portfolio/public/khayal/index.html');
const html = fs.readFileSync(src, 'utf8');

const start = html.indexOf('const KG = (() => {');
const endMarker = "if (typeof module !== 'undefined') module.exports = KG;";
const end = html.indexOf(endMarker);
if (start < 0 || end < 0) throw new Error(`Could not find the KG kernel in ${src}`);

const kernel = html.slice(start, end + endMarker.length);
const header = `/* Khayal geometry kernel, extracted from the Khayal web app by extract_kernel.mjs.
   Pattern rules -> strap centre-lines -> printable 2D panel -> 3D mesh. Units are millimetres.
   Do not edit by hand: re-run extract_kernel.mjs after changing Khayal. */\n`;
fs.writeFileSync(path.join(here, 'khayal_kernel.cjs'), header + kernel + '\n');
console.log(`kernel: ${kernel.split('\n').length} lines from ${src}`);
