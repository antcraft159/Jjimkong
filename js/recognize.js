(() => {
'use strict';
const { SeatGeometry, CELL_W, CELL_H, MIN_ANGLE, MAX_ANGLE, MAX_ROWS, MAX_COLS, MAX_SEATS, MAX_BLOCKS } = window.Jjim;

const median = list => {
  if (!list.length) return 0;
  const sorted = list.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const TWO_PI = Math.PI * 2;
const wrap = a => ((a + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;

function background(data, width, height) {
  const r = [], g = [], b = [];
  const take = (x, y) => {
    const i = (y * width + x) * 4;
    r.push(data[i]); g.push(data[i + 1]); b.push(data[i + 2]);
  };
  const step = Math.max(1, Math.floor((width + height) / 400));
  for (let x = 0; x < width; x += step) { take(x, 0); take(x, height - 1); }
  for (let y = 0; y < height; y += step) { take(0, y); take(width - 1, y); }
  return [median(r), median(g), median(b)];
}

function components(data, width, height) {
  const [br, bg, bb] = background(data, width, height);
  const n = width * height;
  const mask = new Uint8Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const dr = data[i] - br, dg = data[i + 1] - bg, db = data[i + 2] - bb;
    if (dr * dr + dg * dg + db * db > 60 * 60) mask[p] = 1;
  }
  const label = new Int32Array(n);
  const stack = new Int32Array(n);
  const found = [];
  for (let start = 0; start < n; start++) {
    if (!mask[start] || label[start]) continue;
    const id = found.length + 1;
    let top = 0;
    stack[top++] = start;
    label[start] = id;
    let area = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    let minX = width, minY = height, maxX = 0, maxY = 0;
    while (top) {
      const p = stack[--top];
      const x = p % width, y = (p - x) / width;
      area++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x > 0 && mask[p - 1] && !label[p - 1]) { label[p - 1] = id; stack[top++] = p - 1; }
      if (x < width - 1 && mask[p + 1] && !label[p + 1]) { label[p + 1] = id; stack[top++] = p + 1; }
      if (y > 0 && mask[p - width] && !label[p - width]) { label[p - width] = id; stack[top++] = p - width; }
      if (y < height - 1 && mask[p + width] && !label[p + width]) { label[p + width] = id; stack[top++] = p + width; }
    }
    const x = sx / area, y = sy / area;
    const cxx = sxx / area - x * x + 1 / 12, cyy = syy / area - y * y + 1 / 12, cxy = sxy / area - x * y;
    const tr = (cxx + cyy) / 2, det = Math.sqrt(Math.max(0, ((cxx - cyy) / 2) ** 2 + cxy * cxy));
    const l1 = tr + det, l2 = Math.max(1e-6, tr - det);
    const long = Math.sqrt(12 * l1), short = Math.sqrt(12 * l2);
    found.push({ x, y, area, long, short, theta: 0.5 * Math.atan2(2 * cxy, cxx - cyy), minX, minY, maxX, maxY, bw: maxX - minX + 1, bh: maxY - minY + 1 });
  }
  return found;
}

function findSeats(data, width, height) {
  const all = components(data, width, height);
  const blobs = all.filter(c =>
    c.area >= 12 && c.long / c.short <= 3.5 && c.area / (c.long * c.short) >= 0.62 && c.area / (c.long * c.short) <= 1.35);
  if (blobs.length < 4) return { seats: [], all };
  const typical = median(blobs.map(c => c.area));
  const single = blobs.filter(c => c.area > typical * 0.6 && c.area < typical * 1.5);
  const long = median(single.map(c => c.long));
  const short = median(single.map(c => c.short));
  const near = (value, base) => value > base * 0.72 && value < base * 1.4;
  const seats = [];
  for (const c of blobs) {
    const parts = Math.round(c.long / long);
    if (!near(c.short, short) || parts < 1 || parts > 3 || !near(c.long / parts, long)) continue;
    c.seat = true;
    if (parts === 1) {
      seats.push({ x: c.x, y: c.y, theta: c.theta, el: c.long / c.short });
      continue;
    }
    const ux = Math.cos(c.theta), uy = Math.sin(c.theta);
    for (let i = 0; i < parts; i++) {
      const at = (i + 0.5 - parts / 2) * c.long / parts;
      seats.push({ x: c.x + ux * at, y: c.y + uy * at, theta: c.theta, el: 1 });
    }
  }
  return { seats, all };
}

function nearestDistances(seats) {
  return seats.map((a, i) => {
    let best = Infinity;
    seats.forEach((b, j) => {
      if (i !== j) best = Math.min(best, Math.hypot(a.x - b.x, a.y - b.y));
    });
    return best;
  });
}

function clusters(seats, pitch) {
  const parent = seats.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const reach = pitch * 1.55;
  for (let i = 0; i < seats.length; i++) {
    for (let j = i + 1; j < seats.length; j++) {
      if (Math.hypot(seats[i].x - seats[j].x, seats[i].y - seats[j].y) < reach) parent[find(i)] = find(j);
    }
  }
  const groups = new Map();
  seats.forEach((seat, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(seat);
  });
  return [...groups.values()].filter(group => group.length >= 6);
}

function tangents(group, pitch) {
  const useShape = group.filter(s => s.el > 1.2).length >= group.length * 0.6;
  return group.map(seat => {
    if (useShape) return { x: Math.cos(seat.theta), y: Math.sin(seat.theta) };
    let best = null, dist = Infinity;
    for (const other of group) {
      if (other === seat) continue;
      const d = Math.hypot(other.x - seat.x, other.y - seat.y);
      if (d < dist) { dist = d; best = other; }
    }
    if (!best || dist > pitch * 1.5) return null;
    return { x: (best.x - seat.x) / dist, y: (best.y - seat.y) / dist };
  });
}

function mainDirection(dirs) {
  let c = 0, s = 0;
  for (const d of dirs) {
    if (!d) continue;
    const a = 2 * Math.atan2(d.y, d.x);
    c += Math.cos(a); s += Math.sin(a);
  }
  let angle = Math.atan2(s, c) / 2;
  if (angle > Math.PI / 2) angle -= Math.PI;
  if (angle <= -Math.PI / 2) angle += Math.PI;
  return angle;
}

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
  if (small < used * 0.004) return null;
  return { x: (d * ex - b * ey) / det, y: (a * ey - b * ex) / det };
}

function refineCenter(group, pitch, start) {
  const pairs = [];
  const reach = pitch * 2.5;
  for (let i = 0; i < group.length; i++) {
    for (let j = i + 1; j < group.length; j++) {
      if (Math.hypot(group[i].x - group[j].x, group[i].y - group[j].y) < reach) pairs.push([group[i], group[j]]);
    }
  }
  const sigma2 = 2 * (pitch * 0.12) ** 2;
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
  for (let step = pitch * 2; step > 0.05; step /= 2) {
    let moved = true;
    for (let guard = 0; moved && guard < 40; guard++) {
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

function rowSpread(rows, values) {
  let sum = 0, n = 0;
  for (const row of rows) {
    const mean = row.reduce((t, i) => t + values[i], 0) / row.length;
    for (const i of row) { sum += (values[i] - mean) ** 2; n++; }
  }
  return Math.sqrt(sum / Math.max(1, n));
}

function asGrid(group, dirs, pitch) {
  const angle = mainDirection(dirs);
  const u = { x: Math.cos(angle), y: Math.sin(angle) };
  const v = { x: -u.y, y: u.x };
  const us = group.map(s => s.x * u.x + s.y * u.y);
  const vs = group.map(s => s.x * v.x + s.y * v.y);
  const rows = splitRows(vs, pitch * 0.42);
  const steps = [];
  for (const row of rows) {
    const line = row.map(i => us[i]).sort((a, b) => a - b);
    for (let k = 1; k < line.length; k++) if (line[k] - line[k - 1] < pitch * 1.4) steps.push(line[k] - line[k - 1]);
  }
  const step = median(steps) || pitch;
  return { kind: 'grid', group, angle, u, v, us, vs, rows, step, spread: rowSpread(rows, vs) };
}

function asArc(group, dirs, pitch, start) {
  if (!start) return null;
  const center = refineCenter(group, pitch, start);
  const rs = group.map(s => Math.hypot(s.x - center.x, s.y - center.y));
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
  let mx = 0, my = 0;
  group.forEach((s, i) => { mx += (s.x - center.x) / rs[i]; my += (s.y - center.y) / rs[i]; });
  const full = Math.hypot(mx, my) < group.length * 0.15;
  if (full) { mx = 0; my = 1; }
  const ml = Math.hypot(mx, my);
  const m = { x: mx / ml, y: my / ml };
  const side = { x: m.y, y: -m.x };
  const phis = group.map(s => Math.atan2((s.x - center.x) * side.x + (s.y - center.y) * side.y, (s.x - center.x) * m.x + (s.y - center.y) * m.y));
  const span = Math.max(...phis) - Math.min(...phis);
  if (!full && (span < 15 * Math.PI / 180 || mean > pitch * 60)) return null;
  const rows = splitRows(rs, pitch * 0.42);
  return { kind: 'arc', group, center, m, side, rs, phis, rows, full, spread: rowSpread(rows, rs) };
}

function analyze(group, pitch) {
  const dirs = tangents(group, pitch);
  const grid = asGrid(group, dirs, pitch);
  const arc = asArc(group, dirs, pitch, centerOf(group, dirs));
  if (arc && arc.spread < grid.spread * 0.8) return arc;
  return grid;
}

function mergeArcs(found, pitch) {
  const out = [];
  for (const item of found) {
    if (item.kind !== 'arc') { out.push(item); continue; }
    const mate = out.find(other => other.kind === 'arc' &&
      Math.hypot(other.center.x - item.center.x, other.center.y - item.center.y) < Math.min(...other.rs, ...item.rs) * 0.25);
    if (!mate) { out.push(item); continue; }
    const group = mate.group.concat(item.group);
    const dirs = tangents(group, pitch);
    const merged = asArc(group, dirs, pitch, centerOf(group, dirs) || mate.center);
    if (merged) out[out.indexOf(mate)] = merged;
    else out.push(item);
  }
  return out;
}

function trimRows(item) {
  const mid = row => row.reduce((t, i) => t + item.vs[i], 0) / row.length;
  const size = median(item.rows.map(row => row.length));
  const gaps = item.rows.slice(1).map((row, i) => mid(row) - mid(item.rows[i]));
  const gap = median(gaps);
  const odd = (row, next) => row.length <= size * 0.34 && Math.abs(Math.abs(mid(row) - mid(next)) - gap) > gap * 0.3;
  while (item.rows.length > 2 && odd(item.rows[0], item.rows[1])) item.rows.shift();
  while (item.rows.length > 2 && odd(item.rows[item.rows.length - 1], item.rows[item.rows.length - 2])) item.rows.pop();
}

function gridSpec(item, k, exact) {
  trimRows(item);
  const minU = Math.min(...item.rows.flat().map(i => item.us[i]));
  const count = Math.min(item.rows.length, MAX_ROWS);
  const centers = item.rows.map(row => row.reduce((t, i) => t + item.vs[i], 0) / row.length);
  const gap = count > 1 ? (centers[count - 1] - centers[0]) / (count - 1) : 0;
  const rh = exact && count > 1 ? clamp(Math.round(gap * k), 40, 300) : CELL_H;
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
  const vFirst = centers[0];
  const vLast = centers[count - 1];
  const uc = minU + (cols - 1) * item.step / 2;
  const vc = (vFirst + vLast) / 2;
  return {
    shape: 'grid', angle: 0, rows, cols, aisles: [], cells, rh,
    rot: item.angle * 180 / Math.PI,
    imageCenter: { x: item.u.x * uc + item.v.x * vc, y: item.u.y * uc + item.v.y * vc },
    localCenter: { x: cols * CELL_W / 2, y: rows * rh / 2 },
    rowPitch: gap,
    count: item.group.length
  };
}

function matchRow(slots, phis) {
  const used = new Set();
  const pairs = [];
  let error = 0, shift = 0;
  const residuals = [];
  for (const phi of phis.slice().sort((a, b) => a - b)) {
    let best = -1, gap = Infinity;
    slots.forEach((s, c) => {
      if (used.has(c)) return;
      const d = Math.abs(wrap(s - phi));
      if (d < gap) { gap = d; best = c; }
    });
    if (best < 0) continue;
    used.add(best);
    pairs.push(best);
    error += gap;
    const res = wrap(phi - slots[best]);
    shift += res;
    residuals.push(res);
  }
  const mean = pairs.length ? shift / pairs.length : 0;
  return { pairs, error, shift: mean, turned: residuals.reduce((t, r) => t + Math.abs(r - mean), 0) };
}

function rowPitch(phis, fallback) {
  const sorted = phis.slice().sort((a, b) => a - b);
  const gaps = sorted.slice(1).map((p, k) => p - sorted[k]);
  const normal = median(gaps);
  return median(gaps.filter(g => g < normal * 1.5)) || fallback;
}

function unionFind(n) {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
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

function arcSections(item, pitch) {
  const n = item.group.length;
  if (item.full) return [item.rows];
  const seats = item.group;
  const chainsUf = unionFind(n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(item.rs[i] - item.rs[j]) < pitch * 0.35 &&
        Math.hypot(seats[i].x - seats[j].x, seats[i].y - seats[j].y) < pitch * 1.45) chainsUf.join(i, j);
    }
  }
  const chains = groupsOf(n, chainsUf.find).map(list => {
    const phis = list.map(i => item.phis[i]);
    return { list, r: list.reduce((t, i) => t + item.rs[i], 0) / list.length, lo: Math.min(...phis), hi: Math.max(...phis) };
  });
  const radial = median(chains.map(a => {
    let best = Infinity;
    for (const b of chains) {
      const d = b.r - a.r;
      if (d > pitch * 0.35 && Math.min(a.hi, b.hi) > Math.max(a.lo, b.lo)) best = Math.min(best, d);
    }
    return best;
  }).filter(Number.isFinite)) || pitch;
  const sectionUf = unionFind(chains.length);
  chains.forEach((a, i) => chains.forEach((b, j) => {
    if (j <= i || Math.abs(a.r - b.r) > radial * 1.5) return;
    const overlap = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
    const width = Math.min(a.hi - a.lo, b.hi - b.lo);
    if (overlap > Math.max(width * 0.5, 0)) sectionUf.join(i, j);
  }));
  const sections = groupsOf(chains.length, sectionUf.find).map(ids => {
    const sorted = ids.map(i => chains[i]).sort((a, b) => a.r - b.r);
    const rows = [];
    for (const chain of sorted) {
      const last = rows[rows.length - 1];
      if (last && chain.r - last.r < pitch * 0.35) {
        last.list = last.list.concat(chain.list);
      } else {
        rows.push({ r: chain.r, list: chain.list.slice() });
      }
    }
    return rows.map(row => row.list);
  });
  const total = sections.reduce((t, s) => t + s.flat().length, 0);
  const big = sections.filter(s => s.flat().length >= Math.max(6, total * 0.05));
  if (big.length === 0) return [item.rows];
  for (const small of sections.filter(s => !big.includes(s))) {
    for (const list of small) {
      for (const i of list) {
        let target = big[0], targetRow = 0, best = Infinity;
        big.forEach(sec => sec.forEach((row, r) => {
          const rr = row.reduce((t, j) => t + item.rs[j], 0) / row.length;
          const d = Math.abs(rr - item.rs[i]) + Math.min(...row.map(j => Math.abs(item.phis[j] - item.phis[i]))) * item.rs[i];
          if (d < best) { best = d; target = sec; targetRow = r; }
        }));
        if (Math.abs(target[targetRow].reduce((t, j) => t + item.rs[j], 0) / target[targetRow].length - item.rs[i]) < pitch * 0.35) target[targetRow].push(i);
      }
    }
  }
  return big;
}

function arcSpec(item, rows, k) {
  rows = rows.slice(0, MAX_ROWS);
  let center = 0;
  const all = rows.flat().map(i => item.phis[i]);
  if (!item.full) center = (Math.max(...all) + Math.min(...all)) / 2;
  const cos = Math.cos(center), sin = Math.sin(center);
  const m = { x: item.m.x * cos + item.side.x * sin, y: item.m.y * cos + item.side.y * sin };
  const phis = rows.map(row => row.map(i => wrap(item.phis[i] - center)));
  const radii = rows.map(row => row.reduce((t, i) => t + item.rs[i], 0) / row.length);
  const pitch = rowPitch(phis[0], 0.1);

  const steps = [0];
  for (let i = 1; i < rows.length; i++) steps.push(Math.max(steps[i - 1] + 1, Math.round(k * (radii[i] - radii[0]) / CELL_H)));
  if (steps[steps.length - 1] >= MAX_ROWS) {
    const squeeze = (MAX_ROWS - 1) / steps[steps.length - 1];
    for (let i = 1; i < steps.length; i++) steps[i] = Math.max(steps[i - 1] + 1, Math.round(steps[i] * squeeze));
  }
  const span = steps[steps.length - 1];
  let width = 0;
  phis.forEach(list => { width = Math.max(width, 2 * Math.max(...list.map(Math.abs)) + rowPitch(list, pitch)); });
  const target = k * radii[0];
  const full = item.full || width > TWO_PI * 0.92;
  const low = full ? MAX_ANGLE : clamp(Math.ceil(width * 0.97 * 180 / Math.PI), MIN_ANGLE, MAX_ANGLE);
  const high = full ? MAX_ANGLE : Math.min(MAX_ANGLE, low + 30);

  let best = null;
  for (let angle = low; angle <= high; angle++) {
    const sweep = angle * Math.PI / 180;
    const first = clamp(Math.ceil((target - MAX_COLS * CELL_W / sweep) / CELL_H - 0.5), 0, MAX_ROWS - 1 - span);
    for (let start = first; start <= Math.min(MAX_ROWS - 1 - span, first + 1); start++) {
      const guess = Math.round((target - (start + 0.5) * CELL_H) * sweep / CELL_W);
      for (let cols = Math.max(1, guess - 2); cols <= Math.min(MAX_COLS, guess + 2); cols++) {
        const geo = new SeatGeometry('arc', angle, start + span + 1, cols);
        let matched = 0, error = 0;
        const cells = [];
        rows.forEach((_, i) => {
          const r = start + steps[i];
          const slots = [];
          for (let c = 0; c < geo.capacity(r); c++) slots.push(geo.angleOf(r, c));
          const got = matchRow(slots, phis[i]);
          matched += got.pairs.length;
          error += got.error / (CELL_W / geo.rowRadius(r));
          for (const c of got.pairs) cells.push([r, c]);
        });
        const score = matched * 100 - error * 10 - Math.abs(geo.rowRadius(start) - target) / CELL_W - (angle - low) * 0.01 - start;
        if (!best || score > best.score) best = { score, angle, cols, start, geo, cells };
      }
    }
  }
  return {
    shape: 'arc', angle: best.angle, rows: best.start + span + 1, cols: best.cols, aisles: [], cells: best.cells,
    rot: Math.atan2(-m.x, m.y) * 180 / Math.PI,
    ring: { x: item.center.x, y: item.center.y, r: radii[0] },
    local: { x: 0, y: best.geo.rowRadius(best.start) },
    rowPitch: rows.length > 1 ? (radii[rows.length - 1] - radii[0]) / (rows.length - 1) : 0
  };
}

function rowAisles(phis, pitch) {
  const sorted = phis.slice().sort((a, b) => a - b);
  const out = [];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] > pitch * 1.3) out.push(Math.round((sorted[i] + sorted[i - 1]) / 2 * 180 / Math.PI * 2) / 2);
  }
  return out;
}

function rowBlock(phis, pitch) {
  const target = CELL_W / pitch;
  const spread = Math.max(...phis.map(Math.abs));
  const full = 2 * spread + pitch > TWO_PI * 0.92;
  const aisles = full ? [] : rowAisles(phis, pitch);
  const low = full ? MAX_ANGLE : clamp(Math.ceil((2 * spread + pitch * 0.9) * 180 / Math.PI), MIN_ANGLE, MAX_ANGLE);
  const high = full ? MAX_ANGLE : Math.min(MAX_ANGLE, low + 30);
  let best = null;
  for (let angle = low; angle <= high; angle++) {
    const sweep = angle * Math.PI / 180;
    const first = clamp(Math.ceil((target - MAX_COLS * CELL_W / sweep) / CELL_H - 0.5), 0, MAX_ROWS - 1);
    for (let row = first; row <= Math.min(MAX_ROWS - 1, first + 1); row++) {
      const guess = Math.round((target - (row + 0.5) * CELL_H) * sweep / CELL_W);
      for (let cols = Math.max(1, guess - 2); cols <= Math.min(MAX_COLS, guess + 2); cols++) {
        for (const list of aisles.length ? [aisles, []] : [[]]) {
          const geo = new SeatGeometry('arc', angle, row + 1, cols, 'fill', list);
          const slots = [];
          for (let c = 0; c < geo.capacity(row); c++) slots.push(geo.angleOf(row, c));
          const m = matchRow(slots, phis);
          const unit = CELL_W / geo.rowRadius(row);
          const score = m.pairs.length * 100 - m.turned / unit * 10 - Math.abs(geo.rowRadius(row) - target) / CELL_W - (angle - low) * 0.01 - row;
          if (!best || score > best.score) best = { score, angle, cols, row, geo, pairs: m.pairs, shift: m.shift };
        }
      }
    }
  }
  return best;
}

function arcRowSpecs(item, rows) {
  rows = rows.slice(0, MAX_ROWS);
  let center = 0;
  const all = rows.flat().map(i => item.phis[i]);
  if (!item.full) center = (Math.max(...all) + Math.min(...all)) / 2;
  const cos = Math.cos(center), sin = Math.sin(center);
  const m = { x: item.m.x * cos + item.side.x * sin, y: item.m.y * cos + item.side.y * sin };
  const first = rowPitch(rows[0].map(i => item.phis[i]), 0.1);
  let lastRadius = 0;
  return rows.map((row, r) => {
    const phis = row.map(i => wrap(item.phis[i] - center));
    const radius = row.reduce((t, i) => t + item.rs[i], 0) / row.length;
    const best = rowBlock(phis, rowPitch(phis, first));
    const c2 = Math.cos(best.shift), s2 = Math.sin(best.shift);
    const turned = { x: m.x * c2 + m.y * s2, y: m.y * c2 - m.x * s2 };
    const spec = {
      shape: 'arc', angle: best.angle, rows: best.row + 1, cols: best.cols, aisles: best.geo.aisles,
      cells: best.pairs.map(c => [best.row, c]),
      rot: Math.atan2(-turned.x, turned.y) * 180 / Math.PI,
      ring: { x: item.center.x, y: item.center.y, r: radius },
      local: { x: 0, y: best.geo.rowRadius(best.row) },
      rowPitch: r > 0 ? radius - lastRadius : 0
    };
    lastRadius = radius;
    return spec;
  });
}

function arcStep(item, rows) {
  const r0 = rows[0].reduce((t, i) => t + item.rs[i], 0) / rows[0].length;
  return rowPitch(rows[0].map(i => item.phis[i]), 0) * r0;
}

function findStage(all, base, O, k, width, spread) {
  const depth = base.rows * (base.rh || CELL_H);
  let best = null;
  for (const c of all) {
    if (c.seat) continue;
    const left = (c.minX - O.x) * k, right = (c.maxX + 1 - O.x) * k;
    const top = (c.minY - O.y) * k, bottom = (c.maxY + 1 - O.y) * k;
    if (right - left < CELL_W * 2 || bottom - top < 16 || c.bw > width * 0.9) continue;
    if (bottom > CELL_H * 0.2 || bottom < -Math.max(depth, CELL_H * 8)) continue;
    const middle = (left + right) / 2;
    if (middle < spread.left || middle > spread.right) continue;
    if (!best || bottom > best.bottom) best = { left, right, top, bottom };
  }
  if (!best) return null;
  const round = v => Math.round(v);
  return { left: round(best.left), right: round(best.right), top: round(best.top), bottom: round(Math.min(best.bottom, -2)) };
}

function recognize(data, width, height, opts = {}) {
  const exact = opts.rowH !== false;
  const { seats, all } = findSeats(data, width, height);
  if (seats.length < 6) return { error: 'none', seats: seats.length };
  const pitch = median(nearestDistances(seats));
  if (!(pitch > 2)) return { error: 'none', seats: seats.length };
  const found = mergeArcs(clusters(seats, pitch).map(group => analyze(group, pitch)), pitch);
  const parts = [];
  for (const item of found) {
    if (item.kind === 'grid') parts.push({ item, size: item.group.length, step: item.step });
    else for (const rows of arcSections(item, pitch)) parts.push({ item, rows, size: rows.flat().length, step: arcStep(item, rows) });
  }
  const counted = parts.reduce((t, p) => t + p.size, 0);
  for (let i = parts.length - 1; i >= 0; i--) if (parts[i].size < Math.max(6, counted * 0.03)) parts.splice(i, 1);
  if (!parts.length) return { error: 'none', seats: seats.length };
  parts.sort((a, b) => b.size - a.size);
  parts.splice(MAX_BLOCKS + 1);
  const k = CELL_W / (median(parts.map(p => p.step).filter(s => s > 0)) || pitch);

  let room = MAX_BLOCKS + 1 - parts.length;
  const groups = parts.map(part => {
    if (part.item.kind === 'grid') {
      const spec = gridSpec(part.item, k, exact);
      return [{ ...spec, anchor: spec.imageCenter, local: spec.localCenter }];
    }
    const extra = Math.min(part.rows.length, MAX_ROWS) - 1;
    if (extra > 0 && extra <= room) {
      room -= extra;
      return arcRowSpecs(part.item, part.rows);
    }
    return [arcSpec(part.item, part.rows, k)];
  });

  const snap = rot => Math.abs(rot) <= 4;
  let baseIndex = groups.findIndex(group => snap(group[0].rot));
  if (baseIndex < 0) baseIndex = 0;
  const [baseGroup] = groups.splice(baseIndex, 1);
  const placeX = spec => (spec.ring ? spec.ring.x : spec.anchor.x);
  groups.sort((a, b) => placeX(a[0]) - placeX(b[0]));
  const specs = baseGroup.concat(groups.flat());
  const baseSpec = specs[0];
  baseSpec.rot = 0;
  for (const spec of specs) {
    spec.rot = Math.round(spec.rot);
    if (!spec.ring && Math.abs(spec.rot) <= 1) spec.rot = 0;
    if (!spec.ring) continue;
    const a = spec.rot * Math.PI / 180;
    spec.anchor = { x: spec.ring.x - Math.sin(a) * spec.ring.r, y: spec.ring.y + Math.cos(a) * spec.ring.r };
  }

  const turn = (deg, p) => {
    const a = deg * Math.PI / 180;
    return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
  };
  const O = { x: baseSpec.anchor.x - baseSpec.local.x / k, y: baseSpec.anchor.y - baseSpec.local.y / k };
  const blocks = specs.map((spec, i) => {
    const off = turn(spec.rot, spec.local);
    return {
      shape: spec.shape, angle: spec.angle, rows: spec.rows, cols: spec.cols, aisles: spec.aisles, cells: spec.cells,
      x: i === 0 ? 0 : Math.round((spec.anchor.x - O.x) * k - off.x),
      y: i === 0 ? 0 : Math.round((spec.anchor.y - O.y) * k - off.y),
      rot: i === 0 ? 0 : Math.round(spec.rot),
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
  const xs = seats.map(s => (s.x - O.x) * k);
  const stage = blocks[0].shape === 'grid' ? findStage(all, blocks[0], O, k, width, { left: Math.min(...xs), right: Math.max(...xs) }) : null;
  return {
    blocks, stage, seats, found: seats.length, placed: total,
    underlay: { x: Math.round(-O.x * k), y: Math.round(-O.y * k), w: Math.round(width * k), h: Math.round(height * k), rp: rowPitches.length ? median(rowPitches) * k : 0 },
    k
  };
}

Object.assign(window.Jjim, { recognizeLayout: recognize });
})();
