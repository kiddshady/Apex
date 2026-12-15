/* ═══════════════════════════════════════════════════════════════════════════
   APEX — archivo (cálculo puro)

   Archivar es sacar de la app todo lo anterior a un mes y guardarlo en un
   archivo aparte (`data/archivos/*.apex`), que la vista Archivo abre y
   analiza cuando se quiera. Lo que se va:

     · las tomas de antes del corte, con sus hitos;
     · los recuentos de antes del corte;
     · los ingresos de antes del corte, salvo los que salieron de una reserva
       (la reserva los nombra: se quedan, así deshacer esa salida sigue andando).

   Lo que NO puede pasar es que el stock de hoy cambie: sale de sumar ingresos
   y restar tomas desde el primer ingreso. Por eso cada stock que pierde
   historia recibe un INGRESO DE SALDO un milisegundo antes del corte, con lo
   que quedaba ese día (menos lo que se queda de antes del corte). De ahí en
   adelante las cuentas son las mismas. planArchivo() lo comprueba: calcula
   los stocks con y sin el archivo, y si no dan idéntico, no hay plan.

   El corte deja siempre al menos 31 días en la app: el ritmo de consumo de
   Stock («alcanza hasta…») mira los últimos 30, y archivarle días de adentro
   lo cambiaría.

   Puro: sin DOM ni IPC, se prueba con node pelado (test/archivo.test.mjs).
   ═══════════════════════════════════════════════════════════════════════════ */

import { stocks, claveStock, unidadesIngreso, ritmoReal, aportesDe, perfil, DIA } from './pk.js';

/** Días que siempre quedan en la app, como mínimo, después de archivar. */
export const DIAS_QUE_QUEDAN = 31;

/** Versión del formato del archivo. Si cambia, leerArchivo tiene que seguir
    entendiendo las anteriores. */
export const FORMATO = 1;

