/*
 * LIGHTCYCLES 霓虹光轮 · 共享游戏前端
 * 同一份引擎驱动两套主题（极光霓虹 / 落日霓虹），主题差异全部由 CSS + THEME 配置承担。
 * 功能：光轨对决 / 四档 AI / 连击计分 / 注册登录（Cookie + Bearer Token）/ 排行榜 / 移动端触控
 */
(() => {
'use strict';

/* ============================================================
   0. 主题与配置
   ============================================================ */
const THEME = window.LC_THEME === 'sunset' ? 'sunset' : 'classic';
const OTHER_PAGE = THEME === 'sunset' ? 'index.html' : 'sunset.html';
const OTHER_NAME = THEME === 'sunset' ? '极光霓虹' : '落日霓虹';

const PALETTES = {
  classic: {
    player: { main: '#38e1ff', core: '#d6fbff', glow: 'rgba(56,225,255,' },
    enemy:  { main: '#ff4d8d', core: '#ffe1ec', glow: 'rgba(255,77,141,' },
    gold: '#ffd166',
    draw: '#cfe9ff',
  },
  sunset: {
    player: { main: '#ffd23f', core: '#fff7d1', glow: 'rgba(255,210,63,' },
    enemy:  { main: '#ff4fd8', core: '#ffd9f7', glow: 'rgba(255,79,216,' },
    gold: '#ffe066',
    draw: '#ffd6f6',
  },
};
const PAL = PALETTES[THEME];

const COLS = 40;
const ROWS = 30;
const COUNT_STEP = 0.42;
const MASTER_VOL = 0.6;

const DIFF = {
  easy:   { name: '简单', base: 132, decay: 0.955, min: 54, err: 0.30,  cap: 130,  mul: 1.0,  desc: 'AI 反应迟缓，适合熟悉操作节奏' },
  normal: { name: '普通', base: 106, decay: 0.955, min: 48, err: 0.12,  cap: 320,  mul: 1.25, desc: '旗鼓相当的对手，标准街机体验' },
  hard:   { name: '困难', base: 88,  decay: 0.955, min: 44, err: 0.035, cap: 900,  mul: 1.6,  desc: 'AI 算路深远，留给你的空间不多' },
  master: { name: '大师', base: 74,  decay: 0.955, min: 40, err: 0,     cap: 1600, mul: 2.1,  desc: '极限速度与绝对算力，慎入' },
};

const DIRS = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const OPP  = { up: 'down', down: 'up', left: 'right', right: 'left' };
const LEFT_OF  = { up: 'left', left: 'down', down: 'right', right: 'up' };
const RIGHT_OF = { up: 'right', right: 'down', down: 'left', left: 'up' };

const S = { AUTH: 'auth', MENU: 'menu', COUNTDOWN: 'countdown', PLAYING: 'playing', PAUSED: 'paused', ROUNDOVER: 'roundover', GAMEOVER: 'gameover' };
const FONT = '"Bahnschrift","DIN Alternate","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif';

const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
const rand = (a, b) => a + Math.random() * (b - a);
const idx = (x, y) => y * COLS + x;
const inBounds = (x, y) => x >= 0 && x < COLS && y >= 0 && y < ROWS;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const LS_TOKEN = 'lightcycles.token.v2';
const LS_DIFF = 'lightcycles.diff.v1';
const LS_MUTE = 'lightcycles.mute.v1';
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
};

/* ============================================================
   1. DOM 引用与 UI 骨架
   ============================================================ */
const app = $('app');
const canvas = $('game');
const ctx = canvas.getContext('2d');
const trail = document.createElement('canvas');
const tctx = trail.getContext('2d');

let overlay, cdEl, cdNum, elScore, elBest, elRound, elSpeed, elCombo, comboBox, btnSound, btnPause, btnBoard, userChip, userAvatar, userName, dpad;
let isTouch = false;

function buildShell() {
  app.insertAdjacentHTML('beforeend', [
    '<header id="hud">',
      '<div class="hud-left">',
        '<div class="stat"><span class="label">SCORE</span><span class="value" id="hud-score">0</span></div>',
        '<div class="stat combo" id="combo-box"><span class="label">COMBO</span><span class="value" id="hud-combo">×0</span></div>',
      '</div>',
      '<div class="hud-center">',
        '<div class="round-pill"><span>ROUND</span><b id="hud-round">01</b></div>',
        '<div class="speed-meter"><span>SPEED</span><div class="bar"><i id="hud-speed"></i></div></div>',
      '</div>',
      '<div class="hud-right">',
        '<div class="user-chip" id="user-chip" title="当前玩家"><i id="user-avatar">?</i><b id="user-name">—</b></div>',
        '<div class="stat"><span class="label">BEST</span><span class="value" id="hud-best">0</span></div>',
        '<button class="icon-btn" id="btn-board" type="button" aria-label="排行榜" title="排行榜">',
          '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">',
            '<path d="M7.5 4h9v4.2a4.5 4.5 0 0 1-9 0V4z"/>',
            '<path d="M7.5 5.5H4.5v1.8a3 3 0 0 0 3 3M16.5 5.5h3v1.8a3 3 0 0 1-3 3"/>',
            '<path d="M12 13v3.5M9 20h6M10 16.5h4V20h-4z"/>',
          '</svg>',
        '</button>',
        '<button class="icon-btn" id="btn-sound" type="button" aria-label="音效开关" title="音效 (M)">',
          '<svg class="icon-on" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">',
            '<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4z" fill="currentColor" stroke="none"/>',
            '<path d="M15.5 9a4.2 4.2 0 0 1 0 6"/>',
            '<path d="M18.2 6.5a8 8 0 0 1 0 11"/>',
          '</svg>',
          '<svg class="icon-off" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">',
            '<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4z" fill="currentColor" stroke="none"/>',
            '<path d="M16 9.5l5 5M21 9.5l-5 5"/>',
          '</svg>',
        '</button>',
        '<button class="icon-btn" id="btn-pause" type="button" aria-label="暂停" title="暂停 (空格)">',
          '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 5.5v13M15 5.5v13"/></svg>',
        '</button>',
      '</div>',
    '</header>',
    '<div id="pvp-hud" aria-hidden="true">',
      '<div class="pvp-side you"><span class="pvp-tag">你</span><b id="pvp-you-name">—</b><span class="pvp-pips" id="pvp-you-pips"></span></div>',
      '<div class="pvp-mid"><div class="pvp-sc"><b id="pvp-you-score">0</b><i class="pvp-colon">:</i><b id="pvp-opp-score">0</b></div><em id="pvp-round">第 1 回合 · 先胜 3 局</em></div>',
      '<div class="pvp-side opp"><span class="pvp-pips" id="pvp-opp-pips"></span><b id="pvp-opp-name">对手</b><span class="pvp-tag">对手</span><button class="pvp-leave" id="btn-pvp-leave" type="button" title="认输退出对局">退出</button></div>',
    '</div>',
    '<div class="pvp-conn" id="pvp-conn" role="status"></div>',
    '<div id="dpad" aria-hidden="true">',
      '<button class="dpad-btn up" data-dir="up" aria-label="向上"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 5.5l7.5 11h-15z" fill="currentColor"/></svg></button>',
      '<button class="dpad-btn left" data-dir="left" aria-label="向左"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 5.5l7.5 11h-15z" fill="currentColor"/></svg></button>',
      '<button class="dpad-btn down" data-dir="down" aria-label="向下"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 5.5l7.5 11h-15z" fill="currentColor"/></svg></button>',
      '<button class="dpad-btn right" data-dir="right" aria-label="向右"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 5.5l7.5 11h-15z" fill="currentColor"/></svg></button>',
    '</div>',
    '<div id="countdown"><span id="countdown-num"></span></div>',
    '<div id="overlay"></div>',
  ].join(''));

  overlay = $('overlay');
  cdEl = $('countdown');
  cdNum = $('countdown-num');
  elScore = $('hud-score');
  elBest = $('hud-best');
  elRound = $('hud-round');
  elSpeed = $('hud-speed');
  elCombo = $('hud-combo');
  comboBox = $('combo-box');
  btnSound = $('btn-sound');
  btnPause = $('btn-pause');
  btnBoard = $('btn-board');
  userChip = $('user-chip');
  userAvatar = $('user-avatar');
  userName = $('user-name');
  dpad = $('dpad');
}

/* ============================================================
   2. 音效（WebAudio 合成）
   ============================================================ */
const Sound = {
  ac: null, master: null, bgm: null, muted: false, bgmTimer: null, bgmStep: 0,

  init() {
    if (this.ac) { this.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ac = new AC();
      this.master = this.ac.createGain();
      this.master.gain.value = this.muted ? 0 : MASTER_VOL;
      this.master.connect(this.ac.destination);
      this.bgm = this.ac.createGain();
      this.bgm.gain.value = 0;
      this.bgm.connect(this.master);
    } catch (e) { this.ac = null; }
  },
  resume() { if (this.ac && this.ac.state === 'suspended') this.ac.resume().catch(() => {}); },
  setMuted(m) {
    this.muted = m;
    if (this.master && this.ac) this.master.gain.setTargetAtTime(m ? 0 : MASTER_VOL, this.ac.currentTime, 0.03);
  },

  tone(dest, freq, dur, type = 'square', vol = 0.1, slide = 0, delay = 0, lowpass = 0) {
    if (!this.ac || !dest) return;
    const t0 = this.ac.currentTime + delay;
    const o = this.ac.createOscillator();
    const g = this.ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let head = o;
    if (lowpass) {
      const f = this.ac.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(lowpass, t0);
      f.frequency.exponentialRampToValueAtTime(Math.max(70, lowpass * 0.45), t0 + dur);
      o.connect(f); head = f;
    }
    head.connect(g); g.connect(dest);
    o.start(t0); o.stop(t0 + dur + 0.04);
  },

  noise(dur, vol, f0, f1, dest) {
    if (!this.ac) return;
    const d = dest || this.master;
    const t0 = this.ac.currentTime;
    const len = Math.max(1, Math.floor(this.ac.sampleRate * dur));
    const buf = this.ac.createBuffer(1, len, this.ac.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ac.createBufferSource(); src.buffer = buf;
    const f = this.ac.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(f0, t0);
    f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(d);
    src.start(t0);
  },

  hat(dest, vol) {
    if (!this.ac) return;
    const t0 = this.ac.currentTime;
    const len = Math.max(1, Math.floor(this.ac.sampleRate * 0.035));
    const buf = this.ac.createBuffer(1, len, this.ac.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ac.createBufferSource(); src.buffer = buf;
    const f = this.ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 6500;
    const g = this.ac.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.035);
    src.connect(f); f.connect(g); g.connect(dest);
    src.start(t0);
  },

  turn()  { this.tone(this.master, 720, 0.05, 'triangle', 0.05, 0.65); },
  ui()    { this.tone(this.master, 540, 0.06, 'sine', 0.07, 1.3); },
  error() { this.tone(this.master, 200, 0.14, 'sawtooth', 0.08, 0.75, 0, 600); },
  success() {
    this.tone(this.master, 587.33, 0.1, 'triangle', 0.08);
    this.tone(this.master, 880, 0.16, 'triangle', 0.09, 0, 0.09);
  },
  count(final) { this.tone(this.master, final ? 880 : 440, final ? 0.22 : 0.1, 'triangle', final ? 0.1 : 0.07); },
  crash() {
    this.noise(0.55, 0.4, 1400, 110);
    this.tone(this.master, 170, 0.55, 'sawtooth', 0.24, 0.22);
  },
  win() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
      this.tone(this.master, f, 0.18, 'triangle', 0.09, 0, 0.16 + i * 0.07));
  },
  lose() {
    [392, 311.13, 233.08, 174.61].forEach((f, i) =>
      this.tone(this.master, f, 0.3, 'sawtooth', 0.075, 0.98, 0.12 + i * 0.13, 520));
  },
  draw() {
    [330, 330].forEach((f, i) => this.tone(this.master, f, 0.16, 'triangle', 0.08, 0.9, 0.1 + i * 0.16));
  },

  startBgm() {
    if (!this.ac || this.bgmTimer) return;
    this.bgm.gain.cancelScheduledValues(this.ac.currentTime);
    this.bgm.gain.setTargetAtTime(0.85, this.ac.currentTime, 0.5);
    this.bgmStep = 0;
    this.bgmTimer = setInterval(() => this.bgmTick(), 180);
  },
  bgmTick() {
    if (!this.ac || this.muted) { this.bgmStep++; return; }
    const s = this.bgmStep++ % 16;
    const bass = [55, 0, 0, 0, 82.41, 0, 0, 0, 65.41, 0, 0, 0, 98, 0, 73.42, 0];
    const arp  = [440, 0, 0, 0, 659.25, 0, 0, 0, 523.25, 0, 0, 0, 587.33, 0, 0, 0];
    if (bass[s]) this.tone(this.bgm, bass[s], 0.36, 'sawtooth', 0.085, 0, 0, 330);
    if (arp[s])  this.tone(this.bgm, arp[s], 0.28, 'triangle', 0.035, 0, 0);
    if (s % 2 === 0) this.hat(this.bgm, s % 4 === 0 ? 0.02 : 0.01);
  },
  stopBgm() {
    if (this.bgmTimer) { clearInterval(this.bgmTimer); this.bgmTimer = null; }
    if (this.bgm && this.ac) this.bgm.gain.setTargetAtTime(0, this.ac.currentTime, 0.15);
  },
};

/* ============================================================
   3. 游戏数据
   ============================================================ */
const G = {
  score: 0, best: 0, rank: null, round: 1, combo: 0, maxCombo: 0, newRecord: false,
  diff: 'normal',
  interval: 100, acc: 0,
  phaseT: 0, countStep: -1, result: null, prevState: null, roundGain: 0,
  shake: 0, flash: 0, clock: 0,
  panelMode: null, boardReturn: 'menu',
  syncState: 'idle', syncError: '',
  mode: 'solo', friendsReturn: 'menu', friendsNote: '', friendsMsg: null,
  onlineReturn: 'menu', onlineNote: '', onlineMsg: null, profileReturn: 'menu', profileNote: '',
  playAcc: 0,
};

const Auth = { user: null, token: null };

// 社交状态（好友 / 申请 / 联机战绩 / 在线玩家），由 /api/me 与 SSE 推送维护
const Social = { gameId: '', friends: [], incoming: [], outgoing: [], online: [], stats: { wins: 0, losses: 0, games: 0 } };

// 联机对战状态（服务端权威，客户端只负责渲染与上报输入）
const PVP = {
  active: false, roomId: null, you: 'a', phase: '', names: { a: '', b: '' }, round: 1, target: 3,
  scores: { a: 0, b: 0 }, oppId: '', oppName: '',
  lastCount: null, lastPhase: '', lastResultRound: 0,
  invite: null, incoming: null, inviteReturn: null, waitReturn: null,
  streamReady: false, streamTag: 0, streamAbort: null, reconnectTimer: null, result: null, clockTimer: null,
};
let pvpInputChain = Promise.resolve();
let pvpLastInput = { d: '', t: 0 };
const PVP_TARGET_WINS = 3;

const occ = new Uint8Array(COLS * ROWS);
const player = { x: 0, y: 0, dir: 'left', cells: [], queue: [], alive: false };
const enemy  = { x: 0, y: 0, dir: 'right', cells: [], alive: false };
const particles = [];
const floats = [];

let W = 0, H = 0, DPR = 1, CELL = 20, OX = 0, OY = 0;
let state = S.AUTH;
let lastComboShown = -1;
let authMode = 'login';
let lastT = performance.now();

// 落日版星空（固定随机种子，位置按屏幕比例）
const STARS = [];
for (let i = 0; i < 70; i++) {
  STARS.push({ x: Math.random(), y: Math.random() * 0.55, r: rand(0.6, 1.9), tw: rand(0.4, 1.8), ph: rand(0, 6.28) });
}

/* ============================================================
   3.8 端到端加密通道（X25519 + XSalsa20-Poly1305，tweetnacl 纯 JS）
   - 每次页面加载生成临时密钥对，与 GET /api/crypto/pub 下发的服务器公钥协商会话密钥 K；
   - 请求体 / 响应体 / SSE 帧全部用 K 做认证加密；会话 token 只出现在密文信封或加密头里，
     不再通过明文 Authorization / Cookie 传输；
   - 仅提升抓包、重放与被动窃听的攻击成本；防御主动中间人（篡改下发的脚本）仍需 HTTPS。
   ============================================================ */
