var SCHEMA_VERSION = 1;

var TAB_SETTINGS = '설정';
var TAB_SEATS = '좌석';
var TAB_RESERVATIONS = '예약';
var TAB_PAST = '지난 예약';
var TAB_LOG = '기록';

var HEADERS = {};
HEADERS[TAB_SETTINGS] = ['항목', '값', '설명'];
HEADERS[TAB_SEATS] = ['좌석ID', '줄', '칸', '이름표', '비워둠', '종류', '장의자', '층', '지정석'];
HEADERS[TAB_RESERVATIONS] = ['좌석ID', '기기ID', '이름', '시각'];
HEADERS[TAB_PAST] = ['회차', '좌석ID', '이름', '시각', '넘긴 시각'];
HEADERS[TAB_LOG] = ['시각', '일', '좌석ID', '이름', '기기'];

var KEY_ROOM = '강의실';
var KEY_PUBLISHED = '공개';
var KEY_MAX_PER_PERSON = '1인 최대';
var KEY_SHOW_NAMES = '이름 보이기';
var KEY_OPENS_AT = '여는 시각';
var KEY_CLOSES_AT = '닫는 시각';
var KEY_SESSION = '회차';
var KEY_LAYOUT_VERSION = '배치판';
var KEY_FLOORS = '층 모양';
var KEY_ITEMS = '배치 물건';
var KEY_WALLS = '외벽';

var DEFAULT_SETTINGS = [
  [KEY_ROOM, '', '찜콩 위쪽에 보이는 이름'],
  [KEY_PUBLISHED, false, 'TRUE 면 유저에게 좌석표가 보이고 예약을 받는다'],
  [KEY_MAX_PER_PERSON, 1, '한 기기가 잡을 수 있는 자리 수(가족 몫까지 잡게 하려면 늘린다)'],
  [KEY_SHOW_NAMES, true, 'FALSE 면 유저에게는 "예약됨" 만 보인다(관리자는 늘 이름이 보인다)'],
  [KEY_OPENS_AT, '', '비워 두면 공개하자마자 예약. 예: 2026-12-01 21:00'],
  [KEY_CLOSES_AT, '', '비워 두면 닫지 않는다'],
  [KEY_SESSION, 1, '다음 회차로 넘길 때마다 1씩 오른다'],
  [KEY_LAYOUT_VERSION, 0, '배치도를 저장할 때마다 오른다(시트에서 바뀐 횟수를 보는 용도)'],
  [KEY_FLOORS, '', '층마다 모양(네모 · 부채꼴 · 원형). 찜콩 배치도 화면이 적는다 — 손대지 말 것'],
  [KEY_ITEMS, '', '출입문 · 에어컨 · TV 같은 물건 자리. 찜콩 배치도 화면이 적는다 — 손대지 말 것'],
  [KEY_WALLS, '', '층마다 외벽 꼭짓점. 찜콩 배치도 화면이 적는다 — 손대지 말 것']
];

var ITEM_KINDS = ['pulpit', 'door', 'window', 'ac', 'tv', 'speaker', 'pillar'];
var MAX_ITEMS = 300;
var MAX_WALL_POINTS = 64;

var SEAT_KINDS = ['chair', 'desk', 'pew', 'extra'];
var SEAT_DESIGNATED_COLUMN = 9;

var SEAT_SHAPES = ['grid', 'arc'];
var MAX_FLOORS = 9;
var MAX_BLOCKS = 16;

var MAX_NAME_LENGTH = 20;
var MAX_SEATS = 2000;
var LOG_KEEP_DAYS = 365;
var LOG_PRUNE_BATCH = 500;

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('좌석 예약')
    .addItem('1. 처음 설정 시작', 'menuSetup')
    .addItem('2. 연결 QR 보기', 'menuShowQr')
    .addSeparator()
    .addItem('웹 앱 주소 다시 넣기', 'menuSetWebAppUrl')
    .addItem('관리자 키 새로 만들기', 'menuResetAdminKey')
    .addToUi();
}

function menuSetup() {
  var ui = SpreadsheetApp.getUi();
  var response = ui.prompt('좌석 예약 처음 설정', '강의실 이름을 넣어 주세요. (예: 본당 2층 교육관)', ui.ButtonSet.OK_CANCEL);

  if (response.getSelectedButton() !== ui.Button.OK) {
    return;
  }

  var roomName = String(response.getResponseText() || '').trim() || '강의실';

  ensureTabs();
  writeSetting(KEY_ROOM, roomName);

  var properties = PropertiesService.getScriptProperties();

  if (!properties.getProperty('ADMIN_KEY')) {
    properties.setProperty('ADMIN_KEY', newKey());
    forgetAdminKeyCache();
  }

  ui.alert(
    '설정이 끝났습니다',
    '이제 웹 앱으로 배포해 주세요.\n\n' +
      '[확장 프로그램] → [Apps Script] → [배포] → [새 배포] → 유형 [웹 앱]\n' +
      '  · 실행 계정: 나\n' +
      '  · 액세스 권한: 모든 사용자\n\n' +
      '마지막 [배포] 단추까지 누르면 "웹 앱 URL" 이 나옵니다. [복사] 해 두세요.\n\n' +
      '그다음 [좌석 예약] → [2. 연결 QR 보기] 를 누르고, 묻는 칸에 그 URL 을 붙여 넣으세요.',
    ui.ButtonSet.OK);
}

var WEBAPP_DOMAIN = '[A-Za-z0-9](?:[A-Za-z0-9\\-]*[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9\\-]*[A-Za-z0-9])?)*';
var WEBAPP_URL_PARTS = new RegExp('^https://script\\.google\\.com/(?:a/macros/(' + WEBAPP_DOMAIN + ')|macros)/s/([A-Za-z0-9_\\-]{10,})/exec$');
var MAX_WEBAPP_URL_LENGTH = 500;

function menuShowQr() {
  var ui = SpreadsheetApp.getUi();
  var properties = PropertiesService.getScriptProperties();
  var adminKey = properties.getProperty('ADMIN_KEY');

  if (!adminKey) {
    ui.alert('먼저 [1. 처음 설정 시작] 을 눌러 주세요.');
    return;
  }

  var url = properties.getProperty('WEBAPP_URL') || askWebAppUrl();

  if (!url) {
    return;
  }

  var template = HtmlService.createTemplate(QR_DIALOG_HTML);
  template.memberCode = jjimkongInvite(url);
  template.adminCode = url + '#admin=' + adminKey;
  template.roomName = readSettings()[KEY_ROOM] || '강의실';

  ui.showModalDialog(template.evaluate().setWidth(620).setHeight(560), '좌석 예약 연결 QR');
}

function menuSetWebAppUrl() {
  if (askWebAppUrl()) {
    SpreadsheetApp.getUi().alert('웹 앱 주소를 바꿨습니다. [2. 연결 QR 보기] 의 QR 을 다시 나눠 주세요.');
  }
}

function askWebAppUrl() {
  var ui = SpreadsheetApp.getUi();
  var response = ui.prompt(
    '웹 앱 주소 넣기',
    '[확장 프로그램] → [Apps Script] → 오른쪽 위 [배포] → [배포 관리] 에서\n' +
      '웹 앱 URL 을 [복사] 해 붙여 넣어 주세요.\n' +
      '(https://script.google.com/macros/s/…/exec 꼴. 아직 배포하지 않았다면 [배포] → [새 배포] → [웹 앱] 부터)',
    ui.ButtonSet.OK_CANCEL);

  if (response.getSelectedButton() !== ui.Button.OK) {
    return null;
  }

  var url = String(response.getResponseText() || '').trim().replace(/\?.*$/, '').replace(/\/+$/, '');

  if (url.length > MAX_WEBAPP_URL_LENGTH || !WEBAPP_URL_PARTS.test(url)) {
    ui.alert('웹 앱 주소가 아닙니다. /exec 로 끝나는 주소를 [배포 관리] 에서 복사해 주세요.\n(/dev 로 끝나는 시험 주소는 유저가 쓸 수 없습니다.)');
    return null;
  }

  PropertiesService.getScriptProperties().setProperty('WEBAPP_URL', url);
  return url;
}

function menuResetAdminKey() {
  var ui = SpreadsheetApp.getUi();
  var answer = ui.alert(
    '관리자 키 새로 만들기',
    '지금까지 연결한 관리자 기기와 찜콩에서 초대한 관리자는 모두 관리자 기능을 잃습니다(유저 연결은 그대로).\n관리자 QR 을 잃어버렸거나 남에게 넘어갔을 때만 하세요. 계속할까요?',
    ui.ButtonSet.YES_NO);

  if (answer !== ui.Button.YES) {
    return;
  }

  PropertiesService.getScriptProperties().setProperty('ADMIN_KEY', newKey());
  PropertiesService.getScriptProperties().deleteProperty(ADMIN_TEAM_PROPERTY);
  forgetAdminKeyCache();
  forgetAdminTeamCache();
  ui.alert('새 관리자 키를 만들었습니다. [2. 연결 QR 보기] 에서 관리자 QR 을 다시 찍어 주세요. 초대한 관리자도 모두 빠졌으니 다시 초대해 주세요.');
}

