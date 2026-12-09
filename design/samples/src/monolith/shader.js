/**
 * The stone, in one full-screen pass at low resolution. Every pixel casts a
 * ray at the monolith: a convex solid of four upright sides (with no foot: it
 * runs down for ever) and a pyramid cap whose point is a little off-true. Each
 * of its twelve edges is chipped: a chamfer plane whose depth is a jagged
 * profile along the edge, so the outline and the corners are worn and broken.
 * What the ray hits is lit by one low lamp, given weathering (clouds, milky
 * veins, rain streaks and pits) and a faint glow at the thin edges, as jade
 * has, then put through an 8 x 8 ordered dither into four jade tones. The
 * dither pattern rides with the stone as the page scrolls, so the surface does
 * not shimmer under it.
 *
 * Everything is in the stone's own frame, so the camera and lamp are turned
 * instead of the stone.
 */

export const VERT = `#version 300 es
void main() {
	vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
	gl_Position = vec4(p, 0.0, 1.0);
}`;

const COMMON = `
uint hashu(uint x) {
	x ^= x >> 16; x *= 0x7feb352du;
	x ^= x >> 15; x *= 0x846ca68bu;
	x ^= x >> 16;
	return x;
}
float h1(float i) { return float(hashu(uint(int(i) + 262144))) * (1.0 / 4294967295.0); }
float h2(vec2 i) {
	uvec2 u = uvec2(ivec2(i) + 262144);
	return float(hashu(u.x ^ hashu(u.y + 0x9e3779b9u))) * (1.0 / 4294967295.0);
}
float h3(vec3 i) {
	uvec3 u = uvec3(ivec3(i) + 262144);
	return float(hashu(u.x ^ hashu(u.y ^ hashu(u.z + 0x9e3779b9u)))) * (1.0 / 4294967295.0);
}
float bayer2(vec2 a) {
	a = floor(a);
	return fract(a.x * 0.5 + a.y * a.y * 0.75);
}
// 8 x 8 ordered dither: the finest 2 x 2 step weighs most. Wrapped into one
// tile first: far down a long side the offset runs to thousands of pixels,
// and squaring that in bayer2 would lose the pattern to float precision.
float bayer8(vec2 a) {
	a = mod(floor(a), 8.0);
	return bayer2(0.25 * a) * 0.0625 + bayer2(0.5 * a) * 0.25 + bayer2(a);
}
`;

