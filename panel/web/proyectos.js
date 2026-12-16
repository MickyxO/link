// Vista Proyectos: patrón lista y detalle para ver y abrir sesiones de Claude de cada proyecto.
import { el, limpiar, crearIcono, crearInsigniaEstado } from './dom.js';
import { formatearFechaHora, formatearRelativo, normalizarTexto } from './util.js';

const INTERVALO_SESIONES_MS = 15_000;
const MIN_SESIONES_BUSCADOR = 6;
const ENFRIAMIENTO_BOTON_MS = 1500;

// ---------- Funciones puras (se prueban en pruebas/sesiones.test.js) ----------

export function elegirProyectoActivo(proyectos, idSolicitado) {
  const lista = Array.isArray(proyectos) ? proyectos : [];
  if (!lista.length) return null;
  if (!idSolicitado) return lista[0];
  return lista.find((p) => p?.id === idSolicitado) || null;
}

export function filtrarSesiones(sesiones, consulta) {
  const lista = Array.isArray(sesiones) ? sesiones : [];
  const palabras = normalizarTexto(String(consulta || '').trim()).split(/\s+/).filter(Boolean);
  if (!palabras.length) return lista;
  return lista.filter((s) => {
    const encargos = Array.isArray(s?.encargos) ? s.encargos.join(' ') : '';
    const texto = normalizarTexto(`${s?.titulo || ''} ${encargos}`);
    return palabras.every((p) => texto.includes(p));
  });
}

export function textoDestinoTerminal(donde) {
  return donde === 'consola' ? 'una consola' : 'Windows Terminal';
}

export function resultadoAperturaNueva(ok, datos) {
  if (!ok) {
    return {
      limpiarTexto: false,
      tono: 'error',
      mensaje: datos?.error || 'No se pudo abrir la sesión.',
    };
  }
  const destino = textoDestinoTerminal(datos?.donde);
  if (datos?.tareaOmitida) {
    return {
      limpiarTexto: false,
      tono: 'aviso',
      mensaje: `Se abrió en ${destino}, pero se omitió la tarea porque Claude usa un script .cmd/.bat. Conservamos tu texto.`,
    };
  }
  return {
    limpiarTexto: true,
    tono: 'ok',
    mensaje: `Listo: se abrió en ${destino}.`,
  };
}

export function notasDeProyecto(estado, proyectoId) {
  const vacio = { avisos: [], pendientes: [], sugerencias: [] };
  if (!estado || typeof estado !== 'object' || !proyectoId || typeof proyectoId !== 'string') {
    return vacio;
  }

  const filtrarNotas = (lista) => {
    if (!Array.isArray(lista)) return [];
    const res = [];
    for (const item of lista) {
      if (!item || typeof item !== 'object') continue;
      if (item.proyecto !== proyectoId || item.proyecto === 'general') continue;
      if (typeof item.texto !== 'string') continue;
      const texto = item.texto.trim();
      if (texto) res.push(texto);
    }
    return res;
  };

  const encargosIds = new Set();
  if (Array.isArray(estado.encargos)) {
    for (const e of estado.encargos) {
      if (e && typeof e === 'object' && typeof e.id === 'string' && e.proyecto === proyectoId) {
        encargosIds.add(e.id);
      }
    }
  }

  const avisos = Array.isArray(estado.avisos)
    ? estado.avisos.filter((a) => a && typeof a === 'object' && typeof a.encargo === 'string' && encargosIds.has(a.encargo))
    : [];

  return {
    avisos,
    pendientes: filtrarNotas(estado.bitacora?.pendientes),
    sugerencias: filtrarNotas(estado.bitacora?.sugerencias),
  };
}

function textoEncargosProyecto(enc) {
  const abiertos = Number(enc?.abiertos) || 0;
  const total = Number(enc?.total) || 0;
  if (total === 0) return { texto: 'Sin jobs', alerta: false };
  if (abiertos > 0) {
    const ab = `${abiertos} ${abiertos === 1 ? 'abierto' : 'abiertos'}`;
    return { texto: `${ab} · ${total} total`, alerta: true };
  }
  return { texto: `${total} ${total === 1 ? 'job' : 'jobs'}`, alerta: false };
}

// ---------- Vista ----------

