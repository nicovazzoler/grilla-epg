'use strict';

// Arma un elemento. Los textos van siempre como texto: lo que viene de una grilla nunca se interpreta como HTML.
function el(tag, attrs = {}, ...hijos) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const h of hijos.flat(Infinity)) {
    if (h === null || h === undefined || h === false) continue;
    n.append(h instanceof Node ? h : document.createTextNode(String(h)));
  }
  return n;
}

const $ = (sel) => document.querySelector(sel);
const VISTAS = ['login', 'subir', 'corrida', 'corridas', 'diccionario'];
const COLUMNAS_DEL_NOMBRE = ['NRO TEMP', 'TIT TEMP', 'AÑO', 'NRO CAP', 'TIT CAP'];
const TIPOS = ['', 'programa', 'pelicula', 'evento'];
const CAPAS = ['diccionario', 'patrón', 'parecido', 'modelo', 'sin propuesta'];
// Igual que CON_SEPARADOR de procesar.py: "PROGRAMA | lo que cambia".
const CON_SEPARADOR = /^(.+?)\s*(\||:|\s-\s)\s*(.+)$/;
let usuario = null;
let senales = [];

async function api(ruta, opciones = {}) {
  const r = await fetch(ruta, { credentials: 'same-origin', ...opciones });
  if (r.status === 401 && ruta !== '/api/login') {
    usuario = null;
    mostrar('login');
    throw new Error('sin sesión');
  }
  const cuerpo = (r.headers.get('content-type') || '').includes('json') ? await r.json() : null;
  if (!r.ok && ![409, 422].includes(r.status)) throw new Error((cuerpo && cuerpo.detail) || `error ${r.status}`);
  return { status: r.status, cuerpo };
}

// Las fechas llegan en UTC; el navegador las muestra en la hora de quien mira.
const fecha = (iso, conHora = true) => new Date(iso).toLocaleString('es-AR', {
  day: '2-digit', month: '2-digit', ...(conHora ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
});

const postJSON = (ruta, datos) =>
  api(ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });
const putJSON = (ruta, datos) =>
  api(ruta, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) });

function mostrar(vista) {
  for (const v of VISTAS) $(`#v-${v}`).hidden = v !== vista;
  $('#menu').hidden = vista === 'login';
  $('#salir').hidden = vista === 'login';
  $('#quien').hidden = vista === 'login';
  const actual = vista === 'corrida' ? '#corridas' : `#${vista}`;
  for (const a of document.querySelectorAll('#menu a')) {
    if (a.getAttribute('href') === actual) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

// replaceChildren convierte null en el texto "null" y no aplana listas: esto sí.
function poner(nodo, ...hijos) {
  nodo.replaceChildren(...hijos.flat(Infinity).filter((h) => h !== null && h !== undefined && h !== false));
}

// Un panel con el título sobre el borde izquierdo y, si hay, un dato sobre el derecho.
function panel({ titulo, meta = null, clase = '' }, ...hijos) {
  return el('section', { class: `panel ${clase}`.trim() }, el('h2', {}, titulo),
    meta !== null && meta !== '' ? el('span', { class: 'meta' }, meta) : null, ...hijos);
}

const claseCapa = (capa) => `c-${capa.replace(/\s+/g, '-')}`;

function prompt(comando) {
  return el('p', { class: 'prompt' }, `${usuario}@grilla-epg:~$ ${comando}`);
}

function error(destino, e) {
  destino.replaceChildren(el('p', { class: 'error' }, String(e.message || e)));
}

// Renglones "dato ........ valor", como la salida de un comando.
function cifras(lista) {
  return el('div', { class: 'cifras' }, lista.map(([nombre, valor]) =>
    el('div', {}, el('span', {}, nombre), el('i', { 'aria-hidden': 'true' }), el('b', {}, valor))));
}

// ---------- login ----------

$('#f-login').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const datos = Object.fromEntries(new FormData(ev.target));
  const { status, cuerpo } = await postJSON('/api/login', datos).catch((e) => ({ status: 0, cuerpo: { detail: e.message } }));
  const aviso = $('#login-error');
  if (status !== 200) {
    aviso.hidden = false;
    aviso.textContent = (cuerpo && cuerpo.detail) || 'No se pudo entrar.';
    return;
  }
  aviso.hidden = true;
  ev.target.reset();
  await arrancar();
});

