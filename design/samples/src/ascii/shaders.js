/**
 * Three passes, all full-screen triangles:
 *
 *   scene   one fragment per character cell: ray-marches the object (signed
 *           distance fields, so one shape can melt into the next) and the
 *           floor, four rays per cell. Writes light, depth, part id, coverage.
 *   glyph   one fragment per cell: picks the character (by light, or by the
 *           silhouette's direction on an edge) and its tone.
 *   present one fragment per device pixel: copies that character's pixels
 *           out of the glyph atlas. Nothing else runs at full resolution.
 */

export const VERT = `#version 300 es
void main() {
	vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
	gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const SCENE = `#version 300 es
precision highp float;

uniform vec2 uCellPx;     // one cell, in device px
uniform vec2 uCenter;     // where the object's pivot lands, device px (GL origin)
uniform float uFocal;     // focal length, device px
uniform vec3 uCamPos;
uniform mat3 uCam;        // columns: right, up, forward
uniform mat3 uObj;        // world -> object (the turn)
uniform vec4 uW;          // shape weights: projects, writing, resume, contact
uniform float uDom;       // the dominant shape (0..3), whose parts carry ids
uniform float uFocus;     // focused part of that shape, -1 none
uniform float uLift;      // 0..1, how far the focused part has moved
uniform vec3 uLight;      // the lamp, above and to the left
uniform float uCurlRot;
uniform vec2 uCurlSC;
uniform float uFloor;     // how bright the pool of light on the floor gets

out vec4 outColor;

