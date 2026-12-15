// Vista 5: Memoria (lecciones, decisiones y contexto, globales y por proyecto) con buscador.
// Distingue [error] y [acierto] con icono y palabra mediante renderMarkdown.
import { el, limpiar, crearIcono, renderMarkdown } from './dom.js';
import { parsearMarkdown, extraerTextoPlanoMarkdown } from './util.js';

const SECCIONES_GLOBALES = [
  { clave: 'lecciones', titulo: 'Lecciones para todos los proyectos', icono: 'alerta', tono: 'ambar' },
  { clave: 'decisiones', titulo: 'Decisiones de Link', icono: 'check', tono: 'azul' },
  { clave: 'modelos', titulo: 'Qué modelo rinde mejor', icono: 'chispa', tono: 'violeta', ancha: true },
];

const SECCIONES_PROYECTO = [
  { clave: 'contexto', titulo: 'Contexto', icono: 'info', tono: 'verde' },
  { clave: 'lecciones', titulo: 'Lecciones', icono: 'alerta', tono: 'ambar' },
  { clave: 'decisiones', titulo: 'Decisiones', icono: 'check', tono: 'azul' },
];

function filtrarMarkdownPorTexto(texto, consulta) {
  if (!consulta) return { coincide: Boolean(texto && texto.trim()), texto };
  const aguja = consulta.toLowerCase();
  const bloques = parsearMarkdown(texto);
  const plano = extraerTextoPlanoMarkdown(bloques).toLowerCase();
  return { coincide: plano.includes(aguja), texto };
}

