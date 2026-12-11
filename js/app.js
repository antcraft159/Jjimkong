(() => {
'use strict';
const { blockOfSeat, blocksOf, makeBlock, cleanBlockName, BLOCK_NAME_MAX, MAX_BLOCKS } = window.Jjim;
const { cleanRowH, cleanStageBox, SeatGeometry, LayoutDraft, measureTrace, fitTrace, recognizeLayout, CELL_W,CELL_H, FAN_ANGLE, ROUND_ANGLE, MIN_ANGLE, MAX_ANGLE, MAX_ROWS, MAX_COLS, normalizeKind, normalizeShape, normalizeAlign, MAX_AISLES, kindName, ITEMS, t, tm, LANGS, LANG, setLang, translatePage, withLang, formatDate, isItemKind, MAX_WALL_POINTS, parseCode, memberUrlFromParams, pickLink, buildInvite, buildShareText, readAdminInvite, buildAdminInvite, buildAdminShareText, fingerprint, TEMPLATE_COPY_URL, DEMO_URL, post, getState, saveLayout: postLayout, forgetLayout } = window.Jjim;
const REFRESH_MS = 20000;
const ADMIN_REFRESH_MS = 4000;
const STORE_KEY = 'jjimkong.v1';
const HALF_DIAGONAL = 40;
const STAGE_VISIBLE = 40;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.8;

const $ = id => document.getElementById(id);
const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

// ───────────── 저장 ─────────────

const PERSON_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

function randomId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

function loadStore() {
  let data = {};
  try { data = JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch (e) { data = {}; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
  if (typeof data.personId !== 'string' || !PERSON_PATTERN.test(data.personId)) data.personId = randomId();
  if (typeof data.name !== 'string') data.name = '';
  if (!data.pins || typeof data.pins !== 'object') data.pins = {};
  if (!data.kept || typeof data.kept !== 'object') data.kept = {};
  if (!data.persons || typeof data.persons !== 'object' || Array.isArray(data.persons)) data.persons = {};
  for (const url of Object.keys(data.persons)) if (!PERSON_PATTERN.test(String(data.persons[url]))) delete data.persons[url];
  if (!data.conn || typeof data.conn.url !== 'string') data.conn = null;
  return data;
}

const store = loadStore();

let storeFailed = false;
let storeWarned = false;

function saveStore() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
    storeFailed = false;
  } catch (e) {
    storeFailed = true; // 개인 창 · 용량 초과 등. 연결되면 warnStoreFailed 가 한 번 알린다.
  }
}

function warnStoreFailed() {
  if (!storeFailed || storeWarned || !store.conn || store.conn.adminKey || store.conn.url === DEMO_URL) return;
  storeWarned = true;
  noticeBox(t('내 자리 지키기'), t('이 브라우저는 기록을 저장하지 못해요. 창을 닫으면 찜한 자리가 내 자리로 보이지 않을 수 있으니 비밀번호를 꼭 정해 두세요.'));
}
saveStore();

// ───────────── 상태 ─────────────

let lastState = null;
let seats = [];
let items = [];
let walls = new Map();
let floors = [];
let viewFloorId = 0;
let viewFloorChosen = false;
let busy = false;
let refreshSeq = 0;
let messageFromRefresh = false;
let draft = null;
let tool = 'chair';
let connFingerprint = '';

const isConnected = () => !!store.conn;
const idFor = url => (url && store.persons[url]) || store.personId;
const myId = () => idFor(store.conn && store.conn.url);
const isAdmin = () => !!(store.conn && store.conn.adminKey && lastState && lastState.admin);
const editing = () => draft !== null;

function setBusy(value) {
  busy = value;
  if (value) refreshSeq++;
  document.body.classList.toggle('busy', value);
  ['connectButton', 'refreshButton', 'editLayoutButton', 'nextSessionButton', 'saveLayoutButton', 'cancelEditButton',
    'publishedToggle', 'showNamesToggle', 'maxLimitToggle', 'maxMinus', 'maxPlus', 'adminInviteButton', 'dropInvitesButton'].forEach(id => { $(id).disabled = value; });
  $('teamList').querySelectorAll('button').forEach(b => { b.disabled = value; });
  $('editorPanel').querySelectorAll('button, input').forEach(b => { b.disabled = value; });
  updateConnectButton();
  if (!value && draft) syncEditorControls();
}

function needsName() {
  if ($('nameInput').value.trim()) return false;
  const raw = $('codeInput').value;
  const link = parseCode(raw);
  return !!link && !link.adminKey && link.url !== DEMO_URL && !readOwnKey(pickLink(raw)).key;
}

function updateConnectButton() {
  $('connectButton').disabled = busy || needsName();
}

// ───────────── 알림 ─────────────

let toastTimer = 0;

function say(text, fromRefresh = false) {
  messageFromRefresh = fromRefresh && !!text;
  const target = isConnected() ? null : $('connectMessage');

  if (target) {
    target.textContent = text || '';
    target.hidden = !text;
    return;
  }

  const toast = $('toast');
  clearTimeout(toastTimer);
  toast.textContent = text || '';
  toast.hidden = !text;
  // 긴 안내는 읽을 시간을 더 준다(5초 ~ 15초).
  if (text && !/…$/.test(text)) toastTimer = setTimeout(() => { toast.hidden = true; }, clamp(5000 + (text.length - 40) * 70, 5000, 15000));
}

function noticeBox(title, text) {
  const dialog = $('noticeDialog');
  if (typeof dialog.showModal !== 'function') {
    window.alert(title + '\n\n' + text);
    return Promise.resolve();
  }
  $('noticeTitle').textContent = title;
  $('noticeText').textContent = text;
  if (!dialog.open) dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
}

let confirmQueue = Promise.resolve();

// 확인 창은 하나뿐이라, 떠 있는 동안 또 부르면 앞의 것이 닫힌 뒤에 차례로 띄운다.
function confirmBox(title, text) {
  const run = confirmQueue.then(() => askConfirm(title, text));
  confirmQueue = run.catch(() => {});
  return run;
}

function askConfirm(title, text) {
  const dialog = $('confirmDialog');
  if (typeof dialog.showModal !== 'function') return Promise.resolve(window.confirm(title + '\n\n' + text));
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}

// ───────────── 연결 ─────────────

let pendingOwn = null;
let pendingAdminInvite = null;

async function connect() {
  if (busy) return;
  const link = parseCode($('codeInput').value);

  if (!link) {
    say(t('연결 코드를 읽지 못했어요. 관리자가 준 링크나 https://script.google.com/… 주소를 그대로 붙여 넣어 주세요.'));
    return;
  }

  if (needsName()) {
    say(t('이름을 적어 주세요.'));
    $('nameInput').focus();
    return;
  }

  const own = readOwnKey(pickLink($('codeInput').value));
  if (own.key && !(pendingOwn && pendingOwn.url === link.url)) pendingOwn = { url: link.url, key: own.key, name: own.name, prevName: $('nameInput').value.trim() };
  if (own.name && !$('nameInput').value.trim()) $('nameInput').value = own.name;
  store.name = $('nameInput').value.trim();
  saveStore();

  const candidate = { url: link.url, adminKey: link.adminKey, room: '' };
  const inviteToken = link.adminKey ? '' : readAdminInvite($('codeInput').value) || (pendingAdminInvite && pendingAdminInvite.url === link.url ? pendingAdminInvite.token : '');
  setBusy(true);
  if (inviteToken) {
    say(t('관리자로 들어가는 중…'));
    const joined = await post(candidate, idFor(candidate.url), 'adminJoin', { invite: inviteToken, name: store.name });
    pendingAdminInvite = null;
    if (!joined.ok || !joined.adminKey) {
      setBusy(false);
      say(joinFailText(joined));
      return;
    }
    candidate.adminKey = joined.adminKey;
  }
  say(t('연결하는 중…'));
  const state = await getState(candidate, idFor(candidate.url));
  setBusy(false);

  if (!state.ok) {
    say(tm(state.message) || t('연결하지 못했어요.'));
    return;
  }

  if (link.adminKey && !state.admin) {
    say(t('관리자 키가 맞지 않아요. 시트에서 관리자 QR 을 다시 열어 주세요(키를 새로 만들었을 수 있어요).'));
    return;
  }

  candidate.room = state.room || '';
  say('');
  store.conn = candidate;
  saveStore();
  window.Jjim.countUse(candidate.url, !!link.adminKey);
  $('codeInput').value = '';
  $('codeCheck').hidden = true;
  say('');
  await onConnectionChanged();
  applyState(state);
  startTimer();

  const linked = pendingOwn && pendingOwn.url === candidate.url ? pendingOwn : null;
  pendingOwn = null;
  if (linked && store.conn === candidate) {
    if (await adoptPerson(linked.key, linked.name, OWN_LINK_DONE, true)) markKept(linked.url);
    else if (store.conn === candidate && linked.name && store.name === linked.name && linked.prevName !== linked.name) {
      // 내 링크가 아니라고 했으면 링크에 적힌 이름(자리 주인의 이름)도 쓰지 않는다.
      store.name = linked.prevName;
      saveStore();
      $('myNameInput').value = store.name;
    }
  }
  warnStoreFailed();
}

async function disconnect() {
  if (!store.conn) return;
  const hasMine = seats.some(seat => seat.state === 'mine');
  const text = hasMine
    ? t('연결을 끊어도 찜해 둔 자리는 그대로 남아요. 이 브라우저에서 같은 코드로 다시 연결하면 내 자리로 보여요. 끊을까요?')
    : t('좌석 예약 연결을 끊을까요? 같은 코드로 언제든 다시 연결할 수 있어요.');
  const lose = draftChanged() ? ' ' + t('저장하지 않은 배치도 고친 내용도 사라져요.') : '';
  const conn = store.conn;
  if (!await confirmBox(t('연결 끊기'), text + lose)) return;
  if (conn !== store.conn) return; // 묻는 사이 다른 탭에서 연결이 바뀌었으면 그 연결은 끊지 않는다
  await dropConnection();
}

// 연결이 바뀌면 옛 연결을 두고 묻던 창(확인 · 비밀번호 · QR · 따라 그리기)은 닫는다. 확인 창은 '아니요'로 끝난다.
function closeDialogs() {
  for (const id of ['confirmDialog', 'pinDialog', 'holdDialog', 'qrDialog', 'traceDialog']) {
    const dialog = $(id);
    if (dialog.open && typeof dialog.close === 'function') dialog.close('');
  }
}

async function dropConnection() {
  store.conn = null;
  saveStore();
  closeDialogs();
  forgetLayout();
  lastState = null;
  seats = [];
  floors = [];
  draft = null;
  endDrag();
  pendingMax = null;
  viewFloorChosen = false;
  setBusy(false);
  stopTimer();
  $('toast').hidden = true;
  $('connectMessage').hidden = true;
  await onConnectionChanged();
}

let connDrift = false;

function endDrag() {
  freeDrag = null;
  activePointer = null;
  dragStart = null;
  hidePreview();
}

async function afterEditEnds() {
  endDrag();
  if (!connDrift) return false;
  connDrift = false;
  await onStoreChanged({ key: STORE_KEY });
  return true;
}

async function onStoreChanged(event) {
  if (event.key !== STORE_KEY && event.key !== null) return;
  const oldConn = store.conn;
  const oldId = myId();
  const oldName = store.name;
  const fresh = loadStore();
  for (const key of Object.keys(store)) delete store[key];
  Object.assign(store, fresh);

  if (store.name !== oldName) {
    if (document.activeElement !== $('myNameInput')) $('myNameInput').value = store.name;
    if (document.activeElement !== $('nameInput')) $('nameInput').value = store.name;
  }

  const sameConn = oldConn && store.conn && oldConn.url === store.conn.url && oldConn.adminKey === store.conn.adminKey;
  if (!sameConn && draft) {
    store.conn = oldConn;
    connDrift = true;
    render();
    return;
  }
  connDrift = false;
  if (sameConn) {
    store.conn = oldConn;
    if (myId() !== oldId) await refresh(true);
    else render();
    return;
  }
  if (!oldConn && !store.conn) {
    render();
    return;
  }

  closeDialogs();
  forgetLayout();
  lastState = null;
  seats = [];
  floors = [];
  draft = null;
  endDrag();
  pendingMax = null;
  viewFloorChosen = false;
  setBusy(false);
  stopTimer();
  await onConnectionChanged();
  if (store.conn) {
    startTimer();
    await refresh(false);
  }
}

async function onConnectionChanged() {
  goneCount = 0;
  failStreak = 0;
  loadFailed = false;
  connFingerprint = store.conn && store.conn.url !== DEMO_URL ? await fingerprint(store.conn.url) : '';
  render();
}

function joinFailText(response) {
  if (response && response.error === 'bad-action') return t('이 시트는 아직 관리자 초대를 모르는 옛 판이에요. 시트 주인 관리자에게 새 Code.gs 배포를 부탁해 주세요.');
  return tm(response && response.message) || t('관리자로 들어가지 못했어요.');
}

async function acceptAdminInvite(url, token) {
  pendingOwn = null;
  if (store.conn && store.conn.url === url && store.conn.adminKey) {
    say(t('이미 관리자로 연결돼 있어요.'));
    return;
  }
  if (store.conn && store.conn.url !== url) {
    if (!await confirmBox(t('관리자 초대'), t('지금 다른 좌석 예약에 연결돼 있어요. 초대받은 좌석 예약으로 바꿀까요?'))) return;
    await dropConnection();
  }
  if (store.conn) {
    await joinAsAdmin(token);
    return;
  }
  pendingAdminInvite = { url, token };
  $('codeInput').value = url === DEMO_URL ? 'demo' : url;
  updateCodeCheck();
  say(t('관리자 초대 링크로 들어왔어요. 이름을 적고 [연결] 을 누르면 관리자가 돼요.'));
  if (!$('nameInput').value) $('nameInput').focus();
}

async function joinAsAdmin(token) {
  const conn = store.conn;
  if (!conn || busy) return;
  setBusy(true);
  const joined = await post(conn, idFor(conn.url), 'adminJoin', { invite: token, name: store.name });
  setBusy(false);
  if (conn !== store.conn) return;
  if (!joined.ok || !joined.adminKey) {
    say(joinFailText(joined));
    return;
  }
  store.conn = { ...conn, adminKey: joined.adminKey };
  saveStore();
  stopTimer();
  await onConnectionChanged();
  startTimer();
  await refresh(false);
  say(t('관리자가 됐어요. 배치도 고치기 · 공개 같은 관리 기능을 쓸 수 있어요.'));
}

function acceptInvite(memberUrl) {
  pendingOwn = null;
  if (!store.conn) {
    $('codeInput').value = memberUrl;
    updateCodeCheck();
    say(t('초대 링크로 들어왔어요. 이름을 적고 [연결] 을 눌러 주세요.'));
    if (!$('nameInput').value) $('nameInput').focus();
    return;
  }

  if (store.conn.url === memberUrl) {
    say(t('이미 이 좌석 예약에 연결돼 있어요.'));
    return;
  }

  say(t('다른 좌석 예약에 연결돼 있어요. 초대받은 곳으로 바꾸려면 [연결 끊기] 를 누른 뒤 연결해 주세요(코드는 넣어 둘게요).'));
  $('codeInput').value = memberUrl;
  updateCodeCheck();
}

async function readHash() {
  const hash = location.hash.replace(/^#/, '');
  if (!hash) return;

  const adminInvite = readAdminInvite('#' + hash);
  if (adminInvite && /(^|&)demo=1(&|$)/.test(hash)) {
    history.replaceState(null, '', location.pathname + location.search);
    for (let i = 0; busy && i < 40; i++) await new Promise(resolve => setTimeout(resolve, 250));
    await acceptAdminInvite(DEMO_URL, adminInvite);
    return;
  }

  if (/(^|&)s=/.test(hash)) {
    const url = memberUrlFromParams(hash);
    const own = readOwnKey('#' + hash);
    history.replaceState(null, '', location.pathname + location.search);
    for (let i = 0; busy && i < 40; i++) await new Promise(resolve => setTimeout(resolve, 250));
    if (!url) say(t('초대 링크를 읽지 못했어요. 링크가 잘렸을 수 있어요. 관리자에게 다시 받아 주세요.'));
    else if (adminInvite) await acceptAdminInvite(url, adminInvite);
    else if (own.key) await acceptMyLink(url, own.key, own.name);
    else acceptInvite(url);
  }
}

function readOwnKey(text) {
  const key = /[#&]k=([A-Za-z0-9-]{8,64})(?=&|$)/.exec(text);
  const name = /[#&]n=([^&]*)/.exec(text);
  let decoded = '';
  try { decoded = name ? decodeURIComponent(name[1]).trim().slice(0, 20) : ''; } catch (e) { decoded = ''; }
  return { key: key ? key[1] : '', name: decoded };
}

const OWN_LINK_DONE = t('내 자리 링크로 들어왔어요. 찜해 둔 자리가 내 자리로 보여요.');

async function acceptMyLink(url, key, name) {
  if (store.conn && store.conn.url !== url) {
    if (!await confirmBox(t('내 자리 링크'), t('지금 다른 좌석 예약에 연결돼 있어요. 링크의 좌석 예약으로 바꿀까요?'))) return;
    await dropConnection();
  }

  if (!store.conn) {
    pendingOwn = { url, key, name, prevName: store.name };
    if (name) store.name = name;
    saveStore();
    $('nameInput').value = store.name;
    $('codeInput').value = url;
    updateCodeCheck();
    await connect();
    return;
  }

  if (await adoptPerson(key, name, OWN_LINK_DONE, true)) markKept(url);
}

// fromLink: 링크로 받은 기기 ID. 남이 만든 링크일 수 있어(보낸 사람이 그 ID 를 안다) 꼭 물어보고 바꾼다.
async function adoptPerson(personId, name, doneText, fromLink = false) {
  const conn = store.conn;
  if (!conn) return false;
  if (personId !== idFor(conn.url)) {
    if (fromLink && !await confirmBox(t('내 자리 링크'),
      t('이 링크는 자리 주인만 갖고 있어야 해요. 내가 직접 만들어 둔 내 자리 링크가 맞나요? 남이 보내 준 링크라면 [아니요] 를 누르세요. 보낸 사람이 내 자리를 바꾸거나 취소할 수 있어요.'))) return false;
    if (conn !== store.conn) return false;
    if (!lastState) await refresh(true);
    if (conn !== store.conn) return false;
    const hasMine = seats.some(seat => seat.state === 'mine');
    if (hasMine && !await confirmBox(t('내 자리 되찾기'),
      t('이 브라우저에서 새로 찜한 자리는 더 이상 내 자리로 보이지 않아요(남아 있으면 관리자가 취소할 수 있어요). 바꿀까요?'))) return false;
    if (conn !== store.conn) return false;
    store.persons[conn.url] = personId;
  }
  if (name) {
    store.name = name;
    $('myNameInput').value = name;
  }
  saveStore();
  await refresh(false);
  say(doneText);
  return true;
}

async function updateCodeCheck() {
  const link = parseCode($('codeInput').value);
  const code = link && link.url !== DEMO_URL ? await fingerprint(link.url) : '';
  updateConnectButton();
  $('codeFingerprint').textContent = code;
  $('codeCheck').hidden = !code;
}

// ───────────── 불러오기 ─────────────

let timer = 0;
let timerRun = 0;
let failStreak = 0;
let loadFailed = false;
const MAX_BACKOFF = 8;

function startTimer() {
  stopTimer();
  failStreak = 0;
  scheduleTick(++timerRun);
}

// 실패가 이어지면 간격을 2배씩(최대 8배) 늘려 붐비는 서버를 더 누르지 않는다.
function scheduleTick(run) {
  const every = (store.conn && store.conn.adminKey ? ADMIN_REFRESH_MS : REFRESH_MS) * Math.min(MAX_BACKOFF, 2 ** failStreak);
  timer = setTimeout(async () => {
    try {
      if (!document.hidden && !refreshing) await refresh(true);
    } finally {
      if (run === timerRun && store.conn) scheduleTick(run);
    }
  }, every);
}

function stopTimer() {
  timerRun++;
  clearTimeout(timer);
  timer = 0;
}

const GONE_LIMIT = 3;
const ADMIN_GONE_LIMIT = 10;
const GONE_MIN_MS = 120000;
let goneCount = 0;
let goneSince = 0;

async function dropGoneConnection() {
  goneCount = 0;
  const admin = !!(store.conn && store.conn.adminKey);
  await dropConnection();
  if (admin) {
    say(t('좌석 예약 시트에 닿지 않아 연결을 끊었어요. 시트가 살아 있다면 관리자용 글로 다시 연결해 주세요.'));
    await noticeBox(t('좌석 예약이 닫혔어요'), t('좌석 예약 시트가 지워졌거나 웹 앱 배포가 닫힌 것 같아요. 연결을 끊었어요. 시트가 살아 있다면 시트의 [2. 연결 QR 보기] 에 있는 관리자용 글로 다시 연결해 주세요.'));
    return;
  }
  say(t('좌석 예약이 닫혀 연결을 끊었어요. 관리자에게 받은 초대 링크를 다시 확인하고 들어와 주세요.'));
  await noticeBox(t('좌석 예약이 닫혔어요'), t('관리자가 좌석 예약 시트를 지웠거나 닫은 것 같아요. 연결을 끊었어요. 관리자에게 받은 초대 링크(연결 코드)가 맞는지 다시 확인하고 들어와 주세요.'));
}

// 서버가 "시트가 휴지통에 있다"고 답했을 때. 확실하니 기다리지 않고 바로 끊는다(유저 · 관리자 모두).
async function dropTrashedConnection(url) {
  if (!store.conn || store.conn.url !== url) return;
  const text = t('좌석 예약 시트가 지워져 이 연결은 더 쓸 수 없어요. 관리자에게 새 초대 링크를 받아, 확인 번호가 맞는지 확인하고 다시 연결해 주세요.');
  goneCount = 0;
  await dropConnection();
  say(text);
  await noticeBox(t('좌석 예약이 닫혔어요'), text);
}

window.Jjim.whenTrashed(dropTrashedConnection);

let refreshing = false;

async function refresh(quiet) {
  if (!store.conn || busy || editing()) return;
  if (!quiet) setBusy(true);
  const sequence = ++refreshSeq;
  const conn = store.conn;
  refreshing = true;
  let state;
  try {
    state = await getState(conn, idFor(conn.url));
  } finally {
    refreshing = false;
  }
  if (!quiet && conn === store.conn) setBusy(false); // 연결이 바뀌었으면 그쪽에서 이미 풀었다(새 연결의 잠금을 건드리지 않는다)

  if (sequence !== refreshSeq || conn !== store.conn || editing()) return;

  if (!state.ok) {
    if (state.error === 'gone') {
      if (!goneCount) goneSince = Date.now();
      goneCount++;
    } else {
      goneCount = 0;
    }
    if (goneCount >= (conn.adminKey ? ADMIN_GONE_LIMIT : GONE_LIMIT) && Date.now() - goneSince >= GONE_MIN_MS) {
      await dropGoneConnection();
      return;
    }
    failStreak++;
    const first = !loadFailed;
    loadFailed = true;
    if (first || !quiet) say(tm(state.message) || '', true);
    render();
    return;
  }

  goneCount = 0;
  // 실패로 늘려 둔 간격은 되살아나면 바로 원래대로(늘어난 간격의 타이머가 한 번 더 기다리지 않게).
  if (failStreak > 0 && timer) startTimer();
  failStreak = 0;
  loadFailed = false;
  if (messageFromRefresh) say('');
  applyState(state);
  warnStoreFailed();
}

function applyState(state) {
  if (pendingMax !== null) state.maxPerPerson = pendingMax;
  lastState = state;

  if (store.conn && store.conn.adminKey && state.admin === false) {
    delete store.conn.adminKey;
    saveStore();
    noticeBox(t('관리자에서 빠졌어요'), t('이 기기는 더 이상 관리자가 아니에요. 시트 주인 관리자가 빼거나 관리자 키를 새로 만들었어요. 유저로는 계속 쓸 수 있어요.'));
  }

  if (store.conn && store.conn.room !== state.room) {
    store.conn.room = state.room || '';
    saveStore();
  }

  const takenById = new Map(state.taken.map(item => [item.seat, item]));
  seats = state.seats.map(seat => {
    const reservation = takenById.get(seat.id);
    let stateName = 'free';
    let name = '';
    if (seat.blocked && !(reservation && (reservation.mine || state.admin))) stateName = 'blocked';
    else if (reservation) {
      stateName = reservation.mine ? 'mine' : 'taken';
      name = reservation.name || '';
    } else if (seat.ds === true) stateName = 'designated';
    return {
      id: seat.id, r: seat.r | 0, c: seat.c | 0, f: seat.f | 0, label: localLabel(String(seat.label || seat.id)), short: shortLabel(String(seat.label || seat.id)),
      kind: normalizeKind(seat.kind), bench: seat.bench || '', ds: seat.ds === true, state: stateName, name
    };
  });

  items = (state.items || [])
    .filter(item => item && isItemKind(item.kind) && item.kind !== 'pulpit' && Number.isFinite(item.x) && Number.isFinite(item.y))
    .map(item => ({ f: item.f | 0, kind: item.kind, x: item.x, y: item.y, a: item.a || 0 }));
  walls = new Map((state.walls || [])
    .filter(wall => wall && Array.isArray(wall.points) && wall.points.length >= 3)
    .map(wall => [wall.f | 0, wall.points]));

  const known = new Map();
  for (const floor of state.floors) {
    const id = floor.f | 0;
    if (id >= 0 && !known.has(id)) known.set(id, { f: id, shape: normalizeShape(floor.shape), angle: floor.angle | 0, rows: floor.rows | 0, cols: floor.cols | 0, stage: ['rows', 'none', 'custom'].includes(floor.stage) ? floor.stage : 'full', sl: floor.sl | 0, sr: floor.sr | 0, ...cleanStageBox(floor.sy, floor.sh), rh: cleanRowH(floor.rh), align: normalizeAlign(floor.align), aisles: Array.isArray(floor.aisles) ? floor.aisles : [], ext: Array.isArray(floor.ext) ? floor.ext : [], bn: cleanBlockName(floor.bn), blocks: Array.isArray(floor.blocks) ? floor.blocks : [] });
  }
  for (const id of [...new Set(seats.map(seat => seat.f))].sort((a, b) => a - b)) {
    if (!known.has(id)) known.set(id, { f: id, shape: 'grid', angle: 0, rows: 0, cols: 0, blocks: [] });
  }
  floors = [...known.values()];
  if (floors.length === 0) floors.push({ f: 0, shape: 'grid', angle: 0, rows: 0, cols: 0, blocks: [] });

  if (!viewFloorChosen && seats.length > 0) {
    viewFloorChosen = true;
    const mine = seats.find(seat => seat.state === 'mine');
    const filled = floors.find(floor => seats.some(seat => seat.f === floor.f));
    viewFloorId = mine ? mine.f : (filled || floors[0]).f;
  }
  if (!floors.some(floor => floor.f === viewFloorId)) viewFloorId = floors[0].f;

  render();
}

function statusText(state) {
  if (!state.published) {
    return state.admin
      ? t('공개 전이에요. 유저에게는 아직 좌석표가 보이지 않아요.')
      : t('아직 예약을 받지 않아요. 관리자가 좌석표를 열면 여기에 보여요.');
  }

  if (!state.isOpen) {
    const opens = formatTime(state.opensAt);
    const closes = formatTime(state.closesAt);
    if (opens && closes) return t('지금은 예약 시간이 아니에요({opens} ~ {closes}).', { opens, closes });
    return opens ? t('{opens}부터 예약할 수 있어요.', { opens }) : t('예약이 마감됐어요.');
  }

  if (state.maxPerPerson === 0) return t('빈자리를 누르면 찜! 원하는 만큼 자리를 잡을 수 있어요.');
  return state.maxPerPerson > 1
    ? t('빈자리를 누르면 찜! 한 사람이 {n}자리까지 잡을 수 있어요.', { n: state.maxPerPerson })
    : t('빈자리를 누르면 찜! 다른 빈자리를 누르면 그리로 옮겨요.');
}

function floorLabel(position) {
  return t('{n}층', { n: position + 1 });
}

function formatTime(iso) {
  if (!iso) return '';
  const time = new Date(iso);
  if (isNaN(time.getTime())) return '';
  return formatDate(time);
}

// ───────────── 이름 ─────────────

function adoptServerName(response) {
  const name = response && typeof response.name === 'string' ? response.name.trim() : '';
  if (!name || name === store.name) return '';
  store.name = name;
  saveStore();
  $('myNameInput').value = name;
  return name;
}

function sameNameNote(name) {
  return name ? ' ' + t("같은 이름이 있어서 '{name}'(으)로 적었어요.", { name }) : '';
}

let namePromise = null;

function commitName() {
  if (namePromise) return namePromise;
  namePromise = commitNameNow().finally(() => { namePromise = null; });
  return namePromise;
}

async function commitNameNow() {
  const conn = store.conn;
  if (!conn) return true;
  const name = $('myNameInput').value.trim();
  if (name === store.name) return true;

  if (name && (seats.some(seat => seat.state === 'mine') || store.pins[conn.url])) {
    const response = await post(conn, idFor(conn.url), 'rename', { name });
    if (conn !== store.conn) return false;
    if (!response.ok) {
      say(t('이름을 바꾸지 못했어요.') + ' ' + (tm(response.message) || ''));
      if (document.activeElement !== $('myNameInput')) $('myNameInput').value = store.name;
      return false;
    }
    store.name = name;
    if (response.pinCleared && store.pins[conn.url]) {
      delete store.pins[conn.url];
      store.kept[conn.url] = true;
    }
    saveStore();
    say(t('이름을 바꿨어요.') + sameNameNote(adoptServerName(response)) +
      (response.pinCleared ? ' ' + t('비밀번호는 옛 이름에 묶여 있어 지웠어요. 새 이름으로 비밀번호를 다시 정해 주세요.') : ''));
    await refresh(true);
    return true;
  }

  store.name = name;
  saveStore();
  return true;
}

// ───────────── 자리 누르기 ─────────────

async function tapSeat(seat) {
  if (!store.conn || busy || editing()) return;

  if (seat.state === 'blocked') {
    say(t('앉을 수 없는 자리예요.'));
    return;
  }

  if (seat.state === 'designated' && !isAdmin()) {
    say(t('지정석이에요. 관리자에게 문의해 주세요.'));
    return;
  }

  if (seat.state === 'designated' && isAdmin()) {
    if (lastState && lastState.canHold) openHoldDialog(seat);
    else await reserveOrMove(seat, true);
    return;
  }

  if (seat.state === 'mine') {
    await cancelMine(seat);
    return;
  }

  if (seat.state === 'taken') {
    if (isAdmin()) await forceCancel(seat);
    else {
      say(seat.name ? t('{seat} 은(는) {name} 님 자리예요.', { seat: seat.label, name: seat.name }) : t('{seat} 은(는) 이미 찜한 자리예요.', { seat: seat.label }));
      refresh(true);
    }
    return;
  }

  await reserveOrMove(seat);
}

let holdUpgradeNoted = false;

function holdUpgradeNote() {
  if (holdUpgradeNoted) return '';
  holdUpgradeNoted = true;
  return ' ' + t('이 좌석 예약 시트가 아직 옛 판이라 앉을 분 이름으로 예약할 수 없어 관리자 이름으로 찜했어요. 관리자 사용법의 새 판 배포를 해 주세요.');
}

let holdTarget = null;

function openHoldDialog(seat) {
  holdTarget = seat;
  $('holdText').textContent = t('{seat} 에 앉을 분의 이름을 적어 주세요.', { seat: seat.label });
  $('holdNameInput').value = '';
  showHoldMessage('');
  $('holdDialog').showModal();
  $('holdNameInput').focus();
}

function showHoldMessage(text) {
  $('holdMessage').textContent = text;
  $('holdMessage').hidden = !text;
}

async function submitHold(event) {
  if (event.submitter && event.submitter.value !== 'yes') return;
  event.preventDefault();
  const seat = holdTarget;
  const conn = store.conn;
  if (!conn || !seat || busy) return;
  const name = $('holdNameInput').value.trim();
  if (!name) return showHoldMessage(t('이름을 적어 주세요.'));

  $('holdDialog').close('yes');
  holdTarget = null;
  setBusy(true);
  say(t('{seat} 찜하는 중…', { seat: seat.label }));
  const response = await post(conn, idFor(conn.url), 'holdSeat', { seat: seat.id, name });
  if (conn !== store.conn) return;
  setBusy(false);
  say(response.ok
    ? t('{seat} 을(를) {name} 님 자리로 예약했어요.', { seat: seat.label, name: typeof response.name === 'string' && response.name ? response.name : name })
    : tm(response.message) || '');
  await refresh(true);
}

async function reserveOrMove(seat, oldHold = false) {
  const conn = store.conn;

  if (!$('myNameInput').value.trim()) {
    say(t('이름 칸에 이름을 먼저 적어 주세요.'));
    $('myNameInput').scrollIntoView({ block: 'center', behavior: 'smooth' });
    $('myNameInput').focus({ preventScroll: true });
    return;
  }

  // 옮기면 원래 자리가 바로 풀려 남이 잡을 수 있으니, 잘못 누른 게 아닌지 먼저 묻는다.
  const held = seats.filter(item => item.state === 'mine');
  if (held.length > 0 && (lastState ? lastState.maxPerPerson : 1) === 1) {
    if (!await confirmBox(t('자리 옮기기'), t('{from} 자리를 {seat} 로 옮길까요?', { from: held[0].label, seat: seat.label }))) return;
    if (conn !== store.conn || busy || editing()) return;
  }

  setBusy(true);

  if (!await commitName() || conn !== store.conn) {
    if (conn === store.conn) setBusy(false);
    return;
  }

  const max = lastState ? lastState.maxPerPerson : 1;
  const mine = seats.filter(item => item.state === 'mine');
  const isMove = mine.length > 0 && mine.length >= max && max === 1;

  const waiting = isMove ? t('{from} → {seat} 로 옮기는 중…', { from: mine[0].label, seat: seat.label }) : t('{seat} 찜하는 중…', { seat: seat.label });
  say(waiting);

  const response = isMove
    ? await post(conn, idFor(conn.url), 'move', { name: store.name, from: mine[0].id, seat: seat.id })
    : await post(conn, idFor(conn.url), 'reserve', { name: store.name, seat: seat.id });

  if (conn !== store.conn) return; // 연결이 바뀌면 그쪽에서 잠금을 이미 풀었다
  setBusy(false);

  if (!response.ok && response.error === 'timeout') {
    await settleSlowRequest(conn, seat, isMove, waiting);
    return;
  }
  if (!response.ok && response.error === 'limit') {
    await refresh(true);
    if (conn !== store.conn) return;
    say(lastState && lastState.maxPerPerson === 1 ? t('이미 자리를 잡으셨어요. 다른 빈자리를 누르면 그리로 옮겨요.') : tm(response.message) || '');
    return;
  }

  say(response.ok
    ? (isMove ? t('{seat} 로 옮겼어요.', { seat: seat.label }) : t('{seat} 찜콩! 자리를 잡았어요.', { seat: seat.label })) + sameNameNote(adoptServerName(response)) + (oldHold ? holdUpgradeNote() : '')
    : tm(response.message) || '');
  await refresh(true);
}

const SETTLE_TRIES = 3;

async function settleSlowRequest(conn, seat, isMove, waiting) {
  setBusy(true);
  say(waiting);
  let done = false;
  for (let i = 0; i < SETTLE_TRIES && !done && conn === store.conn; i++) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    if (conn !== store.conn) break;
    const state = await getState(conn, idFor(conn.url));
    if (conn !== store.conn || !state.ok) continue;
    refreshSeq++;
    applyState(state);
    done = seats.some(item => item.id === seat.id && item.state === 'mine');
  }
  if (conn !== store.conn) return;
  setBusy(false);
  say(done
    ? (isMove ? t('{seat} 로 옮겼어요.', { seat: seat.label }) : t('{seat} 찜콩! 자리를 잡았어요.', { seat: seat.label }))
    : t('응답이 늦어요. 잠시 뒤 다시 해 주세요.'));
}

async function cancelMine(seat) {
  const conn = store.conn;
  if (!await confirmBox(t('찜 취소'), t('{seat} 예약을 취소할까요?', { seat: seat.label }))) return;
  if (!conn || conn !== store.conn || busy) return;
  setBusy(true);
  const response = await post(conn, idFor(conn.url), 'cancel', { seat: seat.id });
  if (conn !== store.conn) return;
  setBusy(false);
  say(response.ok ? t('{seat} 예약을 취소했어요.', { seat: seat.label }) : tm(response.message) || '');
  await refresh(true);
}

async function forceCancel(seat) {
  const question = seat.name
    ? t('{name} 님의 {seat} 예약을 관리자 권한으로 취소할까요?', { name: seat.name, seat: seat.label })
    : t('{seat} 예약을 관리자 권한으로 취소할까요?', { seat: seat.label });
  const conn = store.conn;
  if (!await confirmBox(t('관리자 취소'), question)) return;
  if (!conn || conn !== store.conn || busy) return;
  setBusy(true);
  const extra = { seat: seat.id };
  if (seat.name) extra.name = seat.name;
  const response = await post(conn, idFor(conn.url), 'forceCancel', extra);
  if (conn !== store.conn) return;
  setBusy(false);
  say(response.ok ? t('{seat} 예약을 취소했어요.', { seat: seat.label }) : tm(response.message) || '');
  await refresh(true);
}

// ───────────── 관리자: 설정 ─────────────

let settingsQueue = Promise.resolve();

function saveSettings(settings) {
  const run = settingsQueue.then(() => sendSettings(settings));
  settingsQueue = run.catch(() => {});
  return run;
}

async function sendSettings(settings) {
  const conn = store.conn;
  if (!conn || !isAdmin()) return;

  if (settings.published === true && seats.length === 0) {
    $('publishedToggle').checked = false;
    say(t('배치도를 먼저 만들어 저장해 주세요.'));
    return;
  }

  refreshSeq++;
  const { before, ...toSend } = settings;
  const response = await post(conn, idFor(conn.url), 'saveSettings', { settings: toSend });
  refreshSeq++;
  if (conn !== store.conn) return;

  if (!response.ok) {
    if (settings.maxPerPerson !== undefined) {
      if (pendingMax === settings.maxPerPerson) pendingMax = null;
      if (lastState && settings.before !== undefined) lastState.maxPerPerson = settings.before;
    }
    say(tm(response.message) || '');
    render(); // 켜 둔 토글 · 숫자를 저장된 값으로 되돌린다
  } else if (settings.published !== undefined) {
    say(settings.published ? t('공개했어요. 이제 유저가 찜할 수 있어요.') : t('공개를 멈췄어요.'));
    if (lastState) {
      lastState.published = settings.published;
      $('statusText').textContent = statusText(lastState);
    }
  }

  await refresh(true);
}

let pendingMax = null;

let lastLimit = 1;

function showMax(value) {
  const limited = value > 0;
  if (limited) lastLimit = value;
  $('maxLimitToggle').checked = limited;
  $('maxStepper').hidden = !limited;
  $('maxValue').textContent = limited ? value : '';
}

async function changeMax(delta) {
  if (!lastState) return;
  const current = pendingMax !== null ? pendingMax : lastState.maxPerPerson;
  const next = clamp(current + delta, 1, 20);
  if (next === current) return;
  await setMax(next);
}

async function toggleMaxLimit(limited) {
  if (!lastState) return;
  if (!limited && !lastState.canUnlimit) {
    showMax(lastState.maxPerPerson);
    say(t('이 좌석 예약 시트가 아직 옛 판이라 1인 최대를 없앨 수 없어요. 관리자 사용법의 새 판 배포를 해 주세요.'));
    return;
  }
  await setMax(limited ? lastLimit : 0);
}

async function setMax(next) {
  const before = pendingMax !== null ? undefined : lastState.maxPerPerson;
  pendingMax = next;
  lastState.maxPerPerson = next;
  showMax(next);
  try {
    await saveSettings({ maxPerPerson: next, before });
  } finally {
    if (pendingMax === next) pendingMax = null;
  }
}

async function nextSession() {
  if (!store.conn || !isAdmin()) return;
  const count = seats.filter(seat => seat.state === 'taken' || seat.state === 'mine').length;
  const conn = store.conn;
  const expect = (lastState && lastState.session) | 0 || 1;
  if (!await confirmBox(t('다음 회차로'), t('지금 예약 {n}자리를 \'지난 예약\' 탭으로 옮기고 좌석표를 비워요. 배치도와 공개 상태는 그대로예요. 할까요?', { n: count }))) return;
  if (conn !== store.conn || busy || editing()) return;
  setBusy(true);
  // expect: 응답이 늦어 다시 눌러도, 이미 넘어간 회차면 서버가 한 번 더 넘기지 않는다.
  const response = await post(conn, idFor(conn.url), 'nextSession', { expect });
  if (conn !== store.conn) return;
  setBusy(false);
  say(response.ok ? t('다음 회차로 넘겼어요.') : tm(response.message) || '');
  await refresh(true);
}

function inviteLink() {
  return store.conn ? buildInvite(store.conn.url) : null;
}

async function copyInvite() {
  const link = inviteLink();
  if (!link) {
    say(store.conn && store.conn.url === DEMO_URL ? t('체험 모드에서는 초대 링크를 만들 수 없어요.') : t('이 연결 주소로는 초대 링크를 만들 수 없어요.'));
    return;
  }

  await copyText(buildShareText(link, lastState ? lastState.room : '', connFingerprint), t('초대 글을 복사했어요. 카톡 단체방에 붙여 넣으세요.'));
}

let teamShownKey = '';

function renderTeam(state) {
  const owner = state.canTeam && state.owner;
  const team = owner && state.team ? state.team : { members: [], invites: 0 };
  const members = Array.isArray(team.members) ? team.members : [];
  const invites = team.invites | 0;
  $('adminInviteButton').hidden = !owner;
  $('dropInvitesButton').hidden = !owner || invites === 0;
  $('dropInvitesButton').textContent = t('안 쓴 초대 링크 {n}개 무효로', { n: invites });
  $('teamHint').textContent = !state.canTeam
    ? t('관리자 초대는 새 Code.gs 를 배포한 시트에서 쓸 수 있어요.')
    : !state.owner
      ? t('초대받은 관리자예요. 관리자 초대 · 빼기는 시트 주인 관리자만 할 수 있어요.')
      : members.length
        ? t('초대 링크 하나는 한 사람만 한 번 쓸 수 있어요.')
        : t('아직 함께 관리하는 사람이 없어요. 초대 링크 하나는 한 사람만 한 번 쓸 수 있어요.');

  const key = owner ? JSON.stringify(members) + LANG : '';
  if (key === teamShownKey) return;
  teamShownKey = key;
  const list = $('teamList');
  list.textContent = '';
  list.hidden = !owner || !members.length;
  if (!owner) return;
  for (const member of members) {
    const item = document.createElement('li');
    const text = document.createElement('span');
    const name = document.createElement('b');
    name.textContent = member.name || '—';
    text.appendChild(name);
    const joined = new Date(member.joined);
    if (!isNaN(joined.getTime())) {
      const when = document.createElement('small');
      when.textContent = formatDate(joined);
      text.appendChild(when);
    }
    const remove = document.createElement('button');
    remove.className = 'btn small ghost';
    remove.type = 'button';
    remove.textContent = t('빼기');
    remove.disabled = busy;
    remove.addEventListener('click', () => removeAdmin(member.id, member.name));
    item.append(text, remove);
    list.appendChild(item);
  }
}

async function teamRequest(action, extra) {
  const conn = store.conn;
  if (!conn || !isAdmin() || busy) return null;
  setBusy(true);
  const response = await post(conn, idFor(conn.url), action, extra);
  setBusy(false);
  if (conn !== store.conn) return null;
  if (!response.ok) {
    say(tm(response.message) || t('하지 못했어요. 잠시 뒤 다시 해 주세요.'));
    return null;
  }
  if (lastState && response.team) {
    lastState.team = response.team;
    render();
  }
  return response;
}

async function inviteAdmin() {
  const conn = store.conn;
  const response = await teamRequest('adminInvite');
  if (!response || conn !== store.conn) return;
  const link = buildAdminInvite(conn.url, response.token);
  if (!link) {
    say(t('이 연결 주소로는 초대 링크를 만들 수 없어요.'));
    return;
  }
  await copyText(buildAdminShareText(link, lastState ? lastState.room : '', connFingerprint), t('관리자 초대 글을 복사했어요. 관리자로 함께할 한 사람에게만 카톡으로 보내 주세요.'));
}

async function removeAdmin(id, name) {
  if (!await confirmBox(t('관리자 빼기'), t('{name} 님을 관리자에서 뺄까요? 그 기기는 바로 관리자 기능을 잃어요.', { name: name || '—' }))) return;
  if (await teamRequest('adminRemove', { id })) say(t('관리자에서 뺐어요.'));
}

async function dropInvites() {
  if (!await confirmBox(t('초대 링크 무효로'), t('아직 아무도 쓰지 않은 관리자 초대 링크를 모두 못 쓰게 할까요? 이미 들어온 관리자는 그대로예요.'))) return;
  if (await teamRequest('adminDropInvites')) say(t('안 쓴 관리자 초대 링크를 모두 무효로 했어요.'));
}

async function copyText(text, doneText) {
  try {
    await navigator.clipboard.writeText(text);
    say(doneText);
    return true;
  } catch (e) {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand && document.execCommand('copy');
    area.remove();
    say(ok ? doneText : t('복사하지 못했어요. 다시 눌러 주세요.'));
    return !!ok;
  }
}

// ───────────── 내 자리 지키기 ─────────────

function myLink() {
  const invite = inviteLink();
  if (!invite) return null;
  return invite + '&k=' + myId() + (store.name ? '&n=' + encodeURIComponent(store.name) : '');
}

async function copyMyLink() {
  const link = myLink();
  if (!link) {
    say(store.conn && store.conn.url === DEMO_URL ? t('체험 모드에서는 내 자리 링크를 만들 수 없어요.') : t('이 연결 주소로는 내 자리 링크를 만들 수 없어요.'));
    return;
  }
  const room = String(lastState ? lastState.room : '').trim();
  const text = `[${room ? room + ' ' : ''}${t('내 자리 링크')}]\n${t('나만 갖고 계세요. 이 링크를 누르면 어느 기기에서든 내가 찜한 자리로 들어가요.')}\n${link}`;
  const conn = store.conn;
  let done = false;

  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ text });
      say(t("내 자리 링크를 보냈어요. '나와의 채팅'에 잘 들어갔는지 한 번 봐 주세요."));
      done = true;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }

  if (!done) done = await copyText(text, t("내 자리 링크를 복사했어요. 카톡 '나와의 채팅'이나 메모에 붙여 두세요."));
  if (done && conn === store.conn) markKept(conn.url);
}

function markKept(url) {
  if (store.kept[url]) return;
  store.kept[url] = true;
  saveStore();
  render();
}

function needsKeepGate() {
  return !!store.conn && !store.conn.adminKey && store.conn.url !== DEMO_URL && !store.kept[store.conn.url] && !store.pins[store.conn.url];
}

let pinMode = 'set';

function openPinDialog(mode) {
  pinMode = mode;
  const setting = mode === 'set';
  $('pinTitle').textContent = setting ? (hasPin() ? t('비밀번호 바꾸기') : t('비밀번호 정하기')) : t('내 자리 되찾기');
  $('pinText').textContent = setting
    ? t('기록을 지우거나 기기를 바꿨을 때 이 이름과 비밀번호로 내 자리를 되찾아요. 생일처럼 남이 짐작하기 쉬운 번호는 피해 주세요.')
    : t('비밀번호를 정할 때 쓴 이름과 비밀번호를 넣으세요. 그때 찜한 자리가 다시 내 자리로 보여요.');
  $('pinNameInput').value = store.name;
  $('pinInput').value = '';
  showPinMessage('');
  $('pinOkButton').disabled = false;
  $('pinDialog').showModal();
  ($('pinNameInput').value ? $('pinInput') : $('pinNameInput')).focus();
}

function showPinMessage(text) {
  $('pinMessage').textContent = text;
  $('pinMessage').hidden = !text;
}

function hasPin() {
  return !!(store.conn && store.pins[store.conn.url]);
}

async function submitPin(event) {
  if (event.submitter && event.submitter.value !== 'yes') return;
  event.preventDefault();
  if (!store.conn || $('pinOkButton').disabled) return;

  const name = $('pinNameInput').value.trim();
  const pin = $('pinInput').value.trim();
  if (!name) return showPinMessage(t('이름을 적어 주세요.'));
  if (!/^\d{4}$/.test(pin)) return showPinMessage(t('비밀번호는 숫자 4자리로 적어 주세요.'));

  const conn = store.conn;
  $('pinOkButton').disabled = true;
  showPinMessage(t('보내는 중…'));
  const response = await post(conn, idFor(conn.url), pinMode === 'set' ? 'setPin' : 'reclaim', { name, pin });
  $('pinOkButton').disabled = false;

  if (!response.ok) {
    showPinMessage(response.error === 'bad-action'
      ? t('이 좌석 예약 시트가 아직 옛 판이라 비밀번호를 쓸 수 없어요. 관리자에게 시트를 새 판으로 배포해 달라고 해 주세요.')
      : response.error === 'pin-locked' && response.retryAfter > 660
        ? t('틀린 횟수가 많아요. {n}분 뒤에 다시 해 주세요.', { n: Math.ceil(response.retryAfter / 60) })
        : tm(response.message) || t('되지 않았어요. 다시 해 주세요.'));
    return;
  }
  if (pinMode === 'reclaim' && !PERSON_PATTERN.test(String(response.device || ''))) {
    showPinMessage(t('답을 읽지 못했어요. 다시 해 주세요.'));
    return;
  }

  $('pinDialog').close();

  if (pinMode === 'set') {
    const before = store.name;
    store.pins[conn.url] = true;
    store.name = typeof response.name === 'string' && response.name.trim() ? response.name.trim() : name;
    saveStore();
    if (store.name !== before && seats.some(seat => seat.state === 'mine')) {
      await post(conn, idFor(conn.url), 'rename', { name: store.name });
      if (conn === store.conn) refresh(true);
    }
    $('myNameInput').value = store.name;
    render();
    say(store.name !== name
      ? t("같은 이름이 있어서 '{name}'(으)로 정했어요. 되찾을 때도 이 이름과 비밀번호로 적어 주세요.", { name: store.name })
      : t('비밀번호를 정했어요. 이름과 함께 꼭 기억해 두세요. 이제 자리를 찜하세요!'));
    return;
  }

  await adoptPerson(response.device, name, t('내 자리를 되찾았어요.'));
  if (idFor(conn.url) === response.device && store.conn === conn) {
    store.pins[conn.url] = true;
    saveStore();
    render();
  }
}

function showQr() {
  const link = inviteLink();
  if (!link) {
    say(store.conn && store.conn.url === DEMO_URL ? t('체험 모드에서는 초대 QR 을 만들 수 없어요.') : t('이 연결 주소로는 초대 QR 을 만들 수 없어요.'));
    return;
  }
  if (typeof window.QRCode !== 'function') {
    say(t('QR 그리기를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'));
    return;
  }
  const box = $('qrBox');
  box.textContent = '';
  new window.QRCode(box, { text: link, width: 240, height: 240, correctLevel: window.QRCode.CorrectLevel.M });
  $('qrFingerprint').textContent = connFingerprint;
  $('qrLink').textContent = link;
  $('qrDialog').showModal();
}

// ───────────── 관리자: 배치도 그리기 ─────────────

function beginEdit() {
  if (!isAdmin() || !lastState || busy) return;
  draft = LayoutDraft.fromSeats(lastState.seats, lastState.floors, lastState.items, lastState.walls);
  draftBaseKey = typeof lastState.layoutKey === 'string' ? lastState.layoutKey : '';
  pruneUnderlays();
  tracePoints = [];
  selectedItem = -1;
  selectedVertex = -1;
  const position = draft.toFloors().findIndex(floor => floor.f === viewFloorId);
  draft.selectFloor(Math.max(position, 0));
  tool = 'chair';
  draftStart = draftSignature();
  $('panToggle').checked = false;
  say(draft.seatCount === 0
    ? t('도구를 고르고 칸을 누르거나 끌어서 의자를 그리세요. 장의자는 한 줄로 끌면 한 덩어리가 돼요.')
    : t('도구를 고르고 칸을 누르거나 끌어서 고치세요. 다 되면 [저장].'));
  render();
  // 판 크기 한도 밖 좌석처럼 편집기가 담지 못한 자리는 저장하면 사라지므로 미리 알린다.
  if (draft.dropped > 0) {
    noticeBox(t('배치도 고치기'), t('이 배치도에는 여기서 고칠 수 없는 자리가 {n}개 있어요. 그대로 저장하면 그 자리와 그 자리의 예약이 지워져요.', { n: draft.dropped }));
  }
}

let draftStart = '';
let draftBaseKey = ''; // 편집을 시작할 때 본 배치도(lastState)의 열쇠. 저장할 때 보내 다른 관리자의 수정을 덮지 않는다.

function draftSignature() {
  return draft ? JSON.stringify([draft.toSeats(), draft.toFloors(), draft.toItems(), draft.toWalls()]) : '';
}

function draftChanged() {
  return !!draft && draftSignature() !== draftStart;
}

async function cancelEdit() {
  if (busy || !draft) return;
  if (draftChanged() && !await confirmBox(t('배치도 고치기 그만'), t('저장하지 않은 고친 내용이 사라져요. 그만할까요?'))) return;
  if (busy) return;
  draft = null;
  say('');
  if (await afterEditEnds()) return;
  render();
  await refresh(true);
}

function eraseAsAisle(row1, col1, row2, col2) {
  if (draft.shape !== 'arc' || Math.abs(row1 - row2) < 2) return null;
  const geo = draft.geometry;
  const phi1 = geo.angleOf(row1, col1);
  const phi2 = geo.angleOf(row2, col2);
  if (Math.abs(phi1 - phi2) * geo.rowRadius(Math.max(row1, row2)) > CELL_W * 1.5) return null;
  const deg = Math.round((phi1 + phi2) * 90 / Math.PI) / 2;
  return draft.angle < MAX_ANGLE && Math.abs(deg) >= draft.angle / 2 ? null : deg;
}

function applyTool(row1, col1, row2, col2) {
  if (!draft || busy) return;
  const aisle = tool === 'erase' ? eraseAsAisle(row1, col1, row2, col2) : null;
  if (aisle !== null && draft.aisles.length < MAX_AISLES && aisleSupported()) {
    updateAisles([...draft.aisles, aisle]);
    say(t('앞에서 뒤로 지운 자리를 곧은 통로로 바꿨어요.'));
    render();
    return;
  }
  const error = draft.apply(tool, row1, col1, row2, col2);
  if (error) say(error);
  render();
}

async function resizeDraft(deltaRows, deltaCols) {
  if (!draft || busy) return;
  const rows = clamp(draft.rows + deltaRows, 1, MAX_ROWS);
  const cols = clamp(draft.cols + deltaCols, 1, MAX_COLS);
  const lost = draft.countOutside(rows, cols);
  if (lost > 0 && !await confirmBox(t('판 줄이기'), t('판 밖으로 나가는 의자 {n}개가 지워져요. 줄일까요?', { n: lost }))) return;
  if (!draft || busy) return;
  draft.resize(rows, cols);
  render();
}

function shapePreset(shape, angle) {
  return normalizeShape(shape) === 'grid' ? 'grid' : angle >= 300 ? 'round' : 'fan';
}

async function changeShape(shape, angle, align = draft && draft.align) {
  if (!draft) return;
  const lost = draft.countLostByShape(shape, angle, align);
  if (lost > 0 && !await confirmBox(t('모양 바꾸기'), t('새 모양에 들어가지 않는 의자 {n}개가 지워져요. 바꿀까요?', { n: lost }))) {
    render();
    return;
  }
  if (!draft) return;
  draft.setShape(shape, angle, align);
  if (tool === 'aisle' && draft.shape !== 'arc') tool = 'chair';
  render();
}

function aisleSupported() {
  if (!lastState || lastState.canAisle) return true;
  say(t('이 좌석 예약 시트가 아직 옛 판이라 통로를 저장할 수 없어요. 관리자 사용법의 새 판 배포를 해 주세요.'));
  return false;
}

function updateAisles(list) {
  if (!draft || draft.shape !== 'arc') return;
  const lost = draft.setAisles(list);
  if (lost > 0) say(t('통로 자리에 있던 의자 {n}개를 지웠어요.', { n: lost }));
}

async function clearAisles() {
  if (!draft || busy || draft.aisles.length === 0) return;
  if (!await confirmBox(t('통로 없애기'), t('그은 통로를 모두 없앨까요? 의자는 남은 자리에 다시 맞춰져요.'))) return;
  if (!draft) return;
  updateAisles([]);
  render();
}

async function setArcAlign(align) {
  if (!draft || busy || draft.shape !== 'arc' || draft.align === align) return;
  if (align === 'line' && lastState && !lastState.canAlign) {
    say(t('이 좌석 예약 시트가 아직 옛 판이라 앞뒤 맞추기를 저장할 수 없어요. 관리자 사용법의 새 판 배포를 해 주세요.'));
    return;
  }
  await changeShape(draft.shape, draft.angle, align);
}

async function setShapePreset(preset) {
  if (!draft || busy) return;
  const [shape, angle] = preset === 'fan' ? ['arc', FAN_ANGLE] : preset === 'round' ? ['arc', ROUND_ANGLE] : ['grid', 0];
  if (shapePreset(draft.shape, draft.angle) === preset) return;
  await changeShape(shape, angle);
}

function setStageWidth(stage) {
  if (!draft || busy || draft.cur.stage === stage) return;
  draft.cur.stage = stage;
  render();
}

async function changeAngle(delta) {
  if (!draft || busy || draft.shape !== 'arc') return;
  const angle = clamp(draft.angle + delta, MIN_ANGLE, MAX_ANGLE);
  if (angle !== draft.angle) await changeShape('arc', angle);
}

function addFloor() {
  if (!draft || busy) return;
  const error = draft.addFloor();
  if (!error) afterFloorChange();
  say(error || t('{floor}을 더했어요. 모양을 고르고 의자를 그리세요.', { floor: floorLabel(draft.current) }));
  render();
}

async function removeFloor() {
  if (!draft || busy || draft.floorCount <= 1) return;
  const name = floorLabel(draft.current);
  const floor = draft.cur;
  if (draft.currentFloorSeatCount > 0) {
    if (!await confirmBox(t('층 지우기'), t('{floor}의 의자 {n}개가 함께 지워져요. 지울까요?', { floor: name, n: draft.currentFloorSeatCount }))) return;
  } else if (floor.items.length > 0 || floor.outline) {
    if (!await confirmBox(t('층 지우기'), t('{floor}에 그린 외벽 · 물건도 함께 지워져요. 지울까요?', { floor: name }))) return;
  }
  if (!draft || draft.cur !== floor) return;
  if (underlay()) saveUnderlay(null);
  draft.removeCurrentFloor();
  afterFloorChange();
  say(t('{floor}을 지웠어요. [저장] 해야 반영돼요.', { floor: name }));
  render();
}

// ───────────── 구역 ─────────────

function blocksSupported() {
  if (!lastState || lastState.canBlocks) return true;
  say(t('이 좌석 예약 시트가 아직 옛 판이라 구역을 저장할 수 없어요. 관리자 사용법의 새 판 배포를 해 주세요.'));
  return false;
}

function selectBlock(index) {
  if (!draft || index === draft.block) return;
  draft.selectBlock(index);
  afterBlockChange();
  render();
}

function afterBlockChange() {
  selectedItem = -1;
  if ((tool === 'aisle' && draft.shape !== 'arc') || (tool === 'stage' && draft.block !== 0)) tool = 'chair';
}

function blockIndexAt(point) {
  const parts = draftParts();
  const order = [draft.block, ...parts.map(part => part.index).filter(index => index !== draft.block)];
  return order.find(index => parts[index].geo.hit(point.x, point.y, false)) ?? -1;
}

function blockBox(block) {
  const geo = SeatGeometry.forFloor(block);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { row, col } of allSlots(geo)) {
    const { x, y } = geo.place(row, col);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

function addBlock() {
  if (!draft || busy || !blocksSupported()) return;
  const error = draft.addBlock();
  if (!error) {
    afterBlockChange();
    tool = 'chair';
  }
  say(error || t("'{name}' 구역을 더했어요. [구역 옮기기] 로 자리를 잡고 의자를 그리세요.", { name: draft.blk.n }));
  render();
}

function copyBlock(mirror) {
  if (!draft || busy || !blocksSupported()) return;
  const source = draft.blk;
  const from = editorBlockName(draft.block);
  const base = SeatGeometry.forFloor(draft.cur);
  const error = draft.copyBlock(mirror, base.isArc ? 0 : base.cols * CELL_W / 2);
  if (error) {
    say(error);
    return;
  }
  const box = blockBox(source);
  const placed = blockBox(draft.blk);
  const overlaps = placed.minX < box.maxX + CELL_W && placed.maxX > box.minX - CELL_W && placed.minY < box.maxY + CELL_H && placed.maxY > box.minY - CELL_H;
  if (!mirror || overlaps) {
    const shift = box.maxX - placed.minX + CELL_W * 1.5;
    draft.moveBlock(draft.blk.x + shift, draft.blk.y + box.minY - placed.minY);
  }
  afterBlockChange();
  say(mirror
    ? t("'{from}' 구역을 좌우로 뒤집어 '{name}' 구역으로 복사했어요.", { from, name: draft.blk.n })
    : t("'{from}' 구역을 '{name}' 구역으로 복사했어요.", { from, name: draft.blk.n }));
  render();
}

async function removeBlock() {
  if (!draft || busy || draft.block === 0) return;
  const block = draft.blk;
  const name = editorBlockName(draft.block);
  if (block.cells.size > 0 && !await confirmBox(t('구역 지우기'), t("'{name}' 구역의 의자 {n}개가 함께 지워져요. 지울까요?", { name, n: block.cells.size }))) return;
  if (!draft || draft.blk !== block) return;
  draft.removeBlock();
  afterBlockChange();
  if (tool === 'move') tool = 'chair';
  say(t("'{name}' 구역을 지웠어요. [저장] 해야 반영돼요.", { name }));
  render();
}

function renameBlock() {
  if (!draft) return;
  const input = $('blockNameInput');
  if (busy) {
    input.value = draft.blk.n;
    return;
  }
  const name = cleanBlockName(input.value);
  if (name === draft.blk.n || !blocksSupported()) {
    input.value = draft.blk.n;
    return;
  }
  if (!name && draft.block !== 0) {
    input.value = draft.blk.n;
    say(t('구역 이름은 비울 수 없어요.'));
    return;
  }
  if (name && draft.blocks.some((block, index) => index !== draft.block && block.n === name)) {
    input.value = draft.blk.n;
    say(t("'{name}' 이름의 구역이 이미 있어요. 다른 이름을 써 주세요.", { name }));
    return;
  }
  draft.setBlockName(name);
  input.value = name;
  render();
}

function keepBlockCenter(change) {
  const block = draft.blk;
  const box = blockBox({ ...block, x: 0, y: 0, rot: 0, flip: false });
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const before = SeatGeometry.forFloor(block).toWorld(cx, cy);
  change();
  const after = SeatGeometry.forFloor(block).toWorld(cx, cy);
  draft.moveBlock(block.x + before.x - after.x, block.y + before.y - after.y);
}

function turnBlock(delta) {
  if (!draft || busy || draft.block === 0) return;
  keepBlockCenter(() => draft.turnBlock(delta));
  render();
}

function flipBlock() {
  if (!draft || busy || draft.block === 0) return;
  keepBlockCenter(() => draft.flipBlock());
  render();
}

function syncPills(panel, specs) {
  if (!panel.pillActions) {
    panel.addEventListener('click', event => {
      const pill = event.target.closest('button.pill');
      if (!pill || pill.parentNode !== panel) return;
      const run = panel.pillActions[[...panel.children].indexOf(pill)];
      if (run) run();
    });
  }
  panel.pillActions = specs.map(spec => spec.run);
  while (panel.children.length > specs.length) panel.lastChild.remove();
  specs.forEach((spec, index) => {
    let pill = panel.children[index];
    if (!pill) {
      pill = document.createElement('button');
      pill.type = 'button';
      panel.appendChild(pill);
    }
    pill.className = 'pill' + (spec.cls ? ' ' + spec.cls : '');
    if (pill.textContent !== spec.text) pill.textContent = spec.text;
    // 고르는 알약만 라디오로 읽히게 한다(층 더하기 같은 단추는 그냥 단추라 aria-checked 도 붙이지 않는다).
    if ('checked' in spec) {
      pill.setAttribute('role', 'radio');
      pill.setAttribute('aria-checked', String(!!spec.checked));
    } else {
      pill.removeAttribute('role');
      pill.removeAttribute('aria-checked');
    }
    pill.disabled = !!spec.disabled;
  });
}

function buildBlockPanel() {
  const specs = draft.blocks.map((block, index) => ({
    text: editorBlockName(index), checked: index === draft.block, disabled: busy,
    run: () => { if (!busy) selectBlock(index); }
  }));
  specs.push({ text: t('+ 구역'), cls: 'ghosty', disabled: busy || draft.blocks.length > MAX_BLOCKS, run: addBlock });
  syncPills($('blockPanel'), specs);
}

function onBlockDown(event) {
  const point = boardPoint(event);
  const tag = event.target.closest('.block-name');
  const index = tag ? draft.blocks.findIndex(block => block.b === Number(tag.dataset.b)) : blockIndexAt(point);
  if (index < 0) return false;
  if (index === 0) {
    say(t('기본 구역은 제자리에 있어요. 더한 구역만 옮길 수 있어요.'));
    return true;
  }
  if (index !== draft.block) selectBlock(index);
  const block = draft.blk;
  freeDrag = { type: 'block', b: block.b, x0: block.x, y0: block.y, cx: event.clientX, cy: event.clientY, dx: 0, dy: 0 };
  return true;
}

// ───────────── 도면 (관리자 브라우저에만) ─────────────

const UNDER_KEY = 'jjimkong.underlay';
const UNDER_MAX_SIDE = 1400;
// 인식은 도면보다 크게 읽는다. 큰 그림을 1400 으로 줄이면 의자 사이 틈이 뭉개져 의자를 못 찾는다.
const RECOGNIZE_MAX_SIDE = 2400;

function imageCanvas(image, side) {
  const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
let underCache = null;

function readUnderlays() {
  if (underCache) return underCache;
  let data = {};
  try { data = JSON.parse(localStorage.getItem(UNDER_KEY) || '{}'); } catch (e) { data = {}; }
  underCache = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return underCache;
}

// 다른 탭이 도면을 바꿨으면 다음에 읽을 때 새로 읽는다(옛 사본으로 저장해 그 탭의 도면을 지우지 않게).
function onUnderlayStored(event) {
  if (event.key !== UNDER_KEY && event.key !== null) return;
  underCache = null;
  if (draft && !busy && !freeDrag && !dragStart) render();
}

function underlayKey() {
  return store.conn && draft ? store.conn.url + '#' + draft.cur.id : '';
}

function underlay() {
  const value = underlayKey() ? readUnderlays()[underlayKey()] : null;
  return value && typeof value.src === 'string' && value.src.startsWith('data:image/') && value.w > 0 && value.h > 0 ? value : null;
}

function saveUnderlay(value) {
  const all = { ...readUnderlays() };
  if (value) all[underlayKey()] = value;
  else delete all[underlayKey()];
  try {
    localStorage.setItem(UNDER_KEY, JSON.stringify(all));
    underCache = all;
    return true;
  } catch (e) {
    say(t('도면이 너무 커서 이 브라우저에 담지 못했어요. 다른 층의 도면을 지우거나 더 작은 그림으로 해 주세요.'));
    return false;
  }
}

function pruneUnderlays() {
  if (!store.conn || !draft) return;
  const prefix = store.conn.url + '#';
  const ids = new Set(draft.floors.map(floor => String(floor.id)));
  const all = { ...readUnderlays() };
  let changed = false;
  for (const key of Object.keys(all)) {
    if (key.startsWith(prefix) && !ids.has(key.slice(prefix.length))) {
      delete all[key];
      changed = true;
    }
  }
  if (!changed) return;
  try {
    localStorage.setItem(UNDER_KEY, JSON.stringify(all));
    underCache = all;
  } catch (e) { /* 개인 창 등 */ }
}

function underlayCorners(value) {
  return value ? [[value.x, value.y], [value.x + value.w, value.y + value.h]] : [];
}

function drawUnderlay(value) {
  if (!value || value.off) return;
  const image = document.createElement('img');
  image.className = 'underlay';
  image.alt = '';
  image.src = value.src;
  Object.assign(image.style, {
    left: value.x + offsetX + 'px', top: value.y + offsetY + 'px',
    width: value.w + 'px', height: value.h + 'px', opacity: clamp(Number(value.o) || 0.4, 0.1, 0.9)
  });
  $('board').insertBefore(image, $('board').firstChild);
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
    image.src = url;
  });
}

async function pickUnderlay(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file || !draft) return;
  let image;
  try {
    image = await loadImage(file);
  } catch (e) {
    say(t('그림을 읽지 못했어요. 사진(JPG · PNG) 파일을 골라 주세요.'));
    return;
  }
  if (!draft) return;
  const canvas = imageCanvas(image, UNDER_MAX_SIDE);
  const src = canvas.toDataURL('image/jpeg', 0.72);
  const sharp = imageCanvas(image, RECOGNIZE_MAX_SIDE);
  if (await drawFromImage(sharp.getContext('2d'), sharp.width, sharp.height, src)) return;
  if (!draft) return;

  const parts = draftParts();
  const box = boundsOf(parts.map(part => ({ geo: part.geo, cells: allSlots(part.geo) })), [], 0);
  const w = Math.max(400, box.maxX - box.minX);
  const value = { src, x: Math.round(box.minX), y: Math.round(box.minY), w: Math.round(w), h: Math.round(w * canvas.height / canvas.width), o: 0.4 };
  if (!saveUnderlay(value)) return;
  tool = 'under';
  say((recognizeNote ? recognizeNote + ' ' : '') + t('도면을 깔았어요. 끌어서 옮기고 크기를 맞춘 뒤, 그 위에 의자를 따라 그리세요.'));
  recognizeNote = '';
  render();
}

