// Gráficas SVG hechas a mano para Consumo, sin librerías externas.
// Se dibujan en píxeles reales (viewBox 1:1 con el ancho del contenedor vía ResizeObserver)
// para mantener texto de 12 px y columnas de 24 px como máximo sin escalado.
import { el, svgEl, limpiar } from './dom.js';
import {
  formatearCompacto,
  formatearEntero,
  formatearDiaCorto,
  formatearDiaLargo,
  calcularDisenoColumnas,
  calcularDisenoBarrasHorizontales,
} from './util.js';

function escalaBonita(maximo) {
  if (!maximo || maximo <= 0) return { techo: 4, pasos: [0, 1, 2, 3, 4] };
  const bruto = maximo / 4;
  const pot = 10 ** Math.floor(Math.log10(bruto));
  const norm = bruto / pot;
  let paso;
  if (norm <= 1) paso = 1 * pot;
  else if (norm <= 2) paso = 2 * pot;
  else if (norm <= 2.5) paso = 2.5 * pot;
  else if (norm <= 5) paso = 5 * pot;
  else paso = 10 * pot;

  const numPasos = Math.max(4, Math.ceil(maximo / paso));
  const techo = paso * numPasos;
  const pasos = [];
  for (let i = 0; i <= numPasos; i++) pasos.push(paso * i);
  return { techo, pasos };
}

