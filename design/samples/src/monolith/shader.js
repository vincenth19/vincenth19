/**
 * The stone, drawn as an ink drawing of a lit solid, in two passes.
 *
 * Pass one casts a ray at the monolith for every screen pixel: a convex solid
 * of four upright sides (with no foot: it runs down for ever) and a pyramid
 * cap whose point is a little off-true. Each of its twelve edges is chipped: a
 * chamfer plane whose depth is a jagged profile along the edge, so the outline
 * and the corners are worn and broken. One light, high up and to the right,
 * shades what the ray hits, and the shading becomes ink: the cap is stippled,
 * a lit side is hatched by hand (each line its own weight, wobble and breaks),
 * and a side in shadow shows only the grit that catches the raking light. The
 * stipple's grain moves with the stone by whole pixels and the hatching runs
 * along it, so they hold still as the page scrolls. Each pixel keeps that ink, which face it is on
 * and how lit it is.
 *
 * The words are cut into the sides the same way: their letters, drawn once
 * into a mask, are V-cut grooves whose walls tilt toward each letter's edges,
 * so the wall that faces the light shines and the other is in shadow.
 *
 * Pass two draws the outlines (the silhouette and every edge between faces,
 * brighter where the light falls) and lays the ink on the dark.
 *
 * Everything is in the stone's own frame, so the camera and light are turned
 * instead of the stone. Noise is hashed, never tiled, so nothing repeats.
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
`;

export const gfrag = (P) => `#version 300 es
precision highp float;
precision highp int;
out vec4 outG;

uniform vec2 uPP;        // the principal point, render px (y up)
uniform float uFocal;    // render px
uniform float uSkew;     // shears the image so the stone stands upright
uniform vec3 uCam, uRight, uUp, uFwd;
uniform vec4 uPl[20];    // 4 sides, 4 roof planes, then 12 edge chamfers (normal, offset)
uniform vec4 uEdge[12];  // each edge: the axis its profile runs along, and a seed
uniform vec3 uL;         // toward the light
uniform vec4 uGlint;     // where the light catches the cap, and how much
uniform vec4 uDress;     // a band of a side just dressed smooth: side, top, bottom, amount
uniform float uCssU;     // stone units per CSS px, across the face where you read
uniform float uPx;       // CSS px per render px
uniform float uScroll;   // how far the stone has moved up the screen, whole render px
uniform float uCell;     // one grain of stipple, render px
uniform vec3 uInkK;      // how strong: the hatching, the stipple, the grit
// the words cut into the sides: each inscription's letters, drawn once into
// layers of a mask at about the screen's own resolution
uniform highp sampler2DArray uMask;
uniform vec4 uCol;       // the column of words on a side: where it starts across (U0), column px per stone unit across, its top (y), column px per stone unit down
uniform vec4 uMaskG;     // mask px per column px, a layer's stride and its overlap (mask px), how far across the mask is drawn (column px, less 3)
uniform vec4 uIns[4];    // each side's words: first layer (-1: none), height (column px), how far cut (0 plain type, 1 cut), how far crumbled
uniform vec4 uWin;       // the side whose lines are being cut or filled (-1: none), the window of them (top, bottom, column px), and where the crumbling starts (column px)
uniform vec4 uWinS;      // how cut the words are above that window and below it, how fast the crumbling runs down, and where (column px) all is cut beyond the window
uniform vec4 uRow[16];   // the lines in the window: top, bottom, and how far along (column px) the chisel has cut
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
		float amp = k < 4 ? 0.022 : k < 8 ? 0.02 : 0.015;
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
	uint h = hashu(u.x * 0x8da6b343u ^ u.y * 0xd8163841u ^ u.z * 0xcb1ab31fu);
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


// Hand hatching: upright strokes on the screen's own pixel columns, so every
// one is sharp, each with its own weight, place and breaks. x is in render px,
// y along the stone in CSS px (the breaks hold still as you scroll). dens 0 is
// no line at all, 1 is a heavy one.
float hatch(float x, float y, float dens) {
	if (dens < 0.06) return 0.0;
	float sp = 3.6 / uPx; // the spacing, render px
	float li = floor(x / sp);
	float r1 = h2(vec2(li, 3.0));
	float r2 = h2(vec2(li, 7.0));
	float r3 = h2(vec2(li, 11.0));
	float x0 = floor(li * sp + r1 * 1.6);
	// its weight, in whole pixels: from about half a CSS px to a px and a half
	float w = max(1.0, floor((0.45 + dens * (0.55 + 0.6 * r3)) / uPx + 0.35));
	float seg = 34.0 + r2 * 96.0;
	float sf = (y + r3 * 197.0) / seg;
	float gap = step(h2(vec2(li, floor(sf) + 517.0)), 0.1 + (1.0 - dens) * 0.6);
	// a stroke thins at its ends
	float fe = fract(sf);
	if (min(fe, 1.0 - fe) * seg < 5.0) w = max(1.0, w - 1.0);
	float px = floor(x);
	return (1.0 - gap) * step(x0, px) * step(px, x0 + w - 0.5);
}

// How much of the letters there is at a point of the column (column px), on
// the inscription whose mask starts at layer base.
float maskAt(vec2 mp, float base) {
	float layer = floor(mp.y / uMaskG.y);
	vec2 ts = vec2(textureSize(uMask, 0).xy);
	return texture(uMask, vec3(mp.x / ts.x, (mp.y - layer * uMaskG.y + uMaskG.z) / ts.y, base + layer)).r;
}

void main() {
	vec2 fc = gl_FragCoord.xy;
	vec3 rd = ray(fc);
	int f;
	float t = hitStone(uCam, rd, f);
	if (t <= 0.0) {
		outG = vec4(0.0);
		return;
	}
	vec3 p = uCam + rd * t;
	vec3 n = uPl[f].xyz;
	bool side = f < 4;
	bool roof = f >= 4 && f < 8;
	vec3 tg = normalize(vec3(n.z, 0.0, -n.x) + vec3(1e-4, 0.0, 0.0));
	vec3 bt = cross(n, tg);

	// no face is quite flat: broad, shallow swells tilt the light, and a fine
	// grit shows only where the light rakes across it
	vec3 nb = normalize(n + 0.09 * (gn3(p * 3.0) * tg + gn3(p * 3.0 + 19.0) * bt));
	float tone = max(dot(nb, uL), 0.0);
	// the grit, only where it shows (not on the breaks)
	float rel = 0.0;
	if (f < 8) {
		vec3 q = p * 46.0;
		vec3 ng = normalize(nb + 0.22 * (gn3(q) * tg + gn3(q + 7.3) * bt));
		rel = dot(ng - n, uL);
	}

	// the stipple's grain: on the screen, moved with the stone by whole pixels,
	// so it travels rigidly as the page scrolls instead of fizzing
	float grain = h2(floor((fc - vec2(0.0, uScroll)) / uCell) + vec2(float(f) * 977.0, 0.0));

	float ink;
	if (roof) {
		// the cap: stipple, thick where the light falls
		vec3 dg = p - uGlint.xyz;
		float g = uGlint.w * 0.9 * exp(-dot(dg, dg) * 260.0);
		ink = step(grain, smoothstep(0.1, 0.85, tone) * 0.85 + max(rel, 0.0) * 0.8 + g) * uInkK.y;
	} else if (!side) {
		// a fresh break: paler than the weathered skin
		ink = step(grain, tone * 0.9 + 0.08) * uInkK.y;
	} else {
		// a side: hatched where it is lit, only its grit where it is not,
		// across in screen px (a side seen edge-on does not moire), along the
		// stone (it holds still as you scroll)
		// where the words are, the face was dressed smooth before they were cut:
		// across the whole side, from its top to a little past the last line.
		// Its light is a soft, even wash there with a few specks,
		// not hatching, so the letters read whichever way the side is turned
		vec2 cp = vec2((n.z * p.x - n.x * p.z - uCol.x) * uCol.y, (uCol.z - p.y) * uCol.w);
		vec4 ins = uIns[f];
		float hgt = ins.x >= 0.0 ? ins.y : -1e6;
		float panel = ins.x >= 0.0 ? 1.0 - smoothstep(0.0, 40.0, cp.y - (hgt + 36.0)) : 0.0;
		ink = hatch(fc.x, p.y / uCssU, smoothstep(0.15, 0.95, tone + rel * 1.5)) * uInkK.x * (1.0 - panel);
		float wash = smoothstep(0.12, 0.95, tone) * panel;
		ink = max(ink, wash * 0.14);
		ink = max(ink, step(grain, wash * 0.035) * uInkK.y);
		float grit = smoothstep(0.05, 0.16, rel) * 0.4 * (1.0 - 0.8 * panel);
		// a band just dressed smooth, after its words were cut away
		if (uDress.w > 0.0 && f == int(uDress.x + 0.5) && p.y < uDress.y && p.y > uDress.z) grit *= 1.0 - 0.85 * uDress.w;
		ink = max(ink, step(grain, grit) * uInkK.z);

		// the letters, as far as they are cut here
		if (ins.x >= 0.0 && cp.x > -3.0 && cp.x < uMaskG.w + 3.0 && cp.y > -3.0 && cp.y < hgt + 3.0) {
			float cut = ins.z;
			if (uWin.x > -0.5 && int(uWin.x + 0.5) == f) {
				cut = cp.y < uWin.y ? uWinS.x : cp.y >= uWinS.w ? 1.0 : uWinS.y;
				if (cp.y >= uWin.y && cp.y < uWin.z)
					for (int k = 0; k < 16; k++) {
						vec4 r = uRow[k];
						if (r.y <= r.x) break;
						if (cp.y >= r.x && cp.y < r.y) {
							cut = cp.x < r.z ? 1.0 : 0.0;
							break;
						}
					}
			}
			// crumbling away: grains go at random, the top first
			if (ins.w > 0.0) {
				float cr = clamp(ins.w * 1.6 - (cp.y - uWin.w) * uWinS.z, 0.0, 1.0);
				if (h2(floor(cp * 1.5) + 31.0) < cr) cut = 0.0;
			}
			if (cut > 0.0) {
				vec2 mp = cp * uMaskG.x;
				float m = maskAt(mp, ins.x);
				float mx1 = maskAt(mp + vec2(1.0, 0.0), ins.x);
				float mx0 = maskAt(mp - vec2(1.0, 0.0), ins.x);
				float my1 = maskAt(mp + vec2(0.0, 1.0), ins.x);
				float my0 = maskAt(mp - vec2(0.0, 1.0), ins.x);
				float near = max(m, max(max(mx0, mx1), max(my0, my1)));
				if (near > 0.0) {
					// a V cut: its walls tilt toward the letter's edges, and catch the light or do not
					vec2 g = vec2(mx1 - mx0, my1 - my0) * 0.5;
					vec3 nw = normalize(n + 1.7 * (g.x * tg - g.y * bt));
					float lit = smoothstep(0.0, 0.42, dot(nw, uL) - tone * 0.6);
					float a = clamp(m * 1.25, 0.0, 1.0) * cut;
					// a clean edge round each letter, then the letter
					ink = mix(ink * (1.0 - near * cut), 0.3 + 0.75 * lit, a);
				}
			}
		}
	}
	outG = vec4(ink, float(f + 1) / 31.0, tone, 1.0);
}`;

/** Outlines, and the ink laid on the dark. */
export const INKFRAG = `#version 300 es
precision highp float;
precision highp int;
out vec4 outColor;
uniform sampler2D uG;
uniform vec2 uRes;       // render px
uniform float uRR;       // how far to look for an edge, render px
uniform vec3 uBg, uInk;
uniform float uInkA;     // the ink's strength at its fullest
uniform float uEdgeA;    // an outline's, where the light falls on it
uniform vec3 uSun;       // the glow toward the light: where (render px), how wide
uniform vec3 uStar;      // the glint on screen (render px), and how much
uniform float uStarLen;
${COMMON}
vec4 G(vec2 px) { return texelFetch(uG, ivec2(clamp(px, vec2(0.0), uRes - 1.0)), 0); }
int ID(vec4 g) { return int(g.g * 31.0 + 0.5); }
void main() {
	vec2 px = floor(gl_FragCoord.xy);
	vec4 g = G(px);
	vec3 col = uBg + vec3(0.010, 0.014, 0.012) * smoothstep(uSun.z, 0.0, distance(gl_FragCoord.xy, uSun.xy));
	float ink = 0.0;
	if (g.a > 0.5) {
		int id = ID(g);
		float e = 0.0;
		for (int k = 0; k < 4; k++) {
			vec2 off = k == 0 ? vec2(uRR, 0.0) : k == 1 ? vec2(-uRR, 0.0) : k == 2 ? vec2(0.0, uRR) : vec2(0.0, -uRR);
			vec4 h = G(px + off);
			if (h.a < 0.5) e = 1.0;
			else {
				int j = ID(h);
				// a break's own outline is lighter than the stone's edges
				if (j != id) e = max(e, (id > 8 || j > 8) ? 0.6 : 1.0);
			}
		}
		ink = max(g.r, e * mix(uEdgeA * 0.6, uEdgeA, smoothstep(0.05, 0.5, g.b)));
	}
	if (uStar.z > 0.002) {
		vec2 d = abs(gl_FragCoord.xy - uStar.xy);
		float len = uStarLen * uStar.z;
		float s = 0.0;
		// a four-point star, longest upward, with short diagonals
		if (d.y < 0.75) s = max(s, 1.0 - d.x / len);
		if (d.x < 0.75) s = max(s, 1.0 - d.y / (len * 1.5));
		if (abs(d.x - d.y) < 0.75) s = max(s, 1.0 - d.x / (len * 0.34));
		if (s > h2(px)) ink = 1.0 / uInkA;
	}
	outColor = vec4(mix(col, uInk, clamp(ink * uInkA, 0.0, 1.0)), 1.0);
}`;