let recognizeNote = '';

async function drawFromImage(context, width, height, src) {
  let plan = null;
  try {
    plan = recognizeLayout(context.getImageData(0, 0, width, height).data, width, height, { rowH: !lastState || lastState.canRowH });
  } catch (e) {
    plan = null;
  }
  recognizeNote = '';
  if (!plan || plan.error || plan.placed < 6) {
    // 의자를 못 찾았으면(너무 복잡한 그림 · 사진 포함) 말없이 넘기지 않고 도면만 깐다고 알린다.
    recognizeNote = t('그림에서 의자를 찾지 못해 도면만 깔았어요.');
    return false;
  }
  if (plan.blocks.length > 1 && lastState && !lastState.canBlocks) {
    say(t('이 좌석 예약 시트가 아직 옛 판이라 구역을 저장할 수 없어요. 관리자 사용법의 새 판 배포를 해 주세요.'));
    return false;
  }
  const before = draft;
  const floor = draft.cur;
  const had = draft.currentFloorSeatCount > 0 || floor.items.length > 0 || !!floor.outline;
  const text = had
    ? t('그림에서 의자 {n}개를 찾았어요. 지금 층의 의자 · 구역 · 외벽 · 물건을 모두 지우고 그림과 똑같이 그릴까요? [아니요] 를 누르면 도면만 깔아요.', { n: plan.placed })
    : t('그림에서 의자 {n}개를 찾았어요. 그림과 똑같이 그릴까요? [아니요] 를 누르면 도면만 깔아요.', { n: plan.placed });
  if (!await confirmBox(t('그림대로 그리기'), text)) return false;
  if (!draft || draft !== before || draft.cur !== floor || busy) return true;
  const error = draft.replaceFloor(plan);
  if (error) {
    say(error);
    return false;
  }
  saveUnderlay({ src, ...plan.underlay, o: 0.4, k: 1 });
  tool = 'chair';
  afterFloorChange();
  say(t('그림대로 의자 {n}개를 그렸어요. 도면과 비교해 보고 다르면 고친 뒤 [저장] 하세요.', { n: draft.currentFloorSeatCount }) +
    (plan.dropped > 0 ? ' ' + t('그림에서 찾은 의자 {n}개는 옮기지 못했어요. 직접 더해 주세요.', { n: plan.dropped }) : '') +
    (plan.approx ? ' ' + t('의자가 붙어 있어 한 줄의 의자 수는 어림했어요. 줄마다 확인해 주세요.') : '') +
    (Math.abs(plan.tilt || 0) >= 3 ? ' ' + t('도면이 기울어 있어 바로 세워 그렸어요. 밑그림과 조금 어긋날 수 있어요.') : '') +
    (lastState && !lastState.canRowH ? ' ' + t('시트가 옛 판이라 줄 간격은 비슷하게만 맞췄어요. 관리자 사용법의 새 판 배포를 하면 그림과 똑같이 그려요.') : ''));
  render();
  return true;
}

