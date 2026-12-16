// Vista 5: Memoria. Separa lo aprendido (errores y aciertos, con su origen), las reglas
// generales de Link y la ficha de cada proyecto, que se despliega por temas.
import { el, limpiar, crearIcono, renderInlineNodos, renderMarkdown } from './dom.js';
import { construirMemoria, repartirCorrecciones, formatearDiaLargo, normalizarTexto, parsearInlineMarkdown } from './util.js';

const FILTROS = [
  { id: 'todo', etiqueta: 'Todo' },
  { id: 'errores', etiqueta: 'Errores de Gemini' },
  { id: 'propios', etiqueta: 'Errores de Claude' },
  { id: 'aciertos', etiqueta: 'Aciertos' },
  { id: 'decisiones', etiqueta: 'Decisiones' },
  { id: 'proyectos', etiqueta: 'Proyectos' },
];
const MAX_VISIBLES = 6;
const NOMBRE_TIPO = { mecanico: 'ajustes pequeños', pruebas: 'pruebas', interfaz: 'interfaz', codigo: 'código', error: 'corrección de fallos', funcionalidad: 'funcionalidades completas' };

const MOMENTO = { planear: 'Al planear', revisar: 'Al revisar', integrar: 'Al integrar' };

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// Resalta la búsqueda sobre nodos de texto ya dibujados.
function resaltar(raiz, aguja) {
  if (!aguja) return raiz;
  const recorrido = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  const textos = [];
  while (recorrido.nextNode()) textos.push(recorrido.currentNode);
  for (const nodo of textos) {
    const original = nodo.data;
    const plano = normalizarTexto(original);
    let desde = 0;
    let i = plano.indexOf(aguja);
    if (i === -1) continue;
    const partes = [];
    while (i !== -1) {
      partes.push(original.slice(desde, i), el('mark', { className: 'memoria-marca', text: original.slice(i, i + aguja.length) }));
      desde = i + aguja.length;
      i = plano.indexOf(aguja, desde);
    }
    partes.push(original.slice(desde));
    nodo.replaceWith(...partes);
  }
  return raiz;
}

