/**
 * 本机账号 / 会话 / 排行榜 / 偏好存储（本地实现）
 * 数据落在 wx storage；接口按「开放注册 + 登录门禁 + 最高分榜」组织，
 * 与 Web 版服务端语义一致，只是账号与榜单仅存在本机。
 */
const { sha256 } = require('./sha256');

const K_ACCOUNTS = 'lc.accounts.v1';
const K_SESSION = 'lc.session.v1';
const K_PREFS = 'lc.prefs.v1';
const SESSION_TTL = 30 * 24 * 3600 * 1000;
const USERNAME_RE = /^[\u4e00-\u9fa5A-Za-z0-9_-]{2,16}$/;
const GAME_ID_RE = /^\d{8}$/;
const DIFF_KEYS = ['easy', 'normal', 'hard', 'master'];

/**
 * 强口令策略（与 Web 服务端 / 前端保持完全一致）：
 * 长度 ≥ 9 且 ≤ 72；大写字母、小写字母、数字、符号四类中至少包含三类。
 */
function passwordPolicy(pw) {
    const s = String(pw == null ? '' : pw);
    if (s.length < 9) return { ok: false, msg: '口令需大于 8 位（至少 9 位）', classes: 0, score: 0 };
    if (s.length > 72) return { ok: false, msg: '口令不能超过 72 位', classes: 0, score: 0 };
    let classes = 0;
    if (/[a-z]/.test(s)) classes++;
    if (/[A-Z]/.test(s)) classes++;
    if (/[0-9]/.test(s)) classes++;
    if (/[^A-Za-z0-9]/.test(s)) classes++;
    if (classes < 3) return { ok: false, msg: '口令需包含大写字母、小写字母、数字、符号中的至少三类', classes, score: 0 };
    const score = 1 + (classes === 4 ? 1 : 0) + (s.length >= 12 ? 1 : 0) + (s.length >= 16 ? 1 : 0);
    return { ok: true, msg: '强口令', classes, score: Math.min(4, score) };
}

/** 生成未被占用的 8 位数字游戏 ID */
function genGameId(accounts) {
    const used = new Set((accounts || []).map((u) => String((u && u.gameId) || '')));
    for (let i = 0; i < 500; i++) {
        const id = String(10000000 + Math.floor(Math.random() * 90000000));
        if (!used.has(id)) return id;
    }
    // 极端冲突时顺序兜底
    let n = 10000000;
    while (used.has(String(n))) n++;
    return String(n);
}

function defaultAdapter() {
    if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
        return {
            get(key) {
                try {
                    const v = wx.getStorageSync(key);
                    return v === '' || v === undefined ? undefined : v;
                } catch (e) { return undefined; }
            },
            set(key, value) {
                try { wx.setStorageSync(key, value); } catch (e) { /* 存储写入失败不阻塞游戏 */ }
            },
        };
    }
    const mem = {};
    return {
        get(key) { return mem[key]; },
        set(key, value) { mem[key] = value; },
    };
}

function randHex(n) {
    let s = '';
    const t = Date.now().toString(16);
    for (let i = 0; i < n; i++) {
        s += Math.floor(Math.random() * 16).toString(16);
        if (i % 7 === 6) s += t[(i >> 3) % t.length];
    }
    return s.slice(0, n);
}

