/* =====================================================================
   MI ARMARIO · Backend (Apps Script + Google Sheet + carpeta de fotos en Drive)
   Frontend: GitHub Pages (index.html) · API: doPost con JSON
   1) Ejecuta preparar() una vez (crea las pestañas, la carpeta de fotos y pide permisos)
   2) Implementar → Aplicación web → Ejecutar como: yo · Acceso: cualquier usuario
   El administrador es la cuenta que ejecuta preparar() (propiedad ADMIN).
   Las llaves NFC van en la propiedad LLAVES (lista JSON); si está vacía,
   la primera llave que se pase queda guardada.
   Subpaneles (clientes con licencia): cada armario de cliente tiene sus
   pestañas «id · articulos», «id · prestamos»… en esta misma hoja; su
   licencia (0,50 €/mes) vive en el programa de Licencias.
   ===================================================================== */
const APP_URL_DEF = 'https://puntofibra.github.io/armario/';
const SESION_DIAS = 30;
const PRECIO = 0.5;          // euros al mes por armario
const PRUEBA_DIAS = 30;      // días gratis al darse de alta
// Sin pago el armario no se bloquea: queda en «modo limitado» (se puede entrar y mirar, pero no añadir, borrar, prestar…).
// Tras mucho tiempo sin pagar se avisa al cliente y, después, el administrador decide si borra la cuenta.
const SIN_PAGO_AVISO = 335;  // días vencida para escribir al cliente (le queda un mes)
const SIN_PAGO_BORRAR = 365; // días vencida para proponer el borrado al administrador
const AVISO_MARGEN = 15;     // días mínimos entre el aviso al cliente y la propuesta de borrado
const APLAZA_DIAS = 30;      // si el administrador decide mantenerla, no se le vuelve a preguntar hasta pasado este tiempo

const HOJAS = {
  usuarios:   ['id', 'nombre', 'email', 'telefono', 'hash', 'sal', 'rol', 'estado', 'creado'],
  categorias: ['id', 'nombre', 'icono', 'orden'],
  articulos:  ['id', 'cat', 'nombre', 'foto', 'marca', 'talla', 'color', 'notas', 'creado', 'precio', 'foto2', 'cod', 'deseo'],      // deseo = está en la lista de deseos (aún no la tiene): solo la ve su dueño
  prestamos:  ['id', 'art', 'persona', 'telefono', 'desde', 'previsto', 'devuelto', 'nota'],
  outfits:    ['id', 'nombre', 'piezas', 'creado'],
  config:     ['clave', 'valor'],
  sesiones:   ['hash', 'uid', 'expira'],
  paneles:    ['id', 'nombre', 'licencia', 'estado', 'creado', 'tipo', 'precio', 'vence', 'avisado', 'aplazado'],
  // comunes a todos los armarios: el registro de IDs (de armario y de prenda, únicos entre todos) y las amistades
  codigos:    ['cod', 'tipo', 'pan', 'ref'],
  amigos:     ['id', 'de', 'a', 'estado', 'creado', 'deNom', 'aNom', 'deCod', 'aCod']
};
// pestañas que cada subpanel tiene por separado
const PROPIAS = { usuarios: 1, categorias: 1, articulos: 1, prestamos: 1, outfits: 1, config: 1 };
const TEXTO = { usuarios: 'D:D', categorias: 'A:A', articulos: 'A:D', prestamos: 'A:G', outfits: 'A:C', paneles: 'A:C', codigos: 'A:D', amigos: 'A:I' };
const TEXTO2 = { articulos: ['cod'] };      // columnas sueltas que también van como texto
const CATS_DEF = [['chaquetas', 'Chaquetas', '🧥', 1], ['sudaderas', 'Sudaderas', '👚', 2], ['camisetas', 'Camisetas', '👕', 3], ['pantalones', 'Pantalones', '👖', 4], ['zapatos', 'Zapatos', '👟', 5], ['bolsos', 'Bolsos', '👜', 6]];
const CONFIG_DEF = { empresa: 'Manu', appUrl: APP_URL_DEF };

/* ---------------- entrada ---------------- */
function doGet(e) {
  return out_({ ok: true, data: { app: 'Mi Armario', hora: new Date() } });
}
function doPost(e) {
  let d = {};
  try { d = JSON.parse(e.postData.contents || '{}'); } catch (err) { return out_({ ok: false, error: 'Petición no válida' }); }
  const cache = CacheService.getScriptCache();
  const lectura = LECTURA[d.action] === true;
  // las escrituras llevan rid: si el cliente reintenta, se devuelve la misma respuesta sin repetir la acción
  if (!lectura && d.rid) { const prev = cache.get('rid_' + d.rid); if (prev) return ContentService.createTextOutput(prev).setMimeType(ContentService.MimeType.JSON); }
  const lock = LockService.getScriptLock();
  let res;
  try {
    if (!lectura) lock.waitLock(25000);
    const fn = ACCIONES[d.action];
    if (!fn) throw new Error('Acción desconocida');
    res = { ok: true, data: fn(d) };
  } catch (err) {
    res = { ok: false, error: String(err && err.message || err) };
  } finally { try { lock.releaseLock(); } catch (e2) {} }
  const json = JSON.stringify(res);
  if (!lectura && d.rid && json.length < 90000) cache.put('rid_' + d.rid, json, 600);
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

const LECTURA = { me: true, ver: true, fotoDato: true, escaparate: true, totpStatus: true, llaveEstado: true, llaves: true, licEstado: true, panLista: true, amigoArmario: true, adminPanel: true };
const ACCIONES = {
  login: login_, register: register_, forgot: forgot_, reset: reset_, logout: logout_,
  me: me_, ver: d => ({ v: ver_() }),
  passCambiar: passCambiar_, perfil: perfil_, configGuardar: configGuardar_,
  catGuardar: catGuardar_, catBorrar: catBorrar_, catOrden: catOrden_,
  artGuardar: artGuardar_, deseoTengo: deseoTengo_, deseosVer: deseosVer_, artBorrar: artBorrar_,
  prestar: prestar_, devolver: devolver_, prestamoBorrar: prestamoBorrar_,
  outfitGuardar: outfitGuardar_, outfitBorrar: outfitBorrar_, fotoDato: fotoDato_,
  comparteGuardar: comparteGuardar_, comparteOcultas: comparteOcultas_, sugExcluir: sugExcluir_, escaparate: escaparate_,
  totpStatus: totpStatus_, totpStart: totpStart_, totpConfirm: totpConfirm_, totpDisable: totpDisable_,
  llaveNfc: llaveNfc_, llavePar: llavePar_, llaveParLeer: llaveParLeer_, llaveEstado: llaveEstado_,
  llaves: llaves_, llaveBorrar: llaveBorrar_, llaveAnadir: llaveAnadir_,
  licEstado: licEstado_, licAlta: licAlta_, licAltaPon: licAltaPon_, conAbrir: conAbrir_, panLista: panLista_, panCrear: panCrear_, panEstado: panEstado_,
  panEntrar: panEntrar_, panLicPide: panLicPide_, panLicPon: panLicPon_, licVincula: licVincula_,
  limpieza: limpieza_, panAplaza: panAplaza_, panBorra: panBorra_,
  codigos: codigos_, amigoPedir: amigoPedir_, amigoResponder: amigoResponder_, amigoBorrar: amigoBorrar_, amigoArmario: amigoArmario_, adminPanel: adminPanel_, admRegalaPide: admRegalaPide_, admRegalaPon: admRegalaPon_
};

/* ---------------- preparar ---------------- */
function preparar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(HOJAS).forEach(n => hoja_(n));
  const t = hoja_('categorias'); if (t.getLastRow() < 2) t.getRange(2, 1, CATS_DEF.length, 4).setValues(CATS_DEF);
  const c = hoja_('config'); if (c.getLastRow() < 2) { const f = Object.keys(CONFIG_DEF).map(k => [k, CONFIG_DEF[k]]); c.getRange(2, 1, f.length, 2).setValues(f); }
  const P = PropertiesService.getScriptProperties();
  if (!P.getProperty('ADMIN')) P.setProperty('ADMIN', String(Session.getEffectiveUser().getEmail()).toLowerCase());
  if (P.getProperty('LLAVES') === null) P.setProperty('LLAVES', '[]');
  const admin = P.getProperty('ADMIN');
  if (!filas_('usuarios').some(u => u.email === admin)) {
    anade_('usuarios', { id: id_(), nombre: 'Manu', email: admin, telefono: '', hash: '', sal: '', rol: 'admin', estado: 'activo', creado: new Date() });
  }
  const h1 = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1'); if (h1 && ss.getSheets().length > 1 && h1.getLastRow() === 0) ss.deleteSheet(h1);
  fotos_();
  MailApp.getRemainingDailyQuota();
  toca_();
  return 'Listo';
}

