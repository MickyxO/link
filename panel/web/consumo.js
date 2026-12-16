// Vista 2 y 3: Consumo de tokens (gráficas + tabla) y comparativa de Modelos.
import { el, limpiar, crearIcono, crearInsigniaEstado } from './dom.js';
import { crearGraficaColumnasApiladas } from './graficas.js';
import {
  MEDIDAS_CONSUMO,
  PERIODOS_CONSUMO,
  asignarColoresModelos,
  filtrarConsumo,
  construirSerieDiaria,
  agruparConsumoPorProyecto,
  agruparConsumoPorModelo,
  agruparLimitePorModelo,
  textoLimite,
  formatearEntero,
  formatearCompacto,
  formatearSegundos,
  formatearDiaLargo,
  resumirPeriodo,
  textosFranja,
  esFechaValida,
  fechaLocalIso,
} from './util.js';

export function crearVistaConsumo() {
  const raiz = el('section', { className: 'vista-consumo', 'aria-label': 'Consumo y modelos' });

  // Estado persistente de filtros (sobrevive a cada actualización de datos).
  const filtros = {
    periodo: '7d',
    proyecto: 'todos',
    medida: 'salida', // La salida es siempre la medida inicial.
  };

  let ultimoEstado = null;
  let firmaProyectosSelect = '';
  let firmaRenderConsumo = '';
  let firmaRenderModelos = '';

  // Barra de filtros en una sola fila
  const selectPeriodo = el('select', { id: 'filtro-periodo', className: 'control-select' },
    PERIODOS_CONSUMO.map((p) => el('option', { value: p.id, text: p.etiqueta })),
  );
  selectPeriodo.value = filtros.periodo;

  const selectProyecto = el('select', { id: 'filtro-proyecto', className: 'control-select' },
    el('option', { value: 'todos', text: 'Todos los proyectos' }),
  );

  const selectMedida = el('select', { id: 'filtro-medida', className: 'control-select' },
    MEDIDAS_CONSUMO.map((m) => el('option', { value: m.id, text: m.etiqueta })),
  );
  selectMedida.value = filtros.medida;

  const barraFiltros = el('div', { className: 'panel filtros-fila' },
    el('label', { className: 'filtro-campo', for: 'filtro-periodo' },
      el('span', { className: 'filtro-etiqueta', text: 'Periodo' }),
      selectPeriodo,
    ),
    el('label', { className: 'filtro-campo', for: 'filtro-proyecto' },
      el('span', { className: 'filtro-etiqueta', text: 'Proyecto' }),
      selectProyecto,
    ),
    el('label', { className: 'filtro-campo', for: 'filtro-medida' },
      el('span', { className: 'filtro-etiqueta', text: 'Medida' }),
      selectMedida,
    ),
  );

  // Franja de cifras del periodo (estilo tablero de uso: número grande, etiqueta arriba)
  const crearCifra = (clase, etiqueta) => {
    const valor = el('strong', { className: 'franja-valor cifras', text: '—' });
    const detalle = el('span', { className: 'franja-detalle' });
    const nodo = el('div', { className: `franja-cifra ${clase}` },
      el('span', { className: 'franja-etiqueta' }, el('span', { className: 'franja-punto', 'aria-hidden': 'true' }), el('span', { text: etiqueta })),
      valor, detalle);
    return { nodo, valor, detalle };
  };
  const fTotal = crearCifra('franja-total', '');
  const fDias = crearCifra('franja-dias', 'Días en que se usaron');

  // Reparto: una sola barra que muestra quién escribió qué parte del total
  const barraClaude = el('span', { className: 'reparto-claude' });
  const barraGemini = el('span', { className: 'reparto-gemini' });
  const leyenda = (clase, nombre, rol) => {
    const valor = el('strong', { className: 'cifras' });
    const pct = el('span', { className: 'reparto-pct cifras' });
    return { valor, pct, nodo: el('div', { className: `reparto-leyenda ${clase}` },
      el('span', { className: 'reparto-nombre' }, el('span', { className: 'franja-punto', 'aria-hidden': 'true' }), el('span', { text: nombre })),
      el('span', { className: 'reparto-cifra' }, valor, pct),
      el('span', { className: 'franja-detalle', text: rol }),
    ) };
  };
  const lClaude = leyenda('franja-claude', 'Claude', 'Planea los jobs y revisa');
  const lGemini = leyenda('franja-gemini', 'Gemini', 'Programa los jobs');
  const tituloReparto = el('span', { className: 'franja-etiqueta', text: 'Quién los escribió' });
  const reparto = el('div', { className: 'franja-cifra franja-reparto' },
    tituloReparto,
    el('div', { className: 'reparto-barra', 'aria-hidden': 'true' }, barraClaude, barraGemini),
    el('div', { className: 'reparto-leyendas' }, lClaude.nodo, lGemini.nodo),
  );
  const franja = el('section', { className: 'panel franja-cifras', 'aria-label': 'Resumen del periodo' },
    fTotal.nodo, reparto, fDias.nodo);

  // Nota fija obligatoria
  const notaFija = el('p', { className: 'nota-consumo' },
    crearIcono('info'),
    el('span', { text: 'De dónde salen estos datos: Gemini se mide por cada job. Claude, por la carpeta donde se abrió la sesión; si no es la de un proyecto, cuenta para el último job creado en esa sesión, así que el reparto es aproximado. «(no registrados)» es lo que no se pudo ubicar.' }),
  );

  // Nota condicional para filas sin-fecha
  const notaSinFecha = el('p', { className: 'nota-sin-fecha', hidden: true });

  // Panel gráfica principal diaria
  const contDiaria = el('div', { className: 'grafica-host' });
  const graficaDiaria = crearGraficaColumnasApiladas(contDiaria);
  const subDiaria = el('span', { className: 'panel-meta' });
  const panelDiaria = el('section', { className: 'panel', 'aria-labelledby': 'tit-consumo-diario' },
    el('header', { className: 'panel-cabecera' },
      el('h2', { id: 'tit-consumo-diario', className: 'panel-titulo', text: 'Consumo diario por modelo' }),
      subDiaria,
    ),
    contDiaria,
  );

  // Paneles de dos columnas: límite de Gemini gastado y por modelo
  const contLimite = el('div');
  const subLimite = el('span', { className: 'panel-meta cifras' });
  const panelLimite = el('section', { className: 'panel', 'aria-labelledby': 'tit-consumo-limite' },
    el('header', { className: 'panel-cabecera' },
      el('h2', { id: 'tit-consumo-limite', className: 'panel-titulo', text: 'Límite de Gemini gastado' }),
      subLimite,
    ),
    contLimite,
  );

  const contBarrasModelo = el('div');
  const subModelo = el('span', { className: 'panel-meta' });
  const panelBarrasModelo = el('section', { className: 'panel', 'aria-labelledby': 'tit-consumo-modelo' },
    el('header', { className: 'panel-cabecera' },
      el('h2', { id: 'tit-consumo-modelo', className: 'panel-titulo', text: 'Por modelo' }),
      subModelo,
    ),
    contBarrasModelo,
  );

  const filaModelos = el('div', { className: 'consumo-dos-col' }, panelLimite, panelBarrasModelo);

  // Panel de uso por proyecto a todo el ancho
  const contUsoProyecto = el('div', { className: 'uso-proyectos' });
  const subProyecto = el('span', { className: 'panel-meta' });
  const panelBarrasProyecto = el('section', { className: 'panel', 'aria-labelledby': 'tit-consumo-proyecto' },
    el('header', { className: 'panel-cabecera' },
      el('h2', { id: 'tit-consumo-proyecto', className: 'panel-titulo', text: 'Claude y Gemini por proyecto' }),
      subProyecto,
    ),
    contUsoProyecto,
  );

  // Tabla con todas las medidas (sin sumar medidas distintas entre sí)
  const contTablaConsumo = el('div', { className: 'tabla-scroll' });
  const panelTablaConsumo = el('section', { className: 'panel', 'aria-labelledby': 'tit-consumo-tabla' },
    el('header', { className: 'panel-cabecera' },
      el('h2', { id: 'tit-consumo-tabla', className: 'panel-titulo', text: 'Detalle de medidas' }),
      el('span', { className: 'panel-meta', text: 'Cada medida se muestra por separado' }),
    ),
    contTablaConsumo,
  );

  // Sección 3 dentro de Consumo: tabla de Modelos
  const contTablaModelos = el('div', { className: 'tabla-scroll' });
  const panelModelos = el('section', { className: 'panel', 'aria-labelledby': 'tit-consumo-modelos' },
    el('header', { className: 'panel-cabecera' },
      el('h2', { id: 'tit-consumo-modelos', className: 'panel-titulo', text: 'Modelos en jobs cerrados' }),
      el('span', { className: 'panel-meta', text: 'Promedios por job' }),
    ),
    contTablaModelos,
  );

  raiz.append(barraFiltros, franja, notaSinFecha, filaModelos, panelDiaria, panelBarrasProyecto, panelTablaConsumo, panelModelos, notaFija);

  function pintarFilasModelo(contenedor, filas) {
    const maximo = Math.max(...filas.map((f) => (Number.isFinite(f.valor) && f.valor > 0 ? f.valor : 0)), 0);
    const lista = el('ul', { className: 'modelo-filas' },
      filas.map((f) => {
        const tieneRelleno = maximo > 0 && Number.isFinite(f.valor) && f.valor > 0;
        let relleno = false;
        if (tieneRelleno) {
          relleno = el('span');
          relleno.style.width = `${(f.valor / maximo) * 100}%`;
          relleno.style.backgroundColor = f.color;
        }
        return el('li', { className: 'modelo-fila' },
          el('span', { className: 'modelo-nombre', text: f.etiqueta }),
          el('strong', { className: 'modelo-valor cifras', text: f.texto, ...(f.titulo ? { title: f.titulo } : {}) }),
          el('span', { className: 'modelo-barra', 'aria-hidden': 'true' }, relleno),
        );
      }),
    );
    contenedor.append(lista);
  }

  // Dos barras por proyecto, todas con la misma escala para poder compararlas entre sí.
  function pintarUsoProyectos(filas, nombres) {
    limpiar(contUsoProyecto);
    if (filas.length === 0) {
      contUsoProyecto.append(el('p', { className: 'estado-vacio', text: 'Sin consumo registrado para estos filtros.' }));
      return;
    }
    const maximo = Math.max(...filas.flatMap((f) => [f.claude, f.gemini]));
    const barra = (f, clave, nombre) => {
      const valor = f[clave];
      const relleno = el('span', { className: `reparto-${clave}` });
      relleno.style.width = `${(valor / maximo) * 100}%`;
      const pct = (valor / f.valor) * 100;
      const textoPct = pct > 0 && pct < 1 ? '<1 %' : pct > 99 && pct < 100 ? '>99 %' : `${Math.round(pct)} %`;
      return el('div', { className: `uso-proyecto-linea franja-${clave}`, title: `${nombre}: ${formatearEntero(valor)} tokens` },
        el('span', { className: 'reparto-nombre' }, el('span', { className: 'franja-punto', 'aria-hidden': 'true' }), el('span', { text: nombre })),
        el('span', { className: 'uso-proyecto-barra', 'aria-hidden': 'true' }, valor > 0 ? relleno : false),
        el('span', { className: 'uso-proyecto-valor cifras' },
          el('strong', { text: formatearCompacto(valor) }),
          el('span', { className: 'reparto-pct', text: textoPct }),
        ),
      );
    };
    contUsoProyecto.append(...filas.map((f) => {
      const registrado = !f.etiqueta.startsWith('(');
      const ayuda = !registrado
        ? 'Trabajo de Claude en otras carpetas, sin un job de Link que diga de qué proyecto era.'
        : f.claude === 0 ? 'Claude sale en 0 porque no abrió sesiones en esta carpeta ni creó jobs para este proyecto en este periodo.' : '';
      return el('article', { className: 'uso-proyecto' },
        el('header', {},
          el('h3', { text: registrado ? nombres.get(f.etiqueta) || f.etiqueta : 'Fuera de tus proyectos registrados' }),
          el('span', { className: 'cifras', text: `${formatearCompacto(f.valor)} en total` }),
        ),
        barra(f, 'claude', 'Claude'),
        barra(f, 'gemini', 'Gemini'),
        ayuda ? el('p', { className: 'franja-detalle', text: ayuda }) : false,
      );
    }));
  }

  function renderizarConsumo(estado, forzar = false) {
    const consumo = Array.isArray(estado?.consumo) ? estado.consumo : [];
    const proyectos = Array.isArray(estado?.proyectos) ? estado.proyectos : [];
    const hoy = fechaLocalIso(estado?.ahora ? new Date(estado.ahora) : new Date());

    // Actualizar opciones de proyecto solo si cambió el catálogo
    const nombresProyectos = new Map(proyectos.map((p) => [p.id, p.nombre]));
    const ids = new Set(proyectos.map((p) => p.id));
    for (const f of consumo) {
      if (f?.proyecto) ids.add(f.proyecto);
    }
    const listaIds = [...ids].sort((a, b) => a.localeCompare(b));
    const nuevaFirmaSelect = JSON.stringify(listaIds.map((id) => [id, nombresProyectos.get(id) || id]));
    if (nuevaFirmaSelect !== firmaProyectosSelect) {
      firmaProyectosSelect = nuevaFirmaSelect;
      const previo = filtros.proyecto;
      limpiar(selectProyecto);
      selectProyecto.append(el('option', { value: 'todos', text: 'Todos los proyectos' }));
      for (const id of listaIds) {
        selectProyecto.append(el('option', { value: id, text: nombresProyectos.get(id) || id }));
      }
      if (previo !== 'todos' && !ids.has(previo)) filtros.proyecto = 'todos';
      selectProyecto.value = filtros.proyecto;
    }

    const firma = JSON.stringify({ filtros, hoy, consumo });
    if (!forzar && firma === firmaRenderConsumo) return;
    firmaRenderConsumo = firma;

    const etiquetaMedida = MEDIDAS_CONSUMO.find((m) => m.id === filtros.medida)?.etiqueta || filtros.medida;
    subDiaria.textContent = etiquetaMedida;

    // Colores estables calculados sobre TODO el historial de consumo (inmutables al filtrar).
    const colores = asignarColoresModelos(consumo);
    const filtrado = filtrarConsumo(consumo, {
      periodo: filtros.periodo,
      proyecto: filtros.proyecto,
      hoy,
    });

    const r = resumirPeriodo(filtrado.filasFiltradas, filtros.medida);
    const periodoTxt = (PERIODOS_CONSUMO.find((p) => p.id === filtros.periodo)?.etiqueta || '').toLowerCase();
    const parte = (v) => (r.total > 0 ? `${Math.round((v / r.total) * 100)} % del total` : 'Sin datos');
    const tx = textosFranja(filtros.medida, filtros.periodo, r.diasActivos);
    fTotal.nodo.querySelector('.franja-etiqueta span:last-child').textContent = tx.titulo;
    fTotal.valor.textContent = formatearCompacto(r.total);
    fTotal.valor.title = `${formatearEntero(r.total)} tokens`;
    fTotal.detalle.textContent = tx.explica;
    const pClaude = r.total > 0 ? Math.round((r.claude / r.total) * 100) : 0;
    const pGemini = r.total > 0 ? 100 - pClaude : 0;
    barraClaude.style.flexGrow = String(r.claude);
    barraGemini.style.flexGrow = String(r.gemini);
    lClaude.valor.textContent = formatearCompacto(r.claude);
    lClaude.pct.textContent = r.total > 0 ? `${pClaude} %` : '';
    lGemini.valor.textContent = formatearCompacto(r.gemini);
    lGemini.pct.textContent = r.total > 0 ? `${pGemini} %` : '';
    tituloReparto.textContent = r.total > 0
      ? `Quién los escribió: de cada 100, ${pClaude} los escribió Claude y ${pGemini} Gemini`
      : 'Quién los escribió';
    fDias.valor.textContent = tx.dias;
    fDias.detalle.textContent = r.proyectoTop
      ? `El proyecto que más gastó: ${nombresProyectos.get(r.proyectoTop.id) || r.proyectoTop.id} (${formatearCompacto(r.proyectoTop.valor)})`
      : 'Sin actividad en este periodo';

    // Nota sobre filas sin-fecha
    if (filtros.periodo === 'todo' && filtrado.filasSinFecha.length > 0) {
      notaSinFecha.hidden = false;
      limpiar(notaSinFecha);
      notaSinFecha.append(
        crearIcono('info'),
        el('span', {
          text: `Incluye ${filtrado.filasSinFecha.length} fila(s) sin fecha en las barras horizontales y en la tabla (no aparecen en la gráfica diaria).`,
        }),
      );
    } else if (filtros.periodo !== 'todo' && filtrado.tieneSinFechaEnProyecto) {
      notaSinFecha.hidden = false;
      limpiar(notaSinFecha);
      notaSinFecha.append(
        crearIcono('info'),
        el('span', {
          text: 'Hay consumo histórico sin fecha; cambia el periodo a «Todo» para verlo en las barras y la tabla.',
        }),
      );
    } else {
      notaSinFecha.hidden = true;
    }

    // 1. Límite de Gemini gastado y Por modelo (en dos columnas)
    const limite = agruparLimitePorModelo(filtrado.filasFiltradas, colores);
    limpiar(contLimite);
    if (limite.filas.length === 0) {
      subLimite.textContent = '';
      contLimite.append(el('p', { className: 'estado-vacio', text: 'Gemini no gastó límite en este periodo.' }));
    } else {
      subLimite.textContent = `${textoLimite(limite.total, limite.estimado)} en total`;
      pintarFilasModelo(contLimite, limite.filas.map((f) => ({
        etiqueta: f.etiqueta,
        color: f.color,
        valor: f.puntos,
        texto: textoLimite(f.puntos, f.estimado),
      })));
      const textoNota = '100 % es un límite de 5 horas completo. Como suma todo el periodo, puede pasar de 100 %.'
        + (limite.estimado ? ' El signo ≈ indica un cálculo hecho con los tokens, porque no se midió directamente.' : '');
      contLimite.append(el('p', { className: 'modelo-nota', text: textoNota }));
    }

    subModelo.textContent = etiquetaMedida;
    const porModelo = agruparConsumoPorModelo(filtrado.filasFiltradas, filtros.medida, colores);
    limpiar(contBarrasModelo);
    if (porModelo.length === 0) {
      contBarrasModelo.append(el('p', { className: 'estado-vacio', text: 'Sin datos para este filtro.' }));
    } else {
      pintarFilasModelo(contBarrasModelo, porModelo.map((f) => ({
        etiqueta: f.etiqueta,
        color: f.color,
        valor: f.valor,
        texto: formatearCompacto(f.valor),
        titulo: formatearEntero(f.valor),
      })));
    }

    // 2. Gráfica diaria de columnas apiladas
    const serie = construirSerieDiaria(filtrado.filasConFecha, {
      periodo: filtros.periodo,
      medida: filtros.medida,
      colores,
      hoy,
    });
    graficaDiaria.actualizar({
      ...serie,
      etiquetaMedida,
    });

    // 3. Claude y Gemini por proyecto (en "todo" incluye sin-fecha)
    subProyecto.textContent = etiquetaMedida;
    pintarUsoProyectos(agruparConsumoPorProyecto(filtrado.filasFiltradas, filtros.medida), nombresProyectos);

    // 3. Tabla con todas las medidas por separado
    limpiar(contTablaConsumo);
    if (filtrado.filasFiltradas.length === 0) {
      contTablaConsumo.append(el('p', { className: 'estado-vacio', text: 'Sin consumo registrado para estos filtros.' }));
      return;
    }

    const filasOrdenadas = [...filtrado.filasFiltradas].sort((a, b) => {
      const fa = esFechaValida(a.fecha) ? a.fecha : '0000-00-00';
      const fb = esFechaValida(b.fecha) ? b.fecha : '0000-00-00';
      if (fa !== fb) return fb.localeCompare(fa);
      return (b[filtros.medida] || 0) - (a[filtros.medida] || 0);
    });

    const totales = { entrada: 0, salida: 0, cacheLeida: 0, cacheEscrita: 0 };
    for (const f of filasOrdenadas) {
      totales.entrada += f.entrada || 0;
      totales.salida += f.salida || 0;
      totales.cacheLeida += f.cacheLeida || 0;
      totales.cacheEscrita += f.cacheEscrita || 0;
    }

    const tabla = el('table', { className: 'tabla tabla-consumo' },
      el('thead', null, el('tr', null,
        el('th', { text: 'Fecha' }),
        el('th', { text: 'Proyecto' }),
        el('th', { text: 'Modelo' }),
        el('th', { text: 'Proveedor' }),
        el('th', { className: 'num', text: 'Salida' }),
        el('th', { className: 'num', text: 'Entrada' }),
        el('th', { className: 'num', text: 'Caché leída' }),
        el('th', { className: 'num', text: 'Caché escrita' }),
      )),
      el('tbody', null,
        filasOrdenadas.map((f) => {
          const { color } = colores.resolver(f.modelo);
          const muestra = el('span', { className: 'leyenda-muestra' });
          muestra.style.backgroundColor = color;
          return el('tr', null,
            el('td', {
              className: 'cifras',
              text: esFechaValida(f.fecha) ? formatearDiaLargo(f.fecha) : 'Sin fecha',
            }),
            el('td', { text: nombresProyectos.get(f.proyecto) || f.proyecto }),
            el('td', { className: 'celda-modelo' }, muestra, el('span', { text: f.modelo })),
            el('td', { className: 'texto-sec', text: f.proveedor || '—' }),
            el('td', { className: 'num cifras', text: formatearEntero(f.salida) }),
            el('td', { className: 'num cifras', text: formatearEntero(f.entrada) }),
            el('td', { className: 'num cifras', text: formatearEntero(f.cacheLeida) }),
            el('td', { className: 'num cifras', text: formatearEntero(f.cacheEscrita) }),
          );
        }),
      ),
      el('tfoot', null, el('tr', { className: 'fila-total' },
        el('th', { colspan: '4', scope: 'row', text: 'Total por medida (sin mezclar columnas)' }),
        el('td', { className: 'num cifras', text: formatearEntero(totales.salida) }),
        el('td', { className: 'num cifras', text: formatearEntero(totales.entrada) }),
        el('td', { className: 'num cifras', text: formatearEntero(totales.cacheLeida) }),
        el('td', { className: 'num cifras', text: formatearEntero(totales.cacheEscrita) }),
      )),
    );
    contTablaConsumo.append(tabla);
  }

  function renderizarModelos(estado) {
    const modelos = Array.isArray(estado?.modelos) ? estado.modelos : [];
    const firma = JSON.stringify(modelos);
    if (firma === firmaRenderModelos) return;
    firmaRenderModelos = firma;

    limpiar(contTablaModelos);
    if (modelos.length === 0) {
      contTablaModelos.append(el('p', { className: 'estado-vacio', text: 'Aún no hay jobs aprobados o integrados para comparar modelos.' }));
      return;
    }

    const tabla = el('table', { className: 'tabla tabla-modelos' },
      el('thead', null, el('tr', null,
        el('th', { text: 'Tipo' }),
        el('th', { text: 'Modelo' }),
        el('th', { className: 'num', text: 'Jobs' }),
        el('th', { className: 'num', text: 'A la primera' }),
        el('th', { className: 'num', text: 'Correcciones' }),
        el('th', { className: 'num', text: 'Terminó Claude' }),
        el('th', { className: 'num', text: 'Salida / job' }),
        el('th', { className: 'num', text: 'Seg / job' }),
      )),
      el('tbody', null,
        modelos.map((m) => {
          const n = Math.max(1, Number(m.n) || 0);
          const salidaPorEncargo = Math.round((Number(m.salida) || 0) / n);
          const segPorEncargo = Math.round((Number(m.segundos) || 0) / n);
          const pocosDatos = (Number(m.n) || 0) < 5;

          const celdaEncargos = el('td', { className: 'num cifras' },
            el('span', { text: String(m.n || 0) }),
          );
          if (pocosDatos) {
            celdaEncargos.append(
              document.createTextNode(' '),
              crearInsigniaEstado('info', 'pocos datos', 'neutro'),
            );
          }

          return el('tr', null,
            el('td', { text: m.tipo || '—' }),
            el('td', { className: 'mono', text: m.modelo || '—' }),
            celdaEncargos,
            el('td', { className: 'num cifras', text: String(m.primera || 0) }),
            el('td', { className: 'num cifras', text: String(m.correcciones || 0) }),
            el('td', { className: 'num cifras', text: String(m.claude || 0) }),
            el('td', {
              className: 'num cifras',
              title: `Promedio: ${formatearEntero(salidaPorEncargo)} · Total: ${formatearEntero(m.salida)}`,
              text: formatearCompacto(salidaPorEncargo),
            }),
            el('td', {
              className: 'num cifras',
              title: `${segPorEncargo} s por job (${formatearSegundos(m.segundos)} en total)`,
              text: `${segPorEncargo} s`,
            }),
          );
        }),
      ),
    );
    contTablaModelos.append(tabla);
  }

  selectPeriodo.addEventListener('change', () => {
    filtros.periodo = selectPeriodo.value;
    if (ultimoEstado) renderizarConsumo(ultimoEstado, true);
  });
  selectProyecto.addEventListener('change', () => {
    filtros.proyecto = selectProyecto.value;
    if (ultimoEstado) renderizarConsumo(ultimoEstado, true);
  });
  selectMedida.addEventListener('change', () => {
    filtros.medida = selectMedida.value;
    if (ultimoEstado) renderizarConsumo(ultimoEstado, true);
  });

  function actualizar(estado) {
    ultimoEstado = estado;
    renderizarConsumo(estado, false);
    renderizarModelos(estado);
  }

  return {
    elemento: raiz,
    actualizar,
  };
}
