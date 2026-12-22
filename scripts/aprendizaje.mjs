// Lo que Link aprende: qué modelo conviene por tipo de encargo y qué lecciones siguen vigentes.
// Funciones puras: reciben los datos y no leen ni escriben archivos.
import crypto from 'node:crypto';

// De más ligero a más pesado. Orchestrator coordina varios modelos, por eso va al final.
// Se empieza en Neon y se baja a Hydrogen solo si los resultados lo permiten. Carbon no está: gasta varias veces más.
export const ESCALERA = [
  'gemini-4-hydrogen-low', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-high',
  'gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-high', 'gemini-pro-orchestrator-neon',
];

// Punto de partida de cada tipo mientras no haya resultados medidos.
export const MODELO_INICIAL = {
  mecanico: 'gemini-4-neon-low',
  pruebas: 'gemini-4-neon-medium',
  interfaz: 'gemini-4-neon-medium',
  codigo: 'gemini-4-neon-medium',
  error: 'gemini-4-neon-medium',
  funcionalidad: 'gemini-pro-orchestrator-neon',
};

// Áreas de código: servidor/scripts Node, navegador, app móvil, SQL/migraciones o varias a la vez.
export const AREAS = ['node', 'web', 'movil', 'datos', 'general'];

// Niveles: sencillo cuando la causa es conocida o el cambio es acotado, en pocos archivos y comprobable con pruebas.
export const NIVELES = ['sencillo', 'normal'];

// Punto de partida para encargos de nivel sencillo.
export const MODELO_SENCILLO = {
  mecanico: 'gemini-4-neon-low',
  pruebas: 'gemini-4-neon-low',
  interfaz: 'gemini-4-neon-low',
  codigo: 'gemini-4-neon-medium',
  error: 'gemini-4-neon-medium',
  funcionalidad: 'gemini-4-neon-high',
};

// Lo sensible de seguridad (inicio de sesión, contraseñas, claves, vulnerabilidades) va directo al Neon más fuerte.
export const MODELO_SENSIBLE = 'gemini-4-neon-high';

// Cualquier otro modelo está bloqueado y solo se usa si el usuario lo pide para un job.
export const esPermitido = (modelo) => ESCALERA.includes(modelo);

const VENTANA = 4; // se miran los últimos jobs de cada modelo...
const FALLOS_PARA_SUBIR = 2; // ...y con esta cantidad de jobs corregidos se sube un escalón
const CORRECCIONES_AGOTADAS = 2;
const MAX_SI_AVANZA = 3;
const JOBS_PARA_PROBAR = 3;
const JOBS_PARA_COMPARAR = 5;
const ESPERA_TRAS_FALLO = 5;
const MIN_CLAUDE = 5;

const cerrado = (e) => ['aprobado', 'integrado'].includes(e.estado);

// No son fallos de Gemini las correcciones que pidió el usuario ni las que causó Claude con sus instrucciones.
export const fallosDeGemini = (e) => Math.max(0, (e.correcciones || 0) - new Set([...(e.correccionesUsuario || []), ...(e.correccionesClaude || [])]).size);
export const aLaPrimera = (e) => !fallosDeGemini(e) && e.resueltoPor !== 'claude';
const grave = (e) => e.resueltoPor === 'claude' || fallosDeGemini(e) >= CORRECCIONES_AGOTADAS;

// Dice por qué no se puede corregir, o null si se puede. Son 2 correcciones por fallos y una tercera si va
// avanzando; lo que pide el usuario o causó Claude no gasta el límite.
export function impideCorregir(e, { por = 'gemini', avanza = null } = {}) {
  const fallos = fallosDeGemini(e);
  if (por !== 'gemini' || fallos < CORRECCIONES_AGOTADAS) return null;
  if (fallos >= MAX_SI_AVANZA) return `Ya se usaron las ${MAX_SI_AVANZA} correcciones. Ahora le toca a Claude: tomar.`;
  return avanza ? null : `Ya van ${fallos} correcciones. Si la última resolvió la mayoría y falta algo pequeño, repite con --avanza "qué falta". Si no avanza, le toca a Claude: tomar.`;
}

