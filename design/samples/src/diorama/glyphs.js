// Invented glyphs, one per section and one per project, drawn as a few strokes
// on a 24-unit grid (the round pins in the bottom bar, the marks in the journal).

export const glyphs = {
	// a pointed tower: things built
	projects: 'M7.5 19V10.5L12 5.5l4.5 5V19M4.5 19h15M12 12.5v2.5',
	// a quill stroke with its dot: writing
	writing: 'M7 18.5c1.5-5 5.5-7.5 9.5-12.5M7 18.5h6.5M16.8 12.2h.01',
	// steps, climbing: the years
	resume: 'M5 18.5h4.5v-4.5h4.5V9.5h4.5V5',
	// two marks facing, a line between: a message
	contact: 'M7 7c3 2.5 3 7.5 0 10M17 7c-3 2.5-3 7.5 0 10M10.5 12h3',
	// projects
	superspace: 'M12 4.5v4M12 15.5v4M4.5 12h4M15.5 12h4M12 10.2a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 1 1 0-3.6',
	basilica: 'M6.5 19v-7a5.5 5.5 0 0 1 11 0v7M4.5 19h15M12 6.5V4M10 19v-4.5h4V19',
	covid: 'M4.5 15c2.5-3 5-3 7.5 0s5 3 7.5 0M8 10.5V6.5M12 10V4.5M16 10.5V8',
};

/** The glyph as an inline SVG (decorative: the button or heading carries the words). */
export function glyph(key, cls = '') {
	return `<svg class="g ${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${glyphs[key]}"/></svg>`;
}
