import { syncProductionSheet, syncStage } from './sheets-sync.mjs';
import { syncProductionEmails } from './production-email-sync.mjs';

// Neither an integration error nor a schedule overlap can change a bank result.
// Report aggregate counts / safe stage labels only, not customers or credentials.
export async function reconcileProduction(config, {order = null} = {}, sheet = syncProductionSheet, emails = syncProductionEmails) {
  const [s, e] = await Promise.allSettled([sheet(config), emails(config, {order})]);
  const spreadsheet = s.status === 'fulfilled' ? { ok: true, count: s.value.count } : { ok: false, stage: syncStage(s.reason) };
  const email = e.status === 'fulfilled' ? { ok: true, ...e.value } : { ok: false, stage: 'email-reconciliation' };
  if (!spreadsheet.ok) console.warn('Production spreadsheet sync:', spreadsheet.stage);
  if (!email.ok) console.warn('Production email reconciliation failed');
  if (email.ok && (email.review || email.sending)) console.warn('Production email jobs require attention:', email.review, email.sending);
  return { spreadsheet, email };
}
export async function scheduleProductionReconciliation(config, order) {
  try {
    const {waitUntil} = await import('@vercel/functions');
    waitUntil(reconcileProduction(config, {order}).catch(() => console.warn('Production reconciliation failed')));
  } catch { console.warn('Production reconciliation could not be scheduled'); }
}
