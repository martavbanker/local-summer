import { testConfig, safeEqual, newOrder, newStatusToken, paymentFields, verifyNotification, validateTestRegistration, TEST_GATEWAY } from '../server/redsys.mjs';
import { redisStore } from '../server/redsys-store.mjs';

function bodyObject(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const raw = String(req.body || '');
  if (raw.length > 30000) throw new Error('Invalid body');
  if (String(req.headers['content-type']).includes('application/json')) return JSON.parse(raw);
  return Object.fromEntries(new URLSearchParams(raw));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const config = testConfig();
  if (!config) return res.status(404).json({ error: 'Test registration unavailable.' });
  const action = req.query.action;
  if (action === 'availability' && req.method === 'GET') return res.status(200).json({ enabled: true });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  const store = redisStore(config);
  if (action === 'notify') {
    let notice;
    try { notice = verifyNotification(bodyObject(req), config); }
    catch { return res.status(400).send('Invalid notification'); }
    try {
      if (!await store.apply(notice)) return res.status(404).send('Unknown order');
      return res.status(200).send('OK');
    } catch { return res.status(503).send('Temporary storage failure'); }
  }
  if (req.headers.origin !== config.origin) return res.status(403).json({ error: 'Invalid origin.' });
  let body;
  try { body = bodyObject(req); } catch { return res.status(400).json({ error: 'Invalid request.' }); }
  if (action === 'start') {
    if (!safeEqual(body.accessCode, config.accessCode)) return res.status(403).json({ error: 'Incorrect test access code.' });
    let registration;
    try { registration = validateTestRegistration(body); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    try {
      const token = newStatusToken();
      for (let attempt = 0; attempt < 4; attempt++) {
        const order = newOrder();
        if (!await store.create(order, { ...registration, token, status: 'pending', createdAt: new Date().toISOString() })) continue;
        return res.status(200).json({ order, token, gateway: TEST_GATEWAY, fields: paymentFields(config, order) });
      }
      return res.status(503).json({ error: 'Could not create test order. Try again.' });
    } catch { return res.status(503).json({ error: 'Test transaction store unavailable.' }); }
  }
  if (action === 'status') {
    if (typeof body.order !== 'string' || !/^\d{12}$/.test(body.order) || typeof body.token !== 'string' || !/^[a-f0-9]{64}$/.test(body.token)) return res.status(400).json({ error: 'Invalid order.' });
    try {
      const record = await store.get(body.order);
      if (!record || !safeEqual(record.token, body.token)) return res.status(404).json({ error: 'Test order not found.' });
      return res.status(200).json({ status: record.status, response: record.response, verifiedAt: record.verifiedAt });
    } catch { return res.status(503).json({ error: 'Test transaction store unavailable.' }); }
  }
  return res.status(404).json({ error: 'Not found.' });
}
