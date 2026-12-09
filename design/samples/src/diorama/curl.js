// The turning page, drawn over the HTML pages while a page is in the air. The sheet
// is a finely divided grid bent around a cylinder (glsl.js CURL); its two faces carry
// canvas copies of the two HTML pages printed on it (ink.js), on the same procedural
// paper as the book underneath, lit across the curl. It throws a soft shadow onto
// the pages below, rendered small, blurred and laid over them.

import { context, program, mesh, drawMesh, gridIndex, cameraMatrix } from './gl.js';
import { GUTTER, PAPER, CURL } from './glsl.js';
import { LIGHT } from './book.js';

// ---- the geometry of a curl, solved on the CPU from where the held point is ----

const R_MAX = 0.135; // of the page width: the roll's widest radius, mid-turn
const LIFT_MAX = 0.36; // radians: how steeply the sheet leaves the roll, mid-turn
export const DROOP = 0.9; // of the page width: the radius along which its free end levels off

function travel(d, R, beta, R2) {
	// how far a point d past the axis ends up moved towards the spine, in the page plane
	// (the same path as glsl.js CURL)
	if (R >= 1e-3 && d <= R * beta) return d - R * Math.sin(d / R);
	const s = d - (R >= 1e-3 ? R * beta : 0);
	const hb = R >= 1e-3 ? R * Math.sin(beta) : 0;
	const l2 = R2 * (Math.PI - beta);
	const h = s < l2 ? hb + R2 * (Math.sin(beta + s / R2) - Math.sin(beta)) : hb - R2 * Math.sin(beta) - (s - l2);
	return d - h;
}

function invert(D, R, beta, R2) {
	let lo = 0;
	let hi = D + 4 * R + 10;
	while (travel(hi, R, beta, R2) < D) hi *= 2;
	for (let i = 0; i < 32; i++) {
		const m = (lo + hi) / 2;
		if (travel(m, R, beta, R2) < D) lo = m;
		else hi = m;
	}
	return (lo + hi) / 2;
}

/**
 * Keep the held point where a sheet bound at the spine can reach: no nearer the
 * spine's head or foot than it starts (the classic two-disc limit).
 */
export function clampHeld(C, T, H) {
	for (let it = 0; it < 4; it++) {
		for (const sv of [0, H]) {
			const r = Math.hypot(C.u, C.v - sv);
			const du = T.u;
			const dv = T.v - sv;
			const l = Math.hypot(du, dv);
			if (l > r) {
				T.u = (du / l) * r;
				T.v = sv + (dv / l) * r;
			}
		}
	}
}

/**
 * The curl for a sheet of W x H whose point C (on its outer edge) is held at T, both in
 * page coordinates (u from the spine, v from the foot). Writes axis point, axis
 * normal, radius and wrap angle into `out`.
 */
export function solveCurl(C, T, W, H, out, k = 1) {
	clampHeld(C, T, H);
	const du = C.u - T.u;
	const dv = C.v - T.v;
	const D = Math.hypot(du, dv);
	if (D < 0.05) {
		out.Au = C.u + 2;
		out.Av = C.v;
		out.Nu = 1;
		out.Nv = 0;
		out.R = 0;
		out.beta = Math.PI;
		out.p = 0;
		return out;
	}
	const nu = du / D;
	const nv = dv / D;
	const p = Math.min(1, Math.max(0, (W - T.u) / (2 * W)));
	const s = Math.sin(Math.PI * p);
	let R = Math.min(D * 0.5, W * R_MAX * Math.pow(s, 0.55)) * k;
	const beta = Math.PI - LIFT_MAX * Math.pow(s, 1.2) * k;
	let Au = 0;
	let Av = 0;
	for (let it = 0; it < 8; it++) {
		const dC = invert(D, R, beta, W * DROOP);
		Au = C.u - nu * dC;
		Av = C.v - nv * dC;
		const worst = Math.max(-Au * nu - Av * nv, -Au * nu + (H - Av) * nv);
		if (worst <= 0) break;
		if (R < 0.5 || it === 7) {
			// the sheet cannot fold past its spine: hold the axis at it
			Au += nu * worst;
			Av += nv * worst;
			break;
		}
		R *= 0.6;
	}
	out.Au = Au;
	out.Av = Av;
	out.Nu = nu;
	out.Nv = nv;
	out.R = R;
	out.beta = beta;
	out.p = p;
	return out;
}

/**
 * Where a point (u, v) of the sheet is under the curl `c`: the same path as glsl.js
 * CURL, for checking where the sheet will be on screen. Writes u, v, z into `out`.
 */
