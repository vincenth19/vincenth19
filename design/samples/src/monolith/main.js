import { atlas, glyphSvg } from './glyphs.js';
import { FRAG, VERT } from './shader.js';

/*
 * Sample 1 · Monolith. A dark stone with four faces, one per section, drawn in
 * two colours. Turn it by dragging, with the arrows beside it, the arrow keys
 * or the tabs; the face toward you is the section shown beside it in HTML.
 */

const Q = Math.PI / 2;
const W = 0.5; // half the width of a face
const H = 2.4; // height of the body
const P = 0.46; // height of the pointed top
const REST = -0.56; // never face-on: the stone rests a third of the way round
const AIM_Y = 1.38; // what the camera looks at
const LIGHT = { az: -1.35, el: 0.52, dist: 4.6 }; // low and near, from the left
const SECTIONS = ['Projects', 'Writing', 'Resume', 'Contact'];

const $ = (s) => document.querySelector(s);
const canvas = $('#stage');
const stage = $('.stage');
const prevBtn = $('.turn.prev');
const nextBtn = $('.turn.next');
const tabs = [...document.querySelectorAll('[role="tab"]')];
const panels = [...document.querySelectorAll('[role="tabpanel"]')];
const live = $('#live');

const motion = matchMedia('(prefers-reduced-motion: reduce)');
let still = motion.matches;

// the glyph beside each heading
for (const h of document.querySelectorAll('[data-glyph]')) {
	h.insertAdjacentHTML('afterbegin', glyphSvg(Number(h.dataset.glyph)));
}

/* ------------------------------------------------------------------ state */

let theta = 0; // how far the stone has turned (radians); face i is front at -i * Q
let omega = 0;
let target = 0;
let shown = 0; // the section in the panel
let dragging = false;
let dragId = -1;
let dragX0 = 0;
let dragTheta0 = 0;
let dragMoved = false;
let lastX = 0;
let lastT = 0;
let velX = 0;
let monoWidth = 200; // on screen, px; sets how far a drag turns it

let pointerX = 0; // -1..1, for a little parallax with a mouse
let pointerY = 0;
let lookX = 0;
let lookY = 0;

let glintAt = 2.4; // seconds; the first one comes soon
let glint = 0;
const GLINT_LEN = 2.6;

const idx = (a) => (((Math.round(-a / Q) % 4) + 4) % 4);

/* ---------------------------------------------------------------- layout */

let phone = false;
let cssW = 1;
let cssH = 1;
let rw = 1; // render size, px
let rh = 1;
let pxCss = 2; // one render pixel, in CSS px
let shift = 0; // where the stone sits across the screen (ndc)
let lift = 0; // and up it: a shifted lens, so its sides stay upright
let place = 0; // where its middle should be, top to bottom (ndc)
let tanY = 0.2;
let tanX = 0.3;

// the stacked layout: phones, portrait tablets, short landscape screens
const stacked = matchMedia('(max-width: 759px), (max-aspect-ratio: 4/5), (max-height: 520px)');

function layout() {
	phone = stacked.matches;
	const dpr = window.devicePixelRatio || 1;
	cssW = stage.clientWidth;
	cssH = stage.clientHeight;
	// one dither pixel is a whole number of device pixels, about 2 CSS px
	// (1.5 on a phone), so it stays crisp when the browser scales it up
	const dev = Math.max(1, Math.round((phone ? 1.5 : 2) * dpr - 0.01));
	pxCss = dev / dpr;
	rw = Math.ceil(cssW / pxCss);
	rh = Math.ceil(cssH / pxCss);
	canvas.width = rw;
	canvas.height = rh;
	canvas.style.width = `${rw * pxCss}px`;
	canvas.style.height = `${rh * pxCss}px`;
	document.documentElement.style.setProperty('--px', `${pxCss}px`);

	shift = phone ? 0 : -0.3;
	place = phone ? 0.02 : -0.03;
	const share = phone ? 0.72 : 0.6; // of the height the stone takes (on a phone it fills its band)
	tanY = (H + P) / share / 2 / CAM_DIST;
	tanX = tanY * (rw / rh); // the drawn canvas, a little larger than the stage
	placeArrows();
	makeArrows();
	dirty = true;
}

