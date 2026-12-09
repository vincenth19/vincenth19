import { LIGHT_GLSL, rng } from './gl.js';

/**
 * Rain: every drop falls at its own steady speed through world space, so its
 * place at time t is worked out in the vertex shader. Nothing is uploaded per
 * frame. A drop is drawn as a short motion-blurred streak, lit only by the
 * lamp (dark away from it), and soft when it is far from the focus plane (the
 * face). Drops over the slab's top stop there and throw a few droplets.
 */

// streak corners: x along (0 tail, 1 head), y across (-1..1)
export const STREAK_QUAD = new Float32Array([0, -1, 1, -1, 0, 1, 0, 1, 1, -1, 1, 1]);

const COMMON = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQ;
layout(location = 1) in vec4 aA; // x, z, phase, speed
layout(location = 2) in vec4 aB; // yStart, yEnd, length, seed
uniform float uTime;
uniform float uSlant;
uniform vec2 uView;
uniform float uFocus;
uniform float uAperture;
uniform float uGain;
uniform float uAmbient;
uniform float uPx;
out vec2 vQ;
out float vI;
out float vLen;
out float vWid;
${LIGHT_GLSL}
vec2 proj(vec3 p) {
	return uEye.xy + (p.xy - uEye.xy) * (uEye.z / (uEye.z - p.z));
}
float cycleRange() { return aB.y - aB.x + aB.z + aA.w * 0.16; }
// a streak from world point T (tail) to H (head)
void streak(vec3 T, vec3 H, float alive, float bright, float z) {
	vec2 t = proj(T);
	vec2 h = proj(H);
	float scale = uEye.z / (uEye.z - z);
	float coc = uAperture * abs(z - uFocus) / (uEye.z - z);
	float w = max(0.5 * scale, 0.55 / uPx) + coc;
	vec2 d = h - t;
	float L = length(d);
	vec2 dir = L > 0.001 ? d / L : vec2(0.0, 1.0);
	vec2 nrm = vec2(-dir.y, dir.x);
	vec2 pos = mix(t, h, aQ.x) + nrm * aQ.y * w + dir * (aQ.x * 2.0 - 1.0) * w;
	vQ = aQ;
	vLen = L;
	vWid = w;
	// the same light spread over a wider, softer streak
	vI = alive * bright * (0.6 / w);
	gl_Position = vec4(pos.x / uView.x * 2.0 - 1.0, 1.0 - pos.y / uView.y * 2.0, 0.0, 1.0);
	if (alive < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const RAIN_VS = /* glsl */ `${COMMON}
void main() {
	float range = cycleRange();
	float travel = fract(aA.z + uTime * aA.w / range) * range;
	float head = aB.x + travel;
	float hc = min(head, aB.y);
	float tc = min(head - aB.z, aB.y);
	float alive = step(tc, aB.y - 0.5);
	vec3 H = vec3(aA.x + uSlant * (hc - aB.x), hc, aA.y);
	vec3 T = vec3(aA.x + uSlant * (tc - aB.x), tc, aA.y);
	vec3 M = 0.5 * (H + T);
	float own = 0.3 + 0.7 * pow(aB.w, 0.8);
	// water scatters light mostly onward: drops between the lamp and the eye glow
	float cosT = dot(normalize(M - uLamp), normalize(uEye - M));
	float phase = 0.3 + 1.7 * pow(clamp(cosT * 0.5 + 0.5, 0.0, 1.0), 3.0);
	streak(T, H, alive, uGain * own * (lampAt(M) * phase + uAmbient), aA.y);
}
`;

// droplets thrown up where a drop meets the slab's top: aC = droplet index,
// three randoms
export const SPLASH_VS = /* glsl */ `${COMMON}
layout(location = 3) in vec4 aC;
uniform float uGrav;
float h11(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
	float range = cycleRange();
	float cyc = aA.z + uTime * aA.w / range;
	float head = aB.x + fract(cyc) * range;
	float age = (head - aB.y) / aA.w;
	float k = floor(cyc);
	float r1 = h11(aC.y * 91.7 + k * 1.37);
	float r2 = h11(aC.z * 53.1 + k * 2.11);
	float r3 = h11(aC.w * 17.3 + k * 0.73);
	float count = 1.0 + floor(h11(aB.w * 7.1 + k * 3.3) * 3.0);
	vec3 hit = vec3(aA.x + uSlant * (aB.y - aB.x), aB.y, aA.y);
	float ang = r1 * 6.2831853;
	float up = mix(110.0, 330.0, r2 * r2);
	float side = mix(25.0, 130.0, r3);
	vec3 v0 = vec3(cos(ang) * side, -up, sin(ang) * side * 0.7);
	float life = 2.0 * up / uGrav;
	float t1 = clamp(age, 0.0, life);
	float t0 = clamp(age - 0.014, 0.0, life);
	vec3 P1 = hit + v0 * t1 + vec3(0.0, 0.5 * uGrav * t1 * t1, 0.0);
	vec3 P0 = hit + v0 * t0 + vec3(0.0, 0.5 * uGrav * t0 * t0, 0.0);
	float alive = step(0.0, age) * step(age, life) * step(aC.x + 0.5, count);
	float fade = 1.0 - smoothstep(0.5, 1.0, t1 / life);
	streak(P0, P1, alive, uGain * 0.85 * fade * (lampAt(hit) + uAmbient), hit.z);
}
`;

export const STREAK_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vQ;
in float vI;
in float vLen;
in float vWid;
uniform vec3 uTint;
uniform float uAlpha;
out vec4 o;
vec3 toSrgb(vec3 c) {
	c = max(c, 0.0);
	return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
void main() {
	float across = exp(-vQ.y * vQ.y * 3.2);
	float s = vQ.x * (vLen + 2.0 * vWid) - vWid;
	float ends = smoothstep(-vWid, vWid * 0.7, s) * smoothstep(vLen + vWid, vLen - vWid * 0.7, s);
	float headward = mix(0.5, 1.0, clamp(s / max(vLen, 1.0), 0.0, 1.0));
	vec3 c = toSrgb(uTint * vI * across * ends * headward);
	o = vec4(c, max(c.r, max(c.g, c.b)) * uAlpha);
}
`;

/**
 * The drops, made once per layout. Three groups: behind the slab (most), over
 * its top (they land on it), and a few close to the eye, out of focus.
 */
export function makeRain(g) {
	const r = rng(19);
	const { vw, vh, P, ex, ey, left, top, W, D, phone } = g;
	const speed = phone ? 900 : 1150;
	const exposure = 1 / 34;
	const counts = phone ? { back: 230, top: 9, front: 4 } : { back: 380, top: 16, front: 7 };
	const back = new Float32Array(counts.back * 8);
	const tops = new Float32Array(counts.top * 8);
	const front = new Float32Array(counts.front * 8);
	const splash = new Float32Array(counts.top * 3 * 12);
	const slant = 0.035;

	// world y at depth z that projects to screen y sy
	const wy = (sy, z) => ey + (sy - ey) * ((P - z) / P);
	const wx = (sx, z) => ex + (sx - ex) * ((P - z) / P);

	function drop(out, i, z, x, yEnd) {
		const v = speed * (0.86 + r() * 0.28);
		const len = v * exposure * (0.8 + r() * 0.4);
		const yStart = wy(-80, z) - len;
		const o = i * 8;
		out[o] = x - slant * 0; // x at yStart
		out[o + 1] = z;
		out[o + 2] = r();
		out[o + 3] = v;
		out[o + 4] = yStart;
		out[o + 5] = yEnd === undefined ? wy(vh + 60, z) : yEnd;
		out[o + 6] = len;
		out[o + 7] = r();
		return o;
	}

	for (let k = 0; k < counts.back; k++) {
		// near the slab more often than far away
		const z = -(D + 16) - P * 1.7 * Math.pow(r(), 1.9);
		const x = wx(-0.08 * vw + r() * 1.16 * vw, z);
		drop(back, k, z, x);
	}
	for (let k = 0; k < counts.top; k++) {
		const z = -3 - (D - 6) * r();
		// spread evenly along the top so the patter is even, then jitter
		const xt = left + 6 + ((k + 0.15 + r() * 0.7) / counts.top) * (W - 12);
		const o = drop(tops, k, z, 0, top);
		tops[o] = xt - slant * (top - tops[o + 4]);
		for (let d = 0; d < 3; d++) {
			const s = (k * 3 + d) * 12;
			splash.set(tops.subarray(o, o + 8), s);
			splash[s + 8] = d;
			splash[s + 9] = r() * 100;
			splash[s + 10] = r() * 100;
			splash[s + 11] = r() * 100;
		}
	}
	for (let k = 0; k < counts.front; k++) {
		const z = P * (0.14 + r() * 0.3);
		const x = wx(0.04 * vw + r() * 0.92 * vw, z);
		drop(front, k, z, x);
	}
	return {
		back,
		tops,
		topCount: counts.top,
		front,
		splash,
		nBack: counts.back,
		nTop: counts.top,
		nFront: counts.front,
		nSplash: counts.top * 3,
		slant,
	};
}
