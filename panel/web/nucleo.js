// El núcleo: pieza central HUD en SVG hecha a mano.
// Anillo exterior: cuota semanal Gemini.
// Segundo anillo: cuota de 5 horas Gemini.
// Anillo interior segmentado: hasta 24 encargos recientes, clicables y enfocables.
// Centro: estado real en palabras con aria-live="polite".
import { el, svgEl, limpiar, crearIcono, crearInsigniaEstado } from './dom.js';
import {
  extraerCuotaGemini,
  infoEstado,
  formatearCronometro,
  formatearFechaHora,
} from './util.js';

const CX = 160;
const CY = 160;
const R_SEMANAL = 136;
const R_CINCO_H = 118;
const R_ENCARGOS = 88;
const ANGULO_ARCO = 280; // Arco proporcional de 280° (de -140° a +140° respecto a las 12 h)
const INICIO_ARCO = -140;
const MAX_SEGMENTOS = 24;

function polar(cx, cy, r, gradosDesdeArriba) {
  const rad = ((gradosDesdeArriba - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describirArco(cx, cy, r, inicioDeg, finDeg) {
  const delta = finDeg - inicioDeg;
  if (delta <= 0.01) return '';
  const p1 = polar(cx, cy, r, inicioDeg);
  const p2 = polar(cx, cy, r, finDeg);
  const arcoGrande = delta > 180 ? 1 : 0;
  return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${r} ${r} 0 ${arcoGrande} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
}

function colorCuota(porcentaje) {
  if (porcentaje === null || porcentaje === undefined) return '#12303F';
  if (porcentaje <= 10) return '#FF6B6B';
  if (porcentaje <= 25) return '#FFB454';
  return '#39D5F5';
}

export function crearNucleo({ alAbrirEncargo }) {
  const raiz = el('div', { className: 'nucleo-contenedor nucleo-arranque', dataset: { modo: 'espera' } });

  let arranqueTerminado = false;
  const finalizarArranque = () => {
    if (arranqueTerminado) return;
    arranqueTerminado = true;
    raiz.classList.remove('nucleo-arranque');
  };

  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    finalizarArranque();
  } else {
    raiz.addEventListener('animationend', (ev) => {
      if (ev.target === raiz) finalizarArranque();
    }, { once: true });
    setTimeout(finalizarArranque, 1200);
  }

  // Capa SVG principal (creada una sola vez para no reiniciar animaciones ni perder foco).
  const svg = svgEl('svg', {
    className: 'nucleo-svg',
    viewBox: '0 0 320 320',
    role: 'img',
    'aria-label': 'Núcleo de estado y cuota de Link',
  });

  // Gradiente radial suave para el núcleo energético.
  const defs = svgEl('defs', null,
    svgEl('radialGradient', { id: 'grad-nucleo-energia', cx: '50%', cy: '50%', r: '50%' },
      svgEl('stop', { offset: '0%', 'stop-color': '#39D5F5', 'stop-opacity': '0.26' }),
      svgEl('stop', { offset: '62%', 'stop-color': '#39D5F5', 'stop-opacity': '0.07' }),
      svgEl('stop', { offset: '100%', 'stop-color': '#040A10', 'stop-opacity': '0' }),
    ),
    svgEl('radialGradient', { id: 'grad-nucleo-alerta', cx: '50%', cy: '50%', r: '50%' },
      svgEl('stop', { offset: '0%', 'stop-color': '#FFB454', 'stop-opacity': '0.22' }),
      svgEl('stop', { offset: '65%', 'stop-color': '#FFB454', 'stop-opacity': '0.05' }),
      svgEl('stop', { offset: '100%', 'stop-color': '#040A10', 'stop-opacity': '0' }),
    ),
    svgEl('radialGradient', { id: 'grad-nucleo-error', cx: '50%', cy: '50%', r: '50%' },
      svgEl('stop', { offset: '0%', 'stop-color': '#FF6B6B', 'stop-opacity': '0.22' }),
      svgEl('stop', { offset: '65%', 'stop-color': '#FF6B6B', 'stop-opacity': '0.04' }),
      svgEl('stop', { offset: '100%', 'stop-color': '#040A10', 'stop-opacity': '0' }),
    ),
  );
  svg.append(defs);

  // Halo central que pulsa cuando hay un encargo vivo.
  const haloCentral = svgEl('circle', {
    className: 'nucleo-halo',
    cx: CX,
    cy: CY,
    r: 72,
    fill: 'url(#grad-nucleo-energia)',
  });
  svg.append(haloCentral);

  // Anillos decorativos rotatorios (solo transform, no miden datos).
  const aroExteriorDecorativo = svgEl('g', { className: 'nucleo-giro-lento' },
    svgEl('circle', {
      cx: CX,
      cy: CY,
      r: 150,
      fill: 'none',
      stroke: '#12303F',
      'stroke-width': '1',
      'stroke-dasharray': '14 10 3 10',
    }),
    svgEl('circle', {
      cx: CX,
      cy: CY,
      r: 147,
      fill: 'none',
      stroke: '#39D5F5',
      'stroke-opacity': '0.28',
      'stroke-width': '1',
      'stroke-dasharray': '2 28',
    }),
  );

  const aroMedioDecorativo = svgEl('g', { className: 'nucleo-giro-inverso' },
    svgEl('circle', {
      cx: CX,
      cy: CY,
      r: 103,
      fill: 'none',
      stroke: '#12303F',
      'stroke-width': '1',
      'stroke-dasharray': '6 8',
    }),
    svgEl('circle', {
      cx: CX,
      cy: CY,
      r: 72,
      fill: 'none',
      stroke: '#39D5F5',
      'stroke-opacity': '0.32',
      'stroke-width': '1',
      'stroke-dasharray': '18 14 4 14',
    }),
  );

  svg.append(aroExteriorDecorativo, aroMedioDecorativo);

  // Anillo exterior: cuota semanal Gemini (arco fijo, no gira).
  const rutaBaseSemanal = describirArco(CX, CY, R_SEMANAL, INICIO_ARCO, INICIO_ARCO + ANGULO_ARCO);
  const pistaSemanal = svgEl('path', {
    className: 'nucleo-pista',
    d: rutaBaseSemanal,
    fill: 'none',
    stroke: '#12303F',
    'stroke-width': '7',
    'stroke-linecap': 'round',
  });
  const arcoSemanal = svgEl('path', {
    className: 'nucleo-arco-medido',
    d: '',
    fill: 'none',
    stroke: '#39D5F5',
    'stroke-width': '7',
    'stroke-linecap': 'round',
  });

  // Segundo anillo: cuota de 5 horas Gemini (arco fijo, no gira).
  const rutaBase5h = describirArco(CX, CY, R_CINCO_H, INICIO_ARCO, INICIO_ARCO + ANGULO_ARCO);
  const pista5h = svgEl('path', {
    className: 'nucleo-pista',
    d: rutaBase5h,
    fill: 'none',
    stroke: '#12303F',
    'stroke-width': '6',
    'stroke-linecap': 'round',
  });
  const arco5h = svgEl('path', {
    className: 'nucleo-arco-medido',
    d: '',
    fill: 'none',
    stroke: '#39D5F5',
    'stroke-opacity': '0.78',
    'stroke-width': '6',
    'stroke-linecap': 'round',
  });

  // Etiquetas de porcentaje integradas en la abertura inferior del arco (12px mínimo).
  const textoSemanalSvg = svgEl('text', {
    className: 'nucleo-etiqueta-cuota',
    x: CX,
    y: 296,
    'text-anchor': 'middle',
    text: 'Semanal —',
  });
  const texto5hSvg = svgEl('text', {
    className: 'nucleo-etiqueta-cuota nucleo-etiqueta-cuota-sec',
    x: CX,
    y: 278,
    'text-anchor': 'middle',
    text: '5 h —',
  });

  svg.append(pistaSemanal, arcoSemanal, pista5h, arco5h, texto5hSvg, textoSemanalSvg);

  // Anillo interior segmentado: 24 ranuras fijas para los encargos recientes (no gira).
  const grupoSegmentos = svgEl('g', { className: 'nucleo-segmentos' });
  const ranuras = [];
  const pasoDeg = 360 / MAX_SEGMENTOS;
  const margenDeg = 2.4;

  for (let idx = 0; idx < MAX_SEGMENTOS; idx++) {
    const a0 = idx * pasoDeg + margenDeg / 2;
    const a1 = (idx + 1) * pasoDeg - margenDeg / 2;
    const d = describirArco(CX, CY, R_ENCARGOS, a0, a1);
    const tituloSvg = svgEl('title', { text: '' });
    const seg = svgEl('path', {
      className: 'nucleo-segmento nucleo-segmento-vacio',
      d,
      fill: 'none',
      stroke: '#12303F',
      'stroke-opacity': '0.45',
      'stroke-width': '9',
      'stroke-linecap': 'butt',
    }, tituloSvg);
    grupoSegmentos.append(seg);
    ranuras.push({ seg, tituloSvg, encargo: null });
  }
  svg.append(grupoSegmentos);

  // Marco interior del centro.
  svg.append(svgEl('circle', {
    cx: CX,
    cy: CY,
    r: 65,
    fill: '#050D15',
    'fill-opacity': '0.88',
    stroke: '#12303F',
    'stroke-width': '1',
  }));

  // Centro accesible con estado en palabras y aria-live="polite".
  const iconoCentroWrap = el('span', { className: 'nucleo-centro-icono' });
  const estadoCentro = el('span', { className: 'nucleo-centro-estado', text: 'En espera' });
  const detalleCentro = el('span', { className: 'nucleo-centro-detalle' });
  const relojCentro = el('span', { className: 'nucleo-centro-reloj cifras' });

  const centro = el('div', {
    className: 'nucleo-centro',
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  }, iconoCentroWrap, estadoCentro, detalleCentro, relojCentro);

  const lienzo = el('div', { className: 'nucleo-lienzo' }, svg, centro);

  // Franja inferior bajo el núcleo: muestra el encargo señalado en el anillo o el detalle de cuota.
  const inspector = el('div', { className: 'nucleo-inspector' });
  const cuotaPie = el('div', { className: 'nucleo-cuota-pie' });

  raiz.append(lienzo, inspector, cuotaPie);

  // Estado interno para evitar reescribir nodos si nada cambió y para cronómetro en vivo.
  let ultimoModo = '';
  let ultimoClaveCentro = '';
  let ultimoClaveCuota = '';
  let ultimoClaveSegmentos = '';
  let vivoActual = null;
  let vivoBaseSegundos = 0;
  let vivoVistoMs = 0;
  let encargoResaltado = null;

  function mostrarInspector(encargo) {
    encargoResaltado = encargo;
    limpiar(inspector);
    if (!encargo) {
      inspector.classList.remove('activo');
      return;
    }
    const meta = infoEstado(encargo.estado, encargo.vivo);
    inspector.classList.add('activo');
    inspector.append(
      crearInsigniaEstado(meta.icono, meta.etiqueta, meta.tono),
      el('span', { className: 'nucleo-inspector-id mono', text: encargo.id }),
      el('span', { className: 'nucleo-inspector-titulo', text: encargo.titulo }),
    );
  }

  for (const ranura of ranuras) {
    const abrir = () => {
      if (ranura.encargo && alAbrirEncargo) alAbrirEncargo(ranura.encargo.id);
    };
    ranura.seg.addEventListener('mouseenter', () => {
      if (ranura.encargo) mostrarInspector(ranura.encargo);
    });
    ranura.seg.addEventListener('mouseleave', () => {
      if (encargoResaltado && ranura.encargo && encargoResaltado.id === ranura.encargo.id) {
        mostrarInspector(null);
      }
    });
    ranura.seg.addEventListener('focus', () => {
      if (ranura.encargo) mostrarInspector(ranura.encargo);
    });
    ranura.seg.addEventListener('blur', () => {
      if (encargoResaltado && ranura.encargo && encargoResaltado.id === ranura.encargo.id) {
        mostrarInspector(null);
      }
    });
    ranura.seg.addEventListener('click', abrir);
    ranura.seg.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        abrir();
      }
    });
  }

  function actualizarRelojVivo() {
    if (!vivoActual) {
      if (relojCentro.textContent !== '') relojCentro.textContent = '';
      return;
    }
    const transcurrido = vivoBaseSegundos + Math.max(0, Math.floor((Date.now() - vivoVistoMs) / 1000));
    const texto = formatearCronometro(transcurrido);
    if (relojCentro.textContent !== texto) relojCentro.textContent = texto;
  }

  function actualizar(estado, { conectado }) {
    const encargos = Array.isArray(estado?.encargos) ? estado.encargos : [];
    const vivo = encargos.find((e) => e.vivo) || null;
    const enEsperaUsuario = encargos.filter((e) => Boolean(e.espera));
    const cuota = extraerCuotaGemini(estado?.cuota);

    // 1. Modo y centro
    let modo = 'espera';
    let icono = 'punto';
    let titulo = 'En espera';
    let detalle = '';
    let gradiente = 'url(#grad-nucleo-energia)';

    if (!conectado) {
      modo = 'error';
      icono = 'desconectado';
      titulo = 'Sin conexión';
      detalle = 'Reintentando';
      gradiente = 'url(#grad-nucleo-error)';
    } else if (vivo) {
      modo = 'activo';
      icono = 'pulso';
      titulo = 'Trabajando';
      detalle = vivo.modeloActual || vivo.modeloInicial || '';
      gradiente = 'url(#grad-nucleo-energia)';
    } else if (enEsperaUsuario.length > 0) {
      modo = 'alerta';
      icono = 'alerta';
      titulo = 'Te espera';
      detalle = `${enEsperaUsuario.length} ${enEsperaUsuario.length === 1 ? 'encargo' : 'encargos'}`;
      gradiente = 'url(#grad-nucleo-alerta)';
    }

    if (modo !== ultimoModo) {
      ultimoModo = modo;
      raiz.dataset.modo = modo;
      haloCentral.setAttribute('fill', gradiente);
    }

    // Seguimiento de tiempo transcurrido del encargo vivo sin reinicios en cada sondeo.
    if (vivo) {
      if (!vivoActual || vivoActual.id !== vivo.id) {
        vivoActual = vivo;
        const creadoMs = Date.parse(vivo.creado || '');
        const ahoraMs = Date.parse(estado?.ahora || '') || Date.now();
        if (!vivo.segundos && !Number.isNaN(creadoMs) && ahoraMs >= creadoMs) {
          vivoBaseSegundos = Math.floor((ahoraMs - creadoMs) / 1000);
        } else {
          vivoBaseSegundos = Number(vivo.segundos) || 0;
        }
        vivoVistoMs = Date.now();
      } else {
        vivoActual = vivo;
      }
    } else {
      vivoActual = null;
      vivoBaseSegundos = 0;
    }

    const claveCentro = `${modo}|${icono}|${titulo}|${detalle}`;
    if (claveCentro !== ultimoClaveCentro) {
      ultimoClaveCentro = claveCentro;
      limpiar(iconoCentroWrap);
      iconoCentroWrap.append(crearIcono(icono, 'nucleo-icono-estado'));
      estadoCentro.textContent = titulo;
      detalleCentro.textContent = detalle;
    }
    actualizarRelojVivo();

    // 2. Arcos de cuota Gemini
    const claveCuota = JSON.stringify(cuota);
    if (claveCuota !== ultimoClaveCuota) {
      ultimoClaveCuota = claveCuota;

      if (cuota.semanal) {
        const pct = cuota.semanal.restante;
        const fin = INICIO_ARCO + (ANGULO_ARCO * pct) / 100;
        arcoSemanal.setAttribute('d', describirArco(CX, CY, R_SEMANAL, INICIO_ARCO, fin));
        arcoSemanal.setAttribute('stroke', colorCuota(pct));
        textoSemanalSvg.textContent = `Semanal ${pct}%`;
      } else {
        arcoSemanal.setAttribute('d', '');
        textoSemanalSvg.textContent = 'Semanal —';
      }

      if (cuota.cincoHoras) {
        const pct = cuota.cincoHoras.restante;
        const fin = INICIO_ARCO + (ANGULO_ARCO * pct) / 100;
        arco5h.setAttribute('d', describirArco(CX, CY, R_CINCO_H, INICIO_ARCO, fin));
        arco5h.setAttribute('stroke', colorCuota(pct));
        texto5hSvg.textContent = `5 horas ${pct}%`;
      } else {
        arco5h.setAttribute('d', '');
        texto5hSvg.textContent = '5 horas —';
      }

      limpiar(cuotaPie);
      if (!cuota.disponible) {
        cuotaPie.append(
          el('div', { className: 'nucleo-cuota-vacio' },
            crearIcono('info'),
            el('span', { text: 'Cuota de Gemini no disponible' }),
          ),
        );
      } else {
        const agregarDatoCuota = (etiqueta, dato) => {
          const item = el('div', { className: 'nucleo-cuota-item' },
            el('span', { className: 'nucleo-cuota-etiq', text: etiqueta }),
            el('strong', {
              className: 'nucleo-cuota-val cifras',
              text: dato ? `${dato.restante}%` : '—',
            }),
          );
          if (dato?.reinicia) {
            item.append(el('span', {
              className: 'nucleo-cuota-reinicia',
              text: `Reinicia ${formatearFechaHora(dato.reinicia)}`,
            }));
          }
          cuotaPie.append(item);
        };
        agregarDatoCuota('Cuota semanal Gemini', cuota.semanal);
        agregarDatoCuota('Cuota 5 h Gemini', cuota.cincoHoras);
      }
    }

    // 3. Anillo segmentado de encargos recientes (máximo 24)
    const recientes = encargos.slice(0, MAX_SEGMENTOS);
    const claveSegmentos = recientes.map((e) => `${e.id}:${e.estado}:${e.vivo ? 1 : 0}:${e.titulo}`).join('|');
    if (claveSegmentos !== ultimoClaveSegmentos) {
      ultimoClaveSegmentos = claveSegmentos;
      for (let i = 0; i < MAX_SEGMENTOS; i++) {
        const enc = recientes[i] || null;
        const ranura = ranuras[i];
        ranura.encargo = enc;
        if (enc) {
          const meta = infoEstado(enc.estado, enc.vivo);
          ranura.seg.setAttribute('class', `nucleo-segmento nucleo-segmento-activo${enc.vivo ? ' nucleo-segmento-vivo' : ''}`);
          ranura.seg.setAttribute('stroke', meta.color);
          ranura.seg.setAttribute('stroke-opacity', '0.95');
          ranura.seg.setAttribute('tabindex', '0');
          ranura.seg.setAttribute('role', 'button');
          ranura.seg.setAttribute('aria-label', `${enc.titulo} (${meta.etiqueta}). Abrir detalle.`);
          ranura.tituloSvg.textContent = `${enc.id} · ${enc.titulo} (${meta.etiqueta})`;
        } else {
          ranura.seg.setAttribute('class', 'nucleo-segmento nucleo-segmento-vacio');
          ranura.seg.setAttribute('stroke', '#12303F');
          ranura.seg.setAttribute('stroke-opacity', '0.45');
          ranura.seg.removeAttribute('tabindex');
          ranura.seg.removeAttribute('role');
          ranura.seg.removeAttribute('aria-label');
          ranura.tituloSvg.textContent = '';
        }
      }
    }
  }

  return {
    elemento: raiz,
    actualizar,
    tick: actualizarRelojVivo,
    finalizarArranque,
  };
}
