import { createBack } from './back.js';
import { createFront } from './front.js';
import { faceMatrix, pose, projection } from './gl.js';
import { makeRain } from './rain.js';
import { createWater } from './water.js';

const $ = (id) => document.getElementById(id);
const face = $('face');
const panelsEl = $('panels');
const tablist = document.querySelector('[role="tablist"]');

const reduceMq = matchMedia('(prefers-reduced-motion: reduce)');
let reduce = reduceMq.matches;

let back = null;
let front = null;
try {
	back = createBack($('back'));
	front = back ? createFront($('front')) : null;
} catch (err) {
	console.warn(err);
	back = front = null;
}
const gl = !!(back && front);
if (!gl) {
	document.documentElement.classList.add('nogl');
	$('back').style.display = 'none';
	$('front').style.display = 'none';
}

const water = createWater();
if (gl) front.setWater(water.beadData, water.trailData);
const counts = { beads: 0, trails: 0 };

/* ---------- sections ---------- */

const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
const panels = tabs.map((t) => $(t.getAttribute('aria-controls')));
let current = 0;
let swapT = 0;

function select(i, focus) {
	i = (i + tabs.length) % tabs.length;
	if (focus) tabs[i].focus();
	if (i === current) return;
	const from = panels[current];
	const to = panels[i];
	tabs.forEach((t, j) => {
		const on = j === i;
		t.setAttribute('aria-selected', on ? 'true' : 'false');
		t.tabIndex = on ? 0 : -1;
	});
	current = i;
	clearTimeout(swapT);
	const show = () => {
		panels.forEach((p) => {
			if (p !== to) {
				p.hidden = true;
				p.style.opacity = '';
				p.classList.remove('in');
			}
		});
		to.hidden = false;
		to.classList.remove('in');
		if (!reduce) {
			void to.offsetWidth;
			to.classList.add('in');
		}
		panelsEl.scrollTop = 0;
		measureText();
		if (reduce) renderStill();
	};
	if (reduce || from.hidden) show();
	else {
		from.style.opacity = '0';
		swapT = setTimeout(show, 260);
		// the face changes; a few drops on the lip let go
		water.shed(geo.phone ? 2 : 3);
	}
}

tabs.forEach((t, i) => {
	t.addEventListener('click', () => select(i));
	t.addEventListener('keydown', (e) => {
		let to = -1;
		if (e.key === 'ArrowRight' || e.key === 'ArrowDown') to = i + 1;
		else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') to = i - 1;
		else if (e.key === 'Home') to = 0;
		else if (e.key === 'End') to = tabs.length - 1;
		if (to === -1) return;
		e.preventDefault();
		select(to, true);
	});
});

// swipe across the face on touch screens
let sx = 0;
let sy = 0;
let st = 0;
face.addEventListener(
	'touchstart',
	(e) => {
		const p = e.changedTouches[0];
		sx = p.clientX;
		sy = p.clientY;
		st = performance.now();
	},
	{ passive: true },
);
face.addEventListener(
	'touchend',
	(e) => {
		const p = e.changedTouches[0];
		const dx = p.clientX - sx;
		const dy = p.clientY - sy;
		if (performance.now() - st < 700 && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) {
			select(current + (dx < 0 ? 1 : -1));
		}
	},
	{ passive: true },
);

/* ---------- layout ---------- */

const geo = {
	vw: 0, vh: 0, phone: false,
	W: 0, H: 0, D: 0, rad: 0, left: 0, top: 0,
	P: 1300, ex: 0, ey: 0,
	pivot: new Float32Array(3),
	at: new Float32Array(3),
};

const L = {
	eye: new Float32Array(3),
	lamp: new Float32Array(3),
	spotDir: new Float32Array(3),
	spotCos: new Float32Array(2),
	color: new Float32Array([7.0, 6.3, 5.4]),
	r0: 600,
	rainR0: 380,
	haze: 0.0008,
};

const f = {
	time: 0,
	slant: 0.035,
	vw: 0,
	vh: 0,
	aperture: 7,
	apertureNear: 9,
	rainGain: 0.05,
	nearGain: 0.045,
	rainAmbient: 0.004,
	faceRough: 0.42,
	grav: 5200,
	model: new Float32Array(16),
	proj: new Float32Array(16),
	beadSpec: 3,
	beadDark: 0.6,
	caustic: 0.06,
	trailSpec: 0.5,
	trailDark: 0.16,
};

function backScale(vw, vh, phone) {
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	const budget = phone ? 1.15e6 : 2.6e6;
	return Math.max(1, Math.min(dpr, Math.sqrt(budget / (vw * vh))));
}

