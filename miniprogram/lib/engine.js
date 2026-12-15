/**
 * LIGHTCYCLES 霓虹光轮 · 纯逻辑引擎（与渲染 / 平台无关，可在 Node 中单测）
 * 规则与 Web 版 public/app.js 保持一致：40×30 网格、BFS 空间评估 AI、连击计分、回合提速。
 */
const COLS = 40;
const ROWS = 30;
const COUNT_STEP = 0.42;

const DIFF = {
    easy: { name: '简单', base: 132, decay: 0.955, min: 54, err: 0.30, cap: 130, mul: 1.0, desc: 'AI 反应迟缓，适合熟悉操作节奏' },
    normal: { name: '普通', base: 106, decay: 0.955, min: 48, err: 0.12, cap: 320, mul: 1.25, desc: '旗鼓相当的对手，标准街机体验' },
    hard: { name: '困难', base: 88, decay: 0.955, min: 44, err: 0.035, cap: 900, mul: 1.6, desc: 'AI 算路深远，留给你的空间不多' },
    master: { name: '大师', base: 74, decay: 0.955, min: 40, err: 0, cap: 1600, mul: 2.1, desc: '极限速度与绝对算力，慎入' },
};

const DIRS = {
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
};
const OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };
const LEFT_OF = { up: 'left', left: 'down', down: 'right', right: 'up' };
const RIGHT_OF = { up: 'right', right: 'down', down: 'left', left: 'up' };

const ST = {
    COUNTDOWN: 'countdown',
    PLAYING: 'playing',
    ROUNDOVER: 'roundover',
    GAMEOVER: 'gameover',
};

const NX = [0, 0, -1, 1];
const NY = [-1, 1, 0, 0];

const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));

