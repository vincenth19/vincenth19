// The flat painted backdrop: a dusk city of towers in a few posterized tones,
// no outlines, no texture. Built as SVG for the scene's exact size, around where
// the journal stands, so the towers always frame it (on a phone they rise above it).
// Each layer is its own element so the pointer can slide them at different depths.

const C = {
	sky: '#2b0e0a',
	rings: ['#311009', '#39130b', '#44170d', '#55200f', '#6d2b12', '#9a4518'],
	sun: '#efbe63',
	far: { lit: '#682818', shade: '#4e1d11', dark: '#3a130c' },
	mid: { lit: '#7a2b1b', shade: '#40130c', roofLit: '#93402a', roofShade: '#521910', hole: '#2a0c08' },
	sill: { top: '#4a170e', edge: '#6b2414', front: '#1a0705' },
};

const r1 = (n) => Math.round(n * 10) / 10;

/** A box seen with the sun on the left: lit left part, shaded right part. */
function box(x, y, w, h, c, litFrac = 0.62) {
	const lw = r1(w * litFrac);
	return `<path fill="${c.lit}" d="M${r1(x)} ${r1(y)}h${lw}v${r1(h)}h${-lw}z"/><path fill="${c.shade}" d="M${r1(x + lw)} ${r1(y)}h${r1(w - lw)}v${r1(h)}h${r1(-(w - lw))}z"/>`;
}

/** A pointed roof over [x, x+w] from y up to tip. */
function roof(x, y, w, tip, c, litFrac = 0.62) {
	const ax = x + w * litFrac;
	return `<path fill="${c.roofLit ?? c.lit}" d="M${r1(x - w * 0.06)} ${r1(y)}L${r1(ax)} ${r1(tip)}L${r1(ax)} ${r1(y)}z"/><path fill="${c.roofShade ?? c.shade}" d="M${r1(ax)} ${r1(tip)}L${r1(x + w * 1.06)} ${r1(y)}L${r1(ax)} ${r1(y)}z"/>`;
}

/** A dome on a drum: the lit half and the shaded half meet off centre. */
function dome(cx, y, r, c) {
	const k = 0.24 * r;
	return (
		`<path fill="${c.shade}" d="M${r1(cx - r)} ${r1(y)}a${r1(r)} ${r1(r)} 0 0 1 ${r1(2 * r)} 0z"/>` +
		`<path fill="${c.roofLit ?? c.lit}" d="M${r1(cx - r)} ${r1(y)}a${r1(r)} ${r1(r)} 0 0 1 ${r1(r)} ${r1(-r)}q${r1(-k * 1.4)} ${r1(r * 0.5)} ${r1(k)} ${r1(r)}z"/>`
	);
}

/** Narrow arched slits, the only openings. */
function slits(x, y, w, n, h, colour) {
	let d = '';
	const gap = w / (n + 1);
	const sw = Math.max(2, gap * 0.28);
	for (let i = 1; i <= n; i++) {
		const sx = x + gap * i - sw / 2;
		d += `M${r1(sx)} ${r1(y + h)}v${r1(-h + sw / 2)}a${r1(sw / 2)} ${r1(sw / 2)} 0 0 1 ${r1(sw)} 0v${r1(h - sw / 2)}z`;
	}
	return `<path fill="${colour}" d="${d}"/>`;
}

/**
 * Paints the layers. g: { sw, sh, top (the journal's top edge on screen), bottom (its foot),
 * left, right (its sides), sill (y of the ledge it rests on), single }.
 * Returns the SVG markup for each layer, sized to the scene plus a margin for the slide.
 */
