import {test} from 'node:test';import assert from 'node:assert/strict';
import {store} from './radar.mjs';import {syncForecasts, listForecasts} from './forecast.mjs';
// d(i) 是北京日期序列，at(i) 是当天的一个 ISO 时刻（day(at(i))===d(i)）
const d = i => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
const at = i => d(i) + 'T02:00:00.000Z';
const add = (s, i, heat) => s.add(at(i), [{id: 'a', title: '剧A', heat, topic: '样本'}]);
const archive = (s, heats) => s.put('archive', 'a', {entries: heats.map((heat, i) => ({date: d(i), heat}))});
const pick = (list, targetDate) => list.find(x => x.targetDate === targetDate);

test('14 个连续日点触发一次 issuance，同日重复 sync 幂等', () => {
  const s = store(':memory:');
  for (let i = 0; i < 14; i++) add(s, i, 10);
  assert.deepEqual(syncForecasts(s, at(14)), {issued: 1, settled: 0});
  assert.deepEqual(syncForecasts(s, d(14) + 'T09:30:00.000Z'), {issued: 0, settled: 0});   // 同日再跑不重发
  const {pending, settled} = listForecasts(s);
  assert.equal(pending.length, 1);
  assert.equal(settled.length, 0);
  const f = pending[0];
  assert.equal(f.id, `live:a:${d(20)}`);
  assert.equal(f.scope, 'live');
  assert.equal(f.subjectId, 'a');
  assert.equal(f.status, 'pending');
  assert.equal(f.settled, null);
  assert.equal(f.settlement, null);
  assert.equal(f.predicted, 10);
  assert.equal(f.targetDate, d(20));                       // day(at) 起 +6 天
  assert.equal(f.issuedDate, d(14));
  assert.equal(f.issuedAt, at(14));
  s.db.close();
});

test('目标日结束后结算：预测≈实际为 hit，差异>15% 为 miss', () => {
  const s = store(':memory:');
  for (let i = 0; i < 14; i++) add(s, i, i + 1);           // 1..14 → 预测 14.5
  assert.deepEqual(syncForecasts(s, at(14)), {issued: 1, settled: 0});
  for (let i = 14; i <= 20; i++) add(s, i, 14.5);          // 目标窗实际均值 14.5 ≈ 预测
  assert.equal(syncForecasts(s, d(20) + 'T15:59:59.999Z').settled, 0);
  assert.equal(pick(listForecasts(s).pending, d(20)).settlement, null);
  const r = syncForecasts(s, d(20) + 'T16:00:00.000Z'); // 北京时间 D+7 零点
  assert.deepEqual(r, {issued: 1, settled: 1});            // 同时为 d(27) 发新预测、结算 d(20)
  const f = pick(listForecasts(s).settled, d(20));
  assert.equal(f.status, 'settled');
  assert.equal(f.settled, 'hit');
  assert.equal(f.settlement.verdict, 'hit');
  assert.equal(f.settlement.actual, 14.5);
  assert.equal(f.settlement.errorPct, 0);
  assert.equal(f.settlement.direction.verdict, 'hit');
  assert.deepEqual([f.settlement.windowStart, f.settlement.windowEnd], [d(14), d(20)]);
  assert.deepEqual(syncForecasts(s, at(21)), {issued: 0, settled: 0});   // 结算回写同键，不重复结算
  const m = store(':memory:');
  for (let i = 0; i < 14; i++) add(m, i, 10);              // 预测 10
  syncForecasts(m, at(14));
  for (let i = 14; i <= 20; i++) add(m, i, 13);            // 实际 13，偏差 3/13 > 15%
  assert.equal(syncForecasts(m, at(21)).settled, 1);
  const g = pick(listForecasts(m).settled, d(20));
  assert.equal(g.settled, 'miss');
  assert.equal(g.settlement.actual, 13);
  assert.ok(Math.abs(g.settlement.errorPct - (10 - 13) / 13) < 1e-12);
  assert.equal(g.settlement.direction.verdict, 'miss');
  s.db.close(); m.db.close();
});

test('缺日的实际值不补零，标记 insufficient', () => {
  const s = store(':memory:');
  for (let i = 0; i < 14; i++) add(s, i, 10);
  assert.deepEqual(syncForecasts(s, at(14)), {issued: 1, settled: 0});
  for (const i of [14, 15, 16, 18, 19, 20]) add(s, i, 10);   // 目标窗缺 d(17)
  assert.deepEqual(syncForecasts(s, at(21)), {issued: 0, settled: 1});
  const f = pick(listForecasts(s).settled, d(20));
  assert.equal(f.settled, 'insufficient');
  assert.equal(f.settlement.verdict, 'insufficient');
  assert.equal(f.settlement.actual, null);                    // 不补零
  assert.equal(f.settlement.errorPct, null);
  assert.deepEqual(f.settlement.missingDates, [d(17)]);
  assert.deepEqual(f.settlement.points, [
    {date: d(14), heat: 10}, {date: d(15), heat: 10}, {date: d(16), heat: 10},
    {date: d(17), heat: null}, {date: d(18), heat: 10}, {date: d(19), heat: 10}, {date: d(20), heat: 10}
  ]);
  assert.deepEqual(syncForecasts(s, at(21)), {issued: 0, settled: 0});
  assert.deepEqual(pick(listForecasts(s).settled, d(20)), f);
  add(s, 17, 24);
  assert.deepEqual(syncForecasts(s, at(22)), {issued: 0, settled: 1});
  const fixed = pick(listForecasts(s).settled, d(20));
  assert.equal(fixed.id, f.id);
  assert.deepEqual(fixed.basis, f.basis);
  assert.equal(fixed.settlement.actual, 12);
  assert.equal(fixed.settled, 'miss');
  assert.deepEqual(syncForecasts(s, at(22)), {issued: 0, settled: 0});
  s.db.close();
});