var QR_DIALOG_HTML =
  '<!doctype html><html><head><meta charset="utf-8">' +
  '<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>' +
  '<style>body{font-family:sans-serif;margin:8px;color:#222}.row{display:flex;gap:24px}.box{flex:1}' +
  'h3{margin:4px 0 6px;font-size:15px}.qr{width:220px;height:220px;margin:6px 0}' +
  'textarea{width:100%;height:58px;font-size:11px}p{font-size:12px;color:#555;margin:4px 0}' +
  '.warn{color:#b00020}</style></head><body>' +
  '<p><b><?= roomName ?></b></p><div class="row">' +
  '<div class="box"><h3>유저용</h3><div id="m" class="qr"></div>' +
  '<p>휴대폰 카메라로 찍으면 찜콩이 열립니다. 인쇄하거나 단체방에 올리세요.</p>' +
  '<textarea readonly onclick="this.select()"><?= memberCode ?></textarea></div>' +
  '<div class="box"><h3>관리자용</h3><div id="a" class="qr"></div>' +
  '<p>찜콩을 열고 연결 칸에 아래 글을 붙여 넣으세요.</p>' +
  '<p class="warn">남에게 보여 주지 마세요. 이 글로 연결한 기기는 배치도 · 공개 · 강제 취소를 할 수 있습니다.</p>' +
  '<textarea readonly onclick="this.select()"><?= adminCode ?></textarea></div></div>' +
  '<script>new QRCode(document.getElementById("m"),{text:<?!= JSON.stringify(memberCode) ?>,width:220,height:220});' +
  'new QRCode(document.getElementById("a"),{text:<?!= JSON.stringify(adminCode) ?>,width:220,height:220});</script>' +
  '</body></html>';

var JJIMKONG_URL = 'https://antcraft159.github.io/Jjimkong/';

function jjimkongInvite(url) {
  var match = WEBAPP_URL_PARTS.exec(String(url || ''));
  return match ? JJIMKONG_URL + '#s=' + match[2] + (match[1] ? '&d=' + match[1] : '') : JJIMKONG_URL;
}

function doGet() {
  var link = jjimkongInvite(PropertiesService.getScriptProperties().getProperty('WEBAPP_URL'));
  return HtmlService.createHtmlOutput(
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<div style="font-family:sans-serif;padding:24px;line-height:1.6">' +
      '<h2>좌석 예약 <span lang="en" style="font-weight:normal;color:#555">· Seat reservation</span></h2>' +
      '<p>좌석 예약은 <b>찜콩</b>에서 해요.<br><span lang="en" style="color:#555">Seat reservation is done in <b>Jjimkong</b>.</span></p>' +
      '<p><a href="' + link + '" target="_top" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#16a34a;color:#fff;text-decoration:none;font-weight:bold">찜콩 열기 · Open Jjimkong</a></p></div>')
    .setTitle('좌석 예약 · Seat reservation');
}

