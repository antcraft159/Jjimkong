// 도면 그림에서 의자를 찾아 좌석 구역(격자 · 부채꼴)으로 바꾼다.
// 캔버스 픽셀(RGBA 배열)만 쓰고 바깥 라이브러리는 쓰지 않는다.
//
// 흐름
//   1. 바탕색을 정하고 바탕과 다른 픽셀을 표시한다              (inkMask)
//   2. 이어진 덩어리와 그 안의 구멍을 센다                      (labelRegions · candidates)
//   3. 크기 · 모양이 의자 같은 덩어리만 골라 의자 중심을 얻는다  (findSeats)
//   4. 가까운 의자끼리 무리로 묶는다                            (linkNeighbors · clusters)
//   5. 무리마다 격자인지 부채꼴인지 판단한다                    (analyze)
//   6. 편집기의 구역 규격(줄 · 칸 · 각도)에 맞춘다              (gridSpec · arcSpec · arcRowSpecs)
//   7. 기준 구역을 바로 세우고 나머지를 그에 맞춰 놓는다        (recognize)
(() => {
'use strict';
const { SeatGeometry, CELL_W, CELL_H, MIN_ANGLE, MAX_ANGLE, MAX_ROWS, MAX_COLS, MAX_SEATS, MAX_BLOCKS } = window.Jjim;

// ── 1. 바탕과 잉크 가르기
const BG_SAMPLES = 40000;          // 바탕색을 정할 때 살펴볼 픽셀 수(대략)
const BG_BIN_SHIFT = 4;            // 색 히스토그램 한 칸 = 16단계
const INK_DISTANCE = 60;           // 바탕색과 이만큼(RGB 거리) 다르면 잉크로 본다
const INK_DISTANCE_MIN = 24;       // 흐린 그림에서 문턱을 낮출 수 있는 한계
const MAX_RGB_DISTANCE = 442;      // sqrt(3 * 255^2) 올림

// ── 2. 덩어리
const MAX_REGIONS = 60000;         // 덩어리 · 구멍이 이보다 많으면 사진 · 잡음으로 보고 그만둔다
const HOLLOW_SHARE = 0.5;          // 구멍이 넓이의 절반을 넘으면 속이 빈 덩어리
const MAIN_HOLE_SHARE = 0.7;       // 가장 큰 구멍이 구멍 전체의 이만큼이면 "테두리 하나"로 본다
const MIN_BLOB_AREA = 12;          // 이보다 작은 덩어리는 의자 후보가 아니다
const FILL_MIN = 0.62;             // 넓이 / (긴 변 x 짧은 변) 의 허용 범위
const FILL_MAX = 1.35;
const MAX_ELONGATION = 3.5;        // 낱개 의자의 긴 변 / 짧은 변 한계. 넘으면 여러 개가 붙은 띠로 본다

// ── 3. 의자 고르기
const MIN_SEATS = 6;               // 의자 · 무리 · 구역으로 인정하는 최소 개수
const MAX_CANDIDATES = Math.round(MAX_SEATS * 1.5); // 의자 후보가 이보다 많으면 그만둔다
const CLASS_LOW = 0.6;             // 같은 크기 무리로 보는 넓이 범위(대표값의 배수)
const CLASS_HIGH = 1.5;
const CLASS_SPAN = 1.8;             // 크기 무리 하나로 묶는 넓이 폭(가장 작은 것의 배수). 2 미만이라 낱개와 둘 붙은 것이 갈린다
const CLASS_MERGED = 3;            // 크기 무리를 견줄 때 함께 세는 붙은 의자 수
const CLASS_TRIES = 3;             // 견줘 볼 크기 무리 수
const CLASS_AREA_POWER = 0.6;      // 크기 무리 점수 = 의자 수 x 넓이^0.6 x 규칙성. 작은 글자 무더기보다 큰 의자를 고른다
const CLASS_REGULAR_BASE = 0.25;
const CLASS_REGULAR_BAND = 0.2;    // 이웃 거리가 중앙값의 ±20% 안이면 규칙적으로 놓인 것
const SIZE_LOW = 0.72;             // 의자 한 개의 변 길이 허용 범위(대표값의 배수)
const SIZE_HIGH = 1.4;
const MAX_MERGED = MAX_COLS;       // 붙은 의자 띠 하나를 가를 수 있는 최대 개수
const SEAM_DIP = 0.8;              // 띠 안에서 진하기가 이 비율 아래로 떨어지면 의자 사이 이음매
const SEAM_ACROSS = [-0.25, 0, 0.25]; // 이음매를 찾을 때 띠 두께 방향으로 살피는 자리
const SEAM_EVEN_LOW = 0.6;         // 이음매로 가른 조각 길이가 고른지 보는 범위
const SEAM_EVEN_HIGH = 1.5;
const DEFAULT_SEAT_ASPECT = CELL_W / CELL_H; // 낱개 의자가 없을 때 가정하는 의자 가로 / 세로
const LONG_SEAT = 1.2;             // 긴 변 / 짧은 변이 이보다 크면 "가로로 긴 의자"
const LONG_SEAT_SHARE = 0.6;       // 무리의 이만큼이 긴 의자면 의자 모양으로 줄 방향을 정한다

// ── 4. 무리 짓기
const LINK_REACH = 1.55;           // 의자 간격의 이 배수 안이면 같은 무리
const TANGENT_REACH = 1.5;         // 가장 가까운 이웃이 이보다 멀면 줄 방향을 알 수 없다
const ROW_SEARCH = 4;              // 앞뒤 줄을 찾아볼 거리(의자 간격의 배수)
const ROW_REACH = 1.25;            // 줄 간격의 이 배수 안에 있는 앞뒤 의자도 같은 무리
const ROW_PERP_COS = 0.5;          // 줄 방향과 60도 넘게 벌어진 이웃만 "앞뒤"로 본다
const ROW_MIN_SHARE = 0.3;         // 앞뒤 이웃이 있는 의자가 이만큼은 돼야 줄 간격을 믿는다

// ── 5. 격자 · 부채꼴 판단
const ROW_SPLIT = 0.42;            // 줄을 가르는 틈(의자 간격의 배수)
const STEP_CAP = 1.4;              // 칸 간격을 잴 때 통로처럼 넓은 틈은 뺀다
const AXIS_CLEAR = 0.75;           // 두 축 간격의 비가 이보다 작아야 "촘촘한 쪽이 줄"이라고 확신한다
const CENTER_MIN_SPREAD = 0.004;   // 줄 방향이 이만큼도 안 벌어지면 원의 중심을 구할 수 없다(평행)
const REFINE_REACH = 2.5;          // 중심을 다듬을 때 짝짓는 거리(의자 간격의 배수)
const REFINE_SIGMA = 0.12;
const REFINE_MAX_PAIRS = 6000;     // 중심을 다듬을 때 쓰는 짝의 수 상한
const REFINE_MIN_STEP = 0.05;
const REFINE_GUARD = 40;
const FULL_RING_BALANCE = 0.15;    // 방향 합이 이보다 작으면 한 바퀴 도는 원형
const ARC_MIN_SPAN = 15 * Math.PI / 180; // 이보다 좁게 펼쳐지면 부채꼴이 아니다
const ARC_MAX_RADIUS = 60;         // 반지름이 의자 간격의 이 배수를 넘으면 직선으로 본다
const ARC_WINS = 0.8;              // 부채꼴의 줄 흩어짐이 격자의 이 비율보다 작아야 부채꼴
const ARC_MERGE = 0.25;            // 두 부채꼴의 중심이 반지름의 이 비율 안이면 하나로 합친다

// ── 6. 구역 규격에 맞추기
const TRIM_SIZE = 0.34;            // 끝 줄이 보통 줄의 이 비율보다 짧고
const TRIM_GAP = 0.3;              // 줄 간격도 이만큼 어긋나면 잘라 낸다
const ROW_H_MIN = 40;              // 편집기가 받는 줄 높이 범위
const ROW_H_MAX = 300;
const CHAIN_RADIAL = 0.35;         // 반지름 차이가 이 안이면 같은 줄(의자 간격의 배수)
const CHAIN_REACH = 1.45;          // 같은 줄에서 이어진 의자로 보는 거리
const SECTION_RADIAL = 1.5;        // 줄 간격의 이 배수 안에 있는 줄끼리 같은 구획
const SECTION_OVERLAP = 0.5;       // 각도가 이만큼 겹쳐야 같은 구획
const SECTION_MIN_SHARE = 0.05;    // 전체의 이 비율보다 작은 구획은 큰 구획에 붙인다
const AISLE_GAP = 1.3;             // 한 줄에서 이보다 벌어진 틈은 통로
const PITCH_OUTLIER = 1.5;
const FULL_SWEEP = 0.92;           // 한 바퀴의 이만큼을 채우면 360도 원형
const ARC_FIT_SLACK = 0.97;
const ARC_ROW_SLACK = 0.9;
const ARC_ANGLE_SEARCH = 30;       // 펼침각을 찾아볼 폭(도)
const ARC_COLS_SEARCH = 2;         // 칸 수를 찾아볼 폭

// ── 7. 배치
const STRAIGHT_DEG = 4;            // 이 안으로 기운 구역을 기준으로 삼는다
const PART_MIN_SHARE = 0.03;       // 전체의 이 비율보다 작은 무리는 버린다
const STAGE_MIN_HEIGHT = 16;
const STAGE_MAX_WIDTH = 0.9;       // 그림 너비의 이만큼을 넘는 덩어리는 무대가 아니라 테두리

const TWO_PI = Math.PI * 2;
const RAD = Math.PI / 180;

const median = list => {
  if (!list.length) return 0;
  const sorted = list.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const wrap = a => ((a + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;
const wrapDeg = d => ((d + 180) % 360 + 360) % 360 - 180;
const mean = (ids, values) => ids.reduce((t, i) => t + values[i], 0) / ids.length;
const turn = (deg, p) => {
  const a = deg * RAD;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
};

// ───────────────────────── 1. 바탕과 잉크 가르기 ─────────────────────────

// 바탕색: 그림 전체에서 가장 흔한 색. 가장자리에 테두리가 그려져 있어도 속지 않는다.
// 가장 흔한 색 칸에서 출발해 가까운 색들의 평균으로 몇 번 옮겨 가, 밝기가 조금씩 변하는 바탕의 한가운데를 잡는다.
function background(data, width, height) {
  const stride = Math.max(1, Math.floor(Math.sqrt(width * height / BG_SAMPLES)));
  const samples = [];
  const bins = new Map();
  let top = -1, topCount = 0;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4;
      samples.push(i);
      const bin = (data[i] >> BG_BIN_SHIFT) << 8 | (data[i + 1] >> BG_BIN_SHIFT) << 4 | (data[i + 2] >> BG_BIN_SHIFT);
      const count = (bins.get(bin) || 0) + 1;
      bins.set(bin, count);
      if (count > topCount) { topCount = count; top = bin; }
    }
  }
  if (top < 0) return [255, 255, 255];
  const half = (1 << BG_BIN_SHIFT) / 2;
  let color = [((top >> 8) << BG_BIN_SHIFT) + half, ((top >> 4 & 15) << BG_BIN_SHIFT) + half, ((top & 15) << BG_BIN_SHIFT) + half];
  for (let round = 0; round < 3; round++) {
    let r = 0, g = 0, b = 0, count = 0;
    for (const i of samples) {
      const dr = data[i] - color[0], dg = data[i + 1] - color[1], db = data[i + 2] - color[2];
      if (dr * dr + dg * dg + db * db > INK_DISTANCE * INK_DISTANCE) continue;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; count++;
    }
    if (!count) break;
    color = [r / count, g / count, b / count];
  }
  return color;
}

// 바탕과의 거리 분포를 둘로 가르는 값(오츠). 흐린 그림에서만 문턱을 낮추는 데 쓴다.
function otsu(histogram, total) {
  let sumAll = 0;
  for (let t = 0; t < histogram.length; t++) sumAll += t * histogram[t];
  let below = 0, sumBelow = 0, best = -1, first = 0, last = 0;
  for (let t = 0; t < histogram.length; t++) {
    below += histogram[t];
    sumBelow += t * histogram[t];
    const above = total - below;
    if (!below) continue;
    if (!above) break;
    const gap = sumBelow / below - (sumAll - sumBelow) / above;
    const spread = below * above * gap * gap;
    if (spread > best * (1 + 1e-9)) { best = spread; first = t; last = t; }
    else if (spread >= best * (1 - 1e-9)) last = t;
  }
  return (first + last) / 2 + 0.5;
}

// 픽셀마다 바탕과의 색 거리를 재고, 문턱을 넘는 픽셀을 잉크로 표시한다.
function inkMask(data, width, height) {
  const [br, bg, bb] = background(data, width, height);
  const n = width * height;
  const dist = new Uint16Array(n);
  const histogram = new Uint32Array(MAX_RGB_DISTANCE + 1);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const dr = data[i] - br, dg = data[i + 1] - bg, db = data[i + 2] - bb;
    const d = Math.round(Math.sqrt(dr * dr + dg * dg + db * db));
    dist[p] = d;
    histogram[d]++;
  }
  const level = clamp(otsu(histogram, n), INK_DISTANCE_MIN, INK_DISTANCE);
  const mask = new Uint8Array(n);
  for (let p = 0; p < n; p++) if (dist[p] > level) mask[p] = 1;
  return { mask, dist };
}

// ───────────────────────── 2. 덩어리와 구멍 ─────────────────────────

// 잉크 덩어리(대각선까지 이어진 것)와 바탕 조각(상하좌우로 이어진 것)을 한 번에 센다.
// parent 는 그 조각을 둘러싼 조각이다. 테두리만 그린 의자는 "잉크 덩어리 + 그 안의 바탕 구멍"으로 잡힌다.
// 조각이 너무 많으면 null.
function labelRegions(mask, width, height) {
  const n = width * height;
  const label = new Int32Array(n);
  const stack = new Int32Array(n);
  const list = [null];
  for (let start = 0; start < n; start++) {
    if (label[start]) continue;
    if (list.length > MAX_REGIONS) return null;
    const id = list.length;
    const ink = mask[start];
    let top = 0;
    stack[top++] = start;
    label[start] = id;
    let area = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, edge = false;
    let minX = width, minY = height, maxX = 0, maxY = 0;
    const visit = q => {
      if (mask[q] === ink && !label[q]) { label[q] = id; stack[top++] = q; }
    };
    while (top) {
      const p = stack[--top];
      const x = p % width, y = (p - x) / width;
      area++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const left = x > 0, right = x < width - 1, up = y > 0, down = y < height - 1;
      if (!(left && right && up && down)) edge = true;
      if (left) visit(p - 1);
      if (right) visit(p + 1);
      if (up) visit(p - width);
      if (down) visit(p + width);
      if (!ink) continue;
      if (up && left) visit(p - width - 1);
      if (up && right) visit(p - width + 1);
      if (down && left) visit(p + width - 1);
      if (down && right) visit(p + width + 1);
    }
    // 훑는 순서로 처음 만난 픽셀의 바로 위 픽셀이 이 조각을 둘러싼 조각에 속한다.
    list.push({
      id, ink: !!ink, edge, parent: start >= width ? label[start - width] : 0,
      area, sx, sy, sxx, syy, sxy, minX, minY, maxX, maxY, bw: maxX - minX + 1, bh: maxY - minY + 1,
      holeArea: 0, maxHole: 0, cells: false, seat: false
    });
  }
  return list;
}

// 넓이 · 중심 · 긴 변 · 짧은 변 · 기울기를 픽셀 합에서 구한다.
function shapeOf(region) {
  const { area } = region;
  const x = region.sx / area, y = region.sy / area;
  const cxx = region.sxx / area - x * x + 1 / 12, cyy = region.syy / area - y * y + 1 / 12, cxy = region.sxy / area - x * y;
  const tr = (cxx + cyy) / 2, det = Math.sqrt(Math.max(0, ((cxx - cyy) / 2) ** 2 + cxy * cxy));
  const long = Math.sqrt(12 * (tr + det)), short = Math.sqrt(12 * Math.max(1e-6, tr - det));
  return { x, y, area, long, short, theta: 0.5 * Math.atan2(2 * cxy, cxx - cyy), region };
}

// 의자 후보 덩어리를 만든다. 구멍은 안쪽부터 바깥 덩어리에 채워 넣는다.
//   - 속이 찬 덩어리, 테두리 하나짜리 덩어리 → 구멍을 채운 덩어리 하나가 후보
//   - 표처럼 칸이 여럿 붙은 덩어리 → 칸(구멍) 하나하나가 후보
function candidates(list) {
  for (let id = list.length - 1; id >= 1; id--) {
    const region = list[id];
    const parent = list[region.parent];
    if (!parent) continue;
    if (region.ink ? parent.edge : region.edge) continue;
    if (!region.ink) {
      parent.holeArea += region.area;
      parent.maxHole = Math.max(parent.maxHole, region.area);
    }
    parent.area += region.area;
    parent.sx += region.sx; parent.sy += region.sy;
    parent.sxx += region.sxx; parent.syy += region.syy; parent.sxy += region.sxy;
  }
  const out = [];
  for (let id = 1; id < list.length; id++) {
    const region = list[id];
    if (region.ink) {
      region.cells = region.holeArea >= region.area * HOLLOW_SHARE && region.maxHole < region.holeArea * MAIN_HOLE_SHARE;
      if (region.cells) continue;
    } else if (region.edge || !list[region.parent] || !list[region.parent].cells) {
      continue;
    }
    if (region.area < MIN_BLOB_AREA) continue;
    const blob = shapeOf(region);
    const fill = blob.area / (blob.long * blob.short);
    if (fill >= FILL_MIN && fill <= FILL_MAX) out.push(blob);
  }
  return out;
}

// ───────────────────────── 이웃 찾기(격자 버킷) ─────────────────────────

// 점들을 칸에 나눠 담아, 어떤 자리 둘레의 점만 훑게 한다. 모든 쌍을 견주는 일을 피한다.
function spatialIndex(points, cell) {
  const size = Math.max(1, cell);
  const map = new Map();
  const key = (cx, cy) => (cx + 4096) * 16384 + (cy + 4096);
  points.forEach((p, i) => {
    const k = key(Math.floor(p.x / size), Math.floor(p.y / size));
    const bucket = map.get(k);
    if (bucket) bucket.push(i);
    else map.set(k, [i]);
  });
  return (x, y, radius, visit) => {
    const x0 = Math.floor((x - radius) / size), x1 = Math.floor((x + radius) / size);
    const y0 = Math.floor((y - radius) / size), y1 = Math.floor((y + radius) / size);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const bucket = map.get(key(cx, cy));
        if (bucket) for (const i of bucket) visit(i);
      }
    }
  };
}

