// Boots the app on a random port and checks key pages. Run: npm test
process.env.DB_FILE = 'test-' + Date.now() + '.db'; process.env.PORT = 0;
const app = require('../src/server'); const http = require('http');
const srv = http.createServer(app).listen(0, async () => {
  const base = 'http://127.0.0.1:' + srv.address().port; let fail = 0;
  const urls = ['/', '/shop', '/new-arrivals', '/best-sellers', '/trending', '/offers', '/collections', '/collections/necklace-sets', '/category/earrings', '/occasions', '/occasions?o=Festive%20Looks', '/gift-guide', '/search?q=jhumka', '/product/butterfly-necklace', '/cart', '/checkout', '/pages/about', '/pages/contact', '/pages/faq', '/pages/size-guide', '/pages/terms', '/pages/privacy', '/pages/shipping', '/pages/returns', '/grievance', '/blog', '/blog/how-to-layer-necklaces', '/track-order', '/wishlist', '/account/login', '/account/register', '/admin/login', '/sitemap.xml', '/robots.txt', '/feed/products.xml', '/api/search?q=pearl', '/nope'];
  for (const u of urls) { const r = await fetch(base + u, { redirect: 'manual' }); const ok = u === '/nope' ? r.status === 404 : (u === '/checkout' ? [200, 302].includes(r.status) : r.status === 200 || (u === '/admin/login' && r.status === 302)); if (!ok) { fail++; console.log('FAIL', r.status, u); } }
  console.log(fail ? fail + ' failures' : 'All ' + urls.length + ' pages OK'); srv.close(); process.exit(fail ? 1 : 0);
});
