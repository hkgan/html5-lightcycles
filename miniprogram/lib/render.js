/**
 * LIGHTCYCLES 霓虹光轮 · Canvas 2D 渲染（小程序原生 canvas 2d，双主题）
 * 只使用标准 Canvas 2D API（createLinearGradient / createRadialGradient / fillRect / arcTo / fillText 等），
 * 不依赖 DOM，可在 Node 中配合 mock ctx 做冒烟测试。
 */
const { COLS, ROWS, COUNT_STEP, ST } = require('./engine');
const { getTheme } = require('./theme');

const FONT = '"DIN Alternate","Bahnschrift","Helvetica Neue","PingFang SC",sans-serif';
const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));
const rand = (a, b) => a + Math.random() * (b - a);

// 落日版星空（固定随机种子由启动时生成一次）
const STARS = [];
for (let i = 0; i < 70; i++) {
    STARS.push({ x: Math.random(), y: Math.random() * 0.55, r: rand(0.6, 1.9), tw: rand(0.4, 1.8), ph: rand(0, 6.28) });
}

/* ---------- 基础绘制辅助 ---------- */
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

function glow(c, cx, cy, r, rgb, a) {
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(' + rgb + ',' + a + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',0)');
    c.fillStyle = g;
    c.fillRect(cx - r, cy - r, r * 2, r * 2);
}

function cornerMark(c, x, y, dx, dy, len) {
    c.beginPath();
    c.moveTo(x + dx * len, y);
    c.lineTo(x, y);
    c.lineTo(x, y + dy * len);
    c.stroke();
}

function drawGridLines(c, l, thin, thick) {
    const gw = l.gw;
    const gh = l.gh;
    const CELL = l.CELL;
    c.lineWidth = 1;
    c.beginPath();
    for (let x = 0; x <= COLS; x++) { const px = l.OX + x * CELL + 0.5; c.moveTo(px, l.OY); c.lineTo(px, l.OY + gh); }
    for (let y = 0; y <= ROWS; y++) { const py = l.OY + y * CELL + 0.5; c.moveTo(l.OX, py); c.lineTo(l.OX + gw, py); }
    c.strokeStyle = thin;
    c.stroke();
    c.beginPath();
    for (let x = 0; x <= COLS; x += 5) { const px = l.OX + x * CELL + 0.5; c.moveTo(px, l.OY); c.lineTo(px, l.OY + gh); }
    for (let y = 0; y <= ROWS; y += 5) { const py = l.OY + y * CELL + 0.5; c.moveTo(l.OX, py); c.lineTo(l.OX + gw, py); }
    c.strokeStyle = thick;
    c.stroke();
}

function drawFrameAndCorners(c, l, frameStroke, frameGlow, cornerStroke, cornerGlow) {
    const gw = l.gw;
    const gh = l.gh;
    const CELL = l.CELL;
    c.save();
    c.strokeStyle = frameStroke;
    c.shadowColor = frameGlow;
    c.shadowBlur = 16;
    c.lineWidth = 1.5;
    c.strokeRect(l.OX - 1.5, l.OY - 1.5, gw + 3, gh + 3);
    c.restore();

    c.save();
    c.strokeStyle = cornerStroke;
    c.lineWidth = Math.max(2, CELL * 0.1);
    c.shadowColor = cornerGlow;
    c.shadowBlur = 10;
    const L = Math.max(10, CELL * 1.1);
    const d = Math.max(4, CELL * 0.35);
    cornerMark(c, l.OX - d, l.OY - d, 1, 1, L);
    cornerMark(c, l.OX + gw + d, l.OY - d, -1, 1, L);
    cornerMark(c, l.OX - d, l.OY + gh + d, 1, -1, L);
    cornerMark(c, l.OX + gw + d, l.OY + gh + d, -1, -1, L);
    c.restore();
}

