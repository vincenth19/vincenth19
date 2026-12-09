import { LIGHT_GLSL, instanced, program, vao } from './gl.js';
import { RAIN_VS, SPLASH_VS, STREAK_FS, STREAK_QUAD } from './rain.js';

/**
 * Behind the text: the night and the lamp's glow in the wet air, the rain
 * behind and over the slab, the slab itself (a wet, dark, honed stone with
 * softly rounded edges) and the droplets that splash off its top.
 */

const SKY_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec2 aP;
void main() { gl_Position = vec4(aP, 0.0, 1.0); }
`;

const SKY_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uView;
uniform float uPx;
out vec4 o;
${LIGHT_GLSL}
void main() {
	vec2 s = vec2(gl_FragCoord.x, uView.y * uPx - gl_FragCoord.y) / uPx;
	vec3 dir = normalize(vec3(s, 0.0) - uEye);
	float glow = inscatter(uEye, dir, uEye.z * 4.0);
	vec3 c = vec3(0.0006, 0.0007, 0.0009) + uLampCol * uHaze * glow;
	c = toSrgb(c);
	c += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
	o = vec4(c, 1.0);
}
`;

const SLAB_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNor;
uniform mat4 uModel;
uniform mat4 uProj;
out vec3 vW;
out vec3 vN;
out vec3 vL;
void main() {
	vec4 w = uModel * vec4(aPos, 1.0);
	vW = w.xyz;
	vN = mat3(uModel) * aNor;
	vL = aPos;
	gl_Position = uProj * w;
}
`;

const SLAB_FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 vW;
in vec3 vN;
in vec3 vL;
uniform float uFaceRough;
uniform float uSheen;
uniform vec4 uRipples[16]; // world x, world z, age (s), strength
uniform int uNRipples;
uniform mat4 uModel;
out vec4 o;
${LIGHT_GLSL}
float vnoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	float a = hash12(i), b = hash12(i + vec2(1.0, 0.0));
	float c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float ggx(float NdH, float a) {
	float a2 = a * a;
	float d = NdH * NdH * (a2 - 1.0) + 1.0;
	return a2 / (PI * d * d);
}
void main() {
	vec3 n = normalize(vN);
	// rings spreading from where drops land on the wet top
	if (n.y < -0.97) {
		vec2 tilt = vec2(0.0);
		for (int i = 0; i < 16; i++) {
			if (i >= uNRipples) break;
			vec4 rp = uRipples[i];
			vec2 d = vW.xz - rp.xy;
			float dist = length(d);
			float R = 2.0 + rp.z * 55.0;
			float ring = (dist - R) / (1.6 + rp.z * 6.0);
			float fade = exp(-rp.z * 5.5) * rp.w;
			tilt += (d / max(dist, 0.001)) * (ring * exp(-ring * ring)) * fade;
		}
		n = normalize(n + vec3(tilt.x, 0.0, tilt.y) * 0.6);
	}
	vec3 v = normalize(uEye - vW);
	vec3 Ld = uLamp - vW;
	float d2 = dot(Ld, Ld);
	vec3 l = Ld * inversesqrt(d2);
	float E = spotAt(vW) / (1.0 + d2 / (uR0 * uR0));

	// the stone's own grain and the uneven film of water on it, fixed to the slab
	vec2 sp = vL.xy + vec2(0.0, vL.z);
	float big = vnoise(sp * 0.006) * 0.6 + vnoise(sp * 0.021) * 0.4;
	float fine = vnoise(sp * 0.33);
	float top = smoothstep(0.6, 0.9, -n.y);

	float NdL = max(dot(n, l), 0.0);
	float NdV = max(dot(n, v), 0.001);
	vec3 h = normalize(l + v);
	float NdH = max(dot(n, h), 0.0);
	float VdH = max(dot(v, h), 0.0);
	float Fh = 0.02 + 0.98 * pow(1.0 - VdH, 5.0);

	// two lobes: the thin water film (sharp) and the honed stone under it (broad)
	float aFilm = mix(0.09, 0.16, top);
	float aStone = mix(uFaceRough, uFaceRough * 1.2, big);
	float spec = (ggx(NdH, aFilm) * 0.55 + ggx(NdH, aStone) * 0.45) * Fh / (4.0 * NdV + 0.15);
	vec3 albedo = vec3(0.012, 0.0125, 0.0135) * (0.85 + 0.3 * fine) * (0.9 + 0.2 * big);
	// honed stone under a film of water scatters a little of the light that
	// grazes it, so the face is faintly lit from above even with the lamp
	// behind its plane
	float wrap = max(dot(n, l) + 0.42, 0.0) / 1.42;
	vec3 col = uLampCol * E * (albedo / PI * 3.0 * wrap + spec * NdL);

	// the rain-filled air in front, lit by the lamp, is a broad soft light
	// from high up: the wet face holds a faint sheen of it near the top
	vec3 lg = normalize(l + mat3(uModel) * vec3(0.0, 0.0, 1.1));
	vec3 hg = normalize(lg + v);
	float face = smoothstep(0.7, 0.95, dot(n, mat3(uModel) * vec3(0.0, 0.0, 1.0)));
	float soft = ggx(max(dot(n, hg), 0.0), 0.36) * (0.02 + 0.98 * pow(1.0 - max(dot(v, hg), 0.0), 5.0)) * max(dot(n, lg), 0.0) / (4.0 * NdV + 0.2);
	// the film is uneven: water sheets down the face in long soft bands, so
	// the sheen breaks into faint vertical streaks that the eye slides across
	float sheet = vnoise(vec2(sp.x * 0.022, sp.y * 0.004)) * 0.8 + vnoise(vec2(sp.x * 0.06, sp.y * 0.01) + 7.0) * 0.2;
	col += uLampCol * E * soft * face * uSheen * (0.6 + 0.75 * sheet) * (0.8 + 0.4 * big);

	// the glow of the lamp in the haze, reflected by the wet surface
	vec3 r = reflect(-v, n);
	float Fv = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
	col += sky(vW, r) * Fv * (0.7 + 0.3 * big);

	// wet air between the eye and the stone
	vec3 ev = vW - uEye;
	float dv = length(ev);
	col += uLampCol * (uHaze * 0.35) * inscatter(uEye, ev / dv, dv);

	col = toSrgb(col);
	col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
	o = vec4(col, 1.0);
}
`;