/* ---------------------------------------------------------------- camera */

const CAM_DIST = 11;
const CAM_RISE = 1.95; // how far above the stone's middle the eye is
// world space, rebuilt each frame without allocating
const cam = new Float32Array(3);
const fwd = new Float32Array(3);
const right = new Float32Array(3);
const up = new Float32Array(3);
const light = new Float32Array(3);
const spot = new Float32Array(3);
// the same, in the stone's own frame
const camL = new Float32Array(3);
const fwdL = new Float32Array(3);
const rightL = new Float32Array(3);
const upL = new Float32Array(3);
const lightL = new Float32Array(3);
const spotL = new Float32Array(3);
const glintL = new Float32Array(3);
// a faint fill from the right and in front
const fill = new Float32Array([Math.sin(0.9) * 0.96, 0.28, Math.cos(0.9) * 0.96]);
const fillL = new Float32Array(3);

function aim(az, rise) {
	// a level camera above the stone: verticals stay vertical, as with a
	// shift lens, and the top is seen from above
	const y = AIM_Y + CAM_RISE + rise;
	cam[0] = CAM_DIST * Math.sin(az);
	cam[1] = y;
	cam[2] = CAM_DIST * Math.cos(az);
	fwd[0] = -Math.sin(az);
	fwd[1] = 0;
	fwd[2] = -Math.cos(az);
	right[0] = Math.cos(az);
	right[1] = 0;
	right[2] = -Math.sin(az);
	up[0] = 0;
	up[1] = 1;
	up[2] = 0;
	lift = place - (AIM_Y - y) / (CAM_DIST * tanY);
}

function norm(v) {
	const l = Math.hypot(v[0], v[1], v[2]) || 1;
	v[0] /= l;
	v[1] /= l;
	v[2] /= l;
}

// rotate about y by a, as three.js does
function rotY(src, a, dst) {
	const c = Math.cos(a);
	const s = Math.sin(a);
	const x = src[0];
	const z = src[2];
	dst[0] = c * x + s * z;
	dst[1] = src[1];
	dst[2] = -s * x + c * z;
}

{
	const az = LIGHT.az;
	light[0] = LIGHT.dist * Math.cos(LIGHT.el) * Math.sin(az);
	light[1] = 1.2 + LIGHT.dist * Math.sin(LIGHT.el);
	light[2] = LIGHT.dist * Math.cos(LIGHT.el) * Math.cos(az);
	spot[0] = -light[0];
	spot[1] = 1.35 - light[1];
	spot[2] = -light[2];
	norm(spot);
}

// the solid's planes, in its own frame: four sides, four roof planes, the base
const planes = new Float32Array(36);
for (let i = 0; i < 4; i++) {
	const sx = Math.round(Math.sin(i * Q));
	const sz = Math.round(Math.cos(i * Q));
	planes.set([sx, 0, sz, W], i * 4);
	const n = [sx * P, W, sz * P];
	const l = Math.hypot(...n);
	planes.set([n[0] / l, n[1] / l, n[2] / l, ((n[1] / l) * (H + P))], 16 + i * 4);
}
planes.set([0, -1, 0, 0], 32);

/** Puts the camera and lamp into the stone's frame for a given turn. */
function frameFor(yaw) {
	rotY(cam, -yaw, camL);
	rotY(fwd, -yaw, fwdL);
	rotY(right, -yaw, rightL);
	rotY(up, -yaw, upL);
	rotY(light, -yaw, lightL);
	rotY(spot, -yaw, spotL);
	rotY(fill, -yaw, fillL);
}

