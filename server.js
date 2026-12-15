'use strict';
/*
 * LIGHTCYCLES 霓虹光轮 · 本地服务
 * 零依赖 Node 服务：静态资源托管 + 开放注册/登录（Cookie + Bearer Token 双通道）+ 排行榜
 * 启动：node server.js   （可选环境变量 PORT / HOST / LC_DATA_DIR）
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
// tweetnacl 1.0.3（Public Domain / Unlicense），与前端共用同一份实现：
// 用于 /api/* 请求体、响应体与 SSE 帧的端到端认证加密（X25519 协商 + XSalsa20-Poly1305）
const nacl = require('./public/vendor/nacl.js');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.LC_DATA_DIR ? path.resolve(process.env.LC_DATA_DIR) : path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
// 仅当部署在可信反向代理（Nginx 等）之后时才信任 X-Forwarded-For / X-Forwarded-Proto，
// 否则客户端可伪造请求头绕过按 IP 的限流并污染 Cookie 的 Secure 判定
const TRUST_PROXY = /^(1|true|yes|on)$/i.test(String(process.env.TRUST_PROXY || ''));

const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const COOKIE_NAME = 'lc_token';
const USERNAME_RE = /^[\u4e00-\u9fa5A-Za-z0-9_-]{2,16}$/;
const GAME_ID_RE = /^\d{8}$/;
const DIFFICULTY_MUL = { easy: 1.0, normal: 1.25, hard: 1.6, master: 2.1 };
const DIFFICULTIES = new Set(Object.keys(DIFFICULTY_MUL));
const MAX_SCORE = 5000000;
const MAX_ROUND = 1000;
const MIN_ROUND_MS = 1200;          // 单机每回合最短耗时（仅用于识别异常秒传的成绩）
const SCORE_TICKET_TTL_MS = 2 * 3600 * 1000;

// 实时连接与上报预算上限
const MAX_STREAMS_PER_USER = 6;
const MAX_STREAMS_TOTAL = 2000;
const PLAY_MAX_CREDIT_MS = 3600 * 1000;
const PLAY_INITIAL_SLACK_SEC = 20;

// 安全响应头（静态资源与 API 统一附加）
const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/* ============================================================
   端到端加密通道（应用层，独立于 HTTPS）
   - 客户端每次页面加载生成临时 X25519 密钥对，用 GET /api/crypto/pub 下发的服务器公钥
     通过 nacl.box.before 协商出 32 字节会话密钥 K（服务器私钥永不出网）；
   - 之后所有 /api/* 请求：请求体 / 响应体 / SSE 帧均为 secretbox(K) 密文信封；
     认证令牌（会话 token）只出现在密文信封内或加密的 X-LC-Auth 头中，不再使用明文
     Authorization / Cookie（HTTP 下不签发 Cookie；HTTPS 下保留安全 Cookie 作为回退）；
   - 信封内绑定 m(method) / p(pathname) / t(时间戳±5min) / rid(一次性随机数)，防跨接口
     重放与重放攻击；服务端拒绝任何未加密的 /api/* 请求（仅 /api/crypto/pub 例外）。
   - 仅提升抓包 / 被动窃听成本；抗主动中间人（篡改下发的 JS）仍需部署 HTTPS。
   ============================================================ */
const SERVER_BOX_KP = nacl.box.keyPair();
const SERVER_BOX_PUB_B64 = Buffer.from(SERVER_BOX_KP.publicKey).toString('base64');
const SERVER_KEY_ID = crypto.createHash('sha256').update(SERVER_BOX_KP.publicKey).digest('hex').slice(0, 16);
const TOKEN_RE = /^[a-f0-9]{64}$/i;
const ENVELOPE_VERSION = 1;
const ENVELOPE_MAX_SKEW_MS = 5 * 60 * 1000;
const ENVELOPE_RID_TTL_MS = 10 * 60 * 1000;
const ENVELOPE_RAW_MAX = 64 * 1024;
const ENVELOPE_BODY_MAX = 16 * 1024;

const clientKeys = new Map();   // clientPubB64 -> { key: Buffer, at }
const seenRids = new Map();     // rid -> expireAt（防重放）

function deriveClientKey(req) {
  const h = String(req.headers['x-lc-key'] || '').trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(h)) return null;
  const pub = Buffer.from(h, 'base64');
  if (pub.length !== nacl.box.publicKeyLength) return null;
  let c = clientKeys.get(h);
  if (!c) {
    try {
      const before = nacl.box.before(new Uint8Array(pub), SERVER_BOX_KP.secretKey);
      c = { key: Buffer.from(before), at: now() };
    } catch (e) { return null; }
    if (clientKeys.size >= 2000) {
      // 淘汰最久未使用的协商记录
      let oldestK = null, oldestAt = Infinity;
      for (const [k, v] of clientKeys) if (v.at < oldestAt) { oldestAt = v.at; oldestK = k; }
      if (oldestK) clientKeys.delete(oldestK);
    }
    clientKeys.set(h, c);
  } else {
    c.at = now();
  }
  return { key: c.key, pubB64: h };
}

function sealObj(obj, key) {
  const nonce = crypto.randomBytes(nacl.secretbox.nonceLength);
  const msg = Buffer.from(JSON.stringify(obj), 'utf8');
  const cipher = nacl.secretbox(new Uint8Array(msg), new Uint8Array(nonce), new Uint8Array(key));
  return { __lc: ENVELOPE_VERSION, n: nonce.toString('base64'), d: Buffer.from(cipher).toString('base64') };
}

function openSealed(env, key) {
  if (!env || typeof env !== 'object' || env.__lc !== ENVELOPE_VERSION) return null;
  if (typeof env.n !== 'string' || typeof env.d !== 'string' || env.n.length > 64 || env.d.length > ENVELOPE_RAW_MAX * 2) return null;
  try {
    const nonce = Buffer.from(env.n, 'base64');
    const cipher = Buffer.from(env.d, 'base64');
    if (nonce.length !== nacl.secretbox.nonceLength || cipher.length < nacl.secretbox.overheadLength) return null;
    const msg = nacl.secretbox.open(new Uint8Array(cipher), new Uint8Array(nonce), new Uint8Array(key));
    if (!msg) return null;
    return JSON.parse(Buffer.from(msg).toString('utf8'));
  } catch (e) { return null; }
}

// GET / HEAD：认证令牌放在加密头 X-LC-Auth（base64(nonce24 || secretbox)）
function sealHeader(obj, key) {
  const nonce = crypto.randomBytes(nacl.secretbox.nonceLength);
  const msg = Buffer.from(JSON.stringify(obj), 'utf8');
  const cipher = Buffer.from(nacl.secretbox(new Uint8Array(msg), new Uint8Array(nonce), new Uint8Array(key)));
  return Buffer.concat([nonce, cipher]).toString('base64');
}

function openHeader(raw, key) {
  const s = String(raw || '');
  if (!s || s.length > 4096) return null;
  try {
    const all = Buffer.from(s, 'base64');
    if (all.length < nacl.secretbox.nonceLength + nacl.secretbox.overheadLength + 2) return null;
    const nonce = all.subarray(0, nacl.secretbox.nonceLength);
    const cipher = all.subarray(nacl.secretbox.nonceLength);
    const msg = nacl.secretbox.open(new Uint8Array(cipher), new Uint8Array(nonce), new Uint8Array(key));
    if (!msg) return null;
    return JSON.parse(Buffer.from(msg).toString('utf8'));
  } catch (e) { return null; }
}

// 校验信封/认证负载的上下文绑定、时间窗与一次性 rid（防跨接口使用与重放）
function checkFresh(payload, method, pathname) {
  if (!payload || typeof payload !== 'object' || payload.v !== ENVELOPE_VERSION) return false;
  if (payload.m !== method || payload.p !== pathname) return false;
  const t = Number(payload.t);
  if (!Number.isFinite(t) || Math.abs(now() - t) > ENVELOPE_MAX_SKEW_MS) return false;
  const ridV = payload.rid;
  if (typeof ridV !== 'string' || !/^[a-f0-9]{16,64}$/.test(ridV)) return false;
  if (seenRids.has(ridV)) return false;
  seenRids.set(ridV, now() + ENVELOPE_RID_TTL_MS);
  if (seenRids.size > 20000) {
    const tNow = now();
    for (const [k, exp] of seenRids) if (exp < tNow) seenRids.delete(k);
    while (seenRids.size > 20000) seenRids.delete(seenRids.keys().next().value);
  }
  return true;
}

function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0, failed = false;
    const chunks = [];
    req.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > maxBytes) {
        failed = true;
        chunks.length = 0;
        reject(Object.assign(new Error('too_large'), { httpCode: 413 }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (failed) return;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', () => { if (!failed) { failed = true; reject(Object.assign(new Error('bad_request'), { httpCode: 400 })); } });
  });
}

