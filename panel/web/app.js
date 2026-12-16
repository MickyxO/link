// Punto de entrada del panel de Link: barra superior, enrutador por hash y sondeo incremental.
import { el, limpiar, crearIcono } from './dom.js';
import { formatearHora } from './util.js';
import { crearVistaMando, construirLimites } from './mando.js';
import { elegirAnimacion, crearAsomado } from './animacion.js';
import { crearVistaProyectos } from './proyectos.js';
import { crearVistaConsumo } from './consumo.js';
import { crearVistaEncargos } from './encargos.js';
import { crearVistaMemoria } from './memoria.js';

const INTERVALO_ESTADO_VISIBLE = 3000;
const INTERVALO_REGISTRO_VISIBLE = 2000;
const INTERVALO_OCULTO = 30000;

const RUTAS_NAV = [
  { id: 'mando', hash: '#/mando', etiqueta: 'Inicio' },
  { id: 'proyectos', hash: '#/proyectos', etiqueta: 'Proyectos' },
  { id: 'consumo', hash: '#/consumo', etiqueta: 'Consumo' },
  { id: 'encargos', hash: '#/jobs', etiqueta: 'Jobs' },
  { id: 'memoria', hash: '#/memoria', etiqueta: 'Memoria' },
];

export function parsearRuta(hash) {
  const limpio = String(hash || '').replace(/^#/, '').trim();
  if (!limpio || limpio === '/' || limpio === '/mando') return { vista: 'mando', encargoId: null, proyectoId: null, redirigir: null };
  if (limpio === '/proyectos') return { vista: 'proyectos', encargoId: null, proyectoId: null, redirigir: null };
  const mProy = /^\/proyectos\/([a-z0-9-]+)$/.exec(limpio);
  if (mProy) return { vista: 'proyectos', encargoId: null, proyectoId: mProy[1], redirigir: null };
  if (limpio === '/consumo') return { vista: 'consumo', encargoId: null, proyectoId: null, redirigir: null };
  if (limpio === '/memoria') return { vista: 'memoria', encargoId: null, proyectoId: null, redirigir: null };
  if (limpio === '/jobs') return { vista: 'encargos', encargoId: null, proyectoId: null, redirigir: null };
  const mJob = /^\/jobs\/([a-z0-9-]+-\d{3,})$/.exec(limpio);
  if (mJob) return { vista: 'encargos', encargoId: mJob[1], proyectoId: null, redirigir: null };
  if (limpio === '/encargos') return { vista: 'encargos', encargoId: null, proyectoId: null, redirigir: '#/jobs' };
  const mViejo = /^\/encargos\/([a-z0-9-]+-\d{3,})$/.exec(limpio);
  if (mViejo) return { vista: 'encargos', encargoId: mViejo[1], proyectoId: null, redirigir: `#/jobs/${mViejo[1]}` };
  return { vista: 'mando', encargoId: null, proyectoId: null, redirigir: null };
}

function crearEmblemaLink() {
  return el('img', { className: 'marca-emblema', src: '/icono-192.png', width: '26', height: '26', alt: '' });
}

function horaLocalActual() {
  const d = new Date();
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  const s = String(d.getSeconds()).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function iniciarApp() {
  const raizApp = document.getElementById('app');
  if (!raizApp) return;

  // Estado global de la sesión
  let rutaActual = parsearRuta(location.hash);
  let ultimoEstado = null;
  let conectado = true;
  let primeraCargaCompleta = false;
  let notasCargadas = false;
  let pidiendoEstado = false;
  let pidiendoRegistro = false;
  let tokenDetalle = 0;
  let controladorDetalle = null;
  let pidiendoNotas = false;
  let ultimoDetalleEncargo = null;
  let claveDetalleEstado = '';
  let timerEstado = null;
  let timerRegistro = null;

  function navegar(hash) {
    if (location.hash === hash) {
      aplicarRuta();
    } else {
      location.hash = hash;
    }
  }

  function abrirEncargo(id) {
    navegar(`#/jobs/${id}`);
  }

  // ----- Barra superior -----
  const enlacesNav = new Map();
  const nav = el('nav', { className: 'barra-nav', 'aria-label': 'Vistas principales' },
    RUTAS_NAV.map((r) => {
      const a = el('a', {
        href: r.hash,
        className: 'nav-enlace',
        text: r.etiqueta,
      });
      enlacesNav.set(r.id, a);
      return a;
    }),
  );

  const relojEl = el('span', { className: 'telemetria-dato cifras', text: horaLocalActual(), 'aria-label': 'Hora actual' });
  const conexionEl = el('span', { className: 'telemetria-conexion' });
  const medicionEl = el('span', { className: 'telemetria-medicion cifras', text: 'Sin medir' });

  const asomado = crearAsomado();

  const cabecera = el('header', { className: 'barra-superior' },
    el('div', { className: 'barra-izquierda' },
      el('a', { href: '#/mando', className: 'marca-link', 'aria-label': 'Link, ir al inicio' },
        crearEmblemaLink(),
        el('span', { className: 'marca-nombre', text: 'Link' }),
      ),
      nav,
    ),
    asomado.elemento,
    el('div', { className: 'barra-telemetria' },
      conexionEl,
      medicionEl,
      relojEl,
    ),
  );

  function abrirProyecto(id) {
    navegar(`#/proyectos/${id}`);
  }

  function abrirProyectoEnEncargos(proyectoId) {
    vistaEncargos.fijarFiltroProyecto(proyectoId);
    navegar('#/jobs');
  }

  // ----- Vistas persistentes -----
  const vistaMando = crearVistaMando({
    navegar,
    abrirEncargo,
    abrirProyecto,
    abrirProyectoEnEncargos,
    alActualizarClaude(claude) {
      if (ultimoEstado) {
        ultimoEstado = {
          ...ultimoEstado,
          bitacora: { ...(ultimoEstado.bitacora || {}), claude },
        };
        reflejarEstadoEnVistas();
      } else {
        cargarEstado();
      }
    },
  });
  const vistaProyectos = crearVistaProyectos({
    abrirProyecto,
    abrirEncargo,
    abrirProyectoEnEncargos,
  });
  const vistaConsumo = crearVistaConsumo();
  const vistaEncargos = crearVistaEncargos({
    abrirEncargo,
    volverALista: () => navegar('#/jobs'),
  });
  const vistaMemoria = crearVistaMemoria({
    abrirEncargo,
    alRecargar: () => cargarNotas(true),
  });

  const vistas = {
    mando: vistaMando.elemento,
    proyectos: vistaProyectos.elemento,
    consumo: vistaConsumo.elemento,
    encargos: vistaEncargos.elemento,
    memoria: vistaMemoria.elemento,
  };

  const main = el('main', { id: 'contenido-principal', className: 'contenido-principal', tabindex: '-1' },
    vistaMando.elemento,
    vistaProyectos.elemento,
    vistaConsumo.elemento,
    vistaEncargos.elemento,
    vistaMemoria.elemento,
  );

  raizApp.append(cabecera, main);

  let claveBarraConexion = '';
  function actualizarTelemetriaBarra() {
    const modoCon = !primeraCargaCompleta ? 'cargando' : conectado ? 'ok' : 'error';
    if (modoCon !== claveBarraConexion) {
      claveBarraConexion = modoCon;
      limpiar(conexionEl);
      if (modoCon === 'ok') {
        conexionEl.className = 'telemetria-conexion telemetria-ok';
        conexionEl.append(crearIcono('enlace'), el('span', { text: 'Conectado' }));
      } else if (modoCon === 'error') {
        conexionEl.className = 'telemetria-conexion telemetria-error';
        conexionEl.append(crearIcono('desconectado'), el('span', { text: 'Sin conexión' }));
      } else {
        conexionEl.className = 'telemetria-conexion telemetria-cargando';
        conexionEl.append(crearIcono('pulso'), el('span', { text: 'Conectando' }));
      }
    }

    let textoMed = 'Sin medir';
    if (ultimoEstado?.midiendo) {
      textoMed = 'Midiendo…';
    } else if (ultimoEstado?.medidoEn) {
      textoMed = `Medido ${formatearHora(ultimoEstado.medidoEn)}`;
    }
    if (medicionEl.textContent !== textoMed) {
      medicionEl.textContent = textoMed;
    }
  }

  function actualizarAsomadoBarra() {
    const ahoraMs = Date.parse(ultimoEstado?.ahora || '') || Date.now();
    const anim = elegirAnimacion(ultimoEstado, {
      conectado,
      limites: construirLimites(ultimoEstado, ahoraMs),
    });
    asomado.actualizar(anim);
  }

  function reflejarEstadoEnVistas() {
    actualizarTelemetriaBarra();
    actualizarAsomadoBarra();
    vistaMando.actualizar(ultimoEstado, { conectado });
    vistaProyectos.actualizar(ultimoEstado, { conectado });
    vistaConsumo.actualizar(ultimoEstado);
    vistaEncargos.actualizar(ultimoEstado);
    vistaMemoria.actualizarProyectos(ultimoEstado?.proyectos || [], ultimoEstado?.encargos || []);

    // Si estamos viendo un job concreto y su estado/ejecuciones cambiaron, refrescar detalle.
    if (rutaActual.vista === 'encargos' && rutaActual.encargoId && ultimoEstado) {
      const resumen = (ultimoEstado.encargos || []).find((e) => e.id === rutaActual.encargoId) || null;
      const nuevaClave = resumen
        ? `${resumen.estado}|${resumen.vivo ? 1 : 0}|${resumen.correcciones}|${resumen.espera || ''}|${resumen.vivo ? (resumen.avance?.n || 0) : resumen.segundos}`
        : 'sin-resumen';
      if (nuevaClave !== claveDetalleEstado) {
        claveDetalleEstado = nuevaClave;
        cargarDetalleEncargo(rutaActual.encargoId);
      } else if (ultimoDetalleEncargo && ultimoDetalleEncargo.id === rutaActual.encargoId) {
        vistaEncargos.renderDetalle(ultimoDetalleEncargo, resumen);
      }
    }
  }

  async function cargarEstado() {
    if (pidiendoEstado) return;
    pidiendoEstado = true;
    try {
      const resp = await fetch('/api/estado', { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      ultimoEstado = await resp.json();
      conectado = true;
      primeraCargaCompleta = true;
    } catch {
      conectado = false;
      primeraCargaCompleta = true;
    } finally {
      pidiendoEstado = false;
      reflejarEstadoEnVistas();
      programarEstado();
      // Si la consola de Mando aún no tiene su primer registro, dispararlo de inmediato.
      if (rutaActual.vista === 'mando' && vistaMando.obtenerEncargoConsola()) {
        const st = vistaMando.consola.obtenerEstado();
        if (st.encargoId !== vistaMando.obtenerEncargoConsola()) {
          cargarRegistroActivo();
        }
      }
    }
  }

  function programarEstado() {
    if (timerEstado) clearTimeout(timerEstado);
    const espera = document.hidden ? INTERVALO_OCULTO : INTERVALO_ESTADO_VISIBLE;
    timerEstado = setTimeout(cargarEstado, espera);
  }

  function objetivoConsolaActiva() {
    if (rutaActual.vista === 'mando') {
      const id = vistaMando.obtenerEncargoConsola();
      return id ? { id, consola: vistaMando.consola } : null;
    }
    if (rutaActual.vista === 'encargos' && rutaActual.encargoId) {
      return { id: rutaActual.encargoId, consola: vistaEncargos.consolaDetalle };
    }
    return null;
  }

  async function cargarRegistroActivo() {
    if (pidiendoRegistro) return;
    const objetivo = objetivoConsolaActiva();
    if (!objetivo) {
      programarRegistro();
      return;
    }
    const { id, consola } = objetivo;
    const estadoConsola = consola.obtenerEstado();
    const desde = estadoConsola.encargoId === id ? estadoConsola.desde : 0;

    pidiendoRegistro = true;
    try {
      const resp = await fetch(`/api/encargos/${encodeURIComponent(id)}/registro?desde=${desde}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const datos = await resp.json();
      // Confirmar que seguimos apuntando al mismo encargo al volver la respuesta
      const actual = objetivoConsolaActiva();
      if (actual && actual.id === id && actual.consola === consola) {
        consola.agregarRegistro(id, datos);
      }
    } catch {
      // Si falla el registro, conservamos lo ya mostrado y reintentamos en el siguiente ciclo.
    } finally {
      pidiendoRegistro = false;
      programarRegistro();
    }
  }

  function programarRegistro() {
    if (timerRegistro) clearTimeout(timerRegistro);
    const espera = document.hidden ? INTERVALO_OCULTO : INTERVALO_REGISTRO_VISIBLE;
    timerRegistro = setTimeout(cargarRegistroActivo, espera);
  }

  async function cargarDetalleEncargo(id) {
    if (!id) return;
    const token = ++tokenDetalle;
    if (controladorDetalle) controladorDetalle.abort();
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    controladorDetalle = ctrl;
    try {
      const opciones = ctrl ? { cache: 'no-store', signal: ctrl.signal } : { cache: 'no-store' };
      const resp = await fetch(`/api/encargos/${encodeURIComponent(id)}`, opciones);
      if (token !== tokenDetalle || rutaActual.encargoId !== id) return;
      if (!resp.ok) {
        let msg = `No se pudo cargar el job (${resp.status})`;
        try {
          const errJson = await resp.json();
          if (errJson?.error) msg = errJson.error;
        } catch { /* ignorar */ }
        if (token === tokenDetalle && rutaActual.encargoId === id) {
          vistaEncargos.renderDetalle(ultimoDetalleEncargo?.id === id ? ultimoDetalleEncargo : null, null, { errorCarga: msg });
        }
        return;
      }
      const detalle = await resp.json();
      if (token === tokenDetalle && rutaActual.encargoId === id) {
        ultimoDetalleEncargo = detalle;
        const resumen = (ultimoEstado?.encargos || []).find((e) => e.id === id) || null;
        vistaEncargos.renderDetalle(detalle, resumen);
      }
    } catch (err) {
      if (err?.name === 'AbortError' || token !== tokenDetalle) return;
      if (rutaActual.encargoId === id) {
        vistaEncargos.renderDetalle(
          ultimoDetalleEncargo?.id === id ? ultimoDetalleEncargo : null,
          null,
          { errorCarga: 'Sin conexión al leer el detalle del job.' },
        );
      }
    } finally {
      if (controladorDetalle === ctrl) controladorDetalle = null;
    }
  }

  async function cargarNotas(forzar = false) {
    if (pidiendoNotas || (notasCargadas && !forzar)) return;
    pidiendoNotas = true;
    try {
      const resp = await fetch('/api/notas', { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const datos = await resp.json();
      notasCargadas = true;
      vistaMemoria.actualizarNotas(datos, null);
    } catch {
      vistaMemoria.actualizarNotas(null, 'No se pudieron cargar las notas.');
    } finally {
      pidiendoNotas = false;
    }
  }

  function aplicarRuta() {
    const previa = rutaActual;
    rutaActual = parsearRuta(location.hash);

    if (!location.hash) {
      history.replaceState(null, '', '#/mando');
    } else if (rutaActual.redirigir) {
      history.replaceState(null, '', rutaActual.redirigir);
    }

    for (const [id, nodo] of Object.entries(vistas)) {
      nodo.hidden = id !== rutaActual.vista;
    }
    asomado.mostrar(rutaActual.vista !== 'mando');
    if (rutaActual.vista !== 'mando') {
      vistaMando.finalizarArranque();
    }
    if (rutaActual.vista !== 'proyectos') {
      vistaProyectos.desactivar();
    }
    for (const [id, enlace] of enlacesNav.entries()) {
      if (id === rutaActual.vista) enlace.setAttribute('aria-current', 'page');
      else enlace.removeAttribute('aria-current');
    }

    if (rutaActual.vista === 'proyectos') {
      vistaProyectos.activar(rutaActual.proyectoId);
    } else if (rutaActual.vista === 'encargos') {
      vistaEncargos.mostrarModo(rutaActual.encargoId);
      if (rutaActual.encargoId) {
        claveDetalleEstado = '';
        if (ultimoDetalleEncargo?.id !== rutaActual.encargoId) {
          ultimoDetalleEncargo = null;
          vistaEncargos.renderDetalle(null, null);
        }
        cargarDetalleEncargo(rutaActual.encargoId);
        cargarRegistroActivo();
      }
    } else if (rutaActual.vista === 'memoria') {
      cargarNotas(false);
    } else if (rutaActual.vista === 'mando') {
      cargarRegistroActivo();
    }

    if (previa.vista !== rutaActual.vista || previa.encargoId !== rutaActual.encargoId || previa.proyectoId !== rutaActual.proyectoId) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  window.addEventListener('hashchange', aplicarRuta);

  document.addEventListener('visibilitychange', () => {
    vistaProyectos.alCambiarVisibilidad(!document.hidden);
    if (!document.hidden) {
      cargarEstado();
      cargarRegistroActivo();
    } else {
      programarEstado();
      programarRegistro();
    }
  });

  // Reloj local y cronómetro en vivo (sin llamadas de red).
  setInterval(() => {
    relojEl.textContent = horaLocalActual();
    vistaMando.tick();
    vistaEncargos.tick();
  }, 1000);

  actualizarTelemetriaBarra();
  actualizarAsomadoBarra();
  aplicarRuta();
  cargarEstado();
  programarRegistro();
}

if (typeof document !== 'undefined') {
  iniciarApp();
}

// App de escritorio (PWA): guarda la interfaz para abrir aunque el servidor esté apagado.
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && window.isSecureContext) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}
