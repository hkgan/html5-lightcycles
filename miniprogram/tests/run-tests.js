/* eslint-disable no-console */
/**
 * Node 端逻辑与渲染冒烟测试：node tests/run-tests.js
 * 覆盖：引擎规则/AI/计分、本机账号与排行榜存储、SHA-256 向量、Canvas 渲染调用不抛异常。
 */
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const engineMod = require(path.join(root, 'lib/engine.js'));
const { createStore, passwordPolicy, GAME_ID_RE } = require(path.join(root, 'lib/store.js'));
const { sha256 } = require(path.join(root, 'lib/sha256.js'));
const { createRenderer } = require(path.join(root, 'lib/render.js'));
const { getTheme } = require(path.join(root, 'lib/theme.js'));

const { createGame, COLS, ROWS, ST, DIFF, DIRS, OPP } = engineMod;

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, extra) {
    if (cond) { pass++; console.log('PASS |', name); }
    else { fail++; failures.push(name); console.log('FAIL |', name, extra === undefined ? '' : JSON.stringify(extra)); }
}

/* ==================== 1. SHA-256 ==================== */
check('sha256("abc") 向量一致', sha256('abc') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
check('sha256("") 向量一致', sha256('') === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
check('sha256 中文与 Node crypto 一致', sha256('霓虹光轮·星尘旅人') === crypto.createHash('sha256').update('霓虹光轮·星尘旅人', 'utf8').digest('hex'));
check('sha256 长文本与 Node crypto 一致', sha256('a'.repeat(200) + '霓虹') === crypto.createHash('sha256').update('a'.repeat(200) + '霓虹', 'utf8').digest('hex'));

/* ==================== 2. 本机账号 / 排行榜存储 ==================== */
function memAdapter() {
    const m = {};
    return {
        get(k) { return m[k]; },
        set(k, v) { m[k] = v; },
        _raw: m,
    };
}
(function testStore() {
    const ad = memAdapter();
    const store = createStore(ad);

    check('初始未登录', store.currentUser() === null);
    check('非法昵称被拒', store.register({ username: 'a', password: '123456' }).ok === false);
    check('非法字符昵称被拒', store.register({ username: 'bad name!', password: '123456' }).ok === false);
    check('短密码被拒', store.register({ username: '星尘旅人', password: '123' }).ok === false);

    const r1 = store.register({ username: '星尘旅人', password: 'Neon@2026x' });
    check('注册成功返回用户与 64 位 token', r1.ok === true && r1.token.length === 64 && r1.user.username === '星尘旅人');
    check('注册返回不含 salt/hash', !('hash' in r1.user) && !('salt' in r1.user));
    check('注册后即登录态', store.currentUser() && store.currentUser().username === '星尘旅人');
    check('注册即分配 8 位数字游戏 ID', GAME_ID_RE.test(r1.user.gameId) && store.currentUser().gameId === r1.user.gameId, r1.user.gameId);
    check('重复昵称（大小写不敏感）被拒', store.register({ username: 'NightRider', password: 'Night@2026' }).ok === true && store.register({ username: 'nightrider', password: 'Rider@2026' }).ok === false);

    store.logout();
    check('登出后无登录态', store.currentUser() === null);
    check('错误密码登录失败', store.login({ username: '星尘旅人', password: 'Wrong@2026' }).ok === false);
    const li = store.login({ username: '星尘旅人', password: 'Neon@2026x' });
    check('正确密码登录成功', li.ok === true && !!li.user.id);
    check('登录返回同一游戏 ID', li.user.gameId === r1.user.gameId, li.user.gameId);

    const uid1 = li.user.id;
    const s1 = store.submitScore(uid1, { score: 420, round: 3, maxCombo: 2, difficulty: 'normal' });
    check('首次提交 420 → best 420 / rank 1 / isNewBest', s1.ok && s1.best === 420 && s1.rank === 1 && s1.isNewBest === true && s1.total === 1);
    const s2 = store.submitScore(uid1, { score: 100, round: 2, maxCombo: 1, difficulty: 'normal' });
    check('低分不覆盖最高分', s2.ok && s2.best === 420 && s2.isNewBest === false && s2.rank === 1);
    const s3 = store.submitScore(uid1, { score: 0, round: 1, maxCombo: 0, difficulty: 'normal' });
    check('0 分不改变最高分', s3.ok && s3.best === 420 && s3.isNewBest === false);

    store.logout();
    const r2 = store.register({ username: 'NeonRider', password: 'Rider@2026' });
    const uid2 = r2.user.id;
    const s4 = store.submitScore(uid2, { score: 980, round: 6, maxCombo: 4, difficulty: 'hard' });
    check('第二玩家 980 → 反超 rank 1', s4.ok && s4.rank === 1 && s4.total === 2);

    const lb = store.leaderboard(uid1, 20);
    check('排行榜按最高分降序', lb.top.length === 2 && lb.top[0].username === 'NeonRider' && lb.top[0].best === 980 && lb.top[1].username === '星尘旅人' && lb.top[1].best === 420);
    check('排行榜标记 isMe 与个人名次', lb.top[1].isMe === true && lb.top[0].isMe === false && lb.me && lb.me.rank === 2 && lb.me.best === 420 && lb.total === 2);
    check('排行榜不泄露口令字段', !('hash' in lb.top[0]) && !('salt' in lb.top[0]));
    const guest = store.leaderboard(null, 20);
    check('游客看榜无 me 且全部 isMe=false', guest.me === null && guest.top.every((r) => r.isMe === false));

    store.logout();
    store.register({ username: '零分新人', password: 'Zero@2026x' });
    const lb2 = store.leaderboard(store.currentUser().id, 20);
    check('0 分账号不上榜，me 为 null', lb2.total === 2 && lb2.me === null);

    check('提交成绩时登录态失效返回错误', store.submitScore('u_missing', { score: 10, round: 1, maxCombo: 0, difficulty: 'easy' }).ok === false);

    // 会话过期
    const sess = ad.get('lc.session.v1');
    ad.set('lc.session.v1', { uid: sess.uid, token: sess.token, exp: Date.now() - 1000 });
    check('会话过期后 currentUser 为 null', store.currentUser() === null);

    store.setPref('theme', 'sunset');
    check('偏好读写', store.getPref('theme', 'classic') === 'sunset' && store.getPref('missing', 'x') === 'x');
})();

/* ==================== 2.5 强口令策略 / 游戏 ID 分配与迁移 ==================== */
(function testPasswordAndGameId() {
    check('口令少于 9 位被拒', passwordPolicy('Abc@1234').ok === false && passwordPolicy('Abc@1234').msg.includes('大于 8 位'));
    check('口令仅两类字符被拒', passwordPolicy('neon12345').ok === false && passwordPolicy('neon12345').msg.includes('至少三类'));
    check('口令仅大写+数字被拒', passwordPolicy('ABCDEFGH12').ok === false);
    check('口令超过 72 位被拒', passwordPolicy('Aa1@' + 'x'.repeat(70)).ok === false);
    const strong = passwordPolicy('Neon@2026x');
    check('强口令（>8 位 + 四类中三类以上）通过', strong.ok === true && strong.classes === 4 && strong.score >= 2, strong);
    check('三类字符 9 位口令通过', passwordPolicy('neon1234X').ok === true && passwordPolicy('neon1234X').classes === 3);

    // 注册门禁：弱口令（含旧规则允许的 6–8 位与「小写+数字」9 位）均被拒绝
    const ad = memAdapter();
    const st = createStore(ad);
    const rWeak1 = st.register({ username: '弱口令甲', password: 'neon12345' });
    check('本机注册拒绝仅两类字符的口令', rWeak1.ok === false && rWeak1.error.includes('至少三类'), rWeak1.error);
    const rWeak2 = st.register({ username: '弱口令乙', password: 'short1A!' });
    check('本机注册拒绝 8 位口令', rWeak2.ok === false && rWeak2.error.includes('大于 8 位'), rWeak2.error);
    const rWeak3 = st.register({ username: '弱口令丙', password: '12345678' });
    check('本机注册拒绝旧规则 8 位纯数字口令', rWeak3.ok === false);
    check('弱口令注册失败不留下账号', ad.get('lc.accounts.v1') === undefined || ad.get('lc.accounts.v1').length === 0);

    // 多个账号游戏 ID 唯一且均为 8 位数字
    const ids = [];
    for (let i = 0; i < 20; i++) {
        const r = st.register({ username: '骑手' + i, password: 'Rider@2026x' });
        if (r.ok) ids.push(r.user.gameId);
    }
    check('连续注册 20 个账号全部成功并分配游戏 ID', ids.length === 20, ids.length);
    check('全部游戏 ID 为 8 位数字', ids.every((g) => GAME_ID_RE.test(g)), ids.join(','));
    check('全部游戏 ID 互不重复', new Set(ids).size === 20, new Set(ids).size);
    const lbIdsOk = st._test.readAccounts().every((u) => GAME_ID_RE.test(String(u.gameId || '')));
    check('游戏 ID 已持久化到账号档案', lbIdsOk);

    // 旧档案迁移：无 gameId 的账号在读取/登录时自动补发并落盘
    const ad2 = memAdapter();
    const oldAcc = { id: 'u_old1', username: '老玩家', uname: '老玩家', salt: 's1', hash: sha256('s1:Old@2026x'), createdAt: 1, best: 0, plays: 0 };
    const oldAcc2 = { id: 'u_old2', username: '老玩家二', uname: '老玩家二', salt: 's2', hash: sha256('s2:Old2@2026x'), createdAt: 2, best: 0, plays: 0 };
    ad2.set('lc.accounts.v1', [oldAcc, oldAcc2]);
    ad2.set('lc.session.v1', { uid: 'u_old1', token: 't', exp: Date.now() + 60000 });
    const st2 = createStore(ad2);
    const cu = st2.currentUser();
    check('旧档案读取时自动补发 8 位游戏 ID', !!cu && GAME_ID_RE.test(cu.gameId), cu && cu.gameId);
    const saved0 = ad2.get('lc.accounts.v1');
    check('补发的游戏 ID 已写回存储', GAME_ID_RE.test(saved0[0].gameId), saved0[0].gameId);
    const lg = st2.login({ username: '老玩家', password: 'Old@2026x' });
    check('旧档案登录后游戏 ID 保持不变', lg.ok === true && lg.user.gameId === cu.gameId, lg.user && lg.user.gameId);
    const lg2 = st2.login({ username: '老玩家二', password: 'Old2@2026x' });
    const saved = ad2.get('lc.accounts.v1');
    check('多条旧档案分别补发互不相同的游戏 ID', lg2.ok === true && GAME_ID_RE.test(lg2.user.gameId) && GAME_ID_RE.test(saved[1].gameId) && saved[0].gameId !== saved[1].gameId, saved.map((u) => u.gameId));
    check('排行榜条目不泄露口令与游戏 ID 以外隐私', (() => { const lb = st2.leaderboard('u_old1', 20); return lb.top.every((r) => !('hash' in r) && !('salt' in r) && !('gameId' in r)); })());
})();

/* ==================== 2.6 游玩时长 / 个人中心资料 / 修改口令 ==================== */
(function testProfileAndPassword() {
    const ad = memAdapter();
    const st = createStore(ad);
    const r1 = st.register({ username: '个人中心甲', password: 'Neon@2026x' });
    const u1 = r1.user;
    check('注册档案初始带 playSeconds/lastPlayAt/passwordChangedAt',
        u1.playSeconds === 0 && u1.lastPlayAt === 0 && u1.passwordChangedAt === 0, { p: u1.playSeconds, l: u1.lastPlayAt, c: u1.passwordChangedAt });

    const a1 = st.addPlaySeconds(u1.id, 30);
    check('addPlaySeconds 累加游玩时长', a1.ok === true && a1.playSeconds === 30 && a1.added === 30, a1);
    const a2 = st.addPlaySeconds(u1.id, 12.9);
    check('addPlaySeconds 向下取整后累加', a2.ok === true && a2.playSeconds === 42 && a2.added === 12, a2);
    const a3 = st.addPlaySeconds(u1.id, -5);
    check('addPlaySeconds 负数不计入', a3.ok === true && a3.playSeconds === 42 && a3.added === 0, a3);
    const a4 = st.addPlaySeconds(u1.id, 'abc');
    check('addPlaySeconds 非数字不计入', a4.ok === true && a4.playSeconds === 42 && a4.added === 0, a4);
    const a5 = st.addPlaySeconds(u1.id, 5000);
    check('addPlaySeconds 单次最多计 1800 秒', a5.ok === true && a5.playSeconds === 1842 && a5.added === 1800, a5);
    const a6 = st.addPlaySeconds(u1.id, 0);
    check('addPlaySeconds 0 秒不改变时长且不报错', a6.ok === true && a6.playSeconds === 1842 && a6.added === 0, a6);
    check('addPlaySeconds 登录态失效返回错误', st.addPlaySeconds('u_missing', 10).ok === false);
    check('游玩时长与最近游玩时间已落盘', (() => {
        const acc = ad.get('lc.accounts.v1').find((u) => u.id === u1.id);
        return acc.playSeconds === 1842 && acc.lastPlayAt > 0;
    })());

    const p0 = st.profile(u1.id);
    check('个人中心资料：未上榜时 rank=null / rankedTotal=0',
        p0.ok === true && p0.profile.rank === null && p0.profile.rankedTotal === 0 && p0.profile.playSeconds === 1842 &&
        p0.profile.plays === 0 && p0.profile.gameId === u1.gameId && p0.profile.username === '个人中心甲',
        p0.profile && { rank: p0.profile.rank, total: p0.profile.rankedTotal, sec: p0.profile.playSeconds, plays: p0.profile.plays });
    check('个人中心资料不含口令字段', !('hash' in p0.profile) && !('salt' in p0.profile));
    check('个人中心资料：登录态失效返回错误', st.profile('u_missing').ok === false);

    const r2 = st.register({ username: '个人中心乙', password: 'Rider@2026x' });
    st.submitScore(u1.id, { score: 300, round: 2, maxCombo: 1, difficulty: 'easy' });
    st.submitScore(r2.user.id, { score: 500, round: 3, maxCombo: 2, difficulty: 'normal' });
    const p1 = st.profile(u1.id);
    const p2 = st.profile(r2.user.id);
    check('个人中心当前排名随榜单变化',
        p1.profile.rank === 2 && p1.profile.rankedTotal === 2 && p1.profile.best === 300 && p1.profile.plays === 1 &&
        p1.profile.bestRound === 2 && p1.profile.bestDifficulty === 'easy' && p1.profile.lastPlayAt > 0,
        p1.profile && { rank: p1.profile.rank, total: p1.profile.rankedTotal, best: p1.profile.best, plays: p1.profile.plays });
    check('第一名资料 rank=1 且记录最近游玩时间', p2.profile.rank === 1 && p2.profile.lastPlayAt > 0 && p2.profile.gameId === r2.user.gameId, p2.profile && p2.profile.rank);

    const c0 = st.changePassword(u1.id, { currentPassword: '', newPassword: 'NewNeon@2027z' });
    check('改密：缺少当前口令被拒', c0.ok === false && c0.code === 'bad_current' && c0.error === '请输入当前口令', c0);
    const c1 = st.changePassword(u1.id, { currentPassword: 'Wrong@2026zz', newPassword: 'NewNeon@2027z' });
    check('改密：当前口令错误被拒', c1.ok === false && c1.code === 'bad_current' && c1.error === '当前口令不正确', c1);
    const c2 = st.changePassword(u1.id, { currentPassword: 'Neon@2026x', newPassword: 'abcdefghi' });
    check('改密：弱口令被拒并返回策略文案', c2.ok === false && c2.code === 'weak_password' && c2.error.includes('至少三类'), c2);
    const c2b = st.changePassword(u1.id, { currentPassword: 'Neon@2026x', newPassword: 'short1A!' });
    check('改密：8 位口令被拒', c2b.ok === false && c2b.code === 'weak_password' && c2b.error.includes('大于 8 位'), c2b);
    const c3 = st.changePassword(u1.id, { currentPassword: 'Neon@2026x', newPassword: 'Neon@2026x' });
    check('改密：新旧口令相同被拒', c3.ok === false && c3.code === 'same_password' && c3.error === '新口令不能与当前口令相同', c3);
    const accBefore = ad.get('lc.accounts.v1').find((u) => u.id === u1.id);
    check('改密失败后原盐值与哈希保持不变', accBefore.hash === sha256(accBefore.salt + ':Neon@2026x') && !accBefore.passwordChangedAt);
    const oldSalt = accBefore.salt;
    st.login({ username: '个人中心甲', password: 'Neon@2026x' }); // 当前会话切回甲，验证改密后会话保持

    const c4 = st.changePassword(u1.id, { currentPassword: 'Neon@2026x', newPassword: 'NewNeon@2027z' });
    check('改密成功返回用户并保留游戏 ID、最高分与游玩时长',
        c4.ok === true && c4.user.gameId === u1.gameId && c4.user.best === 300 && c4.user.playSeconds === 1842 && c4.user.passwordChangedAt > 0,
        c4.user && { gid: c4.user.gameId, best: c4.user.best, pca: c4.user.passwordChangedAt, sec: c4.user.playSeconds });
    const accAfter = ad.get('lc.accounts.v1').find((u) => u.id === u1.id);
    check('改密成功后重新生成盐值与哈希', accAfter.salt !== oldSalt && accAfter.hash === sha256(accAfter.salt + ':NewNeon@2027z'), { oldSalt, newSalt: accAfter.salt });
    check('改密不泄露口令字段', !('hash' in c4.user) && !('salt' in c4.user));
    check('本机当前会话在改密后保持登录', st.currentUser() && st.currentUser().username === '个人中心甲');

    st.logout();
    check('改密后旧口令无法再登录', st.login({ username: '个人中心甲', password: 'Neon@2026x' }).ok === false);
    const lg = st.login({ username: '个人中心甲', password: 'NewNeon@2027z' });
    check('改密后可用新口令登录且游戏 ID / 最高分不变', lg.ok === true && lg.user.gameId === u1.gameId && lg.user.best === 300, lg.user && { gid: lg.user.gameId, best: lg.user.best });
    const p3 = st.profile(u1.id);
    check('个人中心记录最近改密时间', p3.profile.passwordChangedAt > 0 && p3.profile.passwordChangedAt === c4.user.passwordChangedAt);
    const c5 = st.changePassword('u_missing', { currentPassword: 'a', newPassword: 'b' });
    check('改密：登录态失效返回错误', c5.ok === false && c5.code === 'unauthorized', c5);

    // 旧档案迁移：无时长字段的账号读取后补 0，不出现 NaN
    const ad3 = memAdapter();
    ad3.set('lc.accounts.v1', [{ id: 'u_oldp', username: '老档案', uname: '老档案', gameId: '24681357', salt: 's', hash: sha256('s:Old@2026x'), createdAt: 5, best: 0, plays: 0 }]);
    const st3 = createStore(ad3);
    const oldProf = st3.profile('u_oldp');
    check('旧档案个人中心时长/改密时间为 0 而非 NaN',
        oldProf.ok === true && oldProf.profile.playSeconds === 0 && oldProf.profile.passwordChangedAt === 0 && oldProf.profile.lastPlayAt === 0 && oldProf.profile.gameId === '24681357',
        oldProf.profile && { sec: oldProf.profile.playSeconds, pca: oldProf.profile.passwordChangedAt, gid: oldProf.profile.gameId });
    const oldAdd = st3.addPlaySeconds('u_oldp', 25);
    check('旧档案可正常累计游玩时长', oldAdd.ok === true && oldAdd.playSeconds === 25 && st3.profile('u_oldp').profile.playSeconds === 25);
})();

/* ==================== 3. 引擎：倒计时 / 输入缓冲 ==================== */
function drainTypes(eng) { return eng.drainEvents().map((e) => e.type + (e.type === 'count' ? ':' + e.n : '')); }

(function testCountdown() {
    const eng = createGame('normal');
    eng.drainEvents();
    eng.start();
    const initTypes = drainTypes(eng);
    check('开局进入倒计时并发出 reset/countdown 事件', eng.game.state === ST.COUNTDOWN && eng.countdownText() === '3' && initTypes.join(',') === 'reset-round,countdown', initTypes);
    const seen = [];
    let guard = 0;
    while (eng.game.state === ST.COUNTDOWN && guard++ < 500) {
        eng.update(0.016);
        seen.push.apply(seen, drainTypes(eng));
    }
    check('倒计时事件序列 3/2/1/GO（不重复）', seen.join(',') === 'count:3,count:2,count:1,count:0,go', seen);
    check('倒计时结束后进入 playing', eng.game.state === ST.PLAYING);

    // 输入缓冲：反向与重复被拒
    check('排队反向方向返回 false', eng.queueDir(OPP[eng.game.player.dir]) === false && eng.queueDir('left') === false);
    check('合法方向入队', eng.queueDir('up') === true);
    check('重复方向被拒', eng.queueDir('up') === false);
    eng.queueDir('right');
    eng.queueDir('down');
    check('队列上限 2：新方向挤掉最旧', eng.game.player.queue.length === 2 && eng.game.player.queue[0] === 'right' && eng.game.player.queue[1] === 'down', eng.game.player.queue);

    // 走一步：清空队列后缓冲单个合法方向 up（玩家位于 (37,14) 朝左 → 向上到 (37,13)）
    eng.game.player.queue.length = 0;
    eng.queueDir('up');
    eng.drainEvents();
    for (let i = 0; i < 12 && eng.game.player.y === Math.floor(ROWS / 2); i++) eng.update(0.02);
    check('step 后玩家按缓冲方向移动', eng.game.player.dir === 'up' && eng.game.player.x === COLS - 3 && eng.game.player.y === Math.floor(ROWS / 2) - 1, { x: eng.game.player.x, y: eng.game.player.y, dir: eng.game.player.dir });
    const evsAfterStep = drainTypes(eng);
    check('step 产生 turn 与 trail 事件', evsAfterStep.indexOf('turn') >= 0 && evsAfterStep.indexOf('trail') >= 0, evsAfterStep);
})();

/* ==================== 4. 引擎：AI 合法性与整局模拟 ==================== */
const LEFT_OF = { up: 'left', left: 'down', down: 'right', right: 'up' };
const RIGHT_OF = { up: 'right', right: 'down', down: 'left', left: 'up' };

function botDir(eng) {
    // 用洪泛空间评估选最优合法方向（与页面 AI 同思路，但作用于玩家）
    const g = eng.game;
    const p = g.player;
    // 第 8 回合后不再转向，让本局自然撞墙收尾，避免超长对局拖慢测试
    if (g.round > 8) return p.dir;
    const opts = [p.dir, LEFT_OF[p.dir], RIGHT_OF[p.dir]];
    const OPPm = OPP[p.dir];
    let best = p.dir;
    let bestS = -1;
    for (let i = 0; i < opts.length; i++) {
        const d = opts[i];
        if (d === OPPm) continue;
        const nx = p.x + DIRS[d].x;
        const ny = p.y + DIRS[d].y;
        if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
        const space = eng._test.floodSpace(nx, ny, 400, g.enemy, { x: g.enemy.x + DIRS[g.enemy.dir].x, y: g.enemy.y + DIRS[g.enemy.dir].y });
        if (space <= 0) continue;
        const s = space + (d === p.dir ? 3 : 0); // 保守走直线，等待 AI 失误
        if (s > bestS) { bestS = s; best = d; }
    }
    return best;
}

(function testGames() {
    let wins = 0, losses = 0, draws = 0, gains = 0;
    let formulaOk = true;
    let integrityOk = true;
    let gainEventOk = true;
    let intervalOk = true;
    let gameoverOk = true;
    let stateCycleOk = true;
    let boundsOk = true;

    const diffs = ['easy', 'easy', 'easy', 'normal', 'normal', 'hard'];
    for (let gi = 0; gi < diffs.length; gi++) {
        const eng = createGame(diffs[gi]);
        const cfg = DIFF[diffs[gi]];
        const g = eng.game;
        eng.drainEvents();
        eng.start();
        let guard = 0;
        let lastScore = 0;
        let lastCombo = 0;
        let lastRound = 1;
        while (g.state !== ST.GAMEOVER && guard++ < 20000) {
            if (g.state === ST.COUNTDOWN) {
                eng.update(0.016);
            } else if (g.state === ST.PLAYING) {
                if (guard % 3 === 0) eng.queueDir(botDir(eng));
                // 小步推进，确保逐 tick 观察
                eng.update(Math.min(0.02, (g.interval * 0.34) / 1000));
            } else {
                eng.update(0.016);
            }
            const evs = eng.drainEvents();
            for (let i = 0; i < evs.length; i++) {
                const ev = evs[i];
                if (ev.type === 'win') {
                    wins++;
                    const expect = Math.round((100 + g.round * 10) * cfg.mul * (1 + 0.15 * (g.combo - 1)));
                    if (ev.gain !== expect) gainEventOk = false;
                    if (g.score !== lastScore + ev.gain) gainEventOk = false;
                    if (g.combo !== lastCombo + 1) gainEventOk = false;
                    lastScore = g.score;
                    lastCombo = g.combo;
                    gains++;
                } else if (ev.type === 'lose') {
                    losses++;
                } else if (ev.type === 'draw') {
                    draws++;
                } else if (ev.type === 'gameover') {
                    gameoverOk = g.state === ST.GAMEOVER;
                }
            }
            // 每回合开始后：回合数 / 速度公式 / 轨迹完整性
            if (g.state === ST.COUNTDOWN && g.round !== lastRound) {
                lastRound = g.round;
                const expectInterval = Math.max(cfg.min, Math.round(cfg.base * Math.pow(cfg.decay, g.round - 1)));
                if (g.interval !== expectInterval) intervalOk = false;
            }
            // 轨迹不重叠、不越界
            const seen = new Uint8Array(COLS * ROWS);
            const all = g.player.cells.concat(g.enemy.cells);
            for (let i = 0; i < all.length; i++) {
                const c = all[i];
                if (c.x < 0 || c.x >= COLS || c.y < 0 || c.y >= ROWS) { boundsOk = false; continue; }
                const k = c.y * COLS + c.x;
                if (seen[k]) integrityOk = false;
                seen[k] = 1;
            }
            if (g.state === ST.PLAYING && g.player.cells.length > 3000) { stateCycleOk = false; break; } // 防止死循环
        }
        if (g.state !== ST.GAMEOVER) stateCycleOk = false;
        if (g.score > 0 && g.round < 2) stateCycleOk = false;
    }
    check('多局模拟均正常到达 GAMEOVER', gameoverOk && stateCycleOk, { wins, losses, draws, gains });
    check('模拟中至少出现胜/负回合', wins > 0 && losses > 0, { wins, losses, draws });
    check('连击得分公式与累计正确', formulaOk && gainEventOk);
    check('回合推进后速度按 0.955^(round-1) 递减并触底', intervalOk);
    check('轨迹单元格互不重叠', integrityOk);
    check('轨迹单元格不越界', boundsOk);
})();

/* ==================== 5. 渲染冒烟（mock canvas 2d ctx） ==================== */
function mockCtx() {
    const grad = { addColorStop() {} };
    const ctx = {
        setTransform() {}, transform() {}, save() {}, restore() {}, translate() {}, scale() {},
        fillRect() {}, strokeRect() {}, clearRect() {}, beginPath() {}, closePath() {},
        moveTo() {}, lineTo() {}, arcTo() {}, arc() {}, clip() {}, fill() {}, stroke() {},
        fillText() {}, strokeText() {}, drawImage() {},
        createLinearGradient() { return grad; }, createRadialGradient() { return grad; },
        measureText() { return { width: 10 }; },
    };
    return ctx;
}
(function testRender() {
    let ok = true;
    let err = '';
    try {
        const ctx = mockCtx();
        const r = createRenderer(ctx);
        ['classic', 'sunset'].forEach((themeKey) => {
            r.configure({ W: 390, H: 844, DPR: 2, CELL: 9, OX: 14, OY: 285, themeKey });
            const eng = createGame('normal');
            eng.start();
            let guard = 0;
            while (guard++ < 400 && eng.game.state !== ST.PLAYING) {
                r.update(0.016);
                eng.update(0.016);
                const evs = eng.drainEvents();
                for (let i = 0; i < evs.length; i++) {
                    const ev = evs[i];
                    if (ev.type === 'trail') r.spawnTrail(ev.who, ev.x, ev.y, ev.who === 'enemy' ? eng.game.enemy.dir : eng.game.player.dir);
                    if (ev.type === 'burst') r.spawnBurst(ev.who, ev.x, ev.y, 1);
                    if (ev.type === 'win') r.addFloat('+' + ev.gain, 100, 100, getTheme(themeKey).palette.gold, 24);
                    if (ev.type === 'crash') r.kick();
                }
                r.render(eng.game, true);
            }
            for (let i = 0; i < 120; i++) { r.update(0.016); eng.update(0.016); eng.drainEvents(); r.render(eng.game, true); }
            r.render(eng.game, false);
            r.render(null, false);
        });
    } catch (e) {
        ok = false;
        err = e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e);
    }
    check('双主题渲染调用无异常', ok, err);
})();

console.log('---');
console.log('RESULT pass=' + pass + ' fail=' + fail + (fail ? ' | failed: ' + failures.join(' ; ') : ''));
process.exit(fail ? 1 : 0);