export function impideTomar(e) {
  const quedan = CORRECCIONES_AGOTADAS - fallosDeGemini(e);
  return quedan > 0 ? `Gemini todavía tiene ${quedan} corrección(es). Claude solo entra cuando se agotan.` : null;
}

// Si el encargo se continuó con otro modelo (por cuota, por ejemplo), su resultado no dice nada del inicial.
const cambioDeModelo = (e) => (e.ejecuciones || []).some((r) => !String(r.clase || '').startsWith('correccion') && r.modelo && r.modelo !== e.modeloInicial);

// ---------- costo por job terminado ----------

// Pesos aproximados de cada clase de token frente a uno de entrada; solo sirven para comparar, no son precios.
const PESO = { salida: 5, cacheLeida: 0.1, cacheEscrita: 1.25 };
const suma = (l) => l.reduce((s, n) => s + n, 0);
const promedio = (l) => suma(l) / l.length;

const tokensDeUso = (u) => (u.input_tokens || 0) + (u.output_tokens || 0) * PESO.salida + (u.cache_read_tokens || 0) * PESO.cacheLeida;

export function tokensDeJob(e) {
  const usos = (e.ejecuciones || []).map((r) => r.uso);
  return usos.length && usos.every(Boolean) ? suma(usos.map(tokensDeUso)) : null;
}

const MEDIDAS_POR_PRECIO = 3;

// Cuánta cuota gasta cada token de un modelo, aprendido de las ejecuciones medidas. Antigravity descuenta en
// proporción al costo de los tokens, y la mediana evita que una lectura mala cambie el precio
// (con un número par, la menor de las dos centrales: las lecturas malas casi siempre cuentan de más).
export function preciosDeCuota(encargos) {
  const medidas = {};
  for (const r of encargos.flatMap((e) => e.ejecuciones || [])) {
    const tokens = r.uso ? tokensDeUso(r.uso) : 0;
    if (tokens && r.cuota?.cincoHoras > 0) (medidas[r.modelo] ||= []).push(r.cuota.cincoHoras / tokens);
  }
  return Object.fromEntries(Object.entries(medidas).filter(([, l]) => l.length >= MEDIDAS_POR_PRECIO)
    .map(([m, l]) => [m, l.sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)]]));
}

// Puntos del límite de 5 horas que cuesta el job completo, o null si falta el precio de algún modelo que usó.
export function cuotaDeJob(e, precios) {
  const l = (e.ejecuciones || []).map((r) => (r.uso && precios[r.modelo] ? tokensDeUso(r.uso) * precios[r.modelo] : null));
  return l.length && l.every((n) => n !== null) ? suma(l) : null;
}

// Referencias en puntos del límite de 5 h por millón de tokens ponderados, medidas en pruebas cortas;
// el nivel (low, medium, high) no cambia el precio de cada token, solo cuántos usa. Solo para mostrar.
const PRECIO_FAMILIA = {
  hydrogen: 4.6 / 1e6,
  neon: 9.3 / 1e6,
  carbon: 33 / 1e6,
};

function familiaDeModelo(modelo) {
  const m = String(modelo || '');
  if (m === 'gemini-pro-orchestrator-neon') return 'neon';
  if (m === 'gemini-pro-orchestrator') return 'carbon';
  const match = /^gemini-4-([a-z]+)-[^-]+$/.exec(m);
  return match && Object.hasOwn(PRECIO_FAMILIA, match[1]) ? match[1] : null;
}

