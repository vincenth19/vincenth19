import { createRenderer } from './renderer.js';

/**
 * The page is one column of words; beside every project, the writing and every
 * job stands a part, drawn in characters on one canvas behind the words.
 *
 *   scroll   the parts are tied to where their words are: an item coming up
 *            into view has its part rise, turn to rest and its shading resolve;
 *            back down, the reverse. Each part's camera height follows where it
 *            is on the screen, so a part low on the screen shows more of its top.
 *   tap      an item (its words or its part) pulls its drawer out towards you,
 *            turned to face you, and opens its details under its words. Again,
 *            elsewhere or Esc pushes it back. One open at a time.
 *   light    follows the pointer or the finger, slowly; on a touch screen left
 *            alone it drifts.
 */

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const touchFirst = matchMedia('(hover: none)');
const phoneQ = matchMedia('(max-width: 720px)');

const canvas = document.getElementById('gl');

const D = 9; // the camera's distance from a part, world units
const MARGIN = 0.4; // the canvas reaches this many windows above and below
const RISE = 0.34; // how far a part rises as it settles, world units
const SETTLE_TURN = 0.6; // and how far it turns
const PULL = 0.9; // how far an open drawer comes towards you
const YAW = -0.24; // the turn every part rests at
const ELEV = 0.5; // the camera's height, as an angle, for a part mid-screen

// half extents; for the book, a page's half width, how far each side rises
// (radians) and half its depth. A project is a deep drawer, a job a shallow
// one, the writing an open book with blank pages.
const SHAPES = {
	drawer: { kind: 0, size: [0.86, 0.27, 0.46] },
	plaque: { kind: 0, size: [0.86, 0.18, 0.42] },
	book: { kind: 1, size: [0.5, 0.32, 0.5] },
};

const items = [...document.querySelectorAll('.item')].map((li, i) => {
	const shape = SHAPES[li.dataset.shape] || SHAPES.drawer;
	const s = shape.size;
	return {
		i,
		li,
		btn: li.querySelector('.row'),
		det: li.querySelector('.det'),
		slot: li.querySelector('.slot'),
		kind: shape.kind,
		size: Float32Array.from(s),
		r: (shape.kind === 1 ? Math.hypot(s[0] * 2 + 0.1, 0.3, s[2] + 0.04) : Math.hypot(s[0], s[1], s[2])) + 0.06,
		// each part rests a little differently, as if set down by hand
		twist: [0.05, -0.04, 0.02, -0.03, 0.04, -0.05, 0.03, -0.02, 0.05][i % 9],
		x: 0,
		y: 0,
		w: 0,
		h: 0,
		p: reduce.matches ? 1 : 0, // settled, 0..1
		pv: 0,
		lift: 0, // pulled out, 0..1
		lv: 0,
		born: 0,
	};
});
items.forEach((it) => (it.li.dataset.i = String(it.i)));

const renderer = createRenderer(
	canvas,
	{ ink: '#c4beb1', low: '#4a463f', accent: '#e2a05a' },
	items.length,
);
if (!renderer) document.documentElement.classList.add('no-gl');

// ---- state -------------------------------------------------------------

let open = -1;
let peek = -1;
let dirty = true;

const geo = {
	dpr: 1,
	cw: 0,
	ch: 0,
	left: 0,
	top: -1e9,
	W: 0,
	H: 0,
	vh: 0,
	lastW: 0,
	row: 70,
	pxu: 60,
};

// the pointer (or finger) the light follows, in window px
const ptr = { x: 0, y: 0, tx: 0, ty: 0, last: -1e9, t: 0 };
function restPointer() {
	ptr.tx = innerWidth * 0.3;
	ptr.ty = innerHeight * 0.22;
}
restPointer();
ptr.x = ptr.tx;
ptr.y = ptr.ty;

// one part's uniforms, reused for every part, every frame
const v = {
	cx: 0, cy: 0, focal: 0, d: D, elev: ELEV,
	obj: new Float32Array(9),
	tx: 0, ty: 0, tz: 0,
	lx: 0, ly: 0, lz: 0,
	kind: 0, size: null, r: 1,
	bright: 1, accent: 0, gamma: 1, gx: 0, gy: 0,
	bx0: 0, by0: 0, bx1: 0, by1: 0,
};

// ---- opening and closing ----------------------------------------------------

