import { createLiquid } from './liquid.js';
import { createSim } from './sim.js';

const $ = (id) => document.getElementById(id);
const slab = $('slab');
const face = $('face');
const sheen = $('sheen');
const shadow = $('shadow');
const canvas = $('liquid');
const tablist = document.querySelector('[role="tablist"]');

const reduceMq = matchMedia('(prefers-reduced-motion: reduce)');
let reduce = reduceMq.matches;

// ink: shade, body, lit streak, specular
const PALETTE = ['#060708', '#0d0f12', '#2c343c', '#d8e1e8'];

const liquid = createLiquid(canvas, PALETTE);
const sim = createSim();
if (!liquid) canvas.style.display = 'none';

/* ---------- sections ---------- */

const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
const panels = tabs.map((t) => $(t.getAttribute('aria-controls')));
let current = 0;

function select(i, focus) {
	i = (i + tabs.length) % tabs.length;
	if (focus) tabs[i].focus();
	if (i === current) return;
	tabs.forEach((t, j) => {
		const on = j === i;
		t.setAttribute('aria-selected', on ? 'true' : 'false');
		t.tabIndex = on ? 0 : -1;
		panels[j].hidden = !on;
	});
	current = i;
	panels[i].parentElement.scrollTop = 0;
	if (!reduce) sim.surge();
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

// swipe across the slab on touch screens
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
	vw: 0,
	vh: 0,
	W: 0,
	H: 0,
	left: 0,
	top: 0,
	cell: 5,
	phone: false,
};

function grain() {
	const n = 128;
	const cv = document.createElement('canvas');
	cv.width = cv.height = n;
	const x = cv.getContext('2d');
	const img = x.createImageData(n, n);
	for (let i = 0; i < img.data.length; i += 4) {
		const v = (Math.random() * 255) | 0;
		img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
		img.data[i + 3] = 255;
	}
	x.putImageData(img, 0, 0);
	return cv.toDataURL();
}
face.style.setProperty('--grain', `url(${grain()})`);

/** A soft rectangular shadow, painted once, so the tilt never repaints a blur. */
function paintShadow(W, H, blur) {
	const s = 0.25;
	const pad = blur * 1.6;
	const cw = Math.ceil((W + pad * 2) * s);
	const ch = Math.ceil((H + pad * 2) * s);
	const cv = document.createElement('canvas');
	cv.width = cw;
	cv.height = ch;
	const x = cv.getContext('2d');
	x.shadowColor = 'rgba(0,0,0,0.9)';
	x.shadowBlur = blur * s;
	x.shadowOffsetX = cw;
	x.fillStyle = '#000';
	x.fillRect(pad * s - cw, pad * s, W * s, H * s);
	return { url: cv.toDataURL(), pad };
}

const SHADOW_Z = -150;
// the eye: its distance from the screen, and how far above the slab's top edge
// it sits, so the slab's top shows as a lit strip the liquid lies on
const cam = { P: 1100, V: 0 };

/**
 * Each plane of the object (shadow, top, face, liquid) is tilted on its own,
 * about the slab's centre, seen from the same eye: `pre + rotation + post`.
 * (cx, cy) is the slab's centre from the plane's own top-left.
 */
const planes = [];
function plane(el, cx, cy, extra) {
	const { P, V } = cam;
	planes.push({
		el,
		pre: `translate(${cx}px, ${cy - V}px) perspective(${P}px) translate(0px, ${V}px) `,
		post: ` translate(${-cx}px, ${-cy}px)${extra ? ` ${extra}` : ''}`,
	});
}
const topSide = slab.querySelector('.top');

