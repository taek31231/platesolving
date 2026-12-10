// d3-celestial(BSD-3, Olaf Frohn) 데이터에서 앱용 압축 카탈로그를 만든다.
// 사용법: node tools/build-catalog.mjs <d3-celestial/data 폴더>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const src = process.argv[2];
if (!src) { console.error('usage: node tools/build-catalog.mjs <d3-celestial data dir>'); process.exit(1); }
const load = f => JSON.parse(readFileSync(join(src, f), 'utf8'));
const ra = lon => +(((lon % 360) + 360) % 360).toFixed(4);
const r4 = x => +(+x).toFixed(4);

const stars6 = load('stars.6.json').features;
const starnames = load('starnames.json');
const GREEK = 'αβγδεζηθικλμνξοπρστυφχψω';

const stars = [];
const names = {};
for (const f of stars6) {
  const [lon, lat] = f.geometry.coordinates;
  const bv = parseFloat(f.properties.bv);
  stars.push([ra(lon), r4(lat), +f.properties.mag.toFixed(2), isNaN(bv) ? 0.6 : +bv.toFixed(2), f.id]);
  const n = starnames[f.id];
  if (n) {
    const desig = (n.bayer || n.flam) ? `${n.bayer || n.flam} ${n.c}` : '';
    if (n.name || desig) names[f.id] = [n.name || '', n.ko || '', desig];
  }
}

const lines = [];
for (const f of load('constellations.lines.json').features)
  for (const l of f.geometry.coordinates) lines.push(l.map(([lon, lat]) => [ra(lon), r4(lat)]));

const cons = load('constellations.json').features.map(f => {
  const [lon, lat] = (f.properties.display || f.geometry.coordinates);
  const [l2, b2] = f.geometry.coordinates;
  return [f.id, f.properties.ko || '', f.properties.name, ra(l2), r4(b2)];
});

const KO = {
  M1: '게 성운', M8: '석호 성운', M11: '야생오리 성단', M13: '헤르쿨레스 대구상성단', M16: '독수리 성운',
  M17: '오메가 성운', M20: '삼렬 성운', M27: '아령 성운', M31: '안드로메다 은하', M33: '삼각형자리 은하',
  M42: '오리온 대성운', M44: '프레세페(벌집) 성단', M45: '플레이아데스(좀생이)', M51: '소용돌이 은하',
  M57: '고리 성운', M63: '해바라기 은하', M64: '검은눈 은하', M81: '보데 은하', M82: '시가 은하',
  M97: '올빼미 성운', M101: '바람개비 은하', M104: '솜브레로 은하', M3: '구상성단', M5: '구상성단',
  M22: '구상성단', M92: '구상성단', M15: '구상성단', M35: '산개성단', M36: '산개성단', M37: '산개성단', M38: '산개성단',
};
const dso = load('messier.json').features.map(f => {
  const p = f.properties; const [lon, lat] = f.geometry.coordinates;
  return [p.name, ra(lon), r4(lat), p.mag, p.type, p.alt || '', KO[p.name] || '', p.desig || '', p.dim || ''];
});

writeFileSync('data/catalog.json', JSON.stringify({ stars, names, lines, cons, dso }));

// 6.0~8등급 보조 카탈로그 (좁은 시야용): [ra*1e4, dec*1e4, mag*100, bv*100] 평탄 배열
const deep = [];
for (const f of load('stars.8.json').features) {
  if (f.properties.mag <= 6) continue;
  const [lon, lat] = f.geometry.coordinates;
  const bv = parseFloat(f.properties.bv);
  deep.push(Math.round(ra(lon) * 1e4), Math.round(lat * 1e4), Math.round(f.properties.mag * 100), Math.round((isNaN(bv) ? 0.6 : bv) * 100));
}
writeFileSync('data/stars8.json', JSON.stringify(deep));
console.log('stars', stars.length, 'named', Object.keys(names).length, 'lines', lines.length, 'cons', cons.length, 'dso', dso.length, 'deep', deep.length / 4);