const LC_CRYPTO = (() => {
  let state = null;
  let pending = null;
  const te = new TextEncoder();
  const td = new TextDecoder();
  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function unb64(str) {
    const s = atob(str);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function randHex(n) {
    const b = nacl.randomBytes(n);
    let s = '';
    for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
    return s;
  }
  function init() {
    if (state) return Promise.resolve(state);
    if (pending) return pending;
    pending = (async () => {
      if (typeof nacl === 'undefined' || !nacl.box || !nacl.secretbox || !nacl.randomBytes) {
        throw new Error('安全加密组件未加载，请刷新页面后重试');
      }
      const res = await fetch('/api/crypto/pub', { method: 'GET', cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) throw new Error('安全通道协商失败，请稍后重试');
      const info = await res.json();
      const serverPub = info && typeof info.publicKey === 'string' ? unb64(info.publicKey) : null;
      if (!serverPub || serverPub.length !== 32) throw new Error('安全通道协商失败，请稍后重试');
      const kp = nacl.box.keyPair();
      const key = nacl.box.before(serverPub, kp.secretKey);
      state = { key, pubB64: b64(kp.publicKey) };
      return state;
    })();
    pending.catch(() => { pending = null; });
    return pending;
  }
  // 请求体密文信封：{__lc:1, n, d}
  function requestBody(c, method, pkey, body, token) {
    const env = { v: 1, m: method, p: pkey, t: Date.now(), rid: randHex(12), tk: token || null, b: body === undefined ? null : body };
    const nonce = nacl.randomBytes(24);
    const cipher = nacl.secretbox(te.encode(JSON.stringify(env)), nonce, c.key);
    return { __lc: 1, n: b64(nonce), d: b64(cipher) };
  }
  // GET / HEAD 的加密认证头：base64(nonce24 || cipher)
  function authHeader(c, method, pkey, token) {
    const env = { v: 1, m: method, p: pkey, t: Date.now(), rid: randHex(12), tk: token || null };
    const nonce = nacl.randomBytes(24);
    const cipher = nacl.secretbox(te.encode(JSON.stringify(env)), nonce, c.key);
    const all = new Uint8Array(24 + cipher.length);
    all.set(nonce, 0);
    all.set(cipher, 24);
    return b64(all);
  }
  // 解密响应体 / SSE 帧
  function openEnvelope(c, env) {
    if (!env || env.__lc !== 1 || typeof env.n !== 'string' || typeof env.d !== 'string') return null;
    try {
      const nonce = unb64(env.n);
      const cipher = unb64(env.d);
      if (nonce.length !== 24 || cipher.length < 16) return null;
      const msg = nacl.secretbox.open(cipher, nonce, c.key);
      if (!msg) return null;
      return JSON.parse(td.decode(msg));
    } catch (e) { return null; }
  }
  return {
    init,
    requestBody,
    authHeader,
    openEnvelope,
    get state() { return state; },
  };
})();

/* ============================================================
   4. API（加密通道：请求体/响应体均为密文信封，令牌只随密文传输）
   ============================================================ */
async function api(pathname, opts) {
  opts = opts || {};
  const method = opts.method || 'GET';
  const pkey = String(pathname).split('?')[0];
  let c;
  try {
    c = LC_CRYPTO.state || await LC_CRYPTO.init();
  } catch (e) {
    const err = new Error(navigator.onLine === false ? '当前处于离线状态，请连接网络后重试' : ((e && e.message) || '安全通道初始化失败，请刷新页面重试'));
    err.status = 0; err.code = 'crypto';
    throw err;
  }
  const headers = { 'X-LC-Key': c.pubB64 };
  let body;
  if (method === 'GET' || method === 'HEAD') {
    headers['X-LC-Auth'] = LC_CRYPTO.authHeader(c, method, pkey, Auth.token);
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(LC_CRYPTO.requestBody(c, method, pkey, opts.body, Auth.token));
  }
  let res;
  try {
    res = await fetch(pathname, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body,
      keepalive: !!opts.keepalive,
    });
  } catch (e) {
    const err = new Error(navigator.onLine === false ? '当前处于离线状态，请连接网络后重试' : '无法连接服务器，请确认服务已启动');
    err.status = 0; err.code = 'network';
    throw err;
  }
  let raw = null;
  try { raw = await res.json(); } catch (e) {}
  let data = raw;
  if (raw && raw.__lc === 1) {
    const payload = LC_CRYPTO.openEnvelope(c, raw);
    if (!payload || payload.m !== method || payload.p !== pkey || payload.d === undefined) {
      const err = new Error('安全通道响应校验失败，请刷新页面后重试');
      err.status = 0; err.code = 'crypto';
      throw err;
    }
    data = payload.d;
  }
  if (!res.ok) {
    const err = new Error((data && data.message) || ('请求失败（' + res.status + '）'));
    err.status = res.status;
    err.code = data && data.error;
    throw err;
  }
  return data || {};
}

/* ============================================================
   5. 布局
   ============================================================ */
function layout() {
  const r = app.getBoundingClientRect();
  W = Math.max(320, r.width);
  H = Math.max(240, r.height);
  DPR = Math.min(window.devicePixelRatio || 1, 2);

  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  trail.width = canvas.width;
  trail.height = canvas.height;

  const landscape = W > H;
  let padTop, padBottom, padX;
  if (isTouch && landscape) { padTop = 60; padBottom = 12; padX = 12; }
  else if (isTouch) { padTop = 116; padBottom = 140; padX = 10; }
  else { padTop = W < 700 ? 116 : 96; padBottom = 56; padX = 28; }

  const availW = W - padX * 2;
  const availH = H - padTop - padBottom;
  CELL = Math.max(5, Math.floor(Math.min(availW / COLS, availH / ROWS)));
  OX = Math.floor((W - COLS * CELL) / 2);
  OY = Math.floor(padTop + (availH - ROWS * CELL) / 2);

  tctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  tctx.clearRect(0, 0, W, H);
  for (const c of player.cells) stampCell(c.x, c.y, PAL.player);
  for (const c of enemy.cells) stampCell(c.x, c.y, PAL.enemy);
}

/* ============================================================
   6. 渲染辅助
   ============================================================ */
function rr(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function stampCell(x, y, pal) {
  const px = OX + x * CELL;
  const py = OY + y * CELL;
  const gap = Math.max(0.5, CELL * 0.07);
  const s = CELL - gap * 2;
  const r = Math.max(1.5, CELL * 0.22);
  const blurK = CELL < 14 ? 0.75 : 1.1;

  tctx.save();
  tctx.shadowColor = pal.main;
  tctx.shadowBlur = CELL * blurK;
  tctx.fillStyle = pal.glow + '0.8)';
  rr(tctx, px + gap, py + gap, s, s, r);
  tctx.fill();

  tctx.shadowBlur = CELL * 0.3;
  tctx.fillStyle = pal.main;
  rr(tctx, px + gap, py + gap, s, s, r);
  tctx.fill();

  tctx.shadowBlur = 0;
  tctx.fillStyle = pal.core;
  const ins = Math.max(1.1, CELL * 0.27);
  rr(tctx, px + ins, py + ins, CELL - ins * 2, CELL - ins * 2, r * 0.6);
  tctx.fill();
  tctx.restore();
}

function glow(cx, cy, r, rgb, a) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, 'rgba(' + rgb + ',' + a + ')');
  g.addColorStop(1, 'rgba(' + rgb + ',0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
}

function cornerMark(x, y, dx, dy, len) {
  ctx.beginPath();
  ctx.moveTo(x + dx * len, y);
  ctx.lineTo(x, y);
  ctx.lineTo(x, y + dy * len);
  ctx.stroke();
}

function drawGridLines(gw, gh, thin, thick) {
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= COLS; x++) { const px = OX + x * CELL + 0.5; ctx.moveTo(px, OY); ctx.lineTo(px, OY + gh); }
  for (let y = 0; y <= ROWS; y++) { const py = OY + y * CELL + 0.5; ctx.moveTo(OX, py); ctx.lineTo(OX + gw, py); }
  ctx.strokeStyle = thin;
  ctx.stroke();
  ctx.beginPath();
  for (let x = 0; x <= COLS; x += 5) { const px = OX + x * CELL + 0.5; ctx.moveTo(px, OY); ctx.lineTo(px, OY + gh); }
  for (let y = 0; y <= ROWS; y += 5) { const py = OY + y * CELL + 0.5; ctx.moveTo(OX, py); ctx.lineTo(OX + gw, py); }
  ctx.strokeStyle = thick;
  ctx.stroke();
}

function drawFrameAndCorners(gw, gh, frameStroke, frameGlow, cornerStroke, cornerGlow) {
  ctx.save();
  ctx.strokeStyle = frameStroke;
  ctx.shadowColor = frameGlow;
  ctx.shadowBlur = 16;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(OX - 1.5, OY - 1.5, gw + 3, gh + 3);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = cornerStroke;
  ctx.lineWidth = Math.max(2, CELL * 0.1);
  ctx.shadowColor = cornerGlow;
  ctx.shadowBlur = 10;
  const L = Math.max(10, CELL * 1.1);
  const d = Math.max(4, CELL * 0.35);
  cornerMark(OX - d, OY - d, 1, 1, L);
  cornerMark(OX + gw + d, OY - d, -1, 1, L);
  cornerMark(OX - d, OY + gh + d, 1, -1, L);
  cornerMark(OX + gw + d, OY + gh + d, -1, -1, L);
  ctx.restore();
}

/* ---------- 极光青蓝版背景 ---------- */
function drawBackdropClassic(gw, gh) {
  ctx.fillStyle = '#04070f';
  ctx.fillRect(-24, -24, W + 48, H + 48);

  const ccx = OX + gw / 2, ccy = OY + gh / 2;
  const g = ctx.createRadialGradient(ccx, ccy, 0, ccx, ccy, Math.max(gw, gh) * 0.74);
  g.addColorStop(0, 'rgba(24,66,120,0.42)');
  g.addColorStop(0.55, 'rgba(10,26,56,0.26)');
  g.addColorStop(1, 'rgba(2,5,12,0)');
  ctx.fillStyle = g;
  ctx.fillRect(-24, -24, W + 48, H + 48);

  ctx.fillStyle = 'rgba(11,28,56,0.34)';
  ctx.fillRect(OX, OY, gw, gh);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const t = G.clock;
  glow(OX + gw * (0.30 + 0.12 * Math.sin(t * 0.23)), OY + gh * (0.36 + 0.10 * Math.cos(t * 0.19)), Math.max(gw, gh) * 0.42, '56,200,255', 0.05);
  glow(OX + gw * (0.72 + 0.10 * Math.cos(t * 0.17)), OY + gh * (0.66 + 0.10 * Math.sin(t * 0.21)), Math.max(gw, gh) * 0.38, '255,70,150', 0.04);
  ctx.restore();

  drawGridLines(gw, gh, 'rgba(96,170,255,0.07)', 'rgba(110,190,255,0.105)');
  drawFrameAndCorners(gw, gh, 'rgba(80,220,255,0.34)', 'rgba(56,220,255,0.8)', '#7df0ff', '#38e1ff');
}

/* ---------- 落日蒸汽波版背景 ---------- */
function drawBackdropSunset(gw, gh) {
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#100524');
  bg.addColorStop(0.52, '#2b0c52');
  bg.addColorStop(1, '#150a36');
  ctx.fillStyle = bg;
  ctx.fillRect(-24, -24, W + 48, H + 48);

  // 星星
  const t = G.clock;
  ctx.save();
  for (const s of STARS) {
    const sx = s.x * W, sy = s.y * H * 0.62;
    const a = 0.22 + 0.34 * (0.5 + 0.5 * Math.sin(t * s.tw + s.ph));
    ctx.globalAlpha = a;
    ctx.fillStyle = s.r > 1.4 ? '#ffe9a8' : '#e6d6ff';
    ctx.fillRect(sx, sy, s.r, s.r);
  }
  ctx.restore();

  // 落日
  const cx = OX + gw * 0.5, cy = OY + gh * 0.42, R = Math.min(gw, gh) * 0.36;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const halo = ctx.createRadialGradient(cx, cy, R * 0.4, cx, cy, R * 2.1);
  halo.addColorStop(0, 'rgba(255,90,170,0.24)');
  halo.addColorStop(1, 'rgba(255,90,170,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(cx - R * 2.1, cy - R * 2.1, R * 4.2, R * 4.2);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  const sun = ctx.createLinearGradient(0, cy - R, 0, cy + R);
  sun.addColorStop(0, '#fff4ad');
  sun.addColorStop(0.38, '#ffc857');
  sun.addColorStop(0.68, '#ff7a6b');
  sun.addColorStop(1, '#ff2fa8');
  ctx.fillStyle = sun;
  ctx.fillRect(cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4);
  const stripes = 8;
  for (let i = 0; i < stripes; i++) {
    const k = i / stripes;
    const sy0 = cy + R * (0.04 + k * 0.92);
    const sh = R * (0.022 + k * 0.085);
    ctx.fillStyle = 'rgba(20,8,44,0.9)';
    ctx.fillRect(cx - R - 2, sy0, R * 2 + 4, sh);
  }
  ctx.restore();

  // 地平线暖光
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const hg = ctx.createLinearGradient(0, OY + gh * 0.45, 0, OY + gh);
  hg.addColorStop(0, 'rgba(255,80,180,0)');
  hg.addColorStop(1, 'rgba(255,80,180,0.14)');
  ctx.fillStyle = hg;
  ctx.fillRect(OX, OY + gh * 0.45, gw, gh * 0.55);
  ctx.restore();

  // 棋盘半透明底
  ctx.fillStyle = 'rgba(15,6,38,0.5)';
  ctx.fillRect(OX, OY, gw, gh);

  drawGridLines(gw, gh, 'rgba(255,100,215,0.10)', 'rgba(255,140,230,0.18)');
  drawFrameAndCorners(gw, gh, 'rgba(255,95,215,0.55)', 'rgba(255,60,200,0.9)', '#ffd23f', '#ff9a4d');
}

function drawBackdrop() {
  const gw = COLS * CELL, gh = ROWS * CELL;
  if (THEME === 'sunset') drawBackdropSunset(gw, gh);
  else drawBackdropClassic(gw, gh);
}

function drawHead(c, pal) {
  const px = OX + c.x * CELL;
  const py = OY + c.y * CELL;
  const cx = px + CELL / 2;
  const cy = py + CELL / 2;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const r = CELL * 2.2;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, pal.glow + '0.5)');
  g.addColorStop(0.5, pal.glow + '0.12)');
  g.addColorStop(1, pal.glow + '0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.restore();

  const pad = CELL * 0.1;
  ctx.save();
  ctx.shadowColor = pal.main;
  ctx.shadowBlur = CELL * 0.8;
  ctx.fillStyle = pal.core;
  rr(ctx, px + pad, py + pad, CELL - pad * 2, CELL - pad * 2, CELL * 0.3);
  ctx.fill();
  ctx.restore();

  const d = DIRS[c.dir];
  const long = CELL * 0.44;
  const thick = Math.max(1.6, CELL * 0.15);
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = pal.main;
  ctx.shadowBlur = CELL * 0.5;
  if (d.x !== 0) {
    const bx = cx + d.x * CELL * 0.16 - thick / 2;
    rr(ctx, bx, cy - long / 2, thick, long, thick / 2);
  } else {
    const by = cy + d.y * CELL * 0.16 - thick / 2;
    rr(ctx, cx - long / 2, by, long, thick, thick / 2);
  }
  ctx.fill();
  ctx.restore();
}

/* ---------- 粒子 ---------- */
function spawnBurst(gx, gy, pal, count, power) {
  const cx = OX + (gx + 0.5) * CELL;
  const cy = OY + (gy + 0.5) * CELL;
  const k = Math.max(1, CELL / 18);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = rand(40, 430) * (power || 1);
    particles.push({
      x: cx, y: cy,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - rand(0, 90),
      life: rand(0.35, 0.95),
      max: 0.95,
      size: rand(1.2, 3.4) * k,
      color: Math.random() < 0.35 ? '#ffffff' : pal.main,
      drag: 0.9,
    });
  }
  if (particles.length > 520) particles.splice(0, particles.length - 520);
}

function spawnTrailSparks(c, pal) {
  const cx = OX + (c.x + 0.5) * CELL;
  const cy = OY + (c.y + 0.5) * CELL;
  const d = DIRS[c.dir];
  const k = Math.max(1, CELL / 20);
  for (let i = 0; i < 2; i++) {
    particles.push({
      x: cx - d.x * CELL * 0.4 + rand(-2, 2),
      y: cy - d.y * CELL * 0.4 + rand(-2, 2),
      vx: -d.x * rand(10, 60) + rand(-26, 26),
      vy: -d.y * rand(10, 60) + rand(-26, 26),
      life: rand(0.15, 0.34),
      max: 0.34,
      size: rand(1, 2.2) * k,
      color: pal.main,
      drag: 0.92,
    });
  }
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const f = Math.pow(p.drag, dt * 60);
    p.vx *= f; p.vy *= f;
  }
}

function drawParticles() {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of particles) {
    const a = clamp(p.life / p.max, 0, 1);
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    const s = p.size * (0.55 + a * 0.65);
    ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
  }
  ctx.restore();
}

/* ---------- 漂浮文字 ---------- */
function addFloat(text, sx, sy, color, size) {
  floats.push({ text, x: sx, y: sy, life: 1.25, max: 1.25, color, size: size || 28 });
}

function updateFloats(dt) {
  for (let i = floats.length - 1; i >= 0; i--) {
    floats[i].life -= dt;
    if (floats[i].life <= 0) floats.splice(i, 1);
  }
}

function drawFloats() {
  for (const f of floats) {
    const p = 1 - f.life / f.max;
    const a = f.life > 0.35 ? 1 : clamp(f.life / 0.35, 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = '800 ' + f.size + 'px ' + FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = f.color;
    ctx.shadowBlur = 18;
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y - p * 46);
    ctx.restore();
  }
}

/* ---------- 主渲染 ---------- */
function render() {
  const sx = (Math.random() * 2 - 1) * G.shake * 9;
  const sy = (Math.random() * 2 - 1) * G.shake * 9;
  ctx.setTransform(DPR, 0, 0, DPR, sx * DPR, sy * DPR);

  drawBackdrop();

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(trail, 0, 0, W, H);
  ctx.restore();

  if (player.alive) drawHead(player, PAL.player);
  if (enemy.alive) drawHead(enemy, PAL.enemy);

  drawParticles();
  drawFloats();

  if (G.flash > 0.01) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = 'rgba(255,255,255,' + (G.flash * 0.26) + ')';
    ctx.fillRect(0, 0, W, H);
  }
}