/** A point in the stone's frame to screen, in render px (y up). Writes out[0..1]. */
const proj = new Float32Array(2);
function project(x, y, z) {
	const vx = x - camL[0];
	const vy = y - camL[1];
	const vz = z - camL[2];
	const d = vx * fwdL[0] + vy * fwdL[1] + vz * fwdL[2];
	const nx = (vx * rightL[0] + vy * rightL[1] + vz * rightL[2]) / (d * tanX) + shift;
	const ny = (vx * upL[0] + vy * upL[1] + vz * upL[2]) / (d * tanY) + lift;
	proj[0] = ((nx + 1) / 2) * rw;
	proj[1] = ((ny + 1) / 2) * rh;
}

/** Which plane of the solid a screen point (CSS px) lands on, or -1. */
function pick(cx, cy) {
	const nx = (cx / (rw * pxCss)) * 2 - 1 - shift;
	const ny = 1 - (cy / (rh * pxCss)) * 2 - lift;
	let dx = fwdL[0] + nx * tanX * rightL[0] + ny * tanY * upL[0];
	let dy = fwdL[1] + nx * tanX * rightL[1] + ny * tanY * upL[1];
	let dz = fwdL[2] + nx * tanX * rightL[2] + ny * tanY * upL[2];
	let tin = -1e9;
	let tout = 1e9;
	let face = -1;
	for (let i = 0; i < 9; i++) {
		const o = i * 4;
		const dn = planes[o] * dx + planes[o + 1] * dy + planes[o + 2] * dz;
		const num = planes[o + 3] - (planes[o] * camL[0] + planes[o + 1] * camL[1] + planes[o + 2] * camL[2]);
		if (dn < 0) {
			const t = num / dn;
			if (t > tin) {
				tin = t;
				face = i;
			}
		} else if (dn > 0) tout = Math.min(tout, num / dn);
		else if (num < 0) return -1;
	}
	return tin <= tout && tin > 0 ? face : -1;
}

/* ---------------------------------------------------------------- arrows */

/**
 * A curved arrow as 1-bit pixel art: part of a ring around the stone's side,
 * from the back to the front, its head pointing in toward the face it brings
 * round. Drawn for the right side, mirrored for the left.
 */
function arrowPixels() {
	const w = 12;
	const h = 17;
	const on = new Uint8Array(w * h);
	const pts = [];
	const cx = 2.2;
	const cy = 8;
	for (let a = -1.78; a <= 1.62; a += 0.01) {
		const x = Math.round(cx + 7.2 * Math.cos(a));
		const y = Math.round(cy + 5.9 * Math.sin(a));
		const last = pts[pts.length - 1];
		if (!last || last[0] !== x || last[1] !== y) pts.push([x, y]);
	}
	// pixel-perfect: drop the corner of any L-shaped step
	const clean = [];
	for (let i = 0; i < pts.length; i++) {
		const a = clean[clean.length - 1];
		const b = pts[i + 1];
		const p = pts[i];
		if (a && b && Math.abs(a[0] - b[0]) === 1 && Math.abs(a[1] - b[1]) === 1) continue;
		clean.push(p);
	}
	for (const [x, y] of clean) if (x >= 0 && x < w && y >= 0 && y < h) on[y * w + x] = 1;
	// the head, pointing left, at the arc's front end
	const [ex, ey] = clean[clean.length - 1];
	for (const [dx, dy] of [
		[-1, 0],
		[0, -1],
		[1, -2],
		[0, 1],
		[1, 2],
	]) {
		const x = ex + dx;
		const y = ey + dy;
		if (x >= 0 && x < w && y >= 0 && y < h) on[y * w + x] = 1;
	}
	return { w, h, on };
}

