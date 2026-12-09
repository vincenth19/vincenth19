import { createWater } from './gl.js';

const $ = (id) => document.getElementById(id);
const face = $('face');
const panelsBox = $('panels');
const canvas = $('water');
const tablist = document.querySelector('[role="tablist"]');

const reduceMq = matchMedia('(prefers-reduced-motion: reduce)');
let reduce = reduceMq.matches;

const water = createWater(canvas);
if (!water) {
	canvas.style.display = 'none';
	document.documentElement.classList.add('nogl');
}

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
	const t = clamp((x - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};

/* ---------- sections ---------- */

const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
const panels = tabs.map((t) => $(t.getAttribute('aria-controls')));
let current = 0;

// the swell that rolls down the face after choosing a section
const surge = { t0: -1, panel: null, top: 0, height: 0, entered: false };

function select(i, focus) {
	i = (i + tabs.length) % tabs.length;
	if (focus) tabs[i].focus();
	if (i === current) return;
	tabs.forEach((t, j) => {
		const on = j === i;
		t.setAttribute('aria-selected', on ? 'true' : 'false');
		t.tabIndex = on ? 0 : -1;
		panels[j].hidden = !on;
		if (!on) panels[j].classList.remove('rev');
	});
	current = i;
	panelsBox.scrollTop = 0;
	moreHint();
	const p = panels[i];
	if (water && !reduce) {
		const fr = face.getBoundingClientRect();
		surge.top = p.getBoundingClientRect().top - fr.top;
		surge.height = p.offsetHeight;
		surge.panel = p;
		surge.t0 = clock();
		surge.entered = false;
		p.style.setProperty('--rev', '-60px');
		p.classList.add('rev');
	}
	buildTextMask();
	if (reduce) requestStill();
}

// when a section is taller than the stone (small screens), its foot fades
// out, so it reads as more to scroll rather than cut off
function moreHint() {
	const b = panelsBox;
	b.classList.toggle('more', b.scrollHeight - b.clientHeight - b.scrollTop > 2);
}
panelsBox.addEventListener('scroll', moreHint, { passive: true });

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

// swipe across the stone on touch screens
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

/* ---------- the stone's grain ---------- */

function grain() {
	const n = 160;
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

/* ---------- layout: the slab, the eye, the room ---------- */

const geo = {
	vw: 0,
	vh: 0,
	phone: false,
	L: 0,
	T: 0,
	W: 0,
	H: 0,
	D: 0,
	P: 1400,
	ex0: 0,
	ey0: 0,
	EX: 0,
	EY: 0,
	wallZ: -1000,
};

function layout() {
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	const phone = vw < 900;
	let W;
	let H;
	let T;
	let lift;
	let back;
	let P;
	if (phone) {
		const gutter = Math.max(14, Math.round(vw * 0.042));
		W = vw - gutter * 2;
		T = Math.round(clamp(vh * 0.085, 36, 80));
		const pool = Math.round(clamp(vh * 0.075, 50, 90));
		H = Math.max(300, vh - T - pool);
		P = 1500;
		lift = 330;
		back = 1100;
	} else {
		W = Math.round(Math.min(820, vw - 2 * Math.max(110, vw * 0.12)));
		H = Math.round(clamp(vh * 0.63, 360, 500));
		if (H > vh - 190) H = Math.max(300, vh - 190);
		T = Math.round(Math.min(vh * 0.2, vh - H - 150));
		P = 1400;
		lift = 380;
		back = 1050;
	}
	const D = Math.round(W * (phone ? 0.17 : 0.13));
	const L = Math.round((vw - W) / 2);
	Object.assign(geo, {
		vw,
		vh,
		phone,
		L,
		T,
		W,
		H,
		D,
		P,
		ex0: vw / 2,
		ey0: T - lift,
		EX: phone ? 46 : 110,
		EY: phone ? 30 : 60,
		wallZ: -(D + back),
	});

	face.style.left = `${L}px`;
	face.style.top = `${T}px`;
	face.style.width = `${W}px`;
	face.style.height = `${H}px`;
	tablist.setAttribute('aria-orientation', phone ? 'horizontal' : 'vertical');
	moreHint();

	if (!water) return;
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	water.resize(vw, vh, dpr > 1.25 ? dpr * 0.75 : dpr);

	// the long light on the far wall sits where the front of the slab's top
	// reflects it, so the top brightens toward the edge and runs straight on
	// into the bright line of the lip
	const pz = -D * 0.12;
	const iy = T - geo.ey0;
	const iz = pz - P;
	const t = (geo.wallZ - pz) / iz;
	const coveY = T - iy * t;
	water.setScene({
		L,
		T,
		W,
		H,
		D,
		wallZ: geo.wallZ,
		wall: [coveY, Math.max(56, H * 0.16), 2.4, 0.06],
		bevel: [phone ? 8 : 10, phone ? 4 : 5, 0.2, 0],
	});
	buildTextMask();
}

/* ---------- the words, as the pool sees them ---------- */

const mask = document.createElement('canvas');
const mctx = mask.getContext('2d', { willReadFrequently: true });
const range = document.createRange();
const MASK_SCALE = 0.5;
const WORD = /\S+/g;

function lum(color) {
	const m = color.match(/[\d.]+/g);
	if (!m) return 1;
	return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 220;
}

function buildTextMask() {
	if (!water) return;
	const s = MASK_SCALE;
	const w = Math.max(4, Math.round(geo.W * s));
	const h = Math.max(4, Math.round(geo.H * s));
	if (mask.width !== w || mask.height !== h) {
		mask.width = w;
		mask.height = h;
	}
	mctx.globalCompositeOperation = 'source-over';
	mctx.globalAlpha = 1;
	mctx.fillStyle = '#000';
	mctx.fillRect(0, 0, w, h);
	mctx.globalCompositeOperation = 'lighter';
	const fr = face.getBoundingClientRect();
	const walker = document.createTreeWalker(face, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		if (!n.nodeValue.trim()) continue;
		const el = n.parentElement;
		if (!el || el.closest('.vh')) continue;
		const panel = el.closest('.panel');
		if (panel?.hidden) continue;
		mctx.fillStyle = panel ? '#00ff00' : '#ff0000';
		mctx.globalAlpha = clamp(lum(getComputedStyle(el).color), 0.2, 1);
		// word by word, so the pool shows words, not bars
		const text = n.nodeValue;
		WORD.lastIndex = 0;
		for (let m = WORD.exec(text); m; m = WORD.exec(text)) {
			range.setStart(n, m.index);
			range.setEnd(n, m.index + m[0].length);
			for (const r of range.getClientRects()) {
				const x = (r.left - fr.left) * s;
				const y = (r.top - fr.top + r.height * 0.3) * s;
				mctx.fillRect(x, y, r.width * s, r.height * 0.42 * s);
			}
		}
	}
	water.setTextMask(mask);
}

/* ---------- the eye follows the pointer or the phone ---------- */

const pointer = { x: 0, y: 0, active: false };
let orient = null;

window.addEventListener(
	'pointermove',
	(e) => {
		if (e.pointerType !== 'mouse' && !pointer.active) return;
		pointer.x = e.clientX;
		pointer.y = e.clientY;
		pointer.active = true;
	},
	{ passive: true },
);
document.documentElement.addEventListener('pointerleave', () => {
	pointer.active = false;
});
window.addEventListener('pointerdown', (e) => {
	if (e.pointerType === 'mouse') return;
	pointer.x = e.clientX;
	pointer.y = e.clientY;
	pointer.active = true;
});
const release = (e) => {
	if (e.pointerType !== 'mouse') pointer.active = false;
};
window.addEventListener('pointerup', release);
window.addEventListener('pointercancel', release);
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

const eye = { x: 0, y: 0 };

function eyeTarget(t, out) {
	let nx;
	let ny;
	if (pointer.active) {
		nx = clamp((pointer.x / geo.vw) * 2 - 1, -1, 1);
		ny = clamp((pointer.y / geo.vh) * 2 - 1, -1, 1);
	} else if (orient) {
		nx = clamp((orient.g - orient.g0) / 22, -1, 1);
		ny = clamp((orient.b - orient.b0) / 22, -1, 1);
	} else {
		// at rest, the eye drifts very slowly, so the light slides on the water
		nx = Math.sin(t * 0.085) * 0.4;
		ny = Math.sin(t * 0.061 + 1.2) * 0.3;
	}
	out.x = geo.ex0 + nx * geo.EX;
	out.y = geo.ey0 + ny * geo.EY;
}

/* ---------- the pool's rings ---------- */

const rings = [];
for (let i = 0; i < 4; i++) rings.push({ x: 0, z: 0, born: -100, age: 99, amp: 0 });
let nextRing = 0;

function ring(t, amp) {
	let slot = rings[0];
	for (let i = 1; i < rings.length; i++) if (rings[i].born < slot.born) slot = rings[i];
	slot.x = geo.L + geo.W * (0.08 + Math.random() * 0.84);
	slot.z = 3 + Math.random() * 7;
	slot.born = t;
	slot.amp = amp;
}

/* ---------- one frame ---------- */

const frameState = {
	ex: 0,
	ey: 0,
	P: 1400,
	flow: [0, 0, 0, 0],
	flow2: [0, 0, 0, 0],
	pool: [0, 0, 0, 0],
	surge: [1e5, 0, 0, 0],
	rings,
};
const target = { x: 0, y: 0 };
const T0 = performance.now();
const clock = () => (performance.now() - T0) / 1000;

function wrap(v, m) {
	return v - Math.floor(v / m) * m;
}

function step(t) {
	const f = frameState;
	f.ex = eye.x;
	f.ey = eye.y;
	f.P = geo.P;
	// the sheet falls at a calm, steady speed; each layer is wrapped where the
	// noise repeats (256 cells), so it runs forever without a seam
	f.flow[0] = wrap((t * 44) / 34, 256);
	f.flow[1] = wrap((t * 57) / 47, 256);
	f.flow[2] = 0;
	f.flow[3] = wrap((t * 15) / 42, 256);
	f.flow2[0] = wrap((t * 52) / 30, 256);
	f.flow2[1] = wrap((t * 40) / 70, 256);
	f.flow2[2] = wrap(t * 0.9, 256);
	f.pool[0] = wrap(t * 0.011, 256);
	f.pool[1] = wrap(t * 0.017, 256);
	f.pool[2] = wrap(t * 2.3, TAU);
	f.pool[3] = wrap(t * 0.05, 256);

	// the swell
	const s = f.surge;
	if (surge.t0 >= 0) {
		const age = t - surge.t0;
		const speed = Math.max(300, geo.H / 1.2);
		const front = -50 + age * speed;
		s[0] = front;
		s[1] = smooth(0, 0.3, age) * (1 - smooth(geo.H * 0.8, geo.H + 70, front));
		s[2] = age < 0.9 ? Math.sin((Math.PI * age) / 0.9) : 0;
		const arrive = (geo.H + 20) / speed - 50 / speed;
		const ea = age - arrive;
		s[3] = ea > 0 && ea < 1.8 ? Math.sin((Math.PI * ea) / 1.8) : 0;
		if (!surge.entered && ea > 0) {
			surge.entered = true;
			ring(t, 1.25);
		}
		if (surge.panel) {
			surge.panel.style.setProperty('--rev', `${(front - surge.top + 34).toFixed(1)}px`);
			if (front - surge.top > surge.height + 80) {
				surge.panel.classList.remove('rev');
				surge.panel = null;
			}
		}
		if (age > arrive + 2 && !surge.panel) surge.t0 = -1;
	} else {
		s[0] = 1e5;
		s[1] = 0;
		s[2] = 0;
		s[3] = 0;
	}

	// rings
	if (t > nextRing) {
		ring(t, 0.7 + Math.random() * 0.3);
		nextRing = t + 2.6 + Math.random() * 2.6;
	}
	for (let i = 0; i < rings.length; i++) {
		const r = rings[i];
		r.age = t - r.born;
		if (r.age > 16) r.amp = 0;
	}
}

let raf = 0;
let last = 0;

function frame(now) {
	raf = requestAnimationFrame(frame);
	const t = (now - T0) / 1000;
	const dt = last ? Math.min(0.05, t - last) : 1 / 60;
	last = t;
	eyeTarget(t, target);
	const e = 1 - Math.exp(-dt * 1.8);
	eye.x += (target.x - eye.x) * e;
	eye.y += (target.y - eye.y) * e;
	step(t);
	water.render(frameState);
}

function startLoop() {
	if (raf || reduce || document.hidden || !water) return;
	last = 0;
	raf = requestAnimationFrame(frame);
}
function stopLoop() {
	cancelAnimationFrame(raf);
	raf = 0;
}

// the still version: one quiet moment of the same water
let stillQueued = 0;
function requestStill() {
	if (stillQueued || !water) return;
	stillQueued = requestAnimationFrame(() => {
		stillQueued = 0;
		const t = 41.3;
		eye.x = geo.ex0;
		eye.y = geo.ey0;
		surge.t0 = -1;
		for (const p of panels) p.classList.remove('rev');
		rings[0].x = geo.L + geo.W * 0.3;
		rings[0].z = 6;
		rings[0].born = t - 3.4;
		rings[0].amp = 0.8;
		rings[1].x = geo.L + geo.W * 0.74;
		rings[1].z = 5;
		rings[1].born = t - 6.8;
		rings[1].amp = 0.9;
		rings[2].amp = 0;
		rings[3].amp = 0;
		nextRing = Infinity;
		step(t);
		water.render(frameState);
	});
}

function boot() {
	layout();
	eye.x = geo.ex0;
	eye.y = geo.ey0;
	if (reduce) requestStill();
	else {
		nextRing = 0.8;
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
		requestStill();
	} else {
		nextRing = clock() + 1;
		startLoop();
	}
});
canvas.addEventListener('webglcontextlost', (e) => {
	e.preventDefault();
	stopLoop();
});

boot();
