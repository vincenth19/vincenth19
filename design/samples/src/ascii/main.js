import { D, heightFor } from './cam.js';
import { createRenderer } from './renderer.js';

const SECTIONS = ['projects', 'writing', 'resume', 'contact'];
const LABEL = {
	projects: 'Three slabs, one beside each project, drawn in characters. Drag to turn it to the next section.',
	writing: 'A blank sheet of paper, its far end curling up, drawn in characters. Drag to turn it to the next section.',
	resume: 'Five steps, one beside each job, the newest the highest, drawn in characters. Drag to turn it to the next section.',
	contact: 'A standing ring, drawn in characters. Drag to turn it to the next section.',
};

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const stacked = matchMedia('(max-width: 820px), (max-aspect-ratio: 1/1)');
const hover = matchMedia('(hover: hover) and (pointer: fine)');

const canvas = document.getElementById('gl');
const tabs = [...document.querySelectorAll('[role="tab"]')];
const panels = SECTIONS.map((s) => document.getElementById(`p-${s}`));
const items = {
	projects: [...panels[0].querySelectorAll('[data-part]')],
	resume: [...panels[2].querySelectorAll('[data-part]')],
};

const renderer = createRenderer(canvas, {
	bg: '#0b0b0a',
	ink: '#dcd6c9',
	low: '#57534a',
	accent: '#e2a05a',
});
if (!renderer) document.documentElement.classList.add('no-gl');

// ---- state -------------------------------------------------------------

let section = SECTIONS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'projects';
let focus = -1; // the hovered or tapped project or job

let ELEV = 0.46; // set per layout in measure()
const REST = -0.45; // the turn every shape rests at (or that plus half turns)
const SWAY = 0.07; // how far it drifts either side while idle, radians
const SWAY_T = 26; // seconds for one drift there and back
const PI = Math.PI;

const a = {
	rest: REST, // where the object settles; moves by half turns
	yaw: REST,
	vel: 0, // extra turn from a flick, decays
	t: 0, // idle clock for the drift
	elev: ELEV,
	elevT: ELEV,
	tilt: 0,
	tiltT: 0,
	w: [0, 0, 0, 0],
	shown: -1, // the part that is slid out
	lift: 0,
};
a.w[SECTIONS.indexOf(section)] = 1;

// where each shape's parts sit, world y, worked out from the words
const place = {
	py: new Float32Array(3),
	ph: new Float32Array(3),
	ry: new Float32Array(5),
	rh: new Float32Array(5),
	wy: 0,
	ringY: 0,
	// each shape's extent in y, for the bounding cylinder
	span: [new Float32Array(2), new Float32Array(2), new Float32Array(2), new Float32Array(2)],
};

const view = {
	cx: 0, cy: 0, pxu: 100, dpr: 1,
	yaw: REST, elev: ELEV,
	w0: 1, w1: 0, w2: 0, w3: 0, dom: 0,
	focus: -1, lift: 0, slideX: -1, slideZ: 0,
	py: place.py, ph: place.ph, ry: place.ry, rh: place.rh, wy: 0, ringY: 0,
	depth: 0.4,
	bound: new Float32Array([1.2, -1, 1]),
};

let dirty = true;
let dragging = false;

// ---- tabs ----------------------------------------------------------------

function show(s) {
	for (const t of tabs) {
		const on = t.dataset.s === s;
		t.setAttribute('aria-selected', String(on));
		t.tabIndex = on ? 0 : -1;
	}
	for (const p of panels) {
		const on = p.id === `p-${s}`;
		p.classList.toggle('on', on);
		p.inert = !on;
	}
	canvas.setAttribute('aria-label', LABEL[s]);
}

/** Opens a section. The object turns half way round to show it: forwards
 * (to the left) for a later section, back for an earlier one. */
function select(s, { moveFocus = false, dir = 0 } = {}) {
	if (s === section) return;
	const from = SECTIONS.indexOf(section);
	const to = SECTIONS.indexOf(s);
	section = s;
	show(s);
	if (moveFocus) tabs[to].focus();
	try {
		history.replaceState(null, '', `#${s}`);
	} catch {}
	setFocus(-1);
	const d = dir || (to > from ? 1 : -1);
	a.rest -= d * PI;
	a.vel = 0;
	if (reduce.matches) a.yaw = a.rest;
	fit();
	wake();
}

