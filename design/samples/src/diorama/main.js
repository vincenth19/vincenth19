// Sample 4 · Diorama. A still, flat picture of the sea at blue hour between two black
// letterbox bars, and one real object lying across it: an open notebook, bigger than
// the band, its head and foot laid over the bars. The notebook is the site. Its pages
// are HTML on WebGL paper; a page turns as a sheet of paper would: it bends where you
// hold it, follows your hand, and falls over with its own weight when you let go.

import { sections } from './content.js';
import { page } from './pages.js';
import { picture } from './backdrop.js';
import { createBook } from './book.js';
import { createCurl, solveCurl, curlPoint, DROOP } from './curl.js';
import { drawInk } from './ink.js';
import fontNormal from './font-normal.js';
import fontItalic from './font-italic.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const $ = (s) => document.querySelector(s);
const root = document.documentElement;
const stage = $('#stage');
const band = $('.band');
const layers = { sky: $('.band .sky'), land: $('.band .land'), sea: $('.band .sea') };
const baseCv = $('#base');
const overCv = $('#over');
const pagesEl = $('#pages');
const nav = $('.nav');
const live = $('#live');
const edges = { next: $('.edge.next'), prev: $('.edge.prev') };
const N = sections.length;

// one typeface, embedded: Newsreader, roman and italic
try {
	for (const [src, style] of [
		[fontNormal, 'normal'],
		[fontItalic, 'italic'],
	]) {
		const ff = new FontFace('Newsreader', `url(${src})`, { weight: '200 800', style });
		document.fonts.add(ff);
		ff.load().catch(() => {});
	}
} catch {}

// ---- WebGL: the book under the pages, the turning sheet over them ----

let book = null;
let curl = null;
try {
	book = createBook(baseCv);
	curl = book && createCurl(overCv);
} catch (e) {
	book = curl = null;
}
const GL = !!(book && curl);
if (!GL) root.classList.add('nogl');

// ---- the pages ----

let mode = '';
const els = []; // els[i] = { l, r }
function buildPages(m) {
	pagesEl.innerHTML = sections
		.map(
			(s, i) =>
				`<article class="sec" aria-labelledby="h-${s.id}">` +
				`<div class="page l" data-i="${i}">${page(i, 'l', m)}</div>` +
				`<div class="page r" data-i="${i}">${page(i, 'r', m)}</div>` +
				`</article>`,
		)
		.join('');
	els.length = 0;
	for (const a of pagesEl.querySelectorAll('.sec')) els.push({ l: a.querySelector('.page.l'), r: a.querySelector('.page.r') });
}
const pageEl = (i, side) => els[i][side > 0 ? 'r' : 'l'];
function show(el, on) {
	el.classList.toggle('on', on);
	el.inert = !on;
}

// ---- the nav: plain words in the lower bar ----

nav.innerHTML = sections.map((s, i) => `<button type="button" data-i="${i}" aria-controls="pages">${s.title}</button>`).join('');
const navBtns = [...nav.querySelectorAll('button')];
nav.addEventListener('click', (e) => {
	const b = e.target.closest('button');
	if (b) turnTo(+b.dataset.i);
});

let cur = 0;
function markCurrent() {
	navBtns.forEach((b, j) => b.setAttribute('aria-current', j === cur ? 'true' : 'false'));
	edges.next.disabled = cur >= N - 1;
	edges.prev.disabled = cur <= 0;
	edges.next.setAttribute('aria-label', cur < N - 1 ? `Next page: ${sections[cur + 1].title}` : 'Next page');
	edges.prev.setAttribute('aria-label', cur > 0 ? `Previous page: ${sections[cur - 1].title}` : 'Previous page');
	try {
		history.replaceState(null, '', `#${sections[cur].id}`);
	} catch {}
}

// ---- layout ----

