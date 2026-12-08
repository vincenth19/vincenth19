/**
 * The glyph atlas: every character this sample draws, set once at startup into
 * one row of cells at the exact device-pixel cell size, white on black. The
 * light ramp is not trusted to a hand-sorted string: each glyph's ink is
 * measured here and the lookup maps light to the glyph whose ink matches.
 */

export const MONO =
	'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Cascadia Mono", "Liberation Mono", "DejaVu Sans Mono", monospace';

// Index 0 is the blank. The ramp leans on quiet marks; heavy ones are kept
// for the few cells where the light is strongest.
const RAMP = [' ', '.', ':', '-', '=', '+', '*', '#', '@'];
const EDGES = ['-', '/', '|', '\\'];

export function makeAtlas(cw, ch) {
	const chars = [...RAMP, ...EDGES];
	const canvas = document.createElement('canvas');
	canvas.width = cw * chars.length;
	canvas.height = ch;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.fillStyle = '#000';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.fillStyle = '#fff';
	// the glyph a little smaller than the cell: air between rows reads calmer
	const size = Math.max(5, Math.round(ch * 0.84));
	ctx.font = `${size}px ${MONO}`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	for (let i = 1; i < chars.length; i++) {
		ctx.fillText(chars[i], i * cw + cw / 2, ch / 2 + size * 0.04);
	}

	// measured ink per ramp glyph
	const data = ctx.getImageData(0, 0, canvas.width, ch).data;
	const ink = RAMP.map((_, i) => {
		let s = 0;
		for (let y = 0; y < ch; y++) {
			for (let x = i * cw; x < (i + 1) * cw; x++) s += data[(y * canvas.width + x) * 4];
		}
		return s / (cw * ch * 255);
	});
	const order = RAMP.map((_, i) => i).sort((a, b) => ink[a] - ink[b]);
	const max = ink[order[order.length - 1]];

	// light 0..47 -> the glyph whose ink is nearest (light is perceptual already)
	const lut = new Int32Array(48);
	for (let k = 0; k < 48; k++) {
		const want = (k / 47) ** 1.35 * max;
		let best = 0;
		let bestD = Infinity;
		for (const i of order) {
			const d = Math.abs(ink[i] - want);
			if (d < bestD) {
				bestD = d;
				best = i;
			}
		}
		lut[k] = best;
	}
	const edges = new Int32Array(EDGES.map((_, i) => RAMP.length + i));
	return { canvas, lut, edges, count: chars.length };
}