for (const t of tabs) t.addEventListener('click', () => select(t.dataset.s));
document.querySelector('[role="tablist"]').addEventListener('keydown', (e) => {
	const i = SECTIONS.indexOf(section);
	let n = -1;
	if (e.key === 'ArrowRight') n = (i + 1) % 4;
	else if (e.key === 'ArrowLeft') n = (i + 3) % 4;
	else if (e.key === 'Home') n = 0;
	else if (e.key === 'End') n = 3;
	if (n < 0) return;
	e.preventDefault();
	select(SECTIONS[n], { moveFocus: true, dir: e.key === 'ArrowLeft' || e.key === 'Home' ? -1 : 1 });
});
show(section);

// a project or a job, hovered or focused, slides its slab or step out
// towards it and lights it in the accent
function setFocus(i) {
	if (focus === i) return;
	focus = i;
	for (const li of document.querySelectorAll('[data-part].on')) li.classList.remove('on');
	if (i >= 0) items[section]?.[i]?.classList.add('on');
	wake();
}
for (const list of Object.values(items)) {
	for (const li of list) {
		const i = Number(li.dataset.part);
		li.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && setFocus(i));
		li.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && setFocus(-1));
		li.addEventListener('focusin', () => setFocus(i));
		li.addEventListener('focusout', () => setFocus(-1));
	}
}

// ---- fitting the object to the words --------------------------------------

let cssW = 0;
let cssH = 0;
let top = 0; // the canvas's top, page px
// the band of each item, canvas px, for picking a part by pointer height
const bands = { projects: new Float32Array(6), resume: new Float32Array(10) };

/** The object's parts take the heights of the words they stand for. Reads the
 * layout, so it runs on resize and on a section change, never per frame. */
function fit() {
	if (!renderer) return;
	const r = canvas.getBoundingClientRect();
	top = r.top + scrollY;
	const focal = view.pxu * view.dpr * D;
	// world z of an object-space point once the object rests
	const cr = Math.cos(a.rest);
	const sr = Math.sin(a.rest);
	const zAt = (ox, oz) => -sr * ox + cr * oz;
	const mid = (el) => {
		const b = el.getBoundingClientRect();
		return (b.top + b.bottom) / 2 - r.top;
	};
	// the camera looks at the middle of the open section's words; every shape
	// is placed from there, so a change of section never moves the old one
	view.cy = mid(panels[SECTIONS.indexOf(section)]);
	const yAt = (cssY, z) => heightFor((view.cy - cssY) * view.dpr, z, focal, ELEV);
	// a part is about half as tall as its words
	const k = stacked.matches ? 0.44 : 0.42;
	const half = (h) => (k * h) / 2 / view.pxu / Math.cos(ELEV);

	const pz = [zAt(-0.03, 0.02), zAt(0.05, -0.03), zAt(-0.03, 0.02)];
	items.projects.forEach((li, i) => {
		const b = li.getBoundingClientRect();
		bands.projects[i * 2] = b.top - r.top - 14;
		bands.projects[i * 2 + 1] = b.bottom - r.top + 14;
		place.py[i] = yAt(mid(li), pz[i]);
		place.ph[i] = half(b.height);
	});
	items.resume.forEach((li, j) => {
		const b = li.getBoundingClientRect();
		bands.resume[j * 2] = b.top - r.top - 7;
		bands.resume[j * 2 + 1] = b.bottom - r.top + 7;
		place.ry[j] = yAt(mid(li), zAt(0.32 - 0.16 * j, -0.2 + 0.1 * j));
		place.rh[j] = half(b.height);
	});
	// the sheet's middle (it rises about 0.45 above its base) by the words
	place.wy = yAt(mid(panels[1]), 0) - 0.42;
	place.ringY = yAt(mid(panels[3]), 0);

	const m = 0.6;
	place.span[0][0] = place.py[2] - place.ph[2] - m;
	place.span[0][1] = place.py[0] + place.ph[0] + m;
	place.span[1][0] = place.wy - 0.2;
	place.span[1][1] = place.wy + 1.15;
	place.span[2][0] = place.ry[4] - place.rh[4] - m;
	place.span[2][1] = place.ry[0] + place.rh[0] + m;
	place.span[3][0] = place.ringY - 0.8;
	place.span[3][1] = place.ringY + 0.8;
	dirty = true;
}

