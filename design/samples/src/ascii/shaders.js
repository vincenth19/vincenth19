/**
 * Three passes, all full-screen triangles:
 *
 *   scene   one fragment per character cell: ray-marches the object (signed
 *           distance fields, so one shape can melt into the next) under a key
 *           light, four rays per cell. Writes light and which part of the
 *           object the cell shows.
 *   glyph   one fragment per cell: picks the character by light, and its tone
 *           (a hovered part in the accent).
 *   present one fragment per device pixel: copies that character's pixels
 *           out of the glyph atlas. Nothing else runs at full resolution.
 *
 * The parts are not placed by hand: each project's slab and each job's step is
 * set at the height of its own words on the page (uPY, uRY, uWY, uCY, worked
 * out in main.js from the layout), so the object is the index of the page.
 */

export const VERT = `#version 300 es
void main() {
	vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
	gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const SCENE = `#version 300 es
precision highp float;

uniform vec2 uCellPx;     // one cell, in device px
uniform vec2 uCenter;     // where the world origin lands, device px (GL origin)
uniform float uFocal;     // focal length, device px
uniform vec3 uCamPos;
uniform mat3 uCam;        // columns: right, up, forward
uniform mat3 uObj;        // world -> object (the turn)
uniform vec4 uW;          // shape weights: projects, writing, resume, contact
uniform float uDom;       // the dominant shape (0..3), whose parts carry ids
uniform float uFocus;     // focused part of that shape, -1 none
uniform float uLift;      // 0..1, how far the focused part has slid out
uniform vec2 uSlide;      // object-space xz of "towards the words"
uniform vec3 uPY;         // the three project slabs' heights
uniform float uRY[5];     // the five steps' heights, newest first
uniform float uWY;        // the sheet's height
uniform float uCY;        // the ring's centre height
uniform vec3 uPH;         // and their half heights, from their words' heights
uniform float uRH[5];     // the steps' half heights, the same way
uniform float uDepth;     // half the depth of a slab or a step
uniform vec3 uBound;      // the object's bounding cylinder: radius, y from, y to
uniform float uCurlRot;   // the sheet's curl: how its arc is turned
uniform vec2 uCurlSC;     // and the sin, cos of half its sweep

