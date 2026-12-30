import { newOrder } from '../server/redsys.mjs';
import { PRODUCTION_CHECKOUT_READY, PRODUCTION_GATEWAY, productionConfig, productionPaymentFields,
  verifyProductionNotification, validateProductionRegistration, checkoutHash } from '../server/redsys-production.mjs';
import { openProductionStore } from '../server/production-store.mjs';
import {scheduleProductionReconciliation} from '../server/production-reconcile.mjs';

function bodyObject(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const raw = String(req.body || '');
  if (raw.length > 30000) throw Error('Invalid body');
  if (String(req.headers['content-type']).includes('application/json')) return JSON.parse(raw);
  return Object.fromEntries(new URLSearchParams(raw));
}

export function createProductionHandler(openStore = openProductionStore, { ready = PRODUCTION_CHECKOUT_READY, getConfig = productionConfig, schedule = scheduleProductionReconciliation } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const config = getConfig();
    if (!config) return res.status(404).json({ error: 'Registration unavailable.' });
    const action = req.query.action;
    const enabled = ready && config.enabled;
    if (action === 'availability' && req.method === 'GET') {
      if (!enabled) return res.status(200).json({ enabled: false });
      try { return res.status(200).json({ enabled: await (await openStore(config)).availability() }); }
      catch { return res.status(503).json({ enabled: false }); }
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
    // These are intentionally independent of the start flag: outstanding bank
    // notifications and status checks remain valid if registrations are paused.
    if (action === 'notify') {
      let notice;
      try { notice = verifyProductionNotification(bodyObject(req), config); }
      catch { return res.status(400).send('Invalid notification'); }
      try {
        if (!await (await openStore(config)).apply(notice)) return res.status(404).send('Unknown order');
        if (notice.status === 'approved') {
          try { await schedule(config, notice.order); } catch { /* Approval has already committed. Cron will reconcile. */ }
        }
        return res.status(200).send('OK');
      } catch { return res.status(503).send('Temporary storage failure'); }
    }
    if (req.headers.origin !== config.origin) return res.status(403).json({ error: 'Invalid origin.' });
    if (action !== 'start' && action !== 'status') return res.status(404).json({ error: 'Not found.' });
    if (action === 'start' && !enabled) return res.status(403).json({ error: 'Registration is currently closed.' });
    let body;
    try { body = bodyObject(req); checkoutHash(body?.token); }
    catch { return res.status(400).json({ error: 'Invalid checkout reference.' }); }
    if (action === 'status') {
      try {
        const record = await (await openStore(config)).get(body.token);
        if (!record) return res.status(404).json({ error: 'No checkout found. Contact us if you attempted a payment.' });
        return res.status(200).json({ order: record.order, status: record.status });
      } catch { return res.status(503).json({ error: 'Unable to verify payment status. Please contact us before retrying.' }); }
    }
    let registration;
    try { registration = validateProductionRegistration(body); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    try {
      const order = newOrder();
      const fields = productionPaymentFields(config, order);
      const result = await (await openStore(config)).reserve(body.token, order, registration);
      if (result.result === 'closed' || result.result === 'full') return res.status(409).json({ error: 'Registration is currently unavailable. Please join the waitlist.' });
      if (result.result === 'duplicate') return res.status(409).json({ error: 'We could not start a new registration. Please contact info@alocalsummer.com for help.' });
      if (result.result === 'existing') return res.status(200).json({ existing: true, order: result.order_reference });
      if (result.order_reference !== order) throw Error('Unexpected order');
      return res.status(200).json({ order, gateway: PRODUCTION_GATEWAY, fields });
    } catch { return res.status(503).json({ error: 'Unable to confirm that checkout started. Please check the status before trying again.' }); }
  };
}
export default createProductionHandler();
