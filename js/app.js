import {
  D2R, R2D, julianDate, lstDeg, precessionMatrix, eqToEnuMatrix, mul, mv, T, radecToVec, vecToRadec,
  enuToAltAz, applyRefraction, removeRefraction, bodyPositions, BODIES, fmtRA, fmtDec, fmtAngle, parseRA, parseDec, angleBetween,
} from './astro.js';
import { Sensors, screenAngle } from './sensors.js';
import { solve, telescopeMatrix, identityParams, describeParams } from './align.js';
import { Catalog, ChartRenderer, dsoTypeName } from './chart.js';
import { SCOPES, CAMERAS, presetOptionsHtml } from './equipment.js';
import { dot, cross, norm } from './astro.js';

const $ = (id) => document.getElementById(id);
const LS = 'tabletFinder.v1.';
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(LS + k)); return v ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(LS + k, JSON.stringify(v));

const DEFAULTS = {
  lat: 37.5665, lon: 126.978, locSource: 'default', mode: 'absolute', smoothing: 0.85, fov: 60,
  fl: 650, ep: 25, afov: 52, finder: 6, scope: 'custom', reducer: 1, showEp: true,
  cam: 'none', sw: 23.5, sh: 15.7, px: 3.76, rotRef: 'screen', rot: 0,
  lines: true, labels: true, dso: true, deep: true, grid: false, eqGrid: false, refraction: true, night: false,
};
const S = { ...DEFAULTS, ...load('settings', {}) };
const saveSettings = () => save('settings', S);

let syncs = load('syncs', []);
let params = identityParams();
let residuals = [];
let target = null; // {kind, i?, obj?, ra?, dec?, label}
let selected = null;
let cat = null;
let bodies = {}; let bodiesT = 0;
let frame = null; // 최근 프레임 정보
let picks = [];
const sensors = new Sensors();
sensors.smoothing = S.smoothing;
const canvas = $('sky');
const renderer = new ChartRenderer(canvas);
const simCanvas = $('sim-canvas');
const simRenderer = new ChartRenderer(simCanvas);

// ---------------- 초기화 ----------------
let catReady;
async function init() {
  if (!window.isSecureContext) $('secure-warn').classList.remove('hidden');
  bindUI();
  applySettingsToUI();
  catReady = fetch('data/catalog.json').then((r) => r.json());
  const raw = await catReady;
  cat = new Catalog(raw);
  renderer.cat = cat; simRenderer.cat = cat;
  if (S.deep) loadDeep();
  // 저장된 동기화 복원 (자이로 상대모드는 재시작 시 기준이 바뀌므로 복원하지 않음)
  syncs = syncs.filter((s) => s.mode === 'absolute' && S.mode === 'absolute');
  refit();
  resize();
  requestAnimationFrame(loop);
}

let deepLoading = false;
function loadDeep() {
  if (cat.deep || deepLoading) return;
  deepLoading = true;
  fetch('data/stars8.json').then((r) => r.json()).then((d) => cat.setDeep(d)).catch(() => {}).finally(() => { deepLoading = false; });
}

async function startSensors(mode) {
  $('start-err').classList.add('hidden');
  // iOS 권한 요청은 사용자 탭 직후에 해야 하므로 카탈로그 로딩보다 먼저 한다.
  // 거부되어도 일단 진행하고, 신호가 없으면 아래에서 안내한다.
  let permErr = null;
  if (mode !== 'sim') { try { await sensors.requestPermission(); } catch (e) { permErr = e; } }
  if (mode === 'sim' && S.mode !== 'sim') { S.prevMode = S.mode; }
  setMode(mode, true);
  await catReady;
  $('start').classList.add('hidden');
  if (S.locSource !== 'gps') requestGPS(true);
  requestWakeLock();
  if (mode !== 'sim') setTimeout(() => {
    if (!sensors.alive) toast(permErr ? '방향 센서 권한이 거부되었습니다. 브라우저/사이트 설정에서 동작·방향 접근을 허용한 뒤 새로고침하세요.' : '방향 센서 신호가 없습니다. 휴대기기에서 HTTPS 주소로 열었는지 확인하세요.', true);
  }, 2500);
}

function setMode(mode, keepSyncs = false) {
  if (S.mode !== mode && !keepSyncs) { syncs = []; refit(); }
  if (S.mode !== mode && keepSyncs && syncs.some((s) => s.mode !== mode)) { syncs = []; refit(); }
  S.mode = mode; saveSettings();
  sensors.start(mode);
  $('sim-inset').classList.toggle('hidden', mode !== 'sim');
  document.querySelectorAll('input[name=mode]').forEach((r) => (r.checked = r.value === mode));
}

