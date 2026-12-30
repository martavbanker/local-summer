import {safeEqual} from '../server/redsys.mjs';
import {PRODUCTION_GATEWAY} from '../server/redsys-production.mjs';
import {trialConfig, trialHash, trialFields, verifyTrialNotice, newTrialOrder, trialStore, trialQuery} from '../server/redsys-trial.mjs';
import {scheduleTrial} from '../server/trial-reconcile.mjs';
function parse(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const raw = String(req.body || '');
  if (raw.length > 30000) throw Error('Invalid body');
  return String(req.headers['content-type']).includes('application/json') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
}
export function createTrialHandler({getConfig = trialConfig, open = async config => trialStore(await trialQuery(config)), schedule = scheduleTrial} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
    const config = getConfig();
    if (!config) return res.status(404).json({error:'Unavailable'});
    if (req.method !== 'POST') return res.status(405).json({error:'Method not allowed'});
    const action = req.query.action;
    if (action === 'notify') {
      let notice;
      try { notice = verifyTrialNotice(parse(req), config); } catch { return res.status(400).send('Invalid notification'); }
      try {
        if (!await (await open(config)).apply(notice)) return res.status(404).send('Unknown order');
        if (notice.status === 'approved') { try { await schedule(config); } catch {} }
        return res.status(200).send('OK');
      } catch { return res.status(503).send('Temporary storage failure'); }
    }
    if (req.headers.origin !== config.origin) return res.status(403).json({error:'Invalid origin'});
    let body;
    try {body = parse(req); trialHash(body?.token);} catch {return res.status(400).json({error:'Invalid reference'});}
    if (action === 'status') {
      try { const row = await (await open(config)).get(body.token); return row ? res.status(200).json(row) : res.status(404).json({error:'No trial found. Do not retry if you attempted payment.'}); }
      catch {return res.status(503).json({error:'Status unavailable; check the merchant portal.'});}
    }
    if (action !== 'start') return res.status(404).json({error:'Unavailable'});
    if (!config.trialEnabled || !safeEqual(body.accessCode, config.accessCode) || body.acceptRealCharge !== true) return res.status(403).json({error:'Trial unavailable or invalid access code.'});
    try {
      const order = newTrialOrder();
      const fields = trialFields(config, order);
      if (!await (await open(config)).reserve(body.token, order)) return res.status(409).json({error:'Trial already reserved or unavailable. Check status and the merchant portal; do not retry.'});
      return res.status(200).json({order, gateway:PRODUCTION_GATEWAY, fields});
    } catch {return res.status(503).json({error:'Unable to verify trial creation. Check status before taking further action.'});}
  };
}
export default createTrialHandler();