// 점마다 가장 가까운 이웃 { j, d }. 이웃이 없으면 j = -1.
function nearestNeighbors(points) {
  if (points.length < 2) return points.map(() => ({ j: -1, d: Infinity }));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const far = Math.hypot(maxX - minX, maxY - minY) + 1;
  const cell = Math.max(2, Math.sqrt((maxX - minX + 1) * (maxY - minY + 1) / points.length));
  const around = spatialIndex(points, cell);
  return points.map((p, i) => {
    let j = -1, d = Infinity;
    for (let radius = cell; ; radius *= 2) {
      around(p.x, p.y, radius, other => {
        if (other === i) return;
        const dist = Math.hypot(points[other].x - p.x, points[other].y - p.y);
        if (dist < d) { d = dist; j = other; }
      });
      if (d <= radius || radius > far) break;
    }
    return { j, d };
  });
}

// ───────────────────────── 3. 의자 고르기 ─────────────────────────

// 이웃 거리가 고른 정도(0~1). 줄지어 놓인 의자는 1 에 가깝고 흩어진 글자 · 얼룩은 낮다.
function regularity(points) {
  const dists = nearestNeighbors(points).map(n => n.d).filter(Number.isFinite);
  if (!dists.length) return 0;
  const typical = median(dists);
  return dists.filter(d => Math.abs(d - typical) <= typical * CLASS_REGULAR_BAND).length / points.length;
}