/* ============================================================
   7. AI
   ============================================================ */
const NX = [0, 0, -1, 1];
const NY = [-1, 1, 0, 0];
const vis = new Uint32Array(COLS * ROWS);
const bfsQ = new Int32Array(COLS * ROWS);
let visStamp = 0;

function floodSpace(sx, sy, cap, foe, foeNext) {
  if (!inBounds(sx, sy)) return 0;
  const start = sy * COLS + sx;
  if (occ[start]) return 0;

  visStamp++;
  let head = 0, tail = 0, count = 0;
  bfsQ[tail++] = start;
  vis[start] = visStamp;

  const fx = foe ? foe.x : -1, fy = foe ? foe.y : -1;
  const fnx = foeNext ? foeNext.x : -1, fny = foeNext ? foeNext.y : -1;

  while (head < tail && count < cap) {
    const cur = bfsQ[head++];
    const cx = cur % COLS;
    const cy = (cur / COLS) | 0;
    count++;
    for (let k = 0; k < 4; k++) {
      const nx = cx + NX[k], ny = cy + NY[k];
      if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
      const ni = ny * COLS + nx;
      if (vis[ni] === visStamp || occ[ni]) continue;
      if ((nx === fx && ny === fy) || (nx === fnx && ny === fny)) continue;
      vis[ni] = visStamp;
      bfsQ[tail++] = ni;
    }
  }
  return count;
}

function aiThink(me, foe) {
  const cfg = DIFF[G.diff];
  const opts = [me.dir, LEFT_OF[me.dir], RIGHT_OF[me.dir]];
  const foeNext = { x: foe.x + DIRS[foe.dir].x, y: foe.y + DIRS[foe.dir].y };

  let bestDir = me.dir;
  let bestScore = -1e9;
  const safe = [];
  const jitter = 0.6 + cfg.err * 8;

  for (const d of opts) {
    const nx = me.x + DIRS[d].x;
    const ny = me.y + DIRS[d].y;
    if (!inBounds(nx, ny) || occ[idx(nx, ny)]) continue;

    let s = floodSpace(nx, ny, cfg.cap, foe, foeNext);
    if (nx === foeNext.x && ny === foeNext.y) s *= 0.05;
    if (d === me.dir) s += 4;
    s += Math.random() * jitter;

    safe.push({ d, s });
    if (s > bestScore) { bestScore = s; bestDir = d; }
  }

  if (safe.length === 0) return me.dir;
  if (Math.random() < cfg.err && safe.length > 1) {
    return safe[(Math.random() * safe.length) | 0].d;
  }
  return bestDir;
}

/* ============================================================
   8. 游戏流程
   ============================================================ */
function setState(s) {
  state = s;
  document.body.dataset.state = s;
}

function clearBoard() {
  occ.fill(0);
  player.cells = []; player.queue = []; player.alive = false;
  enemy.cells = []; enemy.alive = false;
  particles.length = 0;
  floats.length = 0;
  tctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  tctx.clearRect(0, 0, W, H);
}

function resetRound() {
  occ.fill(0);
  particles.length = 0;
  floats.length = 0;

  player.cells = []; player.queue = []; player.alive = true;
  enemy.cells = []; enemy.alive = true;

  const py = Math.floor(ROWS / 2);
  player.x = COLS - 3; player.y = py; player.dir = 'left';
  enemy.x = 2; enemy.y = py; enemy.dir = 'right';

  player.cells.push({ x: player.x, y: player.y });
  occ[idx(player.x, player.y)] = 1;
  enemy.cells.push({ x: enemy.x, y: enemy.y });
  occ[idx(enemy.x, enemy.y)] = 2;

  tctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  tctx.clearRect(0, 0, W, H);
  stampCell(player.x, player.y, PAL.player);
  stampCell(enemy.x, enemy.y, PAL.enemy);

  G.acc = 0;
}

function startGame() {
  if (!Auth.user) { authMode = 'login'; showAuth(); return; }
  if (PVP.active || PVP.invite || PVP.incoming) return;
  if (G.mode === 'pvp') exitPvpMode();
  G.mode = 'solo';
  Sound.init(); Sound.resume(); Sound.ui();
  const cfg = DIFF[G.diff];
  G.score = 0; G.round = 1; G.combo = 0; G.maxCombo = 0;
  G.newRecord = false; G.result = null;
  G.syncState = 'idle'; G.syncError = '';
  G.rank = Auth.user.rank || null;
  G.best = Auth.user.best || 0;
  G.interval = cfg.base;
  lastComboShown = -1;
  // 向服务端申请本局成绩校验票据（结算时必须携带，服务端据此校验成绩是否自洽）
  G.ticket = null;
  const gameSeq = (G.gameSeq = (G.gameSeq || 0) + 1);
  G.ticketPending = api('/api/score/start', { method: 'POST', body: { difficulty: G.diff } })
    .then((d) => {
      if (G.gameSeq === gameSeq && d && d.ticket) G.ticket = d.ticket;
      return d;
    })
    .catch(() => null);
  resetRound();
  updateHud();
  hideOverlay();
  startCountdown();
}

function startCountdown() {
  setState(S.COUNTDOWN);
  G.phaseT = 0;
  G.countStep = -1;
  G.acc = 0;
  player.alive = true;
  enemy.alive = true;
  hideOverlay();
}

function step() {
  while (player.queue.length) {
    const d = player.queue.shift();
    if (d !== OPP[player.dir]) {
      if (d !== player.dir) { player.dir = d; Sound.turn(); }
      break;
    }
  }

  const nd = aiThink(enemy, player);
  if (nd !== enemy.dir) enemy.dir = nd;

  const np = { x: player.x + DIRS[player.dir].x, y: player.y + DIRS[player.dir].y };
  const ne = { x: enemy.x + DIRS[enemy.dir].x, y: enemy.y + DIRS[enemy.dir].y };

  const pBlocked = !inBounds(np.x, np.y) || occ[idx(np.x, np.y)] !== 0;
  const eBlocked = !inBounds(ne.x, ne.y) || occ[idx(ne.x, ne.y)] !== 0;
  const sameCell = np.x === ne.x && np.y === ne.y;
  const pDead = pBlocked || sameCell;
  const eDead = eBlocked || sameCell;

  if (!pDead) {
    player.x = np.x; player.y = np.y;
    player.cells.push({ x: np.x, y: np.y });
    occ[idx(np.x, np.y)] = 1;
    stampCell(np.x, np.y, PAL.player);
    spawnTrailSparks(player, PAL.player);
  }
  if (!eDead) {
    enemy.x = ne.x; enemy.y = ne.y;
    enemy.cells.push({ x: ne.x, y: ne.y });
    occ[idx(ne.x, ne.y)] = 2;
    stampCell(ne.x, ne.y, PAL.enemy);
    spawnTrailSparks(enemy, PAL.enemy);
  }

  if (pDead || eDead) {
    if (pDead) { player.alive = false; spawnBurst(np.x, np.y, PAL.player, 72, 1); }
    if (eDead) { enemy.alive = false; spawnBurst(ne.x, ne.y, PAL.enemy, 72, 1); }
    resolveRound(pDead, eDead, np, ne);
  }
}

function resolveRound(pDead, eDead, np, ne) {
  setState(S.ROUNDOVER);
  G.shake = 1;
  G.flash = 1;
  Sound.crash();
  Sound.stopBgm();

  let result;
  if (pDead && eDead) result = 'draw';
  else if (pDead) result = 'enemy';
  else result = 'player';
  G.result = result;

  if (result === 'player') {
    G.combo++;
    G.maxCombo = Math.max(G.maxCombo, G.combo);
    const gain = Math.round((100 + G.round * 10) * DIFF[G.diff].mul * (1 + 0.15 * (G.combo - 1)));
    G.score += gain;
    G.roundGain = gain;
    updateHud();
    const fx = clamp(ne.x, 0, COLS - 1);
    const fy = clamp(ne.y, 0, ROWS - 1);
    addFloat('+' + gain, OX + (fx + 0.5) * CELL, OY + fy * CELL - CELL * 0.4, PAL.gold, Math.max(20, CELL * 1.3));
    G.phaseT = 1.05;
    Sound.win();
  } else if (result === 'draw') {
    G.phaseT = 1.0;
    addFloat('DRAW', W / 2, OY + ROWS * CELL * 0.38, PAL.draw, Math.max(26, CELL * 1.6));
    Sound.draw();
  } else {
    G.phaseT = 1.15;
    Sound.lose();
  }
}

function afterRound() {
  if (G.result === 'enemy') { gameOver(); return; }
  if (G.result === 'player') G.round++;
  const cfg = DIFF[G.diff];
  G.interval = Math.max(cfg.min, Math.round(cfg.base * Math.pow(cfg.decay, G.round - 1)));
  resetRound();
  updateHud();
  startCountdown();
}

function gameOver() {
  setState(S.GAMEOVER);
  Sound.stopBgm();
  G.syncState = 'sending';
  G.syncError = '';
  flushPlaytime(false);
  showGameOver();
  submitScore();
}

async function submitScore() {
  G.syncState = 'sending';
  try {
    let ticket = G.ticket;
    if (!ticket && G.ticketPending) {
      try {
        const d = await G.ticketPending;
        if (d && d.ticket) ticket = d.ticket;
      } catch (e) { /* 票据申请失败：提交时会得到明确提示 */ }
    }
    const d = await api('/api/score', {
      method: 'POST',
      body: { score: G.score, round: G.round, maxCombo: G.maxCombo, difficulty: G.diff, ticket: ticket || '' },
    });
    G.best = d.best;
    G.rank = d.rank;
    G.syncState = 'ok';
    if (Auth.user) { Auth.user.best = d.best; Auth.user.rank = d.rank; }
    if (d.isNewBest) G.newRecord = true;
    updateHud();
    updateUserChip();
  } catch (err) {
    if (err && err.status === 401) { sessionExpired(); return; }
    G.syncState = 'error';
    G.syncError = (err && err.message) || '网络异常';
  }
  if (state === S.GAMEOVER && G.panelMode === 'gameover') showGameOver();
}

function backToMenu() {
  if (G.mode === 'pvp' || PVP.active) exitPvpMode();
  flushPlaytime(false);
  Sound.stopBgm();
  cdEl.classList.remove('show');
  clearBoard();
  G.score = 0; G.combo = 0; G.round = 1;
  updateHud();
  showMenu();
}

function togglePause() {
  if (G.mode === 'pvp') return; // 联机对局不接受本地暂停
  if (state === S.PLAYING || state === S.COUNTDOWN || state === S.ROUNDOVER) {
    G.prevState = state;
    setState(S.PAUSED);
    Sound.stopBgm();
    cdEl.classList.remove('show');
    showPause();
  } else if (state === S.PAUSED) {
    const prev = G.prevState || S.PLAYING;
    G.prevState = null;
    setState(prev);
    hideOverlay();
    if (prev === S.COUNTDOWN) cdEl.classList.add('show');
    Sound.resume();
    if (prev === S.PLAYING) Sound.startBgm();
  }
}

/* ============================================================
   9. 主循环
   ============================================================ */
function update(dt) {
  if (state === S.PAUSED) return;

  G.clock += dt;
  G.shake = Math.max(0, G.shake - dt * 3);
  G.flash = Math.max(0, G.flash - dt * 2.4);

  updateParticles(dt);
  updateFloats(dt);

  // 单机游玩时长统计：仅在真正游玩（倒计时/对局/回合结算）且页面可见时累计
  if (G.mode === 'solo' && Auth.user && !document.hidden &&
      (state === S.COUNTDOWN || state === S.PLAYING || state === S.ROUNDOVER)) {
    G.playAcc += dt;
    if (G.playAcc >= 20) flushPlaytime(false);
  }

  // 联机模式：局面完全由服务端帧驱动，本地只推进特效
  if (G.mode === 'pvp') return;

  if (state === S.COUNTDOWN) {
    G.phaseT += dt;
    const stepN = Math.floor(G.phaseT / COUNT_STEP);
    if (stepN !== G.countStep) {
      G.countStep = stepN;
      showCountNumber(stepN < 3 ? String(3 - stepN) : 'GO!');
      Sound.count(stepN >= 3);
    }
    if (G.phaseT >= COUNT_STEP * 4) {
      cdEl.classList.remove('show');
      setState(S.PLAYING);
      G.acc = 0;
      Sound.startBgm();
    }
  } else if (state === S.PLAYING) {
    G.acc += dt * 1000;
    let guard = 0;
    while (G.acc >= G.interval && state === S.PLAYING && guard++ < 3) {
      G.acc -= G.interval;
      step();
    }
  } else if (state === S.ROUNDOVER) {
    G.phaseT -= dt;
    if (G.phaseT <= 0) afterRound();
  }
}

function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastT) / 1000));
  lastT = now;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

/* ============================================================
   10. 输入
   ============================================================ */
const KEY_DIR = {
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
};

function pressDir(d) {
  if (state !== S.PLAYING && state !== S.COUNTDOWN) return;
  if (G.mode === 'pvp') { sendPvpInput(d); return; }
  const base = player.queue.length ? player.queue[player.queue.length - 1] : player.dir;
  if (d === base || d === OPP[base]) return;
  if (player.queue.length >= 2) player.queue.shift();
  player.queue.push(d);
}

function bindEvents() {
  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName ? e.target.tagName : '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const d = KEY_DIR[e.code];
    if (d) {
      if (state === S.PLAYING || state === S.COUNTDOWN) {
        e.preventDefault();
        if (!e.repeat) pressDir(d);
      }
      return;
    }
    if (e.code === 'Space' || e.code === 'Enter') {
      if (e.repeat) return;
      if (G.mode === 'pvp') {
        if (state === S.GAMEOVER && G.panelMode === 'pvp-result') { e.preventDefault(); rematch(); }
        return;
      }
      if (state === S.MENU && G.panelMode === 'menu') { e.preventDefault(); startGame(); }
      else if (state === S.GAMEOVER && G.panelMode === 'gameover') { e.preventDefault(); startGame(); }
      else if (state === S.PLAYING || state === S.COUNTDOWN || state === S.ROUNDOVER) { e.preventDefault(); togglePause(); }
      else if (state === S.PAUSED && G.panelMode === 'pause') { e.preventDefault(); togglePause(); }
      return;
    }
    if (e.code === 'Escape') {
      if (G.panelMode === 'invite') { e.preventDefault(); declineInvite(); return; }
      if (G.panelMode === 'waiting') { e.preventDefault(); cancelInvite(); return; }
      if (G.panelMode === 'friends') { e.preventDefault(); closeFriends(); return; }
      if (G.panelMode === 'online') { e.preventDefault(); closeOnline(); return; }
      if (G.panelMode === 'profile') { e.preventDefault(); closeProfile(); return; }
      if (G.panelMode === 'board') { e.preventDefault(); closeBoard(); return; }
      if (G.mode === 'pvp') {
        if (PVP.active) { e.preventDefault(); armLeavePvp(); }
        else if (state === S.GAMEOVER && G.panelMode === 'pvp-result') { e.preventDefault(); backToMenu(); }
        return;
      }
      if (state === S.PLAYING || state === S.COUNTDOWN || state === S.ROUNDOVER) { e.preventDefault(); togglePause(); return; }
      if (state === S.PAUSED && G.panelMode === 'pause') { e.preventDefault(); togglePause(); return; }
      return;
    }
    if (e.code === 'KeyM') toggleMute();
  });

  // 触屏滑动
  let swipe = null;
  app.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    if (state !== S.PLAYING && state !== S.COUNTDOWN) return;
    if (e.target.closest('#dpad, #hud, #overlay')) return;
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }, { passive: true });
  app.addEventListener('pointermove', (e) => {
    if (!swipe || e.pointerId !== swipe.id) return;
    const dx = e.clientX - swipe.x;
    const dy = e.clientY - swipe.y;
    const TH = 22;
    if (Math.abs(dx) < TH && Math.abs(dy) < TH) return;
    if (Math.abs(dx) > Math.abs(dy)) pressDir(dx > 0 ? 'right' : 'left');
    else pressDir(dy > 0 ? 'down' : 'up');
    swipe.x = e.clientX;
    swipe.y = e.clientY;
  }, { passive: true });
  const endSwipe = (e) => { if (swipe && e.pointerId === swipe.id) swipe = null; };
  app.addEventListener('pointerup', endSwipe);
  app.addEventListener('pointercancel', endSwipe);

  dpad.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-dir]');
    if (!b) return;
    e.preventDefault();
    pressDir(b.dataset.dir);
  });

  overlay.addEventListener('click', onOverlayClick);
  overlay.addEventListener('submit', (e) => {
    if (e.target && e.target.id === 'auth-form') {
      e.preventDefault();
      submitAuth();
    } else if (e.target && e.target.id === 'add-friend-form') {
      e.preventDefault();
      submitAddFriend();
    } else if (e.target && e.target.id === 'cpw-form') {
      e.preventDefault();
      submitChangePassword();
    }
  });
  overlay.addEventListener('input', (e) => {
    const t = e.target;
    if (!t) return;
    if (t.id === 'auth-pass') updatePwMeter(t.value);
    else if (t.id === 'cpw-new') updatePwMeter(t.value, 'cpw-meter', 'cpw-text');
    else if (t.id === 'add-friend-input') {
      const v = String(t.value || '').replace(/\D/g, '').slice(0, 8);
      if (v !== t.value) t.value = v;
    }
  });

  btnSound.addEventListener('click', () => { toggleMute(); btnSound.blur(); });
  btnPause.addEventListener('click', () => { togglePause(); btnPause.blur(); });
  btnBoard.addEventListener('click', () => {
    Sound.init(); Sound.resume(); Sound.ui();
    btnBoard.blur();
    if (G.mode === 'pvp') return;
    openLeaderboard();
  });
  const btnPvpLeave = $('btn-pvp-leave');
  if (btnPvpLeave) btnPvpLeave.addEventListener('click', () => { armLeavePvp(); btnPvpLeave.blur(); });

  window.addEventListener('blur', () => {
    if (G.mode === 'pvp') return;
    if (state === S.PLAYING || state === S.COUNTDOWN) togglePause();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushPlaytime(false);
    if (G.mode === 'pvp') return;
    if (document.hidden && (state === S.PLAYING || state === S.COUNTDOWN)) togglePause();
  });
  // 关闭 / 刷新页面时用 keepalive 兜底上报尚未结算的单机时长
  window.addEventListener('pagehide', () => flushPlaytime(true));
  window.addEventListener('beforeunload', () => flushPlaytime(true));
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', () => setTimeout(layout, 120));
}