$('#salir').addEventListener('click', async () => {
  await api('/api/salir', { method: 'POST' }).catch(() => null);
  usuario = null;
  location.hash = '';
  mostrar('login');
});

// ---------- subir ----------

const subida = { archivos: [], horas: {} };

function listarArchivos() {
  $('#lista-archivos').replaceChildren(...subida.archivos.map((a) => el('li', {}, a.name)));
  $('#procesar').disabled = !subida.archivos.length;
}

function agregarArchivos(lista) {
  subida.archivos = [...lista];
  subida.horas = {};
  $('#estado-subida').replaceChildren();
  listarArchivos();
}

$('#elegir').addEventListener('click', (ev) => { ev.stopPropagation(); $('#f-archivos').click(); });
$('#f-archivos').addEventListener('change', (ev) => agregarArchivos(ev.target.files));
const zona = $('#zona');
// Con el mouse, todo el recuadro abre el selector; con el teclado se llega al botón de adentro.
zona.addEventListener('click', () => $('#f-archivos').click());
zona.addEventListener('dragover', (ev) => { ev.preventDefault(); zona.classList.add('encima'); });
zona.addEventListener('dragleave', () => zona.classList.remove('encima'));
zona.addEventListener('drop', (ev) => {
  ev.preventDefault();
  zona.classList.remove('encima');
  agregarArchivos(ev.dataTransfer.files);
});
$('#procesar').addEventListener('click', procesar);

async function procesar() {
  const estado = $('#estado-subida');
  const datos = new FormData();
  for (const a of subida.archivos) datos.append('archivos', a);
  datos.append('senal', $('#f-senal').value);
  datos.append('semanal', $('#f-semanal').checked ? 'true' : 'false');
  datos.append('horas', JSON.stringify(subida.horas));
  $('#procesar').disabled = true;
  poner(estado, el('p', { class: 'tenue' }, 'Leyendo las grillas y consultando lo nuevo. Puede tardar unos segundos.'));
  try {
    const { status, cuerpo } = await api('/api/corridas', { method: 'POST', body: datos });
    if (status === 200) {
      location.hash = `#corrida/${cuerpo.id}`;
      return;
    }
    if (status === 409) return preguntarHora(cuerpo);
    if (cuerpo && cuerpo.pregunta === 'senal') {
      poner(estado, el('p', { class: 'alerta' }, cuerpo.mensaje), el('p', { class: 'tenue' }, 'Elegila en "señal" y volvé a procesar.'));
      $('#f-senal').focus();
      return;
    }
    poner(estado, el('p', { class: 'error' }, (cuerpo && cuerpo.detail) || 'No se pudo procesar y el servidor no dijo por qué.'));
  } catch (e) {
    error(estado, e);
  } finally {
    $('#procesar').disabled = !subida.archivos.length;
  }
}

function preguntarHora(f) {
  const estado = $('#estado-subida');
  const filas = f.filas.map((x) => {
    const tono = x.conflicto ? 'alerta' : 'tenue';
    const campo = f.corrige_horas && x.fila && x.conflicto
      ? el('input', { size: 5, placeholder: x.hora, inputmode: 'numeric', 'aria-label': `hora buena de ${x.ref}`, 'data-fila': x.fila })
      : null;
    return [el('span', { class: tono }, x.conflicto ? '>' : ''),
      el('span', { class: `${tono} ref` }, x.ref),
      el('span', { class: tono }, `${x.dia} ${x.hora}`),
      el('span', { class: x.conflicto ? null : 'tenue' }, x.nombre),
      el('span', { class: 'campo-hora' }, campo)];
  });
  const pie = f.corrige_horas
    ? [el('p', { class: 'tenue' }, 'Poné la hora buena en la fila que esté mal y volvé a procesar.'),
      el('div', { class: 'acciones' }, el('button', {
        class: 'btn lleno', onclick: () => {
          for (const c of estado.querySelectorAll('input[data-fila]')) {
            if (c.value.trim()) subida.horas[c.dataset.fila] = c.value.trim();
          }
          procesar();
        },
      }, 'procesar con la hora corregida'))]
    : el('p', { class: 'tenue' }, 'Corregí la grilla y volvé a subirla.');
  poner(estado, el('p', { class: 'alerta' }, 'Frenado: horarios fuera de orden. Una de las dos filas marcadas tiene la hora mal tipeada.'),
    el('div', { class: 'conflicto' }, filas), pie);
  const primero = estado.querySelector('input');
  if (primero) primero.focus();
}

