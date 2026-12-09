/**
 * One physical world, shaded the same way everywhere: a dark stone slab with a
 * thin clear sheet of water running over its top edge and down its face, into
 * a still pool that reflects it. Units are CSS pixels: x right, y down, z
 * toward the viewer; the slab's front face is the screen plane (z = 0), so it
 * lands exactly on the HTML face underneath, whatever the eye does.
 *
 * Light: a long soft light hangs above the slab (it draws the bright line on
 * the lip), a wall far behind is washed from above (the slab's top and the pool
 * reflect it), and the room behind the viewer is dim. The water is shaded with
 * fresnel reflection of that one environment, plus faint caustics on the stone.
 */

const COMMON = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uRes;      // canvas size, device px
uniform vec2 uPR;       // device px per css px
uniform vec3 uEye;      // the eye: over the screen point (x, y), uEye.z in front of it
uniform vec4 uSlab;     // the front face: left, top, right, bottom (z = 0)
uniform float uDepth;   // slab thickness (back face at z = -uDepth)
uniform float uWallZ;   // the far wall's plane
uniform vec4 uWall;     // the light on it: height, spread, strength, wash below it
uniform vec4 uFlow;     // wrapped flow offsets: face roll waves (2), face ripples, top
uniform vec4 uPool;     // pool breath drift (xy), entry phase, lip phase
uniform vec4 uSurge;    // a calm swell after choosing a section: front (px), band, lip, entry
uniform vec4 uRing[4];  // pool rings: x, z, age (s), strength
uniform vec4 uBevel;    // lip radius, edge radius, highlight scale over the text, -
uniform sampler2D uText;// inlaid text coverage over the face (r: always there, g: this section)

const vec3 FACE_TOP = vec3(0.0902, 0.0941, 0.1059);  // --face-top  #17181b
const vec3 FACE_BOT = vec3(0.0549, 0.0588, 0.0667);  // --face-bot  #0e0f11
const vec3 TEXT_C = vec3(0.86, 0.85, 0.82);
const vec3 LIGHT = vec3(0.90, 0.94, 1.0);

vec3 toLin(vec3 c) { return pow(c, vec3(2.2)); }
vec3 toSRGB(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / 2.2)); }
vec3 tone(vec3 c) { return 1.0 - exp(-c); }

uint ihash(uvec2 q) {
	q *= uvec2(1597334677u, 3812015801u);
	uint n = (q.x ^ q.y) * 1597334677u;
	return n ^ (n >> 15u);
}
// lattice gradients repeat every 256 cells, so flow offsets wrap seamlessly
vec2 grad(ivec2 i, uint s) {
	uvec2 q = uvec2(i & 255) + uvec2(s * 263u, s * 71u);
	uint h = ihash(q);
	return vec2(float(h & 65535u), float(h >> 16u)) * (2.0 / 65535.0) - 1.0;
}
// gradient noise and its derivatives (value, d/dx, d/dy)
vec3 noised(vec2 p, uint s) {
	ivec2 i = ivec2(floor(p));
	vec2 f = fract(p);
	vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
	vec2 ga = grad(i, s);
	vec2 gb = grad(i + ivec2(1, 0), s);
	vec2 gc = grad(i + ivec2(0, 1), s);
	vec2 gd = grad(i + ivec2(1, 1), s);
	float va = dot(ga, f);
	float vb = dot(gb, f - vec2(1.0, 0.0));
	float vc = dot(gc, f - vec2(0.0, 1.0));
	float vd = dot(gd, f - vec2(1.0, 1.0));
	float k = va - vb - vc + vd;
	return vec3(
		va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k,
		ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) + du * (u.yx * k + vec2(vb, vc) - va)
	);
}

float schlick(float c, float f0) {
	float m = 1.0 - clamp(c, 0.0, 1.0);
	float m2 = m * m;
	return f0 + (1.0 - f0) * m2 * m2 * m;
}

vec3 faceBase(float v) {
	return mix(FACE_TOP, FACE_BOT, clamp(v / (uSlab.w - uSlab.y), 0.0, 1.0));
}

/* ---------- the environment ---------- */

// the far wall: a long light runs across it high up, out of sight, and washes
// down it; the wall shows only the faint end of that wash, while the slab's top
// and the pool, which look up at it, catch the light itself
vec3 wallAt(vec2 p) {
	float cx = 0.5 * (uSlab.x + uSlab.z);
	float dx = (p.x - cx) / (uSlab.z - uSlab.x);
	float dy = (p.y - uWall.x) / uWall.y;
	float cove = exp(-dy * dy) * (1.0 - smoothstep(0.45, 0.85, abs(dx)));
	float below = max(p.y - uWall.x, 0.0) / (uSlab.w - uWall.x);
	float wash = exp(-below * 4.0) * exp(-dx * dx * 1.2);
	return vec3(0.0016, 0.0018, 0.0022) + LIGHT * (uWall.z * cove + uWall.w * wash);
}

