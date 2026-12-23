/* ============================================================
   sw-app.js — AuditStock Pro: abrir la app SIN internet
   · Con internet SIEMPRE se pide la versión nueva a la red; la copia guardada
     solo se usa si no hay red, si la red tarda demasiado o si responde algo
     que no es la app (por ejemplo, la página de acceso de un Wi-Fi).
   · No toca los datos: las consultas a AppSheet / Worker nunca se guardan aquí.
   · El sw.js antiguo (el que se apaga solo) NO se usa; este archivo es aparte.
   ============================================================ */
var CACHE = 'auditstock-app-v1';
var LOCALES = ['styles.css', 'manifest.json', 'icon-192.png', 'icon-512.png'];
var CDN = [
  'https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@2.44.0/tabler-icons.min.css',
  'https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600;700&family=DM+Mono:wght@400;500&display=swap',
  'https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700;800&display=swap',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'
];
var HOSTS_CDN = /^(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/;
var RAIZ = new URL('./', self.registration.scope).href;

function esperar(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
function version(t){ var m = /match v22oct-API(\d+)/.exec(t) || /API(\d{3,})/.exec(t); return m ? m[1] : ''; }
function esLaApp(t){ return t.length > 1000000 && t.indexOf('offlineQueue') > 0 && /<\/html>\s*$/i.test(t.slice(-400)); }

/* Descarga la página completa, comprueba que esté entera y la guarda. */
async function bajarApp(){
  var r = await fetch(RAIZ, { cache: 'no-cache', credentials: 'same-origin' });
  if(!r.ok) throw new Error('HTTP ' + r.status);
  var t = await r.text();
  if(!esLaApp(t)) throw new Error('la respuesta no es la app completa');
  var c = await caches.open(CACHE), antes = await c.match(RAIZ);
  var vAntes = antes ? (antes.headers.get('X-App-Version') || '') : '', v = version(t);
  var resp = function(){ return new Response(t, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-App-Version': v } }); };
  await c.put(RAIZ, resp());
  return { resp: resp(), cambio: !!vAntes && vAntes !== v, v: v };
}

/* Hojas de estilo y las letras/íconos que piden */
async function guardarCss(url, nivel){
  var c = await caches.open(CACHE);
  var r = await fetch(url, { mode: 'cors' }); if(!r.ok) return;
  var t = await r.clone().text(); await c.put(url, r);
  if(!/\.css|\/css2\?/.test(url)) return;
  var re = /url\(\s*['"]?([^'")]+)['"]?\s*\)/g, m, lista = [];
  while((m = re.exec(t))){ if(/^data:/.test(m[1])) continue; var u = new URL(m[1], url).href; if(/woff2(\?|#|$)/.test(u) || (nivel < 1 && /css2\?/.test(u))) lista.push(u); }
  await Promise.all(lista.map(function(u){ return (/css2\?/.test(u) ? guardarCss(u, nivel + 1) : fetch(u, { mode: 'cors' }).then(function(x){ if(x.ok) return c.put(u, x); })).catch(function(){}); }));
}

self.addEventListener('install', function(e){
  self.skipWaiting();
  e.waitUntil((async function(){
    await bajarApp();                                     // sin esto no se instala: se reintenta al volver a abrir
    var c = await caches.open(CACHE);
    await Promise.all(LOCALES.map(async function(p){ try{ var u = new URL(p, RAIZ).href, r = await fetch(u, { cache: 'no-cache' }); if(r.ok) await c.put(u, r); }catch(_){} }));
  })());
});

self.addEventListener('activate', function(e){
  e.waitUntil((async function(){
    var ks = await caches.keys();
    await Promise.all(ks.filter(function(k){ return k.indexOf('auditstock-app-') === 0 && k !== CACHE; }).map(function(k){ return caches.delete(k); }));
    await self.clients.claim();
    try{ await guardarCss(new URL('styles.css', RAIZ).href, 0); }catch(_){}
    await Promise.all(CDN.map(function(u){ return guardarCss(u, 0).catch(function(){}); }));
  })());
});

async function navegar(e){
  var c = await caches.open(CACHE), copia = await c.match(RAIZ);
  var red = bajarApp();
  if(!copia) { try{ return (await red).resp; }catch(_){ return fetch(e.request); } }
  var usoCopia = false;
  e.waitUntil(red.then(async function(x){                 // llegó tarde: queda lista para la próxima y se avisa
    if(usoCopia && x.cambio){ await esperar(4000); (await self.clients.matchAll({ type: 'window' })).forEach(function(k){ k.postMessage({ tipo: 'version-nueva', v: x.v }); }); }
  }).catch(function(){}));
  var x = await Promise.race([ red.catch(function(){ return null; }), esperar(10000).then(function(){ return null; }) ]);
  if(x) return x.resp;
  usoCopia = true; return copia;
}

async function redPrimero(req, ms){
  var c = await caches.open(CACHE), copia = await c.match(req, { ignoreSearch: true });
  var red = fetch(req).then(function(r){ if(r.ok) c.put(req, r.clone()); return r; });
  if(!copia) return red;
  var r = await Promise.race([ red.catch(function(){ return null; }), esperar(ms).then(function(){ return null; }) ]);
  return (r && r.ok) ? r : copia;
}

async function copiaPrimero(req){
  var c = await caches.open(CACHE), copia = await c.match(req.url);
  if(copia) return copia;
  try{ var r = await fetch(req.url, { mode: 'cors', credentials: 'omit' }); if(r.ok) c.put(req.url, r.clone()); return r; }
  catch(_){ return fetch(req); }
}

self.addEventListener('fetch', function(e){
  var req = e.request; if(req.method !== 'GET') return;
  var u = new URL(req.url);
  if(req.mode === 'navigate'){
    var p = u.origin + u.pathname;
    if(p === RAIZ || p === RAIZ + 'index.html') e.respondWith(navegar(e));
    return;
  }
  if(HOSTS_CDN.test(u.hostname)){ e.respondWith(copiaPrimero(req)); return; }
  if(LOCALES.some(function(x){ return u.origin + u.pathname === new URL(x, RAIZ).href; })) e.respondWith(redPrimero(req, 5000));
});
