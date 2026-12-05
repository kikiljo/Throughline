
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const H = 3600000;
const DEF = { f0: .72, qmin: .0094, qmax: .235, gamma: 4.09, sigma: .12, trigger: .9, G: 5.7, D: 60.7, beta: 1.07 };
export const estTokens = s => Math.max(1, Math.ceil(s.length / 2.2));
export function readControl(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root,'control.json'),'utf8').replace(/^\uFEFF/,'')); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
}
export function isPrivateSource(key, ctl) {
  const defaults = [];
  const allowed = Array.isArray(ctl.private_sessions) ? ctl.private_sessions : defaults;
  return typeof key === 'string' && allowed.some(s => typeof s === 'string' && (key === s || (s.endsWith(':') && key.startsWith(s))));
}
const file = root => {
  const dir = readControl(root).state_dir;
  if (dir === undefined) return path.join(root,'state-v1.json');
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('Hot state directory must be absolute');
  return path.join(dir,'state-v1.json');
};
const digest = s => createHash('sha256').update(s).digest('hex');
const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0),16777619); return h >>> 0; };
function rng(seed) { let a = seed; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15),1 | a); t = (t + Math.imul(t ^ (t >>> 7),61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const seg = new Intl.Segmenter('zh',{granularity:'word'});
function entry(e) {
  const r = rng(hash(e.id));
  return { id:e.id, ts:e.ts, session:e.session, role:e.role, from:e.from || '', tokens:estTokens(e.text), s:1,
    parts:[...seg.segment(e.text)].map(({segment},i) => [i,segment,/^\s+$/.test(segment) ? -1 : r()]) };
}
export function stateText(e) {
  let prev = -1, out = '';
  for (const [i,t] of e.parts) { if (i !== prev+1 && out) out += ' '; out += t; prev=i; }
  return out.trim();
}
export function readState(root) {
  const { payload, sha256 } = JSON.parse(fs.readFileSync(file(root),'utf8'));
  if (typeof payload !== 'string' || digest(payload) !== sha256) throw Error('Hot state checksum mismatch');
  const s = JSON.parse(payload);
  if (s.v !== 1 || !Number.isSafeInteger(s.hour) || !Array.isArray(s.rows)) throw Error('Invalid hot state');
  return s;
}
function save(root,s,create=false) {
  const dest = file(root), tmp = dest+'.'+randomUUID()+'.tmp', payload = JSON.stringify(s);
  const fd = fs.openSync(tmp,'wx',0o600);
  try { fs.writeFileSync(fd,JSON.stringify({ payload,sha256:digest(payload) })); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  if (create) { fs.linkSync(tmp,dest); fs.unlinkSync(tmp); }
  else fs.renameSync(tmp,dest);
}
function decay(s,now,ctl) {
  const stop = Math.floor(now/H);
  const cap = Number(ctl.cap)>0 ? Number(ctl.cap) : 400000;
  const scale = Math.max(.5,Math.min(1.5,Number(ctl.forget_scale)||1));
  const quarantine = readQuarantineRoot(ctl);
  for (const e of s.rows) {
    const txt=stateText(e);
    for (const q of quarantine) if (q===e.id || txt.includes(q)) {
      e.exclusions ??= [];
      const key=digest(q);
      if (!e.exclusions.includes(key)) e.exclusions.push(key);
    }
  }
  for (let k=s.hour+1;k<=stop;k++) {
    const at=k*H;
    const live=s.rows.reduce((n,e)=>n+(e.parts.length && Date.parse(e.ts)<=at ? e.tokens*e.s : 0),0);
    const fill=Math.min(1,live/cap);
    const g=Math.pow(Math.max(0,(fill-DEF.f0)/(1-DEF.f0)),DEF.gamma);
    function q(id) {
      const r=rng(hash('ev'+id)); let u=0; while (!u) u=r();
      const n=Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*r());
      return Math.min(.95,(DEF.qmin+(DEF.qmax-DEF.qmin)*g)*Math.exp(DEF.sigma*n)*scale);
    }
    const a=q(k), b=fill>=DEF.trigger?q(k+.5):0;
    for (const e of s.rows) {
      if (!e.parts.length || Date.parse(e.ts)>at) continue;
      const age=(at-Date.parse(e.ts))/H;
      const w=(1-Math.exp(-age/DEF.G))*Math.pow(1+age/DEF.D,-DEF.beta);
      e.s *= (1-w*a)*(1-w*b);
      if (e.s<.999) {
        // Keep spaces only between surviving adjacent segments.
        const parts=e.parts;
        e.parts=parts.filter(([i,,r],j)=>r>=0 ? r<e.s :
          parts[j-1]?.[0]===i-1 && parts[j+1]?.[0]===i+1 &&
          parts[j-1][2]>=0 && parts[j-1][2]<e.s && parts[j+1][2]>=0 && parts[j+1][2]<e.s);
      }
    }
    s.hour=k;
  }
}
const readQuarantineRoot = ctl => ctl.quarantine || [];
export function stateControl(root) {
  const ctl=readControl(root);
  try { ctl.quarantine=fs.readFileSync(path.join(root,'quarantine.txt'),'utf8').split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#')); }
  catch(e) { if (e.code!=='ENOENT') throw e; ctl.quarantine=[]; }
  return ctl;
}
export function admissionReason(e,ctl) {
  if (!e || typeof e.id!=='string' || !e.id || typeof e.text!=='string' || !e.text.trim() ||
      !Number.isFinite(Date.parse(e.ts))) return 'invalid';
  if (['NO_REPLY','HEARTBEAT_OK'].includes(e.text.trim())) return 'controlReply';
  if (!['user','assistant'].includes(e.role)) return 'unsupportedRole';
  if (!isPrivateSource(e.session,ctl)) return 'sourceNotAllowed';
  return null;
}
const valid=(e,ctl)=>admissionReason(e,ctl)===null;
export function prepareSeed(root,entries,now=Date.now()) {
  const ctl=stateControl(root);
  const rows=[...new Map(entries.filter(e=>valid(e,ctl)).map(e=>[e.id,e])).values()].map(entry);
  if (!rows.length) throw Error('Refusing empty hot-state migration');
  const hour=rows.reduce((n,e)=>Math.min(n,Math.floor(Date.parse(e.ts)/H)),Math.floor(now/H));
  const s={v:1,hour,rows};
  decay(s,now,ctl); return s;
}
export const writeSeed=(root,s)=>save(root,s,true);
export const seedState=(root,entries,now)=>writeSeed(root,prepareSeed(root,entries,now));
// Synchronous mutations: the Gateway is the sole writer after offline seeding.
export function advanceState(root,entries=[],now=Date.now()) {
  const ctl=stateControl(root), s=readState(root), before=s.hour;
  const seen=new Set(s.rows.map(e=>e.id));
  let changed=false;
  for (const e of entries) if(valid(e,ctl) && !seen.has(e.id)) {
    s.rows.push(entry(e)); seen.add(e.id); changed=true;
  }
  // A late arrival is new information at admission; it doesn't replay past decay events.
  decay(s,now,ctl);
  if (changed || before!==s.hour || ctl.quarantine.length) save(root,s);
  return visible(s,ctl);
}
function visible(s,ctl) {
  const excluded=new Set(ctl.quarantine.map(digest));
  return s.rows.filter(e=>isPrivateSource(e.session,ctl) && !e.exclusions?.some(k=>excluded.has(k))).map(e=>({
    id:e.id, ts:e.ts, session:e.session, role:e.role, from:e.from, text:stateText(e), survival:e.s
  })).filter(e=>e.text && !ctl.quarantine.some(q=>q===e.id || e.text.includes(q)))
    .sort((a,b)=>Date.parse(a.ts)-Date.parse(b.ts));
}
export function previewState(root,now=Date.now()) {
  const ctl=stateControl(root), s=readState(root);
  decay(s,now,ctl);
  return visible(s,ctl);
}
