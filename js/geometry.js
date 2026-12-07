(() => {
'use strict';
const { t } = window.Jjim;
const CELL_W = 62;
const CELL_H = 50;
const MAX_ARC_SEATS = 99;
const MIN_ANGLE = 30;
const MAX_ANGLE = 360;
const MIN_DRAW_RADIUS = CELL_W * 1.5;
const FAN_ANGLE = 120;
const ROUND_ANGLE = 330;

const KINDS = ['chair', 'desk', 'pew', 'extra'];

const ITEMS = {
  pulpit: { name: '강대상', icon: '' },
  door: { name: '출입문', icon: '🚪' },
  window: { name: '창문', icon: '🪟' },
  ac: { name: '에어컨', icon: '❄️' },
  tv: { name: 'TV · 화면', icon: '📺' },
  speaker: { name: '스피커', icon: '🔊' },
  pillar: { name: '기둥', icon: '' }
};
const ITEM_KINDS = Object.keys(ITEMS);
const MAX_ITEMS = 300;
const COORD_LIMIT = 20000;
const MAX_WALL_POINTS = 64;
const isItemKind = kind => ITEM_KINDS.includes(kind);
// 강대상은 이제 물건이 아니라 단상(stage) 도구로 그린다. 옛 데이터를 읽을 수 있게 종류 목록에는 남겨 두되,
// 새로 놓거나 편집기로 읽어 들이지는 않는다.
const RETIRED_ITEMS = ['pulpit'];
const isPlaceableItem = kind => isItemKind(kind) && !RETIRED_ITEMS.includes(kind);

function normalizeKind(kind) {
  return KINDS.includes(kind) ? kind : 'chair';
}

function normalizeShape(shape) {
  return shape === 'arc' ? 'arc' : 'grid';
}

function normalizeAlign(align) {
  return align === 'line' ? 'line' : 'fill';
}

const MAX_AISLES = 12;
const AISLE_W = CELL_W;
const TWO_PI = Math.PI * 2;

function normalizeAisles(list, angle) {
  if (!Array.isArray(list)) return [];
  const half = angle / 2;
  const full = angle >= MAX_ANGLE;
  const result = [];
  for (const raw of list) {
    let value = Number(raw);
    if (!Number.isFinite(value)) continue;
    value = Math.round(value * 2) / 2;
    if (full) value = ((value + 180) % 360 + 360) % 360 - 180;
    else if (value <= -half || value >= half) continue;
    if (result.some(other => Math.abs(other - value) < 1)) continue;
    result.push(value);
    if (result.length >= MAX_AISLES) break;
  }
  return result.sort((a, b) => a - b);
}

const MAX_ROW_SLOTS = 100;

function cleanExt(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!Array.isArray(item) || out.length >= 600) continue;
    const [row, sec, l, r] = item.map(value => Math.round(Number(value)));
    if (![row, sec, l, r].every(Number.isFinite) || row < 0 || row >= 99 || sec < 0 || sec > 12) continue;
    const left = clamp(l, 0, 99);
    const right = clamp(r, 0, 99);
    if ((left === 0 && right === 0) || seen.has(row + ',' + sec)) continue;
    seen.add(row + ',' + sec);
    out.push([row, sec, left, right]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

function angleGap(a, b) {
  const d = Math.abs(a - b) % TWO_PI;
  return Math.min(d, TWO_PI - d);
}

function kindName(kind) {
  return { desk: '책상 의자', pew: '장의자', extra: '보조 의자' }[kind] || '1인 의자';
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

class SeatGeometry {
  constructor(shape, angle, rows, cols, align, aisles) {
    this.isArc = normalizeShape(shape) === 'arc';
    this.line = this.isArc && normalizeAlign(align) === 'line';
    this.angle = this.isArc ? clamp(angle | 0, MIN_ANGLE, MAX_ANGLE) : 0;
    this.rows = Math.max(1, rows | 0);
    this.cols = Math.max(1, cols | 0);
    this.aisles = this.isArc ? normalizeAisles(aisles, this.angle) : [];
    this.rowAngles = new Map();
    this.rowCounts = new Map();
    this.rowPitch = new Map();
    this.ext = new Map();
    this.extAngles = new Map();
    this.rowH = CELL_H;
    this.setPose(0, 0, 0, false);

    if (this.isArc) {
      this.sweep = this.angle * Math.PI / 180;
      this.countRadius = this.cols * CELL_W / this.sweep;
      this.innerRadius = Math.max(this.countRadius, MIN_DRAW_RADIUS - 0.5 * CELL_H);
      this.firstCount = this.rawCapacity(0);
    } else {
      this.sweep = 0;
      this.countRadius = 0;
      this.innerRadius = 0;
    }
  }

  static forFloor(floor) {
    return new SeatGeometry(floor.shape, floor.angle, floor.rows, floor.cols, floor.align, floor.aisles).setRowH(floor.rh).setPose(floor.x, floor.y, floor.rot, floor.flip).setExt(floor.ext);
  }

  // 줄 · 통로 조각마다 끝에서 바깥으로 더 늘린 칸 수([[줄, 조각, 왼쪽, 오른쪽], …]). 부채꼴만.
  setExt(list) {
    this.ext = new Map();
    this.extAngles = new Map();
    if (!this.isArc) return this;
    for (const [row, sec, l, r] of cleanExt(list)) {
      if (row >= this.rows) continue;
      if (!this.ext.has(row)) this.ext.set(row, new Map());
      this.ext.get(row).set(sec, [l, r]);
    }
    return this;
  }

  extOf(row, sec) {
    const byRow = this.ext.get(row);
    return (byRow && byRow.get(sec)) || [0, 0];
  }

  baseSections(row) {
    if (this.aisles.length) {
      this.anglesOf(row);
      return this.rowCounts.get(row);
    }
    return [this.baseCapacity(row)];
  }

  // 줄의 통로 조각: 시작 칸 번호, 칸 수(늘린 칸 포함), 왼쪽 · 오른쪽으로 늘린 칸 수.
  rowSections(row) {
    let start = 0;
    return this.baseSections(row).map((count, sec) => {
      const [l, r] = this.extOf(row, sec);
      const section = { sec, start, len: l + count + r, base: count, l, r };
      start += section.len;
      return section;
    });
  }

  slotPitch(row) {
    return this.widePitch(row) || CELL_W / this.rowRadius(row);
  }

  extSlots(row) {
    if (!this.isArc || !this.ext.has(row)) return null;
    let angles = this.extAngles.get(row);
    if (angles) return angles;
    const counts = this.baseSections(row);
    const base = [];
    for (let col = 0, total = this.baseCapacity(row); col < total; col++) base.push(this.baseAngleOf(row, col));
    const pitch = this.slotPitch(row);
    angles = [];
    let at = 0;
    counts.forEach((count, sec) => {
      const list = base.slice(at, at + count);
      at += count;
      const [l, r] = count > 0 ? this.extOf(row, sec) : [0, 0];
      for (let i = l; i >= 1; i--) angles.push(list[0] - i * pitch);
      angles.push(...list);
      for (let i = 1; i <= r; i++) angles.push(list[list.length - 1] + i * pitch);
    });
    this.extAngles.set(row, angles);
    return angles;
  }

  // 조각 끝에서 한 칸 더 늘릴 때 새 칸의 각도. 옆 의자와 겹치거나 줄이 꽉 차면 null.
  growAngle(row, sec, side) {
    const section = this.rowSections(row)[sec];
    if (!section || section.base === 0 || this.capacity(row) >= MAX_ROW_SLOTS) return null;
    const pitch = this.slotPitch(row);
    const edge = this.angleOf(row, side < 0 ? section.start : section.start + section.len - 1);
    const phi = edge + side * pitch;
    if (Math.abs(phi) > Math.PI) return null;
    const near = 0.98 * CELL_W / this.rowRadius(row);
    for (let col = 0; col < this.capacity(row); col++) {
      if (angleGap(this.angleOf(row, col), phi) < near) return null;
    }
    return phi;
  }

  placeAt(row, phi) {
    const radius = this.rowRadius(row);
    const world = this.toWorld(radius * Math.sin(phi), radius * Math.cos(phi));
    return { x: world.x, y: world.y, rotation: (this.flip ? phi : -phi) * 180 / Math.PI + this.rot };
  }

  setRowH(rh) {
    this.rowH = this.isArc ? CELL_H : cleanRowH(rh);
    return this;
  }

  setPose(x, y, rot, flip) {
    this.tx = Number(x) || 0;
    this.ty = Number(y) || 0;
    this.rot = Number(rot) || 0;
    this.flip = !!flip;
    const turn = this.rot * Math.PI / 180;
    this.cos = Math.cos(turn);
    this.sin = Math.sin(turn);
    this.posed = this.tx !== 0 || this.ty !== 0 || this.rot !== 0 || this.flip;
    return this;
  }

  toWorld(x, y) {
    if (!this.posed) return { x, y };
    const lx = this.flip ? -x : x;
    return { x: this.tx + lx * this.cos - y * this.sin, y: this.ty + lx * this.sin + y * this.cos };
  }

  toLocal(x, y) {
    if (!this.posed) return { x, y };
    const dx = x - this.tx;
    const dy = y - this.ty;
    const lx = dx * this.cos + dy * this.sin;
    return { x: this.flip ? -lx : lx, y: -dx * this.sin + dy * this.cos };
  }

  sectionsOf(row) {
    const rc = this.countRadius + (row + 0.5) * CELL_H;
    const gap = AISLE_W / 2 / this.rowRadius(row);
    const cuts = this.aisles.map(a => a * Math.PI / 180);
    const spans = [];
    if (this.angle >= MAX_ANGLE) {
      cuts.forEach((a, i) => spans.push([a + gap, (i + 1 < cuts.length ? cuts[i + 1] : cuts[0] + TWO_PI) - gap]));
    } else {
      const edges = [-this.sweep / 2, ...cuts, this.sweep / 2];
      for (let i = 0; i + 1 < edges.length; i++) {
        spans.push([edges[i] + (i > 0 ? gap : 0), edges[i + 1] - (i + 2 < edges.length ? gap : 0)]);
      }
    }
    return spans.map(([lo, hi]) => ({ lo, hi, count: Math.max(0, Math.floor((hi - lo) * rc / CELL_W + 1e-9)) }));
  }

  anglesOf(row) {
    let angles = this.rowAngles.get(row);
    if (angles) return angles;
    const sections = this.sectionsOf(row);
    const first = this.line && row > 0 ? this.sectionsOf(0) : null;
    const pitch = CELL_W / this.rowRadius(row);
    const counts = sections.map((section, i) => {
      let count = section.count;
      if (first && count > 0 && (count - first[i].count) % 2 !== 0) count--;
      return count;
    });
    const wanted = counts.slice();
    let total = counts.reduce((sum, count) => sum + count, 0);
    while (total > MAX_ARC_SEATS) {
      const i = counts.indexOf(Math.max(...counts));
      const step = first && counts[i] >= 2 ? 2 : 1;
      counts[i] -= step;
      total -= step;
    }
    // 한도(MAX_ARC_SEATS) 때문에 좌석을 덜어 낸 구간은 간격을 넓혀 구간 전체에 고르게 편다.
    // 덜어 내지 않은 구간은 예전 식 그대로라 저장된 배치의 좌석 위치가 달라지지 않는다.
    const spread = (this.countRadius + (row + 0.5) * CELL_H) / this.rowRadius(row);
    angles = [];
    sections.forEach((section, i) => {
      const center = (section.lo + section.hi) / 2;
      const step = counts[i] < wanted[i] ? (section.hi - section.lo) * spread / counts[i] : pitch;
      for (let k = 0; k < counts[i]; k++) angles.push(center + (k + 0.5 - counts[i] / 2) * step);
    });
    this.rowAngles.set(row, angles);
    this.rowCounts.set(row, counts);
    return angles;
  }

  nearestCol(row, phi, skip = null) {
    let col = -1;
    let best = Infinity;
    for (let i = 0; i < this.capacity(row); i++) {
      if (skip && skip.has(i)) continue;
      const gap = angleGap(this.angleOf(row, i), phi);
      if (gap < best) { best = gap; col = i; }
    }
    return col;
  }

  inAisle(row, phi) {
    const half = AISLE_W / 2 / this.rowRadius(row);
    return this.aisles.some(deg => angleGap(deg * Math.PI / 180, phi) < half);
  }

  aisleSpan() {
    return { from: Math.max(CELL_H, this.innerRadius - 12), to: this.rowRadius(this.rows - 1) + CELL_H / 2 + 12 };
  }

  rawCount(row) {
    return Math.floor(this.sweep * (this.countRadius + (row + 0.5) * CELL_H) / CELL_W + 1e-9);
  }

  rawCapacity(row) {
    return clamp(this.rawCount(row), 1, MAX_ARC_SEATS);
  }

  // 통로 없는 줄이 한도(MAX_ARC_SEATS)에 걸렸을 때의 좌석 간격(라디안). 안 걸린 줄은 0 = 예전 식 그대로.
  // 걸린 줄은 한쪽으로 몰리지 않게, 한도가 없었다면 덮었을 폭 전체에 고르게 편다.
  widePitch(row) {
    let pitch = this.rowPitch.get(row);
    if (pitch === undefined) {
      const count = this.isArc && !this.aisles.length && row >= 0 && this.rawCount(row) > MAX_ARC_SEATS ? this.baseCapacity(row) : 0;
      pitch = count > 0 ? this.sweep * (this.countRadius + (row + 0.5) * CELL_H) / this.rowRadius(row) / count : 0;
      this.rowPitch.set(row, pitch);
    }
    return pitch;
  }

  capacity(row) {
    const ext = this.extSlots(row);
    return ext ? ext.length : this.baseCapacity(row);
  }

  baseCapacity(row) {
    if (!this.isArc) return this.cols;
    if (row < 0) return 0;
    if (this.aisles.length) return this.anglesOf(row).length;
    const count = this.rawCapacity(row);
    return this.line && (count - this.firstCount) % 2 !== 0 ? count - 1 : count;
  }

  contains(row, col) {
    return row >= 0 && row < this.rows && col >= 0 && col < this.capacity(row);
  }

  rowRadius(row) {
    return this.innerRadius + (row + 0.5) * CELL_H;
  }

  angleOf(row, col) {
    const ext = this.extSlots(row);
    if (ext) return ext.length ? ext[clamp(col | 0, 0, ext.length - 1)] : 0;
    return this.baseAngleOf(row, col);
  }

  baseAngleOf(row, col) {
    if (!this.isArc) return 0;
    if (this.aisles.length) {
      // 범위 밖 칸은 가장 가까운 유효 칸의 각도. (빈 줄이면 0)
      const angles = this.anglesOf(row);
      return angles.length ? angles[clamp(col | 0, 0, angles.length - 1)] : 0;
    }
    const wide = this.widePitch(row);
    if (wide) return (col + 0.5 - this.baseCapacity(row) / 2) * wide;
    return (col + 0.5 - this.baseCapacity(row) / 2) * CELL_W / this.rowRadius(row);
  }

  placeLocal(row, col) {
    if (!this.isArc) {
      return { x: (col + 0.5) * CELL_W, y: (row + 0.5) * this.rowH, rotation: 0 };
    }
    const radius = this.rowRadius(row);
    const phi = this.angleOf(row, col);
    return { x: radius * Math.sin(phi), y: radius * Math.cos(phi), rotation: -phi * 180 / Math.PI };
  }

  place(row, col) {
    const local = this.placeLocal(row, col);
    if (!this.posed) return local;
    const world = this.toWorld(local.x, local.y);
    return { x: world.x, y: world.y, rotation: (this.flip ? -local.rotation : local.rotation) + this.rot };
  }

  hit(wx, wy, clampToBoard = false) {
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return null;
    const { x, y } = this.toLocal(wx, wy);
    let row;
    let col;

    if (!this.isArc) {
      row = Math.floor(y / this.rowH);
      col = Math.floor(x / CELL_W);
    } else {
      const distance = Math.sqrt(x * x + y * y);
      row = Math.floor((distance - this.innerRadius) / CELL_H);
      if (clampToBoard) row = clamp(row, 0, this.rows - 1);
      if (row < 0 || row >= this.rows) return null;
      const phi = Math.atan2(x, y);
      if (this.aisles.length || this.ext.has(row)) {
        col = this.nearestCol(row, phi);
        if (col < 0 || (!clampToBoard && angleGap(this.angleOf(row, col), phi) > CELL_W / 2 / this.rowRadius(row))) return null;
      } else {
        const wide = this.widePitch(row);
        col = wide ? Math.floor(phi / wide + this.capacity(row) / 2) : Math.floor(phi * this.rowRadius(row) / CELL_W + this.capacity(row) / 2);
      }
    }

    if (clampToBoard) {
      row = clamp(row, 0, this.rows - 1);
      col = clamp(col, 0, this.capacity(row) - 1);
    }

    return this.contains(row, col) ? { row, col } : null;
  }

  cellsBetween(row1, col1, row2, col2) {
    const cells = [];
    const top = clamp(Math.min(row1, row2), 0, this.rows - 1);
    const bottom = clamp(Math.max(row1, row2), 0, this.rows - 1);

    if (!this.isArc) {
      const left = clamp(Math.min(col1, col2), 0, this.cols - 1);
      const right = clamp(Math.max(col1, col2), 0, this.cols - 1);
      for (let r = top; r <= bottom; r++) {
        for (let c = left; c <= right; c++) cells.push({ row: r, col: c });
      }
      return cells;
    }

    const r1 = clamp(row1, 0, this.rows - 1);
    const r2 = clamp(row2, 0, this.rows - 1);
    const phi1 = this.angleOf(r1, clamp(col1, 0, this.capacity(r1) - 1));
    const phi2 = this.angleOf(r2, clamp(col2, 0, this.capacity(r2) - 1));
    const from = Math.min(phi1, phi2);
    const to = Math.max(phi1, phi2);

    for (let r = top; r <= bottom; r++) {
      const half = CELL_W / 2 / this.rowRadius(r);
      const count = this.capacity(r);
      for (let c = 0; c < count; c++) {
        const phi = this.angleOf(r, c);
        if (phi >= from - half && phi <= to + half) cells.push({ row: r, col: c });
      }
    }
    return cells;
  }
}

// ───────────── 배치도 그리기 판 ─────────────

const MAX_ROWS = 30;
const MAX_COLS = 40;
const MAX_SEATS = 2000;
const MAX_FLOORS = 9;
const DEFAULT_ROWS = 12;
const DEFAULT_COLS = 16;
const MAX_FLOOR_ID = 99;

function floorName(position) {
  return (position + 1) + '층';
}

function rowName(index) {
  let text = '';
  let value = index;
  do {
    text = String.fromCharCode(65 + value % 26) + text;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return text;
}

function seatId(floor, row, col, block = 0) {
  const id = (block > 0 ? 'b' + block : '') + 'r' + row + 'c' + col;
  return floor === 0 ? id : 'f' + floor + id;
}

function blockOfSeat(id) {
  const match = /^(?:f\d+)?b(\d+)r\d+c\d+$/.exec(String(id || ''));
  return match ? Number(match[1]) : 0;
}

const MAX_BLOCKS = 16;
const RING_GAP = 8;
const MAX_BLOCK_ID = 99;
const BLOCK_NAME_MAX = 3;
const BLOCK_MARK_MAX = 3; // 글자 하나에 붙는 부호 수 한도

// 글자 · 숫자와 그에 붙는 부호(태국어 · 힌디어 모음 부호 등)만 남긴다. 어느 나라 글자든 된다.
// 먼저 NFC 로 합치고 대문자로 바꾼 뒤(ß → SS 처럼 길어질 수 있다), 부호는 앞 글자에 붙여 글자 수로 자른다.
// 그래서 결과를 다시 넣어도 그대로다. 서버(tools/sheet/Code.gs 의 cleanBlockName)와 똑같아야 한다.
function cleanBlockName(name) {
  const strip = text => text.replace(/[^\p{L}\p{N}\p{M}]/gu, '');
  const text = strip(strip(String(name || '').normalize('NFC')).toUpperCase().normalize('NFC'));
  let out = '';
  let letters = 0;
  let marks = 0;
  for (const ch of text) {
    if (/\p{M}/u.test(ch)) {
      if (letters === 0 || marks >= BLOCK_MARK_MAX) continue;
      marks++;
    } else {
      if (letters >= BLOCK_NAME_MAX) break;
      letters++;
      marks = 0;
    }
    out += ch;
  }
  return out;
}

function normalizeRot(rot) {
  const turn = Number(rot);
  let value = Number.isFinite(turn) ? Math.round(turn) % 360 : 0;
  if (value > 180) value -= 360;
  if (value <= -180) value += 360;
  return value;
}

function makeBlock(b, name, shape, angle, rows, cols, align, aisles, x, y, rot, flip, rh) {
  const arc = normalizeShape(shape) === 'arc';
  const block = {
    b, n: cleanBlockName(name), shape: arc ? 'arc' : 'grid',
    angle: arc ? clamp(angle | 0, MIN_ANGLE, MAX_ANGLE) : 0,
    rows: clamp(rows > 0 ? rows | 0 : 4, 1, MAX_ROWS), cols: clamp(cols > 0 ? cols | 0 : 8, 1, MAX_COLS),
    align: 'fill', aisles: [], ext: [], cells: new Map(),
    x: clampCoord(x), y: clampCoord(y), rot: normalizeRot(rot), flip: !!flip
  };
  block.align = arc ? normalizeAlign(align) : 'fill';
  block.aisles = arc ? normalizeAisles(aisles, block.angle) : [];
  block.rh = arc ? CELL_H : cleanRowH(rh);
  return block;
}

const MIN_ROW_H = 40;
const MAX_ROW_H = 300;

function cleanRowH(rh) {
  const value = Math.round(Number(rh));
  return Number.isFinite(value) && value > 0 ? clamp(value, MIN_ROW_H, MAX_ROW_H) : CELL_H;
}

const STAGE_GAP = 10;
const STAGE_H = 28;

function cleanStageBox(sy, sh) {
  const y = Math.round(Number(sy));
  const h = Math.round(Number(sh));
  return { sy: Number.isFinite(y) && sy !== null && sy !== undefined ? clamp(y, -COORD_LIMIT, COORD_LIMIT) : -STAGE_GAP, sh: Number.isFinite(h) && h > 0 ? clamp(h, 10, 2000) : STAGE_H };
}

function blocksOf(floor) {
  return [floor, ...(floor.blocks || [])];
}

const key = (row, col) => row + ',' + col;
// 숫자가 아니거나 무한대면 0.
const clampCoord = value => {
  const number = Number(value);
  return Number.isFinite(number) ? clamp(Math.round(number), -COORD_LIMIT, COORD_LIMIT) : 0;
};
const cleanTurn = value => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : 0;
};

function makeFloor(id, shape, angle, rows, cols, stage = 'full', sl = 0, sr = 0, align = 'fill', aisles = []) {
  const arc = shape === 'arc';
  return { id, b: 0, n: '', x: 0, y: 0, rot: 0, flip: false, rh: CELL_H, sy: -STAGE_GAP, sh: STAGE_H, shape, angle, rows, cols, stage, sl, sr, align: arc ? normalizeAlign(align) : 'fill', aisles: arc ? normalizeAisles(aisles, angle) : [], ext: [], cells: new Map(), items: [], outline: null, blocks: [], usedBlocks: new Set() };
}

// 층(기준 구역)이든 더한 구역이든 같은 모양 정보(shape·angle·rows·cols·align·aisles·rh·x·y·rot·flip)를 가지므로
// 둘 다 이 함수로 좌석 위치 계산기를 만든다. 이름은 '층'이지만 구역 하나의 계산기다.
function floorGeometry(block) {
  return SeatGeometry.forFloor(block);
}

// 판(geometry) 밖에 놓인 칸의 열쇠 목록.
function outsideKeys(cells, geometry) {
  return [...cells.keys()].filter(k => !geometry.contains(...k.split(',').map(Number)));
}

// 구역의 모든 칸(의자가 없는 칸 포함) 중심 좌표.
function boardPoints(block) {
  const geo = floorGeometry(block);
  const points = [];
  for (let row = 0; row < geo.rows; row++) {
    for (let col = 0; col < geo.capacity(row); col++) points.push(geo.place(row, col));
  }
  return points;
}

function boxOf(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { x, y } of points) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

// 두 구역의 칸이 실제로 포개지는지(칸 중심이 한 칸 너비보다 가까운 쌍이 있는지).
function boardsCollide(a, b) {
  const near = CELL_W - 0.5;
  const boxA = boxOf(a);
  const boxB = boxOf(b);
  if (boxA.minX > boxB.maxX + near || boxB.minX > boxA.maxX + near || boxA.minY > boxB.maxY + near || boxB.minY > boxA.maxY + near) return false;
  for (const p of a) {
    if (p.x < boxB.minX - near || p.x > boxB.maxX + near || p.y < boxB.minY - near || p.y > boxB.maxY + near) continue;
    for (const q of b) {
      if (Math.abs(p.x - q.x) < near && Math.abs(p.y - q.y) < near && Math.hypot(p.x - q.x, p.y - q.y) < near) return true;
    }
  }
  return false;
}

const toCellIndex = value => {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isInteger(number) && number >= 0 ? number : -1;
};

class LayoutDraft {
  constructor() {
    this.floors = [makeFloor(0, 'grid', 0, DEFAULT_ROWS, DEFAULT_COLS)];
    this.usedFloorIds = new Set([0]);
    this.current = 0;
    this.block = 0;
    this.nextBench = 1;
    // fromSeats 가 읽어 들이지 못하고 버린 좌석(편집기 한도 밖·깨진 값). 읽기 전용: 호출부가 경고하는 데 쓴다.
    this.dropped = 0;
    this.droppedIds = [];
  }

  get cur() { return this.floors[this.current]; }
  get blk() { return blocksOf(this.cur)[this.block] || this.cur; }
  get rows() { return this.blk.rows; }
  get cols() { return this.blk.cols; }
  get shape() { return this.blk.shape; }
  get angle() { return this.blk.angle; }
  get align() { return this.blk.align; }
  get aisles() { return this.blk.aisles; }
  get geometry() { return floorGeometry(this.blk); }
  get blocks() { return blocksOf(this.cur); }
  get seatCount() { return this.floors.reduce((sum, floor) => sum + blocksOf(floor).reduce((n, block) => n + block.cells.size, 0), 0); }
  get itemCount() { return this.floors.reduce((sum, floor) => sum + floor.items.length, 0); }
  get currentFloorSeatCount() { return blocksOf(this.cur).reduce((n, block) => n + block.cells.size, 0); }
  get floorCount() { return this.floors.length; }
  get hasDesignated() { return this.floors.some(floor => blocksOf(floor).some(block => [...block.cells.values()].some(cell => cell.ds))); }

  static fromSeats(seats, floors, items = [], walls = []) {
    const draft = new LayoutDraft();
    draft.floors = [];
    const isObject = value => !!value && typeof value === 'object';
    const rawSeats = Array.isArray(seats) ? seats : [];
    // 깨진 좌석(객체가 아님, 줄·칸이 0 이상 정수가 아님)은 걸러 낸다. src = 원래 목록에서의 자리.
    const goodSeats = [];
    rawSeats.forEach((seat, src) => {
      if (!isObject(seat)) return;
      const r = toCellIndex(seat.r);
      const c = toCellIndex(seat.c);
      if (r >= 0 && c >= 0) goodSeats.push({ src, id: seat.id, r, c, f: seat.f | 0, kind: seat.kind, bench: seat.bench, blocked: seat.blocked, ds: seat.ds });
    });
    const kept = new Set();

    for (const meta of Array.isArray(floors) ? floors : []) {
      if (!isObject(meta)) continue;
      const id = meta.f | 0;
      if (id < 0 || draft.floors.some(floor => floor.id === id) || draft.floors.length >= MAX_FLOORS) continue;
      const shape = normalizeShape(meta.shape);
      draft.floors.push(makeFloor(
        id,
        shape,
        shape === 'arc' ? clamp(meta.angle | 0, MIN_ANGLE, MAX_ANGLE) : 0,
        clamp(meta.rows > 0 ? meta.rows | 0 : DEFAULT_ROWS, 1, MAX_ROWS),
        clamp(meta.cols > 0 ? meta.cols | 0 : DEFAULT_COLS, 1, MAX_COLS),
        ['rows', 'none', 'custom'].includes(meta.stage) ? meta.stage : 'full',
        clampCoord(meta.sl),
        clampCoord(meta.sr),
        meta.align,
        meta.aisles));
      const floor = draft.floors[draft.floors.length - 1];
      floor.n = cleanBlockName(meta.bn);
      floor.rh = shape === 'arc' ? CELL_H : cleanRowH(meta.rh);
      floor.ext = shape === 'arc' ? cleanExt(meta.ext) : [];
      if (floor.stage === 'custom') Object.assign(floor, cleanStageBox(meta.sy, meta.sh));
      const used = new Set();
      for (const raw of Array.isArray(meta.blocks) ? meta.blocks : []) {
        if (!isObject(raw)) continue;
        const b = raw.b | 0;
        if (b < 1 || b > MAX_BLOCK_ID || used.has(b) || floor.blocks.length >= MAX_BLOCKS) continue;
        used.add(b);
        const block = makeBlock(b, raw.n, raw.shape, raw.angle, raw.rows, raw.cols, raw.align, raw.aisles, raw.x, raw.y, raw.rot, raw.flip, raw.rh);
        block.ext = block.shape === 'arc' ? cleanExt(raw.ext) : [];
        floor.blocks.push(block);
      }
    }

    const seatFloors = [...new Set(goodSeats.map(seat => seat.f))].sort((a, b) => a - b);
    const validItems = (Array.isArray(items) ? items : []).filter(item => isObject(item) && isPlaceableItem(item.kind) && Number.isFinite(item.x) && Number.isFinite(item.y));
    for (const id of seatFloors) {
      if (id >= 0 && draft.floors.every(floor => floor.id !== id) && draft.floors.length < MAX_FLOORS) {
        draft.floors.push(makeFloor(id, 'grid', 0, DEFAULT_ROWS, DEFAULT_COLS));
      }
    }

    if (draft.floors.length === 0) draft.floors.push(makeFloor(0, 'grid', 0, DEFAULT_ROWS, DEFAULT_COLS));

    draft.usedFloorIds = new Set(draft.floors.map(floor => floor.id));
    const benchNames = new Map();

    for (const floor of draft.floors) {
      // 편집기 한도(MAX_ROWS 줄 · MAX_COLS 칸) 밖 좌석은 여기서 빠지고 draft.dropped 에 세어진다.
      const onFloorAll = goodSeats.filter(seat => seat.f === floor.id && seat.r < MAX_ROWS);
      for (const b of new Set(onFloorAll.map(seat => blockOfSeat(seat.id)))) {
        if (b > 0 && !floor.blocks.some(block => block.b === b) && floor.blocks.length < MAX_BLOCKS) floor.blocks.push(makeBlock(b, '', 'grid', 0, DEFAULT_ROWS, DEFAULT_COLS));
      }
      floor.usedBlocks = new Set(floor.blocks.map(block => block.b));

      for (const block of blocksOf(floor)) {
        const onFloor = onFloorAll.filter(seat => blockOfSeat(seat.id) === block.b);

        if (onFloor.length > 0) {
          block.rows = Math.max(block.rows, Math.max(...onFloor.map(seat => seat.r)) + 1);
          if (block.shape === 'grid') {
            block.cols = clamp(Math.max(block.cols, Math.max(...onFloor.map(seat => seat.c)) + 1), 1, MAX_COLS);
          }
        }

        const geometry = floorGeometry(block);
        const owner = new Map();

        for (const seat of onFloor) {
          if (!geometry.contains(seat.r, seat.c)) continue;
          const kind = normalizeKind(seat.kind);
          let bench = '';

          if (kind === 'pew') {
            const benchKey = floor.id + '/' + block.b + '/' + (seat.bench ? seat.bench : 'solo-' + seat.id);
            if (!benchNames.has(benchKey)) benchNames.set(benchKey, draft.newBench());
            bench = benchNames.get(benchKey);
          }

          const cellKey = key(seat.r, seat.c);
          if (owner.has(cellKey)) kept.delete(owner.get(cellKey));
          owner.set(cellKey, seat.src);
          kept.add(seat.src);
          block.cells.set(cellKey, { kind, bench, blocked: !!seat.blocked, ds: !seat.blocked && seat.ds === true });
        }
      }

      const wall = (Array.isArray(walls) ? walls : []).find(entry => isObject(entry) && (entry.f | 0) === floor.id);
      const points = wall && Array.isArray(wall.points)
        ? wall.points.filter(point => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]))
        : [];
      if (points.length >= 3) {
        floor.outline = points.slice(0, MAX_WALL_POINTS).map(point => [clampCoord(point[0]), clampCoord(point[1])]);
      }

      floor.items = validItems
        .filter(item => (item.f | 0) === floor.id)
        .slice(0, MAX_ITEMS)
        .map(item => ({ kind: item.kind, x: clampCoord(item.x), y: clampCoord(item.y), a: cleanTurn(item.a) }));
    }

    rawSeats.forEach((seat, src) => {
      if (!kept.has(src)) draft.droppedIds.push(isObject(seat) && seat.id !== undefined && seat.id !== null ? String(seat.id) : '');
    });
    draft.dropped = draft.droppedIds.length;

    return draft;
  }

  newBench() {
    return 'b' + (this.nextBench++);
  }

  // ── 층 · 구역 ──

  selectFloor(position) {
    this.current = clamp(position, 0, this.floors.length - 1);
    this.block = 0;
  }

  selectBlock(index) {
    this.block = clamp(index, 0, blocksOf(this.cur).length - 1);
  }

  nextBlockId() {
    const used = new Set([...this.cur.usedBlocks, ...this.cur.blocks.map(block => block.b)]);
    for (let b = 1; b <= MAX_BLOCK_ID; b++) if (!used.has(b)) return b;
    return 0;
  }

  nextBlockName() {
    const used = new Set(blocksOf(this.cur).map(block => block.n));
    for (let i = 0; i < 26 * 27; i++) {
      const name = rowName(i);
      if (!used.has(name)) return name;
    }
    return '';
  }

  floorBounds() {
    const { minX, minY, maxX, maxY } = boxOf(blocksOf(this.cur).flatMap(boardPoints));
    return minX > maxX ? { minX: 0, minY: 0, maxX: 0, maxY: 0 } : { minX, minY, maxX, maxY };
  }

  addBlock() {
    if (this.cur.blocks.length >= MAX_BLOCKS) return t('구역은 한 층에 {n}개까지 만들 수 있어요.', { n: MAX_BLOCKS + 1 });
    const b = this.nextBlockId();
    if (!b) return t('구역을 너무 여러 번 지웠다 더했어요. 한 번 저장한 뒤 다시 더해 주세요.');
    const box = this.floorBounds();
    this.cur.blocks.push(makeBlock(b, this.nextBlockName(), 'grid', 0, 4, 8, 'fill', [], box.maxX + CELL_W * 1.5, Math.max(0, box.minY - CELL_H / 2)));
    this.cur.usedBlocks.add(b);
    this.block = this.cur.blocks.length;
    return null;
  }

  copyBlock(mirror, axis = 0) {
    const source = this.blk;
    if (this.cur.blocks.length >= MAX_BLOCKS) return t('구역은 한 층에 {n}개까지 만들 수 있어요.', { n: MAX_BLOCKS + 1 });
    const b = this.nextBlockId();
    if (!b) return t('구역을 너무 여러 번 지웠다 더했어요. 한 번 저장한 뒤 다시 더해 주세요.');
    if (this.seatCount + source.cells.size > MAX_SEATS) return t('좌석은 {n}개까지 만들 수 있어요.', { n: MAX_SEATS });
    const copy = mirror
      ? makeBlock(b, this.nextBlockName(), source.shape, source.angle, source.rows, source.cols, source.align, source.aisles, 2 * axis - source.x, source.y, -source.rot, !source.flip, source.rh)
      : makeBlock(b, this.nextBlockName(), source.shape, source.angle, source.rows, source.cols, source.align, source.aisles, source.x + CELL_W, source.y + CELL_H, source.rot, source.flip, source.rh);
    if (mirror) {
      // 거울상이 원본과 포개질 때만(좌우 대칭인 부채꼴을 제 축으로 뒤집은 경우 등) 원본 오른쪽으로 비켜 놓는다.
      // 포개지지 않으면 정확한 거울상 그대로 둔다.
      const from = boardPoints(source);
      const to = boardPoints(copy);
      if (boardsCollide(from, to)) copy.x = clampCoord(copy.x + boxOf(from).maxX - boxOf(to).minX + CELL_W * 1.5);
    }
    const benches = new Map();
    for (const [k, cell] of source.cells) {
      let bench = '';
      if (cell.bench) {
        if (!benches.has(cell.bench)) benches.set(cell.bench, this.newBench());
        bench = benches.get(cell.bench);
      }
      copy.cells.set(k, { kind: cell.kind, bench, blocked: cell.blocked, ds: cell.ds });
    }
    copy.ext = (source.ext || []).map(entry => entry.slice());
    this.cur.blocks.push(copy);
    this.cur.usedBlocks.add(b);
    this.block = this.cur.blocks.length;
    return null;
  }

  traceBlock(spec, asNew) {
    if (asNew) {
      if (this.cur.blocks.length >= MAX_BLOCKS) return t('구역은 한 층에 {n}개까지 만들 수 있어요.', { n: MAX_BLOCKS + 1 });
      if (!this.nextBlockId()) return t('구역을 너무 여러 번 지웠다 더했어요. 한 번 저장한 뒤 다시 더해 주세요.');
    }
    const geo = new SeatGeometry(spec.shape, spec.angle, spec.rows, spec.cols);
    let count = 0;
    for (let row = 0; row < geo.rows; row++) count += geo.capacity(row);
    const others = this.seatCount - (asNew ? 0 : this.blk.cells.size);
    if (others + count > MAX_SEATS) return t('좌석은 {n}개까지 만들 수 있어요.', { n: MAX_SEATS });
    if (asNew) {
      const b = this.nextBlockId();
      this.cur.blocks.push(makeBlock(b, this.nextBlockName(), 'grid', 0, 1, 1, 'fill', [], 0, 0, 0, false));
      this.cur.usedBlocks.add(b);
      this.block = this.cur.blocks.length;
    }
    const blk = this.blk;
    blk.shape = geo.isArc ? 'arc' : 'grid';
    blk.angle = geo.angle;
    blk.rows = geo.rows;
    blk.cols = geo.cols;
    blk.align = 'fill';
    blk.aisles = [];
    blk.rh = CELL_H;
    if (blk !== this.cur) {
      blk.x = clampCoord(spec.x);
      blk.y = clampCoord(spec.y);
      blk.rot = normalizeRot(spec.rot);
      blk.flip = !!spec.flip;
    }
    blk.cells = new Map();
    for (let row = 0; row < geo.rows; row++) {
      for (let col = 0; col < geo.capacity(row); col++) blk.cells.set(key(row, col), { kind: 'chair', bench: '', blocked: false });
    }
    return null;
  }

  removeBlock() {
    if (this.block === 0) return 0;
    const lost = this.blk.cells.size;
    this.cur.blocks.splice(this.block - 1, 1);
    this.block = Math.min(this.block, this.cur.blocks.length);
    return lost;
  }

  setBlockName(name) {
    this.blk.n = cleanBlockName(name);
  }

  replaceFloor(layout) {
    const plan = Array.isArray(layout) ? layout : layout.blocks;
    const stage = Array.isArray(layout) ? null : layout.stage;
    const floor = this.cur;
    const extra = plan.length - 1;
    const free = [];
    const used = new Set([...floor.usedBlocks, ...floor.blocks.map(block => block.b)]);
    for (let b = 1; b <= MAX_BLOCK_ID && free.length < extra; b++) if (!used.has(b)) free.push(b);
    if (free.length < extra) return t('구역을 너무 여러 번 지웠다 더했어요. 한 번 저장한 뒤 다시 더해 주세요.');
    for (const block of floor.blocks) floor.usedBlocks.add(block.b);
    let room = MAX_SEATS - (this.seatCount - this.currentFloorSeatCount);
    const fill = (target, spec) => {
      const geo = floorGeometry(target);
      target.cells = new Map();
      for (const [row, col] of spec.cells) {
        if (room <= 0 || !geo.contains(row, col)) continue;
        target.cells.set(key(row, col), { kind: 'chair', bench: '', blocked: false });
        room--;
      }
    };
    const base = plan[0];
    floor.shape = normalizeShape(base.shape);
    floor.angle = floor.shape === 'arc' ? clamp(base.angle | 0, MIN_ANGLE, MAX_ANGLE) : 0;
    floor.rows = clamp(base.rows | 0, 1, MAX_ROWS);
    floor.cols = clamp(base.cols | 0, 1, MAX_COLS);
    floor.align = 'fill';
    floor.aisles = floor.shape === 'arc' ? normalizeAisles(base.aisles, floor.angle) : [];
    floor.rh = floor.shape === 'arc' ? CELL_H : cleanRowH(base.rh);
    if (stage && floor.shape !== 'arc') {
      floor.stage = 'custom';
      floor.sl = clampCoord(stage.left);
      floor.sr = clampCoord(stage.right);
      Object.assign(floor, cleanStageBox(stage.bottom, stage.bottom - stage.top));
    } else {
      floor.stage = 'full';
      floor.sl = 0;
      floor.sr = 0;
      Object.assign(floor, cleanStageBox());
    }
    floor.items = [];
    floor.outline = null;
    fill(floor, base);
    floor.blocks = [];
    plan.slice(1).forEach((spec, i) => {
      const block = makeBlock(free[i], '', spec.shape, spec.angle, spec.rows, spec.cols, 'fill', spec.aisles, spec.x, spec.y, spec.rot, false, spec.rh);
      floor.blocks.push(block);
      floor.usedBlocks.add(block.b);
      block.n = this.nextBlockName();
      fill(block, spec);
    });
    this.block = 0;
    return null;
  }

  moveBlock(x, y) {
    if (this.blk === this.cur) return;
    this.blk.x = clampCoord(x);
    this.blk.y = clampCoord(y);
  }

  turnBlock(delta) {
    if (this.blk === this.cur) return;
    this.blk.rot = normalizeRot(this.blk.rot + delta);
  }

  flipBlock() {
    if (this.blk === this.cur) return;
    this.blk.flip = !this.blk.flip;
  }

  addFloor() {
    if (this.floors.length >= MAX_FLOORS) return t('층은 {n}개까지 만들 수 있어요.', { n: MAX_FLOORS });
    let id = 0;
    while (id <= MAX_FLOOR_ID && this.usedFloorIds.has(id)) id++;
    if (id > MAX_FLOOR_ID) return t('층을 너무 여러 번 지웠다 더했어요. 한 번 저장한 뒤 다시 더해 주세요.');
    this.usedFloorIds.add(id);
    const model = this.cur;
    this.floors.push(makeFloor(id, model.shape, model.angle, model.rows, model.cols, model.stage === 'none' ? 'full' : model.stage, model.sl, model.sr, model.align, model.aisles));
    Object.assign(this.floors[this.floors.length - 1], { rh: model.rh, sy: model.sy, sh: model.sh });
    this.current = this.floors.length - 1;
    this.block = 0;
    return null;
  }

  removeCurrentFloor() {
    if (this.floors.length <= 1) return 0;
    const lost = this.currentFloorSeatCount;
    this.floors.splice(this.current, 1);
    this.current = Math.min(this.current, this.floors.length - 1);
    this.block = 0;
    return lost;
  }

  countLostByShape(shape, angle, align = this.blk.align) {
    const geometry = new SeatGeometry(shape, angle, this.blk.rows, this.blk.cols, align, this.blk.aisles);
    return outsideKeys(this.blk.cells, geometry).length;
  }

  setShape(shape, angle, align = this.blk.align) {
    const dropped = this.dropExt();
    const blk = this.blk;
    blk.shape = normalizeShape(shape);
    blk.angle = blk.shape === 'arc' ? clamp(angle | 0, MIN_ANGLE, MAX_ANGLE) : 0;
    blk.align = blk.shape === 'arc' ? normalizeAlign(align) : 'fill';
    blk.aisles = blk.shape === 'arc' ? normalizeAisles(blk.aisles, blk.angle) : [];
    return dropped + this.removeOutside();
  }

  ringMates() {
    const me = this.blk;
    const list = blocksOf(this.cur);
    if (me.shape !== 'arc') return [this.block];
    return list.map((block, index) => index).filter(index => {
      const block = list[index];
      return block.shape === 'arc' && Math.hypot((block.x || 0) - (me.x || 0), (block.y || 0) - (me.y || 0)) <= RING_GAP;
    });
  }

  ringAisleSpan() {
    const list = blocksOf(this.cur);
    const spans = this.ringMates().map(index => floorGeometry(list[index]).aisleSpan());
    return { from: Math.min(...spans.map(span => span.from)), to: Math.max(...spans.map(span => span.to)) };
  }

  setAisles(list) {
    const me = this.blk;
    if (me.shape !== 'arc') return this.setOwnAisles(list);
    const world = list.map(deg => (me.flip ? -deg : deg) - (me.rot || 0));
    const keep = this.block;
    let lost = 0;
    for (const index of this.ringMates()) {
      this.block = index;
      const blk = this.blk;
      lost += this.setOwnAisles(world.map(deg => (blk.flip ? -1 : 1) * (deg + (blk.rot || 0))));
    }
    this.block = keep;
    return lost;
  }

  setOwnAisles(list) {
    const blk = this.blk;
    const before = this.geometry;
    blk.aisles = blk.shape === 'arc' ? normalizeAisles(list, blk.angle) : [];
    blk.ext = [];
    const after = this.geometry;
    const moved = new Map();
    let lost = 0;
    const entries = [...blk.cells.entries()]
      .map(([k, cell]) => [...k.split(',').map(Number), cell])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const taken = new Map();
    for (const [row, col, cell] of entries) {
      const phi = before.angleOf(row, col);
      if (!taken.has(row)) taken.set(row, new Set());
      const used = taken.get(row);
      const best = after.inAisle(row, phi) ? -1 : after.nearestCol(row, phi, used);
      if (best < 0) {
        lost++;
        continue;
      }
      used.add(best);
      moved.set(key(row, best), cell);
    }
    blk.cells = moved;
    return lost;
  }

  // 늘린 칸을 없애고, 그 칸에 있던 의자는 각도가 가장 가까운 빈 칸으로 옮긴다(자리가 없으면 빠진다).
  dropExt() {
    const blk = this.blk;
    if (!blk.ext || !blk.ext.length) return 0;
    const before = this.geometry;
    blk.ext = [];
    const after = this.geometry;
    const moved = new Map();
    const taken = new Map();
    let lost = 0;
    const entries = [...blk.cells.entries()]
      .map(([k, cell]) => [...k.split(',').map(Number), cell])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [row, col, cell] of entries) {
      if (!taken.has(row)) taken.set(row, new Set());
      const used = taken.get(row);
      const best = after.nearestCol(row, before.angleOf(row, col), used);
      if (best < 0) {
        lost++;
        continue;
      }
      used.add(best);
      moved.set(key(row, best), cell);
    }
    blk.cells = moved;
    return lost;
  }

  setExtOf(row, sec, l, r) {
    const blk = this.blk;
    blk.ext = cleanExt([...(blk.ext || []).filter(item => item[0] !== row || item[1] !== sec), [row, sec, l, r]]);
  }

  shiftRow(row, from, delta) {
    const cells = this.blk.cells;
    const moving = [...cells.entries()]
      .map(([k, cell]) => [...k.split(',').map(Number), cell])
      .filter(([r, c]) => r === row && c >= from)
      .sort((a, b) => (b[1] - a[1]) * delta);
    for (const [r, c] of moving) cells.delete(key(r, c));
    for (const [r, c, cell] of moving) cells.set(key(r, c + delta), cell);
  }

  // 부채꼴 줄의 통로 조각 끝(side −1 왼쪽, +1 오른쪽)에 칸을 하나 늘려 의자를 놓는다.
  growRow(row, sec, side, kind) {
    const geo = this.geometry;
    if (!geo.isArc) return null;
    if (this.seatCount + 1 > MAX_SEATS) return t('좌석은 {n}개까지 만들 수 있어요.', { n: MAX_SEATS });
    if (geo.growAngle(row, sec, side) === null) return t('옆 의자와 겹쳐서 더 늘릴 수 없어요.');
    const section = geo.rowSections(row)[sec];
    const at = side < 0 ? section.start : section.start + section.len;
    const near = this.get(row, side < 0 ? section.start : section.start + section.len - 1);
    this.shiftRow(row, at, 1);
    this.setExtOf(row, sec, section.l + (side < 0 ? 1 : 0), section.r + (side > 0 ? 1 : 0));
    const type = normalizeKind(kind);
    this.blk.cells.set(key(row, at), { kind: type, bench: type === 'pew' && near && near.kind === 'pew' ? near.bench : type === 'pew' ? this.newBench() : '', blocked: false });
    return null;
  }

  // 늘린 칸이 끝에서 비면 그 칸을 거둔다.
  trimRow(row) {
    for (;;) {
      const geo = this.geometry;
      if (!geo.isArc) return;
      const section = geo.rowSections(row).find(item =>
        (item.l > 0 && !this.blk.cells.has(key(row, item.start))) || (item.r > 0 && !this.blk.cells.has(key(row, item.start + item.len - 1))));
      if (!section) return;
      if (section.l > 0 && !this.blk.cells.has(key(row, section.start))) {
        this.shiftRow(row, section.start + 1, -1);
        this.setExtOf(row, section.sec, section.l - 1, section.r);
      } else {
        this.shiftRow(row, section.start + section.len, -1);
        this.setExtOf(row, section.sec, section.l, section.r - 1);
      }
    }
  }

  removeOutside() {
    const cells = this.blk.cells;
    const outside = outsideKeys(cells, this.geometry);
    outside.forEach(k => cells.delete(k));
    return outside.length;
  }

  // ── 칸 읽기 ──

  get(row, col) {
    return this.blk.cells.get(key(row, col)) || null;
  }

  // ── 외벽 · 물건(칸에 매이지 않는 자유 좌표) ──

  addItem(kind, x, y, a) {
    if (!isPlaceableItem(kind)) return null;
    if (this.itemCount >= MAX_ITEMS) return t('물건은 {n}개까지 놓을 수 있어요.', { n: MAX_ITEMS });
    this.cur.items.push({ kind, x: clampCoord(x), y: clampCoord(y), a: cleanTurn(a) });
    return null;
  }

  moveItem(index, x, y, a) {
    const item = this.cur.items[index];
    if (!item) return;
    item.x = clampCoord(x);
    item.y = clampCoord(y);
    item.a = cleanTurn(a);
  }

  removeItem(index) {
    this.cur.items.splice(index, 1);
  }

  setOutline(points) {
    this.cur.outline = Array.isArray(points) ? points.filter(Array.isArray).slice(0, MAX_WALL_POINTS).map(point => [clampCoord(point[0]), clampCoord(point[1])]) : null;
  }

  // ── 칠하기 · 판 크기 ──

  apply(tool, row1, col1, row2, col2) {
    const cells = this.geometry.cellsBetween(row1, col1, row2, col2);
    const board = this.blk.cells;

    if (tool === 'erase') {
      cells.forEach(cell => board.delete(key(cell.row, cell.col)));
      return null;
    }

    if (tool === 'block') {
      const inside = cells.map(cell => board.get(key(cell.row, cell.col))).filter(Boolean);
      const block = inside.some(cell => !cell.blocked);
      inside.forEach(cell => {
        cell.blocked = block;
        if (block) cell.ds = false;
      });
      return null;
    }

    if (tool === 'designate') {
      const inside = cells.map(cell => board.get(key(cell.row, cell.col))).filter(Boolean);
      const mark = inside.some(cell => !cell.ds);
      inside.forEach(cell => {
        cell.ds = mark;
        if (mark) cell.blocked = false;
      });
      return null;
    }

    const added = cells.filter(cell => !board.has(key(cell.row, cell.col))).length;
    if (this.seatCount + added > MAX_SEATS) return t('좌석은 {n}개까지 만들 수 있어요.', { n: MAX_SEATS });

    const kind = normalizeKind(tool);
    const byRow = new Map();
    for (const cell of cells) {
      if (!byRow.has(cell.row)) byRow.set(cell.row, []);
      byRow.get(cell.row).push(cell);
    }

    for (const rowCells of byRow.values()) {
      const bench = kind === 'pew' ? this.newBench() : '';
      for (const cell of rowCells) board.set(key(cell.row, cell.col), { kind, bench, blocked: false });
    }
    return null;
  }

  resize(rows, cols) {
    if (cols !== this.blk.cols) this.dropExt();
    this.blk.rows = clamp(rows | 0, 1, MAX_ROWS);
    this.blk.ext = (this.blk.ext || []).filter(item => item[0] < this.blk.rows);
    this.blk.cols = clamp(cols | 0, 1, MAX_COLS);
    return this.removeOutside();
  }

  countOutside(rows, cols) {
    const blk = this.blk;
    const geometry = new SeatGeometry(blk.shape, blk.angle, rows, cols, blk.align, blk.aisles);
    return outsideKeys(blk.cells, geometry).length;
  }

  // ── 저장 ──

  toFloors() {
    return this.floors.map(floor => {
      const meta = { f: floor.id, shape: floor.shape, angle: floor.angle, rows: floor.rows, cols: floor.cols };
      if (floor.stage !== 'full' && floor.shape !== 'arc') meta.stage = floor.stage;
      if (meta.stage === 'custom') Object.assign(meta, { sl: floor.sl, sr: floor.sr });
      if (meta.stage === 'custom' && (floor.sy !== -STAGE_GAP || floor.sh !== STAGE_H)) Object.assign(meta, { sy: floor.sy, sh: floor.sh });
      if (floor.shape !== 'arc' && floor.rh !== CELL_H) meta.rh = floor.rh;
      if (floor.shape === 'arc' && floor.align === 'line') meta.align = 'line';
      if (floor.shape === 'arc' && floor.aisles.length) meta.aisles = floor.aisles.slice();
      if (floor.shape === 'arc' && floor.ext.length) meta.ext = floor.ext.map(item => item.slice());
      if (floor.n) meta.bn = floor.n;
      if (floor.blocks.length) {
        meta.blocks = floor.blocks.map(block => {
          const item = { b: block.b, n: block.n, shape: block.shape, angle: block.angle, rows: block.rows, cols: block.cols, x: block.x, y: block.y, rot: block.rot };
          if (block.flip) item.flip = true;
          if (block.shape !== 'arc' && block.rh !== CELL_H) item.rh = block.rh;
          if (block.shape === 'arc' && block.align === 'line') item.align = 'line';
          if (block.shape === 'arc' && block.aisles.length) item.aisles = block.aisles.slice();
          if (block.shape === 'arc' && block.ext.length) item.ext = block.ext.map(entry => entry.slice());
          return item;
        });
      }
      return meta;
    });
  }

  get usesExt() {
    return this.floors.some(floor => blocksOf(floor).some(block => block.ext && block.ext.length > 0));
  }

  get usesBlocks() {
    return this.floors.some(floor => floor.n || floor.blocks.length > 0);
  }

  toWalls() {
    return this.floors
      .filter(floor => floor.outline && floor.outline.length >= 3)
      .map(floor => ({ f: floor.id, points: floor.outline.map(point => [Math.round(point[0]), Math.round(point[1])]) }));
  }

  toItems() {
    const result = [];
    for (const floor of this.floors) {
      for (const item of floor.items) result.push({ f: floor.id, kind: item.kind, x: item.x, y: item.y, a: item.a });
    }
    return result;
  }

  toSeats() {
    const result = [];
    const benchNames = new Map();
    const manyFloors = this.floors.filter(floor => blocksOf(floor).some(block => block.cells.size > 0)).length > 1;

    this.floors.forEach((floor, position) => {
      const prefix = manyFloors ? floorName(position) + ' ' : '';
      let rowIndex = -1;
      for (const block of blocksOf(floor)) {
        const entries = [...block.cells.entries()]
          .map(([k, cell]) => {
            const [row, col] = k.split(',').map(Number);
            return { row, col, cell };
          })
          .sort((a, b) => a.row - b.row || a.col - b.col);

        let lastRow = null;
        let number = 1;

        for (const { row, col, cell } of entries) {
          if (row !== lastRow) {
            rowIndex++;
            lastRow = row;
            number = 1;
          }

          let bench = '';
          if (cell.kind === 'pew' && cell.bench) {
            if (!benchNames.has(cell.bench)) benchNames.set(cell.bench, 'b' + (benchNames.size + 1));
            bench = benchNames.get(cell.bench);
          }

          result.push({
            id: seatId(floor.id, row, col, block.b),
            r: row,
            c: col,
            f: floor.id,
            label: prefix + rowName(rowIndex) + (number++),
            blocked: cell.blocked,
            kind: cell.kind,
            bench,
            ...(cell.ds && !cell.blocked ? { ds: true } : {})
          });
        }
      }
    });

    return result;
  }
}

// ───────────── 따라 그리기(밑그림 위에 찍은 점으로 구역 맞추기) ─────────────

function circleThrough(a, b, c) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-6) return null;
  const sa = a.x * a.x + a.y * a.y;
  const sb = b.x * b.x + b.y * b.y;
  const sc = c.x * c.x + c.y * c.y;
  const x = (sa * (b.y - c.y) + sb * (c.y - a.y) + sc * (a.y - b.y)) / d;
  const y = (sa * (c.x - b.x) + sb * (a.x - c.x) + sc * (b.x - a.x)) / d;
  return { x, y, r: Math.hypot(a.x - x, a.y - y) };
}

