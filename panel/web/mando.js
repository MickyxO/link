// Vista de inicio: el saludo de Link, los límites de Claude y Gemini, lo que sigue y la actividad.
// Todo se arma con nodos (sin HTML en texto) y solo se redibuja la parte cuyos datos cambiaron.
import { el, svgEl, limpiar, crearIcono, crearInsigniaEstado } from './dom.js';
import { crearConsolaActividad } from './consola.js';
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

// ---------- Funciones puras (se prueban en pruebas/web.test.js) ----------

export function saludoPorHora(fecha = new Date()) {
  const h = fecha.getHours();
  if (h >= 5 && h < 12) return 'Buenos días';
  if (h >= 12 && h < 19) return 'Buenas tardes';
  return 'Buenas noches';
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
      nota: reiniciado ? 'Ya se reinició; Claude lo actualiza al volver' : `Anotado ${formatearRelativo(vistoClaude, ahoraMs).toLowerCase()}`,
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

// ---------- Emblema: tres capas de cristal verde ----------

function crearEmblema() {
  const chevron = (y, opacidad) => svgEl('path', {
    d: `M60 ${y} L100 ${y + 22} L60 ${y + 44} L20 ${y + 22} Z`,
    fill: 'url(#emb-cara)',
    stroke: 'url(#emb-borde)',
    'stroke-width': '2',
    'stroke-linejoin': 'round',
    opacity: String(opacidad),
  });
  return svgEl('svg', { className: 'inicio-emblema', viewBox: '0 0 120 120', 'aria-hidden': 'true', focusable: 'false' },
    svgEl('defs', {},
      svgEl('linearGradient', { id: 'emb-cara', x1: '0', y1: '0', x2: '1', y2: '1' },
        svgEl('stop', { offset: '0', 'stop-color': '#D9FF9E', 'stop-opacity': '0.55' }),
        svgEl('stop', { offset: '0.5', 'stop-color': '#3FBF7F', 'stop-opacity': '0.25' }),
        svgEl('stop', { offset: '1', 'stop-color': '#0B3B2A', 'stop-opacity': '0.65' }),
      ),
      svgEl('linearGradient', { id: 'emb-borde', x1: '0', y1: '0', x2: '1', y2: '0' },
        svgEl('stop', { offset: '0', 'stop-color': '#EFFFC8' }),
        svgEl('stop', { offset: '1', 'stop-color': '#5BE39A' }),
      ),
      svgEl('filter', { id: 'emb-brillo', x: '-50%', y: '-50%', width: '200%', height: '200%' },
        svgEl('feGaussianBlur', { stdDeviation: '3.5', result: 'b' }),
        svgEl('feMerge', {}, svgEl('feMergeNode', { in: 'b' }), svgEl('feMergeNode', { in: 'SourceGraphic' })),
      ),
    ),
    svgEl('g', { filter: 'url(#emb-brillo)' },
      chevron(58, 0.7),
      chevron(37, 0.88),
      chevron(16, 1),
    ),
  );
}

// ---------- Vista ----------

export function crearVistaMando({ abrirEncargo, abrirProyectoEnEncargos }) {
  const raiz = el('section', { className: 'vista-mando vista-inicio', 'aria-label': 'Inicio' });

  // Mensaje de Link: saludo corto, enfoque actual y lo que dejó anotado.
  const tituloSaludo = el('span', { className: 'inicio-saludo-hora' });
  const tituloEnfoque = el('span', { className: 'chip chip-acento' });
  const mensaje = el('p', { className: 'inicio-mensaje' });
  const firma = el('p', { className: 'inicio-firma' });
  const heroe = el('article', { className: 'tarjeta inicio-link', 'aria-label': 'Mensaje de Link' },
    el('div', { className: 'inicio-halo' }, crearEmblema()),
    el('div', { className: 'inicio-link-texto' },
      el('div', { className: 'inicio-link-arriba' },
        el('h1', { className: 'inicio-titulo' }, tituloSaludo),
        tituloEnfoque,
      ),
      mensaje,
      firma,
    ),
  );

  // Cifras clave.
  const crearCifra = (etiqueta) => {
    const valor = el('div', { className: 'cifra-valor cifras' });
    const detalle = el('div', { className: 'cifra-detalle cifras' });
    return { nodo: el('div', { className: 'cifra' }, el('div', { className: 'cifra-etiqueta', text: etiqueta }), valor, detalle), valor, detalle };
  };
  const cDelegado = crearCifra('Hecho por Gemini · 7 días');
  const cHoy = crearCifra('Tokens de salida hoy');
  const cPrimera = crearCifra('Aprobados a la primera');
  const seccionCifras = el('section', { className: 'tarjeta cifras-fila', 'aria-label': 'Resumen' }, cDelegado.nodo, cHoy.nodo, cPrimera.nodo);

  // Límites: Claude y Gemini, 5 horas y semana.
  const rejillaLimites = el('section', { className: 'limites-rejilla', 'aria-label': 'Límites de uso de Claude y Gemini' });

  // Pendientes, proyectos y sugerencias.
  const listaSigue = el('ul', { className: 'sigue-lista' });
  const listaIdeas = el('ul', { className: 'ideas-lista' });
  const listaProyectos = el('div', { className: 'proyectos-lista' });
  const cabecera = (id, icono, texto) => el('div', { className: 'tarjeta-cabecera' },
    el('span', { className: 'tarjeta-icono' }, crearIcono(icono)),
    el('h2', { id, className: 'tarjeta-titulo', text: texto }),
  );
  const tarjetaSigue = el('article', { className: 'tarjeta tarjeta-sigue', 'aria-labelledby': 'tit-sigue' }, cabecera('tit-sigue', 'reloj', 'Pendiente'), listaSigue);
  const tarjetaProyectos = el('article', { className: 'tarjeta tarjeta-proyectos', 'aria-labelledby': 'tit-proyectos' }, cabecera('tit-proyectos', 'enlace', 'Proyectos'), listaProyectos);
  const tarjetaIdeas = el('article', { className: 'tarjeta tarjeta-ideas', 'aria-labelledby': 'tit-ideas' }, cabecera('tit-ideas', 'chispa', 'Sugerencias de Link'), listaIdeas);

  // Último encargo con su actividad.
  const consola = crearConsolaActividad({ etiqueta: 'Actividad del encargo' });
  const tituloActividad = el('button', { type: 'button', className: 'boton-enlace actividad-encargo' });
  const insigniaActividad = el('span', { className: 'actividad-insignia' });
  let encargoConsolaId = null;
  tituloActividad.addEventListener('click', () => { if (encargoConsolaId) abrirEncargo(encargoConsolaId); });
  const tarjetaActividad = el('article', { className: 'tarjeta tarjeta-actividad', 'aria-labelledby': 'tit-actividad' },
    el('div', { className: 'actividad-cabecera' },
      cabecera('tit-actividad', 'pulso', 'Último encargo'),
      insigniaActividad,
    ),
    tituloActividad,
    consola.elemento,
  );

  raiz.append(heroe, seccionCifras, rejillaLimites, tarjetaSigue, tarjetaProyectos, tarjetaIdeas, tarjetaActividad);

  const firmas = {};
  const cambio = (clave, valor) => {
    const f = JSON.stringify(valor);
    if (firmas[clave] === f) return false;
    firmas[clave] = f;
    return true;
  };

  function pintarHeroe(estado, ahoraMs) {
    const b = estado?.bitacora || null;
    const hora = saludoPorHora(new Date(ahoraMs));
    if (!cambio('heroe', [hora, b?.mensaje, b?.enfoque, b?.fecha, Math.floor(ahoraMs / 60000)])) return;
    tituloSaludo.textContent = hora;
    tituloEnfoque.textContent = b?.enfoque ? `Enfoque: ${b.enfoque}` : 'Sin enfoque anotado';
    mensaje.textContent = b?.mensaje || 'Cuando trabajemos juntos, aquí te dejaré dónde nos quedamos y qué conviene hacer después.';
    firma.textContent = b?.fecha ? `— Link, ${formatearRelativo(b.fecha, ahoraMs).toLowerCase()}` : '';
    firma.hidden = !b?.fecha;
  }

  function pintarLimites(estado, ahoraMs) {
    const limites = construirLimites(estado, ahoraMs);
    if (!cambio('limites', [limites, Math.floor(ahoraMs / 60000)])) return;
    limpiar(rejillaLimites);
    for (const l of limites) {
      const nivel = nivelUso(l.usado);
      const falta = l.usado === null ? null : formatearFalta(l.reinicia, ahoraMs);
      const relleno = el('div', { className: 'medidor-relleno' });
      relleno.style.width = `${l.usado ?? 0}%`;
      rejillaLimites.append(el('article', {
        className: `medidor medidor-${nivel} medidor-${l.proveedor.toLowerCase()}`,
        'aria-label': `${l.proveedor}, ${l.nombre}: ${l.usado === null ? 'sin dato' : `${l.usado}% usado`}`,
      },
        el('div', { className: 'medidor-arriba' },
          el('span', { className: 'medidor-proveedor', text: l.proveedor }),
          el('span', { className: 'medidor-ventana', text: l.nombre }),
        ),
        el('div', { className: 'medidor-valor cifras' },
          el('span', { text: l.usado === null ? '—' : String(l.usado) }),
          l.usado === null ? false : el('small', { text: '% usado' }),
        ),
        el('div', { className: 'medidor-barra', 'aria-hidden': 'true' }, relleno),
        el('div', { className: 'medidor-pie' },
          falta ? el('span', { text: falta }) : false,
          el('span', { className: 'medidor-nota', text: l.nota }),
        ),
      ));
    }
  }

  function pintarCifras(estado, hoy) {
    const d = calcularDelegacion(estado?.consumo, hoy);
    const k = calcularResumenKpis(estado, hoy);
    if (!cambio('cifras', [d, k])) return;
    cDelegado.valor.textContent = d.porcentaje === null ? '—' : `${d.porcentaje}%`;
    cDelegado.detalle.textContent = `Gemini ${formatearCompacto(d.gemini)} · Claude ${formatearCompacto(d.claude)}`;
    cDelegado.detalle.title = `Tokens de salida en 7 días. Gemini: ${formatearEntero(d.gemini)}. Claude: ${formatearEntero(d.claude)}.`;
    cHoy.valor.textContent = formatearCompacto(d.claudeHoy + d.geminiHoy);
    cHoy.detalle.textContent = `Claude ${formatearCompacto(d.claudeHoy)} · Gemini ${formatearCompacto(d.geminiHoy)}`;
    cPrimera.valor.textContent = k.cerrados > 0 ? `${k.primera}/${k.cerrados}` : '—';
    cPrimera.detalle.textContent = k.cerrados > 0 ? `${k.claude} los tuvo que terminar Claude` : 'Sin encargos cerrados';
  }

  function pintarSigue(estado) {
    const avisos = Array.isArray(estado?.avisos) ? estado.avisos : [];
    const notas = Array.isArray(estado?.bitacora?.pendientes) ? estado.bitacora.pendientes : [];
    const ideas = Array.isArray(estado?.bitacora?.sugerencias) ? estado.bitacora.sugerencias : [];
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
            el('span', { className: 'sigue-texto', text: n }),
          ),
        ));
      }
      if (!avisos.length && !notas.length) listaSigue.append(el('li', { className: 'vacio', text: 'Nada quedó a la mitad.' }));
    }
    if (cambio('ideas', ideas)) {
      limpiar(listaIdeas);
      ideas.forEach((t, i) => listaIdeas.append(el('li', { className: 'idea' },
        el('span', { className: 'idea-num cifras', text: String(i + 1).padStart(2, '0') }),
        el('span', { text: t }),
      )));
      if (!ideas.length) listaIdeas.append(el('li', { className: 'vacio', text: 'Link anotará aquí sus sugerencias al terminar cada sesión.' }));
    }
  }

  function pintarProyectos(estado, ahoraMs) {
    const proyectos = Array.isArray(estado?.proyectos) ? estado.proyectos : [];
    if (!cambio('proyectos', [proyectos.map((p) => [p.id, p.nombre, p.encargos, p.ultimo]), Math.floor(ahoraMs / 60000)])) return;
    limpiar(listaProyectos);
    if (!proyectos.length) listaProyectos.append(el('p', { className: 'vacio', text: 'Sin proyectos registrados.' }));
    for (const p of proyectos) {
      const enc = p.encargos || {};
      listaProyectos.append(el('button', { type: 'button', className: 'proyecto-fila', onClick: () => abrirProyectoEnEncargos(p.id) },
        el('span', { className: 'proyecto-nombre', text: p.nombre }),
        el('span', { className: 'proyecto-ultimo', text: formatearRelativo(p.ultimo, ahoraMs) }),
        el('span', { className: 'proyecto-metricas cifras' },
          el('span', { className: enc.abiertos ? 'texto-ambar' : '', text: `${enc.abiertos || 0} abiertos` }),
          el('span', { text: `${enc.aprobados || 0} aprobados` }),
        ),
      ));
    }
  }

  function pintarActividad(estado) {
    const encargos = Array.isArray(estado?.encargos) ? estado.encargos : [];
    const objetivo = encargos.find((e) => e.vivo) || encargos[0] || null;
    encargoConsolaId = objetivo ? objetivo.id : null;
    if (!cambio('actividad', objetivo ? [objetivo.id, objetivo.titulo, objetivo.vivo, objetivo.estado] : null)) return;
    limpiar(insigniaActividad);
    if (!objetivo) {
      tituloActividad.hidden = true;
      consola.reiniciar(null, 'Sin encargos recientes.');
      return;
    }
    tituloActividad.hidden = false;
    tituloActividad.textContent = `${objetivo.id} · ${objetivo.titulo}`;
    const meta = infoEstado(objetivo.estado, objetivo.vivo);
    insigniaActividad.append(crearInsigniaEstado(meta.icono, objetivo.vivo ? 'En vivo' : meta.etiqueta, objetivo.vivo ? 'activo' : meta.tono));
  }

  function actualizar(estado) {
    const ahoraMs = Date.parse(estado?.ahora || '') || Date.now();
    const hoy = fechaLocalIso(new Date(ahoraMs));
    pintarHeroe(estado, ahoraMs);
    pintarLimites(estado, ahoraMs);
    pintarCifras(estado, hoy);
    pintarSigue(estado);
    pintarProyectos(estado, ahoraMs);
    pintarActividad(estado);
  }

  return {
    elemento: raiz,
    actualizar,
    tick() {},
    finalizarArranque() {},
    obtenerEncargoConsola: () => encargoConsolaId,
    consola,
  };
}
