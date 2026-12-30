import { testConfig, safeEqual, newOrder, testStatusToken, paymentFields, verifyNotification, validateTestRegistration, TEST_GATEWAY } from '../server/redsys.mjs';
import { openNeonStore } from '../server/neon-store.mjs';
import { scheduleTestEmails, syncTestEmails } from '../server/email-sync.mjs';
import { scheduleTestSheet, syncTestSheet, syncStage } from '../server/sheets-sync.mjs';

function bodyObject(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const raw = String(req.body || '');
  if (raw.length > 30000) throw new Error('Invalid body');
  if (String(req.headers['content-type']).includes('application/json')) return JSON.parse(raw);
  return Object.fromEntries(new URLSearchParams(raw));
}

export function createHandler(openStore = openNeonStore, syncSheet = syncTestSheet, scheduleSheet = scheduleTestSheet, syncEmails = syncTestEmails, scheduleEmails = scheduleTestEmails) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const config = testConfig();
    if (!config) return res.status(404).json({ error: 'Test registration unavailable.' });
    const action = req.query.action;
    if (action === 'availability' && req.method === 'GET') return res.status(200).json({ enabled: true });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

    if (action === 'notify') {
      let notice;
      try { notice = verifyNotification(bodyObject(req), config); }
      catch { return res.status(400).send('Invalid notification'); }
      try {
        const store = await openStore(config);
        if (!await store.apply(notice)) return res.status(404).send('Unknown order');
        if (notice.status === 'approved') {
          try { await scheduleSheet(config); } catch { /* Payment has already been verified and saved. */ }
          try { await scheduleEmails(config, notice.order); } catch { /* Email failure never invalidates a verified payment. */ }
        }
        return res.status(200).send('OK');
      } catch { return res.status(503).send('Temporary storage failure'); }
    }
    if (req.headers.origin !== config.origin) return res.status(403).json({ error: 'Invalid origin.' });
    let body;
    try { body = bodyObject(req); } catch { return res.status(400).json({ error: 'Invalid request.' }); }
    if (action === 'sync-sheet') {
      if (!safeEqual(body?.accessCode, config.accessCode)) return res.status(403).json({ error: 'Incorrect test access code.' });
      try { return res.status(200).json(await syncSheet(config)); }
      catch (error) { return res.status(503).json({ error: 'Test spreadsheet sync unavailable (' + syncStage(error) + ').' }); }
    }
    if (action === 'send-demo-emails' || action === 'sync-emails') {
      if (!safeEqual(body?.accessCode, config.accessCode)) return res.status(403).json({ error: 'Incorrect test access code.' });
      try { return res.status(200).json(await syncEmails(config, { demo: action === 'send-demo-emails' })); }
      catch { return res.status(503).json({ error: 'Test email service unavailable. Check the email configuration and outbox migration.' }); }
    }
    if (action === 'start') {
      if (!safeEqual(body.accessCode, config.accessCode)) return res.status(403).json({ error: 'Incorrect test access code.' });
      let registration;
      try { registration = validateTestRegistration(body); }
      catch (error) { return res.status(400).json({ error: error.message }); }
      try {
        const store = await openStore(config);
        for (let attempt = 0; attempt < 4; attempt++) {
          const order = newOrder();
          const token = testStatusToken(config, order);
          const fields = paymentFields(config, order);
          if (!await store.create(order, registration)) continue;
          return res.status(200).json({ order, token, gateway: TEST_GATEWAY, fields });
        }
        return res.status(503).json({ error: 'Could not create test order. Try again.' });
      } catch { return res.status(503).json({ error: 'Test transaction store unavailable.' }); }
    }
    if (action === 'status') {
      if (typeof body.order !== 'string' || !/^\d{12}$/.test(body.order) || typeof body.token !== 'string' || !/^[a-f0-9]{64}$/.test(body.token)) return res.status(400).json({ error: 'Invalid order.' });
      try {
        if (!safeEqual(testStatusToken(config, body.order), body.token)) return res.status(404).json({ error: 'Test order not found.' });
        const store = await openStore(config);
        const record = await store.get(body.order);
        if (!record) return res.status(404).json({ error: 'Test order not found.' });
        return res.status(200).json({ status: record.status, response: record.response, verifiedAt: record.verifiedAt });
      } catch { return res.status(503).json({ error: 'Test transaction store unavailable.' }); }
    }
    return res.status(404).json({ error: 'Not found.' });
  }
}

export default createHandler();
