/* ═══════════════════════════════════════════════════════════════════════════
   APEX — estado compartido

   Vive aparte de `app.js` por una razón concreta: `app.js` importa las vistas y
   las vistas necesitan tocar el estado. Si el estado viviera en `app.js`, cada
   vista tendría que importarlo de vuelta y el ciclo de imports se arregla solo
   hasta el día que deja de hacerlo.

   Es un espejo en memoria de lo que hay en disco. Las vistas leen de acá y
   nunca hacen IPC para dibujarse: si cada repintado pidiera los datos de
   nuevo, navegar entre vistas parpadearía. Cada escritura pasa por acá, así el
   espejo y el disco nunca se desencuentran.
   ═══════════════════════════════════════════════════════════════════════════ */

import { relTime, fmtDosis, fmtQty } from './format.js';
import { esc, path as rutaHTML } from './ui.js';
import { alternar, frase, numero, swap } from './motion.js';
import { estadoDosis, esCombinacion, normalizarEsquema, stocks, estadoReserva } from './pk.js';
import { planArchivo, armarArchivo, nombreArchivo, compararStocks } from './archivo.js';

export const api = window.onyx;
export const apex = window.apex;

const colSustancias = api.col('sustancias');
const colDosis = api.col('dosis');
const colIngresos = api.col('ingresos');
const colReservas = api.col('reservas');
const colRecuentos = api.col('recuentos');

export const S = {
  info: null,
  ajustes: {},
  sustancias: [],
  dosis: [],           // siempre de la más reciente a la más vieja
  ingresos: [],        // idem
  reservas: [],        // idem, por la fecha en que se guardaron
  recuentos: [],       // idem
  ultimoGuardado: null,
};

const porFechaDesc = (a, b) => (b.at || 0) - (a.at || 0);
const porNombre = (a, b) => String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');

export async function cargarTodo() {
  // Un archivo que quedó a medio hacer (la app se cortó archivando) se
  // termina antes de leer nada: si no, se verían las tomas Y su saldo.
  await apex.archivo.pendiente();
  const [info, ajustes, sustancias, dosis, ingresos, reservas, recuentos] = await Promise.all([
    api.info(), api.settings.get(), colSustancias.list(), colDosis.list(), colIngresos.list(), colReservas.list(), colRecuentos.list(),
  ]);
  S.ingresos = ingresos.sort(porFechaDesc);
  S.reservas = reservas.sort(porFechaDesc);
  S.recuentos = recuentos.sort(porFechaDesc);
  S.info = info;
  S.ajustes = ajustes;
  S.sustancias = sustancias.sort(porNombre);
  S.dosis = dosis.sort(porFechaDesc);
}

/* ── Lecturas ────────────────────────────────────────────────────────────── */

export const sustancia = (id) => S.sustancias.find((s) => s.id === id) || null;
export const dosis = (id) => S.dosis.find((d) => d.id === id) || null;
export const dosisDe = (sustanciaId) => S.dosis.filter((d) => d.sustanciaId === sustanciaId);
/* Una sustancia SUELTA es lo que se toma de vez en cuando —un AINE, un
   antigripal— y se quiere anotar sin darlo de alta como medicamento. Por
   dentro es una sustancia más (así la toma se lista, se edita y se repite
   igual que cualquiera), pero marcada `suelta: true`: no aparece en
   Sustancias, Esquema, Stock ni Gráficos, ni en los selectores de esas
   partes. Vive en el Registro, en Hoy y en el diálogo de registrar. */
export const esSuelta = (s) => !!s?.suelta;
export const activas = () => S.sustancias.filter((s) => !s.archivada && !s.suelta);
/** Las sueltas que ya tienen alguna toma: las que el registro ofrece para repetir.
    Una suelta sin tomas (un nombre mal tipeado cuya toma se borró) no estorba. */
export function sueltasUsadas() {
  const con = new Set(S.dosis.map((d) => d.sustanciaId));
  return S.sustancias.filter((s) => s.suelta && con.has(s.id));
}
/** Las tomas de medicación: todas menos las sueltas. Lo que miran los gráficos. */
export const dosisMedicacion = () => S.dosis.filter((d) => !esSuelta(sustancia(d.sustanciaId)));
/** Las sustancias activas que tienen esquema: la vista Esquema y su contador. */
export const delEsquema = () => activas().filter((s) => !esCombinacion(s) && normalizarEsquema(s.esquema));

export function nombreSustancia(id) {
  return sustancia(id)?.nombre || 'Sustancia eliminada';
}

/** La cantidad de una toma: «200 mg», o en una combinación «10 mg + 7,5 mg»
    (en el orden de los componentes, que es el del nombre). */
export function cantidadDosis(d) {
  if (d.componentes?.length) return d.componentes.map((c) => fmtDosis(c.cantidad, c.unidad)).join(' + ');
  return fmtDosis(d.cantidad, d.unidad);
}