const nearSize = (value, base) => value > base * SIZE_LOW && value < base * SIZE_HIGH;

// 의자 한 개의 넓이를 정한다. 넓이가 비슷한 덩어리끼리 무리 지어
// "의자 수 x 넓이^0.6 x 규칙성" 이 가장 큰 무리를 고른다.
// 의자 수에는 그 의자 두세 개가 붙은 덩어리도 넣는다(둘씩 붙은 의자가 낱개 의자를 밀어내지 않게).
// 넓이의 중앙값을 쓰면 좌석 번호 같은 작은 덩어리가 많을 때 그쪽으로 쏠린다.
function seatArea(blobs) {
  let rest = blobs.slice().sort((a, b) => a.area - b.area);
  let best = null;
  for (let round = 0; round < CLASS_TRIES && rest.length >= MIN_SEATS; round++) {
    let pick = null;
    for (let lo = 0, hi = 0; lo < rest.length; lo++) {
      while (hi < rest.length && rest[hi].area < rest[lo].area * CLASS_SPAN) hi++;
      const count = hi - lo;
      if (count < MIN_SEATS) continue;
      const area = rest[lo + (count >> 1)].area;
      const score = count * Math.pow(area, CLASS_AREA_POWER);
      if (!pick || score > pick.score) pick = { lo, hi, area, score };
    }
    if (!pick) break;
    const members = rest.slice(pick.lo, pick.hi);
    const long = median(members.map(c => c.long)), short = median(members.map(c => c.short));
    let units = 0;
    for (const c of blobs) {
      const parts = Math.round(c.long / long);
      if (parts >= 1 && parts <= CLASS_MERGED && nearSize(c.short, short) && nearSize(c.long / parts, long)) units += parts;
    }
    const score = units * Math.pow(pick.area, CLASS_AREA_POWER) * (CLASS_REGULAR_BASE + regularity(members));
    if (!best || score > best.score) best = { area: pick.area, score };
    rest = rest.slice(0, pick.lo).concat(rest.slice(pick.hi));
  }
  return best ? best.area : 0;
}

// 여러 의자가 붙은 띠에서 의자 사이 이음매(조금 옅은 금)를 찾아 의자 중심의 자리(긴 축 위 거리)를 돌려준다.
// 이음매가 없거나 조각 길이가 들쭉날쭉하면 null.
function seamOffsets(blob, ink) {
  const ux = Math.cos(blob.theta), uy = Math.sin(blob.theta);
  const half = blob.long / 2;
  const length = Math.max(1, Math.round(blob.long));
  const profile = [];
  for (let t = 0; t < length; t++) {
    const at = t + 0.5 - half;
    let sum = 0, count = 0;
    for (const across of SEAM_ACROSS) {
      const x = Math.round(blob.x + ux * at - uy * across * blob.short);
      const y = Math.round(blob.y + uy * at + ux * across * blob.short);
      if (x < 0 || y < 0 || x >= ink.width || y >= ink.height) continue;
      sum += ink.dist[y * ink.width + x];
      count++;
    }
    profile.push(count ? sum / count : 0);
  }
  const floor = median(profile) * SEAM_DIP;
  const cuts = [-half];
  for (let t = 0; t < length; t++) {
    if (profile[t] >= floor) continue;
    let end = t;
    while (end + 1 < length && profile[end + 1] < floor) end++;
    if (t > 0 && end < length - 1) cuts.push((t + end + 1) / 2 - half);
    t = end;
  }
  cuts.push(half);
  if (cuts.length < 3) return null;
  const sizes = cuts.slice(1).map((c, i) => c - cuts[i]);
  const typical = median(sizes);
  if (sizes.some(s => s < typical * SEAM_EVEN_LOW || s > typical * SEAM_EVEN_HIGH)) return null;
  return cuts.slice(1).map((c, i) => (c + cuts[i]) / 2);
}

