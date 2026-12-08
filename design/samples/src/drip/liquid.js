/**
 * The liquid, drawn as "water pixels": one fragment per cell of a coarse grid
 * (the canvas is exactly the grid, CSS scales it up with pixelated sampling).
 * Each cell samples a smooth-min field of tapered capsules (streams, film,
 * beads, drops), turns it into a height, a normal and a few flat tones, so the
 * goo reads wet and round. Cells just outside the liquid get its shadow.
 */
export const MAXP = 56;

const VS = `#version 300 es
void main() {
	vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
	gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
#define MAXP ${MAXP}
uniform vec4 uP[MAXP * 2];
uniform int uN;
uniform vec2 uOrigin;   // slab-local px of the grid's top-left corner
uniform float uCell;    // css px per cell
uniform float uGridH;
uniform vec3 uLight;    // slab-local px; z is the height in front of the slab
uniform vec2 uSlab;     // slab width, height
uniform float uK;       // smooth-min radius
uniform float uR0;      // depth at which the liquid reads as fully round
uniform vec3 uC0;       // body
uniform vec3 uC1;       // mid
uniform vec3 uC2;       // sheen / lit rim
uniform vec3 uC3;       // specular
uniform float uTime;
uniform float uWave;    // ripple wavenumber, per px along a capsule
out vec4 o;

float smin(float a, float b, float k) {
	float h = max(k - abs(a - b), 0.0) / k;
	return min(a, b) - h * h * k * 0.25;
}
// a tapered capsule; B.z, B.w ripple its radius with a wave running from A to B
float cap(vec2 p, vec4 A, vec4 B) {
	vec2 pa = p - A.xy, ba = A.zw - A.xy;
	float l2 = max(dot(ba, ba), 1e-3);
	float h = clamp(dot(pa, ba) / l2, 0.0, 1.0);
	float r = mix(B.x, B.y, h);
	if (B.z > 0.0) r += B.z * sin(h * sqrt(l2) * uWave - uTime * B.w);
	return length(pa - ba * h) - r;
}
float field(vec2 p) {
	float d = 1e4;
	for (int i = 0; i < MAXP; i++) {
		if (i >= uN) break;
		d = smin(d, cap(p, uP[2 * i], uP[2 * i + 1]), uK);
	}
	return d;
}
float bayer(vec2 c) {
	ivec2 a = ivec2(mod(c, 4.0));
	int i = a.x + a.y * 4;
	const float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
	return (m[i] + 0.5) / 16.0;
}
void main() {
	vec2 ci = vec2(floor(gl_FragCoord.x), uGridH - 1.0 - floor(gl_FragCoord.y));
	vec2 p = uOrigin + (ci + 0.5) * uCell;
	float d = field(p);
	vec2 toL = uLight.xy - p;
	vec2 ld = toL / max(length(toL), 1.0);
	bool onSlab = p.x > 0.0 && p.y > 0.0 && p.x < uSlab.x && p.y < uSlab.y;
	if (d > 0.0) {
		// a one-cell shadow, cast away from the light
		if (d > uCell * 2.2) { o = vec4(0.0); return; }
		float ds = field(p + ld * uCell * 1.15);
		float a = ds < 0.0 && onSlab ? 0.32 : 0.0;
		o = vec4(0.0, 0.0, 0.0, a);
		return;
	}
	float e = uCell * 0.8;
	vec2 g = vec2(
		field(p + vec2(e, 0.0)) - field(p - vec2(e, 0.0)),
		field(p + vec2(0.0, e)) - field(p - vec2(0.0, e))
	);
	float gl = length(g);
	g = gl > 1e-4 ? g / gl : vec2(0.0);
	float t = clamp(-d / uR0, 0.0, 1.0);
	float ang = t * 1.5707963;
	vec3 n = normalize(vec3(g * cos(ang), sin(ang)));
	vec3 L = normalize(vec3(toL, uLight.z));
	vec3 V = normalize(vec3(uSlab * 0.5 - p, 1700.0));
	float spec = pow(max(dot(n, normalize(L + V)), 0.0), 60.0);
	// how far the surface leans toward the light, in the screen plane; the
	// room light overhead adds to the pointer's, so tops always catch a little
	vec2 lk = normalize(ld + vec2(0.0, -0.75));
	float lean = dot(g, lk) * cos(ang);
	// a pixel-art cylinder: shade on the side turned away, body, a lit streak
	// one cell in from the lit edge, and a small hot spot inside the streak
	vec3 col = uC1;
	if (lean < -0.4 && t < 0.5) col = uC0;
	else if (spec > 0.6 && t > 0.78) col = uC3;
	else if (lean > 0.3 && lean < 0.9 && t > 0.14) col = uC2;
	o = vec4(col, 1.0);
}`;

