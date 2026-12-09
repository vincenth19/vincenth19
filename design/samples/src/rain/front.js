import { LIGHT_GLSL, instanced, program, vao } from './gl.js';
import { RAIN_VS, STREAK_FS, STREAK_QUAD } from './rain.js';

/**
 * Over the text: the water on the slab's face and the few drops falling close
 * to the eye. The water is drawn on the face plane with the slab's own pose,
 * lit by the same lamp. A bead is a small lens of water: a tight glint where
 * it faces the lamp, the night sky's glow along its upper rim, light gathered
 * through it on the stone on its far side, and a darker edge. Over text it
 * keeps only its light and a trace of its edge, so the words stay clear.
 */

const BEAD_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQ;
layout(location = 1) in vec4 aA; // x, y, r, stretch
layout(location = 2) in vec4 aB; // over text, alpha, seed, running
uniform mat4 uModel;
uniform mat4 uProj;
out vec2 vQ;
out vec3 vW;
out vec4 vA;
out vec4 vB;
void main() {
	float r = aA.z;
	vec2 ext = vec2(r + 1.2, r * (1.0 + aA.w * 1.5) + 1.2);
	vec2 local = aA.xy + aQ * ext;
	vQ = aQ * ext;
	vec4 w = uModel * vec4(local, 0.0, 1.0);
	vW = w.xyz;
	vA = aA;
	vB = aB;
	gl_Position = uProj * w;
}
`;

const BEAD_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vQ;
in vec3 vW;
in vec4 vA;
in vec4 vB;
uniform mat4 uModel;
uniform float uPx;
uniform float uSpec;
uniform float uCaustic;
uniform float uDark;
out vec4 o;
${LIGHT_GLSL}
float ggx(float NdH, float a) {
	float a2 = a * a;
	float d = NdH * NdH * (a2 - 1.0) + 1.0;
	return a2 / (PI * d * d);
}
void main() {
	float r = vA.z;
	float st = vA.w;
	vec2 q = vQ / r;
	// a running drop: a round head below, a longer, thinner tail above
	float up = step(q.y, 0.0);
	float sy = mix(1.0 + st * 0.12, 1.0 + st * 1.5, up);
	float taper = 1.0 + up * st * 0.7 * clamp(-q.y / sy, 0.0, 1.0);
	vec2 e = vec2(q.x * taper, q.y / sy);
	float rho = length(e);
	float aa = 1.3 / (r * uPx);
	float cov = 1.0 - smoothstep(1.0 - aa, 1.0 + aa * 0.4, rho);
	if (cov <= 0.002) discard;

	// a cap of a sphere, meeting the stone at about 65 degrees
	float rc = min(rho, 1.0);
	float zc = sqrt(max(1.19 - rc * rc, 0.0));
	vec3 nl = normalize(vec3(e.x * taper, e.y / sy, zc));
	mat3 R = mat3(uModel);
	vec3 n = R * nl;

	vec3 v = normalize(uEye - vW);
	vec3 Ld = uLamp - vW;
	float d2 = dot(Ld, Ld);
	vec3 l = Ld * inversesqrt(d2);
	float E = spotAt(vW) / (1.0 + d2 / (uR0 * uR0));
	vec3 h = normalize(l + v);
	float NdH = max(dot(n, h), 0.0);
	float NdL = max(dot(n, l), 0.0);
	float NdV = max(dot(n, v), 0.03);
	float F = 0.02 + 0.98 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
	float a = clamp(0.05 + 0.25 / (r * uPx), 0.05, 0.16);
	vec3 spec = uLampCol * (E * ggx(NdH, a) * F * NdL / (4.0 * NdV + 0.25) * uSpec);

	vec3 rr = reflect(-v, n);
	float Fv = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
	vec3 env = sky(vW, rr) * Fv;

	// lamp light carried through the bead onto the stone opposite the glint
	vec3 lf = transpose(R) * l;
	vec2 away = -normalize(lf.xy + vec2(1e-4));
	float caus = smoothstep(0.05, 0.7, dot(e, away)) * smoothstep(0.98, 0.5, rho) * smoothstep(0.0, 0.35, rho);
	vec3 cl = uLampCol * (caus * E * uCaustic);

	float rim = smoothstep(0.45, 1.0, rho);
	float over = vB.x;
	float dark = (0.14 + 0.5 * rim) * uDark * mix(1.0, 0.22, over);
	float al = cov * vB.y;
	vec3 c = toSrgb(spec + env + cl);
	o = vec4(c * al, dark * al);
}
`;

