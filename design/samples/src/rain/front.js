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
uniform float uBody;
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
	float aa = min(1.0 / (r * uPx), 0.5);
	float cov = 1.0 - smoothstep(1.0 - aa, 1.0 + aa * 0.4, rho);
	if (cov <= 0.002) discard;

	// a near-round bead on sealed stone, meeting it at about 80 degrees
	float rc = min(rho, 1.0);
	float zc = sqrt(max(1.03 - rc * rc, 0.0));
	vec3 nl = normalize(vec3(e.x * taper, e.y / sy, zc));
	mat3 R = mat3(uModel);
	vec3 n = R * nl;

	vec3 v = normalize(uEye - vW);
	vec3 Ld = uLamp - vW;
	float d2 = dot(Ld, Ld);
	vec3 l = Ld * inversesqrt(d2);
	float E = spotAt(vW) / (1.0 + d2 / (uR0 * uR0));
	// the lamp and the lit wet air around it: a light from high up, a little
	// toward the eye, so the glint sits in the bead's upper part
	vec3 lg = normalize(l + R * vec3(0.0, 0.0, 1.1));
	vec3 h = normalize(lg + v);
	float NdH = max(dot(n, h), 0.0);
	float NdL = max(dot(n, lg), 0.0);
	float NdV = max(dot(n, v), 0.03);
	float F = 0.02 + 0.98 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
	float a = clamp(0.06 + 0.16 / (r * uPx), 0.06, 0.14);
	vec3 spec = uLampCol * (E * ggx(NdH, a) * F * NdL / (4.0 * NdV + 0.25) * uSpec);

	vec3 rr = reflect(-v, n);
	float Fv = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
	vec3 env = sky(vW, rr) * Fv;

	// what shows through the bead: the lit air above it, upside down, so
	// the lower part glows softly and brightest just inside its lower edge
	vec3 lf = transpose(R) * l;
	vec2 down = -normalize(lf.xy + vec2(1e-4));
	float t = dot(e, down);
	float lower = smoothstep(-0.4, 0.85, t);
	float inside = 1.0 - smoothstep(0.8, 1.0, rho);
	// small beads read as softly lit discs; larger ones are clear, dark
	// in the middle, with the light gathered toward the lower edge
	float clear = smoothstep(2.5, 7.0, r * uPx);
	float body = mix(0.2 + 0.8 * lower * lower, 0.04 + 1.1 * pow(lower, 3.0) * smoothstep(0.35, 0.85, rho), clear) * inside;
	vec2 hd = e - down * 0.6;
	float hot = exp(-dot(hd, hd) * 11.0) * smoothstep(1.6, 3.0, r * uPx);
	float over = vB.x;
	vec3 trans = uLampCol * (E * (body * uBody * mix(1.0, 0.45, over) + hot * uCaustic));

	// a thin dark line where the bead meets the stone, but not where it glows
	float edge = smoothstep(0.72, 0.98, rho) * (1.0 - lower * 0.7);
	float dark = (0.1 + 0.55 * edge) * uDark * mix(1.0, 0.25, over);
	float al = cov * vB.y;
	vec3 c = toSrgb(spec + env + trans);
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
out float vAlong;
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
	vAlong = aB.w - (1.0 - aQ.x) * (L + w);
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
in float vAlong;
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
float n1(float x) {
	float i = floor(x);
	float f = fract(x);
	float a = fract(sin(i * 127.1) * 43758.5453);
	float b = fract(sin((i + 1.0) * 127.1) * 43758.5453);
	return mix(a, b, f * f * (3.0 - 2.0 * f));
}
void main() {
	float s = vS.y;
	// a band as wide as the drop that left it, soft at the edges, broken up
	// along its length where the film has already pulled into droplets
	float cov = smoothstep(1.0, 0.25, abs(s));
	float patchy = smoothstep(0.25, 0.75, n1(vAlong * 0.11) * 0.7 + n1(vAlong * 0.37 + 9.0) * 0.3);
	mat3 R = mat3(uModel);
	vec3 v = normalize(uEye - vW);
	vec3 Ld = uLamp - vW;
	float d2 = dot(Ld, Ld);
	vec3 l = Ld * inversesqrt(d2);
	float E = spotAt(vW) / (1.0 + d2 / (uR0 * uR0));
	// the film is smoother than the honed stone: it holds more of the soft
	// sheen of the lit wet air above
	vec3 lg = normalize(l + R * vec3(0.0, 0.0, 1.1));
	vec3 nf = R * vec3(0.0, 0.0, 1.0);
	vec3 h = normalize(lg + v);
	float NdV = max(dot(nf, v), 0.05);
	float sheen = ggx(max(dot(nf, h), 0.0), 0.22) * max(dot(nf, lg), 0.0) / (4.0 * NdV + 0.2);
	float over = vB.z;
	float k = cov * patchy * vB.y * mix(1.0, 0.0, over);
	vec3 c = uLampCol * (E * uSpec * sheen * 0.06 * k);
	o = vec4(toSrgb(c), 0.0);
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
		gl.uniform1f(u.uHazeR0, L.hazeR0);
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
			gl.uniform1f(bead.u.uBody, f.beadBody);
			gl.bindVertexArray(beadV.v);
			gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, counts.beads);
		}

		// the few drops near the eye: soft, faint light
		if (nRain && !f.still) {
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
