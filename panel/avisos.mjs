// Gestión en memoria de permisos y preguntas de Claude Code para la ventanita de Link.
// Nunca guarda peticiones en disco ni en registros.
import crypto from 'node:crypto';
import { leerSesionesVivas } from './sesiones-vivas.mjs';

const MAX_PENDIENTES = 20;
const MAX_CUERPO_VISIBLE = 6000;
const MAX_RESPUESTA_TEXTO = 2000;
const TIMEOUT_PREGUNTA_MS = 5 * 60 * 1000;
const TIMEOUT_PERMISO_MS = 55 * 60 * 1000;
const ESPERA_WAITING_MS = 10 * 1000;
const VENTANA_VISIBLE_MS = 5 * 1000;
const INTERVALO_REVISION_MS = 500;

const AVISO_LARGO = 'Es muy largo: revísalo en la terminal.';
const MARCA_LARGO = `\n…\n${AVISO_LARGO}`;
const HERRAMIENTAS_OMITIDAS_PERMISO = new Set(['AskUserQuestion', 'ExitPlanMode']);
const CAMPOS_COMANDO_COMUNES = new Set(['command', 'description', 'timeout']);

// Caracteres de control (menos \n y \t), de dirección bidireccional e invisibles.
const RE_INVISIBLES = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

