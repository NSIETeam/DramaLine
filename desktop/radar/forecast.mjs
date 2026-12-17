// forecast.mjs — 可审计的预测台账（纯模块：不联网、不做 HTTP）。
// 数据源仅为 store().state().rows 的剧级序列：row.history（本机口径 scope:'live'）
// 与 row.archive（第三方公开档案口径 scope:'archive'）；topics 的 share 序列在内部不可用，
// 故本模块只做剧级，不做题材级。
// 存储复用 radar.mjs 的 docs KV：s.put('forecast', id, obj)/s.get/s.all，
// id = `${scope}:${subjectId}:${targetDate}`，结算状态回写同键（同键唯一、幂等）。
import {day, explain} from './radar.mjs';

const H = 7;                                    // 预测视界与结算窗均为 7 天
const MODEL = 'baseline-7d-damped-v1';          // explain(points,7) 的阻尼趋势基线模型
const SOURCE = {live: '本机每日末次观测', archive: '我爱剧本公开档案'};
// 日期为 YYYY-MM-DD（北京日期语义，由 radar.mjs 的 day() 得出），按日历日加减天数。
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
// 按日历取值，不允许用较早、当日或未来的观测顶替缺日。
function windowPoints(seq, start, length) {
  const byDate = new Map((seq ?? []).map(p => [p.date, p.heat]));
  return Array.from({length}, (_, i) => {
    const date = addDays(start, i);
    const heat = byDate.get(date);
    return {date, heat: Number.isFinite(heat) ? heat : null};
  });
}

// 发出：explain(points,7) 有值且同 (subjectId,scope,targetDate) 尚无台账记录时写入 pending。
function issue(s, row, scope, seq, at, today) {
  if (!seq || seq.length < 2 * H) return 0;
  const used = windowPoints(seq, addDays(today, -2 * H), 2 * H);
  const w = explain(used, H);
  if (w.value == null) return 0;
  const targetDate = addDays(today, H - 1);      // 预测北京日期 D 至 D+6 的均值
  const id = `${scope}:${row.id}:${targetDate}`;
  if (s.get('forecast', id)) return 0;           // 幂等：同键只存在一条
  s.put('forecast', id, {
    id, scope, subjectId: row.id, title: row.title,
    predicted: w.value, targetDate,
    issuedAt: at, issuedDate: today,
    status: 'pending', settled: null, settlement: null,
    basis: {
      model: MODEL,
      points: used,
      meanRecent: w.meanRecent, meanPrior: w.meanPrior, trendPerDay: w.trendPerDay,
      samples: w.samples,
      windowStart: used[0].date, windowEnd: used.at(-1).date,
      source: SOURCE[scope]
    }
  });
  return 1;
}

// 结算：目标窗 = 过去 7 天（含 targetDate）即 [targetDate-6, targetDate]，固定锚定、可复算。
// 实际值取自同一序列的对应日期；任一缺日即 settled:'insufficient'，绝不补零。
// 窗口基线 = basis.meanRecent（模型基线水平）；direction 判定
// sign(predicted-基线) 与 sign(actual-基线) 是否同号，一致为 'hit'。
function settle(s, rec, seq, at, today) {
  const points = windowPoints(seq, addDays(rec.targetDate, 1 - H), H);
  const missingDates = points.filter(p => p.heat === null).map(p => p.date);
  // 缺日记录仅在实际窗补齐时重结，避免重复计数或覆盖原凭据。
  if (rec.settled === 'insufficient' && missingDates.length) return 0;
  const base = {
    settledAt: at, settledDate: today,
    windowStart: points[0].date, windowEnd: points.at(-1).date,
    points, missingDates
  };
  const baselineValue = rec.basis.meanRecent;
  const predictedDelta = rec.predicted - baselineValue;
  if (missingDates.length) {
    rec.settlement = {
      ...base, actual: null, errorPct: null, verdict: 'insufficient',
      direction: {baseline: 'meanRecent', baselineValue, predictedDelta, actualDelta: null, verdict: 'insufficient'}
    };
    rec.settled = 'insufficient';
  } else {
    const actual = points.reduce((t, p) => t + p.heat, 0) / H;
    const errorPct = actual === 0 ? (rec.predicted === 0 ? 0 : null) : (rec.predicted - actual) / actual;
    const verdict = errorPct === null ? 'miss' : Math.abs(errorPct) <= 0.15 ? 'hit' : 'miss';
    const actualDelta = actual - baselineValue;
    const direction = Math.sign(predictedDelta) === Math.sign(actualDelta) ? 'hit' : 'miss';
    rec.settlement = {
      ...base, actual, errorPct, verdict,
      direction: {baseline: 'meanRecent', baselineValue, predictedDelta, actualDelta, verdict: direction}
    };
    rec.settled = verdict;
  }
  rec.status = 'settled';
  s.put('forecast', rec.id, rec);                // 结算状态回写同键
  return 1;
}

// 对 s.state().rows 的两条剧级序列（live/archive）发出预测并结算到期预测。
// 返回 {issued, settled} 为本次调用新增的条数。
export function syncForecasts(s, at = new Date().toISOString()) {
  const today = day(at);
  const {rows} = s.state();
  let issued = 0, settled = 0;
  for (const row of rows) {
    issued += issue(s, row, 'live', row.history, at, today);
    issued += issue(s, row, 'archive', row.archive, at, today);
  }
  for (const rec of s.all('forecast')) {
    if (today <= rec.targetDate) continue; // 目标日尚未结束，最早次日结算
    if (rec.status !== 'pending' && rec.settled !== 'insufficient') continue;
    const row = rows.find(r => r.id === rec.subjectId);
    const seq = rec.scope === 'live' ? row?.history : row?.archive;
    settled += settle(s, rec, seq ?? [], at, today);   // 行已消失 = 全窗缺日 → insufficient
  }
  return {issued, settled};
}

// 台账全量视图：每条含完整凭据 basis、预测值、目标日、发出日与结算结果。
export function listForecasts(s) {
  const pending = [], settled = [];
  for (const rec of s.all('forecast')) (rec.status === 'settled' ? settled : pending).push(rec);
  const order = (a, b) => (a.targetDate < b.targetDate ? -1 : a.targetDate > b.targetDate ? 1 : a.id < b.id ? -1 : 1);
  pending.sort(order); settled.sort(order);
  return {pending, settled};
}