function doPost(e) {
  var request;

  try {
    request = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (parseError) {
    return reply({ ok: false, error: 'bad-request', message: '요청을 읽지 못했습니다.' });
  }

  if (request === null || typeof request !== 'object') {
    return reply({ ok: false, error: 'bad-request', message: '요청을 읽지 못했습니다.' });
  }

  try {
    return reply(handle(request));
  } catch (error) {
    if (error && error.userFacing) {
      var failure = { ok: false, error: error.code, message: error.message };

      if (error.retryAfter > 0) {
        failure.retryAfter = error.retryAfter;
      }

      return reply(failure);
    }

    console.error(error);
    return reply({ ok: false, error: 'server', message: '서버에서 문제가 생겼습니다. 잠시 뒤 다시 해 주세요.' });
  }
}

function reply(body) {
  body.schema = SCHEMA_VERSION;
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

var ADMIN_ACTIONS = ['saveLayout', 'saveSettings', 'forceCancel', 'holdSeat', 'nextSession'];
var OWNER_ACTIONS = ['adminInvite', 'adminRemove', 'adminDropInvites'];

function handle(request) {
  var action = String(request.action || '');

  if (isTrashed()) {
    throw userError('trashed', '좌석 예약 시트가 지워졌습니다.');
  }

  var device = cleanDevice(request.device);
  var isOwner = checkAdmin(request.admin);
  var isAdmin = isOwner || !!findTeamMember(request.admin);

  if (isAdmin && action === 'state') {
    syncTimeZoneOnce(request.tz);
  }

  switch (action) {
    case 'state':
      return buildState(device, isAdmin, String(request.layoutKey || ''), isOwner);
    case 'adminJoin':
      return withLock(function () { return adminJoin(device, request.invite, request.name); });
    case 'reserve':
      return withLock(function () { return reserve(device, request.name, String(request.seat || ''), isAdmin); });
    case 'move':
      return withLock(function () { return move(device, request.name, String(request.from || ''), String(request.seat || ''), isAdmin); });
    case 'cancel':
      return withLock(function () { return cancel(device, String(request.seat || '')); });
    case 'rename':
      return withLock(function () { return rename(device, request.name); });
    case 'setPin':
      return withLock(function () { return setPin(device, request.name, request.pin); });
    case 'reclaim':
      return withLock(function () { return reclaim(request.name, request.pin); });
  }

  if (OWNER_ACTIONS.indexOf(action) >= 0) {
    if (!isOwner) {
      throw userError('not-owner', '관리자 초대 · 빼기는 시트 주인 관리자만 할 수 있어요.');
    }

    switch (action) {
      case 'adminInvite':
        return withLock(adminInvite);
      case 'adminRemove':
        return withLock(function () { return adminRemove(String(request.id || '')); });
      case 'adminDropInvites':
        return withLock(adminDropInvites);
    }
  }

  if (ADMIN_ACTIONS.indexOf(action) < 0) {
    throw userError('bad-action', '모르는 요청입니다. 앱을 최신 판으로 올려 주세요.');
  }

  if (!isAdmin) {
    throw userError('not-admin', '관리자만 할 수 있습니다. 관리자 QR 로 다시 연결해 주세요.');
  }

  switch (action) {
    case 'saveLayout':
      return withLock(function () { return saveLayout(request.seats, request.floors, request.items, request.walls, request.baseKey); });
    case 'saveSettings':
      return withLock(function () { return saveSettings(request.settings || {}); });
    case 'forceCancel':
      return withLock(function () { return forceCancel(String(request.seat || ''), request.name); });
    case 'holdSeat':
      return withLock(function () { return holdSeat(String(request.seat || ''), request.name); });
    case 'nextSession':
      return withLock(function () { return nextSession(request.expect); });
  }

  throw userError('bad-action', '모르는 요청입니다. 앱을 최신 판으로 올려 주세요.');
}

function buildState(device, isAdmin, knownLayoutKey, isOwner) {
  var settings = readSettings();
  var published = settings[KEY_PUBLISHED] === true;
  var result = {
    ok: true,
    admin: isAdmin,
    room: String(settings[KEY_ROOM] || ''),
    published: published,
    maxPerPerson: readMaxPerPerson(settings),
    canUnlimit: true,
    canAlign: true,
    canAisle: true,
    canBlocks: true,
    canRowH: true,
    canDesignated: true,
    canHold: true,
    canExt: true,
    showNames: settings[KEY_SHOW_NAMES] !== false,
    opensAt: formatTime(settings[KEY_OPENS_AT]),
    closesAt: formatTime(settings[KEY_CLOSES_AT]),
    isOpen: isWithinWindow(settings),
    session: toPositiveInt(settings[KEY_SESSION], 1),
    layoutVersion: toPositiveInt(settings[KEY_LAYOUT_VERSION], 0),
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

  if (isOwner) {
    result.team = teamSummary(readAdminTeam());
  }

  if (!published && !isAdmin) {
    return result;
  }

  var layout = readLayout(settings);
  result.layoutKey = layout.key;

  if (knownLayoutKey !== '' && knownLayoutKey === result.layoutKey) {
    result.layoutSame = true;
  } else {
    result.seats = layout.seats;
    result.floors = layout.floors;
    result.items = layout.items;
    result.walls = layout.walls;
  }

  result.taken = readReservations().map(function (reservation) {
    var mine = device !== '' && reservation.device === device;
    var item = { seat: reservation.seat, mine: mine };

    if (mine || isAdmin || result.showNames) {
      item.name = reservation.name;
    }

    if (isAdmin) {
      item.at = formatTime(reservation.at);
    }

    return item;
  });

  return result;
}

function readLayout(settings) {
  var seats = readSeats().map(function (seat) {
    var item = { id: seat.id, r: seat.row, c: seat.col, f: seat.floor, label: seat.label, blocked: seat.blocked, kind: seat.kind, bench: seat.bench };

    if (seat.designated) {
      item.ds = true;
    }

    return item;
  });
  var floors = readFloors(settings);
  var items = readItems(settings, floors);
  var walls = readWalls(settings, floors);

  return {
    seats: seats,
    floors: floors,
    items: items,
    walls: walls,
    key: layoutKey(toPositiveInt(settings[KEY_LAYOUT_VERSION], 0), seats, floors, items, walls)
  };
}

function layoutKey(version, seats, floors, items, walls) {
  var extra = (items && items.length > 0) || (walls && walls.length > 0);
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.MD5,
    JSON.stringify(extra ? [seats, floors, items, walls] : [seats, floors]),
    Utilities.Charset.UTF_8);
  return version + '.' + Utilities.base64EncodeWebSafe(digest).substring(0, 16);
}

function reserve(device, rawName, seatId, isAdmin) {
  requireDevice(device);
  var settings = readSettings();

  requireOpen(settings, isAdmin);

  var seat = findSeat(seatId);
  var reservations = readReservations();
  var name = uniqueName(device, cleanName(rawName), reservations);
  var existing = findReservation(reservations, seatId);

  if (existing) {
    if (existing.device === device) {
      return { ok: true, seat: seat.id, name: name };
    }

    throw userError('taken', '그 사이 다른 분이 먼저 잡았어요. 다른 자리를 골라 주세요.');
  }

  requireSeatAllowed(seat, isAdmin);

  var mineCount = reservations.filter(function (r) { return r.device === device; }).length;
  var max = readMaxPerPerson(settings);

  if (max > 0 && mineCount >= max) {
    throw userError('limit', max === 1
      ? '이미 자리를 잡으셨어요. 자리를 바꾸려면 내 자리를 먼저 누르세요.'
      : '한 사람이 ' + max + '자리까지 잡을 수 있어요.');
  }

  sheet(TAB_RESERVATIONS).appendRow([seat.id, device, safeCell(name), new Date()]);
  log('예약', seat.id, name, device);

  return { ok: true, seat: seat.id, name: name };
}

function move(device, rawName, fromSeatId, toSeatId, isAdmin) {
  requireDevice(device);
  var settings = readSettings();

  requireOpen(settings, isAdmin);

  var seat = findSeat(toSeatId);
  var reservations = readReservations();
  var name = uniqueName(device, cleanName(rawName), reservations);
  var mine = findReservation(reservations, fromSeatId);

  if (!mine || mine.device !== device) {
    throw userError('not-mine', '내 자리만 바꿀 수 있어요. 좌석표를 새로 불러올게요.');
  }

  if (fromSeatId === toSeatId) {
    return { ok: true, seat: seat.id, name: name };
  }

  requireSeatAllowed(seat, isAdmin);

  var target = findReservation(reservations, toSeatId);

  if (target) {
    throw target.device === device
      ? userError('already-mine', '이미 잡으신 자리예요. 좌석표를 새로 불러올게요.')
      : userError('taken', '그 사이 다른 분이 먼저 잡았어요. 다른 자리를 골라 주세요.');
  }

  var tab = sheet(TAB_RESERVATIONS);
  tab.getRange(mine.rowNumber, 1, 1, 4).setValues([[seat.id, device, safeCell(name), new Date()]]);
  log('바꿈 ' + fromSeatId + '→', seat.id, name, device);

  return { ok: true, seat: seat.id, name: name };
}

function cancel(device, seatId) {
  requireDevice(device);

  var reservation = findReservation(readReservations(), seatId);

  if (!reservation) {
    return { ok: true };
  }

  if (reservation.device !== device) {
    throw userError('not-mine', '내 자리만 취소할 수 있어요.');
  }

  removeRow(sheet(TAB_RESERVATIONS), reservation.rowNumber);
  log('취소', seatId, reservation.name, device);

  return { ok: true };
}

function rename(device, rawName) {
  requireDevice(device);
  var reservations = readReservations();
  var cleaned = cleanName(rawName);
  var mine = reservations.filter(function (reservation) { return reservation.device === device; });
  var name;

  if (mine.length === 0 && readSettings()[KEY_SHOW_NAMES] === false) {
    // 이름을 숨기는 방에서 예약 없는 기기에게 "그 이름은 이미 있다"를 알려 주지 않는다. 실제 예약 때 reserve 가 다시 겹침을 본다.
    name = cleaned;
  } else {
    name = uniqueName(device, cleaned, reservations);
  }

  if (mine.length === 1) {
    sheet(TAB_RESERVATIONS).getRange(mine[0].rowNumber, 3).setValue(safeCell(name));
  } else if (mine.length > 1) {
    sheet(TAB_RESERVATIONS)
      .getRangeList(mine.map(function (reservation) { return 'C' + reservation.rowNumber; }))
      .setValue(safeCell(name));
  }

  var properties = PropertiesService.getScriptProperties();
  var oldNameKey = properties.getProperty('PINDEVNAME_' + device);

  var legacy = legacyPinName(rawName);
  var sameLegacyName = legacy !== pinName(cleaned) && oldNameKey === 'PINNAME_' + hashText(legacy);

  if (oldNameKey && oldNameKey !== pinNameKey(name) && !sameLegacyName) {
    clearDevicePin(properties, device, null);
    return { ok: true, name: name, pinCleared: true };
  }

  return { ok: true, name: name };
}

var PIN_PATTERN = /^\d{4}$/;
var PIN_FAIL_PER_NAME = 5;
var PIN_FAIL_SECONDS = 600;
var PIN_LOCK_STEPS = [600, 1800, 3600, 18000];
var PIN_LEVEL_SECONDS = 21600;
var PIN_DEVICE_LIMIT = 1000;
var PIN_PRUNE_EXTRA = 100;

function setPin(device, rawName, pin) {
  requireDevice(device);
  var reservations = readReservations();
  var name = uniqueName(device, cleanName(rawName), reservations);
  requirePin(pin);

  var seated = reservations.some(function (reservation) { return reservation.device === device; });
  var guard = seated ? null : pinGuard(name);
  var properties = PropertiesService.getScriptProperties();
  var key = pinKey(name, pin, true);
  var owner = properties.getProperty(key);

  if (owner && owner !== device) {
    if (guard) { guard.fail(); }
    throw userError('pin-used', '같은 이름에 같은 비밀번호를 쓰는 분이 있어요. 다른 번호를 골라 주세요.');
  }

  var previous = String(properties.getProperty('PINDEV_' + device) || '').split('|')[0];

  if (previous && previous !== key) {
    properties.deleteProperty(previous);
  }

  var nameKey = pinNameKey(name);
  var previousName = properties.getProperty('PINDEVNAME_' + device);

  if (previousName && previousName !== nameKey && properties.getProperty(previousName) === device) {
    properties.deleteProperty(previousName);
  }

  var values = {};
  values[key] = device;
  values['PINDEV_' + device] = key + '|' + Date.now();
  values[nameKey] = device;
  values['PINDEVNAME_' + device] = nameKey;
  properties.setProperties(values);
  prunePins(properties);
  log('비밀번호', '', name, device);

  return { ok: true, name: name };
}

function reclaim(rawName, pin) {
  var name = cleanName(rawName);
  requirePin(pin);

  var guard = pinGuard(name);
  var properties = PropertiesService.getScriptProperties();
  var key = pinKey(name, pin, false);
  var device = key ? properties.getProperty(key) : null;

  if (!device && key) {
    var legacy = legacyPinName(rawName);

    if (legacy !== pinName(name)) {
      device = properties.getProperty(pinKeyFor(properties.getProperty('PIN_SALT'), legacy, pin));
    }
  }

  if (!device) {
    guard.fail();
    throw userError('pin-wrong', '이름이나 비밀번호가 맞지 않아요. 비밀번호를 정할 때 쓴 이름 그대로 적어 주세요.');
  }

  guard.clear();
  log('되찾기', '', name, device);

  return { ok: true, device: device };
}

function pinGuard(name) {
  var cache = CacheService.getScriptCache();
  var tag = hashText(pinName(name));
  var failTag = 'PINFAIL_' + tag;
  var lockTag = 'PINLOCK_' + tag;
  var levelTag = 'PINLEVEL_' + tag;
  var found = cache.getAll([failTag, lockTag, levelTag]) || {};
  var now = Date.now();
  var lockedUntil = toInt(found[lockTag], 0);

  if (lockedUntil > now) {
    throw pinLocked(Math.ceil((lockedUntil - now) / 1000));
  }

  var fails = toInt(found[failTag], 0);
  var level = Math.max(toInt(found[levelTag], 0), 0);

  return {
    fail: function () {
      if (fails + 1 < PIN_FAIL_PER_NAME) {
        cache.put(failTag, String(fails + 1), PIN_FAIL_SECONDS);
        return;
      }

      var seconds = PIN_LOCK_STEPS[Math.min(level, PIN_LOCK_STEPS.length - 1)];
      cache.put(lockTag, String(Date.now() + seconds * 1000), seconds);
      cache.put(levelTag, String(level + 1), PIN_LEVEL_SECONDS);
      cache.remove(failTag);
    },
    clear: function () {
      cache.removeAll([failTag, levelTag]);
    }
  };
}

function pinLocked(retryAfter) {
  var error = userError('pin-locked', '틀린 횟수가 많아요. 10분 뒤에 다시 해 주세요.');
  error.retryAfter = retryAfter;
  return error;
}

function clearDevicePin(properties, device, all) {
  var get = function (key) { return all ? all[key] : properties.getProperty(key); };
  var pinKeyValue = String(get('PINDEV_' + device) || '').split('|')[0];
  var nameKey = get('PINDEVNAME_' + device);

  if (pinKeyValue && get(pinKeyValue) === device) {
    properties.deleteProperty(pinKeyValue);
  }

  if (nameKey && get(nameKey) === device) {
    properties.deleteProperty(nameKey);
  }

  properties.deleteProperty('PINDEV_' + device);
  properties.deleteProperty('PINDEVNAME_' + device);
}

function prunePins(properties) {
  var all = properties.getProperties();
  var devices = Object.keys(all)
    .filter(function (key) { return key.indexOf('PINDEV_') === 0; })
    .map(function (key) { return { device: key.slice(7), time: toInt(String(all[key]).split('|')[1], 0) }; });

  if (devices.length <= PIN_DEVICE_LIMIT) {
    return;
  }

  devices
    .sort(function (a, b) { return a.time - b.time; })
    .slice(0, devices.length - PIN_DEVICE_LIMIT + PIN_PRUNE_EXTRA)
    .forEach(function (entry) { clearDevicePin(properties, entry.device, all); });
}

function requirePin(pin) {
  if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) {
    throw userError('bad-pin', '비밀번호는 숫자 4자리로 적어 주세요.');
  }
}

var NAME_LETTERS = 'BCDEFGHIJKLMNOPQRSTUVWXYZ';

function uniqueName(device, name, reservations) {
  var taken = {};

  (reservations || readReservations()).forEach(function (reservation) {
    if (reservation.device !== device) {
      taken[pinName(reservation.name)] = true;
    }
  });

  var properties = PropertiesService.getScriptProperties();
  var used = function (candidate) {
    if (taken[pinName(candidate)]) return true;
    var owner = properties.getProperty(pinNameKey(candidate));
    return !!owner && owner !== device;
  };

  if (!used(name)) {
    return name;
  }

  for (var i = 0; i < NAME_LETTERS.length; i++) {
    var candidate = sliceChars(name, MAX_NAME_LENGTH - 1).trim() + NAME_LETTERS.charAt(i);

    if (!used(candidate)) {
      return candidate;
    }
  }

  throw userError('name-full', '같은 이름이 너무 많아요. 이름을 조금 다르게 적어 주세요.');
}

function pinNameKey(name) {
  return 'PINNAME_' + hashText(pinName(name));
}

function pinName(name) {
  return tidyText(plainName(name)).replace(/[\s\u200C\u200D]+/g, '').toLowerCase(); // 폭 없는 이음 문자는 이름엔 남기고(네팔어 등) 견줄 때만 뺀다
}

function legacyPinName(rawName) {
  var text = sliceChars(String(rawName || '').replace(/[\r\n\t]/g, ' ').trim(), MAX_NAME_LENGTH).trim();
  return plainName(text).replace(/\s+/g, '').toLowerCase();
}

function pinKey(name, pin, create) {
  var properties = PropertiesService.getScriptProperties();
  var salt = properties.getProperty('PIN_SALT');

  if (!salt) {
    if (!create) { return null; }
    salt = newKey();
    properties.setProperty('PIN_SALT', salt);
  }

  return pinKeyFor(salt, pinName(name), pin);
}

function pinKeyFor(salt, plain, pin) {
  return 'PIN_' + hashText(salt + '|' + plain + '|' + pin);
}

function hashText(text) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/, '');
}

