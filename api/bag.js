// Ortaq bağ. Sahib bağı açır, qonşu torpaqları kodla dostlarına verir.
// Baza: Vercel → Storage → Upstash Redis (pulsuz). Ünvan və açar mühit dəyişənlərindən gəlir.
const crypto = require('crypto');
const E = process.env, UK = Object.keys(E).find(k => /(KV_REST_API_URL|REDIS_REST_URL)$/.test(k) && /^https?:/.test(E[k]) && E[k.replace(/URL$/, 'TOKEN')]);
const LOTR = /^[0-2]_[0-2]$/, TILE = /^([0-2]_[0-2])\/(?:(-?\d)_(-?\d)|anbar|ayar|hed)$/, CODE = /^[A-Z2-9]{8}$/, IMG = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
const KIND = new Set(['p', 'a', 'wall', 'floor', 'roof', 'fence', 'path', 'cig', 'obj', 'perde', 'qir', 'sekil', 'set', 'st']);
const PITCH = 52, LOT = 48;
const lotOf = (x, z) => { const a = Math.floor((x + PITCH * 1.5) / PITCH), b = Math.floor((z + PITCH * 1.5) / PITCH); if (a < 0 || b < 0 || a > 2 || b > 2) return null; return Math.abs(x - (a - 1) * PITCH) <= LOT / 2 + .02 && Math.abs(z - (b - 1) * PITCH) <= LOT / 2 + .02 ? a + '_' + b : null; };
const hash = s => crypto.createHash('sha256').update('bag:' + s).digest('hex');

