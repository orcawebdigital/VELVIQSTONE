const crypto = require('crypto');
const db = require('./db');
const S = require('./settings');
const U = {};
U.rupees = p => '₹' + (Math.round(p || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
U.toPaise = v => Math.round(parseFloat(String(v || '0').replace(/[^0-9.]/g, '') || '0') * 100);
U.slug = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'item';
U.uniqueSlug = (table, base, id) => { let s = U.slug(base), n = 1, t = s; while (db.prepare(`SELECT id FROM ${table} WHERE slug=? AND id IS NOT ?`).get(t, id || null)) t = s + '-' + (++n); return t; };
U.pct = (mrp, price) => mrp > price && mrp > 0 ? Math.round((mrp - price) * 100 / mrp) : 0;
U.token = (n = 24) => crypto.randomBytes(n).toString('hex');
U.ref = prefix => prefix + '-' + new Date().toISOString().slice(2, 10).replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
U.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Allow-list style sanitiser for admin-authored rich text (no scripts, iframes, inline handlers, javascript: urls)
U.clean = html => String(html || '')
  .replace(/<\s*(script|style|iframe|object|embed|link|meta|form|base)[\s\S]*?(<\s*\/\s*\1\s*>|$)/gi, '')
  .replace(/<\s*(script|style|iframe|object|embed|link|meta|form|base)[^>]*>/gi, '')
  .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/(href|src|xlink:href)\s*=\s*("|')\s*(javascript|data|vbscript):[^"']*\2/gi, '$1=$2#$2');
U.log = (req, action, detail) => { try { db.prepare('INSERT INTO activity_log(user_id,actor,action,detail) VALUES(?,?,?,?)').run(req?.user?.id || null, req?.user?.email || 'system', action, String(detail || '').slice(0, 500)); } catch (e) { } };
U.csv = rows => rows.map(r => r.map(v => { v = v == null ? '' : String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\n');
U.parseCsv = text => { const rows = []; let row = [], v = '', q = false; for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += c; } else if (c === '"') q = true; else if (c === ',') { row.push(v); v = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(v); rows.push(row); row = []; v = ''; } else v += c; } if (v || row.length) { row.push(v); rows.push(row); } return rows.filter(r => r.some(x => x.trim())); };
U.waLink = (text, number) => `https://wa.me/${String(number || S('whatsapp')).replace(/\D/g, '')}?text=${encodeURIComponent(text || '')}`;
U.states = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Chandigarh', 'Puducherry', 'Andaman and Nicobar Islands', 'Dadra and Nagar Haveli and Daman and Diu', 'Lakshadweep'];
U.orderStatuses = ['pending_payment', 'pending_confirmation', 'confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'return_requested', 'return_approved', 'return_rejected', 'returned', 'refund_pending', 'partially_refunded', 'refunded'];
U.statusLabel = s => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
// mail (SMTP optional)
let transport;
U.mail = async (to, subject, html, info={}) => {
  if (!process.env.SMTP_HOST) { console.log(`[mail skipped: SMTP not configured] to=${to} subject=${subject}`); return false; }
  try {
    transport = transport || require('nodemailer').createTransport({ host: process.env.SMTP_HOST, port: +process.env.SMTP_PORT || 587, secure: +process.env.SMTP_PORT === 465, auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined });
    const receipt=await transport.sendMail({ text:info.text||undefined,from: `"${process.env.SMTP_FROM_NAME || 'VELVIQSTONE'}" <${process.env.SMTP_FROM_EMAIL || S('email')}>`, to, subject, html });
    info.messageId=receipt.messageId;
    info.reply=String(receipt.response||'').match(/^\d{3}/)?.[0]||'';
    if(!receipt.accepted?.length||receipt.rejected?.length){info.code='Recipient not accepted';return false;}
    return true;
  } catch (e) {
    info.code=[e.code,e.responseCode].filter(v=>v&&/^[A-Z0-9_]{2,30}$/.test(String(v))).join(' ');
    console.error('mail error',info.code||'unknown');return false;
  }
};
U.smtpOn = () => !!process.env.SMTP_HOST;
U.trackingUrl = value=>{
  try{const url=new URL(value);return url.protocol==='https:'&&url.hostname.includes('.')&&!url.username&&!url.password?url.href:''}catch{return ''}
};
module.exports = U;
