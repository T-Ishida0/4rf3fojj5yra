// 週末指数の計算（score.py をそのまま JavaScript に移したもの。method.md と同じ点数になる）
// ブラウザでは window.WkScore、Node では module.exports で使う。
(function (root) {
'use strict';
const SPOTS = {
  // key: [表示名, 冬の適性(15点), 近さ・手間(5点), 風を1m/s割り引くか, 雨の加点]
  otsuka:    ['大塚',         10, 5, false, 0],
  kizu:      ['木津川',          7, 3, false, 0],
  hiyoshi:   ['日吉',            5, 1, true,  0],
  biwako:    ['南湖',           12, 2, false, 4],
  uji:       ['宇治',            8, 4, false, 0],
  shirokita: ['城北',         10, 3, false, 0],
  hikone:    ['彦根',         11, 1, false, 4],
  kinokawa:  ['紀の川',          9, 1, false, 0],
  takayama:  ['高山',            6, 2, true,  0],
};
const SNOW_CODES = new Set([104, 105, 115, 116, 117, 204, 205, 215, 216, 217, 303, 304, 309, 314, 315, 250, 260, 270]);

// Python の int(x + 0.5)（正）/ -int(-x + 0.5)（負）と同じ丸め
const pyRound = x => x >= 0 ? Math.floor(x + 0.5) : -Math.floor(-x + 0.5);
const fmt = x => Number.isInteger(x) ? String(x) : String(x); // Python の {:g} 相当（0.5刻みなのでそのまま）

function windPts(w) {
  if (w == null) return 12;
  if (w <= 1) return 25;
  if (w <= 2) return 18;
  if (w <= 3) return 10;
  if (w <= 4) return 5;
  return 0;
}
function tmaxPts(t) { return t >= 15 ? 15 : t >= 12 ? 12 : t >= 9 ? 9 : t >= 6 ? 5 : t >= 3 ? 2 : 0; }
function tminPts(t) { return t >= 4 ? 10 : t >= 1 ? 7 : t >= -2 ? 4 : t >= -5 ? 1 : 0; }
function coldSnapPenalty(day) {
  const p2 = day.prev2;
  if (!p2) return [0, null];
  const drop = Math.max(p2.tmax - day.tmax, p2.tmin - day.tmin);
  return [drop >= 8 ? 10 : drop >= 5 ? 6 : drop >= 3 ? 3 : 0, drop];
}
function accessPts(base, tmax, tmin) {
  const avg = (tmax + tmin) / 2;
  let k, label;
  if (avg <= 3) { k = 2.0; label = '寒い'; }
  else if (avg < 8) { k = 1.0; label = '普通'; }
  else { k = 0.5; label = '暖かい'; }
  return [pyRound(5 - (5 - base) * k), label, avg];
}
const isSnow = code => code != null && (Math.floor(code / 100) === 4 || SNOW_CODES.has(code));
function skyPts(prob, code) {
  if (code != null && Math.floor(code / 100) === 4) return 0;
  let p = prob <= 20 ? 15 : prob <= 40 ? 10 : prob <= 60 ? 5 : 0;
  if (isSnow(code)) p = Math.max(0, p - 5);
  return p;
}
function rainPts(days) {
  const r = days.filter(d => (d.mm != null && d.mm >= 5) || (d.prob != null && d.prob >= 60)).length;
  return [({0: 15, 1: 10, 2: 6})[r] ?? 2, r];
}
// v11（本人の指摘「この気温でこの点数は高い」2026-12-26）: 寒い日は、風・天気・雨・冬の適性・近さの点を割り引く。
// 平均気温（(最高+最低)/2）が2℃以下で0.6倍、10℃以上で割引なし、その間は直線で。気温の点はそのまま。
// 冬は水温が一番効くので、晴れて風がなくても寒ければ高い点にならないようにする。PWAだけの扱い（score.py・木曜の定期実行は従来どおり）
const COLD_LO = 2, COLD_HI = 10, COLD_MIN = 0.6;
function coldFactor(tmax, tmin) {
  const avg = (tmax + tmin) / 2;
  if (avg <= COLD_LO) return COLD_MIN;
  if (avg >= COLD_HI) return 1;
  return Math.round((COLD_MIN + (1 - COLD_MIN) * (avg - COLD_LO) / (COLD_HI - COLD_LO)) * 100) / 100;
}
function scoreDay(key, day, storageDrop) {
  const [, season, access, sheltered, rainBonus] = SPOTS[key];
  let w = day.wind_max;
  if (w != null && sheltered) w = Math.max(0, w - 1);
  const pw = windPts(w);
  const [pen, drop] = coldSnapPenalty(day);
  const pt = Math.max(0, tmaxPts(day.tmax) + tminPts(day.tmin) - pen);
  const ps = skyPts(day.prob, day.code);
  let [pr, r] = rainPts(day.prev4);
  pr = Math.min(15, pr + rainBonus);
  if (storageDrop != null && storageDrop >= 5) pr = Math.max(0, pr - 5);
  const [pa, coldLabel, avg] = accessPts(access, day.tmax, day.tmin);
  const cf = coldFactor(day.tmax, day.tmin);
  const others = pw + ps + pr + season + pa;
  let total = Math.max(0, pt + pyRound(others * cf));
  const notes = [];
  if (cf < 1) notes.push(`平均気温${avg}℃と寒いので、気温以外の点（${others}点）を${cf}倍にして${pyRound(others * cf)}点`);
  if (pen) notes.push(`2日前より${drop}℃冷え込む（気温から${pen}点減点）`);
  if (day.prev2 == null) notes.push('2日前の気温がなく冷え込みの減点なし');
  if (day.wind_max == null) notes.push('風の時間別予報がまだ出ていない（中間点12点で計算）');
  const unsafe = isSnow(day.code) && day.tmin <= -3;
  if (unsafe) {
    total = Math.min(total, 30);
    notes.push('雪予報で最低-3℃以下。路面凍結の恐れがあり30点で頭打ち');
  } else if (day.tmin <= -3) {
    notes.push('朝の冷え込みが強く路面凍結に注意');
  }
  return {capped: unsafe, total, cold_factor: cf, others, wind: pw, temp: pt, sky: ps, rain: pr, rain_days: r,
          season, access: pa, cold: coldLabel, avg, notes};
}
// 各地点の土日を採点し、指数の高い順に並べる（score.py の compute と同じ並び）
function compute(data) {
  const rows = [];
  for (const [key, v] of Object.entries(data.spots)) {
    const res = {};
    for (const d of ['sat', 'sun']) if (v[d]) res[d] = scoreDay(key, v[d], v.storage_drop);
    let best = null;
    for (const d of Object.keys(res)) {
      if (best === null) { best = d; continue; }
      const a = res[d], b = res[best];
      if (a.total > b.total || (a.total === b.total && !a.capped && b.capped)) best = d;
    }
    rows.push([res[best].total, key, best, res]);
  }
  // Python の rows.sort(reverse=True): 合計の降順、同点はキー名の降順、次に日の降順
  rows.sort((x, y) => (y[0] - x[0]) || (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0) || (y[2] > x[2] ? 1 : y[2] < x[2] ? -1 : 0));
  return rows;
}
// 地図ページと同じ形の結果（score.py の to_json と同じ）
function toResult(data, rows) {
  const wk = ['code', 'tmax', 'tmin', 'prob', 'wind_max'];
  const spots = rows.map(([tot, key, best, res], i) => {
    const days = {};
    for (const [d, r] of Object.entries(res)) {
      const day = Object.assign({}, r);
      day.weather = Object.fromEntries(wk.map(k => [k, data.spots[key][d][k] ?? null]));
      if (data.spots[key][d].wmo != null) day.weather.wmo = data.spots[key][d].wmo;
      days[d] = day;
    }
    return {rank: i + 1, key, name: SPOTS[key][0], total: tot, best, days};
  });
  return {weekend: data.weekend ?? null, fetched: data.fetched ?? null, spots};
}
const api = {SPOTS, scoreDay, coldFactor, compute, toResult, windPts, tmaxPts, tminPts, skyPts, rainPts, accessPts, isSnow, fmt};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WkScore = api;
})(typeof self !== 'undefined' ? self : this);