// the room behind the viewer: softly lit, brighter toward eye level, dark at
// the floor, with one large soft window up to the left
vec3 room(vec3 R) {
	float el = -R.y;
	float g = smoothstep(-0.75, 0.15, el);
	vec3 c = LIGHT * (0.015 + 1.3 * g * g * g);
	vec2 w = vec2((R.x / max(R.z, 0.05) + 0.4) / 0.55, (el - 0.14) / 0.12);
	float win = (1.0 - smoothstep(0.6, 1.0, abs(w.x))) * (1.0 - smoothstep(0.5, 1.0, abs(w.y)));
	return c + LIGHT * 2.6 * win;
}

// a long soft light over the slab, a little in front of it
vec3 overhead(vec3 R) {
	float a = atan(-R.y, R.z);
	float k = 1.0 - smoothstep(0.05, 0.2, abs(a - 1.25));
	float side = 1.0 - smoothstep(0.5, 0.85, abs(R.x));
	return LIGHT * 36.0 * k * side;
}

vec3 env(vec3 P, vec3 R) {
	vec3 c;
	if (R.z < -1e-4) {
		float t = (uWallZ - P.z) / R.z;
		vec3 W = P + R * t;
		c = W.y < uSlab.w ? wallAt(W.xy) : vec3(0.0016);
	} else {
		c = room(R);
	}
	return c + overhead(R);
}

/* ---------- the sheet on the face ---------- */

// slope of the film's slow roll waves (dh/dx, dh/dy): wide, soft crests
// sliding down; two layers at different speeds, so the pattern evolves
vec2 rollSlope(vec2 q) {
	vec3 a = noised(vec2(q.x / 210.0, q.y / 36.0 - uFlow.x), 1u);
	vec3 b = noised(vec2(q.x / 140.0 + 17.0, q.y / 52.0 - uFlow.y), 2u);
	return vec2(a.y / 210.0, a.z / 36.0) * 1.8 + vec2(b.y / 140.0, b.z / 52.0) * 2.0;
}

// the film at q: slope (xy), caustic light on the stone under it (z), and how
// developed the waves are (w): glassy just under the lip, rippled lower down
vec4 film(vec2 q, float H, float detail) {
	float dev = 0.2 + 0.8 * smoothstep(0.0, 0.65 * H, q.y);
	vec2 g = rollSlope(q);
	float caus = 0.0;
	if (detail > 0.0) {
		// light from above passes the film and is gathered where the surface
		// curves: 1 / |1 + d h''| along the fall
		vec2 g2 = rollSlope(q + vec2(0.0, 5.0));
		float hvv = (g2.y - g.y) / 5.0 * dev;
		float e = 1.0 / max(abs(1.0 + 75.0 * hvv), 0.22);
		caus = clamp(e - 1.0, 0.0, 3.5);
		vec3 c = noised(vec2(q.x / 52.0, q.y / 16.0 - uFlow.z), 3u);
		g += vec2(c.y / 52.0, c.z / 16.0) * 0.22;
	}
	g *= dev;
	// the swell after choosing a section: one smooth band rolls down the face
	float s = (q.y - uSurge.x) / 46.0;
	float sw = uSurge.y * exp(-s * s);
	g.y += sw * -2.0 * s / 46.0 * 7.0;
	return vec4(g, caus, dev);
}

// the face as the pool sees it: wet stone, its inlaid words, the sheet's sheen
vec3 faceSeen(vec3 H, vec3 R) {
	vec2 size = uSlab.zw - uSlab.xy;
	vec2 q = H.xy - uSlab.xy;
	vec3 base = toLin(faceBase(q.y));
	vec2 tm = textureLod(uText, q / size, 2.2).rg;
	float shown = tm.r + tm.g * smoothstep(uSurge.x + 30.0, uSurge.x - 30.0, q.y);
	base = mix(base, toLin(TEXT_C), clamp(shown, 0.0, 1.0) * 0.12);
	vec4 f = film(q, size.y, 0.0);
	vec3 n = normalize(vec3(-f.xy, 1.0));
	vec3 R2 = reflect(R, n);
	float F = schlick(dot(n, -R), 0.02);
	return base + F * env(H, R2);
}