// a trail segment: corners along (0..1) and across (-1..1)
const TRAIL_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQ;
layout(location = 1) in vec4 aA; // x0, y0, x1, y1
layout(location = 2) in vec4 aB; // width, alpha, over, -
uniform mat4 uModel;
uniform mat4 uProj;
out vec2 vS;
out vec3 vW;
out vec4 vB;
void main() {
	vec2 p0 = aA.xy;
	vec2 p1 = aA.zw;
	vec2 d = p1 - p0;
	float L = max(length(d), 0.001);
	vec2 dir = d / L;
	vec2 nrm = vec2(-dir.y, dir.x);
	float w = aB.x * 0.5 + 0.6;
	vec2 local = mix(p0 - dir * w * 0.5, p1 + dir * w * 0.5, aQ.x) + nrm * aQ.y * w;
	vS = aQ;
	vec4 wp = uModel * vec4(local, 0.0, 1.0);
	vW = wp.xyz;
	vB = aB;
	gl_Position = uProj * wp;
}
`;

const TRAIL_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vS;
in vec3 vW;
in vec4 vB;
uniform mat4 uModel;
uniform float uSpec;
uniform float uDark;
out vec4 o;
${LIGHT_GLSL}
float ggx(float NdH, float a) {
	float a2 = a * a;
	float d = NdH * NdH * (a2 - 1.0) + 1.0;
	return a2 / (PI * d * d);
}
void main() {
	float s = vS.y;
	float cov = smoothstep(1.0, 0.35, abs(s));
	// a thin, smooth film: nearly flat, with a soft meniscus at its edges
	vec3 nl = normalize(vec3(s * 0.22, 0.0, 1.0));
	vec3 n = mat3(uModel) * nl;
	vec3 v = normalize(uEye - vW);
	vec3 Ld = uLamp - vW;
	float d2 = dot(Ld, Ld);
	vec3 l = Ld * inversesqrt(d2);
	float E = spotAt(vW) / (1.0 + d2 / (uR0 * uR0));
	vec3 h = normalize(l + v);
	float NdV = max(dot(n, v), 0.05);
	float F = 0.02 + 0.98 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
	vec3 spec = uLampCol * (E * ggx(max(dot(n, h), 0.0), 0.2) * F * max(dot(n, l), 0.0) / (4.0 * NdV + 0.25) * uSpec);
	vec3 env = sky(vW, reflect(-v, n)) * (0.02 + 0.98 * pow(1.0 - NdV, 5.0));
	float al = cov * vB.y;
	float over = vB.z;
	vec3 c = toSrgb(spec + env * 1.6) * al * mix(1.0, 0.6, over);
	o = vec4(c, al * uDark * mix(1.0, 0.0, over));
}
`;