out vec4 outColor;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float sdBox(vec3 p, vec3 b, float r) {
	vec3 q = abs(p) - b + r;
	return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

// Projects: one slab per project, Super Space on top.
vec2 slabs(vec3 p, float focus) {
	vec2 res = vec2(1e9, 0.0);
	for (int i = 0; i < 3; i++) {
		float fi = float(i);
		vec3 c = vec3(fi == 1.0 ? 0.05 : -0.03, uPY[i], fi == 1.0 ? -0.03 : 0.02);
		vec3 q = p - c;
		q.xz -= (focus == fi ? uLift * 0.26 : 0.0) * uSlide;
		q.xz = rot(fi == 0.0 ? 0.07 : (fi == 1.0 ? -0.06 : 0.03)) * q.xz;
		float d = sdBox(q, vec3(0.72, uPH[i], uDepth), 0.02);
		if (d < res.x) res = vec2(d, fi);
	}
	return res;
}

// Writing: a blank sheet, its far end lifting and curling over.
vec2 sheet(vec3 p) {
	float th = 0.022;
	vec3 q = p - vec3(0.07, uWY + th, 0.0); // centred: it spans x -0.78..0.78
	vec2 s = q.xy;
	float dSeg = length(vec2(max(abs(s.x + 0.3) - 0.55, 0.0), s.y));
	float rc = 0.46;
	vec2 c = s - vec2(0.25, rc);
	c = rot(uCurlRot) * c;
	c.x = abs(c.x);
	float dArc = (uCurlSC.y * c.x > uCurlSC.x * c.y) ? length(c - uCurlSC * rc) : abs(length(c) - rc);
	float d2 = min(dSeg, dArc) - th;
	vec2 w = vec2(d2, abs(q.z) - 0.46);
	float d = min(max(w.x, w.y), 0.0) + length(max(w, 0.0));
	return vec2(d, 0.0);
}

// Resume: five steps, one per job, the newest the highest and furthest back.
vec2 steps(vec3 p, float focus) {
	vec2 res = vec2(1e9, 0.0);
	for (int j = 0; j < 5; j++) {
		float fj = float(j);
		vec3 q = p - vec3(0.32 - 0.16 * fj, uRY[j], -0.2 + 0.1 * fj);
		q.xz -= (focus == fj ? uLift * 0.22 : 0.0) * uSlide;
		float d = sdBox(q, vec3(0.44, uRH[j], uDepth * 0.75), 0.02);
		if (d < res.x) res = vec2(d, fj);
	}
	return res;
}

// Contact: a ring, standing.
vec2 ring(vec3 p) {
	vec3 q = p - vec3(0.0, uCY, 0.0);
	vec2 t = vec2(length(q.xy) - 0.6, q.z);
	return vec2(length(t) - 0.1, 0.0);
}

// x: distance, y: part of the dominant shape. A shape on its way out is worn
// away (its surface pulled in) and one on its way in grows the same way, and
// the two are melted together, so a change reads as one object reshaping.
float smin(float a, float b, float k) {
	float h = max(k - abs(a - b), 0.0) / k;
	return min(a, b) - h * h * k * 0.25;
}
float wear(float w) { float u = 1.0 - w; return 0.36 * u * u; }
vec2 map(vec3 pw) {
	vec3 p = uObj * pw;
	float d = 1e9;
	float part = 0.0;
	if (uW.x > 0.002) { vec2 r = slabs(p, uDom == 0.0 ? uFocus : -1.0); d = smin(d, r.x + wear(uW.x), 0.12); if (uDom == 0.0) part = r.y; }
	if (uW.y > 0.002) { vec2 r = sheet(p);                                d = smin(d, r.x + wear(uW.y), 0.12); if (uDom == 1.0) part = r.y; }
	if (uW.z > 0.002) { vec2 r = steps(p, uDom == 2.0 ? uFocus : -1.0); d = smin(d, r.x + wear(uW.z), 0.12); if (uDom == 2.0) part = r.y; }
	if (uW.w > 0.002) { vec2 r = ring(p);                                 d = smin(d, r.x + wear(uW.w), 0.12); if (uDom == 3.0) part = r.y; }
	return vec2(d, part);
}

// where a ray enters and leaves the bounding cylinder (the turn is about y,
// so one cylinder holds the object at every angle)
vec2 bound(vec3 ro, vec3 rd) {
	float a = dot(rd.xz, rd.xz);
	float b = dot(ro.xz, rd.xz);
	float c = dot(ro.xz, ro.xz) - uBound.x * uBound.x;
	float h = b * b - a * c;
	if (h < 0.0) return vec2(-1.0);
	h = sqrt(h);
	float ry = abs(rd.y) < 1e-5 ? 1e-5 : rd.y;
	float y0 = (uBound.y - ro.y) / ry;
	float y1 = (uBound.z - ro.y) / ry;
	float t0 = max((-b - h) / a, min(y0, y1));
	float t1 = min((-b + h) / a, max(y0, y1));
	return t1 > max(t0, 0.0) ? vec2(t0, t1) : vec2(-1.0);
}

vec3 normalAt(vec3 p) {
	const vec2 k = vec2(1.0, -1.0);
	const float e = 0.0015;
	return normalize(k.xyy * map(p + k.xyy * e).x + k.yyx * map(p + k.yyx * e).x +
	                 k.yxy * map(p + k.yxy * e).x + k.xxx * map(p + k.xxx * e).x);
}

float softShadow(vec3 ro, vec3 rd) {
	vec2 bs = bound(ro, rd);
	if (bs.y < 0.0) return 1.0;
	float t = max(bs.x, 0.02);
	float res = 1.0;
	for (int i = 0; i < 28; i++) {
		float h = map(ro + rd * t).x;
		res = min(res, 8.0 * h / t);
		t += clamp(h, 0.02, 0.2);
		if (res < 0.004 || t > bs.y) break;
	}
	return clamp(res, 0.0, 1.0);
}

float occlusion(vec3 p, vec3 n) {
	float o = 0.0, s = 1.0;
	for (int i = 0; i < 4; i++) {
		float h = 0.03 + 0.09 * float(i);
		o += (h - map(p + n * h).x) * s;
		s *= 0.72;
	}
	return clamp(1.0 - 1.9 * o, 0.0, 1.0);
}

// the key light, above, left and in front; it stays put while the object turns
const vec3 KEY = vec3(-0.5, 0.78, 0.38);
const vec3 FILL = vec3(0.72, 0.22, 0.66);

// x: light, z: id (0 none, 2+ a part of the object)
vec2 shade(vec2 px) {
	vec2 d = px - uCenter;
	vec3 rd = normalize(uCam * vec3(d, uFocal));
	vec3 ro = uCamPos;

	vec2 bs = bound(ro, rd);
	if (bs.y < 0.0) return vec2(0.0);
	float t = max(bs.x, 0.0);
	float tObj = -1.0;
	vec2 part = vec2(0.0);
	for (int i = 0; i < 80; i++) {
		vec2 h = map(ro + rd * t);
		if (h.x < 0.0006 * t) { tObj = t; part = h; break; }
		t += h.x;
		if (t > bs.y) break;
	}
	if (tObj < 0.0) return vec2(0.0);

	vec3 p = ro + rd * tObj;
	vec3 n = normalAt(p);
	vec3 L = normalize(KEY);
	float dif = max(dot(n, L), 0.0);
	float sh = dif > 0.001 ? softShadow(p + n * 0.004, L) : 0.0;
	float ao = occlusion(p, n);
	vec3 hv = normalize(L - rd);
	float spe = pow(max(dot(n, hv), 0.0), 40.0);
	float fre = pow(1.0 - max(dot(n, -rd), 0.0), 4.0);
	// a soft fill from the right keeps the shadowed faces drawn, only sparser
	float fill = max(dot(n, normalize(FILL)), 0.0);
	float l = (0.08 + 0.06 * n.y + 0.2 * fill + 0.1 * fre) * ao + sh * (0.78 * dif + 0.8 * spe);
	l = 1.0 - exp(-1.25 * l);
	return vec2(l, 2.0 + part.y);
}

void main() {
	vec2 base = floor(gl_FragCoord.xy) * uCellPx;
	// four rays per cell on a rotated grid
	vec2 a = shade(base + uCellPx * vec2(0.375, 0.125));
	vec2 b = shade(base + uCellPx * vec2(0.875, 0.375));
	vec2 c = shade(base + uCellPx * vec2(0.625, 0.875));
	vec2 e = shade(base + uCellPx * vec2(0.125, 0.625));
	float light = (a.x + b.x + c.x + e.x) * 0.25;
	float id = max(max(a.y, b.y), max(c.y, e.y));
	outColor = vec4(light, 0.0, id / 255.0, 1.0);
}`;

export const GLYPH = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uScene;
uniform int uLut[48];       // light (0..47) -> glyph, by measured ink
uniform float uFocusId;     // id of the focused part, or -1
uniform float uAccent;      // 0..1 how strongly the focused part is lit in the accent

out vec4 outColor;

void main() {
	vec4 s = texelFetch(uScene, ivec2(gl_FragCoord.xy), 0);
	float id = floor(s.z * 255.0 + 0.5);
	if (id < 0.5) { outColor = vec4(0.0); return; }

	float light = clamp(s.x, 0.0, 1.0);
	int li = int(light * 47.0 + 0.5);
	float glyph = float(uLut[li]);
	float tone = 0.38 + 0.62 * light;

	float accent = (uFocusId >= 0.0 && id == uFocusId) ? uAccent : 0.0;
	outColor = vec4(glyph / 255.0, tone, accent, 1.0);
}`;

export const PRESENT = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uGlyphs;
uniform sampler2D uAtlas;
uniform ivec2 uCell;
uniform vec3 uBg;
uniform vec3 uInk;
uniform vec3 uLow;
uniform vec3 uAccentCol;

out vec4 outColor;

void main() {
	ivec2 px = ivec2(gl_FragCoord.xy);
	ivec2 cell = px / uCell;
	vec4 g = texelFetch(uGlyphs, cell, 0);
	int idx = int(g.r * 255.0 + 0.5);
	if (idx == 0) { outColor = vec4(uBg, 1.0); return; }
	ivec2 loc = px - cell * uCell;
	float a = texelFetch(uAtlas, ivec2(idx * uCell.x + loc.x, loc.y), 0).r;
	vec3 col = mix(uLow, uInk, g.g);
	col = mix(col, uAccentCol * (0.55 + 0.45 * g.g), g.b);
	outColor = vec4(mix(uBg, col, a), 1.0);
}`;
