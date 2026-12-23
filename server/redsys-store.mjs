import { RECORD_TTL } from './redsys.mjs';

const key = (order) => `als:redsys:test:${order}`;
export function redisStore(config, fetcher = fetch) {
  async function command(...args) {
    const response = await fetcher(config.redisUrl, {
      method: 'POST', headers: { Authorization: `Bearer ${config.redisToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args), signal: AbortSignal.timeout(8000), cache: 'no-store',
    });
    if (!response.ok) throw new Error('Transaction store unavailable');
    const result = await response.json();
    if (result.error) throw new Error('Transaction store error');
    return result.result;
  }
  return {
    async create(order, record) { return await command('SET', key(order), JSON.stringify(record), 'NX', 'EX', RECORD_TTL) === 'OK'; },
    async get(order) { const result = await command('GET', key(order)); return result ? JSON.parse(result) : null; },
    async apply(notification) {
      // Atomic and idempotent. Never downgrade an already verified approval.
      const script = `local raw = redis.call('GET', KEYS[1]); if not raw then return 0 end;
        local record = cjson.decode(raw); if record.status == 'approved' then return 1 end;
        if record.status == ARGV[1] and record.response == ARGV[2] then return 1 end;
        record.status = ARGV[1]; record.response = ARGV[2]; record.verifiedAt = ARGV[3];
        redis.call('SET', KEYS[1], cjson.encode(record), 'KEEPTTL'); return 1`;
      return await command('EVAL', script, 1, key(notification.order), notification.status,
        notification.response, new Date().toISOString()) === 1;
    },
  };
}
