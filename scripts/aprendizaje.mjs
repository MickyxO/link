// Lo que Link aprende: qué modelo conviene por tipo de encargo y qué lecciones siguen vigentes.
// Funciones puras: reciben los datos y no leen ni escriben archivos.

// De más ligero a más pesado. Orchestrator coordina varios modelos, por eso va al final.
export const ESCALERA = [
  'gemini-4-hydrogen-low', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-high',
  'gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-high',
  'gemini-4-carbon-high', 'gemini-pro-orchestrator-neon',
];

// Punto de partida de cada tipo mientras no haya resultados medidos.
export const MODELO_INICIAL = {
  mecanico: 'gemini-4-hydrogen-medium',
  pruebas: 'gemini-4-hydrogen-high',
  interfaz: 'gemini-4-neon-medium',
  codigo: 'gemini-4-neon-high',
  error: 'gemini-4-carbon-high',
  funcionalidad: 'gemini-pro-orchestrator-neon',
};

// Áreas de código: servidor/scripts Node, navegador, app móvil, SQL/migraciones o varias a la vez.
export const AREAS = ['node', 'web', 'movil', 'datos', 'general'];

// Niveles: sencillo cuando la causa es conocida o el cambio es acotado, en pocos archivos y comprobable con pruebas.
export const NIVELES = ['sencillo', 'normal'];

// Punto de partida para encargos de nivel sencillo.
export const MODELO_SENCILLO = {
  mecanico: 'gemini-4-hydrogen-low',
  pruebas: 'gemini-4-hydrogen-medium',
  interfaz: 'gemini-4-hydrogen-high',
  codigo: 'gemini-4-neon-medium',
  error: 'gemini-4-neon-medium',
  funcionalidad: 'gemini-4-carbon-high',
};

const ACIERTOS_PARA_PROBAR = 3;
const ACIERTOS_PARA_ADOPTAR = 2;
const ESPERA_TRAS_FALLO = 5;
const FALLOS_PARA_SUBIR = 2;
const MIN_CLAUDE = 5;

const cerrado = (e) => ['aprobado', 'integrado'].includes(e.estado);
export const aLaPrimera = (e) => !e.correcciones && e.resueltoPor !== 'claude';
const veces = (n) => (n === 1 ? '1 vez' : `${n} veces seguidas`);

// Si el encargo se continuó con otro modelo (por cuota, por ejemplo), su resultado no dice nada del inicial.
const cambioDeModelo = (e) => (e.ejecuciones || []).some((r) => !String(r.clase || '').startsWith('correccion') && r.modelo && r.modelo !== e.modeloInicial);

// Recorre los encargos cerrados en orden y deduce el modelo adoptado y si toca probar uno más ligero.
// No guarda estado propio: con los mismos encargos siempre da el mismo resultado.
export function recomendarModelo(tipo, encargos, { area = null, nivel = 'normal' } = {}) {
  if (!NIVELES.includes(nivel)) return null;
  const partida = (nivel === 'sencillo' ? MODELO_SENCILLO : MODELO_INICIAL)[tipo];
  if (!partida) return null;

  const delNivel = encargos
    .filter((e) => e.tipo === tipo && (e.nivel || 'normal') === nivel && cerrado(e) && !cambioDeModelo(e))
    .sort((a, b) => String(a.cerrado || a.creado || '').localeCompare(String(b.cerrado || b.creado || '')));

  const areaPedida = area || null;
  const propios = areaPedida ? delNivel.filter((e) => e.area === areaPedida) : null;
  const sinPropios = Boolean(areaPedida && !propios.length);
  const historia = !areaPedida || sinPropios ? delNivel : propios;
  const inicial = propios?.length && ESCALERA.includes(propios[0].modeloInicial) ? propios[0].modeloInicial : partida;

  let i = ESCALERA.indexOf(inicial);
  let racha = 0;
  let fallos = 0;
  let aciertosPrueba = 0;
  let meta = ACIERTOS_PARA_PROBAR;
  let motivo = 'punto de partida, todavía sin resultados suficientes';

  for (const e of historia) {
    const bien = aLaPrimera(e);
    if (e.modeloInicial === ESCALERA[i]) {
      racha = bien ? racha + 1 : 0;
      fallos = bien ? 0 : fallos + 1;
      motivo = bien ? `acertó a la primera ${veces(racha)}` : 'necesitó correcciones la última vez';
      // Orchestrator no es el siguiente paso de un modelo normal: solo se usa si es el inicial del tipo.
      if (fallos >= FALLOS_PARA_SUBIR && i < ESCALERA.length - 2) {
        motivo = `${ESCALERA[i]} falló ${veces(fallos)}`;
        i++;
        racha = 0; fallos = 0; aciertosPrueba = 0; meta = ESPERA_TRAS_FALLO;
      }
    } else if (i > 0 && e.modeloInicial === ESCALERA[i - 1]) {
      if (!bien) {
        motivo = `${e.modeloInicial} es más ligero, pero no alcanzó`;
        racha = 0; aciertosPrueba = 0; meta = ESPERA_TRAS_FALLO;
      } else if (++aciertosPrueba >= ACIERTOS_PARA_ADOPTAR) {
        motivo = `es más ligero y acertó a la primera ${veces(aciertosPrueba)}`;
        i--;
        racha = aciertosPrueba; fallos = 0; aciertosPrueba = 0; meta = ACIERTOS_PARA_PROBAR;
      }
    }
  }
  const probar = i > 0 && (racha >= meta || aciertosPrueba > 0) ? ESCALERA[i - 1] : null;
  if (sinPropios) motivo += `; todavía sin resultados propios en ${areaPedida}`;
  return { tipo, area: areaPedida, nivel, modelo: ESCALERA[i], probar, motivo };
}