/* ============================================================
   11. 面板 UI
   ============================================================ */
function showPanel(html, mode) {
  overlay.innerHTML = html;
  overlay.classList.add('show');
  G.panelMode = mode || 'panel';
}

function hideOverlay() {
  overlay.classList.remove('show');
  G.panelMode = null;
}

function showCountNumber(txt) {
  cdEl.classList.add('show');
  cdNum.textContent = txt;
  cdNum.classList.toggle('go', txt === 'GO!');
  cdNum.classList.remove('pop');
  void cdNum.offsetWidth;
  cdNum.classList.add('pop');
}

function updateUserChip() {
  const u = Auth.user;
  if (u) {
    userName.textContent = u.username;
    userAvatar.textContent = (u.username || '?').slice(0, 1).toUpperCase();
    userChip.classList.add('on');
    userChip.title = '当前玩家：' + u.username;
  } else {
    userName.textContent = '未登录';
    userAvatar.textContent = '?';
    userChip.classList.remove('on');
    userChip.title = '未登录';
  }
}

function updateHud() {
  elScore.textContent = String(G.score);
  elBest.textContent = String(Math.max(G.best, G.score));
  elRound.textContent = String(G.round).padStart(2, '0');
  if (G.combo !== lastComboShown) {
    lastComboShown = G.combo;
    elCombo.textContent = '×' + G.combo;
    comboBox.classList.toggle('active', G.combo >= 2);
    if (G.combo > 0) {
      comboBox.classList.remove('bump');
      void comboBox.offsetWidth;
      comboBox.classList.add('bump');
    }
  }
  const cfg = DIFF[G.diff];
  const p = clamp((cfg.base - G.interval) / (cfg.base - cfg.min), 0, 1);
  elSpeed.style.width = (14 + p * 86).toFixed(1) + '%';
}

function updateSoundIcon() {
  btnSound.classList.toggle('muted', Sound.muted);
}

function toggleMute() {
  Sound.init();
  Sound.setMuted(!Sound.muted);
  store.set(LS_MUTE, Sound.muted ? '1' : '0');
  updateSoundIcon();
}

/* ---------- 登录 / 注册 ---------- */
function passwordPolicy(pw) {
  const s = String(pw == null ? '' : pw);
  if (s.length < 9) return { ok: false, msg: '口令需大于 8 位（至少 9 位）' };
  if (s.length > 72) return { ok: false, msg: '口令不能超过 72 位' };
  let classes = 0;
  if (/[a-z]/.test(s)) classes++;
  if (/[A-Z]/.test(s)) classes++;
  if (/[0-9]/.test(s)) classes++;
  if (/[^A-Za-z0-9]/.test(s)) classes++;
  if (classes < 3) return { ok: false, msg: '口令需包含大写字母、小写字母、数字、符号中的至少三类' };
  const score = 1 + (classes === 4 ? 1 : 0) + (s.length >= 12 ? 1 : 0) + (s.length >= 16 ? 1 : 0);
  return { ok: true, msg: '强口令', classes, score: Math.min(4, score) };
}

function updatePwMeter(pw, meterId, textId) {
  const meter = $(meterId || 'pw-meter');
  if (!meter) return;
  const val = String(pw || '');
  const pol = passwordPolicy(val);
  const text = $(textId || 'pw-text');
  const bars = meter.querySelectorAll('.pw-bars i');
  let level = 0;
  if (val) {
    if (val.length >= 9) level++;
    let cls = 0;
    if (/[a-z]/.test(val)) cls++;
    if (/[A-Z]/.test(val)) cls++;
    if (/[0-9]/.test(val)) cls++;
    if (/[^A-Za-z0-9]/.test(val)) cls++;
    if (cls >= 3) level++;
    if (cls === 4) level++;
    if (val.length >= 12) level++;
    level = Math.min(4, level);
    if (!pol.ok) level = Math.min(level, 2);
  }
  for (let i = 0; i < bars.length; i++) {
    bars[i].className = i < level ? ('on lv' + level) : '';
  }
  if (text) {
    text.textContent = val ? (pol.ok ? ('强口令 ✓ 强度：' + (level >= 4 ? '极强' : (level === 3 ? '强' : '合格'))) : pol.msg) : '口令需大于 8 位，且包含大写、小写、数字、符号中的至少三类';
    text.className = 'pw-text' + (val ? (pol.ok ? ' ok' : ' bad') : '');
  }
  meter.classList.toggle('ok', !!val && pol.ok);
}

function authPanelHTML(msg, msgType) {
  const isReg = authMode === 'register';
  return '<div class="panel auth-panel">' +
    '<div class="eyebrow">Neon Grid Arcade</div>' +
    '<h1 class="title">LIGHTCYCLES</h1>' +
    '<div class="subtitle">光轮对决</div>' +
    '<div class="divider"></div>' +
    '<p class="desc small">登录后既可<b>单机挑战</b>四档 AI，也能添加好友<b>实时联机对战</b>，最高分同步全服排行榜。<b>开放注册</b>，注册即得专属 8 位游戏 ID。</p>' +
    '<div class="auth-tabs" role="tablist">' +
      '<button type="button" class="auth-tab' + (isReg ? '' : ' active') + '" data-auth-tab="login" role="tab">登录</button>' +
      '<button type="button" class="auth-tab' + (isReg ? ' active' : '') + '" data-auth-tab="register" role="tab">注册新账号</button>' +
    '</div>' +
    '<form id="auth-form" novalidate autocomplete="on">' +
      '<label class="field"><span>玩家昵称</span>' +
        '<input id="auth-user" name="username" type="text" maxlength="16" autocomplete="username" placeholder="2–16 位 · 中英文 / 数字 / _ -" spellcheck="false" autocapitalize="off">' +
      '</label>' +
      '<label class="field"><span>密码' + (isReg ? '（强口令）' : '') + '</span>' +
        '<input id="auth-pass" name="password" type="password" maxlength="72" autocomplete="' + (isReg ? 'new-password' : 'current-password') + '" placeholder="' + (isReg ? '至少 9 位 · 大小写 / 数字 / 符号至少三类' : '输入密码') + '">' +
      '</label>' +
      (isReg ? '<div class="pw-meter" id="pw-meter"><div class="pw-bars"><i></i><i></i><i></i><i></i></div><div class="pw-text" id="pw-text">口令需大于 8 位，且包含大写、小写、数字、符号中的至少三类</div></div>' : '') +
      '<div class="auth-msg' + (msgType ? ' ' + msgType : '') + '" id="auth-msg" role="alert">' + esc(msg || '') + '</div>' +
      '<button class="btn primary" id="auth-submit" type="submit">' + (isReg ? '注册并进入' : '登录并进入') + '</button>' +
    '</form>' +
    '<div class="auth-alt">' +
      '<button type="button" class="link-btn" data-action="board">查看排行榜</button>' +
      '<span class="sep">·</span>' +
      '<a class="link-btn" href="' + OTHER_PAGE + '">换成' + OTHER_NAME + '风格</a>' +
    '</div>' +
    '<div class="record">开放注册 · 注册即送 8 位游戏 ID</div>' +
  '</div>';
}

function showAuth(msg, msgType) {
  setState(S.AUTH);
  showPanel(authPanelHTML(msg, msgType), 'auth');
}

function switchAuthTab(mode) {
  if (mode === authMode) return;
  authMode = mode;
  const uEl = $('auth-user');
  const pEl = $('auth-pass');
  const keepUser = uEl ? uEl.value : '';
  const keepPass = pEl ? pEl.value : '';
  Sound.ui();
  // 重新渲染表单以切换口令规则提示 / 强度条
  overlay.innerHTML = authPanelHTML('', '');
  const u2 = $('auth-user'), p2 = $('auth-pass');
  if (u2) u2.value = keepUser;
  if (p2) { p2.value = keepPass; updatePwMeter(keepPass); }
  if (u2) u2.focus();
}


function setAuthMsg(text, type) {
  const msg = $('auth-msg');
  if (!msg) return;
  msg.textContent = text || '';
  msg.className = 'auth-msg' + (type ? ' ' + type : '');
}

async function submitAuth() {
  const uEl = $('auth-user');
  const pEl = $('auth-pass');
  if (!uEl || !pEl) return;
  const username = uEl.value.trim();
  const password = pEl.value;

  if (authMode === 'register') {
    if (!/^[\u4e00-\u9fa5A-Za-z0-9_-]{2,16}$/.test(username)) {
      setAuthMsg('昵称需为 2–16 位中英文、数字、下划线或短横线', 'err');
      uEl.focus();
      Sound.error();
      return;
    }
    const pol = passwordPolicy(password);
    if (!pol.ok) {
      setAuthMsg('口令强度不足，请按上方提示调整后再注册', 'err');
      pEl.focus();
      Sound.error();
      return;
    }
  } else if (username.length < 2 || password.length < 1) {
    setAuthMsg('请输入昵称和密码', 'err');
    Sound.error();
    return;
  }

  const submitBtn = $('auth-submit');
  if (submitBtn) submitBtn.disabled = true;
  setAuthMsg(authMode === 'login' ? '正在验证身份…' : '正在创建账号…', 'info');

  try {
    const d = await api(authMode === 'login' ? '/api/login' : '/api/register', {
      method: 'POST',
      body: { username, password },
    });
    Auth.user = d.user;
    Auth.token = d.token;
    store.set(LS_TOKEN, d.token);
    if (d.social) applySocial(d.social);
    else if (d.user && d.user.gameId) Social.gameId = d.user.gameId;
    onAuthed(false);
  } catch (err) {
    if (submitBtn) submitBtn.disabled = false;
    Sound.error();
    setAuthMsg((err && err.message) || '操作失败，请重试', 'err');
  }
}

function onAuthed(silent) {
  if (!silent) { Sound.init(); Sound.resume(); Sound.success(); }
  G.best = (Auth.user && Auth.user.best) || 0;
  G.rank = (Auth.user && Auth.user.rank) || null;
  if (!Social.gameId && Auth.user && Auth.user.gameId) Social.gameId = Auth.user.gameId;
  updateUserChip();
  updateHud();
  connectStream();
  showMenu();
}

async function doLogout() {
  try { await flushPlaytime(false); } catch (e) {}
  if (G.mode === 'pvp' || PVP.active) exitPvpMode();
  disconnectStream(true);
  try { await api('/api/logout', { method: 'POST' }); } catch (e) {}
  Auth.user = null;
  Auth.token = null;
  store.set(LS_TOKEN, '');
  G.profileData = null;
  resetSocial();
  G.score = 0; G.combo = 0; G.round = 1; G.best = 0; G.rank = null;
  G.syncState = 'idle';
  lastComboShown = -1;
  clearBoard();
  updateUserChip();
  updateHud();
  authMode = 'login';
  Sound.ui();
  showAuth();
}

function sessionExpired() {
  if (G.mode === 'pvp' || PVP.active) exitPvpMode();
  disconnectStream(true);
  Auth.user = null;
  Auth.token = null;
  store.set(LS_TOKEN, '');
  G.profileData = null;
  resetSocial();
  G.best = 0; G.rank = null; G.syncState = 'idle';
  updateUserChip();
  authMode = 'login';
  Sound.error();
  showAuth('登录状态已过期，请重新登录', 'err');
}

/* ---------- 主菜单 ---------- */
function menuSocialBadge() {
  const inc = Social.incoming.length;
  const online = Social.friends.filter(f => f.online).length;
  if (inc > 0) return { text: inc + ' 条好友申请', hot: true };
  if (!Social.friends.length) return { text: '添加好友', hot: false };
  return { text: '在线 ' + online + ' / ' + Social.friends.length, hot: online > 0 };
}

function updateMenuSocial() {
  const badge = $('friends-badge');
  if (badge) {
    const b = menuSocialBadge();
    badge.textContent = b.text;
    badge.className = 'pvp-badge' + (b.hot ? ' hot' : '');
  }
  const gidNum = overlay.querySelector('.gid-chip b');
  if (gidNum && Social.gameId) gidNum.textContent = Social.gameId;
  const ob = $('online-badge');
  if (ob) {
    const n = (Social.online || []).length;
    ob.textContent = n ? (n + ' 人在线') : '暂无他人';
    ob.className = 'menu-badge' + (n ? ' hot' : '');
  }
}

function showMenu() {
  if (!Auth.user) { showAuth(); return; }
  setState(S.MENU);
  const u = Auth.user;
  const diffs = Object.keys(DIFF).map(k =>
    '<button type="button" class="diff-btn' + (k === G.diff ? ' active' : '') + '" data-diff="' + k + '">' + DIFF[k].name + '</button>'
  ).join('');
  const tier = (u.best > 0)
    ? ('最高 ' + u.best + (u.rank ? ' · 全服第 ' + u.rank + ' 名' : ''))
    : '还没有上榜成绩';
  const recordTxt = '个人最高 <b>' + (G.best || 0) + '</b> · 全服排名 <b>' + (G.rank ? '#' + G.rank : '—') + '</b>';
  const badge = menuSocialBadge();
  const gid = u.gameId || Social.gameId || '—';
  const onlineN = (Social.online || []).length;

  showPanel(
    '<div class="panel menu-panel">' +
      '<div class="menu-user">' +
        '<span class="avatar">' + esc((u.username || '?').slice(0, 1).toUpperCase()) + '</span>' +
        '<span class="mu-info"><b>' + esc(u.username) + '</b><small>' + esc(tier) + '</small></span>' +
        '<button type="button" class="ghost-mini" data-action="logout" title="退出登录">退出</button>' +
      '</div>' +
      '<button type="button" class="gid-chip" data-action="copy-gid" title="点击复制游戏 ID，发给好友添加你">' +
        '<span class="gid-k">游戏 ID</span><b class="gid-v">' + esc(gid) + '</b><i class="gid-copy">点击复制</i>' +
      '</button>' +
      '<div class="eyebrow">Neon Grid Arcade</div>' +
      '<h1 class="title">LIGHTCYCLES</h1>' +
      '<div class="subtitle">光轮对决</div>' +
      '<div class="divider"></div>' +
      '<p class="desc">驾驶光轮摩托在霓虹网格中疾驰，<b>用光轨封锁对手的去路</b>。单机挑战四档 AI，或邀请好友实时联机对战。</p>' +
      '<div class="diff-grid">' + diffs + '</div>' +
      '<div class="diff-note" id="diff-note">' + DIFF[G.diff].desc + '</div>' +
      '<button type="button" class="btn primary" data-action="start">单机挑战<kbd>SPACE</kbd></button>' +
      '<button type="button" class="btn pvp-btn" data-action="friends" id="btn-friends">' +
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 5.5l4 4L9 19H5v-4z"/><path d="M12.5 7.5l4 4"/><path d="M19 13.5v3M17.5 15h3" /></svg>' +
        '联机对战 · 好友<span class="pvp-badge' + (badge.hot ? ' hot' : '') + '" id="friends-badge">' + esc(badge.text) + '</span>' +
      '</button>' +
      '<div class="btn-row menu-grid">' +
        '<button type="button" class="btn ghost" data-action="board">排行榜</button>' +
        '<button type="button" class="btn ghost" data-action="online" id="btn-online">在线玩家<span class="menu-badge' + (onlineN ? ' hot' : '') + '" id="online-badge">' + (onlineN ? onlineN + ' 人在线' : '暂无他人') + '</span></button>' +
        '<button type="button" class="btn ghost" data-action="profile" id="btn-profile">个人中心</button>' +
        '<a class="btn ghost" href="' + OTHER_PAGE + '" title="切换到另一种霓虹风格">' + OTHER_NAME + '风格</a>' +
      '</div>' +
      '<div class="help keys">' +
        '<span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / <kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> 转向</span>' +
        '<span><kbd>空格</kbd> 暂停</span>' +
      '</div>' +
      '<div class="help touch-help"><span>滑动屏幕或使用底部方向键转向</span></div>' +
      '<div class="record">' + recordTxt + '</div>' +
    '</div>', 'menu'
  );
}

/* ---------- 暂停 / 结算 ---------- */
function showPause() {
  showPanel(
    '<div class="panel pause-panel">' +
      '<div class="eyebrow">Paused</div>' +
      '<h2 class="result-title small">已暂停</h2>' +
      '<p class="desc">深呼吸，规划好你的下一个弯道。</p>' +
      '<button type="button" class="btn primary" data-action="resume">继续游戏<kbd>SPACE</kbd></button>' +
      '<div class="btn-row">' +
        '<button type="button" class="btn ghost" data-action="start">重新开始</button>' +
        '<button type="button" class="btn ghost" data-action="menu">返回主菜单</button>' +
      '</div>' +
      '<div class="auth-alt"><button type="button" class="link-btn" data-action="board">查看排行榜</button></div>' +
    '</div>', 'pause'
  );
}