const L = {
	paper: [0.914, 0.894, 0.847], // #e9e4d8
	cloth: [0.084, 0.083, 0.088], // a graphite book cloth, darker than the sea and lighter than the bars
	sheets: 18,
	gut: [6, 36, 4, 7],
	mask: [0, 0, 0, 0],
};
const cam = { x: 0, y: 0, tx: 0, ty: 0, y0: 0 };
let layoutVersion = 0;

function layout() {
	const vw = root.clientWidth;
	const vh = root.clientHeight;
	if (!vw || !vh) return;
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	const single = vw < 760 || vw / vh < 1.0 || vh < 480;
	let W, H, spineS, topS, f, o, Tp, mastZone, navZone;
	if (!single) {
		f = 10;
		o = 8;
		Tp = 18;
		mastZone = vh < 700 ? 50 : 58;
		navZone = vh < 700 ? 54 : 62;
		const avail = vh - mastZone - navZone - 2 * (f + o) - 6;
		H = Math.min(Math.round(avail * 0.9), 860);
		W = Math.round(H * 0.72);
		const maxW = Math.floor((vw - 2 * Math.max(84, vw * 0.075) - 2 * (f + o)) / 2);
		if (W > maxW) {
			W = maxW;
			H = Math.round(W / 0.72);
		}
		spineS = Math.round(vw / 2);
		topS = Math.round(mastZone + f + o + (avail - H) / 2);
		L.gut = [6, 36, 4, 7];
	} else {
		f = 6;
		o = 4;
		Tp = 12;
		mastZone = 70;
		navZone = 78;
		const avail = vh - mastZone - navZone - 2 * (f + o) - 4;
		if (vw < 560) {
			spineS = 24;
			W = vw - spineS - f - o - 34; // leave a strip of the picture showing beside the book
		} else {
			W = Math.min(vw - 2 * 64, 540);
			spineS = Math.round((vw - W) / 2);
		}
		H = Math.max(200, Math.min(avail, Math.round(W / 0.56)));
		topS = Math.round(mastZone + f + o + Math.max(0, (avail - H) / 2));
		L.gut = [4, 22, 3, 5];
	}
	// the letterbox: a wide frame the notebook is bigger than; it lies over both bars
	let barT, barB;
	if (!single) {
		const bandH = Math.min(vh - 2 * 64, Math.round(vw / 2.39));
		barT = barB = Math.floor((vh - bandH) / 2);
	}
	// how far the book reaches past the band into each bar: far enough to read at a glance
	const over = Math.round(single ? Math.max(40, Math.min(64, vh * 0.07)) : Math.max(44, Math.min(84, vh * 0.085)));
	const outerTop = topS - f - o;
	const outerBot = topS + H + f + o;
	if (single) {
		barT = outerTop + over;
		barB = vh - outerBot + over;
	} else {
		barT = Math.max(barT, outerTop + over);
		barB = Math.max(barB, vh - outerBot + over);
	}

	Object.assign(L, {
		vw,
		vh,
		dpr,
		single,
		W,
		H,
		f,
		o,
		Tp,
		tb: 3,
		lift: single ? 14 : 22,
		spineS,
		topS,
		spine: spineS - vw / 2,
		bottom: vh / 2 - (topS + H),
		D: 1.95 * Math.max(vh, 640),
		mask: [spineS - W - f, topS - f, spineS + W + f, topS + H + f],
		topLimit: single ? mastZone - 6 : Math.round(mastZone * 0.78),
		botLimit: single ? vh - navZone + 2 : vh - Math.round(navZone * 0.8),
	});
	cam.y0 = -0.12 * vh;
	cam.y = cam.ty = cam.y0;
	cam.x = cam.tx = 0;

	const s = root.style;
	s.setProperty('--W', `${W}px`);
	s.setProperty('--H', `${H}px`);
	s.setProperty('--spine', `${spineS}px`);
	s.setProperty('--top', `${topS}px`);
	s.setProperty('--barT', `${barT}px`);
	s.setProperty('--barB', `${barB}px`);
	s.setProperty('--mastZ', `${mastZone}px`);
	s.setProperty('--navZ', `${navZone}px`);
	// type and margins grow a little with the page
	const fs = single ? Math.max(14, Math.min(16, W * 0.043)) : Math.max(14, Math.min(17, W * 0.0285));
	s.setProperty('--fs', `${fs.toFixed(2)}px`);
	s.setProperty('--pi', `${Math.round(single ? 30 : W * 0.13)}px`);
	s.setProperty('--po', `${Math.round(single ? 24 : W * 0.11)}px`);
	s.setProperty('--pt', `${Math.round(single ? 34 : H * 0.085)}px`);
	s.setProperty('--pb', `${Math.round(single ? 30 : H * 0.085)}px`);
	s.setProperty('--sink', `${Math.round(H * 0.2)}px`);

	// the edges you can take hold of
	const set = (el, x, y, w, h) => Object.assign(el.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px`, width: `${Math.round(w)}px`, height: `${Math.round(h)}px` });
	if (!single) {
		const zone = Math.round(W * 0.09);
		set(edges.next, spineS + W - zone, topS, zone + f + o + 10, H);
		set(edges.prev, spineS - W - f - o - 10, topS, zone + f + o + 10, H);
	} else {
		const h = 96;
		set(edges.next, spineS + W - 44, topS + H - h, 44 + f + o + 6, h);
		set(edges.prev, Math.max(0, spineS - W), topS + H - h, Math.min(spineS, W) + 26, h);
	}

	// the picture
	const bw = vw;
	const bh = vh - barT - barB;
	const pic = picture(bw, bh, single);
	layers.sky.innerHTML = pic.sky;
	layers.land.innerHTML = pic.land;
	layers.sea.innerHTML = pic.sea;

	const m = single ? 'single' : 'spread';
	if (m !== mode) {
		mode = m;
		buildPages(m);
		for (let i = 0; i < N; i++) {
			show(els[i].l, i === cur);
			show(els[i].r, i === cur);
		}
	}
	layoutVersion++;
	if (GL) {
		curl.forget();
		for (const cv of [baseCv, overCv]) {
			const w = Math.round(vw * dpr);
			const h = Math.round(vh * dpr);
			if (cv.width !== w) cv.width = w;
			if (cv.height !== h) cv.height = h;
		}
		book.build(L);
		book.render(cam.x, cam.y);
		placeBackdrop();
		soon(preload);
	}
}

function placeBackdrop() {
	const dx = cam.x;
	const dy = -(cam.y - cam.y0);
	layers.sky.style.transform = `translate3d(${dx.toFixed(2)}px,${dy.toFixed(2)}px,0)`;
	layers.land.style.transform = `translate3d(${(dx * 0.88).toFixed(2)}px,${(dy * 0.88).toFixed(2)}px,0)`;
	layers.sea.style.transform = `translate3d(${(dx * 0.74).toFixed(2)}px,${(dy * 0.74).toFixed(2)}px,0)`;
}

// ---- ink for the sheets in the air ----

const scratch = document.createElement('canvas');
function inkFor(i, side) {
	const key = `${layoutVersion}:${i}:${side}`;
	if (curl.has(key)) return curl.upload(key);
	const el = pageEl(i, side);
	return drawInk(el, scratch, L.dpr) ? curl.upload(key, scratch) : curl.blank;
}
function preload() {
	if (!GL || turn.on) return;
	if (cur < N - 1) {
		inkFor(cur, 1);
		inkFor(cur + 1, -1);
	}
	if (cur > 0) {
		inkFor(cur, -1);
		inkFor(cur - 1, 1);
	}
}
const soon = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 600 }) : setTimeout(fn, 120));

// ---- the turning sheet ----

const turn = {
	on: false,
	phase: '', // 'peek' (the mouse is over an edge), 'drag', 'fly'
	auto: false,
	side: 1,
	from: 0,
	to: 0,
	C: { u: 0, v: 0 }, // the point held, on the sheet's outer edge (page coordinates)
	T: { u: 0, v: 0 }, // where it is held
	base: { u: 0, v: 0 },
	vel: { u: 0, v: 0 },
	peek: { u: 0, v: 0 }, // where a peek is heading
	th: 0,
	om: 0,
	dest: 0,
	th0: 0,
	e0: 0,
	bounced: 0,
	c: { Au: 0, Av: 0, Nu: 1, Nv: 0, R: 0, beta: Math.PI, p: 0 },
	sheet: { side: 1, c: null, front: null, back: null, seedF: 1, seedB: 2 },
};
turn.sheet.c = turn.c;
let pending = -1;

function begin(side, to, phase, Cv, T0u) {
	const from = cur;
	turn.on = true;
	turn.phase = phase;
	turn.auto = false;
	turn.side = side;
	turn.from = from;
	turn.to = to;
	turn.C.u = L.W;
	turn.C.v = Cv;
	turn.T.u = T0u == null ? L.W : T0u;
	turn.T.v = Cv;
	turn.vel.u = turn.vel.v = 0;
	turn.bounced = 0;
	const sh = turn.sheet;
	sh.side = side;
	sh.front = inkFor(from, side);
	sh.back = inkFor(to, -side);
	sh.seedF = side > 0 ? 1 : 2;
	sh.seedB = side > 0 ? 2 : 1;
	draw();
	stage.classList.add('turning');
	show(pageEl(from, side), false);
	show(pageEl(to, side), true);
	wake();
}

function retarget(to) {
	if (to === turn.to) return;
	show(pageEl(turn.to, turn.side), false);
	turn.to = to;
	turn.sheet.back = inkFor(to, -turn.side);
	show(pageEl(to, turn.side), true);
}

// The sheet may lift and lean, but never into the bars' words: if it would, the roll
// and the lift are eased (as much as needed, found by halving) until it fits.
const OUTLINE = (() => {
	const pts = [];
	for (let i = 0; i <= 10; i++) pts.push([i / 10, 1], [i / 10, 0]);
	for (let j = 1; j < 6; j++) pts.push([1, j / 6]);
	return pts;
})();
const pt = { u: 0, v: 0, z: 0 };
function fits() {
	const c = turn.c;
	const R2 = L.W * DROOP;
	for (const [s, t] of OUTLINE) {
		curlPoint(c, R2, L.gut, s * L.W, t * L.H, pt);
		const y = L.bottom + pt.v;
		const sy = L.vh / 2 - (cam.y + (y - cam.y) * (L.D / (L.D - pt.z)));
		if (sy < L.topLimit || sy > L.botLimit) return false;
	}
	return true;
}
const held = { u: 0, v: 0 };
function solveFit(k) {
	turn.T.u = held.u;
	turn.T.v = turn.C.v + (held.v - turn.C.v) * (0.35 + 0.65 * k);
	solveCurl(turn.C, turn.T, L.W, L.H, turn.c, k);
}
function draw() {
	held.u = turn.T.u;
	held.v = turn.T.v;
	solveFit(1);
	if (!fits()) {
		let lo = 0;
		let hi = 1;
		for (let i = 0; i < 8; i++) {
			const m = (lo + hi) / 2;
			solveFit(m);
			if (fits()) lo = m;
			else hi = m;
		}
		solveFit(lo);
	}
	if (turn.phase !== 'peek') {
		// keep the hand's own position for the next move (the eased one is only what is drawn)
		turn.T.u = held.u;
		turn.T.v = held.v;
	}
	curl.render(L, turn.sheet, cam.x, cam.y);
}

function land(done) {
	const { side, from, to } = turn;
	if (done) {
		show(pageEl(from, -side), false);
		show(pageEl(to, -side), true);
		const had = document.activeElement && pagesEl.contains(document.activeElement);
		cur = to;
		markCurrent();
		live.textContent = sections[cur].title;
		if (had) focusHeading();
	} else {
		show(pageEl(from, side), true);
		show(pageEl(to, side), false);
	}
	turn.on = false;
	turn.phase = '';
	stage.classList.remove('turning');
	curl.clear();
	if (pending >= 0 && pending !== cur) {
		const p = pending;
		pending = -1;
		turnTo(p);
	} else {
		pending = -1;
		soon(preload);
	}
}

function focusHeading() {
	const h = document.getElementById(`h-${sections[cur].id}`);
	if (h) {
		h.tabIndex = -1;
		h.focus({ preventScroll: true });
	}
}

/** Let the sheet go: it falls on, or back, under its own weight. */
function release(dest, push) {
	turn.phase = 'fly';
	turn.dest = dest;
	const W = L.W;
	turn.th = Math.acos(Math.max(-1, Math.min(1, turn.T.u / W)));
	turn.th0 = turn.th;
	const s = Math.max(Math.sin(turn.th), 0.3);
	turn.om = Math.max(-4.5, Math.min(4.5, -turn.vel.u / (W * s)));
	if (push) turn.om = Math.max(turn.om, push);
	turn.e0 = turn.T.v - turn.C.v;
	wake();
}

// the weight of a page, a little air under it, and how much it gives back when it lands
const GRAV = 9;
const HAND = 14;
const AIR = 2.3;
const STEP = 1 / 240;

function fly(dt) {
	let t = dt;
	while (t > 0) {
		const h = Math.min(STEP, t);
		t -= h;
		const toEnd = turn.dest > 1;
		let a = -GRAV * Math.cos(turn.th) - AIR * turn.om;
		// a hand (or a flick) carries the page up past upright; after that it falls by itself
		if (toEnd ? turn.th < 1.75 : turn.th > 1.39) a += toEnd ? HAND : -HAND;
		turn.om += a * h;
		turn.th += turn.om * h;
		if (turn.th >= Math.PI) {
			turn.th = Math.PI;
			if (turn.om > 0.5 && turn.bounced < 2) {
				turn.om = -turn.om * 0.16;
				turn.bounced++;
			} else if (toEnd) return true;
			else turn.om = Math.min(turn.om, 0);
		}
		if (turn.th <= 0) {
			turn.th = 0;
			if (turn.om < -0.5 && turn.bounced < 2) {
				turn.om = -turn.om * 0.16;
				turn.bounced++;
			} else if (!toEnd) return true;
			else turn.om = Math.max(turn.om, 0);
		}
	}
	const W = L.W;
	turn.T.u = W * Math.cos(turn.th);
	let e;
	if (turn.auto) e = L.H * 0.17 * Math.sin(turn.th);
	else {
		const span = turn.dest > 1 ? Math.PI - turn.th0 : turn.th0;
		const left = turn.dest > 1 ? Math.PI - turn.th : turn.th;
		e = turn.e0 * Math.pow(Math.max(0, Math.min(1, span > 1e-3 ? left / span : 0)), 1.3);
	}
	turn.T.v = turn.C.v + e;
	return false;
}

function stepTurn(dt) {
	if (turn.phase === 'peek') {
		const k = 1 - Math.exp(-dt / 0.14);
		turn.T.u += (turn.peek.u - turn.T.u) * k;
		turn.T.v += (turn.peek.v - turn.T.v) * k;
	} else if (turn.phase === 'fly') {
		if (fly(dt)) {
			land(turn.dest > 1);
			return;
		}
	}
	draw();
}

/** Turn to section i: the same sheet and the same physics, carried by an unseen hand. */
function turnTo(i) {
	if (i < 0 || i >= N) return;
	if (turn.on) {
		if (turn.phase === 'peek' && Math.sign(i - turn.from) === turn.side && i !== turn.from) {
			retarget(i);
			turn.auto = false;
			release(Math.PI, 2.4);
			return;
		}
		if (i !== turn.to || turn.phase !== 'fly') pending = i;
		return;
	}
	if (i === cur) return;
	if (!GL || reduce.matches) {
		fade(i);
		return;
	}
	const side = i > cur ? 1 : -1;
	const Cv = Math.round(L.H * 0.14);
	let T0 = L.W;
	if (L.single && side < 0) T0 = Math.min(L.W, L.spineS + 8); // the left page is off screen: start where it shows
	begin(side, i, 'fly', Cv, T0);
	turn.auto = true;
	turn.dest = Math.PI;
	turn.th = turn.th0 = Math.acos(Math.max(-1, Math.min(1, T0 / L.W)));
	turn.om = turn.th > 0.5 ? 2.6 : 1.6;
	turn.e0 = 0;
}

/** Reduced motion, or no WebGL: the pages change with a short cross-fade. */
function fade(i) {
	for (const side of [-1, 1]) {
		show(pageEl(cur, side), false);
		show(pageEl(i, side), true);
	}
	const had = document.activeElement && pagesEl.contains(document.activeElement);
	cur = i;
	markCurrent();
	live.textContent = sections[cur].title;
	if (had) focusHeading();
}

// ---- the loop: only runs while something moves ----

let raf = 0;
let last = 0;
function wake() {
	if (!raf && !document.hidden) {
		last = performance.now();
		raf = requestAnimationFrame(frame);
	}
}
function frame(now) {
	raf = 0;
	const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
	last = now;
	let again = false;
	if (GL && stepCam(dt)) {
		book.render(cam.x, cam.y);
		placeBackdrop();
		again = true;
	}
	if (turn.on) {
		stepTurn(dt);
		again = again || turn.on;
	}
	if (again) raf = requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => {
	if (document.hidden) {
		cancelAnimationFrame(raf);
		raf = 0;
	} else wake();
});

function stepCam(dt) {
	const dx = cam.tx - cam.x;
	const dy = cam.ty - cam.y;
	if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) return false;
	const k = 1 - Math.exp(-dt / 0.5);
	cam.x += dx * k;
	cam.y += dy * k;
	return true;
}

// ---- the mouse: the eye drifts a little with it, and an edge lifts when you near it ----

function local(side, x, y) {
	// screen px to the page coordinates of the sheet on `side`
	return { u: side > 0 ? x - L.spineS : L.spineS - x, v: L.topS + L.H - y };
}

addEventListener('pointermove', (e) => {
	if (e.pointerType !== 'mouse' || reduce.matches || !GL || L.single) return;
	cam.tx = ((e.clientX / L.vw) * 2 - 1) * 22;
	cam.ty = cam.y0 - ((e.clientY / L.vh) * 2 - 1) * 14;
	wake();
});
document.documentElement.addEventListener('pointerleave', () => {
	cam.tx = 0;
	cam.ty = cam.y0;
	wake();
});

function peekTarget(side, y) {
	const v = Math.max(0, Math.min(L.H, L.topS + L.H - y));
	turn.C.v = v;
	const amt = Math.min(58, L.W * 0.1);
	turn.peek.u = L.W - amt;
	turn.peek.v = v + (L.H / 2 - v) * 0.1;
}

for (const [key, side] of [
	['next', 1],
	['prev', -1],
]) {
	const el = edges[key];
	const dir = side;
	el.addEventListener('pointerenter', (e) => {
		if (e.pointerType !== 'mouse' || reduce.matches || !GL || drag.id != null) return;
		const to = cur + dir;
		if (to < 0 || to >= N || turn.on) return;
		begin(side, to, 'peek', 0);
		peekTarget(side, e.clientY);
		turn.T.v = turn.C.v;
	});
	el.addEventListener('pointermove', (e) => {
		if (e.pointerType !== 'mouse' || !turn.on || turn.phase !== 'peek' || turn.side !== side) return;
		peekTarget(side, e.clientY);
		wake();
	});
	el.addEventListener('pointerleave', (e) => {
		if (e.pointerType !== 'mouse' || drag.id != null) return;
		if (turn.on && turn.phase === 'peek' && turn.side === side) release(0);
	});
	el.addEventListener('click', (e) => {
		if (drag.swallow) {
			drag.swallow = false;
			return;
		}
		turnTo(cur + dir);
	});
}

// ---- holding a page: a mouse on an edge, or a finger anywhere on the page ----

const drag = { id: null, side: 0, x0: 0, y0: 0, lx: 0, ly: 0, lt: 0, started: false, swallow: false, kind: '' };

function onDown(e) {
	if (!GL && e.pointerType === 'mouse') return;
	if (reduce.matches && e.pointerType === 'mouse') return;
	if (e.button !== 0 || drag.id != null) return;
	const onEdge = e.target.closest('.edge');
	if (e.pointerType === 'mouse' && !onEdge) return;
	drag.id = e.pointerId;
	drag.kind = e.pointerType;
	drag.side = onEdge ? (onEdge === edges.next ? 1 : -1) : 0;
	drag.x0 = drag.lx = e.clientX;
	drag.y0 = drag.ly = e.clientY;
	drag.lt = e.timeStamp;
	drag.started = false;
	drag.swallow = false;
}

function startDrag(side, x, y) {
	const to = cur + side;
	if (to < 0 || to >= N) return false;
	if (turn.on) {
		// take hold of a page that is already lifting, on this side
		if (turn.side !== side || turn.from !== cur) return false;
		if (turn.phase === 'fly' && turn.dest > 1) return false;
		turn.phase = 'drag';
		turn.auto = false;
	} else {
		const p = local(side, x, y);
		const Cv = Math.max(0, Math.min(L.H, p.v));
		let T0 = L.W;
		// a page whose edge is off screen (a phone, going back) comes in under the finger
		const edgeX = side > 0 ? L.spineS + L.W : L.spineS - L.W;
		if (edgeX < -8) T0 = Math.min(L.W, L.spineS + 8);
		if (edgeX > L.vw + 8) T0 = Math.min(L.W, L.vw + 8 - L.spineS);
		begin(side, to, 'drag', Cv, T0);
	}
	turn.base.u = turn.T.u;
	turn.base.v = turn.T.v;
	drag.x0 = x;
	drag.y0 = y;
	return true;
}

function onMove(e) {
	if (e.pointerId !== drag.id) return;
	const x = e.clientX;
	const y = e.clientY;
	if (!drag.started) {
		const dx = x - drag.x0;
		const dy = y - drag.y0;
		if (drag.kind === 'mouse') {
			if (Math.hypot(dx, dy) < 4) return;
		} else {
			if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) {
				if (Math.abs(dy) > 14) drag.id = null; // a scroll, not a turn
				return;
			}
		}
		const side = drag.kind === 'mouse' ? drag.side : dx < 0 ? 1 : -1;
		if (reduce.matches) {
			drag.id = null;
			drag.swallow = true;
			turnTo(cur + side);
			return;
		}
		if (!startDrag(side, x, y)) {
			drag.id = null;
			return;
		}
		drag.started = true;
		drag.swallow = true;
		try {
			e.target.setPointerCapture?.(e.pointerId);
		} catch {}
		root.classList.add('holding');
	}
	const s = turn.side;
	const du = (x - drag.x0) * s;
	// the hand's height steers the fold, gently: it tilts the roll, it cannot throw the sheet off the book
	const lim = L.H * 0.16;
	const dv = lim * Math.tanh((-(y - drag.y0) * 0.7) / lim);
	turn.T.u = turn.base.u + du;
	turn.T.v = turn.base.v + dv;
	const dt = Math.max(1, e.timeStamp - drag.lt) / 1000;
	const k = 0.4;
	turn.vel.u += (((x - drag.lx) * s) / dt - turn.vel.u) * k;
	turn.vel.v += ((-(y - drag.ly)) / dt - turn.vel.v) * k;
	drag.lx = x;
	drag.ly = y;
	drag.lt = e.timeStamp;
	wake();
	if (e.cancelable && drag.kind !== 'mouse') e.preventDefault();
}

function onUp(e) {
	if (e.pointerId !== drag.id) return;
	drag.id = null;
	root.classList.remove('holding');
	if (!drag.started || !turn.on || turn.phase !== 'drag') return;
	// a stale velocity (the hand stopped before letting go) counts for little
	if (e.timeStamp - drag.lt > 80) turn.vel.u *= 0.2;
	const W = L.W;
	const past = turn.T.u < W * 0.45;
	const go = past ? turn.vel.u < 450 : turn.vel.u < -320;
	release(go ? Math.PI : 0);
}

addEventListener('pointerdown', onDown, true);
addEventListener('pointermove', onMove, { passive: false });
addEventListener('pointerup', onUp);
addEventListener('pointercancel', (e) => {
	if (e.pointerId !== drag.id) return;
	drag.id = null;
	root.classList.remove('holding');
	if (turn.on && turn.phase === 'drag') release(0);
});

// ---- keys ----

addEventListener('keydown', (e) => {
	if (e.altKey || e.ctrlKey || e.metaKey) return;
	const t = e.target;
	if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
	let to = -1;
	if (e.key === 'ArrowRight' || e.key === 'PageDown') to = cur + 1;
	else if (e.key === 'ArrowLeft' || e.key === 'PageUp') to = cur - 1;
	else if (e.key === 'Home') to = 0;
	else if (e.key === 'End') to = N - 1;
	else return;
	e.preventDefault();
	if (turn.on && pending >= 0) to = Math.max(0, Math.min(N - 1, pending + (to - cur)));
	turnTo(Math.max(0, Math.min(N - 1, to)));
});

addEventListener('hashchange', () => {
	const i = sections.findIndex((s) => `#${s.id}` === location.hash);
	if (i >= 0 && i !== cur) turnTo(i);
});