const float FLOOR = -1.0;
const vec3 BC = vec3(0.0, -0.25, 0.0);   // bounding sphere
const float BR = 1.75;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float sdBox(vec3 p, vec3 b, float r) {
	vec3 q = abs(p) - b + r;
	return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

// Projects: three slabs, one per project, Super Space on top.
vec2 slabs(vec3 p, float focus) {
	vec2 res = vec2(1e9, 0.0);
	for (int i = 0; i < 3; i++) {
		float fi = float(i);
		float h = 0.17;
		float y = FLOOR + h + (2.0 - fi) * (2.0 * h + 0.17);
		vec3 q = p - vec3(fi == 1.0 ? 0.08 : -0.04, y, fi == 1.0 ? -0.05 : 0.03);
		float a = fi == 0.0 ? 0.5 : (fi == 1.0 ? -0.32 : 0.1);
		q.xz = rot(a) * q.xz;
		q.x -= (focus == fi ? uLift : 0.0) * 0.3;
		float d = sdBox(q, vec3(0.76, h, 0.46), 0.03);
		if (d < res.x) res = vec2(d, fi);
	}
	return res;
}

// Writing: a blank sheet on the floor, its far end lifting and curling over.
vec2 sheet(vec3 p) {
	float th = 0.024;
	vec3 q = p - vec3(-0.18, FLOOR + th, 0.0);
	vec2 s = q.xy;
	// the flat run, x from -0.85 to 0.25
	float dSeg = length(vec2(max(abs(s.x + 0.3) - 0.55, 0.0), s.y));
	// then the curl: a circle of radius rc, from its bottom, anticlockwise by
	// 2a; turned so the arc's middle faces +y, measured to a symmetric arc
	float rc = 0.46;
	vec2 c = s - vec2(0.25, rc);
	c = rot(uCurlRot) * c;
	c.x = abs(c.x);
	float dArc = (uCurlSC.y * c.x > uCurlSC.x * c.y) ? length(c - uCurlSC * rc) : abs(length(c) - rc);
	float d2 = min(dSeg, dArc) - th;
	vec2 w = vec2(d2, abs(q.z) - 0.6);
	float d = min(max(w.x, w.y), 0.0) + length(max(w, 0.0));
	return vec2(d, 0.0);
}

// Resume: five steps, one per job, the newest the highest.
vec2 steps(vec3 p, float focus) {
	vec2 res = vec2(1e9, 0.0);
	for (int i = 0; i < 5; i++) {
		float fi = float(i);
		float job = 4.0 - fi;
		float hh = 0.17 + fi * 0.145;
		float lift = focus == job ? uLift * 0.12 : 0.0;
		vec3 q = p - vec3(-0.86 + fi * 0.43, FLOOR + hh + lift, 0.0);
		float d = sdBox(q, vec3(0.2, hh, 0.56), 0.025);
		if (d < res.x) res = vec2(d, job);
	}
	return res;
}

// Contact: a ring, standing.
vec2 ring(vec3 p) {
	vec3 q = p - vec3(0.0, FLOOR + 0.98, 0.0);
	vec2 t = vec2(length(q.xy) - 0.84, q.z);
	return vec2(length(t) - 0.14, 0.0);
}

// x: distance, y: part of the dominant shape
vec2 map(vec3 pw) {
	vec3 p = uObj * pw;
	float d = 0.0;
	float part = 0.0;
	if (uW.x > 0.002) { vec2 r = slabs(p, uDom == 0.0 ? uFocus : -1.0); d += uW.x * r.x; if (uDom == 0.0) part = r.y; }
	if (uW.y > 0.002) { vec2 r = sheet(p);                                d += uW.y * r.x; if (uDom == 1.0) part = r.y; }
	if (uW.z > 0.002) { vec2 r = steps(p, uDom == 2.0 ? uFocus : -1.0); d += uW.z * r.x; if (uDom == 2.0) part = r.y; }
	if (uW.w > 0.002) { vec2 r = ring(p);                                 d += uW.w * r.x; if (uDom == 3.0) part = r.y; }
	return vec2(d, part);
}

vec2 sphere(vec3 ro, vec3 rd) {
	vec3 oc = ro - BC;
	float b = dot(oc, rd);
	float c = dot(oc, oc) - BR * BR;
	float h = b * b - c;
	if (h < 0.0) return vec2(-1.0);
	h = sqrt(h);
	return vec2(-b - h, -b + h);
}

vec3 normalAt(vec3 p) {
	const vec2 k = vec2(1.0, -1.0);
	const float e = 0.0015;
	return normalize(k.xyy * map(p + k.xyy * e).x + k.yyx * map(p + k.yyx * e).x +
	                 k.yxy * map(p + k.yxy * e).x + k.xxx * map(p + k.xxx * e).x);
}

float softShadow(vec3 ro, vec3 rd) {
	vec2 bs = sphere(ro, rd);
	if (bs.y < 0.0) return 1.0;
	float t = max(bs.x, 0.02);
	float res = 1.0;
	for (int i = 0; i < 30; i++) {
		float h = map(ro + rd * t).x;
		res = min(res, 8.0 * h / t);
		t += clamp(h, 0.02, 0.22);
		if (res < 0.004 || t > bs.y) break;
	}
	return clamp(res, 0.0, 1.0);
}

// a spot lamp: how much of it reaches p, and the way to it
const vec3 AIM = vec3(0.0, -0.75, 0.0);
float lamp(vec3 p, out vec3 L) {
	vec3 v = uLight - p;
	float d2 = dot(v, v);
	L = v * inversesqrt(d2);
	float c = dot(-L, normalize(AIM - uLight));
	return smoothstep(0.88, 0.975, c) * 15.0 / d2;
}

float occlusion(vec3 p, vec3 n) {
	float o = 0.0, s = 1.0;
	for (int i = 0; i < 4; i++) {
		float h = 0.03 + 0.1 * float(i);
		o += (h - map(p + n * h).x) * s;
		s *= 0.72;
	}
	return clamp(1.0 - 1.9 * o, 0.0, 1.0);
}

// x: light, y: depth (0..1), z: id (0 none, 1 floor, 2+ part), w: object coverage
vec4 shade(vec2 px) {
	vec2 d = px - uCenter;
	vec3 rd = normalize(uCam * vec3(d, uFocal));
	vec3 ro = uCamPos;

	float tObj = -1.0;
	vec2 part = vec2(0.0);
	vec2 bs = sphere(ro, rd);
	if (bs.y > 0.0) {
		float t = max(bs.x, 0.0);
		for (int i = 0; i < 80; i++) {
			vec2 h = map(ro + rd * t);
			if (h.x < 0.0008 * t) { tObj = t; part = h; break; }
			t += h.x;
			if (t > bs.y) break;
		}
	}

	if (tObj > 0.0) {
		vec3 p = ro + rd * tObj;
		vec3 n = normalAt(p);
		vec3 L;
		float k = lamp(p, L);
		float dif = max(dot(n, L), 0.0);
		float sh = dif * k > 0.001 ? softShadow(p + n * 0.004, L) : 0.0;
		float ao = occlusion(p, n);
		vec3 hv = normalize(L - rd);
		float spe = pow(max(dot(n, hv), 0.0), 40.0);
		float fre = pow(1.0 - max(dot(n, -rd), 0.0), 4.0);
		// a soft fill from the right keeps the shadowed faces drawn, only sparser
		float fill = max(dot(n, vec3(0.72, 0.28, 0.63)), 0.0);
		float l = (0.08 + 0.07 * n.y + 0.2 * fill + 0.1 * fre) * ao + k * sh * (0.85 * dif + 0.9 * spe);
		l = 1.0 - exp(-1.2 * l);
		return vec4(l, clamp((tObj - 3.5) / 5.0, 0.0, 1.0), 2.0 + part.y, 1.0);
	}

	if (rd.y < 0.0) {
		float tf = (FLOOR - ro.y) / rd.y;
		vec3 p = ro + rd * tf;
		vec3 L;
		// the floor keeps only a small pool of the lamp, under the object
		float k = lamp(p, L) * L.y * smoothstep(1.85, 0.3, length((p.xz - vec2(0.15, -0.1)) * vec2(0.85, 1.0)));
		if (k > 0.002) {
			float sh = softShadow(p + vec3(0.0, 0.002, 0.0), L);
			float ao = occlusion(p, vec3(0.0, 1.0, 0.0));
			return vec4(k * sh * ao * uFloor, 1.0, 1.0, 0.0);
		}
	}
	return vec4(0.0);
}

void main() {
	vec2 base = floor(gl_FragCoord.xy) * uCellPx;
	// four rays per cell on a rotated grid
	vec4 a = shade(base + uCellPx * vec2(0.375, 0.125));
	vec4 b = shade(base + uCellPx * vec2(0.875, 0.375));
	vec4 c = shade(base + uCellPx * vec2(0.625, 0.875));
	vec4 e = shade(base + uCellPx * vec2(0.125, 0.625));
	float light = (a.x + b.x + c.x + e.x) * 0.25;
	float cov = (a.w + b.w + c.w + e.w) * 0.25;
	float id = max(max(a.z, b.z), max(c.z, e.z));
	float depth = min(min(a.w > 0.0 ? a.y : 1.0, b.w > 0.0 ? b.y : 1.0), min(c.w > 0.0 ? c.y : 1.0, e.w > 0.0 ? e.y : 1.0));
	outColor = vec4(light, depth, id / 255.0, cov);
}`;

export const GLYPH = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uScene;
uniform vec2 uCellPx;
uniform int uLut[48];       // light (0..47) -> glyph, by measured ink
uniform int uEdge[4];       // edge glyphs: flat, rising, upright, falling
uniform float uFocusId;     // id of the focused part, or -1
uniform float uAccent;      // 0..1 how strongly the focused part is lit in the accent
uniform float uEdges;       // 1: draw silhouettes with line glyphs

out vec4 outColor;

float covAt(ivec2 c, ivec2 sz) {
	c = clamp(c, ivec2(0), sz - 1);
	return texelFetch(uScene, c, 0).a;
}

void main() {
	ivec2 c = ivec2(gl_FragCoord.xy);
	ivec2 sz = textureSize(uScene, 0);
	vec4 s = texelFetch(uScene, c, 0);
	float id = floor(s.z * 255.0 + 0.5);
	if (id < 0.5) { outColor = vec4(0.0); return; }

	float light = clamp(s.x, 0.0, 1.0);
	float glyph;
	float tone;

	// silhouette direction, from the object's coverage around this cell
	float tl = covAt(c + ivec2(-1, 1), sz), t = covAt(c + ivec2(0, 1), sz), tr = covAt(c + ivec2(1, 1), sz);
	float l = covAt(c + ivec2(-1, 0), sz), r = covAt(c + ivec2(1, 0), sz);
	float bl = covAt(c + ivec2(-1, -1), sz), b = covAt(c + ivec2(0, -1), sz), br = covAt(c + ivec2(1, -1), sz);
	float gx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
	float gy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
	vec2 g = vec2(gx / uCellPx.x, gy / uCellPx.y) * uCellPx.y;
	float mag = length(g);

	bool edge = uEdges > 0.5 && s.a > 0.2 && s.a < 0.95 && mag > 1.1;
	if (edge) {
		// the edge runs across the gradient
		float ang = atan(g.y, g.x);
		float k = mod(floor((ang + 3.14159265 / 8.0) / (3.14159265 / 4.0)), 4.0);
		// gradient along x -> the edge is vertical, and so on
		int e = k == 0.0 ? uEdge[2] : (k == 1.0 ? uEdge[3] : (k == 2.0 ? uEdge[0] : uEdge[1]));
		glyph = float(e);
		tone = 0.5 + 0.5 * light;
	} else {
		int li = int(clamp(light, 0.0, 1.0) * 47.0 + 0.5);
		glyph = float(uLut[li]);
		tone = id < 1.5 ? 0.0 : 0.38 + 0.62 * light;
	}
	if (id < 1.5) tone = 0.0;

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
	col = mix(col, uAccentCol, g.b);
	outColor = vec4(mix(uBg, col, a), 1.0);
}`;