/** A tall box with rounded edges, its face's top-left at the local origin. */
function slabMesh(W, H, D, rad) {
	const hx = W / 2, hy = H / 2, hz = D / 2;
	const c = [W / 2, H / 2, -D / 2];
	const nodes = (h, mids) => {
		const e = [0, 0.268, 0.577, 1].map((f) => h - rad + f * rad);
		const out = e.slice().reverse().map((v) => -v);
		for (let i = 1; i < mids; i++) out.push(-(h - rad) + (2 * (h - rad) * i) / mids);
		return out.concat(e);
	};
	const nx = nodes(hx, 4), ny = nodes(hy, 8), nz = nodes(hz, 1);
	const hs = [hx, hy, hz];
	const pos = [];
	const idx = [];
	// [fixed axis, sign, axis b, nodes b, axis c, nodes c]
	const faces = [
		[2, 1, 0, nx, 1, ny], // face
		[1, -1, 0, nx, 2, nz], // top
		[0, -1, 2, nz, 1, ny], // left side
		[0, 1, 2, nz, 1, ny], // right side
	];
	const p = [0, 0, 0];
	for (const [a, s, b, nb, cc, nc] of faces) {
		const base = pos.length / 6;
		for (let j = 0; j < nc.length; j++) {
			for (let i = 0; i < nb.length; i++) {
				p[a] = s * hs[a];
				p[b] = nb[i];
				p[cc] = nc[j];
				let dx = 0, dy = 0, dz = 0;
				const inner = [0, 0, 0];
				for (let k = 0; k < 3; k++) {
					const lim = hs[k] - rad;
					inner[k] = Math.max(-lim, Math.min(lim, p[k]));
				}
				dx = p[0] - inner[0];
				dy = p[1] - inner[1];
				dz = p[2] - inner[2];
				const len = Math.hypot(dx, dy, dz) || 1;
				dx /= len; dy /= len; dz /= len;
				pos.push(c[0] + inner[0] + dx * rad, c[1] + inner[1] + dy * rad, c[2] + inner[2] + dz * rad, dx, dy, dz);
			}
		}
		const w = nb.length;
		for (let j = 0; j < nc.length - 1; j++) {
			for (let i = 0; i < w - 1; i++) {
				const q = base + j * w + i;
				idx.push(q, q + 1, q + w, q + 1, q + w + 1, q + w);
			}
		}
	}
	return { pos: new Float32Array(pos), idx: new Uint16Array(idx) };
}