// Cuántas corridas entran en el panel de subir: las mismas filas que señales, así los dos paneles quedan parejos.
const ULTIMAS = 10;

async function verSubir() {
  mostrar('subir');
  const porNombre = [...senales].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  poner($('#lista-senales'), porNombre.map((s) => el('li', {},
    el('span', { class: 'uno' }, el('a', { href: `#diccionario/${s.id}` }, s.nombre)),
    el('span', { class: 'uno-der' }, plural(s.nombres, 'nombre', 'nombres')),
    el('span', { class: 'dos' }, s.formato),
    el('span', { class: 'dos-der' }, s.ultima ? `última ${fecha(s.ultima, false)}` : 'sin corridas'))));
  $('#senales-meta').textContent = plural(senales.length, 'lector', 'lectores');
  try {
    const [lista, h] = await Promise.all([api('/api/corridas'), api('/api/historial')]).then((r) => r.map((x) => x.cuerpo));
    poner($('#cifras-general'),
      cifras([['grillas procesadas', h.grillas], ['horas ahorradas', `~${h.horas_ahorradas}`],
        ['nombres en el diccionario', h.nombres_aprobados], ['al modelo esta semana', h.al_modelo_esta_semana],
        ['corridas guardadas', lista.length], ['nombres para revisar', lista.reduce((n, c) => n + c.faltan, 0)]]));
    poner($('#ultimas'), lista.length ? listaCorridas(lista.slice(0, ULTIMAS))
      : el('p', { class: 'vacio' }, 'Todavía no hay ninguna: subí la primera grilla.'));
  } catch (e) {
    error($('#ultimas'), e);
  }
}

function listaCorridas(lista) {
  return el('ul', { class: 'renglones' }, lista.map((c) => el('li', {},
    el('span', { class: 'uno' }, el('a', { href: `#corrida/${c.id}` }, `#${c.id} ${nombreDe(c.senal)}`), c.semanal ? ' (semanal)' : ''),
    c.faltan ? el('span', { class: 'uno-der alerta' }, `faltan ${c.faltan}`) : el('span', { class: 'uno-der tenue' }, 'al día'),
    el('span', { class: 'dos' }, `${fecha(c.creada)}, ${plural(c.archivos.length, 'archivo', 'archivos')}`),
    el('span', { class: 'dos-der grafico', title: 'conocido / parecido / al modelo' }, miniBarra(c.capas, 16)))));
}

// ---------- corrida ----------

const nombreDe = (id) => (senales.find((s) => s.id === id) || {}).nombre || id;
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

function barras(capas) {
  const lista = CAPAS.filter((c) => capas[c]);
  const max = Math.max(1, ...lista.map((c) => capas[c]));
  return el('div', { class: 'barras' }, lista.map((capa) => [
    el('span', { class: claseCapa(capa) }, capa),
    el('span', { class: `tira ${claseCapa(capa)}` }, el('i', { style: `width: ${(capas[capa] / max) * 100}%` })),
    el('span', { class: 'cuenta' }, capas[capa])]));
}