function showGameOver() {
  const record = G.newRecord && G.score > 0;
  let syncHtml = '';
  if (G.syncState === 'sending') {
    syncHtml = '<div class="sync-status">正在同步成绩到排行榜…</div>';
  } else if (G.syncState === 'ok') {
    syncHtml = G.best > 0
      ? '<div class="sync-status ok">成绩已保存 · 个人最高 <b>' + G.best + '</b>' + (G.rank ? ' · 全球排名 <b>#' + G.rank + '</b>' : '') + '</div>'
      : '<div class="sync-status ok">成绩已保存 · 本局未得分，尚未上榜</div>';
  } else if (G.syncState === 'error') {
    syncHtml = '<div class="sync-status err">成绩同步失败：' + esc(G.syncError || '网络异常') +
      ' <button type="button" class="link-btn" data-action="retry-sync">重试</button></div>';
  }
  showPanel(
    '<div class="panel over-panel">' +
      '<div class="eyebrow danger">Signal Lost</div>' +
      '<h2 class="result-title' + (record ? ' win' : '') + '">GAME OVER</h2>' +
      '<p class="desc">' + (record ? '刷新纪录！你的名字已被写入霓虹网格。' : '光轮撞毁 · 对手的轨迹封锁了你') + '</p>' +
      '<div class="stats-grid">' +
        '<div class="stat-card"><span>本局得分</span><b>' + G.score + '</b></div>' +
        '<div class="stat-card"><span>抵达回合</span><b>' + G.round + '</b></div>' +
        '<div class="stat-card"><span>最高连胜</span><b>×' + G.maxCombo + '</b></div>' +
        '<div class="stat-card"><span>个人最高</span><b>' + Math.max(G.best, G.score) + '</b></div>' +
      '</div>' +
      (record ? '<div class="record-badge">NEW RECORD</div>' : '') +
      syncHtml +
      '<button type="button" class="btn primary" data-action="start">再来一局<kbd>SPACE</kbd></button>' +
      '<div class="btn-row">' +
        '<button type="button" class="btn ghost" data-action="board">查看排行榜</button>' +
        '<button type="button" class="btn ghost" data-action="menu">返回主菜单</button>' +
      '</div>' +
    '</div>', 'gameover'
  );
}

/* ---------- 排行榜 ---------- */
function boardBodyHTML(data) {
  if (data === null) return '<div class="board-empty">正在读取榜单…</div>';
  if (data.error) {
    return '<div class="board-empty err">' + esc(data.error) +
      '<br><button type="button" class="link-btn" data-action="board-retry">重新加载</button></div>';
  }
  const top = data.top || [];
  if (!top.length) return '<div class="board-empty">虚位以待 —— 还没有人上榜，来抢第一！</div>';
  const rows = top.map((it) => {
    const medal = it.rank <= 3 ? ' top' + it.rank : '';
    const av = esc(String(it.username || '?').slice(0, 1).toUpperCase());
    const diffName = it.bestDifficulty && DIFF[it.bestDifficulty] ? DIFF[it.bestDifficulty].name : '';
    const sub = [diffName, it.bestRound ? ('回合 ' + it.bestRound) : ''].filter(Boolean).join(' · ');
    return '<div class="board-row' + (it.isMe ? ' me' : '') + medal + '">' +
      '<span class="rk">' + it.rank + '</span>' +
      '<span class="who">' +
        '<i class="av">' + av + '</i>' +
        '<span class="nm">' + esc(it.username) + (it.isMe ? '<em>我</em>' : '') + '</span>' +
        '<small>' + esc(sub) + '</small>' +
      '</span>' +
      '<span class="pts">' + (it.best | 0) + '</span>' +
    '</div>';
  }).join('');
  return '<div class="board-row head"><span class="rk">#</span><span class="col-who">玩家</span><span class="col-pts">最高分</span></div>' + rows;
}

function boardDescText(data) {
  if (data === null) return '正在读取榜单…';
  if (data.error) return '读取失败，请稍后重试';
  return '全服共有 <b>' + (data.total | 0) + '</b> 位玩家上榜 · 展示前 ' + Math.min(50, (data.top || []).length) + ' 名';
}

function boardMeHTML(data) {
  if (!data || data.error) return '';
  if (data.me && data.me.rank) {
    return '我的排名：<b>#' + data.me.rank + '</b> · 个人最高 <b>' + (data.me.best | 0) + '</b>';
  }
  return Auth.user ? '还没有上榜成绩，去游戏里留下你的第一条光轨' : '登录后即可上榜';
}

function boardPanelHTML(data) {
  return '<div class="panel board-panel">' +
    '<div class="eyebrow">Hall of Fame</div>' +
    '<h2 class="result-title small">排行榜</h2>' +
    '<p class="desc small" id="board-desc">' + boardDescText(data) + '</p>' +
    '<div class="board-list" id="board-body">' + boardBodyHTML(data) + '</div>' +
    '<div class="board-me" id="board-me">' + boardMeHTML(data) + '</div>' +
    '<button type="button" class="btn primary" data-action="board-close">关闭</button>' +
  '</div>';
}

function showBoardPanel(data) {
  if (G.panelMode !== 'board') {
    showPanel(boardPanelHTML(data), 'board');
  } else {
    const desc = $('board-desc');
    if (desc) desc.innerHTML = boardDescText(data);
    const body = $('board-body');
    if (body) body.innerHTML = boardBodyHTML(data);
    const me = $('board-me');
    if (me) me.innerHTML = boardMeHTML(data);
  }
}

async function openLeaderboard() {
  if (state === S.PLAYING || state === S.COUNTDOWN || state === S.ROUNDOVER) {
    G.prevState = state;
    setState(S.PAUSED);
    Sound.stopBgm();
    cdEl.classList.remove('show');
  }
  if (state === S.PAUSED) G.boardReturn = 'pause';
  else if (state === S.AUTH) G.boardReturn = 'auth';
  else if (state === S.GAMEOVER) G.boardReturn = 'gameover';
  else G.boardReturn = 'menu';

  showBoardPanel(null);
  try {
    const d = await api('/api/leaderboard');
    if (G.panelMode === 'board') showBoardPanel(d);
  } catch (err) {
    if (G.panelMode === 'board') showBoardPanel({ error: (err && err.message) || '加载失败' });
  }
}

function closeBoard() {
  Sound.ui();
  if (G.boardReturn === 'pause') showPause();
  else if (G.boardReturn === 'gameover') showGameOver();
  else if (G.boardReturn === 'auth') showAuth();
  else showMenu();
}

/* ---------- 轻提示与复制 ---------- */
let toastTimer = null;
function showToast(text, type) {
  if (!text) return;
  let el = $('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.className = 'show' + (type ? ' ' + type : '');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = (type ? ' ' + type : ''); }, 2600);
}

async function copyText(text, okMsg) {
  const val = String(text == null ? '' : text);
  if (!val) return false;
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(val);
      ok = true;
    }
  } catch (e) { ok = false; }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = val;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, val.length);
      ok = document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) { ok = false; }
  }
  if (ok) { Sound.ui(); showToast(okMsg || '已复制', 'ok'); }
  else showToast('复制失败，请手动选择：' + val, 'err');
  return ok;
}

/* ============================================================
   11.5 社交：好友 / 邀请 / SSE 事件流
   ============================================================ */
function resetSocial() {
  Social.gameId = '';
  Social.friends = [];
  Social.incoming = [];
  Social.outgoing = [];
  Social.online = [];
  Social.stats = { wins: 0, losses: 0, games: 0 };
  PVP.invite = null;
  PVP.incoming = null;
  PVP.result = null;
  PVP.oppId = '';
  PVP.oppName = '';
  G.onlineMsg = null; G.onlineNote = ''; G.profileNote = '';
  G.playAcc = 0;
  stopInviteClock();
}

function applySocial(s) {
  if (!s) return;
  Social.gameId = s.gameId || Social.gameId || '';
  Social.friends = Array.isArray(s.friends) ? s.friends : [];
  Social.incoming = Array.isArray(s.incoming) ? s.incoming : [];
  Social.outgoing = Array.isArray(s.outgoing) ? s.outgoing : [];
  Social.online = Array.isArray(s.online) ? s.online : [];
  if (s.stats) Social.stats = s.stats;
  // 对方已通过申请：清掉「已发送，等待确认」的旧提示，避免与好友列表状态矛盾
  if (G.friendsMsg && G.friendsMsg.type === 'ok' && G.friendsMsg.text.indexOf('好友申请已发送') === 0 &&
      !Social.outgoing.length && Social.friends.length) {
    G.friendsMsg = null;
  }
  if (G.onlineMsg && G.onlineMsg.type === 'ok' && G.onlineMsg.text.indexOf('已向 ') === 0) {
    // 申请状态已变化（对方接受/拒绝/自己已处理），清掉旧提示
    G.onlineMsg = null;
  }
  if (Auth.user) {
    if (Social.gameId) Auth.user.gameId = Social.gameId;
    Auth.user.pvpWins = Social.stats.wins;
    Auth.user.pvpLosses = Social.stats.losses;
    Auth.user.pvpGames = Social.stats.games;
  }
  refreshFriendsBody();
  refreshOnlineBody();
  updateMenuSocial();
  updatePvpResultStats();
}

/* ---------- SSE（fetch 流 + 密文帧；不再使用 EventSource / query token） ---------- */
function connectStream() {
  if (!Auth.user) return;
  disconnectStream(true);
  const tag = (PVP.streamTag = (PVP.streamTag || 0) + 1);
  PVP.streamReady = false;
  let controller = null;
  try { controller = typeof AbortController !== 'undefined' ? new AbortController() : null; } catch (e) { controller = null; }
  PVP.streamAbort = controller;
  (async () => {
    try {
      const c = LC_CRYPTO.state || await LC_CRYPTO.init();
      if (tag !== PVP.streamTag) return;
      const headers = {
        'X-LC-Key': c.pubB64,
        'X-LC-Auth': LC_CRYPTO.authHeader(c, 'GET', '/api/stream', Auth.token),
      };
      const res = await fetch('/api/stream', {
        method: 'GET',
        headers,
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller ? controller.signal : undefined,
      });
      if (tag !== PVP.streamTag) { try { if (res.body && res.body.cancel) res.body.cancel(); } catch (e) {} return; }
      if (!res.ok || !res.body || typeof res.body.getReader !== 'function') throw new Error('stream unavailable');
      PVP.streamReady = true;
      refreshPvpConn();
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (tag !== PVP.streamTag) return;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          for (const line of chunk.split('\n')) {
            if (line.indexOf('data: ') !== 0) continue;
            let env = null;
            try { env = JSON.parse(line.slice(6)); } catch (e) { continue; }
            const payload = LC_CRYPTO.openEnvelope(c, env);
            if (!payload || payload.p !== '/api/stream' || !payload.d) continue;
            onStreamEvent(payload.d);
          }
        }
      }
    } catch (e) { /* 网络断开 / 被 abort / 解密失败 */ }
    if (tag !== PVP.streamTag) return;
    PVP.streamReady = false;
    refreshPvpConn();
    if (Auth.user) {
      if (PVP.reconnectTimer) clearTimeout(PVP.reconnectTimer);
      PVP.reconnectTimer = setTimeout(() => {
        if (tag === PVP.streamTag && Auth.user) connectStream();
      }, 2500);
    }
  })();
}

function disconnectStream(silent) {
  PVP.streamTag = (PVP.streamTag || 0) + 1;
  if (PVP.reconnectTimer) { clearTimeout(PVP.reconnectTimer); PVP.reconnectTimer = null; }
  if (PVP.streamAbort) { try { PVP.streamAbort.abort(); } catch (e) {} PVP.streamAbort = null; }
  PVP.streamReady = false;
  if (!silent) refreshPvpConn();
}

function onStreamEvent(msg) {
  if (!msg || !msg.type) return;
  switch (msg.type) {
    case 'hello':
      PVP.streamReady = true;
      applySocial(msg.social);
      refreshPvpConn();
      if (msg.room) {
        enterPvpRoom(msg.room);
      } else if (PVP.active) {
        // 断线重连后房间已结束
        exitPvpMode();
        setState(S.MENU);
        showMenu();
        showToast('上一场对局已结束', 'info');
      }
      break;
    case 'social':
      applySocial(msg.social);
      break;
    case 'invite':
      onInviteEvent(msg);
      break;
    case 'room':
      if (msg.phase !== 'ended') enterPvpRoom(msg);
      break;
    case 'room-end':
      onRoomEnd(msg);
      break;
    case 'notice':
      showToast(msg.text, 'info');
      break;
    default:
      break;
  }
}

/* ---------- 好友面板 ---------- */
function closeInviteOverlays() {
  if (PVP.incoming) {
    const id = PVP.incoming.id;
    PVP.incoming = null;
    stopInviteClock();
    api('/api/pvp/respond', { method: 'POST', body: { inviteId: id, accept: false } }).catch(() => {});
  }
  if (PVP.invite) {
    const id = PVP.invite.id;
    PVP.invite = null;
    stopInviteClock();
    api('/api/pvp/cancel-invite', { method: 'POST', body: { inviteId: id } }).catch(() => {});
  }
}

function friendsBodyHTML() {
  const gid = Social.gameId || '—';
  const st = Social.stats || { wins: 0, losses: 0, games: 0 };
  const online = Social.friends.filter(f => f.online).length;
  const msg = G.friendsMsg;
  let h = '';
  h += '<button type="button" class="gid-card" data-action="copy-gid" title="点击复制游戏 ID">' +
    '<span class="gid-label">我的游戏 ID</span>' +
    '<b class="gid-big">' + esc(gid) + '</b>' +
    '<span class="gid-hint">点击复制 · 发给好友即可添加你</span>' +
  '</button>';
  h += '<div class="social-mini">联机战绩 <b>' + st.wins + '</b> 胜 <b>' + st.losses + '</b> 负 · 共 ' + st.games + ' 场</div>';
  if (G.friendsNote) h += '<div class="friends-note" role="status">' + esc(G.friendsNote) + '</div>';
  h += '<form class="add-friend" id="add-friend-form" novalidate autocomplete="off">' +
    '<input id="add-friend-input" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="8" placeholder="输入好友的 8 位游戏 ID" spellcheck="false">' +
    '<button type="submit" class="mini-btn primary big">添加好友</button>' +
  '</form>';
  h += '<div class="friends-msg' + (msg ? ' ' + msg.type : '') + '" id="friends-msg" role="alert">' + esc(msg ? msg.text : '') + '</div>';
  h += '<button type="button" class="online-entry" data-action="online-from-friends">' +
    '<span class="oe-dot"></span>' +
    '<span class="oe-txt"><b>在线玩家</b><small>当前 ' + (Social.online || []).length + ' 人在线 · 可直接加好友或邀请对战</small></span>' +
    '<span class="oe-arrow">›</span>' +
  '</button>';

  if (Social.incoming.length) {
    h += '<div class="friends-sec"><span>好友申请</span><em class="hot">' + Social.incoming.length + ' 条待处理</em></div>';
    h += Social.incoming.map(r =>
      '<div class="friend-row req">' +
        '<span class="avatar sm">' + esc(String(r.from.username || '?').slice(0, 1).toUpperCase()) + '</span>' +
        '<span class="fr-info"><b>' + esc(r.from.username) + '</b><small>ID ' + esc(r.from.gameId) + ' · 想加你为好友</small></span>' +
        '<span class="fr-actions">' +
          '<button type="button" class="mini-btn primary" data-action="friend-accept" data-rid="' + esc(r.id) + '">接受</button>' +
          '<button type="button" class="mini-btn" data-action="friend-decline" data-rid="' + esc(r.id) + '">拒绝</button>' +
        '</span>' +
      '</div>'
    ).join('');
  }

  h += '<div class="friends-sec"><span>我的好友</span><em>' + online + ' / ' + Social.friends.length + ' 在线</em></div>';
  if (!Social.friends.length) {
    h += '<div class="friends-empty">还没有好友 —— 把上面的游戏 ID 发给朋友，或输入对方的 ID 添加。</div>';
  } else {
    h += Social.friends.map(f => {
      const status = f.online ? (f.busy ? '对局中' : '在线') : '离线';
      const cls = f.online ? (f.busy ? 'busy' : 'on') : 'off';
      const sub = status + ' · 最高分 ' + (f.best | 0) + ' · 联机 ' + (f.wins | 0) + ' 胜 ' + (f.losses | 0) + ' 负';
      const canInvite = f.online && !f.busy;
      const btnTxt = canInvite ? '邀请对战' : (f.online ? '对局中' : '离线');
      return '<div class="friend-row' + (f.online ? ' is-on' : '') + '">' +
        '<span class="avatar sm"><i class="dot ' + cls + '"></i>' + esc(String(f.username || '?').slice(0, 1).toUpperCase()) + '</span>' +
        '<span class="fr-info"><b>' + esc(f.username) + '</b><small>' + esc(sub) + '</small></span>' +
        '<span class="fr-actions">' +
          '<button type="button" class="mini-btn' + (canInvite ? ' primary' : '') + '" data-action="friend-invite" data-uid="' + esc(f.id) + '"' + (canInvite ? '' : ' disabled') + '>' + btnTxt + '</button>' +
          '<button type="button" class="mini-btn danger" data-action="friend-remove" data-uid="' + esc(f.id) + '" title="删除好友" aria-label="删除好友">✕</button>' +
        '</span>' +
      '</div>';
    }).join('');
  }

  if (Social.outgoing.length) {
    h += '<div class="friends-sec"><span>已发送的申请</span><em>' + Social.outgoing.length + ' 条等待确认</em></div>';
    h += Social.outgoing.map(r =>
      '<div class="friend-row out">' +
        '<span class="avatar sm">' + esc(String(r.to.username || '?').slice(0, 1).toUpperCase()) + '</span>' +
        '<span class="fr-info"><b>' + esc(r.to.username) + '</b><small>等待对方确认 · ID ' + esc(r.to.gameId) + '</small></span>' +
      '</div>'
    ).join('');
  }
  return h;
}