// Puntos del límite de 5 horas gastados por una ejecución (medidos o estimados por tokens), o null si no se puede calcular.
export function limiteDeEjecucion(r, precios = {}) {
  if (!r) return null;
  if (Number.isFinite(r.cuota?.cincoHoras) && r.cuota.cincoHoras >= 0) {
    return { puntos: r.cuota.cincoHoras, medido: true };
  }
  if (!r.uso) return null;
  const precio = Number.isFinite(precios?.[r.modelo])
    ? precios[r.modelo]
    : PRECIO_FAMILIA[familiaDeModelo(r.modelo)];
  if (!Number.isFinite(precio)) return null;
  return { puntos: tokensDeUso(r.uso) * precio, medido: false };
}

// Solo cuenta si se midió desde la planeación; una medida a medias haría ver barato lo que no lo es.
export function claudeDeJob(e) {
  const c = e.claude;
  if (!c?.completo || !Number.isFinite(c.cacheLeida)) return null;
  return (c.entrada || 0) + (c.salida || 0) * PESO.salida + c.cacheLeida * PESO.cacheLeida + (c.cacheEscrita || 0) * PESO.cacheEscrita;
}

// Cuánto cuesta «a» por cada 1 que cuesta «b», con intento, correcciones y Claude incluidos. null si faltan datos.
// Gemini y Claude tienen cuotas distintas que no se pueden sumar: se compara cada una por separado y pesan igual.
export function compararCosto(a, b, precios = {}) {
  const razon = (medir) => {
    const [x, y] = [a, b].map((l) => l.map(medir).filter(Number.isFinite));
    if (x.length < JOBS_PARA_COMPARAR || y.length < JOBS_PARA_COMPARAR || !promedio(y)) return null;
    return promedio(x) / promedio(y);
  };
  const cuota = razon((e) => cuotaDeJob(e, precios));
  const gemini = cuota ?? razon(tokensDeJob);
  if (gemini === null) return null;
  const claude = razon(claudeDeJob);
  return { razon: claude === null ? gemini : (gemini + claude) / 2, con: cuota === null ? 'tokens' : 'cuota', claude: claude !== null };
}

// La cuota ya refleja el precio de cada modelo. Los tokens no: uno del modelo pesado cuesta más, así que con
// solo tokens se le da ese margen al ligero para no descartarlo por error.
const MARGEN_TOKENS = 1.5;
const masBarato = (costo, esLigero) => costo.razon < (costo.con === 'cuota' ? 1 : esLigero ? MARGEN_TOKENS : 1 / MARGEN_TOKENS);

const jobs = (n) => `${n} ${n === 1 ? 'job' : 'jobs'}`;
const corto = (m) => m.replace(/^gemini-(4|pro)-/, '');
const ahorro = (c) => (c.razon >= 1 ? 'no gasta muchos más tokens, que además le cuestan menos' : `gasta ${Math.round((1 - c.razon) * 100)}% menos por job (medido en ${c.con}${c.claude ? ' y con lo de Claude' : ', sin lo de Claude'})`);

const corregidos = (l) => l.filter((e) => !aLaPrimera(e)).length;
const noAlcanza = (l) => Boolean(l.length && grave(l.at(-1))) || corregidos(l.slice(-VENTANA)) >= FALLOS_PARA_SUBIR;
function explicarFallo(modelo, l) {
  if (grave(l.at(-1))) return `${corto(modelo)} ${l.at(-1).resueltoPor === 'claude' ? 'no pudo terminar un job y lo acabó Claude' : 'necesitó 2 correcciones o más en un mismo job'}`;
  const v = l.slice(-VENTANA);
  return `${corto(modelo)} necesitó correcciones en ${corregidos(v) === v.length ? `sus últimos ${v.length} jobs` : `${corregidos(v)} de sus últimos ${v.length} jobs`}`;
}