/** 00:00 del día 1 del mes de `ms`, hora local. */
export function inicioMes(ms) {
  const d = new Date(Number(ms));
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

/** El día 1 del mes siguiente. */
export function mesSiguiente(ms) {
  const d = new Date(inicioMes(ms));
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
}

/** «2026-09» del mes de `ms`. */
export function claveMes(ms) {
  const d = new Date(Number(ms));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** El corte más nuevo que se permite: el 1 del mes que deja 31 días en la app. */
export function corteMaximo(ahora = Date.now()) {
  return inicioMes(ahora - DIAS_QUE_QUEDAN * DIA);
}

/**
 * Los cortes posibles, del más nuevo al más viejo: cada uno es «archivar todo
 * lo anterior al 1 de este mes» y dice cuántas tomas se llevaría. Solo los que
 * se llevan algo.
 */
export function cortesPosibles(dosis, ahora = Date.now()) {
  const tope = corteMaximo(ahora);
  const ats = dosis.map((d) => Number(d.at)).filter(Number.isFinite).sort((a, b) => a - b);
  if (!ats.length || ats[0] >= tope) return [];
  const out = [];
  let k = 0;
  for (let c = mesSiguiente(ats[0]); c <= tope; c = mesSiguiente(c)) {
    while (k < ats.length && ats[k] < c) k++;
    out.push({ corte: c, tomas: k, desde: ats[0], ultimoMes: inicioMes(c - 1) });
  }
  return out.reverse();
}

/** Lo que se va al archivo con un corte, sin calcular nada más. */
export function seleccion({ dosis = [], ingresos = [], recuentos = [] }, corte) {
  return {
    dosis: dosis.filter((d) => Number(d.at) < corte),
    ingresos: ingresos.filter((i) => Number(i.at) < corte && !i.reservaId),
    recuentos: recuentos.filter((r) => Number(r.at) < corte),
  };
}

/**
 * El plan completo de un archivo. `datos` es el estado de la app
 * ({sustancias, dosis, ingresos, recuentos}); `nuevoIdIngreso(k)` da el id del
 * k-ésimo ingreso de saldo. Devuelve lo que se va, los ingresos de saldo que
 * entran, y la comprobación del stock. Si `ok` es false, no se archiva.
 */
export function planArchivo(datos, corte, { ahora = Date.now(), nuevoIdIngreso = (k) => `saldo-${k}` } = {}) {
  const { sustancias = [], dosis = [], ingresos = [], recuentos = [] } = datos;
  if (!(corte <= corteMaximo(ahora))) {
    return { ok: false, motivo: `El corte tiene que dejar al menos ${DIAS_QUE_QUEDAN} días en la app.` };
  }
  const va = seleccion(datos, corte);
  if (!va.dosis.length) return { ok: false, motivo: 'No hay tomas antes de ese mes.' };

  // Lo que quedaba en cada stock el día del corte: los stocks calculados solo
  // con lo de antes. Las reservas no entran: stocks() no las ve.
  const antesDelCorte = (x) => Number(x.at) < corte;
  const alCorte = stocks(ingresos.filter(antesDelCorte), dosis.filter(antesDelCorte), recuentos.filter(antesDelCorte));
  const vaIng = new Set(va.ingresos.map((i) => i.id));
  const quedanAntes = ingresos.filter((i) => antesDelCorte(i) && !vaIng.has(i.id));

  const saldos = [];
  for (const p of alCorte) {
    // Lo que se queda de antes del corte (un ingreso de reserva) ya cuenta:
    // el saldo es el resto. Hace falta si el stock pierde un ingreso (sin el
    // saldo podría quedarse sin ninguno, y su «desde» cambiaría), o si al
    // quedarse sin sus tomas y recuentos viejos la cuenta ya no da.
    const conservado = quedanAntes.filter((i) => claveStock(i) === p.clave).reduce((n, i) => n + unidadesIngreso(i), 0);
    const unidades = redondear(p.restantes - conservado);
    if (!p.ingresos.some((i) => vaIng.has(i.id)) && Math.abs(unidades) < 1e-9) continue;
    const ref = p.ingresos[p.ingresos.length - 1];
    saldos.push({
      id: nuevoIdIngreso(saldos.length),
      sustanciaId: p.sustanciaId,
      marca: '',
      presentacion: ref?.presentacion || '',
      carga: p.carga,
      unidad: p.unidad,
      unidadesPorEnvase: unidades,
      envases: 1,
      at: corte - 1,
      notas: `Saldo: lo que quedaba al archivar lo anterior al ${fechaCorte(corte)}.`,
      saldo: true,
    });
  }

  // La prueba: el stock de hoy con todo, y sin lo archivado más los saldos.
  const vaD = new Set(va.dosis.map((d) => d.id));
  const vaR = new Set(va.recuentos.map((r) => r.id));
  const despues = {
    ingresos: [...ingresos.filter((i) => !vaIng.has(i.id)), ...saldos],
    dosis: dosis.filter((d) => !vaD.has(d.id)),
    recuentos: recuentos.filter((r) => !vaR.has(r.id)),
  };
  const comprobacion = compararStocks(
    stocks(ingresos, dosis, recuentos),
    stocks(despues.ingresos, despues.dosis, despues.recuentos),
    ahora,
  );

  return {
    ok: comprobacion.ok,
    motivo: comprobacion.ok ? '' : 'El stock no daría lo mismo después de archivar.',
    corte,
    dosis: va.dosis,
    ingresos: va.ingresos,
    recuentos: va.recuentos,
    sustancias: sustanciasDe(sustancias, va),
    saldos,
    comprobacion,
  };
}

/** Los stocks de antes y de después: mismas claves, mismo restante, mismo ritmo. */
export function compararStocks(antes, despues, ahora = Date.now()) {
  const mapa = (lista) => new Map(lista.map((p) => [p.clave, p]));
  const a = mapa(antes); const b = mapa(despues);
  const diferencias = [];
  for (const clave of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(clave); const y = b.get(clave);
    if (!x || !y) { diferencias.push({ clave, antes: x?.restantes ?? null, despues: y?.restantes ?? null }); continue; }
    const rx = ritmoReal(x, ahora); const ry = ritmoReal(y, ahora);
    if (Math.abs(x.restantes - y.restantes) > 1e-6 || Math.abs((rx ?? 0) - (ry ?? 0)) > 1e-9 || (rx == null) !== (ry == null)) {
      diferencias.push({ clave, antes: x.restantes, despues: y.restantes, ritmoAntes: rx, ritmoDespues: ry });
    }
  }
  return { ok: diferencias.length === 0, diferencias };
}

/** Las sustancias que nombra lo archivado, para que el archivo se entienda solo. */
function sustanciasDe(sustancias, va) {
  const ids = new Set();
  for (const d of va.dosis) {
    ids.add(d.sustanciaId);
    for (const c of d.componentes || []) ids.add(c.sustanciaId);
  }
  for (const x of [...va.ingresos, ...va.recuentos]) ids.add(x.sustanciaId);
  // Los componentes de una combinación archivada, aunque no tengan tomas solas.
  for (const s of sustancias) if (ids.has(s.id)) for (const c of s.componentes || []) ids.add(c.sustanciaId);
  return sustancias.filter((s) => ids.has(s.id));
}

const redondear = (n) => Math.round(n * 1e9) / 1e9;

function fechaCorte(ms) {
  const d = new Date(ms);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

/** El archivo armado: lo que se escribe a disco (el principal lo completa con
    las cosas del disco y lo verifica antes de borrar nada). */
export function armarArchivo(plan, { id, creado = new Date().toISOString(), version = '' } = {}) {
  const ats = plan.dosis.map((d) => Number(d.at));
  return {
    app: 'apex',
    tipo: 'archivo',
    formato: FORMATO,
    id,
    creado,
    version,
    desde: Math.min(...ats),
    hasta: plan.corte,
    resumen: {
      tomas: plan.dosis.length,
      ingresos: plan.ingresos.length,
      recuentos: plan.recuentos.length,
      sustancias: plan.sustancias.length,
    },
    saldos: plan.saldos.map((s) => ({ ingresoId: s.id, sustanciaId: s.sustanciaId, carga: s.carga, unidad: s.unidad, unidades: s.unidadesPorEnvase })),
    sustancias: plan.sustancias,
    dosis: [...plan.dosis].sort((a, b) => a.at - b.at),
    ingresos: [...plan.ingresos].sort((a, b) => a.at - b.at),
    recuentos: [...plan.recuentos].sort((a, b) => a.at - b.at),
  };
}

/** «apex-2026-03-a-2026-09»: el nombre del archivo, sin extensión. */
export function nombreArchivo(desde, hasta) {
  return `apex-${claveMes(desde)}-a-${claveMes(hasta - 1)}`;
}

/* ── Leer un archivo para analizarlo ─────────────────────────────────────────
   Entiende el archivo de Apex y también el «Exportar JSON» de Ajustes (que es
   todo el estado de la app de un momento): los dos traen sustancias y tomas. */

export function leerArchivo(json) {
  if (!json || typeof json !== 'object' || json.app !== 'apex' || !Array.isArray(json.dosis) || !Array.isArray(json.sustancias)) {
    throw new Error('No es un archivo de Apex.');
  }
  if (json.tipo === 'archivo' && Number(json.formato) > FORMATO) {
    throw new Error('Este archivo es de una versión más nueva de Apex. Actualizá la app para abrirlo.');
  }
  const dosis = json.dosis.filter((d) => d && d.id && Number.isFinite(Number(d.at))).sort((a, b) => b.at - a.at);
  const ats = dosis.map((d) => d.at);
  return {
    tipo: json.tipo === 'archivo' ? 'archivo' : 'exportacion',
    id: json.id || null,
    creado: json.creado || json.exportado || null,
    desde: Number(json.desde) || (ats.length ? Math.min(...ats) : null),
    hasta: Number(json.hasta) || (ats.length ? Math.max(...ats) + 1 : null),
    sustancias: json.sustancias.filter((s) => s && s.id),
    dosis,
    ingresos: Array.isArray(json.ingresos) ? json.ingresos : [],
    recuentos: Array.isArray(json.recuentos) ? json.recuentos : [],
  };
}

/** Una fila por sustancia con tomas en el archivo: cuántas, cuánto, y su perfil. */
export function resumenPorSustancia(arch) {
  const porId = new Map(arch.sustancias.map((s) => [s.id, s]));
  const ids = new Set(arch.dosis.map((d) => d.sustanciaId));
  return [...ids].map((id) => {
    const s = porId.get(id) || { id, nombre: 'Sustancia sin datos', unidad: '' };
    const propias = arch.dosis.filter((d) => d.sustanciaId === id);
    const conUnidad = aportesDe(id, arch.dosis).filter((d) => d.unidad && d.unidad === s.unidad);
    return {
      sustancia: s,
      tomas: propias.length,
      total: conUnidad.reduce((n, d) => n + (Number(d.cantidad) || 0), 0),
      perfil: perfil(propias),
    };
  }).sort((a, b) => b.tomas - a.tomas || String(a.sustancia.nombre).localeCompare(String(b.sustancia.nombre), 'es'));
}
