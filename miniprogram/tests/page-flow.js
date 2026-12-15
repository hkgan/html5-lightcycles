/* eslint-disable no-console */
/**
 * 页面全流程冒烟：在 Node 中模拟微信运行时（wx / Page / Canvas 2D），
 * 驱动 pages/index/index.js 走完 注册 → 菜单 → 对局 → 结算 → 排行榜 → 暂停/继续 → 主题/难度 → 登出/登录。
 * 运行：node tests/page-flow.js
 */
const path = require('path');
const root = path.join(__dirname, '..');

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, extra) {
    if (cond) { pass++; console.log('PASS |', name); }
    else { fail++; failures.push(name); console.log('FAIL |', name, extra === undefined ? '' : JSON.stringify(extra)); }
}

/* ---------- mock 微信运行时 ---------- */
const storage = {};
const grad = { addColorStop() {} };
const ctx = {
    setTransform() {}, transform() {}, save() {}, restore() {}, translate() {}, scale() {},
    fillRect() {}, strokeRect() {}, clearRect() {}, beginPath() {}, closePath() {},
    moveTo() {}, lineTo() {}, arcTo() {}, arc() {}, clip() {}, fill() {}, stroke() {},
    fillText() {}, strokeText() {}, drawImage() {},
    createLinearGradient() { return grad; }, createRadialGradient() { return grad; },
    measureText() { return { width: 10 }; },
};
const canvas = {
    width: 0, height: 0,
    getContext() { return ctx; },
    requestAnimationFrame() { return 1; },
    cancelAnimationFrame() {},
};
let selectorDelay = 0;
let canvasMissing = false;
let clipboard = '';
const toasts = [];
global.wx = {
    getStorageSync(k) {
        return Object.prototype.hasOwnProperty.call(storage, k) ? JSON.parse(JSON.stringify(storage[k])) : '';
    },
    setStorageSync(k, v) { storage[k] = v === undefined ? null : JSON.parse(JSON.stringify(v)); },
    getWindowInfo() { return { windowWidth: 390, windowHeight: 844, pixelRatio: 3, statusBarHeight: 47 }; },
    getMenuButtonBoundingClientRect() { return { top: 50, bottom: 82, left: 300, right: 380 }; },
    vibrateShort() {},
    setClipboardData(opt) { clipboard = String(opt && opt.data || ''); if (opt && typeof opt.success === 'function') opt.success(); },
    showToast(opt) { toasts.push(String(opt && opt.title || '')); },
    hideToast() {},
    createSelectorQuery() {
        return {
            in() { return this; },
            select() { return this; },
            fields() { return this; },
            exec(cb) { setTimeout(() => cb([{ node: canvasMissing ? null : canvas, width: 390, height: 844 }]), selectorDelay); },
        };
    },
};
let pageDef = null;
global.Page = (def) => { pageDef = def; };

require(path.join(root, 'pages/index/index.js'));
const { DIRS, COLS, ROWS, ST } = require(path.join(root, 'lib/engine.js'));