export const frag = (P) => `#version 300 es
precision highp float;
precision highp int;
out vec4 outColor;

uniform vec2 uPP;        // the principal point, render px (y up)
uniform float uFocal;    // render px
uniform float uSkew;     // shears the image so the stone stands upright
uniform vec3 uCam, uRight, uUp, uFwd;
uniform vec4 uPl[20];    // 4 sides, 4 roof planes, then 12 edge chamfers (normal, offset)
uniform vec4 uEdge[12];  // each edge: the axis its profile runs along, and a seed
uniform vec3 uL;         // toward the lamp
uniform float uDitherY;  // how far the stone has moved up the screen, render px
uniform vec3 uVoid, uJ0, uJ1, uJ2, uJ3;
uniform vec4 uGlint;     // where the light catches the cap, and how much
uniform vec3 uStar;      // the same point on screen (render px), and how much
uniform float uStarLen;
uniform vec4 uDress;     // a band of a side just dressed smooth: side, top, bottom, amount
${COMMON}

vec3 ray(vec2 fc) {
	float yu = (fc.y - uPP.y) / uFocal;
	float xr = (fc.x - uPP.x + uSkew * (fc.y - uPP.y)) / uFocal;
	return normalize(uFwd + xr * uRight + yu * uUp);
}

// linear between lattice values, so a bite has corners, as a fracture does
float vn1(float x) {
	float i = floor(x);
	return mix(h1(i), h1(i + 1.0), x - i);
}
float vn2(vec2 p) {
	vec2 i = floor(p);
	vec2 f = p - i;
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y);
}
float vn3(vec3 p) {
	vec3 i = floor(p);
	vec3 f = p - i;
	f = f * f * (3.0 - 2.0 * f);
	float a = mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y);
	float b = mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y);
	return mix(a, b, f.z);
}

// How deep an edge is broken at s along it: a few big bites, worn everywhere.
float chip(float s, float seed, float amp) {
	float big = max(0.0, vn1(s * 5.0 + seed) - 0.62) / 0.38;
	float mid = vn1(s * 21.0 + seed * 3.1);
	float fine = vn1(s * 83.0 + seed * 7.7);
	return amp * (big * big * 1.15 + 0.22 * mid + 0.1 * fine + 0.05);
}

// Entry distance of a ray into the stone (or -1), and the plane it came in by.
float hitStone(vec3 ro, vec3 rd, out int face) {
	float tin = -1e9;
	float tout = 1e9;
	face = -1;
	for (int i = 0; i < 8; i++) {
		vec4 pl = uPl[i];
		float dn = dot(pl.xyz, rd);
		float num = pl.w - dot(pl.xyz, ro);
		if (dn < 0.0) {
			float t = num / dn;
			if (t > tin) { tin = t; face = i; }
		} else if (dn > 0.0) tout = min(tout, num / dn);
		else if (num < 0.0) tout = -1e9;
	}
	if (tin > tout || tin <= 0.0) return -1.0;
	// the broken edges: only those near where it came in can matter
	vec3 p = ro + rd * tin;
	for (int k = 0; k < 12; k++) {
		vec4 pl = uPl[8 + k];
		if (pl.w - dot(pl.xyz, p) > 0.07) continue;
		float amp = k < 4 ? 0.022 : k < 8 ? 0.02 : 0.014;
		float off = pl.w - chip(dot(p, uEdge[k].xyz), uEdge[k].w, amp);
		float dn = dot(pl.xyz, rd);
		float num = off - dot(pl.xyz, ro);
		if (dn < 0.0) {
			float t = num / dn;
			if (t > tin) { tin = t; face = 8 + k; }
		} else if (dn > 0.0) tout = min(tout, num / dn);
		else if (num < 0.0) tout = -1e9;
	}
	return (tin <= tout && tin > 0.0) ? tin : -1.0;
}

// gradient noise: one hash per lattice corner gives its slope
vec3 grad(vec3 i) {
	uvec3 u = uvec3(ivec3(i) + 262144);
	uint h = hashu(u.x ^ hashu(u.y ^ hashu(u.z + 0x9e3779b9u)));
	return vec3(float(h & 255u), float((h >> 8) & 255u), float((h >> 16) & 255u)) * (2.0 / 255.0) - 1.0;
}
float gn3(vec3 p) {
	vec3 i = floor(p);
	vec3 f = p - i;
	vec3 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	float a = dot(grad(i), f);
	float b = dot(grad(i + vec3(1, 0, 0)), f - vec3(1, 0, 0));
	float c = dot(grad(i + vec3(0, 1, 0)), f - vec3(0, 1, 0));
	float d = dot(grad(i + vec3(1, 1, 0)), f - vec3(1, 1, 0));
	float e = dot(grad(i + vec3(0, 0, 1)), f - vec3(0, 0, 1));
	float g = dot(grad(i + vec3(1, 0, 1)), f - vec3(1, 0, 1));
	float h = dot(grad(i + vec3(0, 1, 1)), f - vec3(0, 1, 1));
	float k = dot(grad(i + vec3(1, 1, 1)), f - vec3(1, 1, 1));
	return mix(mix(mix(a, b, w.x), mix(c, d, w.x), w.y), mix(mix(e, g, w.x), mix(h, k, w.x), w.y), w.z);
}

// pits: 0 in one, 1 on the plain stone
float pits(vec2 q) {
	q *= 24.0;
	vec2 i = floor(q);
	vec2 f = q - i;
	float h = h2(i + 31.0);
	if (h > 0.075) return 1.0;
	vec2 c = vec2(h2(i + 7.0), h2(i + 13.0)) * 0.5 + 0.25;
	float r = 0.05 + 0.09 * h2(i + 19.0);
	return smoothstep(r * 0.45, r, length(f - c));
}

void main() {
	vec2 fc = gl_FragCoord.xy;
	float th = bayer8(fc - vec2(0.0, uDitherY)) + 1.0 / 128.0;
	vec3 rd = ray(fc);
	int f;
	float t = hitStone(uCam, rd, f);
	vec3 col = uVoid;

	if (t > 0.0) {
		vec3 p = uCam + rd * t;
		vec3 n = uPl[f].xyz;
		bool side = f < 4;
		bool roof = f >= 4 && f < 8;
		vec3 tg = normalize(vec3(n.z, 0.0, -n.x) + vec3(1e-4, 0.0, 0.0));
		vec3 bt = cross(n, tg);
		float u = dot(p, tg);

		// no face is quite flat: broad, shallow undulations tilt the light
		vec3 nb = normalize(n + 0.09 * (gn3(p * 3.0) * tg + gn3(p * 3.0 + 19.0) * bt));

		// weathering: broad clouds, faint rain streaks down the sides, and the
		// milky veins jade has
		float mott = gn3(p * 2.2 + 11.0);
		float streak = gn3(vec3(u * 26.0, p.y * 1.2, float(f) * 5.0));
		float alb = (1.0 + 0.34 * mott) * (1.0 + 0.16 * streak);
		float cloud = gn3(p * vec3(2.6, 1.4, 2.6) + 3.1);
		float vein = abs(gn3(p * vec3(3.2, 1.6, 3.2) + 7.0) + 0.45 * gn3(p * 9.0 + 2.0));
		// veins run in some places only, and fade out along their length
		float vmask = smoothstep(0.0, 0.25, gn3(p * 1.3 + 41.0));
		float milk = smoothstep(0.12, 0.45, cloud) * 0.09 + (1.0 - smoothstep(0.003, 0.016, vein)) * 0.08 * vmask;

		vec3 L = uL;
		float nl = dot(nb, L);
		float wrap = max(0.0, (nl + 0.28) / 1.28);
		vec3 V = normalize(uCam - p);
		vec3 H = normalize(L + V);
		float spec = pow(max(dot(nb, H), 0.0), roof ? 14.0 : 10.0) * (roof ? 0.5 : 0.04) * step(0.0, nl);
		float amb = 0.08 + 0.03 * nb.y;
		float lum = alb * (0.5 * wrap + amb) + milk * (0.4 + 0.6 * wrap) + spec;
		// the cap is polished, and brightest toward its point
		if (roof) lum *= 0.9 + 0.35 * smoothstep(0.0, ${P}, p.y);

		// a side just dressed smooth, after its words were cut away
		if (side && uDress.w > 0.0 && f == int(uDress.x + 0.5) && p.y < uDress.y && p.y > uDress.z) {
			float plain = 0.5 * wrap + amb + 0.04;
			lum = mix(lum, plain, uDress.w * 0.7);
		}

		lum *= mix(0.5, 1.0, pits(vec2(u + float(f) * 3.7, p.y)));

		// thin edges glow, as jade does with light behind it
		float ed = 1e3;
		for (int k = 0; k < 12; k++) ed = min(ed, uPl[8 + k].w - dot(uPl[8 + k].xyz, p));
		lum += 0.12 * exp(-max(ed, 0.0) / 0.01) * (0.4 + 0.6 * wrap);
		// a fresh break is paler than the weathered skin
		if (f >= 8) lum = lum * 0.85 + 0.08;

		vec3 dg = p - uGlint.xyz;
		lum += uGlint.w * 1.1 * exp(-dot(dg, dg) * 260.0);

		float v = clamp(lum, 0.0, 1.0) * 3.0;
		float lv = floor(v + th);
		col = lv < 0.5 ? uJ0 : lv < 1.5 ? uJ1 : lv < 2.5 ? uJ2 : uJ3;
	}

	if (uStar.z > 0.002) {
		vec2 d = abs(fc - uStar.xy);
		float len = uStarLen * uStar.z;
		float s = 0.0;
		// a four-point star, longest upward, with short diagonals
		if (d.y < 0.5) s = max(s, 1.0 - d.x / len);
		if (d.x < 0.5) s = max(s, 1.0 - d.y / (len * 1.5));
		if (abs(d.x - d.y) < 0.5) s = max(s, 1.0 - d.x / (len * 0.34));
		if (s > th) col = uJ3;
	}

	outColor = vec4(col, 1.0);
}`;