function changeUnderlay(change) {
  const value = underlay();
  if (!draft || busy || !value) return;
  const next = { ...value };
  change(next);
  if (saveUnderlay(next)) render();
}

function scaleUnderlay(factor) {
  changeUnderlay(value => {
    const w = clamp(value.w * factor, 100, 20000);
    const h = value.h * w / value.w;
    value.x = Math.round(value.x + (value.w - w) / 2);
    value.y = Math.round(value.y + (value.h - h) / 2);
    value.w = Math.round(w);
    value.h = Math.round(h);
  });
}

function fadeUnderlay(delta) {
  changeUnderlay(value => { value.o = Math.round(clamp((Number(value.o) || 0.4) + delta, 0.1, 0.9) * 10) / 10; });
}

function toggleUnderlay() {
  const value = underlay();
  if (!draft || busy || !value) return;
  const off = !value.off;
  if (!saveUnderlay({ ...value, off })) return;
  if (off && (tool === 'under' || isTraceTool())) tool = 'chair';
  tracePoints = [];
  say(off ? t('도면을 숨겼어요. 다시 보려면 [도면 보이기] 를 누르세요.') : t('도면을 다시 보여요.'));
  render();
}

function clearUnderlay() {
  if (!draft || busy || !underlay()) return;
  if (!saveUnderlay(null)) return;
  if (tool === 'under' || isTraceTool()) tool = 'chair';
  tracePoints = [];
  say(t('도면을 지웠어요.'));
  render();
}