test('basis.points 恰为 14 点且 windowStart/End 正确', () => {
  const s = store(':memory:');
  for (let i = 0; i < 14; i++) add(s, i, i + 1);
  syncForecasts(s, at(14));
  const f = listForecasts(s).pending[0];
  const b = f.basis;
  assert.equal(b.model, 'baseline-7d-damped-v1');
  assert.equal(b.samples, 14);
  assert.equal(b.points.length, 14);
  assert.deepEqual(b.points, Array.from({length: 14}, (_, i) => ({date: d(i), heat: i + 1})));
  assert.equal(b.windowStart, d(0));
  assert.equal(b.windowEnd, d(13));
  assert.equal(b.meanPrior, 4);
  assert.equal(b.meanRecent, 11);
  assert.equal(b.trendPerDay, 1);
  assert.equal(b.source, '本机每日末次观测');
  assert.equal(f.predicted, 14.5);
  assert.equal(f.targetDate, d(20));
  s.db.close();
});

test('archive 与 live 两条序列互不覆盖，各发一条', () => {
  const s = store(':memory:');
  for (let i = 0; i < 14; i++) add(s, i, 10);
  archive(s, Array.from({length: 14}, () => 20));
  assert.deepEqual(syncForecasts(s, at(14)), {issued: 2, settled: 0});
  const {pending} = listForecasts(s);
  assert.equal(pending.length, 2);
  const live = pending.find(x => x.scope === 'live'), arch = pending.find(x => x.scope === 'archive');
  assert.equal(live.id, `live:a:${d(20)}`);
  assert.equal(arch.id, `archive:a:${d(20)}`);
  assert.notEqual(live.id, arch.id);
  assert.equal(live.predicted, 10);
  assert.equal(arch.predicted, 20);
  assert.equal(live.basis.source, '本机每日末次观测');
  assert.equal(arch.basis.source, '我爱剧本公开档案');
  assert.deepEqual(syncForecasts(s, at(14)), {issued: 0, settled: 0});   // 幂等
  for (let i = 14; i <= 20; i++) add(s, i, 10);
  archive(s, Array.from({length: 21}, () => 20));
  assert.deepEqual(syncForecasts(s, at(21)), {issued: 2, settled: 2});
  const {settled} = listForecasts(s);
  assert.equal(settled.length, 2);
  assert.ok(settled.every(x => x.targetDate === d(20)));
  assert.equal(settled.find(x => x.scope === 'live').settlement.actual, 10);
  assert.equal(settled.find(x => x.scope === 'archive').settlement.actual, 20);
  assert.ok(settled.every(x => x.settled === 'hit'));
  s.db.close();
});

test('verdict 与 direction 独立判定：误差≤15% 但方向相反记 direction miss', () => {
  const s = store(':memory:');
  for (let i = 0; i <= 12; i++) add(s, i, 100);            // meanPrior=100
  add(s, 13, 114);                                        // meanRecent=102，predicted=103
  assert.deepEqual(syncForecasts(s, at(14)), {issued: 1, settled: 0});
  for (let i = 14; i <= 20; i++) add(s, i, 99);            // actual=99，误差 4/99 ≤ 15%
  assert.equal(syncForecasts(s, at(21)).settled, 1);
  const f = pick(listForecasts(s).settled, d(20));
  assert.equal(f.settlement.actual, 99);
  assert.ok(Math.abs(f.settlement.errorPct - 4 / 99) < 1e-12);
  assert.equal(f.settlement.verdict, 'hit');
  assert.equal(f.settlement.direction.verdict, 'miss');   // +1 vs -3，符号相反
  assert.equal(f.settlement.direction.baseline, 'meanRecent');
  assert.equal(f.settlement.direction.baselineValue, 102);
  assert.equal(f.settlement.direction.predictedDelta, 1);
  assert.equal(f.settlement.direction.actualDelta, -3);
  s.db.close();
});

test('北京日期切换后才可使用昨日；当日和未来观测不进入凭据', () => {
  const s = store(':memory:');
  for (let i = 0; i < 14; i++) add(s, i, 10);
  add(s, 14, 900);
  add(s, 15, 999);
  archive(s, [...Array(14).fill(20), 900, 999]);
  assert.equal(syncForecasts(s, d(13) + 'T15:59:59Z').issued, 0);
  assert.equal(syncForecasts(s, d(13) + 'T16:00:00Z').issued, 2);
  for (const f of listForecasts(s).pending) {
    assert.equal(f.issuedDate, d(14));
    assert.equal(f.basis.windowEnd, d(13));
    assert.equal(f.predicted, f.scope === 'live' ? 10 : 20);
  }
  s.db.close();
});

test('历史序列过期不补发，且不能用另一来源填补缺日', () => {
  const s = store(':memory:');
  for (let i = 0; i < 14; i++) add(s, i, 10);
  archive(s, Array(14).fill(20));
  assert.deepEqual(syncForecasts(s, at(15)), {issued: 0, settled: 0});
  for (let i = 15; i <= 21; i++) add(s, i, 10);
  archive(s, Array(15).fill(20));
  assert.equal(syncForecasts(s, at(15)).issued, 1);
  assert.deepEqual(syncForecasts(s, at(22)), {issued: 0, settled: 1});
  const {pending, settled} = listForecasts(s);
  assert.equal(pending.length, 0);
  assert.equal(settled.length, 1);
  assert.equal(settled[0].id, `archive:a:${d(21)}`);
  assert.equal(settled[0].settled, 'insufficient');
  assert.equal(settled[0].settlement.missingDates.length, 7);
  s.db.close();
});