let wakeLock = null;
async function requestWakeLock() {
  try { if ('wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); } } catch { /* 무시 */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wakeLock) requestWakeLock(); });

function requestGPS(silent) {
  if (!navigator.geolocation) { if (!silent) toast('이 기기에서 위치 정보를 쓸 수 없습니다', true); return; }
  navigator.geolocation.getCurrentPosition((p) => {
    S.lat = +p.coords.latitude.toFixed(5); S.lon = +p.coords.longitude.toFixed(5); S.locSource = 'gps'; saveSettings();
    applySettingsToUI(); toast(`위치: ${S.lat.toFixed(3)}, ${S.lon.toFixed(3)}`);
  }, (e) => { if (!silent) toast('위치 실패: ' + e.message, true); else toast('GPS를 못 받아 저장된/기본 위치(서울)를 씁니다. 설정에서 바꿀 수 있어요.'); }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
}

// ---------------- 좌표 변환 도우미 ----------------
function sky(now = new Date()) {
  const jd = julianDate(now);
  const P = precessionMatrix(jd);
  const Md = eqToEnuMatrix(lstDeg(jd, S.lon), S.lat);
  return { jd, P, Md, Mj: mul(Md, P) };
}
const j2000ToEnu = (v, sk) => { const e = mv(sk.Mj, v); return S.refraction ? applyRefraction(e) : e; };
const dateToEnu = (v, sk) => { const e = mv(sk.Md, v); return S.refraction ? applyRefraction(e) : e; };
function enuToJ2000(e, sk) {
  const t = S.refraction ? removeRefraction(e) : e;
  return vecToRadec(mv(T(sk.P), mv(T(sk.Md), t)));
}

function objEnu(o, sk) {
  if (!o) return null;
  switch (o.kind) {
    case 'star': return j2000ToEnu([cat.vec[o.i * 3], cat.vec[o.i * 3 + 1], cat.vec[o.i * 3 + 2]], sk);
    case 'deep': return j2000ToEnu([cat.deep.vec[o.i * 3], cat.deep.vec[o.i * 3 + 1], cat.deep.vec[o.i * 3 + 2]], sk);
    case 'dso': return j2000ToEnu(o.obj.v, sk);
    case 'coord': return j2000ToEnu(radecToVec(o.ra, o.dec), sk);
    case 'body': { const v = bodies[o.obj.id]; return v && dateToEnu(v, sk); }
  }
  return null;
}
function objRadec(o, sk) {
  switch (o.kind) {
    case 'star': return [cat.ra[o.i], cat.dec[o.i]];
    case 'deep': return [cat.deep.ra[o.i], cat.deep.dec[o.i]];
    case 'dso': return [o.obj.ra, o.obj.dec];
    case 'coord': return [o.ra, o.dec];
    case 'body': { const v = bodies[o.obj.id]; return vecToRadec(mv(T(sk.P), v)); }
  }
}
function objLabel(o) {
  switch (o.kind) {
    case 'star': { const n = cat.starName(o.i); return n ? (n.ko || n.en || n.desig) : `HIP ${cat.hip[o.i]}`; }
    case 'deep': return `${cat.deep.mag[o.i].toFixed(1)}등급 별`;
    case 'dso': return o.obj.ko ? `${o.obj.id} ${o.obj.ko}` : (o.obj.alt ? `${o.obj.id} ${o.obj.alt}` : o.obj.id);
    case 'body': return o.obj.ko;
    case 'coord': return o.label || '좌표';
  }
}
function objSub(o) {
  switch (o.kind) {
    case 'star': { const n = cat.starName(o.i); return [n && n.en, n && n.desig, `HIP ${cat.hip[o.i]}`].filter(Boolean).join(' · '); }
    case 'deep': return 'Hipparcos/Tycho 별 (이름 없음)';
    case 'dso': return [o.obj.desig, dsoTypeName(o.obj.type), o.obj.alt].filter(Boolean).join(' · ');
    case 'body': return o.obj.en + (o.obj.id === 'sun' ? ' — ⚠️ 절대 망원경으로 보지 마세요' : '');
    case 'coord': return '사용자 좌표 (J2000)';
  }
}
function objMag(o) {
  switch (o.kind) {
    case 'star': return cat.mag[o.i]; case 'deep': return cat.deep.mag[o.i];
    case 'dso': return o.obj.mag; default: return null;
  }
}

// ---------------- 동기화 ----------------
function refit() {
  const r = solve(syncs, params);
  params = r.params; residuals = r.residuals;
  save('syncs', syncs.filter((s) => s.mode === 'absolute'));
  renderSyncPanel(); updateSyncPill();
}

function doSync(obj, tPress) {
  const sk = sky();
  const enu = objEnu(obj, sk);
  if (!enu) return toast('천체 위치를 계산할 수 없습니다', true);
  if (!sensors.raw) return toast('센서 데이터가 아직 없습니다', true);
  if (enu[2] < 0) return toast('지평선 아래 천체로는 동기화할 수 없습니다', true);
  const t1 = tPress - 150, t0 = t1 - 1000;
  const R = sensors.averageBetween(t0, t1);
  const pred = mv(telescopeMatrix(R, params), [0, 0, -1]);
  const off = angleBetween(pred, enu) * R2D;
  if (off > 30 && syncs.length && !confirm(`현재 예측 방향과 ${off.toFixed(0)}° 떨어진 천체입니다. 다른 별을 고른 건 아닌가요? 그래도 동기화할까요?`)) return;
  const [ra, dec] = objRadec(obj, sk);
  syncs.push({ name: objLabel(obj), R, target: enu, ra, dec, t: Date.now(), mode: S.mode, before: off });
  refit();
  const last = residuals[residuals.length - 1];
  toast(`동기화 완료: ${objLabel(obj)} (보정 전 차이 ${fmtAngle(off)}${syncs.length > 1 ? `, 잔차 ${fmtAngle(last)}` : ''})`);
}

function updateSyncPill() {
  const el = $('s-sync');
  if (!syncs.length) { el.textContent = '미동기화'; el.className = 'pill warn'; return; }
  const rms = Math.sqrt(residuals.reduce((a, b) => a + b * b, 0) / residuals.length);
  el.textContent = syncs.length === 1 ? '동기화 1점' : `동기화 ${syncs.length}점 · 오차 ${fmtAngle(rms)}`;
  el.className = 'pill ok';
}

function renderSyncPanel() {
  const d = describeParams(params);
  $('sync-params').innerHTML = syncs.length
    ? `방위 보정 <b>${d.azBias.toFixed(2)}°</b> · 볼헤드 장착 오차 <b>${d.mountX.toFixed(2)}°, ${d.mountY.toFixed(2)}°</b>` +
      (syncs.length === 1 ? '<div class="hint">1점 동기화: 그 별 근처에서는 정확하지만 멀리 갈수록 오차가 커질 수 있습니다. 다른 방향의 별로 한 번 더 동기화를 권장합니다.</div>' : '')
    : '아직 동기화하지 않았습니다. 지금 화면은 센서 값만으로 그린 것입니다.';
  $('sync-list').innerHTML = syncs.map((s, i) => `<div class="syncitem"><span>${i + 1}. ${s.name} <span class="dim">${new Date(s.t).toLocaleTimeString()} · 동기화 전 ${fmtAngle(s.before)}${residuals[i] != null && syncs.length > 1 ? ` · 잔차 ${fmtAngle(residuals[i])}` : ''}</span></span><button data-del="${i}" title="삭제">🗑</button></div>`).join('');
}

// ---------------- 메인 루프 ----------------
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(innerWidth * dpr); canvas.height = Math.round(innerHeight * dpr);
  canvas.style.width = innerWidth + 'px'; canvas.style.height = innerHeight + 'px';
  frame && (frame.dpr = dpr);
}
addEventListener('resize', resize);

function deviceBasis(R) {
  const th = screenAngle() * D2R;
  const tel = telescopeMatrix(R, params);
  const up = mv(tel, [Math.sin(th), Math.cos(th), 0]);
  const right = mv(tel, [Math.cos(th), -Math.sin(th), 0]);
  const fwd = mv(tel, [0, 0, -1]);
  return { right, up, fwd };
}

function loop() {
  requestAnimationFrame(loop);
  const now = new Date();
  const sk = sky(now);
  if (now - bodiesT > 5000) { bodies = bodyPositions(sk.jd, S.lat, S.lon, sk.P); bodiesT = +now; }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const R = sensors.smooth || [[1, 0, 0], [0, 0, 1], [0, -1, 0]]; // 센서 없음: 남쪽 수평
  const basis = deviceBasis(R);
  const fovCircles = [];
  const tfov = trueFov();
  if (tfov && S.showEp) fovCircles.push({ deg: tfov, label: `접안 ${fmtAngle(tfov)}` });
  if (S.finder) fovCircles.push({ deg: S.finder, label: `파인더 ${S.finder}°`, dash: true, color: S.night ? '#a33' : '#9fb4ff' });
  const tEnu = target && objEnu(target, sk);
  const view = {
    dpr, basis, fovDeg: S.fov, Mj2000: sk.Mj, Mdate: sk.Md, bodies, refraction: S.refraction, night: S.night,
    lines: S.lines, labels: S.labels, dso: S.dso, deep: S.deep, grid: S.grid, eqGrid: S.eqGrid,
    fovCircles, frames: camFrames(basis, sk), targetEnu: tEnu, targetLabel: target && objLabel(target), selectedEnu: selected && objEnu(selected, sk),
  };
  picks = renderer.draw(view);
  frame = { sk, basis, dpr };

  // 시뮬레이션: 실제(가상) 경통 시야
  if (S.mode === 'sim' && sensors.simTrue) {
    const M = sensors.simTrue;
    const sb = { right: [M[0][0], M[1][0], M[2][0]], up: [M[0][1], M[1][1], M[2][1]], fwd: [-M[0][2], -M[1][2], -M[2][2]] };
    const cf = camFrames(sb, sk);
    const camDeg = cf.length ? 2 * Math.atan(Math.hypot(cf[0].tw, cf[0].th)) * R2D : 0;
    simRenderer.draw({ dpr: 1, basis: sb, frames: cf.map((f) => ({ ...f, label: '' })), fovDeg: Math.max((S.showEp && tfov ? tfov : 0) * 1.6, camDeg * 1.3, 0.3), Mj2000: sk.Mj, Mdate: sk.Md, bodies, refraction: S.refraction, night: S.night, lines: false, labels: true, dso: true, deep: true, fovCircles: tfov && S.showEp ? [{ deg: tfov, label: '' }] : [], magBoost: 1.5 });
  }
  updateHud(sk, basis, tEnu);
}

let hudT = 0;
function updateHud(sk, basis, tEnu) {
  const t = performance.now(); if (t - hudT < 150) return; hudT = t;
  const [alt, az] = enuToAltAz(basis.fwd);
  $('h-altaz').textContent = `고도 ${alt.toFixed(1)}°  방위 ${az.toFixed(1)}°`;
  const [ra, dec] = enuToJ2000(basis.fwd, sk);
  $('h-radec').textContent = `RA ${fmtRA(ra)}  Dec ${fmtDec(dec)} (J2000)`;
  const sp = $('s-sensor');
  if (!sensors.alive) { sp.textContent = sensors.mode === 'sim' ? '시뮬레이션' : '센서 없음'; sp.className = 'pill bad'; }
  else { sp.textContent = { absolute: '나침반', relative: '자이로', sim: '시뮬레이션' }[sensors.mode]; sp.className = 'pill ok'; }
  const j = sensors.jitter(1000);
  const jp = $('s-jitter');
  if (j == null) { jp.textContent = '흔들림 –'; jp.className = 'pill'; }
  else { jp.textContent = `흔들림 ${fmtAngle(j)}`; jp.className = 'pill ' + (j < 0.15 ? 'ok' : j < 0.5 ? 'warn' : 'bad'); }
  $('fov-label').textContent = S.fov >= 10 ? `${S.fov.toFixed(0)}°` : `${S.fov.toFixed(1)}°`;

  const g = $('guide');
  if (target && tEnu) {
    g.classList.remove('hidden');
    const d = angleBetween(basis.fwd, tEnu) * R2D;
    const [ta, tz] = enuToAltAz(tEnu);
    let dz = ((tz - az + 540) % 360) - 180, da = ta - alt;
    const tfov = trueFov();
    const cf = camFrames(basis, sk)[0];
    let inView = false, where = '경통 시야';
    if (cf) {
      const z = dot(tEnu, cf.fwd);
      inView = z > 0 && Math.abs(dot(tEnu, cf.a) / z) < cf.tw && Math.abs(dot(tEnu, cf.b) / z) < cf.th; where = '카메라 화면';
    } else if (tfov) inView = d < tfov / 2;
    $('g-name').textContent = (inView ? `✅ ${where} 안: ` : '🎯 ') + objLabel(target);
    $('g-dist').textContent = fmtAngle(d);
    // 화면 기준 방향
    const c = renderer.camOfEnu ? renderer.camOfEnu(tEnu) : null;
    let scr = '';
    if (c) { const rx = Math.atan2(c[0], c[2]) * R2D, uy = Math.atan2(c[1], c[2]) * R2D; if (c[2] > 0) scr = `화면 기준 ${rx >= 0 ? '오른쪽' : '왼쪽'} ${fmtAngle(rx)}, ${uy >= 0 ? '위' : '아래'} ${fmtAngle(uy)} · `; }
    $('g-detail').textContent = `${scr}방위 ${dz >= 0 ? '+' : '−'}${fmtAngle(dz)} ${dz >= 0 ? '(시계방향)' : '(반시계)'}, 고도 ${da >= 0 ? '+' : '−'}${fmtAngle(da)}` + (ta < 0 ? ' · ⚠️ 지평선 아래' : '');
  } else g.classList.add('hidden');
}

const effFl = () => S.fl * (S.reducer > 0 ? S.reducer : 1);
const trueFov = () => (effFl() > 0 && S.ep > 0 && S.afov > 0 ? S.afov / (effFl() / S.ep) : 0);

/** 현재 카메라(센서 크기·화소) — 사용 안 함이면 null */
function camera() {
  if (S.cam === 'none') return null;
  if (S.cam === 'custom') return S.sw > 0 && S.sh > 0 ? { name: '사용자 카메라', w: S.sw, h: S.sh, px: S.px } : null;
  return CAMERAS.find((c) => c.id === S.cam) || null;
}

/**
 * 카메라 시야 네모: 중심 = 경통 방향. tw/th = 반화각의 tan (직선 투영).
 * a = 센서 가로(오른쪽) 축, b = 센서 세로(위쪽) 축 (둘 다 ENU 벡터).
 */
function camFrames(basis, sk) {
  const cam = camera(); const f = effFl();
  if (!cam || !(f > 0)) return [];
  const tw = cam.w / 2 / f, th = cam.h / 2 / f;
  if (tw > 5 || th > 5) return [];
  const fwd = basis.fwd, r = (S.rot || 0) * D2R;
  let b;
  if (S.rotRef === 'pa') {
    const ncp = mv(sk.Md, [0, 0, 1]);
    const k = dot(ncp, fwd);
    let north = [ncp[0] - k * fwd[0], ncp[1] - k * fwd[1], ncp[2] - k * fwd[2]];
    if (Math.hypot(...north) < 1e-6) north = basis.up; // 천극을 정확히 볼 때
    north = norm(north);
    const east = cross(north, fwd); // 하늘을 안쪽에서 볼 때 북쪽이 위면 동쪽은 왼쪽
    b = [0, 1, 2].map((i) => north[i] * Math.cos(r) + east[i] * Math.sin(r));
  } else {
    // 화면 기준: 양수 = 시계 방향 회전
    b = [0, 1, 2].map((i) => basis.up[i] * Math.cos(r) + basis.right[i] * Math.sin(r));
  }
  const a = cross(fwd, b);
  const wDeg = 2 * Math.atan(tw) * R2D, hDeg = 2 * Math.atan(th) * R2D;
  return [{ tw, th, a, b, fwd, label: `${cam.name.replace(/ \(.*\)$/, '')} ${fmtAngle(wDeg)} × ${fmtAngle(hDeg)}` }];
}

// ---------------- 입력 (탭, 핀치, 드래그) ----------------
const pointers = new Map();
let gesture = null;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) gesture = { x0: e.clientX, y0: e.clientY, moved: false, fov0: S.fov, lx: e.clientX, ly: e.clientY };
  if (pointers.size === 2) { const [a, b] = [...pointers.values()]; gesture = { pinch: Math.hypot(a.x - b.x, a.y - b.y), fov0: S.fov, moved: true }; }
});
canvas.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId) || !gesture) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2 && gesture.pinch) {
    const [a, b] = [...pointers.values()];
    setFov(gesture.fov0 * gesture.pinch / Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)));
    return;
  }
  if (Math.hypot(e.clientX - gesture.x0, e.clientY - gesture.y0) > 8) gesture.moved = true;
  if (S.mode === 'sim' && gesture.moved && pointers.size === 1) {
    const k = S.fov / Math.min(innerWidth, innerHeight) * 1.2;
    const dx = e.clientX - gesture.lx, dy = e.clientY - gesture.ly;
    const s = sensors.sim;
    s.az = (s.az - dx * k / Math.max(0.2, Math.cos(s.alt * D2R)) + 360) % 360;
    s.alt = Math.max(-89, Math.min(89.5, s.alt + dy * k));
  }
  gesture.lx = e.clientX; gesture.ly = e.clientY;
});
const endPointer = (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  if (gesture && !gesture.moved && pointers.size === 0) pick(e.clientX, e.clientY);
  if (pointers.size === 0) gesture = null;
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); gesture = null; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); setFov(S.fov * Math.exp(e.deltaY * 0.0015)); }, { passive: false });
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  const s = sensors.sim, k = S.fov / 20;
  if (S.mode === 'sim') {
    if (e.key === 'ArrowLeft') s.az = (s.az - k + 360) % 360;
    if (e.key === 'ArrowRight') s.az = (s.az + k) % 360;
    if (e.key === 'ArrowUp') s.alt = Math.min(89.5, s.alt + k);
    if (e.key === 'ArrowDown') s.alt = Math.max(-89, s.alt - k);
  }
  if (e.key === '+' || e.key === '=') setFov(S.fov / 1.4);
  if (e.key === '-') setFov(S.fov * 1.4);
});

