// Selección de animación de Link según el estado del panel y reproductor en canvas 8 bits.
import { el } from './dom.js';
import { ANCHO, ALTO, FPS, COLORES, ESTADOS, cuadro } from './personaje.js';

const TREINTA_MIN_MS = 30 * 60 * 1000;
const DIEZ_MIN_MS = 10 * 60 * 1000;
const DOS_HORAS_MS = 2 * 60 * 60 * 1000;
const VEINTICUATRO_H_MS = 24 * 60 * 60 * 1000;
const ESPERA_CURSOR_MS = 4000;

// Cuadro fijo representativo de cada estado cuando el usuario prefiere menos movimiento.
const CUADRO_FIJO = Object.freeze({
  entrada: 45,
  reposo: 0,
  dormido: 12,
  preparando: 60,
  trabajando: 3,
  revisando: 30,
  esperando: 4,
  festejando: 9,
  mareado: 30,
  cansado: 6,
});

// Paleta RGBA precalculada a partir de COLORES de personaje.js (índice 0 = transparente).
const PALETA_RGBA = COLORES.map((hex) => {
  if (!hex) return [0, 0, 0, 0];
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
});

function msDeFecha(valor) {
  if (typeof valor !== 'string' || !valor.trim()) return null;
  const ms = Date.parse(valor);
  return Number.isFinite(ms) ? ms : null;
}

// Función pura: decide qué animación mostrar y el texto corto debajo del personaje.
export function elegirAnimacion(estado, { conectado = true, ahoraMs, limites } = {}) {
  if (conectado === false) {
    return { id: 'mareado', texto: 'Sin conexión con el panel' };
  }
  if (!estado || typeof estado !== 'object') {
    return { id: 'reposo', texto: 'Conectando…' };
  }

  const ahora = typeof ahoraMs === 'number' && Number.isFinite(ahoraMs)
    ? ahoraMs
    : (msDeFecha(estado.ahora) ?? Date.now());

  const encargos = Array.isArray(estado.encargos)
    ? estado.encargos.filter((e) => e && typeof e === 'object')
    : [];

  // 3. Algún job vivo
  if (encargos.some((e) => Boolean(e.vivo))) {
    return { id: 'trabajando', texto: 'Gemini está trabajando' };
  }

  // 4. Algún job preparando creado hace menos de 30 min
  if (encargos.some((e) => {
    if (e.estado !== 'preparando') return false;
    const ms = msDeFecha(e.creado);
    return ms !== null && (ahora - ms) < TREINTA_MIN_MS;
  })) {
    return { id: 'preparando', texto: 'Preparando un job' };
  }

  // 5. Algún job integrado hace menos de 10 min
  if (encargos.some((e) => {
    if (e.estado !== 'integrado') return false;
    const ms = msDeFecha(e.integrado);
    return ms !== null && (ahora - ms) < DIEZ_MIN_MS;
  })) {
    return { id: 'festejando', texto: '¡Job integrado!' };
  }

  // 6. Algún job con espera continuar/claude, o fallo-preparacion creado hace menos de 24 h
  if (encargos.some((e) => {
    if (e.espera === 'continuar' || e.espera === 'claude') return true;
    if (e.estado === 'fallo-preparacion') {
      const ms = msDeFecha(e.creado);
      return ms !== null && (ahora - ms) < VEINTICUATRO_H_MS;
    }
    return false;
  })) {
    return { id: 'mareado', texto: 'Un job necesita ayuda' };
  }

  // 7. Espera revisar
  if (encargos.some((e) => e.espera === 'revisar')) {
    return { id: 'revisando', texto: 'Falta que Claude revise' };
  }

  // 8. Espera integrar
  if (encargos.some((e) => e.espera === 'integrar')) {
    return { id: 'esperando', texto: 'Hace falta tu sí' };
  }

  // 9. Algún límite con usado >= 90
  const listaLimites = Array.isArray(limites) ? limites : [];
  if (listaLimites.some((l) => typeof l?.usado === 'number' && Number.isFinite(l.usado) && l.usado >= 90)) {
    return { id: 'cansado', texto: 'Queda poco límite' };
  }

  // 10. Última actividad hace más de 2 h
  let ultimaActividad = null;
  const considerar = (fecha) => {
    const ms = msDeFecha(fecha);
    if (ms !== null && (ultimaActividad === null || ms > ultimaActividad)) {
      ultimaActividad = ms;
    }
  };
  considerar(estado.mensaje?.fecha);
  considerar(estado.bitacora?.fecha);
  for (const e of encargos) {
    considerar(e.integrado);
    considerar(e.cerrado);
    considerar(e.creado);
  }
  if (ultimaActividad !== null && (ahora - ultimaActividad) > DOS_HORAS_MS) {
    return { id: 'dormido', texto: 'Descansando' };
  }

  // 11. Estado normal
  return { id: 'reposo', texto: 'Todo en orden' };
}

