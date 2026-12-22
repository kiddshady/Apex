/* ═══════════════════════════════════════════════════════════════════════════
   APEX — arranque y shell

   Acá se cablea lo que vive fuera de las vistas: los controles de ventana, el
   rail, la delegación global de clicks y el teclado.
   Las vistas están en `vistas/`, el estado en `tienda.js`, los diálogos en
   `dialogos.js`.
   ═══════════════════════════════════════════════════════════════════════════ */

import { Icons } from './icons.js';
import './iconos-apex.js';
import { Tooltip, Menu } from './overlays.js';
import Router from './router.js';
import { initClickFlash, initScrollFades, raf2 } from './motion.js';
import { paint, empty, colorToken, copy, setStateLabels } from './ui.js';
import { designHTML, wireDesign } from './design-view.js';
import { S, api, cargarTodo, pintarChrome, dosis as tomarDosis, sustancia, setContexto } from './tienda.js';
import {
  dialogoDosis, dialogoSustancia, dialogoCombinacion, dialogoHito, dialogoIngreso,
  dialogoReserva, dialogoSalida,
  menuDosis, menuSustancia, menuIngreso, menuReserva, menuSalida, menuRecuento, confirmarBorrarDosis,
  dialogoRecuento, dialogoEsquema, menuEsquema,
} from './dialogos.js';
import { initActualizacion } from './actualizacion.js';
import { Dia } from './dia.js';

import { vistaInicio } from './vistas/inicio.js';
import { vistaEsquema, copiarEsquema } from './vistas/esquema.js';
import { vistaRegistro } from './vistas/registro.js';
import { vistaDosis } from './vistas/dosis.js';
import { vistaSustancias, vistaSustancia } from './vistas/sustancias.js';
import { vistaGraficos } from './vistas/graficos.js';
import { vistaStock } from './vistas/stock.js';
import { vistaReservas } from './vistas/reservas.js';
import { vistaAjustes } from './vistas/ajustes.js';
import { vistaArchivo } from './vistas/archivo.js';
import { viewEl, head } from './ui.js';

/* ══ Vistas ══════════════════════════════════════════════════════════════════ */

function vistaPiezas() {
  setContexto('');
  paint(head({
    title: 'Piezas',
    sub: 'Todos los primitivos del sistema, vivos',
    actions: `<button class="ox-btn ox-btn--ghost ox-flashable" id="replay">${Icons.svg('retry')} Repetir entradas</button>`,
  }) + designHTML());
  wireDesign(viewEl());
  /* La entrada se repite con la Web Animations API y SIN fill: al terminar no
     queda nada aplicado. Antes era un `style.animation` en línea con `both`,
     que retenía para siempre el último cuadro (transform y opacidad): el
     cuerpo pasaba a ser bloque contenedor de lo `fixed` y frontera de
     backdrop, y el inline le hubiera ganado a cualquier salida. Duración y
     curva salen de los tokens, no de números sueltos. (De Onyx.) */
  document.getElementById('replay')?.addEventListener('click', () => {
    const body = document.getElementById('design-body');
    if (!body) return;
    const tok = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    body.__entrada?.cancel();
    body.__entrada = body.animate(
      [{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'none' }],   // ox-glide-in
      { duration: parseFloat(tok('--ox-t-4')) || 420, easing: tok('--ox-ease') || 'ease-out' },
    );
  });
}

Router.define({
  inicio: { view: vistaInicio },
  esquema: { view: vistaEsquema },
  registro: { view: vistaRegistro },
  dosis: { view: vistaDosis, nav: 'registro' },          // el detalle sigue iluminando Registro
  sustancias: { view: vistaSustancias },
  sustancia: { view: vistaSustancia, nav: 'sustancias' },
  stock: { view: vistaStock },
  reservas: { view: vistaReservas },
  graficos: { view: vistaGraficos },
  archivo: { view: vistaArchivo },
  piezas: { view: vistaPiezas },
  ajustes: { view: vistaAjustes },
}, document.getElementById('view'));

/* ══ Acciones ════════════════════════════════════════════════════════════════
   Las que se disparan desde varios lugares. Después de cada una la vista
   actual se remonta: el espejo en memoria ya cambió y hay que dibujarlo. */

async function registrar(sustanciaId = null) {
  const d = await dialogoDosis({ sustanciaId });
  if (d) Router.go('dosis', d.id) || Router.refresh();
}

async function nuevaSustancia() {
  const s = await dialogoSustancia();
  if (s) Router.go('sustancia', s.id) || Router.refresh();
}

async function nuevaCombinacion() {
  const s = await dialogoCombinacion();
  if (s) Router.go('sustancia', s.id) || Router.refresh();
}

