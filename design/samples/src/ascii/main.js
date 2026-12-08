import { createRenderer } from './renderer.js';

const SECTIONS = ['projects', 'writing', 'resume', 'contact'];
const LABEL = {
	projects: 'Three stacked slabs, one per project, drawn in characters',
	writing: 'A blank sheet of paper, its far end curling up, drawn in characters',
	resume: 'Five steps, one per job, the newest the highest, drawn in characters',
	contact: 'A standing ring, drawn in characters',
};

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const stacked = matchMedia('(max-width: 820px), (max-aspect-ratio: 1/1)');
const hover = matchMedia('(hover: hover) and (pointer: fine)');

const canvas = document.getElementById('gl');
const stage = canvas.parentElement;
const tabs = [...document.querySelectorAll('[role="tab"]')];
const panels = SECTIONS.map((s) => document.getElementById(`p-${s}`));

const renderer = createRenderer(canvas, {
	bg: '#0b0b0a',
	ink: '#dcd6c9',
	low: '#57534a',
	accent: '#e2a05a',
});
if (!renderer) document.documentElement.classList.add('no-gl');

// ---- state -------------------------------------------------------------

let section = SECTIONS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'projects';
let preview = null; // a hovered tab shows its object before it is chosen
let focus = -1; // the hovered project or job

const SPIN = (Math.PI * 2) / 56; // one turn a minute, near enough
const ELEV = 0.34;
// the turn each object is shown at when its section opens
const POSE = { projects: 0.75, writing: -0.4, resume: 0.3, contact: 0.55 };
const TAU = Math.PI * 2;

const a = {
	yaw: POSE[section],
	goal: null, // a yaw being turned to, after a section opens
	vel: 0, // extra turn from a drag, decays
	elev: ELEV,
	elevT: ELEV,
	tilt: 0,
	tiltT: 0,
	w: [1, 0, 0, 0],
	shown: -1, // the part that is lifted
	lift: 0,
};
a.w.fill(0);
a.w[SECTIONS.indexOf(section)] = 1;

const view = {
	cx: 0, cy: 0, size: 0, dpr: 1,
	yaw: 0, elev: ELEV,
	w0: 1, w1: 0, w2: 0, w3: 0, dom: 0,
	focus: -1, lift: 0, accent: 0,
	floor: 0.34, curl: 3.3,
};

let dirty = true;
let dragging = false;

// ---- tabs ----------------------------------------------------------------

function select(s, moveFocus = false) {
	if (s === section) return;
	section = s;
	for (const t of tabs) {
		const on = t.dataset.s === s;
		t.setAttribute('aria-selected', String(on));
		t.tabIndex = on ? 0 : -1;
		if (on && moveFocus) t.focus();
	}
	for (const p of panels) p.hidden = p.id !== `p-${s}`;
	panels[0].parentElement.classList.add('live'); // the words rise in from now on
	canvas.setAttribute('aria-label', LABEL[s]);
	try {
		history.replaceState(null, '', `#${s}`);
	} catch {}
	setFocus(-1);
	// the object turns to show the new shape at its best side, the short way
	const g = POSE[s] + TAU * Math.round((a.yaw - POSE[s]) / TAU);
	a.vel = 0;
	if (reduce.matches) a.yaw = g;
	else a.goal = g;
	wake();
}

for (const t of tabs) {
	t.addEventListener('click', () => select(t.dataset.s));
	t.addEventListener('pointerenter', (e) => {
		if (e.pointerType !== 'mouse') return;
		preview = t.dataset.s;
		wake();
	});
	t.addEventListener('pointerleave', () => {
		preview = null;
		wake();
	});
}
document.querySelector('[role="tablist"]').addEventListener('keydown', (e) => {
	const i = SECTIONS.indexOf(section);
	let n = -1;
	if (e.key === 'ArrowRight') n = (i + 1) % 4;
	else if (e.key === 'ArrowLeft') n = (i + 3) % 4;
	else if (e.key === 'Home') n = 0;
	else if (e.key === 'End') n = 3;
	if (n < 0) return;
	e.preventDefault();
	select(SECTIONS[n], true);
});

// the start state, from the address
for (const t of tabs) {
	const on = t.dataset.s === section;
	t.setAttribute('aria-selected', String(on));
	t.tabIndex = on ? 0 : -1;
}
for (const p of panels) p.hidden = p.id !== `p-${section}`;
canvas.setAttribute('aria-label', LABEL[section]);

// a project or a job, hovered or focused, lifts its slab or step
function setFocus(i) {
	if (focus === i) return;
	focus = i;
	for (const li of document.querySelectorAll('[data-part].on')) li.classList.remove('on');
	if (i >= 0) document.querySelector(`#p-${section} [data-part="${i}"]`)?.classList.add('on');
	wake();
}
for (const li of document.querySelectorAll('[data-part]')) {
	const i = Number(li.dataset.part);
	li.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && setFocus(i));
	li.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && setFocus(-1));
	li.addEventListener('focusin', () => setFocus(i));
	li.addEventListener('focusout', () => setFocus(-1));
}

// ---- pointer ---------------------------------------------------------------