/* ---------------- hojas ---------------- */
let _ss = null, _memo = {}, _anchas = {}, _pan = '', _lim = false;      // _pan: subpanel de esta petición ('' = panel principal)
function tab_(n) { return _pan && PROPIAS[n] ? _pan + ' · ' + n : n; }
function ss_() { return _ss || (_ss = SpreadsheetApp.getActiveSpreadsheet()); }
function hoja_(n) {
  const nom = tab_(n);
  let h = ss_().getSheetByName(nom);
  if (!h) {
    h = ss_().insertSheet(nom, ss_().getNumSheets());
    h.getRange(1, 1, 1, HOJAS[n].length).setValues([HOJAS[n]]).setFontWeight('bold');
    h.setFrozenRows(1);
    if (TEXTO[n]) h.getRange(TEXTO[n]).setNumberFormat('@');
    (TEXTO2[n] || []).forEach(c => h.getRange(1, HOJAS[n].indexOf(c) + 1, h.getMaxRows(), 1).setNumberFormat('@'));
    try { const sob = h.getMaxColumns() - HOJAS[n].length; if (sob > 0) h.deleteColumns(HOJAS[n].length + 1, sob); } catch (e) {}   // sin columnas vacías: el libro aguanta muchos más paneles
  } else if (!_anchas[nom]) {
    // pestaña creada con una versión anterior: se le añaden las columnas nuevas
    _anchas[nom] = 1;
    const falta = HOJAS[n].length - h.getMaxColumns();
    if (falta > 0) { const antes = h.getMaxColumns(); h.insertColumnsAfter(antes, falta); h.getRange(1, antes + 1, h.getMaxRows(), falta).setNumberFormat('@'); h.getRange(1, 1, 1, HOJAS[n].length).setValues([HOJAS[n]]).setFontWeight('bold'); }
  }
  return h;
}
function filas_(n) {
  const m = tab_(n);
  if (_memo[m]) return _memo[m];
  const h = hoja_(n), ult = h.getLastRow(), cols = HOJAS[n];
  if (ult < 2) return (_memo[m] = []);
  const v = h.getRange(2, 1, ult - 1, cols.length).getValues();
  return (_memo[m] = v.map((r, i) => { const o = { _f: i + 2 }; cols.forEach((c, j) => o[c] = r[j] instanceof Date ? (c === 'desde' || c === 'previsto' || c === 'devuelto' ? ymd_(r[j]) : r[j].toISOString()) : r[j]); return o; }).filter(o => o[cols[0]] !== ''));
}
function anade_(n, o) { hoja_(n).appendRow(HOJAS[n].map(c => o[c] === undefined ? '' : o[c])); delete _memo[tab_(n)]; }
function guarda_(n, o) { hoja_(n).getRange(o._f, 1, 1, HOJAS[n].length).setValues([HOJAS[n].map(c => o[c] === undefined ? '' : o[c])]); delete _memo[tab_(n)]; }
function borra_(n, o) { hoja_(n).deleteRow(o._f); delete _memo[tab_(n)]; }
function id_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 12); }
function ymd_(d) { return Utilities.formatDate(d, 'Europe/Madrid', 'yyyy-MM-dd'); }
function hoy_() { return ymd_(new Date()); }
function esFecha_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !isNaN(new Date(s + 'T12:00:00Z')); }
function suma_(s, n) { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function dsem_(s) { return (new Date(s + 'T12:00:00Z').getUTCDay() + 6) % 7; }   // 0 = lunes

function verK_() { return _pan ? 'VER_' + _pan : 'VER'; }
function ver_() { return Number(PropertiesService.getScriptProperties().getProperty(verK_()) || 1); }
function toca_() { const P = PropertiesService.getScriptProperties(), k = verK_(); P.setProperty(k, String(Number(P.getProperty(k) || 1) + 1)); }
function admin_() {
  if (_pan) { const a = filas_('usuarios').filter(u => u.rol === 'admin' && u.estado === 'activo')[0]; return a ? a.email : ''; }
  return PropertiesService.getScriptProperties().getProperty('ADMIN') || '';
}
function conf_() {
  const c = Object.assign({}, CONFIG_DEF);
  filas_('config').forEach(r => c[r.clave] = r.valor);
  return c;
}
/* ---------------- seguridad ---------------- */
function sha_(t) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t, Utilities.Charset.UTF_8).map(b => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }
function hash_(pw, sal) { let h = sal + ':' + pw; for (let i = 0; i < 400; i++) h = sha_(h + sal); return h; }
function freno_(clave, max) {
  const c = CacheService.getScriptCache(), k = 'fr_' + sha_(clave).slice(0, 24), n = Number(c.get(k) || 0);
  if (n >= max) throw new Error('Demasiados intentos. Espera 15 minutos y vuelve a probar');
  c.put(k, String(n + 1), 900);
  return () => c.remove(k);
}
function sesion_(uid) {
  const tok = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  anade_('sesiones', { hash: sha_(tok), uid: _pan ? _pan + '|' + uid : uid, expira: Date.now() + SESION_DIAS * 864e5 });
  return tok;
}
function yo_(d, soloAdmin) {
  if (!d.token) throw new Error('Sesión caducada');
  const h = sha_(d.token), c = CacheService.getScriptCache();
  let uid = c.get('s_' + h);
  if (!uid) {
    const s = filas_('sesiones').filter(x => x.hash === h)[0];
    if (!s || Number(s.expira) < Date.now()) throw new Error('Sesión caducada');
    uid = String(s.uid); c.put('s_' + h, uid, 1800);
  }
  const corte = uid.indexOf('|');
  _pan = corte > 0 ? uid.slice(0, corte) : ''; if (corte > 0) uid = uid.slice(corte + 1);
  if (_pan && !_sinLic) licExige_();
  const u = filas_('usuarios').filter(x => x.id === uid)[0];
  if (!u || u.estado !== 'activo') { c.remove('s_' + h); throw new Error('Sesión caducada'); }
  if (soloAdmin && u.rol !== 'admin') throw new Error('Solo el administrador puede hacer esto');
  return u;
}
function logout_(d) {
  if (!d.token) return {};
  const h = sha_(d.token), s = filas_('sesiones').filter(x => x.hash === h)[0];
  if (s) borra_('sesiones', s);
  CacheService.getScriptCache().remove('s_' + h);
  return {};
}
function limpiaSesiones_() {
  const viejas = filas_('sesiones').filter(s => Number(s.expira) < Date.now()).sort((a, b) => b._f - a._f);
  viejas.forEach(s => hoja_('sesiones').deleteRow(s._f)); delete _memo.sesiones;
}
function email_(s) { s = String(s || '').trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw new Error('El correo no es válido'); return s; }
function nombre_(s) { s = String(s || '').trim().replace(/\s+/g, ' ').slice(0, 80); if (s.length < 2) throw new Error('Escribe el nombre'); return s.toLowerCase().replace(/(^|[\s\-'])([a-záéíóúüñ])/g, (m, a, b) => a + b.toUpperCase()); }
function tel_(s) { return String(s || '').replace(/[^\d+]/g, '').slice(0, 15); }
function pw_(s) { s = String(s || ''); if (s.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres'); return s; }
function publico_(u) { return { id: u.id, nombre: u.nombre, email: u.email, telefono: String(u.telefono || ''), rol: u.rol, sinClave: !u.hash }; }
function limpia_(s) { return String(s).replace(/[<>&]/g, ''); }
function txt_(s, n) { return String(s == null ? '' : s).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, n || 60); }

/* ---------------- acceso ---------------- */
function login_(d) {
  const pw = String(d.password || ''), em = String(d.email || '').trim().toLowerCase();
  // administrador: correo vacío + código de 6 cifras de Google Authenticator
  if (!em && /^\d{6}$/.test(pw)) {
    const libre = freno_('totp', 6);
    const sec = PropertiesService.getScriptProperties().getProperty('TOTP');
    if (!sec || !totpOk_(sec, pw)) throw new Error('Código incorrecto');
    libre();
    const a = filas_('usuarios').filter(u => u.rol === 'admin' && u.estado === 'activo')[0];
    if (!a) throw new Error('No hay administrador');
    return { token: sesion_(a.id) };
  }
  const mail = email_(em), libre = freno_('lg_' + mail, 8);
  const u = buscaMail_(mail);
  if (!u || !u.hash || hash_(pw, u.sal) !== u.hash) throw new Error(u && !u.hash ? 'Esta cuenta aún no tiene contraseña: pulsa «¿Olvidaste tu contraseña?» para crearla' : 'Correo o contraseña incorrectos');
    if (u.estado !== 'activo') throw new Error('Esta cuenta está desactivada');
  libre();
  if (Math.random() < .05) limpiaSesiones_();
  return { token: sesion_(u.id) };
}
/* Alta pública: quien se registra crea SU armario (un subpanel con licencia). */
function register_(d) {
  if (d.web) return { email: '' };                       // trampa para robots
  freno_('reg', 8);
  if (!licKey_()) throw new Error('Las altas no están disponibles en este momento');
  const P = PropertiesService.getScriptProperties(), kd = hoy_(), reg = String(P.getProperty('ALTAS') || '').split('|'), hoy = reg[0] === kd ? Number(reg[1]) || 0 : 0;
  if (hoy >= 40) throw new Error('Hoy ya no se pueden crear más armarios. Vuelve a intentarlo mañana');
  const id = panNuevo_(d.nombre, d.email, d.telefono, 'fijo');
  P.setProperty('ALTAS', kd + '|' + (hoy + 1));
  const a = panPub_(panel_(id));
  try { correo_(admin_(), 'Nuevo armario: ' + a.nombre, 'Se ha dado de alta el armario de <b>' + limpia_(a.nombre) + '</b> (' + a.admin + '). Empieza con ' + PRUEBA_DIAS + ' días gratis y después 0,50 € al mes.', conf_()); } catch (e) {}
  return { email: a.admin };
}
function forgot_(d) {
  const mail = email_(d.email); freno_('fg_' + mail, 5);
  const u = buscaMail_(mail);
  if (u && u.estado !== 'baja') {
    const cod = ('000000' + Math.floor(Math.random() * 1e6)).slice(-6);
    CacheService.getScriptCache().put('rc_' + sha_(mail).slice(0, 24), cod, 900);
    correo_(mail, 'Tu código: ' + cod, 'Tu código para crear una contraseña nueva es:<div style="font-size:34px;font-weight:800;letter-spacing:8px;margin:18px 0">' + cod + '</div>Caduca en 15 minutos. Si no lo has pedido tú, ignora este correo.', conf_());
  }
  return {};
}
function reset_(d) {
  const mail = email_(d.email), libre = freno_('rs_' + mail, 6), c = CacheService.getScriptCache(), k = 'rc_' + sha_(mail).slice(0, 24);
  const cod = c.get(k);
  if (!cod || cod !== String(d.code || '').trim()) throw new Error('El código no es correcto o ha caducado');
  const pw = pw_(d.password), u = buscaMail_(mail);
  if (!u) throw new Error('Cuenta no encontrada');
  u.sal = id_(); u.hash = hash_(pw, u.sal); guarda_('usuarios', u);
  c.remove(k); libre();
  return {};
}
function passCambiar_(d) {
  const u = yo_(d), pw = pw_(d.nueva);
  if (u.hash && hash_(String(d.actual || ''), u.sal) !== u.hash) throw new Error('La contraseña actual no es correcta');
  u.sal = id_(); u.hash = hash_(pw, u.sal); guarda_('usuarios', u);
  return {};
}
function perfil_(d) {
  const u = yo_(d);
  u.nombre = nombre_(d.nombre); u.telefono = tel_(d.telefono); guarda_('usuarios', u); toca_();
  return publico_(u);
}

/* ---------------- correo ---------------- */
function correo_(para, asunto, html, c) {
  try {
    c = c || conf_();
    const cuerpo = '<div style="font-family:Georgia,serif;background:#0b0a09;padding:28px 14px"><div style="max-width:480px;margin:0 auto;background:#15130f;border:1px solid #3a3122;border-radius:18px;padding:28px;color:#efe9dc">'
      + '<div style="font-size:20px;letter-spacing:3px;margin-bottom:16px;color:#d9b66f">MI ARMARIO</div>'
      + '<div style="font-family:system-ui,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.6">' + html + '</div>'
      + '<a href="' + c.appUrl + '" style="display:inline-block;margin-top:22px;padding:13px 22px;border-radius:999px;background:#d9b66f;color:#17120a;font-family:system-ui,sans-serif;font-weight:700;text-decoration:none">Abrir mi armario</a></div></div>';
    MailApp.sendEmail({ to: para, subject: asunto, htmlBody: cuerpo, name: 'Mi Armario' });
  } catch (e) {}
}

/* ---------------- estado general ---------------- */
function cats_() { return filas_('categorias').map(x => ({ id: String(x.id), nombre: String(x.nombre), icono: String(x.icono || ''), orden: Number(x.orden) || 0 })).sort((a, b) => a.orden - b.orden); }
function artPub_(a) { return { id: String(a.id), cat: String(a.cat), nombre: String(a.nombre), foto: String(a.foto || ''), marca: String(a.marca || ''), talla: String(a.talla || ''), color: String(a.color || ''), notas: String(a.notas || ''), creado: a.creado, precio: Number(a.precio) || 0, foto2: String(a.foto2 || ''), cod: String(a.cod || ''), deseo: a.deseo ? 1 : 0 }; }
function prePub_(p) { return { id: String(p.id), art: String(p.art), persona: String(p.persona), telefono: String(p.telefono || ''), desde: String(p.desde || ''), previsto: String(p.previsto || ''), devuelto: String(p.devuelto || ''), nota: String(p.nota || '') }; }
function me_(d) {
  const u = yo_(d), c = conf_(), adm = u.rol === 'admin';
  if (d.ini) uso_();
  return {
    role: adm ? 'admin' : 'usuario', user: publico_(u), v: ver_(), hoy: hoy_(), sub: !!_pan, lic: _pan && adm ? licInfo_() : null,
    config: { empresa: c.empresa, appUrl: c.appUrl },
    cats: cats_(), arts: filas_('articulos').map(artPub_), prestamos: filas_('prestamos').map(prePub_),
    cod: String(c.cod || ''), amigos: amigosLista_(), ajenas: ajenas_(), deseosVer: deseosVe_(c), deseosMax: _lim ? DESEOS_GRATIS : DESEOS_MAX,
    outfits: filasSi_('outfits').map(outPub_), comparte: String(c.comparte || ''), comparteTodo: String(c.comparteTodo || ''), comparteVenta: String(c.comparteVenta || ''), ocultas: ocultas_(c), noSugerir: listaConf_(c.noSugerir), pan: _pan
  };
}
function configGuardar_(d) {
  yo_(d, true);
  const nom = txt_(d.empresa, 40); if (!nom) throw new Error('Pon un nombre');
  const f = filas_('config').filter(x => x.clave === 'empresa')[0];
  if (f) { f.valor = nom; guarda_('config', f); } else anade_('config', { clave: 'empresa', valor: nom });
  amigosNombre_(nom);
  toca_(); return {};
}

/* ---------------- categorías ---------------- */
function catGuardar_(d) {
  yo_(d); pago_('categoria');
  const nom = txt_(d.nombre, 30), ico = String(d.icono || '').slice(0, 8); if (nom.length < 2) throw new Error('Escribe el nombre de la categoría');
  const fs = filas_('categorias');
  if (fs.some(x => String(x.id) !== String(d.id || '') && String(x.nombre).toLowerCase() === nom.toLowerCase())) throw new Error('Ya tienes una categoría con ese nombre');
  if (d.id) { const f = fs.filter(x => String(x.id) === String(d.id))[0]; if (!f) throw new Error('Categoría no encontrada'); f.nombre = nom; f.icono = ico; guarda_('categorias', f); }
  else { if (fs.length >= 60) throw new Error('Has llegado al máximo de categorías'); anade_('categorias', { id: id_(), nombre: nom, icono: ico || '✨', orden: fs.reduce((m, x) => Math.max(m, Number(x.orden) || 0), 0) + 1 }); }
  toca_(); return { cats: cats_() };
}
function catBorrar_(d) {
  yo_(d); pago_('categoria');
  const f = filas_('categorias').filter(x => String(x.id) === String(d.id))[0]; if (!f) throw new Error('Categoría no encontrada');
  if (filas_('articulos').some(a => String(a.cat) === String(d.id))) throw new Error('Esta categoría tiene prendas. Muévelas o bórralas antes');
  borra_('categorias', f); toca_(); return { cats: cats_() };
}
function catOrden_(d) {
  yo_(d); pago_('categoria');
  const ids = Array.isArray(d.ids) ? d.ids.map(String) : [];
  filas_('categorias').forEach(f => { const i = ids.indexOf(String(f.id)); if (i >= 0 && Number(f.orden) !== i + 1) { f.orden = i + 1; guarda_('categorias', f); } });
  toca_(); return { cats: cats_() };
}

/* ---------------- fotos (carpeta «fotos» junto a la hoja, visible con enlace) ---------------- */
function fotos_() {
  const P = PropertiesService.getScriptProperties(), id = P.getProperty('FOTOS');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const padres = DriveApp.getFileById(SpreadsheetApp.getActiveSpreadsheet().getId()).getParents();
  const base = padres.hasNext() ? padres.next() : DriveApp.getRootFolder();
  const f = base.createFolder('fotos');
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  P.setProperty('FOTOS', f.getId());
  return f;
}
const MIMES = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };
function fotoGuarda_(o, artId) {
  const ext = MIMES[o && o.mime]; if (!ext || !o.b64) throw new Error('La foto no es válida');
  if (o.b64.length > 2800000) throw new Error('La foto pesa demasiado');
  const f = fotos_().createFile(Utilities.newBlob(Utilities.base64Decode(o.b64), o.mime, (_pan || 'yo') + '_' + artId + '_' + Date.now().toString(36) + '.' + ext));
  return f.getId();
}
function fotoBorra_(id) { if (id) { try { DriveApp.getFileById(String(id)).setTrashed(true); } catch (e) {} } }

/* ---------------- prendas ---------------- */
const DESEOS_MAX = 10, DESEOS_GRATIS = 2;      // tope de la lista de deseos: con el armario al día y en modo gratis (sin pagar)
function artGuardar_(d) {
  yo_(d);
  // la lista de deseos también se puede usar sin pagar (con su tope); el resto del armario, no
  const era = d.id ? filas_('articulos').filter(x => String(x.id) === String(d.id))[0] : null, esDeseo = era ? !!era.deseo : !!d.deseo;
  if (!esDeseo) pago_('prenda');
  d.deseo = esDeseo;      // una prenda no entra ni sale de la lista de deseos al editarla: para eso está «¡Ya la tengo!»
  if (esDeseo && !era) { const n = filas_('articulos').filter(x => x.deseo).length, tope = _lim ? DESEOS_GRATIS : DESEOS_MAX;
    if (n >= tope) throw new Error(_lim ? 'En el modo gratis caben ' + DESEOS_GRATIS + ' prendas en tu lista de deseos. Con tu armario activo caben ' + DESEOS_MAX + '.' : 'Tu lista de deseos está llena (' + DESEOS_MAX + '). Pasa alguna a tu armario o bórrala para añadir otra.'); }
  const nom = txt_(d.nombre, 60), cat = String(d.cat || '');
  if (!filas_('categorias').some(x => String(x.id) === cat)) throw new Error('Elige una categoría');
  const fs = filas_('articulos'), datos = { cat: cat, nombre: nom, marca: txt_(d.marca, 40), talla: txt_(d.talla, 20), color: txt_(d.color, 30), notas: txt_(d.notas, 300), precio: d.deseo ? 0 : precio_(d.precio), deseo: d.deseo ? 1 : '' };
  let a;
  if (d.id) {
    a = fs.filter(x => String(x.id) === String(d.id))[0]; if (!a) throw new Error('Prenda no encontrada');
    Object.assign(a, datos);
    if (d.foto) { const vieja = a.foto; a.foto = fotoGuarda_(d.foto, a.id); fotoBorra_(vieja); }
    // segunda foto (la prenda por detrás): se cambia, se quita o se deja como está
    if (d.foto2) { const vieja2 = a.foto2; a.foto2 = fotoGuarda_(d.foto2, a.id + 'b'); fotoBorra_(vieja2); }
    else if (d.quita2 && a.foto2) { fotoBorra_(a.foto2); a.foto2 = ''; }
    guarda_('articulos', a);
  } else {
    if (fs.length >= 3000) throw new Error('Has llegado al máximo de prendas');
    if (!d.foto) throw new Error('Añade la foto de la prenda');
    a = Object.assign({ id: id_(), creado: new Date(), cod: codRegistra_('a', '') }, datos);
    a.foto = fotoGuarda_(d.foto, a.id);
    a.foto2 = d.foto2 ? fotoGuarda_(d.foto2, a.id + 'b') : '';
    anade_('articulos', a); codRef_(a.cod, a.id);
  }
  toca_(); return { item: artPub_(a) };
}
/* «ya la tengo»: una prenda de la lista de deseos pasa al armario (a la sección que se elija) y desde entonces se ve como las demás */
/* enseñar o no la lista de deseos (marcada como «aún no lo tiene») en el enlace compartido y a los amigos */
// De serie se enseña (así quien mira el armario sabe qué regalar); el dueño puede dejarla solo para él en Ajustes
function deseosVe_(c) { return String(c.deseosVer) !== '0'; }
function deseosVer_(d) { yo_(d); confPon_('deseosVer', d.on ? '1' : '0'); toca_(); return { deseosVer: !!d.on }; }
function deseoTengo_(d) {
  yo_(d); pago_('prenda');
  const a = filas_('articulos').filter(x => String(x.id) === String(d.id))[0]; if (!a) throw new Error('Prenda no encontrada');
  const cat = String(d.cat || a.cat); if (!filas_('categorias').some(x => String(x.id) === cat)) throw new Error('Elige una categoría');
  a.deseo = ''; a.cat = cat; guarda_('articulos', a); toca_();
  return { item: artPub_(a) };
}
function artBorrar_(d) {
  yo_(d);
  const a = filas_('articulos').filter(x => String(x.id) === String(d.id))[0]; if (!a) throw new Error('Prenda no encontrada');
  if (!a.deseo) pago_('prenda');      // lo de la lista de deseos sí se puede borrar en modo gratis, para hacer sitio
  filas_('prestamos').filter(p => String(p.art) === String(a.id)).sort((x, y) => y._f - x._f).forEach(p => hoja_('prestamos').deleteRow(p._f)); delete _memo[tab_('prestamos')];
  // la prenda sale también de los outfits donde estaba; el outfit que se queda vacío se borra
  filasSi_('outfits').slice().sort((x, y) => y._f - x._f).forEach(o => {
    const antes = outPub_(o).piezas, pz = antes.filter(p => String(p.a) !== String(a.id));
    if (pz.length === antes.length) return;
    if (pz.length) { o.piezas = JSON.stringify(pz); guarda_('outfits', o); } else borra_('outfits', o);
  });
  fotoBorra_(a.foto); fotoBorra_(a.foto2); codSuelta_(a.cod); borra_('articulos', a); toca_(); return {};
}
// la foto de una prenda en base64: el probador la pide solo si el navegador no deja leer los píxeles desde Drive
function fotoDato_(d) {
  let vis = null;
  if (d.k) vis = escPan_(d); else yo_(d);      // con el enlace de solo ver también se pueden medir las fotos para el probador
  if (d.am && !vis) { const r = amigoDe_(d.am); _pan = r.pan; }      // prenda de un amigo: solo si la amistad sigue en pie y no está en una sección que él oculta
  const a = filas_('articulos').filter(x => String(x.id) === String(d.id))[0]; if (!a || !a.foto) throw new Error('Prenda no encontrada');
  if ((d.am || vis) && a.deseo && !deseosVe_(conf_())) throw new Error('Prenda no encontrada');      // la lista de deseos es solo de su dueño, salvo que él decida enseñarla
  if ((d.am || (vis && !vis.todo)) && ocultas_(conf_()).indexOf(String(a.cat)) >= 0) throw new Error('Prenda no encontrada');
  const b = DriveApp.getFileById(String(Number(d.n) === 2 && a.foto2 ? a.foto2 : a.foto)).getBlob();
  return { mime: b.getContentType(), b64: Utilities.base64Encode(b.getBytes()) };
}

/* ---------------- outfits (prendas combinadas en el probador) ---------------- */
const HUECOS = { cabeza: 1, abrigo: 1, arriba: 1, abajo: 1, pies: 1, extra: 1 };
function filasSi_(n) { return ss_().getSheetByName(tab_(n)) ? filas_(n) : []; }   // sin crear la pestaña (las lecturas van sin bloqueo)
function outPub_(o) { let p = []; try { p = JSON.parse(o.piezas || '[]'); } catch (e) {} return { id: String(o.id), nombre: String(o.nombre), piezas: Array.isArray(p) ? p : [], creado: o.creado }; }
function outfitGuardar_(d) {
  yo_(d);
  const ids = {}; filas_('articulos').forEach(a => { ids[String(a.id)] = 1; });
  // prendas de amigos (o = ID del amigo): valen si la amistad está aceptada y la prenda sigue a la vista en su armario
  const aj = {}, cods = {}; (Array.isArray(d.piezas) ? d.piezas : []).forEach(p => { if (p && p.o) cods[String(p.o)] = 1; });
  ajenasDe_(Object.keys(cods)).forEach(a => { aj[a.id] = a.o; ids[a.id] = 1; });
  const num = (v, a, b, def) => { v = Number(v); return isFinite(v) ? Math.max(a, Math.min(b, Math.round(v * 100) / 100)) : def; };
  const visto = {}, pz = (Array.isArray(d.piezas) ? d.piezas : []).filter(p => p && ids[String(p.a)] && HUECOS[String(p.s)] && !visto[p.a] && (visto[p.a] = 1)).slice(0, 30)
    .map(p => ({ s: String(p.s), a: String(p.a), dx: num(p.dx, -90, 90, 0), dy: num(p.dy, -90, 90, 0), k: num(p.k, .4, 2.5, 1), z: num(p.z, 0, 99, 0), c: p.c ? 1 : 0, en: p.en && ids[String(p.en)] ? String(p.en) : '', o: aj[String(p.a)] || '' }));      // en: prenda sobre la que va puesto un collar
  if (!pz.length) throw new Error('Elige al menos una prenda');
  if (_lim && pz.length > 3) throw new Error('PAGO|outfit');
  const fs = filas_('outfits'), nom = txt_(d.nombre, 40) || 'Outfit ' + (fs.length + 1);
  let o;
  if (d.id) {
    o = fs.filter(x => String(x.id) === String(d.id))[0]; if (!o) throw new Error('Outfit no encontrado');
    o.nombre = nom; o.piezas = JSON.stringify(pz); guarda_('outfits', o);
  } else {
    if (fs.length >= 500) throw new Error('Has llegado al máximo de outfits');
    o = { id: id_(), nombre: nom, piezas: JSON.stringify(pz), creado: new Date() };
    anade_('outfits', o);
  }
  toca_(); return { item: outPub_(o) };
}
function outfitBorrar_(d) {
  yo_(d);
  const o = filas_('outfits').filter(x => String(x.id) === String(d.id))[0]; if (!o) throw new Error('Outfit no encontrado');
  borra_('outfits', o); toca_(); return {};
}

function precio_(v) { v = Math.round(Number(String(v == null ? '' : v).replace(',', '.')) * 100) / 100; return isFinite(v) && v > 0 ? Math.min(v, 99999) : ''; }

/* ---------------- compartir el armario (enlace de solo lectura) ---------------- */
// El enlace lleva una clave al azar guardada en la configuración del armario; al dejar de compartir se borra y el enlace deja de valer.
// Hay tres enlaces independientes: «comparte» (respeta las secciones ocultas), «comparteTodo» (lo enseña todo) y «comparteVenta» (solo las prendas en venta, de todas las secciones).
function comparteGuardar_(d) {
  yo_(d); if (d.on) pago_('compartir');
  const clave = d.modo === 'venta' ? 'comparteVenta' : d.todo ? 'comparteTodo' : 'comparte', f = filas_('config').filter(x => x.clave === clave)[0];
  let k = '';
  if (d.on) {
    if (f && f.valor) k = String(f.valor);
    else { k = Utilities.getUuid().replace(/-/g, '').slice(0, 20); if (f) { f.valor = k; guarda_('config', f); } else anade_('config', { clave: clave, valor: k }); }
  } else if (f) borra_('config', f);
  return { comparte: k, pan: _pan };
}
// categorías que el dueño no quiere enseñar al compartir (joyas, ropa interior…): se quitan aquí, en el servidor, y no viajan nunca al visitante
function listaConf_(v) { try { const l = JSON.parse(v || '[]'); return Array.isArray(l) ? l.map(String) : []; } catch (e) { return []; } }
function ocultas_(c) { return listaConf_(c.ocultas); }
function catsConf_(d, clave) {
  yo_(d);
  const ok = {}; filas_('categorias').forEach(x => { ok[String(x.id)] = 1; });
  const l = (Array.isArray(d.ids) ? d.ids.map(String) : []).filter((x, i, a) => ok[x] && a.indexOf(x) === i);
  const f = filas_('config').filter(x => x.clave === clave)[0], v = JSON.stringify(l);
  if (f) { f.valor = v; guarda_('config', f); } else anade_('config', { clave: clave, valor: v });
  return l;
}
function comparteOcultas_(d) { return { ocultas: catsConf_(d, 'ocultas') }; }
// secciones que el dueño no quiere que entren en las ideas de outfit automáticas (su ropa interior, los perfumes…)
function sugExcluir_(d) { return { noSugerir: catsConf_(d, 'noSugerir') }; }
// lo que ve quien recibe el enlace: sin sesión, sin notas, sin préstamos y sin poder cambiar nada
function escaparate_(d) {
  const e = escPan_(d), c = e.c, todo = e.todo, venta = e.venta;
  const adm = filas_('usuarios').filter(u => u.rol === 'admin' && u.estado === 'activo')[0];
  const oc = {}; if (!todo && !venta) ocultas_(c).forEach(x => { oc[x] = 1; });
  // enlace de venta: solo lo que tiene precio (de cualquier sección, aunque esté oculta) y nada de la lista de deseos
  const ar = filas_('articulos').filter(a => venta ? !a.deseo && Number(a.precio) > 0 : (!a.deseo || deseosVe_(c)) && !oc[String(a.cat)]), con = {}; ar.forEach(a => { con[String(a.cat)] = 1; });
  return {
    empresa: String(c.empresa), telefono: adm ? String(adm.telefono || '') : '', venta: venta ? 1 : 0, cats: cats_().filter(x => venta ? con[String(x.id)] : !oc[String(x.id)]),
    arts: ar.map(a => ({ id: String(a.id), cat: String(a.cat), nombre: String(a.nombre), foto: String(a.foto || ''), marca: String(a.marca || ''), talla: String(a.talla || ''), color: String(a.color || ''), precio: Number(a.precio) || 0, foto2: String(a.foto2 || ''), cod: String(a.cod || ''), deseo: a.deseo ? 1 : 0 }))
  };
}
/* comprueba el enlace compartido y deja la petición apuntando a ese armario */
function escPan_(d) {
  const pan = String(d.p || ''), k = String(d.k || '');
  if (!/^[a-f0-9]{20}$/.test(k) || !/^[a-z0-9]{0,24}$/.test(pan)) throw new Error('Este enlace no es válido');
  const no = 'Este armario ya no se comparte';
  _pan = '';
  if (pan) { const p = panel_(pan); if (!p || p.estado === 'suspendido') throw new Error(no); if (p.tipo !== 'vitalicia' && esFecha_(p.vence) && String(p.vence) < hoy_()) throw new Error('Este armario no está disponible en este momento'); _pan = pan; }
  if (!ss_().getSheetByName(tab_('config'))) throw new Error(no);
  const c = conf_(), todo = !!c.comparteTodo && String(c.comparteTodo) === k, venta = !todo && !!c.comparteVenta && String(c.comparteVenta) === k;
  if (!todo && !venta && (!c.comparte || String(c.comparte) !== k)) throw new Error(no);
  return { c: c, todo: todo, venta: venta };
}

/* ---------------- préstamos ---------------- */
function prestar_(d) {
  yo_(d); pago_('prestar');
  const a = filas_('articulos').filter(x => String(x.id) === String(d.art))[0]; if (!a) throw new Error('Prenda no encontrada');
  if (a.deseo) throw new Error('Esta prenda está en tu lista de deseos: todavía no la tienes');
  if (filas_('prestamos').some(p => String(p.art) === String(a.id) && !p.devuelto)) throw new Error('Esta prenda ya está prestada');
  const persona = txt_(d.persona, 50); if (persona.length < 2) throw new Error('Escribe a quién se la prestas');
  const desde = esFecha_(d.desde) ? d.desde : hoy_(), prev = esFecha_(d.previsto) ? d.previsto : '';
  if (prev && prev < desde) throw new Error('La fecha de devolución no puede ser anterior al préstamo');
  const p = { id: id_(), art: a.id, persona: persona, telefono: tel_(d.telefono), desde: desde, previsto: prev, devuelto: '', nota: txt_(d.nota, 200) };
  anade_('prestamos', p); toca_(); return { item: prePub_(p) };
}
function devolver_(d) {
  yo_(d);
  const p = filas_('prestamos').filter(x => String(x.id) === String(d.id))[0]; if (!p) throw new Error('Préstamo no encontrado');
  let f = esFecha_(d.fecha) ? d.fecha : hoy_(); if (f < String(p.desde)) f = String(p.desde);
  p.devuelto = f; guarda_('prestamos', p); toca_(); return { item: prePub_(p) };
}
function prestamoBorrar_(d) {
  yo_(d);
  const p = filas_('prestamos').filter(x => String(x.id) === String(d.id))[0]; if (!p) throw new Error('Préstamo no encontrado');
  borra_('prestamos', p); toca_(); return {};
}
/* =====================================================================
   IDs ÚNICOS Y AMIGOS
   · Cada armario (usuario) y cada prenda tienen un ID de 6 caracteres, único entre TODOS los armarios
     (pestaña común «codigos»). El del armario se guarda además en su config («cod») y el de la prenda en su fila.
   · Dos armarios se hacen amigos con el ID: uno lo pide y el otro acepta (pestaña común «amigos»).
     Siendo amigos, cada uno ve el armario del otro (sin las secciones que tenga ocultas, sin notas ni préstamos)
     y puede probarse sus prendas en el probador junto a las suyas.
   ===================================================================== */
const COD_L = 'ABCDEFGHJKLMNPQRSTUVWXYZ', COD_T = COD_L + '23456789';      // sin I, O, 0 ni 1 para que no se confundan; empieza siempre por letra
function pk_() { return _pan || '*'; }                    // clave del armario de esta petición ('*' = el principal)
function panDe_(pk) { return pk === '*' ? '' : String(pk); }
function comun_(n) { return ss_().getSheetByName(n) ? filas_(n) : []; }      // lectura sin crear la pestaña
function codNorm_(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); }
function codUno_(us) { let c; do { c = COD_L.charAt(Math.floor(Math.random() * COD_L.length)); for (let i = 0; i < 5; i++) c += COD_T.charAt(Math.floor(Math.random() * COD_T.length)); } while (us[c]); us[c] = 1; return c; }
function codUsados_() { const us = {}; filas_('codigos').forEach(r => { us[String(r.cod)] = 1; }); return us; }
function codRegistra_(tipo, ref) { const c = codUno_(codUsados_()); anade_('codigos', { cod: c, tipo: tipo, pan: pk_(), ref: ref }); return c; }
function codRef_(cod, ref) { const f = filas_('codigos').filter(r => String(r.cod) === String(cod))[0]; if (f) { f.ref = ref; guarda_('codigos', f); } }
function codSuelta_(cod) { if (!cod) return; try { const f = comun_('codigos').filter(r => String(r.cod) === String(cod))[0]; if (f) borra_('codigos', f); } catch (e) {} }
function confPon_(clave, valor) { const f = filas_('config').filter(x => x.clave === clave)[0]; if (f) { f.valor = valor; guarda_('config', f); } else anade_('config', { clave: clave, valor: valor }); }
/* pone ID al armario y a todas las prendas que aún no lo tengan (las de antes de esta mejora); se llama sola una vez */
function codigos_(d) {
  yo_(d);
  const pk = pk_(), us = codUsados_(), nuevas = [];
  let mio = String(conf_().cod || '');
  if (!mio) { mio = codUno_(us); nuevas.push([mio, 'u', pk, '']); confPon_('cod', mio); }
  const sin = filas_('articulos').filter(a => !a.cod);
  if (sin.length) {
    const h = hoja_('articulos'), col = HOJAS.articulos.indexOf('cod') + 1, rg = h.getRange(2, col, h.getLastRow() - 1, 1), v = rg.getValues();
    sin.forEach(a => { a.cod = codUno_(us); v[a._f - 2][0] = a.cod; nuevas.push([a.cod, 'a', pk, String(a.id)]); });
    h.getRange(1, col).setValue('cod').setFontWeight('bold'); rg.setNumberFormat('@'); rg.setValues(v); delete _memo[tab_('articulos')];
  }
  if (nuevas.length) { const hc = hoja_('codigos'); hc.getRange(hc.getLastRow() + 1, 1, nuevas.length, 4).setValues(nuevas); delete _memo.codigos; toca_(); }
  return { cod: mio, arts: filas_('articulos').map(a => [String(a.id), String(a.cod || '')]) };
}

/* ---------------- amigos ---------------- */
function tocaPk_(pk) { const p = _pan; _pan = panDe_(pk); try { toca_(); } catch (e) {} _pan = p; }
function enPan_(pan, fn) { const p = _pan, l = _lim; _pan = pan; try { return fn(); } finally { _pan = p; _lim = l; } }
function amigosLista_() {
  const pk = pk_();
  return comun_('amigos').filter(r => String(r.de) === pk || String(r.a) === pk).map(r => { const yo = String(r.de) === pk;
    return { id: String(r.id), cod: String(yo ? r.aCod : r.deCod), nombre: String(yo ? r.aNom : r.deNom), estado: r.estado === 'ok' ? 'ok' : yo ? 'enviada' : 'recibida' }; });
}
/* la amistad (aceptada) con ese identificador, vista desde el armario de esta petición */
function amigoDe_(id) {
  const pk = pk_(), r = comun_('amigos').filter(x => String(x.id) === String(id) && x.estado === 'ok' && (String(x.de) === pk || String(x.a) === pk))[0];
  if (!r) throw new Error('Ya no sois amigos');
  const otro = String(r.de) === pk ? String(r.a) : String(r.de), pan = panDe_(otro);
  if (pan) { const p = panel_(pan); if (!p || p.estado === 'suspendido') throw new Error('Este armario no está disponible en este momento'); }
  return { fila: r, pk: otro, pan: pan, cod: String(String(r.de) === pk ? r.aCod : r.deCod), nombre: String(String(r.de) === pk ? r.aNom : r.deNom) };
}
/* el armario de un amigo tal y como puede verlo otro: sin secciones ocultas, sin notas, sin precios de compra ni a quién presta */
function armarioAmigo_(pan) {
  return enPan_(pan, () => {
    if (!ss_().getSheetByName(tab_('articulos'))) return { cats: [], arts: [], telefono: '' };
    const c = conf_(), oc = {}; ocultas_(c).forEach(x => { oc[x] = 1; });
    const fuera = {}; filasSi_('prestamos').forEach(p => { if (!p.devuelto) fuera[String(p.art)] = 1; });
    const adm = filas_('usuarios').filter(u => u.rol === 'admin' && u.estado === 'activo')[0];
    return { telefono: adm ? String(adm.telefono || '') : '', cats: cats_().filter(x => !oc[String(x.id)]),
      arts: filas_('articulos').filter(a => a.foto && (!a.deseo || deseosVe_(c)) && !oc[String(a.cat)]).map(a => ({ deseo: a.deseo ? 1 : 0, id: String(a.id), cat: String(a.cat), nombre: String(a.nombre), foto: String(a.foto || ''), foto2: String(a.foto2 || ''), marca: String(a.marca || ''), talla: String(a.talla || ''), color: String(a.color || ''), precio: Number(a.precio) || 0, cod: String(a.cod || ''), lent: fuera[String(a.id)] ? 1 : 0 })) };
  });
}
function amigoArmario_(d) {
  yo_(d);
  const r = amigoDe_(d.id), w = armarioAmigo_(r.pan);
  return { id: String(r.fila.id), cod: r.cod, nombre: r.nombre, telefono: w.telefono, cats: w.cats, arts: w.arts };
}
/* prendas de amigos (por el ID de cada amigo) que este armario puede usar ahora mismo; cada una lleva su sección y de quién es */
function ajenasDe_(cods) {
  if (!cods.length) return [];
  const pk = pk_(), out = [];
  comun_('amigos').filter(r => r.estado === 'ok' && (String(r.de) === pk || String(r.a) === pk)).forEach(r => {
    const yo = String(r.de) === pk, cod = String(yo ? r.aCod : r.deCod); if (cods.indexOf(cod) < 0) return;
    const pan = panDe_(String(yo ? r.a : r.de)); if (pan) { const p = panel_(pan); if (!p || p.estado === 'suspendido') return; }
    const w = armarioAmigo_(pan), cs = {}; w.cats.forEach(c => { cs[c.id] = c; });
    w.arts.filter(a => !a.deseo).forEach(a => { const c = cs[a.cat] || {}; out.push(Object.assign(a, { o: cod, am: String(r.id), de: String(yo ? r.aNom : r.deNom), cn: String(c.nombre || ''), ci: String(c.icono || '') })); });
  });
  return out;
}
/* de esas, solo las que están puestas en algún outfit guardado: viajan con el arranque para poder pintar los outfits */
function ajenas_() {
  const usa = {}, cods = {};
  filasSi_('outfits').forEach(o => outPub_(o).piezas.forEach(p => { if (p && p.o) { usa[String(p.a)] = 1; cods[String(p.o)] = 1; } }));
  return ajenasDe_(Object.keys(cods)).filter(a => usa[a.id]);
}
function amigoPedir_(d) {
  yo_(d);
  const pk = pk_(), cod = codNorm_(d.cod); if (cod.length !== 6) throw new Error('El ID tiene 6 letras y números');
  freno_('am_' + pk, 30);
  const c = conf_(), mio = String(c.cod || ''); if (!mio) throw new Error('Tu armario aún no tiene ID. Vuelve a abrir la app');
  if (cod === mio) throw new Error('Ese es tu propio ID 🙂');
  const reg = comun_('codigos').filter(r => String(r.cod) === cod && r.tipo === 'u')[0];
  if (!reg) throw new Error('No hay ningún armario con ese ID');
  const otro = String(reg.pan), pan = panDe_(otro);
  if (pan) { const p = panel_(pan); if (!p || p.estado === 'suspendido') throw new Error('No hay ningún armario con ese ID'); }
  const fs = filas_('amigos'), ya = fs.filter(r => (String(r.de) === pk && String(r.a) === otro) || (String(r.de) === otro && String(r.a) === pk))[0];
  let hecho = 'enviada';
  if (ya) {
    if (ya.estado === 'ok') throw new Error('Ya sois amigos');
    if (String(ya.de) === pk) throw new Error('Ya le has enviado la solicitud. Falta que la acepte');
    ya.estado = 'ok'; guarda_('amigos', ya); hecho = 'ok';      // él ya me lo había pedido: quedamos amigos
  } else {
    if (fs.filter(r => String(r.de) === pk || String(r.a) === pk).length >= 100) throw new Error('Has llegado al máximo de amigos');
    const su = enPan_(pan, () => { const k = conf_(), a = filas_('usuarios').filter(u => u.rol === 'admin' && u.estado === 'activo')[0]; return { nom: String(k.empresa || ''), mail: a ? a.email : '', conf: k }; });
    anade_('amigos', { id: id_(), de: pk, a: otro, estado: 'pendiente', creado: new Date(), deNom: String(c.empresa || ''), aNom: su.nom, deCod: mio, aCod: cod });
    if (su.mail) correo_(su.mail, limpia_(String(c.empresa)) + ' quiere ser tu amigo en Mi Armario', '<b>' + limpia_(String(c.empresa)) + '</b> te ha enviado una solicitud de amistad.<br><br>Si la aceptas, cada uno podrá ver el armario del otro y probarse su ropa en el probador junto a la suya (y así saber qué pedirle prestado 😉).<br><br>Entra en la app y abre <b>Amigos</b> para aceptarla o rechazarla.', su.conf);
  }
  toca_(); tocaPk_(otro);
  return { amigos: amigosLista_(), hecho: hecho };
}
function amigoResponder_(d) {
  yo_(d);
  const pk = pk_(), r = filas_('amigos').filter(x => String(x.id) === String(d.id) && String(x.a) === pk && x.estado !== 'ok')[0];
  if (!r) throw new Error('Esa solicitud ya no está');
  const otro = String(r.de);
  if (d.ok) { r.estado = 'ok'; guarda_('amigos', r); } else borra_('amigos', r);
  toca_(); tocaPk_(otro);
  return { amigos: amigosLista_() };
}
function amigoBorrar_(d) {
  yo_(d);
  const pk = pk_(), r = filas_('amigos').filter(x => String(x.id) === String(d.id) && (String(x.de) === pk || String(x.a) === pk))[0];
  if (r) { const otro = String(r.de) === pk ? String(r.a) : String(r.de); borra_('amigos', r); tocaPk_(otro); }
  toca_();
  return { amigos: amigosLista_() };
}
/* al cambiar el nombre del armario, sus amigos lo ven con el nombre nuevo */
function amigosNombre_(nom) {
  const pk = pk_();
  comun_('amigos').forEach(r => { if (String(r.de) === pk && r.deNom !== nom) { r.deNom = nom; guarda_('amigos', r); tocaPk_(String(r.a)); } else if (String(r.a) === pk && r.aNom !== nom) { r.aNom = nom; guarda_('amigos', r); tocaPk_(String(r.de)); } });
}
/* armario eliminado: se van sus amistades y sus IDs */
function amigosLimpia_(pan) {
  const pk = String(pan);
  comun_('amigos').filter(r => String(r.de) === pk || String(r.a) === pk).sort((x, y) => y._f - x._f).forEach(r => { tocaPk_(String(r.de) === pk ? String(r.a) : String(r.de)); hoja_('amigos').deleteRow(r._f); }); delete _memo.amigos;
  const h = ss_().getSheetByName('codigos'); if (!h) return;
  const fs = filas_('codigos'), q = fs.filter(r => String(r.pan) !== pk);
  if (q.length !== fs.length) { h.getRange(2, 1, Math.max(1, h.getLastRow() - 1), 4).clearContent(); if (q.length) h.getRange(2, 1, q.length, 4).setValues(q.map(r => [r.cod, r.tipo, r.pan, r.ref])); delete _memo.codigos; }
}

/* ---------------- menú del administrador: quién usa la app y cuánto ---------------- */
// cada vez que alguien abre la app se apunta en su armario: nº de entradas, días distintos y última conexión
function uso_() {
  try {
    const P = PropertiesService.getScriptProperties(), k = 'USO_' + pk_(), hoy = hoy_(); let o = {};
    try { o = JSON.parse(P.getProperty(k) || '{}') || {}; } catch (e) {}
    o.n = (Number(o.n) || 0) + 1; o.u = Date.now(); if (o.d !== hoy) { o.d = hoy; o.dias = (Number(o.dias) || 0) + 1; }
    P.setProperty(k, JSON.stringify(o));
  } catch (e) {}
}
function adminPanel_(d) {
  yo_(d, true); soloPrincipal_();
  const props = PropertiesService.getScriptProperties().getProperties(), am = comun_('amigos');
  const uso = pk => { try { return JSON.parse(props['USO_' + pk] || '{}') || {}; } catch (e) { return {}; } };
  const uno = (pan, p) => enPan_(pan, () => {
    const pk = pk_(), hay = n => !!ss_().getSheetByName(tab_(n));
    const us = hay('usuarios') ? filas_('usuarios') : [], a = us.filter(u => u.rol === 'admin')[0] || us[0] || {}, c = hay('config') ? conf_() : {}, u = uso(pk), arts = hay('articulos') ? filas_('articulos') : [];
    return { id: pan, yo: !pan, nombre: String(c.empresa || (p && p.nombre) || ''), persona: String(a.nombre || ''), email: String(a.email || ''), telefono: String(a.telefono || ''), cod: String(c.cod || ''), sinClave: !a.hash,
      prendas: arts.filter(x => !x.deseo).length, deseos: arts.filter(x => x.deseo).length, venta: arts.filter(x => Number(x.precio) > 0).length, cats: hay('categorias') ? filas_('categorias').length : 0, outfits: filasSi_('outfits').length, prestadas: filasSi_('prestamos').filter(x => !x.devuelto).length,
      amigos: am.filter(r => r.estado === 'ok' && (String(r.de) === pk || String(r.a) === pk)).length, comparte: !!(c.comparte || c.comparteTodo || c.comparteVenta),
      alta: p && p.creado ? ymd_(new Date(p.creado)) : '', estado: p ? String(p.estado || 'activo') : 'activo', tipo: p ? String(p.tipo || '') : 'admin', vence: p ? String(p.vence || '') : '', licencia: p ? String(p.licencia || '') : '',
      entradas: Number(u.n) || 0, dias: Number(u.dias) || 0, ultima: Number(u.u) || 0 };
  });
  const lista = [uno('', null)].concat(paneles_().map(p => uno(String(p.id), p)));
  return { hoy: hoy_(), ahora: Date.now(), lista: lista, amistades: am.map(r => ({ de: String(r.deNom), a: String(r.aNom), ok: r.estado === 'ok', creado: r.creado })) };
}

function claveTemp_() { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < 10; i++) s += a.charAt(Math.floor(Math.random() * a.length)); return s; }

/* ---------------- Google Authenticator ---------------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32dec_(s) { let bits = '', out = []; s.replace(/=+$/, '').split('').forEach(ch => { bits += ('00000' + B32.indexOf(ch).toString(2)).slice(-5); }); for (let i = 0; i + 8 <= bits.length; i += 8) { let b = parseInt(bits.substr(i, 8), 2); out.push(b > 127 ? b - 256 : b); } return out; }
function totpEn_(sec, paso) {
  const msg = []; let n = paso; for (let i = 7; i >= 0; i--) { msg[i] = n & 255; if (msg[i] > 127) msg[i] -= 256; n = Math.floor(n / 256); }
  const h = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_1, msg, b32dec_(sec)).map(b => b & 255);
  const o = h[19] & 15, bin = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return ('000000' + (bin % 1e6)).slice(-6);
}
function totpOk_(sec, cod) { const p = Math.floor(Date.now() / 30000); for (let i = -1; i <= 1; i++) if (totpEn_(sec, p + i) === String(cod)) return true; return false; }
function totpStatus_(d) { yo_(d, true); soloPrincipal_(); return { activo: !!PropertiesService.getScriptProperties().getProperty('TOTP') }; }
function totpStart_(d) {
  yo_(d, true); soloPrincipal_();
  let s = ''; for (let i = 0; i < 32; i++) s += B32.charAt(Math.floor(Math.random() * 32));
  CacheService.getScriptCache().put('totp_new', s, 900);
  const c = conf_(), et = encodeURIComponent('Mi Armario');
  return { secret: s, uri: 'otpauth://totp/' + et + ':admin?secret=' + s + '&issuer=' + et };
}
function totpConfirm_(d) {
  yo_(d, true); soloPrincipal_();
  const s = CacheService.getScriptCache().get('totp_new');
  if (!s) throw new Error('Ha caducado. Vuelve a empezar');
  if (!totpOk_(s, String(d.code || '').trim())) throw new Error('El código no coincide. Revisa la hora del móvil y prueba otra vez');
  PropertiesService.getScriptProperties().setProperty('TOTP', s); return {};
}
function totpDisable_(d) { yo_(d, true); soloPrincipal_(); PropertiesService.getScriptProperties().deleteProperty('TOTP'); return {}; }

/* ---------------- llave NFC (la guarda esta app) ---------------- */
function llaveN_(s) { s = String(s || '').replace(/[^0-9a-f]/gi, '').toUpperCase(); if (s.length < 8 || s.length > 20) throw new Error('Llave no válida'); return s; }
function llavesLee_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('LLAVES') || '[]'); } catch (e) { return []; } }
function llaveComprueba_(sn) {
  const libre = freno_('nfc', 10), k = llaveN_(sn), ls = llavesLee_();
  let nueva = false;
  if (!ls.length) { PropertiesService.getScriptProperties().setProperty('LLAVES', JSON.stringify([k])); nueva = true; }   // la primera llave queda guardada
  else if (ls.indexOf(k) < 0) throw new Error('Esta llave no está autorizada');
  libre();
  const a = filas_('usuarios').filter(u => u.rol === 'admin' && u.estado === 'activo')[0];
  if (!a) throw new Error('No hay administrador');
  return { uid: a.id, nueva: nueva };
}
function llaveNfc_(d) { const r = llaveComprueba_(d.llave); return { token: sesion_(r.uid), nueva: r.nueva }; }
function llavePar_(d) {
  freno_('par', 40);
  const cod = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 24);
  CacheService.getScriptCache().put('par_' + cod, JSON.stringify({ estado: 'espera' }), 300);
  return { codigo: cod };
}
function llaveParLeer_(d) {
  const c = CacheService.getScriptCache(), k = 'par_' + String(d.codigo || '');
  if (!/^par_[0-9a-f]{24}$/.test(k) || !c.get(k)) throw new Error('El código ha caducado. Genera otro en el otro dispositivo');
  try {
    const r = llaveComprueba_(d.llave);
    c.put(k, JSON.stringify({ estado: 'ok', uid: r.uid, nueva: r.nueva }), 120);
    return { nueva: r.nueva };
  } catch (e) { c.put(k, JSON.stringify({ estado: 'denegado', motivo: e.message }), 120); throw e; }
}
function llaveEstado_(d) {
  const c = CacheService.getScriptCache(), k = 'par_' + String(d.codigo || '');
  if (!/^par_[0-9a-f]{24}$/.test(k)) throw new Error('Código no válido');
  const v = c.get(k); if (!v) return { estado: 'caducado' };
  const o = JSON.parse(v);
  if (o.estado === 'ok') { c.remove(k); return { estado: 'ok', token: sesion_(o.uid), nueva: o.nueva }; }
  return o;
}
function llaves_(d) { yo_(d, true); soloPrincipal_(); return { llaves: llavesLee_().map(k => '••••' + k.slice(-6)) }; }
function llaveBorrar_(d) {
  yo_(d, true); soloPrincipal_();
  const ls = llavesLee_(), i = Number(d.i);
  if (!(i >= 0 && i < ls.length)) throw new Error('Llave no encontrada');
  ls.splice(i, 1); PropertiesService.getScriptProperties().setProperty('LLAVES', JSON.stringify(ls)); return {};
}
function llaveAnadir_(d) {
  yo_(d, true); soloPrincipal_();
  const k = llaveN_(d.llave), ls = llavesLee_();
  if (ls.indexOf(k) >= 0) throw new Error('Esa llave ya estaba guardada');
  ls.push(k); PropertiesService.getScriptProperties().setProperty('LLAVES', JSON.stringify(ls)); return {};
}