function createStore(adapter) {
    const storage = adapter || defaultAdapter();

    function readAccounts() {
        const list = storage.get(K_ACCOUNTS);
        return Array.isArray(list) ? list : [];
    }
    function writeAccounts(list) { storage.set(K_ACCOUNTS, list); }

    function readPrefs() {
        const p = storage.get(K_PREFS);
        return p && typeof p === 'object' ? p : {};
    }

    function ranked(accounts) {
        return accounts
            .filter((u) => (u.best || 0) > 0)
            .sort((a, b) => (b.best || 0) - (a.best || 0) || (a.bestAt || 0) - (b.bestAt || 0));
    }

    function rankOf(accounts, uid) {
        const list = ranked(accounts);
        for (let i = 0; i < list.length; i++) if (list[i].id === uid) return i + 1;
        return null;
    }

    /** 老档案迁移：缺失或非法 gameId 时补发 8 位数字 ID 并落盘 */
    function ensureGameId(acc, accounts) {
        if (!GAME_ID_RE.test(String(acc.gameId || ''))) {
            acc.gameId = genGameId(accounts);
            writeAccounts(accounts);
        }
        return acc.gameId;
    }

    function publicUser(acc, accounts) {
        if (!acc) return null;
        const list = accounts || readAccounts();
        return {
            id: acc.id,
            username: acc.username,
            gameId: ensureGameId(acc, list),
            best: acc.best || 0,
            bestRound: acc.bestRound || 0,
            bestCombo: acc.bestCombo || 0,
            bestDifficulty: acc.bestDifficulty || '',
            bestAt: acc.bestAt || 0,
            plays: acc.plays || 0,
            rank: rankOf(list, acc.id),
            createdAt: acc.createdAt || 0,
            playSeconds: acc.playSeconds || 0,
            lastPlayAt: acc.lastPlayAt || 0,
            passwordChangedAt: acc.passwordChangedAt || 0,
        };
    }

    function startSession(uid) {
        const s = { uid, token: randHex(64), exp: Date.now() + SESSION_TTL };
        storage.set(K_SESSION, s);
        return s;
    }

    function register(input) {
        const username = String((input && input.username) || '').trim();
        const password = String((input && input.password) || '');
        if (!USERNAME_RE.test(username)) {
            return { ok: false, error: '昵称需为 2–16 位中英文、数字、下划线或短横线' };
        }
        if (password.length < 9) {
            return { ok: false, error: '口令需大于 8 位（至少 9 位）' };
        }
        const pol = passwordPolicy(password);
        if (!pol.ok) {
            return { ok: false, error: pol.msg };
        }
        const accounts = readAccounts();
        const uname = username.toLowerCase();
        if (accounts.some((u) => u.uname === uname)) {
            return { ok: false, error: '这个昵称已被本机档案占用，换一个试试' };
        }
        const salt = randHex(16);
        const acc = {
            id: 'u_' + randHex(12),
            username,
            uname,
            gameId: genGameId(accounts),
            salt,
            hash: sha256(salt + ':' + password),
            createdAt: Date.now(),
            best: 0,
            bestRound: 0,
            bestCombo: 0,
            bestDifficulty: '',
            bestAt: 0,
            plays: 0,
            playSeconds: 0,
            lastPlayAt: 0,
            passwordChangedAt: 0,
        };
        accounts.push(acc);
        writeAccounts(accounts);
        const s = startSession(acc.id);
        return { ok: true, user: publicUser(acc, accounts), token: s.token };
    }

    function login(input) {
        const username = String((input && input.username) || '').trim();
        const password = String((input && input.password) || '');
        if (!username || !password) return { ok: false, error: '请输入昵称和密码' };
        const accounts = readAccounts();
        const acc = accounts.find((u) => u.uname === username.toLowerCase());
        if (!acc || acc.hash !== sha256(acc.salt + ':' + password)) {
            return { ok: false, error: '昵称或密码不正确' };
        }
        const s = startSession(acc.id);
        return { ok: true, user: publicUser(acc, accounts), token: s.token };
    }

    function logout() {
        storage.set(K_SESSION, null);
    }

    function currentUser() {
        const s = storage.get(K_SESSION);
        if (!s || !s.uid) return null;
        if (s.exp && s.exp < Date.now()) return null;
        const accounts = readAccounts();
        const acc = accounts.find((u) => u.id === s.uid);
        return acc ? publicUser(acc, accounts) : null;
    }

    /** 提交一局成绩：保留历史最高；分数为 0 时不上榜 */
    function submitScore(uid, rec) {
        const accounts = readAccounts();
        const acc = accounts.find((u) => u.id === uid);
        if (!acc) return { ok: false, error: '登录状态已失效，请重新登录' };
        const score = Math.max(0, Math.floor(Number(rec && rec.score) || 0));
        const round = Math.max(1, Math.floor(Number(rec && rec.round) || 1));
        const maxCombo = Math.max(0, Math.floor(Number(rec && rec.maxCombo) || 0));
        const difficulty = rec && DIFF_KEYS.indexOf(rec.difficulty) >= 0 ? rec.difficulty : 'normal';

        acc.plays = (acc.plays || 0) + 1;
        acc.lastPlayAt = Date.now();
        let isNewBest = false;
        if (score > (acc.best || 0)) {
            acc.best = score;
            acc.bestRound = round;
            acc.bestCombo = maxCombo;
            acc.bestDifficulty = difficulty;
            acc.bestAt = Date.now();
            isNewBest = true;
        }
        writeAccounts(accounts);
        const list = ranked(accounts);
        return {
            ok: true,
            best: acc.best || 0,
            isNewBest,
            rank: rankOf(accounts, uid),
            total: list.length,
            globalBest: list.length ? list[0].best : 0,
            user: publicUser(acc, accounts),
        };
    }

    /**
     * 累计游玩时长（秒）：单机对局中定时上报。
     * 与 Web 端 /api/playtime 规则一致：负数/非法值忽略，单次最多计 1800 秒，0 秒不落盘。
     */
    function addPlaySeconds(uid, seconds) {
        const accounts = readAccounts();
        const acc = accounts.find((u) => u.id === uid);
        if (!acc) return { ok: false, error: '登录状态已失效，请重新登录' };
        let sec = Math.floor(Number(seconds));
        if (!isFinite(sec) || sec < 0) sec = 0;
        if (sec > 1800) sec = 1800;
        if (sec > 0) {
            acc.playSeconds = (acc.playSeconds || 0) + sec;
            acc.lastPlayAt = Date.now();
            writeAccounts(accounts);
        }
        return { ok: true, playSeconds: acc.playSeconds || 0, added: sec };
    }

    /** 个人中心资料：总游玩时长 / 当前排名 / 最高分 / 单机场次 / 注册与改密时间 */
    function profile(uid) {
        const accounts = readAccounts();
        const acc = accounts.find((u) => u.id === uid);
        if (!acc) return { ok: false, error: '登录状态已失效，请重新登录' };
        ensureGameId(acc, accounts);
        const list = ranked(accounts);
        return {
            ok: true,
            profile: {
                username: acc.username,
                gameId: acc.gameId,
                createdAt: acc.createdAt || 0,
                lastPlayAt: acc.lastPlayAt || 0,
                passwordChangedAt: acc.passwordChangedAt || 0,
                playSeconds: acc.playSeconds || 0,
                best: acc.best || 0,
                bestRound: acc.bestRound || 0,
                bestCombo: acc.bestCombo || 0,
                bestDifficulty: acc.bestDifficulty || '',
                bestAt: acc.bestAt || 0,
                plays: acc.plays || 0,
                rank: rankOf(accounts, uid),
                rankedTotal: list.length,
            },
        };
    }

    /**
     * 修改口令：校验当前口令 → 强口令策略 → 新旧不同；成功后重新生成盐与哈希并记录改密时间。
     * 本机仅有单一登录会话，当前会话保持登录（与 Web 端「当前设备保持登录」一致）。
     */
    function changePassword(uid, input) {
        const currentPassword = String((input && input.currentPassword) || '');
        const newPassword = String((input && input.newPassword) || '');
        const accounts = readAccounts();
        const acc = accounts.find((u) => u.id === uid);
        if (!acc) return { ok: false, code: 'unauthorized', error: '登录状态已失效，请重新登录' };
        if (!currentPassword) return { ok: false, code: 'bad_current', error: '请输入当前口令' };
        if (acc.hash !== sha256(acc.salt + ':' + currentPassword)) {
            return { ok: false, code: 'bad_current', error: '当前口令不正确' };
        }
        const pol = passwordPolicy(newPassword);
        if (!pol.ok) return { ok: false, code: 'weak_password', error: pol.msg };
        if (newPassword === currentPassword) {
            return { ok: false, code: 'same_password', error: '新口令不能与当前口令相同' };
        }
        acc.salt = randHex(16);
        acc.hash = sha256(acc.salt + ':' + newPassword);
        acc.passwordChangedAt = Date.now();
        writeAccounts(accounts);
        const sess = storage.get(K_SESSION) || {};
        return { ok: true, user: publicUser(acc, accounts), token: sess.token || '' };
    }

    function leaderboard(uid, limit) {
        const lim = Math.max(1, Math.min(50, Number(limit) || 20));
        const accounts = readAccounts();
        const list = ranked(accounts);
        const top = list.slice(0, lim).map((u, i) => ({
            rank: i + 1,
            username: u.username,
            best: u.best || 0,
            bestRound: u.bestRound || 0,
            bestCombo: u.bestCombo || 0,
            bestDifficulty: u.bestDifficulty || '',
            bestAt: u.bestAt || 0,
            isMe: !!uid && u.id === uid,
        }));
        let me = null;
        if (uid) {
            const myIdx = list.findIndex((u) => u.id === uid);
            if (myIdx >= 0) me = { rank: myIdx + 1, best: list[myIdx].best || 0 };
        }
        return {
            top,
            total: list.length,
            globalBest: list.length ? list[0].best : 0,
            me,
            accountCount: accounts.length,
        };
    }

    function getPref(key, def) {
        const p = readPrefs();
        return Object.prototype.hasOwnProperty.call(p, key) ? p[key] : def;
    }
    function setPref(key, value) {
        const p = readPrefs();
        p[key] = value;
        storage.set(K_PREFS, p);
    }

    return {
        register,
        login,
        logout,
        currentUser,
        submitScore,
        addPlaySeconds,
        profile,
        changePassword,
        leaderboard,
        getPref,
        setPref,
        _test: { readAccounts, ranked },
    };
}

module.exports = { createStore, USERNAME_RE, GAME_ID_RE, DIFF_KEYS, passwordPolicy, genGameId };
