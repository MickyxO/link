// Cuadro de Inicio para pedirle algo a Link: se elige un proyecto o General y se abre Claude en una terminal.
import { el, limpiar, crearIcono } from './dom.js';
import { resultadoAperturaNueva } from './proyectos.js';

const GUARDADO = 'link-pedido-proyecto';
const ALTO_MAXIMO = 240;
const ENFRIAMIENTO_MS = 2000;

// A dónde va el pedido y qué dice el cuadro. Un proyecto que ya no existe cuenta como General.
export function destinoPedido(proyectoId, proyectos) {
  const p = (Array.isArray(proyectos) ? proyectos : []).find((x) => x?.id === proyectoId);
  return p
    ? { id: p.id, url: `/api/proyectos/${encodeURIComponent(p.id)}/sesiones`, invitacion: `¿Qué hacemos en ${p.nombre || p.id}?` }
    : { id: '', url: '/api/sesiones', invitacion: '¿Qué necesitas? Pregunta o pide lo que sea' };
}

// Enter envía y Mayús+Enter baja de línea, como en la app de Claude; un acento a medio escribir no envía.
export const esEnvio = (ev) => ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing;

export function crearPedido() {
  let proyectos = [];
  let abriendo = false;
  let firma = null;
  let elegido = '';
  try { elegido = localStorage.getItem(GUARDADO) || ''; } catch { /* sin almacenamiento: empieza en General */ }

  const texto = el('textarea', { id: 'pedido-texto', className: 'pedido-texto', rows: '2', maxlength: '4000' });
  const selector = el('select', { id: 'pedido-proyecto', className: 'control-select pedido-proyecto', 'aria-label': 'Dónde trabajar' });
  const boton = el('button', { type: 'submit', className: 'pedido-enviar', 'aria-label': 'Abrir en Claude', title: 'Abrir en Claude' }, crearIcono('flecha'));
  const estado = el('p', { className: 'pedido-estado', role: 'status', 'aria-live': 'polite' });
  const elemento = el('form', { className: 'tarjeta pedido', 'aria-label': 'Pedirle algo a Link' },
    texto,
    el('div', { className: 'pedido-pie' },
      selector,
      estado,
      boton,
    ),
  );

  const ayuda = 'Se abre Claude en una terminal';
  function decir(mensaje = ayuda, tono = '') {
    estado.textContent = mensaje;
    estado.className = `pedido-estado${tono ? ` pedido-${tono}` : ''}`;
  }

  function ajustar() {
    texto.style.height = 'auto';
    texto.style.height = `${Math.min(texto.scrollHeight, ALTO_MAXIMO)}px`;
    boton.disabled = abriendo || !texto.value.trim();
  }

  function pintarDestino() {
    const { invitacion } = destinoPedido(elegido, proyectos);
    texto.placeholder = invitacion;
    texto.setAttribute('aria-label', invitacion);
  }

  async function enviar() {
    const tarea = texto.value;
    if (abriendo || !tarea.trim()) return;
    abriendo = true;
    ajustar();
    decir('Abriendo la terminal…');
    let ok = false;
    try {
      const r = await fetch(destinoPedido(elegido, proyectos).url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Link': '1' },
        body: JSON.stringify({ tarea }),
      });
      const res = resultadoAperturaNueva(r.ok, await r.json().catch(() => ({})));
      ok = r.ok;
      // Lo que se escribió mientras abría no se pierde.
      if (res.limpiarTexto && texto.value === tarea) texto.value = '';
      decir(res.mensaje, res.tono);
    } catch {
      decir('Sin conexión con el panel. Tu texto sigue aquí.', 'error');
    }
    // Una pausa corta evita abrir dos terminales con un doble Enter.
    setTimeout(() => { abriendo = false; ajustar(); }, ok ? ENFRIAMIENTO_MS : 0);
    ajustar();
  }

  elemento.addEventListener('submit', (ev) => { ev.preventDefault(); enviar(); });
  texto.addEventListener('input', () => { ajustar(); if (!abriendo) decir(); });
  texto.addEventListener('keydown', (ev) => {
    if (!esEnvio(ev)) return;
    ev.preventDefault();
    enviar();
  });
  selector.addEventListener('change', () => {
    elegido = selector.value;
    try { localStorage.setItem(GUARDADO, elegido); } catch { /* solo no se recuerda */ }
    pintarDestino();
    texto.focus();
  });

  function actualizar(lista) {
    // Sin datos todavía no se toca la elección guardada.
    if (!Array.isArray(lista)) return;
    proyectos = lista;
    const nueva = JSON.stringify(lista.map((p) => [p.id, p.nombre]));
    if (nueva === firma) return;
    firma = nueva;
    limpiar(selector);
    selector.append(el('option', { value: '', text: 'General, sin proyecto' }), ...lista.map((p) => el('option', { value: p.id, text: p.nombre || p.id })));
    elegido = destinoPedido(elegido, lista).id;
    selector.value = elegido;
    pintarDestino();
  }

  decir();
  pintarDestino();
  selector.append(el('option', { value: '', text: 'General, sin proyecto' }));
  boton.disabled = true;
  return { elemento, actualizar };
}