// La primera línea «# Título» de cada nota repite el título de la tarjeta: se omite al mostrarla.
function sinTituloInicial(texto) {
  return String(texto || '').replace(/^\s*#\s+[^\n]*\n+/, '');
}

function tarjetaNota(sec, crudo, meta, consulta) {
  return el('article', { className: `panel memoria-tarjeta${sec.ancha || /\n\|\s*-{3}/.test(crudo) ? ' memoria-ancha' : ''}` },
    el('header', { className: `panel-cabecera tarjeta-cabecera tono-${sec.tono}` },
      el('span', { className: 'tarjeta-icono', 'aria-hidden': 'true' }, crearIcono(sec.icono)),
      el('h3', { className: 'panel-titulo', text: sec.titulo }),
      el('span', { className: 'panel-meta', text: meta }),
    ),
    renderMarkdown(sinTituloInicial(crudo), { resaltar: consulta }),
  );
}

// Las tarjetas anchas (con tablas) van aparte para que las demás llenen su fila.
function repartir(tarjetas) {
  const normales = tarjetas.filter((t) => !t.classList.contains('memoria-ancha'));
  const anchas = tarjetas.filter((t) => t.classList.contains('memoria-ancha'));
  return [
    normales.length ? el('div', { className: 'memoria-rejilla' }, normales) : false,
    ...anchas,
  ].filter(Boolean);
}

export function crearVistaMemoria({ alRecargar }) {
  const raiz = el('section', { className: 'vista-memoria', 'aria-label': 'Memoria de Link' });

  const inputBuscar = el('input', {
    id: 'memoria-buscar',
    type: 'search',
    className: 'control-input',
    placeholder: 'Buscar en lecciones, decisiones y contexto...',
    autocomplete: 'off',
  });
  const btnRecargar = el('button', {
    type: 'button',
    className: 'boton-secundario',
    text: 'Actualizar notas',
    onClick: () => alRecargar(),
  });
  const estadoBusqueda = el('span', { className: 'panel-meta' });

  const barra = el('div', { className: 'panel filtros-fila' },
    el('label', { className: 'filtro-campo filtro-buscar', for: 'memoria-buscar' },
      el('span', { className: 'filtro-etiqueta', text: 'Buscar' }),
      inputBuscar,
    ),
    estadoBusqueda,
    btnRecargar,
  );

  const cuerpo = el('div', { className: 'memoria-cuerpo' });
  raiz.append(barra, cuerpo);

  let ultimasNotas = null;
  let ultimosProyectos = [];
  let ultimoError = null;
  let firmaRender = '';

  function renderizar(forzar = false) {
    const consulta = inputBuscar.value.trim();
    const firma = JSON.stringify({ consulta, ultimasNotas, ultimoError, proyectos: ultimosProyectos.map((p) => [p.id, p.nombre]) });
    if (!forzar && firma === firmaRender) return;
    firmaRender = firma;

    limpiar(cuerpo);

    if (ultimoError && !ultimasNotas) {
      cuerpo.append(
        el('div', { className: 'panel alerta-error' },
          crearIcono('alerta'),
          el('span', { text: ultimoError }),
        ),
      );
      estadoBusqueda.textContent = '';
      return;
    }

    if (!ultimasNotas) {
      cuerpo.append(el('p', { className: 'panel estado-vacio', text: 'Cargando notas...' }));
      estadoBusqueda.textContent = '';
      return;
    }

    const mapaProyectos = new Map(ultimosProyectos.map((p) => [p.id, p.nombre]));
    let totalSecciones = 0;
    let visibles = 0;

    // 1. Globales
    const tarjetasGlobales = [];
    for (const sec of SECCIONES_GLOBALES) {
      const crudo = ultimasNotas.globales?.[sec.clave] || '';
      if (!crudo.trim()) continue;
      totalSecciones++;
      const res = filtrarMarkdownPorTexto(crudo, consulta);
      if (!res.coincide) continue;
      visibles++;
      tarjetasGlobales.push(tarjetaNota(sec, crudo, 'Global', consulta));
    }

    if (tarjetasGlobales.length > 0) {
      cuerpo.append(
        el('section', { className: 'memoria-grupo', 'aria-label': 'Notas globales' },
          el('h2', { className: 'memoria-grupo-titulo', text: 'Para todos los proyectos' }),
          ...repartir(tarjetasGlobales),
        ),
      );
    }

    // 2. Por proyecto
    const proyectosNotas = ultimasNotas.proyectos && typeof ultimasNotas.proyectos === 'object'
      ? Object.entries(ultimasNotas.proyectos).sort(([a], [b]) => a.localeCompare(b))
      : [];

    for (const [pid, datos] of proyectosNotas) {
      const tarjetas = [];
      const nombre = mapaProyectos.get(pid) || pid;
      for (const sec of SECCIONES_PROYECTO) {
        const crudo = datos?.[sec.clave] || '';
        if (!crudo.trim()) continue;
        totalSecciones++;
        const res = filtrarMarkdownPorTexto(crudo, consulta);
        if (!res.coincide) continue;
        visibles++;
        tarjetas.push(tarjetaNota(sec, crudo, nombre, consulta));
      }

      if (tarjetas.length > 0) {
        cuerpo.append(
          el('section', { className: 'memoria-grupo', 'aria-label': `Notas de ${nombre}` },
            el('h2', { className: 'memoria-grupo-titulo', text: nombre }),
            ...repartir(tarjetas),
          ),
        );
      }
    }

    if (totalSecciones === 0) {
      cuerpo.append(el('p', { className: 'panel estado-vacio', text: 'Aún no hay lecciones, decisiones ni contexto escritos.' }));
      estadoBusqueda.textContent = '';
    } else if (visibles === 0) {
      cuerpo.append(el('p', { className: 'panel estado-vacio', text: `Sin coincidencias para «${consulta}».` }));
      estadoBusqueda.textContent = '0 secciones';
    } else {
      estadoBusqueda.textContent = consulta ? `${visibles} de ${totalSecciones} secciones` : `${totalSecciones} secciones`;
    }
  }

  inputBuscar.addEventListener('input', () => renderizar(false));

  function actualizarNotas(notas, error = null) {
    if (notas) ultimasNotas = notas;
    ultimoError = error;
    renderizar(false);
  }

  function actualizarProyectos(proyectos) {
    ultimosProyectos = Array.isArray(proyectos) ? proyectos : [];
    if (ultimasNotas) renderizar(false);
  }

  return {
    elemento: raiz,
    actualizarNotas,
    actualizarProyectos,
  };
}