function setPath(obj, keyPath, val) {
    const parts = keyPath.split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
        cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = val;
}
function makePage() {
    const inst = {};
    Object.keys(pageDef).forEach((k) => {
        if (k === 'data') inst.data = JSON.parse(JSON.stringify(pageDef.data));
        else if (typeof pageDef[k] === 'function') inst[k] = pageDef[k].bind(inst);
    });
    inst.setData = function (patch) {
        Object.keys(patch).forEach((k) => setPath(inst.data, k, patch[k]));
    };
    return inst;
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const LEFT_OF = { up: 'left', left: 'down', down: 'right', right: 'up' };
const RIGHT_OF = { up: 'right', right: 'down', down: 'left', left: 'up' };

function botDir(page) {
    const g = page.eng.game;
    const p = g.player;
    if (g.round > 8) return p.dir; // 收尾：不再转向，避免超长对局
    const opts = [p.dir, LEFT_OF[p.dir], RIGHT_OF[p.dir]];
    const foeNext = { x: g.enemy.x + DIRS[g.enemy.dir].x, y: g.enemy.y + DIRS[g.enemy.dir].y };
    let best = p.dir;
    let bestS = -1;
    for (let i = 0; i < opts.length; i++) {
        const d = opts[i];
        const nx = p.x + DIRS[d].x;
        const ny = p.y + DIRS[d].y;
        if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
        const sp = page.eng._test.floodSpace(nx, ny, 400, g.enemy, foeNext);
        if (sp <= 0) continue;
        const s = sp + (d === p.dir ? 3 : 0);
        if (s > bestS) { bestS = s; best = d; }
    }
    return best;
}

/* ---------- 全流程 ---------- */
(async function run() {
    let crashed = null;
    try {
        const page = makePage();
        page.onLoad();
        check('onLoad 读取到自定义导航高度（胶囊底部 + 8）', page.data.navTop === 90, page.data.navTop);
        page.onShow();
        page.onReady();
        check('画布初始化前处于 boot 面板', page.data.panel === 'boot' && page.data.state === 'boot', { panel: page.data.panel });
        await delay(30);
        check('未登录时进入登录面板', page.data.panel === 'auth' && page.data.state === 'auth', { panel: page.data.panel, state: page.data.state });

        /* 注册校验 */
        page.switchAuthTab({ currentTarget: { dataset: { mode: 'register' } } });
        check('切换到注册页签', page.data.authMode === 'register');
        page.onAuthUser({ detail: { value: '测试骑手' } });
        page.onAuthPass({ detail: { value: '123' } });
        page.submitAuth();
        check('短口令被拦截并提示', page.data.authMsgType === 'err' && page.data.authMsg.includes('强度不足') && page.data.pwText.includes('大于 8 位') && page.data.panel === 'auth', page.data.authMsg + ' / ' + page.data.pwText);
        check('弱口令时强度条为 bad 态且无点亮格', page.data.pwCls === 'bad' && page.data.pwLevel <= 1, { cls: page.data.pwCls, level: page.data.pwLevel });

        page.onAuthPass({ detail: { value: 'neon12345' } });
        check('仅小写+数字的 9 位口令被强度条判为不合规', page.data.pwCls === 'bad' && page.data.pwText.includes('至少三类'), page.data.pwText);
        page.submitAuth();
        check('两类字符口令被注册拦截', page.data.panel === 'auth' && page.data.authMsg.includes('强度不足'), page.data.authMsg);

        page.onAuthPass({ detail: { value: 'Neon@2026x' } });
        check('强口令强度条转为 ok 且点亮 ≥3 格', page.data.pwCls === 'ok' && page.data.pwLevel >= 3 && page.data.pwText.includes('强口令'), { cls: page.data.pwCls, level: page.data.pwLevel, text: page.data.pwText });
        page.submitAuth();
        check('注册成功进入主菜单', page.data.panel === 'menu' && page.data.state === 'menu' && page.data.username === '测试骑手', { panel: page.data.panel, state: page.data.state, username: page.data.username });
        check('注册后写入本机存储', Array.isArray(storage['lc.accounts.v1']) && storage['lc.accounts.v1'].length === 1 && !!storage['lc.session.v1'].token);
        const gid = page.data.gameId;
        check('注册成功自动分配 8 位数字游戏 ID 并显示在主菜单', /^\d{8}$/.test(gid) && storage['lc.accounts.v1'][0].gameId === gid, gid);
        check('注册成功轻提示包含游戏 ID', toasts.some((t) => t.includes('游戏 ID') && t.includes(gid)), toasts.join(' | '));

        page.copyGameId();
        check('点击游戏 ID 卡片复制 8 位 ID 并提示', clipboard === gid && toasts[toasts.length - 1] === '已复制游戏 ID', { clipboard, last: toasts[toasts.length - 1] });

        /* 选择简单难度并开局 */
        page.pickDiff({ currentTarget: { dataset: { diff: 'easy' } } });
        check('切换难度为 easy 并持久化', page.data.diff === 'easy' && storage['lc.prefs.v1'].diff === 'easy');
        page.startGame();
        check('开局进入倒计时并显示 HUD / 方向键', page.data.state === 'countdown' && page.data.hud.show === true && page.data.showDpad === true && page.data.panel === '', { state: page.data.state, hud: page.data.hud.show, dpad: page.data.showDpad });

        /* 滑动与方向键输入（倒计时阶段即可缓冲） */
        page.onStageTouchStart({ touches: [{ clientX: 100, clientY: 300 }] });
        page.onStageTouchEnd({ changedTouches: [{ clientX: 100, clientY: 240 }] });
        check('上滑缓冲方向 up', page.eng.game.player.queue.indexOf('up') >= 0 || page.eng.game.player.dir === 'up', page.eng.game.player.queue);
        page.onDpad({ currentTarget: { dataset: { dir: 'right' } } });

        /* 驱动整局直到 GAMEOVER（若首局惜败则点“再来一局”，最多 5 局，验证真实重开流程） */
        let sawPlaying = false;
        let maxScore = 0;
        let attempts = 0;
        for (let attempt = 0; attempt < 5; attempt++) {
            if (attempt > 0) page.startGame();
            attempts++;
            let guard = 0;
            while (page.data.state !== 'gameover' && guard++ < 60000) {
                if (page.pageState === 'playing') {
                    sawPlaying = true;
                    if (guard % 3 === 0) {
                        const d = botDir(page);
                        if (d !== page.eng.game.player.dir) page.eng.queueDir(d);
                    }
                }
                page.tick(0.016);
                if (page.data.hud.score > maxScore) maxScore = page.data.hud.score;
            }
            if (page.data.over.score > 0) break;
        }
        console.log('       (模拟完成 ' + attempts + ' 局，最高 ' + maxScore + ' 分)');
        check('对局经历 playing 并到达 gameover 面板', sawPlaying && page.data.state === 'gameover' && page.data.panel === 'gameover', { state: page.data.state, attempts, maxScore });
        check('结算面板有分数与记录文案', page.data.over.score > 0 && page.data.over.best >= page.data.over.score && page.data.over.syncText.indexOf('成绩已保存') === 0, page.data.over);
        check('HUD 局内分数同步到结算', page.data.over.score === maxScore || page.data.over.score >= maxScore, { over: page.data.over.score, maxScore });
        check('结算后方向键隐藏', page.data.showDpad === false);

        /* 排行榜 */
        page.openBoard();
        check('结算页打开排行榜并标记自己', page.data.panel === 'board' && page.data.board.rows.length === 1 && page.data.board.rows[0].name === '测试骑手' && page.data.board.rows[0].me === true && page.data.board.rows[0].pts === page.data.over.best, page.data.board);
        check('排行榜个人名次文案', page.data.board.me.indexOf('#1') >= 0, page.data.board.me);
        page.closeBoard();
        check('关闭排行榜回到结算面板', page.data.panel === 'gameover');
        page.backToMenu();
        check('返回主菜单并刷新个人最高', page.data.panel === 'menu' && page.data.userBest === page.data.over.best && page.data.userSub.indexOf('最高') >= 0, { best: page.data.userBest, sub: page.data.userSub });

        /* 个人中心：总游玩时长 / 当前排名 / 最高分 / 场次 / 修改口令 */
        const accAfterPlay = storage['lc.accounts.v1'].find((a) => a.username === '测试骑手');
        check('单机对局时长在结算时累计写入本机档案（含最近游玩时间）', accAfterPlay.playSeconds > 0 && accAfterPlay.lastPlayAt > 0, { sec: accAfterPlay.playSeconds, lastPlayAt: accAfterPlay.lastPlayAt });
        check('结算后页面用户数据的 playSeconds 与档案同步', page.user.playSeconds === accAfterPlay.playSeconds, { user: page.user.playSeconds, acc: accAfterPlay.playSeconds });

        page.openProfile();
        check('打开个人中心面板并展示时长 / 排名 / 最高分 / 场次',
            page.data.panel === 'profile' && page.data.profile.timeText !== '0 秒' && page.data.profile.rankText === '#' + page.user.rank &&
            page.data.profile.best === page.data.userBest && page.data.profile.plays === accAfterPlay.plays &&
            page.data.profile.gameId === gid && page.data.profile.username === '测试骑手' && page.data.profile.initial === '测',
            page.data.profile);
        check('个人中心展示注册时间与改密状态文案', page.data.profile.createdText.indexOf('注册于') === 0 && page.data.profile.changedText === '尚未修改过口令', page.data.profile.createdText + ' / ' + page.data.profile.changedText);
        check('个人中心初始改密表单为空且强度条为默认提示', page.data.cpwCur === '' && page.data.cpwNew === '' && page.data.cpwConf === '' && page.data.cpwLevel === 0 && page.data.cpwCls === '' && page.data.cpwText.includes('大于 8 位'), page.data.cpwText);

        page.onCpwNew({ detail: { value: 'abcdefghi' } });
        check('个人中心新口令强度条实时判弱', page.data.cpwCls === 'bad' && page.data.cpwText.includes('至少三类'), page.data.cpwText);
        page.onCpwNew({ detail: { value: 'NewNeon@2027z' } });
        page.onCpwConf({ detail: { value: 'NewNeon@2027z' } });
        check('个人中心新口令强度条实时判强', page.data.cpwCls === 'ok' && page.data.cpwLevel >= 3 && page.data.cpwText.includes('强口令'), { cls: page.data.cpwCls, level: page.data.cpwLevel, text: page.data.cpwText });
        const hashBeforeCpw = storage['lc.accounts.v1'].find((a) => a.username === '测试骑手').hash;
        page.onCpwCur({ detail: { value: '' } });
        page.submitChangePassword();
        check('未填写当前口令被拦截', page.data.cpwMsg === '请输入当前口令' && page.data.cpwMsgType === 'err' && page.data.panel === 'profile', page.data.cpwMsg);

        page.onCpwCur({ detail: { value: 'Neon@2026x' } });
        page.onCpwNew({ detail: { value: 'short' } });
        page.onCpwConf({ detail: { value: 'short' } });
        page.submitChangePassword();
        check('弱新口令被拦截并提示强度不足', page.data.cpwMsg.indexOf('新口令强度不足') === 0 && page.data.cpwMsgType === 'err' && page.data.cpwBusy === false, page.data.cpwMsg);
        page.onCpwNew({ detail: { value: 'Neon@2026x' } });
        page.onCpwConf({ detail: { value: 'Neon@2026x' } });
        page.submitChangePassword();
        check('新旧口令相同被拦截', page.data.cpwMsg === '新口令不能与当前口令相同' && page.data.cpwMsgType === 'err', page.data.cpwMsg);
        page.onCpwNew({ detail: { value: 'NewNeon@2027z' } });
        page.onCpwConf({ detail: { value: 'NewNeon@2027zz' } });
        page.submitChangePassword();
        check('两次新口令不一致被拦截', page.data.cpwMsg === '两次输入的新口令不一致' && page.data.cpwMsgType === 'err', page.data.cpwMsg);
        page.onCpwCur({ detail: { value: 'Wrong@2026zz' } });
        page.onCpwConf({ detail: { value: 'NewNeon@2027z' } });
        page.submitChangePassword();
        check('当前口令错误被拒绝并恢复可提交状态', page.data.cpwMsg === '当前口令不正确' && page.data.cpwMsgType === 'err' && page.data.cpwBusy === false, page.data.cpwMsg);
        check('改密失败后原口令哈希保持不变且仍为登录态', storage['lc.accounts.v1'].find((a) => a.username === '测试骑手').hash === hashBeforeCpw && page.user.gameId === gid && page.data.panel === 'profile');

        page.onCpwCur({ detail: { value: 'Neon@2026x' } });
        page.submitChangePassword();
        check('修改口令成功：成功提示、表单清空、改密时间写入资料',
            page.data.cpwMsg === '口令已修改，请牢记新口令' && page.data.cpwMsgType === 'ok' && page.data.cpwCur === '' && page.data.cpwNew === '' && page.data.cpwConf === '' &&
            page.data.cpwLevel === 0 && page.data.profile.changedText.indexOf('最近改密') === 0 && toasts[toasts.length - 1] === '口令修改成功',
            { msg: page.data.cpwMsg, changed: page.data.profile.changedText, toast: toasts[toasts.length - 1] });
        check('改密成功后保持登录且游戏 ID / 最高分 / 游玩时长保留',
            page.data.panel === 'profile' && page.user.gameId === gid && page.user.best === accAfterPlay.best && page.user.playSeconds === accAfterPlay.playSeconds,
            { gid: page.user.gameId, best: page.user.best, sec: page.user.playSeconds });
        page.closeProfile();
        check('个人中心返回主菜单', page.data.panel === 'menu' && page.data.state === 'menu', { panel: page.data.panel, state: page.data.state });
        check('返回菜单后游戏 ID 与最高分保持', page.data.gameId === gid && page.data.userBest === accAfterPlay.best, { gid: page.data.gameId, best: page.data.userBest });

        /* 第二局：主题切换、暂停、局内看榜、继续 */
        page.toggleTheme();
        check('切换主题为落日霓虹', page.data.theme === 'sunset' && page.data.themeName === require(path.join(root, 'lib/theme.js')).THEMES.sunset.name && page.data.otherName === '极光霓虹', { theme: page.data.theme, otherName: page.data.otherName });
        page.toggleMute();
        check('静音持久化', page.data.muted === true && storage['lc.prefs.v1'].muted === true && page.data.theme === 'sunset' && storage['lc.prefs.v1'].theme === 'sunset');

        page.startGame();
        for (let i = 0; i < 140; i++) page.tick(0.016); // 倒计时 1.68s → playing
        check('倒计时结束进入 playing', page.pageState === 'playing', page.pageState);
        page.togglePause();
        check('暂停进入 paused 面板', page.pageState === 'paused' && page.data.panel === 'pause' && page.data.showDpad === false, { s: page.pageState, p: page.data.panel });
        const xBefore = page.eng.game.player.x;
        for (let i = 0; i < 60; i++) page.tick(0.016);
        check('暂停期间引擎不推进', page.eng.game.player.x === xBefore && page.pageState === 'paused');
        page.openBoard();
        check('局内看榜来自暂停并自动暂停', page.data.panel === 'board' && page.boardReturn === 'pause', { panel: page.data.panel, ret: page.boardReturn });
        page.closeBoard();
        check('关闭榜单回到暂停面板', page.data.panel === 'pause' && page.pageState === 'paused');
        page.togglePause();
        check('继续游戏恢复 playing', page.pageState === 'playing' && page.data.panel === '' && page.data.showDpad === true, page.pageState);

        /* 模拟 mini-program 切后台再回前台：自动暂停，并立即落盘已累计的整秒游玩时长 */
        const secBeforeHide = storage['lc.accounts.v1'].find((a) => a.username === '测试骑手').playSeconds;
        page.onHide();
        const secAfterHide = storage['lc.accounts.v1'].find((a) => a.username === '测试骑手').playSeconds;
        check('切后台时已累计的整秒游玩时长立即写入档案', secAfterHide >= secBeforeHide + 1, { before: secBeforeHide, after: secAfterHide });
        page.onShow();
        check('切后台返回后自动暂停', page.pageState === 'paused' && page.data.panel === 'pause', page.pageState);

        page.backToMenu();
        check('暂停中返回主菜单', page.data.panel === 'menu' && page.data.state === 'menu' && page.eng === null);

        /* 登出 / 登录 */
        page.logout();
        check('登出回到登录面板', page.data.panel === 'auth' && page.data.state === 'auth' && page.data.username === '');
        page.onAuthUser({ detail: { value: '测试骑手' } });
        page.onAuthPass({ detail: { value: 'Wrong@2026' } });
        page.submitAuth();
        check('错误密码被拒绝', page.data.authMsgType === 'err' && page.data.panel === 'auth', page.data.authMsg);
        page.onAuthPass({ detail: { value: 'Neon@2026x' } });
        page.submitAuth();
        check('改密后旧口令无法再登录', page.data.authMsgType === 'err' && page.data.panel === 'auth', page.data.authMsg);
        page.onAuthPass({ detail: { value: 'NewNeon@2027z' } });
        page.submitAuth();
        check('新口令重新登录进入菜单并保留最高分、游玩时长与游戏 ID', page.data.panel === 'menu' && page.data.username === '测试骑手' && page.data.userBest === page.data.over.best && page.data.userBest === accAfterPlay.best && page.data.theme === 'sunset' && page.data.gameId === gid && page.user.playSeconds === storage['lc.accounts.v1'].find((a) => a.username === '测试骑手').playSeconds, { panel: page.data.panel, best: page.data.userBest, theme: page.data.theme, gid: page.data.gameId, sec: page.user.playSeconds });

        /* 冷启动恢复会话：新页面实例直接进菜单 */
        const page2 = makePage();
        page2.onLoad();
        page2.onShow();
        page2.onReady();
        await delay(30);
        check('重启后会话恢复直接进入主菜单', page2.data.panel === 'menu' && page2.data.username === '测试骑手', { panel: page2.data.panel, state: page2.data.state });
        check('重启后游戏 ID 保持不变', page2.data.gameId === gid, page2.data.gameId);
        check('重启后保留主题/难度/静音偏好', page2.data.theme === 'sunset' && page2.data.diff === 'easy' && page2.data.muted === true, { t: page2.data.theme, d: page2.data.diff, m: page2.data.muted });
        const accPersist = storage['lc.accounts.v1'].find((a) => a.username === '测试骑手');
        page2.openProfile();
        check('重启后个人中心从本机档案恢复游玩时长 / 排名 / 最高分 / 场次 / 改密时间',
            page2.data.panel === 'profile' && page2.data.profile.timeText !== '0 秒' && page2.data.profile.rankText === '#1' &&
            page2.data.profile.best === accPersist.best && page2.data.profile.plays === accPersist.plays &&
            page2.data.profile.changedText.indexOf('最近改密') === 0 && page2.data.profile.gameId === gid,
            page2.data.profile);
        page2.closeProfile();
        check('重启后个人中心返回主菜单', page2.data.panel === 'menu' && page2.data.state === 'menu', page2.data.panel);
        page2.onUnload();

        /* 画布节点始终拿不到时优雅降级 */
        selectorDelay = 60;
        canvasMissing = true;
        const page3 = makePage();
        page3.onLoad();
        page3.onReady();
        await delay(1100);
        check('画布不可用时保持 boot 不崩溃', page3.data.panel === 'boot', page3.data.panel);
        page3.onUnload();
        selectorDelay = 0;
        canvasMissing = false;
    } catch (e) {
        crashed = e;
    }
    if (crashed) {
        fail++;
        failures.push('流程抛出异常');
        console.log('ERROR |', crashed && crashed.stack ? crashed.stack.split('\n').slice(0, 6).join('\n        ') : String(crashed));
    }
    console.log('---');
    console.log('RESULT pass=' + pass + ' fail=' + fail + (fail ? ' | failed: ' + failures.join(' ; ') : ''));
    process.exit(fail ? 1 : 0);
})();
