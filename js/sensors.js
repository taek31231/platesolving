// 기기 방향 센서 → 회전행렬 (기기좌표 → ENU 지평좌표)
// 기기좌표: x=화면 오른쪽, y=화면 위쪽, z=화면에서 사용자 쪽. 후면 카메라 방향 = -z.
import { D2R, mul, rotX, rotY, rotZ, altAzToEnu, norm, cross, T, angleBetween, mv } from './astro.js';

export function eulerToMatrix(alpha, beta, gamma) {
  const a = alpha * D2R, b = beta * D2R, g = gamma * D2R;
  const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
  return [
    [cA * cG - sA * sB * sG, -cB * sA, cA * sG + cG * sA * sB],
    [cG * sA + cA * sB * sG, cA * cB, sA * sG - cA * cG * sB],
    [-cB * sG, sB, cB * cG],
  ];
}

/** 열벡터 Gram–Schmidt 직교정규화 */
export function orthonormalize(M) {
  const c0 = norm([M[0][0], M[1][0], M[2][0]]);
  let c1 = [M[0][1], M[1][1], M[2][1]];
  const d = c0[0] * c1[0] + c0[1] * c1[1] + c0[2] * c1[2];
  c1 = norm([c1[0] - d * c0[0], c1[1] - d * c0[1], c1[2] - d * c0[2]]);
  const c2 = cross(c0, c1);
  return [[c0[0], c1[0], c2[0]], [c0[1], c1[1], c2[1]], [c0[2], c1[2], c2[2]]];
}

const lerpM = (A, B, k) => A.map((r, i) => r.map((x, j) => x + (B[i][j] - x) * k));

/** 지정 방향(고도/방위)을 후면 카메라가 바라보고, 화면 위쪽이 천정 쪽이 되는 기기 행렬 (+롤) */
export function matrixFromAltAzRoll(altD, azD, rollD = 0) {
  const fwd = altAzToEnu(altD, azD);
  let right = cross(fwd, [0, 0, 1]);
  if (Math.hypot(...right) < 1e-6) right = altAzToEnu(0, azD + 90);
  right = norm(right);
  const up = cross(right, fwd);
  const r = rollD * D2R, c = Math.cos(r), s = Math.sin(r);
  const R2 = [right[0] * c + up[0] * s, right[1] * c + up[1] * s, right[2] * c + up[2] * s];
  const U2 = [-right[0] * s + up[0] * c, -right[1] * s + up[1] * c, -right[2] * s + up[2] * c];
  const Z = [-fwd[0], -fwd[1], -fwd[2]];
  return [[R2[0], U2[0], Z[0]], [R2[1], U2[1], Z[1]], [R2[2], U2[2], Z[2]]];
}

export class Sensors {
  constructor() {
    this.mode = 'absolute'; // 'absolute' | 'relative' | 'sim'
    this.raw = null; // 최신 원시 행렬
    this.smooth = null; // 평활화된 행렬
    this.smoothing = 0.85; // 0..0.98
    this.buf = []; // {t, M}
    this.lastEvent = 0;
    this.iosOffset = null; this._iosSamples = [];
    this.isAbsoluteSource = false;
    this.listeners = [];
    this.sim = { alt: 35, az: 180, roll: 0, azErr: 8, uErr: 1.6, vErr: -2.3, noise: 0.05 };
    this.simTrue = null;
    this._handler = (e) => this._onEvent(e);
  }