/** 카메라 화각이 잘 보이도록 성도 배율 조정 (FOV 숫자를 누르면 실행) */
function fitFovToCamera(fromLabel) {
  const cam = camera(); const f = effFl();
  if (!cam || !(f > 0)) { if (fromLabel) toast('설정에서 카메라를 고르면 화각에 맞춰 확대합니다'); return; }
  setFov(Math.max(2 * Math.atan(cam.w / 2 / f), 2 * Math.atan(cam.h / 2 / f)) * R2D * 3);
}

function setFov(f) {
  S.fov = Math.max(0.5, Math.min(150, f));
  if (S.fov < 25 && S.deep) loadDeep();
  saveSettings();
}

function pick(x, y) {
  const dpr = frame ? frame.dpr : 1;
  const px = x * dpr, py = y * dpr, rad = 32 * dpr;
  let best = null, bs = Infinity;
  for (const p of picks) {
    const d = Math.hypot(p.x - px, p.y - py);
    if (d > rad) continue;
    const score = d + p.mag * 4 * dpr;
    if (score < bs) { bs = score; best = p; }
  }
  if (!best) { selected = null; $('card').classList.add('hidden'); return; }
  const o = best.kind === 'star' || best.kind === 'deep' ? { kind: best.kind, i: best.i } : { kind: best.kind, obj: best.obj };
  showCard(o);
}

