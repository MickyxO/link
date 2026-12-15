// Utilidades seguras de construcción de DOM y SVG sin HTML sin escapar.
import { parsearMarkdown } from './util.js';

export const SVG_NS = 'http://www.w3.org/2000/svg';

export function anexar(padre, ...hijos) {
  for (const h of hijos.flat()) {
    if (h === null || h === undefined || h === false) continue;
    if (typeof h === 'number' && Number.isNaN(h)) continue;
    padre.append(typeof h === 'string' || typeof h === 'number' ? document.createTextNode(String(h)) : h);
  }
  return padre;
}

export function el(tag, attrs = null, ...hijos) {
  const nodo = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (typeof v === 'number' && Number.isNaN(v)) continue;
      if (k === 'className') nodo.className = v;
      else if (k === 'text') nodo.textContent = String(v);
      else if (k === 'dataset' && typeof v === 'object') {
        for (const [dk, dv] of Object.entries(v)) {
          if (dv !== undefined && dv !== null && !(typeof dv === 'number' && Number.isNaN(dv))) {
            nodo.dataset[dk] = String(dv);
          }
        }
      } else if (k.startsWith('on') && typeof v === 'function') {
        nodo.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (v === true) {
        nodo.setAttribute(k, '');
      } else {
        nodo.setAttribute(k, String(v));
      }
    }
  }
  return anexar(nodo, ...hijos);
}

export function svgEl(tag, attrs = null, ...hijos) {
  const nodo = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (typeof v === 'number' && Number.isNaN(v)) continue;
      if (k === 'className') nodo.setAttribute('class', v);
      else if (k === 'text') nodo.textContent = String(v);
      else if (k.startsWith('on') && typeof v === 'function') {
        nodo.addEventListener(k.slice(2).toLowerCase(), v);
      } else {
        nodo.setAttribute(k, String(v));
      }
    }
  }
  return anexar(nodo, ...hijos);
}

export function limpiar(nodo) {
  while (nodo.firstChild) nodo.removeChild(nodo.firstChild);
}

// Iconos vectoriales mínimos (14x14) para acompañar siempre palabras de estado.
const FORMAS_ICONO = {
  check: [{ tag: 'polyline', points: '2.5,7.5 5.8,10.8 11.8,3.6' }],
  alerta: [
    { tag: 'polygon', points: '7,1.8 13,12.2 1,12.2' },
    { tag: 'line', x1: '7', y1: '5.5', x2: '7', y2: '8.6' },
    { tag: 'circle', cx: '7', cy: '10.6', r: '0.7', fill: 'currentColor' },
  ],
  cruz: [
    { tag: 'line', x1: '3', y1: '3', x2: '11', y2: '11' },
    { tag: 'line', x1: '11', y1: '3', x2: '3', y2: '11' },
  ],
  pulso: [
    { tag: 'circle', cx: '7', cy: '7', r: '5' },
    { tag: 'circle', cx: '7', cy: '7', r: '2', fill: 'currentColor' },
  ],
  pausa: [
    { tag: 'line', x1: '5', y1: '3', x2: '5', y2: '11' },
    { tag: 'line', x1: '9', y1: '3', x2: '9', y2: '11' },
  ],
  ojo: [
    { tag: 'path', d: 'M1.5 7 C3.2 3.8 10.8 3.8 12.5 7 C10.8 10.2 3.2 10.2 1.5 7 Z' },
    { tag: 'circle', cx: '7', cy: '7', r: '1.7', fill: 'currentColor' },
  ],
  reloj: [
    { tag: 'circle', cx: '7', cy: '7', r: '5.2' },
    { tag: 'polyline', points: '7,4 7,7.2 9.4,8.6' },
  ],
  relevo: [
    { tag: 'polyline', points: '3,4.5 10.5,4.5 8.2,2.2' },
    { tag: 'polyline', points: '11,9.5 3.5,9.5 5.8,11.8' },
  ],
  enlace: [
    { tag: 'circle', cx: '7', cy: '7', r: '5.2' },
    { tag: 'polyline', points: '4.5,7 6.3,8.8 9.7,5.2' },
  ],
  desconectado: [
    { tag: 'circle', cx: '7', cy: '7', r: '5.2' },
    { tag: 'line', x1: '4.2', y1: '4.2', x2: '9.8', y2: '9.8' },
  ],
  chispa: [
    { tag: "path", d: "M7 1.5 L8.3 5.7 L12.5 7 L8.3 8.3 L7 12.5 L5.7 8.3 L1.5 7 L5.7 5.7 Z" },
  ],
  plegar: [
    { tag: "polyline", points: "5,2.5 9.5,7 5,11.5" },
  ],
  flecha: [
    { tag: "polyline", points: "2.5,7 11,7" },
    { tag: "polyline", points: "7.5,3.5 11,7 7.5,10.5" },
  ],
  punto: [
    { tag: 'circle', cx: '7', cy: '7', r: '2.8', fill: 'currentColor' },
  ],
  info: [
    { tag: 'circle', cx: '7', cy: '7', r: '5.2' },
    { tag: 'line', x1: '7', y1: '6.3', x2: '7', y2: '10' },
    { tag: 'circle', cx: '7', cy: '4.4', r: '0.6', fill: 'currentColor' },
  ],
  refrescar: [
    { tag: 'path', d: 'M11.6 7 A4.6 4.6 0 1 1 10.3 3.7' },
    { tag: 'polyline', points: '10.9,1.8 10.7,4.2 8.3,4.1' },
  ],
};

