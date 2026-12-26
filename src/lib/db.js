const Database = require('./sqlite');
const path = require('path');
const fs = require('fs');
const dir = process.env.DATA_DIR || path.join(__dirname, '../../data');
fs.mkdirSync(dir, { recursive: true });
const db = new Database(path.join(dir, process.env.DB_FILE || 'velviqstone.db'));
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');   // WAL + NORMAL is safe and far faster than FULL (no fsync on every write)
db.pragma('temp_store = MEMORY');
db.pragma('cache_size = -32000');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS sessions(sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT, email TEXT UNIQUE COLLATE NOCASE, phone TEXT, password_hash TEXT,
 role TEXT DEFAULT 'customer', status TEXT DEFAULT 'active', verified INTEGER DEFAULT 0, verify_token TEXT, reset_token TEXT, reset_expires INTEGER,
 marketing INTEGER DEFAULT 0, tags TEXT, notes TEXT, cart_json TEXT, delete_requested INTEGER DEFAULT 0, last_login TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS addresses(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, label TEXT, name TEXT, phone TEXT,
 line1 TEXT, line2 TEXT, landmark TEXT, city TEXT, state TEXT, pincode TEXT, is_default INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY, slug TEXT UNIQUE, name TEXT, description TEXT, image TEXT, sort INTEGER DEFAULT 0, active INTEGER DEFAULT 1, seo_title TEXT, seo_desc TEXT);
CREATE TABLE IF NOT EXISTS collections(id INTEGER PRIMARY KEY, slug TEXT UNIQUE, name TEXT, description TEXT, image TEXT, sort INTEGER DEFAULT 0, active INTEGER DEFAULT 1, seo_title TEXT, seo_desc TEXT);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, slug TEXT UNIQUE, name TEXT NOT NULL, sku TEXT UNIQUE, category_id INTEGER, collection_id INTEGER, subcategory TEXT,
 short_desc TEXT, description TEXT, mrp INTEGER DEFAULT 0, price INTEGER DEFAULT 0, cost_price INTEGER DEFAULT 0, stock INTEGER DEFAULT 0, low_stock INTEGER DEFAULT 3, track_stock INTEGER DEFAULT 1,
 status TEXT DEFAULT 'draft', badge TEXT, colour TEXT, occasions TEXT, tags TEXT, specs TEXT, care TEXT, hsn TEXT, tax_rate REAL DEFAULT 0, returnable INTEGER DEFAULT 1,
 seo_title TEXT, seo_desc TEXT, is_new INTEGER DEFAULT 0, is_best INTEGER DEFAULT 0, is_trending INTEGER DEFAULT 0, is_featured INTEGER DEFAULT 0, sold INTEGER DEFAULT 0,
 publish_at TEXT, video TEXT, related TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_products_cat ON products(category_id, status);
CREATE TABLE IF NOT EXISTS product_images(id INTEGER PRIMARY KEY, product_id INTEGER REFERENCES products(id) ON DELETE CASCADE, url TEXT, public_id TEXT, alt TEXT, sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS variants(id INTEGER PRIMARY KEY, product_id INTEGER REFERENCES products(id) ON DELETE CASCADE, label TEXT, sku TEXT, price INTEGER, mrp INTEGER, stock INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS wishlist(user_id INTEGER, product_id INTEGER, PRIMARY KEY(user_id, product_id));
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, ref TEXT UNIQUE, user_id INTEGER, name TEXT, email TEXT, phone TEXT, alt_phone TEXT, address TEXT, items TEXT,
 subtotal INTEGER, discount INTEGER DEFAULT 0, shipping INTEGER DEFAULT 0, tax INTEGER DEFAULT 0, total INTEGER, coupon TEXT, channel TEXT DEFAULT 'web', payment_method TEXT,
 payment_status TEXT DEFAULT 'unpaid', status TEXT DEFAULT 'pending_payment', notes TEXT, admin_notes TEXT, courier TEXT, tracking_no TEXT, tracking_url TEXT,
 rzp_order_id TEXT, rzp_payment_id TEXT, refunded INTEGER DEFAULT 0, delivered_at TEXT, stock_released INTEGER DEFAULT 0,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE TABLE IF NOT EXISTS order_events(id INTEGER PRIMARY KEY, order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE, status TEXT, note TEXT, visible INTEGER DEFAULT 1, actor TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, order_id INTEGER, rzp_order_id TEXT, rzp_payment_id TEXT, event_id TEXT UNIQUE, status TEXT, amount INTEGER, method TEXT, raw TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS refunds(id INTEGER PRIMARY KEY, order_id INTEGER, rzp_refund_id TEXT, amount INTEGER, status TEXT, reason TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS coupons(id INTEGER PRIMARY KEY, code TEXT UNIQUE COLLATE NOCASE, description TEXT, type TEXT DEFAULT 'percent', value REAL DEFAULT 0, min_order INTEGER DEFAULT 0, max_discount INTEGER DEFAULT 0,
 starts_at TEXT, ends_at TEXT, usage_limit INTEGER DEFAULT 0, per_user INTEGER DEFAULT 0, first_order INTEGER DEFAULT 0, category_id INTEGER, automatic INTEGER DEFAULT 0, active INTEGER DEFAULT 0, used INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS coupon_usage(id INTEGER PRIMARY KEY, coupon_id INTEGER, order_id INTEGER, user_id INTEGER, email TEXT);
CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, product_id INTEGER, user_id INTEGER, name TEXT, rating INTEGER, title TEXT, body TEXT, images TEXT, verified INTEGER DEFAULT 0, status TEXT DEFAULT 'pending', reply TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS returns(id INTEGER PRIMARY KEY, order_id INTEGER, user_id INTEGER, reason TEXT, details TEXT, status TEXT DEFAULT 'requested', refund_amount INTEGER DEFAULT 0, admin_note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY, ref TEXT, name TEXT, email TEXT, phone TEXT, order_ref TEXT, subject TEXT, message TEXT, status TEXT DEFAULT 'open', reply TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS grievances(id INTEGER PRIMARY KEY, ref TEXT, name TEXT, email TEXT, phone TEXT, order_ref TEXT, details TEXT, status TEXT DEFAULT 'received', response TEXT, acknowledged_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS subscribers(id INTEGER PRIMARY KEY, email TEXT UNIQUE COLLATE NOCASE, consent INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS pages(id INTEGER PRIMARY KEY, slug TEXT UNIQUE, title TEXT, content TEXT, seo_title TEXT, seo_desc TEXT, status TEXT DEFAULT 'published', system INTEGER DEFAULT 0, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS page_revisions(id INTEGER PRIMARY KEY, page_id INTEGER, title TEXT, content TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS home_sections(id INTEGER PRIMARY KEY, type TEXT, sort INTEGER DEFAULT 0, visible INTEGER DEFAULT 1, title TEXT, subtitle TEXT, body TEXT, button_text TEXT, button_link TEXT, image TEXT, extra TEXT);
CREATE TABLE IF NOT EXISTS blog_posts(id INTEGER PRIMARY KEY, slug TEXT UNIQUE, title TEXT, excerpt TEXT, content TEXT, image TEXT, author TEXT, category TEXT, tags TEXT, status TEXT DEFAULT 'published', published_at TEXT DEFAULT CURRENT_TIMESTAMP, seo_title TEXT, seo_desc TEXT);
CREATE TABLE IF NOT EXISTS media(id INTEGER PRIMARY KEY, url TEXT, public_id TEXT, folder TEXT, alt TEXT, mime TEXT, size INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS activity_log(id INTEGER PRIMARY KEY, user_id INTEGER, actor TEXT, action TEXT, detail TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS inventory_moves(id INTEGER PRIMARY KEY, product_id INTEGER, variant_id INTEGER, delta INTEGER, reason TEXT, ref TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS search_log(id INTEGER PRIMARY KEY, q TEXT, results INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, type TEXT, path TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);

// ---- passwordless / Google login + Shiprocket (added later; safe to re-run)
db.exec(`CREATE TABLE IF NOT EXISTS login_tokens(id INTEGER PRIMARY KEY, kind TEXT, email TEXT, hash TEXT, expires_at INTEGER, attempts INTEGER DEFAULT 0, used INTEGER DEFAULT 0, ip TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS lt_email ON login_tokens(email, kind); CREATE INDEX IF NOT EXISTS lt_hash ON login_tokens(hash);`);
for (const sql of ['ALTER TABLE users ADD COLUMN google_id TEXT', 'ALTER TABLE users ADD COLUMN avatar TEXT', 'ALTER TABLE orders ADD COLUMN sr_order_id TEXT', 'ALTER TABLE orders ADD COLUMN sr_shipment_id TEXT']) { try { db.exec(sql); } catch (e) { } }
for(const field of ['np_booking TEXT','np_label TEXT','np_state TEXT','np_checked INTEGER']){
  if(!db.prepare('PRAGMA table_info(orders)').all().some(c=>c.name===field.split(' ')[0])) db.exec('ALTER TABLE orders ADD COLUMN '+field);
}
// Keep existing codes public. Welcome grants are recorded once at account creation,
 // including Google signup. A later login never grants a second welcome code.
db.transaction(() => {
  if (!db.prepare('PRAGMA table_info(coupons)').all().some(c=>c.name==='audience'))
    db.exec("ALTER TABLE coupons ADD COLUMN audience TEXT NOT NULL DEFAULT 'public'");
  db.exec(`
    CREATE TABLE IF NOT EXISTS coupon_requests(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      note TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'pending',
      coupon_id INTEGER REFERENCES coupons(id) ON DELETE SET NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, reviewed_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_pending_request ON coupon_requests(user_id) WHERE state='pending';
    CREATE INDEX IF NOT EXISTS coupon_history_lookup ON coupon_usage(coupon_id,user_id);
    CREATE TABLE IF NOT EXISTS coupon_recipients(
      coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY(coupon_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS coupon_switches(scope TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS coupon_exceptions(
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      coupon_id INTEGER NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
      state TEXT NOT NULL CHECK(state IN ('disabled','revoked')), PRIMARY KEY(user_id,coupon_id)
    );
    CREATE TABLE IF NOT EXISTS coupon_events(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code TEXT NOT NULL, action TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS customer_coupon_events ON coupon_events(user_id,id);
    CREATE TABLE IF NOT EXISTS cart_activity(
      id INTEGER PRIMARY KEY, visitor TEXT NOT NULL,user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL,detail TEXT,items TEXT,amount INTEGER,created TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS cart_activity_visitor ON cart_activity(visitor,id);
    CREATE INDEX IF NOT EXISTS cart_activity_age ON cart_activity(created);
    CREATE TABLE IF NOT EXISTS store_alert_config(
      id INTEGER PRIMARY KEY,recipient TEXT DEFAULT '',signup INTEGER DEFAULT 1,checkout INTEGER DEFAULT 1,delay INTEGER DEFAULT 30
    );
    INSERT OR IGNORE INTO store_alert_config(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS store_alerts(
      id INTEGER PRIMARY KEY AUTOINCREMENT,kind TEXT NOT NULL,user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      basket TEXT UNIQUE,email TEXT,details TEXT,updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'Waiting',attempts INTEGER DEFAULT 0,retry_at TEXT
    );
    CREATE INDEX IF NOT EXISTS store_alert_pending ON store_alerts(status,updated);
    CREATE TRIGGER IF NOT EXISTS owner_new_account AFTER INSERT ON users
    WHEN NEW.role='customer' AND (SELECT signup FROM store_alert_config WHERE id=1)=1 BEGIN
      INSERT INTO store_alerts(kind,user_id) VALUES('signup',NEW.id);
    END;
    CREATE TRIGGER IF NOT EXISTS owner_checkout_ordered AFTER INSERT ON orders BEGIN
      DELETE FROM store_alerts WHERE kind='checkout' AND status='Waiting'
        AND (user_id=NEW.user_id OR email=lower(trim(NEW.email)));
    END;
    CREATE TABLE IF NOT EXISTS customer_mail(
      id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,coupon_id INTEGER REFERENCES coupons(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'Queued',created_at TEXT DEFAULT CURRENT_TIMESTAMP,claimed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS service_notices(
      token TEXT PRIMARY KEY,uid INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      author INTEGER REFERENCES users(id) ON DELETE SET NULL,recipient TEXT NOT NULL,
      subject TEXT NOT NULL,body TEXT NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP,
      mail_id INTEGER UNIQUE REFERENCES customer_mail(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS customer_receipts(
      mail_id INTEGER PRIMARY KEY REFERENCES customer_mail(id) ON DELETE CASCADE,
      message_id TEXT,smtp_code TEXT,recipient TEXT,recorded TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS mail_queue_pending ON customer_mail(status,id);
    CREATE INDEX IF NOT EXISTS mail_customer ON customer_mail(user_id,id);
    CREATE TRIGGER IF NOT EXISTS email_new_coupon AFTER INSERT ON coupon_recipients BEGIN
      INSERT INTO customer_mail(user_id,kind,coupon_id)
      SELECT NEW.user_id,'Coupon',id FROM coupons WHERE id=NEW.coupon_id AND audience IN ('welcome','personal') AND active=1;
    END;
    CREATE TRIGGER IF NOT EXISTS coupon_granted AFTER INSERT ON coupon_recipients BEGIN
      INSERT INTO coupon_events(user_id,code,action)
      SELECT NEW.user_id,code,'Assigned' FROM coupons WHERE id=NEW.coupon_id;
    END;
    CREATE TRIGGER IF NOT EXISTS coupon_unassigned AFTER DELETE ON coupon_recipients BEGIN
      INSERT INTO coupon_events(user_id,code,action)
      SELECT OLD.user_id,code,'Removed' FROM coupons WHERE id=OLD.coupon_id AND EXISTS(SELECT 1 FROM users WHERE id=OLD.user_id);
    END;
    DROP TRIGGER IF EXISTS coupon_on_signup;
    CREATE TRIGGER coupon_on_signup AFTER INSERT ON users
    WHEN NEW.role='customer' AND NOT EXISTS
      (SELECT 1 FROM coupon_switches WHERE scope IN ('all','welcome') AND enabled=0) BEGIN
      INSERT INTO coupon_recipients(coupon_id,user_id)
      SELECT id, NEW.id FROM coupons WHERE audience='welcome' AND active=1
        AND (coalesce(starts_at,'')='' OR substr(replace(starts_at,'T',' '),1,16)<=strftime('%Y-%m-%d %H:%M','now'))
        AND (coalesce(ends_at,'')='' OR substr(replace(ends_at,'T',' '),1,16)>=strftime('%Y-%m-%d %H:%M','now'))
        AND (usage_limit=0 OR used<usage_limit);
    END;
  `);
})();

// Live-preview support: inside a preview request every `db.*` call goes to a private in-memory copy, so drafts never touch real data.
const ctx = require('./ctx');
module.exports = new Proxy(db, {
  get(target, prop) {
    if (prop === 'raw') return target;
    const cur = (ctx.getStore() || {}).db || target; const v = cur[prop];
    return typeof v === 'function' ? v.bind(cur) : v;
  }
});
