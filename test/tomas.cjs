/* ═══════════════════════════════════════════════════════════════════════════
   Prueba de lo que se guarda en una toma.

     npx electron test/tomas.cjs

   1. Editarla conserva SU unidad, aunque la sustancia haya cambiado de mg a g.
   2. Repetirla conserva de qué carga del stock salió.
   3. Un hito no pisa las notas que se guardaron con el diálogo ya abierto.
   4. Irse de la vista con el foco en las notas las guarda igual.

   Nunca toca los datos reales: APEX_DATA apunta a un temporal que se borra.
   ═══════════════════════════════════════════════════════════════════════════ */
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(os.tmpdir(), `apex-tomas-${process.pid}`);
process.env.APEX_DATA = DATA;

const { app, BrowserWindow } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const limpiar = () => { try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* nada */ } };
const bail = (w, e) => { console.log(`ABORTADO ${w}`, e?.stack || e || ''); limpiar(); app.exit(3); };
process.on('unhandledRejection', (e) => bail('rechazo', e));
process.on('uncaughtException', (e) => bail('excepción', e));
setTimeout(() => bail('timeout de 60s'), 60000);

app.whenReady().then(async () => {
  const store = require(path.join(ROOT, 'src', 'store.cjs'));
  const t = Date.now();
  const base = { via: 'oral', notas: '', createdAt: t, updatedAt: t };
  // Hoy se anota en g; la toma vieja se anotó en mg.
  await store.collection('sustancias').save({ ...base, id: 's-0001', nombre: 'Cafeína', unidad: 'g', dosisHabitual: 0.2 });
  await store.collection('dosis').save({ ...base, id: 'd-0001', sustanciaId: 's-0001', at: t - 3600000, cantidad: 200, unidad: 'mg', carga: 100, hitos: [] });

  require(path.join(ROOT, 'src', 'ipc.cjs')).register();
  const win = new BrowserWindow({
    x: -20000, y: -20000, width: 1440, height: 900, frame: false, show: false, paintWhenInitiallyHidden: true, backgroundColor: '#090c0c',
    webPreferences: { preload: path.join(ROOT, 'preload.cjs'), contextIsolation: true },
  });
  const errores = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level >= 3) errores.push(e.message); });
  await win.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  win.show();
  await sleep(2200);

  const js = (c) => win.webContents.executeJavaScript(c);
  const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click(); 0`);
  const leer = (id) => store.collection('dosis').get(id);
  const PRIMARIO = '.ox-modal__foot .ox-btn--primary';

  await click('[data-view="registro"]');
  await sleep(700);
  await click('[data-open="d-0001"]');
  await sleep(900);

  await js(`document.getElementById('notas').focus(); document.getElementById('notas').value = 'con café'; document.getElementById('btn-editar').click(); 0`);
  await sleep(900);
  ok('al editar se ve la unidad de la toma', await js(`document.getElementById('f-unidad').textContent`) === 'mg');
  await click(PRIMARIO);
  await sleep(900);
  let d = await leer('d-0001');
  ok('una toma de 200 mg sigue siendo de 200 mg', d.cantidad === 200 && d.unidad === 'mg', JSON.stringify(d));
  ok('y las notas recién escritas no se pierden al editar', d.notas === 'con café', d.notas);

  // El hito se abre con la toma de ahora; las notas cambian después.
  await js(`window.__p = Promise.all([import('./js/dialogos.js'), import('./js/tienda.js')]).then(([D, T]) => {
    const vieja = T.dosis ? T.dosis('d-0001') : window.__apex.S.dosis.find((x) => x.id === 'd-0001');
    return D.dialogoHito(vieja);
  }); 0`);
  await sleep(900);
  await js(`(() => { const n = document.getElementById('notas'); n.value = 'con café y pan'; n.dispatchEvent(new FocusEvent('blur')); })()`);
  await sleep(400);
  await click(PRIMARIO);
  await sleep(700);
  d = await leer('d-0001');
  ok('el hito queda y no pisa las notas', d.hitos.length === 1 && d.notas === 'con café y pan', JSON.stringify(d));

  await js(`import('./js/dialogos.js').then((D) => D.repetirDosis('d-0001')).then(() => 0)`);
  await sleep(600);
  const otra = (await store.collection('dosis').list()).find((x) => x.id !== 'd-0001');
  ok('la repetida sale de la misma carga', otra?.carga === 100 && otra.unidad === 'mg', JSON.stringify(otra));

  await click('[data-view="registro"]');
  await sleep(700);
  await click('[data-open="d-0001"]');
  await sleep(900);
  await js(`(() => { const n = document.getElementById('notas'); n.focus(); n.value = 'al irme'; })()`);
  await click('[data-view="registro"]');
  await sleep(800);
  ok('irse de la vista guarda las notas', (await leer('d-0001')).notas === 'al irme', (await leer('d-0001')).notas);
  ok('sin errores en la consola', !errores.length, errores.join(' | '));

  console.log(`\n${pass} ok, ${fail} fallas`);
  limpiar();
  app.exit(fail ? 1 : 0);
});
