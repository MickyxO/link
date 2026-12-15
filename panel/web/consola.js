// Consola incremental de actividad para un encargo.
// Agrega solo líneas nuevas, mantiene el desplazamiento si el usuario subió y NO usa aria-live.
import { el, anexar, limpiar, crearIcono } from './dom.js';
import { verboHerramienta, formatearSegundos } from './util.js';

function crearLineaEvento(ev) {
  const linea = el('div', { className: `consola-linea consola-${ev.clase}${ev.error ? ' consola-linea-error' : ''}` });

  const ej = ev.ejecucion !== null && ev.ejecucion !== undefined
    ? el('span', { className: 'consola-ej cifras', text: `#${ev.ejecucion}` })
    : null;
  const tieneSegundos = typeof ev.segundos === 'number' && Number.isFinite(ev.segundos);

  if (ev.clase === 'inicio') {
    return anexar(
      linea,
      ej,
      el('span', { className: 'consola-verbo consola-verbo-inicio', text: 'Inicio' }),
      ev.objetivo ? el('span', { className: 'consola-objetivo', text: ev.objetivo }) : null,
    );
  }

  if (ev.clase === 'fin') {
    const ok = !ev.error && ev.objetivo === 'SUCCESS';
    return anexar(
      linea,
      ej,
      el('span', { className: `consola-verbo ${ok ? 'consola-verbo-ok' : 'consola-verbo-error'}`, text: 'Fin' }),
      el('span', { className: 'consola-objetivo', text: ev.objetivo || (ok ? 'Completado' : 'Error') }),
      tieneSegundos
        ? el('span', { className: 'consola-tiempo cifras', text: formatearSegundos(ev.segundos) })
        : null,
      ev.error ? el('span', { className: 'consola-error-msg', text: ev.error }) : null,
    );
  }

  // Evento de herramienta
  const verbo = verboHerramienta(ev.herramienta);
  return anexar(
    linea,
    ej,
    verbo ? el('span', { className: 'consola-verbo', text: verbo }) : null,
    ev.objetivo ? el('span', { className: 'consola-objetivo', text: ev.objetivo }) : null,
    tieneSegundos
      ? el('span', { className: 'consola-tiempo cifras', text: `${ev.segundos} s` })
      : null,
    ev.error
      ? el('span', { className: 'consola-error-msg' }, crearIcono('alerta'), el('span', { text: ev.error }))
      : null,
  );
}

export function crearConsolaActividad({ etiqueta = 'Actividad del encargo' } = {}) {
  const cuerpo = el('div', {
    className: 'consola-cuerpo mono',
    tabindex: '0',
    role: 'region',
    'aria-label': etiqueta,
  });

  const lista = el('div', { className: 'consola-lista' });
  const vacio = el('p', { className: 'estado-vacio consola-vacio', text: 'Sin actividad registrada.' });
  const filaActual = el('div', { className: 'consola-actual', hidden: true });

  cuerpo.append(vacio, lista, filaActual);

  let encargoActualId = null;
  let siguienteIndice = 0;
  let totalEventos = 0;
  let claveActual = '';
  let fijadoAlFondo = true;

  cuerpo.addEventListener('scroll', () => {
    const distancia = cuerpo.scrollHeight - cuerpo.scrollTop - cuerpo.clientHeight;
    fijadoAlFondo = distancia < 36;
  }, { passive: true });

  function bajarSiCorresponde() {
    if (fijadoAlFondo) {
      cuerpo.scrollTop = cuerpo.scrollHeight;
    }
  }

  function reiniciar(encargoId, mensajeVacio = 'Sin actividad registrada.') {
    encargoActualId = encargoId || null;
    siguienteIndice = 0;
    totalEventos = 0;
    claveActual = '';
    fijadoAlFondo = true;
    limpiar(lista);
    limpiar(filaActual);
    filaActual.hidden = true;
    vacio.textContent = mensajeVacio;
    vacio.hidden = false;
  }

  function agregarRegistro(encargoId, datos) {
    if (!encargoId) {
      reiniciar(null, 'Sin encargos recientes.');
      return;
    }
    if (encargoId !== encargoActualId) {
      reiniciar(encargoId, 'Sin actividad registrada.');
    }

    const eventos = Array.isArray(datos?.eventos) ? datos.eventos : [];
    const estabaAlFondo = fijadoAlFondo;
    let huboCambio = false;

    if (eventos.length > 0) {
      const frag = document.createDocumentFragment();
      for (const ev of eventos) {
        if (typeof ev?.i === 'number' && ev.i < siguienteIndice) continue;
        frag.append(crearLineaEvento(ev));
        totalEventos++;
        huboCambio = true;
      }
      if (huboCambio) {
        vacio.hidden = true;
        lista.append(frag);
      }
    }

    if (typeof datos?.siguiente === 'number' && datos.siguiente >= siguienteIndice) {
      siguienteIndice = datos.siguiente;
    }

    const act = datos?.actual || null;
    const nuevaClaveActual = act ? `${act.herramienta || ''}|${act.objetivo || ''}` : '';
    if (nuevaClaveActual !== claveActual) {
      claveActual = nuevaClaveActual;
      limpiar(filaActual);
      if (act) {
        vacio.hidden = true;
        filaActual.hidden = false;
        const verboActual = verboHerramienta(act.herramienta);
        anexar(
          filaActual,
          crearIcono('pulso', 'consola-actual-icono'),
          verboActual ? el('span', { className: 'consola-verbo consola-verbo-activo', text: verboActual }) : null,
          act.objetivo ? el('span', { className: 'consola-objetivo', text: act.objetivo }) : null,
          el('span', { className: 'consola-en-curso', text: 'en curso' }),
        );
      } else {
        filaActual.hidden = true;
        if (totalEventos === 0) vacio.hidden = false;
      }
      huboCambio = true;
    }

    if (huboCambio && estabaAlFondo) {
      bajarSiCorresponde();
    }
  }

  return {
    elemento: cuerpo,
    reiniciar,
    agregarRegistro,
    obtenerEstado() {
      return { encargoId: encargoActualId, desde: siguienteIndice };
    },
  };
}
