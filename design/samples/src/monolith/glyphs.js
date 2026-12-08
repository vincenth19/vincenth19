/**
 * The four carved symbols, one per face, as SVG path data in a 100 x 100 box.
 * The same paths are cut into the stone (as a height map, see atlas()) and
 * drawn next to each section's heading, so the text and the face match.
 */
export const GLYPHS = [
	// Projects: a made thing, a cube.
	'M50 10 L86 30.5 L86 71.5 L50 92 L14 71.5 L14 30.5 Z M14 30.5 L50 51 L86 30.5 M50 51 L50 92',
	// Writing: a pen nib, its slit and breather hole.
	'M31 12 H69 V34 C69 52 59 66 50 91 C41 66 31 52 31 34 Z M50 90 V60 M55.5 54 A5.5 5.5 0 1 0 44.5 54 A5.5 5.5 0 1 0 55.5 54',
	// Resume: steps.
	'M12 88 H34 V66 H56 V44 H78 V22 H90',
	// Contact: a voice spreading out.
	'M57 50 A7 7 0 1 0 43 50 A7 7 0 1 0 57 50 M73 50 A23 23 0 1 0 27 50 A23 23 0 1 0 73 50 M89 50 A39 39 0 1 0 11 50 A39 39 0 1 0 89 50',
];

/**
 * A 512 x 512 height map, one 256 px tile per face (face i at column i & 1,
 * row i >> 1): white where the chisel went deepest, a soft V across each cut.
 */
export function atlas() {
	const c = document.createElement('canvas');
	c.width = c.height = 512;
	const x = c.getContext('2d');
	x.fillStyle = '#000';
	x.fillRect(0, 0, 512, 512);
	x.strokeStyle = '#fff';
	x.lineCap = 'round';
	x.lineJoin = 'round';
	const s = 2.1;
	GLYPHS.forEach((d, i) => {
		const path = new Path2D(d);
		x.setTransform(s, 0, 0, s, (i & 1) * 256 + 128 - 50 * s, (i >> 1) * 256 + 128 - 50 * s);
		// wide and faint, then narrow and full: a V-shaped groove
		for (const [w, a] of [
			[12, 0.18],
			[8.5, 0.38],
			[5.5, 0.7],
			[3, 1],
		]) {
			x.globalAlpha = a;
			x.lineWidth = w;
			x.stroke(path);
		}
	});
	return c;
}

/** The same symbol as an inline SVG for a heading. */
export function glyphSvg(i) {
	return `<svg class="glyph" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><path d="${GLYPHS[i]}"/></svg>`;
}