let arrowArt = null;
function makeArrows() {
	if (!arrowArt) arrowArt = arrowPixels();
	const { w, h, on } = arrowArt;
	for (const [btn, flip] of [
		[nextBtn, false],
		[prevBtn, true],
	]) {
		let c = btn.querySelector('canvas');
		if (!c) {
			c = document.createElement('canvas');
			c.setAttribute('aria-hidden', 'true');
			btn.append(c);
			c.width = w;
			c.height = h;
			const x = c.getContext('2d');
			const img = x.createImageData(w, h);
			for (let i = 0; i < w * h; i++) {
				const sx = i % w;
				const sy = (i / w) | 0;
				const src = on[sy * w + (flip ? w - 1 - sx : sx)];
				img.data[i * 4] = 230;
				img.data[i * 4 + 1] = 224;
				img.data[i * 4 + 2] = 207;
				img.data[i * 4 + 3] = src ? 255 : 0;
			}
			x.putImageData(img, 0, 0);
		}
		c.style.width = `${w * pxCss}px`;
		c.style.height = `${h * pxCss}px`;
	}
}

/** Puts the arrows just outside the stone's sides, a little below the middle. */
function placeArrows() {
	aim(0, 0);
	frameFor(REST);
	let minX = 1e9;
	let maxX = -1e9;
	let ys = 0;
	for (const [x, z] of [
		[W, W],
		[W, -W],
		[-W, W],
		[-W, -W],
	]) {
		project(x, 1.0, z);
		minX = Math.min(minX, proj[0]);
		maxX = Math.max(maxX, proj[0]);
		ys += proj[1];
	}
	const k = pxCss;
	const y = (rh - ys / 4) * k;
	monoWidth = (maxX - minX) * k;
	const gap = phone ? 26 : 40;
	// on a phone the stone sits by the screen's edge: the arrows stay on it
	const edge = 24 + (phone ? 4 : 0);
	stage.style.setProperty('--arrow-y', `${y}px`);
	stage.style.setProperty('--arrow-l', `${Math.max(edge, minX * k - gap)}px`);
	stage.style.setProperty('--arrow-r', `${Math.min(cssW - edge, maxX * k + gap)}px`);
	// the top of the stone, so the desktop text can start level with it
	project(0, H, W);
	document.documentElement.style.setProperty('--stone-top', `${(rh - proj[1]) * k}px`);
	document.documentElement.style.setProperty('--stone-right', `${maxX * k}px`);
}

/* ---------------------------------------------------------------- WebGL */

let gl = canvas.getContext('webgl2', {
	alpha: false,
	antialias: false,
	depth: false,
	stencil: false,
	powerPreference: 'low-power',
});
let U = {};
let prog = null;

function compile(type, src) {
	const s = gl.createShader(type);
	gl.shaderSource(s, src);
	gl.compileShader(s);
	if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
	return s;
}

function initGL() {
	prog = gl.createProgram();
	gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
	gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
	gl.linkProgram(prog);
	if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
	gl.useProgram(prog);
	const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
	for (let i = 0; i < n; i++) {
		const name = gl.getActiveUniform(prog, i).name.replace('[0]', '');
		U[name] = gl.getUniformLocation(prog, name);
	}
	gl.bindVertexArray(gl.createVertexArray());

	const tex = gl.createTexture();
	gl.activeTexture(gl.TEXTURE0);
	gl.bindTexture(gl.TEXTURE_2D, tex);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas());
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	gl.uniform1i(U.uGlyph, 0);
	gl.uniform4fv(U.uPl, planes);
	gl.uniform2f(U.uSpot, Math.cos(0.62), Math.cos(0.2));
	gl.uniform3f(U.uInk, 12 / 255, 11 / 255, 10 / 255);
	gl.uniform3f(U.uBone, 230 / 255, 224 / 255, 207 / 255);
	gl.uniform2f(U.uGlyphAt, 0.6, 1.66);
}

if (gl) {
	try {
		initGL();
	} catch (e) {
		console.warn(e);
		gl = null;
	}
}
if (!gl) document.documentElement.classList.add('no-gl');

