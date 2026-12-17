const express = require('express'), router = express.Router();
const db = require('../lib/db'), R = require('../lib/razorpay'), Shop = require('../lib/shop');
router.post('/', (req, res) => {
  const raw = req.body; // Buffer (express.raw)
  if (!R.verifyWebhook(raw, req.get('x-razorpay-signature'))) return res.status(400).send('invalid signature');
  let ev; try { ev = JSON.parse(raw.toString('utf8')); } catch (e) { return res.status(400).send('bad json'); }
  const eventId = req.get('x-razorpay-event-id') || `${ev.event}:${ev.payload?.payment?.entity?.id || ev.payload?.refund?.entity?.id || Date.now()}`;
  const pay = ev.payload?.payment?.entity, ref = ev.payload?.refund?.entity;
  try {
    const dup = db.prepare('SELECT 1 FROM payments WHERE event_id=?').get(eventId); if (dup) return res.send('ok (duplicate)'); // idempotent
    const order = pay?.order_id ? db.prepare('SELECT * FROM orders WHERE rzp_order_id=?').get(pay.order_id) : (ref?.payment_id ? db.prepare('SELECT * FROM orders WHERE rzp_payment_id=?').get(ref.payment_id) : null);
    db.prepare('INSERT INTO payments(order_id,rzp_order_id,rzp_payment_id,event_id,status,amount,method,raw) VALUES(?,?,?,?,?,?,?,?)').run(order?.id || null, pay?.order_id || null, pay?.id || ref?.payment_id || null, eventId, ev.event, pay?.amount || ref?.amount || 0, pay?.method || '', raw.toString('utf8').slice(0, 8000));
    if (order) {
      if ((ev.event === 'payment.captured' || ev.event === 'order.paid') && pay && pay.amount === order.total) Shop.markPaid(order.id, pay.id, 'Payment confirmed by Razorpay webhook.');
      else if (ev.event === 'payment.failed') db.prepare('INSERT INTO order_events(order_id,status,note,visible,actor) VALUES(?,?,?,?,?)').run(order.id, order.status, 'Payment attempt failed: ' + (pay?.error_description || 'declined'), 1, 'razorpay');
      else if (ev.event === 'refund.processed' && ref) {
        db.prepare("UPDATE refunds SET status='processed' WHERE rzp_refund_id=?").run(ref.id);
        const total = db.prepare("SELECT IFNULL(SUM(amount),0) s FROM refunds WHERE order_id=? AND status IN ('processed','initiated')").get(order.id).s;
        db.prepare('UPDATE orders SET refunded=? WHERE id=?').run(total, order.id); Shop.setStatus(order.id, total >= order.total ? 'refunded' : 'partially_refunded', 'Refund processed.', 'razorpay');
      }
    }
    res.send('ok');
  } catch (e) { console.error('webhook error', e); res.status(500).send('error'); }
});
module.exports = router;