/* =====================================================================
   SUBPANELES · clientes con licencia
   Cada subpanel guarda sus datos en pestañas «id · …» de esta misma hoja.
   A qué subpanel pertenece cada persona lo decide su correo.
   La licencia vive en el programa de Licencias; este script no sale a
   internet: el navegador hace de mensajero y todo va firmado (HMAC) con
   la clave LIC_KEY, que se vincula una sola vez desde la consola.
   ===================================================================== */
function paneles_() { const p = _pan; _pan = ''; const r = filas_('paneles'); _pan = p; return r; }
function panel_(id) { return paneles_().filter(x => String(x.id) === String(id))[0]; }
function soloPrincipal_() { if (_pan) throw new Error('No disponible en este panel'); }
/* busca el correo en el panel principal y en todos los subpaneles; deja _pan apuntando a donde esté */
function buscaMail_(mail) {
  const sitios = [''].concat(paneles_().map(p => String(p.id)));
  for (let i = 0; i < sitios.length; i++) { _pan = sitios[i]; const u = filas_('usuarios').filter(x => x.email === mail)[0]; if (u) return u; }
  _pan = ''; return null;
}
function mailOcupado_(mail, salvoId) {
  const aqui = _pan, sitios = [''].concat(paneles_().map(p => String(p.id)));
  let hay = false;
  sitios.forEach(pn => { _pan = pn; if (filas_('usuarios').some(x => x.email === mail && !(pn === aqui && x.id === salvoId))) hay = true; });
  _pan = aqui; return hay;
}