/* ---------------------------------------------------------------- glint */

/**
 * Now and then the light runs along the roof's outline: up the left slope,
 * over the point, down the right. Returns its strength (0 when there is none)
 * and leaves where it is in glintL.
 */
const corner = new Float32Array(4);
const CORNERS = new Float32Array([W, W, W, -W, -W, W, -W, -W]);
function glintAtTime(t, turning) {
	if (still || t < glintAt) return 0;
	const s = (t - glintAt) / GLINT_LEN;
	if (s >= 1) {
		glintAt = t + 7 + Math.random() * 6;
		return 0;
	}
	// the roof corners furthest left and right on screen
	let lo = 1e9;
	let hi = -1e9;
	for (let i = 0; i < 8; i += 2) {
		const x = CORNERS[i];
		const z = CORNERS[i + 1];
		project(x, H, z);
		if (proj[0] < lo) {
			lo = proj[0];
			corner[0] = x;
			corner[1] = z;
		}
		if (proj[0] > hi) {
			hi = proj[0];
			corner[2] = x;
			corner[3] = z;
		}
	}
	const e = s * s * (3 - 2 * s);
	if (e < 0.5) {
		const k = e * 2;
		glintL[0] = corner[0] * (1 - k);
		glintL[1] = H + P * k;
		glintL[2] = corner[1] * (1 - k);
	} else {
		const k = (e - 0.5) * 2;
		glintL[0] = corner[2] * k;
		glintL[1] = H + P * (1 - k);
		glintL[2] = corner[3] * k;
	}
	const strength = Math.sin(Math.PI * s) ** 1.6;
	return turning ? strength * 0.3 : strength;
}

/* ---------------------------------------------------------------- frame */

let dirty = true;
let raf = 0;
let last = 0;
let lastDraw = 0;
let running = false;
let pageShown = !document.hidden;
let stageShown = true;