function friendsPanelHTML() {
  return '<div class="panel friends-panel">' +
    '<div class="eyebrow">Friends &amp; PVP</div>' +
    '<h2 class="result-title small">好友与联机</h2>' +
    '<p class="desc small">把游戏 ID 发给好友，对方输入即可添加你；成为好友后，就能互相邀请实时联机对战。</p>' +
    '<div id="friends-body">' + friendsBodyHTML() + '</div>' +
    '<button type="button" class="btn primary" data-action="friends-close">返回</button>' +
  '</div>';
}

function refreshFriendsBody() {
  if (G.panelMode !== 'friends') return;
  const body = $('friends-body');
  if (!body) return;
  const inp = $('add-friend-input');
  const keepVal = inp ? inp.value : '';
  const focused = !!(inp && document.activeElement === inp);
  body.innerHTML = friendsBodyHTML();
  const next = $('add-friend-input');
  if (next && (keepVal || focused)) {
    next.value = keepVal;
    if (focused) {
      next.focus();
      try { next.setSelectionRange(keepVal.length, keepVal.length); } catch (e) {}
    }
  }
}

function setFriendsMsg(text, type) {
  G.friendsMsg = text ? { text, type: type || 'info' } : null;
  const el = $('friends-msg');
  if (el) {
    el.textContent = text || '';
    el.className = 'friends-msg' + (type ? ' ' + type : '');
  }
}

function openFriends() {
  if (!Auth.user) { showAuth(); return; }
  if (PVP.active) { showToast('对局进行中，结束后再查看好友吧', 'info'); return; }
  if (G.panelMode !== 'friends') {
    G.friendsReturn = G.panelMode === 'pvp-result' ? 'pvp-result' : (G.panelMode === 'online' ? 'online' : 'menu');
    G.friendsNote = '';
    G.friendsMsg = null;
    Sound.ui();
    showPanel(friendsPanelHTML(), 'friends');
  }
}

function showFriends(note) {
  if (!Auth.user) { showAuth(); return; }
  if (G.panelMode !== 'friends') {
    // 由 openFriends 或邀请恢复流程调用：friendsReturn 由调用方提前设置，这里不再覆盖
    if (note !== undefined) G.friendsNote = note || '';
    G.friendsMsg = null;
    showPanel(friendsPanelHTML(), 'friends');
  } else {
    if (note !== undefined) G.friendsNote = note || '';
    refreshFriendsBody();
  }
}

function closeFriends() {
  Sound.ui();
  G.friendsNote = '';
  G.friendsMsg = null;
  if (G.friendsReturn === 'pvp-result' && PVP.result) showPvpResult(PVP.result);
  else if (G.friendsReturn === 'online') { G.onlineReturn = 'menu'; showOnline(''); }
  else showMenu();
}

/* ---------- 在线玩家（只显示当前在线的其他玩家） ---------- */
function setOnlineMsg(text, type) {
  G.onlineMsg = text ? { text, type: type || 'info' } : null;
  const el = $('online-msg');
  if (el) {
    el.textContent = text || '';
    el.className = 'friends-msg' + (type ? ' ' + type : '');
  }
}

function onlineBodyHTML() {
  const list = Social.online || [];
  const msg = G.onlineMsg;
  let h = '';
  h += '<div class="online-head"><span>当前 <b>' + list.length + '</b> 人在线</span><em>离线玩家不会出现在这里</em></div>';
  if (G.onlineNote) h += '<div class="friends-note" role="status">' + esc(G.onlineNote) + '</div>';
  h += '<div class="friends-msg' + (msg ? ' ' + msg.type : '') + '" id="online-msg" role="alert">' + esc(msg ? msg.text : '') + '</div>';
  if (!list.length) {
    h += '<div class="friends-empty">当前没有其他玩家在线。<br>把游戏 ID 发给朋友，等 TA 上线后就能在这里直接加好友或邀请对战。</div>';
    return h;
  }
  h += '<div class="online-list">' + list.map(o => {
    const status = o.busy ? '对局中' : '在线';
    const sub = status + ' · 最高分 ' + (o.best | 0) + ' · 联机 ' + (o.wins | 0) + ' 胜 ' + (o.losses | 0) + ' 负';
    let btns = '';
    if (!o.friend) {
      if (o.incoming && o.requestId) {
        btns += '<button type="button" class="mini-btn primary" data-action="friend-accept" data-rid="' + esc(o.requestId) + '">接受申请</button>';
      } else if (o.outgoing) {
        btns += '<button type="button" class="mini-btn" disabled>已申请</button>';
      } else {
        btns += '<button type="button" class="mini-btn" data-action="online-add" data-uid="' + esc(o.id) + '">加好友</button>';
      }
    }
    btns += o.busy
      ? '<button type="button" class="mini-btn" disabled>对局中</button>'
      : '<button type="button" class="mini-btn primary" data-action="friend-invite" data-uid="' + esc(o.id) + '">邀请对战</button>';
    const tags = (o.friend ? '<span class="tag-friend">好友</span>' : '') + (o.busy ? '<span class="tag-busy">对局中</span>' : '');
    return '<div class="friend-row online-row is-on" data-uid="' + esc(o.id) + '">' +
      '<span class="avatar sm"><i class="dot ' + (o.busy ? 'busy' : 'on') + '"></i>' + esc(String(o.username || '?').slice(0, 1).toUpperCase()) + '</span>' +
      '<span class="fr-info"><b>' + esc(o.username) + tags + '</b><small>' + esc('ID ' + (o.gameId || '—') + ' · ' + sub) + '</small></span>' +
      '<span class="fr-actions">' + btns + '</span>' +
    '</div>';
  }).join('') + '</div>';
  return h;
}

function onlinePanelHTML() {
  return '<div class="panel online-panel">' +
    '<div class="eyebrow">Players Online</div>' +
    '<h2 class="result-title small">在线玩家</h2>' +
    '<p class="desc small">这里只显示当前在线的玩家，对方离线后会自动消失。你可以直接添加对方为好友，也可以立即邀请 TA 联机对战。</p>' +
    '<div id="online-body">' + onlineBodyHTML() + '</div>' +
    '<button type="button" class="btn primary" data-action="online-close">返回</button>' +
  '</div>';
}

function refreshOnlineBody() {
  if (G.panelMode !== 'online') return;
  const body = $('online-body');
  if (!body) return;
  const panel = body.closest('.panel');
  const top = panel ? panel.scrollTop : 0;
  body.innerHTML = onlineBodyHTML();
  if (panel) panel.scrollTop = top;
}

function loadSocialFresh() {
  // 打开面板时拉一次最新快照兜底；SSE 正常时数据已实时
  api('/api/social').then(d => {
    if (d && d.social && Auth.user) applySocial(d.social);
  }).catch(() => {});
}

function openOnline(ret) {
  if (!Auth.user) { showAuth(); return; }
  if (PVP.active) { showToast('对局进行中，结束后再查看在线玩家吧', 'info'); return; }
  G.onlineReturn = ret || 'menu';
  G.onlineNote = '';
  G.onlineMsg = null;
  if (G.panelMode !== 'online') {
    Sound.ui();
    showPanel(onlinePanelHTML(), 'online');
  } else {
    refreshOnlineBody();
  }
  loadSocialFresh();
}

function showOnline(note) {
  if (!Auth.user) { showAuth(); return; }
  if (note !== undefined) G.onlineNote = note || '';
  G.onlineMsg = null;
  if (G.panelMode !== 'online') showPanel(onlinePanelHTML(), 'online');
  else refreshOnlineBody();
  loadSocialFresh();
}

function closeOnline() {
  Sound.ui();
  G.onlineNote = '';
  G.onlineMsg = null;
  if (G.onlineReturn === 'friends') { G.friendsReturn = 'menu'; showFriends(''); return; }
  if (G.onlineReturn === 'pvp-result' && PVP.result) { showPvpResult(PVP.result); return; }
  showMenu();
}

async function addOnlineFriend(uid) {
  const o = (Social.online || []).find(x => x.id === uid);
  if (!o) {
    refreshOnlineBody();
    showToast('对方已离线，无法发送好友申请', 'err');
    return;
  }
  Sound.ui();
  try {
    const d = await api('/api/friends/request', { method: 'POST', body: { gameId: o.gameId } });
    if (d.social) applySocial(d.social);
    Sound.success();
    const accepted = d.status === 'accepted';
    const txt = accepted
      ? ('对方之前也申请过你，已与 ' + o.username + ' 成为好友，可以立即邀请对战')
      : ('已向 ' + o.username + ' 发送好友申请，等待对方确认');
    setOnlineMsg(txt, 'ok');
    showToast(accepted ? '已直接成为好友' : '好友申请已发送', 'ok');
  } catch (err) {
    Sound.error();
    setOnlineMsg((err && err.message) || '发送失败，请稍后重试', 'err');
  }
}

/* ---------- 个人中心 ---------- */
function fmtDuration(sec) {
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return h + ' 小时 ' + m + ' 分';
  if (m > 0) return m + ' 分 ' + s + ' 秒';
  return s + ' 秒';
}

function fmtDate(ts) {
  if (!ts) return '—';
  try {
    const d = new Date(ts);
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  } catch (e) { return '—'; }
}

function profileBodyHTML(p) {
  if (!p) return '<div class="friends-empty">正在读取账号资料…</div>';
  const pvp = p.pvp || { wins: 0, losses: 0, games: 0 };
  const winRate = pvp.games > 0 ? (Math.round((pvp.wins / pvp.games) * 100) + '%') : '—';
  const rankTxt = p.rank ? ('#' + p.rank) : '未上榜';
  const rankSub = p.rank ? ('共 ' + (p.rankedTotal | 0) + ' 位玩家上榜') : '完成一局单机挑战即可上榜';
  const diffName = (p.bestDifficulty && DIFF[p.bestDifficulty]) ? DIFF[p.bestDifficulty].name : '普通';
  const bestSub = p.best > 0 ? ('第 ' + (p.bestRound || 1) + ' 回合 · ' + diffName) : '还没有上榜成绩';
  let h = '';
  h += '<div class="profile-head">' +
    '<span class="avatar lg">' + esc(String(p.username || '?').slice(0, 1).toUpperCase()) + '</span>' +
    '<div class="profile-id">' +
      '<b>' + esc(p.username) + '</b>' +
      '<small>游戏 ID <button type="button" class="gid-inline-btn" data-action="copy-gid" title="点击复制游戏 ID">' + esc(p.gameId) + ' · 复制</button></small>' +
      '<small class="dim">注册于 ' + esc(fmtDate(p.createdAt)) + (p.lastPlayAt ? ' · 最近游玩 ' + esc(fmtDate(p.lastPlayAt)) : '') + '</small>' +
    '</div>' +
  '</div>';
  h += '<div class="stats-grid profile-stats">' +
    '<div class="stat-card highlight"><span>总游玩时长</span><b id="pf-time">' + esc(fmtDuration(p.playSeconds)) + '</b><small class="pf-sub">单机 + 联机全部时长</small></div>' +
    '<div class="stat-card"><span>当前排名</span><b id="pf-rank">' + esc(rankTxt) + '</b><small class="pf-sub">' + esc(rankSub) + '</small></div>' +
    '<div class="stat-card"><span>最高分</span><b>' + (p.best | 0) + '</b><small class="pf-sub">' + esc(bestSub) + '</small></div>' +
    '<div class="stat-card"><span>单机场次</span><b>' + (p.plays | 0) + '</b><small class="pf-sub">累计完成的单机对局</small></div>' +
    '<div class="stat-card"><span>联机战绩</span><b>' + (pvp.wins | 0) + ' 胜 ' + (pvp.losses | 0) + ' 负</b><small class="pf-sub">共 ' + (pvp.games | 0) + ' 场 · 胜率 ' + winRate + '</small></div>' +
    '<div class="stat-card"><span>好友</span><b>' + (p.friends | 0) + ' 人</b><small class="pf-sub">' + (p.onlineFriends | 0) + ' 人在线</small></div>' +
  '</div>';
  h += '<div class="profile-sec"><span>账号安全 · 修改口令</span><em>改密后其他设备需重新登录</em></div>';
  h += '<form id="cpw-form" class="cpw-form" novalidate autocomplete="off">' +
    '<label class="field"><span>当前口令</span><input id="cpw-cur" type="password" maxlength="72" autocomplete="current-password" placeholder="输入当前使用中的口令"></label>' +
    '<label class="field"><span>新口令（强口令）</span><input id="cpw-new" type="password" maxlength="72" autocomplete="new-password" placeholder="至少 9 位 · 大小写 / 数字 / 符号至少三类"></label>' +
    '<div class="pw-meter" id="cpw-meter"><div class="pw-bars"><i></i><i></i><i></i><i></i></div><div class="pw-text" id="cpw-text">口令需大于 8 位，且包含大写、小写、数字、符号中的至少三类</div></div>' +
    '<label class="field"><span>确认新口令</span><input id="cpw-conf" type="password" maxlength="72" autocomplete="new-password" placeholder="再次输入新口令"></label>' +
    '<div class="friends-msg" id="cpw-msg" role="alert"></div>' +
    '<button type="submit" class="btn primary cpw-submit" id="cpw-submit">确认修改口令</button>' +
  '</form>';
  h += '<div class="cpw-tip">修改成功后，当前设备保持登录，其他设备上的登录状态会全部失效，需要用新口令重新登录。</div>';
  return h;
}

function profilePanelHTML(p, note) {
  const done = p && p.passwordChangedAt ? ('最近改密：' + fmtDate(p.passwordChangedAt)) : '尚未修改过口令';
  return '<div class="panel profile-panel">' +
    '<div class="eyebrow">Player Center</div>' +
    '<h2 class="result-title small">个人中心</h2>' +
    '<p class="desc small">查看你的游玩时长、当前排名与战绩，管理账号口令。' + esc(done) + '</p>' +
    (note ? '<div class="friends-note" role="status">' + esc(note) + '</div>' : '') +
    '<div id="profile-body">' + profileBodyHTML(p) + '</div>' +
    '<div class="btn-row">' +
      '<button type="button" class="btn ghost" data-action="logout">退出登录</button>' +
      '<button type="button" class="btn primary" data-action="profile-close">返回</button>' +
    '</div>' +
  '</div>';
}

function captureProfileForm() {
  const cur = $('cpw-cur'), nw = $('cpw-new'), cf = $('cpw-conf'), msg = $('cpw-msg');
  if (!cur && !nw && !cf) return null;
  return {
    cur: cur ? cur.value : '',
    nw: nw ? nw.value : '',
    cf: cf ? cf.value : '',
    msgText: msg ? msg.textContent : '',
    msgCls: msg ? msg.className.replace('friends-msg', '').trim() : '',
    focus: document.activeElement && document.activeElement.id ? document.activeElement.id : '',
  };
}

function restoreProfileForm(k) {
  if (!k) return;
  const cur = $('cpw-cur'), nw = $('cpw-new'), cf = $('cpw-conf'), msg = $('cpw-msg');
  if (cur) cur.value = k.cur;
  if (nw) nw.value = k.nw;
  if (cf) cf.value = k.cf;
  if (msg && k.msgText) {
    msg.textContent = k.msgText;
    msg.className = 'friends-msg' + (k.msgCls ? ' ' + k.msgCls : '');
  }
  if (k.nw) updatePwMeter(k.nw, 'cpw-meter', 'cpw-text');
  const f = k.focus ? $(k.focus) : null;
  if (f && typeof f.focus === 'function') { try { f.focus(); } catch (e) {} }
}

function showProfile(note) {
  if (!Auth.user) { showAuth(); return; }
  if (PVP.active) { showToast('对局进行中，结束后再打开个人中心吧', 'info'); return; }
  if (G.panelMode !== 'profile') {
    G.profileReturn = G.panelMode === 'pvp-result' ? 'pvp-result' : 'menu';
  }
  G.profileNote = note || '';
  Sound.ui();
  showPanel(profilePanelHTML(G.profileData && G.profileData.gameId === (Social.gameId || (Auth.user && Auth.user.gameId)) ? G.profileData : null, G.profileNote), 'profile');
  flushPlaytime(false);
  api('/api/profile').then(d => {
    if (!d || !d.profile) return;
    if (G.panelMode !== 'profile') return;
    G.profileData = d.profile;
    if (d.social) applySocial(d.social);
    const body = $('profile-body');
    if (!body) return;
    const keep = captureProfileForm();
    body.innerHTML = profileBodyHTML(d.profile);
    restoreProfileForm(keep);
  }).catch(err => {
    if (G.panelMode !== 'profile') return;
    const body = $('profile-body');
    if (body && !G.profileData) {
      body.innerHTML = '<div class="friends-empty">' + esc((err && err.message) || '资料加载失败，请稍后重试') + '</div>';
    }
  });
}

function closeProfile() {
  Sound.ui();
  G.profileNote = '';
  G.profileData = null;
  if (G.profileReturn === 'pvp-result' && PVP.result) { showPvpResult(PVP.result); return; }
  showMenu();
}