function createGame(diffKey) {
    const diff = DIFF[diffKey] ? diffKey : 'normal';
    const cfg = DIFF[diff];

    const occ = new Uint8Array(COLS * ROWS);
    const vis = new Uint32Array(COLS * ROWS);
    const bfsQ = new Int32Array(COLS * ROWS);
    let visStamp = 0;

    const player = { x: 0, y: 0, dir: 'left', cells: [], queue: [], alive: false };
    const enemy = { x: 0, y: 0, dir: 'right', cells: [], queue: [], alive: false };

    const game = {
        diff,
        state: ST.COUNTDOWN,
        score: 0,
        round: 1,
        combo: 0,
        maxCombo: 0,
        interval: cfg.base,
        acc: 0,
        phaseT: 0,
        countStep: -1,
        result: null,
        roundGain: 0,
        player,
        enemy,
    };

    /** 事件队列：由页面在每帧后 drainEvents() 消费（音效、粒子、飘字、状态切换） */
    let events = [];
    const emit = (ev) => { events.push(ev); };

    const idx = (x, y) => y * COLS + x;
    const inBounds = (x, y) => x >= 0 && x < COLS && y >= 0 && y < ROWS;

    function floodSpace(sx, sy, cap, foe, foeNext) {
        if (!inBounds(sx, sy)) return 0;
        const start = sy * COLS + sx;
        if (occ[start]) return 0;

        visStamp++;
        let head = 0;
        let tail = 0;
        let count = 0;
        bfsQ[tail++] = start;
        vis[start] = visStamp;

        const fx = foe ? foe.x : -1;
        const fy = foe ? foe.y : -1;
        const fnx = foeNext ? foeNext.x : -1;
        const fny = foeNext ? foeNext.y : -1;
        // 防止 visStamp 溢出回绕（极端长局）
        if (visStamp > 0xFFFFFFF0) {
            vis.fill(0);
            visStamp = 1;
        }

        while (head < tail && count < cap) {
            const cur = bfsQ[head++];
            const cx = cur % COLS;
            const cy = (cur / COLS) | 0;
            count++;
            for (let k = 0; k < 4; k++) {
                const nx = cx + NX[k];
                const ny = cy + NY[k];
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
        const c = DIFF[game.diff];
        const opts = [me.dir, LEFT_OF[me.dir], RIGHT_OF[me.dir]];
        const foeNext = { x: foe.x + DIRS[foe.dir].x, y: foe.y + DIRS[foe.dir].y };

        let bestDir = me.dir;
        let bestScore = -1e9;
        const safe = [];
        const jitter = 0.6 + c.err * 8;

        for (let i = 0; i < opts.length; i++) {
            const d = opts[i];
            const nx = me.x + DIRS[d].x;
            const ny = me.y + DIRS[d].y;
            if (!inBounds(nx, ny) || occ[idx(nx, ny)]) continue;

            let s = floodSpace(nx, ny, c.cap, foe, foeNext);
            if (nx === foeNext.x && ny === foeNext.y) s *= 0.05;
            if (d === me.dir) s += 4;
            s += Math.random() * jitter;

            safe.push({ d, s });
            if (s > bestScore) { bestScore = s; bestDir = d; }
        }

        if (safe.length === 0) return me.dir;
        if (Math.random() < c.err && safe.length > 1) {
            return safe[(Math.random() * safe.length) | 0].d;
        }
        return bestDir;
    }

    function resetRound() {
        occ.fill(0);
        player.cells = [];
        player.queue = [];
        player.alive = true;
        enemy.cells = [];
        enemy.alive = true;

        const py = Math.floor(ROWS / 2);
        player.x = COLS - 3;
        player.y = py;
        player.dir = 'left';
        enemy.x = 2;
        enemy.y = py;
        enemy.dir = 'right';

        player.cells.push({ x: player.x, y: player.y });
        occ[idx(player.x, player.y)] = 1;
        enemy.cells.push({ x: enemy.x, y: enemy.y });
        occ[idx(enemy.x, enemy.y)] = 2;

        game.acc = 0;
        emit({ type: 'reset-round', round: game.round });
    }

    function startCountdown() {
        game.state = ST.COUNTDOWN;
        game.phaseT = 0;
        game.countStep = -1;
        game.acc = 0;
        player.alive = true;
        enemy.alive = true;
        emit({ type: 'countdown' });
    }

    /** 开始一局新游戏（从第 1 回合起、清零分数与连击） */
    function start() {
        game.score = 0;
        game.round = 1;
        game.combo = 0;
        game.maxCombo = 0;
        game.result = null;
        game.roundGain = 0;
        game.interval = DIFF[game.diff].base;
        resetRound();
        startCountdown();
    }

    /** 玩家输入方向：进入缓冲队列（最多 2 个，过滤反向与重复） */
    function queueDir(d) {
        if (game.state !== ST.PLAYING && game.state !== ST.COUNTDOWN) return false;
        if (!DIRS[d]) return false;
        const base = player.queue.length ? player.queue[player.queue.length - 1] : player.dir;
        if (d === base || d === OPP[base]) return false;
        if (player.queue.length >= 2) player.queue.shift();
        player.queue.push(d);
        return true;
    }

    function resolveRound(pDead, eDead, np, ne) {
        game.state = ST.ROUNDOVER;
        emit({ type: 'crash' });

        let result;
        if (pDead && eDead) result = 'draw';
        else if (pDead) result = 'enemy';
        else result = 'player';
        game.result = result;

        if (result === 'player') {
            game.combo++;
            game.maxCombo = Math.max(game.maxCombo, game.combo);
            const gain = Math.round((100 + game.round * 10) * DIFF[game.diff].mul * (1 + 0.15 * (game.combo - 1)));
            game.score += gain;
            game.roundGain = gain;
            game.phaseT = 1.05;
            emit({ type: 'win', gain, x: clamp(ne.x, 0, COLS - 1), y: clamp(ne.y, 0, ROWS - 1) });
        } else if (result === 'draw') {
            game.roundGain = 0;
            game.phaseT = 1.0;
            emit({ type: 'draw' });
        } else {
            game.roundGain = 0;
            game.phaseT = 1.15;
            emit({ type: 'lose' });
        }
    }

    function step() {
        while (player.queue.length) {
            const d = player.queue.shift();
            if (d !== OPP[player.dir]) {
                if (d !== player.dir) {
                    player.dir = d;
                    emit({ type: 'turn' });
                }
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
            player.x = np.x;
            player.y = np.y;
            player.cells.push({ x: np.x, y: np.y });
            occ[idx(np.x, np.y)] = 1;
            emit({ type: 'trail', who: 'player', x: np.x, y: np.y });
        }
        if (!eDead) {
            enemy.x = ne.x;
            enemy.y = ne.y;
            enemy.cells.push({ x: ne.x, y: ne.y });
            occ[idx(ne.x, ne.y)] = 2;
            emit({ type: 'trail', who: 'enemy', x: ne.x, y: ne.y });
        }

        if (pDead || eDead) {
            if (pDead) {
                player.alive = false;
                emit({ type: 'burst', who: 'player', x: np.x, y: np.y });
            }
            if (eDead) {
                enemy.alive = false;
                emit({ type: 'burst', who: 'enemy', x: ne.x, y: ne.y });
            }
            resolveRound(pDead, eDead, np, ne);
        }
    }

    function afterRound() {
        if (game.result === 'enemy') {
            game.state = ST.GAMEOVER;
            emit({ type: 'gameover' });
            return;
        }
        if (game.result === 'player') game.round++;
        const c = DIFF[game.diff];
        game.interval = Math.max(c.min, Math.round(c.base * Math.pow(c.decay, game.round - 1)));
        resetRound();
        startCountdown();
    }

    function update(dt) {
        if (dt > 0.05) dt = 0.05;
        if (game.state === ST.COUNTDOWN) {
            game.phaseT += dt;
            const stepN = Math.floor(game.phaseT / COUNT_STEP);
            if (stepN !== game.countStep) {
                game.countStep = stepN;
                if (stepN <= 3) emit({ type: 'count', n: stepN < 3 ? 3 - stepN : 0 });
            }
            if (game.phaseT >= COUNT_STEP * 4) {
                game.state = ST.PLAYING;
                game.acc = 0;
                emit({ type: 'go' });
            }
        } else if (game.state === ST.PLAYING) {
            game.acc += dt * 1000;
            let guard = 0;
            while (game.acc >= game.interval && game.state === ST.PLAYING && guard++ < 3) {
                game.acc -= game.interval;
                step();
            }
        } else if (game.state === ST.ROUNDOVER) {
            game.phaseT -= dt;
            if (game.phaseT <= 0) afterRound();
        }
    }

    function drainEvents() {
        if (!events.length) return events;
        const out = events;
        events = [];
        return out;
    }

    /** 倒计时显示文本：'3' / '2' / '1' / 'GO!'，非倒计时阶段返回 '' */
    function countdownText() {
        if (game.state !== ST.COUNTDOWN) return '';
        const stepN = Math.floor(game.phaseT / COUNT_STEP);
        return stepN < 3 ? String(3 - stepN) : 'GO!';
    }

    return {
        game,
        start,
        update,
        queueDir,
        drainEvents,
        countdownText,
        _test: { floodSpace, aiThink },
    };
}

module.exports = {
    COLS,
    ROWS,
    COUNT_STEP,
    DIFF,
    DIRS,
    OPP,
    ST,
    createGame,
};
