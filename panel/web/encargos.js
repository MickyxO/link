// Vista 4: Lista de jobs (con filtros por proyecto y estado) y Detalle de job.
import { el, anexar, limpiar, crearIcono, crearInsigniaEstado, renderMarkdown } from './dom.js';
import { crearConsolaActividad } from './consola.js';
import { resumirUltimoEncargo, crearBloqueAvance, etiquetaClaseEjecucion } from './avance.js';
import {
  infoEstado,
  textoEspera,
  formatearCompacto,
  formatearEntero,
  formatearSegundos,
  formatearFechaHora,
  sumarUsoEjecuciones,
  parsearDiffPorArchivo,
  agruparEncargos,
  proveedorDeModelo,
  formatearRelativo,
} from './util.js';

const ESTADOS_FILTRO = [
  'trabajando',
  'por-revisar',
  'revisado',
  'aprobado',
  'integrado',
  'interrumpido',
  'claude',
  'descartado',
  'fallo-preparacion',
];

// Botón para retomar el job en Claude Code: el servidor abre una terminal en la carpeta correcta.
function crearBloqueContinuar(detalle, plegablesAbiertos) {
  const c = detalle?.continuar;
  if (!c) return false;
  const estado = el('span', { className: 'continuar-estado', role: 'status' });
  const boton = el('button', { type: 'button', className: 'boton-pildora', disabled: !c.disponible },
    crearIcono('flecha'),
    el('span', { text: c.modo === 'retomar' ? 'Continuar la sesión en Claude' : 'Abrir Claude en el proyecto' }),
  );
  boton.addEventListener('click', async () => {
    boton.disabled = true;
    estado.textContent = 'Abriendo la terminal…';
    try {
      const r = await fetch(`/api/encargos/${encodeURIComponent(detalle.id)}/continuar`, { method: 'POST', headers: { 'X-Link': '1' } });
      const datos = await r.json().catch(() => ({}));
      estado.textContent = r.ok ? `Listo: se abrió en ${datos.donde === 'consola' ? 'una consola' : 'Windows Terminal'}.` : (datos.error || 'No se pudo abrir.');
    } catch {
      estado.textContent = 'Sin conexión con el panel.';
    } finally {
      setTimeout(() => { boton.disabled = !c.disponible; }, 3000);
    }
  });
  const copiar = el('button', { type: 'button', className: 'boton-secundario boton-copiar', text: 'Copiar comando' });
  copiar.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(c.comando || ''); copiar.textContent = 'Copiado'; } catch { copiar.textContent = 'No se pudo copiar'; }
    setTimeout(() => { copiar.textContent = 'Copiar comando'; }, 2000);
  });
  let detallesCmd = false;
  if (c.comando) {
    const clave = `${detalle.id}:continuar-cmd`;
    detallesCmd = el('details', { className: 'continuar-detalles', open: Boolean(plegablesAbiertos?.get(clave)) },
      el('summary', { text: 'Ver el comando' }),
      el('code', { className: 'continuar-comando mono', text: c.comando }),
    );
    detallesCmd.addEventListener('toggle', () => {
      plegablesAbiertos?.set(clave, detallesCmd.open);
    });
  }
  return el('div', { className: 'continuar-bloque' },
    el('div', { className: 'continuar-acciones' }, boton, c.comando ? copiar : false, estado),
    el('p', { className: 'continuar-desc', text: c.descripcion || '' }),
    detallesCmd,
  );
}

