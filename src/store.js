// Documents are kept in this browser only (IndexedDB). The database keeps its first name so existing drafts stay available.
const open = new Promise((ok, no) => {
  const r = indexedDB.open('galley', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
open.catch(() => {});
async function tx(mode, fn) {
  const db = await open;
  return new Promise((ok, no) => {
    const t = db.transaction('docs', mode);
    const req = fn(t.objectStore('docs'));
    t.oncomplete = () => ok(req.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
export const all = async () => (await tx('readonly', (s) => s.getAll())).sort((a, b) => b.updated - a.updated);
export const put = (doc) => tx('readwrite', (s) => s.put(doc));
export const remove = (id) => tx('readwrite', (s) => s.delete(id));
