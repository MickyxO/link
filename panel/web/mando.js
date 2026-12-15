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

// Traduce un encargo a una historia corta: etapas, qué hizo Gemini, qué archivos tocó y si pasó las pruebas.
const ETAPAS = ['Encargado', 'Gemini programa', 'Claude revisa', 'Aprobado', 'Integrado'];
const ETAPA_DE = {
  'fallo-preparacion': 0, preparando: 0, trabajando: 1, interrumpido: 1, 'por-revisar': 2, revisado: 2,
  claude: 2, aprobado: 3, integrado: 4, descartado: 2,
};

const duracion = (seg) => {
  const s = Math.max(0, Math.round(Number(seg) || 0));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export function resumirUltimoEncargo(d, { vivo = false } = {}) {
  if (!d) return null;
  const ejec = Array.isArray(d.ejecuciones) ? d.ejecuciones : [];
  const revision = Array.isArray(d.revisiones) ? d.revisiones.at(-1) : null;
  const segundos = ejec.reduce((t, r) => t + (Number(r?.segundos) || 0), 0);
  const modelo = ejec.at(-1)?.modelo || d.modeloInicial || 'Gemini';
  const correcciones = Number(d.correcciones) || 0;
  const actual = ETAPA_DE[d.estado] ?? 0;
  const nPruebas = revision?.verificaciones?.length || 0;
  const QUIEN = ['Claude escribe el pedido', 'Gemini escribe el código', 'Claude revisa y prueba', 'Claude da el visto bueno', 'Se copia a tu proyecto'];
  const HECHO = [
    'Pedido listo',
    `Tardó ${duracion(segundos)}`,
    nPruebas ? `${nPruebas} ${nPruebas > 1 ? 'comprobaciones' : 'comprobación'}` : 'Revisado',
    correcciones === 0 ? 'A la primera' : `Tras ${correcciones} ${correcciones > 1 ? 'correcciones' : 'corrección'}`,
    'Ya está en el proyecto',
  ];
  const AHORA = ['Preparando', 'Programando ahora', 'Revisando ahora', 'Espera tu sí', 'Integrando'];
  const etapas = ETAPAS.map((nombre, i) => {
    const estado = d.estado === 'descartado' && i === 2 ? 'fallo'
      : i < actual ? 'hecho' : i === actual ? (d.estado === 'integrado' ? 'hecho' : 'actual') : 'pendiente';
    const detalle = estado === 'hecho' ? HECHO[i] : estado === 'actual' ? AHORA[i] : estado === 'fallo' ? 'Descartado' : 'Pendiente';
    return { nombre: i === 2 && d.estado === 'claude' ? 'Lo termina Claude' : nombre, estado, detalle, quien: QUIEN[i] };
  });
  const hechas = etapas.filter((e) => e.estado === 'hecho').length;

  let frase;
  if (vivo || d.estado === 'trabajando') frase = `Gemini (${modelo}) está programando ahora mismo; lleva ${duracion(segundos)}.`;
  else if (d.estado === 'interrumpido') frase = `Gemini se detuvo a la mitad tras ${duracion(segundos)}. Se puede continuar.`;
  else if (d.estado === 'descartado') frase = 'Claude lo descartó: el resultado no servía.';
  else if (d.estado === 'fallo-preparacion') frase = 'No se pudo preparar la copia del proyecto para trabajar.';
  else {
    const intento = correcciones === 0 ? 'a la primera' : `con ${correcciones} ${correcciones > 1 ? 'correcciones' : 'corrección'} de Claude`;
    const cierre = {
      'por-revisar': 'Falta que Claude lo revise.',
      revisado: 'Claude lo revisó y falta su veredicto.',
      claude: 'Gemini no lo logró en dos intentos: lo termina Claude.',
      aprobado: 'Claude lo aprobó; falta tu sí para integrarlo al proyecto.',
      integrado: 'Claude lo aprobó y ya está integrado en el proyecto.',
    }[d.estado] || '';
    frase = `Gemini (${modelo}) trabajó ${duracion(segundos)} y lo entregó ${intento}. ${cierre}`.trim();
  }

  const NOMBRE = { A: 'nuevo', M: 'modificado', D: 'borrado', R: 'renombrado' };
  const archivos = (revision?.archivos || []).map((a) => ({ archivo: a.archivo, cambio: NOMBRE[a.estado?.[0]] || 'cambiado' }));
  const pruebas = (revision?.verificaciones || []).map((v) => ({
    nombre: v.nombre,
    estado: v.ok ? 'pasa' : v.pasabaAntes === false ? 'ya-fallaba' : 'falla',
  }));
  return { frase, etapas, hechas, archivos, pruebas, segundos };
}

export function nivelUso(usado) {
  if (typeof usado !== 'number') return 'sin-dato';
  if (usado >= 90) return 'critico';
  if (usado >= 75) return 'alto';
  return 'normal';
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

export function crearVistaMando({ abrirEncargo, abrirProyecto, abrirProyectoEnEncargos }) {
  const raiz = el('section', { className: 'vista-mando vista-inicio', 'aria-label': 'Inicio' });

  // Mensaje de Link: saludo corto, enfoque actual y lo que dejó anotado.
  const tituloSaludo = el('span', { className: 'inicio-saludo-hora' });
  const tituloEnfoque = el('span', { className: 'chip chip-acento' });
  const mensaje = el('p', { className: 'inicio-mensaje' });
  const firma = el('p', { className: 'inicio-firma' });
  const heroe = el('article', { className: 'tarjeta inicio-link', 'aria-label': 'Mensaje de Link' },
    el('div', { className: 'inicio-halo' }, el('img', { className: 'inicio-emblema', src: '/icono-192.png', alt: '' })),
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
  const cPrimera = crearCifra('Gemini lo hizo bien a la primera');
  const seccionCifras = el('section', { className: 'tarjeta cifras-fila', 'aria-label': 'Resumen' }, cDelegado.nodo, cHoy.nodo, cPrimera.nodo);

  // Límites: Claude y Gemini, 5 horas y semana.
  const rejillaLimites = el('section', { className: 'limites-rejilla uso-rejilla', 'aria-label': 'Límites de uso de Claude y Gemini' });

  // Pendientes, proyectos y sugerencias.
  const listaSigue = el('ul', { className: 'sigue-lista' });
  const listaIdeas = el('ul', { className: 'ideas-lista' });
  const listaProyectos = el('div', { className: 'proyectos-lista' });
  const cabecera = (id, icono, texto, tono = 'verde') => el('div', { className: `tarjeta-cabecera tono-${tono}` },
    el('span', { className: 'tarjeta-icono' }, crearIcono(icono)),
    el('h2', { id, className: 'tarjeta-titulo', text: texto }),
  );
  const tarjetaSigue = el('article', { className: 'tarjeta tarjeta-sigue', 'aria-labelledby': 'tit-sigue' }, cabecera('tit-sigue', 'reloj', 'Pendiente', 'ambar'), listaSigue);
  const tarjetaProyectos = el('article', { className: 'tarjeta tarjeta-proyectos', 'aria-labelledby': 'tit-proyectos' }, cabecera('tit-proyectos', 'enlace', 'Proyectos', 'azul'), listaProyectos);
  const tarjetaIdeas = el('article', { className: 'tarjeta tarjeta-ideas', 'aria-labelledby': 'tit-ideas' }, cabecera('tit-ideas', 'chispa', 'Sugerencias de Link', 'violeta'), listaIdeas);

  // Último encargo con su actividad.
  const consola = crearConsolaActividad({ etiqueta: 'Actividad del encargo' });
  const tituloActividad = el('button', { type: 'button', className: 'boton-enlace actividad-encargo' });
  const insigniaActividad = el('span', { className: 'actividad-insignia' });
  let encargoConsolaId = null;
  tituloActividad.addEventListener('click', () => { if (encargoConsolaId) abrirEncargo(encargoConsolaId); });
  const resumenActividad = el('div', { className: 'encargo-resumen' });
  const detallePasos = el('details', { className: 'encargo-pasos' },
    el('summary', { text: 'Ver paso a paso lo que hizo Gemini' }),
    el('p', { className: 'encargo-leyenda', text: 'Cada línea es una acción de Gemini: «Leyó» abrió un archivo, «Creó» o «Editó» cambió código y «Ejecutó» corrió un comando (por ejemplo las pruebas). #1 es el primer intento y #2 una corrección.' }),
    consola.elemento,
  );
  const tarjetaActividad = el('article', { className: 'tarjeta tarjeta-actividad', 'aria-labelledby': 'tit-actividad' },
    el('div', { className: 'actividad-cabecera' },
      cabecera('tit-actividad', 'pulso', 'Último encargo'),
      insigniaActividad,
    ),
    tituloActividad,
    resumenActividad,
    detallePasos,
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
    const m = estado?.mensaje !== undefined ? estado.mensaje : (estado?.bitacora || null);
    const hora = saludoPorHora(new Date(ahoraMs));
    if (!cambio('heroe', [hora, m?.mensaje, m?.enfoque, m?.fecha, Boolean(m?.automatico), Math.floor(ahoraMs / 60000)])) return;
    tituloSaludo.textContent = hora;
    tituloEnfoque.textContent = m?.enfoque ? (m.automatico ? m.enfoque : `Enfoque: ${m.enfoque}`) : 'Sin enfoque anotado';
    mensaje.textContent = m?.mensaje || 'Cuando trabajemos juntos, aquí te dejaré dónde nos quedamos y qué conviene hacer después.';
    firma.textContent = m?.fecha ? `— Link, ${formatearRelativo(m.fecha, ahoraMs).toLowerCase()}` : '';
    firma.hidden = !m?.fecha;
  }

  function pintarLimites(estado, ahoraMs) {
    const limites = construirLimites(estado, ahoraMs);
    const plan = estado?.bitacora?.claude?.plan || null;
    if (!cambio('limites', [limites, plan, Math.floor(ahoraMs / 60000)])) return;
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
      rejillaLimites.append(el('article', { className: `tarjeta uso-tarjeta uso-${proveedor.toLowerCase()}` },
        el('div', { className: 'uso-cabecera' },
          proveedor === 'Claude' ? logoClaude() : logoGemini(),
          el('div', { className: 'uso-titulos' },
            el('h2', { className: 'uso-nombre', text: proveedor }),
            el('span', { className: 'uso-sub', text: proveedor === 'Claude' ? 'Planea y revisa' : 'Programa los encargos' }),
          ),
          proveedor === 'Claude' && plan ? el('span', { className: 'chip', text: `Plan ${plan}` }) : el('span', { className: 'chip', text: 'Antigravity' }),
        ),
        el('div', { className: 'uso-filas' }, ...filas),
        el('p', { className: 'uso-nota', text: nota }),
      ));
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
      cPrimera.detalle.textContent = k.cerrados > 0 ? `${partes.join('. ')}.` : 'Aún no hay encargos terminados';
      cPrimera.nodo.title = 'De los encargos terminados, cuántos aprobó Claude sin pedirle a Gemini ninguna corrección.';
    }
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
      listaProyectos.append(el('button', { type: 'button', className: 'proyecto-fila', onClick: () => (abrirProyecto || abrirProyectoEnEncargos)(p.id) },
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
    tituloActividad.textContent = `${objetivo.titulo} · ${objetivo.id}`;
    tituloActividad.title = 'Abrir el encargo completo';
    const meta = infoEstado(objetivo.estado, objetivo.vivo);
    insigniaActividad.append(crearInsigniaEstado(meta.icono, objetivo.vivo ? 'En vivo' : meta.etiqueta, objetivo.vivo ? 'activo' : meta.tono));
    if (objetivo.vivo) detallePasos.open = true;
    cargarResumen(objetivo);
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
    pintarResumen(resumirUltimoEncargo(detalle || objetivo, { vivo: objetivo.vivo }));
  }

  function pintarResumen(r) {
    limpiar(resumenActividad);
    if (!r) return;
    const lista = el('ol', { className: 'encargo-etapas', 'aria-label': `Etapas del encargo: ${r.hechas} de ${r.etapas.length} completas` });
    r.etapas.forEach((e, i) => {
      const marca = e.estado === 'hecho' ? crearIcono('check')
        : e.estado === 'fallo' ? crearIcono('cruz')
          : el('span', { text: String(i + 1) });
      lista.append(el('li', { className: `etapa etapa-${e.estado}`, title: e.quien },
        el('span', { className: 'etapa-marca', 'aria-hidden': 'true' }, marca),
        el('span', { className: 'etapa-texto' },
          el('span', { className: 'etapa-nombre', text: e.nombre }),
          el('span', { className: 'etapa-detalle', text: e.detalle }),
        ),
      ));
    });
    const etapas = el('div', { className: 'encargo-progreso' },
      el('div', { className: 'progreso-cabecera' },
        el('span', { text: 'Recorrido del encargo' }),
        el('span', { className: 'progreso-cuenta cifras', text: `${r.hechas} de ${r.etapas.length} etapas` }),
      ),
      lista,
    );
    const columnas = el('div', { className: 'encargo-columnas' });
    if (r.archivos.length) {
      columnas.append(el('div', { className: 'encargo-bloque' },
        el('h3', { className: 'encargo-subtitulo', text: `Archivos que cambió (${r.archivos.length})` }),
        el('ul', { className: 'encargo-archivos' }, ...r.archivos.slice(0, 8).map((a) => el('li', {},
          el('span', { className: `archivo-cambio cambio-${a.cambio}`, text: a.cambio }),
          el('span', { className: 'mono', text: a.archivo }),
        ))),
        r.archivos.length > 8 ? el('p', { className: 'encargo-mas', text: `y ${r.archivos.length - 8} más` }) : false,
      ));
    }
    if (r.pruebas.length) {
      const texto = { pasa: 'pasa', falla: 'falla', 'ya-fallaba': 'ya fallaba antes' };
      columnas.append(el('div', { className: 'encargo-bloque' },
        el('h3', { className: 'encargo-subtitulo', text: 'Comprobaciones de Claude' }),
        el('ul', { className: 'encargo-pruebas' }, ...r.pruebas.map((p) => el('li', { className: `prueba-${p.estado}` },
          crearIcono(p.estado === 'pasa' ? 'check' : 'alerta'),
          el('span', { text: `${p.nombre}: ${texto[p.estado]}` }),
        ))),
      ));
    }
    resumenActividad.append(etapas, el('p', { className: 'encargo-frase', text: r.frase }), columnas.childElementCount ? columnas : false);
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
