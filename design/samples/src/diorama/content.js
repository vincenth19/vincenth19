// Every word, date and link here is copied from the site's content files:
// content/site.ts, content/projects.ts, content/resume.ts, content/superspace.ts.
// Nothing is added. (Basilica has no year and no link in projects.ts, so none.)

export const name = 'Vincent Haryadi';

// The first command of site.tagline, as it reads on the site.
export const line = 'Build full-stack web and mobile apps.';

export const projects = [
	{
		key: 'superspace',
		name: 'Super Space',
		year: 2026,
		caption: 'Spotlight for Omarchy that gets what you mean.',
		// superspace.ts: repo + ui.github
		links: [{ label: 'View on GitHub', href: 'https://github.com/vincenth19/omarchy-super-space' }],
	},
	{
		key: 'basilica',
		name: 'Basilica',
		caption: 'A theme for the Omarchy desktop.',
		links: [],
	},
	{
		key: 'covid',
		name: 'CovidTracker',
		year: 2021,
		caption: 'COVID-19 numbers for Indonesia, made readable.',
		links: [
			{ label: 'Visit the site', href: 'https://covidtracker.pages.dev' },
			{ label: 'Source', href: 'https://github.com/vincenth19/covidtracker' },
		],
	},
];

export const writing = {
	title: 'Writing',
	note: 'Notes on building, designing and shipping software.',
	soon: {
		title: 'Coming soon',
		body: 'The first posts are still being written. This page fills up once they are ready.',
	},
};

export const resume = {
	title: 'Resume',
	note: 'Building for web and mobile since 2020, from design to deploy.',
	jobs: [
		{ when: '2024 – now', role: 'Software Engineer', org: 'Universal Edge AI', where: 'Brisbane, AU' },
		{ when: '2023', role: 'Front-end Developer Lead', org: 'IFG Life', where: 'Indonesia' },
		{ when: '2022', role: 'Project Manager', org: 'Moduit Digital Indonesia' },
		{ when: '2021 – 22', role: 'Software Engineer', org: 'Aigens Technology', where: 'Hong Kong / Indonesia' },
		{ when: '2020 – 21', role: 'Software Engineer', org: 'Dell Technologies', where: 'Malaysia' },
	],
};

export const email = { label: 'Email', href: 'mailto:me@vincenth19.com', text: 'me@vincenth19.com' };

export const socials = [
	{ label: 'GitHub', href: 'https://github.com/vincenth19' },
	{ label: 'LinkedIn', href: 'https://www.linkedin.com/in/vincenth19/' },
	{ label: 'X', href: 'https://x.com/vincenth19_' },
	{ label: 'TikTok', href: 'https://www.tiktok.com/@vincent.sprint' },
	{ label: 'Instagram', href: 'https://www.instagram.com/vincent.sprint/' },
	{ label: 'YouTube', href: 'https://www.youtube.com/@vincent.sprint' },
];

/** The address as printed under a link: the href without its scheme, www. or a trailing slash. */
export const bare = (href) => href.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');

export const sections = [
	{ id: 'projects', title: 'Projects' },
	{ id: 'writing', title: 'Writing' },
	{ id: 'resume', title: 'Resume' },
	{ id: 'contact', title: 'Contact' },
];
