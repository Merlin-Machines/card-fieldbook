'use strict';
const C = Core, API = 'https://api.tcgdex.net/v2/en/', KEY = 'fieldbook:v1', SETS = 'fieldbook:sets';
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const usd = v => v == null ? 'No price' : (v / 100).toLocaleString('en-US', {style:'currency', currency:'USD'});
const pct = x => x == null ? '–' : (x > 0 && x < .001 ? '<0.1' : (x * 100).toFixed(x < .1 ? 1 : 0)) + '%';
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
const uid = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
const NAMES = {holofoil:'Holo', reverseHolofoil:'Reverse holo', normal:'Normal', ebGamesStamp:'EB Games stamp', masterBallReverseHolofoil:'Master Ball reverse', pokeBallReverseHolofoil:'Poké Ball reverse', playPokemonStampHolofoil:'Play! Pokémon stamp', cosmosHolofoil:'Cosmos holo'};
const label = v => NAMES[v] || v;
const TITLES = {collection:'Cards', decks:'Decks', grading:'Grading', backup:'Backup'};
const blank = () => ({app:'fieldbook', v:1, lots:[], cards:{}, decks:[], snaps:[], grades:{}, backedUp:''});

/* ---------- saved data ---------- */
let S = blank(), broken = false;
try { const raw = localStorage.getItem(KEY); if (raw) S = {...blank(), ...C.checkBackup(JSON.parse(raw))}; }
catch (e) { broken = true; }
function save() {
  if (broken) throw Error("Fieldbook couldn't read what is saved on this device, so it won't write over it. Open a backup file from the Backup tab.");
  const used = new Set(S.lots.map(l => l.card));
  for (const d of S.decks) for (const id of d.ids || []) used.add(id);
  for (const id of Object.keys(S.cards)) if (!used.has(id)) delete S.cards[id];
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch { throw Error("This device wouldn't save the change. Turn off private browsing or free some space, then try again."); }
}
// Another tab may have saved since this one loaded.
addEventListener('storage', e => { if (e.key === KEY && e.newValue) try { S = {...blank(), ...C.checkBackup(JSON.parse(e.newValue))}; render(); } catch {} });
// Change saved data in one go: if it can't be saved, nothing changes.
function change(f) { const before = JSON.stringify(S); try { const r = f(); save(); render(); return r; } catch (e) { S = JSON.parse(before); render(); throw e; } }

/* ---------- card database ---------- */
async function api(path, tries = 2) {
  let res;
  try { res = await fetch(API + path); }
  catch { if (tries) { await new Promise(r => setTimeout(r, 600)); return api(path, tries - 1); } throw Error("Can't reach the card database. Check your connection and try again."); }
  if (res.status === 404) return null;
  if (!res.ok) { if (tries) { await new Promise(r => setTimeout(r, 1200)); return api(path, tries - 1); } throw Error('The card database is busy. Try again in a minute.'); }
  return res.json();
}
let setInfo = {}; try { setInfo = JSON.parse(localStorage.getItem(SETS)) || {}; } catch {}
const setCards = {}; let setList;
const allSets = () => setList ||= api('sets').then(r => (r || []).slice().reverse()).catch(e => { setList = null; throw e; });
async function loadSet(id) {
  if (setCards[id]) return setCards[id];
  const d = await api('sets/' + encodeURIComponent(id)); if (!d) return null;
  setInfo[id] = [d.name, ((d.abbreviation || {}).official || d.tcgOnline || id).toUpperCase(), (d.serie || {}).id || ''];
  try { localStorage.setItem(SETS, JSON.stringify(setInfo)); } catch {}
  return setCards[id] = d.cards || [];
}
const setCode = async id => { if (!setInfo[id]) await loadSet(id); return (setInfo[id] || [])[1] || id.toUpperCase(); };
// Look through sets, newest first, until the code turns up. What it learns is kept for next time.
async function setsFor(code) {
  code = code.toUpperCase();
  const hit = () => Object.keys(setInfo).filter(i => setInfo[i][1] === code && setInfo[i][2] !== 'tcgp');
  if (hit().length) return hit();
  const todo = (await allSets()).map(s => s.id).filter(i => !setInfo[i]);
  for (let i = 0; i < todo.length; i += 6) { await Promise.all(todo.slice(i, i + 6).map(loadSet)); if (hit().length) return hit(); }
  return [];
}
async function byCode(code, n) {
  const out = [];
  for (const id of await setsFor(code)) for (const c of await loadSet(id) || []) if (C.num(c.localId) === C.num(n)) out.push({...c, set:setInfo[id][0], code:setInfo[id][1]});
  return out;
}
const sid = id => id.replace(/-[^-]*$/, ''), wordy = s => ' ' + s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
const byName = async q => (await api('cards?name=like:' + encodeURIComponent(q) + '&pagination:page=1&pagination:itemsPerPage=500') || []);
async function card(id, fresh) {
  if (S.cards[id] && !fresh) return S.cards[id];
  const d = await api('cards/' + encodeURIComponent(id));
  if (!d || d.id !== id) throw Object.assign(Error('That card is missing from the card database.'), {gone:true});
  return C.slim(d, await setCode((d.set || {}).id || sid(id)));
}
async function pool(items, n, f) { const q = [...items]; await Promise.all(Array.from({length:Math.min(n, q.length)}, async () => { while (q.length) await f(q.shift()); })); }

