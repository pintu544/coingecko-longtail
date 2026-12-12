import {
  ALERT_RULES, FACTORS, SAMPLE_AT, getAlerts, normalizeSnapshot, samplePools,
  scorePool, summarizeCohorts,
} from './risk.mjs';

const PUBLIC = {
  name: 'GeckoTerminal',
  root: 'https://api.geckoterminal.com/api/v2',
};
const PRO = {
  name: 'CoinGecko Pro',
  root: 'https://pro-api.coingecko.com/api/v3/onchain',
};
const FEEDS = [['Trending', 'trending_pools'], ['New', 'new_pools']];
const KEY_STORAGE = 'longtail-radar:pro-key';
const WATCH_STORAGE = 'longtail-radar:watchlist';
const $ = (id) => document.getElementById(id);
const state = {
  snapshot: null,
  controller: null,
  sort: 'score',
  direction: 'descending',
  watching: false,
  rows: new Map(),
};

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const utc = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
});
const dash = '—';
const pair = (pool) => `${pool.symbol} / ${pool.quote}`;
const shortUSD = (value) => value == null ? dash : value < 1000 ? usd.format(value) : `$${compact.format(value)}`;
const exactUSD = (value) => value == null ? dash : usd.format(value);
const pct = (value) => value == null ? dash : `${value > 0 ? '+' : ''}${compact.format(value)}%`;
const ratio = (value) => value == null ? dash : `${compact.format(value)}×`;
const duration = (hours) => {
  if (hours == null) return dash;
  if (hours < 1) return hours < 1 / 60 ? '<1m' : `${Math.floor(hours * 60)}m`;
  if (hours < 24) return `${Math.floor(hours)}h`;
  return `${compact.format(Math.floor(hours / 24))}d`;
};

function make(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content != null) element.textContent = content;
  return element;
}

function readStorage(type, key) {
  try {
    return window[type].getItem(key);
  } catch {
    return null;
  }
}

