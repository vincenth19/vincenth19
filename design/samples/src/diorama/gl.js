// Small WebGL2 helpers shared by the two canvases: the book under the pages and the
// turning page over them. World units are CSS pixels, origin at the middle of the
// viewport, y up, z towards the viewer. The camera looks straight down at the book
// through a shifted lens, so the plane z = 0 lands on the screen pixel for pixel
// (the HTML pages sit there, unscaled and crisp) while anything above or below it
// moves and scales in true perspective.

export function context(canvas) {
	const opts = { alpha: true, antialias: true, premultipliedAlpha: true, depth: true, stencil: false, powerPreference: 'default' };
	try {
		return canvas.getContext('webgl2', opts);
	} catch {
		return null;
	}
}

function shader(gl, type, src) {
	const s = gl.createShader(type);
	gl.shaderSource(s, src);
	gl.compileShader(s);
	if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
		const log = gl.getShaderInfoLog(s);
		gl.deleteShader(s);
		throw new Error(log);
	}
	return s;
}

/** A linked program with its uniform locations in `.u` and attribute locations in `.a`. */
export function program(gl, vs, fs) {
	const p = gl.createProgram();
	gl.attachShader(p, shader(gl, gl.VERTEX_SHADER, '#version 300 es\nprecision highp float;\n' + vs));
	gl.attachShader(p, shader(gl, gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;\n' + fs));
	gl.linkProgram(p);
	if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
	const u = {};
	const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
	for (let i = 0; i < n; i++) {
		const info = gl.getActiveUniform(p, i);
		const name = info.name.replace(/\[0\]$/, '');
		u[name] = gl.getUniformLocation(p, info.name);
	}
	const a = {};
	const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
	for (let i = 0; i < na; i++) {
		const info = gl.getActiveAttrib(p, i);
		a[info.name] = gl.getAttribLocation(p, info.name);
	}
	return { p, u, a };
}

/** A vertex array from interleaved float data: layout is [[attribLocation, size], ...]. */
export function mesh(gl, data, layout, index) {
	const vao = gl.createVertexArray();
	gl.bindVertexArray(vao);
	const vb = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, vb);
	gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
	const stride = layout.reduce((s, l) => s + l[1], 0) * 4;
	let off = 0;
	for (const [loc, size] of layout) {
		if (loc >= 0) {
			gl.enableVertexAttribArray(loc);
			gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
		}
		off += size * 4;
	}
	let ib = null;
	if (index) {
		ib = gl.createBuffer();
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
	}
	gl.bindVertexArray(null);
	return { vao, vb, ib, count: index ? index.length : data.length / (stride / 4), indexed: !!index, type: index instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT };
}

export function drawMesh(gl, m, mode = gl.TRIANGLES) {
	gl.bindVertexArray(m.vao);
	if (m.indexed) gl.drawElements(mode, m.count, m.type, 0);
	else gl.drawArrays(mode, 0, m.count);
}

export function freeMesh(gl, m) {
	if (!m) return;
	gl.deleteVertexArray(m.vao);
	gl.deleteBuffer(m.vb);
	if (m.ib) gl.deleteBuffer(m.ib);
}

/** Indices for a (nx+1) x (ny+1) grid of vertices, row by row. */
export function gridIndex(nx, ny) {
	const idx = new (((nx + 1) * (ny + 1) > 65535) ? Uint32Array : Uint16Array)(nx * ny * 6);
	let k = 0;
	for (let j = 0; j < ny; j++)
		for (let i = 0; i < nx; i++) {
			const a = j * (nx + 1) + i;
			const b = a + 1;
			const c = a + nx + 1;
			const d = c + 1;
			idx[k++] = a;
			idx[k++] = b;
			idx[k++] = d;
			idx[k++] = a;
			idx[k++] = d;
			idx[k++] = c;
		}
	return idx;
}

/**
 * The camera both canvases share. `vw`, `vh`: the viewport in CSS px. `D`: the
 * distance from the eye to the page plane. `cx`, `cy`: where the eye is over the
 * page plane (world units); the lens is shifted so z = 0 always fills the viewport.
 * Writes the view-projection into `out` (a Float32Array(16)), no allocation.
 */
export function cameraMatrix(out, vw, vh, D, cx, cy) {
	const n = 40;
	const f = D + 2400;
	const k = n / D;
	const l = (-vw / 2 - cx) * k;
	const r = (vw / 2 - cx) * k;
	const b = (-vh / 2 - cy) * k;
	const t = (vh / 2 - cy) * k;
	// frustum(l, r, b, t, n, f) times translate(-cx, -cy, -D)
	const A = (2 * n) / (r - l);
	const B = (2 * n) / (t - b);
	const C = (r + l) / (r - l);
	const E = (t + b) / (t - b);
	const F = -(f + n) / (f - n);
	const G = (-2 * f * n) / (f - n);
	out[0] = A; out[1] = 0; out[2] = 0; out[3] = 0;
	out[4] = 0; out[5] = B; out[6] = 0; out[7] = 0;
	out[8] = C; out[9] = E; out[10] = F; out[11] = -1;
	out[12] = -A * cx - C * D;
	out[13] = -B * cy - E * D;
	out[14] = -F * D + G;
	out[15] = D;
	return out;
}