// 덩어리에서 의자를 고른다. 의자 여럿이 붙은 띠는 이음매나 길이로 갈라 낱개로 만든다.
// approx 는 낱개 의자가 없어 의자 가로 길이를 어림했다는 뜻이다(띠 안의 의자 수가 틀릴 수 있다).
function findSeats(blobs, ink) {
  const near = nearSize;
  const compact = blobs.filter(c => c.long / c.short <= MAX_ELONGATION);
  const strips = blobs.filter(c => c.long / c.short > MAX_ELONGATION);
  const seams = new Map();
  const seamsOf = c => {
    if (!seams.has(c)) seams.set(c, seamOffsets(c, ink));
    return seams.get(c);
  };

  const collect = (long, short) => {
    const seats = [], used = [];
    for (const c of blobs) {
      if (!near(c.short, short)) continue;
      const parts = Math.round(c.long / long);
      if (parts < 1 || parts > MAX_MERGED) continue;
      let offsets = null;
      if (parts === 1) {
        if (!near(c.long, long)) continue;
        seats.push({ x: c.x, y: c.y, theta: c.theta, el: c.long / c.short });
        used.push(c);
        continue;
      }
      const cut = seamsOf(c);
      if (cut && cut.length <= MAX_MERGED && near(c.long / cut.length, long)) offsets = cut;
      else if (near(c.long / parts, long)) offsets = Array.from({ length: parts }, (_, i) => (i + 0.5 - parts / 2) * c.long / parts);
      if (!offsets) continue;
      const ux = Math.cos(c.theta), uy = Math.sin(c.theta);
      for (const at of offsets) seats.push({ x: c.x + ux * at, y: c.y + uy * at, theta: c.theta, el: 1 });
      used.push(c);
    }
    return { seats, used };
  };

  let found = { seats: [], used: [] };
  let approx = false;
  const typical = seatArea(compact) || median(compact.map(c => c.area));
  if (typical > 0) {
    const single = compact.filter(c => c.area > typical * CLASS_LOW && c.area < typical * CLASS_HIGH);
    found = collect(median(single.map(c => c.long)), median(single.map(c => c.short)));
  }
  // 낱개 의자가 없고 긴 띠만 있을 때: 이음매가 보이면 그 간격을, 아니면 흔한 의자 비율을 가로 길이로 삼는다.
  if (found.seats.length < MIN_SEATS && strips.length >= 2) {
    const short = median(strips.map(c => c.short));
    const cut = strips.map(c => (seamsOf(c) ? c.long / seamsOf(c).length : 0)).filter(v => v > 0);
    const guessed = cut.length * 2 < strips.length;
    const byStrips = collect(guessed ? short * DEFAULT_SEAT_ASPECT : median(cut), short);
    if (byStrips.seats.length > found.seats.length) { found = byStrips; approx = guessed; }
  }
  for (const c of found.used) c.region.seat = true;
  return { seats: found.seats, approx };
}

// ───────────────────────── 4. 무리 짓기 ─────────────────────────

function unionFind(n) {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = i => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  return { find, join: (a, b) => { parent[find(a)] = find(b); } };
}

function groupsOf(n, find) {
  const map = new Map();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (!map.has(root)) map.set(root, []);
    map.get(root).push(i);
  }
  return [...map.values()];
}

// 의자마다 가장 가까운 이웃까지의 거리(near)와 방향(nx, ny)을 적어 두고, 의자 간격(중앙값)을 돌려준다.
function linkNeighbors(seats) {
  const nearest = nearestNeighbors(seats);
  seats.forEach((seat, i) => {
    const { j, d } = nearest[i];
    seat.near = d;
    seat.nx = j >= 0 && d > 0 ? (seats[j].x - seat.x) / d : 0;
    seat.ny = j >= 0 && d > 0 ? (seats[j].y - seat.y) / d : 0;
  });
  return median(nearest.map(n => n.d));
}

// 앞뒤 줄 사이 거리. 옆 의자(가장 가까운 이웃) 방향과 직각에 가까운 쪽에서 가장 가까운 의자까지의 거리의 중앙값.
// 앞뒤 이웃이 있는 의자가 적으면 0.
function rowGap(seats, pitch, around) {
  const gaps = [];
  for (const seat of seats) {
    if (!(seat.near <= pitch * TANGENT_REACH)) continue;
    let best = Infinity;
    around(seat.x, seat.y, pitch * ROW_SEARCH, j => {
      const dx = seats[j].x - seat.x, dy = seats[j].y - seat.y;
      const d = Math.hypot(dx, dy);
      if (d > 0 && d < best && d <= pitch * ROW_SEARCH && Math.abs(dx * seat.nx + dy * seat.ny) < d * ROW_PERP_COS) best = d;
    });
    if (best < Infinity) gaps.push(best);
  }
  return gaps.length >= seats.length * ROW_MIN_SHARE ? median(gaps) : 0;
}

// 가까운 의자끼리 무리로 묶는다.
// 줄 간격이 의자 간격보다 훨씬 넓은 도면(줄마다 따로 떨어져 보이는 도면)은 앞뒤 방향으로만 더 멀리까지 잇는다.
function clusters(seats, pitch) {
  const around = spatialIndex(seats, pitch * ROW_SEARCH);
  const reach = pitch * LINK_REACH;
  const gap = rowGap(seats, pitch, around);
  const rowReach = gap > reach ? gap * ROW_REACH : 0;
  const sets = unionFind(seats.length);
  seats.forEach((seat, i) => {
    const hasRow = rowReach > 0 && seat.near <= pitch * TANGENT_REACH;
    around(seat.x, seat.y, Math.max(reach, rowReach), j => {
      if (j === i) return;
      const dx = seats[j].x - seat.x, dy = seats[j].y - seat.y;
      const d = Math.hypot(dx, dy);
      if (d < reach || (hasRow && d < rowReach && Math.abs(dx * seat.nx + dy * seat.ny) < d * ROW_PERP_COS)) sets.join(i, j);
    });
  });
  return groupsOf(seats.length, sets.find).filter(ids => ids.length >= MIN_SEATS).map(ids => ids.map(i => seats[i]));
}

// ───────────────────────── 5. 격자 · 부채꼴 판단 ─────────────────────────

const usesShape = group => group.filter(s => s.el > LONG_SEAT).length >= group.length * LONG_SEAT_SHARE;

// 의자마다 줄이 뻗는 방향. 가로로 긴 의자는 의자의 긴 축, 아니면 가장 가까운 이웃 쪽.
function tangents(group, pitch) {
  const byShape = usesShape(group);
  return group.map(seat => {
    if (byShape) return { x: Math.cos(seat.theta), y: Math.sin(seat.theta) };
    if (!(seat.near <= pitch * TANGENT_REACH) || (!seat.nx && !seat.ny)) return null;
    return { x: seat.nx, y: seat.ny };
  });
}

// 방향들의 평균 각도. fold = 2 면 180도, fold = 4 면 90도 돌려도 같은 방향으로 친다.
function mainDirection(dirs, fold = 2) {
  let c = 0, s = 0;
  for (const d of dirs) {
    if (!d) continue;
    const a = fold * Math.atan2(d.y, d.x);
    c += Math.cos(a); s += Math.sin(a);
  }
  let angle = Math.atan2(s, c) / fold;
  if (angle > Math.PI / 2) angle -= Math.PI;
  if (angle <= -Math.PI / 2) angle += Math.PI;
  return angle;
}

// 줄 방향에 직각으로 그은 선들이 만나는 점(부채꼴의 중심). 줄이 평행하면 null.
function centerOf(group, dirs) {
  let a = 0, b = 0, d = 0, ex = 0, ey = 0, used = 0;
  group.forEach((seat, i) => {
    const t = dirs[i];
    if (!t) return;
    const nx = -t.y, ny = t.x;
    const m11 = 1 - nx * nx, m12 = -nx * ny, m22 = 1 - ny * ny;
    a += m11; b += m12; d += m22;
    ex += m11 * seat.x + m12 * seat.y;
    ey += m12 * seat.x + m22 * seat.y;
    used++;
  });
  if (used < 3) return null;
  const det = a * d - b * b;
  const tr = a + d;
  const small = tr / 2 - Math.sqrt(Math.max(0, (tr / 2) ** 2 - det));
  if (small < used * CENTER_MIN_SPREAD) return null;
  return { x: (d * ex - b * ey) / det, y: (a * ey - b * ex) / det };
}