async function verCorrida(id, enfocar = null) {
  const v = $('#v-corrida');
  mostrar('corrida');
  let c;
  try {
    c = (await api(`/api/corridas/${id}`)).cuerpo;
  } catch (e) {
    return error(v, e);
  }
  const faltan = c.pendientes.filter((p) => p.estado !== 'aprobado');
  const listos = c.pendientes.filter((p) => p.estado === 'aprobado');
  const conPropuesta = faltan.filter((p) => p.propuesta && p.propuesta['TIT PRINC']);
  const errores = c.epg.errores;
  const total = Object.values(c.capas).reduce((a, b) => a + b, 0);
  const avisos = [
    c.problema_modelo ? el('p', { class: 'alerta' }, c.problema_modelo) : null,
    c.epg.avisos.map((a) => el('p', { class: 'alerta' }, a)),
    errores.length ? el('div', { class: 'bloque' },
      el('p', { class: 'error' }, `${plural(errores.length, 'error', 'errores')} de formato: el sistema que recibe el EPG lo rechazaría.`),
      errores.slice(0, 30).map((e) => el('p', { class: 'error sangria' }, e)),
      errores.length > 30 ? el('p', { class: 'error sangria' }, `y ${errores.length - 30} más`) : null) : null,
  ].flat().filter(Boolean);

  poner(v,
    prompt(`cat corrida/${c.id}`),
    el('div', { class: 'grilla-2' },
      panel({ titulo: `corrida #${c.id}`, meta: fecha(c.creada) },
        el('p', { class: 'titular' }, nombreDe(c.senal)),
        el('dl', { class: 'datos' },
          el('dt', {}, 'archivos'), el('dd', {}, c.archivos.join(', ')),
          el('dt', {}, 'programas'), el('dd', {}, `${c.epg.filas.length} en ${c.epg.dias} días`),
          el('dt', {}, 'semanal'), el('dd', {}, c.semanal ? 'sí, repite la última semana hasta fin de mes' : 'no')),
        el('div', { class: 'acciones al-pie' },
          el('a', { class: 'btn lleno', href: `/api/corridas/${c.id}/excel` }, 'descargar .xlsx'),
          conPropuesta.length ? el('button', {
            class: 'btn', onclick: async () => {
              await api(`/api/corridas/${c.id}/aprobar-propuestas`, { method: 'POST' });
              verCorrida(c.id);
            },
          }, `aceptar ${conPropuesta.length === 1 ? 'la propuesta' : `las ${conPropuesta.length} propuestas`}`) : null)),
      panel({ titulo: 'cómo se resolvió', meta: plural(total, 'nombre', 'nombres') },
        barras(c.capas),
        el('p', { class: 'leyenda al-pie' }, 'Cuanto más larga la barra de diccionario, menos trabaja el modelo y menos hay para revisar.'))),
    avisos.length ? panel({ titulo: 'avisos', meta: plural(avisos.length, 'aviso', 'avisos'), clase: errores.length ? 'error-borde' : 'alerta-borde' }, avisos) : null,
    panel({ titulo: 'revisar', meta: faltan.length ? `faltan ${faltan.length}` : 'no queda nada' },
      faltan.length
        ? [el('p', { class: 'ayuda' }, 'Enter acepta, Esc lo deja para después. Lo que quede sin aprobar sale marcado en REVISAR.'),
          el('ul', { class: 'pendientes' }, faltan.map((p) => pendiente(c, p)))]
        : el('p', { class: 'tenue' }, 'Todos los nombres de esta corrida están en el diccionario.'),
      listos.length ? el('details', { class: 'listos' },
        el('summary', {}, `${plural(listos.length, 'ya está', 'ya están')} en el diccionario`),
        el('ul', { class: 'pendientes' }, listos.map((p) => pendiente(c, p)))) : null),
    tablaEPG(c.epg),
  );
  const destino = enfocar && v.querySelector(`[data-pend="${enfocar}"] .titulo-prop`);
  if (destino) destino.focus();
}

