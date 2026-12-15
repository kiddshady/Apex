/* Archivo — lo viejo, fuera de la app. Sin parámetro, la lista de archivos
   guardados y la acción de archivar. Con uno abierto, su análisis: el
   registro, los perfiles por sustancia, las curvas y los gráficos, todo de
   solo lectura y calculado con las mismas funciones que la app (pk.js).

   Abre también un archivo de otro lado (una copia, o el «Exportar JSON» de
   Ajustes): queda en memoria mientras dure la sesión. */

import { Icons } from '../icons.js';
import Router from '../router.js';
import { paint, head, esc, empty, mark, attempt } from '../ui.js';
import { Toast, Menu } from '../overlays.js';
import { bindSwitcher, ocupar } from '../motion.js';
import { fmtDosis, fmtQty, fmtHM, fmtOffset, fmtMin, fmtMesAnio, fmtBytes, fmtDate, relTime, plural } from '../format.js';
import {
  serieDiaria, calendario, semanaHora, aportesDe, curvas, curvaMediana, perfil, porDia, resumenDia,
  estadoDosis, ordenarHitos, faseInfo, inicioDia, enRango, totales, esCombinacion, DIA,
} from '../pk.js';
import { leerArchivo, resumenPorSustancia, cortesPosibles, DIAS_QUE_QUEDAN } from '../archivo.js';
import { S, apex, archivar, cantidadDosis, setContexto } from '../tienda.js';
import { selectHTML, bindSelect, dialogoArchivar } from '../dialogos.js';
import { grafLinea, grafCalendario, grafSemanaHora, grafCurvas } from '../graficos.js';
import { kpi, tituloDia, resumenTexto, segmentedHTML, seguirPorTandas } from './comunes.js';
import { itemPerfil } from './sustancias.js';
import { viaLabel } from '../vocab.js';

/* ── Estado de la vista (de la sesión, no se guarda) ─────────────────────── */

/** Los archivos de la carpeta; null mientras se buscan. */
let guardados = null;
/** El que está abierto: { clave, nombre, guardado, arch }. */
let abierto = null;
let filtroS = null;
let mapaModo = 'calendario';
let externos = 0;

const ROTULO_ARCHIVAR = `${Icons.svg('archivar')} Archivar meses viejos`;
const MAPAS = [{ id: 'calendario', label: 'Calendario' }, { id: 'semana', label: 'Semana × hora' }];
const TANDA_DIAS = 21;

const periodo = (desde, hasta, largo = false) => {
  const a = fmtMesAnio(desde, { largo }); const b = fmtMesAnio(hasta - 1, { largo });
  return a === b ? a : `${a} – ${b}`;
};

async function refrescarGuardados() {
  const antes = JSON.stringify(guardados);
  guardados = await attempt(() => apex.archivo.listar(), { errorTitle: 'No se pudieron leer los archivos' }) || [];
  if (JSON.stringify(guardados) !== antes && Router.name === 'archivo' && !Router.param) Router.refresh();
}

async function abrirGuardado(nombre) {
  const json = await attempt(() => apex.archivo.leer(nombre), { errorTitle: 'No se pudo abrir el archivo' });
  if (!json) return;
  const arch = await attempt(async () => leerArchivo(json), { errorTitle: 'No se pudo leer el archivo' });
  if (!arch) return;
  abierto = { clave: nombre, nombre, guardado: true, arch };
  filtroS = null;
  Router.go('archivo', nombre) || Router.refresh();
}

async function abrirOtro() {
  const r = await attempt(() => apex.archivo.abrir(), { errorTitle: 'No se pudo abrir el archivo' });
  if (!r || r.cancelado) return;
  const arch = await attempt(async () => leerArchivo(r.json), { errorTitle: 'No se pudo leer el archivo' });
  if (!arch) return;
  const clave = `externo-${++externos}`;
  abierto = { clave, nombre: r.nombre, guardado: false, arch };
  filtroS = null;
  Router.go('archivo', clave);
}

