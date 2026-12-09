// Sample 4 · Diorama. A flat painted dusk between two black bars, and one real 3D
// object standing in it: an open journal. The journal is the site. Its pages are
// HTML; the pins in the bottom bar, its page edges, a swipe or the arrow keys turn
// it to a section; the pointer (or the phone's tilt) moves the painting behind it.

import { sections } from './content.js';
import { glyph } from './glyphs.js';
import { paint } from './backdrop.js';
import { createBook } from './book.js';
import fontNormal from './font-normal.js';
import fontItalic from './font-italic.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const $ = (s) => document.querySelector(s);
const scene = $('#scene');
const bookEl = $('#journal');
const shadow = $('.shadow');
const live = $('#live');
const layers = {};
for (const l of document.querySelectorAll('.layer')) layers[l.dataset.depth] = l;

// one typeface, embedded: Newsreader (regular and italic, Latin subset)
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

// ---- the pins ----

const nav = $('.pins');
nav.innerHTML = sections
	.map(
		(s, i) =>
			`<button class="pin" type="button" data-i="${i}" aria-controls="journal"><span class="disc">${glyph(s.id)}</span><span class="lbl">${s.title}</span></button>`,
	)
	.join('');
const pins = [...nav.querySelectorAll('.pin')];
nav.addEventListener('click', (e) => {
	const b = e.target.closest('.pin');
	if (b) {
		book.skipIntro();
		book.turnTo(+b.dataset.i);
	}
});

let announced = -1;
const grabs = { l: $('.grab.l'), r: $('.grab.r') };
const book = createBook(bookEl, {
	count: sections.length,
	surface: scene,
	grabs,
	onSection(i) {
		pins.forEach((p, j) => p.setAttribute('aria-current', j === i ? 'true' : 'false'));
		bookEl.setAttribute('aria-labelledby', `h-${sections[i].id}`);
		try {
			history.replaceState(null, '', `#${sections[i].id}`);
		} catch {}
	},
	onTurnEnd(i) {
		if (announced !== -1 && announced !== i) live.textContent = sections[i].title;
		announced = i;
		// if the reader was inside the page that just left, put them at the new heading
		const a = document.activeElement;
		if (a && a !== document.body && bookEl.contains(a) && !a.closest('.grab')) {
			const h = document.getElementById(`h-${sections[i].id}`);
			if (h) {
				h.tabIndex = -1;
				h.focus({ preventScroll: true });
			}
		}
	},
});

// ---- layout: where the journal stands, and the painting around it ----

const G = { sw: 0, sh: 0, mode: '', tilt: 0, W: 0, H: 0 };