/** La dosis habitual de una sustancia en texto, o '' si no tiene. */
export function habitualSustancia(s) {
  if (esCombinacion(s)) {
    return s.componentes.map((c) => fmtDosis(c.cantidad, sustancia(c.sustanciaId)?.unidad || '')).join(' + ');
  }
  return Number(s?.dosisHabitual) > 0 ? fmtDosis(s.dosisHabitual, s.unidad) : '';
}

/** «Fijo · 2 por día · 150–300 mg por toma · 8 y 20 h» · «A demanda · desde 200 mg» */
export function textoEsquema(s) {
  const e = normalizarEsquema(s?.esquema);
  if (!e) return '';
  const u = s.unidad || '';
  const rango = e.min != null && e.max != null
    ? (e.min === e.max ? fmtDosis(e.min, u) : `${fmtQty(e.min)}–${fmtDosis(e.max, u)}`)
    : e.min != null ? `desde ${fmtDosis(e.min, u)}` : e.max != null ? `hasta ${fmtDosis(e.max, u)}` : '';
  return [
    e.modo === 'fijo' ? `Fijo · ${e.tomasDia === 1 ? '1 por día' : `${e.tomasDia} por día`}` : 'A demanda',
    rango ? `${rango} por toma` : null,
    e.cuando || null,
  ].filter(Boolean).join(' · ');
}

/** Los stocks de ahora, calculados sobre el espejo. */
export const stocksActuales = () => stocks(S.ingresos, S.dosis, S.recuentos);
export const ingreso = (id) => S.ingresos.find((i) => i.id === id) || null;
export const recuento = (id) => S.recuentos.find((r) => r.id === id) || null;

export const reserva = (id) => S.reservas.find((r) => r.id === id) || null;
/** Las reservas a las que todavía les queda algo, cada una con su estado. */
export const reservasVigentes = () => S.reservas
  .map((r) => ({ r, e: estadoReserva(r) }))
  .filter(({ e }) => e.restantes > 1e-9);

/** Las combinaciones que llevan a esta sustancia adentro. */
export const combinacionesCon = (id) => S.sustancias.filter((s) => esCombinacion(s) && s.componentes.some((c) => c.sustanciaId === id));

/** «Modafinilo 200 mg» · «Zolpidem + Midazolam 10 mg + 7,5 mg» */
export function etiquetaDosis(d) {
  return `${nombreSustancia(d.sustanciaId)} ${cantidadDosis(d)}`;
}

/** Los episodios todavía abiertos (sin «fin», en las últimas 24 h). */
export function enCurso(ahora = Date.now()) {
  return S.dosis.filter((d) => estadoDosis(d, ahora) === 'running');
}

/* ── Escrituras ──────────────────────────────────────────────────────────── */

function tocar() {
  S.ultimoGuardado = Date.now();
  pintarChrome();
}

export async function guardarSustancia(s) {
  const ahora = Date.now();
  const item = { ...s, createdAt: s.createdAt || ahora, updatedAt: ahora };
  if (!item.id) item.id = await colSustancias.nextId('s');
  await colSustancias.save(item);
  S.sustancias = [...S.sustancias.filter((x) => x.id !== item.id), item].sort(porNombre);
  tocar();
  return item;
}

export async function borrarSustancia(id) {
  await colSustancias.remove(id);
  S.sustancias = S.sustancias.filter((x) => x.id !== id);
  tocar();
}

export async function guardarDosis(d) {
  const ahora = Date.now();
  const item = { ...d, hitos: d.hitos || [], createdAt: d.createdAt || ahora, updatedAt: ahora };
  if (!item.id) item.id = await colDosis.nextId('d');
  await colDosis.save(item);
  S.dosis = [...S.dosis.filter((x) => x.id !== item.id), item].sort(porFechaDesc);
  tocar();
  return item;
}

export async function borrarDosis(id) {
  await colDosis.remove(id);
  S.dosis = S.dosis.filter((x) => x.id !== id);
  tocar();
}

export async function guardarIngreso(i) {
  const ahora = Date.now();
  const item = { ...i, createdAt: i.createdAt || ahora, updatedAt: ahora };
  if (!item.id) item.id = await colIngresos.nextId('i');
  await colIngresos.save(item);
  S.ingresos = [...S.ingresos.filter((x) => x.id !== item.id), item].sort(porFechaDesc);
  tocar();
  return item;
}

export async function borrarIngreso(id) {
  await colIngresos.remove(id);
  S.ingresos = S.ingresos.filter((x) => x.id !== id);
  tocar();
}