// 가까운 의자 쌍이 중심에서 같은 거리에 놓이도록 중심을 조금씩 옮겨 다듬는다.
function refineCenter(group, pitch, start) {
  let pairs = [];
  const reach = pitch * REFINE_REACH;
  const around = spatialIndex(group, reach);
  group.forEach((a, i) => around(a.x, a.y, reach, j => {
    if (j > i && Math.hypot(a.x - group[j].x, a.y - group[j].y) < reach) pairs.push([a, group[j]]);
  }));
  if (pairs.length > REFINE_MAX_PAIRS) {
    const skip = Math.ceil(pairs.length / REFINE_MAX_PAIRS);
    pairs = pairs.filter((_, i) => i % skip === 0);
  }
  const sigma2 = 2 * (pitch * REFINE_SIGMA) ** 2;
  const score = c => {
    let total = 0;
    for (const [a, b] of pairs) {
      const d = Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y);
      total += Math.exp(-d * d / sigma2);
    }
    return total;
  };
  let best = { ...start };
  let value = score(best);
  for (let step = pitch * 2; step > REFINE_MIN_STEP; step /= 2) {
    let moved = true;
    for (let guard = 0; moved && guard < REFINE_GUARD; guard++) {
      moved = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const next = { x: best.x + dx * step, y: best.y + dy * step };
        const v = score(next);
        if (v > value) { value = v; best = next; moved = true; }
      }
    }
  }
  return best;
}

// 값이 gap 넘게 벌어지는 곳에서 끊어 줄로 나눈다(번호 목록의 목록).
function splitRows(values, gap) {
  const order = values.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]);
  const rows = [];
  let current = [];
  let last = -Infinity;
  for (const [v, i] of order) {
    if (current.length && v - last > gap) { rows.push(current); current = []; }
    current.push(i);
    last = v;
  }
  if (current.length) rows.push(current);
  return rows;
}

// 줄 안에서 값이 흩어진 정도. 작을수록 줄이 반듯하다.
function rowSpread(rows, values) {
  let sum = 0, n = 0;
  for (const row of rows) {
    const center = mean(row, values);
    for (const i of row) { sum += (values[i] - center) ** 2; n++; }
  }
  return Math.sqrt(sum / Math.max(1, n));
}

// angle 방향을 줄로 보았을 때의 줄 나눔과 칸 간격. 통로처럼 넓은 틈은 칸 간격에서 뺀다.
function lattice(group, angle, pitch) {
  const u = { x: Math.cos(angle), y: Math.sin(angle) };
  const v = { x: -u.y, y: u.x };
  const us = group.map(s => s.x * u.x + s.y * u.y);
  const vs = group.map(s => s.x * v.x + s.y * v.y);
  const rows = splitRows(vs, pitch * ROW_SPLIT);
  const gaps = [];
  for (const row of rows) {
    const line = row.map(i => us[i]).sort((a, b) => a - b);
    for (let k = 1; k < line.length; k++) gaps.push(line[k] - line[k - 1]);
  }
  const rough = median(gaps);
  const step = median(gaps.filter(g => g <= rough * STEP_CAP));
  return { angle, u, v, us, vs, rows, step };
}

// 격자로 읽는다. 줄 방향은
//   1) 가로로 긴 의자면 의자의 긴 축
//   2) 아니면 두 축 가운데 간격이 뚜렷이 촘촘한 쪽
//   3) 간격이 비슷하면(정사각 배열 등) 그림의 가로에 가까운 쪽
function asGrid(group, dirs, pitch) {
  let fit;
  if (usesShape(group)) {
    fit = lattice(group, mainDirection(dirs), pitch);
  } else {
    const flat = mainDirection(dirs, 4);
    const axis = Math.abs(flat) <= Math.PI / 4 ? flat : flat - Math.sign(flat) * Math.PI / 2;
    const across = lattice(group, axis, pitch);
    const along = lattice(group, axis > 0 ? axis - Math.PI / 2 : axis + Math.PI / 2, pitch);
    const a = across.step || Infinity, b = along.step || Infinity;
    fit = b < a * AXIS_CLEAR ? along : across;
  }
  return { kind: 'grid', group, ...fit, step: fit.step || pitch, spread: rowSpread(fit.rows, fit.vs) };
}

// 부채꼴(또는 원형)로 읽는다. start 는 중심의 첫 어림. 부채꼴로 볼 수 없으면 null.
function asArc(group, pitch, start) {
  if (!start) return null;
  const center = refineCenter(group, pitch, start);
  const rs = group.map(s => Math.hypot(s.x - center.x, s.y - center.y));
  const radius = rs.reduce((a, b) => a + b, 0) / rs.length;
  let mx = 0, my = 0;
  group.forEach((s, i) => { mx += (s.x - center.x) / rs[i]; my += (s.y - center.y) / rs[i]; });
  const full = Math.hypot(mx, my) < group.length * FULL_RING_BALANCE;
  if (full) { mx = 0; my = 1; }
  const ml = Math.hypot(mx, my);
  const m = { x: mx / ml, y: my / ml };
  const side = { x: m.y, y: -m.x };
  const phis = group.map(s => Math.atan2((s.x - center.x) * side.x + (s.y - center.y) * side.y, (s.x - center.x) * m.x + (s.y - center.y) * m.y));
  let lo = Infinity, hi = -Infinity;
  for (const phi of phis) { lo = Math.min(lo, phi); hi = Math.max(hi, phi); }
  if (!full && (hi - lo < ARC_MIN_SPAN || radius > pitch * ARC_MAX_RADIUS)) return null;
  const rows = splitRows(rs, pitch * ROW_SPLIT);
  return { kind: 'arc', group, center, m, side, rs, phis, rows, full, spread: rowSpread(rows, rs) };
}

function analyze(group, pitch) {
  const dirs = tangents(group, pitch);
  const grid = asGrid(group, dirs, pitch);
  const arc = asArc(group, pitch, centerOf(group, dirs));
  if (arc && arc.spread < grid.spread * ARC_WINS) return arc;
  return grid;
}

// 중심이 거의 같은 부채꼴 무리(통로로 갈라진 한 부채꼴)를 하나로 합친다.
function mergeArcs(found, pitch) {
  const inner = item => item.rs.reduce((a, b) => Math.min(a, b), Infinity);
  const out = [];
  for (const item of found) {
    if (item.kind !== 'arc') { out.push(item); continue; }
    const mate = out.find(other => other.kind === 'arc' &&
      Math.hypot(other.center.x - item.center.x, other.center.y - item.center.y) < Math.min(inner(other), inner(item)) * ARC_MERGE);
    if (!mate) { out.push(item); continue; }
    const group = mate.group.concat(item.group);
    const merged = asArc(group, pitch, centerOf(group, tangents(group, pitch)) || mate.center);
    if (merged) out[out.indexOf(mate)] = merged;
    else out.push(item);
  }
  return out;
}

// ───────────────────────── 6. 구역 규격에 맞추기 ─────────────────────────

// 격자 끝에 붙은, 줄이라고 보기 어려운 짧은 줄을 잘라 낸다.
function trimRows(item) {
  const mid = row => mean(row, item.vs);
  const size = median(item.rows.map(row => row.length));
  const gap = median(item.rows.slice(1).map((row, i) => mid(row) - mid(item.rows[i])));
  const odd = (row, next) => row.length <= size * TRIM_SIZE && Math.abs(Math.abs(mid(row) - mid(next)) - gap) > gap * TRIM_GAP;
  while (item.rows.length > 2 && odd(item.rows[0], item.rows[1])) item.rows.shift();
  while (item.rows.length > 2 && odd(item.rows[item.rows.length - 1], item.rows[item.rows.length - 2])) item.rows.pop();
}

// 격자 무리 → 구역 규격. k 는 그림 픽셀을 편집기 좌표로 바꾸는 배율.
// exact 면 줄 높이를 그림의 줄 간격에 맞추고, 아니면 빈 줄을 끼워 비슷하게 맞춘다.
function gridSpec(item, k, exact) {
  trimRows(item);
  let minU = Infinity;
  for (const row of item.rows) for (const i of row) minU = Math.min(minU, item.us[i]);
  const count = Math.min(item.rows.length, MAX_ROWS);
  const centers = item.rows.map(row => mean(row, item.vs));
  const gap = count > 1 ? (centers[count - 1] - centers[0]) / (count - 1) : 0;
  const rh = exact && count > 1 ? clamp(Math.round(gap * k), ROW_H_MIN, ROW_H_MAX) : CELL_H;
  let every = exact ? 1 : Math.max(1, Math.round(gap * k / CELL_H));
  while (every > 1 && (count - 1) * every + 1 > MAX_ROWS) every--;
  const cells = [];
  let cols = 1;
  item.rows.slice(0, MAX_ROWS).forEach((row, r) => {
    const taken = new Set();
    for (const i of row.slice().sort((a, b) => item.us[a] - item.us[b])) {
      let c = Math.round((item.us[i] - minU) / item.step);
      while (taken.has(c)) c++;
      if (c >= MAX_COLS) continue;
      taken.add(c);
      cols = Math.max(cols, c + 1);
      cells.push([r * every, c]);
    }
  });
  const rows = (count - 1) * every + 1;
  const uc = minU + (cols - 1) * item.step / 2;
  const vc = (centers[0] + centers[count - 1]) / 2;
  return {
    shape: 'grid', angle: 0, rows, cols, aisles: [], cells, rh,
    rot: item.angle / RAD,
    anchor: { x: item.u.x * uc + item.v.x * vc, y: item.u.y * uc + item.v.y * vc },
    local: { x: cols * CELL_W / 2, y: rows * rh / 2 },
    rowPitch: gap
  };
}