export function curlPoint(c, R2, gut, u, v, out) {
	const d = (u - c.Au) * c.Nu + (v - c.Av) * c.Nv;
	const fu = u - c.Nu * d;
	const fv = v - c.Nv * d;
	const R = c.R;
	const beta = c.beta;
	let h;
	let z;
	if (d <= 0) {
		h = d;
		z = 0;
	} else if (d < R * beta) {
		const ph = d / R;
		h = R * Math.sin(ph);
		z = R * (1 - Math.cos(ph));
	} else {
		const s = d - R * beta;
		const hb = R * Math.sin(beta);
		const zb = R * (1 - Math.cos(beta));
		const l2 = R2 * (Math.PI - beta);
		if (s < l2) {
			const ph = beta + s / R2;
			h = hb + R2 * (Math.sin(ph) - Math.sin(beta));
			z = zb + R2 * (Math.cos(beta) - Math.cos(ph));
		} else {
			h = hb - R2 * Math.sin(beta) - (s - l2);
			z = zb + R2 * (Math.cos(beta) + 1);
		}
	}
	out.u = fu + c.Nu * h;
	out.v = fv + c.Nv * h;
	out.z = z - gut[0] * Math.exp(-u / gut[1]) - gut[2] * Math.exp(-u / gut[3]);
	return out;
}

// ---- shaders ----

const PAGE_VS = /* glsl */ `
${GUTTER}
${CURL}
in vec2 aST;
uniform mat4 uVP;
uniform float uSide;
uniform float uSpine;
uniform float uBottom;
uniform vec2 uSize;
out vec2 vUV;
out vec3 vN;
out vec3 vW;
out float vD;
out float vPhi;
out float vH;
void main() {
	vec2 p = aST * uSize;
	vec3 nl;
	float d, phi;
	vec3 q = curl(p, nl, d, phi);
	vec3 w = vec3(uSpine + uSide * q.x, uBottom + q.y, q.z);
	vN = vec3(uSide * nl.x, nl.y, nl.z);
	vUV = p;
	vW = w;
	vD = d;
	vPhi = phi;
	vH = q.z - gz(p.x);
	gl_Position = uVP * vec4(w, 1.0);
}
`;
const PAGE_FS = /* glsl */ `
${PAPER}
in vec2 vUV;
in vec3 vN;
in vec3 vW;
in float vD;
in float vPhi;
in float vH;
uniform sampler2D uFront;
uniform sampler2D uBack;
uniform float uSeedF;
uniform float uSeedB;
uniform float uSide;
uniform vec2 uSize;
uniform vec3 uCam;
uniform float uR;
out vec4 o;
void main() {
	vec3 N = normalize(vN);
	vec3 V = normalize(uCam - vW);
	bool front = dot(N, V) >= 0.0;
	if (!front) N = -N;
	vec2 st = vUV / uSize;
	float fu = uSide > 0.0 ? st.x : 1.0 - st.x;
	vec2 tf = vec2(fu, 1.0 - st.y);
	vec2 tb = vec2(1.0 - fu, 1.0 - st.y);
	vec4 ink = front ? texture(uFront, tf) : texture(uBack, tb);
	float through = front ? texture(uBack, tb).a : texture(uFront, tf).a;
	float lit = lightTerm(N);
	float ao = gutterAO(vUV.x);
	// under the roll, the flat sheet is in its shade
	if (vD <= 0.0 && uR > 0.5) ao *= 1.0 - 0.30 * exp(vD / (uR * 0.8 + 2.0));
	// the inside of the roll sees less light than its outside
	if (front && vPhi > 0.0) ao *= 1.0 - 0.20 * sin(min(vPhi, 3.1416));
	vec3 c = paper(vUV, front ? uSeedF : uSeedB) * lit * ao * falloff(vW.xy) * edgeDark(vUV, uSize);
	// once the sheet is up off the page, with light behind it, the other side shows through a little
	c *= 1.0 - 0.028 * through * smoothstep(2.0, 40.0, vH);
	c = mix(c, ink.rgb * mix(1.0, lit * ao, 0.7), ink.a);
	// a broad, low sheen where the roll turns towards the lamp
	vec3 hv = normalize(uL + V);
	c += pow(max(dot(N, hv), 0.0), 18.0) * 0.045 * step(0.001, vPhi);
	o = vec4(c, 1.0);
}
`;
const CAST_VS = /* glsl */ `
${GUTTER}
${CURL}
in vec2 aST;
uniform mat4 uVP;
uniform float uSide;
uniform float uSpine;
uniform float uBottom;
uniform vec2 uSize;
uniform vec3 uLd;
out float vA;
void main() {
	vec2 p = aST * uSize;
	vec3 nl;
	float d, phi;
	vec3 q = curl(p, nl, d, phi);
	vec3 w = vec3(uSpine + uSide * q.x, uBottom + q.y, q.z);
	float h = max(w.z - gz(p.x), 0.0);
	vec2 g = w.xy - uLd.xy / uLd.z * h;
	// only what has lifted throws a shadow; the higher, the fainter
	vA = smoothstep(0.5, 14.0, h) * (1.0 - 0.55 * smoothstep(14.0, 320.0, h));
	gl_Position = uVP * vec4(g, 0.0, 1.0);
}
`;
const CAST_FS = /* glsl */ `
in float vA;
out vec4 o;
void main() { o = vec4(vA); }
`;
const FULL_VS = /* glsl */ `
in vec2 aP;
out vec2 vT;
void main() { vT = aP * 0.5 + 0.5; gl_Position = vec4(aP, 0.0, 1.0); }
`;
const BLUR_FS = /* glsl */ `
in vec2 vT;
uniform sampler2D uTex;
uniform vec2 uDir;
out vec4 o;
void main() {
	float w[5] = float[5](0.2270, 0.1945, 0.1216, 0.0541, 0.0162);
	float a = texture(uTex, vT).r * w[0];
	for (int i = 1; i < 5; i++) {
		a += texture(uTex, vT + uDir * float(i)).r * w[i];
		a += texture(uTex, vT - uDir * float(i)).r * w[i];
	}
	o = vec4(a);
}
`;
const COMP_FS = /* glsl */ `
in vec2 vT;
uniform sampler2D uTex;
uniform vec4 uMask;   // where shadow may fall (device px, GL origin): x0 y0 x1 y1
uniform float uStrength;
out vec4 o;
void main() {
	vec2 f = gl_FragCoord.xy;
	float m = step(uMask.x, f.x) * step(f.x, uMask.z) * step(uMask.y, f.y) * step(f.y, uMask.w);
	float a = texture(uTex, vT).r * uStrength * m;
	o = vec4(0.0, 0.0, 0.0, a);
}
`;

