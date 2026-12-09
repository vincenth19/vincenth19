// The journal's pages as HTML. Each section is one spread: on a wide screen a left
// page (its heading, a note and an ink plate) and a right page (the entries); on a
// narrow screen one page holds everything and the left page keeps only the plate.

import { projects, writing, resume, email, socials, bare, sections } from './content.js';
import { glyph } from './glyphs.js';
import { art } from './ink.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const ext = (href) => (href.startsWith('http') ? ' rel="noopener" target="_blank"' : '');
const link = (l) => `<a href="${esc(l.href)}"${ext(l.href)}>${esc(l.label)}</a>`;

const head = (i, note) =>
	`<header class="head"><span class="mark">${glyph(sections[i].id)}</span><h2 id="h-${sections[i].id}">${esc(sections[i].title)}</h2></header>` +
	(note ? `<p class="note">${esc(note)}</p>` : '');

function entry(p, wide) {
	const yr = p.year ? ` <span class="yr">${p.year}</span>` : '';
	const links = p.links.length ? `<p class="links">${p.links.map(link).join('<span class="dot" aria-hidden="true"> · </span>')}</p>` : '';
	return (
		`<article class="entry${wide ? ' wide' : ''}">` +
		`<div class="art">${art[p.key]()}</div>` +
		`<div class="txt"><h3>${esc(p.name)}${yr}</h3><p class="cap">${esc(p.caption)}</p>${links}</div>` +
		`</article>`
	);
}

const plate = (key) => `<div class="plate">${art[key]()}</div>`;

const jobs = () =>
	`<ol class="jobs">${resume.jobs
		.map(
			(j) =>
				`<li><span class="when">${esc(j.when)}</span><span class="what"><span class="role">${esc(j.role)}</span><span class="org">${esc(j.org)}${j.where ? ` · <span class="where">${esc(j.where)}</span>` : ''}</span></span></li>`,
		)
		.join('')}</ol>`;

const mail = () => `<p class="mail"><a href="${esc(email.href)}">${esc(email.text)}</a></p>`;

const socialList = () =>
	`<ul class="socials">${socials
		.map((s) => `<li><a href="${esc(s.href)}"${ext(s.href)}><span class="lbl">${esc(s.label)}</span><span class="url">${esc(bare(s.href))}</span></a></li>`)
		.join('')}</ul>`;

const soon = () =>
	`<div class="soon"><h3>${esc(writing.soon.title)}</h3><p>${esc(writing.soon.body)}</p><div class="ruled" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div></div>`;

const folio = (i) => `<span class="folio" aria-hidden="true">${glyph(sections[i].id)}</span>`;
// the small curled arrow in an outer corner: this page can be turned
const curl = (i, side) =>
	(side === 'r' ? i < sections.length - 1 : i > 0) ? `<span class="curl ${side}" aria-hidden="true"></span>` : '';

const spread = [
	// Projects
	[() => head(0) + entry(projects[0], true), () => entry(projects[1]) + entry(projects[2])],
	// Writing
	[() => head(1, writing.note) + plate('writing'), () => soon()],
	// Resume
	[() => head(2, resume.note) + plate('resume'), () => jobs()],
	// Contact
	[() => head(3) + `<div class="stack">${plate('contact')}${mail()}</div>`, () => socialList()],
];

const single = [
	() => head(0) + projects.map((p) => entry(p)).join(''),
	() => head(1, writing.note) + plate('writing') + soon(),
	() => head(2, resume.note) + jobs(),
	() => head(3) + mail() + socialList(),
];
const singleLeft = ['superspace', 'writing', 'resume', 'contact'];

const cache = new Map();

/**
 * The inner HTML of section i's page on `side` ('l' or 'r') for `mode` ('spread' or 'single').
 * In single mode the left page is only a drawing (it is mostly off screen).
 */
export function page(i, side, mode) {
	const k = `${mode}${side}${i}`;
	let html = cache.get(k);
	if (html) return html;
	if (mode === 'spread') html = `<div class="pg pg-${sections[i].id}">${spread[i][side === 'l' ? 0 : 1]()}</div>${folio(i)}${curl(i, side)}`;
	else if (side === 'r') html = `<div class="pg pg-${sections[i].id} one">${single[i]()}</div>${folio(i)}${curl(i, 'r')}`;
	else html = `<div class="pg pg-left" aria-hidden="true">${plate(singleLeft[i])}</div>`;
	cache.set(k, html);
	return html;
}

/** Whether the left page carries words in this mode (else it is decoration, hidden from screen readers). */
export const leftHasWords = (mode) => mode === 'spread';
