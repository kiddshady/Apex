/* ═══════════════════════════════════════════════════════════════════════════
   Banco de rendimiento de Apex.

   Siembra N tomas inventadas (con hitos, combinaciones, stock y recuentos) en
   una carpeta temporal, monta la app y cronometra lo que se siente lento:
   el arranque (leer el disco), cada vista y registrar una toma nueva.

     npx electron test/rendimiento.cjs            → 800 tomas
     npm run rendimiento -- 3000                  → con 3000

   Con PERFIL=<vista>[:<param>[:<js previo>]] en vez de la tabla saca el
   perfil de CPU de esa vista (lo que más tiempo propio se lleva):
     PERFIL="registro::window.__apex.S.ajustes.rangoRegistro='todo'" npm run rendimiento -- 3000

   Nunca toca los datos reales: APEX_DATA apunta a un temporal que se borra.
   ═══════════════════════════════════════════════════════════════════════════ */

const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const N = process.argv.slice(2).map(Number).find((n) => n > 0) || 800;
const DATA = path.join(os.tmpdir(), `apex-rendimiento-${process.pid}-${N}`);
process.env.APEX_DATA = DATA;

const { app, BrowserWindow } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DIA = 86_400_000; const HORA = 3_600_000; const MIN = 60_000;

let semilla = 11;
const rnd = () => { semilla = (semilla * 9301 + 49297) % 233280; return semilla / 233280; };
const entre = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const p4 = (n) => String(n).padStart(4, '0');

async function sembrar() {
  const store = require(path.join(ROOT, 'src', 'store.cjs'));
  const ahora = Date.now();
  const sust = [
    { id: 's-0001', nombre: 'Modafinilo', unidad: 'mg', dosisHabitual: 200, esquema: { modo: 'demanda' } },
    { id: 's-0002', nombre: 'Metilfenidato', unidad: 'mg', dosisHabitual: 10 },
    { id: 's-0003', nombre: 'Melatonina', unidad: 'mg', dosisHabitual: 3 },
    { id: 's-0004', nombre: 'Lamotrigina', unidad: 'mg', dosisHabitual: 200, esquema: { modo: 'fijo', tomasDia: 2 } },
    { id: 's-0005', nombre: 'Zolpidem', unidad: 'mg', dosisHabitual: 10, esquema: { modo: 'fijo', tomasDia: 1 } },
    { id: 's-0006', nombre: 'Midazolam', unidad: 'mg', dosisHabitual: 7.5 },
    { id: 's-0007', nombre: 'Zolpidem + Midazolam', unidad: null, componentes: [{ sustanciaId: 's-0005', cantidad: 10 }, { sustanciaId: 's-0006', cantidad: 7.5 }] },
  ];
  for (const s of sust) await store.collection('sustancias').save({ via: 'oral', notas: '', createdAt: ahora, updatedAt: ahora, ...s });

  // N tomas repartidas en ~N/4 días hacia atrás (unas 4 por día, como uso real).
  const dias = Math.max(30, Math.ceil(N / 4));
  const col = store.collection('dosis');
  const escrituras = [];
  for (let n = 1; n <= N; n++) {
    const at = ahora - Math.floor(rnd() * dias * DIA);
    const r = rnd();
    const sid = r < 0.35 ? 's-0001' : r < 0.55 ? 's-0004' : r < 0.7 ? 's-0003' : r < 0.85 ? 's-0002' : r < 0.95 ? 's-0005' : 's-0007';
    const hitos = rnd() < 0.6 ? [
      { id: `h${n}a`, at: at + entre(20, 60) * MIN, fase: 'onset', intensidad: entre(2, 5), notas: '' },
      { id: `h${n}b`, at: at + entre(70, 150) * MIN, fase: 'pico', intensidad: entre(6, 9), notas: '' },
      { id: `h${n}c`, at: at + entre(200, 400) * MIN, fase: 'fin', intensidad: null, notas: '' },
    ] : [];
    const d = sid === 's-0007'
      ? { sustanciaId: sid, at, cantidad: null, unidad: null, componentes: [{ sustanciaId: 's-0005', cantidad: 10, unidad: 'mg' }, { sustanciaId: 's-0006', cantidad: 7.5, unidad: 'mg' }] }
      : { sustanciaId: sid, at, cantidad: sust.find((s) => s.id === sid).dosisHabitual, unidad: 'mg' };
    escrituras.push(col.save({ ...d, id: `d-${p4(n)}`, via: 'oral', notas: '', hitos, createdAt: at, updatedAt: at }));
    if (escrituras.length >= 200) await Promise.all(escrituras.splice(0));
  }
  await Promise.all(escrituras);

  const ing = store.collection('ingresos');
  for (let k = 0; k < Math.ceil(dias / 30); k++) {
    await ing.save({ id: `i-${p4(k + 1)}`, sustanciaId: k % 2 ? 's-0004' : 's-0001', carga: 200, unidad: 'mg', unidadesPorEnvase: 30, envases: 3, at: ahora - (dias - k * 30) * DIA, createdAt: ahora, updatedAt: ahora });
  }
  await store.collection('recuentos').save({ id: 'c-0001', sustanciaId: 's-0001', carga: 200, unidad: 'mg', contadas: 40, at: ahora - 10 * DIA, createdAt: ahora, updatedAt: ahora });
}

