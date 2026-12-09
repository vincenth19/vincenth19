/**
 * Two passes, both full-screen triangles cut down with a scissor box:
 *
 *   part     one fragment per character cell, once per part, only inside that
 *            part's box: ray-marches the part (a signed distance field) from its
 *            own camera under the key light, at six points per cell, and picks
 *            the glyph whose ink lies where the light lies. Writes the glyph,
 *            its tone and whether it is lit in the accent.
 *   present  one fragment per device pixel inside each part's box: copies that
 *            glyph's pixels out of the atlas. Nothing else runs at full
 *            resolution, and nothing at all runs where there is no part.
 *
 * Each part is placed by the page: its camera looks at the middle of the empty
 * slot beside its words (main.js measures it), so the forms scroll with the
 * text, and the camera's height follows where that slot is on screen, the way
 * your eye would see a shelf above or below it.
 */

import { FILLS, GLYPHS } from './atlas.js';

const NG = GLYPHS.length;

export const VERT = `#version 300 es
void main() {
	vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
	gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const PART = `#version 300 es
precision highp float;
precision highp int;

#define NG ${NG}
#define NF ${FILLS}

uniform vec2 uCellPx;     // one cell, device px
uniform vec2 uCenter;     // where the camera looks, device px (GL origin)
uniform float uFocal;     // focal length, device px
uniform float uD;         // the camera's distance
uniform float uElev;      // and its height, as an angle
uniform mat3 uObj;        // world -> object (the part's turn and tilt)
uniform vec3 uT;          // the part's centre, world
uniform vec3 uL;          // the key light, world, towards the light
uniform int uKind;        // 0 a drawer, 1 a book
uniform vec3 uSize;       // half extents
uniform float uR;         // bounding sphere radius
uniform float uBright;    // 0..1: the shading resolving as the part settles
uniform float uAccent;    // 0..1: lit in the accent (the open drawer)
uniform float uGamma;
uniform ivec2 uGridOff;   // the cell grid's offset on the page, for the dither
uniform vec4 uGlyph[NG * 2];

out vec4 outColor;

vec3 ro;
vec3 camR;
vec3 camU;
vec3 camF;