async function registrarIngreso(sustanciaId = null) {
  if (await dialogoIngreso({ sustanciaId })) Router.name === 'stock' ? Router.refresh() : Router.go('stock');
}

async function recontar(clave = null) {
  if (await dialogoRecuento({ clave })) Router.name === 'stock' ? Router.refresh() : Router.go('stock');
}

async function agregarAlEsquema() {
  if (await dialogoEsquema()) Router.name === 'esquema' ? Router.refresh() : Router.go('esquema');
}

async function editarEsquema(id) {
  if (await dialogoEsquema({ sustanciaId: id, editar: true })) Router.refresh();
}

async function nuevaReserva(sustanciaId = null) {
  if (await dialogoReserva({ sustanciaId })) Router.name === 'reservas' ? Router.refresh() : Router.go('reservas');
}

async function salidaReserva(id, tipo) {
  if (await dialogoSalida(id, tipo)) Router.refresh();
}

async function agregarHito(id) {
  const d = tomarDosis(id);
  if (!d) return;
  if (await dialogoHito(d)) Router.refresh();
}

/* ══ Shell ═══════════════════════════════════════════════════════════════════ */

function cablearShell() {
  const w = api.win;
  document.getElementById('win-min').addEventListener('click', () => w.minimize());
  document.getElementById('win-close').addEventListener('click', () => w.close());
  const maxBtn = document.getElementById('win-max');
  maxBtn.addEventListener('click', () => w.toggleMaximize());
  w.onMaximized((isMax) => {
    maxBtn.innerHTML = Icons.svg(isMax ? 'winRestore' : 'winMax');
    maxBtn.setAttribute('aria-label', isMax ? 'Restaurar' : 'Maximizar');
  });

  document.querySelectorAll('.ox-navitem').forEach((b) =>
    b.addEventListener('click', () => Router.go(b.dataset.view)));
  document.getElementById('btn-registrar').addEventListener('click', () => registrar());

  /* Delegación global, cableada UNA vez sobre document: las vistas se repintan
     enteras, y enganchar esto en #view lo acumularía en cada visita. */
  document.addEventListener('click', (e) => {
    const goto = e.target.closest('[data-goto]');
    if (goto) return Router.go(goto.dataset.goto, goto.dataset.param || null);

    const cp = e.target.closest('[data-copy]');
    if (cp) return copy(cp.dataset.copy);

    const trigger = e.target.closest('[data-menu]');
    if (trigger) {
      e.stopPropagation();
      const arg = trigger.dataset.menuArg;
      const menus = { dosis: menuDosis, sustancia: menuSustancia, ingreso: menuIngreso, reserva: menuReserva, salida: menuSalida, recuento: menuRecuento, esquema: menuEsquema };
      const items = menus[trigger.dataset.menu]?.(arg, { despues: () => Router.refresh() }) || null;
      if (items) Menu.show(trigger, items, { align: 'end' });
      return;
    }

    const hito = e.target.closest('[data-hito]');
    if (hito) return agregarHito(hito.dataset.hito);

    const rapida = e.target.closest('[data-rapida]');
    if (rapida) return registrar(rapida.dataset.rapida);

    const esq = e.target.closest('[data-esq]');
    if (esq) return editarEsquema(esq.dataset.esq);

    const sust = e.target.closest('[data-sust]');
    if (sust && !e.target.closest('[data-menu], [data-rapida]')) return Router.go('sustancia', sust.dataset.sust);

    const open = e.target.closest('[data-open]');
    if (open && !e.target.closest('[data-menu], [data-hito]')) return Router.go('dosis', open.dataset.open);

    const act = e.target.closest('[data-action]');
    if (act) {
      const a = act.dataset.action;
      if (a === 'registrar') registrar();
      else if (a === 'nueva-sustancia') nuevaSustancia();
      else if (a === 'nueva-combinacion') nuevaCombinacion();
      else if (a === 'agregar-esquema') agregarAlEsquema();
      else if (a === 'copiar-esquema') copiarEsquema();
      else if (a === 'registrar-ingreso') registrarIngreso(act.dataset.arg || null);
      else if (a === 'recontar') recontar(act.dataset.arg || null);
      else if (a === 'nueva-reserva') nuevaReserva(act.dataset.arg || null);
      else if (a === 'pasar-stock') salidaReserva(act.dataset.arg, 'stock');
      else if (a === 'entregar-reserva') salidaReserva(act.dataset.arg, 'entrega');
      else if (a === 'eliminar-dosis') {
        confirmarBorrarDosis(act.dataset.arg).then((ok) => {
          if (!ok) return;
          Router.name === 'dosis' && Router.param === act.dataset.arg ? Router.go('registro') : Router.refresh();
        });
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    // Enter o Espacio sobre una fila: la lista tiene que ser usable sin mouse.
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest) {
      const row = e.target.closest('[data-open], [data-sust], [data-esq]');
      if (row && !['INPUT', 'TEXTAREA', 'BUTTON'].includes(e.target.tagName)) {
        e.preventDefault();
        if (row.dataset.esq) editarEsquema(row.dataset.esq);
        else if (row.dataset.open) Router.go('dosis', row.dataset.open);
        else Router.go('sustancia', row.dataset.sust);
        return;
      }
    }
    // Ctrl+N registra: es la acción de la app, y merece la tecla.
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      if (!document.querySelector('.ox-modal')) registrar();
    }
  });
}