function pendiente(c, p) {
  const hecho = p.estado === 'aprobado';
  const prop = { ...p.propuesta };
  const titulo = el('input', { class: 'titulo-prop', value: prop['TIT PRINC'] || '', placeholder: p.crudo, 'aria-label': 'TIT PRINC' });
  const tipo = el('select', { 'aria-label': 'TIPO', title: 'TIPO' },
    TIPOS.map((t) => el('option', { value: t, selected: (prop.TIPO || '') === t }, t || 'tipo')));
  const extras = el('div', { class: 'extras' });
  const campos = {};
  const agregarCampo = (col, valor = '') => {
    if (campos[col]) return campos[col].focus();
    campos[col] = el('input', { size: col.startsWith('TIT') ? 22 : 4, value: valor, 'aria-label': col });
    extras.append(el('label', {}, col, campos[col]));
    return null;
  };
  for (const col of COLUMNAS_DEL_NOMBRE) if (prop[col] !== undefined && prop[col] !== null) agregarCampo(col, prop[col]);
  const sumar = el('select', {
    'aria-label': 'sumar una columna',
    onchange: (ev) => { if (ev.target.value) agregarCampo(ev.target.value); ev.target.value = ''; },
  }, el('option', { value: '' }, '+ columna'), COLUMNAS_DEL_NOMBRE.map((col) => el('option', { value: col }, col)));

  const separado = p.crudo.match(CON_SEPARADOR);
  const clave = separado ? `${separado[1].trim()} ${separado[2].trim()}` : null;
  const patron = clave ? el('input', { type: 'checkbox', checked: prop.PATRON === true }) : null;

  const siguiente = () => {
    const todos = [...document.querySelectorAll('.pendientes:not(.listos *) > .pend:not(.hecho)')];
    const i = todos.findIndex((n) => n.dataset.pend === String(p.id));
    return todos[i + 1] ? todos[i + 1].dataset.pend : null;
  };
  const aceptar = async () => {
    const reparto = { 'TIT PRINC': titulo.value.trim(), TIPO: tipo.value || undefined };
    for (const [col, campo] of Object.entries(campos)) if (campo.value.trim()) reparto[col] = campo.value.trim();
    if (!reparto['TIT PRINC']) return titulo.focus();
    const proximo = siguiente();
    try {
      await postJSON(`/api/pendientes/${p.id}/aprobar`, { reparto, patron: Boolean(patron && patron.checked) });
      verCorrida(c.id, proximo);
    } catch (e) {
      alertaEn(item, e);
    }
    return null;
  };
  const despues = async () => {
    const proximo = siguiente();
    await api(`/api/pendientes/${p.id}/saltear`, { method: 'POST' });
    verCorrida(c.id, proximo);
  };
  const ctx = p.contexto || {};
  const item = el('li', {
    class: `pend${hecho ? ' hecho' : ''}`, 'data-pend': p.id,
    onkeydown: (ev) => {
      if (hecho) return;
      if (ev.key === 'Enter' && !['BUTTON', 'SELECT'].includes(ev.target.tagName) && ev.target.type !== 'checkbox') {
        ev.preventDefault();
        aceptar();
      }
      if (ev.key === 'Escape') { ev.preventDefault(); despues(); }
    },
  },
  el('div', { class: 'info' },
    el('p', {}, el('span', { class: 'crudo' }, p.crudo),
      el('span', { class: `capa ${hecho ? 'tenue' : claseCapa(p.capa)}` },
        hecho ? 'en el diccionario' : `${p.capa}${p.estado === 'salteado' ? ', para después' : ''}`)),
    el('p', { class: 'contexto' }, `${ctx.dia || ''} ${ctx.hora || ''}`.trim(), ctx.veces > 1 ? `, ${ctx.veces} veces` : ''),
    ctx.antes ? el('p', { class: 'contexto' }, `antes   ${ctx.antes}`) : null,
    ctx.despues ? el('p', { class: 'contexto' }, `después ${ctx.despues}`) : null,
    p.nota && !hecho ? el('p', { class: p.capa === 'parecido' ? 'contexto' : 'alerta' }, p.nota) : null),
  hecho ? null : el('div', { class: 'form' },
    el('div', { class: 'campos' }, titulo, tipo, sumar),
    extras,
    el('div', { class: 'pie-pend' },
      patron ? el('label', { class: 'tilde' }, patron, `usar para todo lo que empiece con «${clave}»`) : null,
      el('span', { class: 'botones' },
        el('button', { class: 'btn lleno', onclick: aceptar }, 'aceptar'),
        el('button', { class: 'btn', onclick: despues }, 'después')))));
  return item;
}

function alertaEn(nodo, e) {
  nodo.append(el('p', { class: 'error' }, String(e.message || e)));
}

