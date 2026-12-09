/**
 * The one camera that both the pixel shader and the HTML overlay use, so a
 * stone drawn in the water and the text laid on its face line up exactly.
 * Screen coordinates are CSS pixels from the top-left of the viewport.
 */
export const cam = {
	W: 1,
	H: 1,
	/** principal point: where the camera's axis meets the screen */
	cx: 0,
	cy: 0,
	/** focal length in CSS px */
	F: 1,
	/** pitch below the horizon, radians */
	th: 0,
	eye: [0, 0, 0],
	fwd: [0, 0, -1],
	up: [0, 1, 0],
};

export function setCamera(W, H, pitchDeg, fovDeg, dist, cyFrac) {
	const th = (pitchDeg * Math.PI) / 180;
	const s = Math.sin(th);
	const c = Math.cos(th);
	cam.W = W;
	cam.H = H;
	cam.th = th;
	cam.F = H / 2 / Math.tan((fovDeg * Math.PI) / 360);
	cam.cx = W / 2;
	cam.cy = H * cyFrac;
	cam.eye[0] = 0;
	cam.eye[1] = dist * s;
	cam.eye[2] = dist * c;
	cam.fwd[0] = 0;
	cam.fwd[1] = -s;
	cam.fwd[2] = -c;
	cam.up[0] = 0;
	cam.up[1] = c;
	cam.up[2] = -s;
}

/** Projects a world point; writes screen x, y to out[o], out[o + 1]; returns its depth. */
export function project(x, y, z, out, o) {
	const e = cam.eye;
	const vx = x - e[0];
	const vy = y - e[1];
	const vz = z - e[2];
	const d = vy * cam.fwd[1] + vz * cam.fwd[2];
	out[o] = cam.cx + (cam.F * vx) / d;
	out[o + 1] = cam.cy - (cam.F * (vy * cam.up[1] + vz * cam.up[2])) / d;
	return d;
}

/** Depth of a world point along the camera axis. */
export function depth(y, z) {
	return (y - cam.eye[1]) * cam.fwd[1] + (z - cam.eye[2]) * cam.fwd[2];
}

/** The unit view ray through a screen point. */
export function rayDir(sx, sy, out) {
	const a = (sx - cam.cx) / cam.F;
	const b = (sy - cam.cy) / cam.F;
	const x = a;
	const y = cam.fwd[1] - cam.up[1] * b;
	const z = cam.fwd[2] - cam.up[2] * b;
	const l = Math.sqrt(x * x + y * y + z * z);
	out[0] = x / l;
	out[1] = y / l;
	out[2] = z / l;
	return out;
}

/** Where the view ray through a screen point meets the water (y = 0). Returns the ray length. */
export function ground(sx, sy, out, maxT = 1e3) {
	rayDir(sx, sy, out);
	const t = Math.min(maxT, -cam.eye[1] / Math.min(out[1], -1e-4));
	out[0] = cam.eye[0] + out[0] * t;
	out[2] = cam.eye[2] + out[2] * t;
	out[1] = 0;
	return t;
}

/** The world point at a screen point and a given depth along the axis. */
export function atDepth(sx, sy, d, out) {
	const a = (sx - cam.cx) / cam.F;
	const b = (sy - cam.cy) / cam.F;
	out[0] = cam.eye[0] + d * a;
	out[1] = cam.eye[1] + d * (cam.fwd[1] - cam.up[1] * b);
	out[2] = cam.eye[2] + d * (cam.fwd[2] - cam.up[2] * b);
	return out;
}

/**
 * Rotation Ry(yaw) · Rx(pitch) · Rz(roll) as a column-major mat3: column k is
 * the stone's local axis k in world space.
 */
export function setRot(m, yaw, pitch, roll) {
	const ca = Math.cos(yaw);
	const sa = Math.sin(yaw);
	const cb = Math.cos(pitch);
	const sb = Math.sin(pitch);
	const cg = Math.cos(roll);
	const sg = Math.sin(roll);
	m[0] = ca * cg + sa * sb * sg;
	m[1] = cb * sg;
	m[2] = -sa * cg + ca * sb * sg;
	m[3] = -ca * sg + sa * sb * cg;
	m[4] = cb * cg;
	m[5] = sa * sg + ca * sb * cg;
	m[6] = sa * cb;
	m[7] = -sb;
	m[8] = ca * cb;
}

/**
 * A CSS matrix3d that maps a w × h element (transform-origin 0 0) onto the
 * screen quad q = [TL, TR, BR, BL] (x, y pairs): the square-to-quad homography.
 */
export function quadMatrix(q, w, h) {
	const x0 = q[0];
	const y0 = q[1];
	const x1 = q[2];
	const y1 = q[3];
	const x2 = q[4];
	const y2 = q[5];
	const x3 = q[6];
	const y3 = q[7];
	const dx1 = x1 - x2;
	const dx2 = x3 - x2;
	const dx3 = x0 - x1 + x2 - x3;
	const dy1 = y1 - y2;
	const dy2 = y3 - y2;
	const dy3 = y0 - y1 + y2 - y3;
	let g = 0;
	let k = 0;
	const den = dx1 * dy2 - dx2 * dy1;
	if (Math.abs(den) > 1e-9) {
		g = (dx3 * dy2 - dx2 * dy3) / den;
		k = (dx1 * dy3 - dx3 * dy1) / den;
	}
	const a = x1 - x0 + g * x1;
	const b = x3 - x0 + k * x3;
	const d = y1 - y0 + g * y1;
	const e = y3 - y0 + k * y3;
	return (
		'matrix3d(' +
		f(a / w) + ',' + f(d / w) + ',0,' + f(g / w) + ',' +
		f(b / h) + ',' + f(e / h) + ',0,' + f(k / h) + ',' +
		'0,0,1,0,' +
		f(x0) + ',' + f(y0) + ',0,1)'
	);
}

const f = (v) => (Math.abs(v) < 1e-9 ? '0' : v.toPrecision(7));

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const smooth = (a, b, v) => {
	const t = clamp((v - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