function saveLayout(rawSeats, rawFloors, rawItems, rawWalls, baseKey) {
  ensureTabs();

  if (!Array.isArray(rawSeats)) {
    throw userError('bad-request', '배치도를 읽지 못했습니다.');
  }

  var settings = readSettings();

  if (baseKey !== undefined && baseKey !== null && String(baseKey) !== '' && String(baseKey) !== readLayout(settings).key) {
    throw userError('stale', '그 사이 다른 관리자가 배치도를 고쳤습니다. 새로 불러온 뒤 다시 고쳐 주세요.');
  }

  if (rawSeats.length > MAX_SEATS) {
    throw userError('too-many', '좌석은 ' + MAX_SEATS + '개까지 만들 수 있습니다.');
  }

  var floors = cleanFloors(rawFloors);
  var floorIds = {};
  floors.forEach(function (floor) { floorIds[floor.f] = true; });

  var seen = {};
  var rows = [];

  rawSeats.forEach(function (raw) {
    if (raw === null || typeof raw !== 'object') {
      raw = {};
    }

    var id = String(raw.id || '').trim();
    var row = toInt(raw.r, -1);
    var col = toInt(raw.c, -1);
    var floor = toInt(raw.f, 0);

    if (!/^[A-Za-z0-9_-]{1,16}$/.test(id) || row < 0 || col < 0 || row > 99 || col > 99 || floor < 0 || floor > 99) {
      throw userError('bad-request', '배치도에 잘못된 자리가 있습니다: ' + id);
    }

    if (seen[id]) {
      throw userError('bad-request', '같은 좌석ID 가 두 번 있습니다: ' + id);
    }

    seen[id] = true;
    var kind = SEAT_KINDS.indexOf(String(raw.kind || '')) >= 0 ? String(raw.kind) : 'chair';
    var bench = kind === 'pew' && /^[A-Za-z0-9_-]{1,16}$/.test(String(raw.bench || '')) ? String(raw.bench) : '';

    if (floors.length > 0 && !floorIds[floor]) {
      throw userError('bad-request', '없는 층의 자리가 있습니다: ' + id);
    }

    var isBlocked = raw.blocked === true;
    rows.push([id, row, col, safeCell(sliceChars(String(raw.label || id), 12)), isBlocked, kind, bench, floor, !isBlocked && (raw.ds === true || raw.ds === 1)]);
  });

  var items = Array.isArray(rawItems) ? cleanItems(rawItems, floors, true) : null;
  var walls = Array.isArray(rawWalls) ? cleanWalls(rawWalls, floors, true) : null;

  var seatTab = sheet(TAB_SEATS);
  var seatExtras = rows.length > 0 ? readExtras(seatTab, HEADERS[TAB_SEATS].length) : null;

  if (seatExtras) {
    // 머리글 오른쪽에 관리자가 따로 적어 둔 칸은 줄 번호가 아니라 좌석ID 를 따라가게 한다(안 그러면 엉뚱한 자리 옆에 남는다).
    var extrasById = {};
    var noExtras = seatExtras[0].map(function () { return ''; });

    bodyValues(seatTab, 1).forEach(function (old, index) {
      var oldId = String(old[0] || '').trim();

      if (oldId !== '' && !Object.prototype.hasOwnProperty.call(extrasById, oldId)) {
        extrasById[oldId] = seatExtras[index];
      }
    });

    rows = rows.map(function (row) {
      var extras = Object.prototype.hasOwnProperty.call(extrasById, row[0]) ? extrasById[row[0]] : noExtras;
      return row.concat(extras.map(keepCell));
    });
  }

  if (rows.length > 0) {
    ensureRows(seatTab, rows.length + 1);
    seatTab.getRange(2, 1, rows.length, 1).setNumberFormat('@');
    seatTab.getRange(2, 4, rows.length, 1).setNumberFormat('@');
  }

  replaceBody(seatTab, rows);

  var blocked = {};
  rows.forEach(function (row) { if (row[4]) { blocked[row[0]] = true; } });

  var reservations = readReservations();
  var dropped = reservations.filter(function (r) { return !seen[r.seat] || blocked[r.seat]; });

  if (dropped.length > 0) {
    var reservationTab = sheet(TAB_RESERVATIONS);
    var reservationExtras = readExtras(reservationTab, HEADERS[TAB_RESERVATIONS].length);
    var kept = reservations
      .filter(function (r) { return seen[r.seat] && !blocked[r.seat]; })
      .map(function (r) {
        var row = [r.seat, r.device, safeCell(r.name), r.at];
        return reservationExtras ? row.concat(reservationExtras[r.rowNumber - 2].map(keepCell)) : row;
      });
    replaceBody(reservationTab, kept);
    logMany(dropped.map(function (r) { return ['배치 변경으로 취소', r.seat, r.name, r.device]; }));
  }

  var changes = {};
  changes[KEY_FLOORS] = floors.length > 0 ? JSON.stringify(floors) : '';

  if (items) {
    changes[KEY_ITEMS] = items.length > 0
      ? JSON.stringify(items.map(function (item) { return [item.f, item.kind, item.x, item.y, item.a]; }))
      : '';
  }

  if (walls) {
    changes[KEY_WALLS] = walls.length > 0
      ? JSON.stringify(walls.map(function (wall) { return [wall.f, wall.points]; }))
      : '';
  }

  changes[KEY_LAYOUT_VERSION] = toPositiveInt(settings[KEY_LAYOUT_VERSION], 0) + 1;
  writeSettings(changes);

  return { ok: true, count: rows.length, cancelled: dropped.length };
}

