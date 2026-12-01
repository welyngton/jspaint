// Salvamento automático no IndexedDB do navegador (nada sai do seu computador).
const DB = "paint-moderno", STORE = "docs";

function open() {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE);
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

async function tx(mode, fn) {
	const db = await open();
	return new Promise((resolve, reject) => {
		const t = db.transaction(STORE, mode);
		const req = fn(t.objectStore(STORE));
		t.oncomplete = () => resolve(req && req.result);
		t.onerror = () => reject(t.error);
	});
}

export async function saveDoc(value) {
	try { await tx("readwrite", (s) => s.put(value, "current")); } catch { /* armazenamento indisponível */ }
}

export async function loadDoc() {
	try { return await tx("readonly", (s) => s.get("current")); } catch { return null; }
}

export function pref(key, fallback) {
	try {
		const v = localStorage.getItem("paint:" + key);
		return v === null ? fallback : JSON.parse(v);
	} catch { return fallback; }
}

export function setPref(key, value) {
	try { localStorage.setItem("paint:" + key, JSON.stringify(value)); } catch { /* ignore */ }
}
