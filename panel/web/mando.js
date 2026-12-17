// Vista de inicio: el saludo de Link, los límites de Claude y Gemini, lo que sigue y la actividad.
// Todo se arma con nodos (sin HTML en texto) y solo se redibuja la parte cuyos datos cambiaron.
import { el, svgEl, limpiar, crearIcono, crearInsigniaEstado } from './dom.js';
import { crearConsolaActividad } from './consola.js';
import { resumirUltimoEncargo, crearBloqueAvance } from './avance.js';
import { elegirAnimacion, crearPersonaje } from './animacion.js';
import { crearPedido } from './pedido.js';
import {
  infoEstado,
  calcularResumenKpis,
  extraerCuotaGemini,
  formatearCompacto,
  formatearEntero,
  formatearRelativo,
  fechaLocalIso,
  sumarDias,
} from './util.js';

export { resumirUltimoEncargo };

// ---------- Funciones puras (se prueban en pruebas/web.test.js) ----------

const CLAVE_SALUDO_ANTERIOR = 'link.saludoAnterior';

export function saludoInformal({ nombre = null, fecha = new Date(), azar = Math.random, anterior = null } = {}) {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  const h = Number.isNaN(d.getTime()) ? new Date().getHours() : d.getHours();
  const limpio = typeof nombre === 'string' ? nombre.trim() : '';
  const candidatas = limpio
    ? [
      `¡Hola, ${limpio}!`,
      '¡Bienvenido de vuelta, jefe!',
      `¡Qué onda, ${limpio}!`,
      '¿Qué armamos hoy, jefe?',
      `¡Qué gusto verte, ${limpio}!`,
    ]
    : [
      '¡Hola!',
      '¡Bienvenido de vuelta, jefe!',
      '¿Qué armamos hoy, jefe?',
    ];

  if (h >= 5 && h < 12) {
    if (limpio) candidatas.push(`¡Arriba, ${limpio}!`);
    candidatas.push('¿Ya hubo café, jefe?');
  } else if (h >= 19 || h < 5) {
    candidatas.push('¿Desvelándonos, jefe?');
    if (limpio) candidatas.push(`Otra noche de chamba, ${limpio}`);
  }

  const opciones = anterior && candidatas.length > 1
    ? candidatas.filter((s) => s !== anterior)
    : candidatas;
  const lista = opciones.length > 0 ? opciones : candidatas;
  const r = Number(azar());
  const idx = Number.isFinite(r)
    ? Math.min(lista.length - 1, Math.max(0, Math.floor(r * lista.length)))
    : 0;
  return lista[idx];
}

export function formatearFalta(iso, ahoraMs = Date.now()) {
  const t = Date.parse(iso || '');
  if (Number.isNaN(t)) return null;
  const min = Math.round((t - ahoraMs) / 60000);
  if (min <= 0) return 'ya se reinició';
  if (min < 60) return `se reinicia en ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `se reinicia en ${h} h ${String(min % 60).padStart(2, '0')} min`;
  const d = Math.floor(h / 24);
  return `se reinicia en ${d} d ${h % 24} h`;
}

// Cuatro medidores con el porcentaje USADO, para que Claude y Gemini se lean igual.
export function construirLimites(estado, ahoraMs = Date.now()) {
  const vistoClaude = estado?.bitacora?.claude?.visto || null;
  const ventanas = Array.isArray(estado?.bitacora?.claude?.ventanas) ? estado.bitacora.claude.ventanas : [];
  const buscar = (re) => ventanas.find((w) => re.test(String(w?.nombre || '')));
  const deClaude = (w, nombre) => {
    if (!w || typeof w.usado !== 'number') {
      return { proveedor: 'Claude', nombre, usado: null, reinicia: null, nota: 'Claude aún no lo ha anotado' };
    }
    const reiniciado = Date.parse(w.reinicia || '') <= ahoraMs;
    return {
      proveedor: 'Claude',
      nombre,
      usado: reiniciado ? null : w.usado,
      reinicia: w.reinicia,
      nota: reiniciado ? 'Ya se reinició; pulsa Actualizar' : `Anotado ${formatearRelativo(vistoClaude, ahoraMs).toLowerCase()}`,
    };
  };
  const g = extraerCuotaGemini(estado?.cuota);
  const deGemini = (q, nombre) => (q
    ? { proveedor: 'Gemini', nombre, usado: Math.round(100 - q.restante), reinicia: q.reinicia, nota: 'En vivo desde Antigravity' }
    : { proveedor: 'Gemini', nombre, usado: null, reinicia: null, nota: estado?.cuota?.actualizada ? 'No disponible' : 'Consultando…' });
  return [
    deClaude(buscar(/5|five|hour/i), '5 horas'),
    deClaude(buscar(/week|seman/i), 'Semana'),
    deGemini(g.cincoHoras, '5 horas'),
    deGemini(g.semanal, 'Semana'),
  ];
}

// Cuánto del trabajo de salida hizo Gemini en los últimos 7 días: es lo que Link ahorra a Claude.
export function calcularDelegacion(consumo, hoy = fechaLocalIso()) {
  const desde = sumarDias(hoy, -6);
  let claude = 0;
  let gemini = 0;
  let claudeHoy = 0;
  let geminiHoy = 0;
  for (const f of Array.isArray(consumo) ? consumo : []) {
    if (!f?.fecha || f.fecha < desde || f.fecha > hoy) continue;
    const s = Number(f.salida) || 0;
    const esGemini = f.proveedor === 'gemini' || /^gemini/i.test(String(f.modelo || ''));
    if (esGemini) gemini += s; else claude += s;
    if (f.fecha === hoy) {
      if (esGemini) geminiHoy += s; else claudeHoy += s;
    }
  }
  const total = claude + gemini;
  return { claude, gemini, claudeHoy, geminiHoy, porcentaje: total > 0 ? Math.round((gemini / total) * 100) : null };
}

export function nivelUso(usado) {
  if (typeof usado !== 'number') return 'sin-dato';
  if (usado >= 90) return 'critico';
  if (usado >= 75) return 'alto';
  return 'normal';
}

export function formatearMinutosCortos(seg) {
  const s = Math.max(0, Math.round(Number(seg) || 0));
  if (s < 60) return '< 1 min';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h} h ${rm} min` : `${h} h`;
}