function onUnderDown(event) {
  const value = underlay();
  const point = boardPoint(event);
  if (!value || point.x < value.x || point.x > value.x + value.w || point.y < value.y || point.y > value.y + value.h) return false;
  freeDrag = { type: 'under', cx: event.clientX, cy: event.clientY, dx: 0, dy: 0 };
  return true;
}

// ───────────── 도면 따라 구역 만들기 ─────────────

let tracePoints = [];
let traceTarget = 'new';
let traceAnswer = null;

function isTraceTool(name = tool) {
  return name === 'trace' || name === 'traceArc';
}

function traceStepText() {
  const steps = tool === 'traceArc'
    ? [t('① 첫 줄(앞쪽) 한쪽 끝 의자를 누르세요.'), t('② 첫 줄 가운데쯤 의자를 누르세요.'), t('③ 첫 줄 다른 쪽 끝 의자를 누르세요.'), t('④ 맨 뒷줄 의자 아무거나 누르세요. 한 줄뿐이면 첫 줄 의자를 한 번 더 누르세요.')]
    : [t('① 첫 줄(앞쪽) 한쪽 끝 의자를 누르세요.'), t('② 첫 줄 다른 쪽 끝 의자를 누르세요.'), t('③ 맨 뒷줄 의자 아무거나 누르세요. 한 줄뿐이면 첫 줄 의자를 한 번 더 누르세요.')];
  return steps[Math.min(tracePoints.length, steps.length - 1)];
}

function onTraceDown(event) {
  if (!underlay()) return false;
  tracePoints.push(boardPoint(event));
  if (tracePoints.length >= (tool === 'traceArc' ? 4 : 3)) finishTrace();
  else render();
  return true;
}

function drawTraceMarks() {
  if (!isTraceTool()) return;
  tracePoints.forEach((point, index) => {
    const mark = document.createElement('div');
    mark.className = 'free trace-mark';
    mark.textContent = String(index + 1);
    mark.style.left = point.x + offsetX + 'px';
    mark.style.top = point.y + offsetY + 'px';
    $('board').appendChild(mark);
  });
}

function showTraceMessage(text) {
  $('traceMessage').textContent = text;
  $('traceMessage').hidden = !text;
}

function syncTraceTarget() {
  $('traceTarget').querySelectorAll('[data-target]').forEach(pill => pill.setAttribute('aria-checked', String(pill.dataset.target === traceTarget)));
}

function askTrace(measure, value, baseOk) {
  const scaled = value.k === 1;
  $('traceSeatsInput').value = scaled ? Math.max(2, Math.round(measure.span / CELL_W) + 1) : '';
  $('traceRowsInput').value = measure.depth < CELL_H / 2 ? 1 : value.rp > 0 ? Math.max(1, Math.round(measure.depth / value.rp) + 1) : '';
  $('traceText').textContent = scaled
    ? t('도면에서 센 수와 다르면 고쳐 주세요.')
    : t('도면에서 첫 줄 의자 수와 줄 수를 세어 적어 주세요. 처음 한 번은 이 수로 도면 크기를 의자 간격에 맞춰요.');
  const canNew = blocksSupported();
  const canThis = draft.block !== 0 || baseOk;
  traceTarget = canNew && (draft.blk.cells.size > 0 || !canThis) ? 'new' : 'this';
  $('traceTarget').querySelector('[data-target="new"]').hidden = !canNew;
  $('traceThisButton').hidden = !canThis;
  $('traceThisButton').textContent = t("'{name}' 구역 바꾸기", { name: editorBlockName(draft.block) });
  syncTraceTarget();
  showTraceMessage('');
  traceAnswer = null;
  const dialog = $('traceDialog');
  dialog.returnValue = '';
  dialog.showModal();
  ($('traceSeatsInput').value ? $('traceRowsInput') : $('traceSeatsInput')).focus();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes' ? traceAnswer : null), { once: true });
  });
}

function submitTrace(event) {
  if (event.submitter && event.submitter.value !== 'yes') return;
  event.preventDefault();
  const seats = Number($('traceSeatsInput').value);
  const rows = Number($('traceRowsInput').value);
  if (!Number.isInteger(seats) || seats < 2 || seats > MAX_COLS) return showTraceMessage(t('첫 줄 의자 수는 2~{n}개로 적어 주세요.', { n: MAX_COLS }));
  if (!Number.isInteger(rows) || rows < 1 || rows > MAX_ROWS) return showTraceMessage(t('줄 수는 1~{n}줄로 적어 주세요.', { n: MAX_ROWS }));
  traceAnswer = { seats, rows, asNew: traceTarget === 'new' };
  $('traceDialog').close('yes');
}

async function finishTrace() {
  const kind = tool === 'traceArc' ? 'arc' : 'grid';
  const points = tracePoints.slice();
  tracePoints = [];
  const value = underlay();
  let measure = measureTrace(kind, points);
  if (!value || measure.error) {
    if (measure.error) say(measure.error === 'flat' ? t('누른 점이 거의 한 줄로 놓였어요. 네모 구역으로 해 보세요.') : t('첫 줄 양 끝을 너무 가깝게 눌렀어요. 다시 눌러 주세요.'));
    render();
    return;
  }
  render();
  const pose = fitTrace(kind, points, 10, 2);
  const baseOk = !pose.error && !pose.flip && Math.abs(pose.rot) <= 3;
  if (!baseOk && draft.block === 0 && !blocksSupported()) {
    say(t('기본 구역은 돌리거나 뒤집을 수 없어요. 첫 줄 왼쪽 끝부터 누르거나 [새 구역으로] 를 골라 주세요.'));
    return;
  }
  const before = draft;
  const answer = await askTrace(measure, value, baseOk);
  if (!answer || !draft || draft !== before || busy || underlay() !== value) return;

  const next = { ...value };
  let pts = points;
  if (next.k !== 1) {
    const factor = CELL_W * (answer.seats - 1) / measure.span;
    const w = value.w * factor;
    if (!(w >= 100 && w <= 20000)) {
      say(t('도면 크기를 맞추지 못했어요. 의자 수와 누른 자리를 다시 확인해 주세요.'));
      return;
    }
    const origin = points[0];
    const scale = point => ({ x: origin.x + (point.x - origin.x) * factor, y: origin.y + (point.y - origin.y) * factor });
    pts = points.map(scale);
    const corner = scale({ x: value.x, y: value.y });
    Object.assign(next, { x: Math.round(corner.x), y: Math.round(corner.y), w: Math.round(w), h: Math.round(value.h * factor), k: 1 });
    measure = measureTrace(kind, pts);
  }
  if (!(next.rp > 0) && answer.rows > 1 && measure.depth > 0) next.rp = measure.depth / (answer.rows - 1);

  const spec = fitTrace(kind, pts, answer.seats, answer.rows);
  if (spec.error) {
    say(t('누른 점이 거의 한 줄로 놓였어요. 네모 구역으로 해 보세요.'));
    return;
  }
  const asNew = answer.asNew && blocksSupported();
  const onBase = !asNew && draft.block === 0;
  if (onBase) {
    if (spec.flip || Math.abs(spec.rot) > 3) {
      say(t('기본 구역은 돌리거나 뒤집을 수 없어요. 첫 줄 왼쪽 끝부터 누르거나 [새 구역으로] 를 골라 주세요.'));
      return;
    }
    next.x = Math.round(next.x - spec.x);
    next.y = Math.round(next.y - spec.y);
  }
  const target = draft.blk;
  if (!asNew && target.cells.size > 0 &&
    !await confirmBox(t('구역 바꾸기'), t("'{name}' 구역의 의자 {n}개를 지우고 도면대로 새로 깔아요. 할까요?", { name: editorBlockName(draft.block), n: target.cells.size }))) return;
  if (!draft || draft !== before || busy || draft.blk !== target || underlay() !== value) return;

  const error = draft.traceBlock(spec, asNew);
  if (error) {
    say(error);
    return;
  }
  if (onBase) {
    for (const block of draft.cur.blocks) {
      block.x = Math.round(block.x - spec.x);
      block.y = Math.round(block.y - spec.y);
    }
  }
  saveUnderlay(next);
  afterBlockChange();
  say(t("'{name}' 구역에 의자 {n}개를 깔았어요. 다른 구역도 같은 방법으로 누르세요.", { name: editorBlockName(draft.block), n: draft.blk.cells.size }));
  render();
}

// ───────────── 관리자: 배치도 파일(내려받기 · 불러오기) ─────────────
// 다음 모임 · 다른 시트에서 같은 배치도를 다시 쓰게 한다. 눈으로 볼 수 있게 JPG 그림으로 내려받고,
// 그림 파일 안(APP9 조각)에 배치도 값(의자 · 구역 · 외벽 · 물건)을 함께 넣어 불러올 때 그대로 되살린다. 예약 · 이름은 담지 않는다.
// 메신저가 사진을 다시 압축하면 이 값이 지워진다 — 그때는 불러오지 못한다고 알린다.

const LAYOUT_FILE_APP = 'jjimkong-layout';
const LAYOUT_FILE_MAX = 30 * 1024 * 1024;
const LAYOUT_TAG = new TextEncoder().encode(LAYOUT_FILE_APP + '\0');
const LAYOUT_CHUNK = 60000;
const PICTURE_MAX_SIDE = 4096;
const PICTURE_COLORS = {
  paper: '#f4f5f7', room: '#ffffff', wall: '#6b7280', line: '#9099a6', text: '#161a20', muted: '#6b7280', seat: '#ffffff',
  stage: '#e7e9ee', extra: '#d97706', designated: '#db2777', designatedBg: '#fdeef5', door: '#f59e0b', doorBg: '#fde9c4', window: '#0ea5e9', windowBg: '#d3eefb', thing: '#e7e9ee'
};

function layoutData() {
  return { app: LAYOUT_FILE_APP, v: 1, seats: draft.toSeats(), floors: draft.toFloors(), items: draft.toItems(), walls: draft.toWalls() };
}

function roundedRect(context, x, y, w, h, radii) {
  const [tl, tr, br, bl] = radii;
  context.beginPath();
  context.moveTo(x + tl, y);
  context.lineTo(x + w - tr, y);
  context.arcTo(x + w, y, x + w, y + tr, tr);
  context.lineTo(x + w, y + h - br);
  context.arcTo(x + w, y + h, x + w - br, y + h, br);
  context.lineTo(x + bl, y + h);
  context.arcTo(x, y + h, x, y + h - bl, bl);
  context.lineTo(x, y + tl);
  context.arcTo(x, y, x + tl, y, tl);
  context.closePath();
}

// 배치도를 보기 화면과 같은 자리 · 모양으로 캔버스에 그린다(밝은 바탕, 층이 여럿이면 위에서 아래로).
function drawLayoutPicture(data) {
  const C = PICTURE_COLORS;
  const MARGIN = 28;
  const TITLE = 34;
  const font = getComputedStyle(document.body).fontFamily || 'sans-serif';
  const sheets = [];
  data.floors.forEach((floor, position) => {
    const cells = data.seats.filter(seat => seat.f === floor.f);
    const things = data.items.filter(item => item.f === floor.f);
    const wall = data.walls.find(entry => entry.f === floor.f);
    const outline = wall ? wall.points : null;
    if (cells.length === 0 && things.length === 0 && !outline) return;
    const parts = viewParts(floor, cells);
    const front = frontRect(parts[0].geo, parts[0].cells, floor);
    const names = blockNames(parts, -1, front);
    const box = boundsOf(parts, [...(outline || []), ...thingPoints(things, outline), ...frontCorners(front), ...names.map(name => [name.x, name.y])], MARGIN);
    sheets.push({ position, parts, front, names, things, outline, box });
  });
  if (sheets.length === 0) return null;

  const titled = data.floors.length > 1;
  const width = Math.max(...sheets.map(sheet => sheet.box.maxX - sheet.box.minX));
  const height = sheets.reduce((sum, sheet) => sum + sheet.box.maxY - sheet.box.minY + (titled ? TITLE : 0), 0);
  const scale = Math.min(2, PICTURE_MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  const context = canvas.getContext('2d');
  context.scale(scale, scale);
  context.fillStyle = C.paper;
  context.fillRect(0, 0, width, height);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  const write = (text, x, y, size, color, weight = 600) => {
    context.font = `${weight} ${size}px ${font}`;
    context.fillStyle = color;
    context.fillText(text, x, y);
  };

  let top = 0;
  for (const sheet of sheets) {
    const { box, parts, front, outline } = sheet;
    if (titled) {
      context.textAlign = 'left';
      write(floorLabel(sheet.position), MARGIN, top + TITLE / 2 + 4, 15, C.text, 700);
      context.textAlign = 'center';
      top += TITLE;
    }
    context.save();
    context.beginPath();
    context.rect(0, top, width, box.maxY - box.minY);
    context.clip();
    context.translate((width - (box.maxX - box.minX)) / 2 - box.minX, top - box.minY);

    if (outline && outline.length >= 3) {
      context.beginPath();
      outline.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
      context.closePath();
      context.fillStyle = C.room;
      context.fill();
      context.lineWidth = 9;
      context.strokeStyle = C.wall;
      context.stroke();
    }

    const geo = parts[0].geo;
    if (geo.isArc) {
      const radius = stageRadius(geo);
      context.beginPath();
      context.arc(0, 0, radius, 0, Math.PI * 2);
      context.fillStyle = C.stage;
      context.fill();
      context.lineWidth = 1;
      context.strokeStyle = C.line;
      context.stroke();
      write(t('무대'), 0, isHalfStage(geo) ? radius - 20 : 0, 12, C.muted);
    }
    if (front) {
      roundedRect(context, front.left, front.top, front.right - front.left, front.bottom - front.top, [6, 6, 6, 6]);
      context.fillStyle = C.stage;
      context.fill();
      context.lineWidth = 1;
      context.strokeStyle = C.line;
      context.stroke();
      write(t('앞 (강단)'), (front.left + front.right) / 2, (front.top + front.bottom) / 2, 12, C.muted);
    }

    for (const aisle of gridAisles(parts, sheet.things)) {
      context.save();
      context.globalAlpha = 0.6;
      context.lineWidth = 2;
      context.lineCap = 'round';
      context.strokeStyle = C.muted;
      context.setLineDash([6, 6]);
      for (const points of aisle.lines) {
        context.beginPath();
        points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
        context.stroke();
      }
      context.restore();
      const label = t('통로');
      context.font = `700 11px ${font}`;
      const along = aisle.upright && context.measureText(label).width > aisle.room ? 90 : 0;
      context.save();
      context.translate(aisle.x, aisle.y);
      context.rotate(uprightAngle(aisle.rot + along) * Math.PI / 180);
      write(label, 0, 1, 11, C.muted, 700);
      context.restore();
    }

    for (const part of parts) {
      const benchCells = new Set(part.seats.filter(seat => seat.kind === 'pew' && seat.bench).map(seat => seat.r + ',' + seat.c + ',' + seat.bench));
      for (const seat of part.seats) {
        const { x, y, rotation } = part.geo.place(seat.r, seat.c);
        const joinLeft = !!seat.bench && benchCells.has(seat.r + ',' + (seat.c - 1) + ',' + seat.bench);
        const joinRight = !!seat.bench && benchCells.has(seat.r + ',' + (seat.c + 1) + ',' + seat.bench);
        const left = joinLeft ? -CELL_W / 2 : -CELL_W / 2 + 3;
        const right = joinRight ? CELL_W / 2 : CELL_W / 2 - 3;
        const halfH = CELL_H / 2 - 3;
        context.save();
        context.translate(x, y);
        if (rotation) context.rotate(rotation * Math.PI / 180);
        roundedRect(context, left, -halfH, right - left, halfH * 2, [joinLeft ? 0 : 7, joinRight ? 0 : 7, joinRight ? 0 : 7, joinLeft ? 0 : 7]);
        context.globalAlpha = seat.blocked ? 0.45 : 1;
        context.fillStyle = seat.blocked ? C.paper : seat.ds ? C.designatedBg : C.seat;
        context.fill();
        context.lineWidth = seat.kind === 'extra' ? 2 : 1.2;
        context.strokeStyle = seat.kind === 'extra' ? C.extra : seat.ds ? C.designated : C.line;
        context.setLineDash(seat.kind === 'extra' ? [5, 4] : []);
        context.stroke();
        context.setLineDash([]);
        context.fillStyle = C.line;
        if (seat.kind === 'desk') context.fillRect(left + 3, -halfH, right - left - 6, 4);
        if (seat.kind === 'pew') context.fillRect(left + (joinLeft ? 0 : 3), halfH - 3, right - left - (joinLeft ? 0 : 3) - (joinRight ? 0 : 3), 3);
        if (rotation) context.rotate(-rotation * Math.PI / 180);
        const label = seat.blocked ? '×' : shortLabel(seat.label);
        const sub = seat.blocked ? '' : seat.ds ? t('지정석') : seat.kind === 'extra' ? t('보조') : '';
        write(label, 0, sub ? -5 : 1, label.length > 7 ? 9 : label.length > 5 ? 10 : 12, seat.blocked ? C.muted : C.text, 700);
        if (sub) write(sub, 0, 9, 9, seat.ds ? C.designated : C.muted, 500);
        context.restore();
      }
    }

    for (const item of sheet.things) {
      const info = ITEMS[item.kind];
      if (!info) continue;
      const angle = uprightAngle(item.a || 0);
      const radians = angle * Math.PI / 180;
      const look = {
        door: [62, 12, C.doorBg, C.door, 2], window: [76, 9, C.windowBg, C.window, 2], tv: [72, 10, C.thing, C.text, 3], ac: [52, 14, C.thing, C.line, 4],
        speaker: [34, 34, C.thing, C.line, 17], pillar: [30, 30, C.line, C.line, 3], pulpit: [70, 26, C.stage, C.line, 5]
      }[item.kind];
      if (!look) continue;
      const [w, h, fill, stroke, radius] = look;
      context.save();
      context.translate(item.x, item.y);
      context.rotate(radians);
      roundedRect(context, -w / 2, -h / 2, w, h, [radius, radius, radius, radius]);
      context.fillStyle = fill;
      context.fill();
      context.lineWidth = 2;
      context.strokeStyle = stroke;
      context.stroke();
      if (item.kind === 'pulpit') write(t(info.name), 0, 1, 11, C.muted);
      context.restore();
      if (UNLABELLED.includes(item.kind)) continue;
      const { nx, ny } = labelSide(item, outline);
      context.font = `600 10px ${font}`;
      const gap = labelGap(item, nx, context.measureText(t(info.name)).width);
      write(t(info.name), item.x + nx * gap, item.y + ny * gap, 10, C.muted);
    }

    for (const name of sheet.names) {
      context.font = `700 12px ${font}`;
      const w = context.measureText(name.text).width + 16;
      roundedRect(context, name.x - w / 2, name.y - 10, w, 20, [10, 10, 10, 10]);
      context.fillStyle = C.room;
      context.fill();
      context.lineWidth = 1;
      context.strokeStyle = C.line;
      context.stroke();
      write(name.text, name.x, name.y + 1, 12, C.text, 700);
    }
    context.restore();
    top += box.maxY - box.minY;
  }
  return canvas;
}

// JPG 의 맨 앞(SOI 바로 뒤)에 배치도 값을 APP9 조각으로 끼운다. 한 조각은 64KB 를 못 넘어 여러 조각으로 나눈다.
function embedLayout(jpeg, data) {
  const payload = new TextEncoder().encode(JSON.stringify(data));
  const pieces = [jpeg.subarray(0, 2)];
  for (let at = 0; at < payload.length; at += LAYOUT_CHUNK) {
    const chunk = payload.subarray(at, at + LAYOUT_CHUNK);
    const length = 2 + LAYOUT_TAG.length + chunk.length;
    pieces.push(new Uint8Array([0xff, 0xe9, length >> 8, length & 0xff]), LAYOUT_TAG, chunk);
  }
  pieces.push(jpeg.subarray(2));
  return new Blob(pieces, { type: 'image/jpeg' });
}

// JPG 에서 배치도 값을 꺼낸다. JPG 가 아니면 undefined, JPG 인데 값이 없으면(다시 압축된 사진) null.
function extractLayout(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  const chunks = [];
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const length = bytes[at + 2] << 8 | bytes[at + 3];
    if (length < 2 || at + 2 + length > bytes.length) break;
    const body = bytes.subarray(at + 4, at + 2 + length);
    if (marker === 0xe9 && body.length > LAYOUT_TAG.length && LAYOUT_TAG.every((value, index) => body[index] === value)) chunks.push(body.subarray(LAYOUT_TAG.length));
    at += 2 + length;
  }
  if (chunks.length === 0) return null;
  const joined = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(joined));
  } catch (e) {
    return null;
  }
}

async function downloadLayout() {
  if (!draft || busy) return;
  if (draft.seatCount === 0) {
    say(t('의자를 하나 이상 그려 주세요.'));
    return;
  }
  const data = layoutData();
  let file = null;
  try {
    const canvas = drawLayoutPicture(data);
    const blob = canvas && await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (blob) file = embedLayout(new Uint8Array(await blob.arrayBuffer()), data);
  } catch (e) {
    file = null;
  }
  if (!file) {
    say(t('배치도 그림을 만들지 못했어요. 다시 눌러 주세요.'));
    return;
  }
  const room = String((lastState && lastState.room) || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'jjimkong-layout' + (room ? '-' + room : '') + '.jpg';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  say(t('배치도 그림(JPG)을 내려받았어요. 다음에 [배치도 불러오기] 로 다시 쓸 수 있어요.'));
}

// 고른 파일에서 배치도 값을 읽는다. data: JPG 가 아니면 undefined, 값이 없는 JPG 면 null. loaded: 되살린 배치도(없으면 null).
async function readLayoutFile(file) {
  let data;
  let loaded = null;
  try {
    if (file.size > LAYOUT_FILE_MAX) throw new Error('size');
    data = extractLayout(new Uint8Array(await file.arrayBuffer()));
    if (data && data.app === LAYOUT_FILE_APP && Array.isArray(data.seats)) {
      loaded = LayoutDraft.fromSeats(data.seats, data.floors, data.items, data.walls);
    }
  } catch (e) {
    loaded = null;
  }
  return { data, loaded: loaded && loaded.seatCount > 0 ? loaded : null };
}

async function applyLoadedLayout(loaded) {
  if (!draft || busy) return;
  if (draft.seatCount > 0 &&
    !await confirmBox(t('배치도 불러오기'), t('지금 배치도를 지우고 파일의 배치도(의자 {n}개)로 바꿔요. 불러올까요?', { n: loaded.seatCount }))) return;
  if (!draft || busy) return;
  draft = loaded;
  tool = 'chair';
  afterFloorChange();
  say(t('배치도를 불러왔어요(의자 {n}개). 확인하고 [저장] 을 눌러 주세요.', { n: loaded.seatCount }));
  render();
}

async function pickLayoutFile(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file || !draft || busy) return;
  const { data, loaded } = await readLayoutFile(file);
  if (!loaded) {
    say(data === null
      ? t('이 그림에는 배치도 정보가 없어요. 메신저에 사진으로 보내면 정보가 지워져요. [배치도 내려받기] 로 받은 JPG 파일을 그대로 골라 주세요.')
      : t('배치도 파일을 읽지 못했어요. [배치도 내려받기] 로 받은 JPG 파일을 골라 주세요.'));
    return;
  }
  await applyLoadedLayout(loaded);
}