function layout() {
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	const phone = vw < 860;
	let W, top, D, rad, P, above;
	if (phone) {
		const gut = vw < 360 ? 12 : 16;
		W = vw - gut * 2;
		top = Math.round(Math.min(96, Math.max(64, vh * 0.09)));
		D = 30;
		rad = 3;
		P = 950;
		above = 260;
	} else {
		W = Math.min(920, Math.max(640, vw - 2 * Math.max(140, vw * 0.19)));
		top = Math.round(Math.max(92, vh * 0.15));
		D = 60;
		rad = 4.5;
		P = 1350;
		above = 360;
	}
	W = Math.round(W);
	const left = Math.round((vw - W) / 2);
	const H = vh - top;
	Object.assign(geo, { vw, vh, phone, W, H, D, rad, left, top, P });
	geo.ex = vw / 2;
	geo.ey = top - above;
	const pivotY = Math.min(H, 620) * 0.42;
	geo.pivot.set([W / 2, pivotY, -D / 2]);
	geo.at.set([left + W / 2, top + pivotY, -D / 2]);

	// the lamp: high, up and to the left, in front of the slab, aimed down at it
	const lx = left + W * (phone ? 0.16 : 0.1);
	const ly = top - (phone ? 330 : 470);
	const lz = phone ? 110 : 150;
	L.lamp.set([lx, ly, lz]);
	const tx = left + W * 0.5 - lx;
	const ty = top + Math.min(H, 700) * 0.42 - ly;
	const tz = -40 - lz;
	const tl = Math.hypot(tx, ty, tz);
	L.spotDir.set([tx / tl, ty / tl, tz / tl]);
	L.spotCos[0] = Math.cos((50 * Math.PI) / 180);
	L.spotCos[1] = Math.cos((14 * Math.PI) / 180);
	L.r0 = phone ? 480 : 650;
	L.rainR0 = phone ? 300 : 400;

	face.style.width = `${W}px`;
	face.style.height = `${H}px`;
	tablist.setAttribute('aria-orientation', phone ? 'horizontal' : 'vertical');

	f.vw = vw;
	f.vh = vh;
	f.aperture = phone ? 5 : 7;
	f.apertureNear = phone ? 7 : 10;

	if (gl) {
		back.resize(vw, vh, backScale(vw, vh, phone));
		front.resize(vw, vh, Math.min(window.devicePixelRatio || 1, 2));
		back.setSlab(W, H + 600, D, rad);
		const R = makeRain({ vw, vh, P, ex: geo.ex, ey: geo.ey, left, top, W, D, phone });
		f.slant = R.slant;
		back.setRain(R);
		front.setRain(R);
	}

	// where water may gather and run without crossing words
	const sites = [];
	const ch = channels();
	for (const c of ch) {
		const n = phone ? 1 : c.x1 - c.x0 > 50 ? 2 : 1;
		for (let k = 0; k < n; k++) {
			const a = c.x0 + ((c.x1 - c.x0) * k) / n;
			sites.push({ x0: a, x1: a + (c.x1 - c.x0) / n, bead: -1, wait: 0 });
		}
	}
	water.configure({
		W,
		H,
		rMin: phone ? 0.75 : 0.8,
		rMax: phone ? 2.6 : 3.2,
		rRun: phone ? 3.9 : 4.6,
		rStop: phone ? 2.1 : 2.4,
		rLip: phone ? 4.4 : 5.2,
		spawn: phone ? 1.1 : 2.0,
		maxRest: phone ? 55 : 105,
		vMax: phone ? 38 : 46,
		sites,
	});
	measureText();
}

/** Vertical bands of the face with no text in them. */
function channels() {
	const { W, phone } = geo;
	const cs = getComputedStyle(face);
	const padL = parseFloat(cs.paddingLeft);
	const padR = parseFloat(cs.paddingRight);
	const out = [{ x0: 5, x1: padL - 8 }, { x0: W - padR + 8, x1: W - 5 }];
	if (!phone) {
		const head = face.querySelector('.id');
		const col1 = head.offsetLeft + head.offsetWidth;
		const col2 = panelsEl.offsetLeft;
		if (col2 - col1 > 40) out.push({ x0: col1 + 14, x1: col2 - 6 });
	}
	return out.filter((c) => c.x1 - c.x0 > 6);
}

const range = document.createRange();
let measureQueued = 0;
function measureText() {
	const prev = face.style.transform;
	face.style.transform = 'none';
	const fr = face.getBoundingClientRect();
	const pr = panelsEl.getBoundingClientRect();
	const list = [];
	const walker = document.createTreeWalker(face, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		if (!n.nodeValue.trim()) continue;
		const el = n.parentElement;
		if (el.closest('[hidden]') || el.closest('.vh')) continue;
		const inPanel = panelsEl.contains(el);
		range.selectNodeContents(n);
		for (const rc of range.getClientRects()) {
			if (inPanel && (rc.bottom < pr.top || rc.top > pr.bottom)) continue;
			list.push(rc.left - fr.left - 4, rc.top - fr.top - 3, rc.width + 8, rc.height + 6);
		}
	}
	face.style.transform = prev;
	water.setText(new Float32Array(list));
}
panelsEl.addEventListener(
	'scroll',
	() => {
		if (measureQueued) return;
		measureQueued = requestAnimationFrame(() => {
			measureQueued = 0;
			measureText();
			if (reduce) renderStill();
		});
	},
	{ passive: true },
);

