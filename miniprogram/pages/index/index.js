const { createGame, DIFF, ST, DIRS, COLS, ROWS } = require('../../lib/engine');
const { createRenderer } = require('../../lib/render');
const { getTheme } = require('../../lib/theme');
const { createStore, passwordPolicy } = require('../../lib/store');
const { createSound } = require('../../lib/sound');

const store = createStore();
const sound = createSound();
const DIFF_KEYS = ['easy', 'normal', 'hard', 'master'];
const PW_HINT = '口令需大于 8 位，且包含大写、小写、数字、符号中的至少三类';

/** 注册口令强度条：与 Web 端 updatePwMeter 同一套规则与文案 */
function pwMeterOf(pw) {
    const val = String(pw || '');
    const pol = passwordPolicy(val);
    let level = 0;
    if (val) {
        if (val.length >= 9) level++;
        if (pol.classes >= 3) level++;
        if (pol.classes === 4) level++;
        if (val.length >= 12) level++;
        level = Math.min(4, level);
        if (!pol.ok) level = Math.min(level, 2);
    }
    const text = val
        ? (pol.ok ? ('强口令 ✓ 强度：' + (level >= 4 ? '极强' : (level === 3 ? '强' : '合格'))) : pol.msg)
        : PW_HINT;
    const cls = val ? (pol.ok ? 'ok' : 'bad') : '';
    return { level, text, cls };
}

function pad2(n) { return n < 10 ? '0' + n : String(n); }
function initialOf(name) {
    const s = String(name || '?').trim();
    if (!s) return '?';
    return s.slice(0, 1).toUpperCase();
}
function diffListOf(active) {
    return DIFF_KEYS.map((k) => ({ key: k, name: DIFF[k].name, active: k === active }));
}
/** 时长文案：与 Web 端个人中心 fmtDuration 保持一致 */
function fmtDuration(sec) {
    const s0 = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s0 / 3600);
    const m = Math.floor((s0 % 3600) / 60);
    const s = s0 % 60;
    if (h > 0) return h + ' 小时 ' + m + ' 分';
    if (m > 0) return m + ' 分 ' + s + ' 秒';
    return s + ' 秒';
}
function fmtDate(ts) {
    if (!ts) return '—';
    try {
        const d = new Date(ts);
        return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    } catch (e) { return '—'; }
}
const PROFILE_EMPTY = {
    timeText: '0 秒',
    rankText: '未上榜',
    rankSub: '完成一局单机挑战即可上榜',
    best: 0,
    bestSub: '还没有上榜成绩',
    plays: 0,
    createdText: '',
    changedText: '尚未修改过口令',
    gameId: '',
    username: '',
    initial: '?',
};