export function createCurl(canvas) {
	const gl = context(canvas);
	if (!gl) return null;
	const P = {
		page: program(gl, PAGE_VS, PAGE_FS),
		cast: program(gl, CAST_VS, CAST_FS),
		blur: program(gl, FULL_VS, BLUR_FS),
		comp: program(gl, FULL_VS, COMP_FS),
	};
	const NU = 72;
	const NV = 96;
	const grid = (() => {
		const v = new Float32Array((NU + 1) * (NV + 1) * 2);
		let k = 0;
		for (let j = 0; j <= NV; j++)
			for (let i = 0; i <= NU; i++) {
				// columns packed a little towards the spine, where the gutter curves
				v[k++] = Math.pow(i / NU, 1.25);
				v[k++] = j / NV;
			}
		return v;
	})();
	const sheet = mesh(gl, grid, [[P.page.a.aST, 2]], gridIndex(NU, NV));
	const sheetCast = mesh(gl, grid, [[P.cast.a.aST, 2]], gridIndex(NU, NV));
	const full = mesh(gl, new Float32Array([-1, -1, 3, -1, -1, 3]), [[P.blur.a.aP, 2]]);
	const fullC = mesh(gl, new Float32Array([-1, -1, 3, -1, -1, 3]), [[P.comp.a.aP, 2]]);

	const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
	function newTex() {
		const t = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, t);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		return t;
	}
	// a sheet with nothing printed on it
	const blank = newTex();
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

	// the ink of pages, uploaded ahead of a turn; a few kept, the oldest dropped
	const inks = new Map();
	function upload(key, cnv) {
		let t = inks.get(key);
		if (t) {
			inks.delete(key);
			inks.set(key, t);
			return t;
		}
		if (!cnv) return blank;
		t = newTex();
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cnv);
		gl.generateMipmap(gl.TEXTURE_2D);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
		if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
		inks.set(key, t);
		while (inks.size > 6) {
			const [k0, t0] = inks.entries().next().value;
			gl.deleteTexture(t0);
			inks.delete(k0);
		}
		return t;
	}
	function has(key) {
		return inks.has(key);
	}
	function forget() {
		for (const t of inks.values()) gl.deleteTexture(t);
		inks.clear();
	}

	// the shadow is drawn at a quarter of the screen and blurred there
	const fb = [0, 1].map(() => ({ fbo: gl.createFramebuffer(), tex: newTex(), w: 0, h: 0 }));
	function sizeTargets(w, h) {
		for (const t of fb) {
			if (t.w === w && t.h === h) continue;
			t.w = w;
			t.h = h;
			gl.bindTexture(gl.TEXTURE_2D, t.tex);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
			gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
		}
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}

	const VP = new Float32Array(16);

	function sheetUniforms(pa, L, s) {
		gl.uniformMatrix4fv(pa.u.uVP, false, VP);
		gl.uniform4fv(pa.u.uGut, L.gut);
		gl.uniform1f(pa.u.uSide, s.side);
		gl.uniform1f(pa.u.uSpine, L.spine);
		gl.uniform1f(pa.u.uBottom, L.bottom);
		gl.uniform2f(pa.u.uSize, L.W, L.H);
		gl.uniform2f(pa.u.uA, s.c.Au, s.c.Av);
		gl.uniform2f(pa.u.uN, s.c.Nu, s.c.Nv);
		gl.uniform1f(pa.u.uR, s.c.R);
		gl.uniform1f(pa.u.uBeta, s.c.beta);
		gl.uniform1f(pa.u.uR2, L.W * DROOP);
	}

	/**
	 * Draw the sheet `s` = { side, c (a solved curl), front, back (textures), seedF, seedB }
	 * for the layout L, with the eye at (cx, cy).
	 */
	function render(L, s, cx, cy) {
		const w = canvas.width;
		const h = canvas.height;
		cameraMatrix(VP, L.vw, L.vh, L.D, cx, cy);
		const sw = Math.max(1, Math.round(w / 4));
		const sh = Math.max(1, Math.round(h / 4));
		sizeTargets(sw, sh);

		// 1. the shadow, small
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb[0].fbo);
		gl.viewport(0, 0, sw, sh);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.disable(gl.DEPTH_TEST);
		gl.enable(gl.BLEND);
		gl.blendEquation(gl.MAX);
		gl.blendFunc(gl.ONE, gl.ONE);
		gl.useProgram(P.cast.p);
		sheetUniforms(P.cast, L, s);
		gl.uniform3fv(P.cast.u.uLd, LIGHT);
		drawMesh(gl, sheetCast);
		gl.blendEquation(gl.FUNC_ADD);
		gl.disable(gl.BLEND);

		// 2. blurred, there and back
		gl.useProgram(P.blur.p);
		gl.activeTexture(gl.TEXTURE0);
		gl.uniform1i(P.blur.u.uTex, 0);
		const px = L.dpr * 0.9;
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb[1].fbo);
		gl.bindTexture(gl.TEXTURE_2D, fb[0].tex);
		gl.uniform2f(P.blur.u.uDir, px / sw, 0);
		drawMesh(gl, full);
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb[0].fbo);
		gl.bindTexture(gl.TEXTURE_2D, fb[1].tex);
		gl.uniform2f(P.blur.u.uDir, 0, px / sh);
		drawMesh(gl, full);

		// 3. onto the screen, over the pages only
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, w, h);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		gl.useProgram(P.comp.p);
		gl.bindTexture(gl.TEXTURE_2D, fb[0].tex);
		gl.uniform1i(P.comp.u.uTex, 0);
		const m = L.mask;
		gl.uniform4f(P.comp.u.uMask, m[0] * L.dpr, h - m[3] * L.dpr, m[2] * L.dpr, h - m[1] * L.dpr);
		gl.uniform1f(P.comp.u.uStrength, 0.4);
		drawMesh(gl, fullC);
		gl.disable(gl.BLEND);

		// 4. the sheet
		gl.enable(gl.DEPTH_TEST);
		gl.depthFunc(gl.LEQUAL);
		gl.useProgram(P.page.p);
		sheetUniforms(P.page, L, s);
		gl.uniform3fv(P.page.u.uPaper, L.paper);
		gl.uniform3fv(P.page.u.uL, LIGHT);
		gl.uniform2f(P.page.u.uFall, -0.000035, 0.00006);
		gl.uniform3f(P.page.u.uCam, cx, cy, L.D);
		gl.uniform1f(P.page.u.uSeedF, s.seedF);
		gl.uniform1f(P.page.u.uSeedB, s.seedB);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, s.front);
		gl.uniform1i(P.page.u.uFront, 0);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, s.back);
		gl.uniform1i(P.page.u.uBack, 1);
		drawMesh(gl, sheet);
		gl.activeTexture(gl.TEXTURE0);
	}

	function clear() {
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
	}

	return { gl, render, clear, upload, has, forget, blank };
}
