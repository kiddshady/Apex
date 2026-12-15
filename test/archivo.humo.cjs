/* ═══════════════════════════════════════════════════════════════════════════
   Humo del archivo: monta la app con ocho meses de tomas inventadas y archiva
   POR LA INTERFAZ, como lo haría una persona.

     npx electron test/archivo.humo.cjs [carpeta-para-capturas]

   Mira lo que importa: que el archivo quede escrito y se pueda releer, que en
   la app quede solo lo que tiene que quedar, que el stock dé idéntico, que un
   id nuevo no repita uno archivado, que un archivo a medio hacer se termine
   solo, y que la vista de análisis muestre lo que el archivo dice.

   Nunca toca los datos reales: APEX_DATA apunta a un temporal que se borra.
   ═══════════════════════════════════════════════════════════════════════════ */

const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(os.tmpdir(), `apex-archivo-humo-${process.pid}`);
process.env.APEX_DATA = DATA;
const CAPTURAS = process.argv[2] ? path.resolve(process.argv[2]) : null;

const { app, BrowserWindow } = require('electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DIA = 86_400_000; const HORA = 3_600_000; const MIN = 60_000;

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const limpiar = () => { try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* nada */ } };
const bail = (w, e) => { console.log(`ABORTADO ${w}`, e?.stack || e || ''); limpiar(); app.exit(3); };
process.on('unhandledRejection', (e) => bail('rechazo', e));
process.on('uncaughtException', (e) => bail('excepción', e));
setTimeout(() => bail('timeout de 150s'), 150000);

let semilla = 5;
const rnd = () => { semilla = (semilla * 9301 + 49297) % 233280; return semilla / 233280; };
const entre = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const p4 = (n) => String(n).padStart(4, '0');

async function sembrar() {
  const store = require(path.join(ROOT, 'src', 'store.cjs'));
  const ahora = Date.now();
  const sust = [
    { id: 's-0001', nombre: 'Modafinilo', unidad: 'mg', dosisHabitual: 200 },
    { id: 's-0002', nombre: 'Melatonina', unidad: 'mg', dosisHabitual: 3 },
    { id: 's-0003', nombre: 'Zolpidem', unidad: 'mg', dosisHabitual: 10 },
    { id: 's-0004', nombre: 'Midazolam', unidad: 'mg', dosisHabitual: 7.5 },
    { id: 's-0005', nombre: 'Zolpidem + Midazolam', unidad: null, componentes: [{ sustanciaId: 's-0003', cantidad: 10 }, { sustanciaId: 's-0004', cantidad: 7.5 }] },
  ];
  for (const s of sust) await store.collection('sustancias').save({ via: 'oral', notas: '', createdAt: ahora, updatedAt: ahora, ...s });

  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const col = store.collection('dosis');
  let n = 0;
  for (let k = 240; k >= 0; k--) {
    const d0 = hoy.getTime() - k * DIA;
    if (rnd() < 0.8) {
      const at = d0 + entre(8, 10) * HORA + entre(0, 59) * MIN;
      const hitos = rnd() < 0.7 ? [
        { id: `h${n}a`, at: at + entre(30, 70) * MIN, fase: 'onset', intensidad: entre(2, 4), notas: '' },
        { id: `h${n}b`, at: at + entre(90, 160) * MIN, fase: 'pico', intensidad: entre(6, 9), notas: '' },
        { id: `h${n}c`, at: at + entre(400, 600) * MIN, fase: 'fin', intensidad: null, notas: '' },
      ] : [];
      await col.save({ id: `d-${p4(++n)}`, sustanciaId: 's-0001', at, cantidad: 200, unidad: 'mg', via: 'oral', notas: '', hitos, createdAt: at, updatedAt: at });
    }
    if (rnd() < 0.6) {
      const at = d0 + 22 * HORA + entre(0, 50) * MIN;
      await col.save({ id: `d-${p4(++n)}`, sustanciaId: 's-0002', at, cantidad: 3, unidad: 'mg', via: 'sublingual', notas: '', hitos: [], createdAt: at, updatedAt: at });
    }
    if (rnd() < 0.15) {
      const at = d0 + 23 * HORA + entre(0, 40) * MIN;
      await col.save({ id: `d-${p4(++n)}`, sustanciaId: 's-0005', at, cantidad: null, unidad: null, via: 'oral', notas: '', hitos: [
        { id: `h${n}a`, at: at + 15 * MIN, fase: 'onset', intensidad: 5, notas: '' },
        { id: `h${n}b`, at: at + 45 * MIN, fase: 'pico', intensidad: 9, notas: '' },
      ], componentes: [{ sustanciaId: 's-0003', cantidad: 10, unidad: 'mg' }, { sustanciaId: 's-0004', cantidad: 7.5, unidad: 'mg' }], createdAt: at, updatedAt: at });
    }
  }
  const ing = store.collection('ingresos');
  let ni = 0;
  for (let k = 240; k > 0; k -= 30) {
    await ing.save({ id: `i-${p4(++ni)}`, sustanciaId: 's-0001', marca: 'Vigicer', presentacion: 'Comprimidos', carga: 200, unidad: 'mg', unidadesPorEnvase: 30, envases: 1, at: hoy.getTime() - k * DIA + 11 * HORA, notas: '', createdAt: ahora, updatedAt: ahora });
  }
  await ing.save({ id: `i-${p4(++ni)}`, sustanciaId: 's-0003', marca: 'Nocte', presentacion: 'Comprimidos', carga: 10, unidad: 'mg', unidadesPorEnvase: 30, envases: 2, at: hoy.getTime() - 200 * DIA, notas: '', createdAt: ahora, updatedAt: ahora });
  await store.collection('recuentos').save({ id: 'c-0001', sustanciaId: 's-0001', carga: 200, unidad: 'mg', contadas: 12, at: hoy.getTime() - 150 * DIA, notas: '', createdAt: ahora, updatedAt: ahora });
  await store.collection('recuentos').save({ id: 'c-0002', sustanciaId: 's-0001', carga: 200, unidad: 'mg', contadas: 20, at: hoy.getTime() - 10 * DIA, notas: '', createdAt: ahora, updatedAt: ahora });
  return n;
}