function measure() {
	if (!renderer) return;
	const r = canvas.getBoundingClientRect();
	cssW = r.width;
	cssH = r.height;
	const dpr = Math.min(2, devicePixelRatio || 1);
	const phone = stacked.matches;
	renderer.resize(cssW, cssH, dpr, phone ? 5 : 6, phone ? 9 : 10);
	view.dpr = dpr;
	view.cx = cssW * 0.5;
	// the slabs span a little under 1.5 units; leave room for the drift
	view.pxu = cssW / (phone ? 2.1 : 2.05);
	view.depth = phone ? 0.5 : 0.3;
	// a phone's narrow strip is looked at from higher, so the tops show
	const e = phone ? 0.56 : 0.4;
	a.elevT += e - ELEV;
	a.elev += e - ELEV;
	ELEV = e;
	fit();
	wake();
}
if (renderer) {
	new ResizeObserver(measure).observe(canvas);
	new ResizeObserver(fit).observe(panels[0].parentElement);
	// a zoom or a move to another screen changes the pixel ratio, not the box
	addEventListener('resize', measure);
	document.fonts?.ready.then(fit);
}

function pick(y) {
	const b = bands[section];
	if (!b) return -1;
	for (let i = 0; i < b.length / 2; i++) if (y >= b[i * 2] && y <= b[i * 2 + 1]) return i;
	return -1;
}

// ---- turning it by hand ---------------------------------------------------