function saveSettings(settings) {
  var changes = {};

  if (settings.published !== undefined) {
    changes[KEY_PUBLISHED] = settings.published === true;
  }

  if (settings.maxPerPerson !== undefined) {
    changes[KEY_MAX_PER_PERSON] = clampMaxPerPerson(settings.maxPerPerson);
  }

  if (settings.showNames !== undefined) {
    changes[KEY_SHOW_NAMES] = settings.showNames === true;
  }

  if (settings.room !== undefined) {
    changes[KEY_ROOM] = safeCell(String(settings.room).trim().slice(0, 40));
  }

  writeSettings(changes);

  return { ok: true };
}

function forceCancel(seatId, expectedName) {
  var reservation = findReservation(readReservations(), seatId);

  if (reservation && expectedName !== undefined && expectedName !== null
      && plainName(reservation.name) !== plainName(expectedName)) {
    throw userError('changed', '그 사이 예약한 분이 바뀌었어요. 좌석표를 새로 불러올게요.');
  }

  if (reservation) {
    removeRow(sheet(TAB_RESERVATIONS), reservation.rowNumber);
    log('관리자 취소', seatId, reservation.name, reservation.device);
  }

  return { ok: true };
}

function holdSeat(seatId, rawName) {
  var seat = findSeat(seatId);

  if (!seat.designated) {
    throw userError('not-designated', '지정석만 이름으로 예약할 수 있어요.');
  }

  var name = cleanName(rawName);
  var reservations = readReservations();

  if (findReservation(reservations, seatId)) {
    throw userError('taken', '그 사이 다른 분이 먼저 잡았어요. 다른 자리를 골라 주세요.');
  }

  var device = 'held-' + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  sheet(TAB_RESERVATIONS).appendRow([seat.id, device, safeCell(name), new Date()]);
  log('관리자 지정석 예약', seat.id, name, device);

  return { ok: true, seat: seat.id, name: name };
}

function nextSession(expect) {
  var settings = readSettings();
  var session = toPositiveInt(settings[KEY_SESSION], 1);

  if (expect !== undefined && expect !== null && Number(expect) !== session) {
    return { ok: true, skipped: true, session: session, moved: 0 };
  }

  var reservations = readReservations();
  var now = new Date();

  if (reservations.length > 0) {
    var pastRows = reservations.map(function (r) { return [session, r.seat, safeCell(r.name), r.at, now]; });
    var pastTab = sheet(TAB_PAST);
    var start = pastTab.getLastRow() + 1;
    ensureRows(pastTab, start + pastRows.length - 1);
    pastTab.getRange(start, 1, pastRows.length, pastRows[0].length).setValues(pastRows);
  }

  clearBody(sheet(TAB_RESERVATIONS));
  writeSetting(KEY_SESSION, session + 1);
  log('다음 회차로 (' + reservations.length + '자리)', '', '', '');

  return { ok: true, session: session + 1, moved: reservations.length };
}

function ensureTabs() {
  var book = SpreadsheetApp.getActiveSpreadsheet();

  [TAB_SETTINGS, TAB_SEATS, TAB_RESERVATIONS, TAB_PAST, TAB_LOG].forEach(function (name) {
    var tab = book.getSheetByName(name);

    if (!tab) {
      tab = book.insertSheet(name);
    }

    if (tab.getLastRow() === 0) {
      tab.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold');
      tab.setFrozenRows(1);

      if (name === TAB_SETTINGS) {
        tab.getRange(2, 1, DEFAULT_SETTINGS.length, 3).setValues(DEFAULT_SETTINGS);
      }

      var textColumns = {};
      textColumns[TAB_SEATS] = ['A:A', 'D:D'];
      textColumns[TAB_RESERVATIONS] = ['A:C'];
      textColumns[TAB_PAST] = ['B:C'];
      textColumns[TAB_LOG] = ['C:E'];

      (textColumns[name] || []).forEach(function (columns) {
        tab.getRange(columns).setNumberFormat('@');
      });
    } else if (tab.getLastColumn() < HEADERS[name].length) {
      tab.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold');
    } else if (name === TAB_SEATS && !seatsHaveDesignated(tab)) {
      tab.insertColumnBefore(SEAT_DESIGNATED_COLUMN);
      tab.getRange(1, SEAT_DESIGNATED_COLUMN).setValue(HEADERS[TAB_SEATS][SEAT_DESIGNATED_COLUMN - 1]).setFontWeight('bold');
    }
  });
}

function sheet(name) {
  var tab = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);

  if (!tab) {
    ensureTabs();
    tab = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  }

  return tab;
}

function bodyValues(tab, width) {
  var last = tab.getLastRow();
  return last < 2 ? [] : tab.getRange(2, 1, last - 1, width).getValues();
}

function clearBody(tab) {
  var last = tab.getLastRow();

  if (last >= 2) {
    tab.getRange(2, 1, last - 1, tab.getMaxColumns()).clearContent();
  }
}

function ensureRows(tab, lastRow) {
  var max = tab.getMaxRows();

  if (max < lastRow) {
    tab.insertRowsAfter(max, lastRow - max);
  }
}

function writeBody(tab, rows) {
  if (rows.length === 0) {
    return;
  }

  ensureRows(tab, rows.length + 1);
  tab.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
}

function replaceBody(tab, rows) {
  var last = tab.getLastRow();

  writeBody(tab, rows);

  if (last > rows.length + 1) {
    tab.getRange(rows.length + 2, 1, last - rows.length - 1, tab.getMaxColumns()).clearContent();
  }
}

// 머리글보다 오른쪽 칸(관리자가 따로 적어 둔 메모 등)의 값. 없으면 null.
function readExtras(tab, width) {
  var last = tab.getLastRow();
  var columns = tab.getLastColumn() - width;
  return last >= 2 && columns > 0 ? tab.getRange(2, width + 1, last - 1, columns).getValues() : null;
}

// 읽은 값을 그대로 다시 적는다. 글자는 ' 를 붙여, 시트가 숫자 · 날짜 · 수식으로 바꿔 읽지 않게 한다.
function keepCell(value) {
  return typeof value === 'string' && value !== '' ? "'" + value : value;
}

function removeRow(tab, rowNumber) {
  if (tab.getMaxRows() - tab.getFrozenRows() <= 1) {
    tab.getRange(rowNumber, 1, 1, tab.getMaxColumns()).clearContent();
    return;
  }

  tab.deleteRow(rowNumber);
}

function readSettings() {
  var result = {};

  bodyValues(sheet(TAB_SETTINGS), 2).forEach(function (row) {
    var key = String(row[0] || '').trim();
    var value = row[1];

    if (value === 'TRUE' || value === 'true') { value = true; }
    if (value === 'FALSE' || value === 'false') { value = false; }

    if (key) { result[key] = value; }
  });

  return result;
}

function writeSetting(key, value) {
  var changes = {};
  changes[key] = value;
  writeSettings(changes);
}

// 여러 항목을 적을 때 항목 열(A)은 한 번만 읽는다.
function writeSettings(changes) {
  var keys = Object.keys(changes);

  if (keys.length === 0) {
    return;
  }

  var tab = sheet(TAB_SETTINGS);
  var rows = bodyValues(tab, 1);
  var nextRow = tab.getLastRow() + 1;

  keys.forEach(function (key) {
    var value = changes[key];
    var rowNumber = 0;

    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0]).trim() === key) {
        rowNumber = i + 2;
        break;
      }
    }

    if (!rowNumber) {
      rowNumber = nextRow++;
      ensureRows(tab, rowNumber);
      tab.getRange(rowNumber, 1).setValue(key);
    }

    var cell = tab.getRange(rowNumber, 2);

    if (typeof value === 'string') {
      cell.setNumberFormat('@');
    }

    cell.setValue(value);
  });
}

function cleanAisles(rawAisles, angle) {
  if (!Array.isArray(rawAisles)) {
    return [];
  }

  var result = [];

  for (var i = 0; i < rawAisles.length && result.length < 12; i++) {
    var value = Number(rawAisles[i]);

    if (!isFinite(value)) {
      continue;
    }

    value = Math.round(value * 2) / 2;

    if (angle >= 360) {
      value = ((value + 180) % 360 + 360) % 360 - 180;
    } else if (value <= -angle / 2 || value >= angle / 2) {
      continue;
    }

    var near = result.some(function (other) {
      return Math.abs(other - value) < 1;
    });

    if (!near) {
      result.push(value);
    }
  }

  return result.sort(function (a, b) {
    return a - b;
  });
}