function showCard(o) {
  selected = o;
  closePanels();
  const sk = sky();
  const enu = objEnu(o, sk);
  const [ra, dec] = objRadec(o, sk);
  const [alt, az] = enuToAltAz(enu);
  const mag = objMag(o);
  $('c-title').textContent = objLabel(o);
  $('c-sub').textContent = objSub(o);
  $('c-table').innerHTML = [
    mag != null ? ['등급', mag.toFixed(2)] : null,
    ['적경 (J2000)', fmtRA(ra)], ['적위 (J2000)', fmtDec(dec)],
    ['고도 / 방위', `${alt.toFixed(1)}° / ${az.toFixed(1)}°`],
    frame ? ['경통 중앙에서', fmtAngle(angleBetween(frame.basis.fwd, enu) * R2D)] : null,
  ].filter(Boolean).map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('');
  $('c-target').textContent = target && sameObj(target, o) ? '목표 해제' : '목표로 설정';
  $('card').classList.remove('hidden');
}
const sameObj = (a, b) => a.kind === b.kind && a.i === b.i && a.obj === b.obj && a.ra === b.ra && a.dec === b.dec;

// ---------------- 검색 ----------------
function buildIndex() {
  const idx = [];
  for (let i = 0; i < cat.n; i++) {
    const n = cat.starName(i);
    const keys = [`hip ${cat.hip[i]}`, `hip${cat.hip[i]}`];
    if (n) keys.push(n.en, n.ko, n.desig, n.desig.replace(' ', ''));
    if (n && (n.en || n.ko || cat.mag[i] < 4.5)) idx.push({ o: { kind: 'star', i }, keys: keys.filter(Boolean).map((k) => k.toLowerCase()), rank: cat.mag[i] });
    else idx.push({ o: { kind: 'star', i }, keys: keys.map((k) => k.toLowerCase()), rank: cat.mag[i] + 10, hidden: true });
  }
  for (const d of cat.dso) idx.push({ o: { kind: 'dso', obj: d }, keys: [d.id, d.desig, d.alt, d.ko, d.desig.replace(' ', '')].filter(Boolean).map((k) => k.toLowerCase()), rank: d.mag - 2 });
  for (const b of BODIES) idx.push({ o: { kind: 'body', obj: b }, keys: [b.ko, b.en.toLowerCase(), b.id], rank: -30 });
  for (const c of cat.cons) idx.push({ o: { kind: 'coord', ra: c.ra, dec: c.dec, label: c.ko || c.en }, keys: [c.ko, c.en.toLowerCase(), c.id.toLowerCase()].filter(Boolean), rank: 3, cons: true });
  return idx;
}
let searchIndex = null;
function doSearch(q) {
  searchIndex = searchIndex || buildIndex();
  q = q.trim().toLowerCase();
  const sk = sky();
  let res;
  if (!q) res = searchIndex.filter((e) => e.o.kind === 'body' || (e.o.kind === 'star' && !e.hidden && e.rank < 1.6) || (e.o.kind === 'dso' && ['M31', 'M42', 'M45', 'M13', 'M57', 'M27', 'M51', 'M81', 'M44', 'M8'].includes(e.o.obj.id)));
  else {
    const qq = q.replace(/\s+/g, ' ');
    res = searchIndex.filter((e) => e.keys.some((k) => k === qq || k.startsWith(qq) || (qq.length >= 2 && k.includes(qq)))).filter((e) => !e.hidden || /\d/.test(qq));
    res.sort((a, b) => (b.keys.some((k) => k === qq) - a.keys.some((k) => k === qq)) || a.rank - b.rank);
  }
  res = res.slice(0, 40).map((e) => { const enu = objEnu(e.o, sk); return { e, alt: enu ? enuToAltAz(enu)[0] : -90 }; });
  if (!q) res.sort((a, b) => b.alt - a.alt);
  $('results').innerHTML = res.map(({ e, alt }, k) =>
    `<div class="res" data-k="${k}"><span>${e.cons ? '✦ ' : ''}${objLabel(e.o)} <span class="dim">${e.o.kind === 'star' ? (cat.starName(e.o.i)?.desig || '') : ''}</span></span><span class="alt">${alt > 0 ? `고도 ${alt.toFixed(0)}°` : '지평선 아래'}</span></div>`).join('') || '<div class="dim">결과 없음</div>';
  $('results').onclick = (ev) => { const el = ev.target.closest('.res'); if (!el) return; const o = res[+el.dataset.k].e.o; setTarget(o); showCard(o); };
}
function setTarget(o) { target = o; toast(`목표: ${objLabel(o)} — 화살표 방향으로 경통을 움직이세요`); }

