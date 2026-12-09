import { gfrag, INKFRAG, PFRAG, PVERT, VERT } from './shader.js';

/*
 * Sample 1 · Monolith. A tall stone, drawn in ink and lit from one side, whose
 * point stands at the top of the
 * page and whose body runs down past the foot of the screen for as long as
 * there is anything to read. Each of its four sides is one section, cut into
 * the stone as a column of words: real HTML, each block of it laid onto the
 * side with a matrix3d made from the same camera that draws the stone, so it
 * sits in the stone's perspective and stays sharp and selectable.
 *
 * The page scrolls natively: it is as tall as the side you are reading, and
 * the camera goes down the stone as you scroll. The camera looks a little up
 * the stone and stands a little to one side, so one side shows in depth while
 * the lines on the face stay level. Turning the stone (a sideways drag or
 * swipe, the arrow keys, the names) brings the next side round; a flick
 * spins it on past several sides.
 * Opening Super Space cuts its page into the stone in place of the list.
 */

const Q = Math.PI / 2;
const SECTIONS = ['Projects', 'Writing', 'Resume', 'Contact'];
const SLUGS = ['projects', 'writing', 'resume', 'contact'];

/* ---------------------------------------------------------------- the stone */

// Its sides are one unit wide and stand from minus infinity up to the
// shoulder (y = 0, give or take); the cap rises P above that, to a point a
// little off-true. Every corner of the shoulder is at its own height.
const W = 0.5;
const P = 0.46;
const SHOULDER = [0.0, 0.013, 0.004, -0.009]; // the corner between side i and i + 1
const APEX = [0.034, P, -0.022];
const CONTENT_TOP = -0.115; // where the words begin, under the shoulder
const NX = [0, 1, 0, -1];
const NZ = [1, 0, -1, 0];

const planes = new Float32Array(80); // 4 sides, 4 roof planes, 12 chamfers
const edges = new Float32Array(48);
const corners = [];

function norm(v) {
	const l = Math.hypot(v[0], v[1], v[2]);
	return [v[0] / l, v[1] / l, v[2] / l];
}
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function setPlane(i, n, d) {
	planes[i * 4] = n[0];
	planes[i * 4 + 1] = n[1];
	planes[i * 4 + 2] = n[2];
	planes[i * 4 + 3] = d;
}

function buildStone() {
	const sides = [];
	for (let i = 0; i < 4; i++) {
		sides.push([NX[i], 0, NZ[i]]);
		setPlane(i, sides[i], W);
	}
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4;
		corners[i] = [W * (NX[i] + NX[j]), SHOULDER[i], W * (NZ[i] + NZ[j])];
	}
	const roofs = [];
	for (let i = 0; i < 4; i++) {
		const a = corners[(i + 3) % 4];
		const b = corners[i];
		const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
		const e2 = [APEX[0] - a[0], APEX[1] - a[1], APEX[2] - a[2]];
		const n = norm([e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]);
		roofs.push(n);
		setPlane(4 + i, n, dot3(n, b));
	}
	// the chamfers that break each edge: the upright edges, the shoulders, the hips
	for (let i = 0; i < 4; i++) {
		const j = (i + 1) % 4;
		let n = norm([sides[i][0] + sides[j][0], 0, sides[i][2] + sides[j][2]]);
		setPlane(8 + i, n, dot3(n, corners[i]));
		edges.set([0, 1, 0, 3.1 + i * 13.7], i * 4);
		n = norm([sides[i][0] + roofs[i][0], sides[i][1] + roofs[i][1], sides[i][2] + roofs[i][2]]);
		setPlane(12 + i, n, dot3(n, corners[i]));
		edges.set([NZ[i], 0, -NX[i], 41.3 + i * 7.9], (4 + i) * 4);
		n = norm([roofs[i][0] + roofs[j][0], roofs[i][1] + roofs[j][1], roofs[i][2] + roofs[j][2]]);
		setPlane(16 + i, n, dot3(n, APEX));
		edges.set([0, 1, 0, 77.7 + i * 5.3], (8 + i) * 4);
	}
}
buildStone();

/* ---------------------------------------------------------------- the page */

const $ = (s) => document.querySelector(s);
const root = document.documentElement;
const world = $('#world');
const canvas = $('#stone');
const idEl = $('#id');
const spacer = $('#spacer');
const faces = [...document.querySelectorAll('.face')];
const tabs = [...document.querySelectorAll('[role="tab"]')];
const live = $('#live');

const motion = matchMedia('(prefers-reduced-motion: reduce)');
let still = motion.matches;
const narrow = matchMedia('(max-width: 759px), (max-aspect-ratio: 4/5)');
const touchOnly = matchMedia('(hover: none) and (pointer: coarse)'); // a phone or tablet, whichever way up

// every inscription, and the blocks it is cut as
const inscriptions = [...document.querySelectorAll('.ins')].map((el) => ({
	el,
	face: +el.closest('.face').dataset.i,
	id: el.dataset.ins,
	height: 0,
	blocks: [...el.querySelectorAll('.b')].map((b) => ({
		el: b,
		bx: 0,
		by: 0,
		w: 1,
		h: 1,
		rows: [],
		tf: '',
		parked: false,
		fall: 0,
		clip: '',
		mask: -1,
	})),
}));
const byFace = [0, 1, 2, 3].map((i) => inscriptions.filter((s) => s.face === i));
// the pages that are cut into a side in place of its list, and the link to each
const PAGES = [
	{ list: 'list', page: 'super-space', hash: '#projects/super-space' },
	{ list: 'writing', page: 'sample-post', hash: '#writing/sample-post' },
]
	.map((d) => ({
		...d,
		listIns: inscriptions.find((s) => s.id === d.list),
		ins: inscriptions.find((s) => s.id === d.page),
	}))
	.filter((d) => d.listIns && d.ins)
	.map((d) => ({ ...d, side: d.ins.face }));
const isPage = (s) => PAGES.some((d) => d.ins === s);
const listOn = [0, 1, 2, 3].map((i) => byFace[i].find((s) => !isPage(s)));
let open = null; // the page cut into its side, if one is
const shownOn = (i) => (open && open.side === i ? open.ins : listOn[i]);
const pageFor = (hash) => PAGES.find((d) => d.hash === hash) || null;

/* ---------------------------------------------------------------- camera */

// how the stone is seen: the camera's distance from the face (D, in side
// widths), how far it looks up (tilt), how far to the right it stands (camX),
// the margin of the words on the face (m), and where the point sits on screen
const LOOK = {
	wide: { D: 2.45, tilt: 0.2, camX: 0.86, m: 0.085, fs: 15.5, apexY: 62, readY: 0.5, bar: 0 },
	tall: { D: 2.75, tilt: 0.19, camX: 0.93, m: 0.064, fs: 15, apexY: 94, readY: 0.47, bar: 74 },
};
let L = LOOK.wide;
let phone = false;

let tilt = 0.2;
let D = 2.5;
let camX = 0.86;
let ppu = 600; // CSS px per stone unit across the face at the reading line
let uy = 1 / 600; // stone units per design px down the face
let U0 = -0.4; // where the column of words starts across the face
let focal = 1000;
let ppx = 0; // the principal point, CSS px
let ppy = 0;
let skew = 0;
let camY0 = 0; // camera height with the page at the top
let col = 500;
let vw = 1;
let vh = 1;
let bar = 0;
let apexY = 62; // where the point of the stone is on screen one, CSS px
let frontL = 0; // the face's left edge on screen
let layoutH = 0; // the height the last full layout was for (a phone's address bar comes and goes under it)

const eye = new Float64Array(3);
const fwd = new Float64Array(3);
const up = new Float64Array(3);
const right = new Float64Array([1, 0, 0]);
const lightW = norm([0.62, 0.78, 0.04]); // high up and to the right: the side you read is in its shade
const camL = new Float32Array(3);
const fwdL = new Float32Array(3);
const rightL = new Float32Array(3);
const upL = new Float32Array(3);
const lightL = new Float32Array(3);
const glintL = new Float32Array(3);

function rotY(src, a, dst) {
	const c = Math.cos(a);
	const s = Math.sin(a);
	const x = src[0];
	const z = src[2];
	dst[0] = c * x + s * z;
	dst[1] = src[1];
	dst[2] = -s * x + c * z;
}

/** The camera at height y, with the stone turned by yaw, in the stone's frame. */
function setCamera(y, yaw) {
	eye[0] = camX;
	eye[1] = y;
	eye[2] = W + D;
	rotY(eye, -yaw, camL);
	rotY(fwd, -yaw, fwdL);
	rotY(right, -yaw, rightL);
	rotY(up, -yaw, upL);
	rotY(lightW, -yaw, lightL);
}

/** A point in the stone's frame to the screen, in CSS px (y down). Returns its depth. */
const proj = new Float64Array(2);
function project(x, y, z) {
	const vx = x - camL[0];
	const vy = y - camL[1];
	const vz = z - camL[2];
	const d = vx * fwdL[0] + vy * fwdL[1] + vz * fwdL[2];
	const Y = ppy - (focal * (vx * upL[0] + vy * upL[1] + vz * upL[2])) / d;
	proj[0] = ppx + (focal * (vx * rightL[0] + vy * rightL[1] + vz * rightL[2])) / d + skew * (Y - ppy);
	proj[1] = Y;
	return d;
}

// a point on side i, in the stone's frame: across (u) and up (y)
const pt = new Float64Array(3);
function onSide(i, u, y, out = 0) {
	pt[0] = NX[i] * (W + out) + NZ[i] * u;
	pt[1] = y;
	pt[2] = NZ[i] * (W + out) - NX[i] * u;
	return pt;
}
/** A point of a side's words (design px from the top left of its column) in the stone's frame. */
function wordsAt(i, x, y, out = 0) {
	return onSide(i, U0 + x / ppu, CONTENT_TOP - y * uy, out);
}

/** How far above the camera a point of the face sits when it shows at screen height Y (CSS px). */
function heightFor(Y) {
	const a = (ppy - Y) / focal;
	const s = Math.sin(tilt);
	const c = Math.cos(tilt);
	return (D * (s + a * c)) / (c - a * s);
}

/* ---------------------------------------------------------------- layout */

let pxCss = 0.5; // one render pixel, in CSS px
let rw = 1;
let rh = 1;
// the size the chips, dust and glint are measured in, in CSS px
const grain = () => (phone ? 1.5 : 2);

function sizeCanvas() {
	// the screen's own pixels, exactly: a drawing scaled by anything but one is
	// a blur (only a vast window drops to a half or a whole CSS px)
	let dpr = Math.min(window.devicePixelRatio || 1, 3);
	if (vw * vh * dpr * dpr > 15e6) dpr = Math.max(1, Math.floor(Math.sqrt(15e6 / (vw * vh)) * 2) / 2);
	pxCss = 1 / dpr;
	watchDpr();
	rw = Math.round(vw * dpr);
	rh = Math.round(vh * dpr);
	canvas.width = rw;
	canvas.height = rh;
	canvas.style.width = `${rw * pxCss}px`;
	canvas.style.height = `${rh * pxCss}px`;
}

// moving the window to a screen of another density fires no resize
let dprQuery = null;
function watchDpr() {
	if (dprQuery) dprQuery.removeEventListener('change', onDpr);
	dprQuery = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
	dprQuery.addEventListener('change', onDpr);
}
function onDpr() {
	sizeCanvas();
	// the letters are drawn at the screen's resolution too
	if (inscriptions[0].runs) drawMasks();
	touch();
}