// 글자 · 숫자와 그에 붙는 부호(태국어 · 힌디어 모음 부호 등)만 남기고 3글자로 자른다.
// 찜콩 js/geometry.js 의 cleanBlockName 과 똑같아야 한다.
function cleanBlockName(raw) {
  var strip = function (text) {
    return text.replace(/[^\p{L}\p{N}\p{M}]/gu, '');
  };
  var text = strip(strip(String(raw || '').normalize('NFC')).toUpperCase().normalize('NFC'));
  var out = '';
  var letters = 0;
  var marks = 0;
  Array.from(text).some(function (ch) {
    if (/\p{M}/u.test(ch)) {
      if (letters === 0 || marks >= 3) return false;
      marks++;
    } else {
      if (letters >= 3) return true;
      letters++;
      marks = 0;
    }
    out += ch;
    return false;
  });
  return out;
}

function cleanExt(raw) {
  if (!Array.isArray(raw)) {
    return [];
  }

  var seen = {};
  var out = [];

  for (var i = 0; i < raw.length && out.length < 600; i++) {
    var item = raw[i];

    if (!Array.isArray(item)) {
      continue;
    }

    var row = Math.round(Number(item[0]));
    var sec = Math.round(Number(item[1]));
    var left = Math.min(Math.max(Math.round(Number(item[2])) || 0, 0), 99);
    var right = Math.min(Math.max(Math.round(Number(item[3])) || 0, 0), 99);

    if (!isFinite(row) || !isFinite(sec) || row < 0 || row >= 99 || sec < 0 || sec > 12 || (left === 0 && right === 0) || seen[row + ',' + sec]) {
      continue;
    }

    seen[row + ',' + sec] = true;
    out.push([row, sec, left, right]);
  }

  return out.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
}

function cleanRowH(raw) {
  var rh = toInt(raw, 50);
  return rh > 0 ? Math.min(Math.max(rh, 40), 300) : 50;
}

function cleanBlocks(rawBlocks) {
  if (!Array.isArray(rawBlocks)) {
    return [];
  }

  if (rawBlocks.length > MAX_BLOCKS) {
    throw userError('too-many', '구역은 한 층에 ' + (MAX_BLOCKS + 1) + '개까지 만들 수 있습니다.');
  }

  var seen = {};

  return rawBlocks.map(function (raw) {
    var b = toInt(raw && raw.b, -1);

    if (b < 1 || b > 99 || seen[b]) {
      throw userError('bad-request', '구역을 읽지 못했습니다.');
    }

    seen[b] = true;
    var shape = SEAT_SHAPES.indexOf(String(raw.shape || '')) >= 0 ? String(raw.shape) : 'grid';
    var turn = Number(raw.rot);
    var rot = isFinite(turn) ? Math.round(turn) % 360 : 0;

    if (rot > 180) { rot -= 360; }
    if (rot <= -180) { rot += 360; }

    var block = {
      b: b,
      n: cleanBlockName(raw.n),
      shape: shape,
      angle: shape === 'arc' ? Math.min(Math.max(toInt(raw.angle, 120), 30), 360) : 0,
      rows: Math.min(Math.max(toInt(raw.rows, 4), 1), 99),
      cols: Math.min(Math.max(toInt(raw.cols, 8), 1), 99),
      x: Math.min(Math.max(toInt(raw.x, 0), -20000), 20000),
      y: Math.min(Math.max(toInt(raw.y, 0), -20000), 20000),
      rot: rot
    };

    if (raw.flip === true) {
      block.flip = true;
    }

    var rh = cleanRowH(raw.rh);

    if (shape === 'grid' && rh !== 50) {
      block.rh = rh;
    }

    if (shape === 'arc' && raw.align === 'line') {
      block.align = 'line';
    }

    if (shape === 'arc') {
      var aisles = cleanAisles(raw.aisles, block.angle);

      if (aisles.length > 0) {
        block.aisles = aisles;
      }

      var blockExt = cleanExt(raw.ext);

      if (blockExt.length > 0) {
        block.ext = blockExt;
      }
    }

    return block;
  });
}

function cleanFloors(rawFloors) {
  if (!Array.isArray(rawFloors)) {
    return [];
  }

  if (rawFloors.length > MAX_FLOORS) {
    throw userError('too-many', '층은 ' + MAX_FLOORS + '개까지 만들 수 있습니다.');
  }

  var seen = {};

  return rawFloors.map(function (raw) {
    var id = toInt(raw && raw.f, -1);

    if (id < 0 || id > 99 || seen[id]) {
      throw userError('bad-request', '층 모양을 읽지 못했습니다.');
    }

    seen[id] = true;
    var shape = SEAT_SHAPES.indexOf(String(raw.shape || '')) >= 0 ? String(raw.shape) : 'grid';

    var floor = {
      f: id,
      shape: shape,
      angle: shape === 'arc' ? Math.min(Math.max(toInt(raw.angle, 120), 30), 360) : 0,
      rows: Math.min(Math.max(toInt(raw.rows, 12), 1), 99),
      cols: Math.min(Math.max(toInt(raw.cols, 16), 1), 99)
    };

    if (shape === 'arc' && raw.align === 'line') {
      floor.align = 'line';
    }

    if (shape === 'arc') {
      var aisles = cleanAisles(raw.aisles, floor.angle);

      if (aisles.length > 0) {
        floor.aisles = aisles;
      }

      var floorExt = cleanExt(raw.ext);

      if (floorExt.length > 0) {
        floor.ext = floorExt;
      }
    }

    if (shape === 'grid' && (raw.stage === 'rows' || raw.stage === 'none')) {
      floor.stage = raw.stage;
    }

    var rowH = cleanRowH(raw.rh);

    if (shape === 'grid' && rowH !== 50) {
      floor.rh = rowH;
    }

    var bn = cleanBlockName(raw.bn);

    if (bn !== '') {
      floor.bn = bn;
    }

    var blocks = cleanBlocks(raw.blocks);

    if (blocks.length > 0) {
      floor.blocks = blocks;
    }

    if (shape === 'grid' && raw.stage === 'custom') {
      var sl = Math.min(Math.max(toInt(raw.sl, 0), -20000), 20000);
      var sr = Math.min(Math.max(toInt(raw.sr, 0), -20000), 20000);

      if (sr - sl >= 20) {
        floor.stage = 'custom';
        floor.sl = sl;
        floor.sr = sr;

        if (raw.sy !== undefined && raw.sh !== undefined) {
          floor.sy = Math.min(Math.max(toInt(raw.sy, -10), -20000), 20000);
          floor.sh = Math.min(Math.max(toInt(raw.sh, 28), 10), 2000);
        }
      }
    }

    return floor;
  });
}

function cleanItems(rawItems, floors, strict) {
  if (!Array.isArray(rawItems)) {
    return [];
  }

  if (rawItems.length > MAX_ITEMS) {
    throw userError('too-many', '물건은 ' + MAX_ITEMS + '개까지 그릴 수 있습니다.');
  }

  var floorIds = {};
  floors.forEach(function (floor) { floorIds[floor.f] = true; });
  var items = [];

  rawItems.forEach(function (raw) {
    var item = Array.isArray(raw)
      ? { f: toInt(raw[0], -1), kind: String(raw[1] || ''), x: Number(raw[2]), y: Number(raw[3]), a: Number(raw[4] || 0) }
      : { f: toInt(raw && raw.f, -1), kind: String((raw && raw.kind) || ''), x: Number(raw && raw.x), y: Number(raw && raw.y), a: Number((raw && raw.a) || 0) };
    var bad = item.f < 0 || item.f > 99 || ITEM_KINDS.indexOf(item.kind) < 0 || (floors.length > 0 && !floorIds[item.f]) ||
      !isFinite(item.x) || !isFinite(item.y) || !isFinite(item.a) || Math.abs(item.x) > 20000 || Math.abs(item.y) > 20000;

    if (bad) {
      if (strict) { throw userError('bad-request', '배치도의 물건을 읽지 못했습니다.'); }
      return;
    }

    items.push({ f: item.f, kind: item.kind, x: Math.round(item.x), y: Math.round(item.y), a: Math.round(item.a) % 360 });
  });

  return items;
}

function cleanWalls(rawWalls, floors, strict) {
  if (!Array.isArray(rawWalls)) {
    return [];
  }

  var floorIds = {};
  floors.forEach(function (floor) { floorIds[floor.f] = true; });
  var seen = {};
  var walls = [];

  rawWalls.forEach(function (raw) {
    var f = toInt(Array.isArray(raw) ? raw[0] : raw && raw.f, -1);
    var rawPoints = Array.isArray(raw) ? raw[1] : raw && raw.points;
    var points = Array.isArray(rawPoints) ? rawPoints.map(function (point) {
      var x = Number(Array.isArray(point) ? point[0] : NaN);
      var y = Number(Array.isArray(point) ? point[1] : NaN);
      return isFinite(x) && isFinite(y) && Math.abs(x) <= 20000 && Math.abs(y) <= 20000 ? [Math.round(x), Math.round(y)] : null;
    }) : [];
    var bad = f < 0 || f > 99 || seen[f] || (floors.length > 0 && !floorIds[f]) ||
      points.length < 3 || points.length > MAX_WALL_POINTS || points.some(function (point) { return point === null; });

    if (bad) {
      if (strict) { throw userError('bad-request', '외벽을 읽지 못했습니다.'); }
      return;
    }

    seen[f] = true;
    walls.push({ f: f, points: points });
  });

  return walls;
}

