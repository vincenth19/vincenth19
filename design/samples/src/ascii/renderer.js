import { makeAtlas } from './atlas.js';
import { GLYPH, PRESENT, SCENE, VERT } from './shaders.js';

const hex = (h) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255);

function program(gl, fs) {
	const make = (type, src) => {
		const s = gl.createShader(type);
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
		return s;
	};
	const p = gl.createProgram();
	gl.attachShader(p, make(gl.VERTEX_SHADER, VERT));
	gl.attachShader(p, make(gl.FRAGMENT_SHADER, fs));
	gl.linkProgram(p);
	if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
	const u = {};
	const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
	for (let i = 0; i < n; i++) {
		const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, '');
		u[name] = gl.getUniformLocation(p, name);
	}
	return { p, u };
}

function target(gl, w, h) {
	const tex = gl.createTexture();
	gl.bindTexture(gl.TEXTURE_2D, tex);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	const fbo = gl.createFramebuffer();
	gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
	gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	return { tex, fbo };
}

/**
 * The ASCII renderer. `resize` when the canvas box or the cell size changes;
 * `render(view)` draws one frame. Everything it hands the GPU per frame is a
 * scalar or a preallocated array: nothing is allocated while it runs.
 */
export function createRenderer(canvas, colors) {
	const gl = canvas.getContext('webgl2', {
		alpha: false,
		antialias: false,
		depth: false,
		stencil: false,
		premultipliedAlpha: false,
		preserveDrawingBuffer: false,
		powerPreference: 'default',
	});
	if (!gl) return null;

	let scene;
	let glyph;
	let present;
	try {
		scene = program(gl, SCENE);
		glyph = program(gl, GLYPH);
		present = program(gl, PRESENT);
	} catch (e) {
		console.warn(e);
		return null;
	}
	const vao = gl.createVertexArray();

	const bg = hex(colors.bg);
	const ink = hex(colors.ink);
	const low = hex(colors.low);
	const accent = hex(colors.accent);

	let W = 0;
	let H = 0;
	let cw = 0;
	let ch = 0;
	let cols = 0;
	let rows = 0;
	let sceneT = null;
	let glyphT = null;
	let atlasTex = null;
	let lut = null;
	let edges = null;

	const cam = new Float32Array(9);
	const obj = new Float32Array(9);
	const camPos = new Float32Array(3);
	const light = new Float32Array([-1.9, 2.9, 1.7]);

	function free() {
		for (const t of [sceneT, glyphT]) {
			if (!t) continue;
			gl.deleteTexture(t.tex);
			gl.deleteFramebuffer(t.fbo);
		}
	}

	function resize(cssW, cssH, dpr, cellW, cellH) {
		const w = Math.max(1, Math.round(cssW * dpr));
		const h = Math.max(1, Math.round(cssH * dpr));
		const ncw = Math.max(3, Math.round(cellW * dpr));
		const nch = Math.max(5, Math.round(cellH * dpr));
		if (ncw !== cw || nch !== ch || !atlasTex) {
			cw = ncw;
			ch = nch;
			const a = makeAtlas(cw, ch);
			lut = a.lut;
			edges = a.edges;
			if (atlasTex) gl.deleteTexture(atlasTex);
			atlasTex = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, atlasTex);
			gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, a.canvas);
			gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			W = 0; // force the targets to follow
		}
		if (w === W && h === H) return;
		W = w;
		H = h;
		canvas.width = W;
		canvas.height = H;
		const nc = Math.ceil(W / cw);
		const nr = Math.ceil(H / ch);
		if (nc !== cols || nr !== rows || !sceneT) {
			free();
			cols = nc;
			rows = nr;
			sceneT = target(gl, cols, rows);
			glyphT = target(gl, cols, rows);
		}
	}

	/**
	 * view: cx, cy (css px from the canvas's top left), size (css px the object
	 * should span), dpr, yaw, elev, w0..w3, dom, focus, lift, accent.
	 */
	function render(v) {
		if (!sceneT) return;
		gl.bindVertexArray(vao);

		// camera on a circle around the object, looking slightly down at it
		const D = 6.4;
		const tx = 0;
		const ty = -0.32;
		const tz = 0;
		const se = Math.sin(v.elev);
		const ce = Math.cos(v.elev);
		camPos[0] = tx;
		camPos[1] = ty + D * se;
		camPos[2] = tz + D * ce;
		// forward
		const fx = 0;
		const fy = -se;
		const fz = -ce;
		// right = forward x up(0,1,0)
		const rx = 1;
		const ry = 0;
		const rz = 0;
		// up = right x forward
		const ux = ry * fz - rz * fy;
		const uy = rz * fx - rx * fz;
		const uz = rx * fy - ry * fx;
		cam[0] = rx; cam[1] = ry; cam[2] = rz;
		cam[3] = ux; cam[4] = uy; cam[5] = uz;
		cam[6] = fx; cam[7] = fy; cam[8] = fz;

		const c = Math.cos(-v.yaw);
		const s = Math.sin(-v.yaw);
		obj[0] = c; obj[1] = 0; obj[2] = -s;
		obj[3] = 0; obj[4] = 1; obj[5] = 0;
		obj[6] = s; obj[7] = 0; obj[8] = c;

		const sizePx = v.size * v.dpr;
		const focal = (sizePx * D) / 2.9;

		// 1. the scene, one fragment per cell
		gl.bindFramebuffer(gl.FRAMEBUFFER, sceneT.fbo);
		gl.viewport(0, 0, cols, rows);
		gl.useProgram(scene.p);
		const u = scene.u;
		gl.uniform2f(u.uCellPx, cw, ch);
		gl.uniform2f(u.uCenter, v.cx * v.dpr, H - v.cy * v.dpr);
		gl.uniform1f(u.uFocal, focal);
		gl.uniform3fv(u.uCamPos, camPos);
		gl.uniformMatrix3fv(u.uCam, false, cam);
		gl.uniformMatrix3fv(u.uObj, false, obj);
		gl.uniform4f(u.uW, v.w0, v.w1, v.w2, v.w3);
		gl.uniform1f(u.uDom, v.dom);
		gl.uniform1f(u.uFocus, v.focus);
		gl.uniform1f(u.uLift, v.lift);
		gl.uniform3fv(u.uLight, light);
		gl.uniform1f(u.uFloor, v.floor ?? 0.3);
		{
			const span = v.curl ?? 3.5; // radians the curl turns through
			const mid = -Math.PI / 2 + span / 2;
			gl.uniform1f(u.uCurlRot, -(Math.PI / 2 - mid));
			gl.uniform2f(u.uCurlSC, Math.sin(span / 2), Math.cos(span / 2));
		}
		gl.drawArrays(gl.TRIANGLES, 0, 3);

		// 2. one character per cell
		gl.bindFramebuffer(gl.FRAMEBUFFER, glyphT.fbo);
		gl.useProgram(glyph.p);
		const g = glyph.u;
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, sceneT.tex);
		gl.uniform1i(g.uScene, 0);
		gl.uniform2f(g.uCellPx, cw, ch);
		gl.uniform1iv(g.uLut, lut);
		gl.uniform1iv(g.uEdge, edges);
		gl.uniform1f(g.uFocusId, v.focus >= 0 ? v.focus + 2 : -1);
		gl.uniform1f(g.uAccent, v.accent);
		gl.uniform1f(g.uEdges, v.edges ?? 0);
		gl.drawArrays(gl.TRIANGLES, 0, 3);

		// 3. the characters, at full resolution
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, W, H);
		gl.useProgram(present.p);
		const p = present.u;
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, glyphT.tex);
		gl.uniform1i(p.uGlyphs, 0);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, atlasTex);
		gl.uniform1i(p.uAtlas, 1);
		gl.uniform2i(p.uCell, cw, ch);
		gl.uniform3f(p.uBg, bg[0], bg[1], bg[2]);
		gl.uniform3f(p.uInk, ink[0], ink[1], ink[2]);
		gl.uniform3f(p.uLow, low[0], low[1], low[2]);
		gl.uniform3f(p.uAccentCol, accent[0], accent[1], accent[2]);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	}

	return { gl, resize, render, get cells() { return [cols, rows]; } };
}