function layout(masksNow) {
	phone = narrow.matches;
	L = phone ? LOOK.tall : LOOK.wide;
	vw = innerWidth;
	vh = innerHeight;
	bar = L.bar;
	apexY = Math.min(L.apexY, Math.round(vh * (phone ? 0.112 : 0.07)));
	tilt = L.tilt;
	D = L.D;
	camX = L.camX;
	fwd[0] = 0;
	fwd[1] = Math.sin(tilt);
	fwd[2] = -Math.cos(tilt);
	up[0] = 0;
	up[1] = Math.cos(tilt);
	up[2] = Math.sin(tilt);

	// the face's width where you read: most of a phone, a calm column on a desk
	const sideFrac = (camX - W) / (D + 1);
	if (phone) {
		// a phone on its side: short, so the point stays below the name and the words start by mid-screen
		if (vh < 500) apexY = Math.max(apexY, 74);
		ppu = Math.round(Math.min((vw - 26) / (1 + sideFrac), Math.max(300, (0.55 * (vh - bar) - apexY) / 0.52)));
	}
	else {
		ppu = Math.min(660, Math.max(480, vw * 0.42, Math.min(vw - 300, 560)));
		// a short window: small enough that the words begin by the middle of it
		ppu = Math.round(Math.min(ppu, Math.max(340, (0.55 * vh - apexY) / 0.52)));
	}
	const total = ppu * (1 + sideFrac);
	frontL = phone ? Math.max(12, Math.round((vw - total) / 2)) : Math.round((vw - total) / 2);
	focal = (ppu * D) / Math.cos(tilt);
	uy = 1 / (ppu * Math.cos(tilt));
	U0 = -W + L.m;
	col = Math.round((1 - 2 * L.m) * ppu);
	ppx = frontL + (W + camX) * ppu;
	ppy = Math.round(L.readY * (vh - bar));
	skew = (camX * Math.sin(tilt)) / D;
	root.style.setProperty('--col', `${col}px`);
	root.style.setProperty('--fs', `${L.fs}px`);
	root.style.setProperty('--bar', `${bar}px`);

	// the camera height that puts the point of the stone near the top
	let lo = -20;
	let hi = 20;
	for (let k = 0; k < 60; k++) {
		const mid = (lo + hi) / 2;
		setCamera(mid, 0);
		project(0, P, 0);
		if (proj[1] < apexY) lo = mid;
		else hi = mid;
	}
	camY0 = (lo + hi) / 2;
	keepNameClear();
	keepHintClear();
	layoutH = vh;

	sizeCanvas();
	measure();
	if (masksNow) drawMasks();
	else drawMasksSoon();
	sizePage();

	// the names of the sides: beside the stone where you read
	root.style.setProperty('--nav-y', `${ppy}px`);
	perPx = Q / Math.max(160, ppu * 1.1);
	for (const s of inscriptions) for (const b of s.blocks) b.tf = '';
	dirty = true;
}

/**
 * The name sits at the top left, over the names of the sides. On a short
 * window the cap of the stone rises close beside it: there the line under the
 * name wraps, so that it stays clear of the cap.
 */
function keepNameClear() {
	idEl.style.maxWidth = '';
	if (phone) return;
	for (let k = 0; k < 2; k++) {
		const room = capLeft(idEl.offsetTop + idEl.offsetHeight) - 24 - idEl.offsetLeft;
		if (idEl.offsetWidth <= room) return;
		idEl.style.maxWidth = `${Math.max(150, Math.floor(room))}px`;
	}
}

/**
 * The hint at the foot of the screen, left of the stone: shortened where the
 * stone comes close, and not shown where even that would lie on it.
 */
const hintEl = $('.hint');
function keepHintClear() {
	hintEl.classList.remove('brief', 'away');
	if (phone) return;
	// the side in front's left edge, a straight line down the screen whatever the scroll
	setCamera(camY0, 0);
	project(-W, 0, W);
	const x0 = proj[0];
	const y0 = proj[1];
	project(-W, -1, W);
	const y = vh - parseFloat(getComputedStyle(hintEl).bottom);
	const edge = x0 + ((y - y0) / (proj[1] - y0)) * (proj[0] - x0) - 16;
	const right = () => hintEl.offsetLeft + hintEl.offsetWidth;
	if (right() <= edge) return;
	hintEl.classList.add('brief');
	if (right() > edge) hintEl.classList.add('away');
}

/**
 * The furthest left the cap of the stone comes at the height of the foot of
 * the name (CSS px down the screen, with the page at the top), whichever way
 * the stone is turned, and over the first stretch of scrolling, as the name
 * goes up with the point.
 */
function capLeft(foot) {
	let x = Infinity;
	for (let s = 0; s <= 96; s += 16) {
		for (let k = 0; k < 16; k++) {
			setCamera(camY0 - s * uy, (k * Math.PI) / 8);
			project(0, P, 0);
			const y = foot + proj[1] - apexY;
			if (y < 0) continue;
			project(APEX[0], APEX[1], APEX[2]);
			const xa = proj[0];
			const ya = proj[1];
			if (y <= ya) continue;
			const cx = [];
			const cy = [];
			for (const c of corners) {
				project(c[0], c[1], c[2]);
				cx.push(proj[0]);
				cy.push(proj[1]);
			}
			for (let i = 0; i < 4; i++) {
				const j = (i + 1) % 4;
				// the cap's outline runs from the point down to each corner of the
				// shoulder; below a corner, the stone is at least as wide as the corner
				x = Math.min(x, cy[i] <= y ? cx[i] : xa + ((y - ya) / (cy[i] - ya)) * (cx[i] - xa));
				// and along the shoulder from one corner to the next
				if ((cy[i] - y) * (cy[j] - y) < 0) x = Math.min(x, cx[i] + ((y - cy[i]) / (cy[j] - cy[i])) * (cx[j] - cx[i]));
			}
		}
	}
	return x;
}

/**
 * Where each block of words sits in its column, and its lines (for cutting
 * it in line by line), measured flat, before it is laid on the stone.
 */
const range = document.createRange();
function measure() {
	world.classList.add('measuring');
	// the type's own colours, not hidden for the letters cut over it
	for (const f of faces) f.classList.remove('cut');
	const unhid = [];
	for (const s of inscriptions)
		if (s.el.hidden) {
			s.el.hidden = false;
			unhid.push(s);
		}
	for (const s of inscriptions) {
		const base = s.el.getBoundingClientRect();
		s.height = s.el.offsetHeight;
		for (const b of s.blocks) {
			const r = b.el.getBoundingClientRect();
			b.bx = r.left - base.left;
			b.by = r.top - base.top;
			b.w = Math.max(1, r.width);
			b.h = Math.max(1, r.height);
			const lines = [];
			const walk = document.createTreeWalker(b.el, NodeFilter.SHOW_TEXT);
			for (let n = walk.nextNode(); n; n = walk.nextNode()) {
				if (!n.nodeValue.trim()) continue;
				range.selectNodeContents(n);
				for (const c of range.getClientRects()) {
					if (c.width < 1) continue;
					lines.push([c.top - r.top, c.bottom - r.top, c.left - r.left, c.right - r.left]);
				}
			}
			lines.sort((a, c) => a[0] - c[0]);
			const rows = [];
			for (const l of lines) {
				const last = rows[rows.length - 1];
				if (last && l[0] < last[1] - 3) {
					last[0] = Math.min(last[0], l[0]);
					last[1] = Math.max(last[1], l[1]);
					last[2] = Math.min(last[2], l[2]);
					last[3] = Math.max(last[3], l[3]);
				} else rows.push(l.slice());
			}
			b.rows = rows;
		}
	}
	if (gl) for (const s of inscriptions) collectRuns(s);
	for (const s of unhid) s.el.hidden = true;
	world.classList.remove('measuring');
}

/* ---------------------------------------------------------------- scroll */

let sMax = 0;
let camOff = 0; // the camera eases back up the stone after a turn
let camVel = 0;
let lastS = -1;

/** The page is as tall as the words on the side in front need, and no taller. */
function sizePage() {
	const s = shownOn(front);
	const endY = CONTENT_TOP - (s.height + 24) * uy;
	// the last words come to rest a little under the middle of the screen
	const camEnd = endY - heightFor((vh - bar) * 0.7);
	sMax = Math.max(0, Math.round((camY0 - camEnd) / uy));
	spacer.style.height = `${vh + sMax}px`;
}

const scrollNow = () => Math.min(sMax, Math.max(0, window.scrollY));

/** Back to the top of the side: the page jumps, the camera glides. */
function toTop() {
	const from = camY0 - scrollNow() * uy + camOff;
	sizePage();
	if (window.scrollY !== 0) window.scrollTo(0, 0);
	lastS = -1;
	camOff = still ? 0 : from - camY0;
	camVel = 0;
}

/** Scrolls so a block of words sits on the reading line, if it is not comfortably in view. */
function bringIntoView(b) {
	const yb = CONTENT_TOP - (b.by + Math.min(b.h, vh * 0.4) / 2) * uy;
	setCamera(camY0 - scrollNow() * uy, theta);
	const i = front;
	wordsAt(i, 0, b.by);
	project(pt[0], pt[1], pt[2]);
	const top = proj[1];
	wordsAt(i, 0, b.by + b.h);
	project(pt[0], pt[1], pt[2]);
	if (top > 40 && proj[1] < vh - bar - 40) return;
	const camY = yb - D * Math.tan(tilt);
	const s = Math.min(sMax, Math.max(0, (camY0 - camY) / uy));
	window.scrollTo({ top: s, behavior: still ? 'instant' : 'smooth' });
}

/* ---------------------------------------------------------------- the words on the stone */

const q = new Float64Array(8);
const f6 = (v) => (Math.abs(v) < 5e-10 ? '0' : v.toFixed(6));
const f9 = (v) => (Math.abs(v) < 5e-13 ? '0' : v.toPrecision(7));

/**
 * The projective map from a w x h box onto the quad q (TL, TR, BR, BL), as
 * CSS, for a box whose own place in the column is (ox, oy).
 */
function homography(w, h, ox, oy) {
	const x0 = q[0];
	const y0 = q[1];
	const x1 = q[2];
	const y1 = q[3];
	const x2 = q[4];
	const y2 = q[5];
	const x3 = q[6];
	const y3 = q[7];
	const sx = x0 - x1 + x2 - x3;
	const sy = y0 - y1 + y2 - y3;
	const dx1 = x1 - x2;
	const dx2 = x3 - x2;
	const dy1 = y1 - y2;
	const dy2 = y3 - y2;
	const den = dx1 * dy2 - dx2 * dy1;
	const g = (sx * dy2 - dx2 * sy) / den;
	const k = (dx1 * sy - sx * dy1) / den;
	const a = x1 - x0 + g * x1 - ox * g;
	const b = x3 - x0 + k * x3 - ox * k;
	const d = y1 - y0 + g * y1 - oy * g;
	const e = y3 - y0 + k * y3 - oy * k;
	return `matrix3d(${f6(a / w)},${f6(d / w)},0,${f9(g / w)},${f6(b / h)},${f6(e / h)},0,${f9(k / h)},0,0,1,0,${f6(x0 - ox)},${f6(y0 - oy)},0,1)`;
}

function park(b) {
	if (b.parked) return;
	b.el.style.transform = 'translate(-400vw, 0)';
	b.tf = '';
	b.parked = true;
}