// 强口令策略：大于 8 位（≥9），且大写字母 / 小写字母 / 数字 / 符号四类中至少包含三类
function passwordIssue(password) {
  if (typeof password !== 'string' || password.length < 9) return '口令需大于 8 位（至少 9 位）';
  if (password.length > 72) return '口令不能超过 72 位';
  let classes = 0;
  if (/[a-z]/.test(password)) classes++;
  if (/[A-Z]/.test(password)) classes++;
  if (/[0-9]/.test(password)) classes++;
  if (/[^A-Za-z0-9]/.test(password)) classes++;
  if (classes < 3) return '口令需包含大写字母、小写字母、数字、符号中的至少三类';
  return null;
}

// 联机对战（先到 3 胜拿下比赛）
const PVP_COLS = 40;
const PVP_ROWS = 30;
const PVP_TARGET_WINS = 3;
const PVP_COUNT_STEP_MS = 420;
const PVP_BASE_MS = 140;
const PVP_DECAY = 0.93;
const PVP_MIN_MS = 62;
const PVP_ROUNDOVER_MS = 1300;
const INVITE_TTL_MS = 30000;
const PVP_DIRS = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const PVP_OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };
const pIdx = (x, y) => y * PVP_COLS + x;
const pInBounds = (x, y) => x >= 0 && x < PVP_COLS && y >= 0 && y < PVP_ROWS;

/* ============================================================
   存储（JSON 文件 + 原子写）
   ============================================================ */
let db = { users: [], sessions: {}, requests: [] };

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function genGameId() {
  for (let i = 0; i < 500; i++) {
    const gid = String(crypto.randomInt(10000000, 100000000));
    if (!db.users.some(u => u.gameId === gid)) return gid;
  }
  throw new Error('gameId exhausted');
}

function loadDB() {
  ensureDataDir();
  let parsed = null;
  if (fs.existsSync(DB_FILE)) {
    try {
      parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    } catch (e) {
      try { fs.copyFileSync(DB_FILE, DB_FILE + '.broken-' + Date.now()); } catch (e2) {}
    }
  }
  db = {
    users: Array.isArray(parsed && parsed.users) ? parsed.users : [],
    sessions: (parsed && parsed.sessions && typeof parsed.sessions === 'object') ? parsed.sessions : {},
    requests: Array.isArray(parsed && parsed.requests) ? parsed.requests : [],
  };
  // 迁移旧账号：补齐游戏 ID、好友列表与联机战绩字段
  let changed = !parsed || !Array.isArray(parsed.requests);
  for (const u of db.users) {
    if (!u.gameId || !GAME_ID_RE.test(u.gameId)) { u.gameId = genGameId(); changed = true; }
    if (!Array.isArray(u.friends)) { u.friends = []; changed = true; }
    if (typeof u.pvpWins !== 'number') { u.pvpWins = 0; changed = true; }
    if (typeof u.pvpLosses !== 'number') { u.pvpLosses = 0; changed = true; }
    if (typeof u.pvpGames !== 'number') { u.pvpGames = 0; changed = true; }
    if (typeof u.playSeconds !== 'number' || !isFinite(u.playSeconds) || u.playSeconds < 0) { u.playSeconds = 0; changed = true; }
    if (typeof u.lastPlayAt !== 'number') { u.lastPlayAt = 0; changed = true; }
    if (typeof u.passwordChangedAt !== 'number') { u.passwordChangedAt = 0; changed = true; }
  }
  db.requests = db.requests.filter(r => r && r.id && db.users.some(u => u.id === r.from) && db.users.some(u => u.id === r.to));
  if (changed) saveDB();
}

function saveDB() {
  ensureDataDir();
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

/* ============================================================
   小工具
   ============================================================ */
const now = () => Date.now();
const rid = (prefix) => prefix + '_' + crypto.randomBytes(8).toString('hex');

function securityHeaders(req, extra) {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Content-Security-Policy': CSP_POLICY,
  };
  if (req && isHttps(req)) h['Strict-Transport-Security'] = 'max-age=15552000; includeSubDomains';
  return Object.assign(h, extra || {});
}

function json(res, status, obj, extraHeaders) {
  const req = res.req;
  let body;
  if (req && req._lcKey) {
    // 已协商加密通道：响应体整体加密，并绑定请求方法/路径
    body = JSON.stringify(sealObj({ v: ENVELOPE_VERSION, m: req.method, p: req._lcPath || '', t: now(), d: obj }, req._lcKey));
  } else {
    body = JSON.stringify(obj);
  }
  const headers = securityHeaders(req, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  }, extraHeaders || {}));
  res.writeHead(status, headers);
  res.end(body);
}

function fail(res, status, code, message) {
  json(res, status, { error: code, message });
}

const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function hashPasswordSync(password, salt) {
  return crypto.scryptSync(password, salt, 64, SCRYPT_OPTS).toString('hex');
}
// 异步 kdf：避免登录/注册/改密时同步阻塞事件循环
function hashPassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, SCRYPT_OPTS, (err, key) => {
      if (err) reject(err); else resolve(key.toString('hex'));
    });
  });
}

function safeEqualHex(a, b) {
  try {
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  } catch (e) { return false; }
}