export async function guardarRecuento(r) {
  const ahora = Date.now();
  const item = { ...r, createdAt: r.createdAt || ahora, updatedAt: ahora };
  if (!item.id) item.id = await colRecuentos.nextId('c');
  await colRecuentos.save(item);
  S.recuentos = [...S.recuentos.filter((x) => x.id !== item.id), item].sort(porFechaDesc);
  tocar();
  return item;
}

export async function borrarRecuento(id) {
  await colRecuentos.remove(id);
  S.recuentos = S.recuentos.filter((x) => x.id !== id);
  tocar();
}

export async function guardarReserva(r) {
  const ahora = Date.now();
  const item = { ...r, salidas: r.salidas || [], createdAt: r.createdAt || ahora, updatedAt: ahora };
  if (!item.id) item.id = await colReservas.nextId('r');
  await colReservas.save(item);
  S.reservas = [...S.reservas.filter((x) => x.id !== item.id), item].sort(porFechaDesc);
  tocar();
  return item;
}

export async function borrarReserva(id) {
  await colReservas.remove(id);
  S.reservas = S.reservas.filter((x) => x.id !== id);
  tocar();
}

export async function guardarAjustes(patch) {
  S.ajustes = await api.settings.save(patch);
  tocar();
  return S.ajustes;
}

/* ── Archivar ────────────────────────────────────────────────────────────────
   Todo lo anterior a `corte` sale de la app y va a un archivo aparte, con un
   ingreso de saldo por stock para que lo de hoy no cambie (ver archivo.js y
   src/archivo.cjs). Se comprueba dos veces: el plan antes de tocar el disco,
   y el stock leído de nuevo del disco después. */

export async function archivar(corte) {
  const base = Number((await colIngresos.nextId('i')).replace(/^i-/, ''));
  const plan = planArchivo(S, corte, { nuevoIdIngreso: (k) => `i-${String(base + k).padStart(4, '0')}` });
  if (!plan.ok) throw new Error(plan.motivo || 'No se pudo armar el archivo.');

  const antes = stocksActuales();
  const archivo = armarArchivo(plan, { id: `a-${Date.now().toString(36)}`, version: S.info?.version || '' });
  const hecho = await apex.archivo.crear({ archivo, saldos: plan.saldos, nombre: nombreArchivo(archivo.desde, archivo.hasta) });

  await cargarTodo();
  tocar();
  const comprobacion = compararStocks(antes, stocksActuales());
  return { ...hecho, tomas: plan.dosis.length, ingresos: plan.ingresos.length, recuentos: plan.recuentos.length, saldos: plan.saldos.length, stockIgual: comprobacion.ok };
}

/* ── Chrome: lo que vive fuera de la vista ───────────────────────────────────
   Todo cambia con la app andando: los números destellan en su lugar y las
   frases hacen relevo (numero y frase, en motion.js). Antes eran textContent e innerHTML a secas y
   cambiaban de un cuadro al otro. */

const set = (id, valor) => numero(document.getElementById(id), valor);

export function pintarChrome() {
  set('cuenta-dosis', S.dosis.length);
  set('cuenta-sustancias', activas().length);
  set('cuenta-esquema', delEsquema().length);
  set('cuenta-stock', stocksActuales().filter((p) => p.restantes > 0).length);
  set('cuenta-reservas', reservasVigentes().length);
  set('stat-dosis', S.dosis.length);

  const ult = S.dosis[0];
  frase(document.querySelector('#stat-ultima .ox-statusbar__value'),
    ult ? esc(`${etiquetaDosis(ult)} · ${relTime(ult.at)}`) : '—');

  const curso = enCurso();
  const cursoEl = document.getElementById('stat-curso');
  if (cursoEl) {
    alternar(cursoEl, curso.length > 0);
    numero(cursoEl.querySelector('.ox-statusbar__value'), curso.length);
  }

  frase(document.querySelector('#stat-guardado .ox-statusbar__value'),
    S.ultimoGuardado ? relTime(S.ultimoGuardado) : '—');

  /* La carpeta de datos, recortada por el medio: en un rail de 224px no entra
     entera ninguna ruta, y la cola es lo único que dice de cuál se trata. Se
     escribía en cada navegación y en cada escritura; con swap(), si es la
     misma no se toca. */
  const dir = S.info?.dataDir || '';
  const foot = document.getElementById('rail-foot');
  if (foot) swap(foot, dir ? `<div class="ox-meta" data-tip="${esc(dir)}">${rutaHTML(dir)}</div>` : '', { relevo: true });
}

/** El contexto del centro de la titlebar: la vista lo pone, el router lo
    borra. Aparece, se va o cambia con relevo, en el lugar: antes entraba y
    salía de golpe (es el mismo arreglo que el contexto de Onyx). */
export function setContexto(html = '') {
  const ctx = document.getElementById('titlebar-context');
  if (ctx) swap(ctx, html, { relevo: true });
}