/** Lays one block onto side i; one that is off screen is parked out of the way. */
function placeBlock(b, i) {
	const u0 = U0 + b.bx / ppu;
	const u1 = U0 + (b.bx + b.w) / ppu;
	const y0 = CONTENT_TOP - b.by * uy;
	const y1 = CONTENT_TOP - (b.by + b.h) * uy;
	let minX = 1e9;
	let maxX = -1e9;
	let minY = 1e9;
	let maxY = -1e9;
	for (let k = 0; k < 4; k++) {
		onSide(i, k === 1 || k === 2 ? u1 : u0, k < 2 ? y0 : y1);
		if (project(pt[0], pt[1], pt[2]) < 0.05) {
			park(b);
			return;
		}
		q[k * 2] = proj[0];
		q[k * 2 + 1] = proj[1];
		if (proj[0] < minX) minX = proj[0];
		if (proj[0] > maxX) maxX = proj[0];
		if (proj[1] < minY) minY = proj[1];
		if (proj[1] > maxY) maxY = proj[1];
	}
	if (maxY < -60 || minY > vh + 60 || maxX < -60 || minX > vw + 60) {
		park(b);
		return;
	}
	let tf = homography(b.w, b.h, b.bx, b.by);
	if (b.fall) tf += ` translateY(${b.fall.toFixed(2)}px)`;
	if (tf !== b.tf) {
		b.el.style.transform = tf;
		b.tf = tf;
	}
	b.parked = false;
}

const lastVis = [null, null, null, null];
const lastOp = [-1, -1, -1, -1];
function placeFaces() {
	for (let i = 0; i < 4; i++) {
		const el = faces[i];
		// how squarely it faces the eye, at the reading line
		onSide(i, 0, camL[1] + D * Math.tan(tilt));
		const ex = camL[0] - pt[0];
		const ey = camL[1] - pt[1];
		const ez = camL[2] - pt[2];
		const facing = (NX[i] * ex + NZ[i] * ez) / Math.hypot(ex, ey, ez);
		const vis = root.classList.contains('no-gl') ? i === front : facing > 0.04;
		if (vis !== lastVis[i]) {
			el.style.visibility = vis ? 'visible' : 'hidden';
			lastVis[i] = vis;
		}
		if (!vis) continue;
		// a side seen at a slant is in the stone's shadow, and dimmer
		const s = Math.min(1, Math.max(0, (facing - 0.12) / 0.7));
		const op = Math.round((0.16 + 0.84 * s * s * (3 - 2 * s)) * 100) / 100;
		if (op !== lastOp[i]) {
			el.style.opacity = String(op);
			lastOp[i] = op;
		}
		for (const ins of byFace[i]) {
			if (ins.el.hidden) continue;
			for (const b of ins.blocks) placeBlock(b, i);
		}
	}
}

let lastIdY = NaN;
function placeName() {
	project(0, P, 0);
	const y = proj[1];
	// the name rides with the point of the stone
	const dy = Math.round((y - apexY) * 100) / 100;
	if (dy !== lastIdY) {
		idEl.style.transform = `translate3d(0, ${dy}px, 0)`;
		lastIdY = dy;
	}
}

/* ---------------------------------------------------------------- WebGL */

let gl = canvas.getContext('webgl2', {
	alpha: false,
	antialias: false,
	depth: false,
	stencil: false,
	powerPreference: 'low-power',
});
const U = {};
const UI = {};
const UP = {};
let stoneProg = null;
let inkProg = null;
let partProg = null;
let quadVao = null;
let partVao = null;
let partBuf = null;
let gTex = null;
let gFbo = null;
let gW = 0;
let gH = 0;

const PALETTE = {
	uBg: [7, 9, 8],
	uInk: [214, 228, 218],
	uSpark: [246, 252, 248],
};

function program(vs, fs, into) {
	const make = (type, src) => {
		const s = gl.createShader(type);
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
		return s;
	};
	const p = gl.createProgram();
	gl.attachShader(p, make(gl.VERTEX_SHADER, vs));
	gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
	gl.linkProgram(p);
	if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
	const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
	for (let i = 0; i < n; i++) {
		const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
		into[name] = gl.getUniformLocation(p, name);
	}
	gl.useProgram(p);
	for (const [k, c] of Object.entries(PALETTE)) if (into[k]) gl.uniform3f(into[k], c[0] / 255, c[1] / 255, c[2] / 255);
	return p;
}

function initGL() {
	stoneProg = program(VERT, gfrag(P.toFixed(3)), U);
	gl.uniform4fv(U.uPl, planes);
	gl.uniform4fv(U.uEdge, edges);
	gl.uniform3f(U.uInkK, 0.6, 0.4, 0.144); // hatching, stipple, grit
	gl.uniform1i(U.uMask, 1);
	inkProg = program(VERT, INKFRAG, UI);
	gl.uniform1i(UI.uG, 0);
	gl.uniform1f(UI.uInkA, 1);
	gl.uniform1f(UI.uEdgeA, 0.76);
	quadVao = gl.createVertexArray();
	maskTex = null;
	maskDims = '';
	allocMasks(1, 1, 1);
	gTex = gl.createTexture();
	gFbo = gl.createFramebuffer();
	partProg = program(PVERT, PFRAG, UP);
	partVao = gl.createVertexArray();
	gl.bindVertexArray(partVao);
	partBuf = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, partBuf);
	gl.bufferData(gl.ARRAY_BUFFER, pData.byteLength, gl.DYNAMIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
	gl.enableVertexAttribArray(1);
	gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
	gl.bindVertexArray(null);
}

/** What pass one leaves for pass two: ink, face and light, one texel a pixel. */
function sizeGBuffer() {
	if (gW === rw && gH === rh) return;
	gW = rw;
	gH = rh;
	gl.bindTexture(gl.TEXTURE_2D, gTex);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, rw, rh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.bindFramebuffer(gl.FRAMEBUFFER, gFbo);
	gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gTex, 0);
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

/* ---------------------------------------------------------------- the letters, for cutting */

/*
 * To cut the words into the stone, each inscription's letters are drawn once,
 * white on black, into a mask at the screen's own resolution: a stack of
 * layers, each a strip of the column, overlapping a little so the grooves are
 * shaded across the joins. Pass one reads it and shades each groove's walls
 * by the same light as the rest of the stone. A secondary line is cut less
 * deep (it is drawn grey), a link's underline is a hairline cut, and the
 * little drawn marks (arrows, icons) are cut too.
 */
const MASK_PAD = 4; // mask px each layer repeats of its neighbours
let maskTex = null;
let maskDims = '';
let maskS = 1; // mask px per column px
let maskTH = 2048;
let maskStride = 2040;
let maskW = 1;
let masksReady = false;
const maskCanvas = document.createElement('canvas');
const mctx = maskCanvas.getContext('2d');

function allocMasks(w, h, n) {
	const dims = `${w}x${h}x${n}`;
	if (maskTex && dims === maskDims) return;
	if (maskTex) gl.deleteTexture(maskTex);
	maskDims = dims;
	maskTex = gl.createTexture();
	gl.activeTexture(gl.TEXTURE1);
	gl.bindTexture(gl.TEXTURE_2D_ARRAY, maskTex);
	gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, w, h, n);
	gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.activeTexture(gl.TEXTURE0);
}

// how deep a colour of type is cut: the full ink, the second and third greys
function weightOf(c) {
	const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/.exec(c);
	if (!m) return 1;
	const a = m[4] === undefined ? 1 : +m[4];
	return Math.min(1, +m[1] / 226) * a;
}

const metrics = new Map();
function fontMetrics(font) {
	let v = metrics.get(font);
	if (!v) {
		mctx.font = font;
		const t = mctx.measureText('Hg');
		const a = t.fontBoundingBoxAscent ?? t.actualBoundingBoxAscent;
		const d = t.fontBoundingBoxDescent ?? t.actualBoundingBoxDescent;
		v = [a, d];
		metrics.set(font, v);
	}
	return v;
}

/** Every word of an inscription (and its underlines and marks), where it sits in the column: read while it is laid out flat. */
function collectRuns(s) {
	metrics.clear();
	const base = s.el.getBoundingClientRect();
	const runs = [];
	const unders = [];
	const marks = [];
	let el0 = null;
	let st = null;
	const add = (r, text) => {
		if (r.width < 0.5) return;
		const [a, d] = fontMetrics(st.font);
		const top = r.top - base.top;
		const by = top + (r.height - (a + d)) / 2 + a;
		const x = r.left - base.left;
		runs.push({ x, top, h: r.height, w: r.width, by, t: st.up ? text.toUpperCase() : text, font: st.font, ls: st.ls, wgt: st.w });
		if (st.deco) {
			const y = by + st.uOff;
			const u = unders.find((q) => q.el === st.deco && Math.abs(q.y - y) < 2);
			if (u) {
				u.x0 = Math.min(u.x0, x);
				u.x1 = Math.max(u.x1, x + r.width - st.ls);
			} else unders.push({ el: st.deco, x0: x, x1: x + r.width - st.ls, y, wgt: st.uW });
		}
	};
	const walk = document.createTreeWalker(s.el, NodeFilter.SHOW_TEXT);
	for (let n = walk.nextNode(); n; n = walk.nextNode()) {
		const t = n.nodeValue;
		if (!t.trim()) continue;
		const el = n.parentElement;
		if (el !== el0) {
			el0 = el;
			const cs = getComputedStyle(el);
			const deco = el.closest('a, mark');
			const dcs = deco && getComputedStyle(deco);
			const under = dcs && dcs.textDecorationLine.includes('underline');
			st = {
				font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
				ls: parseFloat(cs.letterSpacing) || 0,
				up: cs.textTransform === 'uppercase',
				w: weightOf(cs.color),
				// what changes as you use it (the copy button's word, its message) stays as type
				skip: !!el.closest('.sr-only, .copy-btn, .said'),
				deco: under ? deco : null,
				uOff: under ? parseFloat(dcs.textUnderlineOffset) || 3 : 0,
				uW: under ? Math.max(0.45, weightOf(dcs.textDecorationColor)) : 0,
			};
		}
		if (st.skip) continue;
		const re = /\S+/g;
		let m;
		while ((m = re.exec(t))) {
			range.setStart(n, m.index);
			range.setEnd(n, m.index + m[0].length);
			const rs = range.getClientRects();
			if (rs.length === 1) add(rs[0], m[0]);
			else
				// a word broken across lines: letter by letter
				for (let i = 0; i < m[0].length; i++) {
					range.setStart(n, m.index + i);
					range.setEnd(n, m.index + i + 1);
					add(range.getBoundingClientRect(), m[0][i]);
				}
		}
	}
	for (const svg of s.el.querySelectorAll('svg')) {
		const r = svg.getBoundingClientRect();
		if (r.width < 1 || svg.closest('.sr-only')) continue;
		const cs = getComputedStyle(svg);
		marks.push({ svg, cs: { fill: cs.fill, stroke: cs.stroke, sw: cs.strokeWidth, cap: cs.strokeLinecap, join: cs.strokeLinejoin }, x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height, wgt: weightOf(cs.color) });
	}
	s.runs = runs;
	s.unders = unders;
	s.marks = marks;
}

