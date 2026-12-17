// Vista 2: Consumo de tokens (gráficas + barras) y rendimiento de modelos.
import { el, limpiar, crearIcono } from './dom.js';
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
  resumirPeriodo,
  textosFranja,
  fechaLocalIso,
} from './util.js';

const NOMBRES_TIPO = Object.freeze({
  interfaz: 'Interfaz',
  codigo: 'Código',
  error: 'Errores',
  funcionalidad: 'Funcionalidades',
  mecanico: 'Ajustes pequeños',
  pruebas: 'Pruebas',
});

const NOMBRES_AREA = Object.freeze({
  node: 'Servidor',
  web: 'Web',
  movil: 'Móvil',
  datos: 'Datos',
  general: 'Varias áreas',
});

export function nombreCortoModelo(modelo) {
  return String(modelo || '').replace(/^(?:gemini-(?:4|pro)-|claude-)/, '');
}

function capitalizar(texto) {
  const s = String(texto || '').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

function terminarEnPunto(texto) {
  const s = String(texto || '').trim();
  if (!s) return '';
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

// Resume qué modelo(s), motivo y próxima prueba mostrar en el encabezado de un tipo a partir de sus variantes.
export function resumirTipoModelos(variantes) {
  const lista = Array.isArray(variantes) ? variantes.filter((v) => v && v.modelo) : [];
  if (lista.length === 0) {
    return { modelos: [], textoModelos: '', motivo: '', probar: null };
  }
  const porModelo = new Map();
  for (const v of lista) {
    porModelo.set(v.modelo, (porModelo.get(v.modelo) || 0) + (Number(v.jobs) || 0));
  }
  const modelos = [...porModelo.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([m]) => m);

  if (modelos.length === 1) {
    const principal = [...lista].sort((a, b) => (Number(b.jobs) || 0) - (Number(a.jobs) || 0))[0];
    return {
      modelos,
      textoModelos: nombreCortoModelo(principal.modelo),
      motivo: terminarEnPunto(capitalizar(principal.motivo)),
      probar: principal.probar || null,
    };
  }

  return {
    modelos,
    textoModelos: modelos.map(nombreCortoModelo).join(' o '),
    motivo: 'Depende del área y la dificultad. Ábrelo para ver cada caso.',
    probar: null,
  };
}

function textoJobs(n) {
  return `${n} ${n === 1 ? 'job' : 'jobs'}`;
}

function formatearTiempoDestacado(segundos) {
  const s = Math.max(0, Math.round(Number(segundos) || 0));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return formatearSegundos(s);
}

export function crearVistaConsumo() {
  const raiz = el('section', { className: 'vista-consumo', 'aria-label': 'Consumo y modelos' });

  // Estado persistente de filtros y tipos abiertos (sobrevive a cada actualización de datos).
  const filtros = {
    periodo: '7d',
    proyecto: 'todos',
    medida: 'salida', // La salida es siempre la medida inicial.
  };
  const tiposAbiertos = new Set();

  let ultimoEstado = null;
  let firmaProyectosSelect = '';
  let firmaRenderConsumo = '';
  let firmaRenderRendimiento = '';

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

  // Panel de rendimiento de modelos (a todo el ancho, justo después de Límite / Por modelo)
  const subRendimiento = el('span', { className: 'panel-meta cifras' });
  const contRendimiento = el('div', { className: 'rend-cuerpo' });
  const panelRendimiento = el('section', { className: 'panel panel-rendimiento', 'aria-labelledby': 'tit-rendimiento-modelos' },
    el('header', { className: 'panel-cabecera' },
      el('h2', { id: 'tit-rendimiento-modelos', className: 'panel-titulo', text: 'Qué modelo rinde mejor' }),
      subRendimiento,
    ),
    el('p', {
      className: 'rend-intro',
      text: 'Cuenta los jobs terminados de todos tus proyectos, sin importar los filtros de arriba. Lo que gastó cada job incluye sus correcciones. Los modelos más fuertes suelen recibir los jobs más difíciles: para comparar parejo, abre cada tipo de job.',
    }),
    contRendimiento,
  );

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

  raiz.append(barraFiltros, franja, notaSinFecha, filaModelos, panelRendimiento, panelDiaria, panelBarrasProyecto, notaFija);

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

  function construirComparacionModelos(listaModelos, colores) {
    const tabla = el('div', { className: 'rend-tabla' },
      el('div', { className: 'rend-encabezado', 'aria-hidden': 'true' },
        el('span', { text: 'Modelo' }),
        el('span', { text: 'A la primera' }),
        el('span', { className: 'rend-num', text: 'Límite por job' }),
        el('span', { className: 'rend-num', text: 'Tiempo por job' }),
        el('span', { className: 'rend-num', text: 'Correcciones' }),
        el('span', { className: 'rend-num', text: 'Terminó Claude' }),
      ),
    );
    const lista = el('ul', { className: 'rend-filas' });
    for (const m of listaModelos) {
      const { color } = colores.resolver(m.modelo);
      const muestra = el('span', { className: 'rend-muestra', 'aria-hidden': 'true' });
      muestra.style.backgroundColor = color;
      const pct = m.jobs > 0 ? Math.max(0, Math.min(100, (m.primera / m.jobs) * 100)) : 0;
      let relleno = false;
      if (m.primera > 0) {
        relleno = el('span');
        relleno.style.width = `${pct}%`;
        relleno.style.backgroundColor = color;
      }

      const celdaNum = (etiqueta, valor) => el('div', { className: 'rend-celda-num' },
        el('span', { className: 'rend-etiq-movil', text: etiqueta }),
        el('span', { className: 'rend-val cifras', text: valor }),
      );

      lista.append(el('li', { className: 'rend-fila' },
        el('div', { className: 'rend-celda-modelo' },
          muestra,
          el('div', { className: 'rend-modelo-info' },
            el('span', { className: 'rend-modelo-nombre', text: nombreCortoModelo(m.modelo), title: m.modelo }),
            el('span', { className: 'rend-modelo-jobs cifras' },
              el('span', { text: textoJobs(m.jobs) }),
              m.jobs < 3 ? el('span', { className: 'rend-pocos', text: 'pocos datos' }) : false,
            ),
          ),
        ),
        el('div', { className: 'rend-celda-primera' },
          el('span', { className: 'rend-etiq-movil', text: 'A la primera' }),
          el('div', { className: 'rend-primera-fila' },
            el('span', { className: 'rend-barra', 'aria-hidden': 'true' }, relleno),
            el('span', { className: 'rend-primera-txt cifras', text: `${m.primera} de ${m.jobs}` }),
          ),
        ),
        celdaNum('Límite por job', textoLimite(m.puntos, m.estimado)),
        celdaNum('Tiempo por job', formatearSegundos(m.segundos)),
        celdaNum('Correcciones', String(m.correcciones || 0)),
        celdaNum('Terminó Claude', String(m.claude || 0)),
      ));
    }
    tabla.append(lista);
    return tabla;
  }

  function renderizarRendimiento(estado) {
    const rend = estado?.rendimiento && typeof estado.rendimiento === 'object' ? estado.rendimiento : null;
    const firma = JSON.stringify(rend);
    if (firma === firmaRenderRendimiento) return;
    firmaRenderRendimiento = firma;

    limpiar(contRendimiento);
    const totalJobs = Number(rend?.jobs) || 0;
    subRendimiento.textContent = totalJobs > 0
      ? `${totalJobs} ${totalJobs === 1 ? 'job terminado' : 'jobs terminados'}`
      : '';

    if (!rend || totalJobs === 0) {
      contRendimiento.append(el('p', { className: 'estado-vacio', text: 'Aún no hay jobs terminados para comparar.' }));
      return;
    }

    const colores = asignarColoresModelos(Array.isArray(estado?.consumo) ? estado.consumo : []);

    // a) Destacados
    const d = rend.destacados || {};
    if (!d.acierta && !d.gasta && !d.rapido) {
      contRendimiento.append(el('p', {
        className: 'rend-destacados-vacio',
        text: 'Faltan jobs para comparar: se necesitan al menos 3 de dos modelos distintos.',
      }));
    } else {
      const bloqueDestacado = (etiqueta, dato, detalleFn) => el('div', { className: 'rend-destacado' },
        el('span', { className: 'rend-destacado-etiq', text: etiqueta }),
        dato
          ? el('strong', { className: 'rend-destacado-modelo', text: nombreCortoModelo(dato.modelo), title: dato.modelo })
          : el('strong', { className: 'rend-destacado-modelo rend-sin-dato', text: '—' }),
        el('span', { className: 'rend-destacado-detalle cifras', text: dato ? detalleFn(dato) : 'Sin dato suficiente' }),
      );
      contRendimiento.append(el('div', { className: 'rend-destacados' },
        bloqueDestacado('El que más acierta', d.acierta, (x) => `${x.primera} de ${textoJobs(x.jobs)} a la primera`),
        bloqueDestacado('El que menos gasta', d.gasta, (x) => `${textoLimite(x.puntos, x.estimado)} del límite por job`),
        bloqueDestacado('El más rápido', d.rapido, (x) => `${formatearTiempoDestacado(x.segundos)} por job`),
      ));
    }

    // b) Comparación de modelos
    const modelos = Array.isArray(rend.modelos) ? rend.modelos : [];
    if (modelos.length > 0) {
      contRendimiento.append(
        el('h3', { className: 'rend-seccion-titulo', text: 'Comparación de modelos' }),
        construirComparacionModelos(modelos, colores),
      );
    }

    // c) Cuál uso para cada tipo de job
    const tipos = Array.isArray(rend.tipos) ? rend.tipos : [];
    if (tipos.length > 0) {
      contRendimiento.append(el('h3', { className: 'rend-seccion-titulo', text: 'Cuál uso para cada tipo de job' }));
      const contTipos = el('div', { className: 'rend-tipos' });
      for (const t of tipos) {
        const nombreTipo = NOMBRES_TIPO[t.tipo] || capitalizar(t.tipo);
        const variantes = Array.isArray(t.variantes) ? t.variantes : [];
        const resumen = resumirTipoModelos(variantes);
        const detalle = el('details', { className: 'rend-tipo' },
          el('summary', { className: 'rend-tipo-resumen' },
            el('span', { className: 'plegable-flecha', 'aria-hidden': 'true' }, crearIcono('plegar')),
            el('div', { className: 'rend-tipo-info' },
              el('div', { className: 'rend-tipo-arriba' },
                el('span', { className: 'rend-tipo-nombre', text: nombreTipo }),
                el('span', { className: 'rend-tipo-jobs cifras', text: textoJobs(t.jobs) }),
                resumen.textoModelos
                  ? el('span', { className: 'rend-tipo-modelo', text: resumen.textoModelos, title: resumen.modelos.join(', ') })
                  : false,
              ),
              resumen.motivo ? el('p', { className: 'rend-tipo-motivo', text: resumen.motivo }) : false,
              resumen.probar
                ? el('p', { className: 'rend-tipo-probar' },
                  'Próxima prueba: ',
                  el('strong', { text: nombreCortoModelo(resumen.probar), title: resumen.probar }),
                  ', que es más ligero.',
                )
                : false,
            ),
          ),
        );

        const cuerpo = el('div', { className: 'rend-tipo-cuerpo' });
        if (Array.isArray(t.modelos) && t.modelos.length > 0) {
          cuerpo.append(construirComparacionModelos(t.modelos, colores));
        }

        if (variantes.length > 0) {
          cuerpo.append(
            el('h4', { className: 'rend-subtitulo', text: 'Según el área y la dificultad' }),
            el('ul', { className: 'rend-variantes' },
              variantes.map((v) => {
                const areaTxt = v.area ? (NOMBRES_AREA[v.area] || v.area) : '';
                const etiq = areaTxt ? `${areaTxt}, ${v.nivel}` : capitalizar(v.nivel);
                const mot = terminarEnPunto(capitalizar(v.motivo));
                return el('li', { className: 'rend-variante' },
                  el('span', { className: 'rend-variante-etiq', text: `${etiq}: ` }),
                  el('strong', { className: 'rend-variante-modelo', text: nombreCortoModelo(v.modelo), title: v.modelo }),
                  mot ? `. ${mot}` : '.',
                  v.probar
                    ? el('span', { className: 'rend-variante-probar' },
                      ' Próxima prueba: ',
                      el('strong', { text: nombreCortoModelo(v.probar), title: v.probar }),
                      '.',
                    )
                    : false,
                );
              }),
            ),
          );
        }

        const claudeLista = Array.isArray(t.claude) ? t.claude : [];
        if (claudeLista.length > 0) {
          const bloqueClaude = el('div', { className: 'rend-claude-lista' });
          for (const c of claudeLista) {
            const modeloEl = el('strong', { text: nombreCortoModelo(c.modelo), title: c.modelo });
            if (c.jobs === 1) {
              bloqueClaude.append(el('p', { className: 'rend-claude' },
                'El único job que planeó ',
                modeloEl,
                c.primera === 1 ? ' salió a la primera.' : ' necesitó correcciones.',
              ));
            } else {
              bloqueClaude.append(el('p', { className: 'rend-claude' },
                `De los ${c.jobs} jobs que planeó `,
                modeloEl,
                `, ${c.primera} ${c.primera === 1 ? 'salió' : 'salieron'} a la primera.`,
              ));
            }
          }
          cuerpo.append(bloqueClaude);
        }

        detalle.append(cuerpo);
        detalle.open = tiposAbiertos.has(t.tipo);
        detalle.addEventListener('toggle', () => {
          if (detalle.open) tiposAbiertos.add(t.tipo);
          else tiposAbiertos.delete(t.tipo);
        });
        contTipos.append(detalle);
      }
      contRendimiento.append(contTipos);
    }

    // d) Nota final
    const hayEstimado = modelos.some((m) => m.estimado) || Boolean(d.gasta?.estimado);
    contRendimiento.append(el('p', {
      className: 'modelo-nota',
      text: 'El límite es el de 5 horas de Gemini.'
        + (hayEstimado ? ' El signo ≈ indica un cálculo hecho con los tokens, porque no se midió directamente.' : ''),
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
          text: `Incluye ${filtrado.filasSinFecha.length} fila(s) sin fecha en las barras horizontales (no aparecen en la gráfica diaria).`,
        }),
      );
    } else if (filtros.periodo !== 'todo' && filtrado.tieneSinFechaEnProyecto) {
      notaSinFecha.hidden = false;
      limpiar(notaSinFecha);
      notaSinFecha.append(
        crearIcono('info'),
        el('span', {
          text: 'Hay consumo histórico sin fecha; cambia el periodo a «Todo» para verlo en las barras.',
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
    renderizarRendimiento(estado);
  }

  return {
    elemento: raiz,
    actualizar,
  };
}
