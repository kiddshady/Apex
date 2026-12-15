'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   APEX — archivo (el disco)

   El renderer decide QUÉ se archiva (renderer/js/archivo.js: el plan, los
   saldos y la prueba de que el stock no cambia). Acá se hace, y se hace en un
   orden que no puede perder nada aunque la app se corte en cualquier punto:

     1. El archivo se arma con lo que hay EN DISCO (no con el espejo del
        renderer): si falta un ítem, no se sigue.
     2. Se escribe un diario (`archivando.json`) con TODO: el archivo entero,
        los saldos y qué se borra. Escritura atómica.
     3. completar(): escribe el archivo en `archivos/`, lo relee y lo compara
        byte a byte con el diario; recién ahí guarda los saldos, sube los
        contadores de id, borra lo archivado y borra el diario.

   Cada paso de completar() se puede repetir sin daño: si la app se corta a
   mitad, el diario sigue ahí y al volver a abrir se termina (pendiente()).
   Mientras el diario existe, lo archivado está en dos lugares, nunca en
   ninguno.
   ═══════════════════════════════════════════════════════════════════════════ */

const fsp = require('fs/promises');
const path = require('path');
const store = require('./store.cjs');

const DIR = path.join(store.ROOT, 'archivos');
const DIARIO = path.join(store.ROOT, 'archivando.json');
const EXT = '.apex';
/** Un nombre de archivo de la carpeta: nada de rutas, nada de «..». */
const NOMBRE = /^[\w][\w .()-]{0,119}\.apex$/i;

const COLECCIONES = ['dosis', 'ingresos', 'recuentos'];

function rutaDe(nombre) {
  if (!NOMBRE.test(String(nombre)) || String(nombre).includes('..')) throw new Error(`nombre de archivo inválido: ${nombre}`);
  return path.join(DIR, nombre);
}

async function existe(f) {
  try { await fsp.access(f); return true; } catch { return false; }
}

/** «apex-2026-03-a-2026-09.apex», o «… (2).apex» si ya hay uno con ese nombre. */
async function nombreLibre(base) {
  const limpio = String(base || 'apex-archivo').replace(/[^\w .()-]/g, '').slice(0, 100) || 'apex-archivo';
  for (let n = 1; ; n++) {
    const nombre = `${limpio}${n > 1 ? ` (${n})` : ''}${EXT}`;
    if (!(await existe(path.join(DIR, nombre)))) return nombre;
  }
}

/** El número más alto de cada prefijo entre los ids que se van. */
function maximos(ids) {
  const out = {};
  for (const id of ids) {
    const m = /^([a-z]+)-(\d+)$/i.exec(String(id));
    if (m) out[m[1]] = Math.max(out[m[1]] || 0, Number(m[2]));
  }
  return out;
}

/**
 * Archiva. `archivo` es el que armó el renderer (armarArchivo); acá sus
 * tomas, ingresos y recuentos se reemplazan por lo que hay en disco.
 * `saldos` son los ingresos de saldo, con su id ya puesto.
 */
async function crear({ archivo, saldos = [], nombre }) {
  if (!archivo || archivo.app !== 'apex' || archivo.tipo !== 'archivo') throw new Error('El archivo a escribir no es válido.');
  if (await existe(DIARIO)) throw new Error('Hay un archivo a medio hacer: reiniciá Apex para terminarlo.');
  await fsp.mkdir(DIR, { recursive: true });

  const enDisco = {};
  for (const col of COLECCIONES) {
    const c = store.collection(col);
    enDisco[col] = [];
    for (const item of archivo[col] || []) {
      const real = await c.get(item.id);
      if (!real) throw new Error(`No se encontró ${item.id} en el disco: no se archivó nada.`);
      enDisco[col].push(real);
    }
  }
  const final = { ...archivo, ...enDisco };
  for (const s of saldos) {
    if (!s?.id || !s.saldo) throw new Error('Un saldo vino sin id.');
    if (await store.collection('ingresos').get(s.id)) throw new Error(`El id ${s.id} ya existe: no se archivó nada.`);
  }

  const diario = {
    nombre: await nombreLibre(nombre),
    archivo: final,
    saldos,
    borrar: Object.fromEntries(COLECCIONES.map((col) => [col, final[col].map((x) => x.id)])),
  };
  await store.writeJSON(DIARIO, diario);
  return completar(diario);
}

/** Los pasos que se pueden repetir. Ver el encabezado. */
async function completar(diario) {
  const ruta = rutaDe(diario.nombre);
  const esperado = JSON.stringify(diario.archivo);
  const coincide = async () => {
    try { return JSON.stringify(JSON.parse(await fsp.readFile(ruta, 'utf8'))) === esperado; } catch { return false; }
  };
  if (!(await coincide())) {
    await fsp.mkdir(DIR, { recursive: true });
    await store.writeJSON(ruta, diario.archivo);
    if (!(await coincide())) throw new Error('El archivo escrito no coincide al releerlo: no se borró nada.');
  }

  const ingresos = store.collection('ingresos');
  for (const s of diario.saldos) await ingresos.save(s);
  for (const col of COLECCIONES) {
    for (const [prefijo, n] of Object.entries(maximos(diario.borrar[col] || []))) await store.subirContador(col, prefijo, n);
  }
  for (const col of COLECCIONES) {
    const c = store.collection(col);
    for (const id of diario.borrar[col] || []) await c.remove(id);
  }
  await fsp.unlink(DIARIO).catch(() => {});
  return { nombre: diario.nombre, ruta };
}

/** Si quedó un archivo a medio hacer, lo termina. Va antes de cargar los datos. */
async function pendiente() {
  const diario = await store.readJSON(DIARIO, null);
  if (!diario) return null;
  return completar(diario);
}

/** Los archivos guardados, del más nuevo al más viejo, con su cabecera. */
async function listar() {
  await fsp.mkdir(DIR, { recursive: true });
  const out = [];
  for (const f of await fsp.readdir(DIR)) {
    if (!NOMBRE.test(f)) continue;
    const ruta = path.join(DIR, f);
    try {
      const [texto, st] = await Promise.all([fsp.readFile(ruta, 'utf8'), fsp.stat(ruta)]);
      const j = JSON.parse(texto);
      if (j?.app !== 'apex') continue;
      out.push({ nombre: f, bytes: st.size, id: j.id || null, creado: j.creado || null, desde: j.desde ?? null, hasta: j.hasta ?? null, resumen: j.resumen || null });
    } catch { /* uno ilegible no tapa a los demás */ }
  }
  return out.sort((a, b) => (b.hasta || 0) - (a.hasta || 0) || String(b.creado).localeCompare(String(a.creado)));
}

async function leer(nombre) {
  return JSON.parse(await fsp.readFile(rutaDe(nombre), 'utf8'));
}

module.exports = { DIR, DIARIO, crear, completar, pendiente, listar, leer, rutaDe };
