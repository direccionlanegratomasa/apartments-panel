/* ====== apARTments · servicio del panel de socios ======
   Proyecto de Apps Script «Panel apARTments» (cuenta direccion.lanegratomasa@gmail.com), publicado como aplicación web.
   La página (GitHub Pages) le pide los datos; este script:
     · comprueba el usuario (Carlos, Laura o Jorge) y la contraseña de los socios (solo se guarda su huella, nunca la contraseña);
     · lee los informes diarios de Avirato (carpeta «Info apARTments / Informe Facturación») y el mayor contable
       de «Apartamentos Conde de Miranda» (Monte Segade), los convierte a hoja de cálculo un momento para leerlos y borra la copia;
     · guarda el resultado en el archivo «apartments_datos.json» de esta cuenta y lo sirve.
   Necesita el servicio avanzado «Drive API» (v3), activado en appsscript.json.

   Propiedades de la secuencia de comandos (se crean solas con apConfigurar; se pueden cambiar a mano):
     AP_INFORMES  → id de la carpeta de informes de Avirato
     AP_GASTOS    → id de la carpeta «APARTAMENTOS CONDE DE MIRANDA»
     AP_SAL, AP_HUELLA → huella de la contraseña de los socios

   A mano:
     apConfigurar     → una vez: deja las propiedades y programa la actualización diaria (10:00)
     apReconstruir    → vuelve a leer todos los meses (un informe por mes) y los gastos
     apActualizar     → lee el informe más reciente y los gastos (es lo que hace cada mañana)
     apDiagnostico    → enseña en el registro cómo llegan algunos valores de los informes (para comprobar la conversión) */

var AP = {
  usuarios: ['Carlos', 'Laura', 'Jorge'],
  informes: '13jnh1XQebHnzyLps56g2GSqQyLqMk5vc',
  gastos: '1oNKlRG2vOdEhSIkO4yGO--yLpK9oy-TL',
  vueltas: 2000,
  archivo: 'apartments_datos.json',
  zona: 'Europe/Madrid',
  sesionDias: 90,
  desdeDiario: '2026-07'
};

/* ---------------- Web ---------------- */
function doPost(e){
  var d; try { d = JSON.parse(e.postData.contents); } catch (x){ return salida_({ ok: false, error: 'Petición no válida.' }); }
  try {
    if (d.accion === 'entrar') return salida_(entrar_(d));
    if (d.accion === 'datos'){ var u = sesion_(d.token); return salida_({ ok: true, usuario: u, datos: leerDatos_() }); }
    if (d.accion === 'grupoResumen') return salida_(grupoResumen_(d));   // portal del grupo
    if (d.accion === 'salir'){ cerrarSesion_(d.token); return salida_({ ok: true }); }
    return salida_({ ok: false, error: 'Acción no válida.' });
  } catch (err){ return salida_({ ok: false, error: err.message || String(err), codigo: err.codigo || '' }); }
}
function doGet(){ return salida_({ ok: true, servicio: 'apARTments' }); }
function salida_(o){ return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function falla_(m, c){ var e = new Error(m); e.codigo = c || ''; return e; }

/* ---------------- Acceso ---------------- */
function huella_(clave, sal, vueltas){
  var h = Utilities.newBlob(sal + ':' + clave).getBytes();
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h);
  for (var i = 1; i < vueltas; i++) d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, d.concat(h));
  return d.map(function(b){ return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}
function igual_(a, b){ a = String(a); b = String(b); var r = a.length ^ b.length; for (var i = 0; i < Math.max(a.length, b.length); i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return r === 0; }
function entrar_(d){
  var cache = CacheService.getScriptCache(), fallos = +(cache.get('fallos') || 0);
  if (fallos >= 8) throw falla_('Demasiados intentos. Espera unos minutos.');
  var p = PropertiesService.getScriptProperties();
  var u = AP.usuarios.filter(function(x){ return x.toLowerCase() === String(d.usuario || '').trim().toLowerCase(); })[0];
  var ok = u && p.getProperty('AP_HUELLA') && typeof d.clave === 'string' && d.clave.length < 200 && igual_(huella_(d.clave, p.getProperty('AP_SAL'), AP.vueltas), p.getProperty('AP_HUELLA'));
  if (!ok){ cache.put('fallos', String(fallos + 1), 600); throw falla_('Usuario o contraseña incorrectos.'); }
  var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var s = sesiones_(), ahora = Date.now();
    Object.keys(s).forEach(function(k){ if (s[k].h < ahora) delete s[k]; });
    s[token] = { u: u, h: ahora + AP.sesionDias * 864e5 };
    p.setProperty('AP_SESIONES', JSON.stringify(s));
  } finally { lock.releaseLock(); }
  return { ok: true, token: token, usuario: u };
}
function sesiones_(){ try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('AP_SESIONES') || '{}'); } catch (e){ return {}; } }
function sesion_(t){ var s = sesiones_()[String(t || '')]; if (!s || s.h < Date.now()) throw falla_('Tu sesión ha caducado. Vuelve a entrar.', 'SESION'); return s.u; }
function cerrarSesion_(t){ var lock = LockService.getScriptLock(); lock.waitLock(10000); try { var s = sesiones_(); delete s[String(t || '')]; PropertiesService.getScriptProperties().setProperty('AP_SESIONES', JSON.stringify(s)); } finally { lock.releaseLock(); } }

