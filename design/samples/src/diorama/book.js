// The book at rest, drawn under the HTML pages: its shadow on the picture and on the
// bars, the two cloth boards, the block of pages with its rounded, stacked edges, and
// the two open sheets that rise out of the gutter. It only redraws when the view
// changes (a resize, or the gentle parallax of a mouse), never on its own.

import { context, program, mesh, drawMesh, freeMesh, gridIndex, cameraMatrix } from './gl.js';
import { GUTTER, PAPER } from './glsl.js';

const SHADOW_VS = /* glsl */ `
in vec2 aP;
uniform mat4 uVP;
uniform float uZ;
out vec2 vP;
void main() { vP = aP; gl_Position = uVP * vec4(aP, uZ, 1.0); }
`;
const SHADOW_FS = /* glsl */ `
in vec2 vP;
uniform vec4 uRect;   // the book's footprint: centre xy, half size xy
uniform vec2 uOff;    // where the key light throws it
uniform vec2 uSoft;   // how far the soft shadow spreads, inside and outside the footprint
out vec4 o;
float sdBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
void main() {
	vec2 p = vP - uRect.xy;
	float key = sdBox(p - uOff, uRect.zw, 14.0);
	float near = sdBox(p - uOff * 0.3, uRect.zw, 4.0);
	float a1 = 1.0 - smoothstep(uSoft.x, uSoft.y, key);
	float a2 = 1.0 - smoothstep(-3.0, 12.0, near);
	float a = 1.0 - (1.0 - 0.62 * a1) * (1.0 - 0.6 * a2);
	o = vec4(0.0, 0.0, 0.0, a);
}
`;

const SOLID_VS = /* glsl */ `
in vec3 aP;
in vec3 aN;
in vec2 aL;
uniform mat4 uVP;
out vec3 vN;
out vec2 vL;
out vec3 vW;
void main() { vN = aN; vL = aL; vW = aP; gl_Position = uVP * vec4(aP, 1.0); }
`;
// the boards: a dark blue-black book cloth
const CLOTH_FS = /* glsl */ `
${PAPER}
in vec3 vN;
in vec2 vL;
in vec3 vW;
uniform vec3 uCloth;
uniform vec4 uBlock;   // the block of pages on this board, in board coordinates: u0 v0 u1 v1
uniform vec3 uEdge;    // the board's outer edges: fore-edge u, foot v, head v
out vec4 o;
void main() {
	vec3 N = normalize(vN);
	float lam = max(dot(N, uL), 0.0);
	float lit = 0.55 + 0.75 * lam;
	// the weave, barely there
	float w = (vnoise(vL * vec2(1.6, 0.35)) - 0.5) * 0.05 + (vnoise(vL * vec2(0.35, 1.6) + 9.0) - 0.5) * 0.05;
	// the pages sit on the board: a dark line where they touch it
	vec2 q = max(max(uBlock.xy - vL, vL - uBlock.zw), 0.0);
	float dist = length(q);
	float ao = N.z > 0.5 ? 1.0 - 0.55 * exp(-dist / 2.2) : 1.0;
	// a soft highlight on the board's outer edge, where the cloth turns over it
	float e = min(uEdge.x - vL.x, min(vL.y - uEdge.y, uEdge.z - vL.y));
	float rim = N.z > 0.5 ? 0.45 * exp(-max(e, 0.0) / 1.1) : 0.0;
	vec3 c = uCloth * lit * ao * (1.0 + w + rim);
	o = vec4(c, 1.0);
}
`;
// the stacked page edges: a rounded fore-edge with a line for every few sheets
const FAN_FS = /* glsl */ `
${PAPER}
in vec3 vN;
in vec2 vL;   // x: along the edge (px), y: 0 at the top sheet to 1 at the board
in vec3 vW;
uniform float uSheets;
uniform float uSpine;
out vec4 o;
void main() {
	vec3 N = normalize(vN);
	float t = vL.y;
	float k = t * uSheets + (vnoise(vec2(vL.x * 0.012, 0.0)) - 0.5) * 0.35;
	float line = 1.0 - smoothstep(0.0, 0.38, abs(fract(k) - 0.5) * 2.0);
	// where the sheets crowd into the spine their edges merge
	line *= smoothstep(6.0, 80.0, abs(vW.x - uSpine));
	float sheet = (hash21(vec2(floor(k), 7.0)) - 0.5) * 0.05;
	float lit = 0.78 + 0.30 * max(dot(N, uL), 0.0);
	vec3 c = uPaper * vec3(0.95, 0.935, 0.90) * lit * (1.0 + sheet) * (1.0 - 0.22 * line);
	c *= mix(1.0, 0.80, smoothstep(0.2, 1.0, t));
	c *= falloff(vW.xy);
	o = vec4(c, 1.0);
}
`;