async function hacerArchivo(btn) {
  const corte = await dialogoArchivar();
  if (corte == null) return;
  if (btn) { btn.disabled = true; ocupar(btn, true, `${Icons.spinner()} Archivando…`); }
  const r = await attempt(() => archivar(corte), { errorTitle: 'No se pudo archivar' });
  if (btn?.isConnected) { btn.disabled = false; ocupar(btn, false, ROTULO_ARCHIVAR); }
  if (!r) return;
  await refrescarGuardados();
  Toast.show({
    title: r.stockIgual ? 'Archivado' : 'Archivado: revisá el stock',
    text: `${plural(r.tomas, 'toma')} en ${r.nombre}.${r.stockIgual ? '' : ' El stock leído del disco no dio igual que antes.'}`,
    tone: r.stockIgual ? 'default' : 'error',
    icon: 'archivar',
  });
  Router.refresh();
}

function menuArchivo(nombre) {
  return [
    { label: 'Abrir', icon: 'chart', onSelect: () => abrirGuardado(nombre) },
    { label: 'Mostrar en la carpeta', icon: 'folder', onSelect: () => attempt(() => apex.archivo.mostrar(nombre), { errorTitle: 'No se pudo mostrar' }) },
    { label: 'Guardar una copia…', icon: 'download', onSelect: () => attempt(async () => {
      const r = await apex.archivo.copia(nombre);
      if (!r.cancelado) Toast.show({ title: 'Copia guardada', text: r.ruta, icon: 'download' });
    }, { errorTitle: 'No se pudo copiar' }) },
  ];
}

export function vistaArchivo(param) {
  if (!param) return vistaLista();
  if (!abierto || abierto.clave !== param) {
    // Volver a una vista ya cerrada (o una copia externa de otra sesión):
    // a la lista, y si es de la carpeta, se abre de nuevo.
    if (!param.startsWith('externo-')) { abrirGuardado(param); return vistaCargando(); }
    return vistaLista();
  }
  return vistaAnalisis();
}

function vistaCargando() {
  setContexto('');
  paint(head({ title: 'Archivo', sub: 'Abriendo…', linea: true, crumbs: [{ label: 'Archivo', view: 'archivo' }, { label: '…' }] }));
}

/* ══ La lista ═══════════════════════════════════════════════════════════════ */

function vistaLista() {
  if (guardados == null) refrescarGuardados();
  const cortes = cortesPosibles(S.dosis);
  const hay = guardados?.length;
  setContexto('');
  paint(head({
    title: 'Archivo',
    sub: guardados == null ? 'Buscando archivos…' : hay ? `${plural(guardados.length, 'archivo guardado', 'archivos guardados')}` : 'Lo viejo, fuera de la app y a mano para analizarlo',
    actions: `
      <button class="ox-btn ox-btn--ghost ox-flashable" id="btn-abrir-otro" data-tip="Una copia de un archivo, o un JSON exportado desde Ajustes">${Icons.svg('folder')} Abrir otro…</button>
      <button class="ox-btn ox-btn--primary ox-flashable" id="btn-archivar"${cortes.length ? '' : ` data-tip="Se archivan meses enteros, y siempre quedan los últimos ${DIAS_QUE_QUEDAN} días"`}>${ROTULO_ARCHIVAR}</button>`,
  }) + `
    <div class="ox-scroll ox-grow" id="arch-lista">
      <div style="max-width:760px">
        ${hay ? `<div class="ox-list">${guardados.map(filaGuardado).join('')}</div>` : guardados == null ? '' : `
        <div class="ox-empty" style="padding:48px 16px">${Icons.svg('archivar')}
          <div class="ox-empty__title">Todavía no hay archivos</div>
          <div class="ox-empty__text">Archivar saca de la app los meses viejos y los guarda en un archivo aparte. La app arranca y se mueve más rápido, y lo archivado se abre acá con su registro, sus perfiles y sus gráficos.</div>
        </div>`}

        <div class="ox-card" style="margin-top:20px"><div class="ox-card__body">
          <div class="ox-subtitle" style="margin-bottom:8px">Cómo funciona</div>
          <p class="ox-meta" style="line-height:1.65">
            Se archivan meses enteros: las tomas con sus hitos, los recuentos y los ingresos de esos meses.
            Cada stock que pierde historia arranca con un ingreso de saldo con lo que quedaba ese día, así
            lo que hay hoy no cambia (Apex lo comprueba antes y después). En la app quedan siempre los
            últimos ${DIAS_QUE_QUEDAN} días. Los archivos viven en la carpeta de datos, en
            <span class="ox-mono">archivos</span>, y son JSON legibles: se pueden copiar a otro lado y
            volver a abrir con «Abrir otro…».
          </p>
        </div></div>
      </div>
      <div style="height:24px"></div>
    </div>`);

  const caja = document.getElementById('arch-lista');
  caja.addEventListener('click', (e) => {
    const menu = e.target.closest('[data-arch-menu]');
    if (menu) { e.stopPropagation(); Menu.show(menu, menuArchivo(menu.dataset.archMenu), { align: 'end' }); return; }
    const fila = e.target.closest('[data-arch]');
    if (fila) abrirGuardado(fila.dataset.arch);
  });
  caja.addEventListener('keydown', (e) => {
    const fila = e.target.closest?.('[data-arch]');
    if (fila && (e.key === 'Enter' || e.key === ' ') && e.target === fila) { e.preventDefault(); abrirGuardado(fila.dataset.arch); }
  });
  document.getElementById('btn-abrir-otro').addEventListener('click', () => abrirOtro());
  const btn = document.getElementById('btn-archivar');
  btn.addEventListener('click', () => hacerArchivo(btn));
}