export function createBack(canvas) {
	const gl = canvas.getContext('webgl2', {
		alpha: false,
		antialias: true,
		depth: true,
		stencil: false,
		premultipliedAlpha: false,
		powerPreference: 'default',
	});
	if (!gl) return null;

	const sky = program(gl, SKY_VS, SKY_FS);
	const slab = program(gl, SLAB_VS, SLAB_FS);
	const rain = program(gl, RAIN_VS, STREAK_FS);
	const splash = program(gl, SPLASH_VS, STREAK_FS);

	const tri = vao(gl, new Float32Array([-1, -1, 3, -1, -1, 3]), [[0, 2, 8, 0, 0]]);
	let slabV = null;
	let slabCount = 0;
	let rainV = null;
	let splashV = null;
	let topV = null;
	let nTop = 0;
	let nRain = 0;
	let nSplash = 0;

	const state = { w: 0, h: 0, px: 1 };

	function resize(vw, vh, px) {
		state.w = Math.round(vw * px);
		state.h = Math.round(vh * px);
		state.px = state.w / vw;
		canvas.width = state.w;
		canvas.height = state.h;
		canvas.style.width = `${vw}px`;
		canvas.style.height = `${vh}px`;
	}

	function setSlab(W, H, D, rad) {
		const m = slabMesh(W, H, D, rad);
		if (slabV) {
			gl.deleteVertexArray(slabV.v);
			gl.deleteBuffer(slabV.b);
		}
		slabV = vao(gl, m.pos, [
			[0, 3, 24, 0, 0],
			[1, 3, 24, 12, 0],
		]);
		const ib = gl.createBuffer();
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
		slabV.ib = ib;
		slabCount = m.idx.length;
		gl.bindVertexArray(null);
	}

	function setRain(R) {
		for (const v of [rainV, splashV, topV]) {
			if (!v) continue;
			gl.deleteVertexArray(v.v);
			gl.deleteBuffer(v.b);
			gl.deleteBuffer(v.ib);
		}
		rainV = vao(gl, STREAK_QUAD, [[0, 2, 8, 0, 0]]);
		rainV.ib = instanced(gl, R.back, [
			[1, 4, 32, 0],
			[2, 4, 32, 16],
		]);
		topV = vao(gl, STREAK_QUAD, [[0, 2, 8, 0, 0]]);
		topV.ib = instanced(gl, R.tops, [
			[1, 4, 32, 0],
			[2, 4, 32, 16],
		]);
		splashV = vao(gl, STREAK_QUAD, [[0, 2, 8, 0, 0]]);
		splashV.ib = instanced(gl, R.splash, [
			[1, 4, 48, 0],
			[2, 4, 48, 16],
			[3, 4, 48, 32],
		]);
		gl.bindVertexArray(null);
		nRain = R.nBack;
		nTop = R.nTop;
		nSplash = R.nSplash;
	}

	function light(u, L) {
		gl.uniform3fv(u.uEye, L.eye);
		gl.uniform3fv(u.uLamp, L.lamp);
		gl.uniform3fv(u.uSpotDir, L.spotDir);
		gl.uniform2fv(u.uSpotCos, L.spotCos);
		gl.uniform3fv(u.uLampCol, L.color);
		gl.uniform1f(u.uR0, L.r0);
		gl.uniform1f(u.uHaze, L.haze);
		gl.uniform1f(u.uHazeR0, L.hazeR0);
	}

	function streakUniforms(u, f, L) {
		light(u, L);
		gl.uniform1f(u.uR0, L.rainR0);
		gl.uniform1f(u.uTime, f.time);
		gl.uniform1f(u.uSlant, f.slant);
		gl.uniform2f(u.uView, f.vw, f.vh);
		gl.uniform1f(u.uFocus, 0);
		gl.uniform1f(u.uAperture, f.aperture);
		gl.uniform1f(u.uGain, f.rainGain);
		gl.uniform1f(u.uAmbient, f.rainAmbient);
		gl.uniform1f(u.uPx, state.px);
		gl.uniform3fv(u.uTint, L.color);
		gl.uniform1f(u.uAlpha, 0);
	}

	/** f: frame values (time, view, matrices); L: the light. */
	function draw(f, L) {
		gl.viewport(0, 0, state.w, state.h);
		gl.disable(gl.DEPTH_TEST);
		gl.disable(gl.BLEND);
		gl.depthMask(true);
		gl.clearDepth(1);
		gl.clear(gl.DEPTH_BUFFER_BIT);

		gl.useProgram(sky.p);
		light(sky.u, L);
		gl.uniform2f(sky.u.uView, f.vw, f.vh);
		gl.uniform1f(sky.u.uPx, state.px);
		gl.bindVertexArray(tri.v);
		gl.drawArrays(gl.TRIANGLES, 0, 3);

		// rain behind: light added to the night
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE);
		gl.useProgram(rain.p);
		streakUniforms(rain.u, f, L);
		gl.bindVertexArray(rainV.v);
		gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, nRain);

		// the slab, solid
		gl.disable(gl.BLEND);
		gl.enable(gl.DEPTH_TEST);
		gl.depthFunc(gl.LESS);
		gl.useProgram(slab.p);
		light(slab.u, L);
		gl.uniformMatrix4fv(slab.u.uModel, false, f.model);
		gl.uniformMatrix4fv(slab.u.uProj, false, f.proj);
		gl.uniform1f(slab.u.uFaceRough, f.faceRough);
		gl.uniform1f(slab.u.uSheen, f.sheen);
		gl.uniform4fv(slab.u.uRipples, f.ripples);
		gl.uniform1i(slab.u.uNRipples, f.nRipples);
		gl.bindVertexArray(slabV.v);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, slabV.ib);
		gl.drawElements(gl.TRIANGLES, slabCount, gl.UNSIGNED_SHORT, 0);

		// drops landing on the top (in front of its far half), then their droplets
		gl.disable(gl.DEPTH_TEST);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE);
		gl.useProgram(rain.p);
		gl.bindVertexArray(topV.v);
		gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, nTop);
		gl.useProgram(splash.p);
		streakUniforms(splash.u, f, L);
		gl.uniform1f(splash.u.uAperture, 0);
		gl.uniform1f(splash.u.uGrav, f.grav);
		gl.bindVertexArray(splashV.v);
		gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, nSplash);
		gl.bindVertexArray(null);
	}

	return { gl, resize, setSlab, setRain, draw, state };
}
