/* Shared by the three mock-ups: icons, made-up games and their drawn covers, the app's shell. */
const Q = new URLSearchParams(location.search)
const SCREEN = Q.get('screen') || 'library'
const WIDE = innerWidth >= 768
document.documentElement.classList.toggle('dark', Q.get('theme') === 'dark')
document.documentElement.classList.toggle('phone', !WIDE)

const ic = (name, size = 16, sw = 2, cls = '') => {
  if (!ICONS[name]) throw new Error('icon ' + name)
  return `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" stroke-width="${sw}" aria-hidden="true">${ICONS[name]}</svg>`
}
const num = n => n.toLocaleString('en-GB')

const PLATFORM = {
  steam: { label: 'Steam', band: '#1b2838' },
  n64: { label: 'Nintendo 64', band: '#1f9d4d' },
  snes: { label: 'SNES', band: '#7c3aed' },
  ps: { label: 'PlayStation', band: '#0b5ed7' },
}
const STATUS = {
  playing: { label: 'Playing', tone: 'info', icon: 'play' },
  completed: { label: 'Completed', tone: 'success', icon: 'check' },
  wishlist: { label: 'Wishlist', tone: 'highlight', icon: 'heart' },
  backlog: { label: 'Backlog', tone: 'neutral', icon: 'clock' },
  dropped: { label: 'Dropped', tone: 'danger', icon: 'x' },
}

// Every title is made up; the covers are drawn below.
const GAMES = [
  { id: 'star', title: 'Star Courier', lines: ['STAR', 'COURIER'], p: 'steam', s: 'playing', r: 4, time: '12 h 40 m', last: '23.12.2026', year: 2024 },
  { id: 'racer', title: 'Retro Racer 64', lines: ['RETRO', 'RACER 64'], p: 'n64', s: 'playing', r: null, time: '3 h 05 m', last: '18.12.2026', year: 1998 },
  { id: 'fjord', title: 'Pixel Fjord', lines: ['PIXEL', 'FJORD'], p: 'snes', s: 'completed', r: 4.5, time: '21 h 10 m', last: '05.10.2026', year: 1994 },
  { id: 'harbour', title: 'Harbour Tycoon', lines: ['HARBOUR', 'TYCOON'], p: 'steam', s: 'completed', r: 3.5, time: '48 h 30 m', last: '27.07.2026', year: 2021 },
  { id: 'brick', title: 'Brick Breaker Deluxe', lines: ['BRICK BREAKER', 'DELUXE'], p: 'snes', s: 'dropped', r: 2.5, time: '1 h 20 m', last: '14.06.2026', year: 1993 },
  { id: 'lantern', title: 'Lantern Keep', lines: ['LANTERN', 'KEEP'], p: 'ps', s: 'backlog', r: null, time: null, last: null, year: 2023 },
  { id: 'orchard', title: 'Moonlit Orchard', lines: ['MOONLIT', 'ORCHARD'], p: 'steam', s: 'wishlist', r: null, time: null, last: null, year: 2026 },
  { id: 'light', title: 'The Very Long Night of the Lighthouse Keeper', lines: ['THE VERY LONG', 'NIGHT OF THE', 'LIGHTHOUSE', 'KEEPER'], p: 'steam', s: 'backlog', r: null, time: null, last: null, year: 2022 },
  { id: 'comet', title: 'Comet Garden', lines: ['COMET', 'GARDEN'], p: 'snes', s: 'backlog', r: null, time: null, last: null, year: 1995 },
  { id: 'tundra', title: 'Tiny Tundra', lines: ['TINY', 'TUNDRA'], p: 'n64', s: 'backlog', r: null, time: null, last: null, year: null, raw: true },
  { id: 'paper', title: 'Paper Kingdoms', lines: ['PAPER', 'KINGDOMS'], p: 'ps', s: 'completed', r: 4, time: '33 h 15 m', last: '02.03.2026', year: 2020 },
  { id: 'glacier', title: 'Glacier Run', lines: ['GLACIER', 'RUN'], p: 'n64', s: 'backlog', r: null, time: null, last: null, year: 1999 },
  { id: 'signal', title: 'Signal Lost', lines: ['SIGNAL', 'LOST'], p: 'steam', s: 'backlog', r: null, time: null, last: null, year: 2025 },
  { id: 'canyon', title: 'Copper Canyon', lines: ['COPPER', 'CANYON'], p: 'ps', s: 'wishlist', r: null, time: null, last: null, year: 2026 },
  { id: 'ferry', title: 'Night Ferry', lines: ['NIGHT', 'FERRY'], p: 'steam', s: 'completed', r: 5, time: '9 h 50 m', last: '11.01.2026', year: 2019 },
  { id: 'dune', title: 'Dune Postman', lines: ['DUNE', 'POSTMAN'], p: 'snes', s: 'backlog', r: null, time: null, last: null, year: 1996 },
  { id: 'orbit', title: 'Orbit Café', lines: ['ORBIT', 'CAFÉ'], p: 'steam', s: 'backlog', r: null, time: null, last: null, year: 2023 },
  { id: 'velvet', title: 'Velvet Circuit', lines: ['VELVET', 'CIRCUIT'], p: 'ps', s: 'backlog', r: null, time: null, last: null, year: 2022 },
  { id: 'kite', title: 'Kite Harbour', lines: ['KITE', 'HARBOUR'], p: 'snes', s: 'backlog', r: null, time: null, last: null, year: null, raw: true },
  { id: 'frost', title: 'Frost Lantern', lines: ['FROST', 'LANTERN'], p: 'n64', s: 'backlog', r: null, time: null, last: null, year: 2000 },
]
const G = Object.fromEntries(GAMES.map(g => [g.id, g]))
const COUNTS = { all: 1482, playing: 2, backlog: 1204, completed: 231, wishlist: 38, dropped: 7, queue: 4, raw: 214, dupes: 12, review: 9 }
const FIX_TOTAL = COUNTS.raw + COUNTS.dupes + COUNTS.review
const RUN = { done: 86, total: 214, saved: 69, pick: 11, missing: 6 }