let lastX = 0;
let lastT = 0;
let downX = 0;
let moved = false;
canvas.addEventListener('pointerdown', (e) => {
	if (e.button !== 0) return;
	dragging = true;
	moved = false;
	downX = lastX = e.clientX;
	lastT = e.timeStamp;
	a.vel = 0;
	canvas.setPointerCapture(e.pointerId);
	canvas.classList.add('dragging');
	wake();
});
canvas.addEventListener('pointermove', (e) => {
	if (!dragging) {
		// with a mouse, the part under the pointer answers like its words do
		if (e.pointerType === 'mouse') setFocus(pick(e.clientY + scrollY - top));
		return;
	}
	const dx = e.clientX - lastX;
	const dt = Math.max(8, e.timeStamp - lastT) / 1000;
	lastX = e.clientX;
	lastT = e.timeStamp;
	if (Math.abs(e.clientX - downX) > 6) moved = true;
	const turn = dx * 0.0085;
	a.yaw += turn;
	a.vel = a.vel * 0.4 + (turn / dt) * 0.6;
	dirty = true;
});
canvas.addEventListener('pointerleave', (e) => {
	if (!dragging && e.pointerType === 'mouse') setFocus(-1);
});
function release(e) {
	if (!dragging) return;
	dragging = false;
	canvas.classList.remove('dragging');
	if (e.timeStamp - lastT > 80) a.vel = 0;
	if (!moved) {
		// a tap on a slab or a step picks out its words (a mouse does that by
		// hovering already)
		if (e.type === 'pointerup' && e.pointerType !== 'mouse') {
			const i = pick(e.clientY + scrollY - top);
			setFocus(i === focus ? -1 : i);
		}
		a.vel = 0;
		wake();
		return;
	}
	// turned far enough, or flicked: on to the next section, the way it turns
	const off = a.yaw - a.rest;
	const v = a.vel;
	a.vel = 0;
	if (Math.abs(off) > 0.55 || Math.abs(v) > 2.4) {
		const d = (Math.abs(off) > 0.55 ? off : v) < 0 ? 1 : -1;
		const i = SECTIONS.indexOf(section);
		select(SECTIONS[(i + d + 4) % 4], { dir: d });
	}
	if (reduce.matches) a.yaw = a.rest;
	wake();
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

// with a mouse, the object leans a little towards the pointer
addEventListener('pointermove', (e) => {
	if (e.pointerType !== 'mouse' || dragging || reduce.matches || !hover.matches) return;
	const x = e.clientX / innerWidth - 0.5;
	const y = e.clientY / innerHeight - 0.5;
	a.tiltT = x * 0.2;
	a.elevT = ELEV + y * 0.06;
	wake();
});
addEventListener('keydown', (e) => {
	if (e.target.closest?.('[role="tablist"], a, button, input, textarea')) return;
	if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
	const i = SECTIONS.indexOf(section);
	const d = e.key === 'ArrowRight' ? 1 : -1;
	select(SECTIONS[(i + d + 4) % 4], { dir: d });
});

// ---- loop ----------------------------------------------------------------

let raf = 0;
let last = 0;
let lastDraw = 0;
let visible = !document.hidden;
let inView = true;

const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

/** Advances everything by dt. Returns true while something you set off is
 * still moving (the idle drift alone does not count). */
function step(dt) {
	const still = reduce.matches;
	let busy = dragging;

	// the turn: settles on its rest, plus a slow drift either way
	if (!still) a.t += dt;
	const drift = still ? 0 : SWAY * Math.sin((a.t * 2 * PI) / SWAY_T);
	if (!dragging) {
		const goal = a.rest + drift;
		a.yaw += (goal - a.yaw) * (still ? 1 : ease(dt, 0.5));
		if (Math.abs(goal - a.yaw) > 0.003) busy = true;
	}
	const kt = still ? 1 : ease(dt, 0.6);
	a.tilt += (a.tiltT - a.tilt) * kt;
	a.elev += (a.elevT - a.elev) * kt;
	if (Math.abs(a.tiltT - a.tilt) > 0.0005 || Math.abs(a.elevT - a.elev) > 0.0005) busy = true;

	// the shape: weights ease to the chosen section's
	const want = SECTIONS.indexOf(section);
	const kw = still ? 1 : ease(dt, 0.36);
	let sum = 0;
	for (let i = 0; i < 4; i++) {
		const t = i === want ? 1 : 0;
		a.w[i] += (t - a.w[i]) * kw;
		if (a.w[i] < 0.002) a.w[i] = 0;
		if (Math.abs(t - a.w[i]) > 0.002) busy = true;
		sum += a.w[i];
	}
	let dom = 0;
	let y0 = 1e9;
	let y1 = -1e9;
	for (let i = 0; i < 4; i++) {
		a.w[i] /= sum;
		if (a.w[i] > a.w[dom]) dom = i;
		if (a.w[i] > 0) {
			y0 = Math.min(y0, place.span[i][0]);
			y1 = Math.max(y1, place.span[i][1]);
		}
	}

	// the slid-out part: the old one settles before the new one moves
	const kl = still ? 1 : ease(dt, 0.16);
	if (a.shown !== focus) {
		a.lift += (0 - a.lift) * kl;
		if (a.lift < 0.02 || still) {
			a.lift = 0;
			a.shown = focus;
		}
		busy = true;
	} else {
		const t = focus >= 0 ? 1 : 0;
		a.lift += (t - a.lift) * kl;
		if (Math.abs(t - a.lift) > 0.003) busy = true;
		else a.lift = t;
	}

	const yaw = a.yaw + a.tilt;
	view.yaw = yaw;
	view.elev = a.elev;
	view.w0 = a.w[0];
	view.w1 = a.w[1];
	view.w2 = a.w[2];
	view.w3 = a.w[3];
	view.dom = dom;
	view.focus = dom === want ? a.shown : -1;
	view.lift = a.lift;
	// "towards the words" is screen left: world -x, in object space
	view.slideX = -Math.cos(yaw);
	view.slideZ = -Math.sin(yaw);
	view.wy = place.wy;
	view.ringY = place.ringY;
	view.bound[1] = y0;
	view.bound[2] = y1;
	return busy;
}

function loop(now) {
	raf = 0;
	if (!visible || !inView || !renderer) return;
	const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
	last = now;
	const busy = step(dt);
	// the idle drift moves a fraction of a cell a frame: 15 frames a second is
	// plenty; motion you cause gets every frame
	if (dirty || busy || (!reduce.matches && now - lastDraw > 64)) {
		renderer.render(view);
		lastDraw = now;
		dirty = false;
	}
	if (!reduce.matches || busy) raf = requestAnimationFrame(loop);
	else last = 0;
}

function wake() {
	dirty = true;
	if (!raf && visible && inView && renderer) raf = requestAnimationFrame(loop);
}

document.addEventListener('visibilitychange', () => {
	visible = !document.hidden;
	if (!visible && raf) {
		cancelAnimationFrame(raf);
		raf = 0;
	}
	last = 0;
	wake();
});
if (renderer) {
	new IntersectionObserver((entries) => {
		inView = entries[entries.length - 1].isIntersecting;
		last = 0;
		wake();
	}).observe(canvas);
}
reduce.addEventListener('change', wake);
wake();
