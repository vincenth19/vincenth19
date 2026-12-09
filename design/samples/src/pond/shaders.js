/** A full-screen triangle with no vertex buffer. */
export const VS = /* glsl */ `#version 300 es
void main() {
	vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
	gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * One step of the ripple heightmap: a damped 2D wave equation. r = height now,
 * g = height one step ago. Drops add soft dents; the floating stones are walls
 * the waves bend around.
 */
export const SIM_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uPrev;
uniform vec4 uRect;      // world x0, z0, width, depth
uniform vec2 uSize;      // texels
uniform float uC2;
uniform float uDamp;
uniform vec4 uDrop[16];  // world x, z, radius, amount
uniform int uDropN;
uniform vec4 uObA[4];    // world cx, cz, cos yaw, sin yaw
uniform vec4 uObB[4];    // half x, half z, corner, on
out vec4 o;

void main() {
	ivec2 ip = ivec2(gl_FragCoord.xy);
	ivec2 mx = ivec2(uSize) - 1;
	vec2 c = texelFetch(uPrev, ip, 0).rg;
	float n = texelFetch(uPrev, min(ip + ivec2(0, 1), mx), 0).r;
	float s = texelFetch(uPrev, max(ip - ivec2(0, 1), ivec2(0)), 0).r;
	float e = texelFetch(uPrev, min(ip + ivec2(1, 0), mx), 0).r;
	float w = texelFetch(uPrev, max(ip - ivec2(1, 0), ivec2(0)), 0).r;
	float h = (2.0 * c.r - c.g + uC2 * (n + s + e + w - 4.0 * c.r)) * uDamp;

	vec2 uv = gl_FragCoord.xy / uSize;
	vec2 ed = min(uv, 1.0 - uv);
	h *= mix(0.9, 1.0, smoothstep(0.0, 0.07, min(ed.x, ed.y)));

	vec2 p = uRect.xy + uv * uRect.zw;
	for (int i = 0; i < 16; i++) {
		if (i >= uDropN) break;
		vec2 d = p - uDrop[i].xy;
		h += uDrop[i].w * exp(-dot(d, d) / (uDrop[i].z * uDrop[i].z));
	}
	for (int i = 0; i < 4; i++) {
		if (uObB[i].w < 0.5) continue;
		vec2 d = p - uObA[i].xy;
		vec2 l = vec2(d.x * uObA[i].z - d.y * uObA[i].w, d.x * uObA[i].w + d.y * uObA[i].z);
		vec2 q = abs(l) - uObB[i].xy + uObB[i].z;
		float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uObB[i].z;
		h *= smoothstep(-0.01, 0.02, sd);
	}
	h = clamp(h, -4.0, 4.0);
	o = vec4(h, c.r, 0.0, 1.0);
}`;

/**
 * The pond, ray traced per low-res pixel: the water plane (normals from the
 * heightmap plus a slow swell, a night sky and a low moon reflected in it) and
 * four slate stones (rounded slabs, ray marched), each reflected in the water.
 * Everything is one luminance, ordered-dithered onto a ten-tone palette.
 */