// Recorre los encargos cerrados en orden y deduce qué modelo gasta menos por job terminado sin fallar demasiado.
// No guarda estado propio: con los mismos encargos siempre da el mismo resultado.
export function recomendarModelo(tipo, encargos, { area = null, nivel = 'normal', sensible = false } = {}) {
  if (!NIVELES.includes(nivel)) return null;
  const partida = (nivel === 'sencillo' ? MODELO_SENCILLO : MODELO_INICIAL)[tipo];
  if (!partida) return null;
  const areaPedida = area || null;
  if (sensible) {
    return { tipo, area: areaPedida, nivel, modelo: MODELO_SENSIBLE, probar: null, motivo: 'toca seguridad, así que va directo a neon-high' };
  }

  // Lo sensible usa siempre el mismo modelo: no dice nada de qué modelo conviene en lo demás.
  const delNivel = encargos
    .filter((e) => e.tipo === tipo && (e.nivel || 'normal') === nivel && !e.sensible && cerrado(e) && !cambioDeModelo(e))
    .sort((a, b) => String(a.cerrado || a.creado || '').localeCompare(String(b.cerrado || b.creado || '')));
  const propios = areaPedida ? delNivel.filter((e) => e.area === areaPedida) : null;
  const sinPropios = Boolean(areaPedida && !propios.some((e) => ESCALERA.includes(e.modeloInicial)));
  const historia = !areaPedida || sinPropios ? delNivel : propios;

  // Un área empieza donde empezó su primer job, pero nunca más arriba del punto de partida.
  let i = ESCALERA.indexOf(partida);
  const primero = ESCALERA.indexOf(propios?.find((e) => ESCALERA.includes(e.modeloInicial))?.modeloInicial);
  if (primero >= 0 && primero < i) i = primero;
  // Orchestrator no es el siguiente paso de un modelo normal: solo se usa si es el inicial del tipo.
  const tope = Math.max(ESCALERA.indexOf(partida), ESCALERA.length - 2);

  const precios = preciosDeCuota(encargos);
  const todos = {}; // todos los jobs de cada modelo, para comparar costos
  const vigentes = {}; // los que cuentan desde la última vez que se cambió de escalón
  let usados = 0;
  let meta = JOBS_PARA_PROBAR;
  let cambio = null; // por qué se llegó al modelo actual
  let prueba = null; // cómo terminó la última prueba del más ligero
  const mover = (destino, motivo, espera) => {
    cambio = motivo; prueba = null; usados = 0; meta = espera;
    if (destino > i) { vigentes[ESCALERA[i]] = []; vigentes[ESCALERA[destino]] = []; }
    i = destino;
  };

  const tocaProbar = () => usados >= meta && !noAlcanza(vigentes[ESCALERA[i]] || []);

  for (const e of historia) {
    const m = e.modeloInicial;
    (todos[m] ||= []).push(e);
    // Un job con el más ligero solo es prueba si ya tocaba probarlo: si no, recién descartado volvería por un job suelto.
    if (i > 0 && m === ESCALERA[i - 1] && !vigentes[m]?.length && !tocaProbar()) continue;
    const l = (vigentes[m] ||= []);
    l.push(e);
    if (m === ESCALERA[i]) {
      usados++;
      if (noAlcanza(l) && i < tope) mover(i + 1, `${explicarFallo(m, l)}, por eso subió un escalón`, ESPERA_TRAS_FALLO);
    } else if (i > 0 && m === ESCALERA[i - 1]) {
      const costo = l.length >= JOBS_PARA_COMPARAR ? compararCosto(l, todos[ESCALERA[i]] || [], precios) : null;
      if (noAlcanza(l)) prueba = `se probó ${corto(m)}, pero ${explicarFallo(m, l).replace(`${corto(m)} `, '')}`;
      else if (costo && !masBarato(costo, true)) prueba = `se probó ${corto(m)} y, con sus correcciones, no salió más barato`;
      else if (l.length >= JOBS_PARA_COMPARAR) {
        mover(i - 1, `${corto(m)} es más ligero y ${costo ? ahorro(costo) : `cumplió en ${jobs(l.length)}`}`, JOBS_PARA_PROBAR);
        continue;
      } else continue;
      vigentes[m] = []; usados = 0; meta = ESPERA_TRAS_FALLO;
    }
  }

  // Si otro modelo ya probado cumple y sale más barato por job terminado, gana aunque corrija un poco más.
  let modelo = ESCALERA[i];
  for (const m of ESCALERA) {
    if (m === modelo || (todos[m]?.length || 0) < JOBS_PARA_COMPARAR || !vigentes[m]?.length || noAlcanza(todos[m])) continue;
    const costo = compararCosto(todos[m], todos[modelo] || [], precios);
    if (costo && masBarato(costo, ESCALERA.indexOf(m) < ESCALERA.indexOf(modelo))) { cambio = `${corto(m)} ${ahorro(costo)}`; prueba = null; modelo = m; }
  }

  const ligero = modelo === ESCALERA[i] && i > 0 ? ESCALERA[i - 1] : null;
  const enPrueba = ligero && vigentes[ligero]?.length && vigentes[ligero].length < JOBS_PARA_COMPARAR;
  const probar = ligero && (enPrueba || tocaProbar()) ? ligero : null;
  const l = (vigentes[modelo] || []).slice(-VENTANA);
  const malos = corregidos(l);
  const desempeno = !l.length ? null
    : noAlcanza(vigentes[modelo]) ? `${explicarFallo(modelo, vigentes[modelo])}, pero es el tope: Carbon está bloqueado`
      : malos ? `${l.length === 1 ? 'su único job' : `1 de sus últimos ${l.length} jobs`} necesitó corrección; por un solo fallo no se cambia`
        : `acertó a la primera en ${l.length === 1 ? 'su último job' : `sus últimos ${l.length} jobs`}`;
  const inicio = nivel === 'sencillo' ? 'es sencillo, así que empieza con un modelo ligero' : 'es con el que se empieza; todavía no tiene jobs así para medirlo';
  let motivo = [cambio, prueba, desempeno].filter(Boolean).join('; ') || inicio;
  if (sinPropios && delNivel.length) motivo += `; todavía sin resultados propios en ${areaPedida}`;
  return { tipo, area: areaPedida, nivel, modelo, probar, motivo };
}

