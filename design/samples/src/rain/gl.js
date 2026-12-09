/**
 * Small WebGL2 helpers and the maths every layer shares.
 *
 * World space is the screen's own: x right and y down in CSS px, z toward the
 * eye. The plane z = 0 is the screen, so anything on it (the slab's face at
 * rest) lands 1:1 on the page, wherever the eye is.
 */

export function program(gl, vs, fs) {
	const sh = (type, src) => {
		const s = gl.createShader(type);
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
			throw new Error(gl.getShaderInfoLog(s) + '\n' + src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n'));
		}
		return s;
	};
	const p = gl.createProgram();
	gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
	gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
	gl.linkProgram(p);
	if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
	const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
	const u = {};
	for (let i = 0; i < n; i++) {
		const info = gl.getActiveUniform(p, i);
		const name = info.name.replace(/\[0\]$/, '');
		u[name] = gl.getUniformLocation(p, info.name);
	}
	return { p, u };
}

/** A static buffer bound to attribute slots: [loc, size, stride, offset, divisor]. */
export function vao(gl, data, attribs, usage) {
	const v = gl.createVertexArray();
	gl.bindVertexArray(v);
	const b = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, b);
	gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW);
	for (const [loc, size, stride, off, div] of attribs) {
		gl.enableVertexAttribArray(loc);
		gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
		if (div) gl.vertexAttribDivisor(loc, div);
	}
	return { v, b };
}

/** Adds an instance buffer to a bound vao. */
export function instanced(gl, data, attribs, usage) {
	const b = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, b);
	gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW);
	for (const [loc, size, stride, off] of attribs) {
		gl.enableVertexAttribArray(loc);
		gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
		gl.vertexAttribDivisor(loc, 1);
	}
	return b;
}

/**
 * Clip space from world space, for an eye at (ex, ey, P): the screen plane
 * z = 0 maps 1:1, nearer points spread out, farther ones gather toward the
 * point under the eye. Column-major.
 */
export function projection(out, vw, vh, ex, ey, P) {
	out.fill(0);
	out[0] = 2 / vw;
	out[5] = -2 / vh;
	out[8] = -((2 * ex) / vw - 1) / P;
	out[9] = -(1 - (2 * ey) / vh) / P;
	out[10] = -0.25 / P;
	out[11] = -1 / P;
	out[12] = -1;
	out[13] = 1;
	out[15] = 1;
	return out;
}

/**
 * The slab's pose: turned by ry about the vertical, then tipped by rx about the
 * horizontal, around `pivot` (slab-local), which lands at `at` (world).
 * world = at + R (local - pivot). Column-major.
 */
export function pose(out, rx, ry, at, pivot) {
	const sx = Math.sin(rx);
	const cx = Math.cos(rx);
	const sy = Math.sin(ry);
	const cy = Math.cos(ry);
	// R = Ry * Rx
	const r00 = cy, r01 = sy * sx, r02 = sy * cx;
	const r10 = 0, r11 = cx, r12 = -sx;
	const r20 = -sy, r21 = cy * sx, r22 = cy * cx;
	out[0] = r00; out[1] = r10; out[2] = r20; out[3] = 0;
	out[4] = r01; out[5] = r11; out[6] = r21; out[7] = 0;
	out[8] = r02; out[9] = r12; out[10] = r22; out[11] = 0;
	out[12] = at[0] - (r00 * pivot[0] + r01 * pivot[1] + r02 * pivot[2]);
	out[13] = at[1] - (r10 * pivot[0] + r11 * pivot[1] + r12 * pivot[2]);
	out[14] = at[2] - (r20 * pivot[0] + r21 * pivot[1] + r22 * pivot[2]);
	out[15] = 1;
	return out;
}

/** A seeded random, so the rain is the same on every visit. */
export function rng(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * The lamp, the eye and the haze: what every shader that lights something
 * needs, as GLSL. Linear light; `toSrgb` at the very end.
 */
export const LIGHT_GLSL = /* glsl */ `
uniform vec3 uEye;
uniform vec3 uLamp;
uniform vec3 uSpotDir;
uniform vec2 uSpotCos;
uniform vec3 uLampCol;
uniform float uR0;
uniform float uHaze;
uniform float uHazeR0;

const float PI = 3.14159265;

float spotAt(vec3 p) {
	return smoothstep(uSpotCos.x, uSpotCos.y, dot(normalize(p - uLamp), uSpotDir));
}
// irradiance from the lamp at p, 1 at the lamp, a soft inverse square
float lampAt(vec3 p) {
	vec3 d = p - uLamp;
	return spotAt(p) / (1.0 + dot(d, d) / (uR0 * uR0));
}
// light the wet air scatters toward the eye along a ray from o (closed form of
// the integral of lampAt along the ray, normalised by uR0)
float inscatter(vec3 o, vec3 dir, float T) {
	vec3 q = uLamp - o;
	float b = dot(dir, q);
	float h = sqrt(max(dot(q, q) - b * b, 0.0) + uHazeR0 * uHazeR0);
	float I = (atan((T - b) / h) - atan(-b / h)) * uHazeR0 / h;
	vec3 pc = o + dir * clamp(b, 0.0, T);
	// the rain-thick air soaks up the light on the way out, so the glow
	// pools near the lamp instead of washing the whole night
	return pow(I * spotAt(pc), 1.7);
}
// the night sky a wet surface reflects: almost black, a little lighter
// overhead, plus the lamp's glow in the haze
vec3 sky(vec3 p, vec3 r) {
	float up = clamp(-r.y, 0.0, 1.0);
	vec3 base = vec3(0.0009, 0.001, 0.0013) + vec3(0.0012, 0.0014, 0.0018) * up;
	return base + uLampCol * uHaze * inscatter(p, r, 6000.0);
}
vec3 toSrgb(vec3 c) {
	c = max(c, 0.0);
	return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float hash12(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
`;
