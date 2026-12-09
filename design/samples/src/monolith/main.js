import { FRAG, VERT } from './shader.js';

/*
 * Sample 1 · Monolith. The stone is the page. Each of its four sides carries
 * one section, as real text laid onto a polished tablet cut into the side: the
 * text is HTML, placed with a matrix3d computed from the same camera that
 * draws the stone, so it turns and foreshortens with it and stays sharp.
 * Turning the stone (drag, swipe, the arrows, the arrow keys or the names
 * under it) changes section; tapping the side that faces you takes the camera
 * up to it, square-on, to read it and use its links.
 */

const Q = Math.PI / 2;
const SECTIONS = ['Projects', 'Writing', 'Resume', 'Contact'];
const SLUGS = ['projects', 'writing', 'resume', 'contact'];

/**
 * The stone's proportions. Its sides are one unit wide (W is half that); the
 * tablet is the polished field on each side (half width, bottom, and the gap
 * left above it). `rest` is how far it stands turned from square, `dist` and
 * `eye` are where the camera stands, and `design` bounds the tablet's width in
 * CSS px, so text is laid out at about the size it is shown.
 */
const SHAPES = {
	wide: { W: 0.5, H: 1.32, P: 0.27, tw: 0.43, tb: 0.1, tt: 0.085, rest: -0.29, dist: 8.5, eye: -0.32, design: [270, 440], mag: 1 },
	tall: { W: 0.5, H: 1.78, P: 0.27, tw: 0.445, tb: 0.085, tt: 0.07, rest: -0.22, dist: 9, eye: -0.4, design: [240, 330], mag: 1.02 },
};

const $ = (s) => document.querySelector(s);
const body = document.body;
const root = document.documentElement;
const world = $('.world');
// focus can scroll even a clipped box to show a link; the camera does that here
world.addEventListener('scroll', () => world.scrollTop = world.scrollLeft = 0);
const canvas = $('#stone');
const faces = [...document.querySelectorAll('.face')];
const inners = faces.map((f) => f.querySelector('.inner'));
const tabs = [...document.querySelectorAll('[role="tab"]')];
const prevBtn = $('.turn.prev');
const nextBtn = $('.turn.next');
const backBtn = $('.back');
const live = $('#live');
const projectItems = [...faces[0].querySelectorAll('.work > li')];

const motion = matchMedia('(prefers-reduced-motion: reduce)');
let still = motion.matches;
const stacked = matchMedia('(max-width: 759px), (max-aspect-ratio: 4/5)');
const fine = matchMedia('(hover: hover) and (pointer: fine)');

/* ------------------------------------------------------------------ state */

let S = SHAPES.wide;
let W = 0.5;
let H = 1.3;
let P = 0.33;
let REST = -0.29;
const tab = { x: 0.43, b: 0.1, t: 1.2 };

let theta = 0; // how far the stone has turned (radians); side i faces you at -i * Q
let omega = 0;
let target = 0;
let front = 0; // the side the stone is turning to, or resting on

let dragging = false;
let down = null; // the pointer that went down, until it is a drag or a tap
let dragTheta0 = 0;
let lastX = 0;
let lastT = 0;
let velX = 0;
let perPx = 0.004; // radians per px of drag

let zoomTo = 0; // 1 while reading a side up close
let zoomFrom = 0;
let zoomT0 = 0;
let zoom = 0; // eased 0..1
const ZOOM_DUR = 1.15;
let zoomDist = 1;
let zoomRise = 0.05;
// each side's close-up (its words may be set at their own size), and the
// camera's reach across the stone (cx, cz) that they are measured from
const poses = [0, 1, 2, 3].map(() => ({ dz: 1, sx: 0, sy: 0, top: 0, bottom: 0 }));
let zoomCx = 0;
let zoomCz = 0;
let pan = 0; // up close: the height on the tablet the camera is level with
let panGoal = 0;
let panTop = 0;
let panBottom = 0;
let panDragging = false;

let pointerX = 0; // -1..1, a little parallax with a mouse
let pointerY = 0;
let lookX = 0;
let lookY = 0;

let glintAt = 3.2; // seconds; the first one comes soon
let glint = 0;
const GLINT_LEN = 2.8;

const idx = (a) => ((Math.round(-a / Q) % 4) + 4) % 4;

/* ---------------------------------------------------------------- shape */

const planes = new Float32Array(36);
function buildPlanes() {
	for (let i = 0; i < 4; i++) {
		const sx = Math.round(Math.sin(i * Q));
		const sz = Math.round(Math.cos(i * Q));
		planes[i * 4] = sx;
		planes[i * 4 + 1] = 0;
		planes[i * 4 + 2] = sz;
		planes[i * 4 + 3] = W;
		const nx = sx * P;
		const ny = W;
		const nz = sz * P;
		const l = Math.hypot(nx, ny, nz);
		const o = 16 + i * 4;
		planes[o] = nx / l;
		planes[o + 1] = ny / l;
		planes[o + 2] = nz / l;
		planes[o + 3] = (ny / l) * (H + P);
	}
	planes[32] = 0;
	planes[33] = -1;
	planes[34] = 0;
	planes[35] = 0;
}

// a point on side i, in the stone's own frame: across (u) and up (y)
const pt = new Float64Array(3);
function onSide(i, u, y) {
	const nx = Math.round(Math.sin(i * Q));
	const nz = Math.round(Math.cos(i * Q));
	// across runs left to right as you face the side
	pt[0] = nx * W + nz * u;
	pt[1] = y;
	pt[2] = nz * W - nx * u;
	return pt;
}