function readWalls(settings, floors) {
  var text = String(settings[KEY_WALLS] || '').trim();

  if (text === '') {
    return [];
  }

  try {
    return cleanWalls(JSON.parse(text), floors || readFloors(settings), false);
  } catch (error) {
    return [];
  }
}

function readItems(settings, floors) {
  var text = String(settings[KEY_ITEMS] || '').trim();

  if (text === '') {
    return [];
  }

  try {
    return cleanItems(JSON.parse(text), floors || readFloors(settings), false);
  } catch (error) {
    return [];
  }
}

function readFloors(settings) {
  var text = String(settings[KEY_FLOORS] || '').trim();

  if (text === '') {
    return [];
  }

  try {
    return cleanFloors(JSON.parse(text));
  } catch (error) {
    return [];
  }
}

function seatsHaveDesignated(tab) {
  return tab.getLastColumn() >= SEAT_DESIGNATED_COLUMN &&
    String(tab.getRange(1, SEAT_DESIGNATED_COLUMN).getValue()).trim() === HEADERS[TAB_SEATS][SEAT_DESIGNATED_COLUMN - 1];
}

function readSeats() {
  var tab = sheet(TAB_SEATS);
  var last = tab.getLastRow();
  var width = Math.min(Math.max(tab.getLastColumn(), 7), SEAT_DESIGNATED_COLUMN);
  var values = last < 2 ? [] : tab.getRange(1, 1, last, width).getValues();
  var hasDesignated = width >= SEAT_DESIGNATED_COLUMN && values.length > 0 && String(values[0][SEAT_DESIGNATED_COLUMN - 1]).trim() === HEADERS[TAB_SEATS][SEAT_DESIGNATED_COLUMN - 1];

  return values.slice(1)
    .filter(function (row) { return String(row[0] || '').trim() !== ''; })
    .map(function (row) {
      return {
        id: String(row[0]).trim(),
        row: toInt(row[1], 0),
        col: toInt(row[2], 0),
        label: String(row[3] || row[0]),
        blocked: row[4] === true || row[4] === 'TRUE',
        kind: SEAT_KINDS.indexOf(String(row[5] || '')) >= 0 ? String(row[5]) : 'chair',
        bench: String(row[6] || ''),
        floor: row.length > 7 ? toInt(row[7], 0) : 0,
        designated: hasDesignated && (row[8] === true || row[8] === 'TRUE')
      };
    });
}

function readReservations() {
  return bodyValues(sheet(TAB_RESERVATIONS), 4)
    .map(function (row, index) {
      return {
        rowNumber: index + 2,
        seat: String(row[0] || '').trim(),
        device: String(row[1] || '').trim(),
        name: String(row[2] || ''),
        at: row[3]
      };
    })
    .filter(function (r) { return r.seat !== ''; });
}

function findSeat(seatId) {
  var seats = readSeats();

  for (var i = 0; i < seats.length; i++) {
    if (seats[i].id === seatId) {
      if (seats[i].blocked) {
        throw userError('blocked', '비워 둔 자리라 예약할 수 없어요.');
      }

      return seats[i];
    }
  }

  throw userError('no-seat', '배치도가 바뀌었어요. 좌석표를 새로 불러올게요.');
}

function requireSeatAllowed(seat, isAdmin) {
  if (seat.designated && !isAdmin) {
    throw userError('designated', '지정석이에요. 관리자에게 문의해 주세요.');
  }
}

function findReservation(reservations, seatId) {
  for (var i = 0; i < reservations.length; i++) {
    if (reservations[i].seat === seatId) {
      return reservations[i];
    }
  }

  return null;
}

function log(what, seatId, name, device) {
  var tab = sheet(TAB_LOG);
  tab.appendRow([new Date(), what, seatId, safeCell(name || ''), String(device || '').slice(0, 6)]);

  if (Math.random() < 0.02) {
    var cutoff = new Date(Date.now() - LOG_KEEP_DAYS * 24 * 60 * 60 * 1000);
    var count = Math.min(tab.getLastRow() - 1, LOG_PRUNE_BATCH); // 옛 줄은 맨 위에 있다. A열을 통째로 읽지 않는다
    var times = count > 0 ? tab.getRange(2, 1, count, 1).getValues() : [];
    var old = 0;

    while (old < times.length && times[old][0] instanceof Date && times[old][0] < cutoff) {
      old++;
    }

    if (old > 0) {
      tab.deleteRows(2, old);
    }
  }
}

function logMany(entries) {
  if (entries.length === 0) {
    return;
  }

  var tab = sheet(TAB_LOG);
  var now = new Date();
  var rows = entries.map(function (entry) {
    return [now, entry[0], entry[1], safeCell(entry[2] || ''), String(entry[3] || '').slice(0, 6)];
  });
  var start = tab.getLastRow() + 1;
  ensureRows(tab, start + rows.length - 1);
  tab.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
}

function withLock(work) {
  var lock = LockService.getScriptLock();

  if (!lock.tryLock(20000)) {
    throw userError('busy', '사람이 많아 잠시 밀렸어요. 조금 뒤 다시 눌러 주세요.');
  }

  try {
    return work();
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function requireOpen(settings, isAdmin) {
  if (isAdmin) {
    return;
  }

  if (settings[KEY_PUBLISHED] !== true) {
    throw userError('not-published', '아직 예약을 받지 않아요.');
  }

  if (!isWithinWindow(settings)) {
    throw userError('closed', '지금은 예약 시간이 아니에요.');
  }
}

function isWithinWindow(settings) {
  var now = new Date();
  var opens = parseTime(settings[KEY_OPENS_AT]);
  var closes = parseTime(settings[KEY_CLOSES_AT]);

  return (!opens || now >= opens) && (!closes || now < closes);
}

function parseTime(value) {
  if (value instanceof Date) { return value; }

  var text = String(value || '').trim();

  if (!text) { return null; }

  var local = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);

  if (local) {
    var pad = function (part) { return ('0' + Number(part || 0)).slice(-2); };
    return Utilities.parseDate(local[1] + '-' + pad(local[2]) + '-' + pad(local[3]) + ' ' + pad(local[4]) + ':' + pad(local[5]) + ':' + pad(local[6]),
      sheetTimeZone(), 'yyyy-MM-dd HH:mm:ss');
  }

  var parsed = new Date(text.replace(' ', 'T'));
  return isNaN(parsed.getTime()) ? null : parsed;
}

function formatTime(value) {
  var time = parseTime(value);
  return time ? Utilities.formatDate(time, sheetTimeZone(), "yyyy-MM-dd'T'HH:mm:ssXXX") : '';
}

function sheetTimeZone() {
  return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone() || Session.getScriptTimeZone();
}

var TZ_SYNCED = 'TZ_SYNCED';

function syncTimeZoneOnce(zone) {
  if (typeof zone !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-]*(?:\/[A-Za-z0-9_+\-]+){0,2}$/.test(zone)) {
    return;
  }

  var lock = null;
  var locked = false;

  try {
    var cache = CacheService.getScriptCache();

    if (cache.get(TZ_SYNCED)) {
      return;
    }

    var properties = PropertiesService.getScriptProperties();

    if (properties.getProperty(TZ_SYNCED)) {
      cache.put(TZ_SYNCED, '1', 21600);
      return;
    }

    lock = LockService.getScriptLock();
    locked = lock.tryLock(5000);

    if (!locked || properties.getProperty(TZ_SYNCED)) {
      return;
    }

    var book = SpreadsheetApp.getActiveSpreadsheet();

    if (book.getSpreadsheetTimeZone() !== zone) {
      book.setSpreadsheetTimeZone(zone);
      SpreadsheetApp.flush();
    }

    properties.setProperty(TZ_SYNCED, zone);
    cache.put(TZ_SYNCED, '1', 21600);
  } catch (error) {
    console.error(error);
  } finally {
    if (locked) {
      lock.releaseLock();
    }
  }
}

var TRASHED_CACHE = 'TRASHED_CACHE';
var TRASHED_CACHE_SECONDS = 30;

// 시트를 휴지통에 넣어도 구글은 30일 동안 파일을 살려 두어 웹 앱이 계속 답한다. 그러면 지운 시트에 예약이 계속 쌓인다.
// 그래서 요청마다(30초에 한 번만 실제로) 드라이브에 휴지통 여부를 물어, 휴지통에 있으면 모든 요청을 'trashed' 로 거절한다.
// 휴지통에서 되살리면 30초 안에 다시 받는다. 드라이브에 물을 수 없으면(고급 서비스 · 권한이 없는 옛 사본) 살아 있는 것으로 본다.
function isTrashed() {
  var cache = null;
  var known = null;

  try {
    cache = CacheService.getScriptCache();
    known = cache.get(TRASHED_CACHE);
  } catch (cacheError) {
    cache = null;
  }

  if (known === '1' || known === '0') {
    return known === '1';
  }

  var trashed = false;

  try {
    var file = Drive.Files.get(SpreadsheetApp.getActiveSpreadsheet().getId(), { fields: 'trashed' });
    trashed = !!file && file.trashed === true;
  } catch (driveError) {
    trashed = false;
  }

  if (cache) {
    try { cache.put(TRASHED_CACHE, trashed ? '1' : '0', TRASHED_CACHE_SECONDS); } catch (putError) { /* 캐시는 없어도 된다 */ }
  }

  return trashed;
}