function stepSpring(dt) {
	if (dragging) return true;
	if (still) {
		theta = target;
		omega = 0;
		return false;
	}
	// a heavy stone: critically damped, settles in under a second
	const k = 38;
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

function frame(now) {
	raf = 0;
	if (!running) return;
	const t = now / 1000;
	const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
	last = now;

	const turning = stepSpring(dt);
	if (dragging || turning) syncPanel();

	let busy = turning || dragging;
	if (!still) {
		const f = 1 - Math.exp(-dt * 2.5);
		lookX += (pointerX - lookX) * f;
		lookY += (pointerY - lookY) * f;
		if (Math.abs(pointerX - lookX) + Math.abs(pointerY - lookY) > 0.002) busy = true;
	}
	const sway = still ? 0 : 0.045 * Math.sin((t * Math.PI * 2) / 17) + 0.012 * Math.sin((t * Math.PI * 2) / 7.1);
	const yaw = theta + REST + sway;

	aim(still ? 0 : -lookX * 0.07, still ? 0 : lookY * 0.35);
	frameFor(yaw);
	glint = gl ? glintAtTime(t, turning || dragging) : 0;
	if (glint > 0) busy = true;

	// idle: the sway is slow, 30 frames a second is plenty
	const due = busy || dirty || (!still && now - lastDraw > 32);
	if (gl && due) {
		draw();
		lastDraw = now;
		dirty = false;
	}
	if (still && !busy && !dirty) {
		running = false;
		return;
	}
	raf = requestAnimationFrame(frame);
}

function draw() {
	gl.viewport(0, 0, rw, rh);
	gl.uniform2f(U.uRes, rw, rh);
	gl.uniform3fv(U.uCam, camL);
	gl.uniform3fv(U.uRight, rightL);
	gl.uniform3fv(U.uUp, upL);
	gl.uniform3fv(U.uFwd, fwdL);
	gl.uniform4f(U.uLens, tanX, tanY, shift, lift);
	gl.uniform3fv(U.uLight, lightL);
	gl.uniform3fv(U.uSpotDir, spotL);
	gl.uniform3fv(U.uFill, fillL);
	gl.uniform4f(U.uGlint, glintL[0], glintL[1], glintL[2], glint);
	if (glint > 0) {
		project(glintL[0], glintL[1], glintL[2]);
		gl.uniform3f(U.uSpark, Math.floor(proj[0]) + 0.5, Math.floor(proj[1]) + 0.5, glint);
	} else gl.uniform3f(U.uSpark, 0, 0, 0);
	gl.uniform1f(U.uSparkLen, phone ? 7 : 10);
	gl.drawArrays(gl.TRIANGLES, 0, 3);
}

function wake() {
	dirty = true;
	if (!running && pageShown && stageShown) {
		running = true;
		last = 0;
		raf = requestAnimationFrame(frame);
	}
}

function sleep() {
	running = false;
	if (raf) cancelAnimationFrame(raf);
	raf = 0;
}

document.addEventListener('visibilitychange', () => {
	pageShown = !document.hidden;
	if (pageShown) wake();
	else sleep();
});

// on a phone the stone scrolls away with the page; stop drawing it then
if ('IntersectionObserver' in window) {
	new IntersectionObserver((entries) => {
		stageShown = entries[entries.length - 1].isIntersecting;
		if (stageShown) wake();
		else sleep();
	}).observe(stage);
}

motion.addEventListener('change', (e) => {
	still = e.matches;
	wake();
});

/* ---------------------------------------------------------------- panel */

let swapTimer = 0;

function syncPanel() {
	const i = dragging ? idx(theta) : idx(target);
	if (i !== shown) showPanel(i);
}

function showPanel(i) {
	const from = shown;
	shown = i;
	// which way it turned, for the text's small slide
	const dir = (i - from + 4) % 4 === 1 ? 1 : -1;
	tabs.forEach((t, k) => {
		t.setAttribute('aria-selected', String(k === i));
		t.tabIndex = k === i ? 0 : -1;
	});
	const n = (i + 1) % 4;
	const p = (i + 3) % 4;
	nextBtn.setAttribute('aria-label', `Turn to ${SECTIONS[n]}`);
	prevBtn.setAttribute('aria-label', `Turn to ${SECTIONS[p]}`);
	nextBtn.title = SECTIONS[n];
	prevBtn.title = SECTIONS[p];
	if (from !== i) live.textContent = `${SECTIONS[i]}, side ${i + 1} of 4`;

	clearTimeout(swapTimer);
	if (still) {
		panels.forEach((el, k) => {
			el.hidden = k !== i;
			el.classList.remove('out');
		});
		return;
	}
	for (const el of panels) if (!el.hidden) el.style.setProperty('--dir', String(dir));
	for (const el of panels) if (!el.hidden) el.classList.add('out');
	swapTimer = setTimeout(() => {
		panels.forEach((el, k) => {
			el.hidden = k !== i;
			el.classList.toggle('out', k === i);
		});
		const el = panels[i];
		el.style.setProperty('--dir', String(-dir));
		requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('out')));
	}, 170);
}

/* ---------------------------------------------------------------- input */

function turn(steps) {
	target -= steps * Q;
	if (still) theta = target;
	syncPanel();
	wake();
}

function turnTo(i) {
	let steps = (((i - idx(target)) % 4) + 4) % 4;
	if (steps === 3) steps = -1;
	if (steps) turn(steps);
}

nextBtn.addEventListener('click', () => turn(1));
prevBtn.addEventListener('click', () => turn(-1));

tabs.forEach((t, i) => {
	t.addEventListener('click', () => turnTo(i));
});