/* ---------- tilt ---------- */

const pointer = { x: 0, y: 0, active: false };
const view = { nx: 0, ny: 0, tx: 0, ty: 0, rx: 0, ry: 0 };
let orient = null;
let lastTransform = '';

window.addEventListener(
	'pointermove',
	(e) => {
		if (e.pointerType !== 'mouse') return;
		pointer.x = e.clientX;
		pointer.y = e.clientY;
		pointer.active = true;
	},
	{ passive: true },
);
document.documentElement.addEventListener('pointerleave', () => {
	pointer.active = false;
});
window.addEventListener(
	'deviceorientation',
	(e) => {
		if (e.beta == null || e.gamma == null) return;
		if (!orient) orient = { b0: e.beta, g0: e.gamma, b: e.beta, g: e.gamma };
		orient.b = e.beta;
		orient.g = e.gamma;
	},
	{ passive: true },
);

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function aim(time) {
	if (pointer.active) {
		view.tx = clamp((pointer.x / geo.vw) * 2 - 1, -1, 1);
		view.ty = clamp((pointer.y / geo.vh) * 2 - 1, -1, 1);
	} else if (orient) {
		view.tx = clamp((orient.g - orient.g0) / 25, -1, 1);
		view.ty = clamp((orient.b - orient.b0) / 25, -1, 1);
	} else {
		// at rest: a very slow drift, as if someone stood there breathing
		view.tx = Math.sin(time * 0.071) * 0.35;
		view.ty = Math.sin(time * 0.047 + 1.3) * 0.25;
	}
}

/** Pose, eye and the face's matrix from the current view. */
function applyView() {
	const { phone } = geo;
	const shiftX = phone ? 26 : 70;
	const shiftY = phone ? 18 : 44;
	const ex = geo.ex + view.nx * shiftX;
	const ey = geo.ey + view.ny * shiftY;
	view.ry = view.nx * (phone ? 1.2 : 1.7) * (Math.PI / 180);
	view.rx = -view.ny * (phone ? 0.8 : 1.1) * (Math.PI / 180);
	L.eye[0] = ex;
	L.eye[1] = ey;
	L.eye[2] = geo.P;
	projection(f.proj, geo.vw, geo.vh, ex, ey, geo.P);
	pose(f.model, view.rx, view.ry, geo.at, geo.pivot);
	const m = faceMatrix(f.model, ex, ey, geo.P);
	if (m !== lastTransform) {
		face.style.transform = m;
		lastTransform = m;
	}
}

/* ---------- loop ---------- */

let raf = 0;
let last = 0;
const stats = { frames: 0, js: 0 };
window.__rain = stats;

function frame(now) {
	raf = requestAnimationFrame(frame);
	const t0 = performance.now();
	const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
	last = now;
	f.time += dt;
	aim(f.time);
	const e = 1 - Math.exp(-dt * 1.6);
	view.nx += (view.tx - view.nx) * e;
	view.ny += (view.ty - view.ny) * e;
	applyView();
	water.step(dt);
	water.fill(counts);
	back.draw(f, L);
	front.draw(f, L, water, counts);
	stats.frames++;
	stats.js += performance.now() - t0;
}

function startLoop() {
	if (raf || reduce || document.hidden || !gl) return;
	last = 0;
	raf = requestAnimationFrame(frame);
}
function stopLoop() {
	cancelAnimationFrame(raf);
	raf = 0;
}

function renderStill() {
	view.nx = view.tx = 0;
	view.ny = view.ty = 0;
	applyView();
	if (!gl) return;
	water.fill(counts);
	back.draw(f, L);
	front.draw(f, L, water, counts);
}

function boot() {
	layout();
	// start already wet: beads on the face, an old trail or two
	water.warm(reduce ? 30 : 24);
	f.time = 7.3;
	if (reduce || !gl) renderStill();
	else startLoop();
}

let resizeT = 0;
window.addEventListener('resize', () => {
	clearTimeout(resizeT);
	resizeT = setTimeout(() => {
		const wasPhone = geo.phone;
		layout();
		if (wasPhone !== geo.phone) water.warm(20);
		if (reduce || !gl) renderStill();
	}, 90);
});
document.addEventListener('visibilitychange', () => {
	if (document.hidden) stopLoop();
	else startLoop();
});
reduceMq.addEventListener('change', () => {
	reduce = reduceMq.matches;
	if (reduce) {
		stopLoop();
		renderStill();
	} else startLoop();
});
for (const id of ['back', 'front']) {
	$(id).addEventListener('webglcontextlost', (e) => {
		e.preventDefault();
		stopLoop();
	});
}

boot();