async function submitChangePassword() {
  const curEl = $('cpw-cur'), newEl = $('cpw-new'), confEl = $('cpw-conf'), msgEl = $('cpw-msg'), btn = $('cpw-submit');
  if (!curEl || !newEl || !confEl) return;
  const currentPassword = curEl.value;
  const newPassword = newEl.value;
  const confirmPw = confEl.value;
  const say = (text, type) => {
    if (msgEl) {
      msgEl.textContent = text || '';
      msgEl.className = 'friends-msg' + (type ? ' ' + type : '');
    }
  };
  if (!currentPassword) { Sound.error(); say('请输入当前口令', 'err'); curEl.focus(); return; }
  if (!passwordPolicy(newPassword).ok) { Sound.error(); say('新口令强度不足：' + passwordPolicy(newPassword).msg, 'err'); newEl.focus(); return; }
  if (newPassword === currentPassword) { Sound.error(); say('新口令不能与当前口令相同', 'err'); newEl.focus(); return; }
  if (confirmPw !== newPassword) { Sound.error(); say('两次输入的新口令不一致', 'err'); confEl.focus(); return; }
  if (btn) { btn.disabled = true; btn.textContent = '正在修改…'; }
  say('正在提交，请稍候…', 'info');
  try {
    const d = await api('/api/password', { method: 'POST', body: { currentPassword, newPassword } });
    Auth.token = d.token;
    store.set(LS_TOKEN, d.token);
    if (d.user) Auth.user = Object.assign({}, Auth.user || {}, d.user);
    if (d.social) applySocial(d.social);
    if (d.profile) G.profileData = d.profile;
    // 旧 token 的实时连接已被服务端断开：改用新 token 重新建立 SSE
    disconnectStream(true);
    connectStream();
    Sound.success();
    showToast('口令修改成功', 'ok');
    showProfile('口令已修改，其他设备需使用新口令重新登录');
  } catch (err) {
    if (btn) { btn.disabled = false; btn.textContent = '确认修改口令'; }
    Sound.error();
    say((err && err.message) || '修改失败，请稍后重试', 'err');
  }
}

/* ---------- 单机游玩时长上报 ---------- */
function flushPlaytime(useKeepalive) {
  if (!Auth.user || !Auth.token) { G.playAcc = 0; return null; }
  const whole = Math.floor(G.playAcc);
  if (whole < 1) return null;
  G.playAcc -= whole;
  const seconds = Math.min(1800, whole);
  const c = LC_CRYPTO.state;
  if (useKeepalive && c && typeof fetch === 'function') {
    // 页面关闭/切后台的兜底上报：同样走密文信封（同步构造，保证 keepalive 能发出）
    try {
      const headers = { 'Content-Type': 'application/json', 'X-LC-Key': c.pubB64 };
      const body = JSON.stringify(LC_CRYPTO.requestBody(c, 'POST', '/api/playtime', { seconds }, Auth.token));
      return fetch('/api/playtime', { method: 'POST', headers, body, credentials: 'same-origin', keepalive: true }).catch(() => {});
    } catch (e) { /* 降级到普通 api 上报 */ }
  }
  return api('/api/playtime', { method: 'POST', body: { seconds }, keepalive: !!useKeepalive }).then(d => {
    if (d && typeof d.playSeconds === 'number' && Auth.user) Auth.user.playSeconds = d.playSeconds;
  }).catch(() => { /* 时长上报失败不打扰游戏 */ });
}

async function submitAddFriend() {
  const inp = $('add-friend-input');
  if (!inp) return;
  const gid = String(inp.value || '').replace(/\D/g, '');
  if (!/^\d{8}$/.test(gid)) {
    Sound.error();
    setFriendsMsg('游戏 ID 为 8 位数字，请核对后重试', 'err');
    inp.focus();
    return;
  }
  if (gid === Social.gameId) {
    Sound.error();
    setFriendsMsg('这是你自己的游戏 ID，不能添加自己为好友', 'err');
    inp.focus();
    return;
  }
  setFriendsMsg('正在发送好友申请…', 'info');
  try {
    const d = await api('/api/friends/request', { method: 'POST', body: { gameId: gid } });
    if (d.social) applySocial(d.social);
    const fresh = $('add-friend-input');
    if (fresh) fresh.value = '';
    Sound.success();
    if (d.status === 'accepted') setFriendsMsg('对方之前也申请过你，你们已直接成为好友，可以开始联机对战了！', 'ok');
    else setFriendsMsg('好友申请已发送，等待对方确认', 'ok');
  } catch (err) {
    Sound.error();
    setFriendsMsg((err && err.message) || '发送失败，请稍后重试', 'err');
  }
}

async function respondFriend(rid, accept) {
  if (!rid) return;
  try {
    const d = await api('/api/friends/respond', { method: 'POST', body: { requestId: rid, accept: !!accept } });
    if (d.social) applySocial(d.social);
    if (accept) { Sound.success(); showToast('已添加为好友，可以邀请 TA 联机对战了', 'ok'); }
    else Sound.ui();
  } catch (err) {
    Sound.error();
    showToast((err && err.message) || '操作失败，请重试', 'err');
  }
}

async function removeFriend(uid) {
  const f = Social.friends.find(x => x.id === uid);
  if (!f) return;
  if (!window.confirm('确定删除好友「' + f.username + '」吗？')) return;
  try {
    const d = await api('/api/friends/remove', { method: 'POST', body: { uid } });
    if (d.social) applySocial(d.social);
    Sound.ui();
    showToast('已删除好友 ' + f.username, 'info');
  } catch (err) {
    Sound.error();
    showToast((err && err.message) || '删除失败，请重试', 'err');
  }
}

/* ---------- 邀请（发出 / 收到） ---------- */
function stopInviteClock() {
  if (PVP.clockTimer) { clearInterval(PVP.clockTimer); PVP.clockTimer = null; }
}

function startInviteClock() {
  stopInviteClock();
  PVP.clockTimer = setInterval(() => {
    const nowT = Date.now();
    if (G.panelMode === 'invite' && PVP.incoming) {
      const left = Math.max(0, Math.ceil((PVP.incoming.exp - nowT) / 1000));
      const el = $('invite-timer');
      if (el) el.textContent = left > 0 ? (left + ' 秒内未回应将自动失效') : '邀请已失效';
      if (left <= 0 && nowT > PVP.incoming.exp + 250) {
        restoreAfterInvite('邀请已超时，对方取消了等待');
      }
    } else if (G.panelMode === 'waiting' && PVP.invite) {
      const left = Math.max(0, Math.ceil((PVP.invite.exp - nowT) / 1000));
      const el = $('wait-timer');
      if (el) el.textContent = left > 0 ? ('等待对方回应… ' + left + ' 秒') : '邀请已超时';
      if (left <= 0 && nowT > PVP.invite.exp + 250) {
        backFromWaiting('邀请已超时，对方未回应');
      }
    } else {
      stopInviteClock();
    }
  }, 200);
}

function inviteModalHTML() {
  const inv = PVP.incoming;
  if (!inv) return '';
  const from = inv.from || { username: '好友', gameId: '' };
  return '<div class="panel invite-panel">' +
    '<div class="eyebrow">PVP Invite</div>' +
    '<div class="invite-avatar"><span class="avatar lg">' + esc(String(from.username || '?').slice(0, 1).toUpperCase()) + '</span><i class="ring"></i></div>' +
    '<h2 class="result-title small">收到联机对战邀请</h2>' +
    '<p class="desc"><b>' + esc(from.username) + '</b> <span class="gid-inline">ID ' + esc(from.gameId || '—') + '</span> 邀请你进行一场光轮对决：同一张网格、两条光轮，先赢 <b>' + PVP_TARGET_WINS + '</b> 个回合者获胜。</p>' +
    '<div class="invite-timer" id="invite-timer">30 秒内未回应将自动失效</div>' +
    '<button type="button" class="btn primary" data-action="invite-accept" id="invite-accept-btn">接受并开战</button>' +
    '<div class="btn-row"><button type="button" class="btn ghost" data-action="invite-decline">婉拒</button></div>' +
  '</div>';
}

function waitingPanelHTML() {
  const inv = PVP.invite;
  if (!inv) return '';
  const to = inv.to || { username: '好友' };
  return '<div class="panel invite-panel waiting-panel">' +
    '<div class="eyebrow">PVP Invite</div>' +
    '<div class="invite-avatar"><span class="avatar lg">' + esc(String(to.username || '?').slice(0, 1).toUpperCase()) + '</span><i class="ring"></i></div>' +
    '<h2 class="result-title small">等待 ' + esc(to.username) + ' 回应…</h2>' +
    '<p class="desc">已向 <b>' + esc(to.username) + '</b> 发出联机对战邀请，对方接受后将自动进入房间。<br>先赢 <b>' + PVP_TARGET_WINS + '</b> 个回合者获胜。</p>' +
    '<div class="invite-timer" id="wait-timer">等待对方回应… 30 秒</div>' +
    '<button type="button" class="btn ghost" data-action="invite-cancel">取消邀请</button>' +
  '</div>';
}

function showInviteModal() {
  if (!PVP.incoming) return;
  const base = { panel: G.panelMode, friendsReturn: G.friendsReturn, onlineReturn: G.onlineReturn };
  if (G.mode === 'solo' && (state === S.PLAYING || state === S.COUNTDOWN || state === S.ROUNDOVER)) {
    PVP.inviteReturn = Object.assign({ paused: false }, base);
    togglePause();
    PVP.inviteReturn.paused = true;
  } else {
    PVP.inviteReturn = Object.assign({ paused: state === S.PAUSED && !!G.prevState }, base);
  }
  Sound.init(); Sound.resume(); Sound.success();
  showPanel(inviteModalHTML(), 'invite');
  startInviteClock();
}

function restoreAfterInvite(notice) {
  stopInviteClock();
  PVP.incoming = null;
  const ret = PVP.inviteReturn || {};
  PVP.inviteReturn = null;
  if (notice) showToast(notice, 'info');
  if (ret.paused) { showPause(); return; }
  if (ret.panel === 'friends') { G.friendsReturn = ret.friendsReturn || 'menu'; showFriends(notice || ''); return; }
  if (ret.panel === 'online') { G.onlineReturn = ret.onlineReturn || 'menu'; showOnline(notice || ''); return; }
  if (ret.panel === 'profile') { showProfile(notice || ''); return; }
  if (ret.panel === 'board') { openLeaderboard(); return; }
  if (ret.panel === 'pvp-result' && PVP.result) { showPvpResult(PVP.result); return; }
  if (ret.panel === 'gameover') { showGameOver(); return; }
  if (ret.panel === 'pause') { showPause(); return; }
  showMenu();
}

async function acceptInvite() {
  const inv = PVP.incoming;
  if (!inv) return;
  const btn = $('invite-accept-btn');
  if (btn) { btn.disabled = true; btn.textContent = '正在进入房间…'; }
  Sound.ui();
  const id = inv.id;
  const fallbackTimer = setTimeout(() => {
    if (!PVP.active && PVP.incoming && PVP.incoming.id === id) {
      restoreAfterInvite('未能进入房间，请检查网络后重试');
    }
  }, 4500);
  try {
    await api('/api/pvp/respond', { method: 'POST', body: { inviteId: id, accept: true } });
    // 房间帧通过 SSE 到达后由 enterPvpRoom() 接管界面
    if (!PVP.streamReady && !PVP.active) {
      clearTimeout(fallbackTimer);
      restoreAfterInvite('实时连接不可用，无法进入房间，请刷新页面重试');
    }
  } catch (err) {
    clearTimeout(fallbackTimer);
    restoreAfterInvite((err && err.message) || '邀请已失效');
  }
}

function declineInvite() {
  const inv = PVP.incoming;
  if (!inv) return;
  const id = inv.id;
  Sound.ui();
  api('/api/pvp/respond', { method: 'POST', body: { inviteId: id, accept: false } }).catch(() => {});
  restoreAfterInvite('已婉拒对方邀请');
}

async function inviteFriend(uid) {
  if (!Auth.user) return;
  if (PVP.active || PVP.invite || PVP.incoming) return;
  const fromResult = G.panelMode === 'pvp-result';
  const fromOnline = G.panelMode === 'online';
  const sayErr = (text) => {
    if (fromResult) showToast(text, 'err');
    else if (fromOnline) { setOnlineMsg(text, 'err'); loadSocialFresh(); }
    else setFriendsMsg(text, 'err');
  };
  // 好友列表优先；在线玩家面板里可以直接邀请尚未成为好友的在线玩家
  const fr = Social.friends.find(x => x.id === uid);
  const on = (Social.online || []).find(x => x.id === uid);
  const f = fr || on;
  if (!f) { Sound.error(); sayErr('对方已离线或不在列表中'); return; }
  if (fr && !fr.online) { Sound.error(); sayErr(f.username + ' 不在线，等 TA 上线再邀请吧'); return; }
  if (f.busy) { Sound.error(); sayErr(f.username + ' 正在对局中，请稍后再试'); return; }
  Sound.ui();
  try {
    const d = await api('/api/pvp/invite', { method: 'POST', body: { uid } });
    PVP.invite = { id: d.invite.id, to: d.invite.to, exp: d.invite.exp };
    PVP.waitReturn = fromResult ? 'result' : (fromOnline ? 'online' : 'friends');
    showPanel(waitingPanelHTML(), 'waiting');
    startInviteClock();
  } catch (err) {
    Sound.error();
    sayErr((err && err.message) || '邀请失败，请重试');
  }
}

function backFromWaiting(notice) {
  stopInviteClock();
  PVP.invite = null;
  const ret = PVP.waitReturn;
  PVP.waitReturn = null;
  if (notice) showToast(notice, 'info');
  if (ret === 'result' && PVP.result) { showPvpResult(PVP.result); return; }
  if (ret === 'online') { showOnline(notice || ''); return; }
  if (G.panelMode === 'waiting') showFriends(notice || '');
}

async function cancelInvite() {
  const inv = PVP.invite;
  if (!inv) { backFromWaiting(''); return; }
  Sound.ui();
  try { await api('/api/pvp/cancel-invite', { method: 'POST', body: { inviteId: inv.id } }); } catch (e) {}
  backFromWaiting('');
}

function rematch() {
  const res = PVP.result;
  const oppId = (res && res.opponent && res.opponent.id) || PVP.oppId;
  if (!oppId) { showToast('无法找到对手信息', 'err'); return; }
  inviteFriend(oppId);
}

function onInviteEvent(msg) {
  const stt = msg.status;
  if (stt === 'incoming') {
    const inv = msg.invite;
    if (!inv || !inv.id) return;
    if (PVP.active || PVP.invite || PVP.incoming) {
      // 对局中 / 已发出邀请 / 已有待处理邀请：自动婉拒，避免打断
      api('/api/pvp/respond', { method: 'POST', body: { inviteId: inv.id, accept: false } }).catch(() => {});
      return;
    }
    PVP.incoming = { id: inv.id, from: inv.from, exp: inv.exp };
    showInviteModal();
  } else if (stt === 'outgoing') {
    if (PVP.invite && PVP.invite.id === msg.invite.id) {
      PVP.invite.exp = msg.invite.exp;
    } else if (!PVP.invite && !PVP.active) {
      PVP.invite = { id: msg.invite.id, to: msg.invite.to, exp: msg.invite.exp };
      PVP.waitReturn = G.panelMode === 'pvp-result' ? 'result' : (G.panelMode === 'online' ? 'online' : 'friends');
      showPanel(waitingPanelHTML(), 'waiting');
      startInviteClock();
    }
  } else if (stt === 'declined') {
    if (PVP.invite && PVP.invite.id === msg.inviteId) {
      const name = (msg.peer && msg.peer.username) || '对方';
      Sound.error();
      backFromWaiting(name + ' 婉拒了这次邀请');
    }
  } else if (stt === 'expired') {
    if (PVP.invite && PVP.invite.id === msg.inviteId) {
      Sound.error();
      backFromWaiting('邀请已超时，对方未回应');
    }
    if (PVP.incoming && PVP.incoming.id === msg.inviteId) restoreAfterInvite('邀请已超时');
  } else if (stt === 'cancelled') {
    if (PVP.invite && PVP.invite.id === msg.inviteId) {
      // 自己取消已由本地处理
      PVP.invite = null;
    }
    if (PVP.incoming && PVP.incoming.id === msg.inviteId) restoreAfterInvite('对方已取消邀请');
  } else if (stt === 'failed') {
    if (PVP.invite && PVP.invite.id === msg.inviteId) {
      Sound.error();
      backFromWaiting(msg.message || '对局创建失败');
    }
  } else if (stt === 'accepted') {
    // 房间帧会随后到达，这里无需处理
  }
}

/* ============================================================
   11.6 联机对战（服务端权威帧驱动）
   ============================================================ */
function flatToCells(flat) {
  const out = [];
  if (!flat) return out;
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ x: flat[i], y: flat[i + 1] });
  return out;
}

function pipsHTML(score, target) {
  let h = '';
  const t = Math.max(1, target | 0);
  for (let i = 0; i < t; i++) h += '<i class="' + (i < score ? 'on' : '') + '"></i>';
  return h;
}