async function requestFeed(provider, source, endpoint, key, signal) {
  const url = new URL(`${provider.root}/networks/solana/${endpoint}`);
  url.searchParams.set('include', 'base_token,quote_token,dex');
  const headers = provider === PRO
    ? { 'x-cg-pro-api-key': key }
    : { Accept: 'application/json;version=20230203' };

  const response = await fetch(url, { headers, signal, credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return { source, payload: await response.json() };
}

function failureMessage(error, provider) {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return `${provider.name} timed out.`;
  if (error?.message === 'HTTP 429') return `${provider.name} rate limit reached. Try refreshing in a minute.`;
  if (['HTTP 401', 'HTTP 403'].includes(error?.message) && provider === PRO) return 'CoinGecko Pro denied access. Check your key and plan in Data settings.';
  if (/^HTTP \d{3}$/.test(error?.message)) return `${provider.name} returned ${error.message}.`;
  return `${provider.name} did not return a usable snapshot. Check your connection and retry.`;
}

async function refresh() {
  state.controller?.abort();
  const controller = new AbortController();
  state.controller = controller;
  const key = readStorage('sessionStorage', KEY_STORAGE);
  const provider = key ? PRO : PUBLIC;
  const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), 10_000);
  $('refresh').disabled = true;
  $('copy-snapshot').disabled = true;
  $('refresh-label').textContent = 'Refreshing…';
  $('source-text').textContent = `Connecting to ${provider.name}…`;

  let result;
  try {
    const feeds = await Promise.all(FEEDS.map(([source, endpoint]) => requestFeed(provider, source, endpoint, key, controller.signal)));
    const at = Date.now();
    const pools = normalizeSnapshot(feeds, at);
    if (!pools.length) throw new Error('Empty snapshot');
    result = { mode: 'live', source: provider.name, at, pools };
  } catch (error) {
    if (state.snapshot?.mode === 'live') {
      result = { ...state.snapshot, warning: `Refresh failed — showing last live snapshot. ${failureMessage(error, provider)}`, stale: true,
        pools: state.snapshot.pools.map(({risk, ...pool}) => pool) };
    } else result = {
      mode: 'sample', source: 'Illustrative fixture', at: SAMPLE_AT,
      warning: failureMessage(error, provider), pools: samplePools(),
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }

  if (controller !== state.controller) return;
  state.controller = null;
  state.snapshot = { ...result, pools: result.pools.map((pool) => ({ ...pool, risk: scorePool(pool) })) };
  $('refresh').disabled = false;
  $('copy-snapshot').disabled = false;
  $('refresh-label').textContent = 'Refresh';
  renderSnapshot();
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (!sorted.length) return null;
  return sorted.length % 2 ? sorted[mid] : sorted[mid - 1] / 2 + sorted[mid] / 2;
}

function renderSnapshot() {
  const { mode, source, at, pools, warning } = state.snapshot;
  const trending = pools.filter((pool) => pool.sources.includes('Trending')).length;
  const fresh = pools.filter((pool) => pool.sources.includes('New')).length;
  const high = pools.filter((pool) => pool.risk.level === 'High').length;
  const rated = pools.filter((pool) => pool.risk.score !== null).length;
  $('mode').className = `source-chip ${mode}`;
  $('mode-label').textContent = mode === 'live' ? 'Live' : 'SAMPLE';
  $('source-text').textContent = warning ? (mode==='live'?warning:`Illustrative data. ${warning}`) : `${source} · Solana`;
  $('footer-source').textContent = mode==='live' ? `Solana data via ${source}` : 'SAMPLE fixture — not live data';
  const freshPools=pools.filter(p=>p.sources.includes('New')&&p.reserve!=null); const thin=freshPools.filter(p=>p.reserve<=10000).length;
  $('headline-insight').textContent = freshPools.length?`${thin} of ${freshPools.length} new-feed pools sit at or under $10k reserve in this snapshot.` : '';
  $('snapshot-time').dateTime = new Date(at).toISOString();
  $('snapshot-time').textContent = `${mode === 'sample' ? 'Fixture' : 'Fetched'} ${utc.format(at)} UTC`;
  $('snapshot-time').hidden = false;
  $('metric-pools').textContent = pools.length;
  $('metric-feeds').textContent = `${trending} trending · ${fresh} new`;
  $('metric-high').textContent = high;
  $('metric-risk-note').textContent = `Score ≥70 · ${rated} rated`;
  $('metric-reserve').textContent = shortUSD(median(pools.map((pool) => pool.reserve).filter((value) => value !== null)));
  state.rows.clear();
  $('pool-rows').replaceChildren();
  renderCohorts(); renderAlerts(); renderMethod(); updateWatchCount();
  renderTable();
}

function sortRows(a, b) {
  const valueA = state.sort === 'score' ? a.risk?.score : a[state.sort];
  const valueB = state.sort === 'score' ? b.risk?.score : b[state.sort];
  if (valueA == null || valueB == null) return Number(valueA == null) - Number(valueB == null);
  return state.direction === 'ascending' ? valueA - valueB : valueB - valueA;
}

function tabularCell(row, value, tone = '') {
  const cell = make('td', `num ${tone}`);
  cell.append(value);
  row.append(cell);
}

function riskPill(risk) {
  if (!risk) return make('span', 'tone-unrated', dash);
  const pill = make('span', `risk-pill tone-${risk.level.toLowerCase()}`);
  pill.title = `${risk.level} risk`;
  pill.append(
    make('span', 'risk-dot'),
    make('span', 'sr-only', `${risk.level} risk `),
    make('span', '', risk.score ?? dash),
  );
  return pill;
}

function makeRow(pool) {
  const row = make('tr');
  const heading = make('th');
  heading.scope = 'row';
  const open = make('button', 'pool-link');
  open.type = 'button';
  open.setAttribute('aria-label', `Inspect ${pair(pool)} on ${pool.dex}`);
  const first = Array.from(pool.symbol)[0] || '?';
  const tone = ['', ' alt', ' warm'][first.codePointAt(0) % 3];
  const mark = make('span', `pool-mark${tone}`, first.toUpperCase());
  mark.setAttribute('aria-hidden', 'true');
  const label = make('span', 'pool-label');
  label.append(
    make('span', 'pool-pair', pair(pool)),
    make('span', 'pool-dex', pool.risk ? pool.dex : `${pool.dex} · Outside snapshot`),
  );
  open.append(mark, label);
  open.addEventListener('click',()=>showDetail(pool));
  heading.append(open);
  row.append(heading);
  tabularCell(row, riskPill(pool.risk));
  tabularCell(row, shortUSD(pool.reserve));
  tabularCell(row, shortUSD(pool.volume24h));
  tabularCell(row, pct(pool.change24h), pool.change24h < 0 ? 'tone-high' : pool.change24h > 0 ? 'tone-low' : '');
  tabularCell(row, duration(pool.ageHours));
  const wc=make('td'); const wb=make('button','watch-button'); wb.type='button';
  const watched=watchSet().has(pool.id); wb.setAttribute('aria-pressed',String(watched));
  wb.setAttribute('aria-label',(watched?'Remove ':'Watch ')+pair(pool)); wb.textContent=watched?'★':'☆';
  wb.addEventListener('click',()=>{const set=watchSet(); set.has(pool.id)?set.delete(pool.id):set.add(pool.id);
    try{localStorage.setItem(WATCH_STORAGE,JSON.stringify([...set]))}catch{}
    state.rows.clear(); $('pool-rows').replaceChildren(); updateWatchCount(); renderTable();});
  wc.append(wb); row.append(wc);
  return row;
}

function matchesFilters(pool, query, feed, risk) {
  if (feed && !pool.sources?.includes(feed)) return false;
  if (risk && (pool.risk?.level ?? 'Unrated') !== risk) return false;
  const fields = [pair(pool), pool.name, pool.dex, pool.address, pool.baseAddress, pool.quoteAddress];
  return !query || fields.some((value) => value?.toLowerCase().includes(query));
}

function renderTable() {
  const query = $('search').value.trim().toLowerCase();
  const feed = $('feed-filter').value;
  const risk = $('risk-filter').value;
  const entries = state.snapshot?.pools ?? [];
  const matching = entries.filter((pool) => (!state.watching || watchSet().has(pool.id)) && matchesFilters(pool, query, feed, risk)).sort(sortRows);
  const body = $('pool-rows');

  for (const pool of entries) {
    if (!state.rows.has(pool.id)) state.rows.set(pool.id, makeRow(pool));
    state.rows.get(pool.id).hidden = true;
  }
  for (const pool of matching) {
    const row = state.rows.get(pool.id);
    row.hidden = false;
    body.append(row);
  }

  $('table-empty').hidden = matching.length > 0;
  $('table-empty').textContent = !state.snapshot ? 'Loading Solana pools…' : 'No pools match. Try changing the search or filters.';
  $('row-count').textContent = `${matching.length} of ${entries.length} pools · ${state.direction === 'descending' ? 'highest' : 'lowest'} ${sortLabel()} first`;
}

function sortLabel() {
  return { score: 'risk', reserve: 'reserve', volume24h: '24h volume', change24h: '24h move', ageHours: 'age' }[state.sort];
}

$('refresh').addEventListener('click', refresh);
$('search').addEventListener('input', renderTable);
for (const id of ['feed-filter', 'risk-filter']) $(id).addEventListener('change', renderTable);
for (const button of document.querySelectorAll('[data-sort]')) {
  button.addEventListener('click', () => {
    state.direction = state.sort === button.dataset.sort && state.direction === 'descending' ? 'ascending' : 'descending';
    state.sort = button.dataset.sort;
    for (const header of document.querySelectorAll('th[aria-sort]')) header.removeAttribute('aria-sort');
    button.parentElement.setAttribute('aria-sort', state.direction);
    renderTable();
  });
}
function watchSet(){try{return new Set(JSON.parse(localStorage.getItem(WATCH_STORAGE)||'[]'))}catch{return new Set()}}
function updateWatchCount(){$('watch-count').textContent=watchSet().size}
function renderCohorts(){const {buckets,unknownAge,unknownReserve}=summarizeCohorts(state.snapshot.pools);
 $('cohort-badge').textContent=state.snapshot.mode==='live'?'Live snapshot':'SAMPLE';
 const ul=$('cohort-bars'); ul.replaceChildren();
 for(const b of buckets){const li=make('li','cohort-row'); li.append(make('span','',b.label));
  const track=make('span','cohort-track'); const fill=make('span','cohort-fill');
  fill.style.width=b.share==null?'0%':Math.round(b.share*100)+'%'; track.append(fill); li.append(track);
  li.append(make('span','cohort-value',b.share==null?'—':`${Math.round(b.share*100)}% (${b.above}/${b.reported})`)); ul.append(li);}
 $('cohort-note').textContent=`Trending + new snapshot — survivorship/selection bias, not historical survival. Unknown age ${unknownAge}, unknown reserve ${unknownReserve}.`;}
function alertText(a){return a.id==='thin'?shortUSD(a.value):a.id==='move'?pct(a.value):ratio(a.value)}
function renderAlerts(){const all=state.snapshot.pools.flatMap(pool=>getAlerts(pool).map(a=>({pool,a})));
 $('metric-alerts').textContent=all.length; $('alert-count').textContent=all.length;
 const ul=$('alert-list'); ul.replaceChildren();
 for(const {pool,a} of all.slice(0,60)){const li=make('li','alert-item'); const btn=make('button'); btn.type='button';
  btn.append(make('span',`alert-dot tone-${a.tone}`));
  const mid=make('span'); mid.append(make('span','alert-title',a.label),make('span','alert-pair',`${pair(pool)} · ${pool.dex}`));
  btn.append(mid,make('span','alert-value',alertText(a)));
  btn.addEventListener('click',()=>showDetail(pool)); li.append(btn); ul.append(li);}
 $('alert-empty').hidden=all.length>0; $('alert-empty').textContent='No alerts in this snapshot.';}
function renderMethod(){const ul=$('method-factors'); if(ul.childElementCount)return;
 for(const f of FACTORS){const li=make('li','',`${f.label} (${f.weight}): ${f.rule}`); ul.append(li);}}
function factorValue(f){if(f.value==null)return 'not reported';
 if(f.id==='reserve')return shortUSD(f.value); if(f.id==='age')return duration(f.value);
 if(f.id==='move')return pct(f.value); if(f.id==='imbalance')return Math.round(f.value*100)+'%';
 return ratio(f.value)}
function showDetail(pool){$('detail-title').textContent=`${pair(pool)} — ${pool.dex}`;
 const c=$('detail-content'); c.replaceChildren();
 const score=make('div','detail-score'); score.append(make('strong','',pool.risk.score==null?'Unrated':`${pool.risk.score} · ${pool.risk.level} risk`),
  make('span','detail-meta',`${pool.name} · ${pool.sources.join(' + ')} · age ${duration(pool.ageHours)}`)); c.append(score);
 const dl=make('dl','detail-stats');
 for(const [k,v] of [['Reserve',exactUSD(pool.reserve)],['Volume 24h',exactUSD(pool.volume24h)],['Volume 1h',exactUSD(pool.volume1h)],['FDV',exactUSD(pool.fdv)],['24h move',pct(pool.change24h)],['Buys / sells 24h',pool.buys==null?'—':`${pool.buys} / ${pool.sells}`],['Pool address',pool.address||'sample'],['Base mint',pool.baseAddress||'—']]){
  const d=make('div'); d.append(make('dt','',k),make('dd','',v)); dl.append(d);}
 c.append(dl);
 const ul=make('ul','factor-list');
 for(const f of pool.risk.factors){const li=make('li'); const head=make('div','factor-head');
  head.append(make('strong','',f.label),make('span','',`${factorValue(f)} · ${f.points==null?'—':f.points.toFixed(1)}/${f.weight} pts`));
  li.append(head,make('p','factor-desc',f.rule)); ul.append(li);}
 c.append(make('h2','','Why this score'),ul);
 const alerts=getAlerts(pool);
 c.append(make('p','side-note',alerts.length?`Alerts: ${alerts.map(a=>a.label).join(', ')}.`:'No alerts for this pool.'));
 $('pool-detail').showModal();}
function reportMarkdown(){const s=state.snapshot; const top=[...s.pools].sort((a,b)=>(b.risk.score??-1)-(a.risk.score??-1)).slice(0,10);
 const {buckets}=summarizeCohorts(s.pools);
 const esc=v=>String(v).replace(/[\u0000-\u001f\u007f|\\[\]()<>`]/g,' ').slice(0,40);
 return [`# LongTail Risk Radar — Solana liquidity snapshot`,'',
  `${s.mode==='live'?'Live':'SAMPLE (illustrative fixture)'} · ${s.source} · ${new Date(s.at).toISOString()} · ${s.pools.length} pools (trending + new)`,'',
  '## Highest risk','| Pool | DEX | Risk | Reserve | Vol 24h | 24h % | Age |','|---|---|---:|---:|---:|---:|---:|',
  ...top.map(p=>`| ${esc(pair(p))} | ${esc(p.dex)} | ${p.risk.score??'Unrated'} | ${shortUSD(p.reserve)} | ${shortUSD(p.volume24h)} | ${pct(p.change24h)} | ${duration(p.ageHours)} |`),'',
  '## Liquidity survival snapshot (share reserve > $10k by age)',
  ...buckets.map(b=>`- ${b.label}: ${b.share==null?'no data':Math.round(b.share*100)+'%'} (${b.above}/${b.reported})`),'',
  'Snapshot has survivorship/selection bias; not historical survival. Risk is a heuristic, not financial advice. Data: GeckoTerminal / CoinGecko Onchain.'].join('\n');}
async function copyReport(){const text=reportMarkdown();
 try{await navigator.clipboard.writeText(text); notify('Report copied.');}
 catch{$('report-text').value=text; $('report-dialog').showModal();}}
function notify(msg){$('notification').textContent=msg; setTimeout(()=>$('notification').textContent='',3500)}
$('copy-snapshot').addEventListener('click',copyReport);
$('all-pools').addEventListener('click',()=>{state.watching=false;$('all-pools').setAttribute('aria-pressed','true');$('watchlist').setAttribute('aria-pressed','false');renderTable()});
$('watchlist').addEventListener('click',()=>{state.watching=true;$('watchlist').setAttribute('aria-pressed','true');$('all-pools').setAttribute('aria-pressed','false');renderTable()});
$('open-settings').addEventListener('click',()=>{$('key-state').textContent=readStorage('sessionStorage',KEY_STORAGE)?'CoinGecko Pro key set for this tab.':'Using GeckoTerminal public data.';$('settings').showModal()});
$('key-form').addEventListener('submit',e=>{e.preventDefault();const k=$('pro-key').value.trim();if(!k)return;
 try{sessionStorage.setItem(KEY_STORAGE,k)}catch{notify('Browser blocked session storage — key not saved, staying on GeckoTerminal.');} $('pro-key').value=''; $('settings').close(); refresh();});
$('use-public').addEventListener('click',()=>{try{sessionStorage.removeItem(KEY_STORAGE)}catch{} $('settings').close(); refresh();});

refresh();