reduce.addEventListener?.('change', () => {
	cam.tx = 0;
	cam.ty = cam.y0;
	wake();
});

// ---- start ----

function hint() {
	// once, a moment after arriving: the corner of the page lifts a little and settles
	if (!GL || reduce.matches || turn.on || drag.id != null || cur >= N - 1 || started.touched) return;
	begin(1, cur + 1, 'peek', Math.round(L.H * 0.12));
	turn.peek.u = L.W - Math.min(78, L.W * 0.17);
	turn.peek.v = turn.C.v + L.H * 0.05;
	setTimeout(() => {
		if (turn.on && turn.phase === 'peek' && !drag.started) release(0);
	}, 650);
}

const started = { touched: false };
function start() {
	const i = sections.findIndex((s) => `#${s.id}` === location.hash);
	cur = i >= 0 ? i : 0;
	layout();
	markCurrent();
	new ResizeObserver(() => {
		clearTimeout(start.t);
		start.t = setTimeout(() => {
			if (turn.on) land(false);
			const keepMode = mode;
			layout();
			if (mode !== keepMode) markCurrent();
		}, 90);
	}).observe(root);
	requestAnimationFrame(() => root.classList.remove('intro'));
	addEventListener('pointerdown', () => (started.touched = true), { once: true, capture: true });
	addEventListener('keydown', () => (started.touched = true), { once: true, capture: true });
	setTimeout(hint, 1300);
}
if (document.fonts && document.fonts.ready) Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 400))]).then(start);
else start();

// for checking by hand from the console
window.__notebook = { turnTo, turn, L, cam, get cur() { return cur; } };
