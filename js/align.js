// 경통-태블릿 동기화 모델
//   경통 방향(ENU) = Rz(azBias) · R_device · Q(u,v) · (0,0,-1)
//   azBias : 나침반(자북/금속 간섭) 또는 자이로 기준의 방위 오차 — 세계좌표에서 일정
//   u, v   : 볼헤드 장착 오차 — 기기좌표에서 일정 (Rx(u)·Ry(v))
// 동기화 1회: 오차 0이 되는 해 중 장착오차가 가장 작은 해를 고른다.
// 동기화 2회 이상: 세 변수를 최소제곱으로 동시에 추정한다.
import { D2R, R2D, mul, mv, rotX, rotY, rotZ, angleBetween, enuToAltAz } from './astro.js';

const FWD = [0, 0, -1];
const LAMBDA = 1e-3;

export const identityParams = () => ({ azBias: 0, u: 0, v: 0 });

export function correctionMatrices(p) {
  return { W: rotZ(p.azBias), Q: mul(rotX(p.u), rotY(p.v)) };
}

/** 장치 행렬 → 보정된 '경통' 기저 행렬 (열: 기기 x, y, z 방향의 ENU 벡터) */
export function telescopeMatrix(R, p) {
  const { W, Q } = correctionMatrices(p);
  return mul(mul(W, R), Q);
}

export const predict = (R, p) => mv(telescopeMatrix(R, p), FWD);

function cost(x, syncs) {
  const p = { azBias: x[0], u: x[1], v: x[2] };
  let c = LAMBDA * (x[1] * x[1] + x[2] * x[2]);
  for (const s of syncs) { const e = angleBetween(predict(s.R, p), s.target); c += e * e; }
  return c;
}

function nelderMead(f, x0, step, iters = 3000, tol = 1e-16) {
  const n = x0.length;
  let S = [x0.slice()];
  for (let i = 0; i < n; i++) { const x = x0.slice(); x[i] += step[i]; S.push(x); }
  let F = S.map(f);
  for (let k = 0; k < iters; k++) {
    const idx = F.map((v, i) => i).sort((a, b) => F[a] - F[b]);
    S = idx.map((i) => S[i]); F = idx.map((i) => F[i]);
    if (Math.abs(F[n] - F[0]) < tol && k > 50) break;
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += S[i][j] / n;
    const at = (t) => c.map((cj, j) => cj + t * (S[n][j] - cj));
    const xr = at(-1), fr = f(xr);
    if (fr < F[0]) { const xe = at(-2), fe = f(xe); if (fe < fr) { S[n] = xe; F[n] = fe; } else { S[n] = xr; F[n] = fr; } }
    else if (fr < F[n - 1]) { S[n] = xr; F[n] = fr; }
    else {
      const xc = fr < F[n] ? at(-0.5) : at(0.5), fc = f(xc);
      if (fc < Math.min(fr, F[n])) { S[n] = xc; F[n] = fc; }
      else { for (let i = 1; i <= n; i++) { S[i] = S[i].map((v, j) => S[0][j] + 0.5 * (v - S[0][j])); F[i] = f(S[i]); } }
    }
  }
  const b = F.indexOf(Math.min(...F));
  return { x: S[b], f: F[b] };
}

/** syncs: [{R, target(ENU), ...}] → {params, residuals(도)} */
export function solve(syncs, prev = identityParams()) {
  if (!syncs.length) return { params: identityParams(), residuals: [] };
  const f = (x) => cost(x, syncs);
  // 초기값: 가장 최근 동기화의 방위 차이
  const last = syncs[syncs.length - 1];
  const [, azP] = enuToAltAz(predict(last.R, identityParams()));
  const [, azT] = enuToAltAz(last.target);
  const az0 = -((azT - azP + 540) % 360 - 180) * D2R; // Rz(+) 는 방위각을 줄인다
  const starts = [[az0, 0, 0], [prev.azBias, prev.u, prev.v]];
  let best = null;
  for (const x0 of starts) {
    let r = nelderMead(f, x0, [2 * D2R, 1 * D2R, 1 * D2R]);
    r = nelderMead(f, r.x, [0.1 * D2R, 0.1 * D2R, 0.1 * D2R]);
    if (!best || r.f < best.f) best = r;
  }
  const params = { azBias: best.x[0], u: best.x[1], v: best.x[2] };
  const residuals = syncs.map((s) => angleBetween(predict(s.R, params), s.target) * R2D);
  return { params, residuals };
}

export function describeParams(p) {
  let az = ((p.azBias * R2D + 540) % 360) - 180;
  return { azBias: -az, mountX: p.u * R2D, mountY: p.v * R2D };
}
