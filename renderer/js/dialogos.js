/* ═══════════════════════════════════════════════════════════════════════════
   APEX — diálogos

   Los tres formularios de la app —registrar una toma, crear o editar una
   sustancia, y anotar un hito— más las confirmaciones destructivas y los menús
   contextuales. Viven juntos porque comparten las piezas: el select propio, el
   campo de momento, el botón primario que se apaga hasta que el formulario
   está completo.

   El cuerpo de cada modal se arma como NODO y no como string: así se pueden
   leer los campos después de que el modal cerró (el elemento sigue siendo
   válido aunque ya no esté en el DOM) y cablear los controles antes de abrir.
   ═══════════════════════════════════════════════════════════════════════════ */

import { Icons } from './icons.js';
import { Toast, Menu, Modal } from './overlays.js';
import Router from './router.js';
import { bindStepper, bindSwitcher, deslizarAlto, frase, swap, toggleReveal } from './motion.js';
import { esc, attempt } from './ui.js';
import { fmtDosis, fmtHM, fmtOffset, fmtQty, fmtDiaSemana, fmtMesAnio, plural } from './format.js';
import { cortesPosibles, planArchivo, DIAS_QUE_QUEDAN } from './archivo.js';
import { campoMomento, cablearMomento } from './campo-fecha.js';
import {
  FASES, faseInfo, ordenarHitos, MODOS_ESQUEMA, MAX_COMPONENTES,
  esCombinacion, normalizarEsquema, esquemaDelDia, estadoReserva, envasesPara, stocks, claveStock,
} from './pk.js';
import { UNIDADES, VIAS, PRESENTACIONES, pasoPara } from './vocab.js';
import {
  S, sustancia, dosis as tomarDosis, dosisDe, activas, etiquetaDosis, combinacionesCon, textoEsquema,
  esSuelta, sueltasUsadas,
  guardarSustancia, guardarDosis, borrarDosis, borrarSustancia, guardarAjustes,
  stocksActuales, ingreso as tomarIngreso, guardarIngreso, borrarIngreso, nombreSustancia,
  reserva as tomarReserva, guardarReserva, borrarReserva,
  recuento as tomarRecuento, guardarRecuento, borrarRecuento,
} from './tienda.js';
import { segmentedHTML } from './vistas/comunes.js';

/* ── Piezas compartidas ──────────────────────────────────────────────────── */

/** El trigger de un select propio. La lista la abre `bindSelect` como Menu. */
export function selectHTML({ id, texto = '', placeholder = 'Elegir…', extra = '' }) {
  return `<button type="button" class="ox-select" id="${esc(id)}" ${extra}>
    <span class="ox-select__value" data-placeholder="${esc(placeholder)}">${esc(texto)}</span>
    ${Icons.svg('chevronDown', 'ox-icon--sm')}</button>`;
}

/**
 * Cablea un `.ox-select`. opciones: [{ value, label, icon }] o { sep:true }.
 * Devuelve { valor, set(v) }.
 */
export function bindSelect(btn, opciones, { valor = null, onChange, align = 'start' } = {}) {
  let actual = valor;
  const texto = btn.querySelector('.ox-select__value');
  const pintar = () => {
    const o = opciones.find((x) => !x.sep && x.value === actual);
    texto.textContent = o ? o.label : '';
  };
  btn.addEventListener('click', () => {
    Menu.show(btn, opciones.map((o) => (o.sep ? { sep: true } : {
      label: o.label,
      icon: o.icon,
      key: o.key || '',
      selected: o.value === actual,
      onSelect: () => {
        if (o.value === actual && !o.siempre) return;
        actual = o.value;
        pintar();
        onChange?.(actual, o);
      },
    })), { align });
  });
  pintar();
  return { get valor() { return actual; }, set(v) { actual = v; pintar(); } };
}

export function stepperHTML({ id, valor = '', min = 0, step = 1, placeholder = '0', extra = '' }) {
  return `<div class="ox-stepper" ${extra}>
    <input class="ox-input ox-input--mono" type="number" id="${esc(id)}" value="${esc(valor ?? '')}"
           min="${min}" step="${step}" placeholder="${esc(placeholder)}" spellcheck="false" autocomplete="off">
    <div class="ox-stepper__btns">
      <button type="button" class="ox-stepper__btn" data-step="up" tabindex="-1">${Icons.svg('chevronUp')}</button>
      <button type="button" class="ox-stepper__btn" data-step="down" tabindex="-1">${Icons.svg('chevronDown')}</button>
    </div></div>`;
}

/** El renglón de resumen de un diálogo (#f-total): el ícono queda y la frase
    se pone al día en cada tecla (frase(), en motion.js): si cambian solo sus números
    destella, si cambia el mensaje hace relevo. Antes se reescribía todo con
    innerHTML en cada tecla y cambiaba de golpe. */
function ponerTotal(total, icono, msg) {
  let txt = total.querySelector(':scope > .ap-total__txt');
  if (!txt) {
    total.innerHTML = `${icono}<div class="ap-total__txt"></div>`;
    txt = total.querySelector(':scope > .ap-total__txt');
  }
  frase(txt, msg);
}

/** El botón primario del modal que está abierto ahora. */
function primarioDe() {
  const modales = document.querySelectorAll('#ox-layer .ox-modal');
  const m = modales[modales.length - 1];
  return m?.querySelector('.ox-modal__foot .ox-btn--primary') || null;
}

/** Enter en un campo (no en un textarea) dispara el primario. Es lo que hace
    que registrar una toma sea: Ctrl+N, Enter. */
function enterEnvia(body) {
  body.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.target.tagName === 'TEXTAREA') return;
    const p = primarioDe();
    if (p && !p.disabled) { e.preventDefault(); p.click(); }
  });
}

