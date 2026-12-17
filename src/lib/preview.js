// Admin live preview: each editor gets a private in-memory copy of the database (+ unsaved setting values).
// The storefront is rendered from that copy when the URL carries ?__pv=<token>; real data is never touched.
const U = require('./util');
const store = new Map(); const TTL = 15 * 60 * 1000;
function close(e) { try { if (e && e.db && e.db.open) e.db.close(); } catch (x) { } }
function sweep() { const now = Date.now(); for (const [k, e] of store) if (e.exp < now) { close(e); store.delete(k); } }
setInterval(sweep, 60 * 1000).unref();
module.exports = {
  put(uid, entry) { sweep(); for (const [k, e] of store) if (e.uid === uid && e.key === entry.key) { setTimeout(() => close(e), 60000).unref(); store.delete(k); } const tok = U.token(8); store.set(tok, { ...entry, uid, exp: Date.now() + TTL }); return tok; },
  get(tok) { const e = store.get(String(tok)); if (!e) return null; e.exp = Date.now() + TTL; return e; }
};
