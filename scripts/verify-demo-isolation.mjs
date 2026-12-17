// Verificación de aislamiento del modo prueba/diseño.
//
// Uso:
//   npm run build && node scripts/verify-demo-isolation.mjs dist
//   npm run build:demo && node scripts/verify-demo-isolation.mjs dist --demo
//
// Sin --demo (build de producción): falla si el bundle contiene el banner
// de prueba, datos semilla o el namespace demo. Con --demo: falla si el
// bundle NO contiene el banner (es decir, si el modo prueba no entró).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const distDir = process.argv[2] || 'dist';
const expectDemo = process.argv.includes('--demo');

const DEMO_MARKERS = ['MODO PRUEBA', 'barbachu.demo.', 'Empleado Prueba', 'Admin Prueba', 'PRUEBA — no se envió'];

function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectFiles(full));
    else if (/\.(js|css|html)$/.test(entry)) out.push(full);
  }
  return out;
}

let files;
try {
  files = collectFiles(distDir);
} catch {
  process.stderr.write(`No se encontró ${distDir}/. Corre primero el build correspondiente.` + '\n');
  process.exit(2);
}

if (files.length === 0) {
  process.stderr.write(`No hay archivos JS/CSS/HTML en ${distDir}/. ¿Corrió el build?` + '\n');
  process.exit(2);
}

const found = new Map();
for (const file of files) {
  const content = readFileSync(file, 'utf8');
  for (const marker of DEMO_MARKERS) {
    if (content.includes(marker)) {
      if (!found.has(marker)) found.set(marker, []);
      found.get(marker).push(file);
    }
  }
}

if (expectDemo) {
  if (!found.has('MODO PRUEBA')) {
    process.stderr.write('FALLO: el build demo no contiene el banner "MODO PRUEBA".' + '\n');
    process.exit(1);
  }
  process.stdout.write(`OK: build demo con banner de prueba (${[...found.keys()].join(', ')}).` + '\n');
} else {
  if (found.size > 0) {
    process.stderr.write('FALLO: el build de producción contiene código/datos demo:' + '\n');
    for (const [marker, inFiles] of found) {
      process.stderr.write(`  "${marker}" en ${inFiles.join(', ')}` + '\n');
    }
    process.exit(1);
  }
  process.stdout.write('OK: el build de producción no contiene banner, semilla ni namespace demo.' + '\n');
}
