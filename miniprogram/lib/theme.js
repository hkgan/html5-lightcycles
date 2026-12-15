/** 双霓虹主题定义：Canvas 调色板 + 主题元信息（与 Web 版两套 CSS 对应） */
const THEMES = {
    classic: {
        key: 'classic',
        name: '极光霓虹',
        otherKey: 'sunset',
        otherName: '落日霓虹',
        palette: {
            player: { main: '#38e1ff', core: '#d6fbff', glow: 'rgba(56,225,255,' },
            enemy: { main: '#ff4d8d', core: '#ffe1ec', glow: 'rgba(255,77,141,' },
            gold: '#ffd166',
            draw: '#cfe9ff',
            goldGlow: 'rgba(255,209,102,',
        },
    },
    sunset: {
        key: 'sunset',
        name: '落日霓虹',
        otherKey: 'classic',
        otherName: '极光霓虹',
        palette: {
            player: { main: '#ffd23f', core: '#fff7d1', glow: 'rgba(255,210,63,' },
            enemy: { main: '#ff4fd8', core: '#ffd9f7', glow: 'rgba(255,79,216,' },
            gold: '#ffe066',
            draw: '#ffd6f6',
            goldGlow: 'rgba(255,224,102,',
        },
    },
};

function getTheme(key) {
    return THEMES[key] || THEMES.classic;
}

module.exports = { THEMES, getTheme };
