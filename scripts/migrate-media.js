// Usage: node scripts/migrate-media.js   (needs CLOUDINARY_* in .env). Uploads local images to Cloudinary and updates the database.
require('dotenv').config();
const M = require('../src/lib/media');
M.migrate(console.log).then(s => { console.log('Done', s); process.exit(s.failed ? 1 : 0); }).catch(e => { console.error(e.message); process.exit(1); });