// 登录时为“不存在的昵称”做等耗时校验用的占位盐
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function clientIp(req) {
  if (TRUST_PROXY) {
    // 最右侧条目由可信代理追加，比最左侧（可被客户端伪造）更可靠
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function isHttps(req) {
  if (req.socket && req.socket.encrypted) return true;
  if (TRUST_PROXY) {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (proto === 'https') return true;
  }
  return false;
}

function cookieHeader(req, token, maxAgeSec) {
  let c = COOKIE_NAME + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAgeSec;
  if (isHttps(req)) c += '; Secure';
  return c;
}

// 仅在 HTTPS（或可信代理终止 TLS）下签发会话 Cookie；HTTP 明文通道下不落地可用 token，
// 避免抓包直接拿到 Cookie 重放（HTTP 下认证只走加密信封 / X-LC-Auth）
function authCookieHeaders(req, token, maxAgeSec) {
  if (!isHttps(req)) return {};
  return { 'Set-Cookie': cookieHeader(req, token, maxAgeSec) };
}

/* ============================================================
   轻量限流（内存滑动窗口，按 key 计数）
   ============================================================ */
const buckets = new Map();
function rateLimit(key, limit, windowMs) {
  const t = now();
  let b = buckets.get(key);
  if (!b || t > b.reset) { b = { n: 0, reset: t + windowMs }; buckets.set(key, b); }
  b.n++;
  if (buckets.size > 4000) {
    for (const [k, v] of buckets) if (t > v.reset) buckets.delete(k);
  }
  return b.n <= limit;
}

/* ============================================================
   会话与用户
   ============================================================ */
function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[token] = { uid: user.id, exp: now() + SESSION_TTL_MS, createdAt: now() };
  return token;
}

function pruneSessions() {
  const t = now();
  let changed = false;
  for (const k of Object.keys(db.sessions)) {
    const s = db.sessions[k];
    if (!s || s.exp < t || !db.users.some(u => u.id === s.uid)) {
      delete db.sessions[k];
      changed = true;
    }
  }
  if (changed) saveDB();
}

// 认证来源：优先使用已解密的信封 / X-LC-Auth 中的 token（HTTP 下唯一可信来源）；
// 仅在 HTTPS 下保留 Authorization: Bearer 与 HttpOnly Cookie 作为兼容回退。
// 不再接受 URL query token（SSE 已改用 fetch 流 + 加密头）。
function extractToken(req) {
  if (req._lcToken && TOKEN_RE.test(req._lcToken)) return req._lcToken.toLowerCase();
  if (req._lcParsed && isHttps(req)) {
    const auth = req.headers['authorization'] || '';
    const m = /^Bearer\s+([a-f0-9]{64})$/i.exec(auth.trim());
    if (m) return m[1].toLowerCase();
    const c = parseCookies(req)[COOKIE_NAME];
    if (c && TOKEN_RE.test(c)) return c.toLowerCase();
  }
  return null;
}

function userFromToken(token) {
  if (!token) return null;
  const s = db.sessions[token];
  if (!s) return null;
  if (s.exp < now()) {
    delete db.sessions[token];
    saveDB();
    return null;
  }
  return db.users.find(u => u.id === s.uid) || null;
}

function currentUser(req, url) {
  return userFromToken(extractToken(req));
}

function rankedUsers() {
  return db.users
    .filter(u => (u.best || 0) > 0)
    .sort((a, b) => (b.best || 0) - (a.best || 0) || (a.bestAt || 0) - (b.bestAt || 0));
}

function rankOf(user) {
  if (!user || !(user.best > 0)) return null;
  const rank = rankedUsers().findIndex(u => u.id === user.id) + 1;
  return rank > 0 ? rank : null;
}

function publicUser(u) {
  return {
    id: u.id,
    username: u.username,
    gameId: u.gameId || null,
    best: u.best || 0,
    bestRound: u.bestRound || 0,
    bestCombo: u.bestCombo || 0,
    bestDifficulty: u.bestDifficulty || null,
    plays: u.plays || 0,
    rank: rankOf(u),
    pvpWins: u.pvpWins || 0,
    pvpLosses: u.pvpLosses || 0,
    pvpGames: u.pvpGames || 0,
    playSeconds: Math.max(0, Math.floor(u.playSeconds || 0)),
    lastPlayAt: u.lastPlayAt || 0,
    passwordChangedAt: u.passwordChangedAt || 0,
    createdAt: u.createdAt,
  };
}

/* ============================================================
   社交（好友 / 在线状态 / 邀请 / 联机房间）
   ============================================================ */
const streams = new Map();   // uid -> Set<ServerResponse>（SSE 长连接）
const invites = new Map();   // inviteId -> inv
const rooms = new Map();     // roomId -> room
const userRoom = new Map();  // uid -> room

const userById = (id) => db.users.find(u => u.id === id) || null;
const userByGameId = (gid) => db.users.find(u => u.gameId === gid) || null;
const isOnline = (uid) => { const s = streams.get(uid); return !!(s && s.size); };

function sseWrite(res, obj) {
  try {
    const key = res._lcKey;
    if (key) {
      // SSE 帧同样加密：data: {"__lc":1,"n":nonce,"d":cipher}
      const sealed = sealObj({ v: ENVELOPE_VERSION, p: '/api/stream', t: now(), d: obj }, key);
      res.write('data: ' + JSON.stringify(sealed) + '\n\n');
    } else {
      res.write('data: ' + JSON.stringify(obj) + '\n\n');
    }
  } catch (e) { /* 连接已关闭 */ }
}
function pushTo(uid, obj) {
  const set = streams.get(uid);
  if (!set) return;
  for (const res of set) sseWrite(res, obj);
}
function pushSocial(uid) {
  const u = userById(uid);
  if (u) pushTo(uid, { type: 'social', social: socialPayload(u) });
}
function notifyFriends(uid) {
  const u = userById(uid);
  if (!u) return;
  for (const fid of (u.friends || [])) pushSocial(fid);
}
// 在线状态 / 忙碌状态 / 好友关系变化时，向所有在线用户推送各自最新的社交快照（含在线玩家列表）
function broadcastSocialAll() {
  for (const uid of Array.from(streams.keys())) {
    const u = userById(uid);
    if (!u) continue;
    // 同一用户多个连接只需推给每个连接一次（pushTo 会遍历该用户全部流）
    pushTo(uid, { type: 'social', social: socialPayload(u) });
  }
}
function briefUser(u) { return { id: u.id, username: u.username, gameId: u.gameId }; }

// 在线玩家列表：只包含当前在线的其他玩家（离线用户不出现），并附带与当前用户的关系
function onlineListFor(user) {
  const friends = new Set(user.friends || []);
  const outReq = new Map();
  const inReq = new Map();
  for (const r of db.requests) {
    if (r.from === user.id) outReq.set(r.to, r.id);
    else if (r.to === user.id) inReq.set(r.from, r.id);
  }
  const list = [];
  for (const [uid, set] of streams) {
    if (uid === user.id || !set || !set.size) continue;
    const u = userById(uid);
    if (!u) continue;
    list.push({
      id: u.id,
      username: u.username,
      gameId: u.gameId,
      online: true,
      busy: userRoom.has(u.id),
      best: u.best || 0,
      wins: u.pvpWins || 0,
      losses: u.pvpLosses || 0,
      games: u.pvpGames || 0,
      friend: friends.has(u.id),
      incoming: inReq.has(u.id),
      outgoing: outReq.has(u.id),
      requestId: inReq.get(u.id) || outReq.get(u.id) || null,
    });
  }
  // 好友优先、空闲优先、按昵称排序
  list.sort((a, b) => (Number(b.friend) - Number(a.friend)) || (Number(a.busy) - Number(b.busy)) || a.username.localeCompare(b.username, 'zh'));
  return list;
}

// 用户离线时清理与他相关的待处理邀请，避免对方一直等待或弹层悬挂
function dropInvitesForOffline(uid) {
  const offUser = userById(uid);
  for (const inv of Array.from(invites.values())) {
    if (inv.from === uid) {
      clearInvite(inv);
      pushTo(inv.to, { type: 'invite', status: 'cancelled', inviteId: inv.id, peer: offUser ? briefUser(offUser) : null });
    } else if (inv.to === uid) {
      const from = userById(inv.from);
      clearInvite(inv);
      pushTo(inv.from, {
        type: 'invite', status: 'failed', inviteId: inv.id,
        peer: offUser ? briefUser(offUser) : null, message: '对方已离线，邀请已取消',
      });
    }
  }
}

function socialPayload(user) {
  const friends = (user.friends || [])
    .map(userById)
    .filter(Boolean)
    .map(f => ({
      id: f.id,
      username: f.username,
      gameId: f.gameId,
      online: isOnline(f.id),
      busy: userRoom.has(f.id),
      best: f.best || 0,
      wins: f.pvpWins || 0,
      losses: f.pvpLosses || 0,
      games: f.pvpGames || 0,
    }))
    .sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0) || a.username.localeCompare(b.username, 'zh'));
  const incoming = db.requests.filter(r => r.to === user.id).map(r => {
    const from = userById(r.from);
    return from ? { id: r.id, at: r.at, from: briefUser(from) } : null;
  }).filter(Boolean);
  const outgoing = db.requests.filter(r => r.from === user.id).map(r => {
    const to = userById(r.to);
    return to ? { id: r.id, at: r.at, to: briefUser(to) } : null;
  }).filter(Boolean);
  return {
    gameId: user.gameId,
    friends,
    incoming,
    outgoing,
    online: onlineListFor(user),
    stats: { wins: user.pvpWins || 0, losses: user.pvpLosses || 0, games: user.pvpGames || 0 },
  };
}

// 个人中心资料快照
function profilePayload(user) {
  const rank = rankOf(user);
  const rankedCount = rankedUsers().length;
  const friends = user.friends || [];
  return {
    username: user.username,
    gameId: user.gameId,
    createdAt: user.createdAt || 0,
    lastLoginAt: user.lastLoginAt || 0,
    lastPlayAt: user.lastPlayAt || 0,
    passwordChangedAt: user.passwordChangedAt || 0,
    playSeconds: Math.max(0, Math.floor(user.playSeconds || 0)),
    best: user.best || 0,
    bestRound: user.bestRound || 0,
    bestCombo: user.bestCombo || 0,
    bestDifficulty: user.bestDifficulty || null,
    bestAt: user.bestAt || 0,
    plays: user.plays || 0,
    rank,
    rankedTotal: rankedCount,
    pvp: { wins: user.pvpWins || 0, losses: user.pvpLosses || 0, games: user.pvpGames || 0 },
    friends: friends.length,
    onlineFriends: friends.filter(isOnline).length,
  };
}

/* ---------- SSE 事件流 ---------- */
let totalStreams = 0;
function openStream(req, res, url) {
  // 仅接受加密通道解析出的 token（X-LC-Auth）；不再接受 URL query token
  const token = extractToken(req);
  const user = token ? userFromToken(token) : null;
  if (!user) return fail(res, 401, 'unauthorized', '请先登录');
  const existing = streams.get(user.id);
  if (existing && existing.size >= MAX_STREAMS_PER_USER) {
    return fail(res, 429, 'too_many_streams', '实时连接数过多，请稍后再试');
  }
  if (totalStreams >= MAX_STREAMS_TOTAL) {
    return fail(res, 503, 'stream_busy', '当前在线连接过多，请稍后再试');
  }
  res.writeHead(200, securityHeaders(req, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  }));
  res.write('retry: 2500\n\n');

  let set = streams.get(user.id);
  const becameOnline = !set || !set.size;
  if (!set) { set = new Set(); streams.set(user.id, set); }
  set.add(res);
  totalStreams++;
  res._lcToken = token;
  res._lcKey = req._lcKey;

  // 重连后取消“掉线判负”计时
  const r = userRoom.get(user.id);
  if (r && r.dcTimers && r.dcTimers[user.id]) {
    clearTimeout(r.dcTimers[user.id]);
    delete r.dcTimers[user.id];
  }

  sseWrite(res, { type: 'hello', social: socialPayload(user), room: r ? pvpFrame(r, user.id === r.uids.a ? 'a' : 'b', true) : null });
  if (becameOnline) {
    notifyFriends(user.id);
    broadcastSocialAll();
  }

  const ping = setInterval(() => {
    try { res.write(': ping\n\n'); } catch (e) { /* 忽略 */ }
  }, 15000);
  if (ping.unref) ping.unref();

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(ping);
    const s = streams.get(user.id);
    if (s && s.delete(res)) totalStreams = Math.max(0, totalStreams - 1);
    if (s && !s.size) streams.delete(user.id);
    if (streams.has(user.id)) return;
    // 最后一个连接断开 → 离线：清理相关待处理邀请，并广播在线列表变化
    dropInvitesForOffline(user.id);
    notifyFriends(user.id);
    broadcastSocialAll();
    const room = userRoom.get(user.id);
    if (room && room.phase !== 'ended') {
      if (!room.dcTimers) room.dcTimers = {};
      if (!room.dcTimers[user.id]) {
        room.dcTimers[user.id] = setTimeout(() => {
          delete room.dcTimers[user.id];
          if (streams.has(user.id)) return;
          const rr = rooms.get(room.id);
          if (!rr) return;
          const loser = rr.uids.a === user.id ? 'a' : 'b';
          endMatch(rr, loser === 'a' ? 'b' : 'a', 'disconnect');
        }, 10000);
      }
    }
  };
  req.on('close', cleanup);
  res.on('error', cleanup);
}

