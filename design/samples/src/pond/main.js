import { VS, SIM_FS, SCENE_FS } from './shaders.js';
import {
	cam,
	setCamera,
	project,
	depth,
	rayDir,
	ground,
	atDepth,
	setRot,
	quadMatrix,
	clamp,
	smooth,
	easeInOut,
} from './math.js';

/* One water colour family, darkest to the moon's glint. */
const PALETTE = [
	'#05080b', '#091117', '#0e1a21', '#14242d', '#1c313b',
	'#27424e', '#375a67', '#557b88', '#8aaab3', '#d3e3e6',
];

const root = document.documentElement;
const canvas = document.getElementById('pond');
const idEl = document.getElementById('id');
const buttons = Array.from(document.querySelectorAll('.stone'));
const cards = buttons.map((b) => document.getElementById(b.getAttribute('aria-controls')));
const motionQ = matchMedia('(prefers-reduced-motion: reduce)');
const hoverQ = matchMedia('(hover: hover) and (pointer: fine)');
let still = motionQ.matches;

const gl = canvas.getContext('webgl2', {
	antialias: false,
	alpha: false,
	depth: false,
	stencil: false,
	premultipliedAlpha: false,
	powerPreference: 'low-power',
});

if (!gl) plain();
else {
	try {
		pond();
	} catch (err) {
		console.warn(err);
		plain();
	}
}

/* Without WebGL the page is a plain list of the same sections. */
function plain() {
	root.classList.add('nogl', 'ready');
	buttons.forEach((b, i) => {
		b.addEventListener('click', () => {
			const on = b.getAttribute('aria-expanded') !== 'true';
			buttons.forEach((o, j) => {
				o.setAttribute('aria-expanded', String(on && j === i));
				cards[j].classList.toggle('on', on && j === i);
			});
		});
		cards[i].querySelector('.x').addEventListener('click', () => {
			b.setAttribute('aria-expanded', 'false');
			cards[i].classList.remove('on');
			b.focus();
		});
	});
}