function measureTrace(kind, points) {
  const [p1, p2] = points;
  if (kind !== 'arc') {
    const length = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (length < 1) return { error: 'short' };
    const u = { x: (p2.x - p1.x) / length, y: (p2.y - p1.y) / length };
    let v = { x: -u.y, y: u.x };
    let depth = (points[2].x - p1.x) * v.x + (points[2].y - p1.y) * v.y;
    const flip = depth < 0;
    if (flip) {
      v = { x: -v.x, y: -v.y };
      depth = -depth;
    }
    return { kind: 'grid', length, depth, u, v, flip, span: length };
  }
  const circle = circleThrough(p1, p2, points[2]);
  if (!circle || circle.r > COORD_LIMIT / 2) return { error: 'flat' };
  const at = p => Math.atan2(p.y - circle.y, p.x - circle.x);
  const a1 = at(p1);
  const mod = value => ((value % TWO_PI) + TWO_PI) % TWO_PI;
  const d13 = mod(at(points[2]) - a1);
  const ccw = mod(at(p2) - a1) < d13;
  const theta = ccw ? d13 : TWO_PI - d13;
  const mid = a1 + (ccw ? 1 : -1) * theta / 2;
  const m = { x: Math.cos(mid), y: Math.sin(mid) };
  const back = Math.hypot(points[3].x - circle.x, points[3].y - circle.y);
  return { kind: 'arc', circle, theta, m, depth: Math.max(0, back - circle.r), span: circle.r * theta };
}