function layout() {
	const sw = scene.clientWidth;
	const sh = scene.clientHeight;
	if (!sw || !sh) return;
	const sillH = Math.round(Math.min(64, Math.max(24, sh * 0.075)));
	const sill = sh - sillH;
	const bottom = sill + Math.round(Math.min(11, sillH * 0.36));
	let W, H, bx, ox, tilt, persp, visL, visR;
	let single = sw < 820 || sw / sh < 1.02;
	if (!single) {
		const topMin = Math.max(70, sh * 0.13);
		H = Math.min(720, bottom - topMin);
		W = Math.round(H * 0.72);
		const maxW = Math.floor((sw - 170) / 2);
		if (W > maxW) {
			W = maxW;
			H = Math.round(W / 0.72);
		}
		if (H < 380) single = true; // too short for a spread: one page, read in turn
		bx = Math.round(sw / 2 - W);
		ox = W;
		tilt = 12;
		persp = 2300;
		visL = bx - 11;
		visR = bx + 2 * W + 11;
	}
	if (single) {
		// a band of sky over the page, smaller on a short screen
		const topMin = Math.round(Math.max(34, Math.min(90, (sh - 480) * 0.36 + 34)));
		W = Math.min(sw - 18 - 14, 470);
		H = Math.round(Math.min(bottom - topMin, W * 1.78));
		const spine = sw - W >= 120 ? Math.round((sw - W) / 2 + 12) : 18;
		bx = spine - W;
		ox = Math.round(W * 1.5);
		tilt = sh < 420 ? 4 : 7;
		persp = 1500;
		visL = Math.max(0, bx);
		visR = spine + W + 11;
	}
	const by = bottom - H;
	const poX = bx + ox;
	const poY = by + H * 0.28;
	const t = (tilt * Math.PI) / 180;
	const top = poY + (bottom - H * Math.cos(t) - poY) * (persp / (persp + H * Math.sin(t)));

	const s = scene.style;
	s.setProperty('--W', `${W}px`);
	s.setProperty('--H', `${H}px`);
	s.setProperty('--bx', `${bx}px`);
	s.setProperty('--by', `${by}px`);
	s.setProperty('--ox', `${ox}px`);
	s.setProperty('--persp', `${persp}px`);
	s.setProperty('--po', `${poX}px ${poY}px`);
	// page margins grow with the page
	s.setProperty('--px', `${Math.round(Math.max(26, Math.min(48, W * 0.1)))}px`);
	s.setProperty('--pt', `${Math.round(Math.max(26, Math.min(50, H * 0.075)))}px`);
	s.setProperty('--pb', `${Math.round(Math.max(40, Math.min(62, H * 0.095)))}px`);

	const mode = single ? 'single' : 'spread';
	book.setWidth(W);
	if (mode !== G.mode) book.setMode(mode);
	Object.assign(G, { sw, sh, mode, tilt, W, H });

	const p = paint({ sw, sh, top, bottom, left: visL, right: visR, sill, single });
	layers.sky.innerHTML = p.sky;
	layers.cloud.innerHTML = `<div class="drift" style="--dw:${-p.driftWidth}px;animation-duration:${Math.round(p.driftWidth / 5)}s">${p.clouds}</div>`;
	layers.far.innerHTML = p.far;
	layers.mid.innerHTML = p.mid;
	layers.near.innerHTML = p.near;

	// the journal's shadow on the ledge, thrown forward and to the right by the low sun
	const shW = visR - visL;
	shadow.style.left = `${visL + shW * 0.04}px`;
	shadow.style.top = `${bottom - 10}px`;
	shadow.style.width = `${shW * 1.02}px`;
	shadow.style.height = `${Math.max(22, sh - bottom + 6)}px`;

	// the grab zones sit flat over the journal's outer edges (where the page would be taken by hand)
	placeGrabs(single, W);
	applyPose(true);
}