async function saveLayoutNow() {
  if (!store.conn || !isAdmin() || !draft || busy) return;
  if (draft.usesBlocks && lastState && !lastState.canBlocks) {
    say(t('이 좌석 예약 시트가 아직 옛 판이라 구역을 저장할 수 없어요. 관리자 사용법의 새 판 배포를 해 주세요.'));
    return;
  }
  if (draft.usesExt && lastState && !lastState.canExt) {
    say(t('이 좌석 예약 시트가 아직 옛 판이라 줄을 늘린 배치도를 저장할 수 없어요. 관리자 사용법의 새 판 배포를 해 주세요.'));
    return;
  }
  const badFloor = draft.floors.findIndex(floor => {
    const names = blocksOf(floor).map(block => block.n);
    return floor.blocks.some(block => !block.n) || names.some((name, index) => name && names.indexOf(name) !== index);
  });
  if (badFloor >= 0) {
    draft.selectFloor(badFloor);
    afterFloorChange();
    render();
    say(t('이름이 없거나 겹치는 구역이 있어요. 구역 이름을 고친 뒤 저장해 주세요.'));
    return;
  }
  const newSeats = draft.toSeats();

  if (newSeats.length === 0) {
    say(t('의자를 하나 이상 그려 주세요.'));
    return;
  }

  const conn = store.conn;
  setBusy(true);
  const fresh = await getState(conn, idFor(conn.url));
  if (conn !== store.conn) return;
  setBusy(false);
  if (!draft) return;
  const taken = fresh.ok && Array.isArray(fresh.taken) ? fresh.taken : lastState ? lastState.taken : [];
  if (taken.length > 0) {
    const kept = new Set(newSeats.filter(seat => !seat.blocked).map(seat => seat.id));
    const lost = taken.filter(item => !kept.has(item.seat)).length;
    if (lost > 0 && !await confirmBox(t('배치도 저장'), t('지우거나 비워 두는 자리에 예약이 {n}개 있어요. 저장하면 그 예약은 취소돼요(기록 탭에 남아요). 저장할까요?', { n: lost }))) return;
  }
  if (conn !== store.conn || !draft || busy) return;

  const newItems = draft.toItems();
  const newWalls = draft.toWalls();
  if ((newItems.length > 0 || newWalls.length > 0) && lastState && !lastState.itemsSupported &&
    !await confirmBox(t('배치도 저장'), t('이 좌석 예약 시트가 옛 판이라 외벽 · 물건은 저장되지 않아요(관리자 사용법의 새 판 배포를 해 주세요). 의자만 저장할까요?'))) return;
  if (conn !== store.conn || !draft || busy) return;

  setBusy(true);
  say(t('배치도 저장하는 중…'));
  const newFloors = draft.toFloors();
  const response = await postLayout(conn, idFor(conn.url), newSeats, newFloors, newItems, newWalls, draftBaseKey);
  if (conn !== store.conn) return;
  setBusy(false);
  if (!draft) return;

  if (!response.ok) {
    say(tm(response.message) || '');
    return;
  }

  viewFloorId = newFloors[clamp(draft.current, 0, newFloors.length - 1)].f;
  viewFloorChosen = true;
  draft = null;
  say(lastState && lastState.published ? t('배치도를 저장했어요.') : t('배치도를 저장했어요. 다 됐으면 [공개] 를 켜 주세요.'));
  if (await afterEditEnds()) return;
  render();
  await refresh(false);
}

// ───────────── 그리기 ─────────────

let geometry = null;
let offsetX = 0;
let offsetY = 0;
let builtKey = '';
let seatButtons = new Map();
let seatSpots = new Map(); // 좌석 단추 → 판 위의 자리. 방향키로 옆 자리를 찾는 데 쓴다.
let rovingId = '';         // Tab 으로 좌석표에 들어올 때 초점을 받는 좌석(나머지는 방향키로 간다)
let editorCells = new Map();
let zoom = 1;

function render() {
  const connected = isConnected();
  $('connectView').hidden = connected;
  $('seatView').hidden = !connected;
  $('roomLine').hidden = !connected;
  $('topbarSep').hidden = !connected;
  $('topbarActions').hidden = !connected;

  if (!connected) {
    $('nameInput').value = $('nameInput').value || store.name;
    clearBoard();
    return;
  }

  const admin = isAdmin();
  const state = lastState;
  $('roomName').textContent = (state && state.room) || store.conn.room || t('좌석 예약');
  $('adminBadge').hidden = !admin;
  $('connFingerprint').textContent = connFingerprint || '—';
  if (document.activeElement !== $('myNameInput')) $('myNameInput').value = store.name;

  const open = seats.filter(seat => seat.state !== 'blocked').length;
  const reserved = seats.filter(seat => seat.state === 'taken' || seat.state === 'mine').length;
  const free = seats.filter(seat => seat.state === 'free' || (admin && seat.state === 'designated')).length;
  const mine = seats.filter(seat => seat.state === 'mine').map(seat => seat.label);
  const percent = open ? Math.round(reserved / open * 100) : 0;
  $('statTotal').textContent = open;
  $('statReserved').textContent = reserved;
  $('statFree').textContent = free;
  $('legendDesignated').hidden = !(editing() ? draft.hasDesignated : seats.some(seat => seat.ds));
  $('statMine').textContent = mine.length ? mine.join(', ') : '—';
  $('statMeter').style.width = percent + '%';
  $('reservedCount').textContent = open ? t('{n}% 찼어요', { n: percent }) : '';

  const phase = loadFailed ? 'failed' : !state ? 'loading' : !state.published ? 'off' : state.isOpen ? 'on' : 'closed';
  $('statusChip').textContent = { failed: t('연결 안 됨'), loading: t('불러오는 중'), off: t('공개 전'), on: t('예약 중'), closed: t('예약 시간 아님') }[phase];
  $('statusChip').className = 'chip ' + (phase === 'failed' ? 'closed' : phase);

  let mineText = '';
  if (state) {
    const shown = new Set(seats.map(seat => seat.id));
    const ghosts = state.taken.filter(item => item.mine && !shown.has(item.seat)).length;
    if (ghosts > 0) {
      const ghostText = t('배치도에 없는 자리의 내 예약 {n}개 — 관리자가 배치도를 한 번 저장하면 정리돼요', { n: ghosts });
      mineText = mineText ? mineText + ' · ' + ghostText : ghostText;
    }
  }
  $('mySeats').textContent = mineText;

  $('statusText').textContent = loadFailed
    ? (state ? t('연결이 끊겨 좌석표가 지금 상태와 다를 수 있어요. [새로 고침] 을 눌러 주세요.') : t('좌석표를 불러오지 못했어요. 인터넷 연결을 확인하고 [새로 고침] 을 눌러 주세요.'))
    : state ? statusText(state) : t('불러오는 중…');
  $('statusText').hidden = editing();

  $('adminPanel').hidden = !admin;
  if (admin && state) {
    $('publishedToggle').checked = !!state.published;
    $('showNamesToggle').checked = state.showNames !== false;
    showMax(state.maxPerPerson);
    $('sessionText').textContent = t('{n}회차', { n: state.session || 1 });
  }
  $('adminControls').hidden = editing();
  $('adminActions').hidden = editing();
  $('teamBox').hidden = !admin || !state || editing();
  if (admin && state && !editing()) renderTeam(state);
  $('editorPanel').hidden = !editing();
  $('guideLink').setAttribute('href', withLang(admin ? 'guide.html#admin' : 'guide.html#member'));
  const gate = needsKeepGate();
  $('keepGate').hidden = !gate;
  $('statsRow').hidden = gate;
  $('dashRow').hidden = gate;
  $('pinButton').textContent = hasPin() ? t('비밀번호 바꾸기') : t('비밀번호 정하기');
  $('pinState').textContent = hasPin() ? t('이 기기에서 비밀번호를 정해 뒀어요.') : '';
  $('pinState').hidden = !hasPin();

  if (editing()) syncEditorControls();
  buildFloorPanel();
  buildBoard();
}

function syncEditorControls() {
  $('editorPanel').querySelectorAll('.pill[data-tool]').forEach(pill => pill.setAttribute('aria-checked', String(pill.dataset.tool === tool)));
  const preset = shapePreset(draft.shape, draft.angle);
  $('shapePanel').querySelectorAll('.pill').forEach(pill => pill.setAttribute('aria-checked', String(pill.dataset.shape === preset)));
  const isArc = draft.shape === 'arc';
  $('anglePanel').hidden = !isArc;
  $('alignBox').hidden = !isArc;
  $('alignPanel').querySelectorAll('.pill').forEach(pill => pill.setAttribute('aria-checked', String(pill.dataset.align === draft.align)));
  $('stageToolPanel').hidden = tool !== 'stage';
  $('stageHint').hidden = isArc;
  $('arcStageHint').hidden = !isArc;
  $('stagePanel').hidden = isArc;
  $('stageStepLabel').textContent = isArc ? t('넓이') : t('길이');
  $('stageToolPanel').querySelectorAll('[data-stage-step]').forEach(button => {
    button.disabled = isArc ? draft.cols + Number(button.dataset.stageStep) * 2 < 1 || draft.cols + Number(button.dataset.stageStep) * 2 > MAX_COLS : draft.cur.stage === 'none';
  });
  $('stageNoneButton').hidden = draft.current === 0 && draft.cur.stage !== 'none';
  $('stagePanel').querySelectorAll('.pill').forEach(pill => pill.setAttribute('aria-checked', String(pill.dataset.stage === draft.cur.stage)));
  $('angleValue').textContent = draft.angle + '°';
  $('colsLabel').textContent = isArc ? t('첫 줄 자리') : t('칸');
  buildBlockPanel();
  const isBase = draft.block === 0;
  $('blockBaseHint').hidden = !isBase;
  $('blockPoseBox').hidden = isBase;
  $('removeBlockButton').hidden = isBase;
  if (document.activeElement !== $('blockNameInput')) $('blockNameInput').value = draft.blk.n;
  $('blockNameInput').maxLength = BLOCK_NAME_MAX * 4;
  $('blockRotValue').textContent = draft.blk.rot + '°';
  $('flipBlockButton').setAttribute('aria-pressed', String(!!draft.blk.flip));
  const under = underlay();
  $('underlayTools').hidden = !under || !!under.off;
  $('underlayButtonLabel').textContent = under ? t('도면 바꾸기') : t('도면 올리기');
  $('underlayClearButton').hidden = !under;
  $('underlayHideButton').hidden = !under;
  $('underlayHideButton').setAttribute('aria-pressed', String(!!(under && under.off)));
  $('underlayHideLabel').textContent = under && under.off ? t('도면 보이기') : t('도면 숨기기');
  $('underlayHideIcon').setAttribute('href', under && under.off ? '#i-eye' : '#i-eyeoff');
  $('traceHint').hidden = !isTraceTool();
  $('traceHint').textContent = isTraceTool() ? traceStepText() : '';
  $('underlayValue').textContent = under ? Math.round((Number(under.o) || 0.4) * 100) + '%' : '';

  const floor = (draft.floorCount > 1 ? floorLabel(draft.current) + ' · ' : '') + (draft.blocks.length > 1 ? t('{name} 구역', { name: editorBlockName(draft.block) }) + ' · ' : '');
  $('draftSize').textContent = isArc
    ? floor + t('{rows}줄 · 첫 줄 {cols}자리 · {angle}° · 의자 {n}개', { rows: draft.rows, cols: draft.cols, angle: draft.angle, n: draft.seatCount })
    : floor + t('판 {rows}줄 × {cols}칸 · 의자 {n}개', { rows: draft.rows, cols: draft.cols, n: draft.seatCount });
  $('outlinePanel').hidden = tool !== 'outline';
  $('itemHint').hidden = !isItemKind(tool);
  $('aisleHint').hidden = tool !== 'aisle';
  $('clearAislesButton').disabled = draft.aisles.length === 0;
  $('deleteVertexButton').disabled = selectedVertex < 0 || !draft.cur.outline || draft.cur.outline.length <= 3;
}

function afterFloorChange() {
  selectedItem = -1;
  selectedVertex = -1;
  lastVertexTap = null;
  if (tool === 'outline' && !draft.cur.outline) tool = 'chair';
  if (tool === 'aisle' && draft.shape !== 'arc') tool = 'chair';
  if (tool === 'move' && draft.blocks.length < 2) tool = 'chair';
  if ((tool === 'under' || isTraceTool()) && (!underlay() || underlay().off)) tool = 'chair';
  tracePoints = [];
}

function chooseTool(next) {
  if ((next === 'under' || isTraceTool(next)) && !underlay()) {
    say(t('먼저 [도면 올리기] 로 그림을 깔아 주세요.'));
    return;
  }
  if (next === 'designate' && lastState && !lastState.canDesignated) {
    say(t('이 좌석 예약 시트가 아직 옛 판이라 지정석을 저장할 수 없어요. 관리자 사용법의 새 판 배포를 해 주세요.'));
    return;
  }
  if (next === 'move' && draft.blocks.length < 2) {
    say(t('[+ 구역] 으로 구역을 더하면 옮길 수 있어요.'));
    return;
  }
  tool = next;
  tracePoints = [];
  rowEndRow = -1;
  selectedItem = -1;
  selectedVertex = -1;
  if (tool === 'stage') draft.selectBlock(0);
  if (tool === 'move') say(t('옮길 구역을 누른 채 끌어요.'));
  if (tool === 'rowend') say(t('줄 끝의 [+] 를 누르면 의자가 하나 늘고, [−] 를 누르면 끝 의자가 빠져요.'));
  if (isTraceTool()) say(t('도면의 의자를 차례로 누르세요. 바로 위에 순서가 나와요.'));
  if (tool === 'outline' && !draft.cur.outline) {
    draft.setOutline(defaultOutline());
    say(t('그려 둔 의자 · 물건을 외벽으로 감쌌어요. 동그라미(꼭짓점)를 끌어 모양을 맞추세요. 변 가운데 작은 점을 끌면 꼭짓점이 늘어요.'));
  }
  render();
}

const WRAP_PADDING = 24;
const WRAP_MAX_POINTS = 16;

function defaultOutline() {
  const points = contentPoints();

  if (points.length === 0) {
    const parts = draftParts();
    const box = boundsOf(parts.map(part => ({ geo: part.geo, cells: allSlots(part.geo) })), [], 0);
    const pad = 20;
    if (parts[0].geo.isArc) box.minY = Math.min(box.minY, 0);
    return [[box.minX - pad, box.minY - pad], [box.maxX + pad, box.minY - pad], [box.maxX + pad, box.maxY + pad], [box.minX - pad, box.maxY + pad]];
  }

  const loop = simplifyLoop(convexHull(points), WRAP_MAX_POINTS);
  return fitAround(loop, points, WRAP_PADDING).map(([x, y]) => [Math.round(x), Math.round(y)]);
}

// 줄인 다각형의 변 방향은 그대로 두고, 모든 점이 안쪽 padding 만큼 떨어지게 변마다 바깥으로 민다.
function fitAround(loop, points, padding) {
  if (loop.length < 3) return loop;
  let signed = 0;
  loop.forEach((point, i) => {
    const next = loop[(i + 1) % loop.length];
    signed += point[0] * next[1] - next[0] * point[1];
  });
  const turn = signed > 0 ? 1 : -1;

  const lines = loop.map((point, i) => {
    const next = loop[(i + 1) % loop.length];
    const dx = next[0] - point[0];
    const dy = next[1] - point[1];
    const length = Math.hypot(dx, dy) || 1;
    const nx = turn * dy / length;
    const ny = -turn * dx / length;
    let reach = -Infinity;
    for (const [x, y] of points) reach = Math.max(reach, x * nx + y * ny);
    return { nx, ny, c: reach + padding, dx, dy };
  });

  return lines.map((line, i) => {
    const prev = lines[(i + lines.length - 1) % lines.length];
    const det = prev.nx * line.ny - prev.ny * line.nx;
    if (Math.abs(det) < 1e-6) return [loop[i][0] + line.nx * padding, loop[i][1] + line.ny * padding];
    return [(prev.c * line.ny - line.c * prev.ny) / det, (prev.nx * line.c - line.nx * prev.c) / det];
  });
}

function placedSlots(block = draft.cur) {
  return [...block.cells.keys()].map(k => {
    const [row, col] = k.split(',').map(Number);
    return { row, col };
  });
}

function draftParts() {
  return draft.blocks.map((block, index) => ({ block, index, geo: SeatGeometry.forFloor(block) }));
}

function contentPoints() {
  const parts = draftParts();
  const geo = parts[0].geo;
  const points = frontCorners(frontRect(geo, placedSlots(), draft.cur));
  const halfW = CELL_W / 2 - 3;
  const halfH = CELL_H / 2 - 3;

  for (const part of parts) {
    for (const { row, col } of placedSlots(part.block)) {
      const { x, y, rotation } = part.geo.place(row, col);
      const turn = (rotation || 0) * Math.PI / 180;
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      for (const [dx, dy] of [[-halfW, -halfH], [halfW, -halfH], [halfW, halfH], [-halfW, halfH]]) {
        points.push([x + dx * cos - dy * sin, y + dx * sin + dy * cos]);
      }
    }
  }

  for (const item of draft.cur.items) {
    for (const [dx, dy] of [[-30, -12], [30, -12], [30, 12], [-30, 12]]) points.push([item.x + dx, item.y + dy]);
  }

  if (geo.isArc && points.length > 0) {
    const top = isHalfStage(geo) ? 0 : -Infinity;
    const radius = stageRadius(geo);
    for (let step = 0; step < 72; step++) {
      const turn = step * Math.PI / 36;
      const px = Math.sin(turn) * radius;
      const py = Math.cos(turn) * radius;
      if (py >= top) points.push([px, py]);
    }
  }

  return points;
}

function convexHull(points) {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const point = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
    upper.push(point);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function simplifyLoop(points, limit) {
  const loop = points.slice();
  const area = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
  while (loop.length > 3) {
    let smallest = Infinity;
    let at = -1;
    for (let i = 0; i < loop.length; i++) {
      const size = area(loop[(i + loop.length - 1) % loop.length], loop[i], loop[(i + 1) % loop.length]);
      if (size < smallest) {
        smallest = size;
        at = i;
      }
    }
    const crowded = loop.findIndex((point, i) => Math.hypot(point[0] - loop[(i + 1) % loop.length][0], point[1] - loop[(i + 1) % loop.length][1]) < 36);
    if (crowded >= 0) {
      const other = (crowded + 1) % loop.length;
      const cost = i => area(loop[(i + loop.length - 1) % loop.length], loop[i], loop[(i + 1) % loop.length]);
      loop.splice(cost(other) < cost(crowded) ? other : crowded, 1);
      continue;
    }
    if (loop.length <= limit && smallest > 400) break;
    loop.splice(at, 1);
  }
  return loop;
}

function resetOutline() {
  if (!draft || busy) return;
  draft.setOutline(defaultOutline());
  selectedVertex = -1;
  say(t('지금 그려 둔 의자 · 물건을 다시 감쌌어요.'));
  render();
}

function clearOutline() {
  if (!draft || busy) return;
  draft.setOutline(null);
  selectedVertex = -1;
  tool = 'chair';
  say(t('외벽을 없앴어요. [저장] 해야 반영돼요.'));
  render();
}

function deleteSelected() {
  if (!draft || busy) return;
  if (tool === 'outline' && selectedVertex >= 0 && draft.cur.outline && draft.cur.outline.length > 3) {
    draft.cur.outline.splice(selectedVertex, 1);
    selectedVertex = -1;
    render();
  } else if (selectedItem >= 0) {
    draft.removeItem(selectedItem);
    selectedItem = -1;
    render();
  }
}

function buildFloorPanel() {
  const panel = $('floorPanel');
  const specs = [];

  if (editing()) {
    for (let position = 0; position < draft.floorCount; position++) {
      specs.push({
        text: floorLabel(position), checked: position === draft.current, run: () => {
          if (busy || !draft || position === draft.current || position >= draft.floorCount) return;
          draft.selectFloor(position);
          afterFloorChange();
          render();
        }
      });
    }
    specs.push({ text: t('+ 층'), cls: 'ghosty', run: addFloor });
    if (draft.floorCount > 1) specs.push({ text: t('{floor} 지우기', { floor: floorLabel(draft.current) }), run: removeFloor });
    syncPills(panel, specs);
    panel.hidden = false;
    return;
  }

  if (floors.length <= 1 || seats.length === 0) {
    syncPills(panel, []);
    panel.hidden = true;
    return;
  }

  floors.forEach((floor, position) => {
    const mine = seats.some(seat => seat.f === floor.f && seat.state === 'mine');
    specs.push({
      text: floorLabel(position) + (mine ? ' · ' + t('내 자리') : ''), checked: floor.f === viewFloorId, run: () => {
        if (floor.f === viewFloorId) return;
        viewFloorId = floor.f;
        viewFloorChosen = true;
        render();
      }
    });
  });
  syncPills(panel, specs);
  panel.hidden = false;
}

function clearBoard() {
  $('board').textContent = '';
  seatSpots = new Map();
  seatButtons = new Map();
  editorCells = new Map();
  geometry = null;
  builtKey = '';
}

function stageRadius(geo) {
  return Math.max(26, geo.innerRadius - 30);
}

const isHalfStage = geo => geo.isArc && geo.angle <= 200;

const SVG_NS = 'http://www.w3.org/2000/svg';
const SNAP_KINDS = ['door', 'window', 'tv', 'ac'];
const SNAP_DISTANCE = 40;
const EDIT_MARGIN = 90;

function allSlots(geo) {
  const all = [];
  for (let row = 0; row < geo.rows; row++) {
    for (let col = 0; col < geo.capacity(row); col++) all.push({ row, col });
  }
  return all;
}

function boundsOf(parts, extra, margin) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  for (const { geo, cells } of parts) {
    const tilted = geo.isArc || geo.rot !== 0;
    const halfW = tilted ? HALF_DIAGONAL : CELL_W / 2;
    const halfH = tilted ? HALF_DIAGONAL : CELL_H / 2;
    for (const { row, col } of cells) {
      const { x, y } = geo.place(row, col);
      minX = Math.min(minX, x - halfW);
      maxX = Math.max(maxX, x + halfW);
      minY = Math.min(minY, y - halfH);
      maxY = Math.max(maxY, y + halfH);
    }
  }

  const geo = parts[0].geo;
  if (geo.isArc) {
    const stage = stageRadius(geo);
    minX = Math.min(minX, -stage);
    maxX = Math.max(maxX, stage);
    maxY = Math.max(maxY, stage);
    minY = isHalfStage(geo) ? Math.min(minY, stage - STAGE_VISIBLE) : Math.min(minY, -stage);
  }

  for (const [x, y] of extra) {
    minX = Math.min(minX, x - 40);
    maxX = Math.max(maxX, x + 40);
    minY = Math.min(minY, y - 40);
    maxY = Math.max(maxY, y + 40);
  }

  if (minX > maxX) minX = maxX = minY = maxY = 0;
  return { minX: minX - margin, minY: minY - margin, maxX: maxX + margin, maxY: maxY + margin };
}

const FRONT_GAP = 10;
const FRONT_HEIGHT = 28;

const STAGE_MIN = 60;

function frontRect(geo, cells, floor) {
  const stage = floor ? floor.stage : 'full';
  if (geo.isArc || stage === 'none') return null;
  const bottom = -FRONT_GAP;
  if (stage === 'custom' && floor.sr - floor.sl >= STAGE_MIN) {
    const box = cleanStageBox(floor.sy, floor.sh);
    return { left: floor.sl, right: floor.sr, top: box.sy - box.sh, bottom: box.sy };
  }
  if (cells.length === 0) return null;
  let left = Infinity, right = -Infinity;
  for (const { row, col } of cells) {
    const { x } = geo.place(row, col);
    left = Math.min(left, x - CELL_W / 2);
    right = Math.max(right, x + CELL_W / 2);
  }
  if (stage !== 'rows') {
    left = Math.min(left, 0);
    right = Math.max(right, geo.cols * CELL_W);
  }
  return { left, right, top: bottom - FRONT_HEIGHT, bottom };
}

function frontCorners(rect) {
  return rect ? [[rect.left, rect.top], [rect.right, rect.top], [rect.right, rect.bottom], [rect.left, rect.bottom]] : [];
}