async function medir() {
  require(path.join(ROOT, 'src', 'ipc.cjs')).register();
  const win = new BrowserWindow({
    x: -20000, y: -20000, width: 1440, height: 900, frame: false, show: false, paintWhenInitiallyHidden: true,
    webPreferences: { preload: path.join(ROOT, 'preload.cjs'), contextIsolation: true },
  });
  const errores = [];
  win.webContents.on('console-message', (e) => { if (e.level >= 2) errores.push(e.message); });

  const t0 = Date.now();
  await win.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  win.show();
  const js = (c) => win.webContents.executeJavaScript(c);
  // Arranque: hasta que el espejo tiene las tomas y la primera vista está pintada.
  while (!(await js(`!!(window.__apex && window.__apex.S.dosis.length && window.__apex.Router.name)`))) await sleep(5);
  const arranque = Date.now() - t0;
  await sleep(800);

  /* Una vista: lo que tarda Router.go en armarla (sincrónico) más el layout y
     el pintado del primer cuadro (dos rAF). */
  const vista = (nombre, param = null) => js(`new Promise((ok) => {
    const R = window.__apex.Router;
    const t = performance.now();
    R.go('ajustes'); R.go(${JSON.stringify(nombre)}, ${JSON.stringify(param)});
    const js = performance.now() - t;
    requestAnimationFrame(() => requestAnimationFrame(() => ok({ js, total: performance.now() - t })));
  })`);


  if (process.env.PERFIL) {
    const dbg = win.webContents.debugger; dbg.attach('1.3');
    await dbg.sendCommand('Profiler.enable'); await dbg.sendCommand('Profiler.setSamplingInterval', { interval: 100 });
    const [v, p, extra] = process.env.PERFIL.split(':');
    if (extra) await js(extra);
    await dbg.sendCommand('Profiler.start');
    await vista(v, p || null);
    const { profile } = await dbg.sendCommand('Profiler.stop');
    const self = new Map(); const dt = profile.timeDeltas; const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    profile.samples.forEach((id, i) => { const n = byId.get(id); const k = `${n.callFrame.functionName || '(anon)'} ${path.basename(n.callFrame.url)}:${n.callFrame.lineNumber + 1}`; self.set(k, (self.get(k) || 0) + (dt[i] || 0)); });
    console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 18).map(([k, us]) => `  ${(us / 1000).toFixed(1).padStart(8)} ms  ${k}`).join('\n'));
    win.destroy(); return;
  }

  const filas = [['arranque', arranque, null]];
  for (const [v, p] of [['inicio'], ['esquema'], ['registro'], ['sustancias'], ['sustancia', 's-0001'], ['dosis', 'd-0001'], ['stock'], ['reservas'], ['graficos']]) {
    await vista(v, p); await sleep(150);
    const r = await vista(v, p);
    filas.push([`vista ${v}`, r.total, r.js]);
    await sleep(300);
  }
  // Registro con «Todo»: el peor caso de la lista.
  await js(`window.__apex.S.ajustes.rangoRegistro = 'todo'; true`);
  const rt = await vista('registro');
  filas.push(['vista registro (todo)', rt.total, rt.js]);
  await js(`window.__apex.S.ajustes.rangoRegistro = '30d'; window.__apex.S.ajustes.rangoGraficos = 'todo'; true`);
  const gt = await vista('graficos');
  filas.push(['vista graficos (todo)', gt.total, gt.js]);

  // Registrar una toma: lo que tarda guardarla (id nuevo + disco + espejo).
  const g = await js(`import('./js/tienda.js').then(async (T) => {
    const t = performance.now();
    await T.guardarDosis({ sustanciaId: 's-0003', at: Date.now(), cantidad: 3, unidad: 'mg', via: 'oral', notas: '' });
    return performance.now() - t;
  })`);
  filas.push(['guardar una toma', g, null]);

  console.log(`\n  ${N} tomas`);
  for (const [k, total, jsms] of filas) {
    console.log(`  ${k.padEnd(24)} ${String(Math.round(total)).padStart(6)} ms${jsms != null ? `   (js ${Math.round(jsms)} ms)` : ''}`);
  }
  if (errores.length) console.log('  errores:', errores.slice(0, 5));
  win.destroy();
}

app.whenReady().then(async () => {
  try {
    await sembrar();
    await medir();
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    fs.rmSync(DATA, { recursive: true, force: true });
    app.quit();
  }
});
