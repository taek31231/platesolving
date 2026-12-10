// 캔버스 성도 렌더러 (평사도법, 중심 = 보정된 경통 방향)
import { D2R, R2D, mv, applyRefraction, altAzToEnu, radecToVec, BODIES, T } from './astro.js';

const BV_COLORS = ['#9bb0ff', '#bccbff', '#e4eaff', '#fbf8ff', '#fff1df', '#ffdcae', '#ffbe7f', '#ff9d5c'];
const bvIndex = (bv) => (bv < -0.15 ? 0 : bv < 0.1 ? 1 : bv < 0.3 ? 2 : bv < 0.55 ? 3 : bv < 0.8 ? 4 : bv < 1.1 ? 5 : bv < 1.45 ? 6 : 7);
const DSO_TYPE = { gc: '구상성단', oc: '산개성단', pn: '행성상성운', snr: '초신성잔해', sfr: '성운', e: '타원은하', s: '나선은하', i: '불규칙은하', rn: '반사성운', pos: '은하/성운', en: '성운' };
export const dsoTypeName = (t) => DSO_TYPE[t] || t;

export class Catalog {
  constructor(raw) {
    const n = raw.stars.length;
    this.n = n;
    this.vec = new Float32Array(n * 3);
    this.mag = new Float32Array(n);
    this.col = new Uint8Array(n);
    this.hip = new Int32Array(n);
    this.ra = new Float32Array(n); this.dec = new Float32Array(n);
    raw.stars.forEach(([ra, dec, mag, bv, hip], i) => {
      const v = radecToVec(ra, dec);
      this.vec.set(v, i * 3); this.mag[i] = mag; this.col[i] = bvIndex(bv); this.hip[i] = hip; this.ra[i] = ra; this.dec[i] = dec;
    });
    this.names = raw.names;
    this.lines = raw.lines.map((l) => l.map(([ra, dec]) => radecToVec(ra, dec)));
    this.cons = raw.cons.map(([id, ko, en, ra, dec]) => ({ id, ko, en, ra, dec, v: radecToVec(ra, dec) }));
    this.dso = raw.dso.map(([id, ra, dec, mag, type, alt, ko, desig, dim]) => ({ id, ra, dec, mag, type, alt, ko, desig, dim, v: radecToVec(ra, dec) }));
    this.deep = null;
  }
  setDeep(flat) {
    const n = flat.length / 4;
    const d = { n, vec: new Float32Array(n * 3), mag: new Float32Array(n), col: new Uint8Array(n), ra: new Float32Array(n), dec: new Float32Array(n) };
    for (let i = 0; i < n; i++) {
      const ra = flat[i * 4] / 1e4, dec = flat[i * 4 + 1] / 1e4;
      d.vec.set(radecToVec(ra, dec), i * 3); d.mag[i] = flat[i * 4 + 2] / 100; d.col[i] = bvIndex(flat[i * 4 + 3] / 100); d.ra[i] = ra; d.dec[i] = dec;
    }
    this.deep = d;
  }
  starName(i) {
    const nm = this.names[this.hip[i]];
    if (!nm) return null;
    return { en: nm[0], ko: nm[1], desig: nm[2] };
  }
}

export function limitingMag(fovDeg) {
  return Math.max(4.5, Math.min(8.5, 4.4 + 2.3 * Math.log10(180 / fovDeg)));
}

export class ChartRenderer {
  constructor(canvas) { this.canvas = canvas; this.ctx = canvas.getContext('2d'); }

