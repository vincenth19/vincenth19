import { makeAtlas } from './atlas.js';
import { PART, PRESENT, VERT } from './shaders.js';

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

/**
 * The ASCII renderer for the parts. The canvas is a band of the page a little
 * taller than the window (main.js moves it as you scroll); each frame clears it
 * and draws only the parts in it, each inside its own box.
 *
 *   resize(W, H, cw, ch)   the canvas in device px, a cell in device px
 *   begin()                clears
 *   part(u)                one part: u holds its uniforms and its box in cells
 *   present()              turns the cells of every part drawn into glyphs
 *
 * Nothing is allocated per frame.
 */
export function createRenderer(canvas, colors, maxParts) {
	const gl = canvas.getContext('webgl2', {
		alpha: true,
		premultipliedAlpha: true,
		antialias: false,
		depth: false,
		stencil: false,
		preserveDrawingBuffer: false,
		powerPreference: 'default',
	});
	if (!gl) return null;

	let part;
	let present;
	try {
		part = program(gl, PART);
		present = program(gl, PRESENT);
	} catch (e) {
		console.warn(e);
		return null;
	}
	const vao = gl.createVertexArray();
	const ink = hex(colors.ink);
	const low = hex(colors.low);
	const accent = hex(colors.accent);

	let W = 0;
	let H = 0;
	let cw = 0;
	let ch = 0;
	let cols = 0;
	let rows = 0;
	let cellTex = null;
	let cellFbo = null;
	let atlasTex = null;
	let glyphVec = null;
	// the boxes drawn this frame, in cells: x0, y0, x1, y1
	const boxes = new Int32Array(maxParts * 4);
	let nBoxes = 0;

	function resize(w, h, cellW, cellH) {
		if (cellW !== cw || cellH !== ch || !atlasTex) {
			cw = cellW;
			ch = cellH;
			const a = makeAtlas(cw, ch);
			glyphVec = a.vec;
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
			gl.useProgram(part.p);
			gl.uniform4fv(part.u.uGlyph, glyphVec);
			W = 0;
		}
		if (w === W && h === H) return;
		W = w;
		H = h;
		canvas.width = W;
		canvas.height = H;
		cols = Math.ceil(W / cw);
		rows = Math.ceil(H / ch);
		if (cellTex) {
			gl.deleteTexture(cellTex);
			gl.deleteFramebuffer(cellFbo);
		}
		cellTex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, cellTex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		cellFbo = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, cellFbo);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cellTex, 0);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}

	function begin() {
		gl.bindVertexArray(vao);
		gl.disable(gl.SCISSOR_TEST);
		gl.bindFramebuffer(gl.FRAMEBUFFER, cellFbo);
		gl.viewport(0, 0, cols, rows);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.useProgram(part.p);
		const u = part.u;
		gl.uniform2f(u.uCellPx, cw, ch);
		gl.enable(gl.SCISSOR_TEST);
		nBoxes = 0;
	}

	/**
	 * v: cx, cy (device px, GL origin: where the camera looks), focal, d, elev,
	 * obj (Float32Array 9), tx, ty, tz, lx, ly, lz, kind, size (Float32Array 3),
	 * r, bright, accent, gamma, contrast, and its box in device px: bx0, by0,
	 * bx1, by1.
	 */
	function drawPart(v) {
		let x0 = Math.floor(v.bx0 / cw);
		let y0 = Math.floor(v.by0 / ch);
		let x1 = Math.ceil(v.bx1 / cw);
		let y1 = Math.ceil(v.by1 / ch);
		if (x0 < 0) x0 = 0;
		if (y0 < 0) y0 = 0;
		if (x1 > cols) x1 = cols;
		if (y1 > rows) y1 = rows;
		if (x1 <= x0 || y1 <= y0 || nBoxes >= boxes.length / 4) return;
		const k = nBoxes * 4;
		boxes[k] = x0;
		boxes[k + 1] = y0;
		boxes[k + 2] = x1;
		boxes[k + 3] = y1;
		nBoxes++;
		gl.scissor(x0, y0, x1 - x0, y1 - y0);
		const u = part.u;
		gl.uniform2f(u.uCenter, v.cx, v.cy);
		gl.uniform1f(u.uFocal, v.focal);
		gl.uniform1f(u.uD, v.d);
		gl.uniform1f(u.uElev, v.elev);
		gl.uniformMatrix3fv(u.uObj, false, v.obj);
		gl.uniform3f(u.uT, v.tx, v.ty, v.tz);
		gl.uniform3f(u.uL, v.lx, v.ly, v.lz);
		gl.uniform1i(u.uKind, v.kind);
		gl.uniform3fv(u.uSize, v.size);
		gl.uniform1f(u.uR, v.r);
		gl.uniform1f(u.uBright, v.bright);
		gl.uniform1f(u.uAccent, v.accent);
		gl.uniform1f(u.uGamma, v.gamma);
		gl.uniform1f(u.uContrast, v.contrast);
		gl.uniform1f(u.uEdge, v.edge);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	}

	function finish() {
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, W, H);
		gl.disable(gl.SCISSOR_TEST);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		if (nBoxes === 0) return;
		gl.useProgram(present.p);
		const p = present.u;
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, cellTex);
		gl.uniform1i(p.uCells, 0);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, atlasTex);
		gl.uniform1i(p.uAtlas, 1);
		gl.uniform2i(p.uCell, cw, ch);
		gl.uniform3f(p.uInk, ink[0], ink[1], ink[2]);
		gl.uniform3f(p.uLow, low[0], low[1], low[2]);
		gl.uniform3f(p.uAccentCol, accent[0], accent[1], accent[2]);
		gl.enable(gl.SCISSOR_TEST);
		for (let i = 0; i < nBoxes; i++) {
			const k = i * 4;
			gl.scissor(boxes[k] * cw, boxes[k + 1] * ch, (boxes[k + 2] - boxes[k]) * cw, (boxes[k + 3] - boxes[k + 1]) * ch);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		}
	}

	return { gl, resize, begin, part: drawPart, present: finish };
}
