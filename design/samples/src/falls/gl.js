import { FRAG_BG, FRAG_SLAB, VERT_FULL, VERT_SLAB } from './shaders.js';

/**
 * The WebGL2 side: one canvas over the page. It draws the wall, the pool and
 * the slab's top opaque, and over the face only the water's light (premultiplied,
 * so the HTML face and its words show through). Returns null without WebGL2.
 */
export function createWater(canvas) {
	const gl = canvas.getContext('webgl2', {
		alpha: true,
		premultipliedAlpha: true,
		antialias: true,
		depth: false,
		stencil: false,
		preserveDrawingBuffer: false,
		powerPreference: 'default',
	});
	if (!gl) return null;

	function compile(type, src) {
		const s = gl.createShader(type);
		gl.shaderSource(s, src);
		gl.compileShader(s);
		if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
			console.warn(gl.getShaderInfoLog(s));
			return null;
		}
		return s;
	}
	function program(vs, fs, names) {
		const v = compile(gl.VERTEX_SHADER, vs);
		const f = compile(gl.FRAGMENT_SHADER, fs);
		if (!v || !f) return null;
		const p = gl.createProgram();
		gl.attachShader(p, v);
		gl.attachShader(p, f);
		gl.bindAttribLocation(p, 0, 'aPos');
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
			console.warn(gl.getProgramInfoLog(p));
			return null;
		}
		const u = {};
		for (const n of names) u[n] = gl.getUniformLocation(p, n);
		return { p, u };
	}

	const shared = [
		'uRes',
		'uPR',
		'uEye',
		'uSlab',
		'uDepth',
		'uWallZ',
		'uWall',
		'uFlow',
		'uFlow2',
		'uPool',
		'uSurge',
		'uRing',
		'uBevel',
		'uText',
	];
	const bg = program(VERT_FULL, FRAG_BG, shared);
	const slab = program(VERT_SLAB, FRAG_SLAB, [...shared, 'uProj', 'uPart']);
	if (!bg || !slab) return null;

	// a triangle over the whole screen
	const fullVao = gl.createVertexArray();
	gl.bindVertexArray(fullVao);
	const fullBuf = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, fullBuf);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

	// the face (4 vertices) and the top (4 vertices), as strips
	const slabVao = gl.createVertexArray();
	gl.bindVertexArray(slabVao);
	const slabBuf = gl.createBuffer();
	const slabVerts = new Float32Array(24);
	gl.bindBuffer(gl.ARRAY_BUFFER, slabBuf);
	gl.bufferData(gl.ARRAY_BUFFER, slabVerts, gl.DYNAMIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
	gl.bindVertexArray(null);

	// where the inlaid words sit on the face, for the pool's reflection of it
	const textTex = gl.createTexture();
	gl.bindTexture(gl.TEXTURE_2D, textTex);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

	const proj = new Float32Array(16);
	const ringData = new Float32Array(16);
	const st = {
		vw: 1,
		vh: 1,
		prx: 1,
		pry: 1,
		slab: [0, 0, 1, 1],
		depth: 100,
		wallZ: -1000,
		wall: [0, 100, 1, 0.04],
		bevel: [10, 6, 0.5, 0],
	};

	function resize(vw, vh, pr) {
		const w = Math.max(1, Math.round(vw * pr));
		const h = Math.max(1, Math.round(vh * pr));
		if (canvas.width !== w) canvas.width = w;
		if (canvas.height !== h) canvas.height = h;
		st.vw = vw;
		st.vh = vh;
		st.prx = w / vw;
		st.pry = h / vh;
	}

	function setScene(s) {
		st.slab = [s.L, s.T, s.L + s.W, s.T + s.H];
		st.depth = s.D;
		st.wallZ = s.wallZ;
		st.wall = s.wall;
		st.bevel = s.bevel;
		const L = s.L;
		const T = s.T;
		const R = s.L + s.W;
		const B = s.T + s.H;
		const D = s.D;
		// face: z = 0
		slabVerts.set([L, T, 0, R, T, 0, L, B, 0, R, B, 0], 0);
		// top: y = T, from the back (z = -D) to the front edge
		slabVerts.set([L, T, -D, R, T, -D, L, T, 0, R, T, 0], 12);
		gl.bindBuffer(gl.ARRAY_BUFFER, slabBuf);
		gl.bufferSubData(gl.ARRAY_BUFFER, 0, slabVerts);
	}

	function setTextMask(source) {
		gl.bindTexture(gl.TEXTURE_2D, textTex);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
		gl.generateMipmap(gl.TEXTURE_2D);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
	}

	/**
	 * CSS perspective, as a GL projection: the eye sits uEye.z in front of the
	 * screen point (ex, ey); the plane z = 0 maps to the screen one to one.
	 */
	function setProj(ex, ey, P) {
		const { vw, vh } = st;
		const Wn = 1;
		const Wf = 100000;
		const B = (-2 * Wn * Wf) / (Wf - Wn);
		const A = (Wf + Wn) / (Wf - Wn);
		proj[0] = (2 * P) / vw;
		proj[1] = 0;
		proj[2] = 0;
		proj[3] = 0;
		proj[4] = 0;
		proj[5] = (-2 * P) / vh;
		proj[6] = 0;
		proj[7] = 0;
		proj[8] = -((2 * ex) / vw - 1);
		proj[9] = (2 * ey) / vh - 1;
		proj[10] = -A;
		proj[11] = -1;
		proj[12] = -P;
		proj[13] = P;
		proj[14] = A * P + B;
		proj[15] = P;
	}

	function common(u, f) {
		gl.uniform2f(u.uRes, canvas.width, canvas.height);
		gl.uniform2f(u.uPR, st.prx, st.pry);
		gl.uniform3f(u.uEye, f.ex, f.ey, f.P);
		gl.uniform4f(u.uSlab, st.slab[0], st.slab[1], st.slab[2], st.slab[3]);
		gl.uniform1f(u.uDepth, st.depth);
		gl.uniform1f(u.uWallZ, st.wallZ);
		gl.uniform4f(u.uWall, st.wall[0], st.wall[1], st.wall[2], st.wall[3]);
		gl.uniform4f(u.uFlow, f.flow[0], f.flow[1], f.flow[2], f.flow[3]);
		gl.uniform4f(u.uFlow2, f.flow2[0], f.flow2[1], f.flow2[2], f.flow2[3]);
		gl.uniform4f(u.uPool, f.pool[0], f.pool[1], f.pool[2], f.pool[3]);
		gl.uniform4f(u.uSurge, f.surge[0], f.surge[1], f.surge[2], f.surge[3]);
		gl.uniform4fv(u.uRing, ringData);
		gl.uniform4f(u.uBevel, st.bevel[0], st.bevel[1], st.bevel[2], st.bevel[3]);
		gl.uniform1i(u.uText, 0);
	}

	/** f: { ex, ey, P, flow[4], flow2[4], pool[4], surge[4], rings: [{x, z, age, amp}] } */
	function render(f) {
		for (let i = 0; i < 4; i++) {
			const r = f.rings[i];
			ringData[i * 4] = r ? r.x : 0;
			ringData[i * 4 + 1] = r ? r.z : 0;
			ringData[i * 4 + 2] = r ? r.age : 0;
			ringData[i * 4 + 3] = r ? r.amp : 0;
		}
		gl.viewport(0, 0, canvas.width, canvas.height);
		gl.disable(gl.BLEND);
		gl.disable(gl.DEPTH_TEST);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, textTex);

		gl.useProgram(bg.p);
		common(bg.u, f);
		gl.bindVertexArray(fullVao);
		gl.drawArrays(gl.TRIANGLES, 0, 3);

		setProj(f.ex, f.ey, f.P);
		gl.useProgram(slab.p);
		common(slab.u, f);
		gl.uniformMatrix4fv(slab.u.uProj, false, proj);
		gl.bindVertexArray(slabVao);
		gl.uniform1i(slab.u.uPart, 1);
		gl.drawArrays(gl.TRIANGLE_STRIP, 4, 4);
		gl.uniform1i(slab.u.uPart, 0);
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
		gl.bindVertexArray(null);
	}

	return { gl, resize, setScene, setTextMask, render };
}
