'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   ONYX — almacenamiento
   JSON atómico sobre el disco. Nada de base de datos: los datos son archivos
   legibles que se pueden abrir con un editor, versionar en git y arreglar a
   mano cuando algo sale mal.

   Viven en el directorio del proyecto (`data/`), no en AppData: así se ven, no
   dependen de dónde quedó instalada la app, y no te los virtualiza nadie.
   `ONYX_DATA` lo puede mover.

   ── Por qué este archivo es más largo de lo que parece que debería ──────────
   Escribir JSON "bien" tiene tres trampas que solo aparecen con uso real, y
   las tres cuestan datos perdidos. Este módulo existe para que no te pasen:

     1. Escritura no atómica → un corte a mitad deja el archivo truncado.
        Se escribe un `.tmp`, se fuerza el flush a disco, y recién ahí se
        renombra encima. El rename es atómico a nivel de sistema de archivos.

     2. `.tmp` de nombre fijo → dos guardados solapados usan el MISMO temporal;
        el primero en renombrar se lo lleva y el segundo muere con ENOENT.
        Esa escritura se pierde en silencio. Se resuelve con nombre único
        + una cola por archivo.

     3. Windows: el rename falla con EPERM/EBUSY si el destino está tomado en
        ese instante (antivirus, otro proceso leyendo, otra instancia). Son
        bloqueos de milisegundos: se reintenta con backoff.
   ═══════════════════════════════════════════════════════════════════════════ */

const fsp = require('fs/promises');
const path = require('path');

/* En desarrollo los datos van al lado del código (`data/`), donde se ven y se
   versionan. La app INSTALADA no puede escribir en Program Files: ahí van a la
   carpeta del usuario (%APPDATA%/Apex/data). `APEX_DATA` manda sobre las dos.
   Fuera de Electron (los tests con Node pelado) `require('electron')` devuelve
   la ruta del binario y no un módulo, así que cae al default de desarrollo. */
function raizPorDefecto() {
  try {
    const { app } = require('electron');
    if (app && app.isPackaged) return path.join(app.getPath('userData'), 'data');
  } catch { /* sin Electron */ }
  return path.join(__dirname, '..', 'data');
}
const ROOT = process.env.APEX_DATA || raizPorDefecto();
const SETTINGS_FILE = path.join(ROOT, 'settings.json');
/** El número más alto ya usado por colección y prefijo, aunque su ítem ya no
    esté (se fue a un archivo): `{ dosis: { d: 812 } }`. Ver nextId. */
const CONTADORES_FILE = path.join(ROOT, 'contadores.json');
/** Cuántos archivos de una colección se leen a la vez (ver list). */
const LECTURAS_A_LA_VEZ = 32;

/* ── Ajustes de tu app ───────────────────────────────────────────────────────
   Editá esto: es el único lugar donde se declara qué guarda tu app. Lo que
   agregues acá aparece solo en instalaciones viejas gracias a withDefaults. */
const SCHEMA = 1;

const DEFAULT_SETTINGS = {
  schema: SCHEMA,
  /** Con la X, ¿Apex se esconde en la bandeja en vez de cerrarse? */
  cerrarAlTray: true,
  /** Unidad que propone el diálogo de sustancia nueva. */
  unidadDefault: 'mg',
  /** Rango que abre el Registro: 7d · 30d · 90d · 1a · todo */
  rangoRegistro: '30d',
  /** Lo último que se eligió en Gráficos, para volver a encontrarlo igual. */
  rangoGraficos: '90d',
  metricaGraficos: 'total',     // total · tomas
  mapaModo: 'calendario',       // calendario · semana
  sustanciaGraficos: null,      // [id, ...] (máx. 3), id legado, o null = todas
  /** En el detalle de una toma, ¿se superpone la mediana de sus otros episodios? */
  medianaEnToma: false,
  /** La última sustancia registrada: el diálogo la propone primero. */
  ultimaSustancia: null,
};

/** Migraciones: cada función lleva el archivo de la versión N a la N+1.
    Se ejecutan en cadena, así que un archivo de v0 llega a la actual solo. */
const MIGRATIONS = {
  // 0: (data) => ({ ...data, campoNuevo: valorDerivado(data), schema: 1 }),
};

/* ── Primitivas ──────────────────────────────────────────────────────────── */

async function ensureDirs(...extra) {
  await fsp.mkdir(ROOT, { recursive: true });
  for (const d of extra) await fsp.mkdir(path.join(ROOT, d), { recursive: true });
}

