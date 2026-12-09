/**
 * The glyph atlas: every character this sample draws, set once at startup into
 * one row of cells at the exact device-pixel cell size, white on black.
 *
 * Glyphs are not picked by brightness alone. Each cell of the picture is
 * sampled at six points (two across, three down) and each glyph's ink is
 * measured in the same six regions here; the renderer picks the glyph whose
 * ink lies where the light lies. So a lit top edge gets an underscore, a
 * slanted edge a slash, and a flat face an even fill: the forms keep crisp
 * outlines at a few characters across.
 */

export const MONO =
	'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Cascadia Mono", "Liberation Mono", "DejaVu Sans Mono", monospace';

// Index 0 is the blank. Quiet marks, a few edge marks, and only two heavy
// ones for the strongest light.
export const GLYPHS = [' ', '.', ',', ':', ';', "'", '`', '-', '_', '=', '+', '*', '#', '|', '/', '\\', '(', ')', '^', '"', '~'];

export const COLS = 2;
export const ROWS = 3;

export function makeAtlas(cw, ch) {
	const n = GLYPHS.length;
	const canvas = document.createElement('canvas');
	canvas.width = cw * n;
	canvas.height = ch;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.fillStyle = '#000';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.fillStyle = '#fff';
	// the glyph a little smaller than the cell: air between rows reads calmer
	const size = Math.max(5, Math.round(ch * 0.86));
	ctx.font = `${size}px ${MONO}`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	for (let i = 1; i < n; i++) ctx.fillText(GLYPHS[i], i * cw + cw / 2, ch / 2 + size * 0.04);

	// ink per glyph per region, regions row-major from the top left
	const data = ctx.getImageData(0, 0, canvas.width, ch).data;
	const vec = new Float32Array(n * 8);
	let max = 0;
	for (let i = 0; i < n; i++) {
		for (let ry = 0; ry < ROWS; ry++) {
			const y0 = Math.round((ry * ch) / ROWS);
			const y1 = Math.round(((ry + 1) * ch) / ROWS);
			for (let rx = 0; rx < COLS; rx++) {
				const x0 = i * cw + Math.round((rx * cw) / COLS);
				const x1 = i * cw + Math.round(((rx + 1) * cw) / COLS);
				let s = 0;
				for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += data[(y * canvas.width + x) * 4];
				const v = s / (Math.max(1, (x1 - x0) * (y1 - y0)) * 255);
				vec[i * 8 + ry * COLS + rx] = v;
				if (v > max) max = v;
			}
		}
	}
	// the densest region of any glyph is full light
	for (let k = 0; k < vec.length; k++) vec[k] /= max || 1;
	return { canvas, vec, count: n };
}