export function createFront(canvas) {
	const gl = canvas.getContext('webgl2', {
		alpha: true,
		antialias: false,
		depth: false,
		stencil: false,
		premultipliedAlpha: true,
		powerPreference: 'default',
	});
	if (!gl) return null;

	const bead = program(gl, BEAD_VS, BEAD_FS);
	const trail = program(gl, TRAIL_VS, TRAIL_FS);
	const rain = program(gl, RAIN_VS, STREAK_FS);

	const quad = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
	const quad01 = new Float32Array([0, -1, 1, -1, 0, 1, 0, 1, 1, -1, 1, 1]);
	let beadV = null;
	let trailV = null;
	let rainV = null;
	let nRain = 0;
	const state = { w: 0, h: 0, px: 1 };

	function setWater(beadData, trailData) {
		beadV = vao(gl, quad, [[0, 2, 8, 0, 0]]);
		beadV.ib = instanced(gl, beadData, [
			[1, 4, 32, 0],
			[2, 4, 32, 16],
		], gl.DYNAMIC_DRAW);
		trailV = vao(gl, quad01, [[0, 2, 8, 0, 0]]);
		trailV.ib = instanced(gl, trailData, [
			[1, 4, 32, 0],
			[2, 4, 32, 16],
		], gl.DYNAMIC_DRAW);
		gl.bindVertexArray(null);
	}

	function setRain(R) {
		if (rainV) {
			gl.deleteVertexArray(rainV.v);
			gl.deleteBuffer(rainV.b);
			gl.deleteBuffer(rainV.ib);
		}
		rainV = vao(gl, STREAK_QUAD, [[0, 2, 8, 0, 0]]);
		rainV.ib = instanced(gl, R.front, [
			[1, 4, 32, 0],
			[2, 4, 32, 16],
		]);
		gl.bindVertexArray(null);
		nRain = R.nFront;
	}

	function resize(vw, vh, px) {
		state.w = Math.round(vw * px);
		state.h = Math.round(vh * px);
		state.px = state.w / vw;
		canvas.width = state.w;
		canvas.height = state.h;
		canvas.style.width = `${vw}px`;
		canvas.style.height = `${vh}px`;
	}

	function light(u, L) {
		gl.uniform3fv(u.uEye, L.eye);
		gl.uniform3fv(u.uLamp, L.lamp);
		gl.uniform3fv(u.uSpotDir, L.spotDir);
		gl.uniform2fv(u.uSpotCos, L.spotCos);
		gl.uniform3fv(u.uLampCol, L.color);
		gl.uniform1f(u.uR0, L.r0);
		gl.uniform1f(u.uHaze, L.haze);
	}

	function draw(f, L, water, counts) {
		gl.viewport(0, 0, state.w, state.h);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.enable(gl.BLEND);

		// wet trails: max, so overlapping segments never stack up
		if (counts.trails) {
			gl.bindBuffer(gl.ARRAY_BUFFER, trailV.ib);
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, water.trailData, 0, counts.trails * 8);
			gl.blendEquation(gl.MAX);
			gl.useProgram(trail.p);
			light(trail.u, L);
			gl.uniformMatrix4fv(trail.u.uModel, false, f.model);
			gl.uniformMatrix4fv(trail.u.uProj, false, f.proj);
			gl.uniform1f(trail.u.uSpec, f.trailSpec);
			gl.uniform1f(trail.u.uDark, f.trailDark);
			gl.bindVertexArray(trailV.v);
			gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, counts.trails);
		}

		gl.blendEquation(gl.FUNC_ADD);
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		if (counts.beads) {
			gl.bindBuffer(gl.ARRAY_BUFFER, beadV.ib);
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, water.beadData, 0, counts.beads * 8);
			gl.useProgram(bead.p);
			light(bead.u, L);
			gl.uniformMatrix4fv(bead.u.uModel, false, f.model);
			gl.uniformMatrix4fv(bead.u.uProj, false, f.proj);
			gl.uniform1f(bead.u.uPx, state.px);
			gl.uniform1f(bead.u.uSpec, f.beadSpec);
			gl.uniform1f(bead.u.uCaustic, f.caustic);
			gl.uniform1f(bead.u.uDark, f.beadDark);
			gl.bindVertexArray(beadV.v);
			gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, counts.beads);
		}

		// the few drops near the eye: soft, faint light
		if (nRain) {
			gl.useProgram(rain.p);
			const u = rain.u;
			light(u, L);
			gl.uniform1f(u.uR0, L.rainR0);
			gl.uniform1f(u.uTime, f.time);
			gl.uniform1f(u.uSlant, f.slant);
			gl.uniform2f(u.uView, f.vw, f.vh);
			gl.uniform1f(u.uFocus, 0);
			gl.uniform1f(u.uAperture, f.apertureNear);
			gl.uniform1f(u.uGain, f.nearGain);
			gl.uniform1f(u.uAmbient, f.rainAmbient);
			gl.uniform1f(u.uPx, state.px);
			gl.uniform3fv(u.uTint, L.color);
			gl.uniform1f(u.uAlpha, 0);
			gl.bindVertexArray(rainV.v);
			gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, nRain);
		}
		gl.bindVertexArray(null);
	}

	return { gl, resize, setWater, setRain, draw, state };
}
