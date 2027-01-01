// Fieldbook core: rules and maths only, no page or network code. Runs in the browser and in Node tests.
(function (root) {
const num = s => String(s).split('/')[0].trim().toUpperCase().replace(/^0+/, '') || '0';
const norm = v => String(v).toLowerCase().replace(/é/g, 'e').replace(/[^\p{L}\p{N}_]+/gu, '');
const ENERGY = {G:'Grass',R:'Fire',W:'Water',L:'Lightning',P:'Psychic',F:'Fighting',D:'Darkness',M:'Metal'};
const energyName = s => s.replace(/\{([GRWLPFDM])\}/g, (_, k) => ENERGY[k]).replace(/^Basic\s+/i, '');
const nameKey = s => norm(energyName(s.replace(/\s+\([^)]+\)$/, '')));
const isEnglish = l => ['english', 'en', 'eng'].includes(String(l || '').trim().toLowerCase());

function cents(v) {
  if (v == null || String(v).trim() === '') return null;
  const t = String(v).replace(/[$,]/g, '').trim();
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(t)) throw Error('Enter a dollar amount.');
  const c = Math.round(Number(t) * 100);
  if (!(c >= 0 && c <= 1e10)) throw Error('Amount outside supported range.');
  return c;
}
const tier = p => p == null ? 'Unassigned' : p < 50 ? 'Bulk box' : p < 500 ? 'Binder' : p <= 2000 ? 'Toploader' : 'Separate';

function variantName(v) {
  const t = v.type || '', stamp = v.stamp || [], foil = v.foil || '';
  if (v.edition === 'first' || v.edition === '1st' || v.firstEdition || stamp.includes('1st-edition')) return '1st edition ' + t;
  if (!stamp.length && v.subtype && v.subtype !== 'unlimited') return v.subtype + ' ' + t;
  if (stamp.length) return {'eb-games':'ebGamesStamp','player-rewards-program':'playPokemonStampHolofoil'}[stamp[0]] || stamp.join('+') + ' ' + t;
  if (foil) return {masterball:'masterBallReverseHolofoil',pokeball:'pokeBallReverseHolofoil',cosmos:'cosmosHolofoil'}[foil] || foil + ' ' + t;
  return {reverse:'reverseHolofoil',holo:'holofoil'}[t] || t;
}
// {finish: [cents, date, TCGplayer product id] or null}
function quotes(d) {
  const out = {}, list = d.variants_detailed || [];
  const priced = p => Object.fromEntries(Object.entries(p).filter(([, w]) => w && typeof w === 'object' && w.marketPrice != null));
  for (const v of list) {
    if ((v.size || 'standard') !== 'standard') continue;
    const label = variantName(v);
    if (!(label in out)) out[label] = null;
    const p = (v.pricing || {}).tcgplayer || {}, rates = priced(p), keys = Object.keys(rates);
    let rate = rates[{normal:'normal',holo:'holofoil',reverse:'reverse-holofoil'}[v.type]];
    if (!rate && (v.foil || (v.stamp || []).length) && keys.length === 1) rate = rates[keys[0]];
    if (rate && p.unit === 'USD') out[label] = [cents(rate.marketPrice), (p.updated || '').slice(0, 10), rate.productId ?? null];
  }
  if (!list.length) {
    const p = (d.pricing || {}).tcgplayer || {};
    for (const [k, w] of Object.entries(priced(p)))
      out[k === 'reverse-holofoil' ? 'reverseHolofoil' : k] = [cents(w.marketPrice), (p.updated || '').slice(0, 10), w.productId ?? null];
    if (!Object.keys(out).length) for (const [k, on] of Object.entries(d.variants || {}))
      if (on && ['normal', 'reverse', 'holo'].includes(k)) out[{reverse:'reverseHolofoil',holo:'holofoil'}[k] || k] = null;
  }
  return out;
}
// Keep only what the app shows, so a big collection still fits on a phone.
function slim(d, code) {
  const cat = d.category === 'Pokemon' ? 'Pokémon' : d.category || '';
  const sub = d.stage ? d.stage.replace(/^Stage\s?/, 'Stage ') : d.trainerType || d.energyType || '';
  return {id:d.id, name:d.name, code, num:num(d.localId), set:(d.set || {}).name || '', image:d.image || '', cat, type:[cat, sub].filter(Boolean).join(' - '),
    mark:d.regulationMark || '', legal:(d.legal || {}).standard === true ? 'legal' : (d.legal || {}).standard === false ? 'not legal' : 'check', quotes:quotes(d)};
}

