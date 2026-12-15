/* ═══════════════════════════════════════════════════════════════════════════
   El archivo, con Node pelado.

   Lo que importa: que archivar no le cambie el stock a nadie, que no se lleve
   nada que no debía, y que el archivo se pueda volver a leer. Se prueba sobre
   historias armadas a mano (con los casos raros: un ingreso de reserva antes
   del corte, un recuento viejo, una combinación) y sobre una historia larga
   al azar, con varios cortes seguidos como los haría alguien en un año.
   ═══════════════════════════════════════════════════════════════════════════ */

import * as A from '../renderer/js/archivo.js';
import * as pk from '../renderer/js/pk.js';

let pass = 0; let fail = 0;
const ok = (n, c, x = '') => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FALLA ${n} ${x}`); } };
const es = (n, real, esperado) => ok(`${n} → ${JSON.stringify(esperado)}`, JSON.stringify(real) === JSON.stringify(esperado), `dio ${JSON.stringify(real)}`);

const { DIA, HORA } = pk;
const ahora = new Date(2026, 11, 15, 12, 0).getTime();     // 15 dic 2026
const dia = (y, m, d, h = 9) => new Date(y, m, d, h).getTime();

console.log('\n1. Qué meses se pueden archivar');
es('el corte máximo deja 31 días: el 15/12 llega hasta el 1/11', A.claveMes(A.corteMaximo(ahora)), '2026-11');
es('el 31/12 también llega al 1/11 (el 1/12 dejaría 30 días)', A.claveMes(A.corteMaximo(new Date(2026, 11, 31, 23).getTime())), '2026-11');
es('el 2/1 llega hasta el 1/12', A.claveMes(A.corteMaximo(new Date(2027, 0, 2, 0, 30).getTime())), '2026-12');
const tomasMeses = [dia(2026, 6, 3), dia(2026, 6, 20), dia(2026, 7, 1), dia(2026, 9, 9), dia(2026, 11, 1)].map((at, i) => ({ id: `d-${i}`, at }));
const cortes = A.cortesPosibles(tomasMeses, ahora);
es('los cortes van del más nuevo al más viejo, desde el mes siguiente a la primera toma', cortes.map((c) => A.claveMes(c.corte)), ['2026-11', '2026-10', '2026-09', '2026-08']);
es('cada corte cuenta lo que se lleva', cortes.map((c) => c.tomas), [4, 3, 3, 2]);
es('el último mes que se archiva con el corte del 1/11 es octubre', A.claveMes(cortes[0].ultimoMes), '2026-10');
es('sin tomas viejas, ningún corte', A.cortesPosibles([{ id: 'd', at: ahora - 5 * DIA }], ahora), []);
es('sin tomas, ningún corte', A.cortesPosibles([], ahora), []);
es('el nombre del archivo', A.nombreArchivo(dia(2026, 2, 4), dia(2026, 9, 1, 0)), 'apex-2026-03-a-2026-09');

console.log('\n2. El stock queda idéntico');
const ing = (id, at, sustanciaId, carga, u, env, extra = {}) => ({ id, sustanciaId, carga, unidad: 'mg', unidadesPorEnvase: u, envases: env, at, presentacion: 'Comprimidos', ...extra });
const toma = (id, at, sustanciaId, cantidad, extra = {}) => ({ id, sustanciaId, at, cantidad, unidad: 'mg', hitos: [], ...extra });
const corte = dia(2026, 9, 1, 0);                          // 1 oct 2026
const datos = {
  sustancias: [
    { id: 's-a', nombre: 'A', unidad: 'mg' }, { id: 's-b', nombre: 'B', unidad: 'mg' },
    { id: 's-c', nombre: 'C', unidad: 'mg' }, { id: 's-ab', nombre: 'A + B', componentes: [{ sustanciaId: 's-a' }, { sustanciaId: 's-b' }] },
    { id: 's-z', nombre: 'Z, sin nada archivado', unidad: 'mg' },
  ],
  ingresos: [
    ing('i-1', dia(2026, 5, 1), 's-a', 200, 30, 2),
    ing('i-2', dia(2026, 8, 10), 's-a', 200, 30, 1),
    ing('i-3', dia(2026, 10, 2), 's-a', 200, 30, 1),               // después del corte: se queda
    ing('i-4', dia(2026, 7, 1), 's-b', 10, 20, 1, { reservaId: 'r-1' }),   // de una reserva: se queda
    ing('i-5', dia(2026, 6, 1), 's-b', 5, 50, 1),
    ing('i-6', dia(2026, 10, 20), 's-c', 100, 10, 1),              // stock que arranca después del corte
  ],
  dosis: [
    toma('d-1', dia(2026, 5, 2), 's-a', 400),
    toma('d-2', dia(2026, 6, 15), 's-a', 200, { carga: 200 }),
    toma('d-3', dia(2026, 8, 30, 23), 's-a', 100),
    toma('d-4', dia(2026, 7, 2), 's-b', 20),
    toma('d-5', dia(2026, 7, 5), 's-b', 5),
    { id: 'd-6', sustanciaId: 's-ab', at: dia(2026, 8, 1), cantidad: null, unidad: null, hitos: [], componentes: [{ sustanciaId: 's-a', cantidad: 200, unidad: 'mg' }, { sustanciaId: 's-b', cantidad: 10, unidad: 'mg' }] },
    toma('d-7', dia(2026, 10, 5), 's-a', 200),
    toma('d-8', dia(2026, 10, 25), 's-c', 100),
    toma('d-9', dia(2026, 10, 12), 's-c', 100),                    // antes del primer ingreso de C: no descuenta
    toma('d-10', dia(2026, 11, 10), 's-b', 10),
    toma('d-11', dia(2026, 11, 14), 's-a', 200),
  ],
  recuentos: [
    { id: 'c-1', sustanciaId: 's-a', carga: 200, unidad: 'mg', contadas: 50, at: dia(2026, 7, 20) },
    { id: 'c-2', sustanciaId: 's-a', carga: 200, unidad: 'mg', contadas: 40, at: dia(2026, 10, 10) },
  ],
};
let k = 100;
const plan = A.planArchivo(datos, corte, { ahora, nuevoIdIngreso: () => `i-${k++}` });
ok('el plan sale bien', plan.ok, plan.motivo + JSON.stringify(plan.comprobacion?.diferencias));
es('se van las tomas de antes del corte', plan.dosis.map((d) => d.id).sort(), ['d-1', 'd-2', 'd-3', 'd-4', 'd-5', 'd-6']);
es('se van los ingresos de antes, menos el de la reserva', plan.ingresos.map((i) => i.id).sort(), ['i-1', 'i-2', 'i-5']);
es('se va el recuento viejo; el nuevo se queda', plan.recuentos.map((r) => r.id), ['c-1']);
es('un saldo por stock que pierde historia', plan.saldos.map((s) => `${s.sustanciaId}|${s.carga}`).sort(), ['s-a|200', 's-b|10', 's-b|5']);
ok('cada saldo va un milisegundo antes del corte', plan.saldos.every((s) => s.at === corte - 1 && s.saldo === true));
// A: el recuento dejó 50 el 20/8; +30 el 10/9; −0,5 el 30/9; −1 (200 de la combinación, el 1/9) → 78,5.
es('el saldo de A es lo que quedaba el día del corte', plan.saldos.find((s) => s.sustanciaId === 's-a').unidadesPorEnvase, 78.5);
// B de 10: la reserva trajo 20 (se queda), se tomaron 2 + 1 de la combinación → 17; el saldo es 17 − 20.
es('el saldo descuenta lo que se queda de antes del corte (la reserva)', plan.saldos.find((s) => s.sustanciaId === 's-b' && s.carga === 10).unidadesPorEnvase, -3);
es('la comprobación no encuentra diferencias', plan.comprobacion.diferencias, []);
es('las sustancias del archivo: las que nombra, con los componentes', plan.sustancias.map((s) => s.id).sort(), ['s-a', 's-ab', 's-b']);

// La misma cuenta, a mano: el estado de después, sin pasar por planArchivo.
const vaD = new Set(plan.dosis.map((d) => d.id)); const vaI = new Set(plan.ingresos.map((i) => i.id)); const vaR = new Set(plan.recuentos.map((r) => r.id));
const antes = pk.stocks(datos.ingresos, datos.dosis, datos.recuentos);
const despues = pk.stocks([...datos.ingresos.filter((i) => !vaI.has(i.id)), ...plan.saldos], datos.dosis.filter((d) => !vaD.has(d.id)), datos.recuentos.filter((r) => !vaR.has(r.id)));
es('mismos stocks', despues.map((p) => p.clave), antes.map((p) => p.clave));
es('mismo restante en cada uno', despues.map((p) => +p.restantes.toFixed(9)), antes.map((p) => +p.restantes.toFixed(9)));
es('el recuento de después del corte mide la misma diferencia', despues.find((p) => p.clave === 's-a|200|mg').recuentos.map((r) => +r.diferencia.toFixed(9)),
  antes.find((p) => p.clave === 's-a|200|mg').recuentos.filter((r) => r.id === 'c-2').map((r) => +r.diferencia.toFixed(9)));

console.log('\n3. Lo que no se puede');
ok('un corte que deja menos de 31 días se rechaza', !A.planArchivo(datos, A.mesSiguiente(A.corteMaximo(ahora)), { ahora }).ok);
ok('un corte sin tomas antes se rechaza', !A.planArchivo(datos, dia(2026, 0, 1, 0), { ahora }).ok);
const roto = A.compararStocks(antes, despues.map((p, i) => (i === 0 ? { ...p, restantes: p.restantes + 1 } : p)), ahora);
ok('la comparación sí ve una diferencia de una unidad', !roto.ok && roto.diferencias.length === 1);
ok('y ve un stock que desaparece', !A.compararStocks(antes, despues.slice(1), ahora).ok);

console.log('\n4. El archivo se vuelve a leer');
const arch = A.armarArchivo(plan, { id: 'a-1', creado: '2026-12-15T12:00:00.000Z', version: '0.14.0' });
es('cabecera', [arch.app, arch.tipo, arch.formato, arch.hasta], ['apex', 'archivo', 1, corte]);
es('resumen', arch.resumen, { tomas: 6, ingresos: 3, recuentos: 1, sustancias: 3 });
const leido = A.leerArchivo(JSON.parse(JSON.stringify(arch)));
es('leído: las tomas, de la más nueva a la más vieja', leido.dosis.map((d) => d.id), ['d-3', 'd-6', 'd-5', 'd-4', 'd-2', 'd-1']);
es('leído: el período', [leido.desde, leido.hasta], [dia(2026, 5, 2), corte]);
const export_ = A.leerArchivo({ app: 'apex', exportado: '2026-12-01T00:00:00Z', sustancias: datos.sustancias, dosis: datos.dosis });
es('también lee el «Exportar JSON» de Ajustes', [export_.tipo, export_.dosis.length], ['exportacion', 11]);
let error = '';
try { A.leerArchivo({ app: 'otra', dosis: [] }); } catch (e) { error = e.message; }
es('un JSON cualquiera se rechaza con un mensaje claro', error, 'No es un archivo de Apex.');
error = '';
try { A.leerArchivo({ ...arch, formato: 99 }); } catch (e) { error = e.message; }
ok('un formato más nuevo pide actualizar', /más nueva/.test(error));
const porS = A.resumenPorSustancia(leido);
es('resumen por sustancia: tomas propias', porS.map((r) => [r.sustancia.id, r.tomas]), [['s-a', 3], ['s-b', 2], ['s-ab', 1]]);
es('el total de A suma lo que entró en la combinación', porS.find((r) => r.sustancia.id === 's-a').total, 900);

console.log('\n5. Una historia larga, archivada en varias tandas');
let semilla = 3;
const rnd = () => { semilla = (semilla * 9301 + 49297) % 233280; return semilla / 233280; };
const largo = { sustancias: datos.sustancias, ingresos: [], dosis: [], recuentos: [] };
const t0 = dia(2025, 11, 1);
let ni = 0; let nd = 0; let nr = 0;
for (let d = 0; d < 365; d++) {
  const base = t0 + d * DIA;
  if (d % 25 === 0) largo.ingresos.push(ing(`i-${++ni}`, base + 8 * HORA, rnd() < 0.7 ? 's-a' : 's-b', rnd() < 0.5 ? 200 : 10, 30, 1 + Math.floor(rnd() * 3), rnd() < 0.15 ? { reservaId: `r-${ni}` } : {}));
  const n = Math.floor(rnd() * 4);
  for (let j = 0; j < n; j++) {
    const r = rnd();
    const at = base + (8 + j * 4) * HORA;
    if (r < 0.1) largo.dosis.push({ id: `d-${++nd}`, sustanciaId: 's-ab', at, cantidad: null, unidad: null, hitos: [], componentes: [{ sustanciaId: 's-a', cantidad: 200, unidad: 'mg' }, { sustanciaId: 's-b', cantidad: 10, unidad: 'mg' }] });
    else largo.dosis.push(toma(`d-${++nd}`, at, r < 0.6 ? 's-a' : 's-b', r < 0.3 ? 400 : r < 0.6 ? 200 : 10));
  }
  if (d % 47 === 30) largo.recuentos.push({ id: `c-${++nr}`, sustanciaId: 's-a', carga: 200, unidad: 'mg', contadas: Math.floor(rnd() * 40), at: base + 22 * HORA });
}
const hoyLargo = t0 + 364 * DIA + 20 * HORA;
const stockOriginal = pk.stocks(largo.ingresos, largo.dosis, largo.recuentos);
let estado = { ...largo };
let total = 0;
for (const meses of [3, 3, 4]) {
  const c = A.cortesPosibles(estado.dosis, hoyLargo);
  const elegido = c[c.length - meses] || c[0];
  let s = 1000 + total;
  const p = A.planArchivo(estado, elegido.corte, { ahora: hoyLargo, nuevoIdIngreso: () => `i-${s++}` });
  ok(`tanda hasta ${A.claveMes(elegido.corte)}: el plan sale bien (${p.dosis.length} tomas)`, p.ok, JSON.stringify(p.comprobacion?.diferencias?.slice(0, 2)));
  total += p.dosis.length;
  const fuera = (lista, va) => { const ids = new Set(va.map((x) => x.id)); return lista.filter((x) => !ids.has(x.id)); };
  estado = { sustancias: estado.sustancias, dosis: fuera(estado.dosis, p.dosis), ingresos: [...fuera(estado.ingresos, p.ingresos), ...p.saldos], recuentos: fuera(estado.recuentos, p.recuentos) };
}
const stockFinal = pk.stocks(estado.ingresos, estado.dosis, estado.recuentos);
ok('después de tres tandas, el stock sigue siendo el original', A.compararStocks(stockOriginal, stockFinal, hoyLargo).ok);
ok('y no se perdió ni una toma: archivadas + en la app = todas', total + estado.dosis.length === largo.dosis.length);
ok('en la app quedan al menos los últimos 31 días', estado.dosis.length > 0 && estado.dosis.every((d) => d.at >= A.corteMaximo(hoyLargo)));

console.log(`\n═══ ${pass} ok · ${fail} fallas ═══\n`);
process.exit(fail ? 1 : 0);
