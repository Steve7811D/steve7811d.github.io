// 导航站 Service Worker：同源页面优先读缓存、后台更新；图片等静态资源同理。
// 站点文件更新后，下次访问会自动在后台取回新版本；如需强制清空旧缓存，修改 CACHE_NAME 即可。
const CACHE_NAME = "campus-nav-v1";
const SCOPE_URL = new URL(self.registration.scope);
const SCOPE_PATH = SCOPE_URL.pathname;
const PAGE_URL = new URL("./", SCOPE_URL).href;

function isMapPage(url){
  return url.origin === SCOPE_URL.origin &&
    (url.pathname === SCOPE_PATH || url.pathname === SCOPE_PATH + "index.html");
}

function isInScope(url){
  return url.origin === SCOPE_URL.origin && url.pathname.startsWith(SCOPE_PATH);
}

function isBypassed(url){
  // 编辑器不走缓存，避免编辑后仍拿到旧页面
  return url.pathname === SCOPE_PATH + "editor.html";
}

self.addEventListener("install", function(){
  self.skipWaiting();
});

self.addEventListener("activate", function(event){
  event.waitUntil((async function(){
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(function(k){ return k.startsWith("campus-nav-") && k !== CACHE_NAME; })
      .map(function(k){ return caches.delete(k); }));
    await self.clients.claim();
  })());
});

// 页面首屏完成后，后台把已加载的页面、底图和图标放进缓存
self.addEventListener("message", function(event){
  const data = event.data;
  if(!data || data.type !== "PRECACHE" || !Array.isArray(data.urls)) return;
  event.waitUntil((async function(){
    const cache = await caches.open(CACHE_NAME);
    for(const raw of data.urls){
      try{
        const url = new URL(raw, SCOPE_URL);
        if(!isInScope(url) || isBypassed(url)) continue;
        const key = isMapPage(url) ? PAGE_URL : url.href;
        if(await cache.match(key)) continue;
        const res = await fetch(url.href);
        if(res && res.ok) await cache.put(key, res.clone());
      }catch(err){}
    }
  })());
});

self.addEventListener("fetch", function(event){
  const request = event.request;
  if(request.method !== "GET") return;
  let url;
  try{ url = new URL(request.url); }catch(err){ return; }
  if(!isInScope(url) || isBypassed(url)) return;
  if(request.mode === "navigate" && !isMapPage(url)) return;
  if(request.headers.has("range")) return;

  const key = (request.mode === "navigate" && isMapPage(url)) ? PAGE_URL : url.href;
  const cachePromise = caches.open(CACHE_NAME);
  const networkPromise = cachePromise.then(function(cache){
    return fetch(request).then(function(res){
      if(res && res.ok && res.type === "basic"){
        // 写缓存失败（如存储空间不足）不影响正常返回网络响应
        return cache.put(key, res.clone()).catch(function(){}).then(function(){ return res; });
      }
      return res;
    });
  });

  // 缓存命中时立即返回，同时后台刷新；没有缓存时等待网络
  event.waitUntil(networkPromise.catch(function(){}));
  event.respondWith((async function(){
    const cache = await cachePromise;
    const cached = await cache.match(key);
    if(cached) return cached;
    const fresh = await networkPromise.catch(function(){ return null; });
    return fresh || new Response("", {status: 503, statusText: "Offline"});
  })());
});
