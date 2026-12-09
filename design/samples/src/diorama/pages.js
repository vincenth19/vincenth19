// The notebook's pages as HTML. On a wide screen each section is a spread: the left
// page opens it (its title, set a third of the way down, and its note), the right page
// holds the entries, starting at the same height. On a narrow screen one page holds a
// whole section and the left page, mostly off screen, is blank.

import { projects, writing, resume, email, socials, bare, sections } from './content.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ext = (href) => (href.startsWith('http') ? ' rel="noopener" target="_blank"' : '');
const link = (l) => `<a href="${esc(l.href)}"${ext(l.href)}>${esc(l.label)}</a>`;

const title = (i) => `<h2 id="h-${sections[i].id}">${esc(sections[i].title)}</h2>`;
const note = (t) => `<p class="note">${esc(t)}</p>`;

function entry(p) {
	const yr = p.year ? ` <span class="yr">${p.year}</span>` : '';
	const links = p.links.length ? `<p class="links">${p.links.map(link).join('<span class="sep" aria-hidden="true">·</span>')}</p>` : '';
	return `<article class="entry"><h3>${esc(p.name)}${yr}</h3><p class="cap">${esc(p.caption)}</p>${links}</article>`;
}

const jobs = () =>
	`<ol class="jobs">${resume.jobs
		.map(
			(j) =>
				`<li><span class="when">${esc(j.when)}</span><span class="what"><span class="role">${esc(j.role)}</span><span class="org">${esc(j.org)}${j.where ? `, <span class="where">${esc(j.where)}</span>` : ''}</span></span></li>`,
		)
		.join('')}</ol>`;

const mail = () => `<p class="mail"><a href="${esc(email.href)}">${esc(email.text)}</a></p>`;

const socialList = () =>
	`<ul class="socials">${socials
		.map((s) => `<li><a href="${esc(s.href)}"${ext(s.href)}><span class="lbl">${esc(s.label)}</span><span class="url">${esc(bare(s.href))}</span></a></li>`)
		.join('')}</ul>`;

const soon = () =>
	`<div class="soon"><h3>${esc(writing.soon.title)}</h3><p>${esc(writing.soon.body)}</p><div class="ruled" aria-hidden="true" data-noink><i></i><i></i><i></i><i></i><i></i><i></i></div></div>`;

const open = (inner) => `<div class="open">${inner}</div>`;
const body = (inner) => `<div class="body">${inner}</div>`;

const spread = [
	[() => open(title(0)) + body(entry(projects[0])), () => body(entry(projects[1]) + entry(projects[2]))],
	[() => open(title(1) + note(writing.note)), () => body(soon())],
	[() => open(title(2) + note(resume.note)), () => body(jobs())],
	[() => open(title(3)) + body(mail()), () => body(socialList())],
];

const single = [
	() => title(0) + projects.map(entry).join(''),
	() => title(1) + note(writing.note) + soon(),
	() => title(2) + note(resume.note) + jobs(),
	() => title(3) + mail() + socialList(),
];

/** The inner HTML of section i's page on `side` ('l' or 'r') in `mode` ('spread' or 'single'). */
export function page(i, side, mode) {
	const id = sections[i].id;
	if (mode === 'spread') return `<div class="pg pg-${id}">${spread[i][side === 'l' ? 0 : 1]()}</div>`;
	if (side === 'r') return `<div class="pg pg-${id} one">${single[i]()}</div>`;
	return `<div class="pg blank"></div>`;
}