// 한 줄의 의자 각도(phis)를 구역의 자리 각도(slots, 오름차순)에 가까운 것부터 짝짓는다.
// 각도가 모두 ±90도 안이면 한 바퀴 넘어가는 일이 없으므로, 전부 훑지 않고 제자리 둘레의 빈 자리만 본다.
function matchRow(slots, phis) {
  const sorted = phis.slice().sort((a, b) => a - b);
  const used = new Uint8Array(slots.length);
  const narrow = slots.length > 0 && sorted.length > 0 &&
    Math.max(-slots[0], slots[slots.length - 1], -sorted[0], sorted[sorted.length - 1]) < Math.PI / 2;
  const pairs = [];
  let error = 0, shift = 0, at = 0;
  const residuals = [];
  for (const phi of sorted) {
    let best = -1, gap = Infinity;
    if (narrow) {
      while (at < slots.length && slots[at] < phi) at++;
      let left = at - 1, right = at;
      while (left >= 0 && used[left]) left--;
      while (right < slots.length && used[right]) right++;
      if (left >= 0) { best = left; gap = phi - slots[left]; }
      if (right < slots.length && slots[right] - phi < gap) { best = right; gap = slots[right] - phi; }
    } else {
      for (let c = 0; c < slots.length; c++) {
        if (used[c]) continue;
        const d = Math.abs(wrap(slots[c] - phi));
        if (d < gap) { gap = d; best = c; }
      }
    }
    if (best < 0) continue;
    used[best] = 1;
    pairs.push(best);
    error += gap;
    const res = wrap(phi - slots[best]);
    shift += res;
    residuals.push(res);
  }
  const center = pairs.length ? shift / pairs.length : 0;
  return { pairs, error, shift: center, turned: residuals.reduce((t, r) => t + Math.abs(r - center), 0) };
}

// 한 줄에서 이웃한 의자 사이의 각도(통로처럼 넓은 틈은 뺀다).
function rowPitch(phis, fallback) {
  const sorted = phis.slice().sort((a, b) => a - b);
  const gaps = sorted.slice(1).map((p, k) => p - sorted[k]);
  const normal = median(gaps);
  return median(gaps.filter(g => g < normal * PITCH_OUTLIER)) || fallback;
}

// 부채꼴 무리를 통로로 갈린 구획으로 나눈다. 구획 하나는 안쪽 줄부터 차례로 놓인 줄(번호 목록)의 목록이다.
function arcSections(item, pitch) {
  const n = item.group.length;
  if (item.full) return [item.rows];
  const seats = item.group;
  // 같은 줄에서 끊기지 않고 이어진 의자들을 사슬로 묶는다.
  const chainSets = unionFind(n);
  const reach = pitch * CHAIN_REACH;
  const around = spatialIndex(seats, reach);
  seats.forEach((seat, i) => around(seat.x, seat.y, reach, j => {
    if (j > i && Math.abs(item.rs[i] - item.rs[j]) < pitch * CHAIN_RADIAL &&
      Math.hypot(seat.x - seats[j].x, seat.y - seats[j].y) < reach) chainSets.join(i, j);
  }));
  const chains = groupsOf(n, chainSets.find).map(list => {
    let lo = Infinity, hi = -Infinity;
    for (const i of list) { lo = Math.min(lo, item.phis[i]); hi = Math.max(hi, item.phis[i]); }
    return { list, r: mean(list, item.rs), lo, hi };
  });
  // 각도가 겹치는 앞뒤 사슬끼리 같은 구획으로 묶는다.
  const radial = median(chains.map(a => {
    let best = Infinity;
    for (const b of chains) {
      const d = b.r - a.r;
      if (d > pitch * CHAIN_RADIAL && Math.min(a.hi, b.hi) > Math.max(a.lo, b.lo)) best = Math.min(best, d);
    }
    return best;
  }).filter(Number.isFinite)) || pitch;
  const sectionSets = unionFind(chains.length);
  chains.forEach((a, i) => chains.forEach((b, j) => {
    if (j <= i || Math.abs(a.r - b.r) > radial * SECTION_RADIAL) return;
    const overlap = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
    const width = Math.min(a.hi - a.lo, b.hi - b.lo);
    if (overlap > Math.max(width * SECTION_OVERLAP, 0)) sectionSets.join(i, j);
  }));
  const sections = groupsOf(chains.length, sectionSets.find).map(ids => {
    const sorted = ids.map(i => chains[i]).sort((a, b) => a.r - b.r);
    const rows = [];
    for (const chain of sorted) {
      const last = rows[rows.length - 1];
      if (last && chain.r - last.r < pitch * CHAIN_RADIAL) last.list = last.list.concat(chain.list);
      else rows.push({ r: chain.r, list: chain.list.slice() });
    }
    return rows.map(row => row.list);
  });
  // 너무 작은 구획의 의자는 가장 가까운 큰 구획의 줄에 붙인다.
  const sizeOf = section => section.reduce((t, row) => t + row.length, 0);
  const total = sections.reduce((t, s) => t + sizeOf(s), 0);
  const big = sections.filter(s => sizeOf(s) >= Math.max(MIN_SEATS, total * SECTION_MIN_SHARE));
  if (big.length === 0) return [item.rows];
  for (const small of sections.filter(s => !big.includes(s))) {
    for (const list of small) {
      for (const i of list) {
        let target = big[0], targetRow = 0, best = Infinity;
        big.forEach(sec => sec.forEach((row, r) => {
          let aside = Infinity;
          for (const j of row) aside = Math.min(aside, Math.abs(item.phis[j] - item.phis[i]));
          const d = Math.abs(mean(row, item.rs) - item.rs[i]) + aside * item.rs[i];
          if (d < best) { best = d; target = sec; targetRow = r; }
        }));
        if (Math.abs(mean(target[targetRow], item.rs) - item.rs[i]) < pitch * CHAIN_RADIAL) target[targetRow].push(i);
      }
    }
  }
  return big;
}

// 구획의 줄들이 펼쳐진 한가운데 방향(center: 각도, m: 단위 벡터).
function arcFrame(item, rows) {
  let center = 0;
  if (!item.full) {
    let lo = Infinity, hi = -Infinity;
    for (const row of rows) for (const i of row) { lo = Math.min(lo, item.phis[i]); hi = Math.max(hi, item.phis[i]); }
    center = (hi + lo) / 2;
  }
  const cos = Math.cos(center), sin = Math.sin(center);
  return { center, m: { x: item.m.x * cos + item.side.x * sin, y: item.m.y * cos + item.side.y * sin } };
}

// 편집기의 부채꼴 규격(펼침각 · 첫 줄 번호 · 칸 수)을 훑어 가장 잘 맞는 것을 찾는다.
//   low     찾기 시작할 펼침각(도). full 이면 360도만 본다
//   target  첫 줄이 놓여야 할 반지름(편집기 좌표)
//   span    첫 줄부터 마지막 줄까지의 줄 수 - 1
//   tryFit  (angle, start, cols) → { geo, gain, ... }  gain 이 클수록 잘 맞는 것
function searchArc(low, full, target, span, tryFit) {
  const high = full ? MAX_ANGLE : Math.min(MAX_ANGLE, low + ARC_ANGLE_SEARCH);
  const lastStart = Math.max(0, MAX_ROWS - 1 - span);
  let best = null;
  for (let angle = low; angle <= high; angle++) {
    const sweep = angle * RAD;
    const first = clamp(Math.ceil((target - MAX_COLS * CELL_W / sweep) / CELL_H - 0.5), 0, lastStart);
    for (let start = first; start <= Math.min(lastStart, first + 1); start++) {
      const guess = clamp(Math.round((target - (start + 0.5) * CELL_H) * sweep / CELL_W), 1, MAX_COLS);
      for (let cols = Math.max(1, guess - ARC_COLS_SEARCH); cols <= Math.min(MAX_COLS, guess + ARC_COLS_SEARCH); cols++) {
        const fit = tryFit(angle, start, cols);
        if (!fit) continue;
        const score = fit.gain - Math.abs(fit.geo.rowRadius(start) - target) / CELL_W - (angle - low) * 0.01 - start;
        if (!best || score > best.score) best = { ...fit, score, angle, cols, start };
      }
    }
  }
  return best;
}