function placeGrabs(single, W) {
	const pose0 = bookEl.style.transform;
	bookEl.style.transform = `rotateX(${G.tilt}deg)`;
	const r = bookEl.querySelector('.paper.r.static').getBoundingClientRect();
	const l = bookEl.querySelector('.paper.l.static').getBoundingClientRect();
	const sc = scene.getBoundingClientRect();
	bookEl.style.transform = pose0;
	const pad = Math.max(26, Math.min(48, W * 0.1));
	const zone = single ? 44 : Math.round(pad + 8);
	const out = 14;
	const set = (el, x, y, w, h) => Object.assign(el.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px`, width: `${Math.round(w)}px`, height: `${Math.round(h)}px` });
	if (single) {
		// a phone: the lower outer corner only, clear of the words
		const h = Math.min(110, r.height * 0.2);
		set(grabs.r, r.right - sc.left - zone + 6, r.bottom - sc.top - h, zone + out - 6, h + 6);
		grabs.l.hidden = true; // off screen on a phone: swipe right, or the pins, go back
	} else {
		grabs.l.hidden = false;
		set(grabs.r, r.right - sc.left - zone, r.top - sc.top, zone + out, r.height);
		set(grabs.l, l.left - sc.left - out, l.top - sc.top, zone + out, l.height);
	}
}

// ---- the pointer: the painting slides behind, the journal turns a little toward it ----

const pose = { x: 0, y: 0, tx: 0, ty: 0 };
const DEPTH = { sky: [16, 8], cloud: [14, 7], far: [11, 5.5], mid: [6, 3], near: [1.2, 0.6] };
let poseRaf = 0;

function applyPose(force) {
	const { x, y } = pose;
	for (const k in DEPTH) {
		const d = DEPTH[k];
		layers[k].style.transform = `translate3d(${(x * d[0]).toFixed(2)}px,${(y * d[1]).toFixed(2)}px,0)`;
	}
	shadow.style.transform = `translate3d(${(x * 1.2 - y * 0.4).toFixed(2)}px,${(y * 0.6).toFixed(2)}px,0)`;
	const ry = x * (G.mode === 'single' ? 2.2 : 3.2);
	const rx = G.tilt - y * 2;
	bookEl.style.transform = `rotateX(${rx.toFixed(3)}deg) rotateY(${ry.toFixed(3)}deg)`;
}

function poseFrame(now) {
	poseRaf = 0;
	const dt = Math.min(64, now - (poseFrame.last || now));
	poseFrame.last = now;
	const k = 1 - Math.exp(-dt / 420);
	pose.x += (pose.tx - pose.x) * k;
	pose.y += (pose.ty - pose.y) * k;
	const done = Math.abs(pose.tx - pose.x) < 0.005 && Math.abs(pose.ty - pose.y) < 0.005;
	if (done) {
		pose.x = pose.tx;
		pose.y = pose.ty;
	}
	applyPose();
	if (!done) wakePose();
	else poseFrame.last = 0;
}
function wakePose() {
	if (!poseRaf && !document.hidden) poseRaf = requestAnimationFrame(poseFrame);
}
function aim(x, y) {
	if (reduce.matches) return;
	pose.tx = Math.max(-1, Math.min(1, x));
	pose.ty = Math.max(-1, Math.min(1, y));
	wakePose();
}

addEventListener('pointermove', (e) => {
	if (e.pointerType !== 'mouse') return;
	aim((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
});
document.documentElement.addEventListener('pointerleave', () => aim(0, 0));

// a phone's tilt, where the browser gives it without asking
if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission !== 'function') {
	let base = null;
	addEventListener('deviceorientation', (e) => {
		if (e.gamma == null || e.beta == null) return;
		if (!base) base = { g: e.gamma, b: e.beta };
		// drift the rest position slowly, so holding the phone differently settles back
		base.g += (e.gamma - base.g) * 0.004;
		base.b += (e.beta - base.b) * 0.004;
		aim((e.gamma - base.g) / 18, (e.beta - base.b) / 18);
	});
}
document.addEventListener('visibilitychange', () => {
	if (!document.hidden) wakePose();
});
reduce.addEventListener?.('change', () => {
	pose.tx = pose.ty = pose.x = pose.y = 0;
	applyPose();
});

// ---- keys ----

addEventListener('keydown', (e) => {
	if (e.altKey || e.ctrlKey || e.metaKey) return;
	const t = e.target;
	if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
	let go = null;
	if (e.key === 'ArrowRight' || e.key === 'PageDown') go = 'next';
	else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go = 'prev';
	else if (e.key === 'Home') go = 0;
	else if (e.key === 'End') go = sections.length - 1;
	if (go === null) return;
	e.preventDefault();
	book.skipIntro();
	if (go === 'next') book.next();
	else if (go === 'prev') book.prev();
	else book.turnTo(go);
});

// a link to #resume (or the back button) opens that section
addEventListener('hashchange', () => {
	const i = sections.findIndex((s) => `#${s.id}` === location.hash);
	if (i >= 0 && i !== book.current) {
		book.skipIntro();
		book.turnTo(i);
	}
});

// ---- start ----

const fromHash = sections.findIndex((s) => `#${s.id}` === location.hash);
let ro;
function start() {
	layout();
	book.show(fromHash >= 0 ? fromHash : 0);
	announced = book.current;
	ro = new ResizeObserver(() => {
		clearTimeout(start.t);
		start.t = setTimeout(layout, 80);
	});
	ro.observe(scene);
	if (!reduce.matches) book.open(650, 1600);
	requestAnimationFrame(() => document.body.classList.remove('intro'));
	addEventListener('pointerdown', () => book.skipIntro(), { once: true, capture: true });
}
if (document.fonts && document.fonts.ready) {
	// wait a moment for the embedded face so the pages set once, but never long
	Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 250))]).then(start);
} else start();