function tablaEPG(epg) {
  const iRevisar = epg.columnas.indexOf('REVISAR');
  const filtro = el('input', { placeholder: 'grep', 'aria-label': 'filtrar el epg', type: 'search' });
  const cuenta = el('span', { class: 'tenue' });
  const cuerpo = el('tbody');
  const dibujar = () => {
    const q = filtro.value.trim().toLowerCase();
    const filas = q ? epg.filas.filter((f) => f.join(' ').toLowerCase().includes(q)) : epg.filas;
    cuenta.textContent = q ? `${filas.length} de ${epg.filas.length}` : '';
    cuerpo.replaceChildren(...filas.map((f) => el('tr', { class: iRevisar >= 0 && f[iRevisar] ? 'revisar' : null },
      f.map((val, i) => el('td', { class: typeof val === 'number' && i !== 0 ? 'num' : null }, val ?? '')))));
  };
  filtro.addEventListener('input', dibujar);
  dibujar();
  return panel({ titulo: 'epg', meta: `${plural(epg.filas.length, 'programa', 'programas')}, ${epg.dias} días` },
    el('div', { class: 'filtro' }, filtro, cuenta),
    el('div', { class: 'tabla-scroll' },
      el('table', {}, el('thead', {}, el('tr', {}, epg.columnas.map((col) => el('th', {}, col)))), cuerpo)));
}

// ---------- corridas ----------

function miniBarra(capas, ancho = 24) {
  const total = Object.values(capas).reduce((a, b) => a + b, 0) || 1;
  const seg = (n, ch) => ch.repeat(Math.round((n / total) * ancho));
  const alModelo = (capas.modelo || 0) + (capas['sin propuesta'] || 0);
  return seg((capas.diccionario || 0) + (capas['patrón'] || 0), '█') + seg(capas.parecido || 0, '▓') + seg(alModelo, '░');
}

async function verCorridas() {
  const v = $('#v-corridas');
  mostrar('corridas');
  try {
    const [lista, h] = await Promise.all([api('/api/corridas'), api('/api/historial')]).then((r) => r.map((x) => x.cuerpo));
    poner(v, prompt('ls corridas/'),
      el('div', { class: 'grilla-2' },
        panel({ titulo: 'en números' },
          cifras([['grillas procesadas', h.grillas], ['horas ahorradas', `~${h.horas_ahorradas}`],
            ['nombres en el diccionario', h.nombres_aprobados], ['al modelo esta semana', h.al_modelo_esta_semana]])),
        panel({ titulo: 'cómo leer la barra' },
          cifras([['█ ya conocido', 'diccionario o patrón'], ['▓ parecido', 'lo corrigió solo'], ['░ al modelo', 'lo propuso Claude']]),
          el('p', { class: 'leyenda al-pie' }, 'Semana a semana la parte clara se achica: el modelo ve solo lo nuevo.'))),
      panel({ titulo: 'corridas', meta: 'se guardan 30 días' },
        lista.length ? el('div', { class: 'solo-cel' }, listaCorridas(lista)) : null,
        lista.length
          ? el('div', { class: 'tabla-scroll solo-pc' }, el('table', { class: 'tabla-corridas' },
            el('thead', {}, el('tr', {}, ['#', 'fecha', 'señal', 'archivos', 'resolución', 'estado'].map((t, i) =>
              el('th', { class: i === 3 ? 'archivos-col' : null }, t)))),
            el('tbody', {}, lista.map((c) => el('tr', {},
              el('td', {}, el('a', { href: `#corrida/${c.id}` }, `#${c.id}`)),
              el('td', {}, fecha(c.creada)),
              el('td', {}, el('a', { href: `#corrida/${c.id}` }, nombreDe(c.senal), c.semanal ? ' (semanal)' : '')),
              el('td', { class: 'archivos-col tenue' }, plural(c.archivos.length, 'archivo', 'archivos')),
              el('td', {}, el('span', { class: 'grafico' }, miniBarra(c.capas))),
              el('td', {}, c.faltan ? el('span', { class: 'alerta' }, `faltan ${c.faltan}`) : el('span', { class: 'tenue' }, 'al día')))))))
          : el('p', { class: 'vacio' }, 'Todavía no hay corridas. ', el('a', { href: '#subir' }, 'Subí la primera grilla.'))));
  } catch (e) {
    error(v, e);
  }
}

// ---------- diccionario ----------

function descripcionResto(resto) {
  const como = { nombre: 'como nombre propio', 'tal cual': 'tal cual viene', modelo: 'lo escribe el modelo' }[resto.estilo];
  return `patrón: lo que sigue va a ${resto.columna}, ${como}`;
}