/* ── Drawn covers (300 × 400) ───────────────────────────────────────────── */
let uid = 0
const title = (lines, y, size, fill, o = {}) => lines.map((l, i) =>
  `<text x="${o.x ?? 150}" y="${y + i * size * 1.1}" font-size="${size}" font-weight="800" text-anchor="${o.anchor ?? 'middle'}" fill="${fill}" letter-spacing="${o.ls ?? 1}" ${o.italic ? 'font-style="italic"' : ''}>${l}</text>`).join('')
const grad = (id, stops, dir = 'v') => `<linearGradient id="${id}" x1="0" y1="0" x2="${dir === 'v' ? 0 : 1}" y2="${dir === 'v' ? 1 : 0}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`
const dots = (pts, r, fill, op = 1) => pts.map(([x, y, s]) => `<circle cx="${x}" cy="${y}" r="${s ?? r}" fill="${fill}" opacity="${op}"/>`).join('')
const ART = {
  star: (u, g) => `<defs>${grad(u, [[0, '#0b1026'], [.6, '#2a1a5e'], [1, '#6d2f8f']])}${grad(u + 'p', [[0, '#fbbf24'], [1, '#c2410c']])}</defs><rect width="300" height="400" fill="url(#${u})"/>
    ${dots([[30, 150], [70, 210, 2.5], [120, 170], [200, 140, 2.5], [260, 190], [240, 60], [40, 40, 2.5], [280, 250], [20, 300], [160, 240]], 1.6, '#fff', .8)}
    <circle cx="235" cy="345" r="120" fill="url(#${u}p)"/><ellipse cx="235" cy="345" rx="170" ry="34" fill="none" stroke="#fde68a" stroke-opacity=".55" stroke-width="5" transform="rotate(-18 235 345)"/>
    <path d="M24 262h62" stroke="#7dd3fc" stroke-width="7" stroke-linecap="round" opacity=".75"/><path d="M84 262l56-24-12 24 12 24z" fill="#fff"/>
    ${title(g.lines, 78, 42, '#fff')}`,
  racer: (u, g) => `<defs>${grad(u, [[0, '#2b0a4f'], [.55, '#d6336c'], [1, '#ffb347']])}</defs><rect width="300" height="400" fill="url(#${u})"/>
    <circle cx="150" cy="232" r="78" fill="#ffd166"/>${[196, 216, 236, 256].map((y, i) => `<rect x="60" y="${y}" width="180" height="${5 + i * 2}" fill="#d6336c" opacity=".85"/>`).join('')}
    <rect y="270" width="300" height="130" fill="#1a0b2e"/><path d="M150 270L30 400h240z" fill="#33204f"/>
    ${[[150, 280, 2, 14], [150, 304, 4, 20], [150, 338, 6, 28], [150, 380, 8, 20]].map(([x, y, w, h]) => `<rect x="${x - w / 2}" y="${y}" width="${w}" height="${h}" fill="#ffd166"/>`).join('')}
    <path d="M0 300h300M0 340h300" stroke="#ff4d8d" stroke-opacity=".35"/>
    ${title(g.lines, 66, 38, '#fff', { italic: true })}`,
  fjord: (u, g) => `<defs>${grad(u, [[0, '#bde0fe'], [1, '#8ecae6']])}</defs><rect width="300" height="400" fill="url(#${u})"/>
    <rect x="216" y="128" width="36" height="36" fill="#ffd166"/>
    <path d="M-10 290L80 150l60 80 50-60 120 120z" fill="#14746f"/><path d="M80 150l22 30-18 8-14-10-12 6z" fill="#fff"/><path d="M-10 290l70-70 60 70z" fill="#0b525b"/><path d="M190 290l70-90 60 90z" fill="#0b525b"/>
    <rect y="290" width="300" height="110" fill="#1b6ca8"/>
    ${[[40, 310], [100, 330], [170, 312], [230, 340], [70, 362], [200, 372], [130, 352]].map(([x, y]) => `<rect x="${x}" y="${y}" width="28" height="7" fill="#8ecae6" opacity=".7"/>`).join('')}
    ${title(g.lines, 68, 44, '#0b2545')}`,
  harbour: (u, g) => `<rect width="300" height="400" fill="#f4e3c1"/><rect y="300" width="300" height="100" fill="#1d4e89"/>
    <path d="M40 300V150h14v150M47 150l90 26M47 150l-26 30" stroke="#264653" stroke-width="7" fill="none" stroke-linecap="round"/><path d="M118 172v40" stroke="#264653" stroke-width="3"/><rect x="104" y="212" width="28" height="18" fill="#e63946"/>
    ${[['#e63946', 150, 268], ['#f1a208', 202, 268], ['#2a9d8f', 150, 236], ['#264653', 202, 236], ['#2a9d8f', 254, 268], ['#e63946', 176, 204]].map(([c, x, y]) => `<rect x="${x}" y="${y}" width="48" height="30" fill="${c}"/><path d="M${x + 12} ${y}v30M${x + 24} ${y}v30M${x + 36} ${y}v30" stroke="#000" stroke-opacity=".18"/>`).join('')}
    <path d="M0 322q25-10 50 0t50 0 50 0 50 0 50 0 50 0" stroke="#fff" stroke-opacity=".4" fill="none" stroke-width="3"/>
    ${title(g.lines, 62, 36, '#1d3557')}`,
  brick: (u, g) => `<rect width="300" height="400" fill="#111827"/>
    ${['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7'].map((c, r) => [0, 1, 2, 3, 4, 5].map(i => (r === 3 && i === 2) || (r === 4 && (i === 2 || i === 3)) ? '' : `<rect x="${18 + i * 45}" y="${116 + r * 26}" width="39" height="20" rx="3" fill="${c}"/>`).join('')).join('')}
    <circle cx="140" cy="286" r="9" fill="#fff"/><path d="M140 286l-40 52" stroke="#fff" stroke-opacity=".25" stroke-width="3" stroke-dasharray="2 8" stroke-linecap="round"/>
    <rect x="58" y="346" width="84" height="12" rx="6" fill="#e5e7eb"/>
    ${title(g.lines, 60, 27, '#fff')}`,
  lantern: (u, g) => `<defs><radialGradient id="${u}" cx=".5" cy=".5" r=".6"><stop offset="0" stop-color="#ffd166" stop-opacity=".95"/><stop offset=".35" stop-color="#e09f3e" stop-opacity=".35"/><stop offset="1" stop-color="#0b1f15" stop-opacity="0"/></radialGradient></defs>
    <rect width="300" height="400" fill="#07140e"/><rect width="300" height="400" fill="#123524" opacity=".6"/>
    <path d="M96 400V190l20-22v-28h68v28l20 22v210z" fill="#050d09"/><path d="M106 140h88v-16l-12 8-10-10-10 10-12-10-10 10-10-10-12 10z" fill="#050d09"/>
    <circle cx="150" cy="236" r="130" fill="url(#${u})"/><rect x="138" y="214" width="24" height="40" rx="6" fill="#ffe8a3"/><path d="M134 214h32M142 204h16" stroke="#3a2a12" stroke-width="5" stroke-linecap="round"/>
    ${title(g.lines, 62, 40, '#ffd166')}`,
  orchard: (u, g) => `<defs>${grad(u, [[0, '#1e1b4b'], [1, '#3730a3']])}</defs><rect width="300" height="400" fill="url(#${u})"/>
    <circle cx="222" cy="170" r="46" fill="#fef3c7"/><circle cx="238" cy="160" r="40" fill="#1e1b4b" opacity=".28"/>
    ${dots([[40, 150], [96, 196, 2.4], [150, 130], [276, 250], [30, 226, 2.4]], 1.6, '#fff', .8)}
    <path d="M0 316q150-40 300 0v84H0z" fill="#14123a"/>
    ${[[60, 296, 34], [150, 284, 42], [244, 298, 32]].map(([x, y, r]) => `<rect x="${x - 4}" y="${y}" width="8" height="58" fill="#0b0a24"/><circle cx="${x}" cy="${y}" r="${r}" fill="#5b21b6"/><circle cx="${x - r / 3}" cy="${y - r / 4}" r="${r / 1.8}" fill="#7c3aed" opacity=".7"/>${dots([[x - 12, y + 6], [x + 14, y - 8], [x + 4, y + 16]], 4, '#fca5a5')}`).join('')}
    ${title(g.lines, 64, 34, '#fef3c7')}`,
  light: (u, g) => `<defs>${grad(u, [[0, '#0c1b33'], [1, '#1d3557']])}</defs><rect width="300" height="400" fill="url(#${u})"/>
    <path d="M196 150L-20 80v120z" fill="#fde68a" opacity=".32"/>
    <path d="M178 330l10-170h36l10 170z" fill="#f8fafc"/><path d="M186 214h40l2 34h-44zM182 282h48l2 34h-52z" fill="#e63946"/><rect x="184" y="132" width="44" height="30" rx="4" fill="#fde68a"/><path d="M180 132h52l-26-26z" fill="#e63946"/>
    <path d="M0 330q25-14 50 0t50 0 50 0 50 0 50 0 50 0v70H0z" fill="#0a1628"/><path d="M0 356q25-10 50 0t50 0 50 0 50 0 50 0 50 0" stroke="#fff" stroke-opacity=".2" fill="none" stroke-width="3"/>
    ${title(g.lines, 44, 21, '#fff', { x: 22, anchor: 'start', ls: .5 })}`,
  comet: (u, g) => `<defs>${grad(u, [[0, '#ffd6e0'], [1, '#ffafcc']])}</defs><rect width="300" height="400" fill="url(#${u})"/>
    <path d="M30 276Q140 150 256 178" stroke="#fff" stroke-width="16" fill="none" stroke-linecap="round" opacity=".8"/><circle cx="256" cy="178" r="20" fill="#7b2cbf"/>
    <rect y="320" width="300" height="80" fill="#2d6a4f"/>
    ${[[50, 300, '#e63946'], [110, 286, '#ffb703'], [176, 304, '#7b2cbf'], [238, 290, '#e63946']].map(([x, y, c]) => `<path d="M${x} ${y}v54" stroke="#1b4332" stroke-width="5"/>${dots([[x - 11, y], [x + 11, y], [x, y - 11], [x, y + 11]], 9, c)}<circle cx="${x}" cy="${y}" r="6" fill="#fff"/>`).join('')}
    ${title(g.lines, 66, 42, '#7b2cbf')}`,
  paper: (u, g) => `<rect width="300" height="400" fill="#f8f1e5"/><path d="M0 330l300-30v100H0z" fill="#e9dcc3"/>
    <g transform="translate(0 30)"><path d="M70 320V200l26-26 26 26v36h56v-66l30-30 30 30v150z" fill="#c1121f"/><path d="M96 174l26 26v120H96zM208 140l30 30v150h-30z" fill="#780000" opacity=".55"/>
    <path d="M140 320v-46a14 14 0 0 1 28 0v46z" fill="#f8f1e5"/><path d="M208 140v-34l28 10-28 10" fill="#003049"/></g>
    ${title(g.lines, 64, 32, '#003049')}`,
  glacier: (u, g) => `<defs>${grad(u, [[0, '#e0fbfc'], [1, '#98c1d9']])}</defs><rect width="300" height="400" fill="url(#${u})"/>
    <path d="M-10 400L120 140l60 90 50-50 90 220z" fill="#fff"/><path d="M120 140l60 90-40 30-50-20z" fill="#c9e4f2"/>
    <path d="M150 210q-60 60-10 110t-40 90" stroke="#ee6c4d" stroke-width="5" fill="none" stroke-dasharray="1 12" stroke-linecap="round"/><circle cx="150" cy="206" r="9" fill="#ee6c4d"/>
    ${title(g.lines, 68, 40, '#293241')}`,
  signal: (u, g) => `<rect width="300" height="400" fill="#07090d"/>
    ${[40, 78, 116, 154, 192].map((r, i) => `<circle cx="150" cy="250" r="${r}" fill="none" stroke="#4ade80" stroke-opacity="${.75 - i * .14}" stroke-width="3" stroke-dasharray="${i % 2 ? '6 10' : '0'}"/>`).join('')}
    <path d="M150 250V160M132 250h36" stroke="#e5e7eb" stroke-width="5" stroke-linecap="round"/><circle cx="150" cy="154" r="8" fill="#f87171"/>
    ${title(g.lines, 66, 40, '#4ade80', { ls: 4 })}`,
  canyon: (u, g) => `<rect width="300" height="400" fill="#2a9d8f"/><circle cx="72" cy="150" r="34" fill="#f4f1de"/>
    <path d="M0 210h90l30 40h60l30-60h90v210H0z" fill="#e76f51"/><path d="M0 262h70l40 36h80l40-52h70v154H0z" fill="#bc4b2b"/><path d="M0 322h100l40 30 60-10 40-36h60v94H0z" fill="#7f2f18"/>
    ${title(g.lines, 64, 38, '#fff')}`,
  ferry: (u, g) => `<defs>${grad(u, [[0, '#03045e'], [1, '#023e8a']])}</defs><rect width="300" height="400" fill="url(#${u})"/>
    ${dots([[40, 70], [110, 40, 2.4], [250, 90], [200, 50]], 1.6, '#fff', .8)}
    <path d="M40 262h220l-24 44H64z" fill="#0b132b"/><rect x="84" y="226" width="130" height="36" fill="#f8fafc"/><rect x="150" y="196" width="34" height="30" fill="#e63946"/>
    ${[96, 122, 148, 174].map(x => `<rect x="${x}" y="236" width="16" height="14" fill="#ffd166"/>`).join('')}
    <rect y="306" width="300" height="94" fill="#021a4a"/>${[[92, 322, 70], [112, 342, 40], [150, 362, 60]].map(([x, y, w]) => `<rect x="${x}" y="${y}" width="${w}" height="5" rx="2.5" fill="#ffd166" opacity=".55"/>`).join('')}
    ${title(g.lines, 110, 40, '#fff')}`,
  dune: (u, g) => `<defs>${grad(u, [[0, '#ffe8b6'], [1, '#f4a261']])}</defs><rect width="300" height="400" fill="url(#${u})"/><circle cx="228" cy="186" r="38" fill="#e76f51"/>
    <path d="M0 260q90-70 170 0t130-10v150H0z" fill="#e9c46a"/><path d="M0 320q110-60 200 0t100 0v80H0z" fill="#d4a24c"/>
    <rect x="112" y="266" width="10" height="26" fill="#5c3d2e"/><circle cx="117" cy="258" r="8" fill="#5c3d2e"/><rect x="122" y="270" width="16" height="12" fill="#264653"/>
    ${title(g.lines, 66, 40, '#5c3d2e')}`,
  orbit: (u, g) => `<rect width="300" height="400" fill="#0f766e"/><ellipse cx="150" cy="250" rx="130" ry="36" fill="none" stroke="#fde68a" stroke-width="5" transform="rotate(-16 150 250)"/>
    <path d="M100 210h100v50a50 50 0 0 1-100 0z" fill="#fff"/><path d="M200 222h14a18 18 0 0 1 0 36h-18" stroke="#fff" stroke-width="9" fill="none"/><ellipse cx="150" cy="210" rx="50" ry="10" fill="#5c3d2e"/>
    <circle cx="262" cy="212" r="10" fill="#fde68a"/>
    ${title(g.lines, 70, 42, '#fde68a')}`,
  velvet: (u, g) => `<defs>${grad(u, [[0, '#3b0764'], [1, '#86198f']])}</defs><rect width="300" height="400" fill="url(#${u})"/>
    <path d="M30 380V280h70v-70h100v70h70v100M100 280h100M150 210v-60" stroke="#f0abfc" stroke-width="5" fill="none" stroke-linejoin="round"/>
    ${dots([[30, 380], [100, 280], [200, 280], [270, 380], [150, 150], [100, 210], [200, 210]], 9, '#fdf4ff')}
    ${title(g.lines, 68, 40, '#fdf4ff')}`,
  frost: (u, g) => `<defs>${grad(u, [[0, '#0f172a'], [1, '#155e75']])}</defs><rect width="300" height="400" fill="url(#${u})"/>
    ${dots([[40, 150, 3], [90, 220, 2], [250, 170, 3], [220, 300, 2], [60, 330, 3], [270, 360, 2], [150, 130, 2]], 2, '#e0f2fe', .9)}
    <circle cx="150" cy="262" r="86" fill="#67e8f9" opacity=".16"/><rect x="126" y="226" width="48" height="74" rx="10" fill="#a5f3fc"/><rect x="138" y="244" width="24" height="40" rx="6" fill="#fff"/><path d="M120 226h60M134 212h32M150 212v-22" stroke="#e0f2fe" stroke-width="6" stroke-linecap="round"/>
    ${title(g.lines, 66, 40, '#e0f2fe')}`,
}
const art = id => { const g = G[id]; return `<svg viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice" font-family="Inter, Arial, sans-serif" aria-hidden="true">${ART[id]('c' + (uid++), g)}</svg>` }
/** A cover: drawn art, or the "no cover yet" tile for a game that was never scraped. */
const cover = (id, cls = '', icon = 18) => G[id].raw
  ? `<span class="cover nocover ${cls}">${ic('image-off', icon, 1.8)}</span>`
  : `<span class="cover ${cls}">${art(id)}</span>`