/* ---------- 极光青蓝背景 ---------- */
function paintClassic(c, l, clock) {
    const W = l.W;
    const H = l.H;
    c.fillStyle = '#04070f';
    c.fillRect(-24, -24, W + 48, H + 48);

    const ccx = l.OX + l.gw / 2;
    const ccy = l.OY + l.gh / 2;
    const g = c.createRadialGradient(ccx, ccy, 0, ccx, ccy, Math.max(l.gw, l.gh) * 0.74);
    g.addColorStop(0, 'rgba(24,66,120,0.42)');
    g.addColorStop(0.55, 'rgba(10,26,56,0.26)');
    g.addColorStop(1, 'rgba(2,5,12,0)');
    c.fillStyle = g;
    c.fillRect(-24, -24, W + 48, H + 48);

    c.fillStyle = 'rgba(11,28,56,0.34)';
    c.fillRect(l.OX, l.OY, l.gw, l.gh);

    c.save();
    c.globalCompositeOperation = 'lighter';
    glow(c, l.OX + l.gw * (0.30 + 0.12 * Math.sin(clock * 0.23)), l.OY + l.gh * (0.36 + 0.10 * Math.cos(clock * 0.19)), Math.max(l.gw, l.gh) * 0.42, '56,200,255', 0.05);
    glow(c, l.OX + l.gw * (0.72 + 0.10 * Math.cos(clock * 0.17)), l.OY + l.gh * (0.66 + 0.10 * Math.sin(clock * 0.21)), Math.max(l.gw, l.gh) * 0.38, '255,70,150', 0.04);
    c.restore();

    drawGridLines(c, l, 'rgba(96,170,255,0.07)', 'rgba(110,190,255,0.105)');
    drawFrameAndCorners(c, l, 'rgba(80,220,255,0.34)', 'rgba(56,220,255,0.8)', '#7df0ff', '#38e1ff');
}

/* ---------- 落日蒸汽波背景 ---------- */
function paintSunset(c, l, clock) {
    const W = l.W;
    const H = l.H;
    const bg = c.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#100524');
    bg.addColorStop(0.52, '#2b0c52');
    bg.addColorStop(1, '#150a36');
    c.fillStyle = bg;
    c.fillRect(-24, -24, W + 48, H + 48);

    // 星星
    c.save();
    for (let i = 0; i < STARS.length; i++) {
        const s = STARS[i];
        const sx = s.x * W;
        const sy = s.y * H * 0.62;
        const a = 0.22 + 0.34 * (0.5 + 0.5 * Math.sin(clock * s.tw + s.ph));
        c.globalAlpha = a;
        c.fillStyle = s.r > 1.4 ? '#ffe9a8' : '#e6d6ff';
        c.fillRect(sx, sy, s.r, s.r);
    }
    c.restore();

    // 落日
    const cx = l.OX + l.gw * 0.5;
    const cy = l.OY + l.gh * 0.42;
    const R = Math.min(l.gw, l.gh) * 0.36;
    c.save();
    c.globalCompositeOperation = 'lighter';
    const halo = c.createRadialGradient(cx, cy, R * 0.4, cx, cy, R * 2.1);
    halo.addColorStop(0, 'rgba(255,90,170,0.24)');
    halo.addColorStop(1, 'rgba(255,90,170,0)');
    c.fillStyle = halo;
    c.fillRect(cx - R * 2.1, cy - R * 2.1, R * 4.2, R * 4.2);
    c.restore();

    c.save();
    c.beginPath();
    c.arc(cx, cy, R, 0, Math.PI * 2);
    c.clip();
    const sun = c.createLinearGradient(0, cy - R, 0, cy + R);
    sun.addColorStop(0, '#fff4ad');
    sun.addColorStop(0.38, '#ffc857');
    sun.addColorStop(0.68, '#ff7a6b');
    sun.addColorStop(1, '#ff2fa8');
    c.fillStyle = sun;
    c.fillRect(cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4);
    const stripes = 8;
    for (let i = 0; i < stripes; i++) {
        const k = i / stripes;
        const sy0 = cy + R * (0.04 + k * 0.92);
        const sh = R * (0.022 + k * 0.085);
        c.fillStyle = 'rgba(20,8,44,0.9)';
        c.fillRect(cx - R - 2, sy0, R * 2 + 4, sh);
    }
    c.restore();

    // 地平线暖光
    c.save();
    c.globalCompositeOperation = 'lighter';
    const hg = c.createLinearGradient(0, l.OY + l.gh * 0.45, 0, l.OY + l.gh);
    hg.addColorStop(0, 'rgba(255,80,180,0)');
    hg.addColorStop(1, 'rgba(255,80,180,0.14)');
    c.fillStyle = hg;
    c.fillRect(l.OX, l.OY + l.gh * 0.45, l.gw, l.gh * 0.55);
    c.restore();

    // 棋盘半透明底
    c.fillStyle = 'rgba(15,6,38,0.5)';
    c.fillRect(l.OX, l.OY, l.gw, l.gh);

    drawGridLines(c, l, 'rgba(255,100,215,0.10)', 'rgba(255,140,230,0.18)');
    drawFrameAndCorners(c, l, 'rgba(255,95,215,0.55)', 'rgba(255,60,200,0.9)', '#ffd23f', '#ff9a4d');
}