const slotsOf = (geo, row) => {
  const slots = [];
  for (let c = 0; c < geo.capacity(row); c++) slots.push(geo.angleOf(row, c));
  return slots;
};

// 구획 전체를 여러 줄짜리 부채꼴 구역 하나로. 맞는 규격이 없으면 null.
function arcSpec(item, rows, k) {
  rows = rows.slice(0, MAX_ROWS);
  const { center, m } = arcFrame(item, rows);
  const phis = rows.map(row => row.map(i => wrap(item.phis[i] - center)));
  const radii = rows.map(row => mean(row, item.rs));
  const pitch = rowPitch(phis[0], 0.1);

  // 그림의 줄 간격을 편집기의 줄 번호로 옮긴다(줄 사이가 넓으면 빈 줄을 끼운다).
  const steps = [0];
  for (let i = 1; i < rows.length; i++) steps.push(Math.max(steps[i - 1] + 1, Math.round(k * (radii[i] - radii[0]) / CELL_H)));
  if (steps[steps.length - 1] >= MAX_ROWS) {
    const squeeze = (MAX_ROWS - 1) / steps[steps.length - 1];
    for (let i = 1; i < steps.length; i++) steps[i] = Math.max(steps[i - 1] + 1, Math.round(steps[i] * squeeze));
  }
  const span = steps[steps.length - 1];
  let width = 0;
  phis.forEach(list => {
    let reach = 0;
    for (const phi of list) reach = Math.max(reach, Math.abs(phi));
    width = Math.max(width, 2 * reach + rowPitch(list, pitch));
  });
  const full = item.full || width > TWO_PI * FULL_SWEEP;
  const low = full ? MAX_ANGLE : clamp(Math.ceil(width * ARC_FIT_SLACK / RAD), MIN_ANGLE, MAX_ANGLE);

  const aisles = full ? [] : sharedAisles(phis, pitch);
  const best = searchArc(low, full, k * radii[0], span, (angle, start, cols) => {
    let pick = null;
    for (const list of aisles.length ? [aisles, []] : [[]]) {
      const geo = new SeatGeometry('arc', angle, start + span + 1, cols, 'fill', list);
      let matched = 0, error = 0;
      const cells = [];
      rows.forEach((_, i) => {
        const r = start + steps[i];
        const got = matchRow(slotsOf(geo, r), phis[i]);
        matched += got.pairs.length;
        error += got.error / (CELL_W / geo.rowRadius(r));
        for (const c of got.pairs) cells.push([r, c]);
      });
      const gain = matched * 100 - error * 10;
      if (!pick || gain > pick.gain) pick = { geo, gain, cells };
    }
    return pick;
  });
  if (!best) return null;
  return {
    shape: 'arc', angle: best.angle, rows: best.start + span + 1, cols: best.cols, aisles: best.geo.aisles.slice(), cells: best.cells,
    rot: Math.atan2(-m.x, m.y) / RAD,
    ring: { x: item.center.x, y: item.center.y, r: radii[0] },
    local: { x: 0, y: best.geo.rowRadius(best.start) },
    rowPitch: rows.length > 1 ? (radii[rows.length - 1] - radii[0]) / (rows.length - 1) : 0
  };
}

// 한 줄 안의 통로 자리(도, 0.5도 단위).
function rowAisles(phis, pitch) {
  const sorted = phis.slice().sort((a, b) => a - b);
  const out = [];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] > pitch * AISLE_GAP) out.push(Math.round((sorted[i] + sorted[i - 1]) / 2 / RAD * 2) / 2);
  }
  return out;
}

// 줄의 절반 이상에 같은 각도(1.5도 안)로 난 틈만 구역 전체의 통로로 본다.
function sharedAisles(phis, pitch) {
  const lists = phis.map(list => rowAisles(list, rowPitch(list, pitch)));
  const out = [];
  for (const deg of lists.flat()) {
    if (out.some(other => Math.abs(other - deg) < 1.5)) continue;
    const hits = lists.filter(list => list.some(other => Math.abs(other - deg) < 1.5)).length;
    if (hits * 2 >= lists.length) out.push(deg);
  }
  return out.slice(0, 12).sort((a, b) => a - b);
}

// 부채꼴의 한 줄을 한 줄짜리 구역으로. 맞는 규격이 없으면 null.
function rowBlock(phis, pitch) {
  let spread = 0;
  for (const phi of phis) spread = Math.max(spread, Math.abs(phi));
  const full = 2 * spread + pitch > TWO_PI * FULL_SWEEP;
  const aisles = full ? [] : rowAisles(phis, pitch);
  const low = full ? MAX_ANGLE : clamp(Math.ceil((2 * spread + pitch * ARC_ROW_SLACK) / RAD), MIN_ANGLE, MAX_ANGLE);
  return searchArc(low, full, CELL_W / pitch, 0, (angle, row, cols) => {
    let pick = null;
    // 통로를 넣은 규격과 뺀 규격을 둘 다 대어 본다.
    for (const list of aisles.length ? [aisles, []] : [[]]) {
      const geo = new SeatGeometry('arc', angle, row + 1, cols, 'fill', list);
      const got = matchRow(slotsOf(geo, row), phis);
      const gain = got.pairs.length * 100 - got.turned / (CELL_W / geo.rowRadius(row)) * 10;
      if (!pick || gain > pick.gain) pick = { geo, gain, pairs: got.pairs, shift: got.shift };
    }
    return pick;
  });
}

// 구획을 줄마다 한 줄짜리 부채꼴 구역으로(줄마다 반지름과 칸 수를 그림 그대로 살린다).
// 규격을 못 찾은 줄은 뺀다.
function arcRowSpecs(item, rows) {
  rows = rows.slice(0, MAX_ROWS);
  const { center, m } = arcFrame(item, rows);
  const first = rowPitch(rows[0].map(i => item.phis[i]), 0.1);
  let lastRadius = 0;
  const specs = [];
  rows.forEach((row, r) => {
    const phis = row.map(i => wrap(item.phis[i] - center));
    const radius = mean(row, item.rs);
    const best = rowBlock(phis, rowPitch(phis, first));
    if (best) {
      const c2 = Math.cos(best.shift), s2 = Math.sin(best.shift);
      const turned = { x: m.x * c2 + m.y * s2, y: m.y * c2 - m.x * s2 };
      specs.push({
        shape: 'arc', angle: best.angle, rows: best.start + 1, cols: best.cols, aisles: best.geo.aisles,
        cells: best.pairs.map(c => [best.start, c]),
        rot: Math.atan2(-turned.x, turned.y) / RAD,
        ring: { x: item.center.x, y: item.center.y, r: radius },
        local: { x: 0, y: best.geo.rowRadius(best.start) },
        rowPitch: r > 0 ? radius - lastRadius : 0
      });
    }
    lastRadius = radius;
  });
  return specs;
}

// 구획 첫 줄의 의자 간격(픽셀).
function arcStep(item, rows) {
  return rowPitch(rows[0].map(i => item.phis[i]), 0) * mean(rows[0], item.rs);
}

// ───────────────────────── 7. 배치 ─────────────────────────