  async requestPermission() {
    const DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === 'function') {
      const r = await DOE.requestPermission();
      if (r !== 'granted') throw new Error('방향 센서 권한이 거부되었습니다');
    }
  }

  start(mode) {
    this.stop();
    this.mode = mode; this.raw = this.smooth = null; this.buf = []; this.iosOffset = null; this._iosSamples = [];
    if (mode === 'sim') { this._simTick(); return; }
    const useAbs = mode === 'absolute' && 'ondeviceorientationabsolute' in window;
    this._evName = useAbs ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(this._evName, this._handler, true);
  }

  stop() {
    if (this._evName) window.removeEventListener(this._evName, this._handler, true);
    this._evName = null;
  }

  recalibrateCompass() { this.iosOffset = null; this._iosSamples = []; }

  _onEvent(e) {
    if (e.alpha == null && e.beta == null) return;
    let alpha = e.alpha || 0;
    this.isAbsoluteSource = !!e.absolute || this._evName === 'deviceorientationabsolute';
    if (this.mode === 'absolute' && !this.isAbsoluteSource && typeof e.webkitCompassHeading === 'number') {
      // iOS: alpha는 임의 기준. 나침반 방위로 오프셋을 한 번 정한다 (동기화가 남는 오차를 흡수).
      if (this.iosOffset == null) {
        let d = ((360 - e.webkitCompassHeading) - alpha) % 360; if (d < 0) d += 360;
        this._iosSamples.push(d);
        if (this._iosSamples.length >= 30) {
          // 원형 평균
          let sx = 0, sy = 0; for (const x of this._iosSamples) { sx += Math.cos(x * D2R); sy += Math.sin(x * D2R); }
          this.iosOffset = Math.atan2(sy, sx) / D2R;
        } else return;
      }
      alpha += this.iosOffset;
      this.isAbsoluteSource = true;
    }
    this._push(eulerToMatrix(alpha, e.beta || 0, e.gamma || 0));
  }

  _push(M) {
    const t = performance.now();
    this.lastEvent = t;
    this.raw = M;
    // 적응형 평활화: 크게 움직일 때는 빠르게 따라가고, 멈춰 있을 때는 강하게 떨림을 거른다
    let k = 1 - this.smoothing;
    if (this.smooth) {
      const d = angleBetween(mv(this.smooth, [0, 0, -1]), mv(M, [0, 0, -1])) / D2R;
      if (d > 0.7) k = Math.max(k, Math.min(0.7, d / 8));
    }
    this.smooth = this.smooth ? orthonormalize(lerpM(this.smooth, M, k)) : M;
    this.buf.push({ t, M });
    while (this.buf.length && t - this.buf[0].t > 4000) this.buf.shift();
    for (const f of this.listeners) f();
  }

  // ---- 시뮬레이션 (데스크톱 시험용): 가상 경통 방향 + 일부러 넣은 센서/장착 오차 ----
  _simTick() {
    if (this.mode !== 'sim') return;
    const s = this.sim;
    const Rtel = matrixFromAltAzRoll(s.alt, s.az, s.roll); // 진짜 경통(=카메라 기저)
    this.simTrue = Rtel;
    const n = () => (Math.random() - 0.5) * 2 * s.noise * D2R;
    // 보고되는 기기 행렬 = Rz(-azErr) · Rtel · Q_err^T  (+잡음)
    const Q = mul(rotX(s.uErr * D2R), rotY(s.vErr * D2R));
    let M = mul(mul(rotZ(-s.azErr * D2R), Rtel), T(Q));
    M = mul(mul(rotZ(n()), M), mul(rotX(n()), rotY(n())));
    this.isAbsoluteSource = true;
    this._push(M);
    setTimeout(() => this._simTick(), 33);
  }

  /** [t0,t1] 구간 표본의 평균 행렬 (동기화 시 터치 흔들림 제외용) */
  averageBetween(t0, t1) {
    const S = this.buf.filter((b) => b.t >= t0 && b.t <= t1);
    if (S.length < 3) return this.raw && this.average(600);
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const { M } of S) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) A[i][j] += M[i][j];
    return orthonormalize(A);
  }
  average(ms) { const t = performance.now(); return this.averageBetween(t - ms, t); }

  /** 최근 ms 동안 후면 방향의 흔들림(표준편차, 도) */
  jitter(ms = 1000) {
    const t = performance.now();
    const S = this.buf.filter((b) => b.t >= t - ms);
    if (S.length < 5) return null;
    const avg = this.averageBetween(t - ms, t);
    const f0 = mv(avg, [0, 0, -1]);
    let s2 = 0; for (const { M } of S) { const a = angleBetween(mv(M, [0, 0, -1]), f0); s2 += a * a; }
    return Math.sqrt(s2 / S.length) / D2R;
  }

  get alive() { return this.raw && performance.now() - this.lastEvent < 2000; }
}

export function screenAngle() {
  const a = (screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0;
  return ((a % 360) + 360) % 360;
}
