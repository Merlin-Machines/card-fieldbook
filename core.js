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
const api = {num, norm, nameKey, cents, tier, quotes, slim, parseDeck, analyze, cheapest, mulligan, openOdds, prizedOdds, gradeCalc, parseCSV, toCSV, checkBackup, isEnglish};
if (typeof module !== 'undefined') module.exports = api; else root.Core = api;
})(typeof self !== 'undefined' ? self : this);