const numero = (v) => {
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/* ══ Sustancia ═══════════════════════════════════════════════════════════════ */

const MODOS = [{ id: 'ninguno', label: 'Sin esquema' }, ...MODOS_ESQUEMA];

export async function dialogoSustancia(existente = null) {
  if (esCombinacion(existente)) return dialogoCombinacion(existente);
  const body = document.createElement('div');
  body.className = 'ox-col';
  body.style.gap = '16px';
  const unidad0 = existente?.unidad || S.ajustes.unidadDefault || UNIDADES[0];
  const esq0 = normalizarEsquema(existente?.esquema);
  const modo0 = esq0?.modo || 'ninguno';
  body.innerHTML = `
    <div class="ox-field">
      <label class="ox-field__label" for="f-nombre">Nombre</label>
      <input class="ox-input" id="f-nombre" placeholder="Modafinilo" spellcheck="false" autocomplete="off" value="${esc(existente?.nombre || '')}">
    </div>
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field" style="width:150px">
        <label class="ox-field__label">Unidad</label>
        ${selectHTML({ id: 'f-unidad', placeholder: 'mg' })}
      </div>
      <div class="ox-field ox-grow">
        <label class="ox-field__label" for="f-habitual">Dosis habitual</label>
        ${stepperHTML({ id: 'f-habitual', valor: existente?.dosisHabitual ?? '', step: pasoPara(existente?.dosisHabitual), placeholder: '200' })}
        <span class="ox-field__hint">La que el diálogo de registro propone primero.</span>
      </div>
    </div>
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field ox-grow">
        <label class="ox-field__label">Vía habitual</label>
        ${selectHTML({ id: 'f-via', placeholder: 'Sin especificar' })}
      </div>
      <div class="ox-field" style="width:150px">
        <label class="ox-field__label" for="f-vida">Vida media (h)</label>
        <input class="ox-input ox-input--mono" type="number" id="f-vida" min="0" step="0.5" placeholder="opcional" value="${esc(existente?.vidaMedia ?? '')}">
      </div>
    </div>
    <div class="ox-field">
      <label class="ox-field__label">Esquema</label>
      ${segmentedHTML('f-esquema', MODOS, modo0)}
    </div>
    <div class="ox-reveal${esq0 ? ' is-open' : ''}" id="f-esq-wrap"><div>
      <div class="ox-row" style="gap:12px;align-items:flex-start;padding-bottom:2px">
        <div class="ox-field ap-apagable${modo0 === 'demanda' ? ' is-off' : ''}" id="f-tomas-campo" style="width:150px">
          <label class="ox-field__label" for="f-tomas">Tomas por día</label>
          ${stepperHTML({ id: 'f-tomas', valor: esq0?.tomasDia ?? 1, min: 1, step: 1, placeholder: '1' })}
        </div>
        <div class="ox-field ox-grow">
          <label class="ox-field__label" for="f-min">Rango por toma</label>
          <div class="ox-row" style="gap:8px">
            <input class="ox-input ox-input--mono" type="number" id="f-min" min="0" placeholder="mín." value="${esc(esq0?.min ?? '')}">
            <span class="ox-meta">a</span>
            <input class="ox-input ox-input--mono" type="number" id="f-max" min="0" placeholder="máx." value="${esc(esq0?.max ?? '')}">
            <span class="ox-label ox-mono" id="f-esq-unidad" style="min-width:40px">${esc(unidad0)}</span>
          </div>
          <span class="ox-field__hint">Opcional y de referencia: una toma fuera del rango se registra igual.</span>
        </div>
      </div>
    </div></div>
    <div class="ox-field">
      <label class="ox-field__label" for="f-notas">Notas</label>
      <textarea class="ox-textarea" id="f-notas" rows="3" placeholder="Para qué la tomás, interacciones, lo que quieras recordar…">${esc(existente?.notas || '')}</textarea>
    </div>`;

  const p = Modal.show({
    title: existente ? 'Editar sustancia' : 'Nueva sustancia',
    sub: existente ? '' : 'Lo que se toma: cada una tiene su unidad, su dosis habitual y su perfil.',
    body,
    width: 560,
    actions: [
      { label: 'Cancelar', value: null },
      { label: existente ? 'Guardar' : 'Crear', value: true, variant: 'primary' },
    ],
  });
  const primario = primarioDe();
  const nombre = body.querySelector('#f-nombre');
  const habitual = body.querySelector('#f-habitual');
  const esqUnidad = body.querySelector('#f-esq-unidad');
  const selU = bindSelect(body.querySelector('#f-unidad'), UNIDADES.map((u) => ({ value: u, label: u })), {
    valor: unidad0,
    onChange: (u) => { esqUnidad.textContent = u; },
  });
  const selV = bindSelect(body.querySelector('#f-via'),
    [{ value: null, label: 'Sin especificar' }, { sep: true }, ...VIAS.map((v) => ({ value: v.id, label: v.label }))],
    { valor: existente?.via || null });
  body.querySelectorAll('.ox-stepper').forEach((st) => bindStepper(st));
  // El paso acompaña la magnitud: escribir 200 pasa las flechas a 25.
  habitual.addEventListener('change', () => { habitual.step = pasoPara(habitual.value); });

  /* El esquema: «Sin esquema» pliega los campos; «A demanda» apaga las tomas
     por día (no hay un número fijo) pero deja el rango. */
  let modo = modo0;
  const tomasCampo = body.querySelector('#f-tomas-campo');
  bindSwitcher(body.querySelector('#f-esquema'), (v) => {
    modo = v;
    toggleReveal(body.querySelector('#f-esq-wrap'), v !== 'ninguno');
    tomasCampo.classList.toggle('is-off', v === 'demanda');
    body.querySelector('#f-tomas').disabled = v === 'demanda';
  });
  body.querySelector('#f-tomas').disabled = modo0 === 'demanda';

  const validar = () => { if (primario) primario.disabled = !nombre.value.trim(); };
  nombre.addEventListener('input', validar);
  validar();
  enterEnvia(body);
  setTimeout(() => nombre.focus(), 80);

  const ok = await p;
  if (!ok) return null;

  const item = {
    ...(existente || {}),
    nombre: nombre.value.trim(),
    unidad: selU.valor || UNIDADES[0],
    dosisHabitual: numero(habitual.value),
    via: selV.valor || null,
    vidaMedia: numero(body.querySelector('#f-vida').value),
    esquema: modo === 'ninguno' ? null : normalizarEsquema({
      modo,
      tomasDia: numero(body.querySelector('#f-tomas').value),
      min: numero(body.querySelector('#f-min').value),
      max: numero(body.querySelector('#f-max').value),
      cuando: esq0?.cuando,   // se edita en la vista Esquema; acá solo se conserva
    }),
    notas: body.querySelector('#f-notas').value.trim(),
  };
  const saved = await attempt(() => guardarSustancia(item), { errorTitle: 'No se pudo guardar la sustancia' });
  if (saved) {
    Toast.show({ title: existente ? 'Sustancia actualizada' : 'Sustancia creada', text: saved.nombre, icon: 'pill' });
  }
  return saved;
}

/* ══ Esquema ═════════════════════════════════════════════════════════════════
   El esquema de UNA sustancia sin el resto de su ficha: lo que abre la vista
   Esquema para agregar o editar. La dosis por toma ES la dosis habitual de la
   sustancia (la que propone el registro): editarla acá la cambia allá, porque
   tener dos números para lo mismo es la forma segura de que no coincidan. */

/** Lo que el formulario muestra de una sustancia: su esquema, o lo de fábrica. */
function valoresEsquema(s) {
  const e = normalizarEsquema(s?.esquema);
  return {
    modo: e?.modo || 'fijo',
    dosis: s?.dosisHabitual ?? '',
    tomas: e?.tomasDia ?? 1,
    cuando: e?.cuando || '',
    min: e?.min ?? '',
    max: e?.max ?? '',
  };
}

/**
 * dialogoEsquema({ sustanciaId, editar })
 * Con `editar`, la sustancia queda fija; si no, se elige (o se crea con
 * «Nueva sustancia…», que cierra este diálogo, abre el otro y vuelve).
 */
export async function dialogoEsquema({ sustanciaId = null, editar = false } = {}) {
  const estado = { sustanciaId, valores: null };
  for (;;) {
    const res = await formularioEsquema(estado, editar);
    if (res === 'nueva') {
      const s = await dialogoSustancia();
      if (s) { estado.sustanciaId = s.id; estado.valores = null; }
      else if (!activas().some((x) => !esCombinacion(x))) return null;
      continue;
    }
    return res;
  }
}

async function formularioEsquema(estado, editar) {
  const opciones = activas().filter((s) => !esCombinacion(s));
  if (!opciones.length && !editar) return 'nueva';
  // Para agregar, la primera propuesta es una que todavía no esté.
  const s0 = sustancia(estado.sustanciaId)
    || opciones.find((s) => !normalizarEsquema(s.esquema)) || opciones[0];
  const v0 = estado.valores || valoresEsquema(s0);
  const yaEstaba0 = !!normalizarEsquema(s0?.esquema);

  const body = document.createElement('div');
  body.className = 'ox-col';
  body.style.gap = '16px';
  body.innerHTML = `
    ${editar ? '' : `<div class="ox-field">
      <label class="ox-field__label">Fármaco</label>
      ${selectHTML({ id: 'e-sust', placeholder: 'Elegir sustancia' })}
      <span class="ox-field__hint" id="e-ya"></span>
    </div>`}
    <div class="ox-field">
      <label class="ox-field__label">Frecuencia</label>
      ${segmentedHTML('e-modo', MODOS_ESQUEMA, v0.modo)}
    </div>
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field ox-grow">
        <label class="ox-field__label" for="e-dosis">Dosis por toma</label>
        <div class="ox-row" style="gap:10px">
          ${stepperHTML({ id: 'e-dosis', valor: v0.dosis, step: pasoPara(v0.dosis), placeholder: '200', extra: 'style="flex:1 1 auto"' })}
          <span class="ox-label ox-mono" id="e-unidad" style="min-width:32px">${esc(s0?.unidad || '')}</span>
        </div>
      </div>
      <div class="ox-field ap-apagable${v0.modo === 'demanda' ? ' is-off' : ''}" id="e-tomas-campo" style="width:170px">
        <label class="ox-field__label" for="e-tomas">Veces por día</label>
        ${stepperHTML({ id: 'e-tomas', valor: v0.tomas, min: 1, step: 1, placeholder: '1' })}
      </div>
    </div>
    <div class="ox-field">
      <label class="ox-field__label" for="e-cuando">Cuándo</label>
      <input class="ox-input" id="e-cuando" maxlength="120" placeholder="8 y 20 h · con el desayuno · si no duermo" spellcheck="false" autocomplete="off" value="${esc(v0.cuando)}">
    </div>
    <div class="ox-field">
      <label class="ox-field__label" for="e-min">Rango por toma</label>
      <div class="ox-row" style="gap:8px">
        <input class="ox-input ox-input--mono" type="number" id="e-min" min="0" placeholder="mín." value="${esc(v0.min)}">
        <span class="ox-meta">a</span>
        <input class="ox-input ox-input--mono" type="number" id="e-max" min="0" placeholder="máx." value="${esc(v0.max)}">
        <span class="ox-label ox-mono" id="e-unidad-r" style="min-width:40px">${esc(s0?.unidad || '')}</span>
      </div>
      <span class="ox-field__hint">Opcional y de referencia: una toma fuera del rango se registra igual.</span>
    </div>
    <div class="ap-aviso ap-aviso--total" id="e-total"></div>`;

  const p = Modal.show({
    title: editar ? `Esquema de ${s0?.nombre || ''}` : 'Agregar al esquema',
    sub: editar ? '' : 'Qué tomás de base, cuánto por toma y cuántas veces. La dosis por toma pasa a ser la habitual del registro.',
    body,
    width: 560,
    actions: [
      { label: 'Cancelar', value: null },
      { label: editar || yaEstaba0 ? 'Guardar' : 'Agregar', value: true, variant: 'primary' },
    ],
  });
  const primario = primarioDe();
  const $ = (id) => body.querySelector(`#${id}`);
  const dosisEl = $('e-dosis');
  const tomasEl = $('e-tomas');
  const total = $('e-total');
  let modo = v0.modo;
  let actual = s0;

  const leer = () => ({
    modo,
    dosis: dosisEl.value,
    tomas: tomasEl.value,
    cuando: $('e-cuando').value,
    min: $('e-min').value,
    max: $('e-max').value,
  });

  /* El renglón de abajo dice lo que el esquema significa en un día, con la
     misma cuenta que usa Stock (dosisDiariaEsquema: veces × dosis por toma). */
  const resumir = () => {
    const u = actual?.unidad || '';
    const d = numero(dosisEl.value);
    const n = Math.max(1, Math.round(numero(tomasEl.value) || 1));
    let msg;
    if (!actual) msg = 'Elegí qué fármaco va al esquema.';
    else if (modo === 'demanda') msg = d > 0 ? `A demanda: ${esc(fmtDosis(d, u))} cada vez que la tomes.` : 'A demanda: sin una dosis diaria fija.';
    else if (d > 0) msg = n === 1 ? `Por día: <b>${esc(fmtDosis(d, u))}</b>, una vez.` : `Por día: ${n} × ${esc(fmtDosis(d, u))} = <b>${esc(fmtDosis(d * n, u))}</b>.`;
    else msg = `${esc(plural(n, 'toma'))} por día. Con la dosis por toma, sale el total.`;
    ponerTotal(total, Icons.svg('esquema'), msg);
  };

  const validar = () => { if (primario) primario.disabled = !actual; };

  const pintarValores = (v) => {
    dosisEl.value = v.dosis;
    dosisEl.step = pasoPara(v.dosis);
    tomasEl.value = v.tomas;
    $('e-cuando').value = v.cuando;
    $('e-min').value = v.min;
    $('e-max').value = v.max;
    if (v.modo !== modo) $('e-modo').querySelector(`[data-value="${v.modo}"]`)?.click();
  };

  const avisoYa = (s) => {
    const ya = $('e-ya');
    if (ya) frase(ya, s && normalizarEsquema(s.esquema) ? 'Ya está en el esquema: guardar reemplaza lo que tenía.' : '');
  };

  bindSwitcher($('e-modo'), (v) => {
    modo = v;
    $('e-tomas-campo').classList.toggle('is-off', v === 'demanda');
    tomasEl.disabled = v === 'demanda';
    resumir();
  });
  tomasEl.disabled = modo === 'demanda';
  body.querySelectorAll('.ox-stepper').forEach((st) => bindStepper(st, resumir));
  dosisEl.addEventListener('input', resumir);
  tomasEl.addEventListener('input', resumir);
  dosisEl.addEventListener('change', () => { dosisEl.step = pasoPara(dosisEl.value); });

  if (!editar) {
    bindSelect($('e-sust'), [
      ...opciones.map((s) => ({ value: s.id, label: s.nombre, icon: normalizarEsquema(s.esquema) ? 'esquema' : 'pill' })),
      { sep: true },
      { value: '__nueva', label: 'Nueva sustancia…', icon: 'plus', siempre: true },
    ], {
      valor: s0?.id || null,
      onChange: (v) => {
        if (v === '__nueva') { estado.valores = leer(); Modal.close('nueva'); return; }
        const s = sustancia(v);
        if (!s) return;
        actual = s;
        estado.sustanciaId = s.id;
        frase($('e-unidad'), esc(s.unidad || ''));
        frase($('e-unidad-r'), esc(s.unidad || ''));
        pintarValores(valoresEsquema(s));
        avisoYa(s);
        resumir();
        validar();
      },
    });
    avisoYa(s0);
  }
  resumir();
  validar();
  enterEnvia(body);
  setTimeout(() => dosisEl.focus(), 80);

  const res = await p;
  if (res === 'nueva') return 'nueva';
  if (res !== true || !actual) return null;

  const v = leer();
  const yaEstaba = !!normalizarEsquema(actual.esquema);
  const item = {
    ...actual,
    dosisHabitual: numero(v.dosis),
    esquema: normalizarEsquema({ modo: v.modo, tomasDia: numero(v.tomas), min: numero(v.min), max: numero(v.max), cuando: v.cuando }),
  };
  const saved = await attempt(() => guardarSustancia(item), { errorTitle: 'No se pudo guardar el esquema' });
  if (saved) Toast.show({ title: yaEstaba ? 'Esquema actualizado' : 'Agregada al esquema', text: saved.nombre, icon: 'esquema' });
  return saved;
}

/** Quitar una sustancia del esquema no la borra: sigue en Sustancias, con sus
    tomas, solo que sin esquema. Sin confirmación, con deshacer en el aviso. */
export async function quitarDelEsquema(id) {
  const s = sustancia(id);
  if (!s?.esquema) return false;
  const antes = s.esquema;
  const saved = await attempt(() => guardarSustancia({ ...s, esquema: null }), { errorTitle: 'No se pudo quitar del esquema' });
  if (!saved) return false;
  Toast.show({
    title: 'Quitada del esquema',
    text: `${s.nombre} sigue en Sustancias, con sus tomas.`,
    icon: 'esquema',
    action: {
      label: 'Deshacer',
      run: async () => {
        const ahora = sustancia(id);
        if (ahora && await attempt(() => guardarSustancia({ ...ahora, esquema: antes }), { errorTitle: 'No se pudo deshacer' })) Router.refresh();
      },
    },
  });
  return true;
}

/* ══ Toma ════════════════════════════════════════════════════════════════════ */

/**
 * dialogoDosis({ existente, sustanciaId })
 * Sin sustancias todavía, primero pide crear una. La opción «Nueva sustancia…»
 * del select cierra este diálogo, abre el otro y vuelve con lo tipeado intacto:
 * dos modales apilados no existen en Onyx, y está bien que no existan.
 */
export async function dialogoDosis({ existente = null, sustanciaId = null } = {}) {
  let lista = activas();
  if (!lista.length && !existente) {
    Toast.show({ title: 'Primero, una sustancia', text: 'Para registrar una toma hay que decir de qué es.', icon: 'pill' });
    const s = await dialogoSustancia();
    if (!s) return null;
    lista = activas();
    sustanciaId = s.id;
  }

  const estado = {
    sustanciaId: existente?.sustanciaId || sustanciaId || S.ajustes.ultimaSustancia || lista[0]?.id || null,
    cantidad: existente?.cantidad ?? null,     // null → la habitual de la sustancia
    componentes: existente?.componentes?.map((c) => c.cantidad) ?? null,   // idem, en una combinación
    via: existente?.via ?? undefined,           // undefined → la habitual de la sustancia
    at: existente?.at ?? Date.now(),
    notas: existente?.notas ?? '',
  };
  if (!sustancia(estado.sustanciaId)) estado.sustanciaId = lista[0]?.id || null;

  for (;;) {
    const res = await formularioDosis(estado, existente);
    if (res === 'nueva' || res === 'combinacion' || res === 'suelta') {
      const s = res === 'nueva' ? await dialogoSustancia() : res === 'suelta' ? await dialogoSuelta() : await dialogoCombinacion();
      if (s) { estado.sustanciaId = s.id; estado.cantidad = null; estado.componentes = null; estado.via = undefined; }
      continue;
    }
    return res;
  }
}

async function formularioDosis(estado, existente) {
  // La sustancia archivada de una toma vieja tiene que poder seguir eligiéndose
  // al editarla; las demás archivadas no aparecen.
  // Lo mismo con una suelta recién creada, que todavía no tiene tomas.
  const opciones = [...activas(), ...sueltasUsadas()];
  const actual = sustancia(estado.sustanciaId);
  if (actual && !opciones.includes(actual)) opciones.unshift(actual);
  const s0 = actual || opciones[0];
  const simples = opciones.filter((s) => !esCombinacion(s) && !esSuelta(s));
  const combos = opciones.filter(esCombinacion);
  const sueltas = opciones.filter(esSuelta);

  const body = document.createElement('div');
  body.className = 'ox-col';
  body.style.gap = '16px';
  body.innerHTML = `
    <div class="ox-field">
      <label class="ox-field__label">Sustancia</label>
      ${selectHTML({ id: 'f-sust', placeholder: 'Elegir sustancia' })}
    </div>
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field ox-grow">
        <label class="ox-field__label" id="f-cant-label">Cantidad</label>
        <div id="f-cant-zona"></div>
        <span class="ox-field__hint" id="f-esq-hint"></span>
      </div>
      <div class="ox-field" style="width:190px">
        <label class="ox-field__label">Vía</label>
        ${selectHTML({ id: 'f-via', placeholder: 'Sin especificar' })}
      </div>
    </div>
    ${campoMomento({ id: 'f-momento', label: 'Cuándo', ms: estado.at })}
    <div class="ox-field">
      <label class="ox-field__label" for="f-notas">Notas</label>
      <textarea class="ox-textarea" id="f-notas" rows="3" placeholder="Contexto, con qué lo tomaste, cómo venías…">${esc(estado.notas)}</textarea>
    </div>`;

  const p = Modal.show({
    title: existente ? 'Editar toma' : 'Registrar dosis',
    sub: existente ? '' : 'Después podés sumarle hitos: onset, pico, cuándo mermó.',
    body,
    width: 560,
    actions: [
      { label: 'Cancelar', value: null },
      { label: existente ? 'Guardar' : 'Registrar', value: true, variant: 'primary' },
    ],
  });
  const primario = primarioDe();

  const zona = body.querySelector('#f-cant-zona');
  const rotulo = body.querySelector('#f-cant-label');
  const hint = body.querySelector('#f-esq-hint');
  const notas = body.querySelector('#f-notas');
  let cantTocada = estado.cantidad != null;
  let viaTocada = estado.via !== undefined;
  let compTocadas = Array.isArray(estado.componentes);

  const momento = cablearMomento(body, 'f-momento', () => validar());

  const selV = bindSelect(body.querySelector('#f-via'),
    [{ value: null, label: 'Sin especificar' }, { sep: true }, ...VIAS.map((v) => ({ value: v.id, label: v.label }))],
    { valor: estado.via !== undefined ? estado.via : (s0?.via || null), onChange: () => { viaTocada = true; } });

  /* La zona de cantidad cambia de forma con la sustancia: un solo campo para
     una simple, uno por componente para una combinación. Al abrir se pinta de
     una; al cambiar de sustancia hace relevo en el lugar y el alto se desliza.
     Antes se rehacía con innerHTML: lo viejo se iba en un cuadro y el modal
     entero cambiaba de alto de golpe.
     Durante el relevo lo viejo sigue adentro de la zona, en el calco (sin
     ids, inerte): todo lo que se busca acá va con `:scope > :not(…)`, o se
     agarraría el campo que se está yendo. */
  const vivos = (sel) => [...zona.querySelectorAll(`:scope > :not(.ox-swap-out) ${sel}`)];
  const campos = () => vivos('input[type="number"]');
  let selCarga = null;
  /* Al editar, la toma conserva SU unidad: si la sustancia pasó de mg a g, una
     toma vieja de 200 mg no puede quedar como 200 g por corregirle la hora. */
  const unidadDe = (s) => (existente && existente.sustanciaId === s?.id && existente.unidad) || s?.unidad || '';
  const pintarCantidad = (s, { entrar = false } = {}) => {
    let html;
    let cargas = [];
    if (esCombinacion(s)) {
      frase(rotulo, 'Cantidades');
      const previas = compTocadas && estado.componentes?.length === s.componentes.length ? estado.componentes : null;
      html = `<div class="ap-comps">${s.componentes.map((c, i) => {
        const cs = sustancia(c.sustanciaId);
        const v = previas ? previas[i] : c.cantidad;
        return `<div class="ap-comp">
          <span class="ap-comp__nombre ox-truncate">${esc(cs?.nombre || 'Sustancia eliminada')}</span>
          ${stepperHTML({ id: `f-comp-${i}`, valor: v ?? '', step: pasoPara(c.cantidad), extra: 'style="width:150px"' })}
          <span class="ox-label ox-mono ap-comp__u">${esc(existente?.componentes?.find((x) => x.sustanciaId === c.sustanciaId)?.unidad || cs?.unidad || '')}</span>
        </div>`;
      }).join('')}</div>`;
    } else {
      frase(rotulo, 'Cantidad');
      const v = cantTocada ? estado.cantidad : s?.dosisHabitual;
      /* Con dos cargas en stock (150 y 300, por ejemplo) se puede decir de
         cuál sale la toma. Con una sola, o ninguna, no hay nada que elegir. */
      cargas = stocksActuales().filter((x) => x.sustanciaId === s?.id && x.unidad === unidadDe(s));
      html = `<div class="ox-row" style="gap:10px">
        ${stepperHTML({ id: 'f-cant', valor: v ?? '', step: pasoPara(s?.dosisHabitual), extra: 'style="flex:1 1 auto"' })}
        <span class="ox-label ox-mono" id="f-unidad" style="min-width:40px">${esc(unidadDe(s))}</span>
      </div>
      ${cargas.length > 1 ? `<div class="ox-row ap-carga">
        <span class="ox-meta">Sale del stock de</span>
        <div class="ox-grow" style="min-width:0">${selectHTML({ id: 'f-carga' })}</div>
      </div>` : ''}`;
    }
    if (entrar) deslizarAlto(zona, () => swap(zona, html, { relevo: true }));
    else zona.innerHTML = html;
    selCarga = cargas.length > 1 ? bindSelect(zona.querySelector('#f-carga'), [
      { value: 'auto', label: 'Automático, según la cantidad' },
      { sep: true },
      ...cargas.map((x) => ({ value: x.carga, label: `${fmtDosis(x.carga, x.unidad)} por unidad · quedan ${fmtQty(Math.max(0, x.restantes))}`, icon: 'stock' })),
    ], { valor: existente?.sustanciaId === s.id && cargas.some((x) => x.carga === Number(existente?.carga)) ? Number(existente.carga) : 'auto' }) : null;
    rotulo.setAttribute('for', campos()[0]?.id || '');
    vivos('.ox-stepper').forEach((st) => bindStepper(st, () => { tocar(s); validar(); }));
    campos().forEach((c) => c.addEventListener('input', () => { tocar(s); validar(); }));
    frase(hint, esc(pistaEsquema(s, !!existente)));
  };
  const tocar = (s) => {
    if (esCombinacion(s)) { compTocadas = true; estado.componentes = campos().map((c) => numero(c.value)); }
    else { cantTocada = true; estado.cantidad = numero(campos()[0]?.value); }
  };

  const recordar = () => {
    estado.sustanciaId = String(selS.valor).startsWith('__') ? estado.sustanciaId : selS.valor;
    estado.via = viaTocada ? (selV.valor || null) : undefined;
    estado.at = momento.leer() ?? estado.at;
    estado.notas = notas.value;
  };

  const opcion = (s) => ({ value: s.id, label: s.nombre, icon: esCombinacion(s) ? 'combinacion' : esSuelta(s) ? 'gota' : 'pill' });
  const selS = bindSelect(body.querySelector('#f-sust'), [
    ...simples.map(opcion),
    ...(combos.length ? [{ sep: true }, ...combos.map(opcion)] : []),
    ...(sueltas.length ? [{ sep: true }, ...sueltas.map(opcion)] : []),
    { sep: true },
    { value: '__nueva', label: 'Nueva sustancia…', icon: 'plus', siempre: true },
    { value: '__combinacion', label: 'Nueva combinación…', icon: 'combinacion', siempre: true },
    { value: '__suelta', label: 'Algo suelto…', icon: 'gota', siempre: true },
  ], {
    valor: s0?.id || null,
    onChange: (v) => {
      if (String(v).startsWith('__')) { recordar(); Modal.close(v.slice(2) === 'combinacion' ? 'combinacion' : v.slice(2)); return; }
      const s = sustancia(v);
      if (!s) return;
      // Otra combinación trae sus propias cantidades: las tipeadas eran de la anterior.
      compTocadas = false;
      estado.componentes = null;
      pintarCantidad(s, { entrar: true });
      if (!viaTocada) selV.set(s.via || null);
      validar();
    },
  });

  const validar = () => {
    const vals = campos().map((c) => numero(c.value));
    const ok = !!sustancia(selS.valor) && vals.length > 0 && vals.every((c) => c != null && c > 0) && momento.leer() != null;
    if (primario) primario.disabled = !ok;
  };
  pintarCantidad(s0);
  validar();
  enterEnvia(body);
  setTimeout(() => { const c = campos()[0]; c?.focus(); c?.select(); }, 80);

  const ok = await p;
  if (ok === 'nueva' || ok === 'combinacion' || ok === 'suelta') return ok;
  if (!ok) return null;
  recordar();

  const s = sustancia(estado.sustanciaId);
  const vals = campos().map((c) => numero(c.value));
  const item = {
    ...(existente || {}),
    sustanciaId: s.id,
    via: selV.valor || null,
    at: momento.leer(),
    notas: notas.value.trim(),
  };
  if (esCombinacion(s)) {
    /* La unidad de cada componente viaja copiada, como en una toma simple. Al
       editar, la que ya tenía la toma se respeta: cambiarle la unidad a una
       sustancia no reescribe el historial. */
    const previa = new Map((existente?.componentes || []).map((c) => [c.sustanciaId, c.unidad]));
    item.cantidad = null;
    item.unidad = null;
    item.componentes = s.componentes.map((c, i) => ({
      sustanciaId: c.sustanciaId,
      cantidad: vals[i],
      unidad: previa.get(c.sustanciaId) || sustancia(c.sustanciaId)?.unidad || UNIDADES[0],
    }));
  } else {
    item.cantidad = vals[0];
    item.unidad = unidadDe(s);
    delete item.componentes;
  }
  // La carga elegida a mano se guarda; «automático» no deja rastro.
  if (!esCombinacion(s) && selCarga && selCarga.valor !== 'auto') item.carga = Number(selCarga.valor);
  /* Sin selector a la vista (queda una sola carga, o ninguna) nadie eligió nada:
     corregir la hora de una toma no puede cambiarle de dónde salió. */
  else if (selCarga || existente?.sustanciaId !== s.id) delete item.carga;
  const saved = await attempt(() => guardarDosis(item), { errorTitle: 'No se pudo guardar la toma' });
  if (!saved) return null;
  /* Una suelta no queda como «la última»: el registro abriría la próxima vez
     con el ibuprofeno de una tarde en vez de la medicación de todos los días.
     Lo que sí aprende es la cantidad y la vía, para proponerlas al repetirla. */
  if (esSuelta(s)) {
    // Una toma en la unidad de antes no enseña la cantidad de ahora.
    if (item.unidad === s.unidad && (s.dosisHabitual !== item.cantidad || (s.via || null) !== item.via)) {
      attempt(() => guardarSustancia({ ...s, dosisHabitual: item.cantidad, via: item.via }), { errorTitle: 'No se pudo recordar la cantidad' });
    }
  } else {
    attempt(() => guardarAjustes({ ultimaSustancia: s.id }), { errorTitle: 'No se pudo recordar la sustancia' });
  }
  Toast.show({
    title: existente ? 'Toma actualizada' : 'Toma registrada',
    text: `${etiquetaDosis(saved)} · ${fmtHM(saved.at)}`,
    icon: 'check',
  });
  return saved;
}

/**
 * La línea de ayuda bajo la cantidad: qué dice el esquema y cómo va hoy. En
 * una combinación, a qué esquemas les cuenta la toma. Solo informa.
 */
function pistaEsquema(s, editando) {
  if (!s) return '';
  if (esCombinacion(s)) {
    const con = s.componentes.map((c) => sustancia(c.sustanciaId)).filter((x) => x && normalizarEsquema(x.esquema));
    return con.length ? `Cuenta para el esquema de ${con.map((x) => x.nombre).join(' y ')}.` : '';
  }
  if (esSuelta(s)) return 'Suelta: queda en el registro, fuera de Sustancias, Stock y Gráficos.';
  const dia = esquemaDelDia(s, S.dosis);
  if (!dia) return '';
  const partes = [textoEsquema(s)];
  if (!editando) {
    partes.push(dia.modo === 'fijo'
      ? `hoy ${dia.hechas} de ${dia.tomasDia}`
      : dia.hechas ? `hoy ${fmtDosis(dia.total, s.unidad)} en ${plural(dia.hechas, 'toma')}` : 'hoy ninguna');
  }
  return partes.join(' · ');
}

/* ══ Suelta ══════════════════════════════════════════════════════════════════ */

/** «Ibuprofeno» y «ibuprofeno » son lo mismo; «Paracetamol» e «paracetamól», también. */
const claveNombre = (n) => String(n || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');

/**
 * Lo mínimo para anotar algo que se toma de vez en cuando: nombre y unidad.
 * Si el nombre ya existe —como suelta o como sustancia de verdad— devuelve esa
 * en vez de crear otra: el mismo ibuprofeno de siempre, no uno nuevo por toma.
 */
export async function dialogoSuelta() {
  const body = document.createElement('div');
  body.className = 'ox-col';
  body.style.gap = '16px';
  const unidad0 = S.ajustes.unidadDefault || UNIDADES[0];
  body.innerHTML = `
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field ox-grow">
        <label class="ox-field__label" for="f-suelta">Qué tomaste</label>
        <input class="ox-input" id="f-suelta" placeholder="Ibuprofeno" spellcheck="false" autocomplete="off" maxlength="80">
        <span class="ox-field__hint" id="f-suelta-ya"></span>
      </div>
      <div class="ox-field" style="width:150px">
        <label class="ox-field__label">Unidad</label>
        ${selectHTML({ id: 'f-suelta-u', placeholder: 'mg' })}
      </div>
    </div>`;

  const p = Modal.show({
    title: 'Algo suelto',
    sub: 'Para lo que tomás de vez en cuando, como un AINE. Queda en el registro, pero no se da de alta como medicamento: no aparece en Sustancias, el Esquema, el Stock ni los Gráficos.',
    body,
    width: 520,
    actions: [
      { label: 'Cancelar', value: null },
      { label: 'Seguir', value: true, variant: 'primary' },
    ],
  });
  const primario = primarioDe();
  const nombre = body.querySelector('#f-suelta');
  const ya = body.querySelector('#f-suelta-ya');
  const selU = bindSelect(body.querySelector('#f-suelta-u'), UNIDADES.map((u) => ({ value: u, label: u })), { valor: unidad0 });
  const existente = () => {
    const k = claveNombre(nombre.value);
    if (!k) return null;
    const iguales = S.sustancias.filter((s) => !esCombinacion(s) && claveNombre(s.nombre) === k);
    // Una sustancia de verdad le gana a una suelta del mismo nombre.
    return iguales.find((s) => !s.suelta && !s.archivada) || iguales.find((s) => s.suelta) || null;
  };
  const validar = () => {
    if (primario) primario.disabled = !nombre.value.trim();
    const e = existente();
    frase(ya, e && !e.suelta ? 'Ya está en tus sustancias: la toma va a esa.' : e ? 'Ya la anotaste antes: se suma a esa.' : '');
    if (e?.unidad && selU.valor !== e.unidad) selU.set(e.unidad);
  };
  nombre.addEventListener('input', validar);
  validar();
  enterEnvia(body);
  setTimeout(() => nombre.focus(), 80);

  const ok = await p;
  if (!ok) return null;
  const e = existente();
  if (e) return e;
  return attempt(() => guardarSustancia({
    nombre: nombre.value.trim().replace(/\s+/g, ' '),
    unidad: selU.valor || UNIDADES[0],
    dosisHabitual: null,
    via: null,
    vidaMedia: null,
    esquema: null,
    notas: '',
    suelta: true,
  }), { errorTitle: 'No se pudo anotar' });
}

/* ══ Combinación ═════════════════════════════════════════════════════════════ */

/**
 * Crea o edita una combinación: de 2 a 3 sustancias con la cantidad de cada
 * una. El nombre se arma solo con los componentes hasta que se lo toca.
 */
export async function dialogoCombinacion(existente = null) {
  const usadas = new Set((existente?.componentes || []).map((c) => c.sustanciaId));
  const simples = S.sustancias.filter((s) => !esCombinacion(s) && !s.suelta && (!s.archivada || usadas.has(s.id)));
  if (simples.length < 2) {
    Toast.show({ title: 'Hacen falta dos sustancias', text: 'Una combinación junta dos o tres sustancias que ya existan.', icon: 'pill' });
    return null;
  }
  const filas = (existente?.componentes || []).map((c) => ({ ...c }));
  while (filas.length < MAX_COMPONENTES) filas.push({ sustanciaId: null, cantidad: null });

  const nombreAuto = () => filas.map((f) => sustancia(f.sustanciaId)?.nombre).filter(Boolean).join(' + ');
  let nombreTocado = !!existente && existente.nombre !== nombreAuto();

  const body = document.createElement('div');
  body.className = 'ox-col';
  body.style.gap = '16px';
  body.innerHTML = `
    <div class="ox-field">
      <label class="ox-field__label">Componentes</label>
      <div class="ap-comps">${filas.map((f, i) => `
        <div class="ap-comp">
          <span class="ap-comp__n ox-mono">${i + 1}</span>
          <div class="ox-grow" style="min-width:0">${selectHTML({ id: `f-cs-${i}`, placeholder: i < 2 ? 'Elegir sustancia' : 'Opcional' })}</div>
          ${stepperHTML({ id: `f-cc-${i}`, valor: f.cantidad ?? '', step: pasoPara(f.cantidad), extra: 'style="width:140px"' })}
          <span class="ox-label ox-mono ap-comp__u" id="f-cu-${i}"></span>
        </div>`).join('')}
      </div>
      <span class="ox-field__hint">Hasta ${MAX_COMPONENTES}. Las cantidades son las habituales: al registrar se ajustan.</span>
    </div>
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field ox-grow">
        <label class="ox-field__label" for="f-nombre">Nombre</label>
        <input class="ox-input" id="f-nombre" spellcheck="false" autocomplete="off" value="${esc(existente?.nombre || '')}">
        <span class="ox-field__hint">Se arma con los componentes si no lo cambiás.</span>
      </div>
      <div class="ox-field" style="width:190px">
        <label class="ox-field__label">Vía habitual</label>
        ${selectHTML({ id: 'f-via', placeholder: 'Sin especificar' })}
      </div>
    </div>
    <div class="ox-field">
      <label class="ox-field__label" for="f-notas">Notas</label>
      <textarea class="ox-textarea" id="f-notas" rows="3" placeholder="Por qué se combinan, en qué orden, qué vigilar…">${esc(existente?.notas || '')}</textarea>
    </div>`;

  const p = Modal.show({
    title: existente ? 'Editar combinación' : 'Nueva combinación',
    sub: existente ? '' : 'Dos o tres sustancias que se toman juntas. Tiene su propio perfil, aparte del de cada una.',
    body,
    width: 580,
    actions: [
      { label: 'Cancelar', value: null },
      { label: existente ? 'Guardar' : 'Crear', value: true, variant: 'primary' },
    ],
  });
  const primario = primarioDe();
  const nombre = body.querySelector('#f-nombre');
  const cant = (i) => body.querySelector(`#f-cc-${i}`);

  const pintarFila = (i) => {
    const s = sustancia(filas[i].sustanciaId);
    body.querySelector(`#f-cu-${i}`).textContent = s?.unidad || '';
    cant(i).disabled = !s;
    cant(i).closest('.ap-comp').classList.toggle('is-vacia', !s);
  };
  const actualizarNombre = () => {
    if (!nombreTocado) nombre.value = nombreAuto();
    nombre.placeholder = nombreAuto() || 'Zolpidem + Midazolam';
  };

  filas.forEach((f, i) => {
    const opciones = [
      ...(i >= 2 ? [{ value: null, label: 'Ninguna' }, { sep: true }] : []),
      ...simples.map((s) => ({ value: s.id, label: s.archivada ? `${s.nombre} (archivada)` : s.nombre, icon: 'pill' })),
    ];
    bindSelect(body.querySelector(`#f-cs-${i}`), opciones, {
      valor: f.sustanciaId,
      onChange: (v) => {
        f.sustanciaId = v;
        const s = sustancia(v);
        // Elegir otra sustancia propone su dosis habitual; «Ninguna» vacía la fila.
        cant(i).value = s ? (s.dosisHabitual ?? '') : '';
        cant(i).step = pasoPara(s?.dosisHabitual);
        pintarFila(i);
        actualizarNombre();
        validar();
      },
    });
    bindStepper(cant(i).closest('.ox-stepper'), () => validar());
    cant(i).addEventListener('input', () => validar());
    pintarFila(i);
  });
  nombre.addEventListener('input', () => { nombreTocado = nombre.value.trim() !== ''; validar(); });
  const selV = bindSelect(body.querySelector('#f-via'),
    [{ value: null, label: 'Sin especificar' }, { sep: true }, ...VIAS.map((v) => ({ value: v.id, label: v.label }))],
    { valor: existente?.via || null });

  const elegidas = () => filas.map((f, i) => ({ ...f, cantidad: numero(cant(i).value) })).filter((f) => sustancia(f.sustanciaId));
  const validar = () => {
    const e = elegidas();
    const distintas = new Set(e.map((f) => f.sustanciaId)).size === e.length;
    const ok = e.length >= 2 && distintas && e.every((f) => f.cantidad > 0) && (nombre.value.trim() || nombreAuto());
    if (primario) primario.disabled = !ok;
  };
  actualizarNombre();
  validar();
  enterEnvia(body);

  const ok = await p;
  if (!ok) return null;

  const item = {
    ...(existente || {}),
    nombre: nombre.value.trim() || nombreAuto(),
    componentes: elegidas().map((f) => ({ sustanciaId: f.sustanciaId, cantidad: f.cantidad })),
    unidad: null,
    dosisHabitual: null,
    via: selV.valor || null,
    esquema: null,
    notas: body.querySelector('#f-notas').value.trim(),
  };
  const saved = await attempt(() => guardarSustancia(item), { errorTitle: 'No se pudo guardar la combinación' });
  if (saved) {
    Toast.show({ title: existente ? 'Combinación actualizada' : 'Combinación creada', text: saved.nombre, icon: 'combinacion' });
  }
  return saved;
}

/* ══ Hito ════════════════════════════════════════════════════════════════════ */

const INTENSIDAD_DEFAULT = { onset: 3, pico: 7, plateau: 6, baja: 3, fin: 0, nota: 5 };

/** La fase que sigue naturalmente a la última anotada. */
function faseSiguiente(hitos) {
  const ultimo = ordenarHitos(hitos).filter((h) => h.fase !== 'nota').pop();
  return { onset: 'pico', pico: 'baja', plateau: 'baja', baja: 'fin', fin: 'nota' }[ultimo?.fase] || (ultimo ? 'nota' : 'onset');
}

export async function dialogoHito(d, existente = null) {
  const estado = {
    fase: existente?.fase || faseSiguiente(d.hitos || []),
    at: existente?.at ?? Date.now(),
    intensidad: existente ? (existente.intensidad ?? null) : null,
    notas: existente?.notas || '',
  };
  if (!existente) estado.intensidad = faseInfo(estado.fase).conIntensidad ? INTENSIDAD_DEFAULT[estado.fase] : null;
  let intTocada = !!existente;

  const body = document.createElement('div');
  body.className = 'ox-col';
  body.style.gap = '16px';
  // El mismo gap, para que lo que se pliega acá adentro se lo coma (#f-offset).
  body.style.setProperty('--ox-plegable-gap', '16px');
  const v0 = estado.intensidad ?? INTENSIDAD_DEFAULT[estado.fase] ?? 5;
  /* Cuánto pasó desde la toma. Nace ya escrito (así no se anima al abrir) y
     se pliega cuando la hora no se entiende. */
  const textoOffset = (at) => (at == null ? ''
    : at < d.at ? 'Antes de la toma: revisá la hora.' : `${fmtOffset(at - d.at)} desde la toma`);
  const offset0 = textoOffset(estado.at);
  body.innerHTML = `
    <div class="ox-field">
      <label class="ox-field__label">Fase</label>
      <div class="ap-fases" id="f-fases">${FASES.map((f) => `
        <button type="button" class="ap-fase${f.id === estado.fase ? ' is-active' : ''}" data-fase="${f.id}" data-tip="${esc(f.desc)}">
          ${Icons.svg(f.icono)} ${esc(f.label)}</button>`).join('')}
      </div>
    </div>
    ${campoMomento({ id: 'f-momento', label: 'Cuándo', ms: estado.at })}
    <div class="ox-meta ox-mono ap-offset ox-plegable${estado.at < d.at ? ' ox-danger' : ''}" id="f-offset"${offset0 ? '' : ' hidden'}>${esc(offset0)}</div>
    <div class="ox-field">
      <div class="ox-row" style="justify-content:space-between">
        <label class="ox-field__label" for="f-int">Intensidad</label>
        <label class="ox-row" style="gap:8px">
          <span class="ox-meta">Registrar</span>
          <button type="button" class="ox-switch${estado.intensidad != null ? ' is-on' : ''}" id="f-int-on" aria-label="Registrar intensidad"></button>
        </label>
      </div>
      <div class="ap-intensidad">
        <input type="range" class="ox-slider" id="f-int" min="0" max="10" step="0.5" value="${v0}" style="--ox-pct:${v0 * 10}%">
        <span class="ap-intensidad__valor" id="f-int-val">${esc(fmtQty(v0))}</span>
      </div>
      <span class="ox-field__hint">0 = nada · 10 = lo más fuerte que sentiste con esto</span>
    </div>
    <div class="ox-field">
      <label class="ox-field__label" for="f-notas">Observación</label>
      <textarea class="ox-textarea" id="f-notas" rows="3" placeholder="Qué sentís, qué cambió, qué te llamó la atención…">${esc(estado.notas)}</textarea>
    </div>`;

  const p = Modal.show({
    title: existente ? 'Editar hito' : 'Agregar hito',
    sub: `${etiquetaDosis(d)} · ${fmtDiaSemana(d.at)} ${fmtHM(d.at)}`,
    body,
    width: 540,
    actions: [
      { label: 'Cancelar', value: null },
      { label: existente ? 'Guardar' : 'Agregar', value: true, variant: 'primary' },
    ],
  });
  const primario = primarioDe();

  const fases = body.querySelector('#f-fases');
  const slider = body.querySelector('#f-int');
  const valor = body.querySelector('#f-int-val');
  const sw = body.querySelector('#f-int-on');
  const offset = body.querySelector('#f-offset');

  const pintarInt = () => {
    const on = sw.classList.contains('is-on');
    slider.disabled = !on;
    slider.style.opacity = on ? '' : '.35';
    slider.style.setProperty('--ox-pct', `${Number(slider.value) * 10}%`);
    valor.textContent = on ? fmtQty(slider.value) : '—';
    valor.classList.toggle('is-off', !on);
  };
  slider.addEventListener('input', () => { intTocada = true; pintarInt(); });
  sw.addEventListener('click', () => { intTocada = true; sw.classList.toggle('is-on'); pintarInt(); });

  fases.addEventListener('click', (e) => {
    const b = e.target.closest('.ap-fase');
    if (!b) return;
    fases.querySelectorAll('.ap-fase').forEach((x) => x.classList.toggle('is-active', x === b));
    estado.fase = b.dataset.fase;
    // Si la intensidad no se tocó, sigue a la fase: fin y nota la apagan,
    // las demás la prenden con un valor razonable para arrancar.
    if (!intTocada) {
      const f = faseInfo(estado.fase);
      sw.classList.toggle('is-on', f.conIntensidad);
      slider.value = INTENSIDAD_DEFAULT[estado.fase] ?? 5;
      pintarInt();
    }
  });

  const momento = cablearMomento(body, 'f-momento', () => validar());
  const validar = () => {
    const at = momento.leer();
    const antes = at != null && at < d.at;
    /* Si cambian solo los números destella; si pasa a «Antes de la toma»
       hace relevo; si la hora no se entiende se pliega (y se va con su texto). */
    const texto = textoOffset(at);
    if (texto) frase(offset, esc(texto));
    offset.hidden = !texto;
    offset.classList.toggle('ox-danger', antes);
    if (primario) primario.disabled = at == null || antes;
  };
  pintarInt();
  validar();
  enterEnvia(body);
  setTimeout(() => body.querySelector('#f-notas')?.focus(), 80);

  const ok = await p;
  if (!ok) return null;

  const hito = {
    id: existente?.id || `h-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    fase: estado.fase,
    at: momento.leer(),
    intensidad: sw.classList.contains('is-on') ? Number(slider.value) : null,
    notas: body.querySelector('#f-notas').value.trim(),
  };
  /* La toma como está AHORA, no como estaba al abrir: las notas se guardan solas
     al salir del campo, y con la copia vieja el hito las pisaba. */
  const actual = tomarDosis(d.id) || d;
  const hitos = ordenarHitos([...(actual.hitos || []).filter((h) => h.id !== hito.id), hito]);
  const saved = await attempt(() => guardarDosis({ ...actual, hitos }), { errorTitle: 'No se pudo guardar el hito' });
  if (saved) {
    Toast.show({
      title: existente ? 'Hito actualizado' : `${faseInfo(hito.fase).label} anotado`,
      text: `${fmtOffset(hito.at - d.at)} desde la toma${hito.intensidad != null ? ` · intensidad ${fmtQty(hito.intensidad)}` : ''}`,
      icon: faseInfo(hito.fase).icono,
    });
  }
  return saved;
}

export async function borrarHito(d, hitoId) {
  const h = (d.hitos || []).find((x) => x.id === hitoId);
  if (!h) return null;
  const ok = await Modal.confirm({
    title: `¿Eliminar el hito «${faseInfo(h.fase).label}»?`,
    sub: `${fmtHM(h.at)} · ${fmtOffset(h.at - d.at)} desde la toma. Esto no se puede deshacer.`,
    confirmLabel: 'Eliminar',
    danger: true,
  });
  if (!ok) return null;
  const actual = tomarDosis(d.id) || d;   // con las notas que se hayan guardado mientras tanto
  const saved = await attempt(() => guardarDosis({ ...actual, hitos: (actual.hitos || []).filter((x) => x.id !== hitoId) }));
  if (saved) Toast.show({ title: 'Hito eliminado', icon: 'trash' });
  return saved;
}

/* ══ Ingreso de stock ════════════════════════════════════════════════════════ */

/**
 * Un ingreso: cuántos envases de qué presentación entraron, y cuándo. Al
 * elegir la droga propone lo del último ingreso de esa droga —marca,
 * presentación, carga, unidades por envase—, que es lo que se repite.
 *
 * Con `reserva` es el mismo formulario para guardar algo aparte, más «para
 * quién». Ahí entran también las sustancias archivadas: lo de otro (los
 * remedios de papá) se archiva para que no ande por Hoy, y se reserva igual.
 */
export async function dialogoIngreso({ existente = null, sustanciaId = null, reserva = false } = {}) {
  const usadas = new Set(existente ? [existente.sustanciaId] : []);
  const opciones = S.sustancias.filter((s) => !esCombinacion(s) && !s.suelta && (reserva || !s.archivada || usadas.has(s.id)));
  if (!opciones.length) {
    Toast.show({ title: 'Primero, una sustancia', text: `${reserva ? 'Una reserva' : 'Un ingreso'} dice de qué droga es: creala en Sustancias.`, icon: 'pill' });
    return null;
  }
  const ultimoDe = (id) => (reserva ? S.reservas.find((r) => r.sustanciaId === id) : null)
    || S.ingresos.find((i) => i.sustanciaId === id) || null;
  // Lo que ya salió de una reserva que se edita: por debajo de eso no puede quedar.
  const salidas = reserva && existente ? estadoReserva(existente).salidas : [];
  const salido = salidas.reduce((n, x) => n + Number(x.unidades), 0);
  const id0 = existente?.sustanciaId || (sustancia(sustanciaId) && !esCombinacion(sustancia(sustanciaId)) ? sustanciaId : null) || opciones[0].id;
  const base = existente || ultimoDe(id0) || {};
  const s0 = sustancia(id0);

  const body = document.createElement('div');
  body.className = 'ox-col';
  body.style.gap = '16px';
  body.innerHTML = `
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field ox-grow">
        <label class="ox-field__label">Droga</label>
        ${selectHTML({ id: 'f-sust', placeholder: 'Elegir sustancia' })}
      </div>
      <div class="ox-field ox-grow">
        <label class="ox-field__label" for="f-marca">Marca</label>
        <input class="ox-input" id="f-marca" placeholder="Nuvigil" spellcheck="false" autocomplete="off" value="${esc(base.marca || '')}">
      </div>
    </div>
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field ox-grow">
        <label class="ox-field__label">Presentación</label>
        ${selectHTML({ id: 'f-pres', placeholder: 'Comprimidos' })}
      </div>
      <div class="ox-field ox-grow">
        <label class="ox-field__label" for="f-carga">Dosis por unidad</label>
        <div class="ox-row" style="gap:10px">
          ${stepperHTML({ id: 'f-carga', valor: base.carga ?? s0?.dosisHabitual ?? '', step: pasoPara(base.carga ?? s0?.dosisHabitual), extra: 'style="flex:1 1 auto"' })}
          <span class="ox-label ox-mono" id="f-unidad" style="min-width:40px">${esc(s0?.unidad || '')}</span>
        </div>
      </div>
    </div>
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field ox-grow">
        <label class="ox-field__label" for="f-upe">Unidades por envase</label>
        ${stepperHTML({ id: 'f-upe', valor: base.unidadesPorEnvase ?? 30, min: 1, step: 1, placeholder: '30' })}
      </div>
      <div class="ox-field ox-grow">
        <label class="ox-field__label" for="f-env">Envases</label>
        ${stepperHTML({ id: 'f-env', valor: existente?.envases ?? 1, min: 1, step: 1, placeholder: '1' })}
      </div>
    </div>
    <div class="ap-aviso ap-aviso--total" id="f-total"></div>
    ${campoMomento({ id: 'f-momento', label: reserva ? 'Cuándo se guardó' : 'Cuándo entró', ms: existente?.at ?? Date.now() })}
    <span class="ox-field__hint" style="margin-top:-10px">${reserva
      ? 'Queda aparte: ninguna toma la descuenta, ni antes ni después de esta fecha.'
      : 'Las tomas descuentan desde este momento; las anteriores no.'}</span>
    ${reserva ? `<div class="ox-field">
      <label class="ox-field__label" for="f-para">Para quién</label>
      <input class="ox-input" id="f-para" placeholder="Papá — o vacío, si es para más adelante" spellcheck="false" autocomplete="off" value="${esc(existente?.para || '')}">
    </div>` : ''}
    <div class="ox-field">
      <label class="ox-field__label" for="f-notas">Notas</label>
      <textarea class="ox-textarea" id="f-notas" rows="2" placeholder="Farmacia, receta, lote, vencimiento…">${esc(existente?.notas || '')}</textarea>
    </div>`;

  const p = Modal.show({
    title: reserva ? (existente ? 'Editar reserva' : 'Nueva reserva') : (existente ? 'Editar ingreso' : 'Registrar ingreso'),
    sub: existente ? '' : reserva
      ? 'Lo que se guarda aparte y no se toca. No es stock: sale solo cuando lo pases al stock o lo entregues.'
      : 'Lo que entra al stock. La misma droga con la misma dosis por unidad se suma, sea de la marca que sea.',
    body,
    width: 580,
    actions: [
      { label: 'Cancelar', value: null },
      { label: existente ? 'Guardar' : reserva ? 'Reservar' : 'Registrar', value: true, variant: 'primary' },
    ],
  });
  const primario = primarioDe();
  const marca = body.querySelector('#f-marca');
  const carga = body.querySelector('#f-carga');
  const upe = body.querySelector('#f-upe');
  const env = body.querySelector('#f-env');
  const total = body.querySelector('#f-total');
  const unidadEl = body.querySelector('#f-unidad');

  const selP = bindSelect(body.querySelector('#f-pres'), PRESENTACIONES.map((x) => ({ value: x, label: x })), { valor: base.presentacion || PRESENTACIONES[0] });
  const selS = bindSelect(body.querySelector('#f-sust'),
    opciones.map((s) => ({ value: s.id, label: s.archivada ? `${s.nombre} (archivada)` : s.nombre, icon: 'pill' })), {
      valor: id0,
      onChange: (v) => {
        const s = sustancia(v);
        const u = ultimoDe(v);
        unidadEl.textContent = s?.unidad || '';
        // Otra droga: lo propuesto es lo de su último ingreso, o su dosis habitual.
        carga.value = u?.carga ?? s?.dosisHabitual ?? '';
        carga.step = pasoPara(carga.value);
        if (u) { marca.value = u.marca || ''; upe.value = u.unidadesPorEnvase ?? upe.value; selP.set(u.presentacion || PRESENTACIONES[0]); }
        validar();
      },
    });
  const momento = cablearMomento(body, 'f-momento', () => validar());
  body.querySelectorAll('.ox-stepper').forEach((st) => bindStepper(st, () => validar()));
  [carga, upe, env].forEach((c) => c.addEventListener('input', () => validar()));

  const validar = () => {
    const s = sustancia(selS.valor);
    const c = numero(carga.value); const u = numero(upe.value); const e = numero(env.value);
    const at = momento.leer();
    const completo = !!s && c > 0 && u > 0 && e > 0 && at != null;
    const corta = completo && u * e < salido - 1e-9;
    const tarde = completo && salidas.length > 0 && at > salidas[0].at;
    const ok = completo && !corta && !tarde;
    ponerTotal(total, Icons.svg(reserva ? 'lock' : 'stock'), corta
      ? `Ya salieron <b>${esc(fmtQty(salido))}</b> de esta reserva: no puede quedar en menos.`
      : tarde
        ? `La primera salida fue el ${esc(fmtDiaSemana(salidas[0].at))}: la reserva no puede ser posterior.`
        : ok
          ? `${reserva ? 'Se reservan' : 'Entran'} <b>${esc(fmtQty(u * e))} ${esc(selP.valor.toLowerCase())}</b> de ${esc(fmtDosis(c, s.unidad))} de ${esc(s.nombre)}.`
          : 'Completá la dosis por unidad, las unidades y los envases.');
    if (primario) primario.disabled = !ok;
  };
  validar();
  enterEnvia(body);
  setTimeout(() => { marca.focus(); marca.select(); }, 80);

  const ok = await p;
  if (!ok) return null;
  const s = sustancia(selS.valor);
  const item = {
    ...(existente || {}),
    sustanciaId: s.id,
    marca: marca.value.trim(),
    presentacion: selP.valor,
    carga: numero(carga.value),
    unidad: existente?.sustanciaId === s.id ? (existente.unidad || s.unidad) : s.unidad,
    unidadesPorEnvase: numero(upe.value),
    envases: numero(env.value),
    at: momento.leer(),
    notas: body.querySelector('#f-notas').value.trim(),
  };
  if (reserva) {
    item.para = body.querySelector('#f-para').value.trim();
    const saved = await attempt(() => guardarReserva(item), { errorTitle: 'No se pudo guardar la reserva' });
    if (saved) {
      Toast.show({
        title: existente ? 'Reserva actualizada' : 'Reserva guardada',
        text: `${s.nombre} ${fmtDosis(saved.carga, saved.unidad)} · ${fmtQty(saved.unidadesPorEnvase * saved.envases)} unidades${saved.para ? ` · para ${saved.para}` : ''}`,
        icon: 'lock',
      });
    }
    return saved;
  }
  const saved = await attempt(async () => {
    const i = await guardarIngreso(item);
    await sincronizarSalida(i);
    return i;
  }, { errorTitle: 'No se pudo guardar el ingreso' });
  if (saved) {
    Toast.show({
      title: existente ? 'Ingreso actualizado' : 'Ingreso registrado',
      text: `${s.nombre} ${fmtDosis(saved.carga, saved.unidad)} · ${fmtQty(saved.unidadesPorEnvase * saved.envases)} unidades`,
      icon: 'stock',
    });
  }
  return saved;
}

export async function confirmarBorrarIngreso(id) {
  const i = tomarIngreso(id);
  if (!i) return false;
  const r = i.reservaId ? tomarReserva(i.reservaId) : null;
  const ok = await Modal.confirm({
    title: '¿Eliminar este ingreso?',
    sub: `${nombreSustancia(i.sustanciaId)} ${fmtDosis(i.carga, i.unidad)} · ${fmtQty(i.unidadesPorEnvase * i.envases)} unidades del ${fmtDiaSemana(i.at)}. El stock se recalcula sin él.`
      + (r ? ' Vino de una reserva: esas unidades vuelven a ella.' : ''),
    confirmLabel: 'Eliminar',
    danger: true,
  });
  if (!ok) return false;
  const hecho = await attempt(async () => {
    await borrarIngreso(id);
    if (r) await guardarReserva({ ...r, salidas: (r.salidas || []).filter((x) => x.ingresoId !== id) });
    return true;
  }, { errorTitle: 'No se pudo eliminar el ingreso' });
  if (hecho) Toast.show({ title: r ? 'Ingreso eliminado, de vuelta en la reserva' : 'Ingreso eliminado', icon: 'trash' });
  return !!hecho;
}

/**
 * Un ingreso que salió de una reserva y se editó: la salida de la reserva
 * tiene que decir lo mismo que él —cuántas unidades y cuándo—, o la cuenta de
 * la reserva y la del stock dejarían de cerrar.
 */
async function sincronizarSalida(i) {
  const r = i.reservaId ? tomarReserva(i.reservaId) : null;
  const x = r?.salidas?.find((y) => y.ingresoId === i.id);
  if (!x) return;
  const unidades = i.unidadesPorEnvase * i.envases;
  if (x.unidades === unidades && x.at === i.at) return;
  await guardarReserva({ ...r, salidas: r.salidas.map((y) => (y === x ? { ...y, unidades, at: i.at } : y)) });
}

export function menuIngreso(id, { despues } = {}) {
  const luego = (fn) => async () => { await fn(); despues?.(); };
  return [
    { label: 'Editar…', icon: 'edit', onSelect: luego(async () => { const i = tomarIngreso(id); if (i) await dialogoIngreso({ existente: i }); }) },
    { label: 'Repetir ahora…', icon: 'retry', onSelect: luego(async () => {
      const i = tomarIngreso(id);
      if (i) await dialogoIngreso({ sustanciaId: i.sustanciaId });
    }) },
    { sep: true },
    { label: 'Eliminar', icon: 'trash', danger: true, onSelect: luego(() => confirmarBorrarIngreso(id)) },
  ];
}

/* ══ Recuentos ═══════════════════════════════════════════════════════════════
   Contar a mano lo que hay de verdad. Se guarda lo contado, no la diferencia:
   desde ese momento el stock vale eso (stocks(), en pk.js). El diálogo mide
   en vivo cuánto decía la cuenta a esa hora, con la misma función que la
   vista, así lo que promete es lo que después muestra. */

/** Unidades con medio de resolución: 86,5 sí, 86,4999 no. */
const unidadesTxt = (n) => fmtQty(Math.round(n * 100) / 100);
const redondo = (n) => Math.round(n * 100) / 100;

export async function dialogoRecuento({ clave = null, existente = null } = {}) {
  const lista = stocksActuales();
  if (!lista.length) {
    Toast.show({ title: 'Primero, un ingreso', text: 'Se recuenta un stock: registrá antes lo que entró.', icon: 'stock' });
    return null;
  }
  const clave0 = existente ? claveStock(existente) : clave;
  const p0 = lista.find((p) => p.clave === clave0) || lista[0];
  const pres = (p) => (p.ingresos[0]?.presentacion || 'unidades').toLowerCase();

  const body = document.createElement('div');
  body.className = 'ox-col';
  body.style.gap = '16px';
  body.innerHTML = `
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field ox-grow">
        <label class="ox-field__label">Stock</label>
        ${selectHTML({ id: 'f-stock', placeholder: 'Elegir stock' })}
      </div>
      <div class="ox-field" style="width:170px">
        <label class="ox-field__label" for="f-contadas">Cuántas contaste</label>
        ${stepperHTML({ id: 'f-contadas', valor: existente?.contadas ?? redondo(Math.max(0, p0.restantes)), min: 0, step: 1 })}
      </div>
    </div>
    ${campoMomento({ id: 'f-momento', label: 'Cuándo las contaste', ms: existente?.at ?? Date.now() })}
    <div class="ap-aviso ap-aviso--total" id="f-total"></div>
    <div class="ox-field">
      <label class="ox-field__label" for="f-notas">Notas</label>
      <textarea class="ox-textarea" id="f-notas" rows="2" placeholder="Se cayó uno, estaba mal contado el blíster…">${esc(existente?.notas || '')}</textarea>
    </div>`;

  const p = Modal.show({
    title: existente ? 'Editar recuento' : 'Recontar',
    sub: existente ? '' : 'Lo que contaste a mano pasa a ser el stock en ese momento. La diferencia con lo que decía la cuenta se resta, o se suma si aparecieron de más.',
    body,
    width: 560,
    actions: [
      { label: 'Cancelar', value: null },
      { label: existente ? 'Guardar' : 'Registrar recuento', value: true, variant: 'primary' },
    ],
  });
  const primario = primarioDe();
  const contadas = body.querySelector('#f-contadas');
  const total = body.querySelector('#f-total');
  const otros = S.recuentos.filter((r) => r.id !== existente?.id);

  const selS = bindSelect(body.querySelector('#f-stock'), lista.map((x) => ({
    value: x.clave, label: `${nombreSustancia(x.sustanciaId)} · ${fmtDosis(x.carga, x.unidad)}`, icon: 'stock',
  })), {
    valor: p0.clave,
    onChange: (v) => {
      const x = lista.find((y) => y.clave === v);
      contadas.value = redondo(Math.max(0, x.restantes));
      validar();
    },
  });
  const momento = cablearMomento(body, 'f-momento', () => validar());
  bindStepper(contadas.closest('.ox-stepper'), () => validar());
  contadas.addEventListener('input', () => validar());

  /* Lo que el recuento haría, medido con stocks() sobre los demás recuentos
     más este, provisorio. */
  const medir = (x, n, at) => {
    const prov = { id: '__prov', sustanciaId: x.sustanciaId, carga: x.carga, unidad: x.unidad, contadas: n, at };
    const pool = stocks(S.ingresos, S.dosis, [...otros, prov]).find((y) => y.clave === x.clave);
    return pool?.recuentos.find((r) => r.id === '__prov') || null;
  };

  const validar = () => {
    const x = lista.find((y) => y.clave === selS.valor);
    const n = numero(contadas.value);
    const at = momento.leer();
    const u = pres(x);
    let msg;
    let ok = false;
    if (n == null || n < 0) msg = `Poné cuántas ${esc(u)} contaste.`;
    else if (at == null) msg = 'Completá la fecha y la hora.';
    else if (at < x.desde) msg = `El primer ingreso de este stock es del ${esc(fmtDiaSemana(x.desde))}: no se puede contar antes.`;
    else {
      ok = true;
      const r = medir(x, n, at);
      const dif = redondo(r.diferencia);
      const decia = `En ese momento la cuenta decía <b>${esc(unidadesTxt(r.antes))}</b>`;
      msg = dif < 0
        ? `${decia}: se restan <b>${esc(unidadesTxt(-dif))}</b> y el stock queda en ${esc(unidadesTxt(n))}.`
        : dif > 0
          ? `${decia}: se suman <b>${esc(unidadesTxt(dif))}</b> que no figuraban y el stock queda en ${esc(unidadesTxt(n))}.`
          : `${decia}, lo mismo que contaste: queda anotado, sin ajuste.`;
    }
    ponerTotal(total, Icons.svg('recuento'), msg);
    if (primario) primario.disabled = !ok;
  };
  validar();
  enterEnvia(body);
  setTimeout(() => { contadas.focus(); contadas.select(); }, 80);

  const ok = await p;
  if (!ok) return null;
  const x = lista.find((y) => y.clave === selS.valor);
  const item = {
    ...(existente || {}),
    sustanciaId: x.sustanciaId,
    carga: x.carga,
    unidad: x.unidad,
    contadas: numero(contadas.value),
    at: momento.leer(),
    notas: body.querySelector('#f-notas').value.trim(),
  };
  const dif = redondo(medir(x, item.contadas, item.at)?.diferencia || 0);
  const saved = await attempt(() => guardarRecuento(item), { errorTitle: 'No se pudo guardar el recuento' });
  if (saved) {
    Toast.show({
      title: existente ? 'Recuento actualizado' : 'Recuento registrado',
      text: `${nombreSustancia(x.sustanciaId)} ${fmtDosis(x.carga, x.unidad)} · ${fmtQty(item.contadas)} ${pres(x)}`
        + (dif ? ` (${dif < 0 ? '−' : '+'}${unidadesTxt(Math.abs(dif))})` : ''),
      icon: 'recuento',
    });
  }
  return saved;
}

export async function confirmarBorrarRecuento(id) {
  const r = tomarRecuento(id);
  if (!r) return false;
  const ok = await Modal.confirm({
    title: '¿Eliminar este recuento?',
    sub: `${nombreSustancia(r.sustanciaId)} ${fmtDosis(r.carga, r.unidad)} · ${fmtQty(r.contadas)} contadas el ${fmtDiaSemana(r.at)}. El stock vuelve a calcularse sin él.`,
    confirmLabel: 'Eliminar',
    danger: true,
  });
  if (!ok) return false;
  const hecho = await attempt(async () => { await borrarRecuento(id); return true; }, { errorTitle: 'No se pudo eliminar el recuento' });
  if (hecho) Toast.show({ title: 'Recuento eliminado', icon: 'trash' });
  return !!hecho;
}

export function menuRecuento(id, { despues } = {}) {
  const luego = (fn) => async () => { await fn(); despues?.(); };
  return [
    { label: 'Editar…', icon: 'edit', onSelect: luego(async () => { const r = tomarRecuento(id); if (r) await dialogoRecuento({ existente: r }); }) },
    { sep: true },
    { label: 'Eliminar', icon: 'trash', danger: true, onSelect: luego(() => confirmarBorrarRecuento(id)) },
  ];
}

/* ══ Reservas ════════════════════════════════════════════════════════════════ */

export const dialogoReserva = (opts = {}) => dialogoIngreso({ ...opts, reserva: true });

/**
 * La única manera de sacar algo de una reserva. `tipo` es 'stock' (pasa a ser
 * un ingreso, y desde ahí las tomas lo descuentan) o 'entrega' (se va de casa).
 * Propone todo lo que queda, ahora; se puede sacar una parte.
 */
export async function dialogoSalida(reservaId, tipo) {
  const r = tomarReserva(reservaId);
  if (!r) return null;
  const e = estadoReserva(r);
  if (!(e.restantes > 0)) return null;
  const s = sustancia(r.sustanciaId);
  const nombre = s?.nombre || 'Sustancia eliminada';
  const pres = (r.presentacion || 'unidades').toLowerCase();
  const alStock = tipo === 'stock';

  const body = document.createElement('div');
  body.className = 'ox-col';
  body.style.gap = '16px';
  body.innerHTML = `
    <div class="ox-row" style="gap:12px;align-items:flex-start">
      <div class="ox-field ox-grow">
        <label class="ox-field__label" for="f-unid">Cuántas ${esc(pres)}</label>
        ${stepperHTML({ id: 'f-unid', valor: e.restantes, min: 1, step: 1 })}
        <span class="ox-field__hint">Quedan ${esc(fmtQty(e.restantes))} en la reserva.</span>
      </div>
      ${alStock ? '' : `<div class="ox-field ox-grow">
        <label class="ox-field__label" for="f-dest">A quién</label>
        <input class="ox-input" id="f-dest" placeholder="Papá, una donación…" spellcheck="false" autocomplete="off" value="${esc(r.para || '')}">
      </div>`}
    </div>
    ${campoMomento({ id: 'f-momento', label: alStock ? 'Desde cuándo es stock' : 'Cuándo se entregó', ms: Date.now() })}
    <div class="ap-aviso ap-aviso--total" id="f-total"></div>
    ${alStock ? '' : `<div class="ox-field">
      <label class="ox-field__label" for="f-notas">Notas</label>
      <textarea class="ox-textarea" id="f-notas" rows="2" placeholder="A quién, dónde, por qué…"></textarea>
    </div>`}`;

  const p = Modal.show({
    title: alStock ? 'Pasar al stock' : 'Entregar',
    sub: `${nombre} ${fmtDosis(r.carga, r.unidad)}${r.para ? ` · reservado para ${r.para}` : ''}`,
    body,
    width: 520,
    actions: [
      { label: 'Cancelar', value: null },
      { label: alStock ? 'Pasar al stock' : 'Entregar', value: true, variant: 'primary' },
    ],
  });
  const primario = primarioDe();
  const unid = body.querySelector('#f-unid');
  const total = body.querySelector('#f-total');
  const momento = cablearMomento(body, 'f-momento', () => validar());
  bindStepper(unid.closest('.ox-stepper'), () => validar());
  unid.addEventListener('input', () => validar());

  const validar = () => {
    const u = numero(unid.value);
    const at = momento.leer();
    const icono = Icons.svg(alStock ? 'stock' : 'send');
    let msg;
    let ok = false;
    if (!(u > 0)) msg = `Poné cuántas ${esc(pres)} salen.`;
    else if (u > e.restantes + 1e-9) msg = `En la reserva quedan <b>${esc(fmtQty(e.restantes))}</b>: no pueden salir más.`;
    else if (at == null) msg = 'Completá la fecha y la hora.';
    else if (at < r.at) msg = `Se reservó el ${esc(fmtDiaSemana(r.at))}: no puede salir antes.`;
    else {
      ok = true;
      const env = envasesPara(u, r.unidadesPorEnvase);
      const cajas = env.unidadesPorEnvase === Number(r.unidadesPorEnvase) ? ` (${plural(env.envases, 'envase')})` : '';
      const queda = e.restantes - u;
      msg = `${alStock ? 'Pasan al stock' : 'Salen'} <b>${esc(fmtQty(u))} ${esc(pres)}</b>${esc(cajas)}. `
        + (alStock ? 'Desde ese momento las tomas las descuentan. ' : 'No vuelven a ningún lado. ')
        + (queda > 1e-9 ? `En la reserva quedan ${esc(fmtQty(queda))}.` : 'La reserva queda cerrada.');
    }
    ponerTotal(total, icono, msg);
    if (primario) primario.disabled = !ok;
  };
  validar();
  enterEnvia(body);
  setTimeout(() => { unid.focus(); unid.select(); }, 80);

  const ok = await p;
  if (!ok) return null;
  const unidades = numero(unid.value);
  const at = momento.leer();
  const salida = { id: `x-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, tipo, at, unidades };

  const saved = await attempt(async () => {
    if (alStock) {
      const i = await guardarIngreso({
        sustanciaId: r.sustanciaId, marca: r.marca || '', presentacion: r.presentacion,
        carga: r.carga, unidad: r.unidad, ...envasesPara(unidades, r.unidadesPorEnvase),
        at, notas: `Desde la reserva${r.para ? ` para ${r.para}` : ''}.`, reservaId: r.id,
      });
      salida.ingresoId = i.id;
    } else {
      salida.destino = body.querySelector('#f-dest').value.trim();
      salida.notas = body.querySelector('#f-notas').value.trim();
    }
    return guardarReserva({ ...r, salidas: [...(r.salidas || []), salida] });
  }, { errorTitle: alStock ? 'No se pudo pasar al stock' : 'No se pudo registrar la entrega' });
  if (saved) {
    Toast.show({
      title: alStock ? 'Pasó al stock' : 'Entregado',
      text: `${nombre} ${fmtDosis(r.carga, r.unidad)} · ${fmtQty(unidades)} ${pres}${salida.destino ? ` · a ${salida.destino}` : ''}`,
      icon: alStock ? 'stock' : 'send',
    });
  }
  return saved;
}

/** Deshace una salida: las unidades vuelven a la reserva. Si fue al stock, el ingreso que creó se borra. */
export async function confirmarDeshacerSalida(reservaId, salidaId) {
  const r = tomarReserva(reservaId);
  const x = r?.salidas?.find((y) => y.id === salidaId);
  if (!x) return false;
  const i = x.ingresoId ? tomarIngreso(x.ingresoId) : null;
  const ok = await Modal.confirm({
    title: x.tipo === 'stock' ? '¿Devolver a la reserva?' : '¿Deshacer la entrega?',
    sub: `${fmtQty(x.unidades)} ${(r.presentacion || 'unidades').toLowerCase()} de ${nombreSustancia(r.sustanciaId)} ${fmtDosis(r.carga, r.unidad)} vuelven a la reserva.`
      + (i ? ' El ingreso que había creado en el stock se borra, y el stock se recalcula sin él.' : ''),
    confirmLabel: x.tipo === 'stock' ? 'Devolver' : 'Deshacer',
  });
  if (!ok) return false;
  const hecho = await attempt(async () => {
    if (i) await borrarIngreso(i.id);
    await guardarReserva({ ...r, salidas: r.salidas.filter((y) => y.id !== salidaId) });
    return true;
  }, { errorTitle: 'No se pudo deshacer' });
  if (hecho) Toast.show({ title: 'De vuelta en la reserva', icon: 'undo' });
  return !!hecho;
}

export async function confirmarBorrarReserva(id) {
  const r = tomarReserva(id);
  if (!r) return false;
  const e = estadoReserva(r);
  const ok = await Modal.confirm({
    title: '¿Eliminar esta reserva?',
    sub: `${nombreSustancia(r.sustanciaId)} ${fmtDosis(r.carga, r.unidad)} · ${fmtQty(e.total)} unidades del ${fmtDiaSemana(r.at)}.`
      + (e.aStock ? ` Las ${fmtQty(e.aStock)} que ya pasaron al stock se quedan en el stock.` : '')
      + ' Esto no se puede deshacer.',
    confirmLabel: 'Eliminar',
    danger: true,
  });
  if (!ok) return false;
  const hecho = await attempt(async () => { await borrarReserva(id); return true; }, { errorTitle: 'No se pudo eliminar la reserva' });
  if (hecho) Toast.show({ title: 'Reserva eliminada', icon: 'trash' });
  return !!hecho;
}

export function menuReserva(id, { despues } = {}) {
  const luego = (fn) => async () => { await fn(); despues?.(); };
  const r = tomarReserva(id);
  const queda = r ? estadoReserva(r).restantes > 1e-9 : false;
  return [
    ...(queda ? [
      { label: 'Pasar al stock…', icon: 'stock', onSelect: luego(() => dialogoSalida(id, 'stock')) },
      { label: 'Entregar…', icon: 'send', onSelect: luego(() => dialogoSalida(id, 'entrega')) },
    ] : []),
    { label: 'Editar…', icon: 'edit', onSelect: luego(async () => { const x = tomarReserva(id); if (x) await dialogoReserva({ existente: x }); }) },
    { sep: true },
    { label: 'Eliminar', icon: 'trash', danger: true, onSelect: luego(() => confirmarBorrarReserva(id)) },
  ];
}

/** `arg` es «reservaId|salidaId». */
export function menuSalida(arg, { despues } = {}) {
  const [rid, sid] = String(arg).split('|');
  const x = tomarReserva(rid)?.salidas?.find((y) => y.id === sid);
  return [
    { label: x?.tipo === 'stock' ? 'Devolver a la reserva…' : 'Deshacer la entrega…', icon: 'undo',
      onSelect: async () => { await confirmarDeshacerSalida(rid, sid); despues?.(); } },
  ];
}

/* ══ Confirmaciones ══════════════════════════════════════════════════════════ */

export async function confirmarBorrarDosis(id) {
  const d = tomarDosis(id);
  if (!d) return false;
  const n = (d.hitos || []).length;
  const ok = await Modal.confirm({
    title: `¿Eliminar esta toma?`,
    sub: `${etiquetaDosis(d)} · ${fmtDiaSemana(d.at)} ${fmtHM(d.at)}${n ? `, con sus ${plural(n, 'hito')}` : ''}. Se borra su archivo de la carpeta de datos y no se puede deshacer.`,
    confirmLabel: 'Eliminar',
    danger: true,
  });
  if (!ok) return false;
  const hecho = await attempt(async () => { await borrarDosis(id); return true; }, { errorTitle: 'No se pudo eliminar la toma' });
  if (hecho) Toast.show({ title: 'Toma eliminada', text: etiquetaDosis(d), icon: 'trash' });
  return !!hecho;
}

export async function confirmarBorrarSustancia(id) {
  const s = sustancia(id);
  if (!s) return false;
  const tomas = dosisDe(id).length;
  const enCombos = combinacionesCon(id);
  if (tomas || enCombos.length) {
    const archivar = await Modal.show({
      title: tomas
        ? `«${s.nombre}» tiene ${plural(tomas, 'toma registrada', 'tomas registradas')}`
        : `«${s.nombre}» forma parte de ${enCombos.length === 1 ? `«${enCombos[0].nombre}»` : plural(enCombos.length, 'combinación', 'combinaciones')}`,
      sub: tomas
        ? 'Eliminarla dejaría esas tomas sin nombre. Archivarla la saca del diálogo de registro y de los accesos rápidos, pero el historial y los gráficos quedan.'
        : 'Eliminarla dejaría la combinación con un componente sin nombre. Archivarla la saca del diálogo de registro, y la combinación la sigue mostrando.',
      actions: [
        { label: 'Cancelar', value: null },
        { label: s.archivada ? 'Ya está archivada' : 'Archivar', value: true, variant: 'primary', autofocus: true },
      ],
    });
    if (archivar && !s.archivada) await archivarSustancia(id, true);
    return false;
  }
  const ok = await Modal.confirm({
    title: `¿Eliminar «${s.nombre}»?`,
    sub: 'No tiene tomas registradas. Se borra su archivo de la carpeta de datos.',
    confirmLabel: 'Eliminar',
    danger: true,
  });
  if (!ok) return false;
  const hecho = await attempt(async () => { await borrarSustancia(id); return true; }, { errorTitle: 'No se pudo eliminar la sustancia' });
  if (hecho) Toast.show({ title: 'Sustancia eliminada', text: s.nombre, icon: 'trash' });
  return !!hecho;
}

export async function archivarSustancia(id, archivada = true) {
  const s = sustancia(id);
  if (!s) return null;
  const saved = await attempt(() => guardarSustancia({ ...s, archivada }), { errorTitle: 'No se pudo archivar' });
  if (saved) Toast.show({ title: archivada ? 'Sustancia archivada' : 'Sustancia recuperada', text: s.nombre, icon: 'archivar' });
  return saved;
}

/** Una toma igual a otra, ahora mismo. Para la dosis repetida de todos los días. */
export async function repetirDosis(id) {
  const d = tomarDosis(id);
  if (!d) return null;
  const saved = await attempt(() => guardarDosis({
    sustanciaId: d.sustanciaId, cantidad: d.cantidad, unidad: d.unidad, via: d.via || null, at: Date.now(), notas: '', hitos: [],
    ...(d.componentes ? { componentes: d.componentes.map((c) => ({ ...c })) } : {}),
    // De qué carga salió: sin esto, la repetida descontaba del stock equivocado.
    ...(d.carga != null ? { carga: d.carga } : {}),
  }), { errorTitle: 'No se pudo repetir la toma' });
  if (saved) {
    Toast.show({ title: 'Toma registrada ahora', text: etiquetaDosis(saved), icon: 'check' });
    Router.go('dosis', saved.id);
  }
  return saved;
}

/* ══ Menús contextuales ══════════════════════════════════════════════════════ */

export function menuDosis(id, { despues } = {}) {
  const luego = (fn) => async () => { await fn(); despues?.(); };
  return [
    { label: 'Abrir', icon: 'external', onSelect: () => Router.go('dosis', id) },
    { label: 'Agregar hito…', icon: 'hito', onSelect: luego(async () => { const d = tomarDosis(id); if (d) await dialogoHito(d); }) },
    { label: 'Editar…', icon: 'edit', onSelect: luego(async () => { const d = tomarDosis(id); if (d) await dialogoDosis({ existente: d }); }) },
    { label: 'Repetir ahora', icon: 'retry', onSelect: () => repetirDosis(id) },
    { sep: true },
    { label: 'Eliminar', icon: 'trash', danger: true, onSelect: luego(async () => {
      const borrada = await confirmarBorrarDosis(id);
      if (borrada && Router.name === 'dosis' && Router.param === id) Router.go('registro');
    }) },
  ];
}

export function menuSustancia(id, { despues } = {}) {
  const s = sustancia(id);
  const luego = (fn) => async () => { await fn(); despues?.(); };
  return [
    { label: 'Abrir', icon: 'external', onSelect: () => Router.go('sustancia', id) },
    { label: 'Registrar dosis…', icon: 'gota', onSelect: luego(() => dialogoDosis({ sustanciaId: id })) },
    { label: 'Editar…', icon: 'edit', onSelect: luego(async () => { if (s) await dialogoSustancia(s); }) },
    ...(esCombinacion(s) ? [] : [
      { label: 'Registrar ingreso de stock…', icon: 'stock', onSelect: luego(() => dialogoIngreso({ sustanciaId: id })) },
      { label: 'Reservar…', icon: 'lock', onSelect: luego(() => dialogoReserva({ sustanciaId: id })) },
    ]),
    { label: s?.archivada ? 'Recuperar' : 'Archivar', icon: 'archivar', onSelect: luego(() => archivarSustancia(id, !s?.archivada)) },
    { sep: true },
    { label: 'Eliminar', icon: 'trash', danger: true, onSelect: luego(async () => {
      const borrada = await confirmarBorrarSustancia(id);
      if (borrada && Router.name === 'sustancia' && Router.param === id) Router.go('sustancias');
    }) },
  ];
}

/** El menú de una fila de la vista Esquema. */
export function menuEsquema(id, { despues } = {}) {
  const luego = (fn) => async () => { if (await fn()) despues?.(); };
  return [
    { label: 'Editar…', icon: 'edit', onSelect: luego(() => dialogoEsquema({ sustanciaId: id, editar: true })) },
    { label: 'Registrar dosis…', icon: 'gota', onSelect: luego(() => dialogoDosis({ sustanciaId: id })) },
    { label: 'Abrir su perfil', icon: 'external', onSelect: () => Router.go('sustancia', id) },
    { sep: true },
    { label: 'Quitar del esquema', icon: 'close', onSelect: luego(() => quitarDelEsquema(id)) },
  ];
}

/* ══ Archivar ════════════════════════════════════════════════════════════════
   Se elige hasta qué mes, y el aviso dice exactamente qué se va y qué cambia
   en la app. El plan se calcula acá mismo con planArchivo (con ids de
   prueba): si el stock no diera lo mismo, el botón no se habilita. Devuelve
   el corte elegido; el trabajo lo hace archivar() en tienda.js. */

export async function dialogoArchivar() {
  const cortes = cortesPosibles(S.dosis);
  if (!cortes.length) {
    Toast.show({
      title: 'Nada para archivar todavía',
      text: `Se archivan meses enteros, y en la app quedan siempre los últimos ${DIAS_QUE_QUEDAN} días.`,
      icon: 'archivar',
    });
    return null;
  }

  const body = document.createElement('div');
  body.className = 'ox-col';
  body.style.gap = '16px';
  body.innerHTML = `
    <div class="ox-field">
      <label class="ox-field__label">Archivar todo hasta el final de</label>
      ${selectHTML({ id: 'f-corte', placeholder: 'Elegir mes' })}
    </div>
    <div class="ap-aviso ap-aviso--total" id="f-total"></div>`;

  const p = Modal.show({
    title: 'Archivar meses viejos',
    sub: 'Lo archivado sale de la app y queda en un archivo aparte, que se abre en Archivo con su registro, sus perfiles y sus gráficos. Antes de borrar nada, el archivo se escribe y se vuelve a leer para comprobarlo.',
    body,
    width: 560,
    actions: [
      { label: 'Cancelar', value: null },
      { label: 'Archivar', value: true, variant: 'primary' },
    ],
  });
  const primario = primarioDe();
  const total = body.querySelector('#f-total');

  const sel = bindSelect(body.querySelector('#f-corte'), cortes.map((c) => ({
    value: c.corte,
    label: fmtMesAnio(c.ultimoMes),
    key: plural(c.tomas, 'toma'),
    icon: 'archivar',
  })), { valor: cortes[0].corte, onChange: () => validar() });

  const validar = () => {
    const plan = planArchivo(S, sel.valor);
    let msg;
    if (!plan.ok) {
      msg = esc(plan.motivo);
    } else {
      const otros = [
        plan.ingresos.length ? plural(plan.ingresos.length, 'ingreso') : null,
        plan.recuentos.length ? plural(plan.recuentos.length, 'recuento') : null,
      ].filter(Boolean);
      const desde = Math.min(...plan.dosis.map((d) => d.at));
      msg = `Se van <b>${esc(plural(plan.dosis.length, 'toma'))}</b>, de ${esc(fmtMesAnio(desde))} a ${esc(fmtMesAnio(sel.valor - 1))}`
        + `${otros.length ? `, con ${esc(otros.join(' y '))}` : ''}.`
        + (plan.saldos.length
          ? ` ${plan.saldos.length === 1 ? 'Un stock arranca' : `${plan.saldos.length} stocks arrancan`} con un saldo de lo que quedaba ese día: lo que hay hoy no cambia.`
          : ' El stock no cambia.')
        + ` Los perfiles y los gráficos de la app pasan a contar desde ${esc(fmtMesAnio(sel.valor))}.`;
    }
    ponerTotal(total, Icons.svg('archivar'), msg);
    if (primario) primario.disabled = !plan.ok;
  };
  validar();

  const ok = await p;
  return ok ? sel.valor : null;
}