async function verDiccionario(senal) {
  const v = $('#v-diccionario');
  mostrar('diccionario');
  senal = senal || (senales[0] || {}).id;
  const actual = senales.find((s) => s.id === senal) || {};
  const selector = el('select', { 'aria-label': 'señal', onchange: (ev) => { location.hash = `#diccionario/${ev.target.value}`; } },
    senales.map((s) => el('option', { value: s.id, selected: s.id === senal }, s.nombre)));
  const nombre = el('input', { value: actual.nombre || '', 'aria-label': 'nombre de la señal' });
  const guardarNombre = el('button', {
    class: 'btn chico', hidden: true, onclick: async () => {
      try {
        await putJSON(`/api/senales/${senal}`, { nombre: nombre.value.trim() });
        senales = (await api('/api/senales')).cuerpo;
        llenarSenales();
        verDiccionario(senal);
      } catch (e) {
        alertaEn(v, e);
      }
    },
  }, 'guardar');
  nombre.addEventListener('input', () => { guardarNombre.hidden = !nombre.value.trim() || nombre.value.trim() === actual.nombre; });
  nombre.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !guardarNombre.hidden) guardarNombre.click(); });

  const busqueda = el('input', { placeholder: 'grep', 'aria-label': 'buscar en el diccionario', type: 'search' });
  const resultado = el('div', { class: 'programas' });
  const total = el('span', { class: 'meta' });
  const listado = el('section', { class: 'panel' }, el('h2', {}, 'programas'), total, resultado);
  let espera;
  busqueda.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(cargar, 250); });

  async function cargar() {
    try {
      const d = (await api(`/api/diccionario/${senal}?q=${encodeURIComponent(busqueda.value.trim())}`)).cuerpo;
      const grupos = new Map();
      for (const e of d.entradas) {
        const t = e.reparto['TIT PRINC'] || e.crudo;
        if (!grupos.has(t)) grupos.set(t, []);
        grupos.get(t).push(e);
      }
      const orden = [...grupos.keys()].sort((a, b) => a.localeCompare(b, 'es', { ignorePunctuation: true }));
      total.textContent = `${plural(orden.length, 'programa', 'programas')}, ${plural(d.total, 'nombre', 'nombres')}`;
      if (!orden.length) {
        resultado.className = 'vacio';
        return poner(resultado, busqueda.value.trim() ? 'Nada coincide con esa búsqueda.' : 'Esta señal todavía no tiene nombres aprobados.');
      }
      resultado.className = 'programas';
      return poner(resultado, orden.map((t) => programa(t, grupos.get(t))));
    } catch (e) {
      return error(resultado, e);
    }
  }

  function programa(tituloActual, entradas) {
    const titulo = el('input', { value: tituloActual, class: 'titulo-prog', 'aria-label': `título de ${tituloActual}` });
    const guardar = el('button', {
      class: 'btn chico', hidden: true, onclick: async () => {
        try {
          await putJSON(`/api/diccionario/${senal}/programa`, { antes: tituloActual, despues: titulo.value.trim() });
          cargar();
        } catch (err) {
          alertaEn(grupo, err);
        }
      },
    }, entradas.length > 1 ? `guardar en los ${entradas.length}` : 'guardar');
    titulo.addEventListener('input', () => { guardar.hidden = !titulo.value.trim() || titulo.value.trim() === tituloActual; });
    titulo.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !guardar.hidden) guardar.click(); });
    const filas = entradas.map((e) => {
      const otras = Object.entries(e.reparto).filter(([k]) => !['TIT PRINC', 'RESTO'].includes(k)).map(([k, val]) => `${k} ${val}`);
      const borrar = el('button', {
        class: 'btn chico', onclick: async () => {
          if (!confirm(`¿Sacar "${e.crudo}" del diccionario? La próxima vez que venga se va a revisar de nuevo.`)) return;
          await api(`/api/diccionario/${senal}/${e.id}`, { method: 'DELETE' });
          cargar();
        },
      }, 'sacar');
      return [el('span', { class: 'crudo' }, e.reparto.RESTO ? `${e.crudo}…` : e.crudo),
        e.reparto.RESTO ? el('span', { class: 'alerta' }, descripcionResto(e.reparto.RESTO)) : null,
        otras.length ? el('span', { class: 'tenue' }, otras.join(', ')) : null,
        borrar];
    });
    // Un programa con un solo nombre va en un renglón; con varios, los nombres van debajo del título.
    const grupo = entradas.length === 1
      ? el('div', { class: 'programa' }, el('p', { class: 'cabeza' }, titulo, guardar, filas[0]))
      : el('div', { class: 'programa' }, el('p', { class: 'cabeza' }, titulo, guardar),
        el('ul', { class: 'crudos' }, filas.map((f) => el('li', {}, f))));
    return grupo;
  }

  poner(v, prompt(`grep diccionario/${senal}`),
    el('div', { class: 'grilla-2' },
      panel({ titulo: 'señal', meta: senal },
        el('div', { class: 'acciones' },
          el('label', { class: 'campo' }, 'señal', selector),
          el('label', { class: 'campo' }, 'nombre', nombre), guardarNombre),
        el('p', { class: 'ayuda' }, 'El nombre es el que se ve acá y el que llevan los eventos en los días repetidos de un semanal.')),
      panel({ titulo: 'buscar' },
        el('div', { class: 'acciones' }, el('label', { class: 'campo' }, 'nombre', busqueda),
          el('a', { class: 'btn', href: `/api/diccionario/${senal}/exportar` }, 'exportar .json')),
        el('p', { class: 'ayuda' }, 'Busca en cómo viene y en cómo va. Cambiar un título lo cambia en todos sus nombres.'))),
    listado);
  cargar();
}

