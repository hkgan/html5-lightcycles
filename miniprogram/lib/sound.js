/**
 * 音效（全部合成、无外部资源）：优先 wx.createWebAudioContext 合成提示音，
 * 不可用时静默降级；撞毁时附带轻震动。
 */
function createSound() {
    let ac = null;
    let master = null;
    let muted = false;
    let bgmTimer = null;
    let bgmStep = 0;

    function ensure() {
        if (ac) return ac;
        if (typeof wx === 'undefined' || typeof wx.createWebAudioContext !== 'function') return null;
        try {
            ac = wx.createWebAudioContext();
            master = ac.createGain();
            master.gain.value = 0.55;
            master.connect(ac.destination);
        } catch (e) {
            ac = null;
            master = null;
        }
        return ac;
    }

    function tone(freq, dur, type, vol, slideTo, delay) {
        if (muted) return;
        const c = ensure();
        if (!c || !master) return;
        try {
            const t0 = c.currentTime + (delay || 0);
            const osc = c.createOscillator();
            const g = c.createGain();
            osc.type = type || 'sine';
            osc.frequency.setValueAtTime(freq, t0);
            if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol || 0.2), t0 + 0.012);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
            osc.connect(g);
            g.connect(master);
            osc.start(t0);
            osc.stop(t0 + dur + 0.03);
        } catch (e) { /* 某些机型不支持合成参数，忽略 */ }
    }

    function vibrate(kind) {
        if (muted) return;
        try {
            if (typeof wx !== 'undefined' && wx.vibrateShort) wx.vibrateShort({ type: kind || 'light' });
        } catch (e) { /* 忽略 */ }
    }

    function unlock() {
        const c = ensure();
        if (c && c.resume) { try { c.resume(); } catch (e) { /* 忽略 */ } }
    }

    function startBgm() {
        stopBgm();
        if (muted || !ensure()) return;
        const notes = [110, 110, 146.8, 110, 130.8, 110, 164.8, 123.5];
        bgmStep = 0;
        bgmTimer = setInterval(() => {
            if (muted) return;
            const f = notes[bgmStep % notes.length];
            bgmStep++;
            tone(f, 0.18, 'triangle', 0.06);
            if (bgmStep % 2 === 0) tone(f * 2, 0.07, 'square', 0.018);
        }, 260);
    }
    function stopBgm() {
        if (bgmTimer) { clearInterval(bgmTimer); bgmTimer = null; }
    }

    return {
        unlock,
        startBgm,
        stopBgm,
        setMuted(v) { muted = !!v; if (muted) stopBgm(); },
        isMuted() { return muted; },
        turn() { tone(520, 0.055, 'square', 0.06, 640); },
        win() { tone(660, 0.12, 'triangle', 0.16, 880); tone(990, 0.16, 'triangle', 0.12, 1180, 0.09); },
        lose() { tone(220, 0.4, 'sawtooth', 0.14, 70); },
        draw() { tone(330, 0.2, 'square', 0.08, 260); },
        crash() { tone(160, 0.34, 'sawtooth', 0.24, 42); vibrate('medium'); },
        count(go) { tone(go ? 880 : 440, go ? 0.22 : 0.08, 'square', go ? 0.14 : 0.08); },
        ui() { tone(600, 0.04, 'square', 0.05); },
        success() { tone(720, 0.1, 'triangle', 0.14, 960); tone(1080, 0.14, 'triangle', 0.1, 1320, 0.08); },
        error() { tone(200, 0.16, 'square', 0.1, 130); },
        vibrate,
    };
}

module.exports = { createSound };