/* ---------------- licencia del subpanel ---------------- */
function licKey_() { return PropertiesService.getScriptProperties().getProperty('LIC_KEY') || ''; }
function hmac_(k, t) { return Utilities.computeHmacSha256Signature(String(t), String(k), Utilities.Charset.UTF_8).map(b => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }
function licOrden_(p, o) {
  const body = JSON.stringify(Object.assign({ ts: Date.now(), subpanel: String(p.id), codigo: String(p.licencia || '') }, o));
  return { body: body, firma: hmac_(licKey_(), body) };
}
const LIC_MAL = { vencida: 1, bloqueada: 1, inexistente: 1 };
/* se llama en cada petición de un subpanel: sin un estado de licencia reciente y firmado, no se sirve nada */
// modo limitado (licencia vencida): estas acciones piden reactivar la suscripción
function pago_(q) { if (_lim) throw new Error('PAGO|' + q); }
function licExige_() {
  const p = panel_(_pan);
  if (!p) throw new Error('Sesión caducada');
  if (p.estado === 'suspendido') throw new Error('SUSP|');
  if (!p.licencia && p.tipo === 'fijo' && licKey_()) throw new Error('LICNEW|');   // alta pública: falta registrar su licencia
  if (!p.licencia || !licKey_()) return;
  const v = CacheService.getScriptCache().get('lic_' + p.licencia);
  if (v) { const o = JSON.parse(v); if (o.exp > Date.now()) { if (o.mal) throw new Error('LIC|' + p.licencia + '|mal'); _lim = !!o.lim || (o.tipo !== 'vitalicia' && esFecha_(o.vence) && String(o.vence) < hoy_()); return; } }
  throw new Error('LIC|' + p.licencia);
}
/* el navegador trae el estado firmado por el programa de Licencias */
function licEstado_(d) {
  const k = licKey_(), e = d.est || {};
  const base = ['estado', e.codigo, e.estado, e.vence || '', e.tipo || '', e.exp].join('|');
  if (!k || !e.firma || hmac_(k, base) !== String(e.firma)) throw new Error('Estado de licencia no válido');
  if (Number(e.exp) < Date.now()) throw new Error('Estado de licencia caducado');
  // vencida ya no bloquea: deja el armario en modo limitado. Solo bloquean una licencia bloqueada a mano o que ya no existe
  const mal = e.estado === 'bloqueada' || e.estado === 'inexistente';
  const lim = !mal && e.tipo !== 'vitalicia' && (e.estado === 'vencida' || (esFecha_(e.vence) && String(e.vence) < hoy_()));
  CacheService.getScriptCache().put('lic_' + e.codigo, JSON.stringify({ exp: mal ? Date.now() + 60000 : lim ? Date.now() + 600000 : Number(e.exp), mal: mal, lim: lim, estado: e.estado, vence: e.vence || '', tipo: e.tipo || '' }), mal ? 60 : lim ? 600 : 21600);
  // se apunta hasta cuándo está pagado, para saber cuánto lleva cada armario sin pagar aunque su dueño no entre
  try {
    const p = paneles_().filter(x => String(x.licencia) === String(e.codigo))[0], nv = e.tipo === 'vitalicia' ? 'vitalicia' : esFecha_(e.vence) ? String(e.vence) : '';
    if (p && nv && String(p.vence || '') !== nv) { if (nv === 'vitalicia' || nv > String(p.vence || '')) { p.avisado = ''; p.aplazado = ''; } p.vence = nv; guarda_('paneles', p); }
  } catch (x) {}
  return { mal: mal, lim: lim };
}
/* armario recién dado de alta: el navegador registra su licencia de prueba en Licencias y trae la respuesta firmada */
var _sinLic = false;
function licAlta_(d) {
  _sinLic = true; yo_(d);
  const p = panel_(_pan); if (!p) throw new Error('Sesión caducada');
  if (p.licencia) return { hecha: true };
  const id = String(p.id), pub = panPub_(p); _pan = id;
  return licOrden_(p, { cliente: pub.nombre, email: pub.admin, tipo: 'mensual', precio: PRECIO, descuento: 0, prueba: PRUEBA_DIAS });
}
function licAltaPon_(d) {
  _sinLic = true; yo_(d);
  const p = panel_(_pan), k = licKey_(), r = d.res || {}; if (!p) throw new Error('Sesión caducada');
  if (p.licencia) return {};
  if (!k || hmac_(k, ['crear', r.codigo, String(p.id), r.ts].join('|')) !== String(r.firma)) throw new Error('La respuesta de Licencias no es válida');
  p.licencia = String(r.codigo); p.tipo = 'fijo'; p.precio = String(PRECIO); guarda_('paneles', p);
  return {};
}
function licInfo_() {
  const p = panel_(_pan); if (!p || !p.licencia) return null;
  const v = CacheService.getScriptCache().get('lic_' + p.licencia), o = v ? JSON.parse(v) : {};
  const ve = esFecha_(o.vence) ? String(o.vence) : '', alta = p.creado ? ymd_(new Date(p.creado)) : '';
  return { codigo: String(p.licencia), vence: o.vence || '', tipo: o.tipo || (p.tipo === 'vitalicia' ? 'vitalicia' : 'mensual'), precio: p.tipo === 'vitalicia' ? '' : String(p.precio || PRECIO),
           lim: _lim, dias: ve ? Math.round((Date.parse(ve) - Date.parse(hoy_())) / 864e5) : null, prueba: !!ve && !!alta && ve <= suma_(alta, PRUEBA_DIAS + 2) };
}

/* ---------------- consola (solo el administrador del panel principal) ---------------- */
function conAbrir_(d) {
  yo_(d, true); soloPrincipal_();
  const libre = freno_('con', 6), sec = PropertiesService.getScriptProperties().getProperty('TOTP');
  if (!sec) throw new Error('SIN_TOTP');
  if (!totpOk_(sec, String(d.code || ''))) throw new Error('Código incorrecto');
  libre();
  CacheService.getScriptCache().put('con_' + sha_(d.token), '1', 7200);
  return {};
}
function con_(d) {
  yo_(d, true); soloPrincipal_();
  if (!CacheService.getScriptCache().get('con_' + sha_(d.token))) throw new Error('CON_CERRADA');
}
function panPub_(p) {
  _pan = String(p.id);
  const a = filas_('usuarios').filter(u => u.rol === 'admin')[0], n = filas_('articulos').length;
  _pan = '';
  return { id: String(p.id), nombre: p.nombre, licencia: String(p.licencia || ''), estado: p.estado || 'activo', tipo: String(p.tipo || ''), precio: p.tipo === 'fijo' ? String(PRECIO) : String(p.precio || ''),
           admin: a ? a.email : '', prendas: n, creado: p.creado };
}
function panLista_(d) { con_(d); return { paneles: paneles_().map(panPub_), vinculada: !!licKey_() }; }
function panCrear_(d) {
  con_(d);
  return { item: panPub_(panel_(panNuevo_(d.nombre, d.adminEmail, d.telefono, ''))) };
}
/* crea el armario de un cliente; tipo 'fijo' = 0,50 €/mes con días de prueba */
function panNuevo_(nom0, mail0, tel0, tipo) {
  const nombre = nombre_(nom0).slice(0, 40), mail = email_(mail0);
  _pan = '';
  if (mailOcupado_(mail, '')) throw new Error('Ya hay una cuenta con ese correo');
  let base = nombre.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').slice(0, 16) || 'armario', id = base, n = 2;
  while (panel_(id) || HOJAS[id]) id = base + (n++);
  anade_('paneles', { id: id, nombre: nombre, licencia: '', estado: 'activo', creado: new Date(), tipo: tipo || '', precio: '' });
  const url = conf0_().appUrl;
  _pan = id;
  Object.keys(PROPIAS).forEach(h => hoja_(h));
  hoja_('categorias').getRange(2, 1, CATS_DEF.length, 4).setValues(CATS_DEF);
  hoja_('config').getRange(2, 1, 2, 2).setValues([['empresa', nombre.split(' ')[0]], ['appUrl', url]]);
  const tmp = claveTemp_(), sal = id_();
  anade_('usuarios', { id: id_(), nombre: nombre, email: mail, telefono: tel_(tel0), hash: hash_(tmp, sal), sal: sal, rol: 'admin', estado: 'activo', creado: new Date() });
  toca_();
  const c = conf_(), enl = c.appUrl + '#entrar=' + Utilities.base64EncodeWebSafe(mail + '\n' + tmp).replace(/=+$/, '');
  correo_(mail, 'Tu armario ya está listo', 'Hola ' + nombre.split(' ')[0] + ', ya tienes tu armario digital para catalogar tu ropa, tus zapatos y tus bolsos, y saber siempre a quién le has prestado cada cosa.<br><br>Correo: <b>' + mail + '</b><br>Contraseña temporal: <b style="font-family:monospace;font-size:17px">' + tmp + '</b><br><br><a href="' + enl + '" style="color:#d9b66f;font-weight:700">Entrar ahora</a><br><br>Cámbiala en <b>Ajustes</b> en cuanto entres.' + (tipo === 'fijo' ? '<br><br>Tienes <b>1 mes gratis con todo incluido</b>. Después son solo <b>0,50 € al mes</b>, o puedes seguir gratis con algunas limitaciones. Lo tienes todo en <b>Ajustes › Suscripción</b>.' : ''), c);
  _pan = '';
  return id;
}
function conf0_() { const p = _pan; _pan = ''; const c = conf_(); _pan = p; return c; }
function panEstado_(d) {
  con_(d);
  const p = panel_(d.id); if (!p) throw new Error('Panel no encontrado');
  if (['activo', 'suspendido'].indexOf(d.estado) < 0) throw new Error('Estado no válido');
  p.estado = d.estado; guarda_('paneles', p);
  return { item: panPub_(p) };
}
/* para verlo tal y como lo ve el cliente */
function panEntrar_(d) {
  con_(d);
  const p = panel_(d.id); if (!p) throw new Error('Panel no encontrado');
  _pan = String(p.id);
  const a = filas_('usuarios').filter(u => u.rol === 'admin' && u.estado === 'activo')[0];
  if (!a) { _pan = ''; throw new Error('Ese panel no tiene administrador'); }
  const t = sesion_(a.id); _pan = '';
  return { token: t };
}
/* ---------------- armarios que llevan mucho sin pagar ----------------
   1) limpieza{}        → qué licencias conviene refrescar (el navegador del administrador trae su estado firmado de Licencias)
   2) limpieza{ya:1}    → escribe a los clientes que entran en el último mes y devuelve los que ya se pueden borrar
   3) panAplaza / panBorra → lo que decide el administrador con cada uno */
function sinPago_(p) { return esFecha_(p.vence) ? Math.floor((Date.parse(hoy_()) - Date.parse(String(p.vence))) / 864e5) : -1; }
function fEs_(f) { return String(f || '').split('-').reverse().join('/'); }
function limpieza_(d) {
  yo_(d, true); soloPrincipal_();
  if (!d.ya) return { revisar: paneles_().filter(p => p.licencia && p.tipo !== 'vitalicia' && sinPago_(p) >= SIN_PAGO_AVISO).map(p => String(p.licencia)) };
  return { borrar: limpiezaHaz_() };
}
// escribe a los clientes que entran en su último mes y devuelve los armarios que el administrador ya puede borrar
function limpiezaHaz_() {
  _pan = '';
  const hoy = hoy_(), ps = paneles_().filter(p => p.licencia && p.tipo !== 'vitalicia' && sinPago_(p) >= SIN_PAGO_AVISO), c = conf_(), borrar = [];
  ps.forEach(p => {
    const n = sinPago_(p), pub = panPub_(p);
    if (!esFecha_(p.avisado)) {
      const fin = suma_(hoy, Math.max(AVISO_MARGEN, SIN_PAGO_BORRAR - n));
      correo_(pub.admin, 'Tu armario se eliminará el ' + fEs_(fin),
        'Hola ' + limpia_(String(pub.nombre).split(' ')[0]) + ',<br><br>tu armario digital lleva sin suscripción activa desde el <b>' + fEs_(p.vence) + '</b>. Para no guardar datos de cuentas que ya no se usan, los armarios que pasan <b>un año sin ningún pago</b> se eliminan.'
        + '<br><br>Si no haces nada, el <b>' + fEs_(fin) + '</b> podremos borrar tu cuenta con todas tus prendas, fotos y outfits, y no se podrá recuperar.'
        + '<br><br><b>Conservarlo es muy fácil:</b> con un solo pago de <b>0,50 €</b> (un mes) tu armario queda a salvo otro año entero y recuperas todas sus funciones.'
        + '<br><br><a href="' + c.appUrl + '" style="color:#d9b66f;font-weight:700">Entrar y conservar mi armario</a><br><br>Si ya no lo quieres, no tienes que hacer nada.', c);
      p.avisado = hoy; guarda_('paneles', p); return;
    }
    const desdeAviso = Math.floor((Date.parse(hoy) - Date.parse(String(p.avisado))) / 864e5), aplazado = esFecha_(p.aplazado) && Math.floor((Date.parse(hoy) - Date.parse(String(p.aplazado))) / 864e5) < APLAZA_DIAS;
    if (n >= SIN_PAGO_BORRAR && desdeAviso >= AVISO_MARGEN && !aplazado) borrar.push({ id: pub.id, nombre: pub.nombre, email: pub.admin, vence: String(p.vence), dias: n, prendas: pub.prendas, avisado: String(p.avisado), licencia: pub.licencia });
  });
  return borrar;
}
/* ---------------- revisión diaria automática ----------------
   Para que los avisos salgan aunque el administrador no abra la app. Se instala una sola vez ejecutando instalarAviso() desde el editor
   (pide permiso para crear el activador y para consultar el programa de Licencias). Cada mañana:
   1) pregunta a Licencias el estado real de los armarios que parecen llevar mucho sin pagar, por si han renovado sin entrar
   2) escribe a los clientes a los que les queda un mes
   3) avisa por correo al administrador de los que ya se pueden borrar (como mucho, una vez al mes por armario) */
const LIC_API_DEF = 'https://script.google.com/macros/s/AKfycbxTaSviHO-j8OwVnQa0aPMeOYc4Q3pLr5tyAZ5IikVdsghZbFJ4pXtBKFdIIk9KGEZe/exec';
function instalarAviso() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'tareaDiaria').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('tareaDiaria').timeBased().everyDays(1).atHour(10).inTimezone('Europe/Madrid').create();
  UrlFetchApp.getRequest(LIC_API_DEF);      // solo para que Google pida ya el permiso de consultar Licencias
  return 'Revisión diaria instalada: cada mañana entre las 10 y las 11.';
}
function tareaDiaria() {
  const lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    _pan = ''; _memo = {};
    const k = licKey_(), url = PropertiesService.getScriptProperties().getProperty('LIC_API') || LIC_API_DEF; if (!k) return;
    paneles_().filter(p => p.licencia && p.tipo !== 'vitalicia' && sinPago_(p) >= SIN_PAGO_AVISO).forEach(p => {
      try {
        const r = UrlFetchApp.fetch(url, { method: 'post', contentType: 'text/plain;charset=utf-8', payload: JSON.stringify({ a: 'sub', app: 'armario', op: 'estado', codigo: String(p.licencia) }), muteHttpExceptions: true, followRedirects: true });
        const e = JSON.parse(r.getContentText() || '{}');
        if (e && e.ok && e.firma) licEstado_({ est: e });      // comprueba la firma y apunta la nueva fecha si ha renovado
      } catch (x) {}
    });
    _memo = {};
    const borrar = limpiezaHaz_(), P = PropertiesService.getScriptProperties(), hoy = hoy_(), nuevos = [];
    borrar.forEach(x => { const u = P.getProperty('AVADM_' + x.id); if (!esFecha_(u) || Math.floor((Date.parse(hoy) - Date.parse(u)) / 864e5) >= APLAZA_DIAS) { nuevos.push(x); P.setProperty('AVADM_' + x.id, hoy); } });
    if (nuevos.length) {
      _pan = ''; const c = conf_();
      correo_(admin_(), nuevos.length === 1 ? 'Un armario lleva más de un año sin pagar' : nuevos.length + ' armarios llevan más de un año sin pagar',
        'Estos armarios han superado el año sin ningún pago. A sus dueños ya se les avisó por correo y no han renovado:<br><br>'
        + nuevos.map(x => '• <b>' + limpia_(x.nombre) + '</b> (' + limpia_(x.email) + ') · sin pagar desde el ' + fEs_(x.vence) + ' · ' + x.prendas + ' prendas').join('<br>')
        + '<br><br>Entra en la app y te preguntará, uno por uno, si quieres <b>borrar su cuenta y sus fotos</b> o mantenerlo de momento.<br><br><a href="' + c.appUrl + '" style="color:#d9b66f;font-weight:700">Abrir Mi Armario</a>', c);
    }
  } finally { try { lock.releaseLock(); } catch (e) {} }
}
function panAplaza_(d) {
  yo_(d, true); soloPrincipal_();
  const p = panel_(d.id); if (!p) throw new Error('Armario no encontrado');
  p.aplazado = hoy_(); guarda_('paneles', p); return {};
}
// borra un armario entero: sus fotos de Drive, sus pestañas, sus sesiones y su ficha. No se puede deshacer
function panBorra_(d) {
  yo_(d, true); soloPrincipal_();
  const p = panel_(d.id); if (!p) throw new Error('Armario no encontrado');
  if (String(d.confirma || '') !== String(p.id)) throw new Error('Falta confirmar el borrado');
  if (p.tipo === 'vitalicia' || sinPago_(p) < SIN_PAGO_BORRAR) throw new Error('Este armario todavía no lleva un año sin pagar');
  const id = String(p.id), pub = panPub_(p), c = conf_(); let fotos = 0;
  _pan = id;
  filasSi_('articulos').forEach(a => { if (a.foto) { fotoBorra_(a.foto); fotos++; } if (a.foto2) { fotoBorra_(a.foto2); fotos++; } });
  Object.keys(PROPIAS).forEach(n => { const h = ss_().getSheetByName(tab_(n)); if (h) ss_().deleteSheet(h); });
  try { PropertiesService.getScriptProperties().deleteProperty(verK_()); PropertiesService.getScriptProperties().deleteProperty('USO_' + id); } catch (e) {}
  _pan = ''; _memo = {};
  try { amigosLimpia_(id); } catch (e) {}
  filas_('sesiones').filter(x => String(x.uid).indexOf(id + '|') === 0).sort((x, y) => y._f - x._f).forEach(x => borra_('sesiones', x));
  const q = panel_(id); if (q) borra_('paneles', q);
  try { CacheService.getScriptCache().remove('lic_' + pub.licencia); } catch (e) {}
  if (pub.admin) correo_(pub.admin, 'Tu armario ha sido eliminado', 'Hola ' + limpia_(String(pub.nombre).split(' ')[0]) + ',<br><br>tal y como te avisamos, tu armario digital ha sido eliminado tras más de un año sin suscripción. Se han borrado tu cuenta, tus prendas, tus fotos y tus outfits.<br><br>Si algún día quieres volver, puedes crear un armario nuevo cuando quieras:<br><a href="' + c.appUrl + '" style="color:#d9b66f;font-weight:700">Mi Armario</a>', c);
  return { fotos: fotos, licencia: pub.licencia };
}