export const SCENE_FS = /* glsl */ `#version 300 es
precision highp float;
out vec4 fragColor;

uniform vec2 uArt;      // canvas size in art pixels
uniform float uPx;      // css px per art pixel
uniform vec2 uView;     // viewport css size
uniform vec2 uC;        // principal point, css px
uniform float uF;       // focal length, css px
uniform vec3 uEye;
uniform vec3 uFwd;
uniform vec3 uUp;
uniform sampler2D uH;
uniform vec4 uHRect;
uniform vec2 uHTex;
uniform float uHGain;
uniform float uHOn;
uniform float uTime;
uniform float uSwell;
uniform vec3 uMoon;
uniform vec2 uFog;      // fog starts, fog ends (ray length)
uniform vec4 uSP[4];    // centre xyz, corner radius
uniform vec4 uSH[4];    // half extents xyz, lift 0..1
uniform mat3 uSR[4];    // local -> world
uniform float uDim;
uniform float uSV[4];   // how visible each resting stone is (0 when a lifted one covers it)
uniform vec3 uPal[10];

float bayer4(vec2 p) {
	ivec2 q = ivec2(mod(p, 4.0));
	int i = q.x + q.y * 4;
	float m[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
	return (m[i] + 0.5) / 16.0;
}

float hash(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}

float vnoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

float sdRect(vec2 p, vec2 b, float r) {
	vec2 q = abs(p) - b + r;
	return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

// a rounded slab: a rounded rectangle in xz, extruded in y with a small bevel
float sdStone(vec3 p, vec3 b, float rc) {
	float re = b.y * 0.6;
	float d2 = sdRect(p.xz, b.xz, rc);
	vec2 w = vec2(d2 + re, abs(p.y) - b.y + re);
	return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - re;
}

vec3 stoneNormal(vec3 p, vec3 b, float rc) {
	const vec2 k = vec2(1.0, -1.0);
	float e = 0.0008;
	return normalize(
		k.xyy * sdStone(p + k.xyy * e, b, rc) +
		k.yyx * sdStone(p + k.yyx * e, b, rc) +
		k.yxy * sdStone(p + k.yxy * e, b, rc) +
		k.xxx * sdStone(p + k.xxx * e, b, rc));
}

vec2 boxHit(vec3 ro, vec3 rd, vec3 b) {
	vec3 m = 1.0 / (rd + vec3(1e-7));
	vec3 n = m * ro;
	vec3 k = abs(m) * b;
	vec3 t1 = -n - k;
	vec3 t2 = -n + k;
	float tn = max(max(t1.x, t1.y), t1.z);
	float tf = min(min(t2.x, t2.y), t2.z);
	if (tn > tf || tf < 0.0) return vec2(-1.0);
	return vec2(max(tn, 0.0), tf);
}

// nearest stone along a ray; writes its index (or -1) and the local hit point
float traceStones(vec3 ro, vec3 rd, float tMax, int steps, out int hit, out vec3 lp) {
	float best = tMax;
	hit = -1;
	lp = vec3(0.0);
	for (int i = 0; i < 4; i++) {
		vec3 b = uSH[i].xyz;
		if (b.x <= 0.0) continue;
		vec3 o = (ro - uSP[i].xyz) * uSR[i];
		vec3 d = rd * uSR[i];
		vec2 tb = boxHit(o, d, b + 0.003);
		if (tb.x < 0.0 || tb.x >= best) continue;
		float t = tb.x;
		for (int s = 0; s < 64; s++) {
			if (s >= steps) break;
			vec3 p = o + d * t;
			float h = sdStone(p, b, uSP[i].w);
			if (h < 0.0004) {
				if (t < best) { best = t; hit = i; lp = p; }
				break;
			}
			t += h;
			if (t > tb.y) break;
		}
	}
	return best;
}

// the low moon's path on the water: a narrow column running toward the viewer
float moonPath(vec3 r) {
	float az = atan(r.x, -r.z) - atan(uMoon.x, -uMoon.z);
	float el = asin(clamp(r.y, -1.0, 1.0)) - asin(uMoon.y);
	return exp(-az * az / 0.0022 - el * el / 0.008);
}

// small, quicker waves rolling toward the viewer: they break the path into bars
vec2 chop(vec2 p) {
	float t = uTime;
	vec2 g = vec2(0.04, 1.0) * cos(dot(vec2(0.04, 1.0), p) * 21.0 - t * 0.7);
	g += vec2(-0.09, 0.996) * cos(dot(vec2(-0.09, 0.996), p) * 29.0 - t * 0.85 + 2.0) * 0.7;
	g += vec2(0.14, 0.99) * cos(dot(vec2(0.14, 0.99), p) * 14.0 - t * 0.55 + 4.0) * 0.5;
	return g * 0.026;
}

float gEdge = 0.0; // set by shadeStone: 1 on a lit rim, drawn without dither
float gFlat = 0.0; // set by shadeStone: 1 on the face of a lifted stone, one flat tone under the text

float shadeStone(int i, vec3 lp, vec3 rd) {
	vec3 b = uSH[i].xyz;
	vec3 nl = stoneNormal(lp, b, uSP[i].w);
	vec3 n = uSR[i] * nl;
	float lift = uSH[i].w;
	float face = smoothstep(0.92, 0.995, nl.y);
	float under = smoothstep(0.92, 0.995, -nl.y);
	float wall = 1.0 - smoothstep(0.08, 0.45, abs(nl.y));
	float bevel = clamp(1.0 - face - under - wall, 0.0, 1.0);
	float dif = max(dot(n, uMoon), 0.0);
	float amb = 0.5 + 0.5 * n.y;
	vec3 r = reflect(rd, n);
	float m = max(dot(r, uMoon), 0.0);

	float tx = vnoise(lp.xz * 11.0) * 0.6 + vnoise(lp.xz * 29.0 + 7.0) * 0.4;
	float L = 0.07 + 0.08 * amb + 0.15 * dif;
	// polished slate: a soft sheen toward the far edge, faint mottling
	L += face * ((tx - 0.5) * 0.016 - lp.z / b.z * 0.035);
	// the rim catches the moon; once lifted it shines evenly along the top edge
	float rimUp = 0.38 * smoothstep(0.15, 0.75, -nl.z) + 0.06 * smoothstep(0.3, 0.9, abs(nl.x));
	float rimLit = mix(0.42 * pow(m, 4.0) + 0.2 * dif, rimUp, lift);
	L += bevel * (0.07 + rimLit);
	L += face * pow(m, 80.0) * 0.1;
	L -= wall * 0.06;
	// once lifted, the face settles to one even slate tone for the text on it
	float lifted = lift * face;
	L = mix(L, 0.2235, lifted);
	gEdge = step(0.35, bevel) * step(0.16, L);
	// only once it is fully up: while it moves its tone changes, and an undithered
	// face would band into a hard contour
	gFlat = step(0.97, lifted);
	return max(L, 0.0);
}

vec2 swell(vec2 p) {
	float t = uTime;
	vec2 g = vec2(0.80, 0.60) * cos(dot(vec2(0.80, 0.60), p) * 2.1 - t * 0.50);
	g += vec2(-0.47, 0.88) * cos(dot(vec2(-0.47, 0.88), p) * 3.3 - t * 0.63 + 1.7) * 0.75;
	g += vec2(0.96, -0.28) * cos(dot(vec2(0.96, -0.28), p) * 5.2 - t * 0.81 + 4.1) * 0.5;
	g += vec2(0.20, 0.98) * cos(dot(vec2(0.20, 0.98), p) * 8.7 - t * 1.10 + 2.3) * 0.3;
	return g * uSwell;
}

float heightAt(vec2 xz) {
	vec2 uv = (xz - uHRect.xy) / uHRect.zw;
	vec2 m = step(vec2(0.0), uv) * step(uv, vec2(1.0));
	return texture(uH, uv).r * m.x * m.y;
}

float shadeWater(vec3 P, vec3 rd, float dist) {
	vec2 g = vec2(0.0);
	if (uHOn > 0.5) {
		vec2 e = uHTex * uHRect.zw;
		g = vec2(heightAt(P.xz + vec2(e.x, 0.0)) - heightAt(P.xz - vec2(e.x, 0.0)),
			heightAt(P.xz + vec2(0.0, e.y)) - heightAt(P.xz - vec2(0.0, e.y))) / (2.0 * e) * uHGain;
	}
	vec2 rip = g;
	vec2 sw = swell(P.xz);
	g += sw;
	vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
	vec3 r = reflect(rd, n);

	// how much sky the water gives back: more as the reflection grazes
	float graze = clamp(1.0 - r.y, 0.0, 1.0);
	float env = 1.0;
	vec2 gc = rip + sw * 0.35 + chop(P.xz);
	vec3 rc = reflect(rd, normalize(vec3(-gc.x, 1.0, -gc.y)));
	float path = moonPath(rc);
	float glow = smoothstep(0.5, 0.9, path) * 0.42 + path * 0.05;
	int si;
	vec3 lp;
	traceStones(P, r, 60.0, 24, si, lp);
	if (si >= 0) {
		env = shadeStone(si, lp, r) * 2.4 * mix(uSV[si], 1.0, uSH[si].w);
		glow = 0.0;
	}
	float sky = 0.115 * smoothstep(0.13, 0.3, graze) + 0.45 * max(graze - 0.3, 0.0);
	float L = sky * env + glow;
	// ripple faces turned to the moon catch a little of it, the others go dark
	L += 0.3 * -dot(rip, normalize(uMoon.xz)) * (0.65 + graze);
	L *= 1.0 - 0.4 * smoothstep(uFog.x, uFog.y, dist);

	// the stones sit in the water: a soft dark collar and a thin lit waterline
	for (int i = 0; i < 4; i++) {
		if (uSH[i].x <= 0.0) continue;
		float a = 1.0 - smoothstep(0.0, 0.25, uSH[i].w);
		if (a <= 0.0) continue;
		vec3 d = (P - uSP[i].xyz) * uSR[i];
		float sd = sdRect(d.xz, uSH[i].xz, uSP[i].w);
		L *= 1.0 - a * 0.4 * exp(-max(sd, 0.0) * 26.0);
		L += a * 0.08 * (1.0 - smoothstep(0.0, 0.016, abs(sd)));
	}
	return L;
}

void main() {
	vec2 css = vec2(gl_FragCoord.x, uArt.y - gl_FragCoord.y) * uPx;
	vec3 rd = normalize(uFwd + vec3((css.x - uC.x) / uF, 0.0, 0.0) - uUp * ((css.y - uC.y) / uF));
	float tw = rd.y < -1e-4 ? -uEye.y / rd.y : 1e5;
	int si;
	vec3 lp;
	traceStones(uEye, rd, min(tw, 1e4), 64, si, lp);
	float dim = 1.0 - 0.62 * uDim;
	float L;
	if (si >= 0) {
		L = min(shadeStone(si, lp, rd), 1.0) * mix(dim * uSV[si], 1.0, uSH[si].w);
	} else if (tw < 1e4) {
		L = min(shadeWater(uEye + rd * tw, rd, tw), 1.0) * dim;
	} else {
		L = 0.0;
	}
	vec2 q = css / uView - 0.5;
	bool flat_ = si >= 0 && gFlat > 0.5;
	L = min(L, 1.0) * (flat_ ? 1.0 : 1.0 - 0.55 * dot(q, q));
	float th = si >= 0 && (gEdge > 0.5 || flat_) ? 0.5 : bayer4(gl_FragCoord.xy);
	int idx = int(clamp(floor(L * 9.0 + th), 0.0, 9.0));
	fragColor = vec4(uPal[idx], 1.0);
}`;