export function escaparInvisibles(texto) {
  return String(texto ?? '').replace(RE_INVISIBLES, (ch) =>
    `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

function limpiarLinea(texto) {
  return escaparInvisibles(String(texto ?? '').replace(/[\n\t]+/g, ' ')).replace(/\s+/g, ' ').trim();
}

function recortarCuerpo(textoEscapado) {
  if (textoEscapado.length <= MAX_CUERPO_VISIBLE) {
    return { cuerpo: textoEscapado, puedeAprobar: true };
  }
  let corte = MAX_CUERPO_VISIBLE - MARCA_LARGO.length;
  if (corte > 0) {
    const cod = textoEscapado.charCodeAt(corte - 1);
    if (cod >= 0xD800 && cod <= 0xDBFF) corte -= 1;
  } else {
    corte = 0;
  }
  return {
    cuerpo: `${textoEscapado.slice(0, corte)}${MARCA_LARGO}`,
    puedeAprobar: false,
  };
}

function prefijarLineas(texto, prefijo) {
  return String(texto).split('\n').map((linea) => `${prefijo}${linea}`).join('\n');
}

function serializarJsonSeguro(valor) {
  try {
    return JSON.stringify(valor ?? {}, null, 2);
  } catch {
    return '{}';
  }
}

// Función pura: describe una petición de permiso o pregunta en palabras simples y sin caracteres engañosos.
export function describirPeticion(toolName, toolInput) {
  const nombre = typeof toolName === 'string' ? toolName.trim() : '';
  const entrada = toolInput && typeof toolInput === 'object' && !Array.isArray(toolInput) ? toolInput : {};

  if (nombre === 'AskUserQuestion') {
    const preguntas = [];
    if (Array.isArray(entrada.questions)) {
      for (const q of entrada.questions) {
        if (!q || typeof q !== 'object' || typeof q.question !== 'string' || !q.question.trim()) continue;
        const opciones = Array.isArray(q.options)
          ? q.options
            .filter((op) => op && typeof op === 'object' && typeof op.label === 'string' && op.label.trim())
            .map((op) => ({
              etiqueta: escaparInvisibles(op.label),
              descripcion: typeof op.description === 'string' ? escaparInvisibles(op.description) : '',
            }))
          : [];
        preguntas.push({
          pregunta: escaparInvisibles(q.question),
          opciones,
          varias: Boolean(q.multiSelect),
        });
      }
    }
    return {
      tipo: 'pregunta',
      titulo: 'Claude te pregunta',
      detalle: '',
      cuerpo: '',
      puedeAprobar: true,
      preguntas,
    };
  }

  let detalleBase;
  let cuerpoCrudo;

  if (nombre === 'Bash' || nombre === 'PowerShell') {
    detalleBase = 'Quiere ejecutar un comando';
    if (typeof entrada.command === 'string') {
      const extras = [];
      for (const [clave, valor] of Object.entries(entrada)) {
        if (CAMPOS_COMANDO_COMUNES.has(clave) || valor === undefined) continue;
        let textoValor;
        if (valor !== null && typeof valor === 'object') {
          try { textoValor = JSON.stringify(valor); } catch { textoValor = String(valor); }
        } else {
          textoValor = String(valor);
        }
        extras.push(`${clave}: ${textoValor}`);
      }
      cuerpoCrudo = extras.length > 0
        ? `${entrada.command}\n\n${extras.join('\n')}`
        : entrada.command;
    } else {
      cuerpoCrudo = serializarJsonSeguro(entrada);
    }
  } else if (nombre === 'Write') {
    detalleBase = 'Quiere crear un archivo';
    const ruta = typeof entrada.file_path === 'string'
      ? entrada.file_path
      : (typeof entrada.path === 'string' ? entrada.path : '');
    const contenido = typeof entrada.content === 'string' ? entrada.content : '';
    if (ruta) {
      cuerpoCrudo = contenido ? `${ruta}\n\n${contenido}` : ruta;
    } else {
      cuerpoCrudo = serializarJsonSeguro(entrada);
    }
  } else if (nombre === 'Edit') {
    detalleBase = 'Quiere cambiar un archivo';
    const ruta = typeof entrada.file_path === 'string'
      ? entrada.file_path
      : (typeof entrada.path === 'string' ? entrada.path : '');
    const tieneTexto = typeof entrada.old_string === 'string' || typeof entrada.new_string === 'string';
    if (ruta || tieneTexto) {
      const partes = [];
      if (ruta) partes.push(entrada.replace_all === true ? `${ruta} (todas las coincidencias)` : ruta);
      if (typeof entrada.old_string === 'string' && entrada.old_string.length > 0) {
        partes.push(prefijarLineas(entrada.old_string, '- '));
      }
      if (typeof entrada.new_string === 'string' && entrada.new_string.length > 0) {
        partes.push(prefijarLineas(entrada.new_string, '+ '));
      }
      cuerpoCrudo = partes.join('\n');
    } else {
      cuerpoCrudo = serializarJsonSeguro(entrada);
    }
  } else if (nombre === 'WebFetch') {
    detalleBase = 'Quiere abrir una página';
    cuerpoCrudo = typeof entrada.url === 'string' ? entrada.url : serializarJsonSeguro(entrada);
  } else {
    const nombreSeguro = limpiarLinea(nombre || 'herramienta') || 'herramienta';
    detalleBase = `Quiere usar ${nombreSeguro}`;
    cuerpoCrudo = `${nombre || 'herramienta'}\n${serializarJsonSeguro(entrada)}`;
  }

  const descripcion = typeof entrada.description === 'string' ? limpiarLinea(entrada.description) : '';
  const detalle = descripcion ? `${detalleBase}: ${descripcion}` : detalleBase;
  const { cuerpo, puedeAprobar } = recortarCuerpo(escaparInvisibles(cuerpoCrudo));

  return {
    tipo: 'permiso',
    titulo: '¿Le doy permiso?',
    detalle,
    cuerpo,
    puedeAprobar,
    preguntas: [],
  };
}

function buscarEnLista(sesiones, sessionId) {
  if (!Array.isArray(sesiones) || !sessionId) return null;
  const objetivo = sessionId.toLowerCase();
  return sesiones.find((s) => typeof s?.sessionId === 'string' && s.sessionId.toLowerCase() === objetivo) || null;
}

export function crearGestorAvisos({
  maxPendientes = MAX_PENDIENTES,
  timeoutPreguntaMs = TIMEOUT_PREGUNTA_MS,
  timeoutPermisoMs = TIMEOUT_PERMISO_MS,
  esperaWaitingMs = ESPERA_WAITING_MS,
  ventanaVisibleMs = VENTANA_VISIBLE_MS,
  intervaloRevisionMs = INTERVALO_REVISION_MS,
  ahora = () => Date.now(),
  leerSesiones = () => leerSesionesVivas(),
} = {}) {
  const pendientes = new Map();
  let ultimoVisibleTodasMs = null;
  const visiblesPorSesion = new Map();
  let timerRevision = null;
  let cerrado = false;

  function detenerMonitor() {
    if (timerRevision) {
      clearInterval(timerRevision);
      timerRevision = null;
    }
  }

  function resolverPeticion(id, salida) {
    const pet = pendientes.get(id);
    if (!pet) return false;
    pendientes.delete(id);
    if (pet.timer) {
      clearTimeout(pet.timer);
      pet.timer = null;
    }
    if (pendientes.size === 0) detenerMonitor();
    pet.resolver(salida);
    return true;
  }

  function revisarSesiones() {
    if (pendientes.size === 0) {
      detenerMonitor();
      return;
    }
    let sesiones;
    try {
      sesiones = leerSesiones();
    } catch {
      sesiones = [];
    }
    const t = ahora();
    for (const [id, pet] of [...pendientes.entries()]) {
      const sesion = pet.sessionId ? buscarEnLista(sesiones, pet.sessionId) : null;
      if (!sesion) {
        resolverPeticion(id, null);
        continue;
      }
      if (sesion.nombre) pet.nombreSesion = sesion.nombre;
      if (pet.tipo === 'permiso') {
        if (sesion.status === 'waiting') {
          pet.vioWaiting = true;
        } else if (pet.vioWaiting) {
          // Estuvo esperando permiso y ya no: el usuario contestó en la terminal.
          resolverPeticion(id, null);
        } else if ((t - pet.creadaEn) >= esperaWaitingMs) {
          // Nunca llegó a waiting dentro del margen.
          resolverPeticion(id, null);
        }
      }
    }
  }

  function iniciarMonitor() {
    if (timerRevision || pendientes.size === 0) return;
    timerRevision = setInterval(revisarSesiones, intervaloRevisionMs);
    timerRevision.unref?.();
  }

  function marcarVisible(ids) {
    const t = ahora();
    if (ids === undefined) {
      ultimoVisibleTodasMs = t;
      return;
    }
    if (!Array.isArray(ids)) return;
    ultimoVisibleTodasMs = null;
    for (const [clave, ts] of [...visiblesPorSesion.entries()]) {
      if ((t - ts) > ventanaVisibleMs) visiblesPorSesion.delete(clave);
    }
    for (const id of ids) {
      if (typeof id === 'string' && id.trim()) {
        visiblesPorSesion.set(id.trim().toLowerCase(), t);
      }
    }
  }

  function ventanaVisible(sessionId) {
    const t = ahora();
    const todas = ultimoVisibleTodasMs !== null && (t - ultimoVisibleTodasMs) <= ventanaVisibleMs;
    if (sessionId === undefined || sessionId === null || sessionId === '') {
      if (todas) return true;
      for (const ts of visiblesPorSesion.values()) {
        if ((t - ts) <= ventanaVisibleMs) return true;
      }
      return false;
    }
    if (todas) return true;
    const ts = visiblesPorSesion.get(String(sessionId).trim().toLowerCase());
    return ts !== undefined && (t - ts) <= ventanaVisibleMs;
  }

  function recibirAviso(datos) {
    const ignorar = () => ({ aceptado: false, id: null, promesa: Promise.resolve(null), cancelar: () => {} });
    if (cerrado || !datos || typeof datos !== 'object' || Array.isArray(datos)) return ignorar();

    const evento = datos.hook_event_name;
    const herramienta = datos.tool_name;
    const entrada = datos.tool_input && typeof datos.tool_input === 'object' && !Array.isArray(datos.tool_input)
      ? datos.tool_input
      : {};
    const sessionId = typeof datos.session_id === 'string' ? datos.session_id.trim() : '';

    let tipo = null;
    if (evento === 'PermissionRequest') {
      if (typeof herramienta !== 'string' || !herramienta.trim() || HERRAMIENTAS_OMITIDAS_PERMISO.has(herramienta)) {
        return ignorar();
      }
      tipo = 'permiso';
    } else if (evento === 'PreToolUse' && herramienta === 'AskUserQuestion') {
      const visible = sessionId
        ? ventanaVisible(sessionId)
        : (ultimoVisibleTodasMs !== null && (ahora() - ultimoVisibleTodasMs) <= ventanaVisibleMs);
      if (!visible) return ignorar();
      tipo = 'pregunta';
    } else {
      return ignorar();
    }

    if (pendientes.size >= maxPendientes) return ignorar();

    const desc = describirPeticion(herramienta, entrada);
    const mapaPreguntas = new Map();

    if (tipo === 'pregunta') {
      const crudas = Array.isArray(entrada.questions) ? entrada.questions : [];
      if (crudas.length < 1 || crudas.length > 4 || desc.preguntas.length !== crudas.length) {
        return ignorar();
      }
      for (let i = 0; i < crudas.length; i++) {
        const visible = desc.preguntas[i].pregunta;
        const original = crudas[i].question;
        if (mapaPreguntas.has(visible)) return ignorar();
        mapaPreguntas.set(visible, original);
      }
    }

    let nombreSesion = '';
    let vioWaiting = false;
    if (sessionId) {
      try {
        const sesion = buscarEnLista(leerSesiones(), sessionId);
        if (sesion) {
          nombreSesion = sesion.nombre || '';
          vioWaiting = sesion.status === 'waiting';
        }
      } catch { /* ignorar */ }
    }

    const id = crypto.randomUUID();
    let resolver;
    const promesa = new Promise((r) => { resolver = r; });
    const timeoutMs = tipo === 'pregunta' ? timeoutPreguntaMs : timeoutPermisoMs;

    const pet = {
      id,
      tipo,
      sessionId,
      nombreSesion,
      creadaEn: ahora(),
      vioWaiting,
      desc,
      toolInputOriginal: entrada,
      mapaPreguntas,
      resolver,
      timer: null,
    };

    pet.timer = setTimeout(() => resolverPeticion(id, null), timeoutMs);
    pet.timer.unref?.();

    pendientes.set(id, pet);
    iniciarMonitor();

    return {
      aceptado: true,
      id,
      promesa,
      cancelar: () => resolverPeticion(id, null),
    };
  }

  function responder(datos) {
    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
      return [400, { error: 'El cuerpo debe ser un objeto JSON.' }];
    }
    const id = typeof datos.id === 'string' ? datos.id : '';
    const pet = id ? pendientes.get(id) : null;
    if (!pet) {
      return [409, { error: 'Eso ya se contestó o ya no está esperando.' }];
    }

    if (pet.tipo === 'permiso') {
      if (datos.respuestas !== undefined) {
        return [400, { error: 'Esta petición es un permiso, no una pregunta.' }];
      }
      if (datos.decision !== 'si' && datos.decision !== 'no') {
        return [400, { error: 'La decisión debe ser "si" o "no".' }];
      }
      if (datos.decision === 'si') {
        if (!pet.desc.puedeAprobar) {
          return [409, { error: AVISO_LARGO }];
        }
        const ok = resolverPeticion(id, {
          hookSpecificOutput: {
            hookEventName: 'PermissionRequest',
            decision: { behavior: 'allow' },
          },
        });
        return ok
          ? [200, { ok: true }]
          : [409, { error: 'Eso ya se contestó o ya no está esperando.' }];
      }
      const ok = resolverPeticion(id, {
        hookSpecificOutput: {
          hookEventName: 'PermissionRequest',
          decision: {
            behavior: 'deny',
            message: 'El usuario dijo que no desde la ventanita. Espera sus indicaciones.',
            interrupt: true,
          },
        },
      });
      return ok
        ? [200, { ok: true }]
        : [409, { error: 'Eso ya se contestó o ya no está esperando.' }];
    }

    // Petición de tipo pregunta (AskUserQuestion)
    if (datos.decision !== undefined) {
      return [400, { error: 'Esta petición es una pregunta, no un permiso.' }];
    }
    const resp = datos.respuestas;
    if (!resp || typeof resp !== 'object' || Array.isArray(resp)) {
      return [400, { error: 'Faltan las respuestas.' }];
    }
    const claves = Object.keys(resp);
    if (claves.length !== pet.mapaPreguntas.size) {
      return [400, { error: 'Responde todas las preguntas y solo esas.' }];
    }
    const answers = {};
    for (const clave of claves) {
      if (!pet.mapaPreguntas.has(clave)) {
        return [400, { error: 'Hay una respuesta que no corresponde a ninguna pregunta.' }];
      }
      const valor = resp[clave];
      if (typeof valor !== 'string' || !valor.trim() || valor.length > MAX_RESPUESTA_TEXTO) {
        return [400, { error: 'Cada respuesta debe tener texto (máximo 2000 caracteres).' }];
      }
      answers[pet.mapaPreguntas.get(clave)] = valor.trim();
    }

    const ok = resolverPeticion(id, {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        updatedInput: {
          ...pet.toolInputOriginal,
          answers,
        },
      },
    });
    return ok
      ? [200, { ok: true }]
      : [409, { error: 'Eso ya se contestó o ya no está esperando.' }];
  }

  function soltarPreguntas(ids) {
    if (ids === undefined) {
      ultimoVisibleTodasMs = null;
      visiblesPorSesion.clear();
      for (const [id, pet] of [...pendientes.entries()]) {
        if (pet.tipo === 'pregunta') {
          resolverPeticion(id, null);
        }
      }
      return;
    }
    if (!Array.isArray(ids)) return;
    const objetivo = new Set(
      ids.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().toLowerCase()),
    );
    for (const clave of objetivo) {
      visiblesPorSesion.delete(clave);
    }
    for (const [id, pet] of [...pendientes.entries()]) {
      if (pet.tipo === 'pregunta' && pet.sessionId && objetivo.has(pet.sessionId.toLowerCase())) {
        resolverPeticion(id, null);
      }
    }
  }

  function peticionActual(sesionesOpt = null, sessionId = null) {
    if (pendientes.size === 0) return null;
    let pet;
    let mas;
    if (typeof sessionId === 'string' && sessionId.trim()) {
      const objetivo = sessionId.trim().toLowerCase();
      const propias = [...pendientes.values()].filter(
        (p) => p.sessionId && p.sessionId.toLowerCase() === objetivo,
      );
      if (propias.length === 0) return null;
      pet = propias[0];
      mas = propias.length - 1;
    } else {
      pet = pendientes.values().next().value;
      mas = pendientes.size - 1;
    }
    let nombre = pet.nombreSesion || '';
    if (sesionesOpt && pet.sessionId) {
      const ses = buscarEnLista(sesionesOpt, pet.sessionId);
      if (ses?.nombre) {
        nombre = ses.nombre;
        pet.nombreSesion = nombre;
      }
    }
    const meta = [nombre, mas > 0 ? `${mas} más esperando` : ''].filter(Boolean).join(' · ');
    return {
      id: pet.id,
      tipo: pet.tipo,
      titulo: pet.desc.titulo,
      detalle: pet.desc.detalle,
      meta,
      cuerpo: pet.desc.cuerpo,
      puedeAprobar: pet.desc.puedeAprobar,
      preguntas: pet.desc.preguntas,
    };
  }

  function cantidad() {
    return pendientes.size;
  }

  function cerrar() {
    cerrado = true;
    for (const id of [...pendientes.keys()]) {
      resolverPeticion(id, null);
    }
    detenerMonitor();
  }

  return {
    marcarVisible,
    ventanaVisible,
    recibirAviso,
    responder,
    soltarPreguntas,
    peticionActual,
    cantidad,
    cerrar,
  };
}
