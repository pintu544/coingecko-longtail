const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const RESERVE_THRESHOLD = 10_000;
export const COHORTS = [
  { label: 'Under 1h', upper: 1 },
  { label: '1–24h', upper: 24 },
  { label: '1–7d', upper: 168 },
  { label: '7–30d', upper: 720 },
  { label: '30d+', upper: Infinity },
];

const text = (value) => typeof value === 'string' ? value.trim() : '';
const clamp = (value) => Math.min(1, Math.max(0, value));

function number(value, signed = false) {
  if (typeof value !== 'number' && !text(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && (signed || parsed >= 0) ? parsed : null;
}

function finiteRatio(numerator, denominator) {
  if (numerator === null || denominator === null || denominator <= 0) return null;
  const value = numerator / denominator;
  return Number.isFinite(value) ? value : null;
}

function poolFromRecord(record, related, snapshotAt) {
  const a = record?.attributes;
  const address = text(a?.address);
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return null;

  const getRelated = (kind) => {
    const ref = record.relationships?.[kind]?.data;
    return related.get(`${ref?.type}:${ref?.id}`) ?? {};
  };
  const base = getRelated('base_token');
  const quote = getRelated('quote_token');
  const [baseFromName, quoteFromName] = text(a.name).split(/\s*\/\s*/, 2);
  const createdAt = Date.parse(text(a.pool_created_at));

  return {
    id: address,
    address,
    symbol: text(base.symbol) || baseFromName || 'Unknown',
    quote: text(quote.symbol) || quoteFromName || 'Unknown',
    name: text(base.name) || text(a.name) || 'Unnamed pool',
    baseAddress: text(base.address) || text(record.relationships?.base_token?.data?.id).replace(/^solana_/, ''),
    quoteAddress: text(quote.address) || text(record.relationships?.quote_token?.data?.id).replace(/^solana_/, ''),
    dex: text(getRelated('dex').name) || text(record.relationships?.dex?.data?.id) || 'Unknown DEX',
    ageHours: Number.isFinite(createdAt) && createdAt <= snapshotAt ? (snapshotAt - createdAt) / HOUR : null,
    reserve: number(a.reserve_in_usd),
    volume24h: number(a.volume_usd?.h24),
    volume1h: number(a.volume_usd?.h1),
    fdv: number(a.fdv_usd),
    buys: number(a.transactions?.h24?.buys),
    sells: number(a.transactions?.h24?.sells),
    change24h: number(a.price_change_percentage?.h24, true),
  };
}

export function normalizeSnapshot(feeds, snapshotAt) {
  const pools = new Map();
  const related = new Map();

  for (const { payload } of feeds) {
    if (!Array.isArray(payload?.data)) throw new Error('Invalid pool feed');
    const entities = Array.isArray(payload.included) ? payload.included : [];
    for (const entity of entities) {
      if (entity?.type && entity.id) related.set(`${entity.type}:${entity.id}`, entity.attributes ?? {});
    }
  }

  for (const { source, payload } of feeds) {
    let validCount = 0;
    for (const record of payload.data) {
      const pool = poolFromRecord(record, related, snapshotAt);
      if (!pool) continue;
      validCount += 1;
      const existing = pools.get(pool.id);
      if (existing) {
        if (!existing.sources.includes(source)) existing.sources.push(source);
        for (const [key, value] of Object.entries(pool)) {
          if (existing[key] === null || existing[key] === '') existing[key] = value;
        }
      } else {
        pools.set(pool.id, { ...pool, sources: [source] });
      }
    }
    if (payload.data.length && !validCount) throw new Error(`Invalid ${source} pool records`);
  }

  return [...pools.values()];
}

export const FACTORS = [
  { id: 'reserve', label: 'Reserve depth', weight: 30, rule: 'Full risk at $10k or below. Tapers on a log scale to zero at $1m.' },
  { id: 'turnover', label: '24h turnover', weight: 20, rule: '24h volume ÷ reserve. Rises linearly to full risk at 5×. A positive volume with zero reserve gets full risk.' },
  { id: 'fdv', label: 'FDV / reserve', weight: 15, rule: 'Fully diluted valuation ÷ reserve. Rises linearly to full risk at 100×. A positive FDV with zero reserve gets full risk.' },
  { id: 'age', label: 'Pool age', weight: 15, rule: 'Risk tapers linearly from full at launch to zero at 7 days.' },
  { id: 'imbalance', label: '24h buy / sell imbalance', weight: 10, rule: 'Absolute difference in buy and sell counts ÷ total trades. Requires at least 10 trades.' },
  { id: 'move', label: '24h price extremity', weight: 10, rule: 'Absolute 24h price move. Rises linearly to full risk at 50%.' },
];

export function scorePool(pool) {
  const reserve = number(pool.reserve);
  const age = number(pool.ageHours);
  const volume24h = number(pool.volume24h);
  const valuation = number(pool.fdv);
  const turnover = reserve === 0 && volume24h > 0 ? Infinity : finiteRatio(volume24h, reserve);
  const fdv = reserve === 0 && valuation > 0 ? Infinity : finiteRatio(valuation, reserve);
  const buys = number(pool.buys);
  const sells = number(pool.sells);
  const change = number(pool.change24h, true);
  const tradeCount = buys === null || sells === null ? 0 : buys + sells;
  const imbalance = tradeCount >= 10 && Number.isFinite(tradeCount) ? Math.abs(buys - sells) / tradeCount : null;
  const signals = [
    [reserve, reserve === null ? null : (6 - Math.log10(Math.max(1, reserve))) / 2],
    [turnover, turnover === null ? null : turnover / 5],
    [fdv, fdv === null ? null : fdv / 100],
    [age, age === null ? null : 1 - age / 168],
    [imbalance, imbalance],
    [change, change === null ? null : Math.abs(change) / 50],
  ];
  let observedWeight = 0;
  let totalPoints = 0;
  const factors = FACTORS.map((factor, index) => {
    const [value, signal] = signals[index];
    const points = signal === null ? null : clamp(signal) * factor.weight;
    if (points !== null) {
      observedWeight += factor.weight;
      totalPoints += points;
    }
    return { ...factor, value, points };
  });

  const score = reserve !== null && observedWeight >= 50
    ? Math.round(100 * totalPoints / observedWeight) : null;
  const level = score === null ? 'Unrated' : score >= 70 ? 'High' : score >= 40 ? 'Elevated' : 'Low';
  return { score, level, observedWeight, factors };
}

export function summarizeCohorts(pools) {
  const buckets = COHORTS.map(({ label, upper }) => ({ label, upper, total: 0, reported: 0, above: 0, share: null }));
  let unknownAge = 0;
  let unknownReserve = 0;
  for (const pool of pools) {
    const age = number(pool.ageHours);
    const reserve = number(pool.reserve);
    if (reserve === null) unknownReserve += 1;
    const bucket = age === null ? null : buckets.find(({ upper }) => age < upper);
    if (!bucket) {
      unknownAge += 1;
      continue;
    }
    bucket.total += 1;
    if (reserve === null) continue;
    bucket.reported += 1;
    if (reserve > RESERVE_THRESHOLD) bucket.above += 1;
    bucket.share = bucket.above / bucket.reported;
  }

  return { buckets, unknownAge, unknownReserve };
}

export const ALERT_RULES = [
  { id: 'thin', label: 'Thin reserve', rule: 'Reserve below $10k.', tone: 'high' },
  { id: 'move', label: 'Extreme move', rule: 'Absolute 24h price move of 40% or more.', tone: 'elevated' },
  { id: 'turnover', label: 'High turnover', rule: '1h volume at least 1× current positive reserve. Reserve stress proxy.', tone: 'context' },
];

export function getAlerts(pool) {
  const reserve = number(pool.reserve);
  const change = number(pool.change24h, true);
  const turnover = finiteRatio(number(pool.volume1h), reserve);
  const signals = [
    reserve !== null && reserve < RESERVE_THRESHOLD ? reserve : null,
    change !== null && Math.abs(change) >= 40 ? change : null,
    turnover !== null && turnover >= 1 ? turnover : null,
  ];
  return ALERT_RULES.flatMap((rule, index) => signals[index] === null ? [] : [{ ...rule, value: signals[index] }]);
}

export const SAMPLE_AT = Date.UTC(2026, 11, 12, 16);
const SAMPLE_ROWS = [
  // Symbol, name, quote, DEX, age (hours), reserve, 24h and 1h volume, FDV, buys, sells, 24h move, feed.
  ['DRFT', 'Driftwood', 'SOL', 'Raydium', .17, 3_260, 38_100, 25_120, 540_000, 61, 207, -58.4, 'New'],
  ['FLXR', 'Flux Reef', 'SOL', 'Meteora', .4, 7_840, 52_800, 11_230, 903_000, 95, 310, 47.2, 'New'],
  ['VESP', 'Vesper', 'SOL', 'PumpSwap', .64, 18_420, 59_200, 12_400, 760_000, 139, 187, -27.5, 'New'],
  ['SPRK', 'Sparklin', 'SOL', 'Raydium', .83, 12_780, 25_000, 6_200, 453_000, 99, 81, 13.2, 'New'],
  ['MAKO', 'Mako Current', 'SOL', 'PumpSwap', 3.8, 28_910, 122_000, 35_800, 1_870_000, 605, 312, 38.9, 'New'],
  ['SILT', 'Silt Network', 'SOL', 'Meteora', 9.4, 8_740, 16_700, 1_540, 410_000, 74, 53, -16.1, 'New'],
  ['HARB', 'Harbor', 'USDC', 'Orca', 18, 95_300, 94_500, 8_200, 1_910_000, 302, 298, 8.4, 'Both'],
  ['COVE', 'Cove Protocol', 'SOL', 'Raydium', 59, 61_540, 58_900, 4_340, 1_420_000, 198, 161, -12.6, 'Trending'],
  ['STRM', 'Stratum', 'SOL', 'Meteora', 112, 9_230, 30_900, 4_300, 685_000, 49, 187, -44.1, 'Trending'],
  ['PHAS', 'Phase Shift', 'USDC', 'Orca', 151, 72_840, 88_000, 5_610, 1_840_000, 455, 383, 10.2, 'Trending'],
  ['TIDE', 'Tideway', 'SOL', 'Raydium', 312, 142_500, 123_000, 7_400, 3_460_000, 634, 523, 4.3, 'Trending'],
  ['KEEL', 'Keel Labs', 'USDC', 'Orca', 651, 358_600, 174_500, 6_920, 6_060_000, 477, 430, 2.1, 'Trending'],
  ['SOLA', 'Solar Array', 'USDC', 'Meteora', 985, 780_200, 600_100, 15_920, 13_500_000, 1212, 1180, -1.8, 'Trending'],
  ['JETT', 'Jetstream', 'SOL', 'Raydium', 1536, 257_000, 229_400, 10_610, 4_300_000, 698, 710, 6.1, 'Trending'],
];

export function samplePools() {
  return SAMPLE_ROWS.map(([symbol, name, quote, dex, ageHours, reserve, volume24h, volume1h, fdv, buys, sells, change24h, source]) => ({
    id: `sample:${symbol}`, address: '', symbol, name, quote, dex, ageHours, reserve, volume24h, volume1h, fdv, buys, sells, change24h,
    sources: source === 'Both' ? ['Trending', 'New'] : [source],
  }));
}