function pond() {
	/* ---------- GL ---------- */

	function program(fs) {
		const p = gl.createProgram();
		for (const [type, src] of [
			[gl.VERTEX_SHADER, VS],
			[gl.FRAGMENT_SHADER, fs],
		]) {
			const s = gl.createShader(type);
			gl.shaderSource(s, src);
			gl.compileShader(s);
			if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
			gl.attachShader(p, s);
		}
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
		const u = {};
		const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
		for (let i = 0; i < n; i++) {
			const name = gl.getActiveUniform(p, i).name;
			u[name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, name);
		}
		return { p, u };
	}

	const simP = program(SIM_FS);
	const sceneP = program(SCENE_FS);
	const vao = gl.createVertexArray();
	gl.bindVertexArray(vao);
	const floatTargets = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));

	const pal = new Float32Array(30);
	PALETTE.forEach((hex, i) => {
		const v = parseInt(hex.slice(1), 16);
		pal[i * 3] = ((v >> 16) & 255) / 255;
		pal[i * 3 + 1] = ((v >> 8) & 255) / 255;
		pal[i * 3 + 2] = (v & 255) / 255;
	});

	/* ---------- ripple simulation (GPU, ping-pong) ---------- */

	const C2 = 0.22; // wave speed² in cells per step
	const DAMP = 0.992;
	const RATE = 50; // steps per second
	const sim = { on: false, w: 0, h: 0, tex: [null, null], fbo: [null, null], cur: 0, rect: new Float32Array(4), cell: 0.05, acc: 0 };

	function makeSim(w, h) {
		for (let i = 0; i < 2; i++) {
			if (sim.tex[i]) gl.deleteTexture(sim.tex[i]);
			if (sim.fbo[i]) gl.deleteFramebuffer(sim.fbo[i]);
			sim.tex[i] = sim.fbo[i] = null;
		}
		sim.on = false;
		if (!floatTargets) return;
		for (let i = 0; i < 2; i++) {
			const t = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, t);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			const f = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, f);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
			if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
				gl.bindFramebuffer(gl.FRAMEBUFFER, null);
				return;
			}
			gl.viewport(0, 0, w, h);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT);
			sim.tex[i] = t;
			sim.fbo[i] = f;
		}
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		sim.w = w;
		sim.h = h;
		sim.cur = 0;
		sim.on = true;
	}

	const drops = new Float32Array(64);
	let dropN = 0;
	function drop(x, z, r, a) {
		if (dropN >= 16) return;
		const o = dropN * 4;
		drops[o] = x;
		drops[o + 1] = z;
		drops[o + 2] = r;
		drops[o + 3] = a;
		dropN++;
	}

	const obA = new Float32Array(16);
	const obB = new Float32Array(16);

	function simStep() {
		const u = simP.u;
		gl.useProgram(simP.p);
		gl.bindFramebuffer(gl.FRAMEBUFFER, sim.fbo[1 - sim.cur]);
		gl.viewport(0, 0, sim.w, sim.h);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, sim.tex[sim.cur]);
		gl.uniform1i(u.uPrev, 0);
		gl.uniform4fv(u.uRect, sim.rect);
		gl.uniform2f(u.uSize, sim.w, sim.h);
		gl.uniform1f(u.uC2, C2);
		gl.uniform1f(u.uDamp, DAMP);
		gl.uniform4fv(u.uDrop, drops);
		gl.uniform1i(u.uDropN, dropN);
		gl.uniform4fv(u.uObA, obA);
		gl.uniform4fv(u.uObB, obB);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		sim.cur = 1 - sim.cur;
		dropN = 0;
	}

	/*
	 * The same waves, roughly, on the CPU: the slow swell plus a ring for every
	 * drop, so the stones can bob and tilt as a ripple passes under them
	 * without reading the GPU back.
	 */
	const SWELL = 0.025;
	const IMP = 24;
	const imp = new Float32Array(IMP * 4).fill(-1e6);
	let impI = 0;
	let waveV = 1;
	function impulse(x, z, a) {
		const o = impI * 4;
		imp[o] = x;
		imp[o + 1] = z;
		imp[o + 2] = clock;
		imp[o + 3] = a;
		impI = (impI + 1) % IMP;
	}
	function waveAt(x, z, t) {
		let h =
			SWELL *
			(Math.sin((0.8 * x + 0.6 * z) * 2.1 - t * 0.5) / 2.1 +
				(0.75 * Math.sin((-0.47 * x + 0.88 * z) * 3.3 - t * 0.63 + 1.7)) / 3.3 +
				(0.5 * Math.sin((0.96 * x - 0.28 * z) * 5.2 - t * 0.81 + 4.1)) / 5.2 +
				(0.3 * Math.sin((0.2 * x + 0.98 * z) * 8.7 - t * 1.1 + 2.3)) / 8.7);
		for (let i = 0; i < IMP; i++) {
			const o = i * 4;
			const tau = t - imp[o + 2];
			if (tau < 0 || tau > 7) continue;
			const dx = x - imp[o];
			const dz = z - imp[o + 1];
			const front = waveV * tau;
			const dr = Math.sqrt(dx * dx + dz * dz) - front;
			if (dr > 0.5 || dr < -1.4) continue;
			h += (imp[o + 3] * Math.exp(-dr * dr * 10) * Math.cos(dr * 16) * Math.exp(-tau * 0.55)) / Math.sqrt(1 + 4 * front);
		}
		return h;
	}

	/* ---------- the stones ---------- */

	const stones = buttons.map((el, i) => ({
		i,
		el,
		card: cards[i],
		ax: 0, ay: 0, // anchor on screen
		fx: 0, fy: 0, fz: 0, // resting place on the water
		w: 1, d: 1, hy: 0.1, rc: 0.1, yaw: 0,
		kL: 0, lw: 0, lh: 0, lwW: 0, lhW: 0, // label size: css and world
		cw: 0, ch: 0, ocx: 0, ocy: 0, // card size and its top-left once lifted
		ox: 0, oy: 0, oz: 0, // centre once lifted
		target: 0, p: 0, hover: 0, focus: false, landed: true, drips: 0,
		settle: 0,
		pos: new Float32Array(3),
		R: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
		tL: '', oL: -1, tC: '', oC: -1, cov: 0,
	}));
	const sP = new Float32Array(16);
	const sH = new Float32Array(16);
	const sR = new Float32Array(36);
	const sV = new Float32Array([1, 1, 1, 1]);

	let W = 0;
	let H = 0;
	let px = 3;
	let artW = 0;
	let artH = 0;
	let portrait = false;
	let alpha = 0;
	let idBottom = 0;
	let idRect = [0, 0, 0, 0];
	const tmp = new Float32Array(3);
	const q8 = new Float32Array(8);

	function specFor(w, h) {
		if (w / h < 0.95) {
			return {
				portrait: true,
				pitch: 57,
				fov: 50,
				cy: 0.4,
				stonePx: clamp(w * 0.355, 104, 170),
				anchors: [[0.28, 0.395], [0.72, 0.495], [0.3, 0.65], [0.7, 0.79]],
				yaw: [0.07, -0.1, -0.05, 0.09],
				id: [24, clamp(h * 0.09, 40, 84)],
				moon: [0.84, 0.27],
			};
		}
		return {
			portrait: false,
			pitch: 50,
			fov: 34,
			cy: 0.4,
			stonePx: clamp(h * 0.165, 96, 168),
			anchors: [[0.18, 0.5], [0.31, 0.665], [0.44, 0.485], [0.57, 0.655]],
			yaw: [0.08, -0.06, 0.05, -0.09],
			id: [clamp(w * 0.07, 28, 128), clamp(h * 0.12, 36, 120)],
			moon: [0.8, 0.13],
		};
	}

	let spec = null;
	let fogA = 10;
	let fogB = 20;
	const moonDir = new Float32Array(3);

	function layout() {
		W = window.innerWidth;
		H = window.innerHeight;
		spec = specFor(W, H);
		portrait = spec.portrait;
		root.classList.toggle('portrait', portrait);
		px = Math.max(2, Math.round(Math.max(W, H) / 470));
		artW = Math.ceil(W / px);
		artH = Math.ceil(H / px);
		canvas.width = artW;
		canvas.height = artH;
		canvas.style.width = artW * px + 'px';
		canvas.style.height = artH * px + 'px';
		setCamera(W, H, spec.pitch, spec.fov, 10, spec.cy);
		alpha = Math.PI / 2 - cam.th;

		// measure the HTML once: the cards at the width they open to, the labels, the name
		const cw = portrait ? Math.min(W - 40, 440) : Math.min(380, W - 64);
		for (const s of stones) {
			s.card.style.width = cw + 'px';
			s.card.style.height = 'auto';
		}
		const nat = stones.map((s) => s.card.offsetHeight);
		for (const s of stones) {
			s.lw = s.el.offsetWidth;
			s.lh = s.el.offsetHeight;
		}
		const idW = idEl.offsetWidth;
		const idH = idEl.offsetHeight;

		// the name rests on the far water, top left, as plain flat type
		const [ix0, iy] = spec.id;
		// on a phone the name lines up with the left edge of the lifted stone (its
		// walls sit a bevel behind the face, so they show a little inside the card box)
		const ix = portrait ? W / 2 - cw / 2 / (1 + (0.06 * cw) / cam.F) : ix0;
		idEl.style.transform = 'translate(' + Math.round(ix) + 'px,' + Math.round(iy) + 'px)';
		idBottom = iy + idH;
		idRect = [ix, iy, ix + idW, idBottom];

		const top = idBottom + (portrait ? 18 : 28);
		const bottom = H - (portrait ? 40 : 44);
		const maxH = Math.max(160, bottom - top);

		for (const s of stones) {
			const [ax, ay] = spec.anchors[s.i];
			s.ax = ax * W;
			s.ay = ay * H;
			ground(s.ax, s.ay, tmp);
			s.fx = tmp[0];
			s.fz = tmp[2];
			const d = depth(0, s.fz);
			s.cw = cw;
			s.ch = Math.min(nat[s.i], maxH);
			s.card.style.height = s.ch + 'px';
			s.w = (spec.stonePx * d) / cam.F;
			s.d = (s.w * s.ch) / s.cw;
			s.hy = s.w * 0.1;
			s.rc = Math.min(s.w, s.d) * 0.12;
			s.fy = s.hy * 0.2;
			s.yaw = spec.yaw[s.i];
			s.kL = d / cam.F;
			rayDir(s.ax, s.ay, tmp);
			s.lwW = s.lw * s.kL;
			s.lhW = (s.lh * s.kL) / Math.max(0.3, -tmp[1]);

			// where it ends up when lifted: face-on to the camera, near its own spot
			// on a phone it comes up across the width; on a wide screen, to the open water on the right
			const cx = portrait ? W / 2 : clamp(Math.max(W * 0.765, W * 0.57 + spec.stonePx * 0.6 + 32 + s.cw / 2), s.cw / 2 + 24, W - s.cw / 2 - 40);
			const cy = portrait ? top + s.ch / 2 : clamp(H * 0.53, top + s.ch / 2, bottom - s.ch / 2);
			const dOpen = (cam.F * s.w) / s.cw;
			atDepth(cx, cy, dOpen, tmp);
			s.ox = tmp[0];
			s.oy = tmp[1] + cam.fwd[1] * s.hy;
			s.oz = tmp[2] + cam.fwd[2] * s.hy;
			s.ocx = Math.round(cx - s.cw / 2);
			s.ocy = Math.round(cy - s.ch / 2);
			s.tL = s.tC = '';
		}

		// the low moon, placed so its path lies on the far water, top right
		rayDir(spec.moon[0] * W, spec.moon[1] * H, tmp);
		const ml = Math.hypot(tmp[0], tmp[1], tmp[2]);
		moonDir[0] = tmp[0] / ml;
		moonDir[1] = -tmp[1] / ml;
		moonDir[2] = tmp[2] / ml;

		// fog: from the middle of the screen out to its top edge
		fogA = ground(W / 2, H * 0.55, tmp);
		fogB = ground(W / 2, 0, tmp, 80) * 1.05;

		// the ripple field covers what the camera sees of the water (up to the fog)
		let x0 = Infinity;
		let x1 = -Infinity;
		let z0 = Infinity;
		let z1 = -Infinity;
		for (const [sx, sy] of [[0, 0], [W, 0], [0, H], [W, H], [W / 2, 0]]) {
			ground(sx, sy, tmp, fogB);
			x0 = Math.min(x0, tmp[0]);
			x1 = Math.max(x1, tmp[0]);
			z0 = Math.min(z0, tmp[2]);
			z1 = Math.max(z1, tmp[2]);
		}
		x0 -= 0.4;
		x1 += 0.4;
		z0 -= 0.2;
		z1 += 0.4;
		const near = (px * 10) / cam.F; // world units per art pixel at the centre
		let cell = near * 2.4;
		let sw = Math.ceil((x1 - x0) / cell);
		let shh = Math.ceil((z1 - z0) / cell);
		const big = Math.max(sw, shh);
		if (big > 320) {
			cell *= big / 320;
			sw = Math.ceil((x1 - x0) / cell);
			shh = Math.ceil((z1 - z0) / cell);
		}
		sim.cell = cell;
		sim.rect[0] = x0;
		sim.rect[1] = z0;
		sim.rect[2] = sw * cell;
		sim.rect[3] = shh * cell;
		if (sw !== sim.w || shh !== sim.h || !sim.on) makeSim(sw, shh);
		waveV = Math.sqrt(C2) * cell * RATE;

		// the scene's fixed uniforms
		const u = sceneP.u;
		gl.useProgram(sceneP.p);
		gl.uniform2f(u.uArt, artW, artH);
		gl.uniform1f(u.uPx, px);
		gl.uniform2f(u.uView, W, H);
		gl.uniform2f(u.uC, cam.cx, cam.cy);
		gl.uniform1f(u.uF, cam.F);
		gl.uniform3fv(u.uEye, cam.eye);
		gl.uniform3fv(u.uFwd, cam.fwd);
		gl.uniform3fv(u.uUp, cam.up);
		gl.uniform4fv(u.uHRect, sim.rect);
		gl.uniform2f(u.uHTex, 1 / Math.max(1, sim.w), 1 / Math.max(1, sim.h));
		gl.uniform1f(u.uHGain, 0.12);
		gl.uniform1f(u.uHOn, sim.on ? 1 : 0);
		gl.uniform1f(u.uSwell, SWELL);
		gl.uniform3fv(u.uMoon, moonDir);
		gl.uniform2f(u.uFog, fogA, fogB);
		gl.uniform3fv(u.uPal, pal);
		gl.uniform1i(u.uH, 0);
	}

	/* ---------- pose: floating, bobbing, lifted ---------- */

	const BOB = 0.5;
	const TILT = 0.9;

	function pose(s, t) {
		const p = s.p;
		const k = 1 - p;
		const e1 = easeInOut(p);
		const e2 = smooth(0, 0.7, p);
		let y0 = s.fy;
		let pitch = 0;
		let roll = 0;
		if (k > 0) {
			const ex = s.w * 0.35;
			const ez = s.d * 0.35;
			const h = waveAt(s.fx, s.fz, t);
			const gx = (waveAt(s.fx + ex, s.fz, t) - waveAt(s.fx - ex, s.fz, t)) / (2 * ex);
			const gz = (waveAt(s.fx, s.fz + ez, t) - waveAt(s.fx, s.fz - ez, t)) / (2 * ez);
			y0 += h * BOB + s.hover * s.w * 0.05 + s.settle * s.w * 0.22;
			pitch = -Math.atan(gz * TILT) + s.hover * 0.08;
			roll = Math.atan(gx * TILT);
		}
		s.pos[0] = s.fx + (s.ox - s.fx) * e1;
		s.pos[1] = y0 + (s.oy - y0) * e1 + Math.sin(Math.PI * p) * s.w * 0.12;
		s.pos[2] = s.fz + (s.oz - s.fz) * e1;
		setRot(s.R, s.yaw * (1 - e2), pitch * k + alpha * e2, roll * k);
	}

	function toScreen(s, lx, ly, lz, o) {
		const R = s.R;
		project(
			s.pos[0] + R[0] * lx + R[3] * ly + R[6] * lz,
			s.pos[1] + R[1] * lx + R[4] * ly + R[7] * lz,
			s.pos[2] + R[2] * lx + R[5] * ly + R[8] * lz,
			q8,
			o,
		);
	}

	/* ---------- picking ---------- */

	const ray = new Float32Array(3);
	const pO = new Float32Array(3);
	const pD = new Float32Array(3);
	const pB = new Float32Array(3);
	function pick(sx, sy) {
		rayDir(sx, sy, ray);
		let best = Infinity;
		let hit = -1;
		for (const s of stones) {
			const R = s.R;
			const ox = cam.eye[0] - s.pos[0];
			const oy = cam.eye[1] - s.pos[1];
			const oz = cam.eye[2] - s.pos[2];
			const o = pO;
			const d = pD;
			const b = pB;
			o[0] = R[0] * ox + R[1] * oy + R[2] * oz;
			o[1] = R[3] * ox + R[4] * oy + R[5] * oz;
			o[2] = R[6] * ox + R[7] * oy + R[8] * oz;
			d[0] = R[0] * ray[0] + R[1] * ray[1] + R[2] * ray[2];
			d[1] = R[3] * ray[0] + R[4] * ray[1] + R[5] * ray[2];
			d[2] = R[6] * ray[0] + R[7] * ray[1] + R[8] * ray[2];
			b[0] = s.w / 2 + s.w * 0.06;
			b[1] = s.hy * 1.6;
			b[2] = s.d / 2 + s.w * 0.06;
			let tn = -Infinity;
			let tf = Infinity;
			for (let a = 0; a < 3; a++) {
				const inv = 1 / (d[a] || 1e-9);
				let t1 = (-b[a] - o[a]) * inv;
				let t2 = (b[a] - o[a]) * inv;
				if (t1 > t2) {
					const sw = t1;
					t1 = t2;
					t2 = sw;
				}
				tn = Math.max(tn, t1);
				tf = Math.min(tf, t2);
			}
			if (tn <= tf && tf > 0 && tn < best) {
				best = tn;
				hit = s.i;
			}
		}
		return hit;
	}

	/* ---------- open / close ---------- */

	let openI = -1;
	let clock = 0;

	function open(i) {
		if (openI === i) return;
		if (openI >= 0) close(false);
		openI = i;
		const s = stones[i];
		s.target = 1;
		s.landed = false;
		s.drips = 0;
		buttons[i].setAttribute('aria-expanded', 'true');
		s.card.classList.add('on');
		s.card.scrollTop = 0;
		if (!still) {
			drop(s.fx, s.fz, sim.cell * 2.2, 0.5);
			impulse(s.fx, s.fz, 0.3);
		}
		if (still) {
			s.p = 1;
			frame(performance.now());
		}
		s.card.focus({ preventScroll: true });
	}

	function close(refocus = true) {
		if (openI < 0) return;
		const s = stones[openI];
		s.target = 0;
		buttons[openI].setAttribute('aria-expanded', 'false');
		s.card.classList.remove('live');
		const inside = s.card.contains(document.activeElement);
		const btn = buttons[openI];
		openI = -1;
		if (still) {
			s.p = 0;
			s.card.classList.remove('on');
			frame(performance.now());
		}
		if (refocus && inside) btn.focus({ preventScroll: true });
	}

	function step(dir) {
		if (openI < 0) return;
		open((openI + dir + stones.length) % stones.length);
	}

	/* ---------- input ---------- */

	const ptr = { down: false, x: 0, y: 0, t: 0, wx: 0, wz: 0, wt: 0, has: false, last: -10, hover: -1 };

	function brush(sx, sy, ts) {
		ground(sx, sy, tmp);
		const x = tmp[0];
		const z = tmp[2];
		if (!ptr.has) {
			ptr.has = true;
			ptr.wx = x;
			ptr.wz = z;
			ptr.wt = ts;
			return;
		}
		const dx = x - ptr.wx;
		const dz = z - ptr.wz;
		const dist = Math.sqrt(dx * dx + dz * dz);
		const gap = sim.cell * 1.8;
		if (dist < gap) return;
		const speed = dist / Math.max(0.008, (ts - ptr.wt) / 1000);
		const a = -0.2 * Math.min(1, 0.3 + speed / 4);
		const n = Math.min(4, Math.floor(dist / gap));
		for (let j = 1; j <= n; j++) drop(ptr.wx + (dx * j) / n, ptr.wz + (dz * j) / n, sim.cell * 1.7, a);
		if (clock - ptr.last > 0.12) {
			impulse(x, z, a * 0.6);
			ptr.last = clock;
		}
		ptr.wx = x;
		ptr.wz = z;
		ptr.wt = ts;
	}

	function setHover(i) {
		if (ptr.hover === i) return;
		ptr.hover = i;
		canvas.style.cursor = i >= 0 ? 'pointer' : '';
	}

	addEventListener(
		'pointermove',
		(e) => {
			lastInput = clock;
			if (e.pointerType === 'mouse' && hoverQ.matches) setHover(e.target === canvas || e.target.classList.contains('stone') ? pick(e.clientX, e.clientY) : -1);
			if (still) return;
			if (e.pointerType !== 'mouse' && !ptr.down) return;
			if (openI >= 0 && stones[openI].p > 0.5 && cards[openI].contains(e.target)) return;
			brush(e.clientX, e.clientY, e.timeStamp);
		},
		{ passive: true },
	);

	canvas.addEventListener('pointerdown', (e) => {
		ptr.down = true;
		ptr.has = false;
		ptr.x = e.clientX;
		ptr.y = e.clientY;
		ptr.t = e.timeStamp;
	});

	addEventListener('pointerup', (e) => {
		if (!ptr.down) return;
		ptr.down = false;
		ptr.has = false;
		if (Math.hypot(e.clientX - ptr.x, e.clientY - ptr.y) > 12 || e.timeStamp - ptr.t > 700) return;
		const hit = pick(e.clientX, e.clientY);
		if (hit >= 0) {
			if (hit !== openI) open(hit);
			return;
		}
		if (openI >= 0) close();
		if (!still) {
			ground(e.clientX, e.clientY, tmp);
			drop(tmp[0], tmp[2], sim.cell * 1.8, 0.9);
			impulse(tmp[0], tmp[2], 0.4);
		}
	});
	addEventListener('pointercancel', () => {
		ptr.down = false;
		ptr.has = false;
	});
	addEventListener('blur', () => setHover(-1));

	buttons.forEach((b, i) => {
		b.addEventListener('click', () => (openI === i ? close() : open(i)));
		b.addEventListener('focus', () => {
			stones[i].focus = b.matches(':focus-visible');
		});
		b.addEventListener('blur', () => {
			stones[i].focus = false;
		});
	});
	cards.forEach((c) => {
		c.querySelector('.x').addEventListener('click', () => close());
		// a sideways swipe across a lifted stone turns to the next one
		let sx = 0;
		let sy = 0;
		let st = 0;
		c.addEventListener('pointerdown', (e) => {
			sx = e.clientX;
			sy = e.clientY;
			st = e.timeStamp;
		});
		c.addEventListener('pointerup', (e) => {
			if (e.pointerType === 'mouse') return;
			const dx = e.clientX - sx;
			const dy = e.clientY - sy;
			if (e.timeStamp - st < 700 && Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.6) step(dx < 0 ? 1 : -1);
		});
	});
	addEventListener('keydown', (e) => {
		if (e.key === 'Escape') close();
		else if (openI >= 0 && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.altKey && !e.metaKey) {
			const tag = document.activeElement && document.activeElement.tagName;
			if (tag === 'INPUT' || tag === 'TEXTAREA') return;
			e.preventDefault();
			step(e.key === 'ArrowRight' ? 1 : -1);
			cards[openI].focus({ preventScroll: true });
		}
	});

	/* ---------- frame ---------- */

	let raf = 0;
	let last = 0;
	let lastInput = -10;
	let nextIdle = 4;
	let dim = 0;
	const t0 = performance.now();
	const INTRO = [0.15, 0.35, 0.55, 0.75];

	function idleDrop() {
		for (let tries = 0; tries < 6; tries++) {
			const sx = W * (0.08 + Math.random() * 0.84);
			const sy = H * (0.3 + Math.random() * 0.65);
			if (sy < idBottom + 20 && sx < idRect[2] + 20) continue;
			let clear = true;
			for (const s of stones) {
				if (Math.abs(sx - s.ax) < 110 && Math.abs(sy - s.ay) < 90) clear = false;
				if (s.p > 0.02 && sx > s.ocx - 30 && sx < s.ocx + s.cw + 30 && sy > s.ocy - 30 && sy < s.ocy + s.ch + 30) clear = false;
			}
			if (!clear) continue;
			ground(sx, sy, tmp);
			drop(tmp[0], tmp[2], sim.cell * 1.5, 0.7);
			impulse(tmp[0], tmp[2], 0.3);
			return;
		}
	}

	function frame(now) {
		const t = (now - t0) / 1000;
		const dt = Math.min(0.05, Math.max(0, t - last));
		last = t;
		clock = t;

		// stones: settle in, hover, lift
		for (const s of stones) {
			if (still) {
				s.p = s.target;
				s.settle = 0;
				s.hover = 0;
			} else {
				const ti = (t - INTRO[s.i]) / 1.3;
				const was = s.settle;
				s.settle = ti >= 1 ? 0 : 1 - easeInOut(clamp(ti, 0, 1));
				if (was > 0.35 && s.settle <= 0.35) {
					drop(s.fx, s.fz, sim.cell * 2.2, 0.7);
					impulse(s.fx, s.fz, 0.35);
				}
				const hv = (ptr.hover === s.i || s.focus) && s.target === 0 ? 1 : 0;
				s.hover += (hv - s.hover) * (1 - Math.exp(-dt * 7));
				if (s.target === 1) s.p = Math.min(1, s.p + dt / 1.15);
				else s.p = Math.max(0, s.p - dt / 0.95);
				// drips fall from a stone as it leaves the water; a splash when it comes back
				if (s.target === 1 && s.drips < 2 && s.p > 0.18 + s.drips * 0.18) {
					drop(s.pos[0] + (Math.random() - 0.5) * s.w * 0.6, s.pos[2] + (Math.random() - 0.2) * s.d * 0.4, sim.cell * 1.3, 0.45);
					s.drips++;
				}
				if (s.target === 0 && !s.landed && s.p < 0.06) {
					s.landed = true;
					drop(s.fx, s.fz, sim.cell * 2.4, 0.6);
					impulse(s.fx, s.fz, 0.4);
				}
			}
			pose(s, still ? 0 : t);
		}
		let lifted = 0;
		for (const s of stones) lifted = Math.max(lifted, s.p);
		dim = lifted;

		if (!still && t > nextIdle) {
			nextIdle = t + 5 + Math.random() * 5;
			if (t - lastInput > 2.5) idleDrop();
		}

		// the HTML first: it also decides which resting stones a lifted one covers
		dom(still ? 1 : dt);

		// obstacles for the waves: the stones resting in the water
		for (const s of stones) {
			const o = s.i * 4;
			obA[o] = s.fx;
			obA[o + 1] = s.fz;
			obA[o + 2] = Math.cos(s.yaw);
			obA[o + 3] = Math.sin(s.yaw);
			obB[o] = s.w / 2;
			obB[o + 1] = s.d / 2;
			obB[o + 2] = s.rc;
			obB[o + 3] = s.p < 0.02 ? 1 : 0;
			sP[o] = s.pos[0];
			sP[o + 1] = s.pos[1];
			sP[o + 2] = s.pos[2];
			sP[o + 3] = s.rc;
			sH[o] = s.w / 2;
			sH[o + 1] = s.hy;
			sH[o + 2] = s.d / 2;
			sH[o + 3] = s.p;
			sR.set(s.R, s.i * 9);
			// a resting stone that a lifted one covers goes dark, so no unlabelled edge peeks out
			sV[s.i] = 1 - 0.8 * s.cov;
		}

		if (sim.on) {
			if (still) {
				if (dropN) simStep();
			} else {
				sim.acc = Math.min(sim.acc + dt * RATE, 3);
				while (sim.acc >= 1) {
					simStep();
					sim.acc -= 1;
				}
			}
		} else dropN = 0;

		const u = sceneP.u;
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, artW, artH);
		gl.useProgram(sceneP.p);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, sim.on ? sim.tex[sim.cur] : null);
		gl.uniform1f(u.uTime, still ? 0 : t);
		gl.uniform4fv(u.uSP, sP);
		gl.uniform4fv(u.uSH, sH);
		gl.uniformMatrix3fv(u.uSR, false, sR);
		gl.uniform1fv(u.uSV, sV);
		gl.uniform1f(u.uDim, smooth(0, 1, dim));
		gl.drawArrays(gl.TRIANGLES, 0, 3);

		if (!still && !document.hidden) raf = requestAnimationFrame(frame);
	}

	/* ---------- the HTML laid onto the stones ---------- */

	const bb = new Float32Array(16); // screen box of each lifted stone: x0, y0, x1, y1

	function dom(dt) {
		// the card is the stone's face: mapped onto it while it rises, flat once it is up
		for (const s of stones) {
			const o = s.i * 4;
			bb[o] = bb[o + 1] = 1e9;
			bb[o + 2] = bb[o + 3] = -1e9;
			let oc = 0;
			if (s.p > 0.001) {
				let tf;
				if (s.p >= 1) {
					tf = 'translate(' + s.ocx + 'px,' + s.ocy + 'px)';
					bb[o] = s.ocx;
					bb[o + 1] = s.ocy;
					bb[o + 2] = s.ocx + s.cw;
					bb[o + 3] = s.ocy + s.ch;
				} else {
					const hx = s.w / 2;
					const hz = s.d / 2;
					toScreen(s, -hx, s.hy, -hz, 0);
					toScreen(s, hx, s.hy, -hz, 2);
					toScreen(s, hx, s.hy, hz, 4);
					toScreen(s, -hx, s.hy, hz, 6);
					tf = quadMatrix(q8, s.cw, s.ch);
					for (let k = 0; k < 8; k += 2) {
						bb[o] = Math.min(bb[o], q8[k]);
						bb[o + 1] = Math.min(bb[o + 1], q8[k + 1]);
						bb[o + 2] = Math.max(bb[o + 2], q8[k]);
						bb[o + 3] = Math.max(bb[o + 3], q8[k + 1]);
					}
				}
				if (tf !== s.tC) {
					s.card.style.transform = tf;
					s.tC = tf;
				}
				oc = s.target === 1 ? smooth(0.4, 0.88, s.p) : smooth(0.7, 1, s.p);
			}
			oc = Math.round(oc * 100) / 100;
			if (oc !== s.oC) {
				s.card.style.opacity = oc;
				s.oC = oc;
			}
			const live = s.target === 1 && s.p > 0.85;
			if (live !== s.card.classList.contains('live')) s.card.classList.toggle('live', live);
			if (s.target === 0 && s.p < 0.5 && s.card.classList.contains('on')) s.card.classList.remove('on');
		}

		// the label rides on the stone: turned and foreshortened with it, never slanted
		for (const s of stones) {
			let op = 1 - smooth(0, 0.22, s.p);
			if (op <= 0.001) s.cov = 0;
			else {
				toScreen(s, 0, s.hy, 0, 0);
				toScreen(s, s.lwW / 2, s.hy, 0, 2);
				toScreen(s, 0, s.hy, s.lhW / 2, 4);
				const ux = (q8[2] - q8[0]) * 2;
				const uy = (q8[3] - q8[1]) * 2;
				const len = Math.hypot(ux, uy) || 1;
				const nx = -uy / len;
				const ny = ux / len;
				const h = Math.max(1, ((q8[4] - q8[0]) * nx + (q8[5] - q8[1]) * ny) * 2);
				const ex = q8[0] - (ux + nx * h) / 2;
				const ey = q8[1] - (uy + ny * h) / 2;
				const tf =
					'matrix(' + (ux / s.lw).toFixed(5) + ',' + (uy / s.lw).toFixed(5) + ',' + ((nx * h) / s.lh).toFixed(5) + ',' + ((ny * h) / s.lh).toFixed(5) + ',' + ex.toFixed(2) + ',' + ey.toFixed(2) + ')';
				if (tf !== s.tL) {
					s.el.style.transform = tf;
					s.tL = tf;
				}
				// hidden where a lifted stone passes in front of it; quieter while one is up
				const x0 = Math.min(ex, ex + ux, ex + nx * h, ex + ux + nx * h);
				const x1 = Math.max(ex, ex + ux, ex + nx * h, ex + ux + nx * h);
				const y0 = Math.min(ey, ey + uy, ey + ny * h, ey + uy + ny * h);
				const y1 = Math.max(ey, ey + uy, ey + ny * h, ey + uy + ny * h);
				let cover = 0;
				let up = 0;
				for (const t of stones) {
					if (t === s || t.p <= s.p) continue;
					up = Math.max(up, t.p);
					const o = t.i * 4;
					if (x1 > bb[o] - 14 && x0 < bb[o + 2] + 14 && y1 > bb[o + 1] - 14 && y0 < bb[o + 3] + 14) cover = 1;
				}
				s.cov += (cover - s.cov) * Math.min(1, dt * 30);
				op *= (1 - s.cov) * (1 - 0.55 * up);
			}
			op = Math.round(op * 100) / 100;
			if (op !== s.oL) {
				s.el.style.opacity = op;
				s.oL = op;
			}
		}
	}

	/* ---------- start, resize, pause ---------- */

	function start() {
		cancelAnimationFrame(raf);
		last = (performance.now() - t0) / 1000;
		raf = requestAnimationFrame(frame);
	}

	function stillPond() {
		// one faint ring frozen mid-spread in the near water, so the still pond is
		// not a blank sheet; cleared first so a resize does not stack them up
		if (!sim.on) return;
		makeSim(sim.w, sim.h);
		ground(0.24 * W, 0.86 * H, tmp);
		drop(tmp[0], tmp[2], sim.cell * 1.6, 0.35);
		for (let i = 0; i < 49; i++) simStep();
	}

	layout();
	root.classList.add('ready');
	if (still) {
		stillPond();
		frame(performance.now());
	} else start();

	let rT = 0;
	addEventListener('resize', () => {
		clearTimeout(rT);
		rT = setTimeout(() => {
			layout();
			if (still) {
				stillPond();
				frame(performance.now());
			}
		}, 80);
	});

	document.addEventListener('visibilitychange', () => {
		if (document.hidden) cancelAnimationFrame(raf);
		else if (!still) start();
	});

	motionQ.addEventListener('change', () => {
		still = motionQ.matches;
		if (still) {
			cancelAnimationFrame(raf);
			stillPond();
			frame(performance.now());
		} else start();
	});

	canvas.addEventListener('webglcontextlost', (e) => {
		e.preventDefault();
		cancelAnimationFrame(raf);
	});
	// every GL object is gone with the context: start over
	canvas.addEventListener('webglcontextrestored', () => location.reload());
}