async function readJSON(file, fallback = null) {
  for (let i = 0; ; i++) {
    try {
      return JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return fallback;
      // Un JSON corrupto no puede hacer desaparecer los datos en silencio: se
      // aparta con marca de tiempo (queda para recuperar a mano) y se sigue.
      if (err instanceof SyntaxError) {
        const dead = `${file}.corrupto-${Date.now()}`;
        await fsp.rename(file, dead).catch(() => {});
        console.error(`[store] ${path.basename(file)} ilegible → ${path.basename(dead)}`);
        return fallback;
      }
      // Tomado por un instante (trampa 3): se reintenta. Si no se suelta, el
      // error sube: quien lee no puede confundirlo con "no hay nada", que lo
      // llevaría a escribir un archivo vacío encima de los datos.
      if (TRANSIENT.has(err.code) && i < 4) { await sleep(30 * 2 ** i); continue; }
      throw err;
    }
  }
}

/* Cola de escritura por archivo. Dos guardados del mismo destino no pueden
   correr a la vez (trampa 2 del encabezado). Serializar además hace
   determinista quién queda último, que es lo que uno asume sin pensarlo. */
const writeQueues = new Map();
let tmpCounter = 0;

function writeJSON(file, data) {
  const prev = writeQueues.get(file) || Promise.resolve();
  const next = prev.catch(() => {}).then(() => writeJSONNow(file, data));
  writeQueues.set(file, next);
  // Limpiar la cola cuando se vacía, para no acumular una entrada por archivo.
  next.catch(() => {}).finally(() => {
    if (writeQueues.get(file) === next) writeQueues.delete(file);
  });
  return next;
}

async function writeJSONNow(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  // Temporal único: aunque algo se cuele en paralelo, nadie pisa el .tmp ajeno.
  const tmp = `${file}.${process.pid}.${++tmpCounter}.tmp`;
  const text = JSON.stringify(data, null, 2);

  // El flush explícito es lo que hace la promesa atómica de verdad: sin él, el
  // rename puede llegar al disco antes que el contenido.
  const fh = await fsp.open(tmp, 'w');
  try {
    await fh.writeFile(text, 'utf8');
    await fh.sync();
  } finally {
    await fh.close();
  }
  await renameWithRetry(tmp, file);
}

const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function renameWithRetry(tmp, file, intentos = 5) {
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (err) {
      if (i >= intentos - 1 || !TRANSIENT.has(err.code)) {
        await fsp.unlink(tmp).catch(() => {});   // no dejar basura si no hay vuelta
        throw err;
      }
      await sleep(30 * 2 ** i);   // 30, 60, 120, 240 ms
    }
  }
}

/* Borrar va en la misma fila que guardar: un guardado que venía de antes no
   puede revivir lo borrado. Que no exista ya es estar borrado; tomado por otro
   proceso (trampa 3) se reintenta; y si no se suelta, el error SUBE. Tragarlo
   hacía que la app dijera «borrado» y el ítem volviera al reiniciar. */
function removeFile(file) {
  const prev = writeQueues.get(file) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    for (let i = 0; ; i++) {
      try { await fsp.unlink(file); return; } catch (err) {
        if (err.code === 'ENOENT') return;
        if (i >= 4 || !TRANSIENT.has(err.code)) throw err;
        await sleep(30 * 2 ** i);
      }
    }
  });
  writeQueues.set(file, next);
  next.catch(() => {}).finally(() => {
    if (writeQueues.get(file) === next) writeQueues.delete(file);
  });
  return next;
}

/* ── Identificadores ─────────────────────────────────────────────────────────
   Un id viaja desde el renderer y termina siendo un nombre de archivo. Sin
   esta validación, un id con "../" escribe donde quiera. No la saques. */
const SAFE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

function assertId(id) {
  if (!SAFE_ID.test(String(id))) throw new Error(`id inválido: ${id}`);
  return String(id);
}

/* ── Ajustes ─────────────────────────────────────────────────────────────── */

function migrate(data) {
  let out = data;
  let v = out.schema ?? 0;
  while (v < SCHEMA) {
    const step = MIGRATIONS[v];
    if (!step) break;
    out = step(out);
    v = out.schema ?? v + 1;
  }
  return out;
}

/** Completa claves nuevas sin pisar lo que el usuario ya configuró. */
function withDefaults(cfg) {
  return { ...DEFAULT_SETTINGS, ...cfg, schema: SCHEMA };
}

/* Los ajustes van de a uno. Guardar es leer, mezclar y escribir, y la cola
   de writeJSON solo ordena la escritura: dos guardados casi juntos (dos
   switches tocados rápido, o la app guardando algo suyo mientras la persona
   cambia un ajuste) leían el mismo archivo viejo, y el segundo escribía
   encima sin el cambio del primero. En fila, cada uno lee lo que dejó el
   anterior. Leer también hace la fila: así ve lo último que se guardó. */
let settingsChain = Promise.resolve();
function inLine(fn) {
  const run = settingsChain.then(fn);
  settingsChain = run.catch(() => {});
  return run;
}

