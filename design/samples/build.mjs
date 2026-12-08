/**
 * Builds each sample into one HTML file that opens by double-click (file://),
 * with no network: src/<slug>/main.js is bundled (three.js and all) into a
 * classic script and put inline where src/<slug>/index.html says
 * <!-- bundle -->. Writes <slug>.html next to this file.
 *
 *   bun build.mjs            every sample
 *   bun build.mjs drip ascii only those
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const here = import.meta.dirname;
const src = path.join(here, 'src');
const wanted = process.argv.slice(2);
const slugs = (await readdir(src, { withFileTypes: true }))
	.filter((d) => d.isDirectory())
	.map((d) => d.name)
	.filter((s) => wanted.length === 0 || wanted.includes(s));

for (const slug of slugs) {
	const dir = path.join(src, slug);
	const out = await Bun.build({
		entrypoints: [path.join(dir, 'main.js')],
		format: 'iife',
		minify: true,
		target: 'browser',
	});
	if (!out.success) {
		for (const log of out.logs) console.error(log);
		process.exitCode = 1;
		continue;
	}
	const js = (await out.outputs[0].text()).replaceAll('</script', '<\\/script');
	const html = await readFile(path.join(dir, 'index.html'), 'utf8');
	if (!html.includes('<!-- bundle -->')) {
		console.error(`${slug}: index.html has no <!-- bundle --> marker`);
		process.exitCode = 1;
		continue;
	}
	const page = html.replace('<!-- bundle -->', () => `<script>${js}</script>`);
	await writeFile(path.join(here, `${slug}.html`), page);
	console.log(`${slug}.html  ${(page.length / 1024).toFixed(0)} KB`);
}