/* ---------- 联机对战（服务端权威） ---------- */
function flatCells(cells) {
  const out = [];
  for (const c of cells) { out.push(c.x, c.y); }
  return out;
}

function pvpFrame(room, slot, full) {
  const a = room.players.a, b = room.players.b;
  const f = {
    type: 'room',
    roomId: room.id,
    seq: room.seq || 0,
    phase: room.phase,
    count: room.count || '',
    round: room.round,
    target: room.target,
    interval: room.interval,
    scores: { a: room.scores.a, b: room.scores.b },
    you: slot,
    names: { a: room.names.a, b: room.names.b },
    a: { x: a.x, y: a.y, dir: a.dir, alive: a.alive },
    b: { x: b.x, y: b.y, dir: b.dir, alive: b.alive },
  };
  if (full) {
    f.reset = true;
    f.cells = { a: flatCells(a.cells), b: flatCells(b.cells) };
  } else {
    f.add = { a: room.pendingAdd.a, b: room.pendingAdd.b };
  }
  if (room.roundResult) f.result = room.roundResult;
  return f;
}

function pvpBroadcast(room, full) {
  room.seq = (room.seq || 0) + 1;
  for (const slot of ['a', 'b']) {
    const set = streams.get(room.uids[slot]);
    if (!set || !set.size) continue;
    const frame = pvpFrame(room, slot, full);
    for (const res of set) sseWrite(res, frame);
  }
  room.pendingAdd = { a: [], b: [] };
}

function pvpStartRound(room) {
  const mid = Math.floor(PVP_ROWS / 2);
  room.occ.fill(0);
  const a = room.players.a, b = room.players.b;
  a.x = PVP_COLS - 3; a.y = mid; a.dir = 'left'; a.alive = true; a.queue = []; a.cells = [{ x: a.x, y: a.y }];
  b.x = 2; b.y = mid; b.dir = 'right'; b.alive = true; b.queue = []; b.cells = [{ x: b.x, y: b.y }];
  room.occ[pIdx(a.x, a.y)] = 1;
  room.occ[pIdx(b.x, b.y)] = 2;
  room.phase = 'countdown';
  room.phaseT = 0;
  room.countStep = -1;
  room.count = '3';
  room.acc = 0;
  room.roundResult = null;
  room.interval = Math.max(PVP_MIN_MS, Math.round(PVP_BASE_MS * Math.pow(PVP_DECAY, room.round - 1)));
  room.pendingAdd = { a: [], b: [] };
  pvpBroadcast(room, true);
}

function pvpApplyQueue(p) {
  while (p.queue.length) {
    const d = p.queue.shift();
    if (d !== PVP_OPP[p.dir]) {
      if (d !== p.dir) p.dir = d;
      break;
    }
  }
}

function pvpStep(room) {
  const a = room.players.a, b = room.players.b;
  pvpApplyQueue(a);
  pvpApplyQueue(b);
  const na = { x: a.x + PVP_DIRS[a.dir].x, y: a.y + PVP_DIRS[a.dir].y };
  const nb = { x: b.x + PVP_DIRS[b.dir].x, y: b.y + PVP_DIRS[b.dir].y };
  const aBlocked = !pInBounds(na.x, na.y) || room.occ[pIdx(na.x, na.y)] !== 0;
  const bBlocked = !pInBounds(nb.x, nb.y) || room.occ[pIdx(nb.x, nb.y)] !== 0;
  const sameCell = na.x === nb.x && na.y === nb.y;
  const aDead = aBlocked || sameCell;
  const bDead = bBlocked || sameCell;

  if (!aDead) {
    a.x = na.x; a.y = na.y; a.cells.push(na); room.occ[pIdx(na.x, na.y)] = 1;
    room.pendingAdd.a.push(na.x, na.y);
  }
  if (!bDead) {
    b.x = nb.x; b.y = nb.y; b.cells.push(nb); room.occ[pIdx(nb.x, nb.y)] = 2;
    room.pendingAdd.b.push(nb.x, nb.y);
  }

  if (aDead || bDead) {
    a.alive = !aDead;
    b.alive = !bDead;
    const winner = aDead && bDead ? 'draw' : (aDead ? 'b' : 'a');
    if (winner === 'a') room.scores.a++;
    else if (winner === 'b') room.scores.b++;
    room.phase = 'roundover';
    room.phaseT = PVP_ROUNDOVER_MS;
    room.roundResult = {
      round: room.round,
      winner,
      draw: winner === 'draw',
      dead: { a: aDead, b: bDead },
      scores: { a: room.scores.a, b: room.scores.b },
    };
  }
  pvpBroadcast(room, false);
}

function pvpLoop(room, dt) {
  if (room.phase === 'countdown') {
    room.phaseT += dt;
    const stepN = Math.floor(room.phaseT / PVP_COUNT_STEP_MS);
    if (stepN !== room.countStep) {
      room.countStep = stepN;
      room.count = stepN < 3 ? String(3 - stepN) : 'GO!';
      pvpBroadcast(room, false);
    }
    if (room.phaseT >= PVP_COUNT_STEP_MS * 4) {
      room.phase = 'playing';
      room.acc = 0;
      room.count = '';
      room.lastT = now();
      pvpBroadcast(room, false);
    }
  } else if (room.phase === 'playing') {
    room.acc += dt;
    let guard = 0;
    while (room.phase === 'playing' && room.acc >= room.interval && guard++ < 3) {
      room.acc -= room.interval;
      pvpStep(room);
    }
  } else if (room.phase === 'roundover') {
    room.phaseT -= dt;
    if (room.phaseT <= 0) {
      if (room.scores.a >= room.target || room.scores.b >= room.target) {
        endMatch(room, room.scores.a >= room.target ? 'a' : 'b', 'score');
      } else {
        room.round++;
        pvpStartRound(room);
      }
    }
  }
}

function endMatch(room, winnerSlot, reason) {
  if (!room || room.phase === 'ended') return;
  room.phase = 'ended';
  if (room.timer) { clearInterval(room.timer); room.timer = null; }
  if (room.dcTimers) {
    for (const k of Object.keys(room.dcTimers)) clearTimeout(room.dcTimers[k]);
    room.dcTimers = {};
  }
  rooms.delete(room.id);
  userRoom.delete(room.uids.a);
  userRoom.delete(room.uids.b);

  const ua = userById(room.uids.a), ub = userById(room.uids.b);
  // 开局尚未产生任何得分（第 1 回合 0:0）就认输/掉线：视为取消对局，不计入双方战绩与场次，
  // 防止通过“邀请→接受→立即退出”批量刷胜场或给对手刷败场
  const voided = (reason === 'leave' || reason === 'disconnect') &&
    room.round === 1 && room.scores.a === 0 && room.scores.b === 0;
  if (ua && ub && !voided) {
    ua.pvpGames = (ua.pvpGames || 0) + 1;
    ub.pvpGames = (ub.pvpGames || 0) + 1;
    if (winnerSlot === 'a') { ua.pvpWins = (ua.pvpWins || 0) + 1; ub.pvpLosses = (ub.pvpLosses || 0) + 1; }
    else if (winnerSlot === 'b') { ub.pvpWins = (ub.pvpWins || 0) + 1; ua.pvpLosses = (ua.pvpLosses || 0) + 1; }
    // 联机对局时长计入双方总游玩时长
    const matchSec = Math.max(1, Math.round((now() - (room.createdAt || now())) / 1000));
    for (const u of [ua, ub]) {
      u.playSeconds = (u.playSeconds || 0) + matchSec;
      u.lastPlayAt = now();
    }
    saveDB();
  }
  for (const slot of ['a', 'b']) {
    const uid = room.uids[slot];
    const oppSlot = slot === 'a' ? 'b' : 'a';
    pushTo(uid, {
      type: 'room-end',
      roomId: room.id,
      winner: winnerSlot,
      reason: voided ? 'void' : reason,
      you: slot,
      won: !voided && winnerSlot === slot,
      scores: { you: room.scores[slot], opp: room.scores[oppSlot] },
      round: room.round,
      opponent: { id: room.uids[oppSlot], username: room.names[oppSlot] },
    });
  }
  // 房间已释放：向所有在线用户广播（好友列表与在线玩家列表中的“对局中”状态、战绩同步刷新）
  broadcastSocialAll();
}

