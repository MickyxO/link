// Selección de animación de Link según el estado del panel y reproductor en canvas 8 bits.
import { el } from './dom.js';
import { ANCHO, ALTO, FPS, COLORES, ESTADOS, cuadro } from './personaje.js';

const ESPERA_CURSOR_MS = 4000;

const ETIQUETAS_DEFECTO = Object.freeze({
  reposo: 'Todo en orden',
  esperando: 'Hace falta tu sí',
  revisando: 'Claude está revisando',
  preparando: 'Preparando un job',
  trabajando: 'Trabajando',
  festejando: '¡Listo!',
  mareado: 'Algo necesita ayuda',
  cansado: 'Queda poco límite',
  dormido: 'Descansando',
});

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

// Función pura: unifica animación, etiqueta corta y texto del globo a partir de estado.mensaje.
export function elegirAnimacion(estado, { conectado = true, limites } = {}) {
  if (conectado === false) {
    return {
      id: 'mareado',
      texto: 'Sin conexión con el panel',
      mensaje: 'Perdí la conexión con el panel. Sigo intentando; si no vuelve, ábrelo otra vez con el ícono de Link.',
    };
  }
  if (!estado || typeof estado !== 'object') {
    return { id: 'reposo', texto: 'Conectando…', mensaje: null };
  }

  const m = estado.mensaje && typeof estado.mensaje === 'object' ? estado.mensaje : null;
  const animValida = m && typeof m.animacion === 'string' && Object.hasOwn(ETIQUETAS_DEFECTO, m.animacion)
    ? m.animacion
    : null;
  const msgTexto = typeof m?.mensaje === 'string' && m.mensaje.trim() ? m.mensaje : null;

  // 3. Si está en reposo o dormido (o no hay mensaje) y algún límite tiene usado >= 90 -> cansado.
  if (!m || !animValida || animValida === 'reposo' || animValida === 'dormido') {
    const listaLimites = Array.isArray(limites) ? limites : [];
    let peor = null;
    for (const l of listaLimites) {
      if (typeof l?.usado === 'number' && Number.isFinite(l.usado) && l.usado >= 90) {
        if (!peor || l.usado > peor.usado) peor = l;
      }
    }
    if (peor) {
      const proveedor = typeof peor.proveedor === 'string' && peor.proveedor.trim()
        ? peor.proveedor.trim()
        : 'Claude';
      const esSemanal = /seman|week/i.test(String(peor.nombre || ''));
      const ventanaTxt = esSemanal ? 'de su límite semanal' : 'de su límite de 5 horas';
      return {
        id: 'cansado',
        texto: 'Queda poco límite',
        mensaje: `Voy despacio: ${proveedor} ya usó ${Math.round(peor.usado)}% ${ventanaTxt}.`,
      };
    }
  }

  // 4. Animación válida en estado.mensaje
  if (animValida) {
    const etiqueta = typeof m.etiqueta === 'string' && m.etiqueta.trim()
      ? m.etiqueta
      : ETIQUETAS_DEFECTO[animValida];
    return {
      id: animValida,
      texto: etiqueta,
      mensaje: msgTexto,
    };
  }

  // 5. Respaldo normal
  return { id: 'reposo', texto: 'Todo en orden', mensaje: msgTexto };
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