/* ---------------- Datos guardados ---------------- */
function archivoDatos_(){ var it = DriveApp.getFilesByName(AP.archivo); while (it.hasNext()){ var f = it.next(); if (!f.isTrashed()) return f; } return null; }
function leerDatos_(){
  var c = CacheService.getScriptCache(), h = c.get('datos');
  if (h) return JSON.parse(h);
  var f = archivoDatos_(); if (!f) throw falla_('Todavía no hay datos: ejecuta apReconstruir en el script.');
  var t = f.getBlob().getDataAsString('UTF-8'); try { c.put('datos', t, 1800); } catch (e){}
  return JSON.parse(t);
}
function guardarDatos_(d){
  var t = JSON.stringify(d), f = archivoDatos_();
  if (f) f.setContent(t); else DriveApp.createFile(AP.archivo, t, 'application/json');
  try { CacheService.getScriptCache().remove('datos'); } catch (e){}
}

/* ---------------- Lectura de Drive ---------------- */
function prop_(k, def){ var v = PropertiesService.getScriptProperties().getProperty(k); return v ? String(v).trim() : def; }
/** Convierte un xls/xlsx en hoja de cálculo temporal, devuelve {nombreHoja: valores} y borra la copia. */
function leerLibro_(id){
  var copia = Drive.Files.copy({ name: 'tmp apARTments ' + id, mimeType: MimeType.GOOGLE_SHEETS }, id);
  try {
    var ss = SpreadsheetApp.openById(copia.id), out = {};
    ss.getSheets().forEach(function(sh){ out[sh.getName().trim()] = sh.getDataRange().getValues(); });
    return out;
  } finally { try { DriveApp.getFileById(copia.id).setTrashed(true); } catch (e){ Logger.log('No se ha podido borrar la copia temporal: ' + e); } }
}
function hoja_(libro, inicio){ var k = Object.keys(libro).filter(function(n){ return n.indexOf(inicio) === 0; })[0]; return k ? libro[k] : null; }
/** Informes de Avirato de la carpeta: [{id, fecha:'AAAA-MM-DD', nombre}] del más antiguo al más reciente */
function informesAvirato_(){
  var it = DriveApp.getFolderById(prop_('AP_INFORMES', AP.informes)).getFiles(), out = [];
  while (it.hasNext()){ var f = it.next(), m = /^(\d{4}-\d{2}-\d{2})(_\d+)?_Avirato/i.exec(f.getName()); if (m && !f.isTrashed()) out.push({ id: f.getId(), fecha: m[1], orden: m[1] + (m[2] || '_0'), nombre: f.getName() }); }
  return out.sort(function(a, b){ return a.orden < b.orden ? -1 : 1; });
}
function libroGastos_(){
  var it = DriveApp.getFolderById(prop_('AP_GASTOS', AP.gastos)).getFiles(), mejor = null;
  while (it.hasNext()){ var f = it.next(); if (/\.xlsx?$/i.test(f.getName()) && (!mejor || f.getLastUpdated() > mejor.getLastUpdated())) mejor = f; }
  return mejor;
}