// ---------- arranque ----------

// La mitad del texto tiene que ser igual a la otra mitad: la animación corre justo la mitad y vuelve a empezar.
const ponerZocalo = (texto) => { $('#ticker-texto').textContent = texto.repeat(Math.max(2, 2 * Math.ceil(3000 / (texto.length * 7)))); };

async function ticker() {
  try {
    const h = (await api('/api/historial')).cuerpo;
    ponerZocalo(`${h.nombres_aprobados} nombres en el diccionario  ///  ${h.al_modelo_esta_semana} al modelo esta semana  ///  `
      + `~${h.horas_ahorradas} h ahorradas  ///  ${h.grillas} grillas procesadas  ///  `);
  } catch (e) { /* el zócalo es de adorno: sin datos queda el texto fijo */ }
}

function llenarSenales() {
  const elegida = $('#f-senal').value;
  $('#f-senal').replaceChildren(el('option', { value: '' }, 'reconocer por el archivo'),
    ...senales.map((s) => el('option', { value: s.id, selected: s.id === elegida }, s.nombre)));
}

function ruta() {
  if (!usuario) return mostrar('login');
  const [vista, arg] = location.hash.slice(1).split('/');
  if (vista === 'corrida' && arg) return verCorrida(arg);
  if (vista === 'corridas' || vista === 'historial') return verCorridas();
  if (vista === 'diccionario') return verDiccionario(arg);
  return verSubir();
}

async function arrancar() {
  try {
    usuario = (await api('/api/yo')).cuerpo.usuario;
  } catch (e) {
    return;
  }
  $('#quien').textContent = usuario;
  for (const n of document.querySelectorAll('.yo')) n.textContent = usuario;
  senales = (await api('/api/senales')).cuerpo;
  llenarSenales();
  ticker();
  ruta();
}

const reloj = () => { $('#reloj').textContent = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }); };
reloj();
setInterval(reloj, 15000);
ponerZocalo('grilla-epg  ///  grillas de TV a EPG  ///  diccionario, patrón, parecido, modelo y persona  ///  ');
window.addEventListener('hashchange', () => { ruta(); if (usuario) ticker(); });
// Atajos de la barra: 0, 1 y 2, como las ventanas de tmux, fuera de los campos de texto.
window.addEventListener('keydown', (ev) => {
  if (!usuario || ev.ctrlKey || ev.metaKey || ev.altKey || ['INPUT', 'SELECT', 'TEXTAREA'].includes(ev.target.tagName)) return;
  const destino = { 0: '#subir', 1: '#corridas', 2: '#diccionario' }[ev.key];
  if (destino) location.hash = destino;
});
arrancar();