function createRoom(ua, ub) {
  const room = {
    id: rid('r'),
    createdAt: now(),
    uids: { a: ua.id, b: ub.id },
    names: { a: ua.username, b: ub.username },
    scores: { a: 0, b: 0 },
    target: PVP_TARGET_WINS,
    round: 1,
    phase: 'countdown',
    phaseT: 0,
    count: '3',
    countStep: -1,
    interval: PVP_BASE_MS,
    acc: 0,
    lastT: now(),
    seq: 0,
    roundResult: null,
    players: {
      a: { x: 0, y: 0, dir: 'left', alive: true, cells: [], queue: [] },
      b: { x: 0, y: 0, dir: 'right', alive: true, cells: [], queue: [] },
    },
    occ: new Uint8Array(PVP_COLS * PVP_ROWS),
    pendingAdd: { a: [], b: [] },
    timer: null,
    dcTimers: {},
  };
  rooms.set(room.id, room);
  userRoom.set(ua.id, room);
  userRoom.set(ub.id, room);
  pvpStartRound(room);
  room.lastT = now();
  room.timer = setInterval(() => {
    if (!rooms.has(room.id)) return;
    const t = now();
    const dt = Math.min(150, Math.max(0, t - room.lastT));
    room.lastT = t;
    pvpLoop(room, dt);
  }, 30);
  // 双方好友列表与所有在线玩家的“对局中”状态刷新
  broadcastSocialAll();
  return room;
}

/* ---------- 邀请 ---------- */
function clearInvite(invite) {
  if (!invite) return;
  if (invite.timer) clearTimeout(invite.timer);
  invites.delete(invite.id);
}
function pendingInviteFor(uid) {
  for (const inv of invites.values()) if (inv.to === uid) return inv;
  return null;
}
function armInviteTimer(inv) {
  if (inv.timer) clearTimeout(inv.timer);
  inv.exp = now() + INVITE_TTL_MS;
  inv.timer = setTimeout(() => {
    if (!invites.has(inv.id)) return;
    clearInvite(inv);
    const f = userById(inv.from), t = userById(inv.to);
    pushTo(inv.from, { type: 'invite', status: 'expired', inviteId: inv.id, peer: t ? briefUser(t) : null });
    pushTo(inv.to, { type: 'invite', status: 'expired', inviteId: inv.id, peer: f ? briefUser(f) : null });
  }, INVITE_TTL_MS);
  if (inv.timer.unref) inv.timer.unref();
}

function createInvite(from, to) {
  for (const inv of Array.from(invites.values())) {
    if (inv.from === from.id && inv.to !== to.id) {
      clearInvite(inv);
      pushTo(inv.to, { type: 'invite', status: 'cancelled', inviteId: inv.id, peer: briefUser(from) });
    } else if ((inv.from === from.id && inv.to === to.id) || (inv.from === to.id && inv.to === from.id)) {
      clearInvite(inv);
    }
  }
  const inv = { id: rid('i'), from: from.id, to: to.id, createdAt: now(), exp: 0, timer: null };
  armInviteTimer(inv);
  invites.set(inv.id, inv);
  pushTo(to.id, { type: 'invite', status: 'incoming', invite: { id: inv.id, from: briefUser(from), exp: inv.exp } });
  pushTo(from.id, { type: 'invite', status: 'outgoing', invite: { id: inv.id, to: briefUser(to), exp: inv.exp } });
  return inv;
}

function leaderboardPayload(reqUser, limit = 50) {
  const ranked = rankedUsers();
  const top = ranked.slice(0, limit).map((u, i) => ({
    rank: i + 1,
    username: u.username,
    best: u.best || 0,
    bestRound: u.bestRound || 0,
    bestCombo: u.bestCombo || 0,
    bestDifficulty: u.bestDifficulty || 'normal',
    at: u.bestAt || null,
    isMe: !!(reqUser && reqUser.id === u.id),
  }));
  let me = null;
  let globalBest = ranked.length ? ranked[0].best : 0;
  if (reqUser) {
    me = { rank: rankOf(reqUser), best: reqUser.best || 0, username: reqUser.username };
  }
  return { top, total: ranked.length, globalBest, me, authed: !!reqUser };
}

/* ============================================================
   请求体解析
   加密模式下请求体已在 handleApi 入口统一解密（JSON.parse 后的对象存于 req._lcBody），
   这里只做统一返回，路由无需感知加密细节。
   ============================================================ */
function readJsonBody(req) {
  if (!req._lcParsed) {
    return Promise.reject(Object.assign(new Error('crypto_required'), { httpCode: 400 }));
  }
  const b = req._lcBody;
  return Promise.resolve(b && typeof b === 'object' && !Array.isArray(b) ? b : {});
}

/* ============================================================
   API 处理
   ============================================================ */
// 游玩时长上报预算：每个用户按真实流逝时间累积可计入秒数，防止脚本伪造高额时长
const playGate = new Map(); // uid -> { last, creditMs }
function consumePlaytimeBudget(uid, wantSec) {
  const t = now();
  let g = playGate.get(uid);
  if (!g) {
    g = { last: t, creditMs: PLAY_INITIAL_SLACK_SEC * 1000 };
    if (playGate.size > 5000) {
      for (const [k, v] of playGate) if (t - v.last > 3600 * 1000) playGate.delete(k);
    }
    playGate.set(uid, g);
  } else {
    const elapsed = Math.max(0, t - g.last);
    g.creditMs = Math.min(PLAY_MAX_CREDIT_MS, g.creditMs + elapsed);
    g.last = t;
  }
  const granted = Math.max(0, Math.min(wantSec, Math.floor(g.creditMs / 1000)));
  g.creditMs -= granted * 1000;
  return granted;
}