// the top as the pool sees it: water over stone, catching the wall's wash
vec3 topSeen(vec3 H, vec3 R) {
	vec3 n = vec3(0.0, -1.0, 0.0);
	vec3 R2 = reflect(R, n);
	float F = schlick(dot(n, -R), 0.02);
	return toLin(vec3(0.07)) * 0.6 + F * env(H, R2);
}

vec3 sideSeen(vec3 H, vec3 R) {
	return toLin(vec3(0.055, 0.058, 0.064)) + 0.03 * env(H, reflect(R, vec3(sign(R.x) * -1.0, 0.0, 0.0)));
}

// what a reflected ray from the pool sees: the slab, or the room around it
vec3 traceSlab(vec3 P, vec3 R) {
	vec3 bmin = vec3(uSlab.x, uSlab.y, -uDepth);
	vec3 bmax = vec3(uSlab.z, uSlab.w + 1.0, 0.0);
	vec3 Rs = R + vec3(1e-6);
	vec3 inv = 1.0 / Rs;
	vec3 t0 = (bmin - P) * inv;
	vec3 t1 = (bmax - P) * inv;
	vec3 tn3 = min(t0, t1);
	vec3 tf3 = max(t0, t1);
	float tn = max(max(tn3.x, tn3.y), tn3.z);
	float tf = min(min(tf3.x, tf3.y), tf3.z);
	if (tn > 0.0 && tn < tf) {
		vec3 H = P + R * tn;
		if (tn == tn3.z) return faceSeen(H, R);
		if (tn == tn3.x) return sideSeen(H, R);
		return topSeen(H, R);
	}
	return env(P, R);
}

/* ---------- the pool ---------- */

// slope of the pool's surface (dh/dx, dh/dz)
vec2 poolSlope(vec2 xz) {
	vec2 g = vec2(0.0);
	// the pool breathes: very low, very slow swells
	vec3 a = noised(vec2(xz.x / 320.0 + uPool.x, xz.y / 140.0 + uPool.y), 6u);
	g += vec2(a.y / 320.0, a.z / 140.0) * 1.1;
	// the sheet entering along the foot of the slab sends out low, even ripples
	vec2 c = vec2(0.5 * (uSlab.x + uSlab.z), -0.5 * uDepth);
	vec2 hs = vec2(0.5 * (uSlab.z - uSlab.x), 0.5 * uDepth);
	vec2 p = xz - c;
	vec2 dd = abs(p) - hs;
	float d = max(length(max(dd, 0.0)), 0.0);
	vec2 dg = dd.x > dd.y ? vec2(sign(p.x), 0.0) : vec2(0.0, sign(p.y));
	if (dd.x > 0.0 && dd.y > 0.0) dg = normalize(dd) * sign(p);
	float ent = exp(-d / 34.0) * (0.55 + 1.4 * uSurge.w);
	g += dg * ent * 0.06 * cos(d / 7.0 - uPool.z);
	// slow low rings where the sheet meets the water
	for (int i = 0; i < 4; i++) {
		vec4 r = uRing[i];
		if (r.w <= 0.0) continue;
		vec2 dv = xz - r.xy;
		float rr = length(dv) + 0.001;
		float s = rr - r.z * 34.0;
		float e = exp(-s * s / 520.0) * exp(-r.z * 0.32) * r.w * smoothstep(0.0, 0.5, r.z);
		g += dv / rr * e * 0.075 * cos(s / 5.0);
	}
	return g;
}

vec3 poolShade(vec3 P, vec3 I) {
	vec2 g = poolSlope(P.xz);
	vec3 n = normalize(vec3(-g.x, -1.0, -g.y));
	vec3 R = reflect(I, n);
	R.y = min(R.y, -0.002);
	vec3 rc = traceSlab(P, R);
	// polished black water: a strong mirror over a dark bottom
	float F = mix(0.22, 1.0, schlick(dot(n, -I), 0.02));
	vec3 col = vec3(0.0008, 0.001, 0.0013) + rc * F;
	// a soft shade in the water right at the foot of the stone
	vec2 c = vec2(0.5 * (uSlab.x + uSlab.z), -0.5 * uDepth);
	vec2 dd = abs(P.xz - c) - vec2(0.5 * (uSlab.z - uSlab.x), 0.5 * uDepth);
	float d = length(max(dd, 0.0));
	col *= mix(0.55, 1.0, smoothstep(0.0, 26.0, d));
	return col;
}

float dither(vec2 p) {
	uint h = ihash(uvec2(p));
	return (float(h & 1023u) / 1023.0 - 0.5) / 255.0;
}
`;

export const VERT_FULL = /* glsl */ `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

