import { useState } from 'react';

const KEY = 'als-live-trial-reference';
const endpoint = '/api/redsys-trial?action=';
async function post(action: string, data: object) {
  const res = await fetch(endpoint + action, {method: 'POST', headers: {'Content-Type':'application/json'}, body:JSON.stringify(data), cache:'no-store'});
  const result = await res.json();
  if (!res.ok) throw Error(result.error || 'Trial unavailable.');
  return result;
}
export function LiveTrial() {
  const [token, setToken] = useState(() => {try {return sessionStorage.getItem(KEY) || '';} catch {return '';}});
  const [code,setCode] = useState('');
  const [accept,setAccept] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [result,setResult] = useState<{order:string;status:string;sheet_synced:boolean;emails_accepted:number}|null>(null);
  async function begin() {
    if (busy || token || !accept) return;
    setBusy(true);setMessage('');
    try {
      const reference = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2,'0')).join('');
      sessionStorage.setItem(KEY, reference); setToken(reference);
      const data = await post('start',{token:reference, accessCode:code, acceptRealCharge:true});
      setCode('');
      if (data.gateway !== 'https://sis.redsys.es/sis/realizarPago') throw Error('Unexpected payment gateway');
      const form = document.createElement('form'); form.method='POST';form.action=data.gateway;
      for (const name of ['Ds_SignatureVersion','Ds_MerchantParameters','Ds_Signature']) {
        if (typeof data.fields?.[name] !== 'string') throw Error('Invalid payment fields');
        const field=document.createElement('input');field.type='hidden';field.name=name;field.value=data.fields[name];form.appendChild(field);
      }
      document.body.appendChild(form);form.submit();
    } catch (error) {setMessage(error instanceof Error ? error.message : 'Trial interrupted. Check status.');}
    finally {setBusy(false);}
  }
  async function status() {
    setBusy(true);setMessage('');
    try {setResult(await post('status',{token}));} catch(error) {setMessage(error instanceof Error ? error.message : 'Status unavailable.');}
    finally {setBusy(false);}
  }
  return <main className="mx-auto min-h-screen max-w-xl px-6 py-24 text-[#132E2D]">
    <h1 className="font-serif text-4xl text-[#016278]">Private live payment trial</h1>
    <p className="my-5">A single real €1 charge in euros. This is not a family registration and does not reserve a place in the program.</p>
    {!token ? <div className="grid gap-4">
      <label className="grid gap-2">Private access code<input type="password" autoComplete="off" value={code} onChange={e=>setCode(e.target.value)} className="rounded-xl border p-3" /></label>
      <label className="flex items-start gap-3"><input type="checkbox" checked={accept} onChange={e=>setAccept(e.target.checked)} />I authorize a real €1 payment on my card through Redsys.</label>
      <button disabled={busy || !accept || !code} onClick={begin} className="rounded-full bg-[#016278] p-4 font-bold text-white disabled:opacity-50">Pay €1 (REAL charge)</button>
    </div> : <div className="grid gap-4">
      <p>Check the verified bank result below. Do not start another payment if the status is unclear.</p>
      <button disabled={busy} onClick={status} className="rounded-full bg-[#016278] p-4 font-bold text-white disabled:opacity-50">Check trial status</button>
      {result && <div className="rounded-xl border p-4 space-y-2"><p>Order: {result.order}</p><p>Payment: {result.status}</p><p>Spreadsheet: {result.sheet_synced ? 'Synced' : 'Not yet synced'}</p><p>Emails accepted: {result.emails_accepted}/2</p></div>}
    </div>}
    {message && <p role="status" className="mt-4">{message}</p>}
    <p className="mt-6 text-sm">If the payment is uncertain, check the Redsys merchant portal before attempting anything else.</p>
  </main>;
}