function rutaBarraRedondeadaArriba(x, y, w, h, radio = 4) {
  const r = Math.max(0, Math.min(radio, w / 2, h));
  const x2 = x + w;
  const y2 = y + h;
  return [
    `M ${x.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${x.toFixed(2)} ${(y + r).toFixed(2)}`,
    `Q ${x.toFixed(2)} ${y.toFixed(2)} ${(x + r).toFixed(2)} ${y.toFixed(2)}`,
    `L ${(x2 - r).toFixed(2)} ${y.toFixed(2)}`,
    `Q ${x2.toFixed(2)} ${y.toFixed(2)} ${x2.toFixed(2)} ${(y + r).toFixed(2)}`,
    `L ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function rutaBarraRedondeadaDerecha(x, y, w, h, radio = 4) {
  const r = Math.max(0, Math.min(radio, h / 2, w));
  const x2 = x + w;
  const y2 = y + h;
  return [
    `M ${x.toFixed(2)} ${y.toFixed(2)}`,
    `L ${(x2 - r).toFixed(2)} ${y.toFixed(2)}`,
    `Q ${x2.toFixed(2)} ${y.toFixed(2)} ${x2.toFixed(2)} ${(y + r).toFixed(2)}`,
    `L ${x2.toFixed(2)} ${(y2 - r).toFixed(2)}`,
    `Q ${x2.toFixed(2)} ${y2.toFixed(2)} ${(x2 - r).toFixed(2)} ${y2.toFixed(2)}`,
    `L ${x.toFixed(2)} ${y2.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function medirAnchoContenedor(contenedor) {
  const w = Math.floor(contenedor.clientWidth || contenedor.getBoundingClientRect().width || 0);
  return w > 0 ? w : 0;
}

export function crearGraficaColumnasApiladas(contenedor) {
  let ultimosDatos = null;
  let ultimoAncho = 0;
  let fechaActiva = null;

  function dibujar() {
    if (!ultimosDatos) return;
    const { dias, seriesActivas, maxTotal, etiquetaMedida } = ultimosDatos;
    const teniaFoco = typeof document !== 'undefined' && contenedor.contains(document.activeElement);
    limpiar(contenedor);

    if (!Array.isArray(dias) || dias.length === 0 || maxTotal <= 0) {
      fechaActiva = null;
      contenedor.append(el('p', { className: 'estado-vacio', text: 'Sin consumo diario para este filtro.' }));
      return;
    }

    const anchoContenedor = medirAnchoContenedor(contenedor);
    ultimoAncho = anchoContenedor;
    const d = calcularDisenoColumnas(anchoContenedor, dias.length, { altoTotal: 260 });
    const {
      anchoTotal, altoTotal, padIzq, padArr, anchoPlot, altoPlot, slot, anchoCol, gapSeg,
    } = d;

    const marco = el('div', { className: 'grafica-marco' });
    const tooltip = el('div', { className: 'grafica-tooltip', role: 'tooltip', hidden: true });

    const { techo, pasos } = escalaBonita(maxTotal);

    const svg = svgEl('svg', {
      className: 'grafica-svg',
      width: anchoTotal,
      height: altoTotal,
      viewBox: `0 0 ${anchoTotal} ${altoTotal}`,
      role: 'img',
      'aria-label': `Consumo diario de ${etiquetaMedida} por modelo`,
    });

    // Cuadrícula horizontal continua de 1px y etiquetas del eje Y desde cero.
    const grupoCuadricula = svgEl('g', { className: 'grafica-cuadricula' });
    for (const val of pasos) {
      const y = padArr + altoPlot - (val / techo) * altoPlot;
      grupoCuadricula.append(
        svgEl('line', {
          x1: padIzq,
          y1: y.toFixed(1),
          x2: padIzq + anchoPlot,
          y2: y.toFixed(1),
          stroke: 'rgba(238, 224, 203, 0.14)',
          'stroke-opacity': val === 0 ? '0.95' : '0.55',
          'stroke-width': '1',
        }),
        svgEl('text', {
          className: 'grafica-eje-texto cifras',
          x: padIzq - 8,
          y: (y + 4).toFixed(1),
          'text-anchor': 'end',
          text: formatearCompacto(val),
        }),
      );
    }
    svg.append(grupoCuadricula);

    const resaltado = svgEl('rect', {
      className: 'grafica-resaltado',
      x: 0,
      y: padArr,
      width: slot,
      height: altoPlot,
      fill: '#F0743F',
      'fill-opacity': '0.12',
      visibility: 'hidden',
    });
    svg.append(resaltado);

    const grupoBarras = svgEl('g', { className: 'grafica-barras' });
    const grupoZonas = svgEl('g', { className: 'grafica-zonas' });

    function mostrarTooltip(dia, indice) {
      fechaActiva = dia.fecha;
      const cxSlot = padIzq + indice * slot;
      resaltado.setAttribute('x', cxSlot.toFixed(2));
      resaltado.setAttribute('width', slot.toFixed(2));
      resaltado.setAttribute('visibility', 'visible');

      limpiar(tooltip);
      tooltip.append(
        el('div', { className: 'tooltip-fecha', text: formatearDiaLargo(dia.fecha) }),
      );
      if (dia.segmentos.length === 0) {
        tooltip.append(el('div', { className: 'tooltip-vacio', text: 'Sin uso este día' }));
      } else {
        const lista = el('ul', { className: 'tooltip-lista' });
        for (const seg of [...dia.segmentos].reverse()) {
          const swatch = el('span', { className: 'leyenda-muestra' });
          swatch.style.backgroundColor = seg.color;
          lista.append(
            el('li', { className: 'tooltip-fila' },
              swatch,
              el('span', { className: 'tooltip-nombre', text: seg.serie }),
              el('span', { className: 'tooltip-valor cifras', text: formatearEntero(seg.valor) }),
            ),
          );
        }
        tooltip.append(lista);
      }
      tooltip.append(
        el('div', { className: 'tooltip-total' },
          el('span', { text: `Total (${etiquetaMedida})` }),
          el('strong', { className: 'cifras', text: formatearEntero(dia.total) }),
        ),
      );
      tooltip.hidden = false;

      const anchoVisible = anchoContenedor || anchoTotal;
      const centroPx = cxSlot + slot / 2;
      const margen = Math.min(125, Math.floor(anchoVisible / 2) - 8);
      const xClamped = Math.max(margen, Math.min(anchoVisible - margen, centroPx));
      tooltip.style.left = `${Math.round(xClamped)}px`;
    }

    function ocultarTooltip() {
      fechaActiva = null;
      resaltado.setAttribute('visibility', 'hidden');
      tooltip.hidden = true;
    }

    const n = dias.length;
    for (let i = 0; i < n; i++) {
      const dia = dias[i];
      const xSlot = padIzq + i * slot;
      const xCol = xSlot + (slot - anchoCol) / 2;

      if (dia.total > 0 && dia.segmentos.length > 0) {
        const alturaTotalPx = (dia.total / techo) * altoPlot;
        const totalGaps = Math.max(0, dia.segmentos.length - 1) * gapSeg;
        const alturaDisponible = Math.max(dia.segmentos.length * 2, alturaTotalPx - totalGaps);
        let yBase = padArr + altoPlot;

        for (let sIdx = 0; sIdx < dia.segmentos.length; sIdx++) {
          const seg = dia.segmentos[sIdx];
          const esTope = sIdx === dia.segmentos.length - 1;
          const hSeg = Math.max(2, (seg.valor / dia.total) * alturaDisponible);
          const yTop = Math.max(padArr, yBase - hSeg);
          const hReal = Math.max(1, yBase - yTop);

          if (esTope) {
            grupoBarras.append(svgEl('path', {
              d: rutaBarraRedondeadaArriba(xCol, yTop, anchoCol, hReal, 4),
              fill: seg.color,
            }));
          } else {
            grupoBarras.append(svgEl('rect', {
              x: xCol.toFixed(2),
              y: yTop.toFixed(2),
              width: anchoCol.toFixed(2),
              height: hReal.toFixed(2),
              fill: seg.color,
            }));
          }

          yBase = yTop - gapSeg;
        }
      }

      const resumenAria = `${formatearDiaLargo(dia.fecha)}: ${formatearEntero(dia.total)} de ${etiquetaMedida}`;
      const zona = svgEl('rect', {
        className: 'grafica-zona-dia',
        x: xSlot.toFixed(2),
        y: padArr,
        width: slot.toFixed(2),
        height: altoPlot,
        fill: 'transparent',
        tabindex: '0',
        role: 'button',
        'aria-label': resumenAria,
      });
      zona.addEventListener('mouseenter', () => mostrarTooltip(dia, i));
      zona.addEventListener('focus', () => mostrarTooltip(dia, i));
      zona.addEventListener('blur', ocultarTooltip);
      grupoZonas.append(zona);
    }

    svg.addEventListener('mouseleave', ocultarTooltip);
    svg.append(grupoBarras, grupoZonas);

    const grupoX = svgEl('g', { className: 'grafica-eje-x' });
    const maxEtiquetas = Math.max(2, Math.floor(anchoPlot / 74));
    const pasoX = Math.max(1, Math.ceil(n / maxEtiquetas));
    for (let i = 0; i < n; i++) {
      const esExtremo = i === 0 || i === n - 1;
      if (!esExtremo && i % pasoX !== 0) continue;
      if (i > 0 && i < n - 1 && (n - 1 - i) < Math.ceil(pasoX / 2)) continue;
      const xCentro = padIzq + i * slot + slot / 2;
      grupoX.append(svgEl('text', {
        className: 'grafica-eje-texto',
        x: xCentro.toFixed(1),
        y: padArr + altoPlot + 20,
        'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle',
        text: formatearDiaCorto(dias[i].fecha),
      }));
    }
    svg.append(grupoX);

    const scrollWrap = el('div', { className: 'grafica-scroll' }, svg);
    marco.append(scrollWrap, tooltip);
    contenedor.append(marco);

    if (seriesActivas.length >= 2) {
      const leyenda = el('ul', { className: 'grafica-leyenda', 'aria-label': 'Leyenda de modelos' });
      for (const s of seriesActivas) {
        const muestra = el('span', { className: 'leyenda-muestra' });
        muestra.style.backgroundColor = s.color;
        leyenda.append(
          el('li', { className: 'leyenda-item' },
            muestra,
            el('span', { className: 'leyenda-texto', text: s.nombre }),
          ),
        );
      }
      contenedor.append(leyenda);
    }

    // Restaura el recuadro abierto (y el foco si correspondía) si se redibujó por cambio de tamaño.
    if (fechaActiva) {
      const idx = dias.findIndex((x) => x.fecha === fechaActiva);
      if (idx >= 0) {
        mostrarTooltip(dias[idx], idx);
        if (teniaFoco) {
          const zonaActiva = grupoZonas.children[idx];
          zonaActiva?.focus?.({ preventScroll: true });
        }
      } else {
        fechaActiva = null;
      }
    }
  }

  if (typeof ResizeObserver === 'function') {
    const observador = new ResizeObserver(() => {
      const nuevoAncho = medirAnchoContenedor(contenedor);
      if (nuevoAncho > 0 && Math.abs(nuevoAncho - ultimoAncho) >= 2 && ultimosDatos) {
        dibujar();
      }
    });
    observador.observe(contenedor);
  }

  return {
    actualizar(datos) {
      ultimosDatos = datos;
      dibujar();
    },
  };
}

export function crearGraficaBarrasHorizontales(contenedor) {
  let ultimosDatos = null;
  let ultimoAncho = 0;

  function dibujar() {
    if (!ultimosDatos) return;
    const { filas, etiquetaMedida, colorPorDefecto = '#DA572A' } = ultimosDatos;
    limpiar(contenedor);

    if (!Array.isArray(filas) || filas.length === 0) {
      contenedor.append(el('p', { className: 'estado-vacio', text: 'Sin datos para este filtro.' }));
      return;
    }

    const maxVal = Math.max(...filas.map((f) => f.valor), 0);
    if (maxVal <= 0) {
      contenedor.append(el('p', { className: 'estado-vacio', text: 'Sin datos para este filtro.' }));
      return;
    }

    const anchoContenedor = medirAnchoContenedor(contenedor);
    ultimoAncho = anchoContenedor;
    const d = calcularDisenoBarrasHorizontales(anchoContenedor, filas.length);
    const {
      anchoTotal, altoTotal, padIzq, padArr, altoFila, altoBarra, anchoPlot, altoPlot, maxCaracteresEtiqueta,
    } = d;

    const { techo, pasos } = escalaBonita(maxVal);

    const svg = svgEl('svg', {
      className: 'grafica-svg grafica-barras-h',
      width: anchoTotal,
      height: altoTotal,
      viewBox: `0 0 ${anchoTotal} ${altoTotal}`,
      role: 'img',
      'aria-label': `Distribución de ${etiquetaMedida}`,
    });

    const maxEtiquetasX = Math.max(2, Math.floor(anchoPlot / 64));
    const ultimoIdx = pasos.length - 1;
    const pasoX = ultimoIdx > 0 ? Math.max(1, Math.ceil(ultimoIdx / (maxEtiquetasX - 1))) : 1;
    const xInicio = padIzq;
    const xFin = padIzq + anchoPlot;

    pasos.forEach((val, idx) => {
      const x = padIzq + (val / techo) * anchoPlot;
      svg.append(
        svgEl('line', {
          x1: x.toFixed(1),
          y1: padArr,
          x2: x.toFixed(1),
          y2: padArr + altoPlot,
          stroke: 'rgba(238, 224, 203, 0.14)',
          'stroke-opacity': val === 0 ? '0.95' : '0.45',
          'stroke-width': '1',
        }),
      );
      const esExtremo = idx === 0 || idx === ultimoIdx;
      const cabeIntermedio = !esExtremo && idx % pasoX === 0 && (x - xInicio) >= 52 && (xFin - x) >= 60;
      if (esExtremo || cabeIntermedio) {
        svg.append(
          svgEl('text', {
            className: 'grafica-eje-texto cifras',
            x: x.toFixed(1),
            y: padArr + altoPlot + 18,
            'text-anchor': idx === 0 ? 'start' : idx === ultimoIdx ? 'end' : 'middle',
            text: formatearCompacto(val),
          }),
        );
      }
    });

    const recortar = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

    filas.forEach((fila, i) => {
      const yCentro = padArr + i * altoFila + altoFila / 2;
      const yBarra = yCentro - altoBarra / 2;
      const wBarra = Math.max(3, (fila.valor / techo) * anchoPlot);
      const color = fila.color || colorPorDefecto;

      const grupo = svgEl('g', {
        className: 'barra-h-fila',
        tabindex: '0',
        'aria-label': `${fila.etiqueta}: ${formatearEntero(fila.valor)} de ${etiquetaMedida}`,
      },
        svgEl('title', { text: `${fila.etiqueta}: ${formatearEntero(fila.valor)} (${etiquetaMedida})` }),
        svgEl('text', {
          className: 'barra-h-etiqueta',
          x: padIzq - 8,
          y: (yCentro + 4).toFixed(1),
          'text-anchor': 'end',
          text: recortar(fila.etiqueta, maxCaracteresEtiqueta),
        }),
        svgEl('path', {
          d: rutaBarraRedondeadaDerecha(padIzq, yBarra, wBarra, altoBarra, 4),
          fill: color,
        }),
        svgEl('text', {
          className: 'barra-h-valor cifras',
          x: (padIzq + wBarra + 6).toFixed(1),
          y: (yCentro + 4).toFixed(1),
          'text-anchor': 'start',
          text: formatearCompacto(fila.valor),
        }),
      );

      svg.append(grupo);
    });

    contenedor.append(el('div', { className: 'grafica-scroll' }, svg));
  }

  if (typeof ResizeObserver === 'function') {
    const observador = new ResizeObserver(() => {
      const nuevoAncho = medirAnchoContenedor(contenedor);
      if (nuevoAncho > 0 && Math.abs(nuevoAncho - ultimoAncho) >= 2 && ultimosDatos) {
        dibujar();
      }
    });
    observador.observe(contenedor);
  }

  return {
    actualizar(datos) {
      ultimosDatos = datos;
      dibujar();
    },
  };
}
