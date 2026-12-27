import { useEffect, useState, type FormEvent } from 'react';
import { termsUrl, termsVersion, privacyUrl, privacyVersion } from '../registrationConfig';

const inputStyle = 'w-full rounded-lg border border-[#016278]/30 bg-white px-3 py-2 text-sm text-[#132E2D] focus:outline-[#016278]';
const buttonStyle = 'rounded-full bg-[#016278] px-6 py-3 text-xs font-bold uppercase tracking-widest text-white disabled:opacity-50';
const gateway = 'https://sis-t.redsys.es:25443/sis/realizarPago';
const sessionKey = 'als-redsys-test-order';

async function call(action: string, data: unknown) {
  const response = await fetch(`/api/redsys?action=${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Test service unavailable.');
  return result;
}

export function useTestCheckoutAvailable() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/redsys?action=availability', { cache: 'no-store', signal: controller.signal })
      .then(async r => { if (r.ok) setAvailable((await r.json()).enabled === true); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return available;
}

export function TestRegistration() {
  const [children, setChildren] = useState(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const returning = new URLSearchParams(location.search).get('payment') === 'return';
  const [showResult, setShowResult] = useState(returning);
  const [status, setStatus] = useState('pending');
  const [reference, setReference] = useState('');
  const [responseCode, setResponseCode] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!showResult) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    const check = async () => {
      try {
        const saved = JSON.parse(sessionStorage.getItem(sessionKey) || 'null');
        if (!saved) { if (!cancelled) setStatus('missing'); return; }
        if (!cancelled) setReference(saved.order);
        const result = await call('status', saved);
        if (cancelled) return;
        setStatus(result.status); setResponseCode(result.response || '');
        if (result.status === 'pending' && ++attempts < 15) timer = setTimeout(check, 2000);
      } catch { if (!cancelled) setStatus('unavailable'); }
    };
    void check();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [showResult, refresh]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    const data = new FormData(event.currentTarget);
    try {
      const result = await call('start', {
        firstName: data.get('firstName'), lastName: data.get('lastName'), email: data.get('email'),
        adults: Number(data.get('adults')), children, ages: Array.from({ length: children }, (_, i) => Number(data.get(`age${i}`))),
        acceptedTerms: data.get('terms') === 'on', termsVersion,
        acknowledgedPrivacy: data.get('privacy') === 'on', privacyVersion, accessCode: data.get('accessCode'),
      });
      if (result.gateway !== gateway || !result.fields || typeof result.order !== 'string' || typeof result.token !== 'string') throw new Error('Invalid gateway response.');
      sessionStorage.setItem(sessionKey, JSON.stringify({ order: result.order, token: result.token }));
      const form = document.createElement('form');
      form.method = 'POST'; form.action = gateway;
      for (const name of ['Ds_SignatureVersion', 'Ds_MerchantParameters', 'Ds_Signature']) {
        if (typeof result.fields[name] !== 'string') throw new Error('Invalid gateway response.');
        const field = document.createElement('input'); field.type = 'hidden'; field.name = name; field.value = result.fields[name]; form.append(field);
      }
      document.body.append(form); form.submit();
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to start checkout.'); setBusy(false); }
  }

  if (showResult) return <div className="space-y-4 text-left" aria-live="polite">
    <p className="text-xs font-bold uppercase tracking-widest text-[#016278]">Test payment result</p>
    <h3 className="font-serif text-2xl">{status === 'approved' ? 'Test payment verified' : status === 'declined' ? 'Test payment not approved' : status === 'missing' ? 'No test order in this browser' : status === 'unavailable' ? 'Unable to check status' : 'Awaiting payment verification'}</h3>
    {reference && <p className="text-sm">Order: {reference}{responseCode && ` · Response: ${responseCode}`}</p>}
    <p className="text-sm">{status === 'approved' ? 'The signed Redsys test notification was verified. No money was charged and no actual registration was created.' : 'No actual registration has been created. A return from Redsys alone does not confirm payment.'}</p>
    <div className="flex flex-wrap gap-2">
      <button className={buttonStyle} onClick={() => { setStatus('pending'); setRefresh(r => r + 1); }}>Check status</button>
      <button className="text-sm underline" onClick={() => { history.replaceState(null, '', '/register'); setShowResult(false); }}>Start another test</button>
    </div>
  </div>;

  return <form className="space-y-4 text-left" onSubmit={submit}>
    <div className="rounded-lg border border-[#D97757]/50 bg-[#FDFBF7] p-3 text-sm">
      <strong>Internal test only.</strong> Use fictitious family details and an @example.com email. No money will be charged.
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">First name<input name="firstName" className={inputStyle} required maxLength={80} defaultValue="Test" /></label>
      <label className="text-sm">Last name<input name="lastName" className={inputStyle} required maxLength={80} defaultValue="Family" /></label>
    </div>
    <label className="block text-sm">Email address<input name="email" type="email" className={inputStyle} required maxLength={120} defaultValue="test@example.com" /></label>
    <div className="grid gap-3 grid-cols-2">
      <label className="text-sm">Adults<select name="adults" className={inputStyle} defaultValue="2">{Array.from({ length: 10 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
      <label className="text-sm">Children<select className={inputStyle} value={children} onChange={e => setChildren(Number(e.target.value))}>{Array.from({ length: 11 }, (_, i) => <option key={i} value={i}>{i}</option>)}</select></label>
    </div>
    {children > 0 && <div className="grid gap-3 grid-cols-2">{Array.from({ length: children }, (_, i) => <label key={i} className="text-sm">Child {i + 1} age<input name={`age${i}`} type="number" min="0" max="17" step="1" className={inputStyle} required /></label>)}</div>}
    <div className="space-y-2 border-t border-[#016278]/20 pt-4 text-sm">
      <a href={termsUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-[#016278] underline underline-offset-2">Read the Terms &amp; Conditions (PDF, opens in a new tab)</a>
      <label className="flex items-start gap-2"><input className="mt-1 accent-[#016278]" name="terms" type="checkbox" required /><span>I have read and agree to the Terms &amp; Conditions.</span></label>
      <a href={privacyUrl} target="_blank" rel="noopener noreferrer" className="inline-block pt-2 font-medium text-[#016278] underline underline-offset-2">Read the Privacy Policy (PDF, opens in a new tab)</a>
      <label className="flex items-start gap-2"><input className="mt-1 accent-[#016278]" name="privacy" type="checkbox" required /><span>I acknowledge that I have read the Privacy Policy and understand how my family's information will be used and shared, where necessary, to coordinate our participation.</span></label>
      <p className="text-xs text-[#5A5A40]">Test acceptance only. No real contract or registration is created.</p>
    </div>
    <label className="block text-sm">Test access code<input name="accessCode" className={inputStyle} type="password" autoComplete="off" required /></label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button className={`${buttonStyle} w-full`} disabled={busy} type="submit">{busy ? 'Opening test checkout…' : 'Pay €2,000 (test)'}</button>
  </form>;
}