const PAGE_VS = /* glsl */ `
${GUTTER}
in vec2 aUV;
uniform mat4 uVP;
uniform float uSide;
uniform float uSpine;
uniform float uBottom;
out vec2 vUV;
out vec3 vN;
out vec3 vW;
void main() {
	vec3 w = vec3(uSpine + uSide * aUV.x, uBottom + aUV.y, gz(aUV.x));
	vN = normalize(vec3(-gdz(aUV.x) * uSide, 0.0, 1.0));
	vUV = aUV;
	vW = w;
	gl_Position = uVP * vec4(w, 1.0);
}
`;
const PAGE_FS = /* glsl */ `
${PAPER}
in vec2 vUV;
in vec3 vN;
in vec3 vW;
uniform float uSeed;
uniform vec2 uSize;
out vec4 o;
void main() {
	vec3 N = normalize(vN);
	vec3 c = paper(vUV, uSeed) * lightTerm(N) * gutterAO(vUV.x) * falloff(vW.xy) * edgeDark(vUV, uSize);
	o = vec4(c, 1.0);
}
`;

export const LIGHT = (() => {
	const v = [-0.42, 0.5, 1.0];
	const l = Math.hypot(...v);
	return v.map((x) => x / l);
})();

/** The u positions of a page's columns, packed close where it curves into the gutter. */
export function pageColumns(W, n) {
	const us = new Float32Array(n + 1);
	for (let i = 0; i <= n; i++) us[i] = W * Math.pow(i / n, 1.7);
	return us;
}