export function crearIcono(nombre, clase = '') {
  const svg = svgEl('svg', {
    className: `icono ${clase}`.trim(),
    viewBox: '0 0 14 14',
    width: '14',
    height: '14',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const formas = FORMAS_ICONO[nombre] || FORMAS_ICONO.punto;
  for (const f of formas) {
    const { tag, ...attrs } = f;
    svg.append(svgEl(tag, {
      fill: attrs.fill || 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      ...attrs,
    }));
  }
  return svg;
}

export function crearInsigniaEstado(icono, etiqueta, tono = 'neutro') {
  return el('span', { className: `insignia insignia-${tono}` },
    crearIcono(icono, 'insignia-icono'),
    el('span', { text: etiqueta }),
  );
}

export function renderInlineNodos(nodos) {
  const frag = document.createDocumentFragment();
  for (const n of nodos || []) {
    if (n.tipo === 'negrita') {
      frag.append(el('strong', { text: n.texto }));
    } else if (n.tipo === 'codigo') {
      frag.append(el('code', { className: 'codigo-linea', text: n.texto }));
    } else {
      frag.append(document.createTextNode(n.texto || ''));
    }
  }
  return frag;
}

export function renderMarkdown(texto, { resaltar = '' } = {}) {
  const bloques = parsearMarkdown(texto);
  const cont = el('div', { className: 'md-contenido' });
  const aguja = resaltar.trim().toLowerCase();

  for (const b of bloques) {
    if (b.tipo === 'encabezado') {
      const nivel = Math.min(6, Math.max(2, b.nivel + 1));
      const h = el(`h${nivel}`, { className: `md-h md-h${b.nivel}` });
      h.append(renderInlineNodos(b.nodos));
      cont.append(h);
    } else if (b.tipo === 'parrafo') {
      const p = el('p', { className: 'md-p' });
      p.append(renderInlineNodos(b.nodos));
      cont.append(p);
    } else if (b.tipo === 'cita') {
      const q = el('blockquote', { className: 'md-cita' });
      q.append(renderInlineNodos(b.nodos));
      cont.append(q);
    } else if (b.tipo === 'separador') {
      cont.append(el('hr', { className: 'md-hr' }));
    } else if (b.tipo === 'codigo') {
      cont.append(el('pre', { className: 'md-pre' }, el('code', { text: b.texto })));
    } else if (b.tipo === 'lista') {
      const lista = el(b.ordenada ? 'ol' : 'ul', { className: 'md-lista' });
      for (const item of b.items) {
        const textoItem = (item.nodos || []).map((n) => n.texto || '').join('').toLowerCase();
        const coincide = aguja && (textoItem.includes(aguja) || (item.etiqueta && item.etiqueta.includes(aguja)));
        const li = el('li', { className: `md-item${coincide ? ' md-coincide' : ''}` });
        if (item.etiqueta === 'error') {
          li.append(crearInsigniaEstado('alerta', 'Error', 'error'), document.createTextNode(' '));
        } else if (item.etiqueta === 'acierto') {
          li.append(crearInsigniaEstado('check', 'Acierto', 'ok'), document.createTextNode(' '));
        }
        li.append(renderInlineNodos(item.nodos));
        lista.append(li);
      }
      cont.append(lista);
    } else if (b.tipo === 'tabla') {
      const thead = el('thead', null, el('tr', null,
        b.encabezados.map((celda) => {
          const th = el('th');
          th.append(renderInlineNodos(celda));
          return th;
        }),
      ));
      const tbody = el('tbody', null,
        b.filas.map((fila) => el('tr', null,
          fila.map((celda) => {
            const td = el('td');
            td.append(renderInlineNodos(celda));
            return td;
          }),
        )),
      );
      cont.append(el('div', { className: 'tabla-scroll' }, el('table', { className: 'tabla md-tabla' }, thead, tbody)));
    }
  }

  return cont;
}