/* ---------- page ---------- */
function note(msg, bad) { $('status').hidden = !msg; $('status').textContent = msg || ''; $('status').classList.toggle('error', !!bad); if (msg) $('status').scrollIntoView({block:'nearest'}); }
async function job(btn, f) {
  if (btn) btn.disabled = true;
  try { await f(); }
  catch (e) { const d = document.querySelector('dialog[open]'); if (d) { let p = d.querySelector('.derr'); if (!p) { p = document.createElement('p'); p.className = 'derr'; p.setAttribute('role', 'alert'); d.append(p); } p.textContent = e.message; p.scrollIntoView({block:'nearest'}); } else note(e.message, true); }
  finally { if (btn) btn.disabled = false; }
}
const clearErr = () => document.querySelectorAll('.derr').forEach(e => e.remove());
const on = (id, f) => $(id).addEventListener('click', e => job(e.currentTarget, f));
function route() {
  const p = location.hash.slice(1) in TITLES ? location.hash.slice(1) : 'collection';
  document.querySelectorAll('.page').forEach(x => x.hidden = x.id !== p);
  document.querySelectorAll('nav a').forEach(a => a.hash === '#' + p ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  $('title').textContent = TITLES[p]; $('openAdd').hidden = p !== 'collection'; note(''); scrollTo(0, 0);
}
addEventListener('hashchange', route);
const pic = (c, q = 'low') => c.image && c.image.startsWith('https://assets.tcgdex.net/') ? '<img loading="lazy" alt="" src="' + esc(c.image) + '/' + q + '.webp">' : '<i class="noimg"></i>';
const lotTotal = l => (l.price || 0) * l.quantity;
function render() {
  const n = S.lots.reduce((s, l) => s + l.quantity, 0);
  $('value').textContent = usd(S.lots.reduce((s, l) => s + lotTotal(l), 0));
  const [a, b] = S.snaps.slice(-2).reverse();
  $('baseline').textContent = !a ? 'Refresh prices to start tracking changes.' : 'Prices refreshed ' + a.day + (b ? ' · ' + (a.total >= b.total ? 'up ' : 'down ') + usd(Math.abs(a.total - b.total)) + ' since ' + b.day + ', new cards included' : '');
  $('metrics').innerHTML = [['Cards', n], ['Different cards', new Set(S.lots.map(l => l.card)).size], ['With a price', S.lots.reduce((s, l) => s + (l.price != null ? l.quantity : 0), 0)]].map(([k, v]) => '<div><b>' + v + '</b><span>' + k + '</span></div>').join('');
  $('welcome').hidden = !!S.lots.length; $('prices').hidden = !S.lots.length;
  holdings();
  const cur = $('deckchoice').value;
  $('deckchoice').innerHTML = '<option value="">New deck</option>' + S.decks.map(d => '<option value="' + esc(d.id) + '">' + esc(d.title) + '</option>').join('');
  $('deckchoice').value = S.decks.some(d => d.id === cur) ? cur : '';
  $('gradelist').innerHTML = sorted('value').map(l => { const c = S.cards[l.card]; let r = 'Not checked yet'; const g = S.grades[l.uid]; if (g) try { const x = C.gradeCalc(g, l.price); r = x.flag + ' · ' + (x.net < 0 ? 'loses ' : 'gains ') + usd(Math.abs(x.net)); } catch { r = 'Needs a card price'; } return '<li><button data-grade="' + esc(l.uid) + '">' + pic(c) + '<span><b>' + esc(c.name) + '</b><small>' + esc(c.code + ' ' + c.num + ' · ' + label(l.variant)) + '</small><small>' + esc(r) + '</small></span><em>' + usd(l.price) + '</em></button></li>'; }).join('') || '<li class="empty">Log a card first.</li>';
  $('lastbackup').textContent = S.backedUp ? 'Last backup: ' + S.backedUp + '.' : S.lots.length ? "You haven't saved a backup yet." : '';
}
function sorted(by) {
  const k = {value:(a, b) => lotTotal(b) - lotTotal(a), name:(a, b) => S.cards[a.card].name.localeCompare(S.cards[b.card].name), new:(a, b) => b.added.localeCompare(a.added), set:(a, b) => (S.cards[a.card].code + ' ' + S.cards[a.card].num).localeCompare(S.cards[b.card].code + ' ' + S.cards[b.card].num, undefined, {numeric:true})}[by];
  return [...S.lots].sort(k);
}
let shown = 100;
function holdings() {
  const q = C.norm($('filter').value);
  const rows = sorted($('sort').value).filter(l => { const c = S.cards[l.card]; return !q || C.norm([c.name, c.code, c.num, c.set, label(l.variant), l.location, l.tier].join('')).includes(q); });
  $('holdings').innerHTML = rows.slice(0, shown).map(l => { const c = S.cards[l.card]; return '<li><button data-edit="' + esc(l.uid) + '">' + pic(c) + '<span><b>' + (l.quantity > 1 ? l.quantity + ' × ' : '') + esc(c.name) + '</b><small>' + esc(c.code + ' ' + c.num + ' · ' + label(l.variant) + (l.condition !== 'Not checked' ? ' · ' + l.condition : '')) + '</small><small>' + esc([l.tier, l.location].filter(Boolean).join(' · ')) + '</small></span><em>' + usd(l.price == null ? null : lotTotal(l)) + (l.quantity > 1 && l.price != null ? '<small>' + usd(l.price) + ' each</small>' : '') + '</em></button></li>'; }).join('')
    + (rows.length > shown ? '<li><button id="more" class="more">Show more (' + (rows.length - shown) + ')</button></li>' : '') + (S.lots.length && !rows.length ? '<li class="empty">No cards match.</li>' : '');
}
$('filter').oninput = $('sort').onchange = () => { shown = 100; holdings(); };

/* ---------- log and edit cards ---------- */
let turn = 0, timer;
function openAdd() { turn++; clearErr(); $('query').value = ''; $('matches').innerHTML = $('confirm').innerHTML = ''; $('hint').textContent = 'On an iPhone you can tap in the box and choose Scan Text to read the name off the card.'; $('finder').hidden = false; $('addh').textContent = 'Log a card'; $('add').showModal(); $('query').focus(); }
$('openAdd').onclick = openAdd;
document.querySelectorAll('.close').forEach(b => b.onclick = () => b.closest('dialog').close());
$('add').addEventListener('close', () => turn++);
$('query').oninput = () => { clearTimeout(timer); timer = setTimeout(find, 350); };
async function find() {
  const me = ++turn, q = $('query').value.trim(); clearErr(); $('confirm').innerHTML = '';
  if (q.length < 2) { $('matches').innerHTML = $('hint').textContent = ''; return; }
  $('hint').textContent = 'Looking…';
  try {
    // "Charizard 199" is a name and number, "MEG 77" is a set code and number. A whole-word name match wins.
    const m = q.match(/^(.+?)\s+#?\s*([A-Za-z]{0,4}\d+[A-Za-z]?)(?:\s*\/\s*\w+)?$/); let rows = [];
    if (m) { rows = (await byName(m[1])).filter(c => C.num(c.localId) === C.num(m[2]) && wordy(c.name).includes(wordy(m[1]))); if (me === turn && !rows.length && /^[A-Za-z0-9.-]{2,8}$/.test(m[1])) rows = await byCode(m[1], m[2]); }
    if (me === turn && !rows.length) rows = await byName(q);
    const all = await allSets(), order = Object.fromEntries(all.map((s, i) => [s.id, i])), names = Object.fromEntries(all.map(s => [s.id, s.name]));
    if (me !== turn) return;
    rows = rows.map(c => ({...c, set:c.set || names[sid(c.id)] || sid(c.id), code:c.code || (setInfo[sid(c.id)] || [])[1]})).filter(c => (setInfo[sid(c.id)] || [])[2] !== 'tcgp' && !(c.image || '').includes('/tcgp/'))
      .sort((a, b) => (order[sid(a.id)] ?? 1e4) - (order[sid(b.id)] ?? 1e4));
    $('hint').textContent = rows.length ? (rows.length > 60 ? 'Newest 60 of ' + rows.length + ' shown. Add the card number after the name to find yours.' : 'Tap your card.') : 'No match. Check the spelling, or try the set code and number from the bottom corner.';
    $('matches').innerHTML = rows.slice(0, 60).map(c => '<button data-pick="' + esc(c.id) + '">' + pic(c) + '<span><b>' + esc(c.name) + '</b><small>' + esc((c.code ? c.code + ' ' : '#') + c.localId + ' · ' + c.set) + '</small></span></button>').join('');
  } catch (e) { if (me === turn) $('hint').textContent = e.message; }
}
const opts = (list, v) => list.map(x => '<option value="' + esc(x) + '"' + (x === v ? ' selected' : '') + '>' + esc(label(x)) + '</option>').join('');
async function choose(id, lot) {
  const me = ++turn; $('matches').innerHTML = ''; $('finder').hidden = !!lot; $('hint').textContent = lot ? '' : 'Getting the card…';
  const c = await card(id); if (me !== turn) return; $('hint').textContent = '';
  const finishes = [...new Set([...Object.keys(c.quotes), ...(lot ? [lot.variant] : []), 'normal', 'reverseHolofoil', 'holofoil'])];
  $('confirm').innerHTML = '<div class="preview">' + pic(c) + '<div><h3>' + esc(c.name) + '</h3><p>' + esc(c.set) + '<br>' + esc(c.code + ' ' + c.num) + '</p><small>Standard: ' + esc(c.legal) + (c.mark ? ' · Mark ' + esc(c.mark) : '') + '</small></div></div><form id="lotform"><div class="grid">'
    + '<label>How many<input name="quantity" type="number" inputmode="numeric" min="1" max="100000" required value="' + (lot ? lot.quantity : 1) + '"></label><label>Finish<select name="variant">' + opts(finishes, lot ? lot.variant : finishes[0]) + '</select></label>'
    + '<label>Condition<select name="condition">' + opts(['Not checked', 'NM', 'LP', 'MP', 'HP', 'Damaged'], lot ? lot.condition : '') + '</select></label><label>Language<input name="language" required maxlength="30" value="' + esc(lot ? lot.language : 'English') + '"></label>'
    + '<label>Storage<select name="tier"><option value="">Pick by value</option>' + opts(['Bulk box', 'Binder', 'Toploader', 'Separate'], lot ? lot.tier : '') + '</select></label><label>Box or page<input name="location" maxlength="60" value="' + esc(lot ? lot.location : '') + '"></label>'
    + '<label>Paid each ($)<input name="paid" inputmode="decimal" value="' + (lot && lot.paid != null ? (lot.paid / 100).toFixed(2) : '') + '"></label><label>My own price ($)<input name="manual" inputmode="decimal" value="' + (lot && lot.source === 'Your price' ? (lot.price / 100).toFixed(2) : '') + '"></label><label>Date added<input name="added" type="date" required value="' + esc(lot ? lot.added : today()) + '"></label></div>'
    + '<p id="quoted" class="small"></p><div class="row"><button class="primary">' + (lot ? 'Save changes' : 'Save card') + '</button>' + (lot ? '<button type="button" id="remove" class="danger">Remove card</button>' : '') + '</div></form>';
  const f = $('lotform'), show = () => { const q = c.quotes[f.variant.value]; $('quoted').textContent = q ? usd(q[0]) + ' TCGplayer market price, near mint, ' + q[1] : 'No market price for this finish. You can enter your own.'; };
  f.variant.onchange = show; show();
  f.onsubmit = e => { e.preventDefault(); clearErr(); job(f.querySelector('.primary'), async () => {
    const d = Object.fromEntries(new FormData(f)), manual = C.cents(d.manual), q = c.quotes[d.variant], fair = C.isEnglish(d.language) && ['Not checked', 'NM'].includes(d.condition);
    const p = manual != null ? [manual, 'Your price', today()] : q && fair ? [q[0], 'TCGplayer via TCGdex', q[1]] : [null, '', ''];
    const l = {uid:lot ? lot.uid : uid(), card:id, quantity:parseInt(d.quantity, 10), variant:d.variant, condition:d.condition, language:d.language.trim(), tier:d.tier || C.tier(p[0]), location:d.location.trim(), paid:C.cents(d.paid), added:d.added, price:p[0], source:p[1], asof:p[2]};
    change(() => { S.cards[id] = c; const i = S.lots.findIndex(x => x.uid === l.uid); if (i < 0) S.lots.push(l); else S.lots[i] = l; });
    $('add').close(); note((lot ? 'Saved changes to ' : 'Saved ') + c.name + '.'); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }); };
  if (lot) twice($('remove'), 'Tap again to remove', () => { change(() => { S.lots = S.lots.filter(x => x.uid !== lot.uid); delete S.grades[lot.uid]; }); $('add').close(); note('Removed ' + c.name + '.'); });
}
function twice(btn, ask, f) { const was = btn.textContent; let armed = false; btn.onclick = () => { if (armed) { armed = false; btn.textContent = was; return job(btn, async () => f()); } armed = true; btn.textContent = ask; setTimeout(() => { if (armed) { armed = false; btn.textContent = was; } }, 4000); }; }
document.addEventListener('click', e => {
  const b = e.target.closest('[data-edit],[data-pick],[data-grade],#more'); if (!b) return;
  if (b.id === 'more') { shown += 200; return holdings(); }
  if (b.dataset.grade) return grade(S.lots.find(l => l.uid === b.dataset.grade));
  if (b.dataset.edit) { const l = S.lots.find(x => x.uid === b.dataset.edit); openAdd(); $('addh').textContent = 'Edit card'; return job(null, () => choose(l.card, l)); }
  job(b, () => choose(b.dataset.pick));
});

/* ---------- prices ---------- */
on('prices', async () => {
  const ids = Object.keys(S.cards), got = {}; let done = 0, failed = 0; // owned cards and cards in saved decks
  await pool(ids, 4, async id => { try { got[id] = await card(id, true); } catch (e) { if (e.gone) got[id] = S.cards[id]; else failed++; } note('Checking prices: ' + ++done + ' of ' + ids.length); });
  if (failed) throw Error("Couldn't check " + failed + ' of ' + ids.length + ' cards, so nothing was changed. Try again in a minute.');
  let moved = 0;
  change(() => { Object.assign(S.cards, got);
    for (const l of S.lots) { const q = S.cards[l.card].quotes[l.variant]; if (l.source === 'Your price' || !q || !q[1] || !C.isEnglish(l.language) || !['Not checked', 'NM'].includes(l.condition)) continue; if (l.price !== q[0]) moved++; Object.assign(l, {price:q[0], source:'TCGplayer via TCGdex', asof:q[1]}); }
    const day = today(), total = S.lots.reduce((s, l) => s + lotTotal(l), 0); S.snaps = S.snaps.filter(s => s.day !== day).concat({day, total}).slice(-400); });
  note(moved + (moved === 1 ? ' price' : ' prices') + ' changed.');
});

/* ---------- decks ---------- */
function pickDeck() { const d = S.decks.find(x => x.id === $('deckchoice').value); $('deckname').value = d ? d.title : ''; $('deckbody').value = d ? d.body : ''; $('deckresult').innerHTML = ''; $('deldeck').hidden = !d; if (d) job(null, () => check(d.body)); }
$('deckchoice').onchange = pickDeck;
on('newdeck', async () => { $('deckchoice').value = ''; pickDeck(); $('deckname').focus(); });
let deckTurn = 0;
async function check(body) {
  const me = ++deckTurn, rows = C.parseDeck(body), found = {};
  $('deckresult').innerHTML = '<p class="small">Checking ' + rows.length + ' cards…</p>';
  try {
    for (const code of new Set(rows.map(r => r.code))) await setsFor(code); // one code at a time, so the same set isn't fetched twice
    await pool(rows, 4, async r => { const all = await byCode(r.code, r.num), same = c => C.nameKey(c.name) === C.nameKey(r.name); let hit = all.find(same); if (!hit) for (const c of (await byName(r.name.replace(/\s+\([^)]+\)$/, ''))).filter(c => same(c) && C.num(c.localId) === r.num)) if (await setCode(sid(c.id)) === r.code && setInfo[sid(c.id)][2] !== 'tcgp') { hit = c; break; } if (hit) found[r.code + ' ' + r.num + ' ' + r.name] = await card(hit.id); });
  } catch (e) { if (me === deckTurn) $('deckresult').innerHTML = ''; throw e; }
  const cards = {...S.cards}; for (const c of Object.values(found)) cards[c.id] = c;
  const a = C.analyze(rows, S.lots, cards, (code, n, name) => found[code + ' ' + n + ' ' + name] || null);
  if (me === deckTurn) showDeck(a);
  return {a, found};
}
function showDeck(a) {
  const N = a.total, basic = r => /^Pokémon - Basic/.test(r.type), B = a.rows.filter(basic).reduce((s, r) => s + r.q, 0), lost = a.rows.filter(r => !r.id).length;
  const banned = a.rows.filter(r => r.legal === 'not legal').length;
  $('deckresult').innerHTML = '<div class="score"><strong>' + a.owned + ' of ' + N + '</strong> owned' + (a.owned < N ? ' · about ' + usd(a.cost) + ' to finish' + (a.unpriced ? ', plus ' + a.unpriced + ' with no price' : '') : '') + '</div>'
    + (N !== 60 ? '<p class="warn">This list has ' + N + ' cards. A tournament deck needs exactly 60.</p>' : '') + (lost ? '<p class="warn">' + lost + (lost === 1 ? ' line was' : ' lines were') + " not found, so check the spelling, set code and number.</p>" : '')
    + (banned ? '<p class="warn">' + banned + (banned === 1 ? ' card is' : ' cards are') + ' marked not legal in Standard for that printing.</p>' : '')
    + (B && N >= 8 ? '<p class="small">' + pct(C.mulligan(N, B)) + ' chance of a mulligan, with ' + B + ' Basic Pokémon.</p>' : '')
    + ['Pokémon', 'Trainer', 'Energy', ''].map(k => { const rows = a.rows.filter(r => r.kind === k); return rows.length ? '<h3>' + (k || 'Other') + ' (' + rows.reduce((s, r) => s + r.q, 0) + ')</h3><ul class="list">' + rows.map(r => '<li><div class="line">' + pic(r) + '<span><b>' + r.q + ' × ' + esc(r.name) + '</b><small>' + esc(r.code + ' ' + r.num) + (r.legal !== 'legal' ? ' · ' + esc(r.legal) : '') + '</small><small>In opening hand ' + pct(C.openOdds(N, B, r.q, basic(r) ? r.q : 0)) + ' · all prized ' + pct(C.prizedOdds(N, r.q)) + '</small>' + (r.otherPrints && r.missing ? '<small>You own ' + r.otherPrints + ' in another printing. Compare the text.</small>' : '') + '</span><em class="' + (r.missing ? 'short' : 'ok') + '">' + (r.missing ? 'Need ' + r.missing + '<small>' + usd(r.price == null ? null : r.price * r.missing) + '</small>' : 'Have it') + '</em></div></li>').join('') + '</ul>' : ''; }).join('');
}
on('savedeck', async () => {
  const title = $('deckname').value.trim(), body = $('deckbody').value, id = $('deckchoice').value || uid();
  if (!title) throw Error('Give the deck a name first.');
  const {found} = await check(body), ids = Object.values(found).map(c => c.id);
  change(() => { for (const c of Object.values(found)) S.cards[c.id] = c; const d = {id, title, body, ids}, i = S.decks.findIndex(x => x.id === id); if (i < 0) S.decks.push(d); else S.decks[i] = d; });
  $('deckchoice').value = id; $('deldeck').hidden = false; note('Deck saved.');
});
on('copydeck', async () => { if (!$('deckbody').value.trim()) throw Error('There is no list to copy yet.'); try { await navigator.clipboard.writeText($('deckbody').value); note('List copied. Paste it into Pokémon TCG Live.'); } catch { $('deckbody').select(); throw Error('Copying was blocked. The list is selected, so copy it by hand.'); } });
twice($('deldeck'), 'Tap again to delete', () => { change(() => { S.decks = S.decks.filter(d => d.id !== $('deckchoice').value); }); $('deckchoice').value = ''; pickDeck(); note('Deck deleted.'); });

/* ---------- grading ---------- */
function grade(l) {
  const c = S.cards[l.card], p = S.grades[l.uid] || {company:'PSA', fee:'', shipping:'', insurance:'', outcomes:[{grade:'8', p:20}, {grade:'9', p:55}, {grade:'10', p:25}]};
  clearErr();
  $('gradeform').innerHTML = '<div class="preview">' + pic(c) + '<div><h3>' + esc(c.name) + '</h3><p>' + esc(c.code + ' ' + c.num + ' · ' + label(l.variant)) + '<br>Raw price: ' + usd(l.price) + '</p></div></div><form id="gf"><div class="grid">' + [['company', 'Grading company'], ['fee', 'Grading fee ($)'], ['shipping', 'Shipping both ways ($)'], ['insurance', 'Insurance ($)']].map(([k, t]) => '<label>' + t + '<input name="' + k + '"' + (k === 'company' ? '' : ' inputmode="decimal" required') + ' value="' + esc(p[k]) + '"></label>').join('') + '</div><p class="small">Look up recent sold prices for each grade, on eBay for example. The starting chances are only a guess.</p>' + p.outcomes.map(o => '<div class="g3"><label>Grade<input class="g" required value="' + esc(o.grade) + '"></label><label>Chance (%)<input class="p" inputmode="decimal" required value="' + esc(o.p) + '"></label><label>Sold for ($)<input class="s" inputmode="decimal" value="' + esc(o.sold ?? '') + '"></label></div>').join('') + '<label class="tick"><input type="checkbox" name="inspected"' + (p.inspected ? ' checked' : '') + '> I looked this card over closely</label><button class="primary">Work it out</button></form>';
  $('gf').onsubmit = e => { e.preventDefault(); clearErr(); job(e.target.querySelector('.primary'), async () => {
    if (l.price == null) throw Error('Give this card a price first, from the Cards tab.');
    const plan = Object.fromEntries(new FormData(e.target)); plan.inspected = !!plan.inspected; plan.outcomes = [...e.target.querySelectorAll('.g3')].map(r => ({grade:r.querySelector('.g').value, p:Number(r.querySelector('.p').value), sold:r.querySelector('.s').value}));
    const r = C.gradeCalc(plan, l.price); change(() => { S.grades[l.uid] = plan; }); $('grader').close(); note(c.name + ': ' + r.flag.toLowerCase() + '. Expected ' + (r.net < 0 ? 'loss ' : 'gain ') + usd(Math.abs(r.net)) + '.');
  }); };
  $('grader').showModal();
}

/* ---------- backup ---------- */
async function give(name, type, text) {
  const file = new File([text], name, {type});
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare && navigator.canShare({files:[file]})) { try { await navigator.share({files:[file]}); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true;
}
on('save', async () => { if (await give('Fieldbook-backup-' + today() + '.json', 'application/json', JSON.stringify({...S, backedUp:today()}))) { change(() => { S.backedUp = today(); }); note('Backup file made. Check that it is where you saved it.'); } });
on('exportcsv', async () => { if (!S.lots.length) throw Error('There are no cards to save yet.'); await give('Fieldbook-' + today() + '.csv', 'text/csv', C.toCSV(S.lots, S.cards)); });
$('restore').onchange = () => job(null, async () => {
  const f = $('restore').files[0]; $('restoreask').innerHTML = ''; if (!f) return;
  let o; try { o = JSON.parse(await f.text()); } catch { throw Error('That is not a Fieldbook backup file.'); }
  o = {...blank(), ...C.checkBackup(o)};
  $('restoreask').innerHTML = '<p class="warn">This backup has ' + o.lots.reduce((s, l) => s + l.quantity, 0) + ' cards and ' + o.decks.length + ' decks. It will replace the ' + S.lots.reduce((s, l) => s + l.quantity, 0) + ' cards on this device.</p><button class="primary" id="doit">Replace with this backup</button>';
  $('doit').onclick = e => job(e.currentTarget, async () => { broken = false; change(() => { S = o; }); $('restoreask').innerHTML = ''; $('restore').value = ''; pickDeck(); note('Backup opened.'); });
});
on('importcsv', async () => {
  const f = $('csv').files[0]; if (!f) throw Error('Choose a CSV file first.');
  const rows = C.parseCSV(await f.text()), need = ['name', 'number', 'set', 'quantity', 'price_variant'];
  if (!rows.length || need.some(k => !(k in rows[0]))) throw Error('This needs a CSV with name, number, set, quantity and price_variant columns.');
  const sets = await allSets(), add = [], cards = {}; let n = 0;
  for (const r of rows) {
    note('Reading card ' + ++n + ' of ' + rows.length); const where = 'Row ' + (n + 1) + ', ' + r.name + ': ';
    let id = r.card_id;
    if (!id) { const name = {'Mega Evolution Black Star Promos':'MEP Black Star Promos'}[r.set] || r.set, s = sets.find(x => C.norm(x.name) === C.norm(name)), c = s && (await loadSet(s.id) || []).find(x => C.num(x.localId) === C.num(r.number)); if (!c || C.norm(c.name) !== C.norm(r.name)) throw Error(where + 'the set, number and name must match one card. Nothing was imported.'); id = c.id; }
    const c = cards[id] ||= await card(id); if (C.norm(c.name) !== C.norm(r.name)) throw Error(where + "the name doesn't match that card. Nothing was imported.");
    const q = Number(r.quantity); if (!Number.isInteger(q) || q < 1 || q > 100000) throw Error(where + 'check the quantity. Nothing was imported.');
    const quote = c.quotes[r.price_variant], own = C.cents(r.market_price_usd), p = own != null ? [own, r.price_source || 'From your CSV', (r.price_date || today()).slice(0, 10)] : quote ? [quote[0], 'TCGplayer via TCGdex', quote[1]] : [null, '', ''];
    add.push({uid:/^[a-f0-9]{32}$/i.test(r.uid || '') ? r.uid : uid(), hasId:!!r.uid, card:id, quantity:q, variant:r.price_variant, condition:!r.condition || r.condition === 'Unassessed' ? 'Not checked' : r.condition, language:r.language || 'English', tier:r.tier || C.tier(p[0]), location:r.location || '', paid:C.cents(r.purchase_price_usd), added:/^\d{4}-\d\d-\d\d/.test(r.added_at || '') ? r.added_at.slice(0, 10) : today(), price:p[0], source:p[1], asof:p[2]});
  }
  const same = l => [l.card, l.variant, l.added, l.quantity].join('|'), have = new Set(S.lots.map(same)); let copies = 0, skipped = 0;
  change(() => { Object.assign(S.cards, cards); for (const {hasId, ...l} of add) { const i = S.lots.findIndex(x => x.uid === l.uid); if (i >= 0) S.lots[i] = l; else if (!hasId && have.has(same(l))) { skipped++; continue; } else S.lots.push(l); copies += l.quantity; } });
  $('csv').value = ''; note(copies + ' cards imported.' + (skipped ? ' ' + skipped + ' rows were already here, so they were skipped.' : ''));
});

render(); pickDeck(); route();
if (broken) note("Fieldbook couldn't read what is saved on this device. Nothing was erased. Open a backup file from the Backup tab.", true);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
