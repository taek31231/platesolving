// 장비 프리셋 (제조사 공칭값 기준 — 실제 값과 조금 다를 수 있으니 필요하면 직접 입력)
// 경통/렌즈: 초점거리(mm), 구경(mm)
export const SCOPES = [
  { id: 'custom', name: '직접 입력' },
  { group: '굴절', id: 'redcat51', name: 'William Optics RedCat 51', fl: 250, ap: 51 },
  { group: '굴절', id: 'fra400', name: 'Askar FRA400', fl: 400, ap: 72 },
  { group: '굴절', id: 'sw72ed', name: 'Sky-Watcher Evostar 72ED', fl: 420, ap: 72 },
  { group: '굴절', id: 'fsq106', name: 'Takahashi FSQ-106EDX4', fl: 530, ap: 106 },
  { group: '굴절', id: 'esprit100', name: 'Sky-Watcher Esprit 100ED', fl: 550, ap: 100 },
  { group: '굴절', id: 'sw80ed', name: 'Sky-Watcher Evostar 80ED', fl: 600, ap: 80 },
  { group: '굴절', id: 'sw100ed', name: 'Sky-Watcher Evostar 100ED', fl: 900, ap: 100 },
  { group: '반사', id: 'sw130pds', name: 'Sky-Watcher 130PDS', fl: 650, ap: 130 },
  { group: '반사', id: 'sw150pds', name: 'Sky-Watcher 150PDS', fl: 750, ap: 150 },
  { group: '반사', id: 'sw200pds', name: 'Sky-Watcher 200PDS', fl: 1000, ap: 200 },
  { group: '반사', id: 'dob8', name: '8인치 돕소니안 (f/6)', fl: 1200, ap: 203 },
  { group: '반사', id: 'dob10', name: '10인치 돕소니안 (f/4.7)', fl: 1200, ap: 254 },
  { group: '반사굴절', id: 'c8', name: 'Celestron C8 (SCT)', fl: 2032, ap: 203 },
  { group: '반사굴절', id: 'c925', name: 'Celestron C9.25 (SCT)', fl: 2350, ap: 235 },
  { group: '반사굴절', id: 'c11', name: 'Celestron C11 (SCT)', fl: 2800, ap: 280 },
  { group: '반사굴절', id: 'mak127', name: 'Maksutov 127', fl: 1500, ap: 127 },
  { group: '카메라 렌즈', id: 'lens50', name: '50mm 렌즈', fl: 50 },
  { group: '카메라 렌즈', id: 'lens85', name: '85mm 렌즈', fl: 85 },
  { group: '카메라 렌즈', id: 'lens135', name: '135mm 렌즈', fl: 135 },
  { group: '카메라 렌즈', id: 'lens200', name: '200mm 렌즈', fl: 200 },
  { group: '카메라 렌즈', id: 'lens300', name: '300mm 렌즈', fl: 300 },
];

// 카메라: 센서 가로·세로(mm), 화소 크기(µm), 해상도
export const CAMERAS = [
  { id: 'none', name: '사용 안 함' },
  { id: 'custom', name: '직접 입력' },
  { group: 'ZWO 천체 카메라', id: 'asi6200', name: 'ZWO ASI6200MM/MC (풀프레임)', w: 36.0, h: 24.0, px: 3.76, rx: 9576, ry: 6388 },
  { group: 'ZWO 천체 카메라', id: 'asi2400', name: 'ZWO ASI2400MC (풀프레임)', w: 36.0, h: 24.0, px: 5.94, rx: 6072, ry: 4042 },
  { group: 'ZWO 천체 카메라', id: 'asi2600', name: 'ZWO ASI2600MM/MC (APS-C)', w: 23.5, h: 15.7, px: 3.76, rx: 6248, ry: 4176 },
  { group: 'ZWO 천체 카메라', id: 'asi294', name: 'ZWO ASI294MC (4/3")', w: 19.1, h: 13.0, px: 4.63, rx: 4144, ry: 2822 },
  { group: 'ZWO 천체 카메라', id: 'asi183', name: 'ZWO ASI183MM/MC (1")', w: 13.2, h: 8.8, px: 2.4, rx: 5496, ry: 3672 },
  { group: 'ZWO 천체 카메라', id: 'asi533', name: 'ZWO ASI533MM/MC (1" 정사각)', w: 11.31, h: 11.31, px: 3.76, rx: 3008, ry: 3008 },
  { group: 'ZWO 천체 카메라', id: 'asi585', name: 'ZWO ASI585MC', w: 11.2, h: 6.3, px: 2.9, rx: 3840, ry: 2160 },
  { group: 'ZWO 천체 카메라', id: 'asi678', name: 'ZWO ASI678MM/MC', w: 7.7, h: 4.3, px: 2.0, rx: 3840, ry: 2160 },
  { group: 'ZWO 천체 카메라', id: 'asi462', name: 'ZWO ASI462MC', w: 5.6, h: 3.2, px: 2.9, rx: 1936, ry: 1096 },
  { group: 'ZWO 천체 카메라', id: 'asi120', name: 'ZWO ASI120MM/MC (가이드캠)', w: 4.8, h: 3.6, px: 3.75, rx: 1280, ry: 960 },
  { group: 'ZWO 천체 카메라', id: 'asi220', name: 'ZWO ASI220MM Mini (가이드캠)', w: 7.0, h: 4.0, px: 4.0, rx: 1920, ry: 1080 },
  { group: '일반 카메라', id: 'ff', name: '풀프레임 미러리스/DSLR (36×24)', w: 36.0, h: 24.0 },
  { group: '일반 카메라', id: 'apsc', name: 'APS-C 소니·니콘·후지 (23.5×15.6)', w: 23.5, h: 15.6 },
  { group: '일반 카메라', id: 'apsc-canon', name: 'APS-C 캐논 (22.3×14.9)', w: 22.3, h: 14.9 },
  { group: '일반 카메라', id: 'm43', name: '마이크로 포서드 (17.3×13.0)', w: 17.3, h: 13.0 },
];

export function presetOptionsHtml(list) {
  let html = '', group = null;
  for (const p of list) {
    if (p.group !== group) { if (group) html += '</optgroup>'; if (p.group) html += `<optgroup label="${p.group}">`; group = p.group; }
    html += `<option value="${p.id}">${p.name}${p.fl ? ` — ${p.fl}mm` : ''}</option>`;
  }
  if (group) html += '</optgroup>';
  return html;
}