function parseDeck(body) {
  const rows = []; let kind = '';
  for (let line of body.split('\n')) {
    line = line.trim();
    if (!line || line.startsWith('**')) continue;
    const h = line.match(/^(Pok[eé]mon|Trainers?|Energ(?:y|ies)|Total Cards)[\s:\-–]*\d*$/i);
    if (h) { kind = /^pok/i.test(h[1]) ? 'Pokémon' : /^tr/i.test(h[1]) ? 'Trainer' : /^en/i.test(h[1]) ? 'Energy' : kind; continue; }
    const m = line.match(/^(\d+)\s+(.+?)\s+([\w.-]+)\s+([\w/-]+)(?:\s+(?:PH|RH))?$/);
    if (!m) throw Error('Check this line: ' + line);
    const q = +m[1];
    if (q < 1 || q > 999) throw Error('Check the count on this line: ' + line);
    rows.push({q, name:m[2], code:m[3].toUpperCase(), num:num(m[4]), kind});
  }
  if (!rows.length) throw Error('Paste at least one card line.');
  return rows;
}
// cards: {id: slim card}. find(code,num,name) gives a slim card or null.
// The exact printing is used first. For Trainers and Energy, any printing with the same name plays the same, so it counts too.
// A different printing of a Pokémon can be a different card, so it is only pointed out.
function analyze(rows, lots, cards, find) {
  const stock = {}, other = {};
  for (const l of lots) if (isEnglish(l.language)) stock[l.card] = (stock[l.card] || 0) + l.quantity;
  const out = rows.map(r => {
    const c = find(r.code, r.num, r.name), ok = !!c && nameKey(c.name) === nameKey(r.name);
    return {...r, id:ok ? c.id : '', kind:r.kind || (ok ? c.cat : ''), type:ok ? c.type : '', legal:ok ? c.legal : 'not found', price:ok ? cheapest(c) : null, image:ok ? c.image : ''};
  });
  for (const r of out) { r.owned = r.id ? Math.min(stock[r.id] || 0, r.q) : 0; if (r.id) stock[r.id] -= r.owned; }
  for (const r of out) {
    if (r.owned < r.q) for (const id of Object.keys(stock).sort()) {
      const c = cards[id]; if (!c || stock[id] < 1 || id === r.id || nameKey(c.name) !== nameKey(r.name)) continue;
      if (c.cat === 'Trainer' || c.cat === 'Energy') { const used = Math.min(stock[id], r.q - r.owned); stock[id] -= used; r.owned += used; }
      else other[r.name] = r.otherPrints = (r.otherPrints || 0) + stock[id];
    }
    r.missing = r.q - r.owned;
  }
  const sum = f => out.reduce((s, r) => s + f(r), 0);
  return {rows:out, total:sum(r => r.q), owned:sum(r => r.owned), cost:sum(r => r.missing * (r.price || 0)), unpriced:sum(r => r.price == null ? r.missing : 0)};
}
const cheapest = c => { const p = Object.values(c.quotes || {}).filter(Boolean).map(q => q[0]); return p.length ? Math.min(...p) : null; };

