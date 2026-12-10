// 천문 계산: 시간, 항성시, 세차, 좌표 변환, 행성/달 위치 (저정밀, 수 분각 수준)
export const D2R = Math.PI / 180;
export const R2D = 180 / Math.PI;

export const julianDate = (date) => date.getTime() / 86400000 + 2440587.5;

/** 그리니치 평균 항성시 (도) */
export function gmstDeg(jd) {
  const d = jd - 2451545.0;
  const T = d / 36525;
  const g = 280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - (T * T * T) / 38710000;
  return ((g % 360) + 360) % 360;
}

export const lstDeg = (jd, lonDeg) => (((gmstDeg(jd) + lonDeg) % 360) + 360) % 360;

/** 적경/적위(도) → 단위벡터 */
export function radecToVec(raDeg, decDeg) {
  const a = raDeg * D2R, d = decDeg * D2R, c = Math.cos(d);
  return [c * Math.cos(a), c * Math.sin(a), Math.sin(d)];
}

export function vecToRadec(v) {
  const ra = Math.atan2(v[1], v[0]) * R2D;
  return [(ra + 360) % 360, Math.asin(Math.max(-1, Math.min(1, v[2]))) * R2D];
}

/** J2000 → 해당 시점 평균 적도좌표 세차 행렬 (IAU 1976) */
export function precessionMatrix(jd) {
  const T = (jd - 2451545.0) / 36525;
  const as = D2R / 3600;
  const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T ** 3) * as;
  const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T ** 3) * as;
  const th = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T ** 3) * as;
  const cz = Math.cos(zeta), sz = Math.sin(zeta), cZ = Math.cos(z), sZ = Math.sin(z), ct = Math.cos(th), st = Math.sin(th);
  return [
    [cz * cZ * ct - sz * sZ, -sz * cZ * ct - cz * sZ, -cZ * st],
    [cz * sZ * ct + sz * cZ, -sz * sZ * ct + cz * cZ, -sZ * st],
    [cz * st, -sz * st, ct],
  ];
}

/** 적도좌표(해당 시점) 직교벡터 → 지평좌표 ENU(동,북,천정) 행렬 */
export function eqToEnuMatrix(lstD, latD) {
  const L = lstD * D2R, p = latD * D2R;
  const sL = Math.sin(L), cL = Math.cos(L), sp = Math.sin(p), cp = Math.cos(p);
  return [
    [-sL, cL, 0],
    [-sp * cL, -sp * sL, cp],
    [cp * cL, cp * sL, sp],
  ];
}

// ---- 작은 선형대수 도우미 ----
export const mul = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
export const mv = (M, v) => [
  M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
  M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
  M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
];
export const T = (M) => [[M[0][0], M[1][0], M[2][0]], [M[0][1], M[1][1], M[2][1]], [M[0][2], M[1][2], M[2][2]]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const angleBetween = (a, b) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b));
export const rotX = (t) => { const c = Math.cos(t), s = Math.sin(t); return [[1, 0, 0], [0, c, -s], [0, s, c]]; };
export const rotY = (t) => { const c = Math.cos(t), s = Math.sin(t); return [[c, 0, s], [0, 1, 0], [-s, 0, c]]; };
export const rotZ = (t) => { const c = Math.cos(t), s = Math.sin(t); return [[c, -s, 0], [s, c, 0], [0, 0, 1]]; };

/** ENU 벡터 → [고도, 방위각] (도, 방위각은 북=0 동=90) */
export function enuToAltAz(v) {
  return [Math.asin(Math.max(-1, Math.min(1, v[2]))) * R2D, ((Math.atan2(v[0], v[1]) * R2D) + 360) % 360];
}
export function altAzToEnu(altD, azD) {
  const a = altD * D2R, z = azD * D2R, c = Math.cos(a);
  return [c * Math.sin(z), c * Math.cos(z), Math.sin(a)];
}

/** 대기차 (Saemundsson), 참고도 → 겉보기고도 보정량(도) */
export function refractionDeg(altD) {
  if (altD < -1.5) return 0;
  const h = Math.max(altD, -1.5);
  return (1.02 / Math.tan((h + 10.3 / (h + 5.11)) * D2R)) / 60;
}

