const db = require('./db'), ctx = require('./ctx');
const DEFAULTS = {
  brand_name: 'VELVIQSTONE', tagline: 'Elegance in Every Detail.', business_type: 'Artificial & Fashion Jewellery', legal_name: '', gstin: '', pan: '',
  email: 'velviqstone@gmail.com', phone: '+916265807575', phone_display: '+91 62658 07575', whatsapp: '916265807575',
  address: 'Betma, Madhya Pradesh, India', pincode: '', support_hours: 'Monday to Saturday, 10:00 AM to 7:00 PM IST',
  grievance_name: '', grievance_designation: '', grievance_email: 'velviqstone@gmail.com', grievance_phone: '+91 62658 07575',
  instagram_url: '', facebook_url: '', youtube_url: '',
  logo_url: '/brand/logo.png', monogram_url: '/brand/monogram.png', og_image: '/brand/og-image.jpg',
  announcements: 'Discover Your Next Statement Piece.\nExplore the Latest VELVIQSTONE Collection.\nA Little Luxury for Every Occasion.\nYour Signature Style Starts Here.',
  free_shipping_notice: '1',
  nav: 'Home | /\nShop | /shop\nCollections | /collections\nOffers | /offers\nAbout | /pages/about\nContact | /pages/contact\nNew Arrivals | /new-arrivals\nBest Sellers | /best-sellers\nEarrings | /category/earrings\nNecklaces | /category/necklaces\nBracelets | /category/bracelets', nav_visible: '6',
  shipping_flat: '59', free_ship_min: '999', processing_time: '1–3 business days', delivery_time: '4–7 business days',
  np_weight:'300',np_length:'12',np_width:'10',np_height:'4',np_enabled:'0',sr_enabled:'1',cod_enabled: '1', cod_fee: '0', guest_checkout: '1', registration_open: '1', razorpay_mode: 'test', razorpay_enabled: '1', whatsapp_enabled: '1', whatsapp_float: '1',
  return_window: '7', refund_timeline: '5–7 business days', gst_enabled: '0', tax_note: 'Inclusive of applicable taxes',
  wa_support_msg: 'Hello VELVIQSTONE! I would like to know more about your jewellery collections. Please assist me.',
  wa_order_msg: 'Hello VELVIQSTONE!\n\nI would like to place the following order:\n\nOrder Reference: {ref}\n\nCustomer Name: {name}\n\nContact Number: {phone}\n\nProducts:\n\n{items}\n\nSubtotal: ₹{subtotal}\n\nCoupon Discount: ₹{discount}\n\nShipping Charges: ₹{shipping}\n\nTotal Order Amount: ₹{total}\n\nDelivery Address:\n\n{address}\n\nPayment Preference: {payment}\n\nPlease confirm my order and share the next steps.\n\nThank you!',
  c_ink: '#060B24', c_velvet: '#0A1544', c_wine: '#16286B', c_gold: '#D4A63A', c_gold2: '#C89020', c_ivory: '#FBF8F1', c_beige: '#EDE4D2', c_navy: '#0A1860',
  font_head: 'Cormorant Garamond', font_body: 'Manrope', animations: '1', anim_speed: '1',
  bg_mode: 'video', bg_video: '/media/bg/silk.mp4', bg_poster: '/media/bg/silk-poster.webp', bg_dim: '0.12', bg_scroll_fx: '1', login_google: '1', google_client_id: '', google_client_secret: '', sr_pickup: 'Primary', sr_weight: '0.3', sr_length: '12', sr_breadth: '10', sr_height: '4', hero_video_on: '1', hero_video: '/media/hero/hero.mp4', hero_video_mobile: '/media/hero/hero-720.mp4', hero_poster: '/media/hero/hero-poster.webp', hero_dim: '0.5', reel1_video: '/media/reels/reel1.mp4', reel1_poster: '/media/reels/reel1.webp', reel2_video: '/media/reels/reel2.mp4', reel2_poster: '/media/reels/reel2.webp', reel3_video: '/media/reels/reel3.mp4', reel3_poster: '/media/reels/reel3.webp', reel4_video: '/media/reels/reel4.mp4', reel4_poster: '/media/reels/reel4.webp',
  seo_title: 'VELVIQSTONE | Artificial Jewellery & Fashion Accessories Online',
  seo_desc: 'Shop VELVIQSTONE artificial jewellery online: elegant earrings, jhumkas, necklace sets, pendants and bracelets for everyday style and special occasions.',
  ga_id: '', pixel_id: '', maintenance: '0', popup_enabled: '0', popup_title: '', popup_text: '', popup_link: '',
  order_prefix: 'VS', reservation_minutes: '30'
};
let cache = null;
function load() { cache = {}; for (const r of db.prepare('SELECT key,value FROM settings').all()) cache[r.key] = r.value; }
function S(k) { const st = ctx.getStore(); if (st && st.settings && Object.prototype.hasOwnProperty.call(st.settings, k)) return st.settings[k]; 
  // All workers need the same current shipping settings and webhook timestamps.
  if(k.startsWith('np_')){
    const row=db.prepare('SELECT value FROM settings WHERE key=?').get(k);
    return row?.value ?? DEFAULTS[k] ?? '';
  }
  if (!cache) load(); return cache[k] !== undefined ? cache[k] : (DEFAULTS[k] !== undefined ? DEFAULTS[k] : ''); }
S.set = (k, v) => { db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v ?? '')); if (!cache) load(); cache[k] = String(v ?? ''); };
S.all = () => { const o = {}; for (const k of Object.keys(DEFAULTS)) o[k] = S(k); return o; };
S.defaults = DEFAULTS;
S.lines = k => S(k).split('\n').map(s => s.trim()).filter(Boolean);
module.exports = S;