// the drawn marks, as images (they arrive a moment later and the masks are drawn again)
const markImgs = new Map();
let markWait = 0;
function markImage(m) {
	const c = m.svg.cloneNode(true);
	c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	c.removeAttribute('class');
	c.setAttribute('width', String(Math.ceil(m.w * maskS)));
	c.setAttribute('height', String(Math.ceil(m.h * maskS)));
	const paint = (v) => (v === 'none' ? 'none' : '#fff');
	c.setAttribute('style', `color:#fff;fill:${paint(m.cs.fill)};stroke:${paint(m.cs.stroke)};stroke-width:${m.cs.sw};stroke-linecap:${m.cs.cap};stroke-linejoin:${m.cs.join};overflow:visible`);
	const key = new XMLSerializer().serializeToString(c);
	let e = markImgs.get(key);
	if (!e) {
		const img = new Image();
		e = { img, ok: false };
		markImgs.set(key, e);
		markWait++;
		img.onload = img.onerror = () => {
			e.ok = img.complete && img.naturalWidth > 0;
			if (--markWait === 0) {
				drawMasks();
				touch();
			}
		};
		img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(key)}`;
	}
	return e.ok ? e.img : null;
}

function drawRun(r) {
	mctx.font = r.font;
	mctx.globalAlpha = r.wgt;
	if (!r.ls) {
		const w = mctx.measureText(r.t).width;
		if (w > 0 && Math.abs(w - r.w) > 0.4) {
			mctx.save();
			mctx.translate(r.x, r.by);
			mctx.scale(r.w / w, 1);
			mctx.fillText(r.t, 0, 0);
			mctx.restore();
		} else mctx.fillText(r.t, r.x, r.by);
		return;
	}
	// spaced letters, one by one
	const ws = [...r.t].map((ch) => mctx.measureText(ch).width);
	const total = ws.reduce((a, b) => a + b, 0) + r.ls * ws.length;
	const k = total > 0 ? r.w / total : 1;
	let x = r.x;
	[...r.t].forEach((ch, i) => {
		mctx.fillText(ch, x, r.by);
		x += (ws[i] + r.ls) * k;
	});
}

/** Draws every inscription's letters into the mask layers. */
function drawMasks() {
	masksReady = false;
	if (!gl || gl.isContextLost() || !inscriptions[0].runs) {
		applyCut();
		return;
	}
	const maxL = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS);
	const maxT = gl.getParameter(gl.MAX_TEXTURE_SIZE);
	maskTH = Math.min(2048, maxT);
	maskStride = maskTH - 2 * MASK_PAD;
	const colW = col + 48;
	const layersAt = (S) => inscriptions.reduce((n, s) => n + Math.ceil(((s.height + 40) * S + MASK_PAD) / maskStride), 0);
	// the screen's resolution, or under it if that would be a great deal of memory
	let S = 1 / pxCss;
	while (S > 1 && (layersAt(S) > maxL || layersAt(S) * maskTH * colW * S > 80e6)) S = Math.max(1, S - 0.25);
	maskS = S;
	maskW = Math.min(maxT, Math.ceil(colW * S));
	let layer = 0;
	for (const s of inscriptions) {
		const n = Math.ceil(((s.height + 40) * S + MASK_PAD) / maskStride);
		s.mask = { base: layer, n };
		layer += n;
	}
	allocMasks(maskW, maskTH, Math.max(1, layer));
	if (maskCanvas.width !== maskW) maskCanvas.width = maskW;
	if (maskCanvas.height !== maskTH) maskCanvas.height = maskTH;
	gl.activeTexture(gl.TEXTURE1);
	gl.bindTexture(gl.TEXTURE_2D_ARRAY, maskTex);
	gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
	for (const s of inscriptions) {
		const imgs = s.marks.map((m) => markImage(m));
		for (let k = 0; k < s.mask.n; k++) {
			const y0 = k * maskStride - MASK_PAD;
			mctx.setTransform(1, 0, 0, 1, 0, 0);
			mctx.globalAlpha = 1;
			mctx.fillStyle = '#000';
			mctx.fillRect(0, 0, maskW, maskTH);
			mctx.setTransform(S, 0, 0, S, 0, -y0);
			mctx.fillStyle = '#fff';
			const top = y0 / S - 40;
			const bot = (y0 + maskTH) / S + 40;
			for (const r of s.runs) if (r.top < bot && r.top + r.h > top) drawRun(r);
			for (const u of s.unders)
				if (u.y > top && u.y < bot) {
					mctx.globalAlpha = u.wgt;
					mctx.fillRect(u.x0, u.y - 0.5, u.x1 - u.x0, 1);
				}
			s.marks.forEach((m, i) => {
				if (imgs[i] && m.y < bot && m.y + m.h > top) {
					mctx.globalAlpha = m.wgt;
					mctx.drawImage(imgs[i], m.x, m.y, m.w, m.h);
				}
			});
			gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, s.mask.base + k, maskW, maskTH, 1, gl.RED, gl.UNSIGNED_BYTE, maskCanvas);
		}
	}
	gl.activeTexture(gl.TEXTURE0);
	masksReady = true;
	applyCut();
	dirty = true;
}

// while a window is being resized, the plain type shows until it settles
let maskTimer = 0;
function drawMasksSoon() {
	clearTimeout(maskTimer);
	masksReady = false;
	applyCut();
	maskTimer = setTimeout(() => {
		drawMasks();
		touch();
	}, 160);
}

/** What pass one needs to cut the letters: each side's inscription, how far cut, and the lines being worked. */
const insU = new Float32Array(16);
const rowU = new Float32Array(64);
function setLetterUniforms() {
	const t = performance.now() / 1000;
	let crumbleSide = -1;
	let crumble = 0;
	for (let i = 0; i < 4; i++) {
		let s = shownOn(i);
		if (tr && tr.side === i) {
			s = tr.swapped ? tr.to : tr.from;
			if (tr.carved && !tr.swapped) {
				crumbleSide = i;
				crumble = Math.min(1, (t - tr.t0) / SWAP);
			}
		}
		const ok = masksReady && s && s.mask;
		insU[i * 4] = ok ? s.mask.base : -1;
		insU[i * 4 + 1] = ok ? s.height : 0;
		insU[i * 4 + 2] = tr && tr.side === i ? (tr.carved ? 1 : 0) : cutNow[i];
		insU[i * 4 + 3] = i === crumbleSide ? crumble : 0;
	}
	gl.uniform4fv(U.uIns, insU);
	gl.uniform4f(U.uCol, U0, ppu, CONTENT_TOP, 1 / uy);
	gl.uniform4f(U.uMaskG, maskS, maskStride, MASK_PAD, maskW / maskS - 3);
	const w = cutWin;
	const crTop = tr ? tr.ytop : 0;
	gl.uniform4f(U.uWin, w.side, Math.max(-1e6, Math.min(1e6, w.top)), Math.max(-1e6, Math.min(1e6, w.bottom)), crTop);
	gl.uniform4f(U.uWinS, 1, 0, tr ? 0.6 / tr.yspan : 0, Math.min(1e6, w.yAll));
	rowU.fill(0);
	w.rows.forEach((r, k) => rowU.set([r[0], r[1], r[2], 0], k * 4));
	gl.uniform4fv(U.uRow, rowU);
	gl.activeTexture(gl.TEXTURE1);
	gl.bindTexture(gl.TEXTURE_2D_ARRAY, maskTex);
	gl.activeTexture(gl.TEXTURE0);
}

/* ---------------------------------------------------------------- chips and dust */

const PMAX = 700;
const HMAX = 420;
const pPos = new Float32Array(PMAX * 3);
const pVel = new Float32Array(PMAX * 3);
const pLife = new Float32Array(PMAX);
const pSpan = new Float32Array(PMAX);
const pKind = new Uint8Array(PMAX);
const pSize = new Uint8Array(PMAX);
const pData = new Float32Array((PMAX + HMAX) * 6);
let pCount = 0;
let hCount = 0; // points of the bright cutting edge, this frame

function spawn(x, y, z, vx, vy, vz, life, kind, size) {
	if (pCount >= PMAX) return;
	const i = pCount++;
	pPos[i * 3] = x;
	pPos[i * 3 + 1] = y;
	pPos[i * 3 + 2] = z;
	pVel[i * 3] = vx;
	pVel[i * 3 + 1] = vy;
	pVel[i * 3 + 2] = vz;
	pLife[i] = life;
	pSpan[i] = life;
	pKind[i] = kind;
	pSize[i] = size;
}

/** A chip (or a puff of dust) flicked off side i at a point of its words. */
function flick(i, x, y, dust) {
	wordsAt(i, x, y, 0.004);
	const out = dust ? 0.05 + Math.random() * 0.12 : 0.12 + Math.random() * 0.34;
	const across = (Math.random() - 0.5) * (dust ? 0.12 : 0.3);
	const rise = dust ? Math.random() * 0.06 : 0.04 + Math.random() * 0.22;
	spawn(
		pt[0],
		pt[1],
		pt[2],
		NX[i] * out + NZ[i] * across,
		rise,
		NZ[i] * out - NX[i] * across,
		dust ? 0.7 + Math.random() * 0.7 : 0.45 + Math.random() * 0.5,
		dust ? 1 : 0,
		dust ? 1 : Math.random() < 0.35 ? 2 : 1,
	);
}

/** A chip flying back into side i, to land at a point of its words after life seconds. */
function inbound(i, x, y, life) {
	wordsAt(i, x, y, 0.004);
	const tx = pt[0];
	const ty = pt[1];
	const tz = pt[2];
	const out = 0.1 + Math.random() * 0.26;
	const across = (Math.random() - 0.5) * 0.24;
	const rise = 0.02 + Math.random() * 0.14;
	const ox = NX[i] * out + NZ[i] * across;
	const oz = NZ[i] * out - NX[i] * across;
	spawn(tx + ox, ty + rise, tz + oz, -ox / life, -rise / life, -oz / life, life, 3, Math.random() < 0.35 ? 2 : 1);
}

function stepParticles(dt) {
	for (let i = 0; i < pCount; i++) {
		pLife[i] -= dt;
		if (pLife[i] <= 0) {
			// swap the last one in
			const j = --pCount;
			pPos.copyWithin(i * 3, j * 3, j * 3 + 3);
			pVel.copyWithin(i * 3, j * 3, j * 3 + 3);
			pLife[i] = pLife[j];
			pSpan[i] = pSpan[j];
			pKind[i] = pKind[j];
			pSize[i] = pSize[j];
			i--;
			continue;
		}
		// a chip flying back in goes straight home
		const k = pKind[i];
		const g = k === 3 ? 0 : k === 0 ? 2.6 : 0.5;
		const drag = k === 3 ? 0 : k === 0 ? 0.6 : 2.2;
		const o = i * 3;
		pVel[o] -= pVel[o] * drag * dt;
		pVel[o + 2] -= pVel[o + 2] * drag * dt;
		pVel[o + 1] -= g * dt;
		pPos[o] += pVel[o] * dt;
		pPos[o + 1] += pVel[o + 1] * dt;
		pPos[o + 2] += pVel[o + 2] * dt;
	}
	return pCount > 0;
}

function head(x, y, z, a, kind) {
	if (hCount >= HMAX) return;
	const o = (PMAX + hCount++) * 6;
	pData[o] = x;
	pData[o + 1] = y;
	pData[o + 2] = z;
	pData[o + 3] = a;
	pData[o + 4] = kind;
	pData[o + 5] = 1;
}

/* ---------------------------------------------------------------- draw */

let glint = 0;
let scrollPx = 0; // how far the stone has moved up the screen, whole render px: the grain rides with it
function draw() {
	sizeGBuffer();
	const ppR = [ppx / pxCss, (rh * pxCss - ppy) / pxCss];

	// pass one: the stone, as ink, face and light
	gl.bindFramebuffer(gl.FRAMEBUFFER, gFbo);
	// every texel is rewritten: a tiled GPU need not load the old ones first
	gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
	gl.viewport(0, 0, rw, rh);
	gl.useProgram(stoneProg);
	gl.bindVertexArray(quadVao);
	gl.uniform2f(U.uPP, ppR[0], ppR[1]);
	gl.uniform1f(U.uFocal, focal / pxCss);
	gl.uniform1f(U.uSkew, skew);
	gl.uniform3fv(U.uCam, camL);
	gl.uniform3fv(U.uRight, rightL);
	gl.uniform3fv(U.uUp, upL);
	gl.uniform3fv(U.uFwd, fwdL);
	gl.uniform3fv(U.uL, lightL);
	gl.uniform4f(U.uGlint, glintL[0], glintL[1], glintL[2], glint);
	gl.uniform4f(U.uDress, dress.side, dress.top, dress.bottom, dress.amount);
	setLetterUniforms();
	gl.uniform1f(U.uCssU, 1 / ppu);
	gl.uniform1f(U.uPx, pxCss);
	gl.uniform1f(U.uScroll, scrollPx);
	gl.uniform1f(U.uCell, Math.max(1, Math.round(0.75 / pxCss)));
	gl.drawArrays(gl.TRIANGLES, 0, 3);

	// pass two: the outlines, and the ink on the dark
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	gl.viewport(0, 0, rw, rh);
	gl.useProgram(inkProg);
	gl.activeTexture(gl.TEXTURE0);
	gl.bindTexture(gl.TEXTURE_2D, gTex);
	gl.uniform2f(UI.uRes, rw, rh);
	gl.uniform1f(UI.uRR, Math.max(1, Math.round(0.75 / pxCss)));
	gl.uniform3f(UI.uSun, rw * 1.05, rh + 120 / pxCss, 1100 / pxCss);
	if (glint > 0) {
		project(glintL[0], glintL[1], glintL[2]);
		gl.uniform3f(UI.uStar, Math.floor(proj[0] / pxCss) + 0.5, Math.floor((rh * pxCss - proj[1]) / pxCss) + 0.5, glint);
	} else gl.uniform3f(UI.uStar, 0, 0, 0);
	gl.uniform1f(UI.uStarLen, ((phone ? 7 : 9) * grain()) / pxCss);
	gl.drawArrays(gl.TRIANGLES, 0, 3);
	gl.bindTexture(gl.TEXTURE_2D, null);

	const n = pCount;
	if (n + hCount === 0) return;
	for (let i = 0; i < n; i++) {
		const o = i * 6;
		pData[o] = pPos[i * 3];
		pData[o + 1] = pPos[i * 3 + 1];
		pData[o + 2] = pPos[i * 3 + 2];
		pData[o + 3] = pKind[i] === 3 ? Math.min(1, ((pSpan[i] - pLife[i]) / pSpan[i]) * 4) : Math.min(1, (pLife[i] / pSpan[i]) * 1.8);
		pData[o + 4] = pKind[i];
		pData[o + 5] = pSize[i];
	}
	gl.useProgram(partProg);
	gl.uniform2f(UP.uPP, ppR[0], ppR[1]);
	gl.uniform2f(UP.uRes, rw, rh);
	gl.uniform1f(UP.uFocal, focal / pxCss);
	gl.uniform1f(UP.uSkew, skew);
	gl.uniform1f(UP.uPt, grain() / pxCss);
	gl.uniform3fv(UP.uCam, camL);
	gl.uniform3fv(UP.uRight, rightL);
	gl.uniform3fv(UP.uUp, upL);
	gl.uniform3fv(UP.uFwd, fwdL);
	gl.bindVertexArray(partVao);
	gl.bindBuffer(gl.ARRAY_BUFFER, partBuf);
	if (n) gl.bufferSubData(gl.ARRAY_BUFFER, 0, pData, 0, n * 6);
	if (hCount) gl.bufferSubData(gl.ARRAY_BUFFER, PMAX * 24, pData, PMAX * 6, hCount * 6);
	if (n) gl.drawArrays(gl.POINTS, 0, n);
	if (hCount) gl.drawArrays(gl.POINTS, PMAX, hCount);
	gl.bindVertexArray(null);
}

if (gl) {
	try {
		initGL();
	} catch (e) {
		console.warn(e);
		gl = null;
	}
}
if (!gl) root.classList.add('no-gl');
// a lost context (a sleeping GPU, a driver reset): words on a plain page until it comes back
canvas.addEventListener('webglcontextlost', (e) => {
	e.preventDefault();
	root.classList.add('no-gl');
	masksReady = false;
	applyCut();
});
canvas.addEventListener('webglcontextrestored', () => {
	try {
		gW = gH = 0;
		initGL();
		root.classList.remove('no-gl');
		drawMasks();
	} catch (e) {
		console.warn(e);
	}
	touch();
});

/* ---------------------------------------------------------------- the glint */

/**
 * Once, after it arrives, the light runs along the cap's outline: up the left
 * slope, over the point and down the right. Returns its strength and leaves
 * where it is in glintL.
 */
let glintAt = gl ? 1.1 : Infinity;
const GLINT_LEN = 2.6;
function glintAtTime(t) {
	if (still) glintAt = Infinity;
	if (t < glintAt) return 0;
	const s = (t - glintAt) / GLINT_LEN;
	if (s >= 1) {
		glintAt = Infinity;
		return 0;
	}
	// the two corners of the roof that faces you, left one first
	let a = corners[(front + 3) % 4];
	let b = corners[front];
	project(a[0], a[1], a[2]);
	const xa = proj[0];
	project(b[0], b[1], b[2]);
	if (xa > proj[0]) [a, b] = [b, a];
	const e = s * s * (3 - 2 * s);
	const from = e < 0.5 ? a : APEX;
	const to = e < 0.5 ? APEX : b;
	const k = e < 0.5 ? e * 2 : (e - 0.5) * 2;
	for (let j = 0; j < 3; j++) glintL[j] = from[j] + (to[j] - from[j]) * k;
	return Math.sin(Math.PI * s) ** 1.6;
}

/* ---------------------------------------------------------------- re-chisel */

/*
 * Opening a page (Super Space, a post) recuts its side. The words in view
 * break up, block after block from the top, into dots that fall away as chips
 * and dust, and the stone is dressed smooth; then the new words are cut in,
 * line by line from the top, each line run along by a bright cutting edge
 * that throws a chip or two. Lines out of view are simply there when you
 * scroll to them. With the letters cut into the stone itself, the stone's
 * own letters crumble and are cut; with plain type, the type does.
 */
const ERASE = 0.24; // s, for one block to crumble
const ERASE_GAP = 0.035;
const SWAP = 0.2; // s, when the cutting in begins
const ROW_GAP = 0.026;
const BLOCK_GAP = 0.03;

// the crumbling: holes open at random over 16 steps, a 48 px tile of 1 px grains
const MASKS = [];
const MASK_N = 48;
function makeMasks() {
	const thr = new Uint8Array(MASK_N * MASK_N);
	let s = 90217;
	for (let i = 0; i < thr.length; i++) {
		s = (s * 16807) % 2147483647;
		thr[i] = s % 16;
	}
	const c = document.createElement('canvas');
	c.width = c.height = MASK_N;
	const x = c.getContext('2d');
	for (let k = 0; k < 16; k++) {
		const img = x.createImageData(MASK_N, MASK_N);
		for (let i = 0; i < thr.length; i++) img.data[i * 4 + 3] = thr[i] >= k ? 255 : 0;
		x.putImageData(img, 0, 0);
		MASKS.push(`url(${c.toDataURL()})`);
	}
}

const dress = { side: 0, top: 0, bottom: 0, amount: 0, t0: -1 };
let tr = null;

function resetBlock(b) {
	b.el.classList.remove('gone', 'fresh', 'settle');
	b.el.style.clipPath = '';
	b.el.style.webkitMaskImage = '';
	b.el.style.maskImage = '';
	b.clip = '';
	b.mask = -1;
	b.fall = 0;
}

function setMask(b, k) {
	if (b.mask === k) return;
	b.mask = k;
	const v = k < 0 ? '' : MASKS[k];
	b.el.style.webkitMaskImage = v;
	b.el.style.maskImage = v;
	if (k >= 0) {
		const s = `${MASK_N}px ${MASK_N}px`;
		b.el.style.webkitMaskSize = s;
		b.el.style.maskSize = s;
	}
}

/** Is a block on screen now? (Its last placement says so.) */
const inView = (b) => !b.parked && b.tf !== '';

/** The column y (design px) at the top of the screen, and design px per screen px down it, now. */
function viewOfColumn(i) {
	setCamera(camY0 - scrollNow() * uy + camOff, theta);
	const top = (CONTENT_TOP - (camL[1] + heightFor(0))) / uy;
	const bot = (CONTENT_TOP - (camL[1] + heightFor(vh - bar))) / uy;
	return [top, Math.max(1, bot - top)];
}

function rechisel(from, to, side) {
	if (tr) finishChisel();
	if (flip) endFlip();
	from.el.inert = true;
	from.el.setAttribute('aria-hidden', 'true');
	const visible = front === side && lastVis[side] && !dragging;
	if (still || !visible || !gl) {
		swapPlain(from, to, side);
		return;
	}
	const t0 = performance.now() / 1000;
	const [ytop, yspan] = viewOfColumn(side);
	tr = {
		t0,
		from,
		to,
		side,
		erase: [],
		rows: [],
		blocks: [],
		swapped: false,
		end: 0,
		// with the letters cut in the stone, the stone's own letters crumble and are cut
		carved: cutNow[side] === 1 && masksReady,
		ytop,
		yspan,
	};
	// what is in view crumbles, top first; the rest goes with it unseen
	let j = 0;
	for (const b of from.blocks) {
		if (inView(b)) tr.erase.push({ b, at: j++ * ERASE_GAP, started: false });
		else b.el.classList.add('gone');
	}
	// the dressed band: what can be seen of the face
	dress.side = side;
	dress.top = camL[1] + heightFor(0);
	dress.bottom = camL[1] + heightFor(vh);
	dress.t0 = t0;
	// back to the top of the side as it is recut
	toTopFor(to);
	tr.end = SWAP + 1.6;
	touch();
}

/** Back to the top, sized for the inscription about to be cut. */
function toTopFor(s) {
	const from = camY0 - scrollNow() * uy + camOff;
	const endY = CONTENT_TOP - (s.height + 24) * uy;
	const camEnd = endY - heightFor((vh - bar) * 0.7);
	sMax = Math.max(0, Math.round((camY0 - camEnd) / uy));
	spacer.style.height = `${vh + sMax}px`;
	if (window.scrollY !== 0) window.scrollTo(0, 0);
	lastS = -1;
	camOff = still ? 0 : from - camY0;
	camVel = 0;
}

/** The new words appear: in view, each line is scheduled to be cut; out of view, they are just there. */
function beginCutting(t) {
	const { to, side } = tr;
	for (const b of to.blocks) resetBlock(b);
	to.el.hidden = false;
	to.el.inert = false;
	to.el.removeAttribute('aria-hidden');
	setCamera(camY0, 0);
	const bottom = vh - bar;
	let at = t + 0.02;
	tr.yAll = Infinity;
	for (const b of to.blocks) {
		wordsAt(side, 0, b.by);
		project(pt[0], pt[1], pt[2]);
		if (proj[1] > bottom || !b.rows.length) continue;
		const entry = { b, rows: [], started: false, done: false };
		for (const r of b.rows) {
			wordsAt(side, 0, b.by + r[0]);
			project(pt[0], pt[1], pt[2]);
			if (proj[1] > bottom) break;
			const len = (r[3] - r[2]) / col;
			entry.rows.push({ r, at, dur: 0.07 + 0.11 * len, chips: [0.25 + Math.random() * 0.2, 0.65 + Math.random() * 0.2], spat: 0 });
			at += ROW_GAP;
		}
		if (!entry.rows.length) continue;
		at += BLOCK_GAP;
		b.el.style.clipPath = 'inset(0 100% 100% 0)';
		b.clip = 'x';
		tr.blocks.push(entry);
	}
	// the bands the stone's letters are cut in, top down: each line to the start of the next
	const bands = [];
	for (const e of tr.blocks) for (const row of e.rows) bands.push(row);
	for (let k = 0; k < bands.length; k++) {
		const row = bands[k];
		const b = tr.blocks.find((e) => e.rows.includes(row)).b;
		row.y0 = b.by + row.r[0];
		row.x0 = b.bx + row.r[2];
		row.x1 = b.bx + row.r[3];
	}
	for (let k = 0; k < bands.length; k++) bands[k].y1 = k + 1 < bands.length ? Math.max(bands[k].y0 + 1, bands[k + 1].y0) : bands[k].y0 + (bands[k].r[1] - bands[k].r[0]) + 10;
	tr.bands = bands;
	// below the last line cut in view, the letters are simply there
	if (bands.length) tr.yAll = bands[bands.length - 1].y1;
	tr.end = at + 0.3;
	sizePage();
}

const ease = (x) => 1 - (1 - x) * (1 - x);

function stepChisel(t) {
	const k = t - tr.t0;
	const side = tr.side;
	// the dressing comes and goes
	const dk = k / 0.9;
	dress.amount = dk >= 1 ? 0 : Math.sin(Math.PI * Math.min(1, dk)) * 0.9;
	// crumbling
	let crumbling = false;
	for (const e of tr.erase) {
		const s = (k - e.at) / ERASE;
		if (s <= 0) {
			crumbling = true;
			continue;
		}
		const b = e.b;
		if (!e.started) {
			e.started = true;
			const rows = b.rows.slice(0, 8);
			for (const r of rows) {
				for (let c = 0; c < 5; c++) {
					flick(side, b.bx + r[2] + Math.random() * (r[3] - r[2]), b.by + r[0] + Math.random() * (r[1] - r[0]), c >= 3);
				}
			}
		}
		if (s >= 1) {
			if (!b.el.classList.contains('gone')) {
				b.el.classList.add('gone');
				setMask(b, -1);
				b.fall = 0;
			}
			continue;
		}
		crumbling = true;
		if (!tr.carved) {
			setMask(b, Math.min(15, Math.floor(s * 17)));
			b.fall = 5 * s * s;
		}
	}
	if (!crumbling && !tr.from.el.hidden) {
		tr.from.el.hidden = true;
		for (const b of tr.from.blocks) resetBlock(b);
	}
	// cutting
	if (!tr.swapped && k >= SWAP) {
		tr.swapped = true;
		beginCutting(SWAP);
		focusAfterCut(tr.to);
	}
	hCount = 0;
	cutWin.side = -1;
	if (tr.carved && tr.swapped) {
		cutWin.side = side;
		cutWin.yAll = tr.yAll;
		spanRows(tr.bands, k, true, (row, p) => row.x0 + (row.x1 - row.x0) * ease(p));
	}
	for (const entry of tr.blocks) {
		if (entry.done) continue;
		const b = entry.b;
		let pts = '';
		let firstOpen = -1;
		let all = true;
		for (let ri = 0; ri < entry.rows.length; ri++) {
			const row = entry.rows[ri];
			const p = Math.min(1, Math.max(0, (k - row.at) / row.dur));
			const r = row.r;
			if (p > 0 && !entry.started) {
				entry.started = true;
				if (!tr.carved) b.el.classList.add('fresh');
			}
			if (p >= 1) {
				// a moment of the cut's glint after the edge has passed
				const after = k - row.at - row.dur;
				if (after < 0.09) cutEdge(side, b, r, r[3], 1 - after / 0.09);
				// a line done below one still being cut is open all the way across
				if (firstOpen >= 0) pts += `,100% ${r[0].toFixed(1)}px,100% ${r[1].toFixed(1)}px`;
				continue;
			}
			all = false;
			if (firstOpen < 0) firstOpen = ri;
			if (p > 0) {
				const x = r[2] + (r[3] - r[2]) * ease(p);
				pts += `,${x.toFixed(1)}px ${r[0].toFixed(1)}px,${x.toFixed(1)}px ${r[1].toFixed(1)}px`;
				cutEdge(side, b, r, x, 1);
				while (row.spat < row.chips.length && p >= row.chips[row.spat]) {
					flick(side, b.bx + x, b.by + r[0] + Math.random() * (r[1] - r[0]), false);
					row.spat++;
				}
			} else pts += `,0px ${r[0].toFixed(1)}px,0px ${r[1].toFixed(1)}px`;
		}
		if (all) {
			entry.done = true;
			b.el.style.clipPath = '';
			b.clip = '';
			if (!tr.carved) {
				b.el.classList.add('settle');
				b.el.classList.remove('fresh');
				setTimeout(() => b.el.classList.remove('settle'), 800);
			}
			continue;
		}
		const top = entry.rows[firstOpen].r[0];
		const clip = `polygon(0px 0px,100% 0px,100% ${top.toFixed(1)}px${pts},0px ${entry.rows[entry.rows.length - 1].r[1].toFixed(1)}px)`;
		if (clip !== b.clip) {
			b.el.style.clipPath = clip;
			b.clip = clip;
		}
	}
	if (k >= tr.end && tr.swapped) {
		finishChisel();
		return false;
	}
	return true;
}

/** The chisel's bright edge, standing at x on a line of a block on side i. */
function cutEdge(i, b, r, x, a) {
	const step = grain() * 0.9;
	for (let y = r[0] + 1; y < r[1] - 1; y += step) {
		wordsAt(i, b.bx + x, b.by + y, 0.002);
		head(pt[0], pt[1], pt[2], a, 2);
	}
}

function finishChisel() {
	if (!tr) return;
	const { from, to } = tr;
	from.el.hidden = true;
	for (const b of from.blocks) resetBlock(b);
	for (const b of to.blocks) {
		const keep = b.el.classList.contains('settle');
		resetBlock(b);
		if (keep) b.el.classList.add('settle');
	}
	// the side's own inert and aria-hidden already cover it while it is turned away
	to.el.hidden = false;
	to.el.inert = false;
	to.el.removeAttribute('aria-hidden');
	dress.amount = 0;
	hCount = 0;
	cutWin.side = -1;
	tr = null;
	applyCut();
	sizePage();
	dirty = true;
}

/** After a page is cut in, its headline has the focus; after the list is, the link that opened it. */
function focusAfterCut(to) {
	const d = PAGES.find((x) => x.ins === to);
	if (d) d.ins.el.querySelector('.headline').focus({ preventScroll: true });
	else {
		const back = PAGES.find((x) => x.listIns === to);
		const a = back && (to.el.querySelector(`[data-open][href="${back.hash}"]`) || to.el.querySelector('[data-open][href]'));
		if (a) a.focus({ preventScroll: true });
	}
}

/** Without the chisel: a plain cross-fade (or an instant change, out of sight). */
function swapPlain(from, to, side) {
	for (const b of from.blocks) resetBlock(b);
	for (const b of to.blocks) resetBlock(b);
	const done = () => {
		from.el.hidden = true;
		from.el.style.opacity = '';
		to.el.hidden = false;
		to.el.inert = false;
		to.el.removeAttribute('aria-hidden');
		if (front === side) toTopFor(to);
		else sizePage();
		dirty = true;
		touch();
		if (front === side) focusAfterCut(to);
	};
	if (front !== side || !lastVis[side]) {
		done();
		return;
	}
	from.el.style.opacity = '0';
	setTimeout(() => {
		done();
		to.el.style.opacity = '0';
		requestAnimationFrame(() => requestAnimationFrame(() => (to.el.style.opacity = '')));
	}, 300);
}

function openPage(d, push) {
	if (open === d) return;
	// a spinning stone is caught on the side it was heading for first
	if (coasting) snap();
	// what is still being cut is finished first, so it is what goes back
	if (tr) finishChisel();
	if (flip) endFlip();
	// one page open at a time: another one goes back to its list unseen
	if (open) {
		const was = open;
		open = null;
		swapPlain(was.ins, was.listIns, was.side);
	}
	open = d;
	// the entry remembers that this visit made it, through a reload and Back and Forward
	if (push) history.pushState({ art: 1, pushed: 1 }, '', d.hash);
	if (front !== d.side) turnTo(d.side);
	rechisel(d.listIns, d.ins, d.side);
	live.textContent = d.ins.el.querySelector('.headline').textContent;
}

function closePage(replace) {
	if (!open) return;
	if (coasting) snap();
	const d = open;
	open = null;
	if (replace) history.replaceState({ side: d.side }, '', `#${SLUGS[d.side]}`);
	rechisel(d.ins, d.listIns, d.side);
	if (d.side === front) live.textContent = SECTIONS[d.side];
}

