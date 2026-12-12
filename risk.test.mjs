import test from 'node:test';
import assert from 'node:assert/strict';
import { getAlerts, normalizeSnapshot, samplePools, scorePool, summarizeCohorts } from './risk.mjs';

const pool = {
  reserve: 100_000, ageHours: 84, volume24h: 250_000, volume1h: 5_000, fdv: 5_000_000,
  buys: 75, sells: 25, change24h: -25,
};

test('each factor is weighted and score is rounded once', () => {
  const risk = scorePool(pool);
  assert.equal(risk.score, 50);
  assert.equal(risk.level, 'Elevated');
  assert.equal(risk.observedWeight, 100);
  assert.deepEqual(risk.factors.map(factor => factor.points), [15, 10, 7.5, 7.5, 5, 5]);
});

test('scores reach both limits and price direction does not change risk', () => {
  const protectedPool = { ...pool, reserve: 1_000_000, ageHours: 168, volume24h: 0, fdv: 0, buys: 5, sells: 5, change24h: 0 };
  const stressedPool = { ...pool, reserve: 10_000, ageHours: 0, volume24h: 50_000, fdv: 1_000_000, buys: 10, sells: 0, change24h: 100 };
  assert.equal(scorePool(protectedPool).score, 0);
  assert.equal(scorePool(stressedPool).score, 100);
  assert.equal(scorePool({ ...stressedPool, change24h: -100 }).score, 100);
});

test('missing and invalid inputs do not turn into zeros', () => {
  const risk = scorePool({ ...pool, fdv: ' ', buys: 1, sells: 0, change24h: null });
  assert.equal(risk.observedWeight, 65);
  assert.equal(risk.factors[2].points, null);
  assert.equal(risk.factors[4].points, null);
  assert.equal(risk.factors[5].points, null);
  assert.equal(risk.score, 50);
  assert.equal(scorePool({ ...pool, reserve: -5 }).level, 'Unrated');
  assert.equal(scorePool({ reserve: 0, ageHours: 0 }).score, null);
  assert.equal(scorePool({ ...pool, reserve: 0 }).factors[1].value, Infinity);
  assert.equal(scorePool({ ...pool, reserve: 0 }).factors[2].points, 15);
  assert.equal(scorePool({ ...pool, reserve: 0, volume24h: 0 }).factors[1].value, null);
  assert.equal(scorePool({ ...pool, reserve: true }).score, null);
  assert.equal(scorePool({ ...pool, reserve: Infinity }).score, null);
});

test('cohorts use strict reserve cutoff, half-open age ranges and known-reserve denominator', () => {
  const result = summarizeCohorts([
    { ageHours: 0, reserve: 10_001 },
    { ageHours: 0.9, reserve: 10_000 },
    { ageHours: 0.9, reserve: null },
    { ageHours: 1, reserve: 0 },
    { ageHours: 24, reserve: 12_000 },
    { ageHours: 168, reserve: 12_000 },
    { ageHours: 720, reserve: 12_000 },
    { ageHours: null, reserve: 1_000 },
  ]);
  assert.deepEqual(result.buckets.map(bucket => [bucket.total, bucket.reported, bucket.above, bucket.share]), [
    [3, 2, 1, 0.5], [1, 1, 0, 0], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1],
  ]);
  assert.equal(result.unknownAge, 1);
  assert.equal(result.unknownReserve, 1);
  assert.equal(summarizeCohorts([]).buckets[0].share, null);
});

test('alert boundaries distinguish zero reserve, unavailable data and ratios', () => {
  assert.deepEqual(getAlerts({ reserve: 9_999, volume1h: 9_999, change24h: -40 }).map(alert => alert.id), ['thin', 'move', 'turnover']);
  assert.deepEqual(getAlerts({ reserve: 10_000, volume1h: 9_999, change24h: 39.99 }), []);
  assert.deepEqual(getAlerts({ reserve: 0, volume1h: 1 }).map(alert => alert.id), ['thin']);
  assert.deepEqual(getAlerts({ reserve: null, volume1h: 1, change24h: '' }), []);
});

test('JSON:API relationships resolve across feeds and duplicate pools retain both sources', () => {
  const address = 'FbCqxP9jjYSFAe23krfZcgfF6mjdx33um8nQnK15hcgW';
  const record = {
    attributes: { address, name: 'Fallback / SOL', reserve_in_usd: '12500', pool_created_at: '2026-12-12T15:00:00Z', volume_usd: { h24: '29' } },
    relationships: {
      base_token: { data: { id: 'tokenA', type: 'token' } },
      quote_token: { data: { id: 'tokenB', type: 'token' } },
      dex: { data: { id: 'dexA', type: 'dex' } },
    },
  };
  const [item, ...rest] = normalizeSnapshot([
    { source: 'Trending', payload: { data: [record] } },
    { source: 'New', payload: { data: [{ ...record, attributes: { ...record.attributes, reserve_in_usd: '8', fdv_usd: '15000' } }, null], included: [
      { type: 'token', id: 'tokenA', attributes: { symbol: 'TEST', name: 'Test Token' } },
      { type: 'token', id: 'tokenB', attributes: { symbol: 'SOL' } },
      { type: 'dex', id: 'dexA', attributes: { name: 'DEX A' } },
    ] } },
  ], Date.parse('2026-12-12T16:00:00Z'));
  assert.deepEqual(rest, []);
  assert.deepEqual([item.symbol, item.name, item.quote, item.dex, item.reserve, item.ageHours, item.volume24h], ['TEST', 'Test Token', 'SOL', 'DEX A', 12500, 1, 29]);
  assert.deepEqual(item.sources, ['Trending', 'New']);
  assert.equal(item.fdv, 15000);
});

test('normalization rejects invalid feeds and keeps unknown creation dates unknown', () => {
  const at = Date.parse('2026-12-12T16:00:00Z');
  assert.throws(() => normalizeSnapshot([{ source: 'Trending', payload: { errors: [] } }], at));
  assert.throws(() => normalizeSnapshot([{ source: 'New', payload: { data: [{ attributes: { address: '../bad' } }] } }], at));
  assert.deepEqual(normalizeSnapshot([{ source: 'New', payload: { data: [] } }], at), []);
  const makeRecord = (address, createdAt) => ({ attributes: { address, pool_created_at: createdAt, reserve_in_usd: '-1' } });
  const data = [
    makeRecord('FbCqxP9jjYSFAe23krfZcgfF6mjdx33um8nQnK15hcgW', '2026-12-12T17:00:00Z'),
    makeRecord('fbCqxP9jjYSFAe23krfZcgfF6mjdx33um8nQnK15hcgW', 'unknown'),
  ];
  const result = normalizeSnapshot([{ source: 'New', payload: { data } }], at);
  assert.deepEqual(result.map(item => [item.ageHours, item.reserve]), [[null, null], [null, null]]);
});

test('the deterministic sample has unique IDs, a populated cohort chart and all alert rules', () => {
  const pools = samplePools();
  assert.deepEqual(pools, samplePools());
  assert.equal(new Set(pools.map(item => item.id)).size, pools.length);
  assert.ok(pools.every(item => item.id.startsWith('sample:') && !item.address));
  assert.ok(summarizeCohorts(pools).buckets.every(bucket => bucket.reported > 0));
  assert.deepEqual(new Set(pools.flatMap(getAlerts).map(alert => alert.id)), new Set(['thin', 'move', 'turnover']));
});