function drawFront(rect) {
  if (!rect) return;
  const band = document.createElement('div');
  band.className = 'front-stage';
  band.textContent = t('앞 (강단)');
  Object.assign(band.style, {
    left: rect.left + offsetX + 'px', top: rect.top + offsetY + 'px',
    width: rect.right - rect.left + 'px', height: rect.bottom - rect.top + 'px'
  });
  $('board').appendChild(band);
  if (!editing() || tool !== 'stage') return;
  band.classList.add('editable');
  for (const side of ['l', 'r']) {
    const handle = document.createElement('div');
    handle.className = 'stage-handle';
    handle.dataset.side = side;
    handle.style.left = (side === 'l' ? rect.left : rect.right) + offsetX + 'px';
    handle.style.top = (rect.top + rect.bottom) / 2 + offsetY + 'px';
    $('board').appendChild(handle);
  }
}

function editorFrontRect() {
  const geo = SeatGeometry.forFloor(draft.cur);
  const placed = placedSlots();
  return frontRect(geo, placed.length ? placed : allSlots(geo), draft.cur);
}

function redrawFront() {
  $('board').querySelectorAll('.front-stage, .stage-handle').forEach(node => node.remove());
  drawFront(editorFrontRect());
}

function setCustomStage(left, right) {
  draft.cur.stage = 'custom';
  draft.cur.sl = Math.round(left);
  draft.cur.sr = Math.round(right);
}

function stepStage(delta) {
  if (!draft || busy) return;
  if (draft.block !== 0) draft.selectBlock(0);
  if (draft.shape === 'arc') {
    resizeDraft(0, delta * 2);
    return;
  }
  const rect = editorFrontRect();
  if (!rect) return;
  const half = CELL_W / 2 * delta;
  if (rect.right - rect.left + half * 2 < STAGE_MIN) return;
  setCustomStage(rect.left - half, rect.right + half);
  render();
}

function layOut(parts, extra = [], margin = 0) {
  const geo = parts[0].geo;
  const box = boundsOf(parts, extra, margin);
  offsetX = -box.minX;
  offsetY = -box.minY;
  const board = $('board');
  board.style.width = Math.ceil(box.maxX - box.minX) + 'px';
  board.style.height = Math.ceil(box.maxY - box.minY) + 'px';

  if (geo.isArc) {
    const radius = stageRadius(geo);
    const stage = document.createElement('div');
    stage.className = 'stage' + (isHalfStage(geo) ? ' half' : '');
    stage.textContent = t('무대');
    Object.assign(stage.style, {
      width: radius * 2 + 'px', height: radius * 2 + 'px',
      left: offsetX - radius + 'px', top: offsetY - radius + 'px'
    });
    board.appendChild(stage);
  }
}

function addCell(geo, row, col, content, b = 0) {
  const { x, y, rotation } = geo.place(row, col);
  const cell = document.createElement('div');
  cell.className = 'cell';
  cell.dataset.b = b;
  cell.style.left = x + offsetX - CELL_W / 2 + 'px';
  cell.style.top = y + offsetY - CELL_H / 2 + 'px';
  if (rotation) cell.style.transform = `rotate(${rotation}deg)`;
  cell.appendChild(content);
  $('board').appendChild(cell);
  return { cell, rotation };
}

const FLOOR_PREFIX = /^(\d+)층 (.+)$/;

function shortLabel(label) {
  const match = FLOOR_PREFIX.exec(label);
  return match ? match[2] : label;
}

function localLabel(label) {
  const match = FLOOR_PREFIX.exec(label);
  return match ? t('{n}층', { n: Number(match[1]) }) + ' ' + match[2] : label;
}

let centerPending = false;

function centerBoard() {
  if (!centerPending) return;
  requestAnimationFrame(() => {
    const scroll = $('boardScroll');
    if (!centerPending || editing() || scroll.clientWidth === 0) return;
    centerPending = false;
    const spare = scroll.scrollWidth - scroll.clientWidth;
    if (spare > 0) scroll.scrollLeft = spare / 2;
  });
}

function buildBoard() {
  const board = $('board');
  board.classList.toggle('editing', editing());
  board.classList.toggle('pan', editing() && $('panToggle').checked);
  board.dataset.tool = editing() ? (['outline', 'stage', 'aisle', 'move', 'under', 'rowend'].includes(tool) ? tool : isItemKind(tool) ? 'item' : 'paint') : '';

  if (editing()) buildEditor();
  else buildSeats();

  const hasAnything = editing() || seats.length > 0 || items.length > 0 || walls.size > 0;
  $('frontBand').hidden = true;
  $('emptyText').hidden = hasAnything;
  $('boardZoom').hidden = !hasAnything;
  updateZoom();
  centerBoard();
}

const slotsOf = list => list.map(seat => ({ row: seat.r, col: seat.c }));

function viewParts(floor, cells) {
  const groups = new Map([[0, []]]);
  for (const seat of cells) {
    const b = blockOfSeat(seat.id);
    if (!groups.has(b)) groups.set(b, []);
    groups.get(b).push(seat);
  }
  const metas = new Map((floor.blocks || []).filter(raw => raw && typeof raw === 'object').map(raw => [raw.b | 0, raw]));
  const rowsOf = list => list.length ? Math.max(...list.map(seat => seat.r)) + 1 : 1;
  const colsOf = list => list.length ? Math.max(...list.map(seat => seat.c)) + 1 : 1;
  const base = groups.get(0);
  const parts = [{
    b: 0, name: floor.bn || '', seats: base, cells: slotsOf(base),
    geo: new SeatGeometry(floor.shape, floor.angle, Math.max(floor.rows, rowsOf(base)), Math.max(floor.cols, 1), floor.align, floor.aisles).setRowH(floor.rh).setExt(floor.ext)
  }];
  for (const [b, list] of groups) {
    if (b === 0) continue;
    const raw = metas.get(b) || {};
    const arc = normalizeShape(raw.shape) === 'arc';
    const block = makeBlock(b, raw.n, raw.shape, raw.angle, Math.max(raw.rows | 0, rowsOf(list)), arc ? raw.cols | 0 : Math.max(raw.cols | 0, colsOf(list)),
      raw.align, raw.aisles, raw.x, raw.y, raw.rot, raw.flip === true, raw.rh);
    block.ext = raw.ext;
    parts.push({ b, name: block.n, seats: list, cells: slotsOf(list), geo: SeatGeometry.forFloor(block) });
  }
  return parts;
}

function blockNames(parts, current = -1, front = null) {
  const names = [];
  parts.forEach((part, index) => {
    if (!part.name || part.cells.length === 0) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity;
    for (const { row, col } of part.cells) {
      const { x, y } = part.geo.place(row, col);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
    }
    const top = minY - CELL_H / 2 - 14;
    const x = (minX + maxX) / 2;
    const y = part.b === 0 && front ? Math.min(top, front.top - 14) : top;
    const geo = part.geo;
    names.push({ text: part.name, x, y, b: part.b, current: index === current, ring: geo.isArc ? { x: geo.tx || 0, y: geo.ty || 0 } : null });
  });
  return mergeRingNames(names);
}

function mergeRingNames(names) {
  const out = [];
  const groups = [];
  for (const name of names) {
    const group = name.ring && groups.find(list => Math.hypot(list[0].ring.x - name.ring.x, list[0].ring.y - name.ring.y) <= 8);
    if (group) group.push(name);
    else if (name.ring) groups.push([name]);
    else out.push(name);
  }
  for (const list of groups) {
    const inner = list[0];
    const outer = list[list.length - 1];
    const current = list.find(name => name.current);
    out.push({
      text: list.length > 1 && inner.text !== outer.text ? inner.text + '–' + outer.text : inner.text,
      x: inner.x, y: inner.y, b: (current || inner).b, current: !!current
    });
  }
  return out;
}

function drawBlockNames(names) {
  for (const name of names) {
    const tag = document.createElement('div');
    tag.className = 'block-name' + (name.current ? ' current' : '');
    tag.dataset.b = name.b;
    tag.textContent = name.text;
    tag.style.left = name.x + offsetX + 'px';
    tag.style.top = name.y + offsetY + 'px';
    $('board').appendChild(tag);
  }
}

// 네모 배치에서 의자 사이에 끝에서 끝까지 비워 둔 줄(세로 · 가로)을 통로로 본다.
// 따로 저장하는 값 없이 의자 자리만 보고 찾아, 양쪽 가장자리 점선과 가운데 이름표 자리를 돌려준다.
const AISLE_INSET = 6;

// 부채꼴 · 원형: [통로 긋기] 로 그은 곧은 통로와, 줄 사이에 통째로 비워 둔 줄(둥근 통로)을 같은 모양으로 보여 준다.
function arcAisles(geo, cells, things, out, runs, pieces) {
  const rows = new Set(cells.map(cell => cell.row));
  const r1 = Math.min(...rows), r2 = Math.max(...rows);
  const at = (x, y) => { const p = geo.toWorld(x, y); return [p.x, p.y]; };
  const turnAt = phi => (geo.flip ? phi : -phi) * 180 / Math.PI + (geo.rot || 0);
  const angles = cells.map(cell => ({ row: cell.row, phi: geo.angleOf(cell.row, cell.col) }));
  const half = CELL_W / 2 - AISLE_INSET;
  const cuts = geo.aisles.map(deg => deg * Math.PI / 180).sort((a, b) => a - b)
    .filter(phi => angles.some(item => item.phi < phi) && angles.some(item => item.phi > phi));
  const rings = runs(rows, r1, r2).map(([a, b]) => ({
    from: geo.rowRadius(a - 1) + CELL_H / 2 + AISLE_INSET, to: geo.rowRadius(b + 1) - CELL_H / 2 - AISLE_INSET,
    near: angles.filter(item => item.row === a - 1 || item.row === b + 1).map(item => item.phi)
  }));
  const clear = ([px, py]) => things.every(item => Math.hypot(item.x - px, item.y - py) > 44);
  const pick = (spots, crossing) => spots.find(spot => !crossing(spot) && clear(spot.at)) || spots.find(spot => clear(spot.at)) || spots[0];
  const ks = [0.5, 0.36, 0.64, 0.22, 0.78];

  const bands = rings.map(ring => [ring.from, ring.to]);
  for (const phi of cuts) {
    // 통로 옆에 실제로 의자가 있는 줄까지만 긋는다(의자가 없는 쪽으로 점선만 길게 뻗지 않게).
    const beside = angles.filter(item => Math.abs(item.phi - phi) * geo.rowRadius(item.row) < CELL_W * 2.5).map(item => item.row);
    if (beside.length === 0) continue;
    const inner = geo.rowRadius(Math.min(...beside)) - CELL_H / 2;
    const outer = geo.rowRadius(Math.max(...beside)) + CELL_H / 2;
    const sin = Math.sin(phi), cos = Math.cos(phi);
    const lines = [-half, half].flatMap(w => pieces(inner, outer, bands).map(([a, b]) => [at(a * sin + w * cos, a * cos - w * sin), at(b * sin + w * cos, b * cos - w * sin)]));
    const spot = pick(ks.map(k => { const r = inner + (outer - inner) * k; return { r, at: at(r * sin, r * cos) }; }), item => bands.some(([a, b]) => item.r > a - 10 && item.r < b + 10));
    out.push({ lines, x: spot.at[0], y: spot.at[1], rot: turnAt(phi), upright: true, room: half * 2 });
  }
  for (const ring of rings) {
    if (ring.near.length === 0) continue;
    const mid = (ring.from + ring.to) / 2;
    const pad = CELL_W / 2 / mid;
    const lo = Math.min(...ring.near) - pad, hi = Math.max(...ring.near) + pad;
    const gaps = cuts.map(phi => [phi - pad, phi + pad]);
    const lines = [ring.from, ring.to].flatMap(r => pieces(lo, hi, gaps).map(([a, b]) => {
      const steps = Math.max(1, Math.ceil((b - a) * r / 12));
      return Array.from({ length: steps + 1 }, (_, i) => { const phi = a + (b - a) * i / steps; return at(r * Math.sin(phi), r * Math.cos(phi)); });
    }));
    const spot = pick(ks.map(k => { const phi = lo + (hi - lo) * k; return { phi, at: at(mid * Math.sin(phi), mid * Math.cos(phi)) }; }), item => gaps.some(([a, b]) => item.phi > a - pad && item.phi < b + pad));
    out.push({ lines, x: spot.at[0], y: spot.at[1], rot: turnAt(spot.phi), upright: false, room: Infinity });
  }
}

function gridAisles(parts, things = []) {
  const out = [];
  // from–to 에서 가로지르는 통로 폭만큼을 뺀 조각들. 통로가 만나는 곳을 점선이 막지 않게 한다.
  const pieces = (from, to, gaps) => {
    const list = [];
    let start = from;
    for (const [g1, g2] of gaps) {
      if (g1 > start) list.push([start, Math.min(g1, to)]);
      start = Math.max(start, g2);
    }
    if (start < to) list.push([start, to]);
    return list;
  };
  const runs = (used, from, to) => {
    const list = [];
    for (let at = from + 1; at < to; at++) {
      if (used.has(at)) continue;
      let end = at;
      while (end + 1 < to && !used.has(end + 1)) end++;
      list.push([at, end]);
      at = end;
    }
    return list;
  };
  for (const { geo, cells } of parts) {
    if (cells.length === 0) continue;
    if (geo.isArc) {
      arcAisles(geo, cells, things, out, runs, pieces);
      continue;
    }
    const rows = new Set(cells.map(cell => cell.row));
    const cols = new Set(cells.map(cell => cell.col));
    const r1 = Math.min(...rows), r2 = Math.max(...rows);
    const c1 = Math.min(...cols), c2 = Math.max(...cols);
    const rowH = geo.rowH || CELL_H;
    const top = (r1 + 0.5) * rowH - CELL_H / 2;
    const bottom = (r2 + 0.5) * rowH + CELL_H / 2;
    const at = (x, y) => { const p = geo.toWorld(x, y); return [p.x, p.y]; };
    const upBands = runs(cols, c1, c2).map(([a, b]) => [a * CELL_W + AISLE_INSET, (b + 1) * CELL_W - AISLE_INSET]);
    const sideBands = runs(rows, r1, r2).map(([a, b]) => [(a - 0.5) * rowH + CELL_H / 2 + AISLE_INSET, (b + 1.5) * rowH - CELL_H / 2 - AISLE_INSET]);
    const add = (x1, y1, x2, y2, upright) => {
      // 이름표는 가운데에 두되, 기둥 같은 물건이나 가로지르는 통로와 겹치면 통로를 따라 비켜 적는다.
      const spots = [0.5, 0.36, 0.64, 0.22, 0.78].map(k => upright ? [(x1 + x2) / 2, y1 + (y2 - y1) * k] : [x1 + (x2 - x1) * k, (y1 + y2) / 2]);
      const crossing = ([lx, ly]) => upright ? sideBands.some(([g1, g2]) => ly > g1 - 10 && ly < g2 + 10) : upBands.some(([g1, g2]) => lx > g1 - 20 && lx < g2 + 20);
      const clear = spot => { const [px, py] = at(...spot); return things.every(item => Math.hypot(item.x - px, item.y - py) > 44); };
      const [x, y] = at(...(spots.find(spot => !crossing(spot) && clear(spot)) || spots.find(clear) || spots[0]));
      const lines = upright
        ? [x1, x2].flatMap(lx => pieces(y1, y2, sideBands).map(([a, b]) => [at(lx, a), at(lx, b)]))
        : [y1, y2].flatMap(ly => pieces(x1, x2, upBands).map(([a, b]) => [at(a, ly), at(b, ly)]));
      out.push({ lines, x, y, rot: geo.rot || 0, upright, room: upright ? x2 - x1 : Infinity });
    };
    for (const [x1, x2] of upBands) add(x1, top, x2, bottom, true);
    for (const [y1, y2] of sideBands) add(c1 * CELL_W, y1, (c2 + 1) * CELL_W, y2, false);
  }
  return out;
}

function drawGridAisles(list) {
  if (list.length === 0) return;
  const board = $('board');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'aisle-band');
  svg.setAttribute('width', board.style.width);
  svg.setAttribute('height', board.style.height);
  svg.setAttribute('aria-hidden', 'true');
  board.appendChild(svg);
  for (const aisle of list) {
    for (const points of aisle.lines) {
      const line = document.createElementNS(SVG_NS, 'polyline');
      line.setAttribute('points', points.map(([x, y]) => (x + offsetX) + ',' + (y + offsetY)).join(' '));
      svg.appendChild(line);
    }
    const tag = document.createElement('div');
    tag.className = 'aisle-name';
    tag.textContent = t('통로');
    tag.style.left = aisle.x + offsetX + 'px';
    tag.style.top = aisle.y + offsetY + 'px';
    board.appendChild(tag);
    // 좁은 세로 통로에 글이 안 들어가면 통로를 따라 세워 적는다.
    const along = aisle.upright && tag.offsetWidth > aisle.room ? 90 : 0;
    const angle = uprightAngle(aisle.rot + along);
    if (angle) tag.style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
  }
}

function buildSeats() {
  const cells = seats.filter(seat => seat.f === viewFloorId);
  const things = items.filter(item => item.f === viewFloorId);
  const outline = walls.get(viewFloorId) || null;

  if (cells.length === 0 && things.length === 0 && !outline) {
    clearBoard();
    return;
  }

  const floor = floors.find(item => item.f === viewFloorId) || { shape: 'grid', angle: 0, rows: 0, cols: 0, blocks: [] };
  const parts = viewParts(floor, cells);
  const geo = parts[0].geo;
  const shapeKey = 'view:' + floor.f + ':' + geo.isArc + ':' + geo.angle + ':' + geo.cols + ':' + geo.line + ':' + geo.aisles.join('/') + ':' + JSON.stringify(floor.ext || []) + ':' + floor.stage + ':' + floor.sl + ':' + floor.sr + ':' + floor.sy + ':' + floor.sh + ':' + floor.rh + ':' +
    cells.map(seat => seat.id + '/' + seat.r + '/' + seat.c + '/' + seat.label + '/' + seat.kind + '/' + seat.bench).join('|') + '#' +
    JSON.stringify([things, outline, floor.bn || '', floor.blocks || []]);

  if (shapeKey !== builtKey) {
    const active = document.activeElement;
    const focusedId = active && $('board').contains(active) && active.dataset.id !== undefined ? active.dataset.id : null;
    clearBoard();
    geometry = geo;
    builtKey = shapeKey;
    const front = frontRect(geo, parts[0].cells, floor);
    layOut(parts, [...(outline || []), ...thingPoints(things, outline), ...frontCorners(front)]);
    drawOutline(outline, false);
    drawFront(front);
    drawGridAisles(gridAisles(parts, things));

    for (const part of parts) {
      const benchCells = new Set(part.seats.filter(seat => seat.kind === 'pew' && seat.bench).map(seat => seat.r + ',' + seat.c + ',' + seat.bench));

      for (const seat of part.seats) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'seat ' + seat.kind;
        if (seat.bench && benchCells.has(seat.r + ',' + (seat.c - 1) + ',' + seat.bench)) button.classList.add('jl');
        if (seat.bench && benchCells.has(seat.r + ',' + (seat.c + 1) + ',' + seat.bench)) button.classList.add('jr');
        button.dataset.id = seat.id;
        const txt = document.createElement('span');
        txt.className = 'txt';
        button.appendChild(txt);
        const { rotation } = addCell(part.geo, seat.r, seat.c, button, part.b);
        if (rotation) txt.style.transform = `rotate(${-rotation}deg)`;
        button.tabIndex = -1;
        seatButtons.set(seat.id, button);
        seatSpots.set(button, part.geo.place(seat.r, seat.c));
      }
    }

    drawThings(things, outline, false);

    // 좌석 가운데 하나만 Tab 으로 닿게 한다: 보던 자리 → 내 자리 → 첫 자리.
    const all = [...seatSpots.keys()];
    const mineSeat = cells.find(seat => seat.state === 'mine');
    const start = all.find(button => button.dataset.id === (focusedId ?? rovingId)) || (mineSeat && seatButtons.get(mineSeat.id)) || all[0];
    if (start) {
      start.tabIndex = 0;
      rovingId = start.dataset.id;
      if (focusedId !== null && start.dataset.id === focusedId) start.focus({ preventScroll: true });
    }

    centerPending = parts.some(part => part.geo.isArc);
  }

  for (const seat of cells) {
    const button = seatButtons.get(seat.id);
    if (!button) continue;
    const signature = seat.state + '|' + seat.name;
    if (button.dataset.sig === signature) continue;
    button.dataset.sig = signature;
    button.classList.toggle('mine', seat.state === 'mine');
    button.classList.toggle('taken', seat.state === 'taken');
    button.classList.toggle('blocked', seat.state === 'blocked');
    button.classList.toggle('designated', seat.state === 'designated');

    const txt = button.firstChild;
    txt.textContent = '';
    const lb = document.createElement('span');
    lb.className = 'lb';
    lb.textContent = seat.state === 'blocked' ? '×' : seat.short;
    lb.classList.toggle('long', lb.textContent.length > 5 && lb.textContent.length <= 7);
    lb.classList.toggle('longer', lb.textContent.length > 7);
    txt.appendChild(lb);

    const sub = seat.state === 'mine' ? (seat.name || t('내 자리'))
      : seat.state === 'taken' ? (seat.name || t('찜함'))
        : seat.state === 'designated' ? t('지정석')
          : seat.kind === 'extra' ? t('보조') : '';
    if (sub) {
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = sub;
      // 한글 · 한자 · 가나는 한 글자가 넓다. 한 줄(넓은 글자 다섯 자쯤)을 넘으면 두 줄로 보여 준다.
      let wide = 0;
      for (const ch of sub) wide += /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(ch) ? 1 : 0.55;
      nm.classList.toggle('long', wide > 5);
      txt.appendChild(nm);
    }

    const stateText = { mine: t('내 자리'), taken: seat.name || t('찜함'), blocked: t('앉을 수 없는 자리'), designated: t('지정석'), free: t('빈자리') }[seat.state];
    const tip = `${t(kindName(seat.kind))} · ${seat.label} · ${stateText}`;
    button.title = tip;
    button.setAttribute('aria-label', tip);
  }
}

function setRoving(button) {
  for (const other of seatSpots.keys()) if (other.tabIndex === 0 && other !== button) other.tabIndex = -1;
  button.tabIndex = 0;
  rovingId = button.dataset.id;
}

// 방향키: 누른 쪽으로 가장 가까운 좌석(그 방향에서 45도 안쪽)으로 초점을 옮긴다. 보기 모드에서만.
function onSeatKey(event) {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!step || editing() || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const from = event.target.closest && event.target.closest('button.seat');
  const here = from && seatSpots.get(from);
  if (!here) return;
  event.preventDefault();
  let next = null;
  let best = Infinity;
  for (const [button, spot] of seatSpots) {
    const dx = spot.x - here.x;
    const dy = spot.y - here.y;
    const along = dx * step[0] + dy * step[1];
    const aside = Math.abs(dx * step[1] - dy * step[0]);
    if (along < 1 || aside > along) continue;
    const cost = along + aside * 2;
    if (cost < best) { best = cost; next = button; }
  }
  if (!next) return;
  setRoving(next);
  next.focus();
}

function buildEditor() {
  clearBoard();
  geometry = draft.geometry;
  const parts = draftParts().map(part => ({ ...part, b: part.block.b, cells: allSlots(part.geo), name: editorBlockName(part.index) }));
  const base = parts[0];
  const outline = draft.cur.outline;
  const front = frontRect(base.geo, placedSlots().length ? placedSlots() : base.cells, draft.cur);
  const names = parts.length > 1 || draft.cur.n ? blockNames(parts, draft.block, front) : [];
  const under = underlay();
  layOut(parts, [...(outline || []), ...draft.cur.items.map(item => [item.x, item.y]), ...frontCorners(front), ...names.map(name => [name.x, name.y]), ...underlayCorners(under)], EDIT_MARGIN);
  drawUnderlay(under);
  drawFront(front);
  drawBlockNames(names);

  const shortKind = { desk: t('책상'), pew: t('장'), extra: t('보조'), chair: t('의자') };

  for (const part of parts) {
    const mine = part.index === draft.block;
    const get = (row, col) => part.block.cells.get(row + ',' + col) || null;
    for (const { row, col } of part.cells) {
      const value = get(row, col);
      const box = document.createElement('div');

      if (!value) {
        box.className = 'seat slot';
      } else {
        const left = get(row, col - 1);
        const right = get(row, col + 1);
        box.className = 'seat draft ' + value.kind + (value.blocked ? ' blocked' : value.ds ? ' designated' : '');
        if (value.kind === 'pew' && left && left.kind === 'pew' && left.bench === value.bench) box.classList.add('jl');
        if (value.kind === 'pew' && right && right.kind === 'pew' && right.bench === value.bench) box.classList.add('jr');
        const txt = document.createElement('span');
        txt.className = 'txt';
        txt.textContent = value.blocked ? '×' : shortKind[value.kind];
        box.appendChild(txt);
      }

      const { cell, rotation } = addCell(part.geo, row, col, box, part.b);
      if (rotation && box.firstChild) box.firstChild.style.transform = `rotate(${-rotation}deg)`;
      if (mine) editorCells.set(row + ',' + col, cell);
      else cell.classList.add('other-block');
    }
  }

  drawFree();
}