const tonePill = s => `<span class="tone-pill" data-tone="${STATUS[s].tone}"><span class="tone-dot"></span>${STATUS[s].label}</span>`
const rating = r => r == null ? '' : `<span class="rating">${ic('star', 12, 2)}${r.toFixed(1)}</span>`
const stars = (r, size = 20) => `<span class="stars">${[1, 2, 3, 4, 5].map(i => ic('star', size, 1.8, i <= r ? 'on' : 'off')).join('')}</span>`

/* ── The app's shell, as it is today ────────────────────────────────────── */
const LOGO = `<svg class="logo" viewBox="0 0 100 100"><defs><linearGradient id="lg" x1="8" y1="20" x2="92" y2="80" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ef4444"/><stop offset=".55" stop-color="#9b1c1c"/><stop offset="1" stop-color="#1c1917"/></linearGradient></defs><circle cx="50" cy="50" r="42" fill="none" stroke="url(#lg)" stroke-width="7"/><path d="M40 26h11v37h22v11H40z" fill="url(#lg)"/></svg>`
const bell = `<button class="icon-btn">${ic('bell', 20, 1.9)}<span class="bell-badge">11</span></button>`
const TABS = [['house', 'Home'], ['calendar-days', 'Personal'], ['utensils-crossed', 'Food'], ['clapperboard', 'Media'], ['dumbbell', 'Training']]
const RAIL = ['dumbbell', 'heart-pulse', 'star', '-', 'clapperboard', 'trophy', 'book-open', 'gamepad-2', '-', 'briefcase', 'folder-kanban']