export function normalizarNota(nota, proyectos = []) {
  if (typeof nota === 'string') {
    const texto = nota.trim();
    return texto ? { texto, proyecto: null } : null;
  }
  if (!nota || typeof nota !== 'object' || Array.isArray(nota)) return null;
  const texto = typeof nota.texto === 'string' ? nota.texto.trim() : '';
  if (!texto) return null;
  const id = typeof nota.proyecto === 'string' ? nota.proyecto.trim() : '';
  if (!id) return { texto, proyecto: null };
  if (id === 'general') return { texto, proyecto: 'General' };
  const lista = Array.isArray(proyectos) ? proyectos : [];
  const p = lista.find((x) => x?.id === id);
  const nombre = typeof p?.nombre === 'string' && p.nombre.trim() ? p.nombre.trim() : id;
  return { texto, proyecto: nombre };
}


// ---------- Logos (trazos simples, solo para identificar a cada proveedor) ----------

function logoClaude() {
  const rayos = [];
  for (let i = 0; i < 12; i++) {
    const ang = (i * Math.PI) / 6;
    const largo = i % 2 ? 7 : 9.5;
    rayos.push(svgEl('line', {
      x1: String(12 + Math.cos(ang) * 2.2), y1: String(12 + Math.sin(ang) * 2.2),
      x2: String(12 + Math.cos(ang) * largo), y2: String(12 + Math.sin(ang) * largo),
    }));
  }
  return svgEl('svg', { className: 'uso-logo logo-claude', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
    svgEl('g', { stroke: '#D97757', 'stroke-width': '2.4', 'stroke-linecap': 'round' }, ...rayos));
}

function logoGemini() {
  return svgEl('svg', { className: 'uso-logo logo-gemini', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
    svgEl('defs', {},
      svgEl('linearGradient', { id: 'grad-gemini', x1: '0', y1: '0', x2: '1', y2: '1' },
        svgEl('stop', { offset: '0', 'stop-color': '#4A90F0' }),
        svgEl('stop', { offset: '0.55', 'stop-color': '#9B72F2' }),
        svgEl('stop', { offset: '1', 'stop-color': '#E06C8A' }),
      ),
    ),
    svgEl('path', { d: 'M12 1.5C12.6 7.4 16.6 11.4 22.5 12C16.6 12.6 12.6 16.6 12 22.5C11.4 16.6 7.4 12.6 1.5 12C7.4 11.4 11.4 7.4 12 1.5Z', fill: 'url(#grad-gemini)' }));
}

// ---------- Vista ----------

export function crearVistaMando({ abrirEncargo, abrirProyecto, abrirProyectoEnEncargos, alActualizarClaude }) {
  const raiz = el('section', { className: 'vista-mando vista-inicio', 'aria-label': 'Inicio' });

  // Mensaje de Link: personaje animado a la izquierda y globo de diálogo a la derecha.
  const personaje = crearPersonaje();
  const estadoPersonaje = el('p', { className: 'personaje-estado', text: 'Conectando…' });
  const tituloSaludo = el('span', { className: 'inicio-saludo-hora' });
  const tituloEnfoque = el('span', { className: 'chip chip-acento' });
  const mensaje = el('p', { className: 'inicio-mensaje' });
  const otrosEnMarchaEl = el('p', { className: 'inicio-otros-en-marcha' });
  otrosEnMarchaEl.hidden = true;
  const firma = el('p', { className: 'inicio-firma' });
  const heroe = el('article', { className: 'tarjeta inicio-link', 'aria-label': 'Mensaje de Link' },
    el('div', { className: 'personaje-zona' },
      personaje.elemento,
      estadoPersonaje,
    ),
    el('div', { className: 'globo inicio-link-texto' },
      el('div', { className: 'inicio-link-arriba' },
        el('h1', { className: 'inicio-titulo' }, tituloSaludo),
        tituloEnfoque,
      ),
      mensaje,
      otrosEnMarchaEl,
      firma,
    ),
  );

  const pedido = crearPedido();

  // Cifras clave.
  const crearCifra = (etiqueta) => {
    const valor = el('div', { className: 'cifra-valor cifras' });
    const detalle = el('div', { className: 'cifra-detalle cifras' });
    return { nodo: el('div', { className: 'cifra' }, el('div', { className: 'cifra-etiqueta', text: etiqueta }), valor, detalle), valor, detalle };
  };
  const cDelegado = crearCifra('Hecho por Gemini · 7 días');
  const cHoy = crearCifra('Tokens de salida hoy');
  const cPrimera = crearCifra('Gemini lo hizo bien a la primera');
  const seccionCifras = el('section', { className: 'tarjeta cifras-fila', 'aria-label': 'Resumen' }, cDelegado.nodo, cHoy.nodo, cPrimera.nodo);

  // Límites: Claude y Gemini, 5 horas y semana.
  const rejillaLimites = el('section', { className: 'limites-rejilla uso-rejilla', 'aria-label': 'Límites de uso de Claude y Gemini' });

  // Pendientes, proyectos y sugerencias.
  const listaSigue = el('ul', { className: 'sigue-lista' });
  const listaIdeas = el('ul', { className: 'ideas-lista' });
  const listaProyectos = el('div', { className: 'proyectos-lista' });
  const cabecera = (id, icono, texto, tono = 'acento') => el('div', { className: `tarjeta-cabecera tono-${tono}` },
    el('span', { className: 'tarjeta-icono' }, crearIcono(icono)),
    el('h2', { id, className: 'tarjeta-titulo', text: texto }),
  );
  const tarjetaSigue = el('article', { className: 'tarjeta tarjeta-sigue', 'aria-labelledby': 'tit-sigue' }, cabecera('tit-sigue', 'reloj', 'Pendiente', 'ambar'), listaSigue);
  const tarjetaProyectos = el('article', { className: 'tarjeta tarjeta-proyectos', 'aria-labelledby': 'tit-proyectos' }, cabecera('tit-proyectos', 'enlace', 'Proyectos', 'azul'), listaProyectos);
  const tarjetaIdeas = el('article', { className: 'tarjeta tarjeta-ideas', 'aria-labelledby': 'tit-ideas' }, cabecera('tit-ideas', 'chispa', 'Sugerencias de Link', 'violeta'), listaIdeas);

  // Último job con su actividad (o Jobs en marcha cuando hay 2 o más vivos).
  const consola = crearConsolaActividad({ etiqueta: 'Actividad del job' });
  const tituloTarjetaActividad = el('h2', { id: 'tit-actividad', className: 'tarjeta-titulo', text: 'Último job' });
  const cabeceraActividad = el('div', { className: 'tarjeta-cabecera tono-acento' },
    el('span', { className: 'tarjeta-icono' }, crearIcono('pulso')),
    tituloTarjetaActividad,
  );
  const listaVivos = el('ul', { className: 'actividad-vivos', 'aria-label': 'Jobs en marcha' });
  listaVivos.hidden = true;
  const tituloActividad = el('button', { type: 'button', className: 'boton-enlace actividad-encargo' });
  const insigniaActividad = el('span', { className: 'actividad-insignia' });
  let encargoConsolaId = null;
  let jobVivoElegidoId = null;
  let abiertoAutoPorId = null;
  let detalleResumen = null;
  tituloActividad.addEventListener('click', () => { if (encargoConsolaId) abrirEncargo(encargoConsolaId); });
  const bloqueAvance = crearBloqueAvance();
  const detallePasos = el('details', { className: 'encargo-pasos' },
    el('summary', { text: 'Ver paso a paso lo que hizo Gemini' }),
    el('p', { className: 'encargo-leyenda', text: 'Cada línea es una acción de Gemini: «Leyó» abrió un archivo, «Creó» o «Editó» cambió código y «Ejecutó» corrió un comando (por ejemplo las pruebas). #1 es el primer intento y #2 una corrección.' }),
    consola.elemento,
  );
  const tarjetaActividad = el('article', { className: 'tarjeta tarjeta-actividad', 'aria-labelledby': 'tit-actividad' },
    el('div', { className: 'actividad-cabecera' },
      cabeceraActividad,
      insigniaActividad,
    ),
    listaVivos,
    tituloActividad,
    bloqueAvance.elemento,
    detallePasos,
  );

  raiz.append(heroe, pedido.elemento, seccionCifras, rejillaLimites, tarjetaSigue, tarjetaProyectos, tarjetaIdeas, tarjetaActividad);

  let ultimoEstadoLocal = null;
  let ultimoAhoraMs = Date.now();
  let consultandoLimites = false;
  let errorLimites = null;
  let saludoElegido = null;

  const firmas = {};
  const cambio = (clave, valor) => {
    const f = JSON.stringify(valor);
    if (firmas[clave] === f) return false;
    firmas[clave] = f;
    return true;
  };

  async function actualizarLimitesClaude() {
    if (consultandoLimites) return;
    consultandoLimites = true;
    errorLimites = null;
    pintarLimites(ultimoEstadoLocal, ultimoAhoraMs);
    let actualizado = false;
    try {
      const r = await fetch('/api/claude/limites', {
        method: 'POST',
        headers: { 'X-Link': '1' },
      });
      const datos = await r.json().catch(() => ({}));
      if (!r.ok || !datos?.ok || !datos?.claude) {
        errorLimites = datos?.error || 'No se pudieron consultar los límites de Claude.';
      } else {
        errorLimites = null;
        actualizado = true;
        if (ultimoEstadoLocal) {
          ultimoEstadoLocal = {
            ...ultimoEstadoLocal,
            bitacora: { ...(ultimoEstadoLocal.bitacora || {}), claude: datos.claude },
          };
        }
        alActualizarClaude?.(datos.claude);
      }
    } catch {
      errorLimites = 'Sin conexión con el panel.';
    } finally {
      consultandoLimites = false;
      pintarLimites(ultimoEstadoLocal, actualizado ? Date.now() : ultimoAhoraMs);
    }
  }

  function elegirSaludoUnaVez(estado, ahoraMs) {
    if (saludoElegido !== null) return saludoElegido;
    if (!estado || typeof estado !== 'object') return '';
    let anterior = null;
    try {
      if (typeof localStorage !== 'undefined') anterior = localStorage.getItem(CLAVE_SALUDO_ANTERIOR);
    } catch { /* sin localStorage */ }
    saludoElegido = saludoInformal({
      nombre: estado.usuario?.nombre ?? null,
      fecha: new Date(ahoraMs),
      anterior,
    });
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(CLAVE_SALUDO_ANTERIOR, saludoElegido);
    } catch { /* sin localStorage */ }
    return saludoElegido;
  }

  function pintarHeroe(estado, ahoraMs, anim, conectado) {
    const m = estado?.mensaje && typeof estado.mensaje === 'object' ? estado.mensaje : null;
    const esPropio = conectado === false || (anim.id === 'cansado' && m?.animacion !== 'cansado');
    const textoBienvenida = 'Cuando trabajemos juntos, aquí te dejaré dónde nos quedamos y qué conviene hacer después.';
    const textoGlobo = anim.mensaje ?? textoBienvenida;
    const otrosEnMarcha = !esPropio && Number.isInteger(m?.otrosEnMarcha) && m.otrosEnMarcha > 0 ? m.otrosEnMarcha : 0;
    const saludo = elegirSaludoUnaVez(estado, ahoraMs);
    if (!cambio('heroe', [saludo, anim.id, anim.texto, textoGlobo, otrosEnMarcha, esPropio, m?.enfoque, m?.fecha, Boolean(m?.automatico), Math.floor(ahoraMs / 60000)])) return;
    tituloSaludo.textContent = saludo;
    mensaje.textContent = textoGlobo;
    if (otrosEnMarcha > 0) {
      otrosEnMarchaEl.textContent = otrosEnMarcha === 1 ? 'y 1 job más en marcha' : `y ${otrosEnMarcha} jobs más en marcha`;
      otrosEnMarchaEl.hidden = false;
    } else {
      otrosEnMarchaEl.textContent = '';
      otrosEnMarchaEl.hidden = true;
    }
    if (esPropio) {
      tituloEnfoque.textContent = '';
      tituloEnfoque.hidden = true;
      firma.textContent = '';
      firma.hidden = true;
    } else {
      tituloEnfoque.hidden = false;
      tituloEnfoque.textContent = m?.enfoque ? (m.automatico ? m.enfoque : `Enfoque: ${m.enfoque}`) : 'Sin enfoque anotado';
      firma.textContent = m?.fecha ? `— Link, ${formatearRelativo(m.fecha, ahoraMs).toLowerCase()}` : '';
      firma.hidden = !m?.fecha;
    }
  }

  function pintarLimites(estado, ahoraMs) {
    const limites = construirLimites(estado, ahoraMs);
    const plan = estado?.bitacora?.claude?.plan || null;
    if (!cambio('limites', [limites, plan, consultandoLimites, errorLimites, Math.floor(ahoraMs / 60000)])) return;
    const teniaFocoBoton = typeof document !== 'undefined' && document.activeElement?.dataset?.accion === 'actualizar-claude';
    limpiar(rejillaLimites);
    for (const proveedor of ['Claude', 'Gemini']) {
      const ventanas = limites.filter((l) => l.proveedor === proveedor);
      const nota = ventanas.find((l) => l.usado !== null)?.nota || ventanas[0]?.nota || '';
      const filas = ventanas.map((l) => {
        const nivel = nivelUso(l.usado);
        const falta = l.usado === null ? null : formatearFalta(l.reinicia, ahoraMs);
        const relleno = el('div', { className: 'medidor-relleno' });
        relleno.style.width = `${l.usado ?? 0}%`;
        return el('div', {
          className: `uso-fila medidor-${nivel}`,
          'aria-label': `${proveedor}, ${l.nombre}: ${l.usado === null ? 'sin dato' : `${l.usado}% usado`}`,
        },
          el('div', { className: 'uso-fila-arriba' },
            el('span', { className: 'uso-ventana', text: l.nombre === 'Semana' ? 'Semana' : 'Últimas 5 horas' }),
            el('span', { className: 'uso-valor cifras' },
              el('strong', { text: l.usado === null ? '—' : `${l.usado}%` }),
              l.usado === null ? false : el('small', { text: 'usado' }),
            ),
          ),
          el('div', { className: 'medidor-barra', 'aria-hidden': 'true' }, relleno),
          el('div', { className: 'uso-reinicio', text: falta || (l.usado === null ? l.nota : '') }),
        );
      });
      const pie = proveedor === 'Claude'
        ? el('div', { className: 'uso-pie' },
          el('div', { className: 'uso-pie-fila' },
            el('p', { className: 'uso-nota', text: nota }),
            el('div', { className: 'uso-accion' },
              el('span', { className: 'uso-ayuda', text: 'No gasta tokens' }),
              el('button', {
                type: 'button',
                className: 'boton-secundario uso-boton-actualizar',
                'aria-disabled': consultandoLimites ? 'true' : false,
                dataset: { accion: 'actualizar-claude' },
                title: 'No gasta tokens',
                onClick: actualizarLimitesClaude,
              },
                crearIcono('refrescar', consultandoLimites ? 'icono-girando' : ''),
                el('span', { text: consultandoLimites ? 'Consultando…' : 'Actualizar' }),
              ),
            ),
          ),
          errorLimites ? el('p', { className: 'uso-error', role: 'status', text: errorLimites }) : false,
        )
        : el('p', { className: 'uso-nota', text: nota });

      rejillaLimites.append(el('article', { className: `tarjeta uso-tarjeta uso-${proveedor.toLowerCase()}` },
        el('div', { className: 'uso-cabecera' },
          proveedor === 'Claude' ? logoClaude() : logoGemini(),
          el('div', { className: 'uso-titulos' },
            el('h2', { className: 'uso-nombre', text: proveedor }),
            el('span', { className: 'uso-sub', text: proveedor === 'Claude' ? 'Planea y revisa' : 'Programa los jobs' }),
          ),
          proveedor === 'Claude' && plan ? el('span', { className: 'chip', text: `Plan ${plan}` }) : el('span', { className: 'chip', text: 'Antigravity' }),
        ),
        el('div', { className: 'uso-filas' }, ...filas),
        pie,
      ));
    }
    if (teniaFocoBoton) {
      const btn = rejillaLimites.querySelector('button[data-accion="actualizar-claude"]');
      if (btn) btn.focus({ preventScroll: true });
    }
  }


  function pintarCifras(estado, hoy) {
    const d = calcularDelegacion(estado?.consumo, hoy);
    const k = calcularResumenKpis(estado, hoy);
    if (!cambio('cifras', [d, k])) return;
    cDelegado.valor.textContent = d.porcentaje === null ? '—' : `${d.porcentaje}%`;
    cDelegado.detalle.textContent = `Gemini ${formatearCompacto(d.gemini)}\nClaude ${formatearCompacto(d.claude)}`;
    cDelegado.detalle.title = `Tokens de salida en 7 días. Gemini: ${formatearEntero(d.gemini)}. Claude: ${formatearEntero(d.claude)}.`;
    cHoy.valor.textContent = formatearCompacto(d.claudeHoy + d.geminiHoy);
    cHoy.detalle.textContent = `Claude ${formatearCompacto(d.claudeHoy)}\nGemini ${formatearCompacto(d.geminiHoy)}`;
    cPrimera.valor.textContent = k.cerrados > 0 ? `${k.primera} de ${k.cerrados}` : '—';
    {
      const corregidos = Math.max(0, k.cerrados - k.primera - k.claude);
      const partes = [];
      if (corregidos) partes.push(`${corregidos} ${corregidos > 1 ? 'necesitaron' : 'necesitó'} que Claude pidiera correcciones`);
      partes.push(k.claude ? `${k.claude} ${k.claude > 1 ? 'los terminó' : 'lo terminó'} Claude` : 'Claude no tuvo que terminar ninguno');
      cPrimera.detalle.textContent = k.cerrados > 0 ? `${partes.join('. ')}.` : 'Aún no hay jobs terminados';
      cPrimera.nodo.title = 'De los jobs terminados, cuántos aprobó Claude sin pedirle a Gemini ninguna corrección.';
    }
  }

  function pintarSigue(estado) {
    const proyectos = Array.isArray(estado?.proyectos) ? estado.proyectos : [];
    const avisos = Array.isArray(estado?.avisos) ? estado.avisos : [];
    const notas = (Array.isArray(estado?.bitacora?.pendientes) ? estado.bitacora.pendientes : [])
      .map((n) => normalizarNota(n, proyectos))
      .filter(Boolean);
    const ideas = (Array.isArray(estado?.bitacora?.sugerencias) ? estado.bitacora.sugerencias : [])
      .map((n) => normalizarNota(n, proyectos))
      .filter(Boolean);
    if (cambio('sigue', [avisos, notas])) {
      limpiar(listaSigue);
      for (const a of avisos) {
        const tono = a.tipo === 'trabajando' ? 'vivo' : 'espera';
        listaSigue.append(el('li', {},
          el('button', { type: 'button', className: `sigue-item sigue-${tono}`, onClick: () => abrirEncargo(a.encargo) },
            el('span', { className: 'sigue-punto', 'aria-hidden': 'true' }),
            el('span', { className: 'sigue-texto' },
              el('span', { text: a.texto }),
              el('small', { text: `${a.proyecto} · ${a.encargo}` }),
            ),
            crearIcono('flecha', 'sigue-flecha'),
          ),
        ));
      }
      for (const n of notas) {
        listaSigue.append(el('li', {},
          el('div', { className: 'sigue-item sigue-nota' },
            el('span', { className: 'sigue-punto', 'aria-hidden': 'true' }),
            el('span', { className: 'sigue-texto' },
              el('span', { text: n.texto }),
              n.proyecto ? el('small', { text: n.proyecto }) : false,
            ),
          ),
        ));
      }
      if (!avisos.length && !notas.length) listaSigue.append(el('li', { className: 'vacio', text: 'No hay nada pendiente.' }));
    }
    if (cambio('ideas', ideas)) {
      limpiar(listaIdeas);
      ideas.forEach((n, i) => listaIdeas.append(el('li', { className: 'idea' },
        el('span', { className: 'idea-num cifras', text: String(i + 1).padStart(2, '0') }),
        el('span', { className: 'sigue-texto' },
          el('span', { text: n.texto }),
          n.proyecto ? el('small', { text: n.proyecto }) : false,
        ),
      )));
      if (!ideas.length) listaIdeas.append(el('li', { className: 'vacio', text: 'Aquí te dejaré mis sugerencias cuando terminemos algo.' }));
    }
  }

  function pintarProyectos(estado, ahoraMs) {
    const proyectos = Array.isArray(estado?.proyectos) ? estado.proyectos : [];
    if (!cambio('proyectos', [proyectos.map((p) => [p.id, p.nombre, p.encargos, p.ultimo]), Math.floor(ahoraMs / 60000)])) return;
    limpiar(listaProyectos);
    if (!proyectos.length) listaProyectos.append(el('p', { className: 'vacio', text: 'Sin proyectos registrados.' }));
    for (const p of proyectos) {
      const enc = p.encargos || {};
      const abiertos = enc.abiertos || 0;
      const aprobados = enc.aprobados || 0;
      listaProyectos.append(el('button', { type: 'button', className: 'proyecto-fila', onClick: () => (abrirProyecto || abrirProyectoEnEncargos)(p.id) },
        el('span', { className: 'proyecto-nombre', text: p.nombre }),
        el('span', { className: 'proyecto-ultimo', text: formatearRelativo(p.ultimo, ahoraMs) }),
        el('span', { className: 'proyecto-metricas cifras' },
          el('span', { className: abiertos ? 'texto-ambar' : '', text: `${abiertos} ${abiertos === 1 ? 'abierto' : 'abiertos'}` }),
          el('span', { text: `${aprobados} ${aprobados === 1 ? 'aprobado' : 'aprobados'}` }),
        ),
      ));
    }
  }

  function pintarActividad(estado) {
    const encargos = Array.isArray(estado?.encargos) ? estado.encargos : [];
    const proyectos = Array.isArray(estado?.proyectos) ? estado.proyectos : [];
    const nombreProyecto = (id) => proyectos.find((p) => p?.id === id)?.nombre || id || '';
    const vivos = encargos
      .filter((e) => e?.vivo)
      .sort((a, b) => (b.creado || '').localeCompare(a.creado || '') || String(b.id || '').localeCompare(String(a.id || '')));
    const hayVariosVivos = vivos.length >= 2;

    let objetivo = null;
    if (hayVariosVivos) {
      objetivo = vivos.find((e) => e.id === jobVivoElegidoId) || vivos[0];
      jobVivoElegidoId = objetivo.id;
    } else {
      jobVivoElegidoId = null;
      objetivo = vivos[0] || encargos[0] || null;
    }

    const anteriorId = encargoConsolaId;
    encargoConsolaId = objetivo ? objetivo.id : null;

    if (hayVariosVivos) {
      const filasDatos = vivos.map((e) => {
        const resumen = resumirUltimoEncargo(e, { vivo: true, avance: e.avance || null });
        const correcciones = Number(e.correcciones) || 0;
        const mCorr = /^correccion-(\d+)$/.exec(String(e.avance?.clase || ''));
        const numCorreccion = mCorr ? Number(mCorr[1]) : correcciones;
        const quien = numCorreccion > 0 ? 'Gemini está afinando detalles' : 'Gemini está chambeando';
        const tiempoTxt = formatearMinutosCortos(e.segundos);
        const detalleDer = numCorreccion > 0 ? `Corrección ${numCorreccion} · ${tiempoTxt}` : tiempoTxt;
        const etapas = (resumen?.etapas || []).map((et) => et.estado);
        return {
          id: e.id,
          titulo: e.titulo || e.id,
          meta: `${nombreProyecto(e.proyecto)} · ${e.id}`,
          quien,
          detalleDer,
          etapas,
          activo: e.id === objetivo.id,
        };
      });
      if (cambio('actividad-vivos', filasDatos)) {
        const focoId = typeof document !== 'undefined' ? document.activeElement?.dataset?.vivoJobId : null;
        listaVivos.hidden = false;
        limpiar(listaVivos);
        for (const f of filasDatos) {
          const btn = el('button', {
            type: 'button',
            className: `vivo-fila${f.activo ? ' vivo-fila-activa' : ''}`,
            'aria-pressed': f.activo ? 'true' : 'false',
            dataset: { vivoJobId: f.id },
            onClick: () => {
              if (jobVivoElegidoId === f.id) return;
              jobVivoElegidoId = f.id;
              pintarActividad(ultimoEstadoLocal);
            },
          },
          el('span', { className: 'vivo-fila-arriba' },
            el('span', { className: 'vivo-fila-izq' },
              el('span', { className: 'vivo-punto', 'aria-hidden': 'true' }),
              el('span', { className: 'vivo-fila-info' },
                el('span', { className: 'vivo-titulo', text: f.titulo }),
                el('span', { className: 'vivo-meta', text: f.meta }),
              ),
            ),
            el('span', { className: 'vivo-fila-der' },
              el('span', { className: 'vivo-estado', text: f.quien }),
              el('span', { className: 'vivo-tiempo cifras', text: f.detalleDer }),
            ),
          ),
          el('span', { className: 'vivo-barra', 'aria-hidden': 'true' },
            ...f.etapas.map((st) => el('span', { className: `vivo-tramo vivo-tramo-${st}` })),
          ));
          listaVivos.append(el('li', {}, btn));
        }
        if (focoId) {
          const btnFoco = listaVivos.querySelector?.(`button[data-vivo-job-id="${focoId}"]`);
          if (btnFoco) btnFoco.focus?.({ preventScroll: true });
        }
      }
    } else if (cambio('actividad-vivos', null)) {
      listaVivos.hidden = true;
      limpiar(listaVivos);
    }

    const cambioCabecera = cambio('actividad', objetivo
      ? [objetivo.id, objetivo.titulo, objetivo.vivo, objetivo.estado, objetivo.correcciones, hayVariosVivos, vivos.length]
      : [null, hayVariosVivos, vivos.length]);

    if (cambioCabecera) {
      tituloTarjetaActividad.textContent = hayVariosVivos ? 'Jobs en marcha' : 'Último job';
      limpiar(insigniaActividad);
      if (!objetivo) {
        tituloActividad.hidden = true;
        detalleResumen = null;
        bloqueAvance.limpiar();
        consola.reiniciar(null, 'Sin jobs recientes.');
        return;
      }
      if (anteriorId && anteriorId !== objetivo.id) {
        consola.reiniciar(null, 'Cargando actividad…');
      }
      if (detalleResumen?.id !== objetivo.id) detalleResumen = null;
      tituloActividad.hidden = false;
      tituloActividad.textContent = `${objetivo.titulo} · ${objetivo.id}`;
      tituloActividad.title = 'Abrir el job completo';
      if (hayVariosVivos) {
        insigniaActividad.append(crearInsigniaEstado('pulso', `${vivos.length} en vivo`, 'activo'));
      } else {
        const meta = infoEstado(objetivo.estado, objetivo.vivo);
        insigniaActividad.append(crearInsigniaEstado(meta.icono, objetivo.vivo ? 'En vivo' : meta.etiqueta, objetivo.vivo ? 'activo' : meta.tono));
      }
      if (objetivo.vivo && abiertoAutoPorId !== objetivo.id) {
        abiertoAutoPorId = objetivo.id;
        detallePasos.open = true;
      }
      if (objetivo.vivo) {
        const base = detalleResumen?.id === objetivo.id ? detalleResumen : objetivo;
        bloqueAvance.actualizar(resumirUltimoEncargo(base, { vivo: true, avance: objetivo.avance || null }));
      }
      cargarResumen(objetivo);
      return;
    }

    if (objetivo?.vivo && cambio('actividad-vivo', [objetivo.id, objetivo.avance || null])) {
      const base = detalleResumen?.id === objetivo.id ? detalleResumen : objetivo;
      bloqueAvance.actualizar(resumirUltimoEncargo(base, { vivo: true, avance: objetivo.avance || null }));
    }
  }

  let pedidoResumen = 0;
  async function cargarResumen(objetivo) {
    const n = ++pedidoResumen;
    let detalle = null;
    try {
      const r = await fetch(`/api/encargos/${encodeURIComponent(objetivo.id)}`, { cache: 'no-store' });
      if (r.ok) detalle = await r.json();
    } catch { /* sin conexión: se queda el resumen anterior */ }
    if (n !== pedidoResumen) return;
    if (detalle) detalleResumen = detalle;
    const fuente = detalle || objetivo;
    const avance = objetivo.vivo ? (objetivo.avance || detalle?.avance || null) : null;
    bloqueAvance.actualizar(resumirUltimoEncargo(fuente, { vivo: objetivo.vivo, avance }));
  }

  function actualizar(estado, { conectado = true } = {}) {
    ultimoEstadoLocal = estado;
    const ahoraMs = Date.parse(estado?.ahora || '') || Date.now();
    ultimoAhoraMs = ahoraMs;
    const hoy = fechaLocalIso(new Date(ahoraMs));
    const limites = construirLimites(estado, ahoraMs);
    const anim = elegirAnimacion(estado, { conectado, ahoraMs, limites });
    personaje.fijar(anim.id);
    if (estadoPersonaje.textContent !== anim.texto) {
      estadoPersonaje.textContent = anim.texto;
    }
    pintarHeroe(estado, ahoraMs, anim, conectado);
    pintarLimites(estado, ahoraMs);
    pintarCifras(estado, hoy);
    pedido.actualizar(estado?.proyectos);
    pintarSigue(estado);
    pintarProyectos(estado, ahoraMs);
    pintarActividad(estado);
  }

  return {
    elemento: raiz,
    actualizar,
    tick() {
      bloqueAvance.tick();
    },
    finalizarArranque() {},
    obtenerEncargoConsola: () => encargoConsolaId,
    consola,
  };
}
