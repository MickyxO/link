// Funciones puras para el panel de Link: formato, colores, series, diff y Markdown.
// Sin efectos secundarios ni dependencia del DOM para poder probarlas en Node.

// Catálogo ordenado de colores fijos por modelo, validados para fondo oscuro y daltonismo.
// El orden define también el orden de las series apiladas y la leyenda.
export const COLOR_SIN_ASIGNAR = '#88837B';

export const CATALOGO_COLORES = [
  { coincide: (m) => m.startsWith('claude-opus-'), color: '#EEE0CB' },
  { coincide: (m) => m.startsWith('claude-sonnet-'), color: '#C08A35' },
  { coincide: (m) => m.startsWith('claude-haiku-'), color: '#7D5F45' },
  { coincide: (m) => m === 'gemini-4-hydrogen-low', color: '#8FE0D6' },
  { coincide: (m) => m === 'gemini-4-hydrogen-medium', color: '#3FB0A5' },
  { coincide: (m) => m === 'gemini-4-hydrogen-high', color: '#1F7A73' },
  { coincide: (m) => m === 'gemini-4-neon-low', color: '#9CC0FF' },
  { coincide: (m) => m === 'gemini-4-neon-medium', color: '#628FEE' },
  { coincide: (m) => m === 'gemini-4-neon-high', color: '#4161AF' },
  { coincide: (m) => m === 'gemini-4-carbon-low', color: '#F7C0DF' },
  { coincide: (m) => m === 'gemini-4-carbon-medium', color: '#DE74B4' },
  { coincide: (m) => m === 'gemini-4-carbon-high', color: '#A8457F' },
  { coincide: (m) => m === 'gemini-pro-orchestrator-neon' || m === 'gemini-pro-orchestrator-neon (mixto)', color: '#C6A6FF' },
];

export const MEDIDAS_CONSUMO = [
  { id: 'salida', etiqueta: 'Salida' },
  { id: 'entrada', etiqueta: 'Entrada' },
  { id: 'cacheLeida', etiqueta: 'Caché leída' },
  { id: 'cacheEscrita', etiqueta: 'Caché escrita' },
];

export const PERIODOS_CONSUMO = [
  { id: '7d', etiqueta: '7 días' },
  { id: '30d', etiqueta: '30 días' },
  { id: 'todo', etiqueta: 'Todo' },
];

export const TEXTOS_ESPERA = Object.freeze({
  integrar: 'Ya quedó. ¿Lo paso a tu proyecto?',
  revisar: 'Gemini ya acabó. Me toca revisarlo.',
  continuar: 'Se quedó a la mitad. Si quieres, lo retomamos.',
  claude: 'A Gemini no le salió, así que lo termino yo.',
});

export function textoEspera(espera) {
  if (!espera || typeof espera !== 'string') return null;
  return Object.hasOwn(TEXTOS_ESPERA, espera) ? TEXTOS_ESPERA[espera] : null;
}

const VERBOS_HERRAMIENTA = Object.freeze({
  read_file: 'Leyó',
  edit_file: 'Editó',
  write_file: 'Creó',
  run_command: 'Ejecutó',
  update_steps: 'Actualizó su plan',
});

export function verboHerramienta(nombre) {
  if (!nombre) return '';
  return Object.hasOwn(VERBOS_HERRAMIENTA, nombre) ? VERBOS_HERRAMIENTA[nombre] : String(nombre);
}

const ESTADOS_META = Object.freeze({
  preparando: { etiqueta: 'Preparando', tono: 'activo', icono: 'pulso', color: '#F0743F' },
  'por-revisar': { etiqueta: 'Por revisar', tono: 'espera', icono: 'ojo', color: '#FFB454' },
  revisado: { etiqueta: 'Revisado', tono: 'espera', icono: 'reloj', color: '#FFB454' },
  aprobado: { etiqueta: 'Aprobado', tono: 'ok', icono: 'check', color: '#6EE7A8' },
  integrado: { etiqueta: 'Integrado', tono: 'ok', icono: 'check', color: '#6EE7A8' },
  interrumpido: { etiqueta: 'Interrumpido', tono: 'espera', icono: 'pausa', color: '#FFB454' },
  claude: { etiqueta: 'Con Claude', tono: 'espera', icono: 'relevo', color: '#FFB454' },
  descartado: { etiqueta: 'Descartado', tono: 'neutro', icono: 'cruz', color: '#A8A196' },
  'fallo-preparacion': { etiqueta: 'Fallo al preparar', tono: 'error', icono: 'alerta', color: '#FF7A6B' },
});

export function infoEstado(estado, vivo = false) {
  if (estado === 'trabajando') {
    return vivo
      ? { etiqueta: 'Trabajando', tono: 'activo', icono: 'pulso', color: '#F0743F' }
      : { etiqueta: 'Interrumpido', tono: 'espera', icono: 'pausa', color: '#FFB454' };
  }
  if (estado && Object.hasOwn(ESTADOS_META, estado)) {
    return ESTADOS_META[estado];
  }
  return { etiqueta: String(estado || 'Desconocido'), tono: 'neutro', icono: 'punto', color: '#A8A196' };
}

export function formatearEntero(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('es-MX');
}

function quitarCeroDecimal(texto) {
  return texto.endsWith('.0') ? texto.slice(0, -2) : texto;
}