function updatePvpHud() {
  const me = PVP.you === 'b' ? 'b' : 'a';
  const opp = me === 'a' ? 'b' : 'a';
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set('pvp-you-name', (Auth.user && Auth.user.username) || '你');
  set('pvp-opp-name', (PVP.names && PVP.names[opp]) || PVP.oppName || '对手');
  set('pvp-you-score', String((PVP.scores && PVP.scores[me]) || 0));
  set('pvp-opp-score', String((PVP.scores && PVP.scores[opp]) || 0));
  set('pvp-round', '第 ' + (PVP.round || 1) + ' 回合 · 先胜 ' + (PVP.target || PVP_TARGET_WINS) + ' 局');
  const a = $('pvp-you-pips');
  if (a) a.innerHTML = pipsHTML((PVP.scores && PVP.scores[me]) || 0, PVP.target || PVP_TARGET_WINS);
  const b = $('pvp-opp-pips');
  if (b) b.innerHTML = pipsHTML((PVP.scores && PVP.scores[opp]) || 0, PVP.target || PVP_TARGET_WINS);
  const btn = $('btn-pvp-leave');
  if (btn && btn.dataset.armed !== '1') btn.textContent = '退出';
}

function refreshPvpConn() {
  const el = $('pvp-conn');
  if (!el) return;
  const show = PVP.active && !!Auth.user && !PVP.streamReady;
  el.classList.toggle('show', show);
  el.textContent = show ? '连接中断，正在重连…' : '';
}

function appendPvpCells(unit, flat, pal) {
  if (!flat || flat.length < 2) return;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const c = { x: flat[i], y: flat[i + 1] };
    unit.cells.push(c);
    stampCell(c.x, c.y, pal);
  }
  spawnTrailSparks({ x: flat[flat.length - 2], y: flat[flat.length - 1], dir: unit.dir }, pal);
}

function enterPvpRoom(frame) {
  if (!frame || frame.type !== 'room') return;
  const fresh = !PVP.active || PVP.roomId !== frame.roomId;
  if (fresh) {
    Sound.stopBgm();
    G.mode = 'pvp';
    PVP.active = true;
    PVP.roomId = frame.roomId;
    PVP.lastCount = null;
    PVP.lastPhase = '';
    PVP.lastResultRound = 0;
    PVP.result = null;
    PVP.invite = null;
    PVP.incoming = null;
    PVP.inviteReturn = null;
    PVP.waitReturn = null;
    stopInviteClock();
    document.body.classList.add('mode-pvp');
    clearBoard();
    G.shake = 0; G.flash = 0;
    G.score = 0; G.combo = 0; G.best = 0; G.rank = null;
    G.prevState = null;
    const btn = $('btn-pvp-leave');
    if (btn) { btn.dataset.armed = ''; btn.classList.remove('armed'); btn.textContent = '退出'; }
    updateHud();
    updatePvpHud();
    hideOverlay();
    setState(S.COUNTDOWN);
  }
  refreshPvpConn();
  applyPvpFrame(frame);
}

function applyPvpFrame(frame) {
  const me = frame.you === 'a' ? 'a' : 'b';
  const opp = me === 'a' ? 'b' : 'a';
  PVP.you = me;
  if (frame.names) { PVP.names = frame.names; PVP.oppName = frame.names[opp] || ''; }
  PVP.round = frame.round || 1;
  PVP.target = frame.target || PVP.target || PVP_TARGET_WINS;
  if (frame.scores) PVP.scores = frame.scores;
  PVP.phase = frame.phase;

  const prevPhase = PVP.lastPhase;
  const prevOwnDir = player.dir;

  if (frame.reset) {
    occ.fill(0);
    particles.length = 0;
    floats.length = 0;
    tctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    tctx.clearRect(0, 0, W, H);
    player.cells = flatToCells(frame.cells && frame.cells[me]);
    enemy.cells = flatToCells(frame.cells && frame.cells[opp]);
    player.queue = [];
    for (const c of player.cells) stampCell(c.x, c.y, PAL.player);
    for (const c of enemy.cells) stampCell(c.x, c.y, PAL.enemy);
  } else if (frame.add) {
    appendPvpCells(player, frame.add[me], PAL.player);
    appendPvpCells(enemy, frame.add[opp], PAL.enemy);
  }

  const sm = frame[me], so = frame[opp];
  if (sm) { player.x = sm.x; player.y = sm.y; player.dir = sm.dir; player.alive = !!sm.alive; }
  if (so) { enemy.x = so.x; enemy.y = so.y; enemy.dir = so.dir; enemy.alive = !!so.alive; }

  if (frame.phase === 'playing' && sm && sm.dir !== prevOwnDir) Sound.turn();

  const cnt = frame.phase === 'countdown' ? (frame.count || '') : '';
  if (cnt && cnt !== PVP.lastCount) {
    showCountNumber(cnt);
    Sound.count(cnt === 'GO!');
  }
  PVP.lastCount = cnt;

  if (frame.phase === 'playing') {
    if (prevPhase === 'countdown') {
      cdEl.classList.remove('show');
      Sound.startBgm();
    }
    if (state !== S.PLAYING) setState(S.PLAYING);
  } else if (frame.phase === 'countdown') {
    if (state !== S.COUNTDOWN) setState(S.COUNTDOWN);
  } else if (frame.phase === 'roundover') {
    if (state !== S.ROUNDOVER) setState(S.ROUNDOVER);
    if (prevPhase === 'playing') {
      cdEl.classList.remove('show');
      Sound.stopBgm();
      Sound.crash();
      G.shake = 1;
      G.flash = 1;
      if (so && !so.alive) spawnBurst(so.x, so.y, PAL.enemy, 72, 1);
      if (sm && !sm.alive) spawnBurst(sm.x, sm.y, PAL.player, 72, 1);
      const res = frame.result;
      if (res) {
        const fy = OY + ROWS * CELL * 0.38;
        if (res.winner === 'draw') {
          addFloat('DRAW', W / 2, fy, PAL.draw, Math.max(26, CELL * 1.6));
          Sound.draw();
        } else if (res.winner === me) {
          addFloat('ROUND WIN', W / 2, fy, PAL.gold, Math.max(24, CELL * 1.5));
          Sound.win();
        } else {
          addFloat('ROUND LOST', W / 2, fy, PAL.enemy.main, Math.max(22, CELL * 1.3));
          Sound.lose();
        }
      }
    }
  }
  PVP.lastPhase = frame.phase;
  updatePvpHud();
}

function exitPvpMode() {
  PVP.active = false;
  PVP.roomId = null;
  PVP.phase = '';
  PVP.lastPhase = '';
  PVP.lastCount = null;
  PVP.invite = null;
  PVP.incoming = null;
  PVP.inviteReturn = null;
  PVP.waitReturn = null;
  stopInviteClock();
  G.mode = 'solo';
  document.body.classList.remove('mode-pvp');
  Sound.stopBgm();
  cdEl.classList.remove('show');
  clearBoard();
  G.score = 0; G.combo = 0; G.round = 1; G.shake = 0; G.flash = 0;
  G.prevState = null;
  updateHud();
  refreshPvpConn();
}

function sendPvpInput(d) {
  if (!PVP.active || !DIRS[d]) return;
  const t = performance.now();
  if (pvpLastInput.d === d && t - pvpLastInput.t < 110) return;
  pvpLastInput = { d, t };
  pvpInputChain = pvpInputChain.then(() => api('/api/pvp/input', { method: 'POST', body: { dir: d } }).catch(() => {}));
}

let leaveArmTimer = null;
function armLeavePvp() {
  if (!PVP.active) return;
  const btn = $('btn-pvp-leave');
  if (!btn) return;
  if (btn.dataset.armed === '1') {
    btn.dataset.armed = '';
    btn.classList.remove('armed');
    if (leaveArmTimer) { clearTimeout(leaveArmTimer); leaveArmTimer = null; }
    leavePvp();
    return;
  }
  btn.dataset.armed = '1';
  btn.classList.add('armed');
  btn.textContent = '确认认输？';
  showToast('再点一次“退出”即认输离场，本场判负', 'info');
  if (leaveArmTimer) clearTimeout(leaveArmTimer);
  leaveArmTimer = setTimeout(() => {
    const b = $('btn-pvp-leave');
    if (b) { b.dataset.armed = ''; b.classList.remove('armed'); b.textContent = '退出'; }
  }, 2800);
}

function leavePvp() {
  if (!PVP.active) return;
  Sound.ui();
  // 服务端会推送 room-end（reason: leave）
  api('/api/pvp/leave', { method: 'POST' }).catch(() => {});
}

function onRoomEnd(msg) {
  if (!PVP.active) return;
  if (msg.roomId && PVP.roomId && msg.roomId !== PVP.roomId) return;
  Sound.stopBgm();
  cdEl.classList.remove('show');
  const youName = (Auth.user && Auth.user.username) || '你';
  PVP.result = {
    won: !!msg.won,
    reason: msg.reason || 'score',
    scores: msg.scores || { you: 0, opp: 0 },
    round: msg.round || 1,
    opponent: msg.opponent || { id: PVP.oppId || '', username: PVP.oppName || '对手' },
    youName,
  };
  PVP.oppId = (msg.opponent && msg.opponent.id) || PVP.oppId || '';
  PVP.active = false;
  PVP.roomId = null;
  PVP.phase = '';
  // reason === 'void'：开局未得分即退出，服务端按取消处理、不计战绩，本地也不累计
  const voided = PVP.result.reason === 'void';
  if (voided) Sound.ui();
  else if (PVP.result.won) Sound.win();
  else Sound.lose();
  if (Social.stats && !voided) {
    Social.stats.games = (Social.stats.games || 0) + 1;
    if (PVP.result.won) Social.stats.wins = (Social.stats.wins || 0) + 1;
    else Social.stats.losses = (Social.stats.losses || 0) + 1;
  }
  setState(S.GAMEOVER);
  showPvpResult(PVP.result);
  refreshPvpConn();
}

function showPvpResult(res) {
  if (!res) { showMenu(); return; }
  const won = !!res.won;
  const oppName = (res.opponent && res.opponent.username) || PVP.oppName || '对手';
  const target = PVP.target || PVP_TARGET_WINS;
  let desc;
  if (res.reason === 'score') desc = won ? ('你率先拿下 ' + target + ' 个回合，赢下这场光轮对决！') : (oppName + ' 率先拿下 ' + target + ' 个回合，调整状态下一局再战');
  else if (res.reason === 'leave') desc = won ? (oppName + ' 中途认输退出，本场判你获胜') : '你已认输退出，本场判负';
  else if (res.reason === 'disconnect') desc = won ? (oppName + ' 掉线超时，本场判你获胜') : '你掉线超时，本场判负';
  else if (res.reason === 'void') desc = '对局尚未产生得分，本场已取消，不计入双方战绩';
  else desc = won ? '你赢得了这场光轮对决' : '对手赢得了这场光轮对决';
  const st = Social.stats || { wins: 0, losses: 0, games: 0 };
  const oppId = (res.opponent && res.opponent.id) || '';
  const canRematch = !!oppId && (Social.friends.some(f => f.id === oppId) || (Social.online || []).some(o => o.id === oppId));
  showPanel(
    '<div class="panel over-panel pvp-result-panel">' +
      '<div class="eyebrow' + ((won || res.reason === 'void') ? '' : ' danger') + '">PVP Result</div>' +
      '<h2 class="result-title' + (won ? ' win' : '') + '">' + (res.reason === 'void' ? 'CANCELLED' : (won ? 'VICTORY' : 'DEFEAT')) + '</h2>' +
      '<p class="desc">' + esc(desc) + '</p>' +
      '<div class="pvp-final">' +
        '<div class="pvp-final-side you"><small>' + esc(res.youName || '你') + '</small><b>' + ((res.scores && res.scores.you) | 0) + '</b></div>' +
        '<span class="pvp-final-vs">VS</span>' +
        '<div class="pvp-final-side opp"><small>' + esc(oppName) + '</small><b>' + ((res.scores && res.scores.opp) | 0) + '</b></div>' +
      '</div>' +
      '<div class="stats-grid trio">' +
        '<div class="stat-card"><span>联机胜场</span><b id="res-pvp-w">' + st.wins + '</b></div>' +
        '<div class="stat-card"><span>联机负场</span><b id="res-pvp-l">' + st.losses + '</b></div>' +
        '<div class="stat-card"><span>联机总场次</span><b id="res-pvp-g">' + st.games + '</b></div>' +
      '</div>' +
      '<button type="button" class="btn primary" data-action="rematch"' + (canRematch ? '' : ' disabled') + '>再来一局</button>' +
      '<div class="btn-row">' +
        '<button type="button" class="btn ghost" data-action="friends">好友列表</button>' +
        '<button type="button" class="btn ghost" data-action="menu">返回主菜单</button>' +
      '</div>' +
    '</div>', 'pvp-result'
  );
}

function updatePvpResultStats() {
  if (G.panelMode !== 'pvp-result') return;
  const st = Social.stats || { wins: 0, losses: 0, games: 0 };
  const w = $('res-pvp-w'), l = $('res-pvp-l'), g = $('res-pvp-g');
  if (w) w.textContent = st.wins;
  if (l) l.textContent = st.losses;
  if (g) g.textContent = st.games;
}


/* ---------- 覆盖层事件委托 ---------- */
function onOverlayClick(e) {
  const tab = e.target.closest('[data-auth-tab]');
  if (tab) { switchAuthTab(tab.dataset.authTab); return; }

  const diffBtn = e.target.closest('[data-diff]');
  if (diffBtn) {
    G.diff = diffBtn.dataset.diff;
    store.set(LS_DIFF, G.diff);
    Sound.init(); Sound.resume(); Sound.ui();
    overlay.querySelectorAll('.diff-btn').forEach(b => b.classList.toggle('active', b.dataset.diff === G.diff));
    const note = $('diff-note');
    if (note) note.textContent = DIFF[G.diff].desc;
    diffBtn.blur();
    return;
  }

  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  if (btn.tagName === 'BUTTON') btn.blur();
  Sound.init(); Sound.resume();

  const act = btn.dataset.action;
  if (act === 'start') startGame();
  else if (act === 'menu') backToMenu();
  else if (act === 'resume') togglePause();
  else if (act === 'logout') doLogout();
  else if (act === 'board') openLeaderboard();
  else if (act === 'board-close') closeBoard();
  else if (act === 'board-retry') openLeaderboard();
  else if (act === 'retry-sync') {
    if (G.syncState === 'sending') return;
    showGameOver();
    submitScore();
  }
  else if (act === 'friends') openFriends();
  else if (act === 'friends-close') closeFriends();
  else if (act === 'online') {
    openOnline(G.panelMode === 'friends' ? 'friends' : (G.panelMode === 'pvp-result' ? 'pvp-result' : 'menu'));
  }
  else if (act === 'online-close') closeOnline();
  else if (act === 'online-from-friends') openOnline('friends');
  else if (act === 'online-add') addOnlineFriend(btn.dataset.uid);
  else if (act === 'profile') showProfile();
  else if (act === 'profile-close') closeProfile();
  else if (act === 'copy-gid') copyText(Social.gameId, '已复制游戏 ID');
  else if (act === 'friend-accept') respondFriend(btn.dataset.rid, true);
  else if (act === 'friend-decline') respondFriend(btn.dataset.rid, false);
  else if (act === 'friend-remove') removeFriend(btn.dataset.uid);
  else if (act === 'friend-invite') inviteFriend(btn.dataset.uid);
  else if (act === 'invite-accept') acceptInvite();
  else if (act === 'invite-decline') declineInvite();
  else if (act === 'invite-cancel') cancelInvite();
  else if (act === 'rematch') rematch();
}

/* ============================================================
   12. 启动
   ============================================================ */
function buildNoiseLayer() {
  const el = $('noise');
  if (!el) return;
  try {
    const n = 128;
    const c = document.createElement('canvas');
    c.width = n; c.height = n;
    const x = c.getContext('2d');
    const img = x.createImageData(n, n);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = (Math.random() * 255) | 0;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    el.style.backgroundImage = 'url(' + c.toDataURL('image/png') + ')';
  } catch (e) {}
}

function boot() {
  buildShell();
  isTouch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  if (isTouch) document.body.classList.add('touch');
  buildNoiseLayer();

  const savedDiff = store.get(LS_DIFF, 'normal');
  G.diff = DIFF[savedDiff] ? savedDiff : 'normal';
  Sound.muted = store.get(LS_MUTE, '0') === '1';
  updateSoundIcon();
  Auth.token = store.get(LS_TOKEN, '') || null;

  layout();
  clearBoard();
  updateHud();
  updateUserChip();
  bindEvents();

  setState(S.AUTH);
  showPanel(
    '<div class="panel auth-panel">' +
      '<div class="eyebrow">Neon Grid Arcade</div>' +
      '<h1 class="title">LIGHTCYCLES</h1>' +
      '<div class="subtitle">光轮对决</div>' +
      '<div class="divider"></div>' +
      '<div class="auth-loading">正在连接霓虹网格…</div>' +
    '</div>', 'boot'
  );

  requestAnimationFrame((t) => { lastT = t; requestAnimationFrame(frame); });

  // 恢复登录态：HttpOnly Cookie 或本地 Token 任一有效即可
  api('/api/me').then((d) => {
    if (d && d.user) {
      Auth.user = d.user;
      if (d.social) applySocial(d.social);
      else if (d.user.gameId) Social.gameId = d.user.gameId;
      onAuthed(true);
    } else {
      showAuth();
    }
  }).catch((err) => {
    if (err && err.status === 401) { showAuth(); return; }
    if (navigator.onLine === false) {
      showAuth('当前处于离线状态：游戏已从本地缓存启动，连接网络后即可登录并同步成绩。', 'err');
    } else {
      showAuth('无法连接服务器，请稍后重试，或通过 node server.js 启动后访问。', 'err');
    }
  });
}

// PWA：注册 Service Worker（可安装到桌面/主屏幕、离线壳加速；/api/ 始终直连）
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
}

boot();

})();