function normalizarEstadoId(id) {
  return id && Object.hasOwn(ESTADOS, id) ? id : 'reposo';
}

// Crea el canvas de Link animado a 12 FPS con putImageData y pausa automática fuera de vista.
export function crearPersonaje() {
  const consultaReducido = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  let reducido = Boolean(consultaReducido?.matches);

  let estadoObjetivo = 'reposo';
  let enEntrada = !reducido;
  let estadoActivo = enEntrada ? 'entrada' : estadoObjetivo;

  const canvas = el('canvas', {
    className: 'personaje-canvas',
    width: ANCHO,
    height: ALTO,
    role: 'img',
    'aria-label': `Link: ${ESTADOS[estadoActivo].nombre}`,
  });

  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  const imgData = ctx ? ctx.createImageData(ANCHO, ALTO) : null;

  let rafId = 0;
  let detenido = false;
  let inicioAnimMs = 0;
  let cuadroActual = 0;
  let ultimoCuadroDibujado = -1;
  let ultimoEstadoDibujado = '';
  let tabVisible = typeof document === 'undefined' ? true : !document.hidden;
  let enPantalla = true;
  let cursor = null;

  function actualizarEtiqueta(id) {
    const info = ESTADOS[normalizarEstadoId(id)];
    canvas.setAttribute('aria-label', `Link: ${info.nombre}`);
  }

  function calcularMira(ahora) {
    if (estadoActivo !== 'reposo' || !cursor) return undefined;
    if ((ahora - cursor.t) > ESPERA_CURSOR_MS) return undefined;
    if (typeof canvas.getBoundingClientRect !== 'function') return undefined;
    const rect = canvas.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return undefined;
    const cx = rect.left + rect.width * 0.54;
    const cy = rect.top + rect.height * 0.45;
    const escalaX = Math.max(rect.width * 0.4, 80);
    const escalaY = Math.max(rect.height * 0.5, 80);
    const dx = Math.max(-4.5, Math.min(4.5, ((cursor.x - cx) / escalaX) * 4.5));
    const dy = Math.max(-4.5, Math.min(4.5, ((cursor.y - cy) / escalaY) * 4.5));
    return [dx, dy];
  }

  function pintarCuadro(id, f, mira) {
    if (!ctx || !imgData) return;
    const datos = cuadro(id, f, mira ? { mira } : undefined);
    const out = imgData.data;
    for (let i = 0; i < datos.length; i++) {
      const rgba = PALETA_RGBA[datos[i]] || PALETA_RGBA[0];
      const o = i * 4;
      out[o] = rgba[0];
      out[o + 1] = rgba[1];
      out[o + 2] = rgba[2];
      out[o + 3] = rgba[3];
    }
    ctx.putImageData(imgData, 0, 0);
    ultimoEstadoDibujado = id;
    ultimoCuadroDibujado = f;
  }

  function dibujarFijo() {
    const id = normalizarEstadoId(estadoObjetivo);
    estadoActivo = id;
    actualizarEtiqueta(id);
    const f = CUADRO_FIJO[id] ?? 0;
    if (ultimoEstadoDibujado !== id || ultimoCuadroDibujado !== f) {
      pintarCuadro(id, f, undefined);
    }
  }

  function pausarBucle() {
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = 0;
  }

  function puedeAnimar() {
    return !detenido && !reducido && tabVisible && enPantalla && typeof requestAnimationFrame === 'function';
  }

  function paso(ahora) {
    rafId = 0;
    if (!puedeAnimar()) return;
    if (!inicioAnimMs) inicioAnimMs = ahora - (cuadroActual * 1000) / FPS;

    const f = Math.floor(((ahora - inicioAnimMs) * FPS) / 1000);
    if (enEntrada && f >= ESTADOS.entrada.n) {
      enEntrada = false;
      estadoActivo = estadoObjetivo;
      actualizarEtiqueta(estadoActivo);
      inicioAnimMs = ahora;
      cuadroActual = 0;
      pintarCuadro(estadoActivo, 0, calcularMira(ahora));
    } else if (f !== ultimoCuadroDibujado || estadoActivo !== ultimoEstadoDibujado) {
      cuadroActual = f;
      pintarCuadro(estadoActivo, f, calcularMira(ahora));
    }

    rafId = requestAnimationFrame(paso);
  }

  function asegurarBucle() {
    if (reducido) {
      pausarBucle();
      dibujarFijo();
      return;
    }
    if (!puedeAnimar()) {
      pausarBucle();
      return;
    }
    if (!rafId) {
      inicioAnimMs = 0;
      rafId = requestAnimationFrame(paso);
    }
  }

  function alMoverPuntero(e) {
    if (e.pointerType !== 'mouse') return;
    cursor = {
      x: e.clientX,
      y: e.clientY,
      t: typeof performance !== 'undefined' ? performance.now() : Date.now(),
    };
  }

  function alCambiarVisibilidad() {
    tabVisible = typeof document === 'undefined' ? true : !document.hidden;
    asegurarBucle();
  }

  function alCambiarMovimiento(e) {
    reducido = Boolean(e.matches);
    if (reducido) {
      enEntrada = false;
      estadoActivo = estadoObjetivo;
    }
    asegurarBucle();
  }

  let observador = null;
  if (typeof IntersectionObserver === 'function') {
    observador = new IntersectionObserver((entradas) => {
      const ultima = entradas.at(-1);
      if (!ultima) return;
      enPantalla = Boolean(ultima.isIntersecting);
      asegurarBucle();
    }, { threshold: 0 });
    observador.observe(canvas);
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', alMoverPuntero, { passive: true });
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', alCambiarVisibilidad);
  }
  if (consultaReducido?.addEventListener) {
    consultaReducido.addEventListener('change', alCambiarMovimiento);
  }

  // Primer dibujo inmediato para no mostrar el canvas vacío mientras arranca.
  if (reducido) {
    dibujarFijo();
  } else {
    pintarCuadro(estadoActivo, 0, undefined);
    asegurarBucle();
  }

  function fijar(id) {
    const nuevo = normalizarEstadoId(id);
    if (nuevo === estadoObjetivo) return;
    estadoObjetivo = nuevo;
    if (reducido) {
      dibujarFijo();
      return;
    }
    if (!enEntrada) {
      estadoActivo = nuevo;
      actualizarEtiqueta(nuevo);
      inicioAnimMs = 0;
      cuadroActual = 0;
      ultimoCuadroDibujado = -1;
      pintarCuadro(estadoActivo, 0, undefined);
      asegurarBucle();
    }
  }

  function detener() {
    detenido = true;
    pausarBucle();
    if (observador) {
      observador.disconnect();
      observador = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', alMoverPuntero);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', alCambiarVisibilidad);
    }
    if (consultaReducido?.removeEventListener) {
      consultaReducido.removeEventListener('change', alCambiarMovimiento);
    }
  }

  return {
    elemento: canvas,
    fijar,
    detener,
  };
}