export function crearVistaProyectos({ abrirProyecto, abrirEncargo, abrirProyectoEnEncargos }) {
  const raiz = el('section', { className: 'vista-proyectos', 'aria-label': 'Proyectos y sesiones de Claude' });

  // Estado persistente entre refrescos.
  let activa = false;
  let conectado = true;
  let ultimoEstado = null;
  let idSolicitado = null;
  let proyectoElegidoId = null;
  let proyectoDetalleApi = null;
  let sesionesActuales = [];
  let claudeDisponible = null;
  let cargandoSesiones = false;
  let cargadoParaProyecto = null;
  let errorSesiones = null;
  let tokenCarga = 0;
  let timerRefresco = null;
  let abriendoNueva = false;

  const borradores = new Map();
  const busquedas = new Map();
  const retomando = new Set();
  const estadosFila = new Map();

  let firmaMenu = '';
  let firmaCabecera = '';
  let firmaNotas = '';
  let firmaSesiones = '';

  // ----- Panel izquierdo: lista de proyectos -----
  const cuentaProyectos = el('span', { className: 'panel-meta cifras' });
  const listaMenu = el('div', { className: 'proyectos-menu', role: 'list' });
  const panelLista = el('aside', { className: 'tarjeta proyectos-panel-lista', 'aria-label': 'Proyectos registrados' },
    el('div', { className: 'proyectos-panel-cabecera' },
      el('h2', { className: 'tarjeta-titulo', text: 'Proyectos' }),
      cuentaProyectos,
    ),
    listaMenu,
  );

  // ----- Panel derecho: detalle del proyecto elegido -----
  const avisoVacio = el('article', { className: 'tarjeta proyectos-vacio-panel', hidden: true });
  const nombreEl = el('h1', { className: 'proyectos-nombre' });
  const rutaEl = el('p', { className: 'proyectos-ruta mono' });
  const btnVerEncargos = el('button', {
    type: 'button',
    className: 'boton-secundario proyectos-ver-encargos',
    text: 'Ver jobs',
    onClick: () => { if (proyectoElegidoId) abrirProyectoEnEncargos(proyectoElegidoId); },
  });
  const tarjetaCabecera = el('article', { className: 'tarjeta proyectos-cabecera' },
    el('div', { className: 'proyectos-cabecera-info' }, nombreEl, rutaEl),
    btnVerEncargos,
  );

  const avisoClaude = el('div', { className: 'proyectos-aviso-claude', role: 'status', hidden: true },
    crearIcono('alerta'),
    el('span', { text: 'No se encontró Claude Code en esta computadora. No se pueden abrir ni retomar sesiones.' }),
  );

  // Tarjetas de pendientes y sugerencias del proyecto elegido.
  const listaPendientes = el('ul', { className: 'sigue-lista' });
  const listaSugerencias = el('ul', { className: 'ideas-lista' });
  const cabeceraNota = (id, icono, texto, tono) => el('div', { className: `tarjeta-cabecera tono-${tono}` },
    el('span', { className: 'tarjeta-icono' }, crearIcono(icono)),
    el('h2', { id, className: 'tarjeta-titulo', text: texto }),
  );
  const tarjetaPendientes = el('article', { className: 'tarjeta', 'aria-labelledby': 'tit-proyecto-pendiente' },
    cabeceraNota('tit-proyecto-pendiente', 'reloj', 'Pendiente', 'ambar'),
    listaPendientes,
  );
  const tarjetaSugerencias = el('article', { className: 'tarjeta tarjeta-ideas', 'aria-labelledby': 'tit-proyecto-ideas' },
    cabeceraNota('tit-proyecto-ideas', 'chispa', 'Sugerencias de Link', 'violeta'),
    listaSugerencias,
  );
  const bloqueNotas = el('div', { className: 'proyectos-notas', hidden: true },
    tarjetaPendientes,
    tarjetaSugerencias,
  );

  // Bloque "Nueva sesión" (DOM fijo: nunca se recrea al refrescar sesiones).
  const textareaTarea = el('textarea', {
    id: 'proyectos-nueva-tarea',
    className: 'proyectos-tarea',
    rows: '3',
    maxlength: '4000',
    placeholder: '¿Qué quieres que haga Link en este proyecto?',
    'aria-label': '¿Qué quieres que haga Link en este proyecto? (opcional)',
  });
  const btnAbrirNueva = el('button', { type: 'button', className: 'boton-pildora' },
    crearIcono('flecha'),
    el('span', { text: 'Abrir en Claude' }),
  );
  const estadoNueva = el('span', { className: 'proyectos-estado', role: 'status', 'aria-live': 'polite' });

  const tarjetaNueva = el('article', { className: 'tarjeta proyectos-nueva', 'aria-labelledby': 'tit-nueva-sesion' },
    el('div', { className: 'proyectos-bloque-cabecera' },
      el('h2', { id: 'tit-nueva-sesion', className: 'tarjeta-titulo', text: 'Nueva sesión' }),
      el('span', { className: 'proyectos-atajo', text: 'Ctrl+Enter para abrir · Opcional' }),
    ),
    textareaTarea,
    el('div', { className: 'proyectos-nueva-acciones' },
      btnAbrirNueva,
      estadoNueva,
    ),
  );

  // Bloque "Sesiones" (el buscador vive fuera de la lista para conservar foco y texto).
  const cuentaSesiones = el('span', { className: 'chip cifras' });
  const inputBuscar = el('input', {
    id: 'proyectos-buscar-sesiones',
    type: 'search',
    className: 'control-input proyectos-buscar',
    placeholder: 'Buscar sesiones…',
    'aria-label': 'Buscar sesiones',
    autocomplete: 'off',
    hidden: true,
  });
  const contSesiones = el('div', { className: 'proyectos-sesiones-cuerpo' });
  const tarjetaSesiones = el('article', { className: 'tarjeta proyectos-sesiones', 'aria-labelledby': 'tit-sesiones-proyecto' },
    el('div', { className: 'proyectos-sesiones-cabecera' },
      el('div', { className: 'proyectos-sesiones-titulos' },
        el('h2', { id: 'tit-sesiones-proyecto', className: 'tarjeta-titulo', text: 'Sesiones' }),
        cuentaSesiones,
      ),
      inputBuscar,
    ),
    contSesiones,
  );

  const panelDetalle = el('div', { className: 'proyectos-detalle' },
    avisoVacio,
    tarjetaCabecera,
    avisoClaude,
    bloqueNotas,
    tarjetaNueva,
    tarjetaSesiones,
  );

  const diseno = el('div', { className: 'proyectos-diseno' }, panelLista, panelDetalle);
  raiz.append(diseno);

  // ----- Helpers de estado y controles -----

  function mostrarEstadoNueva(texto, tono = '') {
    estadoNueva.textContent = texto || '';
    estadoNueva.className = tono ? `proyectos-estado proyectos-estado-${tono}` : 'proyectos-estado';
  }

  function actualizarEstadoControles() {
    const sinClaude = claudeDisponible === false;
    avisoClaude.hidden = !sinClaude;

    const deshabilitado = !proyectoElegidoId || abriendoNueva || sinClaude || !conectado;
    btnAbrirNueva.disabled = deshabilitado;
    if (sinClaude) {
      btnAbrirNueva.title = 'No se encontró Claude Code en esta computadora.';
    } else if (!conectado) {
      btnAbrirNueva.title = 'Sin conexión con el panel.';
    } else {
      btnAbrirNueva.removeAttribute('title');
    }
  }

  function obtenerProyectoActual() {
    const proyectos = Array.isArray(ultimoEstado?.proyectos) ? ultimoEstado.proyectos : [];
    const encontrado = proyectos.find((p) => p.id === proyectoElegidoId) || null;
    if (encontrado) return encontrado;
    if (proyectoDetalleApi && proyectoDetalleApi.id === proyectoElegidoId) return proyectoDetalleApi;
    return null;
  }

  function cambiarProyectoElegido(nuevoId) {
    if (nuevoId === proyectoElegidoId) return;
    if (proyectoElegidoId) {
      borradores.set(proyectoElegidoId, textareaTarea.value);
      busquedas.set(proyectoElegidoId, inputBuscar.value);
    }
    proyectoElegidoId = nuevoId || null;
    proyectoDetalleApi = null;
    sesionesActuales = [];
    claudeDisponible = null;
    cargadoParaProyecto = null;
    errorSesiones = null;
    abriendoNueva = false;
    retomando.clear();
    estadosFila.clear();
    firmaSesiones = '';
    firmaCabecera = '';
    firmaNotas = '';

    textareaTarea.value = proyectoElegidoId ? (borradores.get(proyectoElegidoId) || '') : '';
    inputBuscar.value = proyectoElegidoId ? (busquedas.get(proyectoElegidoId) || '') : '';
    mostrarEstadoNueva('');
    pintarMenu();
    pintarCabecera();
    pintarNotas();
    actualizarEstadoControles();

    if (proyectoElegidoId && activa) {
      cargarSesiones(proyectoElegidoId, { silencioso: false });
      programarRefresco();
    } else {
      pintarSesiones();
    }
  }

  function resolverSeleccionDesdeEstado() {
    const proyectos = Array.isArray(ultimoEstado?.proyectos) ? ultimoEstado.proyectos : [];
    if (!ultimoEstado) {
      if (idSolicitado && idSolicitado !== proyectoElegidoId) {
        cambiarProyectoElegido(idSolicitado);
      }
      return;
    }
    const elegido = elegirProyectoActivo(proyectos, idSolicitado);
    if (elegido) {
      if (elegido.id !== proyectoElegidoId) cambiarProyectoElegido(elegido.id);
    } else if (idSolicitado) {
      if (idSolicitado !== proyectoElegidoId) cambiarProyectoElegido(idSolicitado);
    } else if (proyectoElegidoId !== null) {
      cambiarProyectoElegido(null);
    }
  }

  // ----- Pintado incremental -----

  function pintarMenu() {
    const proyectos = Array.isArray(ultimoEstado?.proyectos) ? ultimoEstado.proyectos : [];
    const ahoraMs = Date.parse(ultimoEstado?.ahora || '') || Date.now();
    const nuevaFirma = JSON.stringify([
      proyectoElegidoId,
      Math.floor(ahoraMs / 60000),
      proyectos.map((p) => [p.id, p.nombre, p.ultimo, p.encargos?.abiertos, p.encargos?.total]),
    ]);
    if (nuevaFirma === firmaMenu) return;
    firmaMenu = nuevaFirma;

    cuentaProyectos.textContent = proyectos.length ? String(proyectos.length) : '';
    limpiar(listaMenu);

    if (!ultimoEstado) {
      listaMenu.append(el('p', { className: 'estado-vacio', text: 'Cargando proyectos…' }));
      return;
    }
    if (!proyectos.length) {
      listaMenu.append(el('p', { className: 'estado-vacio', text: 'Sin proyectos registrados.' }));
      return;
    }

    for (const p of proyectos) {
      const seleccionado = p.id === proyectoElegidoId;
      const enc = textoEncargosProyecto(p.encargos);
      listaMenu.append(el('button', {
        type: 'button',
        role: 'listitem',
        className: 'proyectos-item',
        'aria-current': seleccionado ? 'true' : false,
        onClick: () => abrirProyecto(p.id),
      },
        el('span', { className: 'proyectos-item-arriba' },
          el('span', { className: 'proyectos-item-nombre', text: p.nombre }),
          el('span', { className: 'proyectos-item-ultimo', text: formatearRelativo(p.ultimo, ahoraMs) }),
        ),
        el('span', { className: `proyectos-item-meta cifras${enc.alerta ? ' texto-ambar' : ''}`, text: enc.texto }),
      ));
    }
  }

  function pintarCabecera() {
    const proyectos = Array.isArray(ultimoEstado?.proyectos) ? ultimoEstado.proyectos : [];
    const actual = obtenerProyectoActual();
    const proyectoInexistente = Boolean(ultimoEstado && idSolicitado && !proyectos.some((p) => p.id === idSolicitado));
    const sinProyectos = Boolean(ultimoEstado && proyectos.length === 0 && !idSolicitado);

    const nuevaFirma = JSON.stringify([
      Boolean(ultimoEstado),
      sinProyectos,
      proyectoInexistente,
      actual?.id || null,
      actual?.nombre || null,
      actual?.ruta || null,
      idSolicitado,
    ]);
    if (nuevaFirma === firmaCabecera) return;
    firmaCabecera = nuevaFirma;

    if (sinProyectos || proyectoInexistente) {
      avisoVacio.hidden = false;
      tarjetaCabecera.hidden = true;
      tarjetaNueva.hidden = true;
      tarjetaSesiones.hidden = true;
      avisoClaude.hidden = true;
      limpiar(avisoVacio);
      avisoVacio.append(el('p', {
        className: 'estado-vacio',
        text: proyectoInexistente
          ? `No se encontró el proyecto «${idSolicitado}».`
          : 'No hay proyectos registrados todavía.',
      }));
      return;
    }

    avisoVacio.hidden = true;
    tarjetaCabecera.hidden = false;
    tarjetaNueva.hidden = false;
    tarjetaSesiones.hidden = false;

    nombreEl.textContent = actual?.nombre || proyectoElegidoId || 'Proyecto';
    rutaEl.textContent = actual?.ruta || '';
    rutaEl.title = actual?.ruta || '';
    rutaEl.hidden = !actual?.ruta;
    btnVerEncargos.disabled = !proyectoElegidoId;
  }

  function pintarNotas() {
    const proyectos = Array.isArray(ultimoEstado?.proyectos) ? ultimoEstado.proyectos : [];
    const proyectoInexistente = Boolean(ultimoEstado && idSolicitado && !proyectos.some((p) => p.id === idSolicitado));
    const sinProyectos = Boolean(ultimoEstado && proyectos.length === 0 && !idSolicitado);
    const ocultar = !ultimoEstado || !proyectoElegidoId || sinProyectos || proyectoInexistente;

    if (ocultar) {
      const nuevaFirma = JSON.stringify([true, proyectoElegidoId]);
      if (nuevaFirma === firmaNotas) return;
      firmaNotas = nuevaFirma;
      bloqueNotas.hidden = true;
      limpiar(listaPendientes);
      limpiar(listaSugerencias);
      return;
    }

    const { avisos, pendientes, sugerencias } = notasDeProyecto(ultimoEstado, proyectoElegidoId);
    const nuevaFirma = JSON.stringify([false, proyectoElegidoId, avisos, pendientes, sugerencias]);
    if (nuevaFirma === firmaNotas) return;
    firmaNotas = nuevaFirma;

    bloqueNotas.hidden = false;
    limpiar(listaPendientes);
    for (const a of avisos) {
      const tono = a.tipo === 'trabajando' ? 'vivo' : 'espera';
      listaPendientes.append(el('li', {},
        el('button', { type: 'button', className: `sigue-item sigue-${tono}`, onClick: () => abrirEncargo(a.encargo) },
          el('span', { className: 'sigue-punto', 'aria-hidden': 'true' }),
          el('span', { className: 'sigue-texto' },
            el('span', { text: a.texto }),
            el('small', { text: a.encargo }),
          ),
          crearIcono('flecha', 'sigue-flecha'),
        ),
      ));
    }
    for (const texto of pendientes) {
      listaPendientes.append(el('li', {},
        el('div', { className: 'sigue-item sigue-nota' },
          el('span', { className: 'sigue-punto', 'aria-hidden': 'true' }),
          el('span', { className: 'sigue-texto' },
            el('span', { text: texto }),
          ),
        ),
      ));
    }
    if (!avisos.length && !pendientes.length) {
      listaPendientes.append(el('li', { className: 'vacio', text: 'Nada pendiente en este proyecto.' }));
    }

    limpiar(listaSugerencias);
    sugerencias.forEach((texto, i) => listaSugerencias.append(el('li', { className: 'idea' },
      el('span', { className: 'idea-num cifras', text: String(i + 1).padStart(2, '0') }),
      el('span', { className: 'sigue-texto' },
        el('span', { text: texto }),
      ),
    )));
    if (!sugerencias.length) {
      listaSugerencias.append(el('li', { className: 'vacio', text: 'Sin sugerencias para este proyecto.' }));
    }
  }

  function pintarSesiones(forzar = false) {
    const ahoraMs = Date.parse(ultimoEstado?.ahora || '') || Date.now();
    const consulta = inputBuscar.value;
    const filtradas = filtrarSesiones(sesionesActuales, consulta);
    const mostrarBuscador = sesionesActuales.length >= MIN_SESIONES_BUSCADOR;
    inputBuscar.hidden = !mostrarBuscador;

    const total = sesionesActuales.length;
    if (cargandoSesiones && cargadoParaProyecto !== proyectoElegidoId) {
      cuentaSesiones.textContent = '…';
    } else if (mostrarBuscador && consulta.trim()) {
      cuentaSesiones.textContent = `${filtradas.length} de ${total}`;
    } else {
      cuentaSesiones.textContent = String(total);
    }

    const estadosActuales = [...estadosFila.entries()];
    const nuevaFirma = JSON.stringify([
      proyectoElegidoId,
      cargandoSesiones,
      cargadoParaProyecto === proyectoElegidoId,
      errorSesiones,
      conectado,
      claudeDisponible,
      consulta,
      Math.floor(ahoraMs / 60000),
      [...retomando],
      estadosActuales,
      filtradas,
    ]);
    if (!forzar && nuevaFirma === firmaSesiones) return;
    firmaSesiones = nuevaFirma;

    // Si el foco estaba en un botón Retomar dentro de la lista, recordamos su sesión para devolverlo.
    const activo = document.activeElement;
    const focoSesionId = activo && contSesiones.contains(activo) ? activo.dataset?.retomarId || null : null;

    limpiar(contSesiones);

    if (!proyectoElegidoId) {
      contSesiones.append(el('p', { className: 'estado-vacio', text: 'Elige un proyecto para ver sus sesiones.' }));
      return;
    }

    const tieneDatos = cargadoParaProyecto === proyectoElegidoId;

    if (cargandoSesiones && !tieneDatos) {
      contSesiones.append(el('p', { className: 'estado-vacio', text: 'Cargando sesiones…' }));
      return;
    }

    if ((errorSesiones || !conectado) && !tieneDatos) {
      contSesiones.append(el('div', { className: 'alerta-error' },
        crearIcono('alerta'),
        el('span', { text: errorSesiones || 'Sin conexión con el panel.' }),
      ));
      return;
    }

    if (errorSesiones || !conectado) {
      contSesiones.append(el('p', {
        className: 'proyectos-sesiones-aviso',
        text: 'Sin conexión: mostrando las últimas sesiones cargadas.',
      }));
    }

    if (total === 0) {
      contSesiones.append(el('p', { className: 'estado-vacio', text: 'Todavía no hay sesiones de Claude en este proyecto.' }));
      return;
    }

    if (filtradas.length === 0) {
      contSesiones.append(el('p', { className: 'estado-vacio', text: 'Ninguna sesión coincide con la búsqueda.' }));
      return;
    }

    const lista = el('ul', { className: 'proyectos-sesiones-lista' });
    const sinClaude = claudeDisponible === false;

    for (const s of filtradas) {
      const encargos = Array.isArray(s.encargos) ? s.encargos : [];
      const ultimoEncargo = encargos.at(-1) || null;
      const ocupada = retomando.has(s.id);
      const avisoFila = estadosFila.get(s.id) || null;

      const btnRetomar = el('button', {
        type: 'button',
        className: 'boton-secundario proyectos-btn-retomar',
        text: ocupada ? 'Abriendo…' : 'Retomar',
        disabled: ocupada || sinClaude || !conectado,
        dataset: { retomarId: s.id },
        title: sinClaude
          ? 'No se encontró Claude Code en esta computadora.'
          : !conectado
            ? 'Sin conexión con el panel.'
            : (s.reciente ? 'Retomar en una copia para no interferir con la sesión abierta' : 'Retomar esta sesión en Claude'),
        onClick: () => retomarSesion(s),
      });

      const meta = el('div', { className: 'proyectos-sesion-meta' },
        el('span', {
          className: 'proyectos-sesion-cuando',
          text: formatearRelativo(s.ultimo, ahoraMs),
          title: formatearFechaHora(s.ultimo),
        }),
        s.reciente ? crearInsigniaEstado('pulso', 'Reciente', 'activo') : false,
        s.reciente ? el('span', { className: 'proyectos-sesion-nota', text: 'Se abrirá una copia' }) : false,
        ultimoEncargo
          ? el('button', {
            type: 'button',
            className: 'proyectos-sesion-encargos',
            text: encargos.length === 1 ? '1 job' : `${encargos.length} jobs`,
            title: `Abrir el último job (${ultimoEncargo})`,
            onClick: () => abrirEncargo(ultimoEncargo),
          })
          : false,
      );

      const acciones = el('div', { className: 'proyectos-sesion-acciones' },
        btnRetomar,
        avisoFila
          ? el('span', {
            className: `proyectos-sesion-estado${avisoFila.tono ? ` proyectos-estado-${avisoFila.tono}` : ''}`,
            role: 'status',
            text: avisoFila.texto,
          })
          : false,
      );

      lista.append(el('li', { className: 'proyectos-sesion-fila' },
        el('div', { className: 'proyectos-sesion-info' },
          el('div', { className: 'proyectos-sesion-titulo', text: s.titulo, title: s.titulo }),
          meta,
        ),
        acciones,
      ));
    }

    contSesiones.append(lista);

    if (focoSesionId) {
      const boton = contSesiones.querySelector(`button[data-retomar-id="${focoSesionId}"]`);
      if (boton && !boton.disabled) boton.focus({ preventScroll: true });
    }
  }

  // ----- Red y acciones -----

  async function cargarSesiones(proyectoId, { silencioso = false } = {}) {
    if (!proyectoId) return;
    const token = ++tokenCarga;
    if (!silencioso) {
      cargandoSesiones = true;
      errorSesiones = null;
      pintarSesiones();
    }
    try {
      const r = await fetch(`/api/proyectos/${encodeURIComponent(proyectoId)}/sesiones`, { cache: 'no-store' });
      if (token !== tokenCarga || proyectoId !== proyectoElegidoId) return;
      const datos = await r.json().catch(() => ({}));
      if (token !== tokenCarga || proyectoId !== proyectoElegidoId) return;
      if (!r.ok) {
        errorSesiones = datos.error || `No se pudieron cargar las sesiones (${r.status}).`;
        if (!silencioso) {
          sesionesActuales = [];
          claudeDisponible = null;
        }
      } else {
        if (datos.proyecto) proyectoDetalleApi = datos.proyecto;
        sesionesActuales = Array.isArray(datos.sesiones) ? datos.sesiones : [];
        claudeDisponible = typeof datos.claude === 'boolean' ? datos.claude : true;
        errorSesiones = null;
        cargadoParaProyecto = proyectoId;
      }
    } catch {
      if (token !== tokenCarga || proyectoId !== proyectoElegidoId) return;
      errorSesiones = 'Sin conexión con el panel.';
    } finally {
      if (token === tokenCarga && proyectoId === proyectoElegidoId) {
        cargandoSesiones = false;
        pintarCabecera();
        actualizarEstadoControles();
        pintarSesiones();
      }
    }
  }

  async function abrirNuevaSesion() {
    if (!proyectoElegidoId || abriendoNueva || claudeDisponible === false || !conectado) return;
    const proyectoId = proyectoElegidoId;
    const tarea = textareaTarea.value;
    abriendoNueva = true;
    actualizarEstadoControles();
    mostrarEstadoNueva('Abriendo la terminal…');

    let enfriamiento = false;
    try {
      const r = await fetch(`/api/proyectos/${encodeURIComponent(proyectoId)}/sesiones`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Link': '1',
        },
        body: JSON.stringify({ tarea }),
      });
      const datos = await r.json().catch(() => ({}));
      if (proyectoId !== proyectoElegidoId) return;
      const res = resultadoAperturaNueva(r.ok, datos);
      if (res.limpiarTexto) {
        textareaTarea.value = '';
        borradores.delete(proyectoId);
      }
      mostrarEstadoNueva(res.mensaje, res.tono);
      enfriamiento = r.ok;
    } catch {
      if (proyectoId !== proyectoElegidoId) return;
      mostrarEstadoNueva('Sin conexión con el panel.', 'error');
    } finally {
      if (enfriamiento) {
        setTimeout(() => {
          abriendoNueva = false;
          actualizarEstadoControles();
        }, ENFRIAMIENTO_BOTON_MS);
      } else {
        abriendoNueva = false;
        actualizarEstadoControles();
      }
    }
  }

  async function retomarSesion(sesion) {
    if (!proyectoElegidoId || !sesion?.id || retomando.has(sesion.id) || claudeDisponible === false || !conectado) return;
    const proyectoId = proyectoElegidoId;
    retomando.add(sesion.id);
    estadosFila.set(sesion.id, { texto: 'Abriendo la terminal…', tono: '' });
    pintarSesiones(true);

    let enfriamiento = false;
    try {
      const r = await fetch(`/api/proyectos/${encodeURIComponent(proyectoId)}/sesiones/${encodeURIComponent(sesion.id)}/retomar`, {
        method: 'POST',
        headers: { 'X-Link': '1' },
      });
      const datos = await r.json().catch(() => ({}));
      if (proyectoId !== proyectoElegidoId) return;
      if (r.ok) {
        const destino = textoDestinoTerminal(datos.donde);
        const msg = datos.copia
          ? `Listo: se abrió una copia en ${destino}.`
          : `Listo: se abrió en ${destino}.`;
        estadosFila.set(sesion.id, { texto: msg, tono: 'ok' });
        enfriamiento = true;
      } else {
        estadosFila.set(sesion.id, { texto: datos.error || 'No se pudo retomar la sesión.', tono: 'error' });
      }
    } catch {
      if (proyectoId !== proyectoElegidoId) return;
      estadosFila.set(sesion.id, { texto: 'Sin conexión con el panel.', tono: 'error' });
    } finally {
      if (enfriamiento) {
        setTimeout(() => {
          retomando.delete(sesion.id);
          if (proyectoId === proyectoElegidoId) pintarSesiones(true);
        }, ENFRIAMIENTO_BOTON_MS);
      } else {
        retomando.delete(sesion.id);
        if (proyectoId === proyectoElegidoId) pintarSesiones(true);
      }
    }
  }

  function detenerRefresco() {
    if (timerRefresco) {
      clearTimeout(timerRefresco);
      timerRefresco = null;
    }
  }

  function programarRefresco() {
    detenerRefresco();
    if (!activa || document.hidden || !proyectoElegidoId) return;
    timerRefresco = setTimeout(async () => {
      if (!activa || document.hidden || !proyectoElegidoId) return;
      await cargarSesiones(proyectoElegidoId, { silencioso: true });
      programarRefresco();
    }, INTERVALO_SESIONES_MS);
  }

  // ----- Eventos de controles -----

  textareaTarea.addEventListener('input', () => {
    if (proyectoElegidoId) borradores.set(proyectoElegidoId, textareaTarea.value);
  });

  textareaTarea.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
      ev.preventDefault();
      abrirNuevaSesion();
    }
  });

  btnAbrirNueva.addEventListener('click', abrirNuevaSesion);

  inputBuscar.addEventListener('input', () => {
    if (proyectoElegidoId) busquedas.set(proyectoElegidoId, inputBuscar.value);
    pintarSesiones();
  });

  // ----- API de la vista -----

  function activar(proyectoIdRuta) {
    const estabaActiva = activa;
    activa = true;
    idSolicitado = proyectoIdRuta || null;

    const proyectos = Array.isArray(ultimoEstado?.proyectos) ? ultimoEstado.proyectos : [];
    const destino = ultimoEstado ? (elegirProyectoActivo(proyectos, idSolicitado)?.id || idSolicitado) : idSolicitado;

    if (destino && destino !== proyectoElegidoId) {
      cambiarProyectoElegido(destino);
    } else if (!destino && ultimoEstado) {
      resolverSeleccionDesdeEstado();
    } else if (proyectoElegidoId) {
      // Al entrar a la vista o re-entrar, siempre refresca sesiones (sin borrar lo escrito).
      cargarSesiones(proyectoElegidoId, { silencioso: estabaActiva && cargadoParaProyecto === proyectoElegidoId });
      programarRefresco();
    } else {
      pintarMenu();
      pintarCabecera();
      pintarNotas();
      actualizarEstadoControles();
      pintarSesiones();
    }
  }

  function desactivar() {
    activa = false;
    detenerRefresco();
  }

  function alCambiarVisibilidad(visible) {
    if (!activa) return;
    if (visible) {
      if (proyectoElegidoId) {
        cargarSesiones(proyectoElegidoId, { silencioso: true });
        programarRefresco();
      }
    } else {
      detenerRefresco();
    }
  }

  function actualizar(estado, opciones = {}) {
    ultimoEstado = estado;
    if (typeof opciones.conectado === 'boolean') conectado = opciones.conectado;
    resolverSeleccionDesdeEstado();
    pintarMenu();
    pintarCabecera();
    pintarNotas();
    actualizarEstadoControles();
    pintarSesiones();
  }

  return {
    elemento: raiz,
    activar,
    desactivar,
    actualizar,
    alCambiarVisibilidad,
  };
}