/* ══ Color de la ventana ═════════════════════════════════════════════════════
   --ox-bg está en oklch y Electron solo entiende hex. La traducción la hace
   colorToken() con un canvas, no un regex: parseando el texto, la app le
   mandaba VERDE a su propia ventana. */
function sincronizarColor() {
  const hex = colorToken('--ox-bg');
  if (hex) api.win.setBackground(hex);
}

/* ══ El día nuevo ════════════════════════════════════════════════════════════
   Las vistas calculan «hoy» al pintarse, así que con pasar la medianoche
   alcanza con rehacer la que está a la vista. Se revisa cada minuto (por si
   está a la vista justo a las 00:00) y al recuperar el foco o volver a verse:
   con la PC suspendida o la ventana minimizada el intervalo anda frenado. */
function vigilarDia() {
  Dia.alCambiar(() => {
    Router.refresh();
    pintarChrome();
  });
  setInterval(() => Dia.revisar(), 60_000);
  window.addEventListener('focus', () => Dia.revisar());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) Dia.revisar(); });
}

/* ══ Mouse o teclado ═════════════════════════════════════════════════════════
   El botón que se clickea se queda con el foco, y Chromium prende su
   :focus-visible con CUALQUIER tecla que llegue después, también un Shift
   solo (medido con eventos reales). El atajo de ShareX (Shift + Impr Pant)
   le prendía el anillo al ítem del rail (dic 2026), y no solo en el momento:
   la ventana quedaba marcada y, al volver a ella con un clic, el ítem que
   tenía el foco lo mostraba un cuadro antes de que llegara el pointerdown.
   Por eso cuentan solo las teclas que MUEVEN el foco: una lista de las que
   no cuentan (la 0.14.1 tenía solo las modificadoras) siempre se olvida de
   alguna (Impr Pant). Con el último gesto de mouse, base.css apaga los
   anillos. Esto solo quita: dónde va el anillo lo sigue decidiendo Chromium,
   y el primer Tab (en captura, antes de que el foco se mueva) lo devuelve. */
const NAVEGAR = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
function vigilarModalidad() {
  const raiz = document.documentElement;
  // Solo eventos reales: los que despacha un script no son un gesto de nadie
  // (y Chromium tampoco los cuenta para su heurística).
  document.addEventListener('pointerdown', (e) => {
    if (e.isTrusted) raiz.dataset.modalidad = 'puntero';
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.isTrusted && NAVEGAR.has(e.key)) raiz.dataset.modalidad = 'teclado';
  }, true);
}

/* ══ Arranque ════════════════════════════════════════════════════════════════ */

/* El splash se va recién cuando ya hay algo pintado debajo. El doble rAF
   garantiza que el navegador aplicó los estilos de la vista antes del fade.
   Lo llaman las DOS salidas del arranque: es opaco y va por encima de todo, y
   con el error pintado abajo la app parecía colgada en el logo. */
function quitarSplash() {
  raf2(() => {
    const splash = document.getElementById('boot-splash');
    if (!splash) return;
    splash.style.opacity = '0';
    splash.addEventListener('transitionend', () => splash.remove(), { once: true });
    setTimeout(() => splash.remove(), 600);
  });
}

async function boot() {
  Icons.mount(document);
  Tooltip.init();
  initClickFlash();
  initScrollFades();
  vigilarModalidad();
  setStateLabels({ running: 'En curso', done: 'Cerrado', idle: 'Sin cerrar' });
  cablearShell();
  sincronizarColor();
  initActualizacion();

  try {
    await cargarTodo();
  } catch (err) {
    paint(empty({ icon: 'alert', title: 'No se pudo iniciar', text: err.message }));
    console.error(err);
    quitarSplash();
    return;
  }

  pintarChrome();
  Router.onChange(() => pintarChrome());
  Router.go('inicio');
  vigilarDia();

  quitarSplash();
}

boot();

// Para depurar desde la consola y para el test de humo.
window.__apex = { S, Router, sustancia, tomarDosis };