function fitTrace(kind, points, seats, rows) {
  const n = clamp(seats | 0, 1, MAX_ARC_SEATS);
  rows = clamp(rows | 0, 1, MAX_ROWS);
  const m = measureTrace(kind, points);
  if (m.error) return m;
  const p1 = points[0];

  if (m.kind === 'grid') {
    const cols = Math.min(n, MAX_COLS);
    const rot = normalizeRot(Math.atan2(m.u.y, m.u.x) * 180 / Math.PI + (m.flip ? 180 : 0));
    const geo = new SeatGeometry('grid', 0, rows, cols).setPose(0, 0, rot, m.flip);
    const center = geo.toWorld(cols * CELL_W / 2, CELL_H / 2);
    const target = { x: p1.x + m.u.x * m.length / 2, y: p1.y + m.u.y * m.length / 2 };
    return { shape: 'grid', angle: 0, rows, cols, x: target.x - center.x, y: target.y - center.y, rot, flip: m.flip };
  }

  const sweep = n > 1 ? m.theta * n / (n - 1) : m.theta;
  if (sweep * 180 / Math.PI < MIN_ANGLE - 8) return { error: 'flat' };
  // 아래 훑기가 (각도, 칸 수) 를 반드시 한 번은 고른다. 여기 값은 자리만 잡아 둔 것.
  let angle = MIN_ANGLE;
  let cols = 1;
  let best = Infinity;
  for (let a = MIN_ANGLE; a <= MAX_ANGLE; a++) {
    for (let c = 1; c <= MAX_COLS; c++) {
      const geo = new SeatGeometry('arc', a, 1, c);
      const miss = Math.abs(geo.capacity(0) - n) * 1000 + Math.abs(geo.rowRadius(0) - m.circle.r);
      if (miss < best) { best = miss; angle = a; cols = c; }
    }
  }
  const rot = normalizeRot(Math.atan2(-m.m.x, m.m.y) * 180 / Math.PI);
  const turn = rot * Math.PI / 180;
  const flip = (p1.x - m.circle.x) * Math.cos(turn) + (p1.y - m.circle.y) * Math.sin(turn) > 0;
  const radius = new SeatGeometry('arc', angle, rows, cols).rowRadius(0);
  const shift = m.circle.r - radius;
  return { shape: 'arc', angle, rows, cols, x: m.circle.x + m.m.x * shift, y: m.circle.y + m.m.y * shift, rot, flip };
}

Object.assign(window.Jjim = window.Jjim || {}, { cleanRowH, cleanStageBox, STAGE_GAP, STAGE_H, measureTrace, fitTrace, CELL_W, CELL_H, MAX_ARC_SEATS, MIN_ANGLE, MAX_ANGLE, MIN_DRAW_RADIUS, FAN_ANGLE, ROUND_ANGLE, KINDS, ITEMS, ITEM_KINDS, MAX_ITEMS, MAX_WALL_POINTS, isItemKind, isPlaceableItem, normalizeKind, normalizeShape, normalizeAlign, normalizeAisles, MAX_AISLES, cleanExt, kindName, SeatGeometry, MAX_ROWS, MAX_COLS, MAX_SEATS, MAX_FLOORS, DEFAULT_ROWS, DEFAULT_COLS, floorName, rowName, seatId, LayoutDraft, blockOfSeat, blocksOf, makeBlock, cleanBlockName, normalizeRot, MAX_BLOCKS, BLOCK_NAME_MAX });
})();