var ADMIN_KEY_CACHE = 'ADMIN_KEY_CACHE';
var ADMIN_KEY_CACHE_SECONDS = 60;

function checkAdmin(key) {
  if (typeof key !== 'string' || key.length === 0) {
    return false;
  }

  var expected = null;
  var cache = null;

  try {
    cache = CacheService.getScriptCache();
    expected = cache.get(ADMIN_KEY_CACHE);
  } catch (cacheError) {
    cache = null;
  }

  if (expected && key === expected) {
    return true;
  }

  // 캐시가 비었거나 받은 키와 다르면 속성을 읽는다. 키를 새로 만든 직후 캐시에 옛 키가 남아 있어도 새 키가 바로 통하고,
  // 그때 캐시도 새 키로 바뀌어 옛 키는 더 통하지 않는다.
  var cached = expected;
  expected = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');

  if (expected && cache && expected !== cached) {
    try { cache.put(ADMIN_KEY_CACHE, expected, ADMIN_KEY_CACHE_SECONDS); } catch (putError) { /* 캐시는 없어도 된다 */ }
  }

  return !!expected && key === expected;
}

var ADMIN_TEAM_PROPERTY = 'ADMIN_TEAM';
var ADMIN_TEAM_CACHE = 'ADMIN_TEAM_CACHE';
var ADMIN_TEAM_CACHE_SECONDS = 60;
var ADMIN_INVITE_DAYS = 7;
var MAX_TEAM_MEMBERS = 30;
var MAX_TEAM_INVITES = 20;

function readAdminTeam() {
  var text = null;
  var cache = null;

  try {
    cache = CacheService.getScriptCache();
    text = cache.get(ADMIN_TEAM_CACHE);
  } catch (cacheError) {
    cache = null;
  }

  if (text === null) {
    text = PropertiesService.getScriptProperties().getProperty(ADMIN_TEAM_PROPERTY) || '';

    if (cache) {
      try { cache.put(ADMIN_TEAM_CACHE, text, ADMIN_TEAM_CACHE_SECONDS); } catch (putError) { /* 캐시는 없어도 된다 */ }
    }
  }

  var team = null;

  try {
    team = text ? JSON.parse(text) : null;
  } catch (parseError) {
    team = null;
  }

  team = team && typeof team === 'object' ? team : {};
  return {
    members: Array.isArray(team.members) ? team.members.filter(function (m) { return m && typeof m.key === 'string' && m.key; }) : [],
    invites: Array.isArray(team.invites) ? team.invites.filter(function (i) { return i && typeof i.token === 'string' && i.token; }) : []
  };
}

function writeAdminTeam(team) {
  PropertiesService.getScriptProperties().setProperty(ADMIN_TEAM_PROPERTY, JSON.stringify(team));
  forgetAdminTeamCache();
}

function forgetAdminTeamCache() {
  try {
    CacheService.getScriptCache().remove(ADMIN_TEAM_CACHE);
  } catch (error) {
    console.error(error);
  }
}

function freshTeam() {
  forgetAdminTeamCache();
  var team = readAdminTeam();
  var now = Date.now();
  team.invites = team.invites.filter(function (invite) { return Number(invite.expires) > now; });
  return team;
}

function findTeamMember(key) {
  if (typeof key !== 'string' || key.length < 20) {
    return null;
  }

  var members = readAdminTeam().members;

  for (var i = 0; i < members.length; i++) {
    if (members[i].key === key) {
      return members[i];
    }
  }

  return null;
}

function teamSummary(team) {
  var now = Date.now();
  return {
    members: team.members.map(function (member) {
      return { id: String(member.id || ''), name: String(member.name || ''), joined: String(member.joined || '') };
    }),
    invites: team.invites.filter(function (invite) { return Number(invite.expires) > now; }).length
  };
}

function adminInvite() {
  var team = freshTeam();

  if (team.members.length >= MAX_TEAM_MEMBERS) {
    throw userError('too-many', '함께 관리하는 사람은 {n}명까지예요. 안 쓰는 관리자를 먼저 빼 주세요.'.replace('{n}', MAX_TEAM_MEMBERS));
  }

  if (team.invites.length >= MAX_TEAM_INVITES) {
    team.invites.shift();
  }

  var token = newKey();
  var expires = Date.now() + ADMIN_INVITE_DAYS * 24 * 60 * 60 * 1000;
  team.invites.push({ token: token, expires: expires });
  writeAdminTeam(team);
  log('관리자 초대', '', '', '');

  return { ok: true, token: token, expires: new Date(expires).toISOString(), team: teamSummary(team) };
}

function adminJoin(device, rawInvite, rawName) {
  requireDevice(device);
  var token = String(rawInvite || '');
  var name = cleanName(rawName);
  var team = freshTeam();
  var index = -1;

  for (var i = 0; i < team.invites.length; i++) {
    if (team.invites[i].token === token) {
      index = i;
    }
  }

  if (!token || index < 0) {
    throw userError('invite-used', '이 관리자 초대 링크는 이미 쓰였거나 기한이 지났어요. 시트 주인 관리자에게 새 링크를 받아 주세요.');
  }

  if (team.members.length >= MAX_TEAM_MEMBERS) {
    throw userError('too-many', '함께 관리하는 사람은 {n}명까지예요. 안 쓰는 관리자를 먼저 빼 주세요.'.replace('{n}', MAX_TEAM_MEMBERS));
  }

  team.invites.splice(index, 1);
  var member = { id: newKey().slice(0, 12), key: newKey(), name: name, joined: new Date().toISOString() };
  team.members.push(member);
  writeAdminTeam(team);
  log('관리자 들어옴', '', name, device);

  return { ok: true, adminKey: member.key };
}

function adminRemove(id) {
  var team = freshTeam();
  var removed = null;

  team.members = team.members.filter(function (member) {
    if (id && member.id === id) {
      removed = member;
      return false;
    }
    return true;
  });

  if (removed) {
    writeAdminTeam(team);
    log('관리자 뺌', '', removed.name, '');
  }

  return { ok: true, team: teamSummary(team) };
}

function adminDropInvites() {
  var team = freshTeam();
  team.invites = [];
  writeAdminTeam(team);
  log('관리자 초대 링크 모두 무효', '', '', '');
  return { ok: true, team: teamSummary(team) };
}

function forgetAdminKeyCache() {
  try {
    CacheService.getScriptCache().remove(ADMIN_KEY_CACHE);
  } catch (error) {
    console.error(error);
  }
}

function requireDevice(device) {
  if (!device) {
    throw userError('bad-request', '기기 정보가 없습니다. 앱을 다시 켜 주세요.');
  }
}

function cleanDevice(value) {
  var text = String(value || '').trim();
  return /^[A-Za-z0-9-]{8,64}$/.test(text) ? text : '';
}

function cleanName(value) {
  var text = sliceChars(tidyText(String(value || '').replace(/[\r\n\t]/g, ' ')).trim(), MAX_NAME_LENGTH).trim();

  if (!text) {
    throw userError('no-name', '이름을 먼저 적어 주세요.');
  }

  return text;
}

var HIDDEN_CHARS = /[\u0000-\u001F\u007F-\u009F\u00AD\u034F\u115F\u1160\u180E\u200B\u200E\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFEFF\uFFA0]/g;

function tidyText(text) {
  return String(text || '').replace(HIDDEN_CHARS, '').normalize('NFC');
}

function sliceChars(text, count) {
  return Array.from(String(text || '')).slice(0, count).join('');
}

function plainName(value) {
  return String(value || '').replace(/^'/, '').trim();
}

function readMaxPerPerson(settings) {
  return clampMaxPerPerson(settings[KEY_MAX_PER_PERSON]);
}

function clampMaxPerPerson(value) {
  var number = toInt(value, 1);
  return number === 0 ? 0 : Math.min(Math.max(number, 1), 20);
}

function safeCell(text) {
  var value = String(text || '');
  return /^[=+\-@]/.test(value) ? "'" + value : value;
}

function newKey() {
  return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
}

function toInt(value, fallback) {
  var number = parseInt(value, 10);
  return isNaN(number) ? fallback : number;
}

function toPositiveInt(value, fallback) {
  var number = toInt(value, fallback);
  return number < 0 ? fallback : number;
}

function userError(code, message) {
  var error = new Error(message);
  error.userFacing = true;
  error.code = code;
  return error;
}