/** 대기차를 적용한 ENU 벡터 (in-place 아님) */
export function applyRefraction(v) {
  const alt = Math.asin(Math.max(-1, Math.min(1, v[2])));
  const r = refractionDeg(alt * R2D) * D2R;
  if (!r) return v;
  const h = Math.hypot(v[0], v[1]);
  if (h < 1e-9) return v;
  const na = alt + r, k = Math.cos(na) / h;
  return [v[0] * k, v[1] * k, Math.sin(na)];
}
export function removeRefraction(v) {
  // 겉보기 → 참고도 (1회 반복 근사로 충분)
  const alt = Math.asin(Math.max(-1, Math.min(1, v[2]))) * R2D;
  const r = refractionDeg(alt - refractionDeg(alt)) * D2R;
  const h = Math.hypot(v[0], v[1]);
  if (!r || h < 1e-9) return v;
  const na = alt * D2R - r, k = Math.cos(na) / h;
  return [v[0] * k, v[1] * k, Math.sin(na)];
}

// ---- 행성 (JPL 근사 궤도요소, 1800–2050) ----
const EL = {
  mercury: [0.38709927, 0.00000037, 0.20563593, 0.00001906, 7.00497902, -0.00594749, 252.2503235, 149472.67411175, 77.45779628, 0.16047689, 48.33076593, -0.12534081],
  venus: [0.72333566, 0.0000039, 0.00677672, -0.00004107, 3.39467605, -0.0007889, 181.9790995, 58517.81538729, 131.60246718, 0.00268329, 76.67984255, -0.27769418],
  earth: [1.00000261, 0.00000562, 0.01671123, -0.00004392, -0.00001531, -0.01294668, 100.46457166, 35999.37244981, 102.93768193, 0.32327364, 0, 0],
  mars: [1.52371034, 0.00001847, 0.0933941, 0.00007882, 1.84969142, -0.00813131, -4.55343205, 19140.30268499, -23.94362959, 0.44441088, 49.55953891, -0.29257343],
  jupiter: [5.202887, -0.00011607, 0.04838624, -0.00013253, 1.30439695, -0.00183714, 34.39644051, 3034.74612775, 14.72847983, 0.21252668, 100.47390909, 0.20469106],
  saturn: [9.53667594, -0.0012506, 0.05386179, -0.00050991, 2.48599187, 0.00193609, 49.95424423, 1222.49362201, 92.59887831, -0.41897216, 113.66242448, -0.28867794],
  uranus: [19.18916464, -0.00196176, 0.04725744, -0.00004397, 0.77263783, -0.00242939, 313.23810451, 428.48202785, 170.9542763, 0.40805281, 74.01692503, 0.04240589],
  neptune: [30.06992276, 0.00026291, 0.00859048, 0.00005105, 1.77004347, 0.00035372, -55.12002969, 218.45945325, 44.96476227, -0.32241464, 131.78422574, -0.00508664],
};
const OBL = 23.43928 * D2R;

