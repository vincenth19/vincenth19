// The flat picture between the bars: a still sea at blue hour, in four flat tones.
// A sky, a pale strip of last light on the horizon, one long low headland and a far
// island, and the sea in two bands. No outlines, no texture: the book is the only
// thing in the frame with depth. Three layers so it can slide a little behind the book.

const SKY = '#263342';
const HAZE = '#364453';
const LAND = '#18212b';
const SEA = '#1f2a36';
const SEA_NEAR = '#1b2530';

const M = 40; // overscan, for the parallax

/** SVG markup for the three layers of a band `w` x `h` (CSS px). */
export function picture(w, h, single) {
	const W = w + 2 * M;
	const H = h + 2 * M;
	const hz = M + Math.round(h * (single ? 0.64 : 0.57)); // the horizon
	const svg = (body) => `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true" focusable="false">${body}</svg>`;

	const sky = svg(`<rect width="${W}" height="${hz}" fill="${SKY}"/><rect y="${hz - Math.round(h * 0.085)}" width="${W}" height="${Math.round(h * 0.085)}" fill="${HAZE}"/>`);

	// a long, low headland coming in from the left, and an island far out on the right
	const hh = Math.max(10, Math.round(h * 0.052));
	const x0 = 0;
	const x1 = Math.round(W * (single ? 0.5 : 0.27));
	const land =
		svg(
			`<path fill="${LAND}" d="M${x0} ${hz} L${x0} ${hz - hh} C${Math.round(x1 * 0.35)} ${hz - hh * 1.06} ${Math.round(x1 * 0.62)} ${hz - hh * 0.62} ${Math.round(x1 * 0.8)} ${hz - hh * 0.3} C${Math.round(x1 * 0.9)} ${hz - hh * 0.14} ${x1} ${hz - hh * 0.05} ${x1 + 40} ${hz} Z"/>` +
				(single
					? ''
					: `<path fill="${LAND}" d="M${Math.round(W * 0.84)} ${hz} C${Math.round(W * 0.855)} ${hz - hh * 0.36} ${Math.round(W * 0.885)} ${hz - hh * 0.4} ${Math.round(W * 0.905)} ${hz} Z"/>`),
		);

	// on a phone only a thin strip of the band shows beside the page, so the sea stays one
	// tone there: the darker near band would melt into the bar and hide where the band ends
	const near = hz + Math.round((H - hz) * 0.42);
	const sea = svg(`<rect y="${hz}" width="${W}" height="${H - hz}" fill="${SEA}"/>` + (single ? '' : `<rect y="${near}" width="${W}" height="${H - near}" fill="${SEA_NEAR}"/>`));

	return { sky, land, sea, margin: M };
}