function setOpen(i) {
	if (open === i) return;
	open = i;
	for (const it of items) {
		const on = it.i === i;
		it.btn.setAttribute('aria-expanded', String(on));
		it.li.classList.toggle('open', on);
		it.det.inert = !on;
	}
	wake();
}

function setPeek(i) {
	if (peek === i) return;
	if (peek >= 0) items[peek].li.classList.remove('peek');
	peek = i;
	if (i >= 0) items[i].li.classList.add('peek');
	wake();
}

document.addEventListener('click', (e) => {
	const t = e.target;
	if (!(t instanceof Element)) return;
	const hit = t.closest('.row, .slot');
	if (hit) {
		const i = Number(hit.closest('.item').dataset.i);
		setOpen(open === i ? -1 : i);
		return;
	}
	if (open >= 0 && !items[open].li.contains(t)) setOpen(-1);
});
document.addEventListener('keydown', (e) => {
	if (e.key !== 'Escape' || open < 0) return;
	const it = items[open];
	const inside = it.li.contains(document.activeElement);
	setOpen(-1);
	if (inside) it.btn.focus();
});
for (const it of items) {
	for (const el of [it.btn, it.slot]) {
		el.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && setPeek(it.i));
		el.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && setPeek(-1));
	}
	it.btn.addEventListener('focus', () => it.btn.matches(':focus-visible') && setPeek(it.i));
	it.btn.addEventListener('blur', () => peek === it.i && setPeek(-1));
}