function editorBlockName(index) {
  const block = draft.blocks[index];
  return block.n || (index === 0 ? t('기본') : '?');
}

// ───────────── 외벽 · 물건 ─────────────

let selectedItem = -1;
let selectedVertex = -1;
let freeDrag = null;
let lastVertexTap = null;

function drawFree() {
  $('board').querySelectorAll('.free').forEach(node => node.remove());
  drawOutline(draft.cur.outline, tool === 'outline');
  drawThings(draft.cur.items, draft.cur.outline, itemsPickable());
  drawAisles();
  drawRowEnds();
  drawTraceMarks();
}

function previewAisles() {
  const list = draft.aisles.slice();
  if (freeDrag && freeDrag.type === 'aisle') {
    if (freeDrag.index >= 0) list[freeDrag.index] = freeDrag.angle;
    else list.push(freeDrag.angle);
  }
  return list;
}

function drawAisles() {
  if (draft.shape !== 'arc') return;
  const list = previewAisles();
  if (list.length === 0) return;
  const board = $('board');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'free aisle-guide' + (tool === 'aisle' ? ' active' : ''));
  svg.setAttribute('width', board.style.width);
  svg.setAttribute('height', board.style.height);
  svg.dataset.b = draft.blk.b;
  const geo = draft.geometry;
  const { from, to } = draft.ringAisleSpan();
  const dragged = freeDrag && freeDrag.type === 'aisle' ? (freeDrag.index >= 0 ? freeDrag.index : list.length - 1) : -1;
  list.forEach((deg, index) => {
    const phi = deg * Math.PI / 180;
    const line = document.createElementNS(SVG_NS, 'line');
    const a = geo.toWorld(from * Math.sin(phi), from * Math.cos(phi));
    const b = geo.toWorld(to * Math.sin(phi), to * Math.cos(phi));
    line.setAttribute('x1', a.x + offsetX);
    line.setAttribute('y1', a.y + offsetY);
    line.setAttribute('x2', b.x + offsetX);
    line.setAttribute('y2', b.y + offsetY);
    if (index === dragged) line.setAttribute('class', 'dragging');
    svg.appendChild(line);
  });
  board.appendChild(svg);
}

// 줄마다 이어진 의자 무리의 양 끝: 끝 의자에 [−], 바로 옆 빈 칸에 [+].
// 부채꼴은 통로 조각 끝에서도 [+] 가 떠서 칸을 바깥으로 늘린다(옆 의자와 겹치기 전까지).
function rowEndMarks(only = -1) {
  const geo = draft.geometry;
  const has = (row, col) => draft.blk.cells.has(row + ',' + col);
  const marks = [];
  const plus = new Set();
  for (let row = only < 0 ? 0 : only; row < (only < 0 ? geo.rows : Math.min(only + 1, geo.rows)); row++) {
    const sections = geo.isArc ? geo.rowSections(row) : [{ sec: 0, start: 0, len: geo.capacity(row) }];
    for (const section of sections) {
      const end = section.start + section.len - 1;
      for (let col = section.start; col <= end; col++) {
        if (!has(row, col)) continue;
        const first = col === section.start || !has(row, col - 1);
        const last = col === end || !has(row, col + 1);
        if (!first && !last) continue;
        marks.push({ op: 'minus', row, col, first, last, from: first && !last ? col + 1 : !first && last ? col - 1 : -1 });
        for (const [side, step] of [[first, -1], [last, 1]]) {
          if (!side) continue;
          const next = col + step;
          if (next >= section.start && next <= end) {
            if (!has(row, next) && !plus.has(row + ',' + next)) {
              plus.add(row + ',' + next);
              marks.push({ op: 'plus', row, col: next, from: col });
            }
          } else if (geo.isArc) {
            const phi = geo.growAngle(row, section.sec, step);
            if (phi !== null) marks.push({ op: 'grow', row, col, sec: section.sec, side: step, phi });
          }
        }
      }
    }
  }
  return marks;
}

// [+][−] 는 가리킨 줄(터치는 누른 줄)에만 띄운다. 모든 줄에 한꺼번에 띄우면 서로 겹쳐 누르기 어렵다.
let rowEndRow = -1;

function drawRowEnds() {
  if (tool !== 'rowend' || !draft) return;
  const row = freeDrag && freeDrag.type === 'rowend' ? freeDrag.row : rowEndRow;
  if (row < 0) return;
  const geo = draft.geometry;
  const board = $('board');
  for (const mark of rowEndMarks(row)) {
    const at = mark.op === 'grow' ? geo.placeAt(mark.row, mark.phi) : geo.place(mark.row, mark.col);
    let x = at.x;
    let y = at.y;
    if (mark.op === 'minus' && mark.from >= 0) {
      const inner = geo.place(mark.row, mark.from);
      x += (at.x - inner.x) * 0.3;
      y += (at.y - inner.y) * 0.3;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'free row-end ' + (mark.op === 'minus' ? 'minus' : 'plus');
    button.textContent = mark.op === 'minus' ? '−' : '+';
    button.setAttribute('aria-label', mark.op === 'minus' ? t('끝 의자 빼기') : t('의자 하나 더하기'));
    for (const name of ['op', 'row', 'col', 'from', 'sec', 'side']) if (mark[name] !== undefined) button.dataset[name] = mark[name];
    if (mark.op === 'minus') button.dataset.end = mark.first && !mark.last ? -1 : mark.last && !mark.first ? 1 : 0;
    button.style.left = x + offsetX + 'px';
    button.style.top = y + offsetY + 'px';
    board.appendChild(button);
  }
}

// 가리킨 곳에서 가장 가까운 의자의 줄. 의자에서 멀면 보던 줄을 그대로 둔다.
function rowNear(point) {
  const geo = draft.geometry;
  let best = 120 * 120;
  let found = rowEndRow;
  for (const k of draft.blk.cells.keys()) {
    const [row, col] = k.split(',').map(Number);
    const at = geo.place(row, col);
    const d = (at.x - point.x) ** 2 + (at.y - point.y) ** 2;
    if (d < best) { best = d; found = row; }
  }
  return found;
}

function showRowEnds(event) {
  if (tool !== 'rowend' || !draft || busy || event.target.closest('.row-end')) return;
  const row = rowNear(boardPoint(event));
  if (row === rowEndRow) return;
  rowEndRow = row;
  drawFree();
}

// 한 줄에서 이어진 의자 무리의 끝들: 끝 의자 · 그 안쪽 의자 · 바깥으로 한 칸 더 놓을 자리.
function rowEndsOf(row) {
  const geo = draft.geometry;
  const marks = rowEndMarks(row);
  const ends = [];
  for (const mark of marks) {
    if (mark.op !== 'minus') continue;
    for (const side of [-1, 1]) {
      if (!(side < 0 ? mark.first : mark.last)) continue;
      const inner = (side < 0 ? mark.last : mark.first) ? -1 : mark.col - side;
      const plus = marks.find(m => (m.op === 'grow' && m.col === mark.col && m.side === side) || (m.op === 'plus' && m.from === mark.col && m.col === mark.col + side)) || null;
      ends.push({
        col: mark.col, side, inner, plus, pos: geo.place(row, mark.col),
        innerPos: inner >= 0 ? geo.place(row, inner) : null,
        plusPos: !plus ? null : plus.op === 'grow' ? geo.placeAt(row, plus.phi) : geo.place(row, plus.col)
      });
    }
  }
  return ends;
}

function applyRowEnd(mark) {
  const row = Number(mark.row);
  const col = Number(mark.col);
  if (mark.op === 'minus') {
    draft.apply('erase', row, col, row, col);
    draft.trimRow(row);
    return null;
  }
  if (mark.op === 'grow') {
    if (lastState && !lastState.canExt) return t('이 좌석 예약 시트가 아직 옛 판이라 줄을 늘린 배치도를 저장할 수 없어요. 관리자 사용법의 새 판 배포를 해 주세요.');
    const near = draft.get(row, col);
    return draft.growRow(row, Number(mark.sec), Number(mark.side), near ? near.kind : 'chair');
  }
  const near = draft.get(row, Number(mark.from));
  return draft.apply(near ? near.kind : 'chair', row, col, row, col);
}

// [+][−] 를 누른 채 줄을 따라 끌면, 끈 데까지 의자가 늘거나 줄어든다. 안 끌고 떼면 한 자리만 바뀐다.
function onRowEndDown(event, button) {
  const mark = { ...button.dataset };
  const row = Number(mark.row);
  const side = mark.op === 'grow' ? Number(mark.side) : mark.op === 'plus' ? Math.sign(Number(mark.col) - Number(mark.from)) : Number(mark.end);
  const endCol = mark.op === 'plus' ? Number(mark.from) : Number(mark.col);
  freeDrag = { type: 'rowend', mark, row, side, pos: draft.geometry.place(row, endCol), start: { x: event.clientX, y: event.clientY }, moved: false };
  rowEndRow = row;
}

function onRowEndMove(event) {
  const drag = freeDrag;
  if (!drag.moved && Math.hypot(event.clientX - drag.start.x, event.clientY - drag.start.y) <= 6) return;
  drag.moved = true;
  if (drag.side === 0) return;
  const point = boardPoint(event);
  const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let changed = false;
  for (let i = 0; i < 80; i++) {
    let end = null;
    for (const item of rowEndsOf(drag.row)) {
      if (item.side === drag.side && (!end || far(item.pos, drag.pos) < far(end.pos, drag.pos))) end = item;
    }
    if (!end || far(end.pos, drag.pos) > CELL_W * 1.5) break;
    const here = far(point, end.pos);
    if (end.plus && far(point, end.plusPos) < here - 4) {
      const error = applyRowEnd(end.plus);
      if (error) {
        say(error);
        break;
      }
      drag.pos = end.plusPos;
    } else if (end.inner >= 0 && far(point, end.innerPos) < here - 4) {
      applyRowEnd({ op: 'minus', row: drag.row, col: end.col });
      drag.pos = end.innerPos;
    } else break;
    changed = true;
  }
  if (changed) render();
}

function aisleAngleAt(world) {
  const point = draft.geometry.toLocal(world.x, world.y);
  if (Math.hypot(point.x, point.y) < 1) return null;
  const deg = Math.round(Math.atan2(point.x, point.y) * 360 / Math.PI) / 2;
  if (draft.angle < MAX_ANGLE && Math.abs(deg) >= draft.angle / 2) return null;
  return deg;
}

function aisleIndexNear(world) {
  const point = draft.geometry.toLocal(world.x, world.y);
  const distance = Math.hypot(point.x, point.y);
  const reach = matchMedia('(pointer: coarse)').matches ? 26 : 16;
  const phi = Math.atan2(point.x, point.y);
  let found = -1;
  let best = Infinity;
  draft.aisles.forEach((deg, index) => {
    const diff = Math.abs(((phi - deg * Math.PI / 180) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI) * distance;
    if (diff <= reach && diff < best) { best = diff; found = index; }
  });
  return found;
}

function onAisleDown(event) {
  if (draft.shape !== 'arc') return false;
  const point = boardPoint(event);
  const index = aisleIndexNear(point);
  const start = { x: event.clientX, y: event.clientY };
  if (index >= 0) {
    freeDrag = { type: 'aisle', index, angle: draft.aisles[index], moved: false, start };
  } else {
    const angle = aisleAngleAt(point);
    if (angle === null) return false;
    if (draft.aisles.length >= MAX_AISLES) {
      say(t('통로는 {n}개까지 그을 수 있어요.', { n: MAX_AISLES }));
      return true;
    }
    if (!aisleSupported()) return true;
    freeDrag = { type: 'aisle', index: -1, angle, moved: true, start };
  }
  drawFree();
  return true;
}

function onAisleMove(event) {
  if (Math.hypot(event.clientX - freeDrag.start.x, event.clientY - freeDrag.start.y) > 6) freeDrag.moved = true;
  if (!freeDrag.moved) return;
  const angle = aisleAngleAt(boardPoint(event));
  if (angle === null || angle === freeDrag.angle) return;
  freeDrag.angle = angle;
  drawFree();
}

function finishAisle(drag) {
  const list = draft.aisles.slice();
  if (drag.index < 0) list.push(drag.angle);
  else if (!drag.moved) list.splice(drag.index, 1);
  else list[drag.index] = drag.angle;
  if (list.length > draft.aisles.length && !aisleSupported()) return;
  updateAisles(list);
}

function drawOutline(points, editable) {
  if (!points || points.length < 3) return;
  const board = $('board');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'free outline' + (editable ? ' editable' : '') + (editing() ? ' over' : ''));
  svg.setAttribute('width', board.style.width);
  svg.setAttribute('height', board.style.height);
  const at = ([x, y]) => [x + offsetX, y + offsetY];

  const polygon = document.createElementNS(SVG_NS, 'polygon');
  polygon.setAttribute('class', 'wall-line');
  polygon.setAttribute('points', points.map(point => at(point).join(',')).join(' '));
  svg.appendChild(polygon);

  if (editable) {
    const radius = matchMedia('(pointer: coarse)').matches ? 13 : 9;
    points.forEach((point, index) => {
      const next = points[(index + 1) % points.length];
      const [mx, my] = at([(point[0] + next[0]) / 2, (point[1] + next[1]) / 2]);
      const mid = document.createElementNS(SVG_NS, 'circle');
      mid.setAttribute('class', 'mid');
      mid.setAttribute('cx', mx);
      mid.setAttribute('cy', my);
      mid.setAttribute('r', radius * 0.6);
      mid.dataset.mid = index;
      svg.appendChild(mid);
    });
    points.forEach((point, index) => {
      const [cx, cy] = at(point);
      const vertex = document.createElementNS(SVG_NS, 'circle');
      vertex.setAttribute('class', 'vertex' + (index === selectedVertex ? ' selected' : ''));
      vertex.setAttribute('cx', cx);
      vertex.setAttribute('cy', cy);
      vertex.setAttribute('r', radius);
      vertex.dataset.vertex = index;
      svg.appendChild(vertex);
    });
  }

  if (editing()) board.appendChild(svg);
  else board.insertBefore(svg, board.firstChild);
}

function uprightAngle(angle) {
  let a = ((angle % 360) + 360) % 360;
  if (a > 180) a -= 360;
  if (a > 90) a -= 180;
  if (a <= -90) a += 180;
  return a;
}

function insidePolygon(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const UNLABELLED = ['pillar', 'window', 'pulpit'];

// 물건 이름표를 적을 쪽. 외벽에 붙은 물건(한쪽은 방 안, 반대쪽은 방 밖)은 벽 바깥에 적어 의자를 가리지 않게 하고,
// 방 안에 따로 선 물건은 예전처럼 아래쪽(돌렸으면 그 방향)에 적는다.
function labelSide(item, outline) {
  const radians = uprightAngle(item.a || 0) * Math.PI / 180;
  const nx = -Math.sin(radians);
  const ny = Math.cos(radians);
  if (!outline || outline.length < 3) return { nx, ny, wall: false };
  const front = insidePolygon(item.x + nx * 20, item.y + ny * 20, outline);
  const back = insidePolygon(item.x - nx * 20, item.y - ny * 20, outline);
  if (front === back) return { nx, ny, wall: false };
  return front ? { nx: -nx, ny: -ny, wall: true } : { nx, ny, wall: true };
}

// 이름표 가운데까지의 거리. 옆벽에서는 글이 가로로 누워 있어 글 너비의 반만큼 더 밀어야 벽과 겹치지 않는다.
function labelGap(item, nx, width) {
  const side = Math.abs(nx);
  return (item.kind === 'speaker' ? 30 : 20) + side * (width / 2 - 2);
}

// 판 크기를 잴 때 쓰는 점: 물건 자리에 더해, 벽 바깥에 적히는 이름표가 잘리지 않게 그쪽으로 한 점을 더 둔다.
function thingPoints(things, outline) {
  const points = [];
  for (const item of things) {
    points.push([item.x, item.y]);
    if (UNLABELLED.includes(item.kind) || !ITEMS[item.kind]) continue;
    const { nx, ny, wall } = labelSide(item, outline);
    if (wall) points.push([item.x + nx * (20 + Math.abs(nx) * 50), item.y + ny * 20]);
  }
  return points;
}

function drawThings(things, outline, editable) {
  const board = $('board');
  things.forEach((item, index) => {
    const info = ITEMS[item.kind];
    if (!info) return;
    const angle = uprightAngle(item.a || 0);
    const radians = angle * Math.PI / 180;
    const left = item.x + offsetX;
    const top = item.y + offsetY;

    const thing = document.createElement('div');
    thing.className = 'free thing ' + item.kind + (editable ? ' editable' : '') + (editable && index === selectedItem ? ' selected' : '');
    thing.dataset.index = index;
    thing.title = t(info.name);
    thing.style.left = left + 'px';
    thing.style.top = top + 'px';
    thing.style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
    if (item.kind === 'speaker') thing.textContent = info.icon;
    if (item.kind === 'pulpit') thing.textContent = t(info.name);
    board.appendChild(thing);

    if (UNLABELLED.includes(item.kind)) return;
    const { nx, ny } = labelSide(item, outline);
    const label = document.createElement('div');
    label.className = 'free thing-label ' + item.kind;
    label.textContent = (item.kind === 'speaker' ? '' : info.icon ? info.icon + ' ' : '') + t(info.name);
    board.appendChild(label);
    const gap = labelGap(item, nx, label.offsetWidth);
    label.style.left = left + nx * gap + 'px';
    label.style.top = top + ny * gap + 'px';
  });

  if (editable && things[selectedItem]) {
    const item = things[selectedItem];
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'free thing-del';
    remove.textContent = '×';
    remove.title = t('이 물건 지우기');
    remove.style.left = item.x + offsetX + 26 + 'px';
    remove.style.top = item.y + offsetY - 26 + 'px';
    board.appendChild(remove);
  }
}

function boardPoint(event) {
  const rect = $('board').getBoundingClientRect();
  return { x: (event.clientX - rect.left) / zoom - offsetX, y: (event.clientY - rect.top) / zoom - offsetY };
}

function snapToWall(kind, x, y, fallbackAngle) {
  const outline = draft.cur.outline;
  if (!SNAP_KINDS.includes(kind) || !outline || outline.length < 3) return { x, y, a: fallbackAngle };
  let best = null;
  outline.forEach((point, index) => {
    const next = outline[(index + 1) % outline.length];
    const dx = next[0] - point[0];
    const dy = next[1] - point[1];
    const length2 = dx * dx + dy * dy;
    if (length2 === 0) return;
    const t = clamp(((x - point[0]) * dx + (y - point[1]) * dy) / length2, 0, 1);
    const px = point[0] + t * dx;
    const py = point[1] + t * dy;
    const distance = Math.hypot(x - px, y - py);
    if (!best || distance < best.distance) best = { distance, x: px, y: py, a: Math.atan2(dy, dx) * 180 / Math.PI };
  });
  return best && best.distance <= SNAP_DISTANCE ? { x: best.x, y: best.y, a: uprightAngle(best.a) } : { x, y, a: fallbackAngle };
}

// 놓아 둔 물건은 물건 도구를 고르지 않아도 눌러서 고르고(끌어 옮기고) × · Delete 로 지울 수 있다.
// 외벽 도구에서는 꼭짓점을 가리지 않게, 도면 따라 찍기에서는 찍는 자리를 가리지 않게 뺀다.
function itemsPickable() {
  return tool !== 'outline' && !isTraceTool();
}

function onItemDown(event) {
  if (event.target.closest('.thing-del')) {
    deleteSelected();
    return true;
  }
  const hit = event.target.closest('.thing.editable');
  if (!hit) return false;
  const point = boardPoint(event);
  selectedItem = Number(hit.dataset.index);
  const item = draft.cur.items[selectedItem];
  freeDrag = { type: 'item', dx: item.x - point.x, dy: item.y - point.y };
  drawFree();
  return true;
}

function onFreeDown(event) {
  const point = boardPoint(event);

  if (tool === 'outline') {
    const outline = draft.cur.outline;
    const target = event.target;
    if (!outline || !(target instanceof SVGElement)) return false;
    if (target.dataset.vertex !== undefined) {
      const index = Number(target.dataset.vertex);
      const now = Date.now();
      if (lastVertexTap && lastVertexTap.index === index && now - lastVertexTap.time < 450 && outline.length > 3) {
        lastVertexTap = null;
        selectedVertex = index;
        deleteSelected();
        return true;
      }
      lastVertexTap = { index, time: now };
      selectedVertex = index;
    } else if (target.dataset.mid !== undefined) {
      if (outline.length >= MAX_WALL_POINTS) {
        say(t('꼭짓점은 {n}개까지예요.', { n: MAX_WALL_POINTS }));
        return true;
      }
      lastVertexTap = null;
      selectedVertex = Number(target.dataset.mid) + 1;
      outline.splice(selectedVertex, 0, [Math.round(point.x), Math.round(point.y)]);
    } else {
      return false;
    }
    freeDrag = { type: 'vertex' };
    drawFree();
    syncEditorControls();
    return true;
  }

  if (!isItemKind(tool)) return false;
  if (onItemDown(event)) return true;
  {
    const placed = snapToWall(tool, point.x, point.y, 0);
    const error = draft.addItem(tool, placed.x, placed.y, placed.a);
    if (error) {
      say(error);
      return true;
    }
    selectedItem = draft.cur.items.length - 1;
    freeDrag = { type: 'item', dx: 0, dy: 0, created: true };
  }
  drawFree();
  return true;
}

function onFreeMove(event) {
  if (freeDrag.type === 'rowend') {
    onRowEndMove(event);
    return;
  }
  if (freeDrag.type === 'aisle') {
    onAisleMove(event);
    return;
  }
  if (freeDrag.type === 'block' || freeDrag.type === 'under') {
    freeDrag.dx = (event.clientX - freeDrag.cx) / zoom;
    freeDrag.dy = (event.clientY - freeDrag.cy) / zoom;
    const selector = freeDrag.type === 'block' ? `[data-b="${freeDrag.b}"]` : '.underlay';
    $('board').querySelectorAll(selector).forEach(node => { node.style.translate = `${freeDrag.dx}px ${freeDrag.dy}px`; });
    return;
  }
  const point = boardPoint(event);
  if (freeDrag.type === 'stage') {
    if (draft.cur.stage !== 'custom') setCustomStage(freeDrag.rect.left, freeDrag.rect.right);
    const x = Math.round(point.x / 5) * 5;
    if (freeDrag.side === 'l') draft.cur.sl = Math.min(x, draft.cur.sr - STAGE_MIN);
    else draft.cur.sr = Math.max(x, draft.cur.sl + STAGE_MIN);
    redrawFront();
    return;
  }
  if (freeDrag.type === 'vertex') {
    const outline = draft.cur.outline;
    if (!outline || !outline[selectedVertex]) return;
    lastVertexTap = null;
    outline[selectedVertex] = [Math.round(point.x / 5) * 5, Math.round(point.y / 5) * 5];
  } else {
    const item = draft.cur.items[selectedItem];
    if (!item) return;
    const placed = snapToWall(item.kind, point.x + freeDrag.dx, point.y + freeDrag.dy, SNAP_KINDS.includes(item.kind) ? 0 : item.a);
    draft.moveItem(selectedItem, placed.x, placed.y, placed.a);
  }
  drawFree();
}

function onFreeUp() {
  const drag = freeDrag;
  freeDrag = null;
  if (drag && drag.type === 'aisle' && draft) finishAisle(drag);
  if (drag && drag.type === 'rowend' && draft && !drag.moved) {
    const error = applyRowEnd(drag.mark);
    if (error) say(error);
  }
  if (drag && drag.type === 'block' && draft && draft.blk.b === drag.b && Math.hypot(drag.dx, drag.dy) >= 3) {
    draft.moveBlock(Math.round((drag.x0 + drag.dx) / 5) * 5, Math.round((drag.y0 + drag.dy) / 5) * 5);
  }
  if (drag && drag.type === 'under' && draft && Math.hypot(drag.dx, drag.dy) >= 3) {
    const value = underlay();
    if (value) saveUnderlay({ ...value, x: Math.round(value.x + drag.dx), y: Math.round(value.y + drag.dy) });
  }
  render();
}

let userZoom = 1;
const ZOOM_MIN = 0.2;
const ZOOM_MAX = 3;

function updateZoom() {
  const inner = $('boardInner');
  const zoomBox = $('boardZoom');
  inner.style.transform = '';
  const width = inner.offsetWidth;
  const height = inner.offsetHeight;
  const box = $('boardScroll');
  const availableWidth = box.clientWidth - 2;
  const availableHeight = box.clientHeight - 2;
  const wide = matchMedia('(min-width: 961px)').matches || boardFull();
  const canFit = !editing() || !matchMedia('(pointer: coarse)').matches;
  let fit = width > 0 ? availableWidth / width : 1;
  if (wide && height > 0 && availableHeight > 0) fit = Math.min(fit, availableHeight / height);
  const base = canFit && availableWidth > 0 ? clamp(fit, boardFull() ? ZOOM_MIN : MIN_ZOOM, wide ? MAX_ZOOM : 1) : 1;
  zoom = clamp(base * userZoom, ZOOM_MIN, ZOOM_MAX);
  userZoom = zoom / base;
  inner.style.transform = zoom !== 1 ? `scale(${zoom})` : '';
  inner.style.setProperty('--mark-scale', String(clamp(1 / zoom, 1, 1.5)));
  zoomBox.style.width = Math.ceil(width * zoom) + 'px';
  zoomBox.style.height = Math.ceil(height * zoom) + 'px';
  const shown = isConnected() && width > 0 && !$('boardZoom').hidden && seatsShown();
  $('zoomControls').hidden = !shown;
  if (!shown && boardFull()) setBoardFull(false);
  $('zoomValue').textContent = Math.round(zoom * 100) + '%';
  $('zoomControls').querySelector('[data-zoom="out"]').disabled = zoom <= ZOOM_MIN + 1e-3;
  $('zoomControls').querySelector('[data-zoom="in"]').disabled = zoom >= ZOOM_MAX - 1e-3;
  $('zoomControls').querySelector('[data-zoom="fit"]').setAttribute('aria-pressed', String(Math.abs(userZoom - 1) < 1e-3));
}

function seatsShown() {
  return !!$('board').firstChild;
}

function zoomAt(next, clientX, clientY) {
  const box = $('boardScroll');
  const area = box.getBoundingClientRect();
  const x = clientX ?? area.left + box.clientWidth / 2;
  const y = clientY ?? area.top + box.clientHeight / 2;
  const before = $('boardInner').getBoundingClientRect();
  const old = zoom;
  const px = (x - before.left) / old;
  const py = (y - before.top) / old;
  userZoom = next;
  updateZoom();
  if (zoom === old) return;
  const after = $('boardInner').getBoundingClientRect();
  box.scrollLeft += after.left + px * zoom - x;
  box.scrollTop += after.top + py * zoom - y;
}

function boardFull() {
  return $('boardPanel').classList.contains('full');
}

function setBoardFull(on) {
  if (boardFull() === on) return;
  $('boardPanel').classList.toggle('full', on);
  document.body.classList.toggle('board-full', on);
  const button = $('fullButton');
  const label = on ? t('전체 화면 끝내기') : t('전체 화면');
  button.setAttribute('aria-pressed', String(on));
  button.setAttribute('aria-label', label);
  button.title = label;
  const root = document.documentElement;
  const current = document.fullscreenElement || document.webkitFullscreenElement;
  if (on && !current) {
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (request) Promise.resolve(request.call(root)).catch(() => {});
  } else if (!on && current) {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) Promise.resolve(exit.call(document)).catch(() => {});
  }
  userZoom = 1;
  updateZoom();
}

let pinch = null;

function wireZoom() {
  $('zoomControls').addEventListener('click', event => {
    const button = event.target.closest('[data-zoom]');
    if (!button) return;
    const action = button.dataset.zoom;
    if (action === 'full') { setBoardFull(!boardFull()); return; }
    zoomAt(action === 'fit' ? 1 : userZoom * (action === 'in' ? 1.25 : 0.8));
  });
  const leftFullscreen = () => {
    if (!(document.fullscreenElement || document.webkitFullscreenElement)) setBoardFull(false);
  };
  document.addEventListener('fullscreenchange', leftFullscreen);
  document.addEventListener('webkitfullscreenchange', leftFullscreen);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !boardFull() || document.querySelector('dialog[open]')) return;
    setBoardFull(false);
  });
  $('boardScroll').addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomAt(userZoom * Math.exp(-clamp(event.deltaY, -60, 60) * 0.01), event.clientX, event.clientY);
  }, { passive: false });
  const spread = touches => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
  $('boardScroll').addEventListener('touchstart', event => {
    if (event.touches.length === 2) pinch = { distance: spread(event.touches) || 1, start: userZoom };
  }, { passive: true });
  $('boardScroll').addEventListener('touchmove', event => {
    if (!pinch || event.touches.length !== 2) return;
    event.preventDefault();
    const [a, b] = event.touches;
    zoomAt(pinch.start * spread(event.touches) / pinch.distance, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
  }, { passive: false });
  $('boardScroll').addEventListener('touchend', event => {
    if (event.touches.length < 2) pinch = null;
  });
}

