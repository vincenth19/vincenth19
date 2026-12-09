// GLSL shared by the book and the turning page, so a sheet looks the same whichever
// canvas draws it: the curve of a page into the gutter, the paper, its light.

/** The rest shape of an open page: flat, dipping into the gutter near the spine (u = 0). */
export const GUTTER = /* glsl */ `
uniform vec4 uGut;
float gz(float u) { return -uGut.x * exp(-u / uGut.y) - uGut.z * exp(-u / uGut.w); }
float gdz(float u) { return uGut.x / uGut.y * exp(-u / uGut.y) + uGut.z / uGut.w * exp(-u / uGut.w); }
`;

/**
 * Paper: a clean warm sheet with a very fine fibre grain. Everything is computed
 * from the sheet's own coordinates (CSS px from the spine, from the foot), so there
 * is no texture to tile and the grain stays put on a page as it bends.
 */
export const PAPER = /* glsl */ `
uniform vec3 uPaper;
uniform vec3 uL;
uniform vec2 uFall;
uvec2 pcg2d(uvec2 v) {
	v = v * 1664525u + 1013904223u;
	v.x += v.y * 1664525u; v.y += v.x * 1664525u;
	v = v ^ (v >> 16u);
	v.x += v.y * 1664525u; v.y += v.x * 1664525u;
	v = v ^ (v >> 16u);
	return v;
}
float hash21(vec2 p) {
	uvec2 q = uvec2(ivec2(floor(p)) + ivec2(65536));
	return float(pcg2d(q).x) * (1.0 / 4294967295.0);
}
float vnoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	vec2 w = f * f * (3.0 - 2.0 * f);
	float a = hash21(i), b = hash21(i + vec2(1.0, 0.0)), c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
	return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
// a scatter of short fibres, each its own length and direction, a few in every cell
float fibres(vec2 p) {
	const float S = 11.0;
	vec2 cell = floor(p / S);
	float s = 0.0;
	for (int j = -1; j <= 1; j++)
		for (int i = -1; i <= 1; i++) {
			vec2 c = cell + vec2(float(i), float(j));
			float h0 = hash21(c);
			if (h0 > 0.62) continue;
			vec2 o = (c + vec2(hash21(c + 31.7), hash21(c + 57.3))) * S;
			float a = hash21(c + 77.1) * 6.2832;
			vec2 dir = vec2(cos(a), sin(a));
			float len = 2.5 + 7.5 * hash21(c + 13.9);
			vec2 q = p - o;
			float t = clamp(dot(q, dir), -len, len);
			float d = length(q - dir * t);
			// most fibres a shade darker than the sheet, a few a shade lighter
			float tone = h0 < 0.47 ? -1.0 : 0.8;
			s += tone * (1.0 - smoothstep(0.12, 0.62, d)) * (0.55 + 0.45 * hash21(c + 91.0));
		}
	return s;
}
float grain(vec2 p, float seed) {
	p += seed * vec2(173.1, 291.7);
	float g = 0.0;
	g += (hash21(p * 1.6) - 0.5) * 0.010;                // the tooth of the sheet, at the pixel
	g += fibres(p) * 0.011;                              // fibres
	g += (vnoise(p * 0.11 + 7.0) - 0.5) * 0.010;         // formation: the faint mottle of a sheet held to light
	g += (vnoise(p * 0.028 + 3.0) - 0.5) * 0.014;
	return g;
}
vec3 paper(vec2 uv, float seed) { return uPaper * (1.0 + grain(uv, seed)); }
// Lambert under a soft key light from the top left, normalised so a flat sheet is exactly uPaper.
float lightTerm(vec3 N) { return 0.80 + 0.20 * dot(N, uL) / uL.z; }
// the light falls off a little across the book, away from the lamp
float falloff(vec2 w) { return 1.0 + dot(w, uFall); }
// the gutter: where the sheet bends down into the spine, little light reaches
float gutterAO(float u) { return 1.0 - 0.30 * exp(-u / 5.0) - 0.12 * exp(-u / 34.0); }
// the cut edges of a sheet read as a hairline
float edgeDark(vec2 uv, vec2 size) {
	float d = min(min(size.x - uv.x, uv.y), size.y - uv.y);
	return mix(0.88, 1.0, smoothstep(0.0, 1.3, d));
}
`;

/**
 * The page curl: the sheet rolls around a cylinder of radius uR whose axis is the
 * line through uA with normal uN (pointing at the edge being pulled). The part past
 * the cylinder leaves it at angle uBeta and runs straight on, lifting off at
 * pi - uBeta. In page coordinates (u from the spine, v from the foot).
 */
export const CURL = /* glsl */ `
uniform vec2 uA;
uniform vec2 uN;
uniform float uR;
uniform float uBeta;
uniform float uR2;
// past the roll the sheet rises at pi - uBeta, then its free end trails, levelling off
// along a long arc of radius uR2: the air holding it back as it goes over
vec3 curl(vec2 p, out vec3 nl, out float d, out float phi) {
	d = dot(p - uA, uN);
	vec2 foot = p - uN * d;
	float h, z;
	phi = 0.0;
	if (d <= 0.0) {
		h = d; z = 0.0;
		nl = normalize(vec3(-gdz(p.x), 0.0, 1.0));
	} else if (d < uR * uBeta) {
		phi = d / uR;
		h = uR * sin(phi);
		z = uR * (1.0 - cos(phi));
		nl = vec3(-sin(phi) * uN, cos(phi));
	} else {
		float s = d - uR * uBeta;
		float l2 = uR2 * (3.14159265 - uBeta);
		float hb = uR * sin(uBeta);
		float zb = uR * (1.0 - cos(uBeta));
		if (s < l2) {
			phi = uBeta + s / uR2;
			h = hb + uR2 * (sin(phi) - sin(uBeta));
			z = zb + uR2 * (cos(uBeta) - cos(phi));
		} else {
			phi = 3.14159265;
			h = hb - uR2 * sin(uBeta) - (s - l2);
			z = zb + uR2 * (cos(uBeta) + 1.0);
		}
		nl = vec3(-sin(phi) * uN, cos(phi));
	}
	return vec3(foot + uN * h, z + gz(p.x));
}
`;
