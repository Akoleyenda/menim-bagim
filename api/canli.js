// Canlı görüş: bağda indi kim var, harada durub və telefonlar arasında birbaşa əlaqə qurmaq üçün məktublar.
// Heç nə saxlanmır: yer 30 saniyədən, məktub 40 saniyədən sonra silinir.
const { UK, R, hash, parse, CODE } = require('./bag.js');
const ID = /^[a-z0-9]{8,14}$/, C = new Map();
const LUA = `local t=tonumber(ARGV[1])
if ARGV[3]=='' then redis.call('HDEL',KEYS[1],ARGV[2]) else redis.call('HSET',KEYS[1],ARGV[2],ARGV[1]..'|'..ARGV[3]) end
for i=3,#KEYS do redis.call('RPUSH',KEYS[i],ARGV[i+1]) redis.call('LTRIM',KEYS[i],-24,-1) redis.call('EXPIRE',KEYS[i],40) end
local a=redis.call('HGETALL',KEYS[1]) local o={}
for i=1,#a,2 do local s=string.find(a[i+1],'|',1,true) local q=tonumber(string.sub(a[i+1],1,s-1)) if t-q>30000 then redis.call('HDEL',KEYS[1],a[i]) elseif a[i]~=ARGV[2] then o[#o+1]=a[i] o[#o+1]=a[i+1] end end
redis.call('EXPIRE',KEYS[1],120)
local m=redis.call('LRANGE',KEYS[2],0,-1) redis.call('DEL',KEYS[2]) return {o,m}`;
const clean = (s, n) => String(s || '').replace(/[<>"`&\u0000-\u001f]/g, '').replace(/'/g, '’').trim().slice(0, n);

async function who(h) { // sahib və ya torpaq kodu olan dost
  const c = C.get(h); if (c && Date.now() - c.t < 20000) return c.w;
  const [key, ...cs] = h.split(','), codes = cs.filter(x => CODE.test(x)).slice(0, 8), [own, ls] = await R(['GET', 'bag:own'], ['HGET', 'bag:t', 'lots']), lots = parse(ls, {});
  let w = null; if (own && /^[a-f0-9]{32,64}$/.test(key) && hash(key) === own) w = { l: '1_1' }; else { const l = Object.keys(lots).find(l => codes.includes(lots[l].c)); if (l) w = { l, n: lots[l].n }; }
  if (C.size > 200) C.clear(); C.set(h, { t: Date.now(), w }); return w;
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const out = (s, o) => { res.statusCode = s; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); };
  try {
    if (!UK) return out(200, { off: 1 }); if (req.method === 'GET') return out(200, { canli: 1 }); if (req.method !== 'POST') return out(405, { e: 'üsul' });
    let b = req.body; if (typeof b === 'string') b = parse(b, null); if (!b || typeof b !== 'object' || !ID.test(b.i)) return out(400, { e: 'boş' });
    const w = await who(String(req.headers['x-bag'] || '').slice(0, 200)); if (!w) return out(403, { e: 'dost deyilsən' });
    let me = ''; if (!b.bye) { me = JSON.stringify({ n: clean(b.n, 18) || w.n || 'Bağ sahibi', l: w.l, v: clean(b.v, 24), s: b.s && typeof b.s === 'object' ? b.s : null }); if (me.length > 1500) return out(413, { e: 'böyük' }); }
    const M = (Array.isArray(b.m) ? b.m : []).slice(0, 6).filter(x => Array.isArray(x) && ID.test(x[0])).map(x => [x[0], JSON.stringify({ f: b.i, d: x[1] })]); if (M.some(x => x[1].length > 9000)) return out(413, { e: 'böyük' });
    const t = Date.now(), [[o, m]] = await R(['EVAL', LUA, 2 + M.length, 'canli:p', 'canli:m:' + b.i, ...M.map(x => 'canli:m:' + x[0]), t, b.i, me, ...M.map(x => x[1])]), P = [];
    for (let i = 0; i < o.length && P.length < 8; i += 2) { const k = o[i + 1].indexOf('|'), v = parse(o[i + 1].slice(k + 1), null); if (v) P.push({ i: o[i], a: t - +o[i + 1].slice(0, k), ...v }); }
    return out(200, { p: P, m: m.map(x => parse(x, null)).filter(Boolean) });
  } catch (e) { console.error(e); return out(503, { e: 'baza cavab vermir' }); }
};