function filaGuardado(g) {
  const r = g.resumen || {};
  const partes = [
    r.tomas != null ? plural(r.tomas, 'toma') : null,
    r.ingresos ? plural(r.ingresos, 'ingreso') : null,
    r.recuentos ? plural(r.recuentos, 'recuento') : null,
    g.creado ? `archivado ${relTime(Date.parse(g.creado))}` : null,
    fmtBytes(g.bytes),
  ].filter(Boolean);
  return `<div class="ox-listitem" role="button" tabindex="0" data-arch="${esc(g.nombre)}">
    <span class="ap-arch__icono">${Icons.svg('archivar')}</span>
    <div class="ox-listitem__main">
      <span class="ox-listitem__title">${esc(g.desde && g.hasta ? periodo(g.desde, g.hasta, true) : g.nombre)}</span>
      <span class="ox-listitem__sub">${esc(partes.join(' · '))}</span>
    </div>
    <div class="ox-rowactions">
      <button class="ox-iconbtn ox-iconbtn--sm" data-arch-menu="${esc(g.nombre)}" data-tip="Más">${Icons.svg('more')}</button>
    </div>
  </div>`;
}

/* ══ El análisis ════════════════════════════════════════════════════════════ */

function vistaAnalisis() {
  const { arch, nombre, guardado } = abierto;
  const porId = new Map(arch.sustancias.map((s) => [s.id, s]));
  const nombreDe = (id) => porId.get(id)?.nombre || 'Sustancia sin datos';
  const resumen = resumenPorSustancia(arch);
  if (filtroS && !resumen.some((x) => x.sustancia.id === filtroS)) filtroS = null;
  const s = filtroS ? porId.get(filtroS) || { id: filtroS, nombre: nombreDe(filtroS) } : null;
  const combo = esCombinacion(s);

  const r = { desde: inicioDia(arch.desde), hasta: arch.hasta - 1 };
  const coincide = (d) => d.sustanciaId === filtroS || d.componentes?.some((c) => c.sustanciaId === filtroS);
  const lista = filtroS ? arch.dosis.filter(coincide) : arch.dosis;
  const base = filtroS ? aportesDe(filtroS, arch.dosis) : arch.dosis;
  const unidad = s && !combo && s.unidad ? s.unidad : '';
  const metrica = unidad ? 'total' : 'tomas';
  const serie = serieDiaria(base, { ...r, metrica });
  const enR = base.filter((d) => enRango(d, r));
  const diasCon = serie.filter((p) => p.tomas > 0).length;
  const propias = filtroS ? arch.dosis.filter((d) => d.sustanciaId === filtroS) : [];
  const p = filtroS ? perfil(propias) : null;
  const cs = filtroS ? curvas(propias) : [];
  const dias = porDia(lista);
  const titulo = periodo(arch.desde, arch.hasta, true);

  setContexto(`${Icons.svg('archivar', 'ox-icon--sm')}<span>${esc(periodo(arch.desde, arch.hasta))}</span>`);
  paint(head({
    title: titulo,
    sub: [
      guardado ? 'Archivo' : `Abierto de ${nombre}`,
      arch.tipo === 'exportacion' ? 'exportación completa' : null,
      'solo lectura',
      arch.creado ? `hecho el ${fmtDate(Date.parse(arch.creado))}` : null,
    ].filter(Boolean).join(' · '),
    crumbs: [{ label: 'Archivo', view: 'archivo' }, { label: titulo }],
    linea: true,
    actions: guardado ? `
      <button class="ox-btn ox-btn--ghost ox-flashable" id="btn-mostrar">${Icons.svg('folder')} Mostrar en la carpeta</button>
      <button class="ox-btn ox-btn--secondary ox-flashable" id="btn-copia">${Icons.svg('download')} Guardar una copia</button>` : '',
  }) + `
    <div class="ox-scroll ox-grow" id="arch-analisis">
      <div class="ap-filtros">
        ${selectHTML({ id: 'f-arch-sust', placeholder: 'Todas las sustancias' })}
        ${filtroS ? `<button class="ox-btn ox-btn--ghost ox-btn--sm" id="f-arch-limpiar">${Icons.svg('close')} Quitar filtro</button>` : ''}
      </div>

      <div class="ap-kpis">
        ${kpi(String(enR.length), 'Tomas', { tip: filtroS && enR.length !== propias.length ? 'Contando las que entraron dentro de combinaciones' : '' })}
        ${unidad
    ? kpi(enR.length ? fmtQty(totales(enR.filter((d) => d.unidad === unidad)).total) : '—', 'Total', { unidad: enR.length ? unidad : '' })
    : kpi(String(new Set(lista.map((d) => d.sustanciaId)).size), 'Sustancias')}
        ${kpi(String(diasCon), 'Días con toma', { tip: `De ${serie.length} días del período` })}
        ${kpi(diasCon ? fmtQty(Math.round((enR.length / diasCon) * 10) / 10) : '—', 'Tomas por día con toma')}
      </div>

      ${filtroS ? `
      <div class="ox-card ap-cardchart">
        <div class="ox-card__head">
          <span class="ox-subtitle">Perfil de ${esc(s.nombre)}</span>
          <span class="ox-meta">medianas sobre ${esc(plural(p.conHitos, 'episodio'))} del archivo; el rango es min–max</span>
        </div>
        <div class="ox-card__body">
          <div class="ap-perfil ap-perfil--ancho">
            ${itemPerfil('faseOnset', 'Onset', p.fases.onset)}
            ${itemPerfil('fasePico', 'Pico', p.fases.pico)}
            ${itemPerfil('fasePlateau', 'Plateau', p.fases.plateau)}
            ${itemPerfil('faseBaja', 'Mermando', p.fases.baja)}
            ${itemPerfil('faseFin', 'Fin', p.fases.fin)}
            ${itemPerfil('clock', 'Duración', p.duracion, { nota: 'del onset al fin' })}
            ${itemPerfil('zap', 'Intensidad máx.', p.intensidad, { formato: (v) => `${fmtQty(v)} / 10` })}
            ${combo ? '' : itemPerfil('gota', 'Dosis', p.cantidad, { formato: (v) => fmtDosis(v, s.unidad) })}
          </div>
        </div>
      </div>

      <div class="ox-card ap-cardchart">
        <div class="ox-card__head">
          <span class="ox-subtitle">Curvas de intensidad</span>
          <span class="ox-meta">${esc(cs.length ? `${plural(cs.length, 'episodio')} con intensidad` : 'ningún episodio con intensidad en el archivo')}</span>
        </div>
        <div class="ox-card__body"><div id="arch-curvas"></div></div>
      </div>` : `
      <div class="ox-card ap-cardchart">
        <div class="ox-card__head">
          <span class="ox-subtitle">Por sustancia</span>
          <span class="ox-meta">medianas de cada perfil; click para ver una sola</span>
        </div>
        <div class="ox-card__body" style="padding-left:0;padding-right:0;padding-bottom:6px">
          ${tablaSustancias(resumen)}
        </div>
      </div>`}

      <div class="ox-card ap-cardchart">
        <div class="ox-card__head">
          <span class="ox-subtitle">${metrica === 'tomas' ? 'Tomas por día' : 'Dosis por día'}</span>
          <span class="ox-meta">${esc(unidad ? `en ${unidad}` : 'cantidad de tomas')}</span>
        </div>
        <div class="ox-card__body"><div id="arch-linea"></div></div>
      </div>

      <div class="ox-card ap-cardchart">
        <div class="ox-card__head">
          <span class="ox-subtitle">Mapa de calor</span>
          <span class="ox-meta">${esc(mapaModo === 'semana' ? 'cuándo caen las tomas, por día de la semana y hora' : `${metrica === 'tomas' ? 'tomas' : 'dosis'} por día, más oscuro es más`)}</span>
          <span class="ox-spacer"></span>
          ${segmentedHTML('f-arch-mapa', MAPAS, mapaModo)}
        </div>
        <div class="ox-card__body"><div id="arch-mapa"></div></div>
      </div>

      <div class="ox-section" style="margin-top:8px">
        <div class="ox-section__head"><span class="ox-section__title">Registro</span>
          <span class="ox-meta">${esc(plural(lista.length, 'toma'))}${filtroS ? ` con ${esc(s.nombre)}` : ''}</span></div>
        ${dias.length ? `<div id="arch-dias">${dias.slice(0, TANDA_DIAS).map((g) => bloqueDia(g, nombreDe)).join('')}</div>`
    : '<div class="ox-meta" style="padding:8px 0">Sin tomas.</div>'}
      </div>
      <div style="height:24px"></div>
    </div>`);

  Router.onLeave(seguirPorTandas(document.getElementById('arch-dias'), dias, (g) => bloqueDia(g, nombreDe), { desde: TANDA_DIAS, tanda: TANDA_DIAS }));

  bindSelect(document.getElementById('f-arch-sust'), [
    { value: null, label: 'Todas las sustancias' },
    { sep: true },
    ...resumen.map((x) => ({ value: x.sustancia.id, label: x.sustancia.nombre, key: plural(x.tomas, 'toma'), icon: esCombinacion(x.sustancia) ? 'combinacion' : x.sustancia.suelta ? 'gota' : 'pill' })),
  ], { valor: filtroS, onChange: (v) => { filtroS = v; Router.refresh(); } });
  document.getElementById('f-arch-limpiar')?.addEventListener('click', () => { filtroS = null; Router.refresh(); });

  document.getElementById('arch-analisis').addEventListener('click', (e) => {
    const fila = e.target.closest('[data-arch-sust]');
    if (fila) { filtroS = fila.dataset.archSust; Router.refresh(); }
  });
  document.getElementById('arch-analisis').addEventListener('keydown', (e) => {
    const fila = e.target.closest?.('[data-arch-sust]');
    if (fila && (e.key === 'Enter' || e.key === ' ') && e.target === fila) { e.preventDefault(); filtroS = fila.dataset.archSust; Router.refresh(); }
  });

  if (guardado) {
    document.getElementById('btn-mostrar').addEventListener('click', () => attempt(() => apex.archivo.mostrar(nombre), { errorTitle: 'No se pudo mostrar' }));
    document.getElementById('btn-copia').addEventListener('click', () => attempt(async () => {
      const res = await apex.archivo.copia(nombre);
      if (!res.cancelado) Toast.show({ title: 'Copia guardada', text: res.ruta, icon: 'download' });
    }, { errorTitle: 'No se pudo copiar' }));
  }

  if (filtroS) {
    Router.onLeave(grafCurvas(document.getElementById('arch-curvas'), {
      curvas: cs,
      mediana: curvaMediana(cs),
      sinDatos: 'Las curvas salen de los hitos con intensidad',
    }));
  }
  Router.onLeave(grafLinea(document.getElementById('arch-linea'), {
    puntos: serie.map((x) => ({ x: x.dia, y: x.valor, extra: x.tomas ? plural(x.tomas, 'toma') : '' })),
    unidad,
    enteros: metrica === 'tomas',
  }));
  const mapa = document.getElementById('arch-mapa');
  if (mapaModo === 'semana') {
    const sh = semanaHora(base, r);
    Router.onLeave(grafSemanaHora(mapa, { matriz: sh.matriz, max: sh.max }));
  } else {
    const cal = calendario(serie);
    Router.onLeave(grafCalendario(mapa, { semanas: cal.semanas, max: cal.max, unidad, metrica }));
  }
  bindSwitcher(document.getElementById('f-arch-mapa'), (v) => { mapaModo = v; Router.refresh(); });
}