float sdBox(vec3 p, vec3 b, float r) {
	vec3 q = abs(p) - b + r;
	return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

// A drawer: a plain block, its edges barely eased.
float drawer(vec3 p) {
	return sdBox(p, uSize, 0.01);
}

// An open book, its pages blank: two stacks of pages rising from the spine
// in a shallow V.
float book(vec3 p) {
	vec3 s = uSize; // x: a page's half width, y: how far each side rises (radians), z: half depth
	vec3 q = p;
	q.x = abs(q.x);
	q.y += 0.08;
	float c = cos(s.y);
	float sn = sin(s.y);
	q.xy = vec2(c * q.x + sn * q.y, -sn * q.x + c * q.y);
	return sdBox(q - vec3(s.x + 0.01, 0.0, 0.0), vec3(s.x, 0.035, s.z), 0.012);
}

float map(vec3 pw) {
	vec3 p = uObj * (pw - uT);
	return uKind == 0 ? drawer(p) : book(p);
}

vec2 sphere(vec3 o, vec3 d) {
	vec3 oc = o - uT;
	float b = dot(oc, d);
	float c = dot(oc, oc) - uR * uR;
	float h = b * b - c;
	if (h < 0.0) return vec2(-1.0);
	h = sqrt(h);
	return vec2(-b - h, -b + h);
}

vec3 normalAt(vec3 p) {
	const vec2 k = vec2(1.0, -1.0);
	const float e = 0.0016;
	return normalize(k.xyy * map(p + k.xyy * e) + k.yyx * map(p + k.yyx * e) +
	                 k.yxy * map(p + k.yxy * e) + k.xxx * map(p + k.xxx * e));
}

float shadow(vec3 p, vec3 l) {
	vec2 bs = sphere(p, l);
	if (bs.y <= 0.0) return 1.0;
	float t = 0.012;
	float res = 1.0;
	for (int i = 0; i < 14; i++) {
		float h = map(p + l * t);
		res = min(res, 10.0 * h / t);
		t += clamp(h, 0.01, 0.12);
		if (res < 0.01 || t > bs.y) break;
	}
	return clamp(res, 0.0, 1.0);
}

// light at one point of the cell, or -1 where the ray misses; and the normal
float shade(vec2 px, out vec3 n) {
	n = vec3(0.0);
	vec2 d = px - uCenter;
	vec3 rd = normalize(camR * d.x + camU * d.y + camF * uFocal);
	vec2 bs = sphere(ro, rd);
	if (bs.y < 0.0) return -1.0;
	float t = max(bs.x, 0.0);
	bool hit = false;
	for (int i = 0; i < 56; i++) {
		float h = map(ro + rd * t);
		if (h < 0.0004 * t) { hit = true; break; }
		t += h;
		if (t > bs.y) break;
	}
	if (!hit) return -1.0;
	vec3 p = ro + rd * t;
	n = normalAt(p);
	float dif = max(dot(n, uL), 0.0);
	// a block cannot shadow itself; the book's pages can
	float sh = dif < 0.001 ? 0.0 : uKind == 0 ? 1.0 : shadow(p + n * 0.004, uL);
	float ao = clamp(0.35 + 11.0 * map(p + n * 0.06), 0.0, 1.0);
	vec3 hv = normalize(uL - rd);
	float spe = pow(max(dot(n, hv), 0.0), 60.0);
	// a weak fill from the right keeps the far faces drawn, only sparser
	float fill = max(dot(n, normalize(vec3(0.8, 0.3, 0.5))), 0.0);
	float l = (0.04 + 0.16 * fill) * ao + sh * (0.56 * dif * ao + 0.2 * spe);
	return clamp(l, 0.0, 1.0) * uBright;
}

void main() {
	float se = sin(uElev);
	float ce = cos(uElev);
	ro = uD * vec3(0.0, se, ce);
	camR = vec3(1.0, 0.0, 0.0);
	camU = vec3(0.0, ce, -se);
	camF = vec3(0.0, -se, -ce);

	vec2 base = floor(gl_FragCoord.xy) * uCellPx;
	float s[6];
	vec3 nn[6];
	float sum = 0.0;
	float hits = 0.0;
	for (int k = 0; k < 6; k++) {
		int cx = k % 2;
		int cy = k / 2; // 0 is the top row
		vec2 o = vec2((float(cx) + 0.5) * 0.5, 1.0 - (float(cy) + 0.5) / 3.0);
		float l = shade(base + uCellPx * o, nn[k]);
		s[k] = l;
		if (l >= 0.0) {
			sum += l;
			hits += 1.0;
		}
	}
	if (hits < 0.5) discard;
	float tone = sum / hits;

	// which samples lie on the same face as the first one hit
	vec3 n0 = vec3(0.0);
	for (int k = 5; k >= 0; k--) if (s[k] >= 0.0) n0 = nn[k];
	float g[6];
	float on = 0.0;
	for (int k = 0; k < 6; k++) {
		g[k] = s[k] >= 0.0 && dot(nn[k], n0) > 0.82 ? 1.0 : 0.0;
		on += g[k];
	}
	// a fold only where it truly crosses the cell (two samples or more either
	// side); one stray sample over an edge stays part of the face
	bool fold = on > 1.5 && hits - on > 1.5;

	int best = 0;
	float bestD = 1e9;
	if (hits > 5.5 && fold && uBright > 0.5) {
		// two faces meet in the cell: a line along the fold
		float gx = (g[1] + g[3] + g[5]) - (g[0] + g[2] + g[4]);
		float gy = (g[0] + g[1]) - (g[4] + g[5]);
		gy *= 1.5;
		if (abs(gy) > 1.6 * abs(gx)) best = ${GLYPHS.indexOf('_')};
		else if (abs(gx) > 1.6 * abs(gy)) best = ${GLYPHS.indexOf('|')};
		else best = gx * gy > 0.0 ? ${GLYPHS.indexOf('\\')} : ${GLYPHS.indexOf('/')};
	} else if (hits > 3.5 || uBright < 0.55) {
		// the form fills the cell (or is still faint): a fill by its light (a
		// missed corner counts dark), dithered with a fixed noise on the page's
		// own grid only close to a step, so a face stays even and a face
		// changing light changes a few characters at a time
		vec2 q = vec2(ivec2(gl_FragCoord.xy) + uGridOff);
		float noise = fract(52.9829189 * fract(dot(q, vec2(0.06711056, 0.00583715))));
		float level = pow(sum / 6.0, uGamma) * float(NF - 1) + 0.5 + (noise - 0.5) * 0.4;
		best = int(clamp(floor(level), 0.0, float(NF - 1)));
	} else if (hits < 2.5 && s[4] < 0.0 && s[5] < 0.0) {
		// a sliver along the underside of a form: the fill above already ends
		// it; a tick here only frays the edge
		discard;
	} else if (s[0] < 0.0 == s[2] < 0.0 && s[2] < 0.0 == s[4] < 0.0 && s[1] < 0.0 == s[3] < 0.0 && s[3] < 0.0 == s[5] < 0.0) {
		// half the cell, split down the middle: an upright edge
		best = ${GLYPHS.indexOf('|')};
	} else {
		// its outline crosses the cell: the mark shaped like what it covers
		vec4 ca = vec4(step(0.0, s[0]), step(0.0, s[1]), step(0.0, s[2]), step(0.0, s[3]));
		vec2 cb = vec2(step(0.0, s[4]), step(0.0, s[5]));
		for (int g = 1; g < NG; g++) {
			vec4 gb = uGlyph[g * 2 + 1];
			if (gb.w < 0.5) continue;
			vec4 da = ca - uGlyph[g * 2];
			vec2 db = cb - gb.xy;
			float dd = dot(da, da) + dot(db, db);
			if (dd < bestD) { bestD = dd; best = g; }
		}
	}
	outColor = vec4(float(best) / 255.0, tone, uAccent, 1.0);
}`;

export const PRESENT = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uCells;
uniform sampler2D uAtlas;
uniform ivec2 uCell;
uniform vec3 uInk;
uniform vec3 uLow;
uniform vec3 uAccentCol;

out vec4 outColor;

void main() {
	ivec2 px = ivec2(gl_FragCoord.xy);
	ivec2 cell = px / uCell;
	vec4 g = texelFetch(uCells, cell, 0);
	int idx = int(g.r * 255.0 + 0.5);
	if (idx == 0) { outColor = vec4(0.0); return; }
	ivec2 loc = px - cell * uCell;
	float a = texelFetch(uAtlas, ivec2(idx * uCell.x + loc.x, loc.y), 0).r;
	float tone = clamp(0.42 + 0.9 * g.g, 0.0, 1.0);
	vec3 col = mix(uLow, uInk, tone);
	col = mix(col, uAccentCol * (0.6 + 0.5 * tone), g.b);
	outColor = vec4(col * a, a);
}`;