export function formatearCompacto(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n === 0) return '0';
  const signo = n < 0 ? '-' : '';
  const abs = Math.abs(n);

  if (abs < 1000) {
    return `${signo}${Math.round(abs)}`;
  }

  if (abs < 1_000_000) {
    const miles = abs / 1000;
    if (miles >= 999.5) return `${signo}1 M`;
    if (miles >= 100) return `${signo}${Math.round(miles)} k`;
    return `${signo}${quitarCeroDecimal(miles.toFixed(1))} k`;
  }

  if (abs < 1_000_000_000) {
    const millones = abs / 1_000_000;
    if (millones >= 999.5) return `${signo}1 G`;
    if (millones >= 100) return `${signo}${Math.round(millones)} M`;
    return `${signo}${quitarCeroDecimal(millones.toFixed(1))} M`;
  }

  const gigas = abs / 1_000_000_000;
  if (gigas >= 100) return `${signo}${Math.round(gigas)} G`;
  return `${signo}${quitarCeroDecimal(gigas.toFixed(1))} G`;
}

export function formatearSegundos(segundos) {
  const s = Math.max(0, Math.round(Number(segundos) || 0));
  if (s < 60) return `${s} s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(r).padStart(2, '0')}s`;
}

export function formatearCronometro(segundos) {
  const s = Math.max(0, Math.floor(Number(segundos) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function fechaLocalIso(entrada = new Date()) {
  const d = entrada instanceof Date ? entrada : new Date(entrada);
  if (Number.isNaN(d.getTime())) return null;
  const a = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${a}-${m}-${dia}`;
}

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export function esFechaValida(fecha) {
  return typeof fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fecha);
}

export function sumarDias(fechaIso, delta) {
  const [a, m, d] = fechaIso.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d + delta));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatearDiaCorto(fechaIso) {
  if (!esFechaValida(fechaIso)) return 'Sin fecha';
  const [, m, d] = fechaIso.split('-').map(Number);
  return `${d} ${MESES_CORTOS[m - 1]}`;
}

export function formatearDiaLargo(fechaIso) {
  if (!esFechaValida(fechaIso)) return 'Sin fecha';
  const [a, m, d] = fechaIso.split('-').map(Number);
  return `${d} ${MESES_CORTOS[m - 1]} ${a}`;
}

export function formatearFechaHora(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dia = d.getDate();
  const mes = MESES_CORTOS[d.getMonth()];
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dia} ${mes}, ${hh}:${mm}`;
}

export function formatearHora(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatearRelativo(iso, ahoraMs = Date.now()) {
  if (!iso) return 'Sin actividad';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Sin actividad';
  const diffSeg = Math.round((ahoraMs - ts) / 1000);
  if (diffSeg < 0) return formatearFechaHora(iso);
  if (diffSeg < 60) return 'Hace un momento';
  const min = Math.floor(diffSeg / 60);
  if (min < 60) return `Hace ${min} min`;
  const horas = Math.floor(min / 60);
  if (horas < 24) return `Hace ${horas} h`;
  const dias = Math.floor(horas / 24);
  if (dias < 7) return `Hace ${dias} d`;
  return formatearFechaHora(iso);
}

function infoColorModelo(modelo) {
  const nombre = String(modelo || '').trim() || '(sin modelo)';
  const idx = CATALOGO_COLORES.findIndex((c) => c.coincide(nombre));
  if (idx >= 0) return { serie: nombre, color: CATALOGO_COLORES[idx].color, orden: idx };
  return { serie: nombre, color: COLOR_SIN_ASIGNAR, orden: CATALOGO_COLORES.length };
}

// Cada modelo tiene un color fijo del catálogo, sin agrupar en "Otros".
export function asignarColoresModelos(consumoTotal) {
  const nombres = new Set();
  for (const fila of Array.isArray(consumoTotal) ? consumoTotal : []) {
    nombres.add(String(fila?.modelo || '').trim() || '(sin modelo)');
  }

  const ordenados = [...nombres]
    .map((m) => infoColorModelo(m))
    .sort((a, b) => a.orden - b.orden || a.serie.localeCompare(b.serie));

  const mapa = new Map();
  const series = [];
  for (const info of ordenados) {
    mapa.set(info.serie, info);
    series.push({ nombre: info.serie, color: info.color });
  }

  return {
    mapa,
    series,
    resolver(modelo) {
      const m = String(modelo || '').trim() || '(sin modelo)';
      return mapa.get(m) || infoColorModelo(m);
    },
  };
}

// Cifras del periodo para la franja superior de Consumo.
export function resumirPeriodo(filas, medida = 'salida') {
  const lista = Array.isArray(filas) ? filas : [];
  let total = 0;
  let claude = 0;
  let gemini = 0;
  const dias = new Set();
  const porProyecto = new Map();
  for (const f of lista) {
    const v = Number(f?.[medida]) || 0;
    total += v;
    if (f?.proveedor === 'claude') claude += v;
    else gemini += v;
    if (v > 0 && esFechaValida(f?.fecha)) dias.add(f.fecha);
    if (f?.proyecto) porProyecto.set(f.proyecto, (porProyecto.get(f.proyecto) || 0) + v);
  }
  const top = [...porProyecto.entries()].sort((a, b) => b[1] - a[1])[0] || null;
  return {
    total,
    claude,
    gemini,
    porcentajeGemini: total > 0 ? Math.round((gemini / total) * 100) : null,
    diasActivos: dias.size,
    proyectoTop: top ? { id: top[0], valor: top[1] } : null,
  };
}

// Textos en lenguaje claro para la franja de Consumo según la medida y el periodo elegidos.
const TEXTO_MEDIDA = {
  salida: { titulo: 'Tokens escritos', explica: 'Texto y código que Claude y Gemini generaron.' },
  entrada: { titulo: 'Tokens leídos', explica: 'Lo nuevo que leyeron: tus pedidos, archivos y contexto.' },
  cacheLeida: { titulo: 'Tokens releídos de caché', explica: 'Contexto repetido que se reutilizó; cuesta mucho menos.' },
  cacheEscrita: { titulo: 'Tokens guardados en caché', explica: 'Contexto guardado para reutilizarlo después.' },
};
const TEXTO_PERIODO = { '7d': 'en los últimos 7 días', '30d': 'en los últimos 30 días', todo: 'desde que hay registros' };
const DIAS_PERIODO = { '7d': 7, '30d': 30 };

export function textosFranja(medida, periodo, diasActivos) {
  const m = TEXTO_MEDIDA[medida] || TEXTO_MEDIDA.salida;
  const total = DIAS_PERIODO[periodo];
  return {
    titulo: `${m.titulo} ${TEXTO_PERIODO[periodo] || ''}`.trim(),
    explica: m.explica,
    dias: total ? `${diasActivos} de ${total}` : String(diasActivos),
  };
}

// Agrupa los encargos como una lista de trabajo: primero lo que espera al usuario.
const ORDEN_GRUPOS = [
  { id: 'tuyo', titulo: 'Esperan tu decisión', tono: 'ambar' },
  { id: 'curso', titulo: 'En curso', tono: 'azul' },
  { id: 'listo', titulo: 'Terminados', tono: 'verde' },
  { id: 'parado', titulo: 'Detenidos o descartados', tono: 'gris' },
];
const EN_CURSO = new Set(['preparando', 'trabajando', 'por-revisar', 'revisado', 'claude']);

export function grupoEncargo(e) {
  if (e?.espera === 'integrar' || e?.espera === 'continuar') return 'tuyo';
  if (e?.vivo || EN_CURSO.has(e?.estado)) return 'curso';
  if (e?.estado === 'integrado' || e?.estado === 'aprobado') return 'listo';
  return 'parado';
}

export function agruparEncargos(encargos) {
  const lista = Array.isArray(encargos) ? encargos : [];
  const fecha = (e) => Date.parse(e?.cerrado || e?.creado || '') || 0;
  return ORDEN_GRUPOS.map((g) => ({
    ...g,
    encargos: lista.filter((e) => grupoEncargo(e) === g.id).sort((a, b) => fecha(b) - fecha(a)),
  })).filter((g) => g.encargos.length > 0);
}

export function proveedorDeModelo(modelo) {
  const m = String(modelo || '').toLowerCase();
  if (m.startsWith('claude')) return 'claude';
  if (m.startsWith('gemini')) return 'gemini';
  return 'otro';
}

// Filtra filas de consumo por periodo y proyecto.
// Las filas "sin-fecha" solo entran en "todo".
export function filtrarConsumo(filas, { periodo = '7d', proyecto = 'todos', hoy = fechaLocalIso() } = {}) {
  const lista = Array.isArray(filas) ? filas : [];
  const porProyecto = proyecto && proyecto !== 'todos'
    ? lista.filter((f) => f?.proyecto === proyecto)
    : lista;

  const tieneSinFechaEnProyecto = porProyecto.some((f) => !esFechaValida(f?.fecha));
  const fechaFin = esFechaValida(hoy) ? hoy : fechaLocalIso();
  const fechaInicio = periodo === '7d'
    ? sumarDias(fechaFin, -6)
    : periodo === '30d'
      ? sumarDias(fechaFin, -29)
      : null;

  const filasFiltradas = [];
  const filasConFecha = [];
  const filasSinFecha = [];

  for (const f of porProyecto) {
    const conFecha = esFechaValida(f?.fecha);
    if (!conFecha) {
      if (periodo === 'todo') {
        filasFiltradas.push(f);
        filasSinFecha.push(f);
      }
      continue;
    }
    if (fechaInicio && (f.fecha < fechaInicio || f.fecha > fechaFin)) continue;
    filasFiltradas.push(f);
    filasConFecha.push(f);
  }

  return {
    filasFiltradas,
    filasConFecha,
    filasSinFecha,
    tieneSinFechaEnProyecto,
    rangoInicio: fechaInicio,
    rangoFin: fechaFin,
  };
}

// Construye la serie diaria sin omitir días sin uso (los huecos quedan con total 0).
export function construirSerieDiaria(filasConFecha, { periodo = '7d', medida = 'salida', colores, hoy = fechaLocalIso() } = {}) {
  const lista = Array.isArray(filasConFecha) ? filasConFecha.filter((f) => esFechaValida(f?.fecha)) : [];
  const paleta = colores || asignarColoresModelos(lista);
  const fechaFinHoy = esFechaValida(hoy) ? hoy : fechaLocalIso();

  let inicio = null;
  let fin = null;
  if (periodo === '7d') {
    inicio = sumarDias(fechaFinHoy, -6);
    fin = fechaFinHoy;
  } else if (periodo === '30d') {
    inicio = sumarDias(fechaFinHoy, -29);
    fin = fechaFinHoy;
  } else if (lista.length > 0) {
    const fechas = lista.map((f) => f.fecha).sort();
    inicio = fechas[0];
    fin = fechas[fechas.length - 1];
  }

  if (!inicio || !fin) {
    return { dias: [], seriesActivas: [], maxTotal: 0 };
  }

  // Mapa fecha -> Map(serie -> valor)
  const acumulado = new Map();
  const seriesUsadas = new Set();

  for (const fila of lista) {
    const valor = Number(fila?.[medida]) || 0;
    if (valor <= 0) continue;
    const { serie } = paleta.resolver(fila.modelo);
    seriesUsadas.add(serie);
    let mapaDia = acumulado.get(fila.fecha);
    if (!mapaDia) {
      mapaDia = new Map();
      acumulado.set(fila.fecha, mapaDia);
    }
    mapaDia.set(serie, (mapaDia.get(serie) || 0) + valor);
  }

  // Orden estable de series activas según el orden global del catálogo.
  const seriesActivas = [];
  const agregadas = new Set();
  for (const s of paleta.series) {
    if (seriesUsadas.has(s.nombre)) {
      seriesActivas.push(s);
      agregadas.add(s.nombre);
    }
  }
  const faltantes = [...seriesUsadas]
    .filter((nombre) => !agregadas.has(nombre))
    .map((nombre) => paleta.resolver(nombre))
    .sort((a, b) => a.orden - b.orden || a.serie.localeCompare(b.serie));
  for (const info of faltantes) {
    seriesActivas.push({ nombre: info.serie, color: info.color });
  }

  const dias = [];
  let maxTotal = 0;
  let actual = inicio;
  // Tope de seguridad por si llegara una fecha anómala con siglos de distancia.
  for (let paso = 0; paso < 2000 && actual <= fin; paso++) {
    const mapaDia = acumulado.get(actual);
    const segmentos = [];
    let total = 0;
    if (mapaDia) {
      for (const s of seriesActivas) {
        const valor = mapaDia.get(s.nombre) || 0;
        if (valor > 0) {
          segmentos.push({ serie: s.nombre, color: s.color, valor });
          total += valor;
        }
      }
    }
    if (total > maxTotal) maxTotal = total;
    dias.push({ fecha: actual, total, segmentos });
    actual = sumarDias(actual, 1);
  }

  return { dias, seriesActivas, maxTotal };
}

export function agruparConsumoPorProyecto(filas, medida = 'salida') {
  const mapa = new Map();
  for (const f of Array.isArray(filas) ? filas : []) {
    const valor = Number(f?.[medida]) || 0;
    if (valor <= 0) continue;
    const id = String(f?.proyecto || '(sin proyecto)');
    const p = mapa.get(id) || { etiqueta: id, valor: 0, claude: 0, gemini: 0 };
    p.valor += valor;
    p[f?.proveedor === 'claude' ? 'claude' : 'gemini'] += valor;
    mapa.set(id, p);
  }
  // Lo que no es de un proyecto registrado va al final, aunque sea lo más grande.
  const suelto = (p) => Number(p.etiqueta.startsWith('('));
  return [...mapa.values()]
    .sort((a, b) => suelto(a) - suelto(b) || b.valor - a.valor || a.etiqueta.localeCompare(b.etiqueta));
}

export function agruparConsumoPorModelo(filas, medida = 'salida', colores) {
  const paleta = colores || asignarColoresModelos(filas);
  const mapa = new Map();
  for (const f of Array.isArray(filas) ? filas : []) {
    const valor = Number(f?.[medida]) || 0;
    if (valor <= 0) continue;
    const { serie, color } = paleta.resolver(f?.modelo);
    const previo = mapa.get(serie);
    if (previo) previo.valor += valor;
    else mapa.set(serie, { etiqueta: serie, color, valor });
  }
  return [...mapa.values()]
    .sort((a, b) => b.valor - a.valor || a.etiqueta.localeCompare(b.etiqueta));
}

export function agruparLimitePorModelo(filas, colores) {
  const lista = Array.isArray(filas) ? filas : [];
  const paleta = colores || asignarColoresModelos(lista);
  const mapa = new Map();

  for (const f of lista) {
    if (f?.proveedor !== 'antigravity') continue;
    const { serie, color } = paleta.resolver(f.modelo);
    let acc = mapa.get(serie);
    if (!acc) {
      acc = { etiqueta: serie, color, puntos: 0, medido: 0, conDato: false, sinDato: false };
      mapa.set(serie, acc);
    }
    const limSin = Number(f.limiteSinDato) || 0;
    if (Number.isFinite(f.limite)) {
      if (f.limite > 0 || limSin === 0) acc.conDato = true;
      acc.puntos += f.limite;
      acc.medido += Number.isFinite(f.limiteMedido) ? f.limiteMedido : 0;
    } else {
      acc.sinDato = true;
    }
    if (limSin > 0) acc.sinDato = true;
  }

  let total = 0;
  let estimadoTotal = false;
  const resultado = [...mapa.values()].map((acc) => {
    const puntos = acc.conDato ? acc.puntos : null;
    const estimado = acc.sinDato || (acc.conDato && Math.abs(acc.puntos - acc.medido) > 1e-9);
    if (puntos !== null) total += puntos;
    if (estimado) estimadoTotal = true;
    return { etiqueta: acc.etiqueta, color: acc.color, puntos, estimado };
  }).sort((a, b) => {
    if (a.puntos === null && b.puntos === null) return a.etiqueta.localeCompare(b.etiqueta);
    if (a.puntos === null) return 1;
    if (b.puntos === null) return -1;
    return b.puntos - a.puntos || a.etiqueta.localeCompare(b.etiqueta);
  });

  return { filas: resultado, total, estimado: estimadoTotal };
}

export function textoLimite(puntos, estimado = false) {
  if (puntos === null || puntos === undefined || !Number.isFinite(Number(puntos))) return 'Sin dato';
  const n = Number(puntos);
  if (n <= 0) return '0 %';
  if (n < 1) return '<1 %';
  return `${estimado ? '≈ ' : ''}${formatearEntero(n)} %`;
}

export function extraerCuotaGemini(cuota) {
  if (!cuota || !cuota.disponible || !Array.isArray(cuota.limites)) {
    return { disponible: false, actualizada: cuota?.actualizada || null, semanal: null, cincoHoras: null };
  }
  const deGemini = cuota.limites.filter((l) => /gemini/i.test(String(l?.grupo || '')));
  const normalizar = (item) => {
    if (!item || typeof item.restante !== 'number' || Number.isNaN(item.restante)) return null;
    return {
      nombre: item.nombre,
      restante: Math.max(0, Math.min(100, Math.round(item.restante * 10) / 10)),
      reinicia: item.reinicia || null,
    };
  };
  const semanal = normalizar(deGemini.find((l) => /weekly|semanal/i.test(String(l?.nombre || ''))));
  const cincoHoras = normalizar(deGemini.find((l) => /five\s*hour|5\s*h/i.test(String(l?.nombre || ''))));
  return {
    disponible: Boolean(semanal || cincoHoras),
    actualizada: cuota.actualizada || null,
    semanal,
    cincoHoras,
  };
}

export function calcularResumenKpis(estado, hoy = fechaLocalIso()) {
  const consumo = Array.isArray(estado?.consumo) ? estado.consumo : [];
  const rendimientoModelos = Array.isArray(estado?.rendimiento?.modelos) ? estado.rendimiento.modelos : [];
  const modelos = Array.isArray(estado?.modelos) ? estado.modelos : [];
  const encargos = Array.isArray(estado?.encargos) ? estado.encargos : [];
  const inicio7d = sumarDias(hoy, -6);

  let salidaHoy = 0;
  let salida7d = 0;
  for (const fila of consumo) {
    if (!esFechaValida(fila?.fecha)) continue;
    const s = Number(fila?.salida) || 0;
    if (fila.fecha === hoy) salidaHoy += s;
    if (fila.fecha >= inicio7d && fila.fecha <= hoy) salida7d += s;
  }

  let cerrados = 0;
  let primera = 0;
  let claude = 0;
  if (rendimientoModelos.length > 0) {
    for (const m of rendimientoModelos) {
      cerrados += Number(m?.jobs) || 0;
      primera += Number(m?.primera) || 0;
      claude += Number(m?.claude) || 0;
    }
  } else if (modelos.length > 0) {
    for (const m of modelos) {
      cerrados += Number(m?.n) || 0;
      primera += Number(m?.primera) || 0;
      claude += Number(m?.claude) || 0;
    }
  } else {
    for (const e of encargos) {
      if (!['aprobado', 'integrado'].includes(e?.estado)) continue;
      cerrados++;
      if (e.resueltoPor === 'claude') claude++;
      else if ((e.correcciones || 0) <= (e.correccionesUsuario?.length || 0) + (e.correccionesClaude?.length || 0)) primera++;
    }
  }

  return { salidaHoy, salida7d, primera, claude, cerrados };
}

export function sumarUsoEjecuciones(ejecuciones) {
  const uso = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0 };
  let segundos = 0;
  for (const ej of Array.isArray(ejecuciones) ? ejecuciones : []) {
    segundos += Number(ej?.segundos) || 0;
    if (!ej?.uso) continue;
    uso.input_tokens += Number(ej.uso.input_tokens) || 0;
    uso.output_tokens += Number(ej.uso.output_tokens) || 0;
    uso.thinking_tokens += Number(ej.uso.thinking_tokens) || 0;
    uso.cache_read_tokens += Number(ej.uso.cache_read_tokens) || 0;
  }
  return { uso, segundos };
}

// Lee un unified diff de git y lo separa por archivo con sus hunks y líneas.
export function parsearDiffPorArchivo(textoDiff) {
  if (!textoDiff || typeof textoDiff !== 'string' || !textoDiff.trim()) return [];

  const archivos = [];
  let actual = null;
  let hunk = null;
  let numViejo = 0;
  let numNuevo = 0;

  const abrirArchivo = (nombre) => {
    actual = {
      archivo: nombre,
      estado: 'M',
      agregadas: 0,
      quitadas: 0,
      binario: false,
      hunks: [],
    };
    archivos.push(actual);
    hunk = null;
  };

  for (const linea of textoDiff.split(/\r?\n/)) {
    if (linea.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(linea);
      const nombre = m ? m[2] : linea.slice(11).trim();
      abrirArchivo(nombre);
      continue;
    }

    if (!actual) {
      if (linea.startsWith('+++ ')) {
        abrirArchivo(linea.slice(4).replace(/^b\//, '').trim());
      }
      continue;
    }

    if (!hunk) {
      if (linea.startsWith('new file mode')) { actual.estado = 'A'; continue; }
      if (linea.startsWith('deleted file mode')) { actual.estado = 'D'; continue; }
      if (linea.startsWith('rename to ')) { actual.estado = 'R'; actual.archivo = linea.slice(10).trim(); continue; }
      if (linea.startsWith('Binary files ') || linea === 'GIT binary patch') { actual.binario = true; continue; }
      if (linea.startsWith('+++ ')) {
        const ruta = linea.slice(4).trim();
        if (ruta !== '/dev/null') actual.archivo = ruta.replace(/^b\//, '');
        continue;
      }
      if (linea.startsWith('--- ') || linea.startsWith('index ') || linea.startsWith('old mode') || linea.startsWith('new mode') || linea.startsWith('similarity index') || linea.startsWith('rename from ')) {
        continue;
      }
    }

    const mHunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(linea);
    if (mHunk) {
      numViejo = Number(mHunk[1]);
      numNuevo = Number(mHunk[2]);
      hunk = { encabezado: linea, lineas: [] };
      actual.hunks.push(hunk);
      continue;
    }

    if (!hunk) continue;

    if (linea.startsWith('+')) {
      actual.agregadas++;
      hunk.lineas.push({ tipo: 'add', texto: linea.slice(1), numViejo: null, numNuevo: numNuevo++ });
    } else if (linea.startsWith('-')) {
      actual.quitadas++;
      hunk.lineas.push({ tipo: 'del', texto: linea.slice(1), numViejo: numViejo++, numNuevo: null });
    } else if (linea.startsWith('\\')) {
      hunk.lineas.push({ tipo: 'meta', texto: linea, numViejo: null, numNuevo: null });
    } else if (linea.startsWith(' ')) {
      hunk.lineas.push({ tipo: 'ctx', texto: linea.slice(1), numViejo: numViejo++, numNuevo: numNuevo++ });
    }
  }

  return archivos;
}

// Lector mínimo y seguro de Markdown a una estructura intermedia (AST).
// Soporta títulos, párrafos, listas (con etiquetas [error]/[acierto]), negritas, código, bloques de código, tablas y citas.
// Los enlaces [texto](url) se convierten siempre a texto plano.
export function parsearInlineMarkdown(texto) {
  const s = String(texto || '');
  const nodos = [];
  const agregarTexto = (t) => {
    if (!t) return;
    if (nodos.length > 0 && nodos[nodos.length - 1].tipo === 'texto') {
      nodos[nodos.length - 1].texto += t;
    } else {
      nodos.push({ tipo: 'texto', texto: t });
    }
  };

  let i = 0;
  while (i < s.length) {
    // Código en línea: `...`
    if (s[i] === '`') {
      const fin = s.indexOf('`', i + 1);
      if (fin > i + 1) {
        nodos.push({ tipo: 'codigo', texto: s.slice(i + 1, fin) });
        i = fin + 1;
        continue;
      }
    }

    // Enlace [texto](url) -> solo texto plano (nunca enlace navegable).
    if (s[i] === '[') {
      const cierreTexto = s.indexOf(']', i + 1);
      if (cierreTexto > i + 1 && s[cierreTexto + 1] === '(') {
        const cierreUrl = s.indexOf(')', cierreTexto + 2);
        if (cierreUrl > cierreTexto + 2) {
          const etiqueta = s.slice(i + 1, cierreTexto);
          agregarTexto(etiqueta);
          i = cierreUrl + 1;
          continue;
        }
      }
    }

    // Negrita: **...**
    if (s[i] === '*' && s[i + 1] === '*') {
      const fin = s.indexOf('**', i + 2);
      if (fin > i + 2) {
        nodos.push({ tipo: 'negrita', texto: s.slice(i + 2, fin) });
        i = fin + 2;
        continue;
      }
    }

    agregarTexto(s[i]);
    i++;
  }

  return nodos;
}

function dividirFilaTabla(linea) {
  const limpia = linea.trim().replace(/^\|/, '').replace(/\|$/, '');
  return limpia.split('|').map((c) => c.trim());
}

function esSeparadorTabla(linea) {
  const limpia = linea.trim();
  if (!limpia.includes('|')) return false;
  const celdas = dividirFilaTabla(limpia);
  return celdas.length > 0 && celdas.every((c) => /^:?-{3,}:?$/.test(c));
}

export function parsearMarkdown(texto) {
  if (!texto || typeof texto !== 'string') return [];

  // Elimina comentarios HTML como <!-- medido:inicio --> sin alterar el texto visible.
  const limpio = texto.replace(/<!--[\s\S]*?-->/g, '');
  const lineas = limpio.split(/\r?\n/);
  const bloques = [];
  let i = 0;

  while (i < lineas.length) {
    const linea = lineas[i];
    const rec = linea.trim();

    if (!rec) {
      i++;
      continue;
    }

    // Bloque de código con cercas ```
    const mCerca = /^```(\S*)\s*$/.exec(rec);
    if (mCerca) {
      const lenguaje = mCerca[1] || '';
      const contenido = [];
      i++;
      while (i < lineas.length && !/^```\s*$/.test(lineas[i].trim())) {
        contenido.push(lineas[i]);
        i++;
      }
      if (i < lineas.length) i++;
      bloques.push({ tipo: 'codigo', lenguaje, texto: contenido.join('\n') });
      continue;
    }

    // Separador horizontal
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(rec)) {
      bloques.push({ tipo: 'separador' });
      i++;
      continue;
    }

    // Encabezado # ... ######
    const mEnc = /^(#{1,6})\s+(.+?)\s*#*$/.exec(rec);
    if (mEnc) {
      bloques.push({ tipo: 'encabezado', nivel: mEnc[1].length, nodos: parsearInlineMarkdown(mEnc[2]) });
      i++;
      continue;
    }

    // Tabla Markdown
    if (rec.includes('|') && i + 1 < lineas.length && esSeparadorTabla(lineas[i + 1])) {
      const encabezados = dividirFilaTabla(rec).map((c) => parsearInlineMarkdown(c));
      i += 2;
      const filas = [];
      while (i < lineas.length && lineas[i].trim().includes('|') && lineas[i].trim() !== '') {
        filas.push(dividirFilaTabla(lineas[i]).map((c) => parsearInlineMarkdown(c)));
        i++;
      }
      bloques.push({ tipo: 'tabla', encabezados, filas });
      continue;
    }

    // Cita >
    if (/^>\s?/.test(rec)) {
      const partes = [];
      while (i < lineas.length && /^>\s?/.test(lineas[i].trim())) {
        partes.push(lineas[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      bloques.push({ tipo: 'cita', nodos: parsearInlineMarkdown(partes.join(' ')) });
      continue;
    }

    // Lista sin orden (- o *) o numerada (1.)
    const mListaNoOrd = /^[-*]\s+(.+)$/.exec(rec);
    const mListaOrd = /^\d+\.\s+(.+)$/.exec(rec);
    if (mListaNoOrd || mListaOrd) {
      const ordenada = Boolean(mListaOrd);
      const patron = ordenada ? /^\d+\.\s+(.+)$/ : /^[-*]\s+(.+)$/;
      const items = [];
      while (i < lineas.length) {
        const m = patron.exec(lineas[i].trim());
        if (!m) break;
        let contenido = m[1].trim();
        let etiqueta = null;
        const mTag = /^\[(error|acierto)\]\s*(.*)$/i.exec(contenido);
        if (mTag) {
          etiqueta = mTag[1].toLowerCase();
          contenido = mTag[2];
        }
        items.push({ etiqueta, nodos: parsearInlineMarkdown(contenido) });
        i++;
      }
      bloques.push({ tipo: 'lista', ordenada, items });
      continue;
    }

    // Párrafo normal
    const parrafo = [];
    while (i < lineas.length) {
      const l = lineas[i].trim();
      if (!l) break;
      if (/^(#{1,6}\s+|```|[-*]\s+|\d+\.\s+|>\s?|(-{3,}|\*{3,}|_{3,})$)/.test(l)) break;
      if (l.includes('|') && i + 1 < lineas.length && esSeparadorTabla(lineas[i + 1])) break;
      parrafo.push(l);
      i++;
    }
    if (parrafo.length > 0) {
      bloques.push({ tipo: 'parrafo', nodos: parsearInlineMarkdown(parrafo.join(' ')) });
    } else {
      i++;
    }
  }

  return bloques;
}

export function extraerTextoPlanoMarkdown(bloques) {
  const partes = [];
  const leerInline = (nodos) => (nodos || []).map((n) => n.texto || '').join('');
  for (const b of Array.isArray(bloques) ? bloques : []) {
    if (b.tipo === 'encabezado' || b.tipo === 'parrafo' || b.tipo === 'cita') {
      partes.push(leerInline(b.nodos));
    } else if (b.tipo === 'codigo') {
      partes.push(b.texto || '');
    } else if (b.tipo === 'lista') {
      for (const it of b.items || []) {
        partes.push(`${it.etiqueta ? `[${it.etiqueta}] ` : ''}${leerInline(it.nodos)}`);
      }
    } else if (b.tipo === 'tabla') {
      partes.push((b.encabezados || []).map(leerInline).join(' '));
      for (const f of b.filas || []) partes.push(f.map(leerInline).join(' '));
    }
  }
  return partes.join('\n');
}

// Geometría 1:1 en píxeles reales para gráficas SVG (sin escalado por viewBox).
export function calcularDisenoColumnas(anchoContenedor, numDias, { altoTotal = 260 } = {}) {
  const padIzq = 56;
  const padDer = 14;
  const padArr = 14;
  const padAba = 32;
  const alto = Math.max(180, Math.round(Number(altoTotal) || 260));
  const altoPlot = alto - padArr - padAba;

  const n = Math.max(1, Math.floor(Number(numDias) || 0));
  const anchoMedido = Math.floor(Number(anchoContenedor) || 0);
  const anchoBase = anchoMedido > 0 ? Math.max(220, anchoMedido) : 640;
  const anchoMinimo = padIzq + n * 6 + padDer;
  const anchoTotal = Math.max(anchoBase, anchoMinimo);
  const anchoPlot = anchoTotal - padIzq - padDer;
  const slot = anchoPlot / n;
  const anchoCol = Math.min(24, Math.max(4, Math.floor(slot - 2)));

  return {
    anchoTotal,
    altoTotal: alto,
    padIzq,
    padDer,
    padArr,
    padAba,
    anchoPlot,
    altoPlot,
    slot,
    anchoCol,
    gapSeg: 2,
  };
}

// ---------- Memoria: convierte las notas en apuntes con origen ----------

// Minúsculas y sin acentos, conservando la longitud para poder resaltar sobre el texto original.
export function normalizarTexto(texto) {
  return Array.from(String(texto || ''), (c) => {
    const base = c.normalize('NFD')[0].toLowerCase();
    return base.length === c.length ? base : c;
  }).join('');
}

// Separa la regla de su porqué en el primer «: » que no esté entre comillas, paréntesis o código.
export function partirApunte(texto) {
  const t = String(texto || '').trim();
  const PARES = { '`': '`', '"': '"', "'": "'", '«': '»', '(': ')' };
  let cierre = null;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (cierre) {
      if (c === cierre) cierre = null;
    } else if (PARES[c] && t.indexOf(PARES[c], i + 1) !== -1) {
      cierre = PARES[c];
    } else if (c === ':' && t[i + 1] === ' ' && i >= 12) {
      const resto = t.slice(i + 2).trim();
      return { titulo: t.slice(0, i), detalle: resto.charAt(0).toUpperCase() + resto.slice(1) };
    }
  }
  return { titulo: t, detalle: '' };
}

// «texto (2026-12-14, link-001)» o «texto (usuario, 2026-12-14)» => texto y procedencia.
function separarProcedencia(texto) {
  const dato = { texto: texto.trim(), fecha: null, encargo: null, autor: null, momento: null, tipos: [] };
  const m = /^([\s\S]*?)\s*\(([^()]*\d{4}-\d{2}-\d{2}[^()]*)\)\.?$/.exec(dato.texto);
  if (!m) return dato;
  const partes = m[2].split(',').map((p) => p.trim()).filter(Boolean);
  // Si el paréntesis lleva algo más que procedencia, es parte de la frase.
  if (partes.some((p) => /\s/.test(p))) return dato;
  dato.texto = m[1].trim();
  for (const p of partes) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(p)) dato.fecha = p;
    else if (p.startsWith('#')) dato.tipos.push(p.slice(1));
    else if (p.startsWith('claude:')) { dato.autor = 'claude'; dato.momento = p.slice(7); }
    else if (/-\d{3,}$/.test(p)) dato.encargo = p;
    else dato.autor = p;
  }
  return dato;
}

// Devuelve los apuntes de una nota y, aparte, lo que no sea lista para no ocultar nada.
export function extraerApuntes(markdown) {
  const crudos = [];
  const resto = [];
  let enLista = false;
  for (const linea of String(markdown || '').replace(/\r/g, '').split('\n')) {
    const m = /^[-*]\s+(.+)$/.exec(linea);
    if (m) {
      crudos.push(m[1].trim());
      enLista = true;
    } else if (enLista && /^\s+\S/.test(linea)) {
      crudos[crudos.length - 1] += ` ${linea.trim()}`;
    } else {
      enLista = false;
      if (!/^#\s+/.test(linea)) resto.push(linea);
    }
  }
  const apuntes = crudos.map((crudo) => {
    const tag = /^\[(error|acierto)\]\s*(.*)$/i.exec(crudo);
    const procedencia = separarProcedencia(tag ? tag[2] : crudo);
    return { tipo: tag ? tag[1].toLowerCase() : 'nota', ...procedencia, ...partirApunte(procedencia.texto) };
  });
  return { apuntes, resto: resto.join('\n').trim() };
}

// Divide una nota larga en temas según sus «## »; ignora los que no tienen contenido.
export function dividirTemas(markdown) {
  const temas = [{ titulo: '', lineas: [] }];
  let enCodigo = false;
  for (const linea of String(markdown || '').replace(/\r/g, '').split('\n')) {
    if (/^\s*```/.test(linea)) enCodigo = !enCodigo;
    const m = enCodigo ? null : /^##\s+(.+)$/.exec(linea);
    if (m) temas.push({ titulo: m[1].trim(), lineas: [] });
    else if (enCodigo || !/^#\s+/.test(linea)) temas.at(-1).lineas.push(linea);
  }
  return temas.map((t) => ({ titulo: t.titulo, texto: t.lineas.join('\n').trim() })).filter((t) => t.texto);
}

// De quién fue cada corrección pedida: falló Gemini, se equivocó Claude en las instrucciones o el usuario cambió algo.
export function repartirCorrecciones(encargos) {
  const r = { gemini: 0, claude: 0, usuario: 0, total: 0 };
  for (const e of encargos || []) {
    const total = Number(e?.correcciones) || 0;
    const usuario = new Set(e?.correccionesUsuario || []).size;
    const claude = new Set(e?.correccionesClaude || []).size;
    r.total += total;
    r.usuario += usuario;
    r.claude += claude;
    r.gemini += Math.max(0, total - usuario - claude);
  }
  return r;
}

// Extrae solo el texto escrito a mano bajo «## Observaciones» en modelos.md, ignorando lo medido.
export function extraerObservacionesModelos(markdown) {
  const sinMedido = String(markdown || '')
    .replace(/\r/g, '')
    .replace(/<!--\s*medido:inicio\s*-->[\s\S]*?<!--\s*medido:fin\s*-->/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const tema = dividirTemas(sinMedido).find((t) => /^observaciones$/i.test(t.titulo.trim()));
  return tema ? tema.texto.trim() : '';
}

// Reúne todas las notas en un solo modelo: aprendizajes, reglas generales y proyectos.
export function construirMemoria(notas, proyectos = [], encargos = []) {
  const nombres = new Map((proyectos || []).map((p) => [p.id, p.nombre]));
  const porId = new Map((encargos || []).map((e) => [e.id, e]));
  const globales = notas?.globales || {};
  const deProyecto = Object.entries(notas?.proyectos || {});
  for (const [id] of deProyecto) if (!nombres.has(id)) nombres.set(id, id);

  const completar = (a, ambito) => {
    const encargo = porId.get(a.encargo);
    const origen = encargo?.proyecto || (a.encargo ? a.encargo.replace(/-\d+$/, '') : ambito) || null;
    return {
      ...a,
      ambito,
      ambitoNombre: ambito ? nombres.get(ambito) : null,
      origen,
      origenNombre: origen ? nombres.get(origen) || origen : null,
      encargoTitulo: encargo?.titulo || null,
    };
  };
  const recientes = (a, b) => String(b.fecha || '').localeCompare(String(a.fecha || ''));

  const lecGlobal = extraerApuntes(globales.lecciones);
  const decGlobal = extraerApuntes(globales.decisiones);
  const lecciones = lecGlobal.apuntes.map((a) => completar(a, null));

  const listaProyectos = deProyecto.map(([id, d]) => {
    const lec = extraerApuntes(d?.lecciones);
    const dec = extraerApuntes(d?.decisiones);
    const propias = lec.apuntes.map((a) => completar(a, id));
    lecciones.push(...propias);
    // Lo escrito antes del primer tema es la ficha del registro: va al final.
    const partes = dividirTemas(d?.contexto);
    const temas = [...partes.filter((t) => t.titulo), ...partes.filter((t) => !t.titulo).map((t) => ({ ...t, titulo: 'Ficha del registro' }))];
    const descripcion = (temas.find((t) => /^qué es/i.test(t.titulo)) || temas[0])?.texto || '';
    return {
      id,
      nombre: nombres.get(id),
      resumen: (/^[\s\S]*?[.!?](?=\s|$)/.exec(descripcion)?.[0] || descripcion).replace(/[`*]/g, '').replace(/\s+/g, ' '),
      temas,
      lecciones: propias,
      decisiones: dec.apuntes.map((a) => completar(a, id)),
      extra: [lec.resto, dec.resto].filter(Boolean).join('\n\n'),
    };
  }).sort((a, b) => a.nombre.localeCompare(b.nombre));

  const archivadas = [['Para todos los proyectos', globales.archivadas], ...deProyecto.map(([id, d]) => [nombres.get(id), d?.archivadas])]
    .map(([nombre, texto]) => [nombre, String(texto || '').replace(/\r/g, '').replace(/^#\s.*$/m, '').trim()])
    .filter(([, texto]) => texto)
    .map(([nombre, texto]) => `## ${nombre}\n\n${texto}`)
    .join('\n\n');

  return {
    archivadas,
    errores: lecciones.filter((a) => a.tipo === 'error' && a.autor !== 'claude').sort(recientes),
    propios: lecciones.filter((a) => a.autor === 'claude').sort(recientes),
    aciertos: lecciones.filter((a) => a.tipo === 'acierto').sort(recientes),
    notas: lecciones.filter((a) => a.tipo === 'nota').sort(recientes),
    reglas: decGlobal.apuntes.map((a) => completar(a, null)),
    extra: [lecGlobal.resto, decGlobal.resto].filter(Boolean).join('\n\n'),
    modelos: extraerObservacionesModelos(globales.modelos),
    proyectos: listaProyectos,
  };
}