function paintBackdrop(c, l, theme, clock) {
    if (theme.key === 'sunset') paintSunset(c, l, clock);
    else paintClassic(c, l, clock);
}

/* ---------- 光轨与头部 ---------- */
function drawTrail(c, l, game, th) {
    const CELL = l.CELL;
    const OX = l.OX;
    const OY = l.OY;
    c.save();
    c.globalCompositeOperation = 'lighter';
    const sides = [[game.player.cells, th.palette.player], [game.enemy.cells, th.palette.enemy]];
    for (let s = 0; s < sides.length; s++) {
        const cells = sides[s][0];
        const pal = sides[s][1];
        if (!cells || !cells.length) continue;

        // 外发光
        c.fillStyle = pal.glow + '0.17)';
        const g = Math.max(1, CELL * 0.32);
        for (let i = 0; i < cells.length; i++) {
            const px = OX + cells[i].x * CELL;
            const py = OY + cells[i].y * CELL;
            c.fillRect(px - g, py - g, CELL + g * 2, CELL + g * 2);
        }
        // 主体
        c.fillStyle = pal.main;
        const a = Math.max(1, CELL * 0.2);
        for (let i = 0; i < cells.length; i++) {
            const px = OX + cells[i].x * CELL;
            const py = OY + cells[i].y * CELL;
            c.fillRect(px + a, py + a, CELL - a * 2, CELL - a * 2);
        }
        // 高亮内核
        c.fillStyle = pal.core;
        const b = Math.max(1.2, CELL * 0.37);
        for (let i = 0; i < cells.length; i++) {
            const px = OX + cells[i].x * CELL;
            const py = OY + cells[i].y * CELL;
            if (CELL - b * 2 < 1.2) continue;
            c.fillRect(px + b, py + b, CELL - b * 2, CELL - b * 2);
        }
    }
    c.restore();
}

function drawHead(c, l, cell, pal) {
    const CELL = l.CELL;
    const px = l.OX + cell.x * CELL;
    const py = l.OY + cell.y * CELL;
    const cx = px + CELL / 2;
    const cy = py + CELL / 2;

    c.save();
    c.globalCompositeOperation = 'lighter';
    const r = CELL * 2.3;
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, pal.glow + '0.5)');
    g.addColorStop(0.5, pal.glow + '0.12)');
    g.addColorStop(1, pal.glow + '0)');
    c.fillStyle = g;
    c.fillRect(cx - r, cy - r, r * 2, r * 2);
    c.restore();

    const pad = CELL * 0.1;
    c.save();
    c.fillStyle = pal.core;
    rr(c, px + pad, py + pad, CELL - pad * 2, CELL - pad * 2, Math.max(1.5, CELL * 0.3));
    c.fill();
    c.restore();

    const d = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } }[cell.dir] || { x: 1, y: 0 };
    const long = CELL * 0.44;
    const thick = Math.max(1.4, CELL * 0.15);
    c.save();
    c.fillStyle = '#ffffff';
    if (d.x !== 0) {
        const bx = cx + d.x * CELL * 0.16 - thick / 2;
        rr(c, bx, cy - long / 2, thick, long, thick / 2);
    } else {
        const by = cy + d.y * CELL * 0.16 - thick / 2;
        rr(c, cx - long / 2, by, long, thick, thick / 2);
    }
    c.fill();
    c.restore();

    // 头部高光（在主体之上叠一层主色描边，避免小尺寸像素级丢失）
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = pal.glow + '0.35)';
    rr(c, px + pad, py + pad, CELL - pad * 2, CELL - pad * 2, Math.max(1.5, CELL * 0.3));
    c.fill();
    c.restore();
}