export function createBook(canvas) {
	const gl = context(canvas);
	if (!gl) return null;
	const P = {
		shadow: program(gl, SHADOW_VS, SHADOW_FS),
		cloth: program(gl, SOLID_VS, CLOTH_FS),
		fan: program(gl, SOLID_VS, FAN_FS),
		page: program(gl, PAGE_VS, PAGE_FS),
	};
	const VP = new Float32Array(16);
	let M = null; // meshes for the current layout
	let L = null;

	function gutterZ(u) {
		const g = L.gut;
		return -g[0] * Math.exp(-u / g[1]) - g[2] * Math.exp(-u / g[3]);
	}

	function build(layout) {
		L = layout;
		if (M) for (const k in M) freeMesh(gl, M[k]);
		const { W, H, f, o, Tp, tb } = L;
		const zTop = -Tp; // the board's top
		// the picture-plane shadow: a quad well past the book
		{
			const x0 = L.spine - W - f - o - 160;
			const x1 = L.spine + W + f + o + 160;
			const y0 = L.bottom - f - o - 160;
			const y1 = L.bottom + H + f + o + 160;
			M = {};
			M.shadow = mesh(gl, new Float32Array([x0, y0, x1, y0, x1, y1, x0, y0, x1, y1, x0, y1]), [[P.shadow.a.aP, 2]]);
		}
		// the boards: one box per side, its local coordinates in px from the spine and the foot
		const solid = (pa) => [
			[pa.a.aP, 3],
			[pa.a.aN, 3],
			[pa.a.aL, 2],
		];
		for (const side of [-1, 1]) {
			const v = [];
			const U0 = 0;
			const U1 = W + f + o;
			const V0 = -f - o;
			const V1 = H + f + o;
			const z0 = zTop - tb;
			const z1 = zTop;
			const X = (u) => L.spine + side * u;
			const Y = (vv) => L.bottom + vv;
			const quad = (p, n, l) => {
				// p: 4 corners [x,y,z], n: normal, l: 4 local coords
				for (const i of [0, 1, 2, 0, 2, 3]) v.push(...p[i], ...n, ...l[i]);
			};
			// top
			quad(
				[[X(U0), Y(V0), z1], [X(U1), Y(V0), z1], [X(U1), Y(V1), z1], [X(U0), Y(V1), z1]],
				[0, 0, 1],
				[[U0, V0], [U1, V0], [U1, V1], [U0, V1]],
			);
			// front (towards the viewer, the foot)
			quad(
				[[X(U0), Y(V0), z0], [X(U1), Y(V0), z0], [X(U1), Y(V0), z1], [X(U0), Y(V0), z1]],
				[0, -1, 0],
				[[U0, V0 - 3], [U1, V0 - 3], [U1, V0], [U0, V0]],
			);
			// outer side
			quad(
				[[X(U1), Y(V0), z0], [X(U1), Y(V1), z0], [X(U1), Y(V1), z1], [X(U1), Y(V0), z1]],
				[side, 0, 0],
				[[U1 + 3, V0], [U1 + 3, V1], [U1, V1], [U1, V0]],
			);
			// head
			quad(
				[[X(U1), Y(V1), z0], [X(U0), Y(V1), z0], [X(U0), Y(V1), z1], [X(U1), Y(V1), z1]],
				[0, 1, 0],
				[[U1, V1 + 3], [U0, V1 + 3], [U0, V1], [U1, V1]],
			);
			M['board' + side] = mesh(gl, new Float32Array(v), solid(P.cloth));
		}
		// the block of pages: a rounded edge running along the head, the fore-edge and the foot
		const us = pageColumns(W, 40);
		for (const side of [-1, 1]) {
			const path = []; // [u, v, nu, nv]
			for (let i = 0; i < us.length - 1; i++) path.push([us[i], H, 0, 1]);
			const rc = 3;
			const arc = (cu, cv, a0, a1) => {
				for (let k = 0; k <= 6; k++) {
					const a = a0 + ((a1 - a0) * k) / 6;
					path.push([cu + Math.cos(a) * rc, cv + Math.sin(a) * rc, Math.cos(a), Math.sin(a)]);
				}
			};
			arc(W - rc, H - rc, Math.PI / 2, 0);
			for (let k = 1; k < 12; k++) path.push([W, H - rc - ((H - 2 * rc) * k) / 12, 1, 0]);
			arc(W - rc, rc, 0, -Math.PI / 2);
			for (let i = us.length - 2; i >= 0; i--) path.push([us[i], 0, 0, -1]);
			const K = 10;
			const v = [];
			let along = 0;
			for (let i = 0; i < path.length; i++) {
				const [u, vv, nu, nv] = path[i];
				if (i > 0) along += Math.hypot(u - path[i - 1][0], vv - path[i - 1][1]);
				const top = gutterZ(u);
				for (let k = 0; k <= K; k++) {
					const t = ((k / K) * Math.PI) / 2;
					const out = f * Math.sin(t);
					const z = top + (zTop - top) * (1 - Math.cos(t));
					const depth = zTop - top;
					// outward and up: the quarter round's normal
					let nx = -depth * Math.sin(t);
					let nz = f * Math.cos(t);
					const l = Math.hypot(nx, nz) || 1;
					nx /= l;
					nz /= l;
					v.push(L.spine + side * (u + nu * out), L.bottom + vv + nv * out, z, side * nu * nx, nv * nx, nz, along, k / K);
				}
			}
			const idx = [];
			for (let i = 0; i < path.length - 1; i++)
				for (let k = 0; k < K; k++) {
					const a = i * (K + 1) + k;
					const b = a + 1;
					const c = a + K + 1;
					const d = c + 1;
					idx.push(a, c, d, a, d, b);
				}
			M['fan' + side] = mesh(gl, new Float32Array(v), solid(P.fan), new Uint16Array(idx));
		}
		// the two open sheets
		{
			const v = new Float32Array(us.length * 2 * 2);
			let k = 0;
			for (const vv of [0, H])
				for (let i = 0; i < us.length; i++) {
					v[k++] = us[i];
					v[k++] = vv;
				}
			M.page = mesh(gl, v, [[P.page.a.aUV, 2]], gridIndex(us.length - 1, 1));
		}
	}

	function common(pa) {
		gl.uniformMatrix4fv(pa.u.uVP, false, VP);
		if (pa.u.uPaper) gl.uniform3fv(pa.u.uPaper, L.paper);
		if (pa.u.uL) gl.uniform3fv(pa.u.uL, LIGHT);
		if (pa.u.uFall) gl.uniform2f(pa.u.uFall, -0.000035, 0.00006);
		if (pa.u.uGut) gl.uniform4fv(pa.u.uGut, L.gut);
	}

	function render(cx, cy) {
		if (!L) return;
		const w = canvas.width;
		const h = canvas.height;
		gl.viewport(0, 0, w, h);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		cameraMatrix(VP, L.vw, L.vh, L.D, cx, cy);
		const { W, H, f, o, Tp, tb } = L;

		// the shadow on the picture
		gl.disable(gl.DEPTH_TEST);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		gl.useProgram(P.shadow.p);
		gl.uniformMatrix4fv(P.shadow.u.uVP, false, VP);
		gl.uniform1f(P.shadow.u.uZ, -Tp - tb - L.lift);
		gl.uniform4f(P.shadow.u.uRect, L.spine, L.bottom + H / 2, W + f + o, H / 2 + f + o);
		// on a phone only a narrow strip of the picture shows beside the book: keep its shadow close
		if (L.single) {
			gl.uniform2f(P.shadow.u.uOff, 7, -10);
			gl.uniform2f(P.shadow.u.uSoft, -12.0, 30.0);
		} else {
			gl.uniform2f(P.shadow.u.uOff, 16, -24);
			gl.uniform2f(P.shadow.u.uSoft, -26.0, 64.0);
		}
		drawMesh(gl, M.shadow);
		gl.disable(gl.BLEND);

		gl.enable(gl.DEPTH_TEST);
		gl.depthFunc(gl.LEQUAL);
		gl.useProgram(P.cloth.p);
		common(P.cloth);
		gl.uniform3fv(P.cloth.u.uCloth, L.cloth);
		gl.uniform4f(P.cloth.u.uBlock, 0, -f, W + f, H + f);
		gl.uniform3f(P.cloth.u.uEdge, W + f + o, -f - o, H + f + o);
		drawMesh(gl, M['board-1']);
		drawMesh(gl, M.board1);

		gl.useProgram(P.fan.p);
		common(P.fan);
		gl.uniform1f(P.fan.u.uSheets, L.sheets);
		gl.uniform1f(P.fan.u.uSpine, L.spine);
		drawMesh(gl, M['fan-1']);
		drawMesh(gl, M.fan1);

		gl.useProgram(P.page.p);
		common(P.page);
		gl.uniform2f(P.page.u.uSize, W, H);
		gl.uniform1f(P.page.u.uSpine, L.spine);
		gl.uniform1f(P.page.u.uBottom, L.bottom);
		for (const side of [-1, 1]) {
			gl.uniform1f(P.page.u.uSide, side);
			gl.uniform1f(P.page.u.uSeed, side > 0 ? 1.0 : 2.0);
			drawMesh(gl, M.page);
		}
	}

	return { gl, build, render };
}