const pesoClaude = (m) => ['haiku', 'sonnet', 'opus', 'fable'].findIndex((x) => String(m).includes(x));

// Resultados según el modelo de Claude que planeó cada encargo.
export function estadisticasClaude(encargos) {
  const t = {};
  for (const e of encargos) {
    if (!cerrado(e) || !e.claude?.planeo) continue;
    const s = (t[`${e.tipo}|${e.claude.planeo}`] ||= { tipo: e.tipo, modelo: e.claude.planeo, n: 0, primera: 0, salida: 0, medidos: 0 });
    s.n++;
    if (aLaPrimera(e)) s.primera++;
    if (Number.isFinite(e.claude.salida)) { s.salida += e.claude.salida; s.medidos++; }
  }
  return Object.values(t).sort((a, b) => a.tipo.localeCompare(b.tipo) || pesoClaude(a.modelo) - pesoClaude(b.modelo));
}

// Link no puede cambiar el modelo de la sesión: solo le da al usuario una recomendación con datos.
export function sugerirClaude(tipo, encargos) {
  const filas = estadisticasClaude(encargos).filter((s) => s.tipo === tipo && s.n >= MIN_CLAUDE);
  if (!filas.length) return null;
  const tasa = (s) => s.primera / s.n;
  const mejor = Math.max(...filas.map(tasa));
  const ligero = filas.find((s) => tasa(s) >= mejor);
  if (filas.length > 1) return `${ligero.modelo}: el más ligero con el mejor resultado (${ligero.primera} de ${ligero.n} a la primera).`;
  if (pesoClaude(ligero.modelo) >= 2 && mejor >= 0.8) return `${ligero.modelo} acierta ${ligero.primera} de ${ligero.n}; vale la pena probar Sonnet en uno sencillo.`;
  return null;
}

// ---------- lecciones ----------

const normalizar = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Separa el archivo en encabezado y lecciones; una lección incluye sus líneas con sangría.
export function separarLecciones(texto) {
  const partes = [];
  for (const linea of String(texto || '').replace(/\r/g, '').split('\n')) {
    const ultima = partes.at(-1);
    if (/^- /.test(linea)) partes.push({ leccion: true, texto: linea });
    else if (ultima && (!ultima.leccion || /^\s+\S/.test(linea))) ultima.texto += `\n${linea}`;
    else partes.push({ leccion: false, texto: linea });
  }
  return partes;
}

export const unirLecciones = (partes) => `${partes.map((p) => p.texto).join('\n').trimEnd()}\n`;

// Los tipos van en la procedencia: «(2026-12-15, link-002, #interfaz)». Sin tipos, vale para todos.
export function tiposDeLeccion(texto) {
  const procedencia = /\(([^()]*\d{4}-\d{2}-\d{2}[^()]*)\)\.?\s*$/.exec(texto)?.[1] || '';
  return [...procedencia.matchAll(/#([a-z]+)/g)].map((m) => m[1]);
}

export function filtrarLecciones(texto, tipo, area = null) {
  const partes = separarLecciones(texto);
  const queda = (p) => {
    if (!p.leccion) return true;
    const etiquetas = tiposDeLeccion(p.texto);
    if (!etiquetas.length) return true;
    const tipos = etiquetas.filter((x) => Object.hasOwn(MODELO_INICIAL, x));
    const areas = etiquetas.filter((x) => AREAS.includes(x));
    const okTipo = !tipo || !tipos.length || tipos.includes(tipo);
    const okArea = !area || area === 'general' || !areas.length || areas.includes(area);
    return okTipo && okArea;
  };
  return { texto: unirLecciones(partes.filter(queda)).trim(), omitidas: partes.filter((p) => !queda(p)).length };
}

const palabras = (t) => new Set(normalizar(t.replace(/^- \[\w+\]\s*/, '').replace(/\([^()]*\d{4}-\d{2}-\d{2}[^()]*\)\.?\s*$/, '')).match(/[a-z0-9]{4,}/g) || []);

// Lecciones que comparten la mayoría de sus palabras con la nueva.
export function leccionesParecidas(texto, existentes) {
  const a = palabras(texto);
  return existentes.filter((x) => {
    const b = palabras(x);
    const menor = Math.min(a.size, b.size);
    return menor >= 4 && [...a].filter((p) => b.has(p)).length / menor >= 0.6;
  });
}