/* ---------------------------------------------------------------- camera */

// world space: where the eye is, which way it looks (always level, so the
// stone's sides stay upright, as with a shift lens), and the lens shift
const eye = new Float64Array(3);
let camAz = 0;
let shX = 0;
let shY = 0;
let focal = 1000; // CSS px
const fwd = new Float64Array(3);
const right = new Float64Array(3);
const up = new Float64Array([0, 1, 0]);
const light = new Float64Array(3);
const spot = new Float64Array(3);
const fill = new Float64Array([Math.sin(1.0) * 0.96, 0.28, Math.cos(1.0) * 0.96]);
// the same, in the stone's frame
const camL = new Float32Array(3);
const fwdL = new Float32Array(3);
const rightL = new Float32Array(3);
const upL = new Float32Array(3);
const lightL = new Float32Array(3);
const spotL = new Float32Array(3);
const fillL = new Float32Array(3);
const glintL = new Float32Array(3);

// the two poses the camera moves between
const restEye = new Float64Array(3);
const zoomEye = new Float64Array(3);
let restSh = [0, 0];
let zoomSh = [0, 0];
let zoomAz = 0;

function setCamera(z, orbit, rise) {
	for (let k = 0; k < 3; k++) eye[k] = restEye[k] + (zoomEye[k] - restEye[k]) * z;
	camAz = zoomAz * z;
	shX = restSh[0] + (zoomSh[0] - restSh[0]) * z;
	shY = restSh[1] + (zoomSh[1] - restSh[1]) * z;
	// the mouse moves the eye a little round the stone and up or down
	if (orbit) {
		const c = Math.cos(orbit);
		const s = Math.sin(orbit);
		const x = eye[0];
		const zz = eye[2];
		eye[0] = c * x + s * zz;
		eye[2] = -s * x + c * zz;
		camAz += orbit;
	}
	if (rise) {
		eye[1] += rise;
		// keep the stone where it was on screen
		shY += (rise * focal) / (restEye[2] * (ch / 2));
	}
	fwd[0] = -Math.sin(camAz);
	fwd[1] = 0;
	fwd[2] = -Math.cos(camAz);
	right[0] = Math.cos(camAz);
	right[1] = 0;
	right[2] = -Math.sin(camAz);
}

function rotY(src, a, dst) {
	const c = Math.cos(a);
	const s = Math.sin(a);
	const x = src[0];
	const z = src[2];
	dst[0] = c * x + s * z;
	dst[1] = src[1];
	dst[2] = -s * x + c * z;
}

/** Puts the camera and lamp into the stone's frame for a given turn. */
function frameFor(yaw) {
	rotY(eye, -yaw, camL);
	rotY(fwd, -yaw, fwdL);
	rotY(right, -yaw, rightL);
	rotY(up, -yaw, upL);
	rotY(light, -yaw, lightL);
	rotY(spot, -yaw, spotL);
	rotY(fill, -yaw, fillL);
}

/** A point in the stone's frame to the screen, in CSS px (y down). Returns its depth. */
const proj = new Float64Array(2);
function project(x, y, z) {
	const vx = x - camL[0];
	const vy = y - camL[1];
	const vz = z - camL[2];
	const d = vx * fwdL[0] + vy * fwdL[1] + vz * fwdL[2];
	const xr = vx * rightL[0] + vy * rightL[1] + vz * rightL[2];
	const yu = vx * upL[0] + vy * upL[1] + vz * upL[2];
	proj[0] = cw / 2 + (focal * xr) / d + (cw / 2) * shX;
	proj[1] = ch / 2 - (focal * yu) / d - (ch / 2) * shY;
	return d;
}

/** The same, before the lens: x / depth and y / depth. */
function lensless(x, y, z) {
	const vx = x - camL[0];
	const vy = y - camL[1];
	const vz = z - camL[2];
	const d = vx * fwdL[0] + vy * fwdL[1] + vz * fwdL[2];
	proj[0] = (vx * rightL[0] + vy * rightL[1] + vz * rightL[2]) / d;
	proj[1] = (vx * upL[0] + vy * upL[1] + vz * upL[2]) / d;
}