export function crearVistaMemoria({ alRecargar, abrirEncargo }) {
  // Lo que el usuario eligió sobrevive a cada actualización de datos.
  let filtro = 'todo';
  let origen = 'todos';
  const abiertos = new Set();
  const temaElegido = new Map();
  const listasCompletas = new Set();

  let ultimasNotas = null;
  let ultimosProyectos = [];
  let ultimosEncargos = [];
  let ultimoError = null;
  let firmaRender = '';

  const raiz = el('section', { className: 'vista-memoria', 'aria-label': 'Memoria de Link' });
  const inputBuscar = el('input', {
    id: 'memoria-buscar',
    type: 'search',
    className: 'control-input',
    placeholder: 'Buscar en toda la memoria',
    'aria-label': 'Buscar en toda la memoria',
    autocomplete: 'off',
  });
  const selectOrigen = el('select', { id: 'memoria-origen', className: 'control-select' });
  const grupoFiltros = el('div', { className: 'memoria-filtros', role: 'group', 'aria-label': 'Qué mostrar' });
  const botones = new Map(FILTROS.map((f) => {
    const cuenta = el('span', { className: 'memoria-filtro-cuenta cifras' });
    const boton = el('button', {
      type: 'button',
      className: 'memoria-filtro',
      onClick: () => { filtro = f.id; renderizar(); },
    }, el('span', { text: f.etiqueta }), cuenta);
    grupoFiltros.append(boton);
    return [f.id, { boton, cuenta }];
  }));

  const barra = el('div', { className: 'panel memoria-barra' },
    grupoFiltros,
    el('div', { className: 'memoria-controles' },
      el('label', { className: 'filtro-campo', for: 'memoria-origen' },
        el('span', { className: 'filtro-etiqueta', text: 'Encontrado en' }),
        selectOrigen,
      ),
      inputBuscar,
      el('button', { type: 'button', className: 'boton-secundario', text: 'Actualizar', onClick: () => alRecargar() }),
    ),
  );
  const cuerpo = el('div', { className: 'memoria-cuerpo' });
  raiz.append(barra, cuerpo);

  function textoInline(clase, texto, aguja) {
    const p = el('p', { className: clase });
    p.append(renderInlineNodos(parsearInlineMarkdown(texto)));
    return resaltar(p, aguja);
  }

  function pieApunte(a) {
    const fecha = a.fecha ? formatearDiaLargo(a.fecha) : '';
    if (a.autor === 'usuario') {
      return el('div', { className: 'apunte-pie' }, el('span', { text: ['Lo decidiste tú', fecha].filter(Boolean).join(' · ') }));
    }
    const existe = ultimosEncargos.some((e) => e.id === a.encargo);
    const nodoEncargo = existe
      ? el('button', {
        type: 'button',
        className: 'apunte-encargo',
        title: `Abrir ${a.encargo}`,
        text: a.encargoTitulo || a.encargo,
        onClick: () => abrirEncargo(a.encargo),
      })
      : el('span', { className: 'mono', text: a.encargo || '' });
    return el('div', { className: 'apunte-pie' },
      a.momento ? el('strong', { className: 'apunte-momento', text: MOMENTO[a.momento] || 'De Claude' }) : false,
      a.origenNombre
        ? el('span', { className: 'apunte-origen' }, el('span', { text: 'Encontrado en' }), el('strong', { text: a.origenNombre }))
        : el('span', { text: 'Sin origen anotado' }),
      a.encargo ? nodoEncargo : false,
      fecha ? el('span', { text: fecha }) : false,
      a.tipos.length ? el('span', { text: `Se usa en jobs de ${a.tipos.map((t) => NOMBRE_TIPO[t] || t).join(' y ')}` }) : false,
      el('span', { text: a.ambito ? `Aplica solo a ${a.ambitoNombre}` : 'Aplica a todos los proyectos' }),
    );
  }

  function listaApuntes(clave, apuntes, aguja) {
    const contenedor = el('div', { className: 'apuntes-host' });
    const dibujar = () => {
      const completa = aguja || listasCompletas.has(clave) || apuntes.length <= MAX_VISIBLES;
      limpiar(contenedor);
      contenedor.append(el('ul', { className: 'apuntes' }, ...(completa ? apuntes : apuntes.slice(0, MAX_VISIBLES)).map((a) => el('li', { className: 'apunte' },
        textoInline('apunte-titulo', a.titulo, aguja),
        a.detalle ? textoInline('apunte-detalle', a.detalle, aguja) : false,
        pieApunte(a),
      ))));
      if (!completa) {
        contenedor.append(el('button', {
          type: 'button',
          className: 'boton-secundario apuntes-mas',
          text: `Ver los ${apuntes.length}`,
          onClick: () => { listasCompletas.add(clave); dibujar(); },
        }));
      }
    };
    dibujar();
    return contenedor;
  }

  function bloque({ clave, titulo, ayuda, icono, tono, apuntes, vacio }, aguja) {
    return el('section', { className: 'panel memoria-bloque', 'aria-label': titulo },
      el('header', { className: `memoria-cabecera tono-${tono}` },
        el('span', { className: 'tarjeta-icono', 'aria-hidden': 'true' }, crearIcono(icono)),
        el('div', { className: 'memoria-titulos' },
          el('h2', { text: titulo }),
          el('p', { text: ayuda }),
        ),
        el('span', { className: 'grupo-cuenta cifras', text: String(apuntes.length) }),
      ),
      apuntes.length ? listaApuntes(clave, apuntes, aguja) : el('p', { className: 'memoria-vacio', text: vacio }),
    );
  }

  // Errores de Claude al planear, revisar o integrar, y de quién fue cada corrección.
  function panelPropio(propios, encargos, aguja) {
    const c = repartirCorrecciones(encargos);
    const filas = [
      { nombre: 'Falló Gemini', valor: c.gemini, clase: 'gemini' },
      { nombre: 'Falló Claude', valor: c.claude, clase: 'claude' },
      { nombre: 'Pediste un cambio', valor: c.usuario, clase: 'usuario' },
    ];
    const reparto = el('div', { className: 'propio-reparto' },
      el('h3', { text: c.total ? `De quién ${c.total === 1 ? 'fue la corrección' : `fueron las ${c.total} correcciones`}` : 'Todavía no ha habido correcciones' }),
      c.total ? el('ul', {}, ...filas.map((f) => {
        const relleno = el('span', { className: `propio-relleno propio-${f.clase}` });
        relleno.style.width = `${(f.valor / c.total) * 100}%`;
        return el('li', {},
          el('span', { text: f.nombre }),
          el('strong', { className: 'cifras', text: String(f.valor) }),
          el('span', { className: 'propio-barra', 'aria-hidden': 'true' }, relleno));
      })) : false,
      el('p', { text: 'Los fallos de Claude no le cuentan a Gemini al elegir modelo.' }),
    );
    return el('section', { className: 'panel memoria-bloque memoria-propio', 'aria-label': 'Errores de Claude' },
      el('header', { className: 'memoria-cabecera tono-ambar' },
        el('span', { className: 'tarjeta-icono', 'aria-hidden': 'true' }, crearIcono('alerta')),
        el('div', { className: 'memoria-titulos' },
          el('h2', { text: 'Errores de Claude' }),
          el('p', { text: 'Al planear, revisar o integrar. Los repasa antes de cada job y antes de aprobarlo.' }),
        ),
        el('span', { className: 'grupo-cuenta cifras', text: String(propios.length) }),
      ),
      el('div', { className: 'propio-contenido' },
        reparto,
        propios.length ? listaApuntes('propios', propios, aguja) : el('p', { className: 'memoria-vacio', text: 'Todavía no hay errores de Claude anotados.' }),
      ),
    );
  }

  // Sección que se abre y se cierra; recuerda su estado salvo mientras se busca.
  function plegable(id, titulo, resumen, cuentas, contenido, aguja) {
    const d = el('details', { className: 'panel memoria-plegable' },
      el('summary', {},
        el('span', { className: 'plegable-flecha', 'aria-hidden': 'true' }, crearIcono('plegar')),
        el('span', { className: 'plegable-identidad' },
          resaltar(el('span', { className: 'plegable-nombre', text: titulo }), aguja),
          el('span', { className: 'plegable-ayuda', text: resumen }),
        ),
        cuentas.length ? el('span', { className: 'plegable-cuentas' }, ...cuentas) : false,
      ),
      contenido,
    );
    d.open = Boolean(aguja) || abiertos.has(id);
    d.addEventListener('toggle', () => {
      if (inputBuscar.value.trim() || !d.isConnected) return;
      if (d.open) abiertos.add(id);
      else abiertos.delete(id);
    });
    return d;
  }

  function temasDe(p) {
    const deTexto = (t) => ({ titulo: t.titulo, busca: t.texto, dibujar: (aguja) => resaltar(renderMarkdown(t.texto), aguja) });
    const deLista = (titulo, clave, lista) => ({
      titulo,
      cuenta: lista.length,
      busca: lista.map((a) => a.texto).join(' '),
      dibujar: (aguja) => listaApuntes(`${p.id}-${clave}`, lista, aguja),
    });
    const esFicha = (t) => t.titulo === 'Ficha del registro';
    return [
      ...p.temas.filter((t) => !esFicha(t)).map(deTexto),
      p.decisiones.length ? deLista('Tus decisiones', 'decisiones', p.decisiones) : false,
      p.lecciones.length ? deLista('Lecciones del proyecto', 'lecciones', p.lecciones) : false,
      p.extra ? deTexto({ titulo: 'Otras notas', texto: p.extra }) : false,
      ...p.temas.filter(esFicha).map(deTexto),
    ].filter(Boolean);
  }

  function tarjetaProyecto(p, aguja) {
    const nombreCoincide = !aguja || normalizarTexto(p.nombre).includes(aguja);
    const temas = temasDe(p).filter((t) => nombreCoincide || normalizarTexto(`${t.titulo} ${t.busca}`).includes(aguja));
    if (!temas.length && !nombreCoincide) return null;

    const panelTema = el('div', { className: 'proyecto-tema' });
    const enlaces = temas.map((t) => el('button', {
      type: 'button',
      className: 'proyecto-indice-boton',
      onClick: () => { temaElegido.set(p.id, t.titulo); mostrar(t); },
    }, el('span', { text: t.titulo }), t.cuenta ? el('span', { className: 'grupo-cuenta cifras', text: String(t.cuenta) }) : false));

    function mostrar(tema) {
      enlaces.forEach((b, i) => {
        if (temas[i] === tema) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
      });
      limpiar(panelTema);
      panelTema.append(el('h3', { text: tema.titulo }), tema.dibujar(aguja));
    }
    if (temas.length) mostrar(temas.find((t) => t.titulo === temaElegido.get(p.id)) || temas[0]);
    else panelTema.append(el('p', { className: 'memoria-vacio', text: 'Este proyecto todavía no tiene notas.' }));

    const errores = p.lecciones.filter((a) => a.tipo === 'error').length;
    const cuentas = [
      aguja ? el('span', { className: 'cuenta-busqueda', text: plural(temas.length, 'tema coincide', 'temas coinciden') }) : false,
      errores ? el('span', { className: 'cuenta-error', text: plural(errores, 'error', 'errores') }) : false,
      p.decisiones.length ? el('span', { text: plural(p.decisiones.length, 'decisión', 'decisiones') }) : false,
    ].filter(Boolean);
    return plegable(p.id, p.nombre, p.resumen || 'Sin descripción todavía.', cuentas,
      el('div', { className: 'proyecto-contenido' },
        el('nav', { className: 'proyecto-indice', 'aria-label': `Temas de ${p.nombre}` }, ...enlaces),
        panelTema,
      ), aguja);
  }

  function aviso(texto, esError = false) {
    cuerpo.append(el('p', { className: `panel estado-vacio${esError ? ' alerta-error' : ''}`, text: texto }));
  }

  function pintarOrigenes(m) {
    const origenes = new Map();
    for (const a of [...m.errores, ...m.propios, ...m.aciertos, ...m.notas]) if (a.origen) origenes.set(a.origen, a.origenNombre);
    for (const p of m.proyectos) origenes.set(p.id, p.nombre);
    if (!origenes.has(origen)) origen = 'todos';
    limpiar(selectOrigen);
    selectOrigen.append(el('option', { value: 'todos', text: 'Cualquier proyecto' }));
    for (const [id, nombre] of [...origenes].sort((a, b) => a[1].localeCompare(b[1]))) {
      selectOrigen.append(el('option', { value: id, text: nombre }));
    }
    selectOrigen.value = origen;
  }

  function renderizar() {
    const aguja = normalizarTexto(inputBuscar.value.trim());
    const firma = JSON.stringify([aguja, filtro, origen, ultimasNotas, ultimoError,
      ultimosProyectos.map((p) => [p.id, p.nombre]), ultimosEncargos.map((e) => [e.id, e.titulo, e.correcciones, e.correccionesUsuario, e.correccionesClaude])]);
    if (firma === firmaRender) return;
    firmaRender = firma;
    limpiar(cuerpo);
    if (!ultimasNotas) {
      aviso(ultimoError || 'Cargando notas...', Boolean(ultimoError));
      return;
    }
    if (ultimoError) aviso(`${ultimoError} Se muestran las últimas que se leyeron.`, true);

    const m = construirMemoria(ultimasNotas, ultimosProyectos, ultimosEncargos);
    pintarOrigenes(m);

    const coincide = (a) => !aguja
      || normalizarTexto(`${a.texto} ${a.encargo || ''} ${a.encargoTitulo || ''} ${a.origenNombre || ''}`).includes(aguja);
    const pasa = (a) => (origen === 'todos' || a.origen === origen) && coincide(a);
    const errores = m.errores.filter(pasa);
    const propios = m.propios.filter(pasa);
    const aciertos = m.aciertos.filter(pasa);
    const notas = m.notas.filter(pasa);
    const reglas = m.reglas.filter(pasa);
    const deOrigen = m.proyectos.filter((p) => origen === 'todos' || p.id === origen);
    const decisiones = deOrigen.map((p) => ({ p, lista: p.decisiones.filter(coincide) })).filter((g) => g.lista.length);
    const proyectos = deOrigen.map((p) => tarjetaProyecto(p, aguja)).filter(Boolean);

    const totales = {
      errores: errores.length,
      propios: propios.length,
      aciertos: aciertos.length,
      decisiones: reglas.length + decisiones.reduce((n, g) => n + g.lista.length, 0),
      proyectos: proyectos.length,
    };
    for (const f of FILTROS) {
      const { boton, cuenta } = botones.get(f.id);
      boton.setAttribute('aria-pressed', String(filtro === f.id));
      cuenta.textContent = f.id === 'todo' ? '' : String(totales[f.id]);
    }

    const acotado = Boolean(aguja) || origen !== 'todos';
    const ver = (id) => filtro === 'todo' || filtro === id;
    const conDatos = (id, lista) => ver(id) && (lista.length > 0 || !acotado);
    const vacio = 'Todavía no hay nada anotado.';

    if (conDatos('propios', propios)) {
      cuerpo.append(panelPropio(propios, ultimosEncargos.filter((e) => origen === 'todos' || e.proyecto === origen), aguja));
    }
    const bErrores = conDatos('errores', errores) && bloque({
      clave: 'errores', titulo: 'Errores de Gemini', ayuda: 'Al programar. Claude los tiene en cuenta al escribir las instrucciones del próximo job.',
      icono: 'alerta', tono: 'rojo', apuntes: errores, vacio,
    }, aguja);
    const lateral = [
      conDatos('aciertos', aciertos) && bloque({
        clave: 'aciertos', titulo: 'Lo que funcionó', ayuda: 'Formas de trabajar que conviene repetir.',
        icono: 'check', tono: 'verde', apuntes: aciertos, vacio,
      }, aguja),
      conDatos('decisiones', reglas) && bloque({
        clave: 'reglas', titulo: 'Reglas generales de Link', ayuda: 'Cómo trabaja Link en cualquier proyecto.',
        icono: 'info', tono: 'azul', apuntes: reglas, vacio,
      }, aguja),
      filtro === 'todo' && notas.length > 0 && bloque({
        clave: 'notas', titulo: 'Otras lecciones', ayuda: 'Anotadas sin marcar si fueron error o acierto.',
        icono: 'info', tono: 'ambar', apuntes: notas, vacio,
      }, aguja),
    ].filter(Boolean);
    if (bErrores && lateral.length) {
      cuerpo.append(el('div', { className: 'memoria-columnas' }, bErrores, el('div', { className: 'memoria-lateral' }, ...lateral)));
    } else {
      cuerpo.append(...[bErrores, ...lateral].filter(Boolean));
    }

    if (filtro === 'decisiones') {
      cuerpo.append(...decisiones.map(({ p, lista }) => bloque({
        clave: `decisiones-${p.id}`, titulo: `Decisiones de ${p.nombre}`, ayuda: 'Solo valen para este proyecto.',
        icono: 'check', tono: 'azul', apuntes: lista, vacio,
      }, aguja)));
    }

    if (ver('proyectos') && proyectos.length) {
      cuerpo.append(el('section', { className: 'memoria-seccion', 'aria-label': 'Proyectos' },
        el('header', {},
          el('h2', { text: 'Proyectos' }),
          el('p', { text: 'Abre uno para ver lo que Link sabe de él, tema por tema.' }),
        ),
        ...proyectos,
      ));
    }

    if (filtro === 'todo' && origen === 'todos') {
      const sueltos = [
        { id: ':modelos', titulo: 'Qué modelo rinde mejor', ayuda: 'Qué modelo conviene usar en cada tipo de job, según los resultados medidos.', texto: m.modelos },
        { id: ':archivadas', titulo: 'Lecciones archivadas', ayuda: 'Ya no se leen en los jobs: se unieron con otra o dejaron de servir.', texto: m.archivadas },
        { id: ':extra', titulo: 'Otras notas generales', ayuda: 'Texto suelto que no está en forma de lista.', texto: m.extra },
      ].filter((s) => s.texto && normalizarTexto(`${s.titulo} ${s.texto}`).includes(aguja));
      if (sueltos.length) {
        cuerpo.append(el('section', { className: 'memoria-seccion', 'aria-label': 'Más sobre Link' },
          el('header', {}, el('h2', { text: 'Más sobre Link' })),
          ...sueltos.map((s) => plegable(s.id, s.titulo, s.ayuda, [],
            el('div', { className: 'memoria-suelto' }, resaltar(renderMarkdown(s.texto), aguja)), aguja)),
        ));
      }
    }

    if (!cuerpo.childElementCount) {
      aviso(acotado ? 'Nada coincide. Prueba otra palabra, otro proyecto o el filtro «Todo».' : vacio);
    }
  }

  inputBuscar.addEventListener('input', renderizar);
  selectOrigen.addEventListener('change', () => { origen = selectOrigen.value; renderizar(); });

  return {
    elemento: raiz,
    actualizarNotas(notas, error = null) {
      if (notas) ultimasNotas = notas;
      ultimoError = error;
      renderizar();
    },
    actualizarProyectos(proyectos, encargos = []) {
      ultimosProyectos = Array.isArray(proyectos) ? proyectos : [];
      ultimosEncargos = Array.isArray(encargos) ? encargos : [];
      if (ultimasNotas) renderizar();
    },
  };
}
