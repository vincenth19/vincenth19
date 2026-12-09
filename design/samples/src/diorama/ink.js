// A canvas copy of one HTML page, for the moment it is in the air: every word drawn
// where the browser itself set it (measured with Ranges), in the same face, size and
// colour, with the underlines and hairline rules the page has. Ink only, on a clear
// ground: the paper under it is the shader's. Drawn for a turn, never shown at rest.

const range = document.createRange();
const WORD = /\S+/g;

function fontOf(cs) {
	return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
}

/** Draws page element `el` into `canvas` at `dpr`. Returns false if the page has no ink. */
export function drawInk(el, canvas, dpr) {
	const W = el.offsetWidth;
	const H = el.offsetHeight;
	const cw = Math.max(1, Math.round(W * dpr));
	const ch = Math.max(1, Math.round(H * dpr));
	if (canvas.width !== cw) canvas.width = cw;
	if (canvas.height !== ch) canvas.height = ch;
	const ctx = canvas.getContext('2d');
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, cw, ch);
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.textBaseline = 'alphabetic';
	ctx.textAlign = 'left';
	if ('fontKerning' in ctx) ctx.fontKerning = 'normal';
	const base = el.getBoundingClientRect();
	const ox = base.left;
	const oy = base.top;
	// a page that scrolls (a small phone) is copied as it is scrolled, inside its box
	const box = el.querySelector('.pg');
	if (box) {
		const b = box.getBoundingClientRect();
		ctx.save();
		ctx.beginPath();
		ctx.rect(b.left - ox, b.top - oy, b.width, b.height);
		ctx.clip();
	}
	let ink = false;
	const asc = new Map();
	const ascent = (font) => {
		let a = asc.get(font);
		if (a == null) {
			ctx.font = font;
			const m = ctx.measureText('Hxg');
			a = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent;
			asc.set(font, a);
		}
		return a;
	};

	// hairline rules and underlines
	for (const e of el.querySelectorAll('*')) {
		const cs = getComputedStyle(e);
		for (const side of ['Top', 'Bottom']) {
			const w = parseFloat(cs[`border${side}Width`]);
			if (w > 0 && cs[`border${side}Style`] !== 'none') {
				const r = e.getBoundingClientRect();
				ctx.fillStyle = cs[`border${side}Color`];
				ctx.fillRect(r.left - ox, (side === 'Top' ? r.top : r.bottom - w) - oy, r.width, w);
				ink = true;
			}
		}
		if (cs.textDecorationLine.includes('underline')) {
			const font = fontOf(cs);
			const a = ascent(font);
			const off = parseFloat(cs.textUnderlineOffset) || 0;
			const th = parseFloat(cs.textDecorationThickness) || 1;
			ctx.fillStyle = cs.textDecorationColor;
			range.selectNodeContents(e);
			for (const r of range.getClientRects()) {
				if (r.width < 1) continue;
				ctx.fillRect(r.left - ox, r.top - oy + a + off, r.width, th);
				ink = true;
			}
		}
	}

	// the words
	const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	for (let n = walk.nextNode(); n; n = walk.nextNode()) {
		const parent = n.parentElement;
		if (!parent || parent.closest('[data-noink]')) continue;
		const text = n.data;
		if (!/\S/.test(text)) continue;
		const cs = getComputedStyle(parent);
		const font = fontOf(cs);
		ctx.font = font;
		ctx.fillStyle = cs.color;
		if ('letterSpacing' in ctx) ctx.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
		const a = ascent(font);
		WORD.lastIndex = 0;
		for (let m = WORD.exec(text); m; m = WORD.exec(text)) {
			range.setStart(n, m.index);
			range.setEnd(n, m.index + m[0].length);
			const rects = range.getClientRects();
			if (rects.length === 1) {
				const r = rects[0];
				ctx.fillText(m[0], r.left - ox, r.top - oy + a);
			} else {
				// a word broken across lines: letter by letter
				for (let i = 0; i < m[0].length; i++) {
					range.setStart(n, m.index + i);
					range.setEnd(n, m.index + i + 1);
					const r = range.getBoundingClientRect();
					if (r.width || r.height) ctx.fillText(m[0][i], r.left - ox, r.top - oy + a);
				}
			}
			ink = true;
		}
	}
	if (box) ctx.restore();
	return ink;
}