async function readSettings() {
  await ensureDirs();
  const raw = await readJSON(SETTINGS_FILE, null);
  if (!raw) {
    await writeJSON(SETTINGS_FILE, DEFAULT_SETTINGS);
    return structuredClone(DEFAULT_SETTINGS);
  }
  return withDefaults(migrate(raw));
}

const loadSettings = () => inLine(readSettings);

/**
 * Cambia los ajustes a partir de cómo están AHORA: `fn(actuales)` devuelve
 * el parche, o nada para dejar el archivo como está. Es para lo que depende
 * del valor de antes (sumar a una lista, alternar): calculado afuera de la
 * fila, el valor de antes puede ya no ser el de ahora.
 */
function updateSettings(fn) {
  return inLine(async () => {
    const cur = await readSettings();
    const patch = await fn(cur);
    if (!patch) return cur;
    const merged = withDefaults({ ...cur, ...patch });
    await writeJSON(SETTINGS_FILE, merged);
    return merged;
  });
}

/** Guarda un parche: solo las claves que mandás, el resto queda como estaba. */
const saveSettings = (patch) => updateSettings(() => patch);

/* ── Documento suelto ────────────────────────────────────────────────────────
   Para lo que es uno solo: un borrador, un caché, el último estado de la UI. */
function doc(name, fallback = null) {
  const file = path.join(ROOT, `${assertId(name)}.json`);
  return {
    file,
    read: () => readJSON(file, fallback),
    write: (data) => writeJSON(file, data),
    remove: () => removeFile(file),
  };
}

/* ── Colección ───────────────────────────────────────────────────────────────
   Una carpeta con un archivo por ítem. Es el patrón que sirve para el 90% de
   lo que guarda una app de escritorio: notas, proyectos, perfiles, presets.
   Un archivo por ítem (y no un array gigante) significa que guardar uno no
   reescribe los otros, y que borrar a mano es borrar un archivo. */
function collection(name) {
  const dir = path.join(ROOT, assertId(name));
  const fileOf = (id) => path.join(dir, `${assertId(id)}.json`);

  return {
    dir,

    /* Se lee en paralelo, de a LECTURAS_A_LA_VEZ. Leídos en fila, cada archivo
       pagaba solo su apertura (en Windows, con el antivirus mirando cada uno
       la primera vez): 800 tomas eran 5 s de arranque, y crecía en línea
       recta. En paralelo esas esperas se pisan. El orden de salida es el del
       directorio, igual que antes. */
    async list() {
      await fsp.mkdir(dir, { recursive: true });
      const files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.json'));
      const items = new Array(files.length);
      let k = 0;
      const obrero = async () => {
        while (k < files.length) {
          const i = k++;
          items[i] = await readJSON(path.join(dir, files[i]), null);
        }
      };
      await Promise.all(Array.from({ length: Math.min(LECTURAS_A_LA_VEZ, files.length) }, obrero));
      return items.filter((item) => item?.id);
    },

    get: (id) => readJSON(fileOf(id), null),

    async save(item) {
      if (!item?.id) throw new Error('El ítem no tiene id.');
      await writeJSON(fileOf(item.id), item);
      return item;
    },

    remove: (id) => removeFile(fileOf(id)),

    /** Id incremental legible (n-0001), derivado de lo que ya hay en disco.
        Sale de los NOMBRES de archivo (el archivo de un ítem es su id), sin
        abrir ninguno: antes leía la colección entera en cada alta, y registrar
        una toma tardaba más cuantas más había. El piso de `contadores.json`
        es lo que ya se usó y no está acá (lo archivado): un id no se repite. */
    async nextId(prefix = 'n') {
      await fsp.mkdir(dir, { recursive: true });
      const patron = new RegExp(`^${prefix.replace(/[^a-z0-9_]/gi, '')}-(\\d+)\\.json$`, 'i');
      let max = Number((await readJSON(CONTADORES_FILE, {}))?.[name]?.[prefix]) || 0;
      for (const f of await fsp.readdir(dir)) {
        const m = patron.exec(f);
        if (m) max = Math.max(max, Number(m[1]));
      }
      return `${prefix}-${String(max + 1).padStart(4, '0')}`;
    },
  };
}

/** Sube el piso de ids de una colección: lo que se archiva no se reusa. */
async function subirContador(coleccion, prefix, n) {
  const c = (await readJSON(CONTADORES_FILE, {})) || {};
  const actual = Number(c[coleccion]?.[prefix]) || 0;
  if (!(Number(n) > actual)) return;
  await writeJSON(CONTADORES_FILE, { ...c, [coleccion]: { ...(c[coleccion] || {}), [prefix]: Number(n) } });
}

module.exports = {
  ROOT, SETTINGS_FILE, SCHEMA, DEFAULT_SETTINGS,
  ensureDirs, readJSON, writeJSON, assertId, subirContador,
  loadSettings, saveSettings, updateSettings,
  doc, collection,
};