const pesoClaude = (m) => ['haiku', 'sonnet', 'opus', 'fable'].findIndex((x) => String(m).includes(x));

// Resultados según el modelo de Claude que planeó cada encargo.
export function estadisticasClaude(encargos) {
  const t = {};
  for (const e of encargos) {
    if (!cerrado(e) || !e.claude?.planeo) continue;
    const s = (t[`${e.tipo}|${e.claude.planeo}`] ||= { tipo: e.tipo, modelo: e.claude.planeo, n: 0, primera: 0, salida: 0, medidos: 0 });
    s.n++;
    // Un error de sus instrucciones sí le cuenta a quien planeó.
    if (aLaPrimera(e) && !e.correccionesClaude?.length) s.primera++;
    if (Number.isFinite(e.claude.salida)) { s.salida += e.claude.salida; s.medidos++; }
  }
  return Object.values(t).sort((a, b) => a.tipo.localeCompare(b.tipo) || pesoClaude(a.modelo) - pesoClaude(b.modelo));
}

const MIN_JOBS_DESTACADO = 3;

function resumirModelos(lista, precios, conTipos) {
  const mapa = new Map();
  for (const e of lista) {
    const modelo = e.modeloInicial || '(sin modelo)';
    let s = mapa.get(modelo);
    if (!s) {
      s = { modelo, jobs: 0, primera: 0, correcciones: 0, claude: 0, puntosTotal: 0, conPuntos: 0, estimado: false, segundosTotal: 0, salidaTotal: 0, tipos: {} };
      mapa.set(modelo, s);
    }
    s.jobs++;
    if (e.resueltoPor === 'claude') s.claude++;
    else if (aLaPrimera(e)) s.primera++;
    s.correcciones += fallosDeGemini(e);
    if (conTipos && e.tipo) s.tipos[e.tipo] = (s.tipos[e.tipo] || 0) + 1;

    const ejecs = Array.isArray(e.ejecuciones) ? e.ejecuciones : [];
    for (const r of ejecs) {
      s.segundosTotal += Number(r?.segundos) || 0;
      s.salidaTotal += Number(r?.uso?.output_tokens) || 0;
    }
    if (ejecs.length > 0) {
      const lims = ejecs.map((r) => limiteDeEjecucion(r, precios));
      if (lims.every(Boolean)) {
        s.puntosTotal += suma(lims.map((l) => l.puntos));
        s.conPuntos++;
        if (lims.some((l) => !l.medido)) s.estimado = true;
      }
    }
  }
  return [...mapa.values()]
    .map((s) => ({
      modelo: s.modelo,
      jobs: s.jobs,
      primera: s.primera,
      correcciones: s.correcciones,
      claude: s.claude,
      puntos: s.conPuntos > 0 ? s.puntosTotal / s.conPuntos : null,
      estimado: s.conPuntos > 0 ? s.estimado : false,
      segundos: s.segundosTotal / s.jobs,
      salida: s.salidaTotal / s.jobs,
      ...(conTipos ? { tipos: s.tipos } : {}),
    }))
    .sort((a, b) => b.jobs - a.jobs || a.modelo.localeCompare(b.modelo));
}