  draw(view) {
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height, dpr = view.dpr || 1;
    const cx0 = W / 2, cy0 = H / 2;
    const fov = view.fovDeg * D2R;
    const scale = (Math.min(W, H) / 2) / (2 * Math.tan(fov / 4));
    const B = view.basis; // {right, up, fwd} ENU
    const Bt = [B.right, B.up, B.fwd]; // 행 = 카메라 축
    const Mj = view.Mj2000, Md = view.Mdate;
    const C = [0, 1, 2].map((i) => [0, 1, 2].map((j) => Bt[i][0] * Mj[0][j] + Bt[i][1] * Mj[1][j] + Bt[i][2] * Mj[2][j]));
    const maxR = Math.hypot(W, H) / 2 / scale; // 화면 대각 반경(투영단위)
    const czMin = Math.cos(Math.min(Math.PI * 0.95, 4 * Math.atan(maxR / 2) / 2 + 0.05));
    const refr = view.refraction;
    const picks = [];
    const night = view.night;

    // 투영: 카메라 좌표 → 화면
    const proj = (x, y, z) => {
      const k = 2 / (1 + z);
      return [cx0 + x * k * scale, cy0 - y * k * scale];
    };
    const camOfEnu = (e) => [Bt[0][0] * e[0] + Bt[0][1] * e[1] + Bt[0][2] * e[2], Bt[1][0] * e[0] + Bt[1][1] * e[1] + Bt[1][2] * e[2], Bt[2][0] * e[0] + Bt[2][1] * e[1] + Bt[2][2] * e[2]];
    const enuJ = (v) => mv(Mj, v);
    const camOfJ2000 = (v) => {
      if (refr) { const e = enuJ(v); if (e[2] < 0.35) return camOfEnu(applyRefraction(e)); }
      return mv(C, v);
    };
    const camOfDate = (v) => { let e = mv(Md, v); if (refr) e = applyRefraction(e); return camOfEnu(e); };
    this.camOfEnu = camOfEnu; this.proj = proj; this.scale = scale;

    // 배경
    ctx.fillStyle = night ? '#000' : '#05070f';
    ctx.fillRect(0, 0, W, H);
    const pal = night
      ? { line: 'rgba(160,30,30,0.55)', grid: 'rgba(120,20,20,0.45)', eq: 'rgba(140,30,30,0.5)', text: '#c33', dim: '#922', ground: 'rgba(25,4,4,0.82)', horizon: '#a22', fov: '#f44', target: '#f55', cam: '#ff5050' }
      : { line: 'rgba(90,140,220,0.45)', grid: 'rgba(80,120,90,0.35)', eq: 'rgba(200,120,60,0.35)', text: '#cfe0ff', dim: '#7f8fae', ground: 'rgba(16,24,14,0.80)', horizon: '#5d8a4c', fov: '#ffcf4a', target: '#4cff9a', cam: '#ff7ad9' };

    ctx.lineWidth = 1 * dpr;
    const polyline = (pts, color, width = 1) => {
      ctx.strokeStyle = color; ctx.lineWidth = width * dpr; ctx.beginPath();
      let pen = false, prev = null;
      for (const c of pts) {
        if (c[2] < Math.max(czMin, -0.6)) { pen = false; prev = null; continue; }
        const p = proj(c[0], c[1], c[2]);
        if (pen && prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) < W) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]);
        pen = true; prev = p;
      }
      ctx.stroke();
    };

    // 지평좌표 격자
    if (view.grid) {
      const step = view.fovDeg > 60 ? 30 : view.fovDeg > 20 ? 10 : view.fovDeg > 6 ? 5 : 1;
      for (let alt = -90 + step; alt < 90; alt += step) {
        const pts = []; for (let az = 0; az <= 360; az += 2) pts.push(camOfEnu(altAzToEnu(alt, az)));
        polyline(pts, pal.grid);
      }
      const azStep = Math.max(step, 15);
      for (let az = 0; az < 360; az += step === 1 ? 2 : azStep) {
        const pts = []; for (let alt = -88; alt <= 88; alt += 2) pts.push(camOfEnu(altAzToEnu(alt, az)));
        polyline(pts, pal.grid);
      }
    }
    // 적도좌표 격자
    if (view.eqGrid) {
      const step = view.fovDeg > 60 ? 30 : view.fovDeg > 20 ? 10 : view.fovDeg > 6 ? 5 : 1;
      for (let dec = -90 + step; dec < 90; dec += step) {
        const pts = []; for (let ra = 0; ra <= 360; ra += 2) pts.push(camOfDate(radecToVec(ra, dec)));
        polyline(pts, dec === 0 ? pal.eq.replace(/[\d.]+\)$/, '0.7)') : pal.eq);
      }
      for (let ra = 0; ra < 360; ra += 15) {
        const pts = []; for (let dec = -88; dec <= 88; dec += 2) pts.push(camOfDate(radecToVec(ra, dec)));
        polyline(pts, pal.eq);
      }
    }

    // 별자리 선
    if (view.lines) for (const l of this.cat.lines) polyline(l.map(camOfJ2000), pal.line, 1.2);

    // 별
    const lim = limitingMag(view.fovDeg) + (view.magBoost || 0);
    const starR = (m) => Math.max(0.7, (lim + 1.2 - m) * 0.85 * Math.max(1, 30 / view.fovDeg) ** 0.15) * dpr;
    const drawStars = (S, pickKind) => {
      const { vec, mag, col } = S;
      for (let i = 0; i < S.n; i++) {
        const m = mag[i]; if (m > lim) continue;
        const v = [vec[i * 3], vec[i * 3 + 1], vec[i * 3 + 2]];
        const c = camOfJ2000(v);
        if (c[2] < czMin) continue;
        const p = proj(c[0], c[1], c[2]);
        if (p[0] < -20 || p[1] < -20 || p[0] > W + 20 || p[1] > H + 20) continue;
        const r = starR(m);
        ctx.fillStyle = night ? '#ff3b3b' : BV_COLORS[col[i]];
        if (r < 1.4 * dpr) ctx.fillRect(p[0] - r, p[1] - r, 2 * r, 2 * r);
        else { ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 2 * Math.PI); ctx.fill(); }
        picks.push({ x: p[0], y: p[1], kind: pickKind, i, mag: m });
      }
    };
    if (this.cat.deep && view.deep && lim > 6) drawStars(this.cat.deep, 'deep');
    drawStars(this.cat, 'star');

    // 성운·성단
    if (view.dso) {
      ctx.lineWidth = 1.2 * dpr;
      for (const d of this.cat.dso) {
        if (d.mag > lim + 3) continue;
        const c = camOfJ2000(d.v); if (c[2] < czMin) continue;
        const p = proj(c[0], c[1], c[2]);
        if (p[0] < -30 || p[1] < -30 || p[0] > W + 30 || p[1] > H + 30) continue;
        const dimArc = parseFloat(d.dim) || 5;
        const r = Math.max(5 * dpr, Math.tan((dimArc / 60) * D2R / 4) * 2 * scale);
        ctx.strokeStyle = night ? '#c33' : '#7fd1ff';
        ctx.beginPath();
        if (d.type === 'gc') { ctx.arc(p[0], p[1], r, 0, 7); ctx.moveTo(p[0] - r, p[1]); ctx.lineTo(p[0] + r, p[1]); ctx.moveTo(p[0], p[1] - r); ctx.lineTo(p[0], p[1] + r); }
        else if (d.type === 'oc') { ctx.setLineDash([3 * dpr, 3 * dpr]); ctx.arc(p[0], p[1], r, 0, 7); }
        else if ('esi'.includes(d.type) && d.type.length === 1) ctx.ellipse(p[0], p[1], r, r * 0.55, 0.5, 0, 7);
        else ctx.rect(p[0] - r, p[1] - r, 2 * r, 2 * r);
        ctx.stroke(); ctx.setLineDash([]);
        if (view.labels) { ctx.fillStyle = night ? '#c33' : '#7fd1ff'; ctx.font = `${11 * dpr}px system-ui`; ctx.fillText(d.id, p[0] + r + 3 * dpr, p[1] - 3 * dpr); }
        picks.push({ x: p[0], y: p[1], kind: 'dso', obj: d, mag: d.mag });
      }
    }

    // 태양계 천체
    for (const b of BODIES) {
      const v = view.bodies[b.id]; if (!v) continue;
      const c = camOfDate(v); if (c[2] < czMin) continue;
      const p = proj(c[0], c[1], c[2]);
      if (p[0] < -30 || p[1] < -30 || p[0] > W + 30 || p[1] > H + 30) continue;
      const r = (b.id === 'sun' || b.id === 'moon') ? Math.max(6 * dpr, Math.tan(0.26 * D2R / 2) * 2 * scale) : 4.5 * dpr;
      ctx.fillStyle = night ? '#f44' : b.color;
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 7); ctx.fill();
      ctx.font = `bold ${12 * dpr}px system-ui`; ctx.fillStyle = night ? '#f44' : b.color;
      ctx.fillText(b.ko, p[0] + r + 4 * dpr, p[1] + 4 * dpr);
      picks.push({ x: p[0], y: p[1], kind: 'body', obj: b, mag: b.mag - 5 });
    }

    // 별 이름
    if (view.labels) {
      const lblMag = Math.min(lim - 1.0, view.fovDeg > 60 ? 2.0 : view.fovDeg > 25 ? 3.2 : 5.0);
      ctx.font = `${12 * dpr}px system-ui`;
      ctx.fillStyle = pal.text;
      for (const pk of picks) {
        if (pk.kind !== 'star' || pk.mag > lblMag) continue;
        const nm = this.cat.starName(pk.i); if (!nm) continue;
        const txt = nm.ko || nm.en || (view.fovDeg < 25 ? nm.desig : '');
        if (txt) ctx.fillText(txt, pk.x + 5 * dpr, pk.y - 5 * dpr);
      }
      if (view.lines && view.fovDeg > 15) {
        ctx.font = `${13 * dpr}px system-ui`; ctx.fillStyle = pal.dim;
        for (const c of this.cat.cons) {
          const q = camOfJ2000(c.v); if (q[2] < czMin) continue;
          const p = proj(q[0], q[1], q[2]);
          ctx.fillText(c.ko || c.en, p[0] - 20 * dpr, p[1]);
        }
      }
    }

    // 지면 (지평선 대원은 평사도법에서 원/직선으로 투영된다)
    {
      const n = camOfEnu([0, 0, 1]);
      ctx.fillStyle = pal.ground; ctx.strokeStyle = pal.horizon; ctx.lineWidth = 1.5 * dpr;
      if (Math.abs(n[2]) > 1e-4 && 2 / Math.abs(n[2]) * scale < 2e6) {
        const ccx = cx0 + scale * 2 * n[0] / n[2], ccy = cy0 - scale * 2 * n[1] / n[2], rr = scale * 2 / Math.abs(n[2]);
        ctx.beginPath();
        if (n[2] > 0) { ctx.rect(0, 0, W, H); ctx.moveTo(ccx + rr, ccy); ctx.arc(ccx, ccy, rr, 0, 2 * Math.PI, true); ctx.fill('evenodd'); }
        else { ctx.arc(ccx, ccy, rr, 0, 2 * Math.PI); ctx.fill(); }
        ctx.beginPath(); ctx.arc(ccx, ccy, rr, 0, 2 * Math.PI); ctx.stroke();
      } else {
        // 직선: n.x X + n.y Y = 0, 지면은 n·p<0 쪽
        const dx = -n[1], dy = n[0], L = 4 * Math.hypot(W, H);
        const ax = cx0 + dx * L, ay = cy0 - dy * L, bx = cx0 - dx * L, by = cy0 + dy * L;
        const gx = -n[0] * L, gy = n[1] * L;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(bx + gx, by + gy); ctx.lineTo(ax + gx, ay + gy); ctx.fill();
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
      ctx.font = `bold ${15 * dpr}px system-ui`; ctx.fillStyle = pal.horizon;
      [['북', 0], ['동', 90], ['남', 180], ['서', 270], ['북동', 45], ['남동', 135], ['남서', 225], ['북서', 315]].forEach(([t, az]) => {
        const c = camOfEnu(altAzToEnu(0, az)); if (c[2] < czMin) return;
        const p = proj(c[0], c[1], c[2]);
        ctx.fillText(t, p[0] - 7 * dpr * t.length, p[1] + 18 * dpr);
      });
    }

    // 선택/목표 표시
    const mark = (enu, color, label, dashed) => {
      const c = camOfEnu(enu);
      if (c[2] < czMin) return null;
      const p = proj(c[0], c[1], c[2]);
      ctx.strokeStyle = color; ctx.lineWidth = 2 * dpr; if (dashed) ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.beginPath(); ctx.arc(p[0], p[1], 14 * dpr, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      if (label) { ctx.fillStyle = color; ctx.font = `bold ${13 * dpr}px system-ui`; ctx.fillText(label, p[0] + 17 * dpr, p[1] + 16 * dpr); }
      return p;
    };
    if (view.selectedEnu) mark(view.selectedEnu, '#ffffff', null, true);

    // 중앙: 경통 시야원
    ctx.lineWidth = 1.5 * dpr;
    for (const f of view.fovCircles || []) {
      const r = 2 * Math.tan((f.deg / 2) * D2R / 2) * scale;
      if (r < 3 * dpr || r > Math.hypot(W, H)) continue;
      ctx.strokeStyle = f.color || pal.fov; ctx.setLineDash(f.dash ? [6 * dpr, 5 * dpr] : []);
      ctx.beginPath(); ctx.arc(cx0, cy0, r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = f.color || pal.fov; ctx.font = `${11 * dpr}px system-ui`;
      ctx.fillText(f.label, cx0 + r * 0.72 + 4 * dpr, cy0 - r * 0.72 - 4 * dpr);
    }
    // 카메라 센서 시야 (직사각형). 카메라는 직선 투영이므로 접평면에서 네모를 만들고
    // 각 변을 잘게 나눠 평사도법으로 그린다 (넓은 화각에서 살짝 휘어 보이는 것이 정상).
    for (const f of view.frames || []) {
      const { tw, th, a, b, fwd } = f;
      const dirOf = (s, t) => {
        const v = [fwd[0] + s * tw * a[0] + t * th * b[0], fwd[1] + s * tw * a[1] + t * th * b[1], fwd[2] + s * tw * a[2] + t * th * b[2]];
        const l = Math.hypot(v[0], v[1], v[2]); return camOfEnu([v[0] / l, v[1] / l, v[2] / l]);
      };
      const pt = (s, t) => { const c = dirOf(s, t); return c[2] > -0.9 ? proj(c[0], c[1], c[2]) : null; };
      const N = 16, edge = [];
      for (let i = 0; i <= N; i++) edge.push(pt(-1 + 2 * i / N, 1));
      for (let i = 1; i <= N; i++) edge.push(pt(1, 1 - 2 * i / N));
      for (let i = 1; i <= N; i++) edge.push(pt(1 - 2 * i / N, -1));
      for (let i = 1; i <= N; i++) edge.push(pt(-1, -1 + 2 * i / N));
      if (edge.some((p) => !p)) continue;
      const span = Math.hypot(edge[0][0] - edge[2 * N][0], edge[0][1] - edge[2 * N][1]);
      if (span < 4 * dpr) continue;
      const color = f.color || pal.cam;
      ctx.strokeStyle = color; ctx.lineWidth = 2 * dpr;
      ctx.beginPath(); edge.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = color.startsWith('#') ? color + '14' : 'rgba(255,120,200,0.08)'; ctx.fill();
      // 위쪽 표시(삼각형): 센서 '위' 방향
      const m = pt(0, 1), m2 = pt(0, 1 + 0.12 * Math.min(1, tw / th));
      if (m && m2) {
        const dx = m2[0] - m[0], dy = m2[1] - m[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, sz = 7 * dpr;
        ctx.beginPath(); ctx.moveTo(m[0] + ux * sz * 1.4, m[1] + uy * sz * 1.4); ctx.lineTo(m[0] - uy * sz, m[1] + ux * sz); ctx.lineTo(m[0] + uy * sz, m[1] - ux * sz); ctx.closePath();
        ctx.fillStyle = color; ctx.fill();
      }
      if (f.label) {
        // 네모 아래쪽에 라벨 (위쪽의 접안·파인더 라벨과 겹치지 않게)
        const bt = edge.reduce((q, p) => (p[1] > q[1] ? p : q), edge[0]);
        ctx.font = `bold ${11 * dpr}px system-ui`; ctx.fillStyle = color;
        const tw2 = ctx.measureText(f.label).width;
        ctx.fillText(f.label, Math.min(W - tw2 - 4 * dpr, Math.max(4 * dpr, bt[0] - tw2 / 2)), Math.min(H - 90 * dpr, bt[1] + 16 * dpr));
      }
    }

    ctx.strokeStyle = pal.fov; ctx.lineWidth = 1 * dpr;
    const g = 10 * dpr, gg = 3 * dpr;
    ctx.beginPath(); ctx.moveTo(cx0 - g, cy0); ctx.lineTo(cx0 - gg, cy0); ctx.moveTo(cx0 + gg, cy0); ctx.lineTo(cx0 + g, cy0);
    ctx.moveTo(cx0, cy0 - g); ctx.lineTo(cx0, cy0 - gg); ctx.moveTo(cx0, cy0 + gg); ctx.lineTo(cx0, cy0 + g); ctx.stroke();

    // 목표 안내
    if (view.targetEnu) {
      const c = camOfEnu(view.targetEnu);
      const p = c[2] > czMin ? proj(c[0], c[1], c[2]) : null;
      const margin = 40 * dpr;
      const onScreen = p && p[0] > margin && p[1] > margin && p[0] < W - margin && p[1] < H - margin;
      if (onScreen) mark(view.targetEnu, pal.target, view.targetLabel);
      else {
        const ang = Math.atan2(-c[1], c[0]); // 화면 좌표 방향
        const rx = W / 2 - margin, ry = H / 2 - margin;
        const t = Math.min(Math.abs(rx / Math.cos(ang) || 1e9), Math.abs(ry / Math.sin(ang) || 1e9));
        const ax = cx0 + Math.cos(ang) * t, ay = cy0 + Math.sin(ang) * t;
        ctx.save(); ctx.translate(ax, ay); ctx.rotate(ang);
        ctx.fillStyle = pal.target; ctx.beginPath(); ctx.moveTo(18 * dpr, 0); ctx.lineTo(-10 * dpr, -12 * dpr); ctx.lineTo(-4 * dpr, 0); ctx.lineTo(-10 * dpr, 12 * dpr); ctx.fill();
        ctx.restore();
        ctx.fillStyle = pal.target; ctx.font = `bold ${13 * dpr}px system-ui`;
        const lbl = view.targetLabel || '';
        const tw = ctx.measureText(lbl).width;
        ctx.fillText(lbl, Math.min(W - tw - 8 * dpr, Math.max(8 * dpr, ax - tw / 2)), ay + (Math.sin(ang) > 0 ? -22 : 30) * dpr);
      }
    }
    return picks;
  }
}