/** Back from a page: through history when opening it made an entry, so the browser's Back agrees. */
function backToList() {
	// arriving on a link to the page, Back would leave the site: change the page in place
	if (history.state && history.state.pushed) history.back();
	else closePage(true);
}

addEventListener('popstate', () => {
	const want = pageFor(location.hash);
	if (want && want !== open) openPage(want, false);
	else if (!want && open) closePage(false);
	// the address names the side in front
	if (!dragging) turnTo(want ? want.side : Math.max(0, SLUGS.indexOf(location.hash.slice(1))));
});

/* ---------------------------------------------------------------- carved or plain */

/*
 * The words are cut into the stone, or lie on it as plain type; the wooden
 * sign at the foot of the screen changes which. Cut, the type is still there,
 * unseen, to select, follow and be read aloud, and the stone draws the
 * letters. The change runs along the lines in view: cutting goes top down
 * and left to right, throwing chips; going back to plain type is the same run
 * backwards, bottom up and right to left, the chips flying back in.
 */
let carved = true;
try {
	carved = localStorage.getItem('monolith-letters') !== 'plain';
} catch {}
const cutNow = [1, 1, 1, 1].map(() => (carved ? 1 : 0)); // each side: are its words cut?
const sign = $('#sign');
// a side whose lines are being cut or filled: above the window all is cut,
// below it none (except past yAll); inside it, each line up to its front
const cutWin = { side: -1, top: 0, bottom: 0, yAll: Infinity, rows: [] };
let flip = null;
const FLIP_GAP = 0.024;