// ───────────── 마우스로 잡고 화면 옮기기 ─────────────
// 보기 화면: 확대해 넘치면 왼쪽 단추로 끌어 옮긴다(조금 움직인 뒤부터라 좌석 누르기는 그대로).
// 고치기 화면: 왼쪽 끌기는 도구가 쓰므로 가운데 단추 · 스페이스+끌기 · [화면 움직이기] 켬 · 판 바깥 빈 곳 끌기로 옮긴다.

let panDrag = null;
let spaceDown = false;
let panClickBlock = 0;

function wirePan() {
  const box = $('boardScroll');
  const wants = event => event.pointerType === 'mouse' && (event.button === 1
    || (event.button === 0 && (!editing() || spaceDown || $('panToggle').checked || !event.target.closest('#board'))));
  const grab = event => {
    panDrag.moved = true;
    box.classList.add('panning');
    try { box.setPointerCapture(event.pointerId); } catch (e) { /* 이미 끝난 포인터 */ }
  };
  box.addEventListener('pointerdown', event => {
    if (panDrag || activePointer !== null || !wants(event) || event.target.closest('.board-zoom-controls, #zoomControls')) return;
    if (box.scrollWidth <= box.clientWidth && box.scrollHeight <= box.clientHeight) return;
    panDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop, moved: false };
    if (editing() || event.button === 1) {
      event.preventDefault();
      event.stopPropagation();
      grab(event);
    }
  }, true);
  box.addEventListener('pointermove', event => {
    if (!panDrag || event.pointerId !== panDrag.id) return;
    const dx = event.clientX - panDrag.x;
    const dy = event.clientY - panDrag.y;
    if (!panDrag.moved) {
      if (Math.hypot(dx, dy) <= 5) return;
      grab(event);
    }
    box.scrollLeft = panDrag.left - dx;
    box.scrollTop = panDrag.top - dy;
  });
  const end = event => {
    if (!panDrag || event.pointerId !== panDrag.id) return;
    if (panDrag.moved) panClickBlock = Date.now() + 120;
    panDrag = null;
    box.classList.remove('panning');
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  box.addEventListener('click', event => {
    if (Date.now() >= panClickBlock) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  box.addEventListener('auxclick', event => { if (event.button === 1) event.preventDefault(); });

  const setSpace = on => {
    spaceDown = on;
    box.classList.toggle('pan-ready', on && editing());
  };
  document.addEventListener('keydown', event => {
    if (event.code !== 'Space' || !editing()) return;
    const target = event.target;
    if (target.closest && target.closest('input, textarea, select, button, a, [role="radio"], dialog')) return;
    event.preventDefault();
    setSpace(true);
  });
  document.addEventListener('keyup', event => { if (event.code === 'Space') setSpace(false); });
  window.addEventListener('blur', () => setSpace(false));
}

// ───────────── 끌어서 칠하기 ─────────────

let dragStart = null;
let dragEnd = null;
let previewCells = new Set();

function cellAt(event, clampToBoard) {
  if (!draft || !geometry) return null;
  const rect = $('board').getBoundingClientRect();
  return geometry.hit((event.clientX - rect.left) / zoom - offsetX, (event.clientY - rect.top) / zoom - offsetY, clampToBoard);
}

function showPreview() {
  if (!geometry || !dragStart) return;
  const next = new Set(geometry.cellsBetween(dragStart.row, dragStart.col, dragEnd.row, dragEnd.col).map(c => c.row + ',' + c.col));
  for (const k of previewCells) {
    if (!next.has(k)) {
      const mark = editorCells.get(k)?.querySelector('.mark');
      if (mark) mark.remove();
    }
  }
  for (const k of next) {
    if (previewCells.has(k)) continue;
    const cell = editorCells.get(k);
    if (!cell) continue;
    const mark = document.createElement('div');
    mark.className = 'mark';
    cell.appendChild(mark);
  }
  previewCells = next;
}

function hidePreview() {
  for (const k of previewCells) {
    const mark = editorCells.get(k)?.querySelector('.mark');
    if (mark) mark.remove();
  }
  previewCells = new Set();
}

let activePointer = null;

function onPointerDown(event) {
  if (!editing() || busy || $('panToggle').checked || event.button !== 0) return;
  if (document.activeElement === $('blockNameInput')) {
    renameBlock();
    $('blockNameInput').blur();
  }
  if (activePointer !== null) {
    if (event.pointerId !== activePointer) onPointerCancel();
    return;
  }
  if (!isItemKind(tool) && itemsPickable()) {
    if (onItemDown(event)) {
      if (freeDrag) {
        activePointer = event.pointerId;
        $('board').setPointerCapture(event.pointerId);
      }
      event.preventDefault();
      return;
    }
    if (selectedItem >= 0) {
      selectedItem = -1;
      drawFree();
    }
  }
  if (tool === 'stage') {
    const handle = event.target.closest('.stage-handle');
    const rect = handle && editorFrontRect();
    if (rect) {
      freeDrag = { type: 'stage', side: handle.dataset.side, rect };
      activePointer = event.pointerId;
      $('board').setPointerCapture(event.pointerId);
      event.preventDefault();
    }
    return;
  }
  if (isTraceTool()) {
    if (onTraceDown(event)) event.preventDefault();
    return;
  }
  if (tool === 'rowend') {
    const mark = event.target.closest('.row-end');
    if (mark) {
      event.preventDefault();
      onRowEndDown(event, mark);
      activePointer = event.pointerId;
      $('board').setPointerCapture(event.pointerId);
      return;
    }
    showRowEnds(event);
    const tag = event.target.closest('.block-name');
    const other = tag ? draft.blocks.findIndex(block => block.b === Number(tag.dataset.b)) : blockIndexAt(boardPoint(event));
    if (other >= 0 && other !== draft.block) {
      event.preventDefault();
      selectBlock(other);
      say(t("'{name}' 구역을 고쳐요.", { name: editorBlockName(other) }));
    }
    return;
  }
  if (tool === 'aisle' || tool === 'outline' || tool === 'move' || tool === 'under' || isItemKind(tool)) {
    const down = { aisle: onAisleDown, move: onBlockDown, under: onUnderDown }[tool] || onFreeDown;
    if (down(event)) {
      if (freeDrag) {
        activePointer = event.pointerId;
        $('board').setPointerCapture(event.pointerId);
      }
      event.preventDefault();
    }
    return;
  }
  const cell = cellAt(event, false);
  if (!cell) {
    const tag = event.target.closest('.block-name');
    const other = tag ? draft.blocks.findIndex(block => block.b === Number(tag.dataset.b)) : blockIndexAt(boardPoint(event));
    if (other >= 0 && other !== draft.block) {
      event.preventDefault();
      selectBlock(other);
      say(t("'{name}' 구역을 고쳐요.", { name: editorBlockName(other) }));
    }
    return;
  }
  dragStart = cell;
  dragEnd = cell;
  activePointer = event.pointerId;
  $('board').setPointerCapture(event.pointerId);
  event.preventDefault();
  showPreview();
}

function onPointerMove(event) {
  if (activePointer === null && editing()) showRowEnds(event);
  if (event.pointerId !== activePointer) return;
  if (!draft) {
    endDrag();
    return;
  }
  if (freeDrag) {
    onFreeMove(event);
    return;
  }
  if (!dragStart) return;
  const cell = cellAt(event, true);
  if (cell && (cell.row !== dragEnd.row || cell.col !== dragEnd.col)) {
    dragEnd = cell;
    showPreview();
  }
}

function onPointerUp(event) {
  if (event && event.pointerId !== activePointer) return;
  activePointer = null;
  if (freeDrag) {
    onFreeUp();
    return;
  }
  if (!dragStart) return;
  const start = dragStart;
  dragStart = null;
  hidePreview();
  applyTool(start.row, start.col, dragEnd.row, dragEnd.col);
}

function onPointerCancel(event) {
  if (event && event.pointerId !== activePointer) return;
  activePointer = null;
  if (freeDrag && freeDrag.type === 'item' && freeDrag.created && draft && draft.cur.items[selectedItem]) {
    draft.removeItem(selectedItem);
    selectedItem = -1;
    freeDrag = null;
    render();
  } else if (freeDrag && ['aisle', 'block', 'under', 'rowend'].includes(freeDrag.type)) {
    freeDrag = null;
    render();
  } else if (freeDrag) onFreeUp();
  dragStart = null;
  hidePreview();
}

// ───────────── 연결하기 ─────────────

function wire() {
  $('templateLink').href = TEMPLATE_COPY_URL;
  $('connectButton').addEventListener('click', connect);
  $('codeInput').addEventListener('input', updateCodeCheck);
  $('codeInput').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      connect();
    }
  });
  $('nameInput').addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (parseCode($('codeInput').value)) connect();
    else $('codeInput').focus();
  });
  $('nameInput').addEventListener('input', updateConnectButton);
  $('demoButton').addEventListener('click', () => {
    $('codeInput').value = 'demo';
    if (!$('nameInput').value.trim()) $('nameInput').value = t('체험자');
    connect();
  });

  $('refreshButton').addEventListener('click', () => refresh(false));
  $('disconnectButton').addEventListener('click', disconnect);
  $('myNameInput').addEventListener('blur', commitName);
  $('myNameInput').addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.target.blur();
    }
  });

  $('board').addEventListener('click', event => {
    const button = event.target.closest('button.seat');
    if (!button || editing()) return;
    const seat = seats.find(item => String(item.id) === button.dataset.id);
    if (seat) tapSeat(seat);
  });
  $('board').addEventListener('keydown', onSeatKey);
  $('board').addEventListener('focusin', event => {
    const button = event.target.closest && event.target.closest('button.seat');
    if (button && seatSpots.has(button)) setRoving(button);
  });
  $('board').addEventListener('pointerdown', onPointerDown);
  $('board').addEventListener('pointermove', onPointerMove);
  $('board').addEventListener('pointerup', onPointerUp);
  $('board').addEventListener('pointercancel', onPointerCancel);
  $('board').addEventListener('lostpointercapture', event => { if (dragStart || freeDrag) onPointerUp(event); });
  $('resetOutlineButton').addEventListener('click', resetOutline);
  $('deleteVertexButton').addEventListener('click', deleteSelected);
  $('clearOutlineButton').addEventListener('click', clearOutline);
  document.addEventListener('keydown', event => {
    if (!editing() || (event.key !== 'Delete' && event.key !== 'Backspace')) return;
    if (event.target.closest && event.target.closest('input, textarea')) return;
    deleteSelected();
  });

  $('publishedToggle').addEventListener('change', event => saveSettings({ published: event.target.checked }));
  $('showNamesToggle').addEventListener('change', event => saveSettings({ showNames: event.target.checked }));
  $('maxMinus').addEventListener('click', () => changeMax(-1));
  $('maxPlus').addEventListener('click', () => changeMax(1));
  $('maxLimitToggle').addEventListener('change', event => toggleMaxLimit(event.target.checked));
  $('editLayoutButton').addEventListener('click', beginEdit);
  $('nextSessionButton').addEventListener('click', nextSession);
  $('inviteCopyButton').addEventListener('click', copyInvite);
  $('inviteQrButton').addEventListener('click', showQr);
  $('adminInviteButton').addEventListener('click', inviteAdmin);
  $('dropInvitesButton').addEventListener('click', dropInvites);
  $('myLinkButton').addEventListener('click', copyMyLink);
  $('pinButton').addEventListener('click', () => openPinDialog('set'));
  $('reclaimButton').addEventListener('click', () => openPinDialog('reclaim'));
  $('gatePinButton').addEventListener('click', () => openPinDialog('set'));
  $('gateLinkButton').addEventListener('click', copyMyLink);
  $('gateReclaimButton').addEventListener('click', () => openPinDialog('reclaim'));
  $('pinForm').addEventListener('submit', submitPin);
  $('holdForm').addEventListener('submit', submitHold);
  $('holdForm').addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    $('holdOkButton').click();
  });
  $('pinForm').addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    $('pinOkButton').click();
  });

  $('editorPanel').addEventListener('click', event => {
    const pill = event.target.closest('.pill[data-tool]');
    if (!pill || busy) return;
    chooseTool(pill.dataset.tool);
  });
  $('shapePanel').addEventListener('click', event => {
    const pill = event.target.closest('[data-shape]');
    if (pill) setShapePreset(pill.dataset.shape);
  });
  $('clearAislesButton').addEventListener('click', clearAisles);
  $('alignPanel').addEventListener('click', event => {
    const pill = event.target.closest('[data-align]');
    if (pill) setArcAlign(pill.dataset.align);
  });
  $('stagePanel').addEventListener('click', event => {
    const pill = event.target.closest('[data-stage]');
    if (pill) setStageWidth(pill.dataset.stage);
  });
  $('stageToolPanel').addEventListener('click', event => {
    const step = event.target.closest('[data-stage-step]');
    if (step) stepStage(Number(step.dataset.stageStep));
  });
  $('editorPanel').addEventListener('click', event => {
    const angle = event.target.closest('[data-angle]');
    if (angle) changeAngle(Number(angle.dataset.angle));
    const button = event.target.closest('[data-resize]');
    if (!button) return;
    const action = button.dataset.resize;
    resizeDraft(action === 'row-' ? -1 : action === 'row+' ? 1 : 0, action === 'col-' ? -1 : action === 'col+' ? 1 : 0);
  });
  $('blockNameInput').addEventListener('change', renameBlock);
  $('blockNameInput').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      event.target.blur();
    }
  });
  $('blockPoseBox').addEventListener('click', event => {
    const turn = event.target.closest('[data-turn]');
    if (turn) turnBlock(Number(turn.dataset.turn));
  });
  $('flipBlockButton').addEventListener('click', flipBlock);
  $('copyBlockButton').addEventListener('click', () => copyBlock(false));
  $('mirrorBlockButton').addEventListener('click', () => copyBlock(true));
  $('removeBlockButton').addEventListener('click', removeBlock);
  $('underlayButton').addEventListener('click', () => $('underlayFile').click());
  $('underlayFile').addEventListener('change', pickUnderlay);
  $('underlayClearButton').addEventListener('click', clearUnderlay);
  $('underlayHideButton').addEventListener('click', toggleUnderlay);
  $('traceForm').addEventListener('submit', submitTrace);
  $('traceTarget').addEventListener('click', event => {
    const pill = event.target.closest('[data-target]');
    if (!pill) return;
    traceTarget = pill.dataset.target;
    syncTraceTarget();
  });
  $('underlayTools').addEventListener('click', event => {
    const size = event.target.closest('[data-under-size]');
    if (size) scaleUnderlay(Number(size.dataset.underSize));
    const fade = event.target.closest('[data-under-fade]');
    if (fade) fadeUnderlay(Number(fade.dataset.underFade));
  });
  $('panToggle').addEventListener('change', () => $('board').classList.toggle('pan', $('panToggle').checked));
  wirePan();
  $('layoutDownloadButton').addEventListener('click', downloadLayout);
  $('layoutLoadButton').addEventListener('click', () => $('layoutFile').click());
  $('layoutFile').addEventListener('change', pickLayoutFile);
  $('saveLayoutButton').addEventListener('click', saveLayoutNow);
  $('cancelEditButton').addEventListener('click', cancelEdit);

  window.addEventListener('hashchange', readHash);
  window.addEventListener('storage', onStoreChanged);
  window.addEventListener('storage', onUnderlayStored);
  new ResizeObserver(() => { if (isConnected()) updateZoom(); }).observe($('boardScroll'));
  wireZoom();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
  window.addEventListener('focus', () => { if (!refreshing) refresh(true); });
  window.addEventListener('beforeunload', event => {
    if (editing()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const dark = theme === 'dark';
  $('themeButton').textContent = dark ? '☀️' : '🌙';
  $('themeButton').setAttribute('aria-label', dark ? t('밝은 화면으로') : t('어두운 화면으로'));
  $('themeButton').title = dark ? t('밝은 화면으로') : t('어두운 화면으로');
}

function toggleTheme() {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('jjimkong.theme', next); } catch (e) { /* 개인 창 등 */ }
  applyTheme(next);
}

function fillLanguages() {
  const button = $('langButton');
  const list = $('langList');
  const current = LANGS.find(item => item.code === LANG) || LANGS[0];
  $('langFlag').className = 'fi fi-' + current.flag;
  $('langName').textContent = current.name;

  for (const item of LANGS) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'lang-option';
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(item.code === LANG));
    option.lang = item.code;
    const flag = document.createElement('span');
    flag.className = 'fi fi-' + item.flag;
    const name = document.createElement('span');
    name.className = 'lang-label';
    name.textContent = item.name;
    option.append(flag, name);
    if (item.code === LANG) {
      const check = document.createElement('span');
      check.className = 'lang-check';
      check.textContent = '✓';
      option.appendChild(check);
    }
    option.addEventListener('click', () => {
      if (item.code === LANG) closeLanguages(true);
      else setLang(item.code);
    });
    list.appendChild(option);
  }

  button.addEventListener('click', () => (list.hidden ? openLanguages() : closeLanguages(false)));
  document.addEventListener('pointerdown', event => {
    if (!list.hidden && !event.target.closest('.lang-menu')) closeLanguages(false);
  });
  list.addEventListener('keydown', event => {
    const options = [...list.querySelectorAll('.lang-option')];
    const at = options.indexOf(document.activeElement);
    const columns = getComputedStyle(list).gridTemplateColumns.split(' ').length;
    const step = { ArrowDown: columns, ArrowUp: -columns, ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step) {
      event.preventDefault();
      options[Math.min(Math.max(at + step, 0), options.length - 1)].focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      options[event.key === 'Home' ? 0 : options.length - 1].focus();
    } else if (event.key === 'Escape') {
      closeLanguages(true);
    }
  });
}

function openLanguages() {
  const list = $('langList');
  list.hidden = false;
  $('langButton').setAttribute('aria-expanded', 'true');
  (list.querySelector('[aria-selected="true"]') || list.firstElementChild).focus();
}

function closeLanguages(focusButton) {
  $('langList').hidden = true;
  $('langButton').setAttribute('aria-expanded', 'false');
  if (focusButton) $('langButton').focus();
}

const PENDING_KEY = 'jjimkong.pending';

window.Jjim.beforeLangChange = () => {
  const code = $('codeInput').value.trim();
  if (store.conn || !code) return;
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ code, name: $('nameInput').value }));
};

function restorePending() {
  let pending = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null');
    sessionStorage.removeItem(PENDING_KEY);
  } catch (e) { pending = null; }
  if (store.conn || !pending || typeof pending.code !== 'string') return;
  $('codeInput').value = pending.code;
  if (typeof pending.name === 'string' && pending.name) $('nameInput').value = pending.name;
  updateCodeCheck();
}

let lastCrashAt = 0;

function onCrash() {
  if (Date.now() - lastCrashAt < 10000) return;
  lastCrashAt = Date.now();
  say(t('문제가 생겼어요. 페이지를 새로 고쳐 주세요.'));
}

async function start() {
  window.addEventListener('unhandledrejection', onCrash);
  translatePage();
  fillLanguages();
  applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  $('themeButton').addEventListener('click', toggleTheme);
  wire();
  $('nameInput').value = store.name;
  restorePending();
  await onConnectionChanged();

  if (store.conn) {
    startTimer();
    await refresh(false);
  }
  await readHash();
}

start();
})();