// ---------------- UI 바인딩 ----------------
function closePanels() { ['search', 'syncpanel', 'settings', 'card'].forEach((id) => $(id).classList.add('hidden')); }
function togglePanel(id) { const was = $(id).classList.contains('hidden'); closePanels(); if (was) $(id).classList.remove('hidden'); }

let syncPressT = 0;
function bindUI() {
  $('start-sensor').onclick = () => startSensors(S.mode === 'sim' ? (S.prevMode || 'absolute') : S.mode);
  $('start-sim').onclick = () => startSensors('sim');
  document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => { $(b.dataset.close).classList.add('hidden'); if (b.dataset.close === 'card') selected = null; }));
  $('toolbar').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.act;
    if (a === 'search') { togglePanel('search'); if (!$('search').classList.contains('hidden')) { doSearch($('q').value); $('q').focus(); } }
    if (a === 'sync') togglePanel('syncpanel');
    if (a === 'settings') togglePanel('settings');
    if (a === 'zoomin') setFov(S.fov / 1.5);
    if (a === 'zoomout') setFov(S.fov * 1.5);
    if (a === 'night') { S.night = !S.night; saveSettings(); document.body.classList.toggle('night', S.night); }
  };
  $('q').oninput = () => doSearch($('q').value);
  $('c-target').onclick = () => { if (target && selected && sameObj(target, selected)) { target = null; $('c-target').textContent = '목표로 설정'; } else if (selected) { setTarget(selected); $('c-target').textContent = '목표 해제'; } };
  // 버튼을 '누르는 순간' 시각을 기록해서 그 이전 구간의 센서값을 쓴다
  const markPress = () => { syncPressT = performance.now(); };
  $('c-sync').addEventListener('pointerdown', markPress);
  $('ps-sync').addEventListener('pointerdown', markPress);
  $('c-sync').onclick = () => { if (selected) doSync(selected, syncPressT || performance.now()); syncPressT = 0; };
  $('ps-sync').onclick = () => {
    const ra = parseRA($('ps-ra').value), dec = parseDec($('ps-dec').value);
    if (!isFinite(ra) || !isFinite(dec) || Math.abs(dec) > 90) { toast('좌표를 읽을 수 없습니다 (예: 18h 36m 56s / +38 47 01)', true); syncPressT = 0; return; }
    doSync({ kind: 'coord', ra: ((ra % 360) + 360) % 360, dec, label: `솔빙 ${fmtRA(ra)} ${fmtDec(dec)}` }, syncPressT || performance.now());
    const pa = parseFloat($('ps-pa').value);
    if (isFinite(pa)) { S.rotRef = 'pa'; S.rot = ((pa % 360) + 360) % 360; saveSettings(); applySettingsToUI(); }
    syncPressT = 0;
  };
  $('sync-list').onclick = (e) => { const b = e.target.closest('[data-del]'); if (!b) return; syncs.splice(+b.dataset.del, 1); refit(); };
  $('sync-undo').onclick = () => { syncs.pop(); refit(); };
  $('sync-clear').onclick = () => { if (!syncs.length || confirm('모든 동기화를 지울까요?')) { syncs = []; params = identityParams(); refit(); } };

  // 설정
  const chk = (id, key, after) => { $(id).onchange = () => { S[key] = $(id).checked; saveSettings(); after && after(); }; };
  $('set-gps').onclick = () => requestGPS(false);
  const num = (id, key, after) => { $(id).onchange = () => { const v = parseFloat($(id).value); if (isFinite(v)) { S[key] = v; if (key === 'lat' || key === 'lon') S.locSource = 'manual'; saveSettings(); applySettingsToUI(); after && after(); } }; };
  num('set-lat', 'lat', () => { bodiesT = 0; }); num('set-lon', 'lon', () => { bodiesT = 0; });
  $('set-scope').innerHTML = presetOptionsHtml(SCOPES);
  $('set-cam').innerHTML = presetOptionsHtml(CAMERAS);
  $('set-scope').onchange = () => { S.scope = $('set-scope').value; const p = SCOPES.find((x) => x.id === S.scope); if (p && p.fl) S.fl = p.fl; saveSettings(); applySettingsToUI(); };
  $('set-cam').onchange = () => { S.cam = $('set-cam').value; saveSettings(); applySettingsToUI(); if (camera()) fitFovToCamera(); };
  $('set-rotref').onchange = () => { S.rotRef = $('set-rotref').value; saveSettings(); };
  num('set-reducer', 'reducer'); num('set-rot', 'rot');
  num('set-sw', 'sw'); num('set-sh', 'sh'); num('set-px', 'px');
  $('fov-label').onclick = () => fitFovToCamera(true);
  chk('opt-ep', 'showEp');
  num('set-fl', 'fl', () => { S.scope = 'custom'; saveSettings(); applySettingsToUI(); }); num('set-ep', 'ep'); num('set-afov', 'afov'); num('set-finder', 'finder');
  document.querySelectorAll('input[name=mode]').forEach((r) => (r.onchange = async () => {
    if (r.value !== 'sim') { try { await sensors.requestPermission(); } catch (e) { toast(e.message, true); } }
    setMode(r.value); toast('센서 모드 변경 — 동기화가 초기화되었습니다');
  }));
  $('set-compass').onclick = () => { sensors.recalibrateCompass(); toast('나침반 기준을 다시 잡는 중… 잠시 가만히 두세요'); };
  $('set-smooth').oninput = () => { S.smoothing = +$('set-smooth').value; sensors.smoothing = S.smoothing; $('smooth-val').textContent = S.smoothing.toFixed(2); saveSettings(); };
  chk('opt-lines', 'lines'); chk('opt-labels', 'labels'); chk('opt-dso', 'dso'); chk('opt-grid', 'grid'); chk('opt-eqgrid', 'eqGrid');
  chk('opt-refr', 'refraction'); chk('opt-deep', 'deep', () => S.deep && loadDeep());
}

