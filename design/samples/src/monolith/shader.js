/**
 * One full-screen pass at low resolution. Every pixel casts a ray at the
 * monolith (a convex solid: four sides, four roof planes and a base, so a ray
 * test is nine plane clips) and at the floor, lights what it hits with one
 * spot lamp, then thresholds the result against an 8 x 8 Bayer matrix fixed to
 * the screen: two colours, nothing in between. Rays for the four neighbours
 * find the solid's edges, which are drawn as one-pixel lines.
 *
 * Everything is in the monolith's own frame (the floor plane does not change
 * when it turns), so the camera and lamp are rotated instead of the stone.
 */

export const VERT = `#version 300 es
void main() {
	vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
	gl_Position = vec4(p, 0.0, 1.0);
}`;

export const FRAG = `#version 300 es
precision highp float;
precision highp int;
out vec4 outColor;

uniform vec2 uRes;
uniform vec3 uCam, uRight, uUp, uFwd;
uniform vec4 uLens;      // tan(fov x / 2), tan(fov y / 2), lens shift (ndc)
uniform vec4 uPl[9];     // the solid's planes: outward normal, offset
uniform vec3 uLight, uSpotDir;
uniform vec2 uSpot;      // cos of the outer and inner cone
uniform vec3 uFill;      // direction of a faint fill light
uniform vec4 uGlint;     // where the light catches the roof, and how much
uniform vec3 uSpark;     // the same point on screen (px), and how much
uniform float uSparkLen;
uniform vec3 uInk, uBone;
uniform sampler2D uGlyph;
uniform vec2 uGlyphAt;   // symbol size, height of its centre

const float W = 0.5;
const float H = 2.4;

vec3 ray(vec2 fc) {
	vec2 n = fc / uRes * 2.0 - 1.0;
	n -= uLens.zw;
	return normalize(uFwd + n.x * uLens.x * uRight + n.y * uLens.y * uUp);
}

// Entry distance of a ray into the solid (or -1), and the plane it came in by.
float solid(vec3 ro, vec3 rd, out int face) {
	float tin = -1e9;
	float tout = 1e9;
	face = -1;
	for (int i = 0; i < 9; i++) {
		vec4 pl = uPl[i];
		float dn = dot(pl.xyz, rd);
		float num = pl.w - dot(pl.xyz, ro);
		if (dn < 0.0) {
			float t = num / dn;
			if (t > tin) { tin = t; face = i; }
		} else if (dn > 0.0) {
			tout = min(tout, num / dn);
		} else if (num < 0.0) {
			tout = -1e9;
		}
	}
	return (tin <= tout && tin > 0.0) ? tin : -1.0;
}

// Does the segment from p to the lamp pass through the solid?
float blocked(vec3 p, vec3 lamp) {
	vec3 d = lamp - p;
	float tin = 0.0;
	float tout = 1.0;
	for (int i = 0; i < 9; i++) {
		vec4 pl = uPl[i];
		float dn = dot(pl.xyz, d);
		float num = pl.w - dot(pl.xyz, p);
		if (dn < 0.0) tin = max(tin, num / dn);
		else if (dn > 0.0) tout = min(tout, num / dn);
		else if (num < 0.0) return 0.0;
	}
	return tin < tout ? 1.0 : 0.0;
}

// 0 void, 1 floor, 2 + plane for the solid
int idAt(vec2 fc) {
	vec3 rd = ray(fc);
	int f;
	if (solid(uCam, rd, f) > 0.0) return 2 + f;
	return rd.y < 0.0 ? 1 : 0;
}

float bayer2(vec2 a) {
	a = floor(a);
	return fract(a.x * 0.5 + a.y * a.y * 0.75);
}
// 8 x 8 ordered dither: the finest 2 x 2 step weighs most
float bayer8(vec2 a) {
	return bayer2(0.25 * a) * 0.0625 + bayer2(0.5 * a) * 0.25 + bayer2(a);
}

// light arriving at p from the lamp (cone and distance), and its direction
float lamp(vec3 p, out vec3 L) {
	vec3 lv = uLight - p;
	float d2 = dot(lv, lv);
	L = lv * inversesqrt(d2);
	float spot = smoothstep(uSpot.x, uSpot.y, dot(-L, uSpotDir));
	return spot * (19.0 / (1.0 + d2));
}

float glyphH(vec2 uv) { return texture(uGlyph, uv).r; }

void main() {
	vec2 fc = gl_FragCoord.xy;
	float th = bayer8(fc) + 1.0 / 128.0;

	vec3 rd = ray(fc);
	int f;
	float t = solid(uCam, rd, f);
	float lum = 0.0;
	bool line = false;

	if (t > 0.0) {
		vec3 p = uCam + rd * t;
		vec3 nb = uPl[f].xyz;
		vec3 n = nb;
		float cut = 0.0;
		if (f < 4) {
			vec3 tg = vec3(nb.z, 0.0, -nb.x);
			vec2 g = vec2(dot(p, tg), p.y - uGlyphAt.y) / uGlyphAt.x + 0.5;
			if (g.x > 0.0 && g.x < 1.0 && g.y > 0.0 && g.y < 1.0) {
				vec2 uv = (vec2(float(f & 1), float(f >> 1)) + vec2(g.x, 1.0 - g.y)) * 0.5;
				const float e = 1.5 / 512.0;
				cut = glyphH(uv);
				float hx = glyphH(uv + vec2(e, 0.0)) - glyphH(uv - vec2(e, 0.0));
				float hy = glyphH(uv - vec2(0.0, e)) - glyphH(uv + vec2(0.0, e));
				n = normalize(nb + (tg * hx + vec3(0.0, 1.0, 0.0) * hy) * 2.2);
			}
		}
		vec3 L;
		float light = lamp(p, L);
		float ndl = max(dot(n, L), 0.0);
		float sky = 0.015 + 0.03 * max(n.y, 0.0);
		if (f < 4) {
			// dark polished stone; the cuts are paler, as fresh-cut granite is
			float albedo = mix(0.23, 1.25, smoothstep(0.08, 0.45, cut));
			// the lit floor throws a little light back onto the lower stone
			float bounce = 0.075 * exp(-2.2 * p.y);
			// and it is darker where it meets the floor
			float ao = mix(0.45, 1.0, smoothstep(0.0, 1.2, p.y));
			// a faint fill from the right, so the shaded side is still a surface
			float fill = 0.13 * max(dot(n, uFill), 0.0);
			lum = (ndl * light + sky + bounce + fill) * albedo * ao;
		} else {
			// the cap is gilded, as an obelisk's was: a broad sheen on top
			vec3 h = normalize(L + normalize(uCam - p));
			float sheen = pow(max(dot(n, h), 0.0), 7.0);
			// brightest toward the point
			float rise = mix(0.6, 1.25, (p.y - H) / 0.46);
			lum = (ndl * 0.8 + sheen * 1.5 * step(0.0, dot(n, L))) * light * rise + sky;
		}
		vec3 dg = p - uGlint.xyz;
		lum += uGlint.w * 1.8 * exp(-dot(dg, dg) * 45.0);

		int c = 2 + f;
		int l = idAt(fc + vec2(-1.0, 0.0));
		int r = idAt(fc + vec2(1.0, 0.0));
		int u = idAt(fc + vec2(0.0, 1.0));
		int d = idAt(fc + vec2(0.0, -1.0));
		line = (l != c && (l < 2 || l > c)) || (r != c && (r < 2 || r > c))
			|| (u != c && (u < 2 || u > c)) || (d != c && d > c);
	} else if (rd.y < 0.0) {
		float tf = -uCam.y / rd.y;
		vec3 p = uCam + rd * tf;
		vec3 L;
		float direct = lamp(p, L) * L.y;
		float lit = 0.0;
		if (direct > 0.0005) {
			vec3 side = normalize(cross(L, vec3(0.0, 1.0, 0.0))) * 0.32;
			vec3 up = vec3(0.0, 0.26, 0.0);
			lit = 1.0 - 0.2 * (blocked(p, uLight) + blocked(p, uLight + side) + blocked(p, uLight - side)
				+ blocked(p, uLight + up) + blocked(p, uLight - up));
		}
		vec2 out2 = max(abs(p.xz) - W, 0.0);
		float ao = mix(0.25, 1.0, smoothstep(0.0, 0.55, length(out2)));
		// a pool of light around the foot, leaning toward the lamp
		float fade = 1.0 - smoothstep(0.4, 1.75, length(p.xz - normalize(uLight.xz) * 0.5));
		lum = direct * lit * ao * fade * 0.42;
	}

	bool on = line || lum > th;

	if (uSpark.z > 0.002) {
		vec2 d = abs(fc - uSpark.xy);
		float len = uSparkLen * uSpark.z;
		float s = 0.0;
		// a four-point star, longest upward, with short diagonals
		if (d.y < 0.5) s = max(s, 1.0 - d.x / len);
		if (d.x < 0.5) s = max(s, 1.0 - d.y / (len * 1.5));
		if (abs(d.x - d.y) < 0.5) s = max(s, 1.0 - d.x / (len * 0.34));
		if (s > th) on = true;
	}

	outColor = vec4(on ? uBone : uInk, 1.0);
}`;