// 기준 구역 위쪽에 놓인, 의자가 아닌 넓은 덩어리를 무대로 본다.
function findStage(regions, base, O, k, width, spread) {
  const depth = base.rows * (base.rh || CELL_H);
  let best = null;
  for (const c of regions) {
    if (!c || !c.ink || c.seat) continue;
    const left = (c.minX - O.x) * k, right = (c.maxX + 1 - O.x) * k;
    const top = (c.minY - O.y) * k, bottom = (c.maxY + 1 - O.y) * k;
    if (right - left < CELL_W * 2 || bottom - top < STAGE_MIN_HEIGHT || c.bw > width * STAGE_MAX_WIDTH) continue;
    if (bottom > CELL_H * 0.2 || bottom < -Math.max(depth, CELL_H * 8)) continue;
    const middle = (left + right) / 2;
    if (middle < spread.left || middle > spread.right) continue;
    if (!best || bottom > best.bottom) best = { left, right, top, bottom };
  }
  if (!best) return null;
  return { left: Math.round(best.left), right: Math.round(best.right), top: Math.round(best.top), bottom: Math.round(Math.min(best.bottom, -2)) };
}

// 구역 묶음을 왼쪽에서 오른쪽으로, 가로 자리가 같으면(의자 한 칸 안) 위에서 아래로 늘어놓는다.
function sortGroups(groups, tolerance) {
  const place = group => group[0].ring || group[0].anchor;
  const sorted = groups.slice().sort((a, b) => place(a).x - place(b).x);
  const out = [];
  for (let i = 0; i < sorted.length;) {
    let end = i + 1;
    while (end < sorted.length && place(sorted[end]).x - place(sorted[i]).x < tolerance) end++;
    out.push(...sorted.slice(i, end).sort((a, b) => place(a).y - place(b).y));
    i = end;
  }
  return out;
}

// 그림(RGBA 배열)에서 좌석 배치를 읽는다.
//   성공: { blocks, stage, underlay, seats, found, placed, dropped, tilt, approx, k }
//         found   그림에서 찾은 의자 수        placed  구역에 놓은 의자 수
//         dropped 찾았지만 놓지 못한 의자 수(= found - placed)
//         tilt    기준 구역이 그림에서 기울어 있던 각도(도). 구역은 이만큼 되돌려 바로 세운다
//         approx  붙은 의자 띠를 어림으로 갈랐으면 true
//   실패: { error, seats }
//         'none' 의자를 6개 이상 찾지 못함     'many' 덩어리 · 의자 후보가 너무 많음(사진 · 잡음)
//         'fit'  의자는 찾았지만 구역 규격에 맞추지 못함
function recognize(data, width, height, opts = {}) {
  const exact = opts.rowH !== false;
  if (!(width > 0 && height > 0)) return { error: 'none', seats: 0 };
  const ink = { ...inkMask(data, width, height), width, height };
  const regions = labelRegions(ink.mask, width, height);
  if (!regions) return { error: 'many', seats: 0 };
  const { seats, approx } = findSeats(candidates(regions), ink);
  if (seats.length < MIN_SEATS) return { error: 'none', seats: seats.length };
  if (seats.length > MAX_CANDIDATES) return { error: 'many', seats: seats.length };
  const pitch = linkNeighbors(seats);
  if (!(pitch > 2)) return { error: 'none', seats: seats.length };

  const found = mergeArcs(clusters(seats, pitch).map(group => analyze(group, pitch)), pitch);
  const parts = [];
  for (const item of found) {
    if (item.kind === 'grid') parts.push({ item, size: item.group.length, step: item.step });
    else for (const rows of arcSections(item, pitch)) parts.push({ item, rows, size: rows.reduce((t, row) => t + row.length, 0), step: arcStep(item, rows) });
  }
  const counted = parts.reduce((t, p) => t + p.size, 0);
  for (let i = parts.length - 1; i >= 0; i--) if (parts[i].size < Math.max(MIN_SEATS, counted * PART_MIN_SHARE)) parts.splice(i, 1);
  if (!parts.length) return { error: 'none', seats: seats.length };
  parts.sort((a, b) => b.size - a.size);
  parts.splice(MAX_BLOCKS + 1);
  const k = CELL_W / (median(parts.map(p => p.step).filter(s => s > 0)) || pitch);

  // 무리마다 구역 규격으로. 부채꼴은 한 구역으로 맞추고, 못 맞추면(구역 수에 여유가 있을 때) 줄마다 따로 구역을 만든다.
  let room = MAX_BLOCKS + 1 - parts.length;
  const groups = [];
  for (const part of parts) {
    if (part.item.kind === 'grid') { groups.push([gridSpec(part.item, k, exact)]); continue; }
    const whole = arcSpec(part.item, part.rows, k);
    let specs = whole ? [whole] : [];
    const extra = Math.min(part.rows.length, MAX_ROWS) - 1;
    if (!specs.length && extra > 0 && extra <= room) {
      specs = arcRowSpecs(part.item, part.rows);
      if (specs.length) room -= specs.length - 1;
    }
    if (specs.length) groups.push(specs);
  }
  if (!groups.length) return { error: 'fit', seats: seats.length };

  // 기준 구역: 거의 반듯한 구역 가운데 가장 큰 것(없으면 가장 큰 것).
  // 편집기에서 기준 구역은 돌릴 수 없으므로, 기준 구역이 기운 만큼(tilt) 모든 구역의 각도와 자리를 되돌린다.
  let baseIndex = groups.findIndex(group => Math.abs(group[0].rot) <= STRAIGHT_DEG);
  if (baseIndex < 0) baseIndex = 0;
  const [baseGroup] = groups.splice(baseIndex, 1);
  const baseSpec = baseGroup[0];
  const tilt = baseSpec.rot;
  const ringAnchor = (ring, deg) => ({ x: ring.x - Math.sin(deg * RAD) * ring.r, y: ring.y + Math.cos(deg * RAD) * ring.r });
  const pivot = baseSpec.ring ? ringAnchor(baseSpec.ring, tilt) : baseSpec.anchor;
  const upright = p => {
    const q = turn(-tilt, { x: p.x - pivot.x, y: p.y - pivot.y });
    return { x: pivot.x + q.x, y: pivot.y + q.y };
  };
  for (const spec of baseGroup.concat(groups.flat())) {
    spec.rot = spec === baseSpec ? 0 : wrapDeg(Math.round(spec.rot - tilt));
    if (spec.ring) {
      spec.ring = { ...upright(spec.ring), r: spec.ring.r };
      spec.anchor = ringAnchor(spec.ring, spec.rot);
    } else {
      if (Math.abs(spec.rot) <= 1) spec.rot = 0;
      spec.anchor = upright(spec.anchor);
    }
  }
  const specs = baseGroup.concat(sortGroups(groups, pitch).flat());

  // O 는 편집기 좌표의 원점이 놓이는 그림 위의 자리.
  const O = { x: baseSpec.anchor.x - baseSpec.local.x / k, y: baseSpec.anchor.y - baseSpec.local.y / k };
  const blocks = specs.map((spec, i) => {
    const off = turn(spec.rot, spec.local);
    return {
      shape: spec.shape, angle: spec.angle, rows: spec.rows, cols: spec.cols, aisles: spec.aisles, cells: spec.cells,
      x: i === 0 ? 0 : Math.round((spec.anchor.x - O.x) * k - off.x),
      y: i === 0 ? 0 : Math.round((spec.anchor.y - O.y) * k - off.y),
      rot: i === 0 ? 0 : spec.rot,
      rh: spec.rh || CELL_H
    };
  });
  let total = 0;
  for (const block of blocks) {
    const free = MAX_SEATS - total;
    if (block.cells.length > free) block.cells = block.cells.slice(0, Math.max(0, free));
    total += block.cells.length;
  }
  const rowPitches = specs.map(s => s.rowPitch).filter(p => p > 0);
  let stage = null;
  if (blocks[0].shape === 'grid' && Math.abs(tilt) <= STRAIGHT_DEG) {
    let left = Infinity, right = -Infinity;
    for (const seat of seats) {
      const x = (seat.x - O.x) * k;
      left = Math.min(left, x); right = Math.max(right, x);
    }
    stage = findStage(regions, blocks[0], O, k, width, { left, right });
  }
  return {
    blocks, stage, seats, found: seats.length, placed: total, dropped: seats.length - total,
    tilt: Math.round(tilt * 10) / 10, approx,
    underlay: { x: Math.round(-O.x * k), y: Math.round(-O.y * k), w: Math.round(width * k), h: Math.round(height * k), rp: rowPitches.length ? median(rowPitches) * k : 0 },
    k
  };
}

Object.assign(window.Jjim, { recognizeLayout: recognize });
})();
