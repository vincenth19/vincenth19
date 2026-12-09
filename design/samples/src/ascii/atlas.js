/**
 * The glyph atlas: every character this sample draws, set once at startup into
 * one row of cells at the exact device-pixel cell size, white on black.
 *
 * Each cell of the picture is sampled at six points (two across, three down)
 * and each glyph's ink is measured in the same six regions here. A cell the
 * form fills is shaded with a fill by its light; a cell its outline crosses
 * gets the outline mark whose ink lies where the form does: an underscore
 * along a top edge, a slash along a slanted one. So the forms keep crisp
 * silhouettes at a few characters across, and their faces stay even.
 */

export const MONO =
	'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Cascadia Mono", "Liberation Mono", "DejaVu Sans Mono", monospace';

// Index 0 is the blank. The fills, quiet marks up to one heavy one, shade the
// faces by their light; the outline marks only ever draw a silhouette.
export const GLYPHS = [' ', '.', ':', '=', '#', '-', ',', "'", '`', '_', '|', '/', '\\'];
export const FILLS = 5; // the first five are the fills, in order of ink
// the marks a silhouette may take: the outline marks, and the dot and the dash
const OUTLINE = new Set(['.', '-', ',', "'", '`', '_', '|', '/', '\\']);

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
			}
		}
	}
	// per glyph: where its ink lies, its own densest region as 1 (the outline
	// marks are matched by shape alone); a fill's ink over the whole cell, the
	// densest fill as 1 (the ramp the faces are shaded by); and whether it may
	// draw a silhouette
	let top = 0;
	for (let i = 0; i < n; i++) {
		let mx = 0;
		let sum = 0;
		for (let k = 0; k < 6; k++) {
			mx = Math.max(mx, vec[i * 8 + k]);
			sum += vec[i * 8 + k];
		}
		for (let k = 0; k < 6; k++) vec[i * 8 + k] /= mx || 1;
		vec[i * 8 + 6] = sum;
		if (i < FILLS && sum > top) top = sum;
		vec[i * 8 + 7] = OUTLINE.has(GLYPHS[i]) ? 1 : 0;
	}
	for (let i = 0; i < n; i++) vec[i * 8 + 6] /= top || 1;
	return { canvas, vec, count: n };
}