/** The type is hidden where the stone's letters are drawn, and only there. */
function applyCut() {
	const ok = masksReady && !!gl && !gl.isContextLost() && !root.classList.contains('no-gl');
	for (let i = 0; i < 4; i++) faces[i].classList.toggle('cut', ok && cutNow[i] === 1 && !(flip && flip.side === i) && !(tr && tr.side === i && !tr.carved));
}

/**
 * The lines being worked, in the order they are worked: every one from the
 * first not yet done to the last begun, each with its own front (a short line
 * can be done before a longer one begun ahead of it). Then the window from them.
 */
function spanRows(order, k, down, frontAt) {
	cutWin.rows.length = 0;
	let i0 = -1;
	let i1 = -1;
	for (let q = 0; q < order.length; q++) {
		const p = (k - order[q].at) / order[q].dur;
		if (i0 < 0 && p < 1) i0 = q;
		if (p > 0) i1 = q;
	}
	for (let q = Math.max(0, i0); i0 >= 0 && q <= i1 && cutWin.rows.length < 16; q++) {
		const d = order[q];
		const p = (k - d.at) / d.dur;
		// done: cut through when cutting, gone when filling; not begun: as it was
		const f = p >= 1 ? (down ? 1e6 : -1) : p <= 0 ? (down ? -1 : 1e6) : frontAt(d, p);
		cutWin.rows.push([d.y0, d.y1, f]);
	}
	windowFrom(cutWin, i0 >= 0 ? order[i0] : null, down);
}

/** The window from the lines being worked (rows in it are [top, bottom, front]); with none, the split where the next begins. */
function windowFrom(w, next, down) {
	let top = Infinity;
	let bottom = -Infinity;
	for (const r of w.rows) {
		if (r[0] < top) top = r[0];
		if (r[1] > bottom) bottom = r[1];
	}
	if (!w.rows.length) {
		// between lines: cutting down, all above the next is done; filling up, all below it
		top = bottom = next ? (down ? next.y0 : next.y1) : down ? Infinity : -Infinity;
	}
	w.top = top;
	w.bottom = bottom;
}