/**
 * Chips and dust from the chisel, and its bright cutting edge: points in the
 * stone's frame, drawn over the stone with the same camera, thinned at random
 * as they fade.
 */
export const PVERT = `#version 300 es
layout(location = 0) in vec4 aP;  // position (stone frame), alpha
layout(location = 1) in vec2 aK;  // kind, size
uniform vec3 uCam, uRight, uUp, uFwd;
uniform vec2 uPP, uRes;
uniform float uFocal, uSkew, uPt;
out float vA;
flat out int vK;
void main() {
	vec3 v = aP.xyz - uCam;
	float d = dot(v, uFwd);
	float Y = uPP.y + uFocal * dot(v, uUp) / d;
	float X = uPP.x + uFocal * dot(v, uRight) / d - uSkew * (Y - uPP.y);
	float sz = max(1.0, floor(aK.y * uPt + 0.5));
	float h = sz * 0.5;
	X = floor(X - h + 0.5) + h;
	Y = floor(Y - h + 0.5) + h;
	gl_Position = d > 0.05 ? vec4(X / uRes.x * 2.0 - 1.0, Y / uRes.y * 2.0 - 1.0, 0.0, 1.0) : vec4(9.0, 9.0, 9.0, 1.0);
	gl_PointSize = sz;
	vA = aP.w;
	vK = int(aK.x + 0.5);
}`;

export const PFRAG = `#version 300 es
precision highp float;
precision highp int;
in float vA;
flat in int vK;
uniform vec3 uInk, uSpark;
out vec4 outColor;
${COMMON}
void main() {
	if (vA <= h2(gl_FragCoord.xy + float(vK) * 4099.0)) discard;
	outColor = vec4(vK == 1 ? uInk * 0.62 : vK == 2 ? uSpark : uInk, 1.0);
}`;