/* ---------------- Interpretar (puro: se puede probar sin Google) ---------------- */
function num_(v){
  if (typeof v === 'number') return v;
  if (v instanceof Date) return NaN;
  var s = String(v == null ? '' : v).replace(/[%\s\u00a0€]/g, '');
  if (!/\d/.test(s)) return 0;
  if (s.indexOf(',') >= 0 && s.indexOf('.') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.indexOf(',') >= 0) s = s.replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');   // 12.345 = doce mil
  var n = Number(s); return isFinite(n) ? n : 0;
}
function fechaMarca_(v){   // ¿es la cabecera de un mes? devuelve {y, m} o null
  if (v instanceof Date) return { y: v.getFullYear(), m: v.getMonth() + 1, d: v.getDate() };
  var s = String(v == null ? '' : v).trim(), x = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (x) return { y: +x[3], m: +x[2], d: +x[1] };
  return null;
}
function resumenAnual_(filas){
  var claves = { 'Ingr.Reserva': 'ingr', 'Base sin I.V.A.': 'base', 'Ingr.Medio Reserva': 'medioRes', 'Ingr.Alojamiento': 'aloj', 'P.Medio Alojamiento': 'pmAloj', 'P.Medio Noche': 'adr', 'Noches': 'noches', 'Nº PAX': 'pax' };
  var meses = [], cur = null;
  (filas || []).forEach(function(r){
    var a = String(r[0] == null ? '' : r[0]).trim(), f = fechaMarca_(r[0]);
    if (f && f.d === 1){ cur = { _m: f.m, _y: f.y }; meses.push(cur); return; }
    if (cur && claves[a]) cur[claves[a]] = num_(r[2]);
  });
  return meses.slice(0, 12).map(function(x){ var n = new Date(x._y, x._m, 0).getDate(); x.ocup = x.noches ? Math.round(x.noches / (6 * n) * 10000) / 100 : 0; delete x._m; delete x._y; return x; });
}
function cabeceraInforme_(v){   // «2026/11», «2026/12 (Mes actual)» o una fecha → {y, m}
  if (v instanceof Date) return { y: v.getFullYear(), m: v.getMonth() + 1 };
  var x = /^(\d{4})\/(\d{1,2})\b/.exec(String(v == null ? '' : v).trim()); return x ? { y: +x[1], m: +x[2] } : null;
}
function informesDia_(filas){
  var dias = {};
  for (var r = 0; r < (filas || []).length; r++){
    var cab = cabeceraInforme_(filas[r][0]); if (!cab) continue;
    var bloque = {};
    for (var k = 1; k <= 6 && r + k < filas.length; k++) bloque[String(filas[r + k][0]).trim()] = filas[r + k];
    var g = function(nombre, c){ var f = bloque[nombre]; return f ? num_(f[c]) || 0 : 0; };
    for (var c = 1; c < filas[r].length; c++){
      var d = filas[r][c]; d = typeof d === 'number' ? d : parseInt(d, 10); if (!(d >= 1 && d <= new Date(cab.y, cab.m, 0).getDate())) continue;
      var f = cab.y + '-' + ('0' + cab.m).slice(-2) + '-' + ('0' + d).slice(-2);
      dias[f] = { oc: Math.round(g('Total Ocupadas', c)), pax: Math.round(g('PAX', c)), ing: Math.round(g('Ingreso Reservas día', c) * 100) / 100, cob: Math.round(g('Cobros producidos', c) * 100) / 100 };
    }
    r += 6;
  }
  return dias;
}
function cancelaciones_(filas){
  var meses = [], cur = null;
  (filas || []).forEach(function(r){
    var a = String(r[0] == null ? '' : r[0]).trim(), f = fechaMarca_(r[0]);
    if (f && f.d === 1){ cur = {}; meses.push(cur); return; }
    if (!cur) return;
    if (a.indexOf('Ingr.Reserva') === 0) cur.ingr = num_(r[2]); else if (a.indexOf('Noches') === 0) cur.noches = num_(r[2]); else if (a.indexOf('Nº PAX') === 0) cur.pax = num_(r[2]);
  });
  return meses.slice(0, 12);
}
function apartamentos_(filas){ var out = []; (filas || []).slice(2).forEach(function(r){ var n = String(r[0] || '').trim(); if (n) out.push({ n: n.charAt(0) + n.slice(1).toLowerCase(), t: String(r[1] || '').trim() }); }); return out; }
function grupoGasto_(cta, nom){
  var n = String(nom).toUpperCase();
  if (/^64/.test(cta)) return 'Personal';
  if (/PLATAFORM/.test(n) && /COMISION/.test(n)) return 'Comisiones de plataformas';
  if (/DATAF[AÁO]NO|DATÁFONO/.test(n)) return 'Comisiones de datáfono';
  if (/LIMPIEZA|LAVANDER/.test(n)) return 'Limpieza y lavandería';
  if (/^628/.test(cta)) return 'Suministros';
  if (/^621/.test(cta)) return 'Comunidad y alquileres';
  if (/^625/.test(cta)) return 'Seguros';
  if (/^622/.test(cta) && /INFORMAT/.test(n) || /OFIMAT/.test(n)) return 'Software y sistemas';
  if (/^622/.test(cta) || /MANTENIMIENTO/.test(n) || /^607/.test(cta)) return 'Reparación y mantenimiento';
  if (/^60/.test(cta)) return 'Compras y aprovisionamientos';
  if (/^627/.test(cta) || /PUBLICIDAD/.test(n)) return 'Publicidad y redes';
  return 'Otros gastos';
}
function titulo_(s){ return String(s).toLowerCase().replace(/(^|[\s(\[])([a-záéíóúñ])/g, function(m, a, b){ return a + b.toUpperCase(); }); }
/** Hoja «Mayor» del libro de gastos → {cuentas:[...], meses:{}, ultimo, anio} */
function mayor_(filas){
  var ctas = {}, cur = null, ult = null, anio = null;
  (filas || []).forEach(function(r){
    var a = r[0];
    if (typeof a === 'string' && a.indexOf('Cuenta:') === 0){ var cta = a.split(':')[1].trim(), nom = String(r[3] || '').trim(); cur = ctas[cta] = ctas[cta] || { cta: cta, nombre: titulo_(nom), grupo: grupoGasto_(cta, nom), meses: {}, n: 0 }; return; }
    if (a instanceof Date && cur){
      var imp = (num_(r[3]) || 0) - (num_(r[4]) || 0), m = String(a.getMonth() + 1);
      cur.meses[m] = Math.round(((cur.meses[m] || 0) + imp) * 100) / 100; cur.n++;
      if (!ult || a > ult) ult = a; anio = a.getFullYear();
    }
  });
  var lista = Object.keys(ctas).map(function(k){ var c = ctas[k]; c.total = 0; Object.keys(c.meses).forEach(function(m){ c.total += c.meses[m]; }); c.total = Math.round(c.total * 100) / 100; return c; }).sort(function(a, b){ return b.total - a.total; });
  var meses = {}; lista.forEach(function(c){ Object.keys(c.meses).forEach(function(m){ meses[m] = Math.round(((meses[m] || 0) + c.meses[m]) * 100) / 100; }); });
  var tot = 0; Object.keys(meses).forEach(function(m){ tot += meses[m]; });
  return { cuentas: lista, meses: meses, total: Math.round(tot * 100) / 100, ultimo: ult, anio: anio };
}

/* ---------------- Construir ---------------- */
function procesarInforme_(inf, datos){
  var L = leerLibro_(inf.id);
  var dias = informesDia_(hoja_(L, 'Informes'));
  Object.keys(dias).forEach(function(f){ if (f.slice(0, 7) >= AP.desdeDiario) datos.diario[f] = dias[f]; });
  return L;
}
function completarConUltimo_(L, inf, datos){
  var y = +inf.fecha.slice(0, 4);
  datos.informe = inf.fecha;
  datos.mensual = {}; datos.mensual[String(y)] = resumenAnual_(hoja_(L, 'Resumen anual  ' + y) || hoja_(L, 'Resumen anual ' + y) || hoja_(L, 'Resumen anual'));
  var prev = hoja_(L, 'Resumen anual  ' + (y - 1)) || hoja_(L, 'Resumen anual ' + (y - 1)); if (prev) datos.mensual[String(y - 1)] = resumenAnual_(prev);
  datos.cancelaciones = {}; datos.cancelaciones[String(y)] = cancelaciones_(hoja_(L, 'Cancelaciones'));
  var ap = apartamentos_(hoja_(L, 'Estado Estancias')); if (ap.length) datos.apartamentos = ap;
}
function procesarGastos_(datos){
  var f = libroGastos_(); if (!f){ Logger.log('No hay libro de gastos en la carpeta.'); return; }
  var L = leerLibro_(f.getId()), M = mayor_(hoja_(L, 'Mayor'));
  datos.gastos = { anio: M.anio, archivo: f.getName(), ultimoAsiento: M.ultimo ? Utilities.formatDate(M.ultimo, AP.zona, 'yyyy-MM-dd') : '',
    centros: [{ id: 'cm', nombre: 'Apartamentos Conde de Miranda', papel: 'directo', meses: M.meses, total: M.total, cuentas: M.cuentas }] };
}
function ordenarDiario_(d){ var o = {}; Object.keys(d).sort().forEach(function(k){ o[k] = d[k]; }); return o; }
function apReconstruir(){
  var lista = informesAvirato_(); if (!lista.length) throw new Error('No hay informes de Avirato en la carpeta.');
  var porMes = {}; lista.forEach(function(i){ porMes[i.fecha.slice(0, 7)] = i; });   // el último de cada mes
  var elegidos = Object.keys(porMes).sort().map(function(k){ return porMes[k]; });
  var ultimo = lista[lista.length - 1]; if (elegidos[elegidos.length - 1].id !== ultimo.id) elegidos.push(ultimo);
  var datos = { diario: {}, apartamentos: [] }, L = null;
  elegidos.forEach(function(inf){ L = procesarInforme_(inf, datos); Logger.log('Leído ' + inf.nombre); });
  completarConUltimo_(L, ultimo, datos);
  procesarGastos_(datos);
  datos.diario = ordenarDiario_(datos.diario); datos.actualizado = new Date().toISOString();
  guardarDatos_(datos);
  Logger.log('Datos guardados: informe ' + datos.informe + ', ' + Object.keys(datos.diario).length + ' días, gastos hasta ' + (datos.gastos ? datos.gastos.ultimoAsiento : '—'));
}
function apActualizar(){
  var f = archivoDatos_(); if (!f){ apReconstruir(); return; }
  var datos = JSON.parse(f.getBlob().getDataAsString('UTF-8')), lista = informesAvirato_(), ultimo = lista[lista.length - 1];
  if (ultimo && ultimo.fecha >= (datos.informe || '')){ var L = procesarInforme_(ultimo, datos); completarConUltimo_(L, ultimo, datos); }
  procesarGastos_(datos);
  datos.diario = ordenarDiario_(datos.diario); datos.actualizado = new Date().toISOString();
  guardarDatos_(datos);
  Logger.log('Actualizado con ' + (ultimo ? ultimo.nombre : '—'));
}
function apConfigurar(){
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('AP_INFORMES')) p.setProperty('AP_INFORMES', AP.informes);
  if (!p.getProperty('AP_GASTOS')) p.setProperty('AP_GASTOS', AP.gastos);
  if (typeof AP_ACCESO !== 'undefined'){ p.setProperty('AP_SAL', AP_ACCESO.sal); p.setProperty('AP_HUELLA', AP_ACCESO.huella); }   // archivo acceso.gs, solo en el proyecto
  if (!p.getProperty('AP_HUELLA')) throw new Error('Falta la huella de la contraseña (archivo acceso.gs).');
  ScriptApp.getProjectTriggers().forEach(function(t){ if (t.getHandlerFunction() === 'apActualizar') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('apActualizar').timeBased().everyDays(1).atHour(10).inTimezone(AP.zona).create();
  Logger.log('Configurado: actualización cada día entre las 10:00 y las 11:00.');
}
function apDiagnostico(){
  var lista = informesAvirato_(), inf = lista[lista.length - 1]; Logger.log('Último informe: ' + inf.nombre + ' (' + lista.length + ' en la carpeta)');
  var L = leerLibro_(inf.id);
  var ra = hoja_(L, 'Resumen anual'); Logger.log('Resumen anual filas 2-11: ' + JSON.stringify(ra.slice(2, 12).map(function(r){ return [r[0], typeof r[0], r[2], typeof r[2]]; })));
  var inr = hoja_(L, 'Informes'); Logger.log('Informes filas 2-8: ' + JSON.stringify(inr.slice(2, 9).map(function(r){ return r.slice(0, 4).map(function(v){ return [v, typeof v]; }); })));
  var ca = hoja_(L, 'Cancelaciones'); Logger.log('Cancelaciones 2-5: ' + JSON.stringify(ca.slice(2, 6)));
  var M = resumenAnual_(ra); Logger.log('Enero interpretado: ' + JSON.stringify(M[0]));
}

/* ---------------- Portal del grupo ----------------
   El script «Portal del grupo» (misma cuenta) pide aquí el resumen. Se identifica con su «identity token» de Google:
   no hay claves que copiar. Solo contesta a las cuentas de la propiedad GRUPO_CUENTA (si no existe, direccion.lanegratomasa@gmail.com). */
function grupoCuenta_(idToken){
  if (typeof idToken !== 'string' || idToken.length < 100 || idToken.length > 6000) return '';
  var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return '';
  var t = JSON.parse(r.getContentText()), email = String(t.email || '').toLowerCase();
  var permitidas = String(prop_('GRUPO_CUENTA', 'direccion.lanegratomasa@gmail.com')).toLowerCase().split(',').map(function(x){ return x.trim(); });
  if (t.iss !== 'https://accounts.google.com' && t.iss !== 'accounts.google.com') return '';
  if (String(t.email_verified) !== 'true' || permitidas.indexOf(email) < 0) return '';
  if (!(Number(t.exp) * 1000 > Date.now())) return '';
  return email;
}
function grupoResumen_(d){
  if (!grupoCuenta_(d && d.idToken)) throw falla_('No autorizado.');
  var D = leerDatos_(), G = D.gastos && D.gastos.centros && D.gastos.centros[0];
  return { ok: true, informe: D.informe, diario: D.diario, mensual: D.mensual, plazas: (D.apartamentos || []).length || 6,
    gastos: G ? { anio: D.gastos.anio, ultimoAsiento: D.gastos.ultimoAsiento, meses: G.meses, grupos: gruposPorMes_(G) } : null, generado: new Date().toISOString() };
}
/** { grupo: { mes: importe } } con los grupos de cuentas (Personal, Compras y aprovisionamientos, Suministros…). */
function gruposPorMes_(G){
  var o = {};
  (G.cuentas || []).forEach(function(c){ var g = o[c.grupo] = o[c.grupo] || {}; Object.keys(c.meses || {}).forEach(function(m){ g[m] = Math.round(((g[m] || 0) + c.meses[m]) * 100) / 100; }); });
  return o;
}