// 单机成绩票据：开局时签发，结算时校验难度、回合数、最高连胜与按公式推导的分数是否自洽，
// 并结合票据存在时长识别“瞬移式”伪造成绩
const scoreTickets = new Map(); // ticket -> { uid, diff, at }
let lastTicketSweep = 0;
function expectedSoloScore(diff, wins) {
  const mul = DIFFICULTY_MUL[diff];
  let score = 0;
  for (let r = 1; r <= wins; r++) {
    score += Math.round((100 + r * 10) * mul * (1 + 0.15 * (r - 1)));
  }
  return score;
}
function sweepScoreTickets() {
  const t = now();
  if (t - lastTicketSweep < 60 * 1000) return;
  lastTicketSweep = t;
  for (const [k, v] of scoreTickets) {
    if (t - v.at > SCORE_TICKET_TTL_MS) scoreTickets.delete(k);
  }
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method;
  req._lcPath = p;

  // 公钥下发（明文）：客户端据此协商临时会话密钥
  if (p === '/api/crypto/pub' && method === 'GET') {
    return json(res, 200, {
      ok: true,
      alg: 'x25519-xsalsa20-poly1305',
      keyId: SERVER_KEY_ID,
      publicKey: SERVER_BOX_PUB_B64,
    });
  }

  // 1) 必须携带合法 X-LC-Key（客户端临时公钥）——否则无法解密请求，直接拒绝明文访问
  const ck = deriveClientKey(req);
  if (!ck) {
    return fail(res, 400, 'crypto_required', '需要通过加密通道访问，请刷新页面后重试');
  }
  req._lcKey = ck.key;

  // 2) 解密请求：GET/HEAD 从加密头 X-LC-Auth 取令牌；其余方法从密文信封取令牌与请求体
  try {
    if (method === 'GET' || method === 'HEAD') {
      const auth = openHeader(req.headers['x-lc-auth'], ck.key);
      if (!auth || !checkFresh(auth, method, p)) {
        return fail(res, 400, 'bad_crypto', '加密认证信息无效或已过期');
      }
      req._lcToken = (typeof auth.tk === 'string' && TOKEN_RE.test(auth.tk)) ? auth.tk.toLowerCase() : null;
      req._lcBody = {};
    } else {
      const raw = await readRawBody(req, ENVELOPE_RAW_MAX);
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
      const env = parsed ? openSealed(parsed, ck.key) : null;
      if (!env || !checkFresh(env, method, p)) {
        return fail(res, 400, 'bad_crypto', '请求密文校验失败，请刷新页面后重试');
      }
      req._lcToken = (typeof env.tk === 'string' && TOKEN_RE.test(env.tk)) ? env.tk.toLowerCase() : null;
      const b = env.b;
      if (b === null || b === undefined) {
        req._lcBody = {};
      } else if (typeof b !== 'object' || Array.isArray(b)) {
        return fail(res, 400, 'bad_crypto', '请求密文格式有误');
      } else if (Buffer.byteLength(JSON.stringify(b)) > ENVELOPE_BODY_MAX) {
        return fail(res, 413, 'too_large', '请求内容过大');
      } else {
        req._lcBody = b;
      }
    }
  } catch (err) {
    if (err && err.httpCode) {
      return fail(res, err.httpCode, err.message, err.httpCode === 413 ? '请求内容过大' : '请求格式有误');
    }
    throw err;
  }
  req._lcParsed = true;

  // 鉴权查询不写库时的过期清理（每 10 分钟最多一次）
  if (now() - lastPrune > 10 * 60 * 1000) {
    lastPrune = now();
    pruneSessions();
  }

  try {
    /* ---------- SSE 事件流 ---------- */
    if (p === '/api/stream' && method === 'GET') {
      return openStream(req, res, url);
    }

    /* ---------- 注册 ---------- */
    if (p === '/api/register' && method === 'POST') {
      if (!rateLimit('reg:' + clientIp(req), 60, 10 * 60 * 1000)) {
        return fail(res, 429, 'rate_limited', '操作过于频繁，请稍后再试');
      }
      const body = await readJsonBody(req);
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';

      if (!USERNAME_RE.test(username)) {
        return fail(res, 400, 'bad_username', '昵称需为 2–16 位中英文、数字、下划线或短横线');
      }
      const pwIssue = passwordIssue(password);
      if (pwIssue) {
        return fail(res, 400, 'weak_password', pwIssue);
      }
      const uname = username.toLowerCase();
      if (db.users.some(u => u.uname === uname)) {
        return fail(res, 409, 'username_taken', '该昵称已被注册，换一个试试');
      }

      const salt = crypto.randomBytes(16).toString('hex');
      const hash = await hashPassword(password, salt);
      // 异步哈希期间可能存在并发注册同名账号，写入前再次检查
      if (db.users.some(u => u.uname === uname)) {
        return fail(res, 409, 'username_taken', '该昵称已被注册，换一个试试');
      }
      const user = {
        id: rid('u'),
        username,
        uname,
        gameId: genGameId(),
        salt,
        hash,
        createdAt: now(),
        lastLoginAt: now(),
        best: 0,
        bestRound: 0,
        bestCombo: 0,
        bestDifficulty: null,
        bestAt: 0,
        plays: 0,
        friends: [],
        pvpWins: 0,
        pvpLosses: 0,
        pvpGames: 0,
        playSeconds: 0,
        lastPlayAt: 0,
        passwordChangedAt: 0,
      };
      const token = createSession(user);
      db.users.push(user);
      saveDB();

      return json(res, 201, { user: publicUser(user), social: socialPayload(user), token }, authCookieHeaders(req, token, SESSION_TTL_MS / 1000));
    }

    /* ---------- 登录 ---------- */
    if (p === '/api/login' && method === 'POST') {
      if (!rateLimit('login:' + clientIp(req), 80, 5 * 60 * 1000)) {
        return fail(res, 429, 'rate_limited', '尝试过于频繁，请稍后再试');
      }
      const body = await readJsonBody(req);
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const user = db.users.find(u => u.uname === username.toLowerCase());
      const pw = typeof password === 'string' ? password.slice(0, 1024) : '';
      // 昵称不存在时同样执行一次 scrypt，避免通过响应耗时枚举昵称是否已注册
      const computed = await hashPassword(pw || 'x', user ? user.salt : DUMMY_SALT);
      if (!user || !password || !safeEqualHex(user.hash, computed)) {
        return fail(res, 401, 'bad_credentials', '昵称或密码错误');
      }
      user.lastLoginAt = now();
      const token = createSession(user);
      saveDB();
      return json(res, 200, { user: publicUser(user), social: socialPayload(user), token }, authCookieHeaders(req, token, SESSION_TTL_MS / 1000));
    }

    /* ---------- 退出登录 ---------- */
    if (p === '/api/logout' && method === 'POST') {
      const token = extractToken(req);
      const sess = token && db.sessions[token];
      if (sess) {
        const uid = sess.uid;
        delete db.sessions[token];
        saveDB();
        // 只断开使用该 token 的 SSE 连接（同账号其他设备的会话不受影响），
        // 否则登出后旧连接仍会收到推送并显示在线
        const live = streams.get(uid);
        if (live) {
          for (const sres of Array.from(live)) {
            if (sres._lcToken === token) { try { sres.end(); } catch (e) { /* 忽略 */ } }
          }
        }
      }
      return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(req, '', 0) });
    }

    /* ---------- 当前登录用户 ---------- */
    if (p === '/api/me' && method === 'GET') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      return json(res, 200, { user: publicUser(user), social: socialPayload(user), profile: profilePayload(user) });
    }

    /* ---------- 个人中心资料 ---------- */
    if (p === '/api/profile' && method === 'GET') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      return json(res, 200, { profile: profilePayload(user), social: socialPayload(user), user: publicUser(user) });
    }

    /* ---------- 上报单机游玩时长（秒） ---------- */
    if (p === '/api/playtime' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      if (!rateLimit('pt:' + user.id, 40, 60 * 1000)) return fail(res, 429, 'rate_limited', '操作过于频繁');
      const body = await readJsonBody(req);
      const raw = Number(body.seconds);
      if (!isFinite(raw) || raw < 0 || raw > 7200) return fail(res, 400, 'bad_seconds', '时长数据无效');
      const want = Math.min(1800, Math.floor(raw)); // 单次最多计入 30 分钟
      // 服务端预算：累计可计入时长不能超过真实流逝的时间（+ 少量初始宽限），防止脚本灌水刷总时长
      const add = consumePlaytimeBudget(user.id, want);
      if (add > 0) {
        user.playSeconds = Math.max(0, Math.floor(user.playSeconds || 0)) + add;
        user.lastPlayAt = now();
        saveDB();
      }
      return json(res, 200, { ok: true, playSeconds: Math.max(0, Math.floor(user.playSeconds || 0)) });
    }

    /* ---------- 修改口令 ---------- */
    if (p === '/api/password' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      if (!rateLimit('pw:' + user.id, 10, 10 * 60 * 1000)) return fail(res, 429, 'rate_limited', '尝试过于频繁，请稍后再试');
      const body = await readJsonBody(req);
      const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      if (!currentPassword) return fail(res, 400, 'bad_current', '请输入当前口令');
      const curComputed = await hashPassword(currentPassword.slice(0, 1024), user.salt);
      if (!safeEqualHex(user.hash, curComputed)) {
        return fail(res, 403, 'bad_current', '当前口令不正确');
      }
      // await 期间用户资料可能变化，重新取一次
      const me = userById(user.id) || user;
      const pwIssue = passwordIssue(newPassword);
      if (pwIssue) return fail(res, 400, 'weak_password', pwIssue);
      if (newPassword === currentPassword) return fail(res, 400, 'same_password', '新口令不能与当前口令相同');
      const salt = crypto.randomBytes(16).toString('hex');
      const newHash = await hashPassword(newPassword, salt);
      // 先算完新哈希再原子替换 salt/hash，避免并发登录读到“新 salt + 旧 hash”
      me.salt = salt;
      me.hash = newHash;
      user.passwordChangedAt = now();
      // 使该账号此前所有会话失效（其他设备/标签页需要重新登录），并为当前设备签发新会话
      for (const k of Object.keys(db.sessions)) {
        if (db.sessions[k] && db.sessions[k].uid === user.id) delete db.sessions[k];
      }
      const token = createSession(user);
      saveDB();
      // 断开该账号所有旧 SSE 连接：当前设备会用新 token 立即重连，其他设备不会自动恢复在线
      const liveStreams = streams.get(user.id);
      if (liveStreams) {
        for (const sres of Array.from(liveStreams)) {
          try { sres.end(); } catch (e) { /* 忽略 */ }
        }
      }
      return json(res, 200, {
        ok: true,
        token,
        user: publicUser(user),
        social: socialPayload(user),
        profile: profilePayload(user),
        message: '口令已修改，其他设备需使用新口令重新登录',
      }, authCookieHeaders(req, token, SESSION_TTL_MS / 1000));
    }

    /* ---------- 社交快照（好友 / 申请 / 战绩） ---------- */
    if (p === '/api/social' && method === 'GET') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      return json(res, 200, { social: socialPayload(user) });
    }

    /* ---------- 发送好友申请（按游戏 ID） ---------- */
    if (p === '/api/friends/request' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      if (!rateLimit('freq:' + user.id, 20, 60 * 1000)) return fail(res, 429, 'rate_limited', '操作过于频繁，请稍后再试');
      const body = await readJsonBody(req);
      const gameId = typeof body.gameId === 'string' ? body.gameId.trim() : String(body.gameId == null ? '' : body.gameId).trim();
      if (!GAME_ID_RE.test(gameId)) return fail(res, 400, 'bad_game_id', '游戏 ID 为 8 位数字');
      const target = userByGameId(gameId);
      if (!target) return fail(res, 404, 'not_found', '未找到该游戏 ID 对应的玩家');
      if (target.id === user.id) return fail(res, 400, 'self', '不能添加自己为好友');
      if ((user.friends || []).includes(target.id)) return fail(res, 409, 'already_friends', '你们已经是好友了');
      if ((user.friends || []).length >= 100) return fail(res, 400, 'friends_full', '好友数量已达上限（100）');

      // 对方已经向我发过申请 → 直接成为好友
      const reverse = db.requests.find(r => r.from === target.id && r.to === user.id);
      if (reverse) {
        if ((target.friends || []).length >= 100) return fail(res, 400, 'friends_full', '对方好友数量已达上限（100）');
        db.requests = db.requests.filter(r => r.id !== reverse.id);
        if (!user.friends.includes(target.id)) user.friends.push(target.id);
        if (!target.friends.includes(user.id)) target.friends.push(user.id);
        saveDB();
        pushSocial(user.id);
        pushSocial(target.id);
        return json(res, 200, { ok: true, status: 'accepted', friend: briefUser(target), social: socialPayload(user) });
      }
      if (db.requests.some(r => r.from === user.id && r.to === target.id)) {
        return fail(res, 409, 'already_sent', '已发送过申请，正在等待对方确认');
      }
      if (db.requests.filter(r => r.from === user.id).length >= 30) return fail(res, 400, 'too_many_pending', '待确认的申请过多，请稍后再试');
      const reqItem = { id: rid('f'), from: user.id, to: target.id, at: now() };
      db.requests.push(reqItem);
      saveDB();
      pushSocial(user.id);
      pushSocial(target.id);
      return json(res, 200, { ok: true, status: 'pending', requestId: reqItem.id, social: socialPayload(user) });
    }

    /* ---------- 处理好友申请 ---------- */
    if (p === '/api/friends/respond' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      if (!rateLimit('fresp:' + user.id, 60, 60 * 1000)) return fail(res, 429, 'rate_limited', '操作过于频繁，请稍后再试');
      const body = await readJsonBody(req);
      const rid2 = typeof body.requestId === 'string' ? body.requestId : '';
      const accept = body.accept === true;
      const reqItem = db.requests.find(r => r.id === rid2);
      if (!reqItem || reqItem.to !== user.id) return fail(res, 404, 'not_found', '申请不存在或已处理');
      const from = userById(reqItem.from);
      if (accept && from) {
        // 双方好友数量都不能超过上限（此前只校验了申请人）
        if ((user.friends || []).length >= 100 || (from.friends || []).length >= 100) {
          return fail(res, 400, 'friends_full', '好友数量已达上限（100），无法通过该申请');
        }
        db.requests = db.requests.filter(r => r.id !== reqItem.id);
        if (!user.friends.includes(from.id)) user.friends.push(from.id);
        if (!from.friends.includes(user.id)) from.friends.push(user.id);
        saveDB();
        pushSocial(user.id);
        pushSocial(from.id);
        pushTo(from.id, { type: 'notice', text: user.username + ' 通过了你的好友申请，现在可以邀请 TA 联机对战了' });
        return json(res, 200, { ok: true, status: 'accepted', friend: briefUser(from), social: socialPayload(user) });
      }
      db.requests = db.requests.filter(r => r.id !== reqItem.id);
      saveDB();
      pushSocial(user.id);
      pushSocial(from ? from.id : reqItem.from);
      if (from) pushTo(from.id, { type: 'notice', text: user.username + ' 婉拒了你的好友申请' });
      return json(res, 200, { ok: true, status: 'declined', social: socialPayload(user) });
    }

    /* ---------- 删除好友 ---------- */
    if (p === '/api/friends/remove' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      if (!rateLimit('frem:' + user.id, 30, 60 * 1000)) return fail(res, 429, 'rate_limited', '操作过于频繁，请稍后再试');
      const body = await readJsonBody(req);
      const uid = typeof body.uid === 'string' ? body.uid : '';
      const other = userById(uid);
      if (!other || !(user.friends || []).includes(uid)) return fail(res, 404, 'not_found', '对方不在你的好友列表中');
      const room = userRoom.get(user.id);
      if (room && (room.uids.a === uid || room.uids.b === uid)) return fail(res, 409, 'in_room', '正在与对方对局中，无法删除好友');
      user.friends = user.friends.filter(x => x !== uid);
      other.friends = (other.friends || []).filter(x => x !== user.id);
      db.requests = db.requests.filter(r => !((r.from === user.id && r.to === uid) || (r.from === uid && r.to === user.id)));
      saveDB();
      pushSocial(user.id);
      pushSocial(other.id);
      return json(res, 200, { ok: true, social: socialPayload(user) });
    }

    /* ---------- 发起联机邀请 ---------- */
    if (p === '/api/pvp/invite' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      if (!rateLimit('inv:' + user.id, 20, 60 * 1000)) return fail(res, 429, 'rate_limited', '发送过于频繁，请稍后再试');
      const body = await readJsonBody(req);
      const uid = typeof body.uid === 'string' ? body.uid : '';
      const target = userById(uid);
      if (!target) return fail(res, 404, 'not_found', '玩家不存在或已注销');
      if (target.id === user.id) return fail(res, 400, 'self', '不能邀请自己联机对战');
      if (userRoom.has(user.id)) return fail(res, 409, 'you_busy', '你正在对局中');
      if (userRoom.has(target.id)) return fail(res, 409, 'peer_busy', '对方正在对局中，请稍后再试');
      if (!isOnline(target.id)) return fail(res, 409, 'peer_offline', '对方不在线，等 TA 上线再邀请吧');
      const pending = pendingInviteFor(target.id);
      if (pending) {
        if (pending.from === user.id) {
          // 重复邀请同一人：沿用同一邀请续期，但限制续期次数且不再向对方重复推送弹窗，避免无限骚扰
          pending.renews = (pending.renews || 0) + 1;
          if (pending.renews > 3) {
            return fail(res, 429, 'invite_cooldown', '邀请已发出，请等待对方回应或稍后再试');
          }
          armInviteTimer(pending);
          pushTo(user.id, { type: 'invite', status: 'outgoing', invite: { id: pending.id, to: briefUser(target), exp: pending.exp } });
          return json(res, 200, { ok: true, refreshed: true, invite: { id: pending.id, to: briefUser(target), exp: pending.exp } });
        }
        return fail(res, 409, 'peer_busy', '对方正在处理其他邀请，请稍后再试');
      }
      if (pendingInviteFor(user.id)) return fail(res, 409, 'you_busy', '你还有未处理的邀请或正在等待对方回应');
      const inv = createInvite(user, target);
      return json(res, 200, { ok: true, invite: { id: inv.id, to: briefUser(target), exp: inv.exp } });
    }

    /* ---------- 取消自己发出的邀请 ---------- */
    if (p === '/api/pvp/cancel-invite' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      const body = await readJsonBody(req);
      const id = typeof body.inviteId === 'string' ? body.inviteId : '';
      const inv = invites.get(id);
      if (inv && inv.from === user.id) {
        clearInvite(inv);
        const to = userById(inv.to);
        pushTo(inv.to, { type: 'invite', status: 'cancelled', inviteId: id, peer: briefUser(user) });
        pushTo(inv.from, { type: 'invite', status: 'cancelled', inviteId: id, peer: to ? briefUser(to) : null });
      }
      return json(res, 200, { ok: true });
    }

    /* ---------- 接受 / 拒绝联机邀请 ---------- */
    if (p === '/api/pvp/respond' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      if (!rateLimit('pvpans:' + user.id, 60, 60 * 1000)) return fail(res, 429, 'rate_limited', '操作过于频繁，请稍后再试');
      const body = await readJsonBody(req);
      const id = typeof body.inviteId === 'string' ? body.inviteId : '';
      const accept = body.accept === true;
      const inv = invites.get(id);
      if (!inv || inv.to !== user.id) return fail(res, 404, 'not_found', '邀请已失效');
      const from = userById(inv.from);
      clearInvite(inv);
      if (!from) return fail(res, 404, 'not_found', '邀请已失效');
      if (!accept) {
        pushTo(from.id, { type: 'invite', status: 'declined', inviteId: id, peer: briefUser(user) });
        return json(res, 200, { ok: true, status: 'declined' });
      }
      if (userRoom.has(user.id) || userRoom.has(from.id)) {
        pushTo(from.id, { type: 'invite', status: 'failed', inviteId: id, peer: briefUser(user), message: '对局创建失败，对方可能已进入其他对局' });
        return fail(res, 409, 'busy', '对局创建失败，对方可能已进入其他对局');
      }
      const room = createRoom(from, user);
      return json(res, 200, { ok: true, status: 'accepted', roomId: room.id });
    }

    /* ---------- 对局中输入方向 ---------- */
    if (p === '/api/pvp/input' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      if (!rateLimit('pin:' + user.id, 200, 10 * 1000)) return fail(res, 429, 'rate_limited', '操作过于频繁');
      const body = await readJsonBody(req);
      const dir = typeof body.dir === 'string' ? body.dir : '';
      const room = userRoom.get(user.id);
      if (!room) return fail(res, 409, 'no_room', '当前不在对局中');
      // 用 hasOwnProperty 校验：避免 dir='__proto__' / 'constructor' 等命中原型链上的真值而污染方向状态
      if (!Object.prototype.hasOwnProperty.call(PVP_DIRS, dir)) return fail(res, 400, 'bad_dir', '方向无效');
      const slot = room.uids.a === user.id ? 'a' : 'b';
      if (room.phase !== 'playing' && room.phase !== 'countdown') return json(res, 200, { ok: false, queued: false });
      const p = room.players[slot];
      const base = p.queue.length ? p.queue[p.queue.length - 1] : p.dir;
      if (dir === base || dir === PVP_OPP[base]) return json(res, 200, { ok: true, queued: false });
      if (p.queue.length >= 2) p.queue.shift();
      p.queue.push(dir);
      return json(res, 200, { ok: true, queued: true });
    }

    /* ---------- 退出 / 认输 ---------- */
    if (p === '/api/pvp/leave' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录');
      if (!rateLimit('leave:' + user.id, 20, 60 * 1000)) return fail(res, 429, 'rate_limited', '操作过于频繁，请稍后再试');
      const room = userRoom.get(user.id);
      if (room && room.phase !== 'ended') {
        const slot = room.uids.a === user.id ? 'a' : 'b';
        endMatch(room, slot === 'a' ? 'b' : 'a', 'leave');
      }
      return json(res, 200, { ok: true });
    }

    /* ---------- 排行榜（公开可看） ---------- */
    if (p === '/api/leaderboard' && method === 'GET') {
      const user = currentUser(req, url);
      const limitRaw = parseInt(url.searchParams.get('limit') || '50', 10);
      const limit = Math.min(100, Math.max(1, isNaN(limitRaw) ? 50 : limitRaw));
      return json(res, 200, leaderboardPayload(user, limit));
    }

    /* ---------- 开始一局单机挑战：签发成绩校验票据 ---------- */
    if (p === '/api/score/start' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录后再开始游戏');
      if (!rateLimit('ticket:' + user.id, 40, 60 * 1000)) {
        return fail(res, 429, 'rate_limited', '操作过于频繁，请稍后再试');
      }
      const body = await readJsonBody(req);
      const difficulty = typeof body.difficulty === 'string' ? body.difficulty : '';
      if (!DIFFICULTIES.has(difficulty)) return fail(res, 400, 'bad_difficulty', '难度无效');
      sweepScoreTickets();
      // 每个用户最多保留 5 张未使用票据，超出时丢弃最旧的
      let mine = 0, oldestKey = null, oldestAt = Infinity;
      for (const [k, v] of scoreTickets) {
        if (v.uid !== user.id) continue;
        mine++;
        if (v.at < oldestAt) { oldestAt = v.at; oldestKey = k; }
      }
      if (mine >= 5 && oldestKey) scoreTickets.delete(oldestKey);
      const ticket = crypto.randomBytes(16).toString('hex');
      scoreTickets.set(ticket, { uid: user.id, diff: difficulty, at: now() });
      return json(res, 200, { ok: true, ticket, exp: now() + SCORE_TICKET_TTL_MS });
    }

    /* ---------- 提交一局成绩（必须登录 + 开局票据 + 成绩自洽校验） ---------- */
    if (p === '/api/score' && method === 'POST') {
      const user = currentUser(req, url);
      if (!user) return fail(res, 401, 'unauthorized', '请先登录后再提交成绩');
      if (!rateLimit('score:' + user.id, 40, 60 * 1000)) {
        return fail(res, 429, 'rate_limited', '提交过于频繁，请稍后再试');
      }
      const body = await readJsonBody(req);
      const score = Number(body.score);
      const round = Number(body.round);
      const maxCombo = Number(body.maxCombo);
      const difficulty = typeof body.difficulty === 'string' ? body.difficulty : 'normal';
      const ticketId = typeof body.ticket === 'string' ? body.ticket : '';

      if (!DIFFICULTIES.has(difficulty)) {
        return fail(res, 400, 'bad_score', '成绩数据无效');
      }
      if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE) {
        return fail(res, 400, 'bad_score', '成绩数据无效');
      }
      if (!Number.isInteger(round) || round < 1 || round > MAX_ROUND) {
        return fail(res, 400, 'bad_score', '成绩数据无效');
      }
      if (!Number.isInteger(maxCombo) || maxCombo < 0) {
        return fail(res, 400, 'bad_score', '成绩数据无效');
      }

      // 1) 必须持有本局开局时签发的有效票据（一次性使用）
      const tk = /^[a-f0-9]{32}$/.test(ticketId) ? scoreTickets.get(ticketId) : null;
      if (!tk || tk.uid !== user.id) {
        return fail(res, 400, 'score_ticket', '成绩校验失败，请返回主菜单重新开始一局');
      }
      scoreTickets.delete(ticketId);
      if (tk.diff !== difficulty) {
        return fail(res, 400, 'score_ticket', '成绩校验失败：难度与开局不一致');
      }

      // 2) 成绩必须与玩法规则完全自洽：
      //    每赢一回合 round+1、连胜 combo+1（平局不计），故结算时 胜场数 = round - 1，且 maxCombo 恒等于胜场数；
      //    每回合得分 = round((100 + round*10) * 难度系数 * (1 + 0.15*(round-1)))，因此总分唯一确定
      const wins = round - 1;
      if (maxCombo !== wins) {
        return fail(res, 400, 'bad_score', '成绩数据无效');
      }
      const expected = expectedSoloScore(difficulty, wins);
      if (expected > MAX_SCORE || score !== expected) {
        return fail(res, 400, 'bad_score', '成绩数据无效');
      }

      // 3) 用时下限：每完成一回合至少经过一个倒计时周期，识别“开局即上传高分”的脚本
      const elapsed = now() - tk.at;
      const minMs = Math.max(0, wins * MIN_ROUND_MS - 400);
      if (elapsed < minMs) {
        return fail(res, 400, 'score_speed', '成绩校验未通过：本局用时异常');
      }

      const prevBest = user.best || 0;
      const isNewBest = score > prevBest;
      if (isNewBest) {
        user.best = score;
        user.bestRound = round;
        user.bestCombo = maxCombo;
        user.bestDifficulty = difficulty;
        user.bestAt = now();
      }
      user.plays = (user.plays || 0) + 1;
      saveDB();

      const ranked = rankedUsers();
      return json(res, 200, {
        best: user.best || 0,
        isNewBest,
        rank: rankOf(user),
        globalBest: ranked.length ? ranked[0].best : 0,
        total: ranked.length,
        user: publicUser(user),
      });
    }

    return fail(res, 404, 'not_found', '接口不存在');
  } catch (err) {
    if (err && err.httpCode) {
      const msg = err.httpCode === 413 ? '请求内容过大' : (err.httpCode === 415 ? '请求格式不支持（需 application/json）' : '请求格式有误');
      return fail(res, err.httpCode, err.message, msg);
    }
    console.error('[api error]', err);
    return fail(res, 500, 'server_error', '服务器开小差了，请稍后再试');
  }
}
let lastPrune = 0;