async function R(...cmds) {
  const r = await fetch(E[UK].replace(/\/$/, '') + '/pipeline', { method: 'POST', headers: { authorization: 'Bearer ' + E[UK.replace(/URL$/, 'TOKEN')] }, body: JSON.stringify(cmds) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !Array.isArray(j)) throw new Error('baza ' + r.status);
  for (const x of j) if (x.error) throw new Error(x.error);
  return j.map(x => x.result);
}
// yazı və versiya nömrəsi bir yerdə: oxuyan heç vaxt yarımçıq dəyişiklik görmür
const PUT = `for i=1,#ARGV,2 do if ARGV[i+1]=='' then redis.call('HDEL',KEYS[2],ARGV[i]) else redis.call('HSET',KEYS[2],ARGV[i],ARGV[i+1]) end redis.call('HSET',KEYS[3],ARGV[i],n) end return n`;
const put = L => R(['EVAL', `local n=redis.call('INCR',KEYS[1]) ` + PUT, 3, 'bag:n', 'bag:t', 'bag:v', ...L]).then(r => +r[0]);
const claim = (own, L) => R(['EVAL', `if redis.call('EXISTS',KEYS[4])==1 then return 0 end redis.call('SET',KEYS[4],'${own}') local n=redis.call('INCR',KEYS[1]) ` + PUT, 4, 'bag:n', 'bag:t', 'bag:v', 'bag:own', ...L]).then(r => +r[0]);

class Bad extends Error { constructor(s, e) { super(e); this.s = s; } }
function val(v, d = 0) { // yalnız rəqəm, qısa mətn, şəkil və sadə siyahılar
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') { if (!isFinite(v)) throw new Bad(400, 'rəqəm'); return v; }
  if (typeof v === 'string') { if (v.length > 200) { if (v.length <= 1200 && /^[0-9a-z]+$/.test(v)) return v; /* otun xəritəsi: 576 rəqəm */ if (v.length > 2e5 || !IMG.test(v)) throw new Bad(400, 'mətn'); return v; } return v.replace(/[<>"`]/g, '').replace(/'/g, '’'); }
  if (typeof v !== 'object' || d > 4) throw new Bad(400, 'quruluş');
  if (Array.isArray(v)) { if (v.length > 400) throw new Bad(400, 'siyahı'); return v.map(x => val(x, d + 1)); }
  const o = {}, K = Object.keys(v); if (K.length > 200) throw new Bad(400, 'quruluş');
  for (const k of K) { if (!/^[\wəöüğışçƏÖÜĞİŞÇ -]{1,40}$/.test(k) || k === '__proto__') throw new Bad(400, 'açar'); o[k] = val(v[k], d + 1); }
  return o;
}
function tile(k, I, skip) { // skip verilsə, keçməyən əşya bütün bağı dayandırmır, sayılır
  const m = TILE.exec(k); if (!m || !I || typeof I !== 'object' || Array.isArray(I)) throw new Bad(400, 'yer');
  const K = Object.keys(I); if (K.length > 500) throw new Bad(413, 'çox');
  const o = {};
  for (const id of K) try {
    if (!/^[\w-]{1,40}$/.test(id) || id === '__proto__') throw new Bad(400, 'id');
    const i = val(I[id]); if (!i || !KIND.has(i.k) || typeof i.x !== 'number' || typeof i.z !== 'number') throw new Bad(400, 'əşya');
    if (i.k !== 'st' && i.k !== 'set') { if (lotOf(i.x, i.z) !== m[1] || (i.x2 !== undefined && lotOf(i.x2, i.z2) !== m[1])) throw new Bad(403, 'başqa torpaq'); }
    delete i._k; i.id = id; o[id] = i;
  } catch (e) { if (!skip) throw e; skip.push(String((I[id] || {}).t || (I[id] || {}).k || '?').slice(0, 20) + ': ' + e.message); }
  if (!Object.keys(o).length) return '';
  const s = JSON.stringify({ i: o }); if (s.length > 9e5) throw new Bad(413, 'böyük'); return s;
}
function conf(c) { if (!c || !isFinite(c.t) || !isFinite(c.g) || !(c.k >= 1 && c.k <= 365)) throw new Bad(400, 'vaxt'); const o = { t: +c.t, g: +c.g, k: +c.k }; if (isFinite(c.o) && c.o !== null) o.o = +c.o; if (c.rl !== undefined) o.rl = c.rl ? 1 : 0; return JSON.stringify(o); }
const parse = (s, d) => { try { return JSON.parse(s) || d; } catch { return d; } };

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const out = (s, o) => { res.statusCode = s; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); };
  try {
    if (!UK) return out(200, { off: 1 });
    const [key, ...cs] = String(req.headers['x-bag'] || '').split(','), codes = cs.filter(c => CODE.test(c)).slice(0, 8);
    const isOwn = h => !!h && /^[a-f0-9]{32,64}$/.test(key) && hash(key) === h;
    const show = (L, own) => Object.fromEntries(Object.entries(L).map(([l, v]) => [l, { n: v.n, q: own || codes.includes(v.c) ? v.q : '', c: own || codes.includes(v.c) ? v.c : '*' }]));

    if (req.method === 'GET') {
      const v = Math.max(0, parseInt(new URL(req.url, 'http://x').searchParams.get('v')) || 0), [n] = await R(['GET', 'bag:n']);
      if (!n) return out(200, { free: 1 });
      if (v === +n) return out(200, { n: +n });
      const [vs, own] = await R(['HGETALL', 'bag:v'], ['GET', 'bag:own']), F = [], me = isOwn(own);
      for (let i = 0; i < vs.length; i += 2) if (+vs[i + 1] > v || v > +n) F.push(vs[i]);
      const D = F.length ? (await R(['HMGET', 'bag:t', ...F]))[0] : [], o = { n: +n, own: me, t: {} };
      F.forEach((f, j) => { if (f === 'conf') o.conf = parse(D[j], null); else if (f === 'lots') o.lots = show(parse(D[j], {}), me); else o.t[f] = parse(D[j], { i: {} }).i; });
      return out(200, o);
    }
    if (req.method !== 'POST') return out(405, { e: 'üsul' });
    let b = req.body; if (typeof b === 'string') b = parse(b, null); if (!b || typeof b !== 'object') return out(400, { e: 'boş' });

    if (b.a === 'claim') {
      if (!/^[a-f0-9]{32}$/.test(key)) return out(400, { e: 'açar' });
      const L = ['conf', conf(b.conf), 'lots', '{}'], skip = [], T = Object.entries(b.t || {}); if (T.length > 400) throw new Bad(413, 'çox');
      for (const [k, I] of T) { const s = tile(k, I, skip); if (s) L.push(k, s); }
      const n = await claim(hash(key), L); return n ? out(200, { n, skip: skip.slice(0, 20), sk: skip.length }) : out(409, { e: 'sahib var' });
    }
    const [own, ls] = await R(['GET', 'bag:own'], ['HGET', 'bag:t', 'lots']), me = isOwn(own), lots = parse(ls, {});
    if (!own) return out(409, { e: 'bağ açılmayıb' });
    if (b.a === 'code') { const l = Object.keys(lots).find(l => CODE.test(b.c) && lots[l].c === b.c); if (!l) return out(404, { e: 'kod' }); codes.push(b.c); return out(200, { l, lots: show(lots, me) }); }
    if (b.a === 'tile') {
      const l = (TILE.exec(b.k) || [])[1]; if (!l) return out(400, { e: 'yer' });
      if (!me && !(lots[l] && codes.includes(lots[l].c))) return out(403, { e: 'bu torpaq sənin deyil' });
      return out(200, { n: await put([b.k, tile(b.k, b.i)]) });
    }
    if (b.a === 'gift') { // hədiyyə: alanın qutusuna düşür, o açanda öz anbarına keçir
      const from = me ? 'Bağ sahibi' : (Object.values(lots).find(v => codes.includes(v.c)) || {}).n;
      if (!from) return out(403, { e: 'dost deyilsən' });
      if (!LOTR.test(b.l) || (b.l !== '1_1' && !lots[b.l])) return out(400, { e: 'torpaq' });
      if (!/^[\wəöüğışçƏÖÜĞİŞÇ -]{1,40}$/.test(b.n) || !(b.q > 0 && b.q <= 1e5)) return out(400, { e: 'hədiyyə' });
      const k = b.l + '/hed', id = 'hed_' + b.l, [c] = await R(['HGET', 'bag:t', k]), o = parse(c, { i: {} }).i[id] || {}, [x, z] = b.l.split('_').map(v => (v - 1) * PITCH);
      const gf = [...(Array.isArray(o.gf) ? o.gf : []), { n: b.n, q: Math.round(b.q * 10) / 10, f: from, t: Date.now() }]; if (gf.length > 30) return out(413, { e: 'qutu dolub' });
      return out(200, { n: await put([k, tile(k, { [id]: { k: 'st', id, x, z, gf } })]) });
    }
    if (!me) return out(403, { e: 'yalnız sahib' });
    if (b.a === 'conf') return out(200, { n: await put(['conf', conf(b.conf)]) });
    if (b.a === 'lot') {
      if (!LOTR.test(b.l) || b.l === '1_1') return out(400, { e: 'torpaq' });
      if (b.v) { if (!CODE.test(b.v.c)) return out(400, { e: 'kod' }); lots[b.l] = { n: val(String(b.v.n || '').slice(0, 30)), q: val(String(b.v.q || '').slice(0, 60)), c: b.v.c }; } else delete lots[b.l];
      return out(200, { n: await put(['lots', JSON.stringify(lots)]), lots: show(lots, true) });
    }
    return out(400, { e: 'əməl' });
  } catch (e) {
    if (e instanceof Bad) return out(e.s, { e: e.message });
    console.error(e); return out(503, { e: 'baza cavab vermir' });
  }
};
Object.assign(module.exports, { UK, R, hash, parse, CODE });