Page({
    data: {
        theme: 'classic',
        themeName: '极光霓虹',
        otherName: '落日霓虹',
        state: 'boot',
        panel: 'boot',
        navTop: 60,
        muted: false,
        showDpad: false,
        userInitial: '?',
        hud: { show: false, score: 0, combo: 0, roundText: '01', speedPct: 0, best: 0 },

        // 登录 / 注册
        authMode: 'login',
        authUser: '',
        authPass: '',
        authMsg: '',
        authMsgType: 'info',
        authBusy: false,
        pwLevel: 0,
        pwText: PW_HINT,
        pwCls: '',

        // 主菜单
        username: '',
        gameId: '',
        userSub: '还没有上榜成绩',
        userBest: 0,
        userRankText: '—',
        recordText: '',
        diff: 'normal',
        diffList: diffListOf('normal'),
        diffNote: DIFF.normal.desc,

        // 结算
        over: { score: 0, round: 1, maxCombo: 0, best: 0, record: false, syncText: '', syncType: 'ok' },

        // 排行榜
        board: { desc: '', rows: [], me: '', loading: true },

        // 个人中心
        profile: PROFILE_EMPTY,
        cpwCur: '',
        cpwNew: '',
        cpwConf: '',
        cpwLevel: 0,
        cpwText: PW_HINT,
        cpwCls: '',
        cpwMsg: '',
        cpwMsgType: 'info',
        cpwBusy: false,
    },

    /* ==================== 生命周期 ==================== */
    onLoad() {
        const themeKey = store.getPref('theme', 'classic');
        const theme = getTheme(themeKey);
        const diff = DIFF[store.getPref('diff', 'normal')] ? store.getPref('diff', 'normal') : 'normal';
        sound.setMuted(store.getPref('muted', false) === true);

        let info = {};
        try {
            info = (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()) || {};
        } catch (e) { info = {}; }
        this.W = info.windowWidth || 375;
        this.H = info.windowHeight || 667;
        this.DPR = Math.min(2, info.pixelRatio || 2);
        let top = (info.statusBarHeight || 24) + 44;
        try {
            const rect = wx.getMenuButtonBoundingClientRect ? wx.getMenuButtonBoundingClientRect() : null;
            if (rect && rect.bottom) top = rect.bottom + 8;
        } catch (e) { /* 使用默认安全高度 */ }

        this.user = store.currentUser();
        this._hud = { score: -1, combo: -1, round: -1, speedPct: -1, best: -1 };
        this.lastT = 0;
        this.rafId = null;
        this.destroyed = false;
        this.pageState = 'boot';
        this.boardReturn = 'menu';
        this.prevState = null;
        this.swipe = null;
        this.playAcc = 0;      // 单机游玩时长累计（秒）
        this.profileReturn = 'menu';

        this.setData({
            theme: theme.key,
            themeName: theme.name,
            otherName: theme.otherName,
            navTop: top,
            muted: sound.isMuted(),
            diff,
            diffList: diffListOf(diff),
            diffNote: DIFF[diff].desc,
            userInitial: initialOf(this.user && this.user.username),
        });
    },

    onReady() {
        this.initCanvas(0);
    },

    onShow() {
        if (this.canvas && !this.rafId) {
            this.lastT = 0;
            this.scheduleLoop();
        }
        if (this.pageState === 'playing' || this.pageState === 'countdown' || this.pageState === 'roundover') {
            // 从后台返回时不直接开打，先停在暂停面板
            this.pauseNow();
        }
    },

    onHide() {
        this.flushPlaytime();
        this.stopLoop();
        sound.stopBgm();
    },

    onUnload() {
        this.flushPlaytime();
        this.destroyed = true;
        this.stopLoop();
        sound.stopBgm();
    },

    onShareAppMessage() {
        const best = (this.user && this.user.best) || 0;
        return {
            title: best > 0 ? ('我在霓虹光轮拿下 ' + best + ' 分，敢来挑战吗？') : 'LIGHTCYCLES 霓虹光轮 · 双主题光轮对决',
            path: '/pages/index/index',
        };
    },

    /* ==================== Canvas 初始化与主循环 ==================== */
    initCanvas(attempt) {
        if (this.destroyed) return;
        const query = wx.createSelectorQuery().in(this);
        query.select('#game').fields({ node: true, size: true }).exec((res) => {
            if (this.destroyed) return;
            const hit = res && res[0];
            if (!hit || !hit.node) {
                if (attempt < 8) {
                    setTimeout(() => this.initCanvas(attempt + 1), 90);
                } else {
                    this.setData({ panel: 'boot', state: 'boot' });
                }
                return;
            }
            const canvas = hit.node;
            const ctx = canvas.getContext('2d');
            this.canvas = canvas;
            this.ctx = ctx;
            this.W = hit.width || this.W;
            this.H = hit.height || this.H;
            const dpr = this.DPR;
            canvas.width = Math.round(this.W * dpr);
            canvas.height = Math.round(this.H * dpr);
            this.renderer = createRenderer(ctx);
            this.bootFlow();
            this.lastT = 0;
            this.scheduleLoop();
        });
    },

    scheduleLoop() {
        if (this.destroyed || !this.canvas || this.rafId) return;
        const step = () => {
            this.rafId = null;
            if (this.destroyed) return;
            const now = Date.now();
            let dt = this.lastT ? (now - this.lastT) / 1000 : 0;
            this.lastT = now;
            if (dt > 0.05) dt = 0.05;
            if (dt < 0) dt = 0;
            try {
                this.tick(dt);
            } catch (e) { /* 单帧异常不终止主循环 */ }
            this.scheduleLoop();
        };
        if (this.canvas.requestAnimationFrame) {
            this.rafId = this.canvas.requestAnimationFrame(step);
        } else {
            this.rafId = setTimeout(step, 16);
        }
    },

    stopLoop() {
        if (!this.rafId) return;
        try {
            if (this.canvas && this.canvas.cancelAnimationFrame) this.canvas.cancelAnimationFrame(this.rafId);
            else clearTimeout(this.rafId);
        } catch (e) { /* 忽略 */ }
        this.rafId = null;
    },

    tick(dt) {
        if (!this.renderer) return;
        const eng = this.eng;
        const showBoard = !(this.pageState === 'auth' || this.pageState === 'menu' || this.pageState === 'boot');
        if (eng && (this.pageState === 'playing' || this.pageState === 'countdown' || this.pageState === 'roundover')) {
            // 单机游玩时长：仅在倒计时/对局/回合结算阶段累计（页面切后台时主循环已停止）
            if (this.user) {
                this.playAcc = (this.playAcc || 0) + dt;
                if (this.playAcc >= 20) this.flushPlaytime();
            }
            eng.update(dt);
            this.handleEvents(eng.drainEvents());
            this.syncHud();
        }
        if (this.pageState !== 'paused') this.renderer.update(dt);
        this.renderer.render(eng ? eng.game : null, showBoard);
    },

    /* ==================== 布局 ==================== */
    applyLayout() {
        if (!this.renderer) return;
        const W = this.W;
        const H = this.H;
        const inGame = this.pageState === 'playing' || this.pageState === 'countdown' || this.pageState === 'roundover' || this.pageState === 'paused';
        const topPad = this.data.navTop + (inGame ? 78 : 16);
        const bottomPad = inGame ? Math.round(W * 0.42) : 20;
        const availH = Math.max(120, H - topPad - bottomPad);
        let CELL = Math.floor(Math.min((W - 28) / COLS, availH / ROWS));
        if (CELL < 6) CELL = 6;
        const gw = CELL * COLS;
        const gh = CELL * ROWS;
        const OX = Math.max(6, Math.round((W - gw) / 2));
        const OY = Math.round(topPad + Math.max(0, (availH - gh) / 2));
        this.layout = { W, H, DPR: this.DPR, CELL, OX, OY, gw, gh };
        this.renderer.configure({
            W, H, DPR: this.DPR, CELL, OX, OY, themeKey: this.data.theme,
        });
    },

    /* ==================== 启动流程 ==================== */
    bootFlow() {
        this.applyLayout();
        if (this.user) {
            this.goMenu(true);
        } else {
            this.openAuth();
        }
    },

    setPageState(next) {
        this.pageState = next;
        const inGame = next === 'playing' || next === 'countdown' || next === 'roundover';
        this.setData({
            state: next,
            showDpad: inGame,
            'hud.show': inGame || next === 'paused',
        });
        this.applyLayout();
    },

    /* ==================== 登录 / 注册 ==================== */
    openAuth(msg, type) {
        const m = pwMeterOf('');
        this.setData({
            panel: 'auth',
            authMode: 'login',
            authPass: '',
            authMsg: msg || '',
            authMsgType: type || 'info',
            authBusy: false,
            pwLevel: m.level,
            pwText: m.text,
            pwCls: m.cls,
            otherName: getTheme(this.data.theme).otherName,
        });
        this.setPageState('auth');
    },

    switchAuthTab(e) {
        const mode = e.currentTarget.dataset.mode === 'register' ? 'register' : 'login';
        if (mode === this.data.authMode) return;
        sound.ui();
        const m = pwMeterOf(mode === 'register' ? this.data.authPass : '');
        this.setData({
            authMode: mode,
            authMsg: '',
            authMsgType: 'info',
            pwLevel: m.level,
            pwText: m.text,
            pwCls: m.cls,
        });
    },

    onAuthUser(e) { this.setData({ authUser: e.detail.value }); },
    onAuthPass(e) {
        const v = e.detail.value;
        const m = pwMeterOf(v);
        this.setData({ authPass: v, pwLevel: m.level, pwText: m.text, pwCls: m.cls });
    },

    submitAuth() {
        if (this.data.authBusy) return;
        const mode = this.data.authMode;
        const username = String(this.data.authUser || '').trim();
        const password = String(this.data.authPass || '');
        const fail = (msg) => {
            sound.error();
            this.setData({ authMsg: msg, authMsgType: 'err', authBusy: false });
        };
        if (mode === 'register') {
            if (!/^[\u4e00-\u9fa5A-Za-z0-9_-]{2,16}$/.test(username)) {
                fail('昵称需为 2–16 位中英文、数字、下划线或短横线');
                return;
            }
            if (!passwordPolicy(password).ok) {
                fail('口令强度不足，请按上方提示调整后再注册');
                return;
            }
        } else if (username.length < 2 || password.length < 1) {
            fail('请输入昵称和密码');
            return;
        }
        this.setData({ authBusy: true, authMsg: mode === 'login' ? '正在验证身份…' : '正在创建账号…', authMsgType: 'info' });
        const res = mode === 'login' ? store.login({ username, password }) : store.register({ username, password });
        if (!res.ok) { fail(res.error || '操作失败，请重试'); return; }
        this.user = res.user;
        sound.unlock();
        sound.success();
        this.setData({ authBusy: false, authPass: '', authMsg: '' });
        if (mode === 'register' && res.user && res.user.gameId) {
            try {
                if (wx.showToast) wx.showToast({ title: '注册成功 · 游戏 ID ' + res.user.gameId, icon: 'none', duration: 2000 });
            } catch (e) { /* 提示失败不影响进入菜单 */ }
        }
        this.goMenu(false);
    },

    logout() {
        this.flushPlaytime();
        store.logout();
        this.user = null;
        this.eng = null;
        this.playAcc = 0;
        sound.stopBgm();
        sound.ui();
        this.setData({
            userInitial: '?', username: '', gameId: '', authUser: '', authPass: '',
            profile: PROFILE_EMPTY, cpwCur: '', cpwNew: '', cpwConf: '',
            cpwLevel: 0, cpwText: PW_HINT, cpwCls: '', cpwMsg: '', cpwMsgType: 'info', cpwBusy: false,
        });
        this.openAuth();
    },

    /* ==================== 主题 / 静音 / 难度 ==================== */
    toggleTheme() {
        const next = getTheme(this.data.theme).otherKey;
        const theme = getTheme(next);
        store.setPref('theme', next);
        this.setData({ theme: theme.key, themeName: theme.name, otherName: theme.otherName });
        sound.ui();
        this.applyLayout();
    },

    toggleMute() {
        const muted = !this.data.muted;
        sound.setMuted(muted);
        store.setPref('muted', muted);
        this.setData({ muted });
        sound.ui();
    },

    pickDiff(e) {
        const key = e.currentTarget.dataset.diff;
        if (!DIFF[key] || key === this.data.diff) return;
        store.setPref('diff', key);
        sound.ui();
        this.setData({ diff: key, diffList: diffListOf(key), diffNote: DIFF[key].desc });
    },

    /* ==================== 主菜单 ==================== */
    goMenu(silent) {
        if (!this.user) { this.openAuth(); return; }
        if (!silent) sound.ui();
        this.eng = null;
        this.renderer && this.renderer.resetFx();
        this.setPageState('menu');
        this.refreshMenu();
        this.setData({ panel: 'menu' });
    },

    refreshMenu() {
        const u = this.user || {};
        const best = u.best || 0;
        this.setData({
            username: u.username || '',
            gameId: u.gameId || '',
            userInitial: initialOf(u.username),
            userBest: best,
            userRankText: u.rank ? ('#' + u.rank) : '—',
            userSub: best > 0 ? ('最高 ' + best + (u.rank ? ' · 本机第 ' + u.rank + ' 名' : '')) : '还没有上榜成绩',
            recordText: '个人最高 ' + best + ' · 本机排名 ' + (u.rank ? '#' + u.rank : '—'),
            diffList: diffListOf(this.data.diff),
            diffNote: DIFF[this.data.diff].desc,
            otherName: getTheme(this.data.theme).otherName,
        });
    },

    /** 点击游戏 ID 卡片复制 8 位 ID 并提示 */
    copyGameId() {
        const gid = String(this.data.gameId || (this.user && this.user.gameId) || '');
        if (!/^\d{8}$/.test(gid)) return;
        sound.ui();
        try {
            wx.setClipboardData({
                data: gid,
                success: () => {
                    try {
                        if (wx.hideToast) wx.hideToast();
                        if (wx.showToast) wx.showToast({ title: '已复制游戏 ID', icon: 'none', duration: 1600 });
                    } catch (e) { /* 提示失败不影响复制 */ }
                },
            });
        } catch (e) { /* 低版本基础库无剪贴板能力时忽略 */ }
    },

    backToMenu() {
        this.flushPlaytime();
        sound.stopBgm();
        sound.ui();
        this.eng = null;
        if (this.renderer) this.renderer.resetFx();
        if (!this.user) { this.openAuth(); return; }
        this.setPageState('menu');
        this.refreshMenu();
        this.setData({ panel: 'menu', 'hud.show': false });
    },

    /* ==================== 开局 / 暂停 ==================== */
    startGame() {
        if (!this.user) { this.openAuth(); return; }
        sound.unlock();
        sound.ui();
        this.eng = createGame(this.data.diff);
        this.userBest = this.user.best || 0;
        this.newRecord = false;
        if (this.renderer) this.renderer.resetFx();
        this._hud = { score: -1, combo: -1, round: -1, speedPct: -1, best: -1 };
        this.eng.start();
        this.setData({ panel: '' });
        this.setPageState('countdown');
        this.syncHud();
    },

    pauseNow() {
        if (this.pageState !== 'playing' && this.pageState !== 'countdown' && this.pageState !== 'roundover') return;
        this.prevState = this.pageState;
        sound.stopBgm();
        this.setPageState('paused');
        this.setData({ panel: 'pause', showDpad: false });
        sound.ui();
    },

    togglePause() {
        if (this.pageState === 'paused') {
            const prev = this.prevState || 'playing';
            this.prevState = null;
            this.setData({ panel: '', showDpad: true });
            this.setPageState(prev);
            sound.unlock();
            if (prev === 'playing') sound.startBgm();
            sound.ui();
        } else {
            this.pauseNow();
        }
    },

    /* ==================== 引擎事件 ==================== */
    handleEvents(evs) {
        const r = this.renderer;
        const theme = getTheme(this.data.theme);
        const pal = theme.palette;
        const L = this.layout;
        const g = this.eng.game;
        for (let i = 0; i < evs.length; i++) {
            const ev = evs[i];
            switch (ev.type) {
                case 'trail': {
                    const who = ev.who === 'enemy' ? g.enemy : g.player;
                    r.spawnTrail(ev.who, ev.x, ev.y, who.dir);
                    break;
                }
                case 'turn': sound.turn(); break;
                case 'count': sound.count(ev.n === 0); break;
                case 'go': sound.startBgm(); this.setPageState('playing'); break;
                case 'crash': r.kick(); sound.crash(); break;
                case 'burst': r.spawnBurst(ev.who, ev.x, ev.y, 1); break;
                case 'win': {
                    sound.win();
                    const p = r.gridToXY(ev.x, ev.y);
                    r.addFloat('+' + ev.gain, p.x, p.y - L.CELL * 0.6, pal.gold, Math.max(20, L.CELL * 1.5));
                    break;
                }
                case 'draw': {
                    sound.draw();
                    r.addFloat('DRAW', L.OX + L.gw / 2, L.OY + L.gh * 0.36, pal.draw, Math.max(24, L.CELL * 1.8));
                    break;
                }
                case 'lose': sound.lose(); break;
                case 'gameover': this.onGameOver(); break;
                default: break;
            }
        }
    },

    syncHud() {
        const g = this.eng.game;
        const cfg = DIFF[g.diff];
        const best = Math.max(this.userBest || 0, g.score);
        const speedPct = Math.round(((cfg.base - g.interval) / Math.max(1, cfg.base - cfg.min)) * 100);
        const c = this._hud;
        if (c.score === g.score && c.combo === g.combo && c.round === g.round && c.speedPct === speedPct && c.best === best) return;
        this._hud = { score: g.score, combo: g.combo, round: g.round, speedPct, best };
        this.setData({
            hud: {
                show: true,
                score: g.score,
                combo: g.combo,
                roundText: pad2(g.round),
                speedPct,
                best,
            },
        });
    },

    /* ==================== 结算（本机榜） ==================== */
    onGameOver() {
        sound.stopBgm();
        this.flushPlaytime();
        const g = this.eng.game;
        const res = store.submitScore(this.user.id, {
            score: g.score,
            round: g.round,
            maxCombo: g.maxCombo,
            difficulty: g.diff,
        });
        if (!res.ok) {
            // 账号档案意外丢失：回到登录页
            store.logout();
            this.user = null;
            this.openAuth(res.error || '登录状态已失效，请重新登录', 'err');
            return;
        }
        this.user = res.user || store.currentUser() || this.user;
        this.userBest = res.best || 0;
        const record = !!res.isNewBest && g.score > 0;
        let syncText;
        if (res.best > 0) {
            syncText = '成绩已保存 · 个人最高 ' + res.best + (res.rank ? ' · 本机排名 #' + res.rank : '');
        } else {
            syncText = '成绩已保存 · 本局未得分，尚未上榜';
        }
        this.setData({
            over: {
                score: g.score,
                round: g.round,
                maxCombo: g.maxCombo,
                best: Math.max(res.best || 0, g.score),
                record,
                syncText,
                syncType: 'ok',
            },
        });
        this.setPageState('gameover');
        this.setData({ panel: 'gameover', showDpad: false });
        this._hud = { score: -1, combo: -1, round: -1, speedPct: -1, best: -1 };
    },

    /* ==================== 排行榜 ==================== */
    openBoard() {
        const returnTo = this.pageState === 'auth' ? 'auth'
            : this.pageState === 'gameover' ? 'gameover'
            : (this.pageState === 'playing' || this.pageState === 'countdown' || this.pageState === 'roundover') ? 'pause'
            : this.pageState === 'paused' ? 'pause' : 'menu';
        if (returnTo === 'pause' && this.pageState !== 'paused') this.pauseNow();
        this.boardReturn = returnTo;
        sound.ui();

        const uid = this.user && this.user.id;
        const data = store.leaderboard(uid, 20);
        const rows = data.top.map((it) => ({
            rank: it.rank,
            id: it.rank,
            name: it.username,
            initial: initialOf(it.username),
            sub: [DIFF[it.bestDifficulty] ? DIFF[it.bestDifficulty].name : '', '回合 ' + (it.bestRound || 0)].filter(Boolean).join(' · '),
            pts: it.best,
            me: it.isMe,
            cls: (it.isMe ? ' me' : '') + (it.rank <= 3 ? ' top' + it.rank : ''),
        }));
        let desc = '本机共有 ' + data.total + ' 位玩家上榜 · 仅统计本机注册的档案';
        let me = '登录后即可上榜，成绩会记入本机排行榜';
        if (uid) {
            me = data.me
                ? ('我的排名：#' + data.me.rank + ' · 个人最高 ' + data.me.best)
                : '还没有上榜成绩，去游戏里留下你的第一条光轨';
        }
        this.setData({
            panel: 'board',
            board: { desc, rows, me, loading: false },
        });
    },

    closeBoard() {
        sound.ui();
        const to = this.boardReturn || 'menu';
        if (to === 'auth') { this.setData({ panel: 'auth' }); return; }
        if (to === 'gameover') { this.setData({ panel: 'gameover' }); return; }
        if (to === 'pause') { this.setData({ panel: 'pause' }); return; }
        this.refreshMenu();
        this.setData({ panel: 'menu' });
    },

    /* ==================== 游玩时长累计 ==================== */
    /** 把已累计的整秒游玩时长写入本机档案（对局中每满 20 秒、结算、返回菜单、切后台、登出时调用） */
    flushPlaytime() {
        if (!this.user) { this.playAcc = 0; return; }
        const whole = Math.floor(this.playAcc || 0);
        if (whole < 1) return;
        this.playAcc -= whole;
        const res = store.addPlaySeconds(this.user.id, whole);
        if (res && res.ok && res.added > 0) {
            this.user.playSeconds = res.playSeconds;
        }
    },

    /* ==================== 个人中心 ==================== */
    profileView(p) {
        const rankTxt = p.rank ? ('#' + p.rank) : '未上榜';
        const rankSub = p.rank ? ('本机共 ' + (p.rankedTotal || 0) + ' 位玩家上榜') : '完成一局单机挑战即可上榜';
        const diffName = DIFF[p.bestDifficulty] ? DIFF[p.bestDifficulty].name : '普通';
        const bestSub = p.best > 0 ? ('第 ' + (p.bestRound || 1) + ' 回合 · ' + diffName) : '还没有上榜成绩';
        return {
            timeText: fmtDuration(p.playSeconds),
            rankText: rankTxt,
            rankSub,
            best: p.best | 0,
            bestSub,
            plays: p.plays | 0,
            createdText: '注册于 ' + fmtDate(p.createdAt) + (p.lastPlayAt ? ' · 最近游玩 ' + fmtDate(p.lastPlayAt) : ''),
            changedText: p.passwordChangedAt ? ('最近改密：' + fmtDate(p.passwordChangedAt)) : '尚未修改过口令',
            gameId: p.gameId || '',
            username: p.username || '',
            initial: initialOf(p.username),
        };
    },

    openProfile() {
        if (!this.user) { this.openAuth(); return; }
        sound.ui();
        this.flushPlaytime();
        const res = store.profile(this.user.id);
        if (!res.ok) {
            store.logout();
            this.user = null;
            this.openAuth(res.error || '登录状态已失效，请重新登录', 'err');
            return;
        }
        const m = pwMeterOf('');
        this.profileReturn = this.pageState === 'menu' ? 'menu' : (this.boardReturn || 'menu');
        this.setData({
            panel: 'profile',
            profile: this.profileView(res.profile),
            cpwCur: '', cpwNew: '', cpwConf: '',
            cpwLevel: m.level, cpwText: m.text, cpwCls: m.cls,
            cpwMsg: '', cpwMsgType: 'info', cpwBusy: false,
        });
    },

    closeProfile() {
        sound.ui();
        this.refreshMenu();
        this.setData({
            panel: 'menu',
            cpwCur: '', cpwNew: '', cpwConf: '',
            cpwLevel: 0, cpwText: PW_HINT, cpwCls: '', cpwMsg: '', cpwMsgType: 'info', cpwBusy: false,
        });
    },

    onCpwCur(e) { this.setData({ cpwCur: (e && e.detail && e.detail.value) || '' }); },
    onCpwNew(e) {
        const v = (e && e.detail && e.detail.value) || '';
        const m = pwMeterOf(v);
        this.setData({ cpwNew: v, cpwLevel: m.level, cpwText: m.text, cpwCls: m.cls });
    },
    onCpwConf(e) { this.setData({ cpwConf: (e && e.detail && e.detail.value) || '' }); },

    submitChangePassword() {
        if (this.data.cpwBusy) return;
        if (!this.user) { this.openAuth(); return; }
        const currentPassword = String(this.data.cpwCur || '');
        const newPassword = String(this.data.cpwNew || '');
        const confirmPw = String(this.data.cpwConf || '');
        const say = (msg, type) => {
            sound.error();
            this.setData({ cpwMsg: msg, cpwMsgType: type || 'err', cpwBusy: false });
        };
        if (!currentPassword) { say('请输入当前口令'); return; }
        const pol = passwordPolicy(newPassword);
        if (!pol.ok) { say('新口令强度不足：' + pol.msg); return; }
        if (newPassword === currentPassword) { say('新口令不能与当前口令相同'); return; }
        if (confirmPw !== newPassword) { say('两次输入的新口令不一致'); return; }
        this.setData({ cpwBusy: true, cpwMsg: '正在修改…', cpwMsgType: 'info' });
        const res = store.changePassword(this.user.id, { currentPassword, newPassword });
        if (!res.ok) { say(res.error || '修改失败，请重试'); return; }
        sound.success();
        if (res.user) this.user = res.user;
        const p = store.profile(this.user.id);
        const m = pwMeterOf('');
        this.setData({
            cpwBusy: false,
            cpwCur: '', cpwNew: '', cpwConf: '',
            cpwLevel: m.level, cpwText: m.text, cpwCls: m.cls,
            cpwMsg: '口令已修改，请牢记新口令',
            cpwMsgType: 'ok',
            profile: p.ok ? this.profileView(p.profile) : this.data.profile,
        });
        try {
            if (wx.showToast) wx.showToast({ title: '口令修改成功', icon: 'none', duration: 1800 });
        } catch (e) { /* 提示失败不影响改密结果 */ }
    },

    /* ==================== 输入 ==================== */
    onDpad(e) {
        const dir = e.currentTarget.dataset.dir;
        if (!this.eng) return;
        if (this.eng.queueDir(dir)) sound.turn();
    },

    onStageTouchStart(e) {
        const t = e.touches && e.touches[0];
        if (!t) return;
        this.swipe = { x: t.clientX, y: t.clientY, t: Date.now() };
    },

    onStageTouchEnd(e) {
        const s = this.swipe;
        this.swipe = null;
        if (!s || !this.eng) return;
        if (this.pageState !== 'playing' && this.pageState !== 'countdown') return;
        const t = (e.changedTouches && e.changedTouches[0]) || null;
        if (!t) return;
        const dx = t.clientX - s.x;
        const dy = t.clientY - s.y;
        const adx = Math.abs(dx);
        const ady = Math.abs(dy);
        if (Math.max(adx, ady) < 22) return;
        const dir = adx > ady ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
        if (this.eng.queueDir(dir)) sound.turn();
    },
});