function layout() {
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	const phone = vw < 900;
	const cell = phone ? 4 : 6;
	let W;
	let H;
	if (phone) {
		const gutter = Math.max(26, Math.round(vw * 0.07));
		W = vw - gutter * 2;
		H = Math.min(Math.max(vh - 210, 380), 660);
		if (H > vh - 90) H = vh - 90;
	} else {
		W = Math.min(780, vw - 260);
		H = Math.min(Math.max(vh - 400, 360), 470);
		if (H > vh - 80) H = vh - 80;
	}
	W = Math.floor(W / cell) * cell;
	H = Math.floor(H / cell) * cell;
	const left = Math.round((vw - W) / 2);
	const top = Math.round((vh - H) * (phone ? 0.55 : 0.58));
	Object.assign(geo, { vw, vh, W, H, left, top, cell, phone });

	slab.style.left = `${left}px`;
	slab.style.top = `${top}px`;
	slab.style.width = `${W}px`;
	slab.style.height = `${H}px`;
	tablist.setAttribute('aria-orientation', phone ? 'horizontal' : 'vertical');

	const T = phone ? 32 : 46;
	document.documentElement.style.setProperty('--d', `${T}px`);
	cam.P = phone ? 900 : 1300;
	cam.V = H / 2 + (phone ? 230 : 340);
	planes.length = 0;
	const cx = W / 2;
	const cy = H / 2;

	// the shadow sits on the wall behind; scaled back up so perspective does not
	// shrink it, and pushed down so the eye above does not pull it up
	const blur = phone ? 34 : 52;
	const sh = paintShadow(W, H, blur);
	const depth = (cam.P - SHADOW_Z) / cam.P;
	const k = depth * 1.01;
	const drop = (cam.V + (phone ? 34 : 54)) * depth - cam.V;
	shadow.style.backgroundImage = `url(${sh.url})`;
	shadow.style.left = `${left - sh.pad}px`;
	shadow.style.top = `${top - sh.pad}px`;
	shadow.style.width = `${W + sh.pad * 2}px`;
	shadow.style.height = `${H + sh.pad * 2}px`;
	const scx = cx + sh.pad;
	const scy = cy + sh.pad;
	plane(shadow, scx, scy, `translate3d(${scx}px, ${scy + drop}px, ${SHADOW_Z}px) scale(${k}) translate(${-scx}px, ${-scy}px)`);

	// the top, hinged on the face's top edge and folded back
	plane(topSide, cx, cy + T, `translate(0, ${T}px) rotateX(90deg) translate(0, ${-T}px)`);
	plane(face, cx, cy, '');

	if (liquid) {
		const overX = 60;
		const overTop = 110;
		const overBot = 80;
		// only as wide as the slab and its side runs; from above the screen to below it
		const ox = -Math.ceil(overX / cell) * cell;
		const oy = -Math.ceil((top + overTop) / cell) * cell;
		const gw = Math.ceil((W + overX * 2) / cell);
		const gh = Math.ceil((vh + overBot - (top + oy)) / cell);
		canvas.style.left = `${left + ox}px`;
		canvas.style.top = `${top + oy}px`;
		canvas.style.width = `${gw * cell}px`;
		canvas.style.height = `${gh * cell}px`;
		plane(canvas, cx - ox, cy - oy, '');
		liquid.resize(gw, gh, cell, ox, oy, W, H);
		sim.setSize(W, H, cell, oy, oy + gh * cell, phone);
	}
	applyView(view.rx, view.ry, view.lx, view.ly, true);
}

/* ---------- light and tilt ---------- */

const pointer = { x: 0, y: 0, active: false, tx: 0, ty: 0 };
const aim = { nx: 0, ny: 0 };
const view = { rx: 0, ry: 0, lx: 0, ly: 0, lastT: '', lastS: '' };
let orient = null;