/** How far along a band of lines (column px) the letters are cut on the side being worked: -1 none of it, 1e6 all. */
function cutFront(y0) {
	const w = cutWin;
	const y = y0 + 0.5;
	if (y < w.top) return 1e6;
	if (y >= w.yAll) return 1e6;
	if (y >= w.bottom) return -1;
	for (const r of w.rows) if (y >= r[0] && y < r[1]) return r[2];
	return -1;
}

function setLetters(on) {
	if (on === carved) return;
	carved = on;
	try {
		localStorage.setItem('monolith-letters', on ? 'carved' : 'plain');
	} catch {}
	sign.setAttribute('aria-pressed', String(on));
	sign.title = on ? 'Plain letters' : 'Cut the letters into the stone';
	if (flip) endFlip();
	if (tr) finishChisel();
	for (let i = 0; i < 4; i++) cutNow[i] = on ? 1 : 0;
	const a = front;
	if (masksReady && gl && !still && !dragging && lastVis[a] && Math.abs(theta - target) < 0.02) startFlip(a, on);
	applyCut();
	touch();
}

function startFlip(a, on) {
	const s = shownOn(a);
	setCamera(camY0 - scrollNow() * uy + camOff, theta);
	const bottom = vh - bar;
	const bands = [];
	for (const b of s.blocks)
		for (const r of b.rows) bands.push({ b, r, y0: b.by + r[0], y1: 0, x0: b.bx + r[2], x1: b.bx + r[3], front: 0 });
	bands.sort((p, q) => p.y0 - q.y0);
	for (let k = 0; k < bands.length; k++) bands[k].y1 = k + 1 < bands.length ? Math.max(bands[k].y0 + 1, bands[k + 1].y0) : bands[k].y0 + (bands[k].r[1] - bands[k].r[0]) + 10;
	const seen = bands.filter((d) => {
		wordsAt(a, 0, d.y0);
		project(pt[0], pt[1], pt[2]);
		const top = proj[1];
		wordsAt(a, 0, d.b.by + d.r[1]);
		project(pt[0], pt[1], pt[2]);
		return proj[1] > 0 && top < bottom;
	});
	if (!seen.length) return;
	const order = on ? seen : seen.slice().reverse();
	let at = 0.06;
	for (const d of order) {
		d.at = at;
		d.dur = 0.08 + 0.12 * ((d.x1 - d.x0) / col);
		d.spat = 0;
		if (on) d.chips = [0.2 + Math.random() * 0.2, 0.6 + Math.random() * 0.25];
		else {
			// the chips that fly back in, each timed to land as the edge passes its place
			d.chips = [0.15 + Math.random() * 0.3, 0.55 + Math.random() * 0.35].map((p) => {
				const life = 0.26 + Math.random() * 0.18;
				return { x: d.x1 - (d.x1 - d.x0) * ease(p), y: d.y0 + Math.random() * (d.r[1] - d.r[0]), at: d.at + d.dur * p - life, life };
			});
		}
		at += FLIP_GAP;
	}
	flip = { t0: performance.now() / 1000, side: a, on, s, bands, order, end: at + 0.22 };
	cutWin.side = a;
	cutWin.yAll = on ? seen[seen.length - 1].y1 : Infinity;
	cutWin.rows.length = 0;
	windowFrom(cutWin, order[0], on);
}

function stepFlip(t) {
	const k = t - flip.t0;
	const { on, side } = flip;
	hCount = 0;
	for (const d of flip.order) {
		if (!on)
			for (const c of d.chips)
				if (!c.spun && k >= c.at) {
					c.spun = true;
					inbound(side, c.x, c.y, Math.max(0.05, c.life - (k - c.at)));
				}
		const p = (k - d.at) / d.dur;
		if (p >= 1) {
			const after = k - d.at - d.dur;
			if (after < 0.08) cutEdge(side, d.b, d.r, (on ? d.x1 : d.x0) - d.b.bx, 1 - after / 0.08);
			continue;
		}
		if (p <= 0) continue;
		const e = ease(p);
		d.front = on ? d.x0 + (d.x1 - d.x0) * e : d.x1 - (d.x1 - d.x0) * e;
		cutEdge(side, d.b, d.r, d.front - d.b.bx, 1);
		if (on)
			while (d.spat < d.chips.length && p >= d.chips[d.spat]) {
				flick(side, d.front, d.y0 + Math.random() * (d.r[1] - d.r[0]), false);
				d.spat++;
			}
	}
	spanRows(flip.order, k, on, (d) => d.front);
	// the type shows only where the letters are not cut
	for (const b of flip.s.blocks) if (!b.parked) clipToUncut(b);
	if (k >= flip.end) {
		endFlip();
		return false;
	}
	return true;
}

/** Clips a block's type to where its letters are not cut, band by band. */
function clipToUncut(b) {
	const rows = b.rows;
	let clip = '';
	if (rows.length) {
		const vs = rows.map((r) => Math.min(b.w, Math.max(0, cutFront(b.by + r[0]) - b.bx)));
		if (vs.every((v) => v >= b.w)) clip = 'inset(0 0 100% 0)';
		else if (vs.some((v) => v > 0)) {
			let pts = `${f2(b.w)}px 0px,${f2(b.w)}px ${f2(b.h)}px`;
			for (let j = rows.length - 1; j >= 0; j--) {
				const top = j === 0 ? 0 : rows[j][0];
				const bot = j === rows.length - 1 ? b.h : rows[j + 1][0];
				pts += `,${f2(vs[j])}px ${f2(bot)}px,${f2(vs[j])}px ${f2(top)}px`;
			}
			clip = `polygon(${pts})`;
		}
	}
	if (clip !== b.clip) {
		b.el.style.clipPath = clip;
		b.clip = clip;
	}
}
const f2 = (v) => v.toFixed(1);

function endFlip() {
	if (!flip) return;
	for (const b of flip.s.blocks) {
		b.el.style.clipPath = '';
		b.clip = '';
	}
	hCount = 0;
	cutWin.side = -1;
	flip = null;
	applyCut();
	dirty = true;
}

/* ---------------------------------------------------------------- turning */

let theta = 0; // how far the stone has turned; side i faces you at -i * Q
let omega = 0; // how fast it is turning, in radians a second
let target = 0;
let front = 0; // the side the stone is turning to, or resting on
let shown = 0; // the side the page is sized for
const idx = (a) => ((Math.round(-a / Q) % 4) + 4) % 4;

// a flick: how quickly a spin dies away (after a second it keeps about a
// sixteenth of its speed), the fastest it can be sent spinning, a speed so slow
// that it counts as standing still, and how near its side (in radians) a
// spin is when the spring snaps it in
const FRICTION = 2.8;
const SPIN_MAX = 10;
const BARELY = 0.45;
const SNAP_NEAR = 0.2;

let coasting = false; // let go mid-spin: it turns on by itself, slowing, toward the side it will stop on
let slowing = FRICTION; // how quickly this spin is dying away

/** The next side in the way it is turning (v above or below zero), or the side it is on. */
const ahead = (a, v) => (v > 0 ? Math.ceil(a / Q - 1e-6) : Math.floor(a / Q + 1e-6)) * Q;

function stepSpring(dt) {
	if (dragging) return true;
	if (coasting) return stepCoast(dt);
	if (still) {
		theta = target;
		omega = 0;
		return false;
	}
	// a heavy stone: critically damped, it settles in about a second
	const k = 30;
	const c = 2 * Math.sqrt(k);
	let rem = dt;
	while (rem > 0) {
		const h = Math.min(rem, 1 / 240);
		omega += (k * (target - theta) - c * omega) * h;
		theta += omega * h;
		rem -= h;
	}
	if (Math.abs(target - theta) < 2e-4 && Math.abs(omega) < 2e-3) {
		theta = target;
		omega = 0;
		return false;
	}
	return true;
}

/**
 * Spinning on by itself after a flick: it slows as if by friction, passing
 * side after side, and once it is nearly round to the side it will stop on,
 * the spring snaps it in.
 */
function stepCoast(dt) {
	if (!still) {
		const keep = Math.exp(-slowing * dt);
		theta += (omega * (1 - keep)) / slowing;
		omega *= keep;
		const i = idx(theta);
		if (i !== front) passing(i);
	}
	if (still || Math.abs(target - theta) < SNAP_NEAR) snap();
	return true;
}

function stepCam(dt) {
	if (camOff === 0 && camVel === 0) return false;
	if (still) {
		camOff = camVel = 0;
		return true;
	}
	const k = 34;
	const c = 2 * Math.sqrt(k);
	let rem = dt;
	while (rem > 0) {
		const h = Math.min(rem, 1 / 240);
		camVel += (-k * camOff - c * camVel) * h;
		camOff += camVel * h;
		rem -= h;
	}
	if (Math.abs(camOff) < 1e-4 && Math.abs(camVel) < 1e-3) camOff = camVel = 0;
	return true;
}

function setFront(i, say) {
	const from = front;
	// the focus goes with the side: from its words, or from its tab (a turn that came from Back, a drag)
	const a = document.activeElement;
	const had = from !== i && (faces[from].contains(a) || a === tabs[from]);
	front = i;
	faces.forEach((f, k) => {
		const on = k === i;
		f.inert = !on;
		if (on) f.removeAttribute('aria-hidden');
		else f.setAttribute('aria-hidden', 'true');
	});
	tabs.forEach((t, k) => {
		t.setAttribute('aria-selected', String(k === i));
		t.tabIndex = k === i ? 0 : -1;
	});
	if (had) tabs[i].focus({ preventScroll: true });
	if (say && from !== i) live.textContent = `${SECTIONS[i]}, side ${i + 1} of 4`;
}

/** The address names the side in front. */
function markHash(i) {
	const hash = open && open.side === i ? open.hash : `#${SLUGS[i]}`;
	if (location.hash === hash) return;
	// a browser may refuse a burst of address changes; the address then waits for the next one
	try {
		history.replaceState(history.state, '', hash);
	} catch {}
}

/** Once a turn is decided, the page is sized for the new side and the camera goes back up it. */
function settleOn(i) {
	markHash(i);
	if (i === shown) return;
	shown = i;
	toTop();
}

/** A side going by as the stone spins on: its name is marked and the address follows, but it is said aloud only where the spin ends. */
function passing(i) {
	setFront(i, false);
	markHash(i);
}

/**
 * Where a stone let go at speed v comes to rest. A drag that barely moved it
 * goes back where it was. A flick spins on, slowing as if by friction, to the
 * first side at or past where friction alone would stop it, never back against
 * the spin: the friction is eased off a little so that it comes to rest on that
 * side, and the spring snaps it in at the end. A stone let go standing still,
 * or too slowly to reach that side even with half the friction, goes to the
 * side nearest where it would stop (a third of the way round from where the
 * drag began is enough to bring the next side on). With reduced motion a flick
 * goes straight to the next side in the way it was flicked.
 */
function letGo(v) {
	const start = Math.round(dragTheta0 / Q) * Q; // the side the drag began from
	const rest = theta + v / FRICTION; // where friction alone would stop it
	const far = rest - start;
	const to = ahead(rest, v);
	slowing = Math.abs(v) / Math.max(1e-6, Math.abs(to - theta));
	coasting = false;
	if (Math.abs(far) < Q * 0.3) target = start;
	else if (Math.abs(v) >= BARELY && still) target = ahead(theta, v);
	else if (Math.abs(v) >= BARELY && slowing >= FRICTION / 2) {
		target = to;
		coasting = Math.abs(target - theta) > SNAP_NEAR;
	} else target = Math.abs(far) <= Q ? start + Math.sign(far) * Q : Math.round(rest / Q) * Q;
	omega = still ? 0 : v;
	if (coasting) touch();
	else snap();
}