// the section in view is marked in the links (they stay in view on a wide
// screen); its top is measured with the slots, compared as you scroll
const jumps = [...document.querySelectorAll('.jump a')];
const sections = jumps.map((a) => document.querySelector(a.getAttribute('href')));
const sectionTop = new Float32Array(sections.length);
let current = -2;
function spy(sy, vh) {
	let i = -1;
	for (let k = 0; k < sections.length; k++) if (sectionTop[k] <= sy + vh * 0.36) i = k;
	if (sy + vh >= document.documentElement.scrollHeight - 4) i = sections.length - 1;
	if (i === current) return;
	current = i;
	jumps.forEach((a, k) => (k === i ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
}

// ---- the light follows the pointer -------------------------------------------

addEventListener(
	'pointermove',
	(e) => {
		if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
		ptr.tx = e.clientX;
		ptr.ty = e.clientY;
		ptr.last = performance.now();
		wake();
	},
	{ passive: true },
);
const onTouch = (e) => {
	const t = e.touches[0];
	if (!t) return;
	ptr.tx = t.clientX;
	ptr.ty = t.clientY;
	ptr.last = performance.now();
	wake();
};
addEventListener('touchstart', onTouch, { passive: true });
addEventListener('touchmove', onTouch, { passive: true });

// ---- fitting the parts to the words --------------------------------------------

/** Where every slot is on the page. Reads the layout, so it runs when the
 * layout changes (a resize, a drawer opening), never per frame. */
function measure() {
	const sx = scrollX;
	const sy = scrollY;
	for (const it of items) {
		const b = it.slot.getBoundingClientRect();
		it.x = b.left + sx;
		it.y = b.top + sy;
		it.w = b.width;
		it.h = b.height;
	}
	geo.row = items[0].btn.getBoundingClientRect().height;
	sections.forEach((el, k) => (sectionTop[k] = el.getBoundingClientRect().top + sy));
	dirty = true;
}

/** Moves the canvas so it covers the window and a margin either side, on a
 * whole number of cells, so the characters stay put on the page. */
function place(sy, force) {
	const vh = geo.vh;
	const hCss = geo.H / geo.dpr;
	if (!force && sy >= geo.top + 0.06 * vh && sy + innerHeight <= geo.top + hCss - 0.06 * vh) return false;
	const step = geo.ch / geo.dpr;
	geo.top = Math.round((sy - MARGIN * vh) / step) * step;
	canvas.style.transform = `translate3d(${geo.left}px,${geo.top}px,0)`;
	return true;
}

function resize() {
	if (!renderer) return;
	measure();
	const dpr = Math.min(2, devicePixelRatio || 1);
	const phone = phoneQ.matches;
	geo.dpr = dpr;
	geo.cw = Math.max(3, Math.round((phone ? 4 : 5) * dpr));
	geo.ch = Math.max(6, Math.round((phone ? 8 : 9) * dpr));
	// a phone's toolbar coming and going changes the window's height by a
	// little: keep the tallest seen, so the canvas is not rebuilt for it
	const sameWidth = Math.abs(innerWidth - geo.lastW) < 1;
	geo.vh = sameWidth ? Math.max(geo.vh, innerHeight) : innerHeight;
	geo.lastW = innerWidth;
	const it0 = items[0];
	const bleed = 30;
	geo.left = Math.floor((it0.x - bleed) * dpr) / dpr;
	const W = Math.ceil(((it0.w + 2 * bleed) * dpr) / geo.cw) * geo.cw;
	const H = Math.ceil((geo.vh * (1 + 2 * MARGIN) * dpr) / geo.ch) * geo.ch;
	geo.W = W;
	geo.H = H;
	renderer.resize(W, H, geo.cw, geo.ch);
	canvas.style.width = `${W / dpr}px`;
	canvas.style.height = `${H / dpr}px`;
	// a drawer at rest is about 1.9 wide and 0.92 tall on screen, in world
	// units: as big as fits the slot, with air above and below
	geo.pxu = Math.min((it0.w * 0.8) / 1.9, (geo.row * 0.6) / 0.92);
	place(scrollY, true);
	wake();
}

if (renderer) {
	new ResizeObserver(() => {
		measure();
		wake();
	}).observe(document.body);
	addEventListener('resize', resize);
	document.fonts?.ready.then(resize);
	resize();
	// on arrival, the parts in view settle one after another
	const t0 = performance.now() + 120;
	let k = 0;
	for (const it of items) {
		const y = it.y + it.h / 2 - scrollY;
		if (y > -it.h && y < innerHeight) it.born = t0 + 90 * k++;
	}
}

// ---- motion ----------------------------------------------------------------

/** A critically damped spring towards `to`; returns whether it still moves. */
function spring(it, key, vel, to, w, dt) {
	const x = it[key] - to;
	const vv = it[vel];
	const e = Math.exp(-w * dt);
	const nx = (x + (vv + w * x) * dt) * e;
	const nv = (vv - w * (vv + w * x) * dt) * e;
	if (Math.abs(nx) < 5e-4 && Math.abs(nv) < 5e-3) {
		it[key] = to;
		it[vel] = 0;
		return false;
	}
	it[key] = to + nx;
	it[vel] = nv;
	return true;
}

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (x) => x * x * (3 - 2 * x);

let raf = 0;
let last = 0;
let lastDraw = 0;
let lastSy = -1;
let visible = !document.hidden;

function frame(now) {
	raf = 0;
	if (!visible || !renderer) return;
	const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
	last = now;
	const still = reduce.matches;
	const sy = scrollY;
	const vh = innerHeight;
	let busy = false;
	let moved = place(sy, false);
	if (sy !== lastSy) {
		moved = true;
		lastSy = sy;
		spy(sy, vh);
	}

	// the light: towards the pointer; on a touch screen left alone, a slow drift
	let drifting = false;
	if (!still) {
		ptr.t += dt;
		if (touchFirst.matches && now - ptr.last > 2600) {
			drifting = true;
			ptr.tx = innerWidth * (0.32 + 0.2 * Math.sin(ptr.t / 7.1));
			ptr.ty = vh * (0.45 + 0.3 * Math.sin(ptr.t / 10.3 + 1.1));
		}
		const k = 1 - Math.exp(-dt / (drifting ? 1.2 : 0.5));
		ptr.x += (ptr.tx - ptr.x) * k;
		ptr.y += (ptr.ty - ptr.y) * k;
		if (Math.abs(ptr.tx - ptr.x) + Math.abs(ptr.ty - ptr.y) > 0.5) busy = true;
	}

	for (const it of items) {
		// settled once its row is well up into the window
		const cy = it.y + geo.row / 2 - sy;
		let to = 1;
		if (!still && now < it.born) {
			to = 0;
			busy = true;
		} else if (!still) to = clamp((vh * 1.02 - cy) / (vh * 0.2), 0, 1);
		if (still) {
			it.p = to;
			it.pv = 0;
		} else if (spring(it, 'p', 'pv', to, 9, dt)) busy = true;

		const lt = open === it.i ? 1 : peek === it.i ? 0.14 : 0;
		if (still) {
			it.lift = lt;
			it.lv = 0;
		} else if (spring(it, 'lift', 'lv', lt, 10, dt)) busy = true;
	}

	// the drift alone moves the light a fraction of a cell a frame: 12 frames a
	// second is plenty for it; anything you set moving gets every frame
	if (dirty || moved || busy || (drifting && now - lastDraw > 80)) {
		draw(sy, vh);
		lastDraw = now;
		dirty = false;
	}
	if (busy || drifting) raf = requestAnimationFrame(frame);
	else last = 0;
}

function draw(sy, vh) {
	const still = reduce.matches;
	const dpr = geo.dpr;
	const hCss = geo.H / dpr;
	const focal = geo.pxu * dpr * D;
	v.focal = focal;
	// the cell grid's place on the page, so the dither stays put as the
	// canvas moves along
	v.gx = Math.round((geo.left * dpr) / geo.cw);
	v.gy = -Math.round((geo.top * dpr + geo.H) / geo.ch);
	renderer.begin();
	for (const it of items) {
		const e = smooth(clamp(it.p, 0, 1));
		const lift = clamp(it.lift, 0, 1.2);
		const pxu = geo.pxu;
		// the middle of its slot, level with its name, on the canvas, css px
		const cxCss = it.x + it.w / 2 - geo.left;
		const cyCss = it.y + it.h / 2 - geo.top;
		const reach = it.r * pxu * 1.35 + 12;
		if (cyCss + reach < 0 || cyCss - reach > hCss) continue;
		if (e < 0.002) continue;

		// the camera rises for a part low on the screen, as your eye would
		const onScreen = (it.y + it.h / 2 - sy) / vh;
		// the open book lies square to you and is seen more from above, so
		// its spine and the bow of its pages read
		const book = it.kind === 1;
		const up = book ? 0.3 : 0;
		let elev = up + (still ? ELEV : ELEV + 0.26 * clamp(onScreen - 0.42, -0.55, 0.6));
		const lf = Math.min(1, lift);
		elev += (0.36 + up - elev) * lf;
		const yaw = ((book ? 0 : YAW) + it.twist + (1 - e) * SETTLE_TURN) * (1 - lf);
		const cyw = Math.cos(yaw);
		const syw = Math.sin(yaw);
		// world -> object: turn back (column-major)
		const o = v.obj;
		o[0] = cyw; o[1] = 0; o[2] = syw;
		o[3] = 0; o[4] = 1; o[5] = 0;
		o[6] = -syw; o[7] = 0; o[8] = cyw;

		v.tx = 0;
		v.ty = -(1 - e) * RISE;
		v.tz = lift * PULL;
		v.cx = cxCss * dpr;
		v.cy = (hCss - cyCss) * dpr;
		v.elev = elev;
		v.kind = it.kind;
		v.size = it.size;
		v.r = it.r;

		// the light leans towards the pointer, seen from this part
		let lx = -0.3;
		let ly = 1;
		let lz = 0.36;
		if (!still) {
			const px = clamp((ptr.x - (it.x + it.w / 2 - scrollX)) / vh, -0.9, 0.9);
			const py = clamp((it.y + it.h / 2 - sy - ptr.y) / vh, -0.9, 0.9);
			lx += 0.75 * px;
			ly += 0.6 * py;
		}
		const ln = 1 / Math.hypot(lx, ly, lz);
		v.lx = lx * ln;
		v.ly = ly * ln;
		v.lz = lz * ln;

		v.bright = 0.08 + 0.92 * e;
		v.accent = open === it.i ? Math.min(1, lift * 1.4) : 0;

		// its box: the bounding sphere, projected generously
		const rPx = (it.r * focal) / (D - it.r - PULL) + 2 * geo.cw;
		const cyPx = v.cy + v.ty * pxu * dpr - 0.1 * pxu * dpr;
		v.bx0 = v.cx - rPx;
		v.bx1 = v.cx + rPx;
		v.by0 = cyPx - rPx;
		v.by1 = cyPx + rPx;
		renderer.part(v);
	}
	renderer.present();
}

function wake() {
	dirty = true;
	if (!raf && visible && renderer) raf = requestAnimationFrame(frame);
}

addEventListener('scroll', () => {
	if (!raf && visible && renderer) raf = requestAnimationFrame(frame);
}, { passive: true });
document.addEventListener('visibilitychange', () => {
	visible = !document.hidden;
	if (!visible && raf) {
		cancelAnimationFrame(raf);
		raf = 0;
	}
	last = 0;
	if (visible) wake();
});
reduce.addEventListener('change', () => {
	if (reduce.matches) restPointer();
	wake();
});
wake();
