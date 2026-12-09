/**
 * One full-screen pass at low resolution. Every pixel casts a ray at the
 * monolith (a convex solid: four sides, four roof planes and a base, so a ray
 * test is nine plane clips) and at the floor, lights what it hits with one
 * spot lamp, then thresholds the result against an 8 x 8 Bayer matrix fixed to
 * the screen: two colours, nothing in between. Rays for the four neighbours
 * find the solid's edges, which are drawn as one-pixel lines.
 *
 * Each side carries a polished tablet: a dark, smooth field where the
 * section's words sit (as HTML, laid onto it from main.js), framed by the
 * rough, lit stone. The tablet's edge is an engraved line.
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
uniform vec3 uDim;       // half width, height of the body, height of the point
uniform vec3 uTab;       // the tablet: half width, bottom, top
uniform vec3 uLight, uSpotDir;
uniform vec2 uSpot;      // cos of the outer and inner cone
uniform vec3 uFill;      // direction of a faint fill light
uniform vec4 uGlint;     // where the light catches the roof, and how much
uniform vec3 uSpark;     // the same point on screen (px), and how much
uniform float uSparkLen;
uniform vec3 uInk, uBone;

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

// Is a point on side f inside its tablet?
bool onTablet(vec3 p, int f) {
	vec3 nb = uPl[f].xyz;
	float u = p.x * nb.z - p.z * nb.x;
	return abs(u) < uTab.x && p.y > uTab.y && p.y < uTab.z;
}

// 0 void, 1 floor, 2 + plane for the solid, 20 + side for a tablet
int idAt(vec2 fc) {
	vec3 rd = ray(fc);
	int f;
	float t = solid(uCam, rd, f);
	if (t > 0.0) {
		if (f < 4 && onTablet(uCam + rd * t, f)) return 20 + f;
		return 2 + f;
	}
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
	return spot * (14.0 / (1.0 + d2));
}

void main() {
	vec2 fc = gl_FragCoord.xy;
	float th = bayer8(fc) + 1.0 / 128.0;
	float W = uDim.x;
	float H = uDim.y;
	float P = uDim.z;

	vec3 rd = ray(fc);
	int f;
	float t = solid(uCam, rd, f);
	float lum = 0.0;
	bool line = false;

	if (t > 0.0) {
		vec3 p = uCam + rd * t;
		vec3 n = uPl[f].xyz;
		vec3 L;
		float light = lamp(p, L);
		float ndl = max(dot(n, L), 0.0);
		float sky = 0.015 + 0.03 * max(n.y, 0.0);
		int c = 2 + f;
		if (f < 4) {
			if (onTablet(p, f)) {
				// polished: it shows nothing of the lamp but its own edge
				c = 20 + f;
				lum = 0.0;
			} else {
				// rough stone; the lit floor throws a little light back up
				float bounce = 0.06 * exp(-2.2 * p.y);
				// and it is darker where it meets the floor
				float ao = mix(0.5, 1.0, smoothstep(0.0, 0.5, p.y));
				// a faint fill from the right, so the shaded side is still a surface
				float fill = 0.1 * max(dot(n, uFill), 0.0);
				lum = (ndl * light + sky + bounce + fill) * 0.2 * ao;
			}
		} else {
			// the cap is gilded, as an obelisk's was: a broad sheen on top
			vec3 h = normalize(L + normalize(uCam - p));
			float sheen = pow(max(dot(n, h), 0.0), 7.0);
			// brightest toward the point
			float rise = mix(0.6, 1.25, (p.y - H) / P);
			lum = (ndl * 0.8 + sheen * 1.5 * step(0.0, dot(n, L))) * light * rise + sky;
		}
		vec3 dg = p - uGlint.xyz;
		lum += uGlint.w * 1.2 * exp(-dot(dg, dg) * 320.0);

		int l = idAt(fc + vec2(-1.0, 0.0));
		int r = idAt(fc + vec2(1.0, 0.0));
		int u = idAt(fc + vec2(0.0, 1.0));
		int d = idAt(fc + vec2(0.0, -1.0));
		if (c >= 20) {
			// the tablet's engraved edge, on the tablet's side of it: a fine,
			// broken line, as a chisel leaves it
			line = (l < 20 || r < 20 || u < 20 || d < 20) && mod(floor(fc.x) + floor(fc.y), 2.0) < 1.0;
		} else {
			line = (l != c && l < 20 && (l < 2 || l > c)) || (r != c && r < 20 && (r < 2 || r > c))
				|| (u != c && u < 20 && (u < 2 || u > c)) || (d != c && d < 20 && d > c);
		}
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
		float ao = mix(0.25, 1.0, smoothstep(0.0, 0.45, length(out2)));
		// a pool of light around the foot, leaning toward the lamp
		float fade = 1.0 - smoothstep(0.0, 0.3, length(p.xz - normalize(uLight.xz) * 0.06) - W);
		lum = direct * lit * ao * fade * 0.24;
	}

	bool on = line || lum > th;
	bool tablet = t > 0.0 && f < 4 && onTablet(uCam + rd * t, f);

	if (uSpark.z > 0.002 && !tablet) {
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