export const FRAG_BG = `${COMMON}
out vec4 o;
void main() {
	vec2 sp = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uPR;
	// the face is drawn by its own pass, over the HTML that carries the words
	if (sp.x > uSlab.x && sp.x < uSlab.z && sp.y > uSlab.y && sp.y < uSlab.w) {
		o = vec4(0.0);
		return;
	}
	vec3 E = uEye;
	vec3 I = normalize(vec3(sp - E.xy, -E.z));
	float tp = I.y > 0.0 ? (uSlab.w - E.y) / I.y : 1e9;
	float tw = (uWallZ - E.z) / I.z;
	vec3 col;
	if (tp < tw) col = poolShade(E + I * tp, I);
	else col = wallAt((E + I * tw).xy);
	o = vec4(toSRGB(tone(col)) + dither(gl_FragCoord.xy), 1.0);
}
`;

export const VERT_SLAB = /* glsl */ `#version 300 es
in vec3 aPos;
uniform mat4 uProj;
out vec3 vPos;
void main() {
	vPos = aPos;
	gl_Position = uProj * vec4(aPos, 1.0);
}
`;

export const FRAG_SLAB = `${COMMON}
in vec3 vPos;
uniform int uPart;
out vec4 o;

// the top: smooth water welling up and sliding toward the front edge
vec3 topShade(vec3 P) {
	vec2 q = vec2(P.x - uSlab.x, P.z);
	vec3 a = noised(vec2(q.x / 170.0, q.y / 42.0 - uFlow.w), 4u);
	vec3 b = noised(vec2(q.x / 70.0 + 9.0, q.y / 20.0 - uFlow.w * 1.6), 5u);
	vec2 g = vec2(a.y / 170.0, a.z / 42.0) * 0.8 + vec2(b.y / 70.0, b.z / 20.0) * 0.12;
	vec3 n = normalize(vec3(-g.x, -1.0, -g.y));
	vec3 V = normalize(uEye - P);
	vec3 R = reflect(-V, n);
	float F = schlick(dot(n, V), 0.02);
	vec3 stone = toLin(vec3(0.085, 0.088, 0.097));
	return stone * (1.0 - F) + F * env(P, R);
}

// the face: only the water and its light, over the stone and words underneath
vec4 faceOverlay(vec3 P) {
	vec2 size = uSlab.zw - uSlab.xy;
	vec2 q = P.xy - uSlab.xy;
	vec4 f = film(q, size.y, 1.0);

	// the sheet wraps the rounded lip and the two upright edges
	float lipN = noised(vec2(q.x / 210.0, uPool.w), 7u).x;
	float lipR = uBevel.x * (1.0 + 0.22 * lipN + 0.5 * uSurge.z);
	float sy = clamp(1.0 - q.y / lipR, 0.0, 1.0);
	float sxl = clamp(1.0 - q.x / uBevel.y, 0.0, 1.0);
	float sxr = clamp(1.0 - (size.x - q.x) / uBevel.y, 0.0, 1.0);
	vec2 s = vec2(sxr - sxl, -sy);
	float nz = sqrt(max(1.0 - dot(s, s), 0.0004));
	vec3 n = normalize(vec3(s - f.xy * max(nz, 0.25), nz));

	vec3 V = normalize(uEye - P);
	vec3 R = reflect(-V, n);
	float F = schlick(dot(n, V), 0.02);
	vec3 add = F * env(P, R);
	// light through the moving film, gathered into faint lines on the stone
	add += LIGHT * f.z * 0.0042 * (1.0 - 0.6 * q.y / size.y);
	// where the words are, the sheet stays quiet
	vec2 tm = textureLod(uText, q / size, 2.5).rg;
	float words = clamp(tm.r + tm.g, 0.0, 1.0);
	add *= mix(1.0, uBevel.z, words * (1.0 - sy));

	vec3 bs = faceBase(q.y);
	vec3 target = toSRGB(tone(toLin(bs) + add));
	vec3 d = max(target - bs, 0.0) + max(dither(gl_FragCoord.xy), 0.0);
	float al = max(max(d.r / (1.0 - bs.r), d.g / (1.0 - bs.g)), d.b / (1.0 - bs.b));
	al = clamp(al, 0.0, 1.0);
	return vec4(min(d + bs * al, vec3(al)), al);
}

void main() {
	if (uPart == 0) {
		o = faceOverlay(vPos);
	} else {
		o = vec4(toSRGB(tone(topShade(vPos))) + dither(gl_FragCoord.xy), 1.0);
	}
}
`;