window.addEventListener(
	'pointermove',
	(e) => {
		pointer.x = e.clientX;
		pointer.y = e.clientY;
		pointer.active = true;
		if (reduce) requestStill();
	},
	{ passive: true },
);
document.documentElement.addEventListener('pointerleave', () => {
	pointer.active = false;
	if (reduce) requestStill();
});
window.addEventListener('pointerdown', (e) => {
	if (e.pointerType !== 'mouse') {
		pointer.x = e.clientX;
		pointer.y = e.clientY;
		pointer.active = true;
	}
});
window.addEventListener('pointerup', (e) => {
	if (e.pointerType !== 'mouse') pointer.active = false;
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

function clamp(v, a, b) {
	return v < a ? a : v > b ? b : v;
}

/** Where the light and the tilt want to be right now. */
function targets(time) {
	const { vw, vh, W, H, left, top } = geo;
	let nx;
	let ny;
	if (pointer.active) {
		nx = clamp((pointer.x / vw) * 2 - 1, -1, 1);
		ny = clamp((pointer.y / vh) * 2 - 1, -1, 1);
		pointer.tx = pointer.x - left;
		pointer.ty = pointer.y - top;
	} else if (orient) {
		nx = clamp((orient.g - orient.g0) / 25, -1, 1);
		ny = clamp((orient.b - orient.b0) / 25, -1, 1);
		pointer.tx = W * (0.5 + nx * 0.6);
		pointer.ty = H * (0.15 + ny * 0.5) - H * 0.3;
	} else {
		// at rest: a very slow sway, light up and to the left
		nx = Math.sin(time * 0.00011) * 0.18;
		ny = -0.08 + Math.sin(time * 0.00007 + 1.3) * 0.1;
		pointer.tx = W * (0.3 + nx * 0.25);
		pointer.ty = -H * 0.45;
	}
	aim.nx = nx;
	aim.ny = ny;
	return aim;
}

function applyView(rx, ry, lx, ly, force) {
	const tr = `rotateX(${rx.toFixed(3)}deg) rotateY(${ry.toFixed(3)}deg)`;
	if (tr !== view.lastT || force) {
		for (const p of planes) p.el.style.transform = p.pre + tr + p.post;
		view.lastT = tr;
	}
	const sx = clamp(lx, -200, geo.W + 200);
	const sy = clamp(ly, -260, geo.H + 200);
	const ts = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
	if (ts !== view.lastS) {
		sheen.style.transform = ts;
		view.lastS = ts;
	}
}

/* ---------- loop ---------- */

let raf = 0;
let last = 0;
const MAX_TILT_X = 2.4;
const MAX_TILT_Y = 3;

function frame(now) {
	raf = requestAnimationFrame(frame);
	const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
	last = now;
	const { nx, ny } = targets(now);
	const e = 1 - Math.exp(-dt * 2.2);
	view.ry += (nx * MAX_TILT_Y - view.ry) * e;
	view.rx += (-ny * MAX_TILT_X - view.rx) * e;
	const el = 1 - Math.exp(-dt * 3.5);
	view.lx += (pointer.tx - view.lx) * el;
	view.ly += (pointer.ty - view.ly) * el;
	applyView(view.rx, view.ry, view.lx, view.ly);
	if (liquid) {
		sim.step(dt);
		sim.emit(liquid);
		liquid.draw(view.lx, view.ly, 380, sim.time());
	}
}

function startLoop() {
	if (raf || reduce || document.hidden) return;
	last = 0;
	raf = requestAnimationFrame(frame);
}
function stopLoop() {
	cancelAnimationFrame(raf);
	raf = 0;
}

let stillQueued = 0;
function requestStill() {
	if (stillQueued) return;
	stillQueued = requestAnimationFrame(() => {
		stillQueued = 0;
		targets(0);
		view.lx = pointer.active ? pointer.tx : geo.W * 0.3;
		view.ly = pointer.active ? pointer.ty : -geo.H * 0.45;
		applyView(0, 0, view.lx, view.ly);
		if (liquid) {
			sim.emit(liquid);
			liquid.draw(view.lx, view.ly, 380, sim.time());
		}
	});
}

function boot() {
	layout();
	view.lx = geo.W * 0.3;
	view.ly = -geo.H * 0.45;
	if (reduce) {
		sim.settle(40);
		requestStill();
	} else {
		sim.reset();
		startLoop();
	}
}

let resizeT = 0;
window.addEventListener('resize', () => {
	clearTimeout(resizeT);
	resizeT = setTimeout(() => {
		layout();
		if (reduce) requestStill();
	}, 80);
});
document.addEventListener('visibilitychange', () => {
	if (document.hidden) stopLoop();
	else startLoop();
});
reduceMq.addEventListener('change', () => {
	reduce = reduceMq.matches;
	if (reduce) {
		stopLoop();
		sim.settle(40);
		requestStill();
	} else startLoop();
});
canvas.addEventListener('webglcontextlost', (e) => {
	e.preventDefault();
	stopLoop();
});

boot();