function applySettingsToUI() {
  $('set-lat').value = S.lat; $('set-lon').value = S.lon;
  $('loc-info').textContent = { gps: 'GPS 위치 사용 중', manual: '직접 입력한 위치', default: '기본 위치(서울) — GPS 버튼으로 현재 위치를 받으세요' }[S.locSource] || '';
  document.querySelectorAll('input[name=mode]').forEach((r) => (r.checked = r.value === S.mode));
  $('set-smooth').value = S.smoothing; $('smooth-val').textContent = (+S.smoothing).toFixed(2);
  $('set-fl').value = S.fl; $('set-ep').value = S.ep; $('set-afov').value = S.afov; $('set-finder').value = S.finder;
  const tf = trueFov();
  $('tfov-info').textContent = tf ? `배율 ${(effFl() / S.ep).toFixed(0)}× · 실시야 ${fmtAngle(tf)} (성도 중앙의 노란 원)` : '';
  $('set-scope').value = S.scope; $('set-reducer').value = S.reducer; $('set-cam').value = S.cam;
  $('set-rotref').value = S.rotRef; $('set-rot').value = S.rot; $('opt-ep').checked = S.showEp;
  const cam = camera(), preset = CAMERAS.find((c) => c.id === S.cam);
  $('cam-custom').classList.toggle('hidden', S.cam === 'none');
  ['set-sw', 'set-sh', 'set-px'].forEach((id) => ($(id).disabled = S.cam !== 'custom'));
  const shown = S.cam === 'custom' ? { w: S.sw, h: S.sh, px: S.px } : preset || {};
  $('set-sw').value = shown.w ?? ''; $('set-sh').value = shown.h ?? ''; $('set-px').value = shown.px ?? '';
  const f = effFl(), sc = SCOPES.find((x) => x.id === S.scope);
  if (cam && f > 0) {
    const wD = 2 * Math.atan(cam.w / 2 / f) * R2D, hD = 2 * Math.atan(cam.h / 2 / f) * R2D;
    const scale = cam.px ? 206.265 * cam.px / f : null;
    $('cam-info').innerHTML = `카메라 시야 <b>${fmtAngle(wD)} × ${fmtAngle(hD)}</b> (대각 ${fmtAngle(2 * Math.atan(Math.hypot(cam.w, cam.h) / 2 / f) * R2D)})` +
      `<br>유효 초점거리 ${f.toFixed(0)}mm${sc && sc.ap ? ` · f/${(f / sc.ap).toFixed(1)}` : ''}` +
      (scale ? ` · 화소 배율 <b>${scale.toFixed(2)}″/px</b>` : '') +
      `<div class="hint">성도 중앙의 분홍 네모, ▲ 표시가 센서 위쪽입니다. 솔빙 결과의 회전각(PA)을 넣으면 실제 사진과 같은 방향으로 맞춰집니다.</div>`;
  } else $('cam-info').textContent = S.cam === 'none' ? '카메라를 고르면 성도 중앙에 촬영 화각이 네모로 표시됩니다.' : '센서 크기와 초점거리를 입력하세요.';
  $('opt-lines').checked = S.lines; $('opt-labels').checked = S.labels; $('opt-dso').checked = S.dso; $('opt-deep').checked = S.deep;
  $('opt-grid').checked = S.grid; $('opt-eqgrid').checked = S.eqGrid; $('opt-refr').checked = S.refraction;
  document.body.classList.toggle('night', S.night);
}

let toastT = null;
function toast(msg, err) {
  const t = $('toast'); t.textContent = msg; t.className = err ? 'err' : ''; clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.add('hidden'), 3500);
}

// 개발/시험용 훅
window.__finder = { sensors, get params() { return params; }, get syncs() { return syncs; }, doSync, showCard, setTarget, S, get cat() { return cat; } };

init().catch((e) => { console.error(e); toast('초기화 실패: ' + e.message, true); });