function helio(name, Tc) {
  const e0 = EL[name];
  const a = e0[0] + e0[1] * Tc, e = e0[2] + e0[3] * Tc, I = (e0[4] + e0[5] * Tc) * D2R;
  const L = e0[6] + e0[7] * Tc, wbar = e0[8] + e0[9] * Tc, O = (e0[10] + e0[11] * Tc) * D2R;
  const w = wbar * D2R - O;
  let M = ((L - wbar) % 360) * D2R;
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), cI = Math.cos(I), sI = Math.sin(I);
  const x = (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp;
  const y = (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp;
  const z = sw * sI * xp + cw * sI * yp;
  return [x, y, z];
}
const eclToEq = ([x, y, z], eps = OBL) => [x, y * Math.cos(eps) - z * Math.sin(eps), y * Math.sin(eps) + z * Math.cos(eps)];

export const BODIES = [
  { id: 'sun', ko: '태양', en: 'Sun', color: '#ffd76a', mag: -26.7 },
  { id: 'moon', ko: '달', en: 'Moon', color: '#e8e8d8', mag: -11 },
  { id: 'mercury', ko: '수성', en: 'Mercury', color: '#c9b9a4', mag: 0 },
  { id: 'venus', ko: '금성', en: 'Venus', color: '#fff3c4', mag: -4 },
  { id: 'mars', ko: '화성', en: 'Mars', color: '#ff8a5c', mag: 0.5 },
  { id: 'jupiter', ko: '목성', en: 'Jupiter', color: '#f3d9b0', mag: -2.2 },
  { id: 'saturn', ko: '토성', en: 'Saturn', color: '#f0dc94', mag: 0.6 },
  { id: 'uranus', ko: '천왕성', en: 'Uranus', color: '#a8e6ef', mag: 5.7 },
  { id: 'neptune', ko: '해왕성', en: 'Neptune', color: '#7ea8ff', mag: 7.8 },
];

/**
 * 태양계 천체의 '해당 시점 적도좌표' 단위벡터.
 * 달은 지표 관측자 기준(시차 보정)으로 계산한다.
 */
export function bodyPositions(jd, latD, lonD, P) {
  const Tc = (jd - 2451545.0) / 36525;
  const earth = helio('earth', Tc);
  const out = {};
  for (const b of BODIES) {
    if (b.id === 'moon') continue;
    let g;
    if (b.id === 'sun') g = earth.map((x) => -x);
    else { const h = helio(b.id, Tc); g = [h[0] - earth[0], h[1] - earth[1], h[2] - earth[2]]; }
    out[b.id] = norm(mv(P, eclToEq(g)));
  }
  // 달 (Meeus 간략식, 해당 시점 황도)
  const d = jd - 2451545.0;
  const Lp = 218.316 + 13.176396 * d, Mp = (134.963 + 13.064993 * d) * D2R, M = (357.529 + 0.98560028 * d) * D2R;
  const D = (297.85 + 12.190749 * d) * D2R, F = (93.272 + 13.22935 * d) * D2R;
  const lon = (Lp + 6.289 * Math.sin(Mp) + 1.274 * Math.sin(2 * D - Mp) + 0.658 * Math.sin(2 * D) + 0.214 * Math.sin(2 * Mp)
    - 0.186 * Math.sin(M) - 0.114 * Math.sin(2 * F)) * D2R;
  const lat = (5.128 * Math.sin(F) + 0.281 * Math.sin(Mp + F) + 0.278 * Math.sin(Mp - F) + 0.173 * Math.sin(2 * D - F)) * D2R;
  const dist = 385001 - 20905 * Math.cos(Mp) - 3699 * Math.cos(2 * D - Mp) - 2956 * Math.cos(2 * D);
  const eps = (23.43928 - 0.0130042 * Tc) * D2R;
  const ecl = [dist * Math.cos(lat) * Math.cos(lon), dist * Math.cos(lat) * Math.sin(lon), dist * Math.sin(lat)];
  const geo = eclToEq(ecl, eps);
  const lst = lstDeg(jd, lonD) * D2R, ph = latD * D2R, Re = 6378.14;
  const obs = [Re * Math.cos(ph) * Math.cos(lst), Re * Math.cos(ph) * Math.sin(lst), Re * Math.sin(ph)];
  out.moon = norm([geo[0] - obs[0], geo[1] - obs[1], geo[2] - obs[2]]);
  return out;
}

export function fmtRA(raDeg) {
  let h = raDeg / 15; const hh = Math.floor(h); let m = (h - hh) * 60; const mm = Math.floor(m); const ss = (m - mm) * 60;
  return `${String(hh).padStart(2, '0')}h ${String(mm).padStart(2, '0')}m ${ss.toFixed(0).padStart(2, '0')}s`;
}
export function fmtDec(decDeg) {
  const s = decDeg < 0 ? '−' : '+'; const a = Math.abs(decDeg); const d = Math.floor(a); const m = (a - d) * 60; const mm = Math.floor(m);
  return `${s}${String(d).padStart(2, '0')}° ${String(mm).padStart(2, '0')}′ ${((m - mm) * 60).toFixed(0).padStart(2, '0')}″`;
}
export function fmtAngle(deg) {
  const a = Math.abs(deg);
  if (a >= 1) return `${a.toFixed(1)}°`;
  if (a * 60 >= 1) return `${(a * 60).toFixed(1)}′`;
  return `${(a * 3600).toFixed(0)}″`;
}

/** "05h 34m 31s", "5 34 31.9", "83.63" 등 → 도 */
export function parseRA(s) {
  const n = (s.match(/-?\d+(\.\d+)?/g) || []).map(Number);
  if (!n.length) return NaN;
  if (n.length === 1 && !/[hH:시]/.test(s) && n[0] > 24) return n[0];
  if (n.length === 1 && /°|deg|d$/i.test(s)) return n[0];
  return ((n[0] || 0) + (n[1] || 0) / 60 + (n[2] || 0) / 3600) * 15;
}
export function parseDec(s) {
  const n = (s.match(/\d+(\.\d+)?/g) || []).map(Number);
  if (!n.length) return NaN;
  const neg = /^\s*[-−]/.test(s);
  const v = (n[0] || 0) + (n[1] || 0) / 60 + (n[2] || 0) / 3600;
  return neg ? -v : v;
}