app.whenReady().then(async () => {
  const sembradas = await sembrar();
  require(path.join(ROOT, 'src', 'ipc.cjs')).register();
  const win = new BrowserWindow({
    x: -20000, y: -20000, width: 1440, height: 900, frame: false, show: false, paintWhenInitiallyHidden: true, backgroundColor: '#090c0c',
    webPreferences: { preload: path.join(ROOT, 'preload.cjs'), contextIsolation: true },
  });
  const errores = [];
  win.webContents.on('console-message', (e) => { if (e.level >= 2) errores.push(`${e.level}: ${e.message}`); });
  await win.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  win.show();
  await sleep(2400);

  const js = (c) => win.webContents.executeJavaScript(c);
  const click = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  const cuenta = (sel) => js(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const texto = (sel) => js(`document.querySelector(${JSON.stringify(sel)})?.textContent.replace(/\\s+/g, ' ').trim() ?? null`);
  const foto = async (nombre) => {
    if (!CAPTURAS) return;
    fs.mkdirSync(CAPTURAS, { recursive: true });
    fs.writeFileSync(path.join(CAPTURAS, `${nombre}.png`), (await win.webContents.capturePage()).toPNG());
  };
  const stocks = () => js(`import('./js/tienda.js').then((T) => T.stocksActuales().map((p) => [p.clave, Math.round(p.restantes * 1e6) / 1e6]))`);
  const dirDosis = path.join(DATA, 'dosis');

  console.log(`\n1. Antes (${sembradas} tomas sembradas)`);
  ok('la app cargó todas', await js('window.__apex.S.dosis.length') === sembradas);
  const stockAntes = await stocks();
  ok('hay stocks para comparar', stockAntes.length >= 2, JSON.stringify(stockAntes));

  console.log('\n2. La vista Archivo, vacía');
  await click('[data-view="archivo"]');
  await sleep(1200);
  ok('se ve el rail marcado en Archivo', await js(`document.querySelector('.ox-navitem[data-view="archivo"]').classList.contains('is-active')`));
  ok('sin archivos, el vacío lo explica', /Todavía no hay archivos/.test(await texto('#arch-lista') || ''));
  await foto('01-archivo-vacio');

  console.log('\n3. Archivar por el diálogo');
  await click('#btn-archivar');
  await sleep(800);
  ok('se abre el diálogo', await cuenta('.ox-modal') === 1);
  const aviso = await texto('#f-total');
  ok('el aviso dice cuántas tomas se van', /Se van \d+ tomas/.test(aviso || ''), aviso);
  ok('y que el stock de hoy no cambia', /lo que hay hoy no cambia|El stock no cambia/.test(aviso || ''), aviso);
  ok('el botón Archivar está habilitado', await js(`document.querySelector('.ox-modal__foot .ox-btn--primary').disabled === false`));
  const corte = await js(`import('./js/archivo.js').then((A) => A.cortesPosibles(window.__apex.S.dosis)[0])`);
  await foto('02-dialogo');
  await click('.ox-modal__foot .ox-btn--primary');
  for (let i = 0; i < 60 && !(await js(`!!document.querySelector('[data-arch]')`)); i++) await sleep(200);
  await sleep(600);
  await foto('03-archivado');

  console.log('\n4. El disco después');
  const archivos = fs.readdirSync(path.join(DATA, 'archivos')).filter((f) => f.endsWith('.apex'));
  ok('quedó un archivo .apex', archivos.length === 1, JSON.stringify(archivos));
  const arch = JSON.parse(fs.readFileSync(path.join(DATA, 'archivos', archivos[0]), 'utf8'));
  ok('el archivo trae las tomas que decía el corte', arch.dosis.length === corte.tomas, `${arch.dosis.length} vs ${corte.tomas}`);
  ok('todas sus tomas son de antes del corte', arch.dosis.every((d) => d.at < corte.corte));
  ok('trae las sustancias que nombra', ['s-0001', 's-0002'].every((id) => arch.sustancias.some((s) => s.id === id)));
  const quedan = fs.readdirSync(dirDosis).filter((f) => f.endsWith('.json'));
  ok('en la app quedan las demás tomas', quedan.length === sembradas - corte.tomas, `${quedan.length}`);
  ok('archivadas + en la app = todas', arch.dosis.length + quedan.length === sembradas);
  ok('ninguna toma archivada sigue en la carpeta', arch.dosis.every((d) => !quedan.includes(`${d.id}.json`)));
  ok('el diario se borró', !fs.existsSync(path.join(DATA, 'archivando.json')));
  ok('el espejo de la app tiene lo mismo que el disco', await js('window.__apex.S.dosis.length') === quedan.length);
  const saldos = fs.readdirSync(path.join(DATA, 'ingresos')).map((f) => JSON.parse(fs.readFileSync(path.join(DATA, 'ingresos', f), 'utf8'))).filter((i) => i.saldo);
  ok('hay un ingreso de saldo por stock con historia archivada', saldos.length === 2, JSON.stringify(saldos.map((s) => s.sustanciaId)));
  ok('el saldo cae un milisegundo antes del corte', saldos.every((s) => s.at === corte.corte - 1));
  const stockDespues = await stocks();
  ok('el stock da idéntico', JSON.stringify(stockDespues) === JSON.stringify(stockAntes), `${JSON.stringify(stockAntes)} → ${JSON.stringify(stockDespues)}`);
  const maxArch = Math.max(...arch.dosis.map((d) => Number(d.id.slice(2))));
  const cont = JSON.parse(fs.readFileSync(path.join(DATA, 'contadores.json'), 'utf8'));
  ok('el contador guarda el id más alto archivado', cont.dosis?.d === maxArch, JSON.stringify(cont));

  console.log('\n5. Un id nuevo no repite uno archivado');
  // Se archivan también las tomas nuevas en la carpeta, para el peor caso: la
  // carpeta vacía, y el siguiente id tendría que seguir después del archivo.
  const nuevo = await js(`import('./js/tienda.js').then((T) => T.guardarDosis({ sustanciaId: 's-0002', at: Date.now(), cantidad: 3, unidad: 'mg', via: 'sublingual', notas: '' }))`);
  ok('la toma nueva tiene un id más alto que todo', Number(nuevo.id.slice(2)) > Math.max(maxArch, ...quedan.map((f) => Number(f.slice(2, -5)))), nuevo.id);
  const store = require(path.join(ROOT, 'src', 'store.cjs'));
  for (const f of fs.readdirSync(dirDosis)) fs.renameSync(path.join(dirDosis, f), path.join(DATA, `aparte-${f}`));
  const conVacia = await store.collection('dosis').nextId('d');
  ok('con la carpeta vacía, el id sigue después de lo archivado', Number(conVacia.slice(2)) === maxArch + 1, conVacia);
  for (const f of fs.readdirSync(DATA).filter((x) => x.startsWith('aparte-'))) fs.renameSync(path.join(DATA, f), path.join(dirDosis, f.slice(7)));

  console.log('\n6. La lista y el análisis');
  ok('la lista muestra el archivo', await cuenta('[data-arch]') === 1);
  const fila = await texto('[data-arch]');
  ok('la fila dice el período y las tomas', /–/.test(fila) && new RegExp(`${corte.tomas} tomas`).test(fila), fila);
  await click('[data-arch]');
  await sleep(1400);
  ok('se abre el análisis', await js(`window.__apex.Router.name === 'archivo' && !!window.__apex.Router.param`));
  ok('dice que es de solo lectura', /solo lectura/.test(await texto('.ox-viewhead__sub') || ''));
  ok('las tomas del archivo en la cifra grande', await texto('.ap-kpi .ox-stat__value') === String(corte.tomas), await texto('.ap-kpi .ox-stat__value'));
  ok('una fila por sustancia con tomas', await cuenta('[data-arch-sust]') === new Set(arch.dosis.map((d) => d.sustanciaId)).size);
  ok('se dibujó la línea', await cuenta('#arch-linea svg') > 0);
  ok('se dibujó el mapa', await cuenta('#arch-mapa svg, #arch-mapa .ap-cal, #arch-mapa *') > 0);
  const filas0 = await cuenta('#arch-dias .ox-listitem');
  ok('el registro arranca con una tanda, no con todo', filas0 > 0 && filas0 < arch.dosis.length, `${filas0} de ${arch.dosis.length}`);
  ok('las filas son de solo lectura (sin acciones)', await cuenta('#arch-dias .ox-rowactions, #arch-dias [data-open]') === 0);
  await foto('04-analisis');
  await js(`document.querySelector('#arch-analisis').scrollTop = 1e7; true`);
  await sleep(900);
  await js(`document.querySelector('#arch-analisis').scrollTop = 1e7; true`);
  await sleep(900);
  ok('al bajar, entran más tandas', await cuenta('#arch-dias .ox-listitem') > filas0, `${await cuenta('#arch-dias .ox-listitem')}`);
  for (let i = 0; i < 40; i++) { await js(`document.querySelector('#arch-analisis').scrollTop = 1e7; true`); await sleep(120); }
  ok('al final están todas', await cuenta('#arch-dias .ox-listitem') === arch.dosis.length, `${await cuenta('#arch-dias .ox-listitem')}`);

  await click('[data-arch-sust="s-0001"]');
  await sleep(1200);
  ok('click en una sustancia la filtra', /Perfil de Modafinilo/.test(await texto('#arch-analisis') || ''));
  ok('se ve su perfil con medianas', await cuenta('.ap-perfil__item') >= 7);
  ok('y sus curvas', await cuenta('#arch-curvas svg') > 0);
  const tomasMod = arch.dosis.filter((d) => d.sustanciaId === 's-0001').length;
  ok('la cifra grande cuenta solo esa sustancia', await texto('.ap-kpi .ox-stat__value') === String(tomasMod), `${await texto('.ap-kpi .ox-stat__value')} vs ${tomasMod}`);
  await js(`document.querySelector('#arch-analisis').scrollTop = 0; true`);
  await sleep(400);
  await foto('05-analisis-sustancia');
  await click('#f-arch-mapa [data-value="semana"]');
  await sleep(900);
  ok('el mapa cambia a semana × hora', await js(`document.querySelector('#f-arch-mapa .is-active')?.dataset.value`) === 'semana');

  console.log('\n7. Un archivo a medio hacer se termina solo');
  // Se simula un corte a mitad: el diario escrito, nada más hecho.
  const archivoJs = path.join(ROOT, 'src', 'archivo.cjs');
  const A = require(archivoJs);
  const una = store.collection('dosis');
  const vieja = (await una.list()).sort((a, b) => a.at - b.at)[0];
  const diario = {
    nombre: 'apex-prueba-diario.apex',
    archivo: { app: 'apex', tipo: 'archivo', formato: 1, id: 'a-prueba', desde: vieja.at, hasta: vieja.at + 1, resumen: { tomas: 1 }, sustancias: [], dosis: [vieja], ingresos: [], recuentos: [], saldos: [] },
    saldos: [],
    borrar: { dosis: [vieja.id], ingresos: [], recuentos: [] },
  };
  await store.writeJSON(A.DIARIO, diario);
  await js(`import('./js/tienda.js').then((T) => T.cargarTodo())`);
  ok('al recargar, el diario se completó y se borró', !fs.existsSync(A.DIARIO));
  ok('la toma quedó en el archivo nuevo', JSON.parse(fs.readFileSync(path.join(A.DIR, 'apex-prueba-diario.apex'), 'utf8')).dosis[0].id === vieja.id);
  ok('y salió de la carpeta', !fs.existsSync(path.join(dirDosis, `${vieja.id}.json`)));
  ok('el espejo no la tiene', await js(`!window.__apex.S.dosis.some((d) => d.id === ${JSON.stringify(vieja.id)})`));

  console.log('\n8. Sin errores');
  ok('sin errores en la consola', errores.length === 0, errores.slice(0, 5).join(' | '));

  console.log(`\n═══ ${pass} ok · ${fail} fallas ═══\n`);
  win.destroy();
  limpiar();
  app.exit(fail ? 1 : 0);
});