function tablaSustancias(resumen) {
  const med = (st) => (st?.n ? fmtMin(st.mediana) : '—');
  return `<table class="ox-table">
    <thead><tr>
      <th>Sustancia</th><th class="ox-td--num">Tomas</th><th class="ox-td--num">Total</th>
      <th class="ox-td--num">Onset</th><th class="ox-td--num">Pico</th><th class="ox-td--num">Duración</th><th class="ox-td--num">Int. máx.</th>
    </tr></thead>
    <tbody>${resumen.map((x) => `<tr class="ox-tr" data-arch-sust="${esc(x.sustancia.id)}" role="button" tabindex="0">
      <td>${esc(x.sustancia.nombre)}</td>
      <td class="ox-td--num">${x.tomas}</td>
      <td class="ox-td--num">${x.total && x.sustancia.unidad ? esc(fmtDosis(x.total, x.sustancia.unidad)) : '—'}</td>
      <td class="ox-td--num">${esc(med(x.perfil.fases.onset))}</td>
      <td class="ox-td--num">${esc(med(x.perfil.fases.pico))}</td>
      <td class="ox-td--num">${esc(med(x.perfil.duracion))}</td>
      <td class="ox-td--num">${x.perfil.intensidad.n ? esc(`${fmtQty(x.perfil.intensidad.mediana)} / 10`) : '—'}</td>
    </tr>`).join('')}</tbody>
  </table>`;
}