export function paint(g) {
	const { sw, sh, top, sill } = g;
	const m = 28; // margin each side, so a slid layer never shows its edge
	const W = sw + 2 * m;
	const H = sh + 2 * m;
	const X = (fx) => m + fx * sw;
	const Y = (y) => m + y;
	const u = Math.min(1.1, Math.max(0.44, sw / 1440));
	const horizon = Y(sill);
	const svg = (body) => `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${body}</svg>`;

	// sky: a dark field, the sun low on the left with its glow in flat rings
	const sx = X(g.single ? 0.2 : 0.135);
	const sy = Y(Math.max(36, top * 0.5));
	const sr = Math.max(17, 30 * u);
	let sky = `<rect width="${W}" height="${H}" fill="${C.sky}"/>`;
	const radii = [13, 9.4, 6.8, 4.9, 3.4, 2.15];
	for (let i = 0; i < radii.length; i++) sky += `<circle cx="${r1(sx)}" cy="${r1(sy)}" r="${r1(sr * radii[i])}" fill="${C.rings[i]}"/>`;
	sky += `<circle cx="${r1(sx)}" cy="${r1(sy)}" r="${r1(sr)}" fill="${C.sun}"/>`;

	// clouds: three long low clouds, backlit (a thin bright rim on top), drawn twice
	// side by side so the slow drift can loop
	let cl = '';
	{
		const bars = [
			[0.27, 0.42, 260, 13],
			[0.5, 0.66, 360, 11],
			[0.8, 0.3, 200, 10],
		];
		const shape = (x, y, w, h) => {
			// a flat base with two soft humps
			const r = h / 2;
			let d = `M${r1(x + r)} ${r1(y + h)}a${r1(r)} ${r1(r)} 0 0 1 0 ${r1(-h)}`;
			d += `H${r1(x + w * 0.2)}a${r1(h * 0.95)} ${r1(h * 0.95)} 0 0 1 ${r1(w * 0.2)} ${r1(-h * 0.1)}`;
			d += `a${r1(h * 0.7)} ${r1(h * 0.7)} 0 0 1 ${r1(w * 0.14)} ${r1(h * 0.1)}`;
			d += `H${r1(x + w - r)}a${r1(r)} ${r1(r)} 0 0 1 0 ${r1(h)}z`;
			return d;
		};
		let rim = '';
		let body = '';
		for (const [fx, fy, w, h] of bars) {
			const ww = w * u;
			const hh = Math.max(6, h * u);
			const y = Y(Math.max(16, top * fy));
			for (const k of [0, 1]) {
				const x = m + fx * sw + k * sw;
				rim += shape(x, y - 1.6, ww, hh);
				body += shape(x, y, ww, hh);
			}
		}
		cl = `<path fill="#8a3c17" d="${rim}"/><path fill="#3a130b" d="${body}"/>`;
	}

	// far: the great stepped tower on the right, a low line of roofs and two domes
	let far = '';
	{
		const c = C.far;
		const cx = X(g.single ? 0.78 : 0.835);
		const tipY = Y(top * (g.single ? 0.2 : 0.24));
		const baseW = 300 * u;
		const tiers = 6;
		const tierH = (horizon - tipY) / (tiers + 0.6);
		for (let i = 0; i < tiers; i++) {
			const w = baseW * (1 - i * 0.135);
			const y = horizon - tierH * (i + 1);
			far += box(cx - w / 2, y, w, tierH + 1, c, 0.58);
			if (i === tiers - 1) far += slits(cx - w / 2, y + tierH * 0.3, w, 1, tierH * 0.5, c.dark);
		}
		const topW = baseW * (1 - tiers * 0.135);
		far += roof(cx - topW / 2, horizon - tierH * tiers, topW, tipY, c, 0.58);
		// low roofs along the horizon, mostly behind the journal
		const rowY = horizon - 70 * u;
		far += `<path fill="${c.shade}" d="M0 ${r1(rowY)}h${W}V${H}H0z"/>`;
	}

	// mid: a tall spire on the left, a domed hall beside it, a short spire and an arcade on the right
	let mid = '';
	{
		const c = C.mid;
		// left spire
		const lx = X(g.single ? 0.07 : 0.06);
		const lw = 62 * u;
		const roofY = Y(top * (g.single ? 0.62 : 0.58));
		const tip = Y(top * (g.single ? 0.1 : 0.07));
		mid += box(lx - lw / 2, roofY, lw, horizon - roofY + 10, c);
		mid += roof(lx - lw / 2, roofY, lw, tip, c);
		mid += slits(lx - lw / 2, roofY + 40 * u, lw, 1, 34 * u, c.hole);
		// domed hall
		const hx = X(0.165);
		const hw = 120 * u;
		const hy = Y(top + (g.bottom - top) * 0.34);
		mid += box(hx - hw / 2, hy, hw, horizon - hy + 10, c);
		mid += box(hx - hw * 0.3, hy - 22 * u, hw * 0.6, 22 * u + 1, c);
		mid += dome(hx, hy - 22 * u, hw * 0.3, c);
		mid += slits(hx - hw / 2, hy + 26 * u, hw, 2, 30 * u, c.hole);
		// right spire
		const rx = X(g.single ? 0.95 : 0.955);
		const rw = 48 * u;
		const rRoof = Y(top * (g.single ? 0.86 : 0.8));
		const rTip = Y(top * (g.single ? 0.36 : 0.32));
		mid += box(rx - rw / 2, rRoof, rw, horizon - rRoof + 10, c);
		mid += roof(rx - rw / 2, rRoof, rw, rTip, c);
	}

	// near: the stone ledge the journal rests on
	const st = Y(sill);
	const depth = Math.max(14, 22 * u);
	const near =
		`<path fill="${C.sill.top}" d="M0 ${r1(st)}H${W}v${r1(depth)}H0z"/>` +
		`<path fill="${C.sill.edge}" d="M0 ${r1(st + depth)}H${W}v2H0z"/>` +
		`<path fill="${C.sill.front}" d="M0 ${r1(st + depth + 2)}H${W}V${H}H0z"/>`;

	const clouds = `<svg viewBox="0 0 ${W + sw} ${H}" width="${W + sw}" height="${H}" aria-hidden="true" focusable="false">${cl}</svg>`;
	return { sky: svg(sky), clouds, far: svg(far), mid: svg(mid), near: svg(near), driftWidth: sw, margin: m, sun: { x: sx - m, y: sy - m, r: sr }, sillDepth: depth };
}