const nCk = (n, k) => { if (k < 0 || n < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
const mulligan = (N, B) => N < 7 ? null : nCk(N - B, 7) / nCk(N, 7);
// Chance of at least one of G cards (GB of them Basic Pokémon) in a kept opening hand of 7.
function openOdds(N, B, G, GB) {
  if (N < 8 || !B) return null;
  const all = nCk(N, 7), keep = 1 - nCk(N - B, 7) / all;
  return Math.min(1, Math.max(0, (keep - nCk(N - G, 7) / all + nCk(N - B - G + GB, 7) / all) / keep));
}
const prizedOdds = (N, q) => q <= 6 && N >= 6 ? nCk(N - q, 6 - q) / nCk(N, 6) : 0;

function gradeCalc(plan, raw) {
  const o = plan.outcomes.filter(x => +x.p > 0);
  if (!o.length || o.some(x => !Number.isFinite(+x.p)) || Math.abs(o.reduce((s, x) => s + +x.p, 0) - 100) > .001) throw Error('Grade chances must add up to 100%.');
  if (raw == null || o.some(x => x.sold == null || x.sold === '')) throw Error('Enter a sold price for every grade that has a chance.');
  const expected = Math.round(o.reduce((s, x) => s + +x.p * cents(x.sold) / 100, 0));
  const net = expected - cents(plan.fee || 0) - cents(plan.shipping || 0) - cents(plan.insurance || 0) - raw;
  return {expected, net, flag:net >= 4000 ? (plan.inspected ? 'Worth grading' : 'Inspect first') : 'Keep raw'};
}

function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false; text = text.replace(/^\ufeff/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(Boolean)) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some(Boolean)) rows.push(row);
  const head = rows.shift() || [];
  return rows.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
}
// Cells that start like a formula get a leading quote mark, so a spreadsheet shows them as text.
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const EXPORT = ['uid','card_id','name','number','set','quantity','price_variant','condition','language','tier','location','purchase_price_usd','added_at','market_price_usd','price_source','price_date'];
const fixed = v => v == null ? '' : (v / 100).toFixed(2);
const toCSV = (lots, cards) => [EXPORT.join(','), ...lots.map(l => { const c = cards[l.card]; return [l.uid, l.card, c.name, c.num, c.set, l.quantity, l.variant, l.condition, l.language, l.tier, l.location, fixed(l.paid), l.added, fixed(l.price), l.source, l.asof].map(csvCell).join(','); })].join('\r\n');

