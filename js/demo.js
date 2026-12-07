(() => {
'use strict';
const { DEMO_ADMIN_KEY, t } = window.Jjim;
// 구글 없이 화면을 시험하는 가짜 좌석 예약 서버. 응답 · 오류 문구는 tools/sheet/Code.gs 와 같아야 한다.


const STORAGE_KEY = 'jjimkong.demo5';
const SCHEMA_VERSION = 1;
const SEAT_KINDS = ['chair', 'desk', 'pew', 'extra'];
const SEAT_SHAPES = ['grid', 'arc'];
const MAX_FLOORS = 9;
const MAX_NAME_LENGTH = 20;
const MAX_SEATS = 2000;
const ITEM_KINDS = ['pulpit', 'door', 'window', 'ac', 'tv', 'speaker', 'pillar'];
const MAX_ITEMS = 300;
const MAX_WALL_POINTS = 64;
const ADMIN_ACTIONS = ['saveLayout', 'saveSettings', 'forceCancel', 'holdSeat', 'nextSession'];
const OWNER_ACTIONS = ['adminInvite', 'adminRemove', 'adminDropInvites'];
const ADMIN_INVITE_DAYS = 7;
const MAX_TEAM_MEMBERS = 30;
const MAX_TEAM_INVITES = 20;
const PIN_FAIL_PER_NAME = 5;
const PIN_FAIL_SECONDS = 600;
const PIN_LOCK_STEPS = [600, 1800, 3600, 18000];
const PIN_LEVEL_SECONDS = 21600;
const HIDDEN_CHARS = /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u115F\u1160\u180E\u200B\u200E\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFEFF\uFFA0]/g;

let memory = null;

function userError(code, message) {
  const error = new Error(message);
  error.userFacing = true;
  error.code = code;
  return error;
}

function seed() {
  const rows = 8;
  const cols = 13;
  const aisle = 6;
  const blocked = { r3c3: true, r3c9: true };
  const designated = { r1c5: true, r1c7: true };
  const seats = [];

  for (let r = 0; r < rows; r++) {
    const letter = String.fromCharCode(65 + r);
    let number = 0;

    for (let c = 0; c < cols; c++) {
      if (c === aisle) continue;
      const id = `r${r}c${c}`;
      let kind = 'chair';
      let bench = '';

      if (r === 0 && c >= 1 && c <= 11) {
        kind = 'pew';
        bench = c < aisle ? 'b0L' : 'b0R';
      } else if (r === 0) {
        continue;
      } else if (r === rows - 1 && (c === 0 || c === cols - 1)) {
        kind = 'extra';
      } else if (r >= rows - 2) {
        kind = 'desk';
      }

      number++;
      seats.push({ id, r, c, f: 0, label: letter + number, blocked: blocked[id] === true, kind, bench, ...(designated[id] ? { ds: true } : {}) });
    }
  }

  const at = new Date().toISOString();

  return {
    settings: {
      room: t('찜콩 체험관 (demo)'),
      published: true,
      maxPerPerson: 1,
      showNames: true,
      session: 1,
      layoutVersion: 1,
      floors: [{ f: 0, shape: 'grid', angle: 0, rows: rows + 1, cols }]
    },
    seats,
    items: [
      { f: 0, kind: 'tv', x: 403, y: -100, a: 0 },
      { f: 0, kind: 'speaker', x: 110, y: -64, a: 0 },
      { f: 0, kind: 'speaker', x: 696, y: -64, a: 0 },
      { f: 0, kind: 'pillar', x: 403, y: 175, a: 0 },
      { f: 0, kind: 'ac', x: -16, y: 140, a: 90 },
      { f: 0, kind: 'window', x: -16, y: 270, a: 90 },
      { f: 0, kind: 'window', x: 822, y: 150, a: 90 },
      { f: 0, kind: 'window', x: 822, y: 300, a: 90 },
      { f: 0, kind: 'door', x: 37, y: 423, a: 39 },
      { f: 0, kind: 'door', x: 640, y: 466, a: 0 },
      { f: 0, kind: 'door', x: 740, y: 466, a: 0 }
    ],
    walls: [{ f: 0, points: [[-16, -100], [822, -100], [822, 466], [90, 466], [-16, 380]] }],
    reservations: [
      { seat: 'r0c2', device: 'demo-other-1', name: '김믿음', at },
      { seat: 'r2c8', device: 'demo-other-2', name: '이소망', at },
      { seat: 'r4c4', device: 'demo-other-3', name: '박사랑', at }
    ],
    past: []
  };
}

function load() {
  try {
    const text = globalThis.localStorage && globalThis.localStorage.getItem(STORAGE_KEY);
    if (text) {
      const parsed = JSON.parse(text);
      if (parsed && parsed.settings && Array.isArray(parsed.seats) && Array.isArray(parsed.reservations)) {
        if (!Array.isArray(parsed.past)) parsed.past = [];
        memory = parsed;
        return memory;
      }
    }
  } catch (e) {
  }
  if (!memory) {
    memory = seed();
    save(memory);
  }
  return memory;
}

function save(state) {
  memory = state;
  try {
    if (globalThis.localStorage) globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
  }
}

function formatTime(value) {
  const time = value ? new Date(value) : null;
  if (!time || isNaN(time.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  const offset = -time.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}T${pad(time.getHours())}:${pad(time.getMinutes())}:${pad(time.getSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

function toInt(value, fallback) {
  const number = parseInt(value, 10);
  return isNaN(number) ? fallback : number;
}

function toPositiveInt(value, fallback) {
  const number = toInt(value, fallback);
  return number < 0 ? fallback : number;
}

function tidyText(text) {
  return String(text || '').replace(HIDDEN_CHARS, '').normalize('NFC');
}

function sliceChars(text, count) {
  return Array.from(String(text || '')).slice(0, count).join('');
}

function plainName(value) {
  return String(value || '').replace(/^'/, '').trim();
}

function cleanDevice(value) {
  const text = String(value || '').trim();
  return /^[A-Za-z0-9-]{8,64}$/.test(text) ? text : '';
}

function cleanName(value) {
  const text = sliceChars(tidyText(String(value || '').replace(/[\r\n\t]/g, ' ')).trim(), MAX_NAME_LENGTH).trim();
  if (!text) throw userError('no-name', '이름을 먼저 적어 주세요.');
  return text;
}

function readMaxPerPerson(settings) {
  return clampMaxPerPerson(settings.maxPerPerson);
}

function clampMaxPerPerson(value) {
  const number = toInt(value, 1);
  return number === 0 ? 0 : Math.min(Math.max(number, 1), 20);
}

function requireDevice(device) {
  if (!device) throw userError('bad-request', '기기 정보가 없습니다. 앱을 다시 켜 주세요.');
}

function requireOpen(settings, isAdmin) {
  if (isAdmin) return;
  if (settings.published !== true) throw userError('not-published', '아직 예약을 받지 않아요.');
}

function findSeat(state, seatId) {
  const seat = state.seats.find(s => s.id === seatId);
  if (!seat) throw userError('no-seat', '배치도가 바뀌었어요. 좌석표를 새로 불러올게요.');
  if (seat.blocked) throw userError('blocked', '비워 둔 자리라 예약할 수 없어요.');
  return seat;
}

function requireSeatAllowed(seat, isAdmin) {
  if (seat.ds === true && !isAdmin) throw userError('designated', '지정석이에요. 관리자에게 문의해 주세요.');
}

function findReservation(state, seatId) {
  return state.reservations.find(r => r.seat === seatId) || null;
}

function cleanRowH(raw) {
  const rh = toInt(raw, 50);
  return rh > 0 ? Math.min(Math.max(rh, 40), 300) : 50;
}

// 아래 숫자 다듬기는 Code.gs 의 cleanBlocks · cleanFloors 와 한 줄씩 같다(범위 밖 값 · 소수도 서버와 같은 답이 나오게).
function cleanBlocks(rawBlocks) {
  if (!Array.isArray(rawBlocks)) return [];
  if (rawBlocks.length > window.Jjim.MAX_BLOCKS) throw userError('too-many', '구역은 한 층에 ' + (window.Jjim.MAX_BLOCKS + 1) + '개까지 만들 수 있습니다.');

  const used = {};
  return rawBlocks.map(raw => {
    const b = toInt(raw && raw.b, -1);
    if (b < 1 || b > 99 || used[b]) throw userError('bad-request', '구역을 읽지 못했습니다.');
    used[b] = true;
    const shape = SEAT_SHAPES.indexOf(String(raw.shape || '')) >= 0 ? String(raw.shape) : 'grid';
    const turn = Number(raw.rot);
    let rot = Number.isFinite(turn) ? Math.round(turn) % 360 : 0;
    if (rot > 180) rot -= 360;
    if (rot <= -180) rot += 360;
    const block = {
      b,
      n: window.Jjim.cleanBlockName(raw.n),
      shape,
      angle: shape === 'arc' ? Math.min(Math.max(toInt(raw.angle, 120), 30), 360) : 0,
      rows: Math.min(Math.max(toInt(raw.rows, 4), 1), 99),
      cols: Math.min(Math.max(toInt(raw.cols, 8), 1), 99),
      x: Math.min(Math.max(toInt(raw.x, 0), -20000), 20000),
      y: Math.min(Math.max(toInt(raw.y, 0), -20000), 20000),
      rot
    };
    if (raw.flip === true) block.flip = true;
    const rh = cleanRowH(raw.rh);
    if (shape === 'grid' && rh !== 50) block.rh = rh;
    if (shape === 'arc' && raw.align === 'line') block.align = 'line';
    if (shape === 'arc') {
      const aisles = window.Jjim.normalizeAisles(raw.aisles, block.angle);
      if (aisles.length) block.aisles = aisles;
      const ext = window.Jjim.cleanExt(raw.ext);
      if (ext.length) block.ext = ext;
    }
    return block;
  });
}

function cleanFloors(rawFloors) {
  if (!Array.isArray(rawFloors)) return [];
  if (rawFloors.length > MAX_FLOORS) throw userError('too-many', '층은 ' + MAX_FLOORS + '개까지 만들 수 있습니다.');

  const seen = {};
  return rawFloors.map(raw => {
    const id = toInt(raw && raw.f, -1);
    if (id < 0 || id > 99 || seen[id]) throw userError('bad-request', '층 모양을 읽지 못했습니다.');
    seen[id] = true;
    const shape = SEAT_SHAPES.indexOf(String(raw.shape || '')) >= 0 ? String(raw.shape) : 'grid';
    const floor = {
      f: id,
      shape,
      angle: shape === 'arc' ? Math.min(Math.max(toInt(raw.angle, 120), 30), 360) : 0,
      rows: Math.min(Math.max(toInt(raw.rows, 12), 1), 99),
      cols: Math.min(Math.max(toInt(raw.cols, 16), 1), 99)
    };
    if (shape === 'arc' && raw.align === 'line') floor.align = 'line';
    if (shape === 'arc') {
      const aisles = window.Jjim.normalizeAisles(raw.aisles, floor.angle);
      if (aisles.length) floor.aisles = aisles;
      const ext = window.Jjim.cleanExt(raw.ext);
      if (ext.length) floor.ext = ext;
    }
    if (shape === 'grid' && (raw.stage === 'rows' || raw.stage === 'none')) floor.stage = raw.stage;
    const rowH = cleanRowH(raw.rh);
    if (shape === 'grid' && rowH !== 50) floor.rh = rowH;
    const bn = window.Jjim.cleanBlockName(raw.bn);
    if (bn) floor.bn = bn;
    const blocks = cleanBlocks(raw.blocks);
    if (blocks.length) floor.blocks = blocks;
    if (shape === 'grid' && raw.stage === 'custom') {
      const sl = Math.min(Math.max(toInt(raw.sl, 0), -20000), 20000);
      const sr = Math.min(Math.max(toInt(raw.sr, 0), -20000), 20000);
      if (sr - sl >= 20) {
        Object.assign(floor, { stage: 'custom', sl, sr });
        if (raw.sy !== undefined && raw.sh !== undefined) {
          floor.sy = Math.min(Math.max(toInt(raw.sy, -10), -20000), 20000);
          floor.sh = Math.min(Math.max(toInt(raw.sh, 28), 10), 2000);
        }
      }
    }
    return floor;
  });
}

function layoutKey(version, seats, floors, items, walls) {
  const extra = items.length > 0 || walls.length > 0;
  const text = JSON.stringify(extra ? [seats, floors, items, walls] : [seats, floors]);
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = (Math.imul(b, 33) + code) | 0;
  }
  return version + '.' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

function readLayout(state) {
  const settings = state.settings;
  const seats = state.seats.map(s => ({ id: s.id, r: s.r, c: s.c, f: s.f, label: s.label, blocked: s.blocked, kind: s.kind, bench: s.bench, ...(s.ds === true ? { ds: true } : {}) }));
  const floors = Array.isArray(settings.floors) ? settings.floors.map(f => ({ ...f })) : [];
  const items = Array.isArray(state.items) ? state.items.map(item => ({ ...item })) : [];
  const walls = Array.isArray(state.walls) ? state.walls.map(wall => ({ f: wall.f, points: wall.points.map(p => p.slice()) })) : [];
  return { seats, floors, items, walls, key: layoutKey(toPositiveInt(settings.layoutVersion, 0), seats, floors, items, walls) };
}

function buildState(state, device, isAdmin, knownLayoutKey, isOwner) {
  const settings = state.settings;
  const published = settings.published === true;
  const result = {
    ok: true,
    admin: isAdmin,
    room: String(settings.room || ''),
    published,
    maxPerPerson: readMaxPerPerson(settings),
    canUnlimit: true,
    canAlign: true,
    canAisle: true,
    canBlocks: true,
    canRowH: true,
    canDesignated: true,
    canHold: true,
    canExt: true,
    showNames: settings.showNames !== false,
    opensAt: '',
    closesAt: '',
    isOpen: true,
    session: toPositiveInt(settings.session, 1),
    layoutVersion: toPositiveInt(settings.layoutVersion, 0),
    seats: [],
    floors: [],
    items: [],
    walls: [],
    taken: []
  };

  if (isAdmin) {
    result.canTeam = true;
    result.owner = isOwner === true;
  }
  if (isOwner) result.team = teamSummary(readTeam(state));

  if (!published && !isAdmin) return result;

  const layout = readLayout(state);
  result.layoutKey = layout.key;

  if (knownLayoutKey !== '' && knownLayoutKey === result.layoutKey) {
    result.layoutSame = true;
  } else {
    result.seats = layout.seats;
    result.floors = layout.floors;
    result.items = layout.items;
    result.walls = layout.walls;
  }

  result.taken = state.reservations.map(r => {
    const mine = device !== '' && r.device === device;
    const item = { seat: r.seat, mine };
    if (mine || isAdmin || result.showNames) item.name = r.name;
    if (isAdmin) item.at = formatTime(r.at);
    return item;
  });

  return result;
}

function reserve(state, device, rawName, seatId, isAdmin) {
  requireDevice(device);
  requireOpen(state.settings, isAdmin);

  const seat = findSeat(state, seatId);
  const name = uniqueName(state, device, cleanName(rawName));
  const existing = findReservation(state, seatId);

  if (existing) {
    if (existing.device === device) return { ok: true, seat: seat.id, name };
    throw userError('taken', '그 사이 다른 분이 먼저 잡았어요. 다른 자리를 골라 주세요.');
  }

  requireSeatAllowed(seat, isAdmin);

  const mineCount = state.reservations.filter(r => r.device === device).length;
  const max = readMaxPerPerson(state.settings);

  if (max > 0 && mineCount >= max) {
    throw userError('limit', max === 1
      ? '이미 자리를 잡으셨어요. 자리를 바꾸려면 내 자리를 먼저 누르세요.'
      : '한 사람이 ' + max + '자리까지 잡을 수 있어요.');
  }

  state.reservations.push({ seat: seat.id, device, name, at: new Date().toISOString() });
  save(state);
  return { ok: true, seat: seat.id, name };
}

function move(state, device, rawName, fromSeatId, toSeatId, isAdmin) {
  requireDevice(device);
  requireOpen(state.settings, isAdmin);

  const seat = findSeat(state, toSeatId);
  const name = uniqueName(state, device, cleanName(rawName));
  const mine = findReservation(state, fromSeatId);

  if (!mine || mine.device !== device) throw userError('not-mine', '내 자리만 바꿀 수 있어요. 좌석표를 새로 불러올게요.');
  if (fromSeatId === toSeatId) return { ok: true, seat: seat.id, name };
  requireSeatAllowed(seat, isAdmin);

  const target = findReservation(state, toSeatId);
  if (target) {
    throw target.device === device
      ? userError('already-mine', '이미 잡으신 자리예요. 좌석표를 새로 불러올게요.')
      : userError('taken', '그 사이 다른 분이 먼저 잡았어요. 다른 자리를 골라 주세요.');
  }

  mine.seat = seat.id;
  mine.name = name;
  mine.at = new Date().toISOString();
  save(state);
  return { ok: true, seat: seat.id, name };
}

function cancel(state, device, seatId) {
  requireDevice(device);
  const reservation = findReservation(state, seatId);
  if (!reservation) return { ok: true };
  if (reservation.device !== device) throw userError('not-mine', '내 자리만 취소할 수 있어요.');

  state.reservations = state.reservations.filter(r => r !== reservation);
  save(state);
  return { ok: true };
}

function rename(state, device, rawName) {
  requireDevice(device);
  const cleaned = cleanName(rawName);
  const seated = state.reservations.some(r => r.device === device);
  // 이름을 숨기는 방에서 예약 없는 기기에게 "그 이름은 이미 있다"를 알려 주지 않는다. 실제 예약 때 reserve 가 다시 겹침을 본다.
  const name = !seated && state.settings.showNames === false ? cleaned : uniqueName(state, device, cleaned);
  state.reservations.forEach(r => { if (r.device === device) r.name = name; });
  const pinNames = state.pinNames || {};
  const oldKey = Object.keys(pinNames).find(key => pinNames[key] === device);
  const pinCleared = !!oldKey && oldKey !== nameKey(name);
  if (pinCleared) {
    delete pinNames[oldKey];
    for (const other of Object.keys(state.pins || {})) if (state.pins[other] === device) delete state.pins[other];
  }
  save(state);
  return pinCleared ? { ok: true, name, pinCleared } : { ok: true, name };
}

function requirePin(pin) {
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) throw userError('bad-pin', '비밀번호는 숫자 4자리로 적어 주세요.');
}

const NAME_LETTERS = 'BCDEFGHIJKLMNOPQRSTUVWXYZ';

function nameKey(name) {
  return tidyText(plainName(name)).replace(/[\s\u200C\u200D]+/g, '').toLowerCase(); // 폭 없는 이음 문자는 이름엔 남기고(네팔어 등) 견줄 때만 뺀다
}

function uniqueName(state, device, name) {
  const taken = {};
  state.reservations.forEach(r => { if (r.device !== device) taken[nameKey(r.name)] = true; });
  const owners = state.pinNames || {};
  const used = candidate => taken[nameKey(candidate)] || (!!owners[nameKey(candidate)] && owners[nameKey(candidate)] !== device);
  if (!used(name)) return name;
  for (const letter of NAME_LETTERS) {
    const candidate = sliceChars(name, MAX_NAME_LENGTH - 1).trim() + letter;
    if (!used(candidate)) return candidate;
  }
  throw userError('name-full', '같은 이름이 너무 많아요. 이름을 조금 다르게 적어 주세요.');
}

function pinKey(name, pin) {
  return nameKey(name) + '|' + pin;
}

function pinGuard(state, name) {
  const guards = state.pinGuards = state.pinGuards || {};
  const tag = nameKey(name);
  const entry = guards[tag] || {};
  const now = Date.now();

  if (entry.lockUntil > now) {
    const error = userError('pin-locked', '틀린 횟수가 많아요. 10분 뒤에 다시 해 주세요.');
    error.retryAfter = Math.ceil((entry.lockUntil - now) / 1000);
    throw error;
  }

  const fails = entry.failUntil > now ? toInt(entry.fails, 0) : 0;
  const level = entry.levelUntil > now ? Math.max(toInt(entry.level, 0), 0) : 0;

  return {
    fail() {
      const at = Date.now();
      if (fails + 1 < PIN_FAIL_PER_NAME) {
        guards[tag] = { fails: fails + 1, failUntil: at + PIN_FAIL_SECONDS * 1000, level, levelUntil: entry.levelUntil || 0 };
      } else {
        const seconds = PIN_LOCK_STEPS[Math.min(level, PIN_LOCK_STEPS.length - 1)];
        guards[tag] = { lockUntil: at + seconds * 1000, level: level + 1, levelUntil: at + PIN_LEVEL_SECONDS * 1000 };
      }
      save(state);
    },
    clear() {
      delete guards[tag];
      save(state);
    }
  };
}

function setPin(state, device, rawName, pin) {
  requireDevice(device);
  const name = uniqueName(state, device, cleanName(rawName));
  requirePin(pin);
  const guard = state.reservations.some(r => r.device === device) ? null : pinGuard(state, name);
  state.pins = state.pins || {};
  const key = pinKey(name, pin);
  if (state.pins[key] && state.pins[key] !== device && guard) guard.fail();
  if (state.pins[key] && state.pins[key] !== device) throw userError('pin-used', '같은 이름에 같은 비밀번호를 쓰는 분이 있어요. 다른 번호를 골라 주세요.');
  for (const other of Object.keys(state.pins)) if (state.pins[other] === device) delete state.pins[other];
  state.pins[key] = device;
  state.pinNames = state.pinNames || {};
  for (const other of Object.keys(state.pinNames)) if (state.pinNames[other] === device) delete state.pinNames[other];
  state.pinNames[nameKey(name)] = device;
  save(state);
  return { ok: true, name };
}

function reclaim(state, rawName, pin) {
  const name = cleanName(rawName);
  requirePin(pin);
  const guard = pinGuard(state, name);
  const device = (state.pins || {})[pinKey(name, pin)];
  if (!device) {
    guard.fail();
    throw userError('pin-wrong', '이름이나 비밀번호가 맞지 않아요. 비밀번호를 정할 때 쓴 이름 그대로 적어 주세요.');
  }
  guard.clear();
  return { ok: true, device };
}

function cleanItems(rawItems, floors) {
  if (rawItems.length > MAX_ITEMS) throw userError('too-many', '물건은 ' + MAX_ITEMS + '개까지 그릴 수 있습니다.');
  const floorIds = {};
  floors.forEach(floor => { floorIds[floor.f] = true; });
  return rawItems.map(raw => {
    const item = Array.isArray(raw)
      ? { f: toInt(raw[0], -1), kind: String(raw[1] || ''), x: Number(raw[2]), y: Number(raw[3]), a: Number(raw[4] || 0) }
      : { f: toInt(raw && raw.f, -1), kind: String((raw && raw.kind) || ''), x: Number(raw && raw.x), y: Number(raw && raw.y), a: Number((raw && raw.a) || 0) };
    if (item.f < 0 || item.f > 99 || ITEM_KINDS.indexOf(item.kind) < 0 || (floors.length > 0 && !floorIds[item.f]) ||
      !Number.isFinite(item.x) || !Number.isFinite(item.y) || !Number.isFinite(item.a) || Math.abs(item.x) > 20000 || Math.abs(item.y) > 20000) {
      throw userError('bad-request', '배치도의 물건을 읽지 못했습니다.');
    }
    return { f: item.f, kind: item.kind, x: Math.round(item.x), y: Math.round(item.y), a: Math.round(item.a) % 360 };
  });
}

function cleanWalls(rawWalls, floors) {
  const floorIds = {};
  floors.forEach(floor => { floorIds[floor.f] = true; });
  const seen = {};
  return rawWalls.map(raw => {
    const f = toInt(Array.isArray(raw) ? raw[0] : raw && raw.f, -1);
    const rawPoints = Array.isArray(raw) ? raw[1] : raw && raw.points;
    const points = Array.isArray(rawPoints) ? rawPoints.map(p => {
      const x = Number(Array.isArray(p) ? p[0] : NaN);
      const y = Number(Array.isArray(p) ? p[1] : NaN);
      return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 20000 && Math.abs(y) <= 20000 ? [Math.round(x), Math.round(y)] : null;
    }) : [];
    if (f < 0 || f > 99 || seen[f] || (floors.length > 0 && !floorIds[f]) || points.length < 3 || points.length > MAX_WALL_POINTS || points.includes(null)) {
      throw userError('bad-request', '외벽을 읽지 못했습니다.');
    }
    seen[f] = true;
    return { f, points };
  });
}

function saveLayout(state, rawSeats, rawFloors, rawItems, rawWalls, baseKey) {
  if (!Array.isArray(rawSeats)) throw userError('bad-request', '배치도를 읽지 못했습니다.');
  if (baseKey !== undefined && baseKey !== null && String(baseKey) !== '' && String(baseKey) !== readLayout(state).key) {
    throw userError('stale', '그 사이 다른 관리자가 배치도를 고쳤습니다. 새로 불러온 뒤 다시 고쳐 주세요.');
  }
  if (rawSeats.length > MAX_SEATS) throw userError('too-many', '좌석은 ' + MAX_SEATS + '개까지 만들 수 있습니다.');

  const floors = cleanFloors(rawFloors);
  const floorIds = {};
  floors.forEach(floor => { floorIds[floor.f] = true; });

  const seen = {};
  const seats = rawSeats.map(raw => {
    if (raw === null || typeof raw !== 'object') raw = {};
    const id = String(raw.id || '').trim();
    const r = toInt(raw.r, -1);
    const c = toInt(raw.c, -1);
    const f = toInt(raw.f, 0);

    if (!/^[A-Za-z0-9_-]{1,16}$/.test(id) || r < 0 || c < 0 || r > 99 || c > 99 || f < 0 || f > 99) {
      throw userError('bad-request', '배치도에 잘못된 자리가 있습니다: ' + id);
    }
    if (seen[id]) throw userError('bad-request', '같은 좌석ID 가 두 번 있습니다: ' + id);

    seen[id] = true;
    const kind = SEAT_KINDS.indexOf(String(raw.kind || '')) >= 0 ? String(raw.kind) : 'chair';
    const bench = kind === 'pew' && /^[A-Za-z0-9_-]{1,16}$/.test(String(raw.bench || '')) ? String(raw.bench) : '';

    if (floors.length > 0 && !floorIds[f]) throw userError('bad-request', '없는 층의 자리가 있습니다: ' + id);

    const blocked = raw.blocked === true;
    return { id, r, c, f, label: sliceChars(String(raw.label || id), 12), blocked, kind, bench, ...(!blocked && (raw.ds === true || raw.ds === 1) ? { ds: true } : {}) };
  });

  const blocked = {};
  seats.forEach(s => { if (s.blocked) blocked[s.id] = true; });

  const items = Array.isArray(rawItems) ? cleanItems(rawItems, floors) : null;
  const walls = Array.isArray(rawWalls) ? cleanWalls(rawWalls, floors) : null;
  const kept = state.reservations.filter(r => seen[r.seat] && !blocked[r.seat]);
  const cancelled = state.reservations.length - kept.length;

  state.seats = seats;
  state.reservations = kept;
  state.settings.floors = floors;
  if (items) state.items = items;
  if (walls) state.walls = walls;
  state.settings.layoutVersion = toPositiveInt(state.settings.layoutVersion, 0) + 1;
  save(state);
  return { ok: true, count: seats.length, cancelled };
}

function saveSettings(state, settings) {
  const target = state.settings;
  if (settings.published !== undefined) target.published = settings.published === true;
  if (settings.maxPerPerson !== undefined) target.maxPerPerson = clampMaxPerPerson(settings.maxPerPerson);
  if (settings.showNames !== undefined) target.showNames = settings.showNames === true;
  if (settings.room !== undefined) target.room = String(settings.room).trim().slice(0, 40);
  save(state);
  return { ok: true };
}

function forceCancel(state, seatId, expectedName) {
  const reservation = findReservation(state, seatId);

  if (reservation && expectedName !== undefined && expectedName !== null
      && plainName(reservation.name) !== plainName(expectedName)) {
    throw userError('changed', '그 사이 예약한 분이 바뀌었어요. 좌석표를 새로 불러올게요.');
  }

  if (reservation) {
    state.reservations = state.reservations.filter(r => r !== reservation);
    save(state);
  }
  return { ok: true };
}

function holdSeat(state, seatId, rawName) {
  const seat = findSeat(state, seatId);
  if (seat.ds !== true) throw userError('not-designated', '지정석만 이름으로 예약할 수 있어요.');
  const name = cleanName(rawName);
  if (findReservation(state, seatId)) throw userError('taken', '그 사이 다른 분이 먼저 잡았어요. 다른 자리를 골라 주세요.');
  state.reservations.push({ seat: seat.id, device: 'held-' + newKey().slice(0, 16), name, at: new Date().toISOString() });
  save(state);
  return { ok: true, seat: seat.id, name };
}

function nextSession(state, expect) {
  const session = toPositiveInt(state.settings.session, 1);
  if (expect !== undefined && expect !== null && Number(expect) !== session) {
    return { ok: true, skipped: true, session, moved: 0 };
  }
  const moved = state.reservations.length;
  const now = new Date().toISOString();

  state.reservations.forEach(r => state.past.push({ session, seat: r.seat, name: r.name, at: r.at, movedAt: now }));
  state.reservations = [];
  state.settings.session = session + 1;
  save(state);
  return { ok: true, session: session + 1, moved };
}

function newKey() {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function readTeam(state) {
  const team = state.team && typeof state.team === 'object' ? state.team : {};
  const now = Date.now();
  return {
    members: Array.isArray(team.members) ? team.members.filter(m => m && typeof m.key === 'string' && m.key) : [],
    invites: Array.isArray(team.invites) ? team.invites.filter(i => i && typeof i.token === 'string' && Number(i.expires) > now) : []
  };
}

function teamSummary(team) {
  return {
    members: team.members.map(member => ({ id: String(member.id || ''), name: String(member.name || ''), joined: String(member.joined || '') })),
    invites: team.invites.length
  };
}

function findTeamMember(state, key) {
  if (typeof key !== 'string' || key.length < 20) return null;
  return readTeam(state).members.find(member => member.key === key) || null;
}

function teamFull() {
  return userError('too-many', '함께 관리하는 사람은 {n}명까지예요. 안 쓰는 관리자를 먼저 빼 주세요.'.replace('{n}', MAX_TEAM_MEMBERS));
}

function adminInvite(state) {
  const team = readTeam(state);
  if (team.members.length >= MAX_TEAM_MEMBERS) throw teamFull();
  if (team.invites.length >= MAX_TEAM_INVITES) team.invites.shift();
  const token = newKey();
  const expires = Date.now() + ADMIN_INVITE_DAYS * 24 * 60 * 60 * 1000;
  team.invites.push({ token, expires });
  state.team = team;
  save(state);
  return { ok: true, token, expires: new Date(expires).toISOString(), team: teamSummary(team) };
}

function adminJoin(state, device, rawInvite, rawName) {
  requireDevice(device);
  const token = String(rawInvite || '');
  const name = cleanName(rawName);
  const team = readTeam(state);
  const index = team.invites.findIndex(invite => invite.token === token);
  if (!token || index < 0) throw userError('invite-used', '이 관리자 초대 링크는 이미 쓰였거나 기한이 지났어요. 시트 주인 관리자에게 새 링크를 받아 주세요.');
  if (team.members.length >= MAX_TEAM_MEMBERS) throw teamFull();
  team.invites.splice(index, 1);
  const member = { id: newKey().slice(0, 12), key: newKey(), name, joined: new Date().toISOString() };
  team.members.push(member);
  state.team = team;
  save(state);
  return { ok: true, adminKey: member.key };
}

function adminRemove(state, id) {
  const team = readTeam(state);
  team.members = team.members.filter(member => !(id && member.id === id));
  state.team = team;
  save(state);
  return { ok: true, team: teamSummary(team) };
}

function adminDropInvites(state) {
  const team = readTeam(state);
  team.invites = [];
  state.team = team;
  save(state);
  return { ok: true, team: teamSummary(team) };
}

function handle(request) {
  const state = load();
  const action = String(request.action || '');
  const device = cleanDevice(request.device);
  const isOwner = typeof request.admin === 'string' && request.admin === DEMO_ADMIN_KEY;
  const isAdmin = isOwner || !!findTeamMember(state, request.admin);

  switch (action) {
    case 'state': return buildState(state, device, isAdmin, String(request.layoutKey || ''), isOwner);
    case 'adminJoin': return adminJoin(state, device, request.invite, request.name);
    case 'reserve': return reserve(state, device, request.name, String(request.seat || ''), isAdmin);
    case 'move': return move(state, device, request.name, String(request.from || ''), String(request.seat || ''), isAdmin);
    case 'cancel': return cancel(state, device, String(request.seat || ''));
    case 'rename': return rename(state, device, request.name);
    case 'setPin': return setPin(state, device, request.name, request.pin);
    case 'reclaim': return reclaim(state, request.name, request.pin);
  }

  if (OWNER_ACTIONS.indexOf(action) >= 0) {
    if (!isOwner) throw userError('not-owner', '관리자 초대 · 빼기는 시트 주인 관리자만 할 수 있어요.');
    if (action === 'adminInvite') return adminInvite(state);
    if (action === 'adminRemove') return adminRemove(state, String(request.id || ''));
    return adminDropInvites(state);
  }

  if (ADMIN_ACTIONS.indexOf(action) < 0) throw userError('bad-action', '모르는 요청입니다. 앱을 최신 판으로 올려 주세요.');
  if (!isAdmin) throw userError('not-admin', '관리자만 할 수 있습니다. 관리자 QR 로 다시 연결해 주세요.');

  switch (action) {
    case 'saveLayout': return saveLayout(state, request.seats, request.floors, request.items, request.walls, request.baseKey);
    case 'saveSettings': return saveSettings(state, request.settings || {});
    case 'forceCancel': return forceCancel(state, String(request.seat || ''), request.name);
    case 'holdSeat': return holdSeat(state, String(request.seat || ''), request.name);
    case 'nextSession': return nextSession(state, request.expect);
  }

  throw userError('bad-action', '모르는 요청입니다. 앱을 최신 판으로 올려 주세요.');
}

function handleDemo(body) {
  let result;
  try {
    result = body && typeof body === 'object'
      ? handle(body)
      : { ok: false, error: 'bad-request', message: '요청을 읽지 못했습니다.' };
  } catch (error) {
    result = error && error.userFacing
      ? Object.assign({ ok: false, error: error.code, message: error.message }, error.retryAfter > 0 ? { retryAfter: error.retryAfter } : {})
      : { ok: false, error: 'server', message: '서버에서 문제가 생겼습니다. 잠시 뒤 다시 해 주세요.' };
  }
  result.schema = SCHEMA_VERSION;
  return result;
}
Object.assign(window.Jjim = window.Jjim || {}, { handleDemo });
})();