function compile(gl, type, src) {
	const s = gl.createShader(type);
	gl.shaderSource(s, src);
	gl.compileShader(s);
	if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
		throw new Error(gl.getShaderInfoLog(s) || 'shader');
	}
	return s;
}

function hex(h) {
	const n = parseInt(h.slice(1), 16);
	return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function createLiquid(canvas, palette) {
	const gl = canvas.getContext('webgl2', {
		alpha: true,
		antialias: false,
		depth: false,
		stencil: false,
		premultipliedAlpha: true,
		preserveDrawingBuffer: false,
		powerPreference: 'low-power',
	});
	if (!gl) return null;
	let prog;
	try {
		prog = gl.createProgram();
		gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
		gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
		gl.linkProgram(prog);
		if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
	} catch (err) {
		console.warn('liquid disabled:', err);
		return null;
	}
	gl.useProgram(prog);
	const vao = gl.createVertexArray();
	gl.bindVertexArray(vao);
	const u = {};
	for (const name of ['uP', 'uN', 'uOrigin', 'uCell', 'uGridH', 'uLight', 'uSlab', 'uK', 'uR0', 'uC0', 'uC1', 'uC2', 'uC3', 'uTime', 'uWave']) {
		u[name] = gl.getUniformLocation(prog, name);
	}
	gl.uniform3fv(u.uC0, hex(palette[0]));
	gl.uniform3fv(u.uC1, hex(palette[1]));
	gl.uniform3fv(u.uC2, hex(palette[2]));
	gl.uniform3fv(u.uC3, hex(palette[3]));
	gl.disable(gl.BLEND);
	gl.clearColor(0, 0, 0, 0);

	const prim = new Float32Array(MAXP * 8);
	let n = 0;
	let gh = 1;

	return {
		prim,
		begin() {
			n = 0;
		},
		/**
		 * A tapered capsule from (ax, ay) radius ra to (bx, by) radius rb, slab-local px;
		 * `amp` px of ripple travelling from a to b at `speed` rad/s.
		 */
		cap(ax, ay, bx, by, ra, rb, amp = 0, speed = 0) {
			if (n >= MAXP || ra <= 0) return;
			const o = n * 8;
			prim[o] = ax;
			prim[o + 1] = ay;
			prim[o + 2] = bx;
			prim[o + 3] = by;
			prim[o + 4] = ra;
			prim[o + 5] = rb;
			prim[o + 6] = amp;
			prim[o + 7] = speed;
			n++;
		},
		get count() {
			return n;
		},
		resize(w, h, cell, ox, oy, slabW, slabH) {
			canvas.width = w;
			canvas.height = h;
			gh = h;
			gl.viewport(0, 0, w, h);
			gl.uniform1f(u.uCell, cell);
			gl.uniform1f(u.uGridH, h);
			gl.uniform2f(u.uOrigin, ox, oy);
			gl.uniform2f(u.uSlab, slabW, slabH);
			gl.uniform1f(u.uK, cell * 2.6);
			gl.uniform1f(u.uR0, cell * 2.6);
			gl.uniform1f(u.uWave, 6.2832 / (cell * 12));
		},
		draw(lx, ly, lz, time) {
			gl.uniform3f(u.uLight, lx, ly, lz);
			gl.uniform1f(u.uTime, time);
			gl.uniform1i(u.uN, n);
			if (n > 0) gl.uniform4fv(u.uP, prim, 0, n * 8);
			gl.clear(gl.COLOR_BUFFER_BIT);
			if (n > 0) gl.drawArrays(gl.TRIANGLES, 0, 3);
		},
		lost() {
			return gl.isContextLost();
		},
	};
}