// Rendimiento consolidado por modelo y por tipo de job a partir de los encargos cerrados.
export function rendimientoModelos(encargos) {
  const todos = Array.isArray(encargos) ? encargos.filter(Boolean) : [];
  const cerrados = todos.filter(cerrado);
  const precios = preciosDeCuota(todos);
  const modelos = resumirModelos(cerrados, precios, true);

  const elegibles = modelos.filter((m) => m.jobs >= MIN_JOBS_DESTACADO);
  let destacados = { acierta: null, gasta: null, rapido: null };
  if (elegibles.length >= 2) {
    const mejorAcierta = [...elegibles].sort(
      (a, b) => (b.primera / b.jobs) - (a.primera / a.jobs) || b.jobs - a.jobs || a.modelo.localeCompare(b.modelo),
    )[0];
    const conPuntos = elegibles.filter((m) => m.puntos !== null);
    const mejorGasta = conPuntos.length >= 2
      ? [...conPuntos].sort((a, b) => a.puntos - b.puntos || b.jobs - a.jobs || a.modelo.localeCompare(b.modelo))[0]
      : null;
    const mejorRapido = [...elegibles].sort(
      (a, b) => a.segundos - b.segundos || b.jobs - a.jobs || a.modelo.localeCompare(b.modelo),
    )[0];
    destacados = {
      acierta: { modelo: mejorAcierta.modelo, jobs: mejorAcierta.jobs, primera: mejorAcierta.primera },
      gasta: mejorGasta ? { modelo: mejorGasta.modelo, jobs: mejorGasta.jobs, puntos: mejorGasta.puntos, estimado: mejorGasta.estimado } : null,
      rapido: { modelo: mejorRapido.modelo, jobs: mejorRapido.jobs, segundos: mejorRapido.segundos },
    };
  }

  const claudeStats = estadisticasClaude(todos);
  const porTipo = new Map();
  for (const e of cerrados) {
    if (!e.tipo) continue;
    let lista = porTipo.get(e.tipo);
    if (!lista) {
      lista = [];
      porTipo.set(e.tipo, lista);
    }
    lista.push(e);
  }

  const tipos = [...porTipo.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([tipo, lista]) => {
      const comb = new Map();
      for (const e of lista) {
        const nivel = e.nivel || 'normal';
        const area = e.area || null;
        const clave = `${nivel}|${area || ''}`;
        const prev = comb.get(clave);
        if (prev) prev.jobs++;
        else comb.set(clave, { nivel, area, jobs: 1 });
      }
      const variantes = [...comb.values()]
        .sort((a, b) => b.jobs - a.jobs || String(a.area || '').localeCompare(String(b.area || '')) || a.nivel.localeCompare(b.nivel))
        .map((v) => {
          const rv = recomendarModelo(tipo, todos, { nivel: v.nivel, area: v.area });
          return rv ? { nivel: v.nivel, area: v.area, modelo: rv.modelo, probar: rv.probar, motivo: rv.motivo, jobs: v.jobs } : null;
        })
        .filter(Boolean);

      const claude = claudeStats
        .filter((s) => s.tipo === tipo)
        .map((s) => ({ modelo: s.modelo, jobs: s.n, primera: s.primera }));

      return {
        tipo,
        jobs: lista.length,
        variantes,
        modelos: resumirModelos(lista, precios, false),
        claude,
      };
    });

  return { jobs: cerrados.length, modelos, destacados, tipos };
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

// En qué momento falló Claude si la lección es por un error suyo: «(2026-12-16, link-010, claude:planear)».
export const MOMENTOS_CLAUDE = ['planear', 'revisar', 'integrar'];
export const momentoDeClaude = (texto) => /[(,]\s*claude:([a-z]+)\s*(?:,[^()]*)?\)\.?\s*$/.exec(texto)?.[1] || null;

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

// Quita el prefijo "- [error] " y la procedencia "(YYYY-MM-DD, ...)" del final, conservando paréntesis normales.
export function textoDeLeccion(linea) {
  return String(linea || '')
    .replace(/^- (?:\[\w+\]\s*)?/, '')
    .replace(/\s*\([^()]*\d{4}-\d{2}-\d{2}[^()]*\)\.?\s*$/, '')
    .trim();
}

// Clasifica las lecciones aplicables a un encargo en las que van a Gemini y las de Claude al planear o integrar.
export function leccionesParaEncargo(textos, tipo, area = null) {
  const gemini = [];
  const planear = [];
  const integrar = [];
  const vistos = { gemini: new Set(), planear: new Set(), integrar: new Set() };
  const agregar = (clave, destino, linea) => {
    if (vistos[clave].has(linea)) return;
    vistos[clave].add(linea);
    destino.push(linea);
  };
  for (const texto of textos || []) {
    const filtradas = filtrarLecciones(texto, tipo, area).texto;
    for (const p of separarLecciones(filtradas)) {
      if (!p.leccion) continue;
      const linea = p.texto.trimEnd();
      const momento = momentoDeClaude(linea);
      if (momento === 'planear') agregar('planear', planear, linea);
      else if (momento === 'integrar') agregar('integrar', integrar, linea);
      else if (momento === null && /^- \[error\]\s/.test(linea)) agregar('gemini', gemini, linea);
    }
  }
  return { gemini, planear, integrar };
}

// Código corto que prueba que Claude leyó sus errores de planeación antes de lanzar un encargo concreto.
export function codigoRepaso(partes) {
  return crypto.createHash('sha256').update((partes || []).flat().map(String).join('\n')).digest('hex').slice(0, 8);
}

// Agrupa las lecciones repetidas por texto: cuántas veces, en cuántas se había entregado y en qué encargos.
export function contarRepetidas(encargos) {
  const mapa = new Map();
  for (const e of encargos || []) {
    if (!Array.isArray(e?.leccionesRepetidas)) continue;
    for (const r of e.leccionesRepetidas) {
      if (!r?.texto) continue;
      let item = mapa.get(r.texto);
      if (!item) {
        item = { texto: r.texto, veces: 0, entregadas: 0, encargos: new Set() };
        mapa.set(r.texto, item);
      }
      item.veces++;
      if (r.entregada === true) item.entregadas++;
      if (e.id) item.encargos.add(e.id);
    }
  }
  return [...mapa.values()]
    .map((x) => ({ texto: x.texto, veces: x.veces, entregadas: x.entregadas, encargos: [...x.encargos] }))
    .sort((a, b) => b.veces - a.veces || a.texto.localeCompare(b.texto));
}
