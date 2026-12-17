// Media abstraction: Cloudinary when credentials exist, local /uploads otherwise. Migration script moves local -> Cloudinary.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const db = require('./db');
const cfg = () => ({ cloud: process.env.CLOUDINARY_CLOUD_NAME, key: process.env.CLOUDINARY_API_KEY, secret: process.env.CLOUDINARY_API_SECRET, folder: process.env.CLOUDINARY_FOLDER || 'velviqstone' });
const M = {};
M.configured = () => { const c = cfg(); return !!(c.cloud && c.key && c.secret); };
M.root = path.join(__dirname, '../../public/uploads');
const sign = (params, secret) => crypto.createHash('sha1').update(Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('&') + secret).digest('hex');
M.uploadCloud = async (buffer, { folder = 'media', mime = 'image/jpeg', name = 'file' } = {}) => {
  const c = cfg(); const timestamp = Math.floor(Date.now() / 1000);
  const isVideo = mime.startsWith('video/');
  const params = { folder: `${c.folder}/${folder}`, timestamp };
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type: mime }), name);
  Object.entries(params).forEach(([k, v]) => fd.append(k, v));
  fd.append('api_key', c.key); fd.append('signature', sign(params, c.secret));
  const r = await fetch(`https://api.cloudinary.com/v1_1/${c.cloud}/${isVideo ? 'video' : 'image'}/upload`, { method: 'POST', body: fd });
  const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || 'Cloudinary upload failed');
  return { url: j.secure_url, public_id: j.public_id };
};
M.save = async (file, { folder = 'media', alt = '' } = {}) => {
  const ext = ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4' })[file.mimetype];
  if (!ext) throw new Error('Only JPG, PNG, WebP, GIF images or MP4 video are allowed');
  let out;
  if (M.configured()) out = await M.uploadCloud(file.buffer, { folder, mime: file.mimetype, name: file.originalname });
  else {
    const dir = path.join(M.root, folder); fs.mkdirSync(dir, { recursive: true });
    const fn = crypto.randomBytes(8).toString('hex') + ext; fs.writeFileSync(path.join(dir, fn), file.buffer);
    out = { url: `/uploads/${folder}/${fn}`, public_id: null };
  }
  db.prepare('INSERT INTO media(url,public_id,folder,alt,mime,size) VALUES(?,?,?,?,?,?)').run(out.url, out.public_id, folder, alt, file.mimetype, file.size);
  return out;
};
M.remove = async (url, publicId) => {
  try {
    if (publicId && M.configured()) {
      const c = cfg(); const params = { public_id: publicId, timestamp: Math.floor(Date.now() / 1000) };
      const fd = new FormData(); Object.entries(params).forEach(([k, v]) => fd.append(k, v)); fd.append('api_key', c.key); fd.append('signature', sign(params, c.secret));
      await fetch(`https://api.cloudinary.com/v1_1/${c.cloud}/${/\/video\/upload\//.test(url || '') ? 'video' : 'image'}/destroy`, { method: 'POST', body: fd });
    } else if (url && url.startsWith('/uploads/') && !url.startsWith('/uploads/seed/')) {
      const p = path.join(M.root, url.replace('/uploads/', '')); if (p.startsWith(M.root) && fs.existsSync(p)) fs.unlinkSync(p);
    }
  } catch (e) { console.error('media remove', e.message); }
  db.prepare('DELETE FROM media WHERE url=?').run(url);
};
M.status = () => {
  const local = db.prepare("SELECT COUNT(*) n FROM product_images WHERE url LIKE '/uploads/%'").get().n + db.prepare("SELECT COUNT(*) n FROM media WHERE url LIKE '/uploads/%'").get().n;
  if (!M.configured()) return { label: 'Cloudinary Not Configured · Local Development Storage Active', ok: false, local };
  return { label: local ? 'Cloudinary Connected · Media Migration Required' : 'Cloudinary Connected · Media Migration Completed', ok: true, local };
};
// Cloudinary delivery transform: f_auto,q_auto + optional width and 4:5 crop
M.img = (url, w, ratio) => {
  if (!url) return '/brand/monogram.png';
  if (/res\.cloudinary\.com\/.+\/(image|video)\/upload\//.test(url)) {
    const t = ['f_auto', 'q_auto']; if (w) t.push('w_' + w); if (ratio) t.push('ar_' + ratio, 'c_fill', 'g_auto');
    return url.replace('/upload/', '/upload/' + t.join(',') + '/');
  }
  return url;
};
M.migrate = async (log = console.log) => {
  if (!M.configured()) throw new Error('Cloudinary credentials are not set in the environment');
  const stats = { uploaded: 0, skipped: 0, failed: 0 }; const cache = {};
  const handle = async (table, id, url, folder) => {
    if (!url || !url.startsWith('/uploads/')) { stats.skipped++; return; }
    const p = path.join(M.root, url.replace('/uploads/', ''));
    if (!fs.existsSync(p)) { log('missing file', url); stats.failed++; return; }
    try {
      if (!cache[url]) { const ext = path.extname(p).slice(1); const mime = ext === 'jpg' ? 'image/jpeg' : 'image/' + ext; cache[url] = await M.uploadCloud(fs.readFileSync(p), { folder, mime, name: path.basename(p) }); }
      const o = cache[url];
      if (table === 'product_images') db.prepare('UPDATE product_images SET url=?,public_id=? WHERE id=?').run(o.url, o.public_id, id);
      else if (table === 'media') db.prepare('UPDATE media SET url=?,public_id=? WHERE id=?').run(o.url, o.public_id, id);
      else db.prepare(`UPDATE ${table} SET image=? WHERE id=?`).run(o.url, id);
      stats.uploaded++; log('uploaded', url, '->', o.url);
    } catch (e) { stats.failed++; log('failed', url, e.message); }
  };
  for (const r of db.prepare("SELECT id,url FROM product_images WHERE url LIKE '/uploads/%'").all()) await handle('product_images', r.id, r.url, 'products');
  for (const t of ['categories', 'collections', 'home_sections', 'blog_posts']) for (const r of db.prepare(`SELECT id,image url FROM ${t} WHERE image LIKE '/uploads/%'`).all()) await handle(t, r.id, r.url, t === 'home_sections' ? 'homepage' : t);
  for (const r of db.prepare("SELECT id,url FROM media WHERE url LIKE '/uploads/%'").all()) await handle('media', r.id, r.url, 'media');
  return stats;
};
module.exports = M;
