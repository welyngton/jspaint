// Service worker: deixa o Paint funcionando offline.
// Estratégia "rede primeiro": sempre tenta a versão mais nova e usa o cache só sem conexão.
const CACHE = "paint-v1";
const SHELL = ["./", "index.html", "manifest.webmanifest", "app/styles.css", "app/main.js", "app/icons.js", "app/shapes.js", "app/imaging.js", "app/storage.js", "app/icon.svg"];

self.addEventListener("install", (e) => {
	e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
	e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
	const url = new URL(e.request.url);
	if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/classic/")) return;
	e.respondWith(
		fetch(e.request)
			.then((res) => {
				if (res.ok) {
					const copy = res.clone();
					caches.open(CACHE).then((c) => c.put(e.request, copy));
				}
				return res;
			})
			.catch(() => caches.match(e.request).then((r) => r || caches.match("index.html")))
	);
});