function bloqueDia(g, nombreDe) {
  return `
    <div class="ap-dia">
      <div class="ap-dia__head">
        <span class="ap-dia__fecha">${esc(tituloDia(g.dia))}</span>
        <span class="ap-dia__total">${esc(resumenTexto(resumenDia(g.dosis)))}</span>
      </div>
      <div class="ox-list">${g.dosis.map((d) => filaLectura(d, nombreDe)).join('')}</div>
    </div>`;
}

/** Una toma del archivo: como en el Registro, pero sin acciones, y con los
    hitos a la vista (acá no hay detalle que abrir). */
function filaLectura(d, nombreDe) {
  const partes = [];
  if (d.via) partes.push(viaLabel(d.via));
  const hitos = ordenarHitos(d.hitos || []);
  if (hitos.length) {
    partes.push(hitos.map((h) => `${faseInfo(h.fase).label} ${fmtOffset(h.at - d.at)}${h.intensidad != null && h.intensidad !== '' ? ` (${fmtQty(Number(h.intensidad))})` : ''}`).join(', '));
  } else {
    partes.push('sin hitos');
  }
  if (d.notas) partes.push(d.notas.replace(/\s+/g, ' ').slice(0, 120));
  return `
    <div class="ox-listitem ap-toma--lectura">
      ${mark(estadoDosis(d, d.at + 2 * DIA))}
      <span class="ap-toma__hora">${esc(fmtHM(d.at))}</span>
      <div class="ox-listitem__main">
        <span class="ox-listitem__title">${esc(nombreDe(d.sustanciaId))} <span class="ap-toma__cant">${esc(cantidadDosis(d))}</span></span>
        <span class="ox-listitem__sub">${esc(partes.join(' · '))}</span>
      </div>
    </div>`;
}