export function crearVistaEncargos({ abrirEncargo, volverALista }) {
  const raiz = el('section', { className: 'vista-encargos', 'aria-label': 'Jobs' });

  // ----- Subvista 1: Lista -----
  const filtros = { proyecto: 'todos', estado: 'todos' };
  let ultimoEstado = null;
  let firmaSelectProyecto = '';
  let firmaTablaLista = '';

  const selectProyecto = el('select', { id: 'encargos-filtro-proyecto', className: 'control-select' },
    el('option', { value: 'todos', text: 'Todos los proyectos' }),
  );
  const selectEstado = el('select', { id: 'encargos-filtro-estado', className: 'control-select' },
    el('option', { value: 'todos', text: 'Todos los estados' }),
    ESTADOS_FILTRO.map((est) => el('option', { value: est, text: infoEstado(est, est === 'trabajando').etiqueta })),
  );

  const contadorLista = el('span', { className: 'panel-meta cifras' });
  const contTablaLista = el('div', { className: 'lista-host' });

  const subvistaLista = el('div', { className: 'encargos-lista-vista' },
    el('div', { className: 'panel filtros-fila' },
      el('label', { className: 'filtro-campo', for: 'encargos-filtro-proyecto' },
        el('span', { className: 'filtro-etiqueta', text: 'Proyecto' }),
        selectProyecto,
      ),
      el('label', { className: 'filtro-campo', for: 'encargos-filtro-estado' },
        el('span', { className: 'filtro-etiqueta', text: 'Estado' }),
        selectEstado,
      ),
      contadorLista,
    ),
    el('section', { className: 'panel', 'aria-labelledby': 'tit-encargos-lista' },
      el('header', { className: 'panel-cabecera' },
        el('h2', { id: 'tit-encargos-lista', className: 'panel-titulo', text: 'Jobs' }),
      ),
      contTablaLista,
    ),
  );

  // ----- Subvista 2: Detalle -----
  const consolaDetalle = crearConsolaActividad({ etiqueta: 'Actividad del job' });
  const bloqueAvance = crearBloqueAvance();
  const btnVolver = el('button', {
    type: 'button',
    className: 'boton-secundario',
    text: '← Volver a jobs',
    onClick: volverALista,
  });
  const contResumen = el('div', { className: 'detalle-resumen' });
  const contTimeline = el('div', { className: 'detalle-timeline' });
  const contVerif = el('div', { className: 'detalle-verif' });
  const contBloqueos = el('div', { className: 'detalle-bloqueos' });
  const contDocs = el('div', { className: 'detalle-docs' });
  const contDiff = el('div', { className: 'detalle-diff' });

  const subvistaDetalle = el('div', { className: 'encargo-detalle-vista', hidden: true },
    el('div', { className: 'detalle-barra' }, btnVolver),
    el('section', { className: 'panel', 'aria-label': 'Resumen del job' }, contResumen),
    el('section', { className: 'panel detalle-avance', 'aria-labelledby': 'tit-det-avance' },
      el('header', { className: 'panel-cabecera' },
        el('h2', { id: 'tit-det-avance', className: 'panel-titulo', text: 'Avance' }),
      ),
      bloqueAvance.elemento,
      el('div', { className: 'avance-consola' },
        el('h3', { className: 'encargo-subtitulo', text: 'Paso a paso' }),
        consolaDetalle.elemento,
      ),
    ),
    el('div', { className: 'detalle-dos-col' },
      el('section', { className: 'panel', 'aria-labelledby': 'tit-det-timeline' },
        el('header', { className: 'panel-cabecera' },
          el('h2', { id: 'tit-det-timeline', className: 'panel-titulo', text: 'Línea de tiempo' }),
        ),
        contTimeline,
      ),
      el('div', { className: 'detalle-lateral' },
        el('section', { className: 'panel', 'aria-labelledby': 'tit-det-verif' },
          el('header', { className: 'panel-cabecera' },
            el('h2', { id: 'tit-det-verif', className: 'panel-titulo', text: 'Verificaciones' }),
          ),
          contVerif,
        ),
        el('section', { className: 'panel', 'aria-labelledby': 'tit-det-bloqueos' },
          el('header', { className: 'panel-cabecera' },
            el('h2', { id: 'tit-det-bloqueos', className: 'panel-titulo', text: 'Alertas automáticas' }),
          ),
          contBloqueos,
        ),
      ),
    ),
    el('section', { className: 'panel', 'aria-labelledby': 'tit-det-docs' },
      el('header', { className: 'panel-cabecera' },
        el('h2', { id: 'tit-det-docs', className: 'panel-titulo', text: 'Instrucciones y correcciones' }),
      ),
      contDocs,
    ),
    el('section', { className: 'panel', 'aria-labelledby': 'tit-det-diff' },
      el('header', { className: 'panel-cabecera' },
        el('h2', { id: 'tit-det-diff', className: 'panel-titulo', text: 'Cambios por archivo' }),
      ),
      contDiff,
    ),
  );

  raiz.append(subvistaLista, subvistaDetalle);

  // Estado para preservar <details>, foco y desplazamiento al refrescar el detalle.
  let encargoDetalleId = null;
  let firmaResumen = '';
  let firmaTimeline = '';
  let firmaVerif = '';
  let firmaDocs = '';
  let firmaDiff = '';
  let ddModelo = null;
  let ddTiempo = null;
  let ddSalida = null;
  let ddEntrada = null;
  let ddCache = null;
  let timelineVivoTiempo = null;
  let timelineVivoSalida = null;
  let vivoActual = false;
  let baseSegTotal = 0;
  let baseSegIntento = 0;
  let baseMsDetalle = 0;
  const plegablesAbiertos = new Map();

  function reiniciarFirmasDetalle() {
    firmaResumen = '';
    firmaTimeline = '';
    firmaVerif = '';
    firmaDocs = '';
    firmaDiff = '';
    ddModelo = null;
    ddTiempo = null;
    ddSalida = null;
    ddEntrada = null;
    ddCache = null;
    timelineVivoTiempo = null;
    timelineVivoSalida = null;
    vivoActual = false;
    baseSegTotal = 0;
    baseSegIntento = 0;
    baseMsDetalle = 0;
  }

  function crearPlegable(clave, resumenNodos, contenidoNodo, abiertoInicial = false) {
    const abierto = plegablesAbiertos.has(clave) ? plegablesAbiertos.get(clave) : abiertoInicial;
    const det = el('details', { className: 'plegable', open: abierto },
      el('summary', { className: 'plegable-resumen' }, resumenNodos),
      el('div', { className: 'plegable-cuerpo' }, contenidoNodo),
    );
    det.addEventListener('toggle', () => {
      plegablesAbiertos.set(clave, det.open);
    });
    return det;
  }

  function renderLista(estado, forzar = false) {
    const proyectos = Array.isArray(estado?.proyectos) ? estado.proyectos : [];
    const encargos = Array.isArray(estado?.encargos) ? estado.encargos : [];
    const mapaProyectos = new Map(proyectos.map((p) => [p.id, p.nombre]));

    const nuevaFirmaSel = JSON.stringify(proyectos.map((p) => [p.id, p.nombre]));
    if (nuevaFirmaSel !== firmaSelectProyecto) {
      firmaSelectProyecto = nuevaFirmaSel;
      const previo = filtros.proyecto;
      limpiar(selectProyecto);
      selectProyecto.append(el('option', { value: 'todos', text: 'Todos los proyectos' }));
      for (const p of proyectos) {
        selectProyecto.append(el('option', { value: p.id, text: p.nombre }));
      }
      if (previo !== 'todos' && !mapaProyectos.has(previo)) filtros.proyecto = 'todos';
      selectProyecto.value = filtros.proyecto;
    }

    const filtrados = encargos.filter((e) => {
      if (filtros.proyecto !== 'todos' && e.proyecto !== filtros.proyecto) return false;
      if (filtros.estado !== 'todos' && e.estado !== filtros.estado) return false;
      return true;
    });

    const nuevaFirma = JSON.stringify({ filtros, filtrados });
    if (!forzar && nuevaFirma === firmaTablaLista) return;
    firmaTablaLista = nuevaFirma;

    contadorLista.textContent = `${filtrados.length} de ${encargos.length}`;
    limpiar(contTablaLista);

    if (encargos.length === 0) {
      contTablaLista.append(el('p', { className: 'estado-vacio', text: 'No hay jobs registrados.' }));
      return;
    }
    if (filtrados.length === 0) {
      contTablaLista.append(el('p', { className: 'estado-vacio', text: 'Ningún job coincide con los filtros.' }));
      return;
    }

    const ahoraMs = estado?.ahora ? Date.parse(estado.ahora) : Date.now();
    const lista = el('div', { className: 'lista-encargos' });
    for (const grupo of agruparEncargos(filtrados)) {
      const filas = grupo.encargos.map((e) => {
        const meta = infoEstado(e.estado, e.vivo);
        const guia = textoEspera(e.espera);
        const modelo = e.modeloActual || e.modeloInicial || '';
        const proveedor = proveedorDeModelo(modelo);
        const cuando = formatearRelativo(e.cerrado || e.creado, ahoraMs);
        return el('li', {},
          el('button', {
            type: 'button',
            className: `encargo-fila${e.vivo ? ' fila-viva' : ''}`,
            onClick: () => abrirEncargo(e.id),
          },
            el('span', { className: `encargo-estado-icono tono-${meta.tono}`, title: meta.etiqueta }, crearIcono(meta.icono)),
            el('span', { className: 'encargo-principal' },
              el('span', { className: 'encargo-linea' },
                el('span', { className: 'mono encargo-id', text: e.id }),
                el('span', { className: 'encargo-titulo', text: e.titulo }),
              ),
              el('span', { className: 'encargo-meta' },
                el('span', { className: 'encargo-chip', text: mapaProyectos.get(e.proyecto) || e.proyecto }),
                modelo ? el('span', { className: `encargo-modelo modelo-${proveedor}` },
                  el('span', { className: 'modelo-punto', 'aria-hidden': 'true' }),
                  el('span', { className: 'mono', text: modelo }),
                ) : false,
                guia ? el('span', { className: 'encargo-guia', text: guia }) : false,
              ),
            ),
            el('span', { className: 'encargo-datos' },
              el('span', { className: 'encargo-dato', title: 'Correcciones que pidió Claude' },
                el('small', { text: 'Corr.' }), el('strong', { className: 'cifras', text: String(e.correcciones || 0) })),
              el('span', { className: 'encargo-dato', title: 'Tiempo de trabajo de Gemini' },
                el('small', { text: 'Tiempo' }), el('strong', { className: 'cifras', text: formatearSegundos(e.segundos) })),
              el('span', { className: 'encargo-dato', title: `${formatearEntero(e.uso?.output_tokens || 0)} tokens de salida` },
                el('small', { text: 'Salida' }), el('strong', { className: 'cifras', text: formatearCompacto(e.uso?.output_tokens || 0) })),
              el('span', { className: 'encargo-cuando', text: cuando }),
            ),
          ),
        );
      });
      lista.append(el('section', { className: `grupo-encargos grupo-${grupo.tono}`, 'aria-label': grupo.titulo },
        el('h3', { className: 'grupo-titulo' },
          el('span', { className: 'grupo-punto', 'aria-hidden': 'true' }),
          el('span', { text: grupo.titulo }),
          el('span', { className: 'grupo-cuenta cifras', text: String(grupo.encargos.length) }),
        ),
        el('ul', { className: 'grupo-lista' }, ...filas),
      ));
    }
    contTablaLista.append(lista);
  }

  function renderDetalle(detalle, resumenEstado, { errorCarga = null } = {}) {
    if (errorCarga && !detalle) {
      reiniciarFirmasDetalle();
      bloqueAvance.limpiar();
      limpiar(contResumen);
      contResumen.append(
        el('div', { className: 'alerta-error' },
          crearIcono('alerta'),
          el('span', { text: errorCarga }),
        ),
      );
      limpiar(contTimeline);
      limpiar(contVerif);
      limpiar(contBloqueos);
      limpiar(contDocs);
      limpiar(contDiff);
      return;
    }

    if (!detalle) {
      reiniciarFirmasDetalle();
      bloqueAvance.limpiar();
      limpiar(contResumen);
      contResumen.append(el('p', { className: 'estado-vacio', text: 'Cargando job...' }));
      limpiar(contTimeline);
      limpiar(contVerif);
      limpiar(contBloqueos);
      limpiar(contDocs);
      limpiar(contDiff);
      return;
    }

    const vivo = Boolean(resumenEstado ? resumenEstado.vivo : detalle.avance);
    const espera = resumenEstado?.espera || null;
    const avance = vivo ? (resumenEstado?.avance ?? detalle.avance ?? null) : null;
    const ahoraMs = Date.now();

    // Avance compartido con el inicio (se actualiza sin destruir la consola ni el foco).
    bloqueAvance.actualizar(resumirUltimoEncargo(detalle, { vivo, avance }), ahoraMs);

    // 1. Resumen superior (suma ejecuciones[].uso + intento en curso, nunca usoAcumulado)
    const { uso: usoBase, segundos: segBase } = sumarUsoEjecuciones(detalle.ejecuciones);
    const uso = {
      input_tokens: usoBase.input_tokens + (avance?.uso?.input_tokens || 0),
      output_tokens: usoBase.output_tokens + (avance?.uso?.output_tokens || 0),
      thinking_tokens: usoBase.thinking_tokens + (avance?.uso?.thinking_tokens || 0),
      cache_read_tokens: usoBase.cache_read_tokens + (avance?.uso?.cache_read_tokens || 0),
    };
    const segundosIntento = avance ? Math.max(0, Math.round(Number(avance.segundos) || 0)) : 0;
    const segundos = segBase + segundosIntento;
    const modeloActual = avance?.modelo || detalle.ejecuciones?.at(-1)?.modelo || detalle.modeloInicial || '—';

    vivoActual = Boolean(vivo && avance);
    if (vivoActual) {
      baseSegTotal = segundos;
      baseSegIntento = segundosIntento;
      baseMsDetalle = ahoraMs;
    }

    const nuevaFirmaResumen = JSON.stringify({
      id: detalle.id,
      titulo: detalle.titulo,
      proyecto: detalle.proyecto,
      tipo: detalle.tipo,
      estado: detalle.estado,
      vivo,
      espera,
      correcciones: detalle.correcciones,
      continuar: detalle.continuar,
    });

    if (nuevaFirmaResumen !== firmaResumen) {
      firmaResumen = nuevaFirmaResumen;
      const meta = infoEstado(detalle.estado, vivo);
      const guia = textoEspera(espera);

      ddModelo = el('dd', { className: 'mono', text: modeloActual });
      ddTiempo = el('dd', { className: 'cifras', text: formatearSegundos(segundos) });
      ddSalida = el('dd', { className: 'cifras', title: formatearEntero(uso.output_tokens), text: formatearCompacto(uso.output_tokens) });
      ddEntrada = el('dd', { className: 'cifras', title: formatearEntero(uso.input_tokens), text: formatearCompacto(uso.input_tokens) });
      ddCache = el('dd', { className: 'cifras', title: formatearEntero(uso.cache_read_tokens), text: formatearCompacto(uso.cache_read_tokens) });

      limpiar(contResumen);
      anexar(
        contResumen,
        el('div', { className: 'detalle-cabecera' },
          el('div', null,
            el('div', { className: 'detalle-kicker' },
              el('span', { className: 'mono', text: detalle.id }),
              el('span', { text: '·' }),
              el('span', { text: detalle.proyecto }),
              detalle.tipo ? el('span', { text: `· ${detalle.tipo}` }) : null,
            ),
            el('h1', { className: 'detalle-titulo', text: detalle.titulo }),
          ),
          crearInsigniaEstado(meta.icono, meta.etiqueta, meta.tono),
        ),
        guia
          ? el('div', { className: 'detalle-banner-espera' },
            crearIcono('alerta'),
            el('span', { text: guia }),
          )
          : null,
        crearBloqueContinuar(detalle, plegablesAbiertos),
        el('dl', { className: 'detalle-metricas' },
          el('div', { className: 'metrica-par' },
            el('dt', { text: 'Modelo' }),
            ddModelo,
          ),
          el('div', { className: 'metrica-par' },
            el('dt', { text: 'Tiempo' }),
            ddTiempo,
          ),
          el('div', { className: 'metrica-par' },
            el('dt', { text: 'Salida' }),
            ddSalida,
          ),
          el('div', { className: 'metrica-par' },
            el('dt', { text: 'Entrada' }),
            ddEntrada,
          ),
          el('div', { className: 'metrica-par' },
            el('dt', { text: 'Caché leída' }),
            ddCache,
          ),
          el('div', { className: 'metrica-par' },
            el('dt', { text: 'Correcciones' }),
            el('dd', { className: 'cifras', text: String(detalle.correcciones || 0) }),
          ),
        ),
      );
    } else if (ddTiempo) {
      if (ddModelo && ddModelo.textContent !== modeloActual) ddModelo.textContent = modeloActual;
      const txtTiempo = formatearSegundos(segundos);
      if (ddTiempo.textContent !== txtTiempo) ddTiempo.textContent = txtTiempo;
      if (ddSalida) {
        ddSalida.textContent = formatearCompacto(uso.output_tokens);
        ddSalida.title = formatearEntero(uso.output_tokens);
      }
      if (ddEntrada) {
        ddEntrada.textContent = formatearCompacto(uso.input_tokens);
        ddEntrada.title = formatearEntero(uso.input_tokens);
      }
      if (ddCache) {
        ddCache.textContent = formatearCompacto(uso.cache_read_tokens);
        ddCache.title = formatearEntero(uso.cache_read_tokens);
      }
    }

    // 2. Línea de tiempo combinada de ejecuciones, intento en marcha y revisiones
    const nuevaFirmaTimeline = JSON.stringify({
      id: detalle.id,
      ejecuciones: detalle.ejecuciones,
      revisiones: detalle.revisiones,
      vivo: avance ? { n: avance.n, modelo: avance.modelo, clase: avance.clase, inicio: avance.inicio } : null,
    });

    if (nuevaFirmaTimeline !== firmaTimeline) {
      firmaTimeline = nuevaFirmaTimeline;
      timelineVivoTiempo = null;
      timelineVivoSalida = null;
      limpiar(contTimeline);

      const eventos = [];
      for (const ej of Array.isArray(detalle.ejecuciones) ? detalle.ejecuciones : []) {
        eventos.push({ tipo: 'ejecucion', fecha: ej.fecha || '', orden: ej.n || 0, datos: ej });
      }
      for (const rev of Array.isArray(detalle.revisiones) ? detalle.revisiones : []) {
        eventos.push({ tipo: 'revision', fecha: rev.fecha || '', orden: (rev.n || 0) + 0.5, datos: rev });
      }
      if (avance) {
        eventos.push({ tipo: 'en-marcha', fecha: avance.inicio || '', orden: (avance.n || 0) + 0.25, datos: avance });
      }
      eventos.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.orden - b.orden);

      if (eventos.length === 0) {
        contTimeline.append(el('p', { className: 'estado-vacio', text: 'Aún no hay ejecuciones ni revisiones.' }));
      } else {
        const lista = el('ol', { className: 'timeline-lista' });
        for (const ev of eventos) {
          if (ev.tipo === 'en-marcha') {
            const av = ev.datos;
            const salidaVivo = av.uso?.output_tokens || 0;
            timelineVivoTiempo = el('span', { className: 'cifras', text: formatearSegundos(av.segundos) });
            timelineVivoSalida = el('span', { className: 'cifras', text: `Salida ${formatearCompacto(salidaVivo)}` });
            anexar(
              lista,
              el('li', { className: 'timeline-item timeline-en-marcha' },
                el('div', { className: 'timeline-arriba' },
                  crearInsigniaEstado('pulso', `Intento #${av.n} (en marcha)`, 'activo'),
                  el('span', { className: 'timeline-fecha cifras', text: formatearFechaHora(av.inicio) }),
                ),
                el('div', { className: 'timeline-meta' },
                  el('span', { className: 'mono', text: av.modelo || modeloActual }),
                  timelineVivoTiempo,
                  timelineVivoSalida,
                  el('span', { className: 'texto-sec', text: etiquetaClaseEjecucion(av.clase) }),
                ),
              ),
            );
          } else if (ev.tipo === 'ejecucion') {
            const ej = ev.datos;
            const ok = Boolean(ej.ok);
            const salidaTok = ej.uso?.output_tokens || 0;
            anexar(
              lista,
              el('li', { className: 'timeline-item' },
                el('div', { className: 'timeline-arriba' },
                  crearInsigniaEstado(ok ? 'check' : 'alerta', `Ejecución #${ej.n} (${etiquetaClaseEjecucion(ej.clase)})`, ok ? 'ok' : 'error'),
                  el('span', { className: 'timeline-fecha cifras', text: formatearFechaHora(ej.fecha) }),
                ),
                el('div', { className: 'timeline-meta' },
                  el('span', { className: 'mono', text: ej.modelo || '—' }),
                  el('span', { className: 'cifras', text: formatearSegundos(ej.segundos) }),
                  el('span', { className: 'cifras', text: `Salida ${formatearCompacto(salidaTok)}` }),
                  ej.estado ? el('span', { className: 'texto-sec', text: ej.estado }) : null,
                ),
                ej.error ? el('p', { className: 'timeline-error mono', text: ej.error }) : null,
                Array.isArray(ej.denegados) && ej.denegados.length > 0
                  ? el('p', { className: 'timeline-aviso', text: `Acciones denegadas: ${ej.denegados.join(', ')}` })
                  : null,
              ),
            );
          } else {
            const rev = ev.datos;
            let tonoVeredicto = 'espera';
            let iconoVeredicto = 'reloj';
            let textoVeredicto = 'Pendiente de veredicto';
            if (rev.veredicto === 'aprobado') {
              tonoVeredicto = 'ok';
              iconoVeredicto = 'check';
              textoVeredicto = 'Aprobado';
            } else if (rev.veredicto === 'rechazado') {
              tonoVeredicto = 'error';
              iconoVeredicto = 'cruz';
              textoVeredicto = 'Rechazado';
            }
            anexar(
              lista,
              el('li', { className: 'timeline-item timeline-revision' },
                el('div', { className: 'timeline-arriba' },
                  crearInsigniaEstado(iconoVeredicto, `Revisión #${rev.n} · ${textoVeredicto}`, tonoVeredicto),
                  el('span', { className: 'timeline-fecha cifras', text: formatearFechaHora(rev.fecha) }),
                ),
                el('div', { className: 'timeline-meta' },
                  el('span', { className: 'cifras', text: `${(rev.archivos || []).length} archivo(s)` }),
                  rev.peseA ? el('span', { className: 'texto-ambar', text: `Pese a: ${rev.peseA}` }) : null,
                  rev.principalCambio ? el('span', { className: 'texto-ambar', text: 'La carpeta principal cambió' }) : null,
                ),
              ),
            );
          }
        }
        contTimeline.append(lista);
      }
    } else if (avance) {
      if (timelineVivoTiempo) timelineVivoTiempo.textContent = formatearSegundos(avance.segundos);
      if (timelineVivoSalida) timelineVivoSalida.textContent = `Salida ${formatearCompacto(avance.uso?.output_tokens || 0)}`;
    }

    // 3 y 4. Verificaciones y alertas automáticas (última revisión)
    const ultimaRev = Array.isArray(detalle.revisiones) && detalle.revisiones.length > 0
      ? detalle.revisiones.at(-1)
      : null;

    const nuevaFirmaVerif = JSON.stringify({
      id: detalle.id,
      estado: detalle.estado,
      ultimaRev,
    });

    if (nuevaFirmaVerif !== firmaVerif) {
      firmaVerif = nuevaFirmaVerif;

      limpiar(contVerif);
      if (!ultimaRev) {
        contVerif.append(el('p', { className: 'estado-vacio', text: 'Aparecerán cuando Claude revise el trabajo.' }));
      } else if (!Array.isArray(ultimaRev.verificaciones) || ultimaRev.verificaciones.length === 0) {
        contVerif.append(el('p', { className: 'estado-vacio', text: 'Sin verificaciones registradas.' }));
      } else {
        const listaV = el('ul', { className: 'verif-lista' });
        for (const v of ultimaRev.verificaciones) {
          const falloPrevio = !v.ok && v.pasabaAntes === false;
          const tono = v.ok ? 'ok' : falloPrevio ? 'espera' : 'error';
          const icono = v.ok ? 'check' : 'alerta';
          const etiq = v.ok ? 'Pasa' : falloPrevio ? 'Fallaba antes' : 'Falla';
          anexar(
            listaV,
            el('li', { className: 'verif-item' },
              el('div', { className: 'verif-fila' },
                el('span', { className: 'verif-nombre', text: v.nombre }),
                crearInsigniaEstado(icono, etiq, tono),
                el('span', { className: 'cifras texto-sec', text: `${v.segundos ?? 0} s` }),
              ),
              Array.isArray(v.nuevas) && v.nuevas.length > 0
                ? el('pre', { className: 'md-pre mono', text: v.nuevas.slice(0, 10).join('\n') })
                : null,
            ),
          );
        }
        contVerif.append(listaV);
      }

      limpiar(contBloqueos);
      const bloqueos = Array.isArray(ultimaRev?.bloqueos) ? ultimaRev.bloqueos : [];
      const claves = Array.isArray(ultimaRev?.claves) ? ultimaRev.claves : [];
      const pruebasMod = Array.isArray(ultimaRev?.pruebasModificadas) ? ultimaRev.pruebasModificadas : [];

      if (!ultimaRev) {
        contBloqueos.append(el('p', { className: 'estado-vacio', text: 'Aparecerán cuando Claude revise el trabajo.' }));
      } else if (bloqueos.length === 0 && claves.length === 0 && pruebasMod.length === 0) {
        contBloqueos.append(
          el('div', { className: 'espera-vacio' },
            crearIcono('check', 'texto-verde'),
            el('span', { text: 'Sin bloqueos automáticos.' }),
          ),
        );
      } else {
        const revisado = ['aprobado', 'integrado'].includes(detalle.estado);
        contBloqueos.append(el('p', { className: 'alertas-explica', text: revisado
          ? 'Link las detectó sola al revisar. Claude las revisó una por una y aun así aprobó el job.'
          : 'Link las detectó sola al revisar. Claude debe mirarlas antes de aprobar.' }));
        const grupo = (titulo, tono, items, mono) => el('div', { className: `alertas-grupo alertas-${tono}` },
          el('h3', { className: 'alertas-titulo' },
            crearIcono(tono === 'espera' ? 'info' : 'alerta'),
            el('span', { text: titulo }),
            el('span', { className: 'grupo-cuenta cifras', text: String(items.length) }),
          ),
          el('ul', { className: 'alertas-lista' }, ...items.map((t) => el('li', { className: mono ? 'mono' : '', text: t }))),
        );
        if (bloqueos.length) contBloqueos.append(grupo('Motivos para no aprobar todavía', 'error', bloqueos, false));
        if (claves.length) {
          const lugares = claves.map((c) => String(c).replace(/:\s*posible clave escrita en el código\s*$/i, ''));
          contBloqueos.append(grupo('Posibles claves escritas en el código', 'error', lugares, true));
        }
        if (pruebasMod.length) contBloqueos.append(grupo('Pruebas que Gemini editó', 'espera', pruebasMod, true));
      }
    }

    // 5. Instrucciones y correcciones plegadas (solo se redibuja si cambian los documentos)
    const nuevaFirmaDocs = JSON.stringify({
      id: detalle.id,
      instrucciones: detalle.instrucciones,
      textosCorreccion: detalle.textosCorreccion,
    });
    if (nuevaFirmaDocs !== firmaDocs) {
      firmaDocs = nuevaFirmaDocs;
      limpiar(contDocs);
      const hayDocs = Boolean(detalle.instrucciones) || (Array.isArray(detalle.textosCorreccion) && detalle.textosCorreccion.length > 0);
      if (!hayDocs) {
        contDocs.append(el('p', { className: 'estado-vacio', text: 'Sin instrucciones ni correcciones guardadas.' }));
      } else {
        if (detalle.instrucciones) {
          contDocs.append(
            crearPlegable(
              `${detalle.id}:instrucciones`,
              el('span', { text: 'Instrucciones originales' }),
              renderMarkdown(detalle.instrucciones),
              false,
            ),
          );
        }
        const corrs = Array.isArray(detalle.textosCorreccion) ? detalle.textosCorreccion : [];
        corrs.forEach((texto, idx) => {
          contDocs.append(
            crearPlegable(
              `${detalle.id}:corr-${idx + 1}`,
              el('span', { text: `Corrección ${idx + 1}` }),
              renderMarkdown(texto),
              false,
            ),
          );
        });
      }
    }

    // 6. Diff por archivo (solo se redibuja si cambia el diff o llega una revisión)
    const nuevaFirmaDiff = JSON.stringify({
      id: detalle.id,
      tieneRev: Boolean(ultimaRev),
      diffRecortado: detalle.diffRecortado,
      diffLen: (detalle.diff || '').length,
    });
    if (nuevaFirmaDiff !== firmaDiff) {
      firmaDiff = nuevaFirmaDiff;
      limpiar(contDiff);
      if (detalle.diffRecortado) {
        contDiff.append(
          el('div', { className: 'diff-aviso' },
            crearIcono('alerta'),
            el('span', { text: 'El diff supera 400 KB y se muestra recortado.' }),
          ),
        );
      }

      const archivosDiff = parsearDiffPorArchivo(detalle.diff);
      if (archivosDiff.length === 0) {
        contDiff.append(el('p', {
          className: 'estado-vacio',
          text: ultimaRev
            ? 'Sin diff registrado para este job.'
            : 'Los cambios aparecerán cuando Gemini termine y Claude los revise.',
        }));
      } else {
        for (const f of archivosDiff) {
          const cuerpoArchivo = el('div', { className: 'diff-archivo-cuerpo mono' });
          if (f.binario) {
            cuerpoArchivo.append(el('p', { className: 'estado-vacio', text: 'Archivo binario modificado.' }));
          } else {
            for (const h of f.hunks) {
              cuerpoArchivo.append(el('div', { className: 'diff-hunk', text: h.encabezado }));
              for (const l of h.lineas) {
                const signo = l.tipo === 'add' ? '+' : l.tipo === 'del' ? '-' : l.tipo === 'meta' ? '\\' : ' ';
                cuerpoArchivo.append(
                  el('div', { className: `diff-linea diff-${l.tipo}` },
                    el('span', { className: 'diff-num cifras', text: l.numViejo ?? '' }),
                    el('span', { className: 'diff-num cifras', text: l.numNuevo ?? '' }),
                    el('span', { className: 'diff-signo', text: signo }),
                    el('span', { className: 'diff-texto', text: l.texto }),
                  ),
                );
              }
            }
          }

          const resumenArchivo = el('span', { className: 'diff-archivo-resumen' },
            el('span', { className: `diff-estado diff-estado-${f.estado.toLowerCase()}`, text: f.estado }),
            el('span', { className: 'mono diff-ruta', text: f.archivo }),
            el('span', { className: 'diff-conteo cifras' },
              el('span', { className: 'texto-verde', text: `+${f.agregadas}` }),
              document.createTextNode(' '),
              el('span', { className: 'texto-rojo', text: `-${f.quitadas}` }),
            ),
          );

          contDiff.append(
            crearPlegable(
              `${detalle.id}:diff:${f.archivo}`,
              resumenArchivo,
              cuerpoArchivo,
              archivosDiff.length <= 3,
            ),
          );
        }
      }
    }
  }

  selectProyecto.addEventListener('change', () => {
    filtros.proyecto = selectProyecto.value;
    if (ultimoEstado) renderLista(ultimoEstado, true);
  });
  selectEstado.addEventListener('change', () => {
    filtros.estado = selectEstado.value;
    if (ultimoEstado) renderLista(ultimoEstado, true);
  });

  function mostrarModo(encargoId) {
    if (encargoId) {
      if (encargoId !== encargoDetalleId) {
        encargoDetalleId = encargoId;
        reiniciarFirmasDetalle();
        bloqueAvance.limpiar();
        consolaDetalle.reiniciar(encargoId, 'Sin actividad registrada.');
      }
      subvistaLista.hidden = true;
      subvistaDetalle.hidden = false;
    } else {
      encargoDetalleId = null;
      vivoActual = false;
      subvistaLista.hidden = false;
      subvistaDetalle.hidden = true;
    }
  }

  function tick(ahoraMs = Date.now()) {
    if (!encargoDetalleId) return;
    bloqueAvance.tick(ahoraMs);
    if (!vivoActual) return;
    const delta = Math.max(0, Math.floor((ahoraMs - baseMsDetalle) / 1000));
    if (ddTiempo) {
      const txt = formatearSegundos(baseSegTotal + delta);
      if (ddTiempo.textContent !== txt) ddTiempo.textContent = txt;
    }
    if (timelineVivoTiempo) {
      const txtInt = formatearSegundos(baseSegIntento + delta);
      if (timelineVivoTiempo.textContent !== txtInt) timelineVivoTiempo.textContent = txtInt;
    }
  }

  function fijarFiltroProyecto(proyectoId) {
    filtros.proyecto = proyectoId || 'todos';
    selectProyecto.value = filtros.proyecto;
    if (ultimoEstado) renderLista(ultimoEstado, true);
  }

  function actualizar(estado) {
    ultimoEstado = estado;
    renderLista(estado, false);
  }

  return {
    elemento: raiz,
    actualizar,
    mostrarModo,
    renderDetalle,
    tick,
    fijarFiltroProyecto,
    consolaDetalle,
  };
}