/** Which plane of the solid a screen point (CSS px) lands on, or -1. */
function pick(cx, cy) {
	const a = (cx - cw / 2 - (cw / 2) * shX) / focal;
	const b = (ch / 2 - (ch / 2) * shY - cy) / focal;
	const dx = fwdL[0] + a * rightL[0] + b * upL[0];
	const dy = fwdL[1] + a * rightL[1] + b * upL[1];
	const dz = fwdL[2] + a * rightL[2] + b * upL[2];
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

/* ---------------------------------------------------------------- layout */

let phone = false;
let cw = 1; // the canvas, in CSS px (a little larger than the screen)
let ch = 1;
let rw = 1; // render size, px
let rh = 1;
let pxCss = 2; // one render pixel, in CSS px
let designW = 360;
let designH = 500;

const LIGHT = { az: -0.78, el: 0.5, dist: 4.4 };

function layout() {
	phone = stacked.matches;
	S = phone ? SHAPES.tall : SHAPES.wide;
	W = S.W;
	H = S.H;
	P = S.P;
	REST = S.rest;
	tab.x = S.tw;
	tab.b = S.tb;
	tab.t = H - S.tt;
	buildPlanes();

	const vw = innerWidth;
	const vh = innerHeight;
	// one dither pixel is about 2 CSS px (1.5 on a phone) and a whole number of
	// device pixels, so it stays crisp when the browser scales it up; the
	// render is that coarse at any pixel ratio, far under a 2x canvas
	const dpr = window.devicePixelRatio || 1;
	const dev = Math.max(1, Math.round((phone ? 1.5 : 2) * dpr - 0.01));
	pxCss = dev / dpr;
	rw = Math.ceil(vw / pxCss);
	rh = Math.ceil(vh / pxCss);
	cw = rw * pxCss;
	ch = rh * pxCss;
	canvas.width = rw;
	canvas.height = rh;
	canvas.style.width = `${cw}px`;
	canvas.style.height = `${ch}px`;

	// the lamp: low, in front and to the left
	light[0] = LIGHT.dist * Math.cos(LIGHT.el) * Math.sin(LIGHT.az);
	light[1] = H * 0.6 + LIGHT.dist * Math.sin(LIGHT.el);
	light[2] = LIGHT.dist * Math.cos(LIGHT.el) * Math.cos(LIGHT.az);
	spot[0] = -light[0];
	spot[1] = H * 0.45 - light[1];
	spot[2] = -light[2];
	const sl = Math.hypot(spot[0], spot[1], spot[2]);
	spot[0] /= sl;
	spot[1] /= sl;
	spot[2] /= sl;

	// where the stone may stand: under the name, over its section names
	const box = phone
		? { l: 12, r: vw - 12, t: 70, b: vh - 98 }
		: { l: 40, r: vw - 40, t: Math.max(54, vh * 0.065), b: vh - Math.max(86, vh * 0.1) };

	// rest: the camera looks level at the stone from in front and above
	restEye[0] = 0;
	restEye[1] = H + S.eye;
	restEye[2] = S.dist;
	zoomEye.set(restEye);
	zoomAz = 0;
	restSh = [0, 0];
	zoomSh = [0, 0];
	setCamera(0, 0, 0);
	frameFor(REST);
	let x0 = 1e9;
	let x1 = -1e9;
	let y0 = 1e9;
	let y1 = -1e9;
	const grow = (x, y, z) => {
		lensless(x, y, z);
		x0 = Math.min(x0, proj[0]);
		x1 = Math.max(x1, proj[0]);
		y0 = Math.min(y0, proj[1]);
		y1 = Math.max(y1, proj[1]);
	};
	for (const sx of [-W, W]) for (const sz of [-W, W]) for (const sy of [0, H]) grow(sx, sy, sz);
	grow(0, H + P, 0);
	focal = Math.min((box.r - box.l) / (x1 - x0), (box.b - box.t) / (y1 - y0));
	restSh = [
		((box.l + box.r) / 2 - cw / 2 - (focal * (x0 + x1)) / 2) / (cw / 2),
		(ch / 2 - (focal * (y0 + y1)) / 2 - (box.t + box.b) / 2) / (ch / 2),
	];

	// the tablet's size as text is laid out on it: about its size at rest
	setCamera(0, 0, 0);
	frameFor(REST);
	onSide(0, 0, tab.t);
	project(pt[0], pt[1], pt[2]);
	const top = proj[1];
	onSide(0, 0, tab.b);
	project(pt[0], pt[1], pt[2]);
	const aspect = (tab.t - tab.b) / (2 * tab.x);
	designW = Math.round(Math.min(S.design[1], Math.max(S.design[0], (proj[1] - top) / aspect / S.mag)));
	designH = Math.round(designW * aspect);
	const pad = Math.round(designW * (phone ? 0.07 : 0.075));
	root.style.setProperty('--pad-x', `${pad}px`);
	root.style.setProperty('--pad-y', `${Math.round(pad * 1.05)}px`);
	for (const f of faces) {
		f.style.width = `${designW}px`;
		f.style.height = `${designH}px`;
	}
	fit();

	// up close: square-on to the side (a breath to its right, so it is still
	// a solid), between the black bars that come in with it, near enough that
	// its words are a comfortable size to read; if the tablet is then taller
	// than the screen, the camera moves down it as you scroll
	// a whole number of render pixels, so the bars meet the stone on a pixel edge
	const bar = Math.round((phone ? 52 : vh < 560 ? 36 : 48) / pxCss) * pxCss;
	root.style.setProperty('--bar', `${bar}px`);
	const zbox = phone
		? { l: 10, r: vw - 10, t: bar + 8, b: vh - bar - 8 }
		: { l: 24, r: vw - 24, t: bar + 16, b: vh - bar - 16 };
	zoomAz = REST + (phone ? 0.035 : 0.055);
	const th = tab.t - tab.b;
	zoomCx = W * Math.sin(REST);
	zoomCz = W * Math.cos(REST);
	const rise = 0.05;
	zoomRise = rise;
	const margin = 0.035;
	for (let i = 0; i < 4; i++) {
		const scale = Math.min((phone ? 16 : 17.5) / fsOf[i], (zbox.r - zbox.l) / (designW * 1.08));
		let dz = (focal * th) / (scale * designH);
		for (let pass = 0; pass < 3; pass++) {
			zoomEye[0] = zoomCx + dz * Math.sin(zoomAz);
			zoomEye[1] = tab.b + th / 2 + rise;
			zoomEye[2] = zoomCz + dz * Math.cos(zoomAz);
			setCamera(1, 0, 0);
			frameFor(REST);
			onSide(0, 0, tab.t);
			lensless(pt[0], pt[1], pt[2]);
			const y1 = proj[1];
			onSide(0, 0, tab.b);
			lensless(pt[0], pt[1], pt[2]);
			dz *= (focal * (y1 - proj[1])) / (scale * designH);
		}
		const o = poses[i];
		o.dz = dz;
		o.sx = ((zbox.l + zbox.r) / 2 - cw / 2) / (cw / 2);
		o.sy = (ch / 2 + (focal * rise) / dz - (zbox.t + zbox.b) / 2) / (ch / 2);
		// how far it can pan: the height of the view, at the tablet, in stone units
		const half = (((zbox.b - zbox.t) / 2) * dz) / focal;
		if (th / 2 + margin <= half) o.top = o.bottom = tab.b + th / 2;
		else {
			o.top = tab.t + margin - half;
			o.bottom = tab.b - margin + half;
		}
	}
	zoomDist = NaN;
	usePose(1);
	pan = panGoal = panTop;
	zoomEye[1] = pan + rise;

	// the arrows: beside the stone on a wide screen, beside the names on a phone
	setCamera(0, 0, 0);
	frameFor(REST);
	let sx0 = 1e9;
	let sx1 = -1e9;
	let foot = -1e9;
	for (const sx of [-W, W])
		for (const sz of [-W, W]) {
			project(sx, H * 0.42, sz);
			sx0 = Math.min(sx0, proj[0]);
			sx1 = Math.max(sx1, proj[0]);
			project(sx, 0, sz);
			foot = Math.max(foot, proj[1]);
		}
	const navY = phone ? vh - 76 : Math.min(vh - 62, foot + 22);
	root.style.setProperty('--nav-y', `${navY}px`);
	if (!phone) {
		project(0, H * 0.42, W);
		root.style.setProperty('--arrow-y', `${proj[1]}px`);
		root.style.setProperty('--arrow-l', `${sx0 - 46}px`);
		root.style.setProperty('--arrow-r', `${sx1 + 46}px`);
	}
	perPx = Q / Math.max(140, (sx1 - sx0) * 1.25);
	makeArrows();
	dirty = true;
}

/* ---------------------------------------------------------------- the words on the stone */

/**
 * Sizes the words to their tablets: everything on a side is set in em from
 * one base size, which comes down on a side that would overflow (a long
 * side on a short screen, or a large default font), so the shorter sides
 * keep their size. Nothing on the stone scrolls.
 */
const fsOf = [14, 14, 14, 14];
function fit() {
	const start = phone ? 13 : 14;
	for (let i = 0; i < 4; i++) {
		const el = inners[i];
		let fs = start;
		el.style.setProperty('--fs', `${fs}px`);
		// first the space between things closes up a little, then the type comes down
		for (const air of [1, 0.8, 0.62]) {
			el.style.setProperty('--air', String(air));
			if (overflow(el) <= 1.001) break;
		}
		for (let pass = 0; pass < 5; pass++) {
			const over = overflow(el);
			if (over <= 1.001) break;
			fs = Math.max(9, Math.floor((fs / over) * 0.98 * 4) / 4);
			el.style.setProperty('--fs', `${fs}px`);
		}
		fsOf[i] = fs;
	}
}

/** How far a side's words run past its tablet, bottom margin included (1 = exactly fits). */
function overflow(el) {
	const last = el.lastElementChild;
	const pad = parseFloat(getComputedStyle(el).paddingBottom) || 0;
	return (last.offsetTop + last.offsetHeight + pad) / el.clientHeight;
}

/**
 * Moves the close-up camera toward the pose for the side in front (k = 1
 * is all the way), as a turn while up close brings round a side whose
 * words are set at another size. Returns whether it moved.
 */
function usePose(k) {
	const o = poses[front];
	if (zoomDist === o.dz && panTop === o.top && panBottom === o.bottom && zoomSh[0] === o.sx && zoomSh[1] === o.sy) return false;
	zoomDist = toward(zoomDist, o.dz, k);
	zoomSh[0] = toward(zoomSh[0], o.sx, k);
	zoomSh[1] = toward(zoomSh[1], o.sy, k);
	panTop = toward(panTop, o.top, k);
	panBottom = toward(panBottom, o.bottom, k);
	zoomEye[0] = zoomCx + zoomDist * Math.sin(zoomAz);
	zoomEye[2] = zoomCz + zoomDist * Math.cos(zoomAz);
	panGoal = Math.max(o.bottom, Math.min(o.top, panGoal));
	return true;
}

function toward(a, b, k) {
	return k >= 1 || Math.abs(b - a) < 1e-5 ? b : a + (b - a) * k;
}

const lastTf = ['', '', '', ''];
const lastOp = [-1, -1, -1, -1];
const lastVis = [null, null, null, null];
const q = new Float64Array(8);

/**
 * Lays each side's tablet of text onto the stone: the four corners of its
 * tablet, projected with the stone's own camera, and the projective map from
 * the element's box onto them, as a matrix3d. A side turned away is hidden;
 * one turned obliquely is dimmer, as it is in shadow.
 */
function placeFaces() {
	for (let i = 0; i < 4; i++) {
		const el = faces[i];
		const nx = Math.round(Math.sin(i * Q));
		const nz = Math.round(Math.cos(i * Q));
		// how squarely it faces the eye
		onSide(i, 0, (tab.t + tab.b) / 2);
		const ex = camL[0] - pt[0];
		const ey = camL[1] - pt[1];
		const ez = camL[2] - pt[2];
		const facing = (nx * ex + nz * ez) / Math.hypot(ex, ey, ez);
		const vis = facing > 0.05;
		if (vis !== lastVis[i]) {
			el.style.visibility = vis ? 'visible' : 'hidden';
			lastVis[i] = vis;
		}
		if (!vis) continue;
		for (let k = 0; k < 4; k++) {
			onSide(i, k === 1 || k === 2 ? tab.x : -tab.x, k < 2 ? tab.t : tab.b);
			project(pt[0], pt[1], pt[2]);
			q[k * 2] = proj[0];
			q[k * 2 + 1] = proj[1];
		}
		const tf = homography(q, designW, designH);
		if (tf !== lastTf[i]) {
			el.style.transform = tf;
			lastTf[i] = tf;
		}
		const s = Math.min(1, Math.max(0, (facing - 0.2) / 0.72));
		const op = Math.round((0.28 + 0.72 * s * s * (3 - 2 * s)) * 100) / 100;
		if (op !== lastOp[i]) {
			el.style.opacity = String(op);
			lastOp[i] = op;
		}
	}
}

const css6 = (v) => v.toFixed(6);

/** The projective map from a w x h box onto the quad q (TL, TR, BR, BL), as CSS. */
function homography(q, w, h) {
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
	const a = x1 - x0 + g * x1;
	const b = x3 - x0 + k * x3;
	const d = y1 - y0 + g * y1;
	const e = y3 - y0 + k * y3;
	return `matrix3d(${css6(a / w)},${css6(d / w)},0,${css6(g / w)},${css6(b / h)},${css6(e / h)},0,${css6(k / h)},0,0,1,0,${css6(x0)},${css6(y0)},0,1)`;
}

/* ---------------------------------------------------------------- arrows */

/**
 * A curved arrow as 1-bit pixel art: part of a ring round the stone's side,
 * from the back to the front, its head pointing in toward the side it brings
 * round. Drawn for the right side, mirrored for the left.
 */
function arrowPixels() {
	const w = 12;
	const h = 17;
	const on = new Uint8Array(w * h);
	const pts = [];
	for (let a = -1.78; a <= 1.62; a += 0.01) {
		const x = Math.round(2.2 + 7.2 * Math.cos(a));
		const y = Math.round(8 + 5.9 * Math.sin(a));
		const last = pts[pts.length - 1];
		if (!last || last[0] !== x || last[1] !== y) pts.push([x, y]);
	}
	// pixel-perfect: drop the corner of any L-shaped step
	const clean = [];
	for (let i = 0; i < pts.length; i++) {
		const a = clean[clean.length - 1];
		const b = pts[i + 1];
		if (a && b && Math.abs(a[0] - b[0]) === 1 && Math.abs(a[1] - b[1]) === 1) continue;
		clean.push(pts[i]);
	}
	for (const [x, y] of clean) if (x >= 0 && x < w && y >= 0 && y < h) on[y * w + x] = 1;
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

// a small arrow pointing left, for Back
const BACK = ['...#......', '..##......', '.#########', '..##......', '...#......'];

function sprite(c, w, h, at) {
	c.width = w;
	c.height = h;
	const x = c.getContext('2d');
	const img = x.createImageData(w, h);
	for (let i = 0; i < w * h; i++) {
		const on = at(i % w, (i / w) | 0);
		img.data[i * 4] = 230;
		img.data[i * 4 + 1] = 224;
		img.data[i * 4 + 2] = 207;
		img.data[i * 4 + 3] = on ? 255 : 0;
	}
	x.putImageData(img, 0, 0);
}

let arrowArt = null;
function makeArrows() {
	if (!arrowArt) arrowArt = arrowPixels();
	const { w, h, on } = arrowArt;
	const k = phone ? pxCss * 1.0 : pxCss;
	for (const [btn, flip] of [
		[nextBtn, false],
		[prevBtn, true],
	]) {
		let c = btn.querySelector('canvas');
		if (!c) {
			c = document.createElement('canvas');
			c.setAttribute('aria-hidden', 'true');
			btn.append(c);
			sprite(c, w, h, (x, y) => on[y * w + (flip ? w - 1 - x : x)]);
		}
		c.style.width = `${w * k}px`;
		c.style.height = `${h * k}px`;
	}
	let c = backBtn.querySelector('canvas');
	if (!c) {
		c = document.createElement('canvas');
		c.setAttribute('aria-hidden', 'true');
		backBtn.prepend(c);
		sprite(c, BACK[0].length, BACK.length, (x, y) => BACK[y][x] === '#');
	}
	c.style.width = `${BACK[0].length * pxCss}px`;
	c.style.height = `${BACK.length * pxCss}px`;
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

function compile(type, src) {
	const s = gl.createShader(type);
	gl.shaderSource(s, src);
	gl.compileShader(s);
	if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
	return s;
}

function initGL() {
	const prog = gl.createProgram();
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
	gl.uniform2f(U.uSpot, Math.cos(0.75), Math.cos(0.25));
	gl.uniform3f(U.uInk, 12 / 255, 11 / 255, 10 / 255);
	gl.uniform3f(U.uBone, 230 / 255, 224 / 255, 207 / 255);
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

function draw() {
	gl.viewport(0, 0, rw, rh);
	gl.uniform2f(U.uRes, rw, rh);
	gl.uniform4fv(U.uPl, planes);
	gl.uniform3f(U.uDim, W, H, P);
	gl.uniform3f(U.uTab, tab.x, tab.b, tab.t);
	gl.uniform3fv(U.uCam, camL);
	gl.uniform3fv(U.uRight, rightL);
	gl.uniform3fv(U.uUp, upL);
	gl.uniform3fv(U.uFwd, fwdL);
	gl.uniform4f(U.uLens, cw / 2 / focal, ch / 2 / focal, shX, shY);
	gl.uniform3fv(U.uLight, lightL);
	gl.uniform3fv(U.uSpotDir, spotL);
	gl.uniform3fv(U.uFill, fillL);
	gl.uniform4f(U.uGlint, glintL[0], glintL[1], glintL[2], glint);
	if (glint > 0) {
		project(glintL[0], glintL[1], glintL[2]);
		gl.uniform3f(U.uSpark, Math.floor(proj[0] / pxCss) + 0.5, Math.floor((ch - proj[1]) / pxCss) + 0.5, glint);
	} else gl.uniform3f(U.uSpark, 0, 0, 0);
	gl.uniform1f(U.uSparkLen, phone ? 7 : 9);
	gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/* ---------------------------------------------------------------- glint */

/**
 * Now and then the light runs along the roof's outline: up the left slope,
 * over the point, down the right. Returns its strength (0 when there is none)
 * and leaves where it is in glintL.
 */
const corner = new Float64Array(4);
const CORNERS = [1, 1, 1, -1, -1, 1, -1, -1];
function glintAtTime(t, busy) {
	if (still || zoomTo || t < glintAt) return 0;
	const s = (t - glintAt) / GLINT_LEN;
	if (s >= 1) {
		glintAt = t + 10 + Math.random() * 7;
		return 0;
	}
	let lo = 1e9;
	let hi = -1e9;
	for (let i = 0; i < 8; i += 2) {
		const x = CORNERS[i] * W;
		const z = CORNERS[i + 1] * W;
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
	return busy ? strength * 0.3 : strength;
}

/* ---------------------------------------------------------------- frame */

let dirty = true;
let raf = 0;
let last = 0;
let lastDraw = 0;
let running = false;
let pageShown = !document.hidden;
let sleepTimer = 0;

function stepSpring(dt) {
	if (dragging) return true;
	if (still) {
		theta = target;
		omega = 0;
		return false;
	}
	// a heavy stone: critically damped, settles in about a second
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

function stepZoom(t) {
	if (still) {
		zoom = zoomTo;
		return false;
	}
	const s = Math.min(1, (t - zoomT0) / ZOOM_DUR);
	// ease in and out: a camera on a dolly, not a jump
	const e = s < 0.5 ? 4 * s * s * s : 1 - (-2 * s + 2) ** 3 / 2;
	zoom = zoomFrom + (zoomTo - zoomFrom) * e;
	return s < 1;
}

function frame(now) {
	raf = 0;
	if (!running) return;
	const t = now / 1000;
	const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
	last = now;

	const turning = stepSpring(dt);
	const zooming = stepZoom(t);
	let moved = turning || zooming || dirty;
	if (!still) {
		const f = 1 - Math.exp(-dt * 2.2);
		lookX += (pointerX - lookX) * f;
		lookY += (pointerY - lookY) * f;
		if (Math.abs(pointerX - lookX) + Math.abs(pointerY - lookY) > 0.001) moved = true;
	}
	// up close, the camera glides to where you scrolled
	if (pan !== panGoal) {
		pan = still || panDragging ? panGoal : pan + (panGoal - pan) * (1 - Math.exp(-dt * 12));
		if (Math.abs(panGoal - pan) < 1e-4) pan = panGoal;
		moved = true;
	}
	// up close, a turn brings round a side whose close-up may be another
	if ((zoomTo || zoom > 0) && usePose(still ? 1 : 1 - Math.exp(-dt * 5))) moved = true;
	zoomEye[1] = pan + zoomRise;
	const away = 1 - zoom;
	setCamera(zoom, still ? 0 : -lookX * 0.045 * away, still ? 0 : lookY * 0.12 * away);
	frameFor(theta + REST);
	if (moved) placeFaces();

	glint = gl ? glintAtTime(t, turning || zooming) : 0;
	// with only the glint moving, 30 frames a second is plenty
	const due = moved || (glint > 0 && now - lastDraw > 32);
	if (gl && due) {
		draw();
		lastDraw = now;
	}
	dirty = false;
	if (!moved && glint === 0 && !dragging) {
		// nothing moves: sleep until the next glint
		running = false;
		if (!still && !zoomTo) {
			clearTimeout(sleepTimer);
			sleepTimer = setTimeout(wake, Math.max(50, (glintAt - t) * 1000));
		}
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
		clearTimeout(sleepTimer);
	}
});

motion.addEventListener('change', (e) => {
	still = e.matches;
	touch();
});

/* ---------------------------------------------------------------- sections */

function setFront(i, say) {
	const from = front;
	// focus on the side that turns away follows to the one that comes round
	const had = from !== i && faces[from].contains(document.activeElement);
	front = i;
	faces.forEach((f, k) => {
		const on = k === i;
		f.classList.toggle('front', on);
		f.inert = !on;
		if (on) f.removeAttribute('aria-hidden');
		else f.setAttribute('aria-hidden', 'true');
	});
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
	syncLinks();
	if (had) (zoomTo ? faces[i] : tabs[i]).focus({ preventScroll: true });
	if (say && from !== i) live.textContent = `${SECTIONS[i]}, side ${i + 1} of 4`;
	if (zoomTo && history.state && history.state.mono) history.replaceState(history.state, '', `#${SLUGS[i]}`);
}

/** Links are live only on the side you have come up to. */
function syncLinks() {
	faces.forEach((f, k) => {
		const live = zoomTo === 1 && k === front;
		for (const a of f.querySelectorAll('a')) {
			if (live) a.removeAttribute('tabindex');
			else a.tabIndex = -1;
		}
	});
}

function turn(steps) {
	target -= steps * Q;
	if (still) theta = target;
	setFront(idx(target), true);
	if (zoomTo) {
		markProject(null);
		panGoal = poses[front].top;
	}
	touch();
}

function turnTo(i) {
	let steps = (((i - idx(target)) % 4) + 4) % 4;
	if (steps === 3) steps = -1;
	if (steps) turn(steps);
}

function markProject(li) {
	for (const p of projectItems) {
		if (p === li) p.setAttribute('aria-current', 'true');
		else p.removeAttribute('aria-current');
	}
}

/** Up close, moves the camera down (or up) the tablet, in stone units. */
function panBy(d) {
	if (panTop === panBottom) return false;
	const g = Math.max(panBottom, Math.min(panTop, panGoal + d));
	if (g === panGoal) return false;
	panGoal = g;
	wake();
	return true;
}

/** Up close, brings an element on the side into view. */
function panTo(el) {
	if (panTop === panBottom || !el) return;
	const inner = inners[front];
	let y = 0;
	for (let n = el; n && n !== inner; n = n.offsetParent) y += n.offsetTop;
	const th = tab.t - tab.b;
	const top = tab.t - (y / designH) * th;
	const bottom = tab.t - ((y + el.offsetHeight) / designH) * th;
	const half = (panTop - panBottom) >= 0 ? (tab.t + 0.035 - panTop) : 0;
	if (top > panGoal + half - 0.04) panBy(top - (panGoal + half - 0.04));
	else if (bottom < panGoal - half + 0.04) panBy(bottom - (panGoal - half + 0.04));
}

function zoomIn(li, push = true) {
	if (zoomTo === 1) return;
	zoomFrom = zoom;
	zoomTo = 1;
	zoomT0 = performance.now() / 1000;
	body.classList.add('zoomed');
	// it settles on the side first, if it was still turning
	target = Math.round(target / Q) * Q;
	syncLinks();
	markProject(li || null);
	if (push) history.pushState({ mono: 1 }, '', `#${SLUGS[front]}`);
	if (zoom === 0) usePose(1);
	pan = panGoal = poses[front].top;
	if (li) panTo(li);
	faces[front].focus({ preventScroll: true });
	live.textContent = `Reading ${SECTIONS[front]}. Escape to step back.`;
	touch();
}

function zoomOut() {
	if (zoomTo === 0) return;
	zoomFrom = zoom;
	zoomTo = 0;
	zoomT0 = performance.now() / 1000;
	body.classList.remove('zoomed');
	const focusIn = faces[front].contains(document.activeElement) || document.activeElement === backBtn;
	syncLinks();
	markProject(null);
	if (focusIn) tabs[front].focus({ preventScroll: true });
	glintAt = Math.max(glintAt, performance.now() / 1000 + 4);
	touch();
}

/** Step back: through history if coming up close made an entry, so Back works too. */
function stepBack() {
	if (history.state && history.state.mono) history.back();
	else zoomOut();
}

addEventListener('popstate', (e) => {
	if (e.state && e.state.mono) zoomIn(null, false);
	else zoomOut();
});

/* ---------------------------------------------------------------- input */

nextBtn.addEventListener('click', () => turn(1));
prevBtn.addEventListener('click', () => turn(-1));
backBtn.addEventListener('click', stepBack);

tabs.forEach((t, i) => {
	t.addEventListener('click', () => {
		if (i === front && !zoomTo) zoomIn(null);
		else turnTo(i);
	});
});

document.addEventListener('keydown', (e) => {
	if (e.altKey || e.ctrlKey || e.metaKey) return;
	const onTab = e.target instanceof Element && e.target.getAttribute('role') === 'tab';
	if (e.key === 'Escape') {
		if (zoomTo) {
			e.preventDefault();
			stepBack();
		}
		return;
	}
	if (zoomTo && !onTab) {
		// up close, the keys that scroll a page move the camera down the side
		const page = ((innerHeight * 0.8) * zoomDist) / focal;
		const line = (40 * zoomDist) / focal;
		const by = { ArrowDown: line, ArrowUp: -line, PageDown: page, PageUp: -page, ' ': e.shiftKey ? -page : page, End: 99, Home: -99 }[e.key];
		if (by !== undefined && !(e.key === ' ' && e.target instanceof Element && e.target.closest('a, button'))) {
			if (panBy(-by)) e.preventDefault();
			return;
		}
	}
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

function overFront(e) {
	return faces[front].contains(e.target);
}

world.addEventListener('pointerdown', (e) => {
	if (e.button !== 0 || dragging) return;
	// up close, a mouse on the text selects it rather than turning the stone
	if (zoomTo && e.pointerType === 'mouse' && overFront(e)) return;
	down = { id: e.pointerId, x: e.clientX, y: e.clientY, target: e.target, type: e.pointerType };
	lastX = e.clientX;
	lastT = e.timeStamp;
	velX = 0;
});

world.addEventListener('pointermove', (e) => {
	if (e.pointerType === 'mouse' && fine.matches && !zoomTo) {
		pointerX = (e.clientX / innerWidth) * 2 - 1;
		pointerY = (e.clientY / innerHeight) * 2 - 1;
		wake();
	}
	if (down && e.pointerId === down.id && !dragging) {
		const dx = e.clientX - down.x;
		const dy = e.clientY - down.y;
		if (zoomTo && panTop !== panBottom && Math.abs(dy) > 7 && Math.abs(dy) > Math.abs(dx)) {
			// up close, a vertical drag moves the camera down the side
			panDragging = true;
			down.pan = panGoal;
			world.setPointerCapture(e.pointerId);
		} else if (Math.abs(dx) > 7 && Math.abs(dx) > Math.abs(dy) * 1.2) {
			dragging = true;
			dragTheta0 = theta;
			omega = 0;
			world.setPointerCapture(e.pointerId);
			world.classList.add('grabbing');
			lastX = e.clientX;
			lastT = e.timeStamp;
		} else if (Math.abs(dy) > 10 && !panDragging) down = null;
	}
	if (panDragging && down && e.pointerId === down.id) {
		panGoal = Math.max(panBottom, Math.min(panTop, down.pan + ((e.clientY - down.y) * zoomDist) / focal));
		wake();
		return;
	}
	if (dragging && e.pointerId === down.id) {
		const dt = Math.max(1, e.timeStamp - lastT);
		velX = velX * 0.5 + ((e.clientX - lastX) / dt) * 0.5;
		lastX = e.clientX;
		lastT = e.timeStamp;
		theta = dragTheta0 + (e.clientX - down.x) * perPx;
		if (still) target = theta;
		const i = idx(theta);
		if (i !== front) setFront(i, false);
		wake();
		return;
	}
	if (e.pointerType === 'mouse' && !zoomTo) hover(e);
});

function release(e) {
	if (!down || e.pointerId !== down.id) return;
	const d = down;
	down = null;
	if (panDragging) {
		panDragging = false;
		return;
	}
	if (dragging) {
		dragging = false;
		world.classList.remove('grabbing');
		// let the flick carry it, then settle on the nearest side
		const fling = e.timeStamp - lastT > 80 ? 0 : velX * perPx * 1000;
		omega = still ? 0 : fling;
		const ahead = theta + fling * 0.24;
		const start = Math.round(dragTheta0 / Q) * Q;
		let steps = Math.round((ahead - start) / Q);
		// a deliberate push a third of the way round is enough to bring the next side on
		if (!steps && Math.abs(ahead - start) > Q * 0.3) steps = Math.sign(ahead - start);
		target = start + Math.max(-2, Math.min(2, steps)) * Q;
		if (still) theta = target;
		setFront(idx(target), true);
		touch();
		return;
	}
	tap(e, d);
}

function tap(e, d) {
	const onFront = faces[front].contains(d.target);
	if (zoomTo) {
		// a tap off the side you are reading (not on its words, nor on the
		// stone around them) steps back
		if (onFront || (d.target instanceof Element && d.target.closest('a, button'))) return;
		if (pick(e.clientX, e.clientY) !== front) stepBack();
		return;
	}
	if (onFront) {
		zoomIn(d.target instanceof Element ? d.target.closest('.work > li') : null);
		return;
	}
	const f = pick(e.clientX, e.clientY);
	if (f < 0 || f > 7) return;
	if (f % 4 === front) zoomIn(null);
	else turnTo(f % 4);
}

world.addEventListener('pointerup', release);
world.addEventListener('pointercancel', (e) => {
	if (!down || e.pointerId !== down.id) return;
	down = null;
	panDragging = false;
	if (!dragging) return;
	dragging = false;
	world.classList.remove('grabbing');
	target = Math.round(theta / Q) * Q;
	setFront(idx(target), true);
	touch();
});

function hover(e) {
	if (faces[front].contains(e.target)) {
		world.dataset.over = 'front';
		return;
	}
	const f = pick(e.clientX, e.clientY);
	world.dataset.over = f < 0 || f > 7 ? '' : f % 4 === front ? 'front' : 'side';
}

// a wheel or trackpad: up close it moves down the side; at rest, one
// deliberate scroll turns the stone one side
let wheelSum = 0;
let wheelLock = 0;
world.addEventListener(
	'wheel',
	(e) => {
		e.preventDefault();
		const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
		if (zoomTo) {
			panBy((-e.deltaY * k * zoomDist) / focal);
			return;
		}
		if (e.timeStamp < wheelLock) return;
		wheelSum += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * k;
		if (Math.abs(wheelSum) > 60) {
			turn(wheelSum > 0 ? 1 : -1);
			wheelSum = 0;
			wheelLock = e.timeStamp + 650;
		}
	},
	{ passive: false },
);

// a link reached with Tab, up close, is brought into view
for (const f of faces) f.addEventListener('focusin', (e) => zoomTo && panTo(e.target));

world.addEventListener('pointerleave', () => {
	pointerX = 0;
	pointerY = 0;
	world.dataset.over = '';
	wake();
});

addEventListener('resize', () => {
	layout();
	touch();
});

/* ---------------------------------------------------------------- start */

{
	// a link to a side (#resume) turns the stone to it
	const at = SLUGS.indexOf(location.hash.slice(1));
	if (history.state && history.state.mono) history.replaceState(null, '', location.href);
	if (at > 0) target = theta = -at * Q;
	layout();
	// the embedded face may arrive after the first layout: fit again then
	if (document.fonts && document.fonts.ready)
		document.fonts.ready.then(() => {
			layout();
			touch();
		});
	setFront(idx(target), false);
	// it turns into place once on arrival, which also says that it turns
	if (!still) theta = target + 0.3;
	touch();
}
