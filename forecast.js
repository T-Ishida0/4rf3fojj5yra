// 天気予報（Open-Meteo）を取り、method.md の入力の形にする。
// 取得は1回だけ（7地点をまとめて）。モデルは Open-Meteo の自動選択（best_match）:
//   日本では近い日（約4日先まで）は気象庁MSM（5km）、その先はより細かい世界モデルにつなぐ。
//   2026-12-23 修正: 以前の jma_seamless は4日目以降が気象庁GSM（55km格子）になり、
//   山を含む粗い格子のため気温が4℃ほど低く、0℃未満の降水がすべて雪になって「大雪」と出ていた。
(function (root) {
'use strict';
const SPOT_COORDS = [
  // [key, 緯度, 経度]（method.md のウェザーニュース地点ページと同じ）
  ['otsuka',    34.878613, 135.645828],
  ['shirokita', 34.7255,   135.538],
  ['kizu',      34.745,    135.815],
  ['hiyoshi',   35.155,    135.532],
  ['biwako',    35.05,     135.93],
  ['hikone',    35.281,    136.249],
  ['kinokawa',  34.247,    135.226],   // 南田井ノ瀬橋（和歌山市）
  ['takayama',  34.745,    136.010],   // 高山ダム湖の京都府側（堤体の近く）
  ['uji',       34.925,    135.765],
];
const BASE = 'https://api.open-meteo.com/v1/forecast';
const PAST_DAYS = 6, FORECAST_DAYS = 8;
const WIND_DAYS_AHEAD = 3; // 週末版（buildInput）で時間別の風を使うのは今日から3日先まで（それより先は中間点、method.md と同じ扱い）
const MSM_DAYS_AHEAD = 3;  // 表示の目安: これより先の日は世界の予報モデルで、点数は「目安」として見せる
// v10: 日ごとの表示（buildDays）では、時間別の風を7日先まで全部使う（中間点12点で埋めると、風の強い冬の日より高く出るため）
const SNOW_MAIN = new Set([71, 73, 75, 77, 85, 86]);
const RAINY = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);

function urls() {
  const lat = SPOT_COORDS.map(s => s[1]).join(','), lon = SPOT_COORDS.map(s => s[2]).join(',');
  const common = `latitude=${lat}&longitude=${lon}&timezone=Asia%2FTokyo&past_days=${PAST_DAYS}&forecast_days=${FORECAST_DAYS}`;
  return {
    main: `${BASE}?${common}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,precipitation_probability_max&hourly=wind_speed_10m&wind_speed_unit=ms`,
  };
}

// 日本時間の今日（YYYY-MM-DD）
function todayJST(now) {
  const p = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(now || new Date());
  const g = t => p.find(x => x.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}
function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
function dow(ymd) { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
// 対象の週末: 今日が日曜なら今日だけ（土曜は過ぎたので出さない）、それ以外は次の土日
function weekend(today) {
  const w = dow(today);
  if (w === 0) return {sat: addDays(today, -1), sun: today, satPast: true};
  const sat = addDays(today, 6 - w);
  return {sat, sun: addDays(sat, 1), satPast: false};
}
// 四捨五入（0.5は0から遠い方へ）。予報ページの整数表示に合わせるため
const rnd = x => x == null ? null : Math.sign(x) * Math.round(Math.abs(x));
const rnd10 = x => x == null ? null : Math.round(x / 10) * 10;

// 気象庁の天気コードの形に直す（点数の決め方が「4xx=雪が主体」「雪まじり」の区別なので）
function toWnCode(wmo, snowCm) {
  if (wmo == null) return null;
  if (SNOW_MAIN.has(wmo)) return 400;              // 雪が主体
  const mix = snowCm != null && snowCm >= 0.1;     // 雪が少しでも降る予報
  if (RAINY.has(wmo)) return mix ? 303 : 300;      // 雨（雨か雪）
  if (wmo >= 2) return mix ? 204 : 200;            // くもり（くもり時々雪）
  return mix ? 104 : 100;                           // 晴れ（晴れ時々雪）
}

function dayInput(j, p, idxOf, date, today, windDays) {
  const i = idxOf[date];
  if (i == null) return null;
  const D = j.daily;
  const prob = (ds) => { const k = (p && p.daily.time.indexOf(ds)); return k >= 0 ? rnd10(p.daily.precipitation_probability_max[k]) : null; };
  const tmax = rnd(D.temperature_2m_max[i]), tmin = rnd(D.temperature_2m_min[i]);
  if (tmax == null || tmin == null) return null;
  // 8〜15時の最大風速
  let wind = null;
  if (date <= addDays(today, windDays == null ? WIND_DAYS_AHEAD : windDays)) {
    const H = j.hourly; let mx = null;
    for (let h = 8; h <= 15; h++) {
      const k = H.time.indexOf(`${date}T${String(h).padStart(2, '0')}:00`);
      const v = k >= 0 ? H.wind_speed_10m[k] : null;
      if (v != null && (mx == null || v > mx)) mx = v;
    }
    if (mx != null) wind = rnd(mx);
  }
  // 前4日: 過ぎた日はモデルの日降水量（mm）、今日以降は降水確率
  const prev4 = [];
  for (let k = 4; k >= 1; k--) {
    const ds = addDays(date, -k), q = idxOf[ds];
    if (ds < today && q != null && D.precipitation_sum[q] != null) prev4.push({mm: Math.round(D.precipitation_sum[q] * 10) / 10});
    else {
      const pr = prob(ds);
      if (pr != null) prev4.push({prob: pr});
      else prev4.push({mm: q != null && D.precipitation_sum[q] != null ? Math.round(D.precipitation_sum[q] * 10) / 10 : 0}); // 降水確率が取れないときは予報の雨量で代用
    }
  }
  const q2 = idxOf[addDays(date, -2)];
  const prev2 = (q2 != null && D.temperature_2m_max[q2] != null && D.temperature_2m_min[q2] != null)
    ? {tmax: rnd(D.temperature_2m_max[q2]), tmin: rnd(D.temperature_2m_min[q2])} : undefined;
  const wmo = D.weather_code[i];
  let pr = prob(date), probMissing = false;
  if (pr == null) { pr = 40; probMissing = true; }
  const out = {code: toWnCode(wmo, D.snowfall_sum ? D.snowfall_sum[i] : null), wmo, tmax, tmin, prob: pr, wind_max: wind, prev4};
  if (prev2) out.prev2 = prev2;
  if (probMissing) out.prob_missing = true;
  return out;
}

// 確認用: 土曜の4日前から日曜までの、予報の元の値
function rawRows(j, p, sat, sun) {
  const rows = [], D = j.daily;
  for (let ds = addDays(sat, -4); ds <= sun; ds = addDays(ds, 1)) {
    const i = D.time.indexOf(ds);
    if (i < 0) continue;
    const k = p ? p.daily.time.indexOf(ds) : -1;
    const r1 = x => x == null ? null : Math.round(x * 10) / 10;
    rows.push({date: ds, wmo: D.weather_code[i], tmax: r1(D.temperature_2m_max[i]), tmin: r1(D.temperature_2m_min[i]),
      mm: r1(D.precipitation_sum[i]), snow: D.snowfall_sum ? r1(D.snowfall_sum[i]) : null,
      prob: k >= 0 ? p.daily.precipitation_probability_max[k] : null});
  }
  return rows;
}

// 8〜15時の最大風速（m/s、小数1桁）。表の確認用
function windMax(j, ds) {
  const H = j.hourly; if (!H) return null; let mx = null;
  for (let h = 8; h <= 15; h++) {
    const k = H.time.indexOf(`${ds}T${String(h).padStart(2, '0')}:00`);
    const v = k >= 0 ? H.wind_speed_10m[k] : null;
    if (v != null && (mx == null || v > mx)) mx = v;
  }
  return mx == null ? null : Math.round(mx * 10) / 10;
}
// 確認用: 任意の期間の予報の元の値（from〜to）
function rawRange(j, p, from, to) {
  const rows = [], D = j.daily;
  for (let ds = from; ds <= to; ds = addDays(ds, 1)) {
    const i = D.time.indexOf(ds);
    if (i < 0) continue;
    const k = p ? p.daily.time.indexOf(ds) : -1;
    const r1 = x => x == null ? null : Math.round(x * 10) / 10;
    rows.push({date: ds, wmo: D.weather_code[i], tmax: r1(D.temperature_2m_max[i]), tmin: r1(D.temperature_2m_min[i]),
      mm: r1(D.precipitation_sum[i]), snow: D.snowfall_sum ? r1(D.snowfall_sum[i]) : null,
      prob: k >= 0 ? p.daily.precipitation_probability_max[k] : null, wind: windMax(j, ds)});
  }
  return rows;
}

// v9: 今日から DAYS_AHEAD 日先までの各日の入力を作る（日付 YYYY-MM-DD ごと）。週末の土日もこの中に入る
const DAYS_AHEAD = 7;
function buildDays(jmaList, probList, today, fetchedLabel) {
  const wk = weekend(today);
  const dates = [];
  for (let n = 0; n <= DAYS_AHEAD; n++) dates.push(addDays(today, n));
  const spots = {};
  SPOT_COORDS.forEach(([key], n) => {
    const j = jmaList[n], p = probList ? probList[n] : null;
    const idxOf = {}; j.daily.time.forEach((t, i) => { idxOf[t] = i; });
    const days = {};
    for (const ds of dates) { const v = dayInput(j, p, idxOf, ds, today, DAYS_AHEAD); if (v) days[ds] = v; }
    if (!Object.keys(days).length) return;
    spots[key] = {days, storage_drop: key === 'hiyoshi' ? null : undefined, raw: rawRange(j, p, addDays(today, -4), dates[dates.length - 1])};
  });
  return {today, dates, sat: wk.sat, sun: wk.sun, sat_past: wk.satPast, fetched: fetchedLabel, spots};
}

// 応答（7地点の配列）から score.js の入力を作る
function buildInput(jmaList, probList, today, fetchedLabel) {
  const wk = weekend(today);
  const spots = {};
  SPOT_COORDS.forEach(([key], n) => {
    const j = jmaList[n], p = probList ? probList[n] : null;
    const idxOf = {}; j.daily.time.forEach((t, i) => { idxOf[t] = i; });
    const v = {};
    if (!wk.satPast) { const s = dayInput(j, p, idxOf, wk.sat, today); if (s) v.sat = s; }
    const u = dayInput(j, p, idxOf, wk.sun, today); if (u) v.sun = u;
    if (key === 'hiyoshi') v.storage_drop = null; // 貯水率は取れないので減点なし
    v.raw = rawRows(j, p, wk.sat, wk.sun);
    if (v.sat || v.sun) spots[key] = v;
  });
  return {weekend: `${wk.sat}/${wk.sun.slice(8)}`, saturday: wk.sat, sat_past: wk.satPast, fetched: fetchedLabel, spots};
}

async function fetchAll(signal) {
  const u = urls();
  const get = async (url) => {
    const r = await fetch(url, {cache: 'no-store', signal});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return Array.isArray(j) ? j : [j];
  };
  const main = await get(u.main);
  return {jma: main, prob: main};
}

const api = {SPOT_COORDS, urls, todayJST, addDays, dow, weekend, toWnCode, dayInput, buildInput, buildDays, rawRange, fetchAll, WIND_DAYS_AHEAD, MSM_DAYS_AHEAD, DAYS_AHEAD};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WkForecast = api;
})(typeof self !== 'undefined' ? self : this);