// A backup is checked before it replaces anything.
function checkBackup(o) {
  if (!o || o.app !== 'fieldbook' || o.v !== 1 || !Array.isArray(o.lots) || !Array.isArray(o.decks) || !Array.isArray(o.snaps) || typeof o.cards !== 'object' || !o.cards) throw Error('That is not a Fieldbook backup file.');
  for (const l of o.lots) if (typeof l.uid !== 'string' || !o.cards[l.card] || !Number.isInteger(l.quantity) || l.quantity < 1) throw Error('This backup has a damaged card entry. Nothing was changed.');
  return o;
}
/* ---------- reading a card photo ---------- */
// Print as the reader saw it, in letters only. Common digit for letter slips are put back.
const letters = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/0/g, 'o').replace(/[1|!]/g, 'l').replace(/5/g, 's').replace(/[^a-z]/g, '');
const coreName = s => String(s).replace(/\s+\([^)]+\)$/, '').replace(/[\s-]+(ex|gx|v|vmax|vstar|v-union|break|lv\.?\s*x|prime|legend|star|δ)$/i, '');
// How well a name fits somewhere inside a line of print: 1 is exact, 0 is nothing alike.
function inside(a, b) {
  const n = a.length, m = b.length; if (!n || !m) return 0;
  let p = new Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) { const q = [i]; for (let j = 1; j <= m; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; }
  return Math.max(0, 1 - Math.min(...p) / n);
}
function nameFit(name, lines) {
  const k = letters(coreName(name)); if (!k) return 0; let best = 0;
  for (const l of lines) { let t = letters(l); t = t.replace(/evolves?from.*/, ''); let f = inside(k, t); if (k.length < 5 && f < 1) f *= .6; best = Math.max(best, f - (k.length < 4 && t.length > k.length + 6 ? .3 : 0)); }
  return best;
}
// Collector numbers in the print, like 077/132. totals holds the set sizes that exist, which settles smudged slashes.
function readNumbers(lines, totals) {
  const out = new Map(), loose = new Map(), add = (n, t, w) => { const N = num(n); if (!totals.has(+t) || N === '0' || (/^\d+$/.test(N) && +N > +t + 180)) return; const k = N + '/' + +t; out.set(k, (out.get(k) || 0) + w); };
  const dig = s => s.replace(/[Oo@Q°]/g, '0').replace(/[Il|!\]\[]/g, '1').replace(/[Zz]/g, '2').replace(/[Ss]/g, '5').replace(/B/g, '8');
  for (const line of lines) {
    for (const m of line.matchAll(/(?<![A-Za-z0-9])((?:TG|GG|SV|RC|H)?)\s?([0-9OoIl|SsBZzQ@]{1,3})\s?[\/\\]\s?(?:TG|GG|SV|RC|H)?\s?([0-9OoIl|SsBZzQ@]{2,3})/g)) { const n = dig(m[2]), t = dig(m[3]); if (/^\d+$/.test(n + t)) { if (m[1]) loose.set(num(m[1] + n), 2); add(m[1] + n, t, 4); if (t.length === 3) add(m[1] + n, t.slice(0, 2), .5); } }
    for (const m of line.matchAll(/[0-9OoIl|!\[\]SsBZQ@\/\\]{5,9}/g)) { // the slash often reads as 1, 7 or nothing
      const s = dig(m[0].replace(/[\/\\]/g, '/')); if ((m[0].match(/\d/g) || []).length < 4) continue;
      for (let a = 0; a <= Math.min(2, s.length - 5); a++) for (const nl of [3, 2, 1]) for (const g of [1, 0]) for (const tl of [3, 2]) {
        const n = s.slice(a, a + nl), c = s.slice(a + nl, a + nl + g), t = s.slice(a + nl + g, a + nl + g + tl), rest = s.length - (a + nl + g + tl);
        if (t.length < tl || rest < 0 || rest > 2 || !/^\d+$/.test(n + t) || (g && !/[\/17]/.test(c))) continue; add(n, t, (tl === 2 && /\d/.test(s[a + nl + g + tl] || '') ? .3 : 1) * (g ? 1.5 : .8) * (nl === 3 || n.length === t.length ? 1 : .4) * (a ? .5 : 1) * (rest ? .7 : 1));
      }
    }
    for (const m of line.matchAll(/(?<![A-Za-z0-9\/])((?:SWSH|SM|XY|BW|TG|GG|DP|HGSS)?\d{2,3})(?![0-9])/g)) loose.set(num(m[1]), (loose.get(num(m[1])) || 0) + 1);
  }
  return {pairs:[...out].map(([k, w]) => { const [n, t] = k.split('/'); loose.set(n, (loose.get(n) || 0) + w); return {n, total:+t, w}; }).sort((a, b) => b.w - a.w), loose};
}
// Names worth searching for, best first.
function guessNames(lines, known) {
  const hits = []; for (const n of known) { const k = letters(n); if (k.length < 3) continue; const f = nameFit(n, lines); if (f >= (k.length < 6 ? .8 : .68)) hits.push({name:n, fit:f, size:k.length}); }
  hits.sort((a, b) => b.fit * Math.min(8, b.size) - a.fit * Math.min(8, a.size));
  const skip = /^(stage|basic|trainer|item|supporter|evolves|from|pokemon|tool|stadium|energy|special|ability|form|mega|evolved|team|this|that|your|when)$/, words = [];
  for (const l of lines) { const w = String(l).split(/[^A-Za-z\u00c0-\u00ff'\u2019]+/).filter(x => x.length > 3 && !skip.test(letters(x))); if (w.length) words.push(...(w.length > 1 && w.length < 5 ? [w.join(' ')] : []), ...w.sort((a, b) => b.length - a.length).slice(0, 3)); }
  return {names:hits.slice(0, 3), words:[...new Set(words)].slice(0, 6)};
}
const api = {num, norm, nameKey, cents, tier, quotes, slim, parseDeck, analyze, cheapest, mulligan, openOdds, prizedOdds, gradeCalc, parseCSV, toCSV, checkBackup, isEnglish, nameFit, readNumbers, guessNames};
if (typeof module !== 'undefined') module.exports = api; else root.Core = api;
})(typeof self !== 'undefined' ? self : this);