/** The spin is decided: the side is said aloud, the page is sized for it, and the spring carries the stone in. */
function snap() {
	coasting = false;
	if (still) {
		theta = target;
		omega = 0;
	}
	setFront(idx(target), false);
	sayIfTurned();
	settleOn(front);
	touch();
}

/** A turn by key, name or trackpad while it spins starts from the side the spin was heading for. */
function endCoast() {
	if (!coasting) return false;
	coasting = false;
	return true;
}

function turn(steps) {
	endCoast();
	target -= steps * Q;
	if (still) theta = target;
	setFront(idx(target), true);
	settleOn(front);
	touch();
}

function turnTo(i) {
	const spun = endCoast();
	let steps = (((i - idx(target)) % 4) + 4) % 4;
	if (steps === 3) steps = -1;
	if (steps || spun) turn(steps);
}

/* ---------------------------------------------------------------- frame */

let dirty = true;
let raf = 0;
let last = 0;
let running = false;
let pageShown = !document.hidden;
const t00 = performance.now() / 1000;

function frame(now) {
	raf = 0;
	if (!running) return;
	const t = now / 1000;
	const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
	last = now;

	let moved = stepSpring(dt);
	if (stepCam(dt)) moved = true;
	const S = scrollNow();
	if (S !== lastS) {
		lastS = S;
		moved = true;
	}
	// a turn or a drag finishes a change of the letters at once
	if (flip && (dragging || front !== flip.side)) endFlip();
	const cutting = tr ? stepChisel(t) : flip ? stepFlip(t) : false;
	const flying = stepParticles(dt);
	glint = gl ? glintAtTime(t - t00) : 0;

	if (moved || cutting || flying || glint > 0 || dirty) {
		const camY = camY0 - S * uy + camOff;
		setCamera(camY, theta);
		scrollPx = Math.round((camY0 - camY) / uy / pxCss);
		placeFaces();
		placeName();
		if (gl && !gl.isContextLost()) draw();
	}
	dirty = false;
	if (!moved && !cutting && !flying && glint === 0 && !dragging && glintAt === Infinity) {
		running = false;
		return;
	}
	if (!moved && !cutting && !flying && glint === 0 && !dragging) {
		// nothing moves but the glint is still to come: wait for it
		running = false;
		setTimeout(wake, Math.max(30, (glintAt - (t - t00)) * 1000));
		return;
	}
	raf = requestAnimationFrame(frame);
}

function wake() {
	if (!running && pageShown) {
		running = true;
		last = 0;
		raf = requestAnimationFrame(frame);
	}
}

function touch() {
	dirty = true;
	wake();
}

document.addEventListener('visibilitychange', () => {
	pageShown = !document.hidden;
	if (pageShown) touch();
	else {
		running = false;
		if (raf) cancelAnimationFrame(raf);
		raf = 0;
	}
});

motion.addEventListener('change', (e) => {
	still = e.matches;
	if (still && tr) finishChisel();
	touch();
});

addEventListener('scroll', wake, { passive: true });

/* ---------------------------------------------------------------- input */

tabs.forEach((t, i) => t.addEventListener('click', () => turnTo(i)));

// a page opens on the stone; its back link and Escape close it
for (const d of PAGES) {
	for (const el of d.listIns.el.querySelectorAll('[data-open]')) {
		const a = el.closest('li, .b') && el.closest('li, .b').querySelector('a[data-open][href]');
		if (a && a.getAttribute('href') !== d.hash) continue;
		el.addEventListener('click', (e) => {
			e.preventDefault();
			openPage(d, true);
		});
	}
	for (const a of d.ins.el.querySelectorAll('a.back'))
		a.addEventListener('click', (e) => {
			e.preventDefault();
			backToList();
		});
}
sign.addEventListener('click', () => setLetters(!carved));

for (const btn of document.querySelectorAll('.copy-btn')) {
	btn.addEventListener('click', async () => {
		const codes = [...btn.parentElement.querySelectorAll('code')];
		const text = codes.map((c) => c.textContent).join('\n');
		const said = btn.parentElement.querySelector('.said');
		let ok = false;
		try {
			await navigator.clipboard.writeText(text);
			ok = true;
		} catch {
			const sel = getSelection();
			const r = document.createRange();
			r.setStartBefore(codes[0]);
			r.setEndAfter(codes[codes.length - 1]);
			sel.removeAllRanges();
			sel.addRange(r);
			try {
				ok = document.execCommand('copy');
			} catch {
				ok = false;
			}
		}
		const had = said.textContent;
		if (ok) {
			btn.textContent = 'Copied';
			said.textContent = '';
			setTimeout(() => (btn.textContent = 'Copy'), 1600);
		} else said.textContent = 'Could not copy. The command is selected, copy it from there.';
		// the message moves what is under it: lay the words on the stone again
		if (said.textContent !== had) {
			layout(true);
			touch();
		}
	});
}

document.addEventListener('keydown', (e) => {
	if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
	if (e.key === 'Escape') {
		if (open && front === open.side) {
			e.preventDefault();
			backToList();
		}
		return;
	}
	const onTab = e.target instanceof Element && e.target.getAttribute('role') === 'tab';
	let go = null;
	if (e.key === 'ArrowRight') go = () => turn(1);
	else if (e.key === 'ArrowLeft') go = () => turn(-1);
	else if (onTab && e.key === 'Home') go = () => turnTo(0);
	else if (onTab && e.key === 'End') go = () => turnTo(3);
	if (!go) return;
	e.preventDefault();
	go();
	if (onTab) tabs[front].focus();
});

// a link reached with Tab is brought to the reading line
for (const f of faces)
	f.addEventListener('focusin', (e) => {
		if (!e.target.matches(':focus-visible')) return;
		const b = e.target.closest('.b');
		if (!b) return;
		for (const s of byFace[+f.dataset.i]) {
			const blk = s.blocks.find((x) => x.el === b);
			if (blk) {
				bringIntoView(blk);
				touch();
				return;
			}
		}
	});

// a sideways drag or swipe turns the stone; up and down is the page's own scroll
let dragging = false;
let down = null;
let dragTheta0 = 0;
let lastX = 0;
let lastT = 0;
let velX = 0;
let perPx = 0.003;
let quietClick = 0;

world.addEventListener('pointerdown', (e) => {
	if (e.button !== 0 || dragging) return;
	// a mouse on the words selects them; anywhere else on the stone it turns it
	// (while it spins, a tap anywhere on it catches it)
	if (e.pointerType === 'mouse' && !coasting && e.target instanceof Element && e.target.closest('.b')) return;
	down = { id: e.pointerId, x: e.clientX, y: e.clientY };
	lastX = e.clientX;
	lastT = e.timeStamp;
	velX = 0;
});

world.addEventListener('pointermove', (e) => {
	if (!down || e.pointerId !== down.id) return;
	if (!dragging) {
		const dx = e.clientX - down.x;
		const dy = e.clientY - down.y;
		if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.3) {
			dragging = true;
			dragTheta0 = theta;
			omega = 0;
			coasting = false;
			try {
				world.setPointerCapture(e.pointerId);
			} catch {}
			world.classList.add('grabbing');
			lastX = e.clientX;
			lastT = e.timeStamp;
		} else if (Math.abs(dy) > 10) {
			down = null;
			return;
		}
	}
	if (dragging) {
		const dt = Math.max(1, e.timeStamp - lastT);
		velX = velX * 0.5 + ((e.clientX - lastX) / dt) * 0.5;
		lastX = e.clientX;
		lastT = e.timeStamp;
		theta = dragTheta0 + (e.clientX - down.x) * perPx;
		if (still) target = theta;
		const i = idx(theta);
		if (i !== front) setFront(i, false);
		wake();
	}
});

function release(e) {
	if (!down || e.pointerId !== down.id) return;
	down = null;
	if (!dragging) {
		// a tap while it spins catches it: it stops on the nearest side, and the tap is not a click
		if (coasting) {
			quietClick = e.timeStamp + 350;
			omega = 0;
			target = Math.round(theta / Q) * Q;
			snap();
		}
		return;
	}
	dragging = false;
	world.classList.remove('grabbing');
	quietClick = e.timeStamp + 350;
	// it spins on at the speed it was let go at (a pause before letting go is no flick)
	letGo(e.timeStamp - lastT > 80 ? 0 : Math.max(-SPIN_MAX, Math.min(SPIN_MAX, velX * perPx * 1000)));
}
/** The drag already moved front along as it went, so setFront saw no change: say where it ended. */
function sayIfTurned() {
	const was = idx(Math.round(dragTheta0 / Q) * Q);
	if (front !== was) live.textContent = `${SECTIONS[front]}, side ${front + 1} of 4`;
}
world.addEventListener('pointerup', release);
world.addEventListener('pointercancel', (e) => {
	if (!down || e.pointerId !== down.id) return;
	down = null;
	if (!dragging) return;
	dragging = false;
	world.classList.remove('grabbing');
	target = Math.round(theta / Q) * Q;
	setFront(idx(target), true);
	sayIfTurned();
	settleOn(front);
	touch();
});
// a swipe that ends on a link is not a tap on it
world.addEventListener(
	'click',
	(e) => {
		if (e.timeStamp < quietClick) {
			e.preventDefault();
			e.stopPropagation();
		}
	},
	true,
);

// a sideways swipe on a trackpad turns it too
let wheelSum = 0;
let wheelLock = 0;
addEventListener(
	'wheel',
	(e) => {
		if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.2) return;
		e.preventDefault();
		if (e.timeStamp < wheelLock) return;
		wheelSum += e.deltaX * (e.deltaMode === 1 ? 16 : 1);
		if (Math.abs(wheelSum) > 70) {
			turn(wheelSum > 0 ? 1 : -1);
			wheelSum = 0;
			wheelLock = e.timeStamp + 700;
		}
	},
	{ passive: false },
);

let lastW = 0;
addEventListener('resize', () => {
	const w = innerWidth;
	const h = innerHeight;
	// a phone's (or tablet's) address bar coming and going: only the canvas needs to grow;
	// a desktop window made shorter is laid out again
	if (narrow.matches === phone && (phone || touchOnly.matches) && w === lastW && Math.abs(h - layoutH) < 140) {
		const keep = lastS;
		vh = h;
		sizeCanvas();
		sizePage();
		if (keep > window.scrollY) window.scrollTo(0, Math.min(keep, sMax));
	} else layout();
	lastW = w;
	touch();
});

/* ---------------------------------------------------------------- start */

{
	makeMasks();
	const hash = location.hash;
	open = pageFor(hash);
	if (history.state && history.state.art && !open) history.replaceState(null, '', location.href);
	if (open) {
		open.listIns.el.hidden = true;
		open.listIns.el.inert = true;
		open.ins.el.hidden = false;
		if (!(history.state && history.state.art)) history.replaceState({ art: 1 }, '', open.hash);
	}
	sign.setAttribute('aria-pressed', String(carved));
	sign.title = carved ? 'Plain letters' : 'Cut the letters into the stone';
	const at = open ? open.side : SLUGS.indexOf(hash.slice(1));
	if (at > 0) target = theta = -at * Q;
	front = shown = idx(target);
	lastW = innerWidth;
	layout(true);
	setFront(front, false);
	// the embedded face may arrive after the first layout: measure again then
	if (document.fonts && document.fonts.ready)
		document.fonts.ready.then(() => {
			layout(true);
			touch();
		});
	// it turns into place once on arrival, which also says that it turns
	if (!still) theta = target + 0.2;
	touch();
}