/* ---------- 渲染器实例 ---------- */
function createRenderer(ctx) {
    const S = {
        W: 0, H: 0, DPR: 1, CELL: 20, OX: 0, OY: 0, gw: COLS * 20, gh: ROWS * 20,
        theme: getTheme('classic'),
        bg: null,
        bgDirty: true,
        clock: 0,
        shake: 0,
        flash: 0,
        particles: [],
        floats: [],
    };

    const l = { W: 0, H: 0, DPR: 1, CELL: 20, OX: 0, OY: 0, gw: 800, gh: 600 };

    function configure(o) {
        S.W = o.W;
        S.H = o.H;
        S.DPR = o.DPR || 1;
        S.CELL = o.CELL;
        S.OX = o.OX;
        S.OY = o.OY;
        S.gw = COLS * o.CELL;
        S.gh = ROWS * o.CELL;
        S.theme = getTheme(o.themeKey);
        l.W = S.W; l.H = S.H; l.DPR = S.DPR; l.CELL = S.CELL; l.OX = S.OX; l.OY = S.OY; l.gw = S.gw; l.gh = S.gh;
        S.bg = null;
        S.bgDirty = true;
        buildBackdrop();
    }

    function buildBackdrop() {
        S.bg = null;
        try {
            if (typeof wx !== 'undefined' && typeof wx.createOffscreenCanvas === 'function') {
                const oc = wx.createOffscreenCanvas({
                    type: '2d',
                    width: Math.max(1, Math.round(S.W * S.DPR)),
                    height: Math.max(1, Math.round(S.H * S.DPR)),
                });
                if (oc && typeof oc.getContext === 'function') {
                    const bctx = oc.getContext('2d');
                    if (bctx && typeof bctx.arc === 'function' && typeof bctx.setTransform === 'function') {
                        bctx.setTransform(S.DPR, 0, 0, S.DPR, 0, 0);
                        paintBackdrop(bctx, l, S.theme, S.clock);
                        S.bg = oc;
                        S.bgDirty = false;
                    }
                }
            }
        } catch (e) {
            S.bg = null;
        }
    }

    function gridToXY(gx, gy) {
        return { x: S.OX + (gx + 0.5) * S.CELL, y: S.OY + (gy + 0.5) * S.CELL };
    }

    /* ---- 粒子与飘字 ---- */
    function kick() { S.shake = 1; S.flash = 1; }

    function spawnBurst(who, gx, gy, power) {
        const pal = who === 'enemy' ? S.theme.palette.enemy : S.theme.palette.player;
        const p = gridToXY(clamp(gx, 0, COLS - 1), clamp(gy, 0, ROWS - 1));
        const k = Math.max(1, S.CELL / 18);
        const count = 64;
        for (let i = 0; i < count; i++) {
            const a = Math.random() * Math.PI * 2;
            const sp = rand(40, 430) * (power || 1) * Math.max(0.55, S.CELL / 20);
            S.particles.push({
                x: p.x, y: p.y,
                vx: Math.cos(a) * sp,
                vy: Math.sin(a) * sp - rand(0, 90),
                life: rand(0.35, 0.95),
                max: 0.95,
                size: rand(1.2, 3.4) * k,
                color: Math.random() < 0.35 ? '#ffffff' : pal.main,
                drag: 0.9,
            });
        }
        if (S.particles.length > 520) S.particles.splice(0, S.particles.length - 520);
    }

    function spawnTrail(who, gx, gy, dir) {
        const pal = who === 'enemy' ? S.theme.palette.enemy : S.theme.palette.player;
        const p = gridToXY(gx, gy);
        const d = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } }[dir] || { x: 1, y: 0 };
        const k = Math.max(1, S.CELL / 20);
        for (let i = 0; i < 2; i++) {
            S.particles.push({
                x: p.x - d.x * S.CELL * 0.4 + rand(-2, 2),
                y: p.y - d.y * S.CELL * 0.4 + rand(-2, 2),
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

    function addFloat(text, x, y, color, size) {
        S.floats.push({ text, x, y, life: 1.25, max: 1.25, color: color || '#ffffff', size: size || 28 });
    }

    function update(dt) {
        S.clock += dt;
        S.shake = Math.max(0, S.shake - dt * 3);
        S.flash = Math.max(0, S.flash - dt * 2.4);
        for (let i = S.particles.length - 1; i >= 0; i--) {
            const p = S.particles[i];
            p.life -= dt;
            if (p.life <= 0) { S.particles.splice(i, 1); continue; }
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            const f = Math.pow(p.drag, dt * 60);
            p.vx *= f;
            p.vy *= f;
        }
        for (let i = S.floats.length - 1; i >= 0; i--) {
            S.floats[i].life -= dt;
            if (S.floats[i].life <= 0) S.floats.splice(i, 1);
        }
    }

    function resetFx() {
        S.particles.length = 0;
        S.floats.length = 0;
        S.shake = 0;
        S.flash = 0;
    }

    function drawParticles(c) {
        c.save();
        c.globalCompositeOperation = 'lighter';
        for (let i = 0; i < S.particles.length; i++) {
            const p = S.particles[i];
            const a = clamp(p.life / p.max, 0, 1);
            c.globalAlpha = a;
            c.fillStyle = p.color;
            const s = p.size * (0.55 + a * 0.65);
            c.fillRect(p.x - s / 2, p.y - s / 2, s, s);
        }
        c.restore();
    }

    function drawFloats(c) {
        for (let i = 0; i < S.floats.length; i++) {
            const f = S.floats[i];
            const pr = 1 - f.life / f.max;
            const a = f.life > 0.35 ? 1 : clamp(f.life / 0.35, 0, 1);
            c.save();
            c.globalAlpha = a;
            c.font = '800 ' + Math.round(f.size) + 'px ' + FONT;
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.shadowColor = f.color;
            c.shadowBlur = 14;
            c.fillStyle = f.color;
            c.fillText(f.text, f.x, f.y - pr * 46);
            c.restore();
        }
    }

    function drawCountdown(c, game) {
        if (game.state !== ST.COUNTDOWN) return;
        const stepN = Math.floor(game.phaseT / COUNT_STEP);
        const txt = stepN < 3 ? String(3 - stepN) : 'GO!';
        const isGo = stepN >= 3;
        const frac = (game.phaseT - stepN * COUNT_STEP) / COUNT_STEP;
        const settle = Math.min(1, frac * 3.4);
        const pop = 2.05 - 1.05 * settle;
        const size = Math.max(56, Math.min(S.W, S.H) * 0.155);
        const sunset = S.theme.key === 'sunset';
        c.save();
        c.translate(S.OX + S.gw / 2, S.OY + S.gh * 0.48);
        c.scale(pop, pop);
        if (sunset) c.transform(1, 0, -0.08, 1, 0, 0);
        c.font = '900 ' + Math.round(size) + 'px ' + FONT;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.lineJoin = 'round';
        if (sunset) {
            c.lineWidth = Math.max(3, size * 0.07);
            c.strokeStyle = 'rgba(70,10,66,0.92)';
            c.strokeText(txt, 0, 0);
            c.fillStyle = isGo ? '#a8fbff' : '#fff6d2';
            c.fillText(txt, 0, 0);
        } else {
            c.shadowColor = isGo ? 'rgba(110,255,180,0.9)' : 'rgba(62,230,255,0.9)';
            c.shadowBlur = 30;
            c.fillStyle = isGo ? '#c4ffdd' : '#eafcff';
            c.fillText(txt, 0, 0);
            c.fillText(txt, 0, 0);
        }
        c.restore();
    }

    /**
     * 绘制一帧。game 为引擎的 game 对象（可能为 null）；showBoard=false 时只画背景（登录/菜单界面）
     */
    function render(game, showBoard) {
        const c = ctx;
        if (!c || !S.W) return;
        const sx = (Math.random() * 2 - 1) * S.shake * 9;
        const sy = (Math.random() * 2 - 1) * S.shake * 9;
        c.setTransform(S.DPR, 0, 0, S.DPR, sx * S.DPR, sy * S.DPR);

        if (S.bg) {
            c.drawImage(S.bg, 0, 0, S.W, S.H);
        } else {
            paintBackdrop(c, l, S.theme, S.clock);
        }

        if (game && showBoard) {
            drawTrail(c, l, game, S.theme);
            if (game.player.alive) drawHead(c, l, game.player, S.theme.palette.player);
            if (game.enemy.alive) drawHead(c, l, game.enemy, S.theme.palette.enemy);
            drawParticles(c);
            drawFloats(c);
            drawCountdown(c, game);
        } else {
            drawParticles(c);
        }

        if (S.flash > 0.01) {
            c.setTransform(S.DPR, 0, 0, S.DPR, 0, 0);
            c.fillStyle = 'rgba(255,255,255,' + (S.flash * 0.26) + ')';
            c.fillRect(0, 0, S.W, S.H);
        }
    }

    return {
        configure,
        render,
        update,
        gridToXY,
        kick,
        spawnBurst,
        spawnTrail,
        addFloat,
        resetFx,
        get layout() { return l; },
        get theme() { return S.theme; },
        get fx() { return S; },
    };
}

module.exports = { createRenderer, FONT };