document.addEventListener('keydown', (e) => {
	if (e.altKey || e.ctrlKey || e.metaKey) return;
	// inside the section's own text, the arrow keys are left alone
	if (e.target instanceof Element && e.target.closest('.panels')) return;
	const onTab = e.target instanceof Element && e.target.getAttribute('role') === 'tab';
	let go = null;
	if (e.key === 'ArrowRight') go = () => turn(1);
	else if (e.key === 'ArrowLeft') go = () => turn(-1);
	else if (onTab && e.key === 'Home') go = () => turnTo(0);
	else if (onTab && e.key === 'End') go = () => turnTo(3);
	if (!go) return;
	e.preventDefault();
	go();
	if (onTab) tabs[idx(target)].focus();
});

canvas.addEventListener('pointerdown', (e) => {
	if (e.button !== 0) return;
	dragging = true;
	dragId = e.pointerId;
	dragX0 = lastX = e.clientX;
	lastT = e.timeStamp;
	velX = 0;
	dragTheta0 = theta;
	dragMoved = false;
	omega = 0;
	canvas.setPointerCapture(e.pointerId);
	canvas.classList.add('grabbing');
	wake();
});

canvas.addEventListener('pointermove', (e) => {
	if (e.pointerType === 'mouse' && !phone) {
		pointerX = (e.clientX / innerWidth) * 2 - 1;
		pointerY = (e.clientY / innerHeight) * 2 - 1;
		wake();
	}
	if (!dragging || e.pointerId !== dragId) {
		if (e.pointerType === 'mouse') hover(e);
		return;
	}
	const dx = e.clientX - dragX0;
	if (Math.abs(dx) > 4) dragMoved = true;
	const dt = Math.max(1, e.timeStamp - lastT);
	velX = velX * 0.5 + ((e.clientX - lastX) / dt) * 0.5;
	lastX = e.clientX;
	lastT = e.timeStamp;
	theta = dragTheta0 + dx * perPx();
	if (still) target = theta;
	syncPanel();
	wake();
});

function perPx() {
	return Q / Math.max(120, monoWidth * 1.4);
}

function release(e) {
	if (!dragging || e.pointerId !== dragId) return;
	dragging = false;
	canvas.classList.remove('grabbing');
	if (!dragMoved) {
		// a click on the face beside the front one turns to it
		const r = canvas.getBoundingClientRect();
		const f = pick(e.clientX - r.left, e.clientY - r.top);
		const front = idx(theta);
		if (f >= 0 && f < 8 && f % 4 !== front) turnTo(f % 4);
		else {
			target = Math.round(theta / Q) * Q;
			wake();
		}
		return;
	}
	// let the flick carry it, then settle on the nearest face
	const fling = e.timeStamp - lastT > 80 ? 0 : velX * perPx() * 1000;
	omega = still ? 0 : fling;
	const ahead = theta + fling * 0.22;
	const start = Math.round(dragTheta0 / Q) * Q;
	target = Math.max(start - 2 * Q, Math.min(start + 2 * Q, Math.round(ahead / Q) * Q));
	if (still) theta = target;
	syncPanel();
	wake();
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', (e) => {
	if (!dragging || e.pointerId !== dragId) return;
	dragging = false;
	canvas.classList.remove('grabbing');
	target = Math.round(theta / Q) * Q;
	syncPanel();
	wake();
});

function hover(e) {
	const r = canvas.getBoundingClientRect();
	const f = pick(e.clientX - r.left, e.clientY - r.top);
	const front = idx(target);
	canvas.dataset.over = f < 0 || f > 7 ? '' : f % 4 === front ? 'front' : 'side';
}

canvas.addEventListener('pointerleave', () => {
	pointerX = 0;
	pointerY = 0;
	canvas.dataset.over = '';
	wake();
});

addEventListener('resize', () => {
	layout();
	wake();
});

/* ---------------------------------------------------------------- start */

layout();
showPanel(0);
// it turns into place once on arrival, which also says that it turns
if (!still) theta = 0.85;
wake();