/* vínculo con el programa de Licencias: la clave se genera aquí y solo viaja una vez */
function licVincula_(d) {
  const P = PropertiesService.getScriptProperties();
  yo_(d, true); soloPrincipal_();
  if (!(Number(P.getProperty('VINC_HASTA') || 0) > Date.now())) con_(d);     // sin consola solo vale si se ha abierto el vínculo desde el editor
  if (d.hecho) { P.setProperty('LIC_KEY', String(P.getProperty('LIC_KEY_N') || '')); P.deleteProperty('LIC_KEY_N'); P.deleteProperty('VINC_HASTA'); return {}; }
  const k = (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  P.setProperty('LIC_KEY_N', k);
  return { clave: k };
}
/* prepara la orden firmada para crear o cambiar la licencia de un subpanel */
function panLicPide_(d) { con_(d); return licPide_(d); }
function licPide_(d) {
  const p = panel_(d.id), k = licKey_(); if (!p) throw new Error('Panel no encontrado');
  if (!k) throw new Error('SIN_VINCULO');
  const pub = panPub_(p), o = { ts: Date.now(), subpanel: pub.id, codigo: pub.licencia, cliente: pub.nombre, email: pub.admin, tipo: d.tipo === 'vitalicia' ? 'vitalicia' : 'mensual' };
  if (d.tipo === 'fijo') { o.precio = PRECIO; o.descuento = 0; if (!pub.licencia) o.prueba = PRUEBA_DIAS; }
  else if (d.precio !== undefined && d.precio !== '') { o.precio = Number(String(d.precio).replace(',', '.')) || 0; o.descuento = Number(String(d.descuento || 0).replace(',', '.')) || 0; }
  const body = JSON.stringify(o);
  return { body: body, firma: hmac_(k, body) };
}
function panLicPon_(d) { con_(d); return licPon_(d); }
/* regalar la cuenta para siempre desde el menú admin (sin pasar por la consola): solo el administrador del panel principal */
function admRegalaPide_(d) { yo_(d, true); soloPrincipal_(); return licPide_({ id: d.id, tipo: 'vitalicia' }); }
function admRegalaPon_(d) {
  yo_(d, true); soloPrincipal_();
  const r = licPon_({ id: d.id, res: d.res, tipo: 'vitalicia' }), p = panel_(d.id), c = conf_();
  p.vence = 'vitalicia'; p.avisado = ''; p.aplazado = ''; guarda_('paneles', p);
  if (r.item.admin) correo_(r.item.admin, '🎁 Tu armario es tuyo para siempre', 'Hola ' + limpia_(String(r.item.nombre).split(' ')[0]) + ',<br><br><b>' + limpia_(String(c.empresa)) + '</b> te ha regalado <b>Mi Armario para siempre</b>: tu cuenta ya es vitalicia, con todo incluido y sin pagar nada, ni ahora ni nunca.<br><br>¡A disfrutarlo!', c);
  return r;
}
function licPon_(d) {
  const p = panel_(d.id), k = licKey_(), r = d.res || {}; if (!p) throw new Error('Panel no encontrado');
  if (!k || hmac_(k, ['crear', r.codigo, String(p.id), r.ts].join('|')) !== String(r.firma)) throw new Error('La respuesta de Licencias no es válida');
  p.licencia = String(r.codigo); if (d.tipo) p.tipo = d.tipo; if (d.tipo === 'fijo') p.precio = String(PRECIO); else if (d.tipo === 'vitalicia') p.precio = ''; else if (d.precio !== undefined && d.precio !== '') p.precio = String(d.precio);
  guarda_('paneles', p);
  CacheService.getScriptCache().remove('lic_' + p.licencia);
  return { item: panPub_(p) };
}

/* ---------------- ayudas para ejecutar a mano desde el editor ---------------- */
/* abre 15 minutos la posibilidad de vincular con Licencias sin pasar por la consola */
function abrirVinculo() { PropertiesService.getScriptProperties().setProperty('VINC_HASTA', String(Date.now() + 15 * 60000)); return 'Vínculo abierto durante 15 minutos'; }
/* acceso de emergencia del administrador: deja en el registro un código de un solo uso (10 minutos) */
function accesoEditor() {
  const a = filas_('usuarios').filter(u => u.rol === 'admin' && u.estado === 'activo')[0]; if (!a) throw new Error('No hay administrador');
  const cod = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 24);
  CacheService.getScriptCache().put('par_' + cod, JSON.stringify({ estado: 'ok', uid: a.id, nueva: false }), 600);
  console.log(cod); return cod;
}
