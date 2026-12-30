import { safeEqual } from '../server/redsys.mjs';
import { productionConfig } from '../server/redsys-production.mjs';
import { reconcileTrial } from '../server/trial-reconcile.mjs';
import { reconcileProduction } from '../server/production-reconcile.mjs';

export function createReconcileHandler(run = reconcileProduction, getConfig = productionConfig, getSecret = () => process.env.CRON_SECRET) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const config = getConfig();
    if (!config) return res.status(404).json({error: 'Unavailable'});
    if (req.method !== 'GET') return res.status(405).json({error: 'Method not allowed'});
    const secret = getSecret();
    if (typeof secret !== 'string' || secret.length < 32 || !safeEqual(req.headers.authorization, 'Bearer ' + secret)) return res.status(401).json({error: 'Unauthorized'});
    try {
      const report = await run(config);
      return res.status(report.spreadsheet.ok && report.email.ok && report.trial?.ok !== false ? 200 : 503).json(report);
    } catch { return res.status(503).json({error: 'Reconciliation unavailable'}); }
  };
}
export default createReconcileHandler(async config => {
  const [normal, trial] = await Promise.allSettled([reconcileProduction(config), reconcileTrial(config)]);
  const report = normal.status === 'fulfilled' ? normal.value : {spreadsheet:{ok:false}, email:{ok:false}};
  return {...report, trial:trial.status === 'fulfilled' ? trial.value : {ok:false}};
});
