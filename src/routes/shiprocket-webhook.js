// Shiprocket tracking webhook: add this URL in Shiprocket -> Settings -> API -> Webhooks and set a token in both places.
const express = require('express'), router = express.Router();
const db = require('../lib/db'), Shop = require('../lib/shop'), SR = require('../lib/shiprocket'), Auth = require('../lib/auth');
router.post('/', express.json({ limit: '1mb' }), (req, res) => {
  const want = process.env.SHIPROCKET_WEBHOOK_TOKEN || '';
  if (!want || !Auth.safeEq(req.get('x-api-key') || '', want)) return res.status(401).send('unauthorized');
  const b = req.body || {}, awb = String(b.awb || b.awb_code || ''), status = b.current_status || b.shipment_status || '';
  if (!awb) return res.send('ok');
  const o = db.prepare('SELECT * FROM orders WHERE tracking_no=?').get(awb); if (!o) return res.send('ok (unknown awb)');
  const next = SR.mapStatus(status);
  if (next && next !== o.status && o.status !== 'delivered' && o.status !== 'cancelled') Shop.setStatus(o.id, next, 'Courier update: ' + status, 'shiprocket', 1);
  res.send('ok');
});
module.exports = router;