function shell(content, overlay = '') {
  if (!WIDE) return `
    <div class="shell-col">
      <header class="m-header glass">${LOGO}<p class="title">Games</p>
        <button class="icon-btn">${ic('search', 20, 1.9)}</button><button class="icon-btn">${ic('sparkles', 20, 1.9)}</button><button class="icon-btn">${ic('clipboard-list', 20, 1.9)}</button>${bell}<span class="avatar">O</span>
      </header>
      <main>${content}</main>
      <nav class="m-tabbar glass">${TABS.map(([i, l]) => `<span class="tab"><span class="i">${ic(i, 22, 1.8)}</span>${l}</span>`).join('')}<span class="tab on"><span class="i">${ic('ellipsis', 22, 1.8)}</span>More</span></nav>
      ${overlay}
    </div>`
  return `
    <aside class="rail"><span class="logo-link">${LOGO}</span>
      <nav>${RAIL.map(i => i === '-' ? '<span class="sep"></span>' : `<span class="it ${i === 'gamepad-2' ? 'on' : ''}">${ic(i, 20, 1.9)}</span>`).join('')}</nav>
      <div class="foot"><span class="it">${ic('settings', 20, 1.9)}</span><span class="it">${ic('code-xml', 20, 1.9)}</span><span class="it">${ic('panel-left-open', 20, 1.9)}</span></div>
    </aside>
    <div class="shell-col">
      <header class="topbar"><p class="title">Games</p>
        <span class="jump">${ic('search', 16, 2)}<span>Search or jump to…</span><span class="kbd">⌘K</span></span>
        <span class="right"><span class="shell-toggle">${ic('sparkles', 16, 2)}Ask AI</span><span class="shell-toggle">${ic('clipboard-list', 16, 2)}Requests</span>${bell}<span class="avatar">O</span></span>
      </header>
      <main>${content}</main>${overlay}
    </div>`
}
const mount = (content, overlay) => { document.getElementById('app').innerHTML = shell(content, overlay) }
