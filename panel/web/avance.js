// Resumen y pintado compartido del avance de un job (usado en Inicio y en Detalle).
import { el, limpiar, crearIcono } from './dom.js';
import { formatearCompacto, formatearEntero } from './util.js';

const ETAPAS = ['Pedido listo', 'Gemini programa', 'Claude revisa', 'Aprobado', 'Integrado'];
const ETAPA_DE = {
  'fallo-preparacion': 0,
  preparando: 0,
  trabajando: 1,
  interrumpido: 1,
  'por-revisar': 2,
  revisado: 2,
  claude: 2,
  aprobado: 3,
  integrado: 4,
  descartado: 2,
};

const NOMBRE_CAMBIO = { A: 'nuevo', M: 'modificado', D: 'borrado', R: 'renombrado' };

export function formatearDuracion(seg) {
  const s = Math.max(0, Math.round(Number(seg) || 0));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function etiquetaClaseEjecucion(clase) {
  const c = String(clase || '').trim();
  if (!c || c === 'encargo') return 'primer intento';
  if (c === 'continuacion') return 'continuación';
  const m = /^correccion-(\d+)$/.exec(c);
  if (m) return `corrección ${m[1]}`;
  return c;
}

export function resumirUltimoEncargo(d, { vivo = false, avance = undefined } = {}) {
  if (!d) return null;
  const ejec = Array.isArray(d.ejecuciones) ? d.ejecuciones : [];
  const revision = Array.isArray(d.revisiones) ? d.revisiones.at(-1) : null;
  const av = avance !== undefined ? avance : (d.avance || null);
  const estaVivo = Boolean(vivo || d.vivo || av);

  const segundosEjec = ejec.reduce((t, r) => t + (Number(r?.segundos) || 0), 0);
  const segundosIntento = av ? Math.max(0, Math.round(Number(av.segundos) || 0)) : 0;
  const segundos = ejec.length > 0
    ? segundosEjec + (estaVivo ? segundosIntento : 0)
    : (estaVivo ? segundosIntento : Math.max(0, Math.round(Number(d.segundos) || 0)));

  const modelo = av?.modelo || ejec.at(-1)?.modelo || d.modeloActual || d.modeloInicial || 'Gemini';
  const correcciones = Number(d.correcciones) || 0;
  const mCorr = /^correccion-(\d+)$/.exec(String(av?.clase || ''));
  const numCorreccion = mCorr ? Number(mCorr[1]) : (correcciones > 0 ? correcciones : 0);

  const actual = estaVivo ? 1 : (ETAPA_DE[d.estado] ?? 0);
  const nPruebas = revision?.verificaciones?.length || 0;
  const QUIEN = [
    'Claude escribe el pedido',
    'Gemini escribe el código',
    'Claude revisa y prueba',
    'Claude da el visto bueno',
    'Se copia a tu proyecto',
  ];
  const HECHO = [
    'Listo',
    `Tardó ${formatearDuracion(segundos)}`,
    nPruebas ? `${nPruebas} ${nPruebas > 1 ? 'comprobaciones' : 'comprobación'}` : 'Revisado',
    correcciones === 0 ? 'A la primera' : `Tras ${correcciones} ${correcciones > 1 ? 'correcciones' : 'corrección'}`,
    'Ya está en el proyecto',
  ];
  const AHORA = [
    'Preparando',
    numCorreccion > 0 ? 'Corrigiendo ahora' : 'Programando ahora',
    'Revisando ahora',
    'Espera tu sí',
    'Integrando',
  ];
  const etapas = ETAPAS.map((nombre, i) => {
    const estado = d.estado === 'descartado' && i === 2 ? 'fallo'
      : i < actual ? 'hecho' : i === actual ? (d.estado === 'integrado' ? 'hecho' : 'actual') : 'pendiente';
    const detalle = estado === 'hecho' ? HECHO[i] : estado === 'actual' ? AHORA[i] : estado === 'fallo' ? 'Descartado' : 'Pendiente';
    return { nombre: i === 2 && d.estado === 'claude' ? 'Lo termina Claude' : nombre, estado, detalle, quien: QUIEN[i] };
  });
  const hechas = etapas.filter((e) => e.estado === 'hecho').length;

  let frase;
  let frasePrefijo = null;
  if (estaVivo) {
    frasePrefijo = numCorreccion > 0
      ? `Gemini (${modelo}) está corrigiendo ahora mismo (corrección ${numCorreccion} de 2); lleva `
      : `Gemini (${modelo}) está programando ahora mismo; lleva `;
    frase = `${frasePrefijo}${formatearDuracion(segundosIntento)}.`;
  } else if (d.estado === 'interrumpido' || d.estado === 'trabajando') {
    frase = `Gemini se detuvo a la mitad tras ${formatearDuracion(segundos)}. Se puede continuar.`;
  } else if (d.estado === 'descartado') {
    frase = 'Claude lo descartó: el resultado no servía.';
  } else if (d.estado === 'fallo-preparacion') {
    frase = 'No se pudo preparar la copia del proyecto para trabajar.';
  } else {
    const intento = correcciones === 0 ? 'a la primera' : `con ${correcciones} ${correcciones > 1 ? 'correcciones' : 'corrección'} de Claude`;
    const cierre = {
      'por-revisar': 'Falta que Claude lo revise.',
      revisado: 'Claude lo revisó y falta su veredicto.',
      claude: 'Gemini no lo logró en dos intentos: lo termina Claude.',
      aprobado: 'Claude lo aprobó; falta tu sí para integrarlo al proyecto.',
      integrado: 'Claude lo aprobó y ya está integrado en el proyecto.',
    }[d.estado] || '';
    frase = `Gemini (${modelo}) trabajó ${formatearDuracion(segundos)} y lo entregó ${intento}. ${cierre}`.trim();
  }

  const archivos = estaVivo
    ? (Array.isArray(av?.archivos) ? av.archivos.map((a) => ({ archivo: a.archivo, cambio: a.cambio || 'modificado' })) : [])
    : (revision?.archivos || []).map((a) => ({ archivo: a.archivo, cambio: NOMBRE_CAMBIO[a.estado?.[0]] || 'cambiado' }));

  const pruebas = (revision?.verificaciones || []).map((v) => ({
    nombre: v.nombre,
    estado: v.ok ? 'pasa' : v.pasabaAntes === false ? 'ya-fallaba' : 'falla',
  }));

  return {
    vivo: estaVivo,
    frase,
    frasePrefijo,
    etapas,
    hechas,
    archivos,
    archivosEnVivo: estaVivo,
    pruebas,
    segundos,
    segundosIntento: estaVivo ? segundosIntento : 0,
    acciones: estaVivo ? Math.max(0, Number(av?.acciones) || 0) : null,
    salida: estaVivo ? Math.max(0, Number(av?.uso?.output_tokens) || 0) : null,
    actual: estaVivo ? (av?.actual || null) : null,
  };
}

// Bloque persistente que dibuja el recorrido, la frase, cifras en vivo, archivos y comprobaciones.
// En marcha actualiza el tiempo cada segundo tocando solo el texto del cronómetro, sin redibujar.
export function crearBloqueAvance() {
  const raiz = el('div', { className: 'encargo-resumen' });

  let firmaEstructura = '';
  let tiempoEl = null;
  let vivoActual = false;
  let baseSegundos = 0;
  let baseMs = 0;

  function vaciar() {
    firmaEstructura = '';
    tiempoEl = null;
    vivoActual = false;
    baseSegundos = 0;
    baseMs = 0;
    limpiar(raiz);
  }

  function actualizar(r, ahoraMs = Date.now()) {
    if (!r) {
      vaciar();
      return;
    }

    vivoActual = Boolean(r.vivo && r.frasePrefijo);
    if (vivoActual) {
      baseSegundos = Math.max(0, Math.round(Number(r.segundosIntento) || 0));
      baseMs = ahoraMs;
    }

    const firma = JSON.stringify([
      r.vivo,
      r.frasePrefijo ? r.frasePrefijo : r.frase,
      r.etapas,
      r.hechas,
      r.archivos,
      r.archivosEnVivo,
      r.pruebas,
      r.acciones,
      r.salida,
    ]);

    if (firma === firmaEstructura) {
      if (vivoActual && tiempoEl) {
        const txt = formatearDuracion(baseSegundos);
        if (tiempoEl.textContent !== txt) tiempoEl.textContent = txt;
      }
      return;
    }
    firmaEstructura = firma;
    limpiar(raiz);
    tiempoEl = null;

    const lista = el('ol', {
      className: 'encargo-etapas',
      'aria-label': `Etapas del job: ${r.hechas} de ${r.etapas.length} completas`,
    });
    r.etapas.forEach((e, i) => {
      const marca = e.estado === 'hecho' ? crearIcono('check')
        : e.estado === 'fallo' ? crearIcono('cruz')
          : el('span', { text: String(i + 1) });
      lista.append(el('li', { className: `etapa etapa-${e.estado}`, title: e.quien },
        el('span', { className: 'etapa-marca', 'aria-hidden': 'true' }, marca),
        el('span', { className: 'etapa-texto' },
          el('span', { className: 'etapa-nombre', text: e.nombre }),
          el('span', { className: 'etapa-detalle', text: e.detalle }),
        ),
      ));
    });

    const etapas = el('div', { className: 'encargo-progreso' },
      el('div', { className: 'progreso-cabecera' },
        el('span', { text: 'Recorrido del job' }),
        el('span', { className: 'progreso-cuenta cifras', text: `${r.hechas} de ${r.etapas.length} etapas` }),
      ),
      lista,
    );

    const fraseEl = el('p', { className: 'encargo-frase' });
    if (vivoActual) {
      tiempoEl = el('span', { className: 'cifras', text: formatearDuracion(baseSegundos) });
      fraseEl.append(document.createTextNode(r.frasePrefijo), tiempoEl, document.createTextNode('.'));
    } else {
      fraseEl.textContent = r.frase;
    }

    const vivoCifras = r.vivo
      ? el('div', { className: 'avance-vivo-cifras' },
        el('span', { className: 'avance-vivo-dato cifras' },
          el('strong', { text: String(r.acciones ?? 0) }),
          el('span', { text: r.acciones === 1 ? 'acción hecha' : 'acciones hechas' }),
        ),
        el('span', { className: 'avance-vivo-dato cifras' },
          el('strong', { text: String(r.archivos.length) }),
          el('span', { text: r.archivos.length === 1 ? 'archivo tocado' : 'archivos tocados' }),
        ),
        el('span', {
          className: 'avance-vivo-dato cifras',
          title: `${formatearEntero(r.salida ?? 0)} tokens de salida en este intento`,
        },
          el('strong', { text: formatearCompacto(r.salida ?? 0) }),
          el('span', { text: 'tokens de salida' }),
        ),
      )
      : false;

    const columnas = el('div', { className: 'encargo-columnas' });
    if (r.archivos.length) {
      const tituloArchivos = r.archivosEnVivo
        ? `Archivos que va cambiando (${r.archivos.length})`
        : `Archivos que cambió (${r.archivos.length})`;
      columnas.append(el('div', { className: 'encargo-bloque' },
        el('h3', { className: 'encargo-subtitulo', text: tituloArchivos }),
        el('ul', { className: 'encargo-archivos' }, ...r.archivos.slice(0, 8).map((a) => el('li', {},
          el('span', { className: `archivo-cambio cambio-${a.cambio}`, text: a.cambio }),
          el('span', { className: 'mono', text: a.archivo }),
        ))),
        r.archivos.length > 8 ? el('p', { className: 'encargo-mas', text: `y ${r.archivos.length - 8} más` }) : false,
      ));
    }
    if (r.pruebas.length) {
      const texto = { pasa: 'pasa', falla: 'falla', 'ya-fallaba': 'ya fallaba antes' };
      columnas.append(el('div', { className: 'encargo-bloque' },
        el('h3', { className: 'encargo-subtitulo', text: 'Comprobaciones de Claude' }),
        el('ul', { className: 'encargo-pruebas' }, ...r.pruebas.map((p) => el('li', { className: `prueba-${p.estado}` },
          crearIcono(p.estado === 'pasa' ? 'check' : 'alerta'),
          el('span', { text: `${p.nombre}: ${texto[p.estado]}` }),
        ))),
      ));
    }

    raiz.append(etapas, fraseEl);
    if (vivoCifras) raiz.append(vivoCifras);
    if (columnas.childElementCount) raiz.append(columnas);
  }

  function tick(ahoraMs = Date.now()) {
    if (!vivoActual || !tiempoEl) return;
    const seg = baseSegundos + Math.max(0, Math.floor((ahoraMs - baseMs) / 1000));
    const txt = formatearDuracion(seg);
    if (tiempoEl.textContent !== txt) tiempoEl.textContent = txt;
  }

  return {
    elemento: raiz,
    actualizar,
    tick,
    limpiar: vaciar,
  };
}