/**
 * Chips and dust from the chisel, and its bright cutting edge: points in the
 * stone's frame, drawn over the stone with the same camera, faded by the
 * same dither.
 */
export const PVERT = `#version 300 es
layout(location = 0) in vec4 aP;  // position (stone frame), alpha
layout(location = 1) in vec2 aK;  // kind, size in render px
uniform vec3 uCam, uRight, uUp, uFwd;
uniform vec2 uPP, uRes;
uniform float uFocal, uSkew;
out float vA;
flat out int vK;
void main() {
	vec3 v = aP.xyz - uCam;
	float d = dot(v, uFwd);
	float Y = uPP.y + uFocal * dot(v, uUp) / d;
	float X = uPP.x + uFocal * dot(v, uRight) / d - uSkew * (Y - uPP.y);
	// on the pixel grid, as the stone is
	float h = aK.y * 0.5;
	X = floor(X - h + 0.5) + h;
	Y = floor(Y - h + 0.5) + h;
	gl_Position = d > 0.05 ? vec4(X / uRes.x * 2.0 - 1.0, Y / uRes.y * 2.0 - 1.0, 0.0, 1.0) : vec4(9.0, 9.0, 9.0, 1.0);
	gl_PointSize = aK.y;
	vA = aP.w;
	vK = int(aK.x + 0.5);
}`;

export const PFRAG = `#version 300 es
precision highp float;
precision highp int;
in float vA;
flat in int vK;
uniform vec3 uJ2, uJ3, uSpark;
uniform float uDitherY;
out vec4 outColor;
${COMMON}
void main() {
	if (vA <= bayer8(gl_FragCoord.xy - vec2(0.0, uDitherY))) discard;
	outColor = vec4(vK == 0 ? uJ3 : vK == 1 ? uJ2 : uSpark, 1.0);
}`;