/* ============================================================
   静态文件
   ============================================================ */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function plain(res, status, text) {
  res.writeHead(status, securityHeaders(res.req, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  }));
  res.end(text);
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return plain(res, 405, 'Method Not Allowed');
  }
  let rel = pathname;
  if (rel === '/') rel = '/index.html';
  else if (rel === '/sunset') rel = '/sunset.html';
  else if (rel === '/classic') rel = '/index.html';
  try { rel = decodeURIComponent(rel); } catch (e) { rel = '/index.html'; }
  if (rel.includes('\0')) rel = '/index.html';

  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) {
    return plain(res, 403, 'Forbidden');
  }

  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      return plain(res, 404, '404 Not Found');
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const headers = securityHeaders(req, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    if (path.basename(file) === 'sw.js') headers['Service-Worker-Allowed'] = '/';
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file);
    stream.on('error', () => { try { res.destroy(); } catch (e) { /* 忽略 */ } });
    res.on('close', () => { try { stream.destroy(); } catch (e) { /* 忽略 */ } });
    stream.pipe(res);
  });
}

/* ============================================================
   启动
   ============================================================ */
loadDB();

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) {
    res.writeHead(400, securityHeaders(req, { 'Content-Type': 'text/plain; charset=utf-8' }));
    return res.end('Bad Request');
  }
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((err) => {
      console.error('[fatal]', err);
      if (!res.headersSent) fail(res, 500, 'server_error', '服务器开小差了，请稍后再试');
      else res.end();
    });
    return;
  }
  serveStatic(req, res, url.pathname);
});
// 收紧慢速请求（Slowloris）窗口；SSE 响应流不受影响
server.headersTimeout = 20000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 65000;
server.maxHeadersCount = 100;

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error('端口 ' + PORT + ' 已被占用，请关闭占用程序，或用 PORT=3001 node server.js 换一个端口');
  } else {
    console.error('服务启动失败：', err && err.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('LIGHTCYCLES 霓虹光轮 已启动');
  console.log('  极光霓虹版: http://localhost:' + PORT + '/');
  console.log('  落日霓虹版: http://localhost:' + PORT + '/sunset.html');
  console.log('  数据文件  : ' + DB_FILE);
});

/* ============================================================
   优雅关闭（容器 docker stop / docker compose down / Ctrl+C）
   - 收到 SIGTERM / SIGINT 后停止接收新连接，主动结束所有 SSE 长连接
     （否则长连接会拖到超时被强杀），同步落盘数据后退出；
   - 数据每次变更本就原子写盘，这里再兜底保存一次，保证容器停机不丢数据。
   ============================================================ */
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('收到 ' + signal + '，正在关闭服务…');
  try { saveDB(); } catch (e) { console.error('保存数据失败：', e && e.message); }
  for (const set of streams.values()) {
    for (const sres of set) { try { sres.end(); } catch (e) { /* 忽略 */ } }
  }
  streams.clear();
  // 兜底：仍有未断开的 keep-alive 连接时 3 秒后强制收尾
  const force = setTimeout(() => {
    try { if (typeof server.closeAllConnections === 'function') server.closeAllConnections(); } catch (e) { /* 忽略 */ }
    process.exit(0);
  }, 3000);
  if (force.unref) force.unref();
  server.close(() => {
    clearTimeout(force);
    console.log('服务已安全关闭');
    process.exit(0);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
