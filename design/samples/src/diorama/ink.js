// Small ink drawings for the journal, in the manner of the Chants of Sennaar
// notebook: solid ink silhouettes, paper cut out of them, fine radiating lines.
// Each is an inline SVG on a 200 x 150 grid; ink is currentColor, paper is var(--paper).

function rng(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
const f = (n) => Math.round(n * 10) / 10;

/** Fine lines radiating from (cx, cy), between angles a0..a1 (degrees, 0 = right, -90 = up). */
function rays(cx, cy, r0, rMin, rMax, count, a0, a1, seed) {
	const r = rng(seed);
	let d = '';
	for (let i = 0; i < count; i++) {
		const t = count === 1 ? 0.5 : i / (count - 1);
		const a = ((a0 + (a1 - a0) * t + (r() - 0.5) * 2.2) * Math.PI) / 180;
		const s = r0 + r() * 3;
		const e = rMin + (rMax - rMin) * (0.35 + 0.65 * r() * r());
		d += `M${f(cx + Math.cos(a) * s)} ${f(cy + Math.sin(a) * s)}L${f(cx + Math.cos(a) * e)} ${f(cy + Math.sin(a) * e)}`;
	}
	return `<path class="ray" d="${d}"/>`;
}

/** A low island: a lumpy hump standing on the waterline y. */
function island(cx, y, w, h, seed) {
	const r = rng(seed);
	const n = 7;
	let d = `M${f(cx - w / 2)} ${y}`;
	for (let i = 1; i < n; i++) {
		const t = i / n;
		const hump = Math.sin(t * Math.PI) ** 0.7;
		d += `L${f(cx - w / 2 + w * t)} ${f(y - h * hump * (0.75 + r() * 0.4))}`;
	}
	return `<path class="ink" d="${d}L${f(cx + w / 2)} ${y}Z"/>`;
}

/** Short broken strokes for water or ground. */
function strokes(x0, x1, y, rows, gap, seed) {
	const r = rng(seed);
	let d = '';
	for (let j = 0; j < rows; j++) {
		let x = x0 + r() * 10 + j * 6;
		const yy = y + j * gap;
		while (x < x1 - 8) {
			const len = 8 + r() * 18;
			d += `M${f(x)} ${yy}h${f(Math.min(len, x1 - x))}`;
			x += len + 5 + r() * 9;
		}
	}
	return `<path class="line thin" d="${d}"/>`;
}

const wrap = (body, label = '') =>
	`<svg class="ink-art" viewBox="0 0 200 150" aria-hidden="true" focusable="false"${label}>${body}</svg>`;

export const art = {
	// Super Space: a lantern throwing light
	superspace: () =>
		wrap(
			rays(100, 76, 30, 44, 72, 70, -78, 258, 11) +
				`<circle class="line" cx="100" cy="35" r="4"/>` +
				`<path class="ink" d="M96 43h8v4h-8zM92 47h16l6 6H86zM86 53h28v42a3 3 0 0 1-3 3H89a3 3 0 0 1-3-3z"/>` +
				`<path class="paper" d="M91 58h18v34H91z"/>` +
				`<path class="ink" d="M100 63c4.5 6 6.5 9.5 6.5 13.5a6.5 6.5 0 0 1-13 0c0-4 2-7.5 6.5-13.5z"/>` +
				`<path class="paper" d="M100 72c1.6 2.4 2.4 4 2.4 5.6a2.4 2.4 0 0 1-4.8 0c0-1.6.8-3.2 2.4-5.6z"/>` +
				`<path class="ink" d="M84 98h32l-4 6H88z"/>` +
				strokes(52, 148, 122, 2, 6, 5),
		),

	// Basilica: a dome between two pointed towers, light on the top
	basilica: () =>
		wrap(
			rays(100, 34, 8, 26, 58, 44, -172, -8, 23) +
				`<path class="ink" d="M97 36h6v6h-6zM100 27l2 9h-4zM80 62a20 20 0 0 1 40 0zM80 62h40v16H80zM66 78h68v50H66zM46 70h16v58H46zM138 70h16v58h-16zM44 70l10-24 10 24zM136 70l10-24 10 24z"/>` +
				`<path class="paper" d="M92 128v-17a8 8 0 0 1 16 0v17zM74 104v-9a3 3 0 0 1 6 0v9zM120 104v-9a3 3 0 0 1 6 0v9zM52.5 96v-10a1.5 1.5 0 0 1 3 0v10zM144.5 96v-10a1.5 1.5 0 0 1 3 0v10zM86 74v-6a2 2 0 0 1 4 0v6zM110 74v-6a2 2 0 0 1 4 0v6zM98 74v-6a2 2 0 0 1 4 0v6z"/>` +
				`<path class="line" d="M28 128h144"/>` +
				strokes(36, 164, 134, 2, 5, 9),
		),

	// CovidTracker: islands, each with a marker over it
	covid: () =>
		wrap(
			`<path class="line thin" d="M44 113V62M84 111V46M118 112V70M156 113V54"/>` +
			`<circle class="ink" cx="44" cy="60" r="3.4"/><circle class="ink" cx="84" cy="44" r="3.4"/><circle class="ink" cx="118" cy="68" r="3.4"/><circle class="ink" cx="156" cy="52" r="3.4"/>` +
				`<path class="line thin" d="M44 60h10M84 44h10M118 68h10M156 52h10"/>` +
				island(46, 116, 40, 11, 3) +
				island(86, 116, 26, 8, 7) +
				island(120, 116, 30, 9, 13) +
				island(158, 116, 46, 12, 17) +
				`<path class="line" d="M22 116h156"/>` +
				strokes(26, 176, 123, 3, 5.5, 31),
		),

	// Writing: an inkwell and its quill
	writing: () =>
		wrap(
			rays(112, 58, 14, 30, 64, 46, -160, -10, 41) +
				`<path class="ink" d="M76 128c-5-13-1-25 9-30h30c10 5 14 17 9 30zM88 90h24v8H88zM85 86h30v4H85z"/>` +
				`<path class="paper-line" d="M83 120c-2-7 0-13 4-17"/>` +
				`<path class="line" d="M106 90C116 66 130 42 150 18"/>` +
				`<path class="ink" d="M118 64c4-16 14-34 32-46c-2 14-9 32-22 46c-3 3-7 3-10 0z"/>` +
				`<path class="paper-line" d="M124 58l14-6M127 50l15-8M131 42l14-9M136 34l11-8M141 27l7-5"/>` +
				`<path class="line" d="M40 128h120"/>` +
				strokes(48, 152, 134, 2, 5, 43),
		),

	// Resume: a stepped tower, climbed one tier at a time
	resume: () =>
		wrap(
			rays(100, 40, 10, 24, 52, 40, -170, -10, 53) +
				`<path class="ink" d="M45 128h110v-14H45zM56 112h88V98H56zM67 96h66V82H67zM78 80h44V66H78zM88 64h24V50H88zM94 48h12l-6-9z"/>` +
				`<path class="paper" d="M98 128v-12h4v12zM98 112v-12h4v12zM98 96v-12h4v12zM98 80v-12h4v12z"/>` +
				`<path class="line" d="M28 128h144"/>` +
				strokes(34, 166, 134, 2, 5, 59),
		),

	// Contact: a sealed letter
	contact: () =>
		wrap(
			rays(100, 84, 16, 40, 66, 56, -180, 0, 61) +
				`<g transform="rotate(-5 100 82)">` +
				`<path class="paper edge" d="M54 52h92v62H54z"/>` +
				`<path class="line" d="M54 52l46 34 46-34M54 114l32-26M146 114l-32-26"/>` +
				`<circle class="ink" cx="100" cy="86" r="11.5"/>` +
				`<path class="paper-line" d="M95.5 80.5c2.2 1.8 2.2 9.2 0 11M104.5 80.5c-2.2 1.8-2.2 9.2 0 11M98.5 86h3"/>` +
				`</g>` +
				strokes(40, 160, 130, 2, 5, 67),
		),
};