let lastX = 0;
let lastY = 0;
let lastT = 0;
canvas.addEventListener('pointerdown', (e) => {
	if (e.button !== 0) return;
	dragging = true;
	lastX = e.clientX;
	lastY = e.clientY;
	lastT = e.timeStamp;
	a.vel = 0;
	a.goal = null;
	canvas.setPointerCapture(e.pointerId);
	canvas.classList.add('dragging');
	wake();
});
canvas.addEventListener('pointermove', (e) => {
	if (!dragging) return;
	const dx = e.clientX - lastX;
	const dy = e.clientY - lastY;
	const dt = Math.max(8, e.timeStamp - lastT) / 1000;
	lastX = e.clientX;
	lastY = e.clientY;
	lastT = e.timeStamp;
	const turn = dx * 0.0085;
	a.yaw += turn;
	// remembered as a velocity, so a flick keeps turning for a moment
	a.vel = a.vel * 0.4 + (turn / dt) * 0.6;
	if (e.pointerType === 'mouse') a.elevT = Math.min(0.62, Math.max(0.1, a.elevT + dy * 0.003));
	dirty = true;
});
function release(e) {
	if (!dragging) return;
	dragging = false;
	canvas.classList.remove('dragging');
	if (e.timeStamp - lastT > 80) a.vel = 0;
	if (reduce.matches) a.vel = 0;
	wake();
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

// with a mouse, the object leans a little towards the pointer
addEventListener('pointermove', (e) => {
	if (e.pointerType !== 'mouse' || dragging || reduce.matches || !hover.matches) return;
	const x = e.clientX / innerWidth - 0.5;
	const y = e.clientY / innerHeight - 0.5;
	a.tiltT = x * 0.32;
	a.elevT = ELEV + y * 0.14;
	wake();
});

// ---- size ----------------------------------------------------------------

let cssW = 0;
let cssH = 0;
function measure() {
	if (!renderer) return;
	const r = stage.getBoundingClientRect();
	cssW = r.width;
	cssH = r.height;
	const dpr = Math.min(2, devicePixelRatio || 1);
	const phone = stacked.matches;
	renderer.resize(cssW, cssH, dpr, phone ? 5 : 6, phone ? 9 : 10);
	view.dpr = dpr;
	if (phone) {
		view.cx = cssW * 0.5;
		view.cy = cssH * 0.5;
		view.size = Math.min(cssW * 1.02, cssH * 0.98);
	} else {
		view.cx = cssW * 0.53;
		view.cy = cssH * 0.47;
		view.size = Math.min(cssW * 0.64, cssH * 0.64);
	}
	dirty = true;
	wake();
}
if (renderer) {
	new ResizeObserver(measure).observe(stage);
	// a zoom or a move to another screen changes the pixel ratio, not the box
	addEventListener('resize', measure);
}

// ---- loop ----------------------------------------------------------------

let raf = 0;
let last = 0;
let lastDraw = 0;
let visible = !document.hidden;
let inView = true;

const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

/** Advances everything by dt. Returns true while something is still moving. */
function step(dt) {
	const still = reduce.matches;
	let busy = dragging;

	// the turn
	if (dragging) {
		// the pointer turns it
	} else if (a.goal !== null) {
		a.goal += SPIN * dt;
		a.yaw += (a.goal - a.yaw) * ease(dt, 0.42);
		if (Math.abs(a.goal - a.yaw) < 0.002) a.goal = null;
		busy = true;
	} else {
		a.yaw += (still ? 0 : SPIN) * dt + a.vel * dt;
		a.vel *= Math.exp(-dt * 1.9);
		if (Math.abs(a.vel) < 0.002) a.vel = 0;
		else busy = true;
	}
	const kt = still ? 1 : ease(dt, 0.6);
	a.tilt += (a.tiltT - a.tilt) * kt;
	a.elev += (a.elevT - a.elev) * kt;
	if (Math.abs(a.tiltT - a.tilt) > 0.0005 || Math.abs(a.elevT - a.elev) > 0.0005) busy = true;

	// the shape: weights ease to the chosen (or hovered) section
	const want = SECTIONS.indexOf(preview ?? section);
	const kw = still ? 1 : ease(dt, 0.42);
	let sum = 0;
	for (let i = 0; i < 4; i++) {
		const t = i === want ? 1 : 0;
		a.w[i] += (t - a.w[i]) * kw;
		if (a.w[i] < 0.002) a.w[i] = 0;
		if (Math.abs(t - a.w[i]) > 0.002) busy = true;
		sum += a.w[i];
	}
	let dom = 0;
	for (let i = 0; i < 4; i++) {
		a.w[i] /= sum;
		if (a.w[i] > a.w[dom]) dom = i;
	}

	// the lifted part: the old one settles before the new one rises
	const f = preview && preview !== section ? -1 : focus;
	const kl = still ? 1 : ease(dt, 0.16);
	if (a.shown !== f) {
		a.lift += (0 - a.lift) * kl;
		if (a.lift < 0.02 || still) {
			a.lift = 0;
			a.shown = f;
		}
		busy = true;
	} else {
		const t = f >= 0 ? 1 : 0;
		a.lift += (t - a.lift) * kl;
		if (Math.abs(t - a.lift) > 0.003) busy = true;
		else a.lift = t;
	}

	view.yaw = a.yaw + a.tilt;
	view.elev = a.elev;
	view.w0 = a.w[0];
	view.w1 = a.w[1];
	view.w2 = a.w[2];
	view.w3 = a.w[3];
	view.dom = dom;
	view.focus = dom === SECTIONS.indexOf(section) ? a.shown : -1;
	view.lift = a.lift;
	view.accent = a.lift;
	return busy;
}

function loop(now) {
	raf = 0;
	if (!visible || !inView || !renderer) return;
	const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
	last = now;
	const busy = step(dt);
	// a slow turn needs no more than 30 frames a second; motion you cause gets 60
	if (dirty || busy || (!reduce.matches && now - lastDraw > 31)) {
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
