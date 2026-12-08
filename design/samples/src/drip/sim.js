/**
 * The pour, in slab-local CSS px (origin at the slab's top-left, y down).
 * Not a fluid solver: a few streams fall from above and land on the top edge,
 * where a film spreads to both ends; beads ride the film to the corners, run
 * down the sides with a stick-slip pace, gather into a drop under each bottom
 * corner, and that drop sags, necks and falls. Everything is a tapered capsule
 * handed to the renderer; nothing is allocated after start.
 */
const G = 540; // gravity, px/s², slower than life on purpose

function rand(a, b) {
	return a + Math.random() * (b - a);
}

export function createSim() {
	let W = 600;
	let H = 400;
	let c = 5;
	let top = -300;
	let bottom = 700;
	let phone = false;
	let t = 0;
	let boost = 0;

	const streams = [0, 1].map((i) => ({
		u: 0.5,
		w: 1,
		main: true,
		// each pour comes and goes: [on min, on max, off min, off max] in seconds
		pulse: i === 0 ? [9, 13, 8, 13] : [18, 26, 3, 6],
		poured: 0,
		enabled: true,
		on: false,
		landed: false,
		stopping: false,
		head: 0,
		headV: 0,
		tail: 0,
		tailV: 0,
		timer: 0,
		grow: 0,
		impact: 0,
		spawn: 0,
		ph: Math.random() * 6.283,
	}));
	const beads = Array.from({ length: 14 }, () => ({
		live: false,
		mode: 0, // 0 film, 1 side
		side: 0, // 0 left, 1 right
		src: 0,
		x: 0,
		y: 0,
		v: 0,
		r: 0,
		ph: 0,
		vol: 0,
	}));
	const drops = Array.from({ length: 8 }, () => ({ live: false, x: 0, y: 0, vy: 0, r: 0 }));
	const pend = [0, 1].map(() => ({ on: false, fill: 0, st: 0, vy: 0, stretching: false, ph: Math.random() * 6.283 }));
	const trail = [0, 0];
	// short tongues the film lets down over the front edge (kept inside the top margin)
	const TONGUES_DESK = [0.05, 0.23, 0.41, 0.57, 0.78, 0.935];
	const TONGUES_PHONE = [0.09, 0.36, 0.6, 0.86];
	let lip = 40; // how far a drip may hang over the face before it reaches the text
	const tongues = Array.from({ length: 6 }, (_, i) => ({
		on: false,
		u: 0,
		ph: Math.random() * 6.283,
		sp: rand(0.03, 0.06),
		min: [0.35, 0.55, 0.2, 0.7, 0.4, 0.3][i],
		span: [0.45, 0.4, 0.3, 0.3, 0.5, 0.45][i],
		r: rand(1.15, 1.4),
	}));

	const filmY = () => -0.4 * c;
	const sideX = (s) => (s === 0 ? -0.36 * c : W + 0.36 * c);
	const edgeL = () => -0.3 * c;
	const edgeR = () => W + 0.3 * c;

	function reset() {
		t = 0;
		boost = 0;
		streams.forEach((s, i) => {
			s.on = false;
			s.landed = false;
			s.stopping = false;
			s.grow = 0;
			s.impact = 0;
			s.spawn = 0;
			s.timer = i === 0 ? 2.2 : 0.35;
		});
		beads.forEach((b) => (b.live = false));
		drops.forEach((d) => (d.live = false));
		pend.forEach((p) => {
			p.on = false;
			p.fill = 0;
			p.st = 0;
			p.vy = 0;
			p.stretching = false;
		});
		trail[0] = trail[1] = 0;
	}

	function start(s) {
		s.on = true;
		s.landed = false;
		s.stopping = false;
		s.head = top - c * 2;
		s.headV = 60;
		s.tail = top - c * 3;
		s.tailV = 0;
		s.timer = s.pulse ? rand(s.pulse[0], s.pulse[1]) : 0;
	}

	function spawnBead(s, toward, first) {
		for (const b of beads) {
			if (b.live) continue;
			b.live = true;
			b.mode = 0;
			b.side = toward;
			b.src = streams.indexOf(s);
			b.x = s.u * W;
			b.y = filmY();
			b.v = first ? (phone ? 70 : 95) : rand(26, 40);
			b.r = c * rand(1.5, 1.8);
			b.vol = first ? 1.0 : rand(0.45, 0.6);
			b.ph = Math.random() * 6.283;
			return;
		}
	}

	let fallen = 0;
	function spawnDrop(x, y, vy, r) {
		fallen++;
		for (const d of drops) {
			if (d.live) continue;
			d.live = true;
			d.x = x;
			d.y = y;
			d.vy = vy;
			d.r = r;
			return;
		}
	}

	function step(dt) {
		t += dt;
		boost *= Math.exp(-dt / 1.6);
		const flow = 1 + 0.9 * boost;

		for (const s of streams) {
			if (!s.enabled) continue;
			if (!s.on) {
				s.timer -= dt;
				if (s.timer <= 0) start(s);
				continue;
			}
			if (!s.landed) {
				s.headV = Math.min(s.headV + G * dt, 420);
				s.head += s.headV * dt;
				if (s.head >= filmY()) {
					s.head = filmY();
					s.landed = true;
					s.impact = 1;
					if (s.main && s.poured === 0) {
						spawnBead(s, 0, true);
						spawnBead(s, 1, true);
					}
					s.poured++;
				}
			}
			s.impact *= Math.exp(-dt / 0.7);
			if (s.landed) {
				s.grow = Math.min(s.grow + (phone ? 70 : 95) * flow * dt, W * 1.2);
				if (!s.stopping) {
					s.spawn += dt * (s.main ? 0.15 : 0.06) * (1 + 3 * boost);
					while (s.spawn >= 1) {
						s.spawn -= 1;
						const near = s.u < 0.5 ? 0 : 1;
						spawnBead(s, Math.random() < (s.main ? 0.8 : 0.5) ? near : 1 - near);
					}
				}
			}
			if (s.pulse && s.landed && !s.stopping) {
				s.timer -= dt;
				if (s.timer <= 0) {
					s.stopping = true;
					s.tailV = 0;
					s.tail = top - c * 3;
				}
			}
			if (s.stopping) {
				s.tailV += G * dt;
				s.tail += s.tailV * dt;
				if (s.tail >= s.head - c) {
					s.on = false;
					s.landed = false;
					s.stopping = false;
					s.timer = rand(s.pulse[2], s.pulse[3]);
				}
			}
		}

		for (const b of beads) {
			if (!b.live) continue;
			if (b.mode === 0) {
				const s = streams[b.src];
				const L = Math.max(edgeL(), s.u * W - s.grow);
				const R = Math.min(edgeR(), s.u * W + s.grow);
				b.x += (b.side === 0 ? -1 : 1) * b.v * flow * dt;
				b.x = Math.min(R, Math.max(L, b.x));
				const atEdge = b.side === 0 ? b.x <= 0.3 * c && L <= edgeL() + 0.01 : b.x >= W - 0.3 * c && R >= edgeR() - 0.01;
				if (atEdge) {
					b.mode = 1;
					b.y = 0.2 * c;
					b.v = 0;
					b.r = c * rand(1.45, 1.7);
				}
			} else {
				const pace = 0.28 + 0.72 * (Math.sin(t * 0.8 + b.ph) * 0.5 + 0.5) ** 2;
				const target = (phone ? 80 : 100) * pace * flow;
				b.v += (target - b.v) * Math.min(1, dt * 3);
				b.y += b.v * dt;
				if (b.y > trail[b.side]) trail[b.side] = Math.min(H, b.y);
				if (b.y >= H - 0.4 * c) {
					const p = pend[b.side];
					p.on = true;
					p.fill += b.vol;
					b.live = false;
				}
			}
		}

		for (let i = 0; i < 2; i++) {
			const p = pend[i];
			if (!p.on) continue;
			if (!p.stretching) {
				p.fill += dt * 0.03 * flow;
				if (p.fill >= 1) {
					p.stretching = true;
					p.st = 0;
					p.vy = 6;
				}
			} else {
				p.vy += 95 * dt;
				p.st += p.vy * dt;
				if (p.st > 3 * c) {
					const r = c * 2.6;
					spawnDrop(sideX(i), H + 0.35 * r + p.st, p.vy, r * 0.93);
					p.stretching = false;
					p.fill = Math.max(0, p.fill - 1);
					p.st = 0;
				}
			}
		}

		for (const d of drops) {
			if (!d.live) continue;
			d.vy += G * dt;
			d.y += d.vy * dt;
			if (d.y - 4 * d.r > bottom) d.live = false;
		}
	}

	function emit(out) {
		out.begin();
		const fy = filmY();
		const br = 1 + 0.32 * boost;

		// film along the top edge, one tapered run either side of each landing
		for (const s of streams) {
			if (!s.enabled || s.grow <= 0) continue;
			const x = s.u * W;
			const rl = c * (1.0 + 1.2 * s.w) * (1 + 0.06 * Math.sin(t * 0.7 + s.ph)) * br;
			const re = c * 0.95 * br;
			const L = Math.max(edgeL(), x - s.grow);
			const R = Math.min(edgeR(), x + s.grow);
			// thick where the stream lands, thinning fast to a skin
			const near = c * (3 + 5 * s.w);
			const nl = Math.max(L, x - near);
			const nr = Math.min(R, x + near);
			out.cap(x, fy, nl, fy, rl, re);
			out.cap(x, fy, nr, fy, rl, re);
			if (nl > L) out.cap(nl, fy, L, fy, re, re);
			if (nr < R) out.cap(nr, fy, R, fy, re, re);
			// liquid gathers at a corner before it goes over
			if (L <= edgeL()) out.cap(0.1 * c, fy + 0.3 * c, 0.1 * c, fy + 0.3 * c, c * 1.4 * br, c * 1.4 * br);
			if (R >= edgeR()) out.cap(W - 0.1 * c, fy + 0.3 * c, W - 0.1 * c, fy + 0.3 * c, c * 1.4 * br, c * 1.4 * br);
		}

		// tongues hanging over the front edge, only where the film has reached
		for (const g of tongues) {
			if (!g.on) continue;
			const x = g.u * W;
			let wet = 0;
			for (const s of streams) {
				if (!s.enabled || s.grow <= 0) continue;
				const reach = s.grow - Math.abs(x - s.u * W);
				if (reach > wet) wet = reach;
			}
			if (wet <= 0) continue;
			const grow = Math.min(1, wet / (8 * c));
			const k = 0.5 + 0.5 * Math.sin(t * g.sp * 6.283 + g.ph);
			const r = c * g.r;
			// the bulb's lowest point never passes the lip
			const len = Math.min(lip - r * 1.4, lip * (g.min + g.span * k) * (1 + 0.2 * boost)) * grow;
			if (len <= fy) continue;
			out.cap(x, fy, x, len, r * 0.8, r * 0.7);
			out.cap(x, len, x, len, r * 1.3 * grow, r * 1.3 * grow);
		}

		// streams from above
		for (const s of streams) {
			if (!s.enabled || !s.on) continue;
			const x = s.u * W;
			// the main pour breathes slowly; the others just waver
			const breath = s.pulse ? 1 + 0.05 * Math.sin(t * 0.9 + s.ph * 2) : 1 + 0.22 * Math.sin(t * 0.7 + s.ph) + 0.06 * Math.sin(t * 1.9 + s.ph * 3);
			const k = s.w * breath * br;
			const ra = c * 3.4 * k;
			const rb = c * 1.9 * k;
			const tail = s.stopping ? s.tail : top - c * 3;
			const head = s.head;
			if (head <= tail) continue;
			const wob = Math.sin(t * 0.33 + s.ph) * 0.35 * c;
			out.cap(x + wob, tail, x, head, ra, rb, 0.22 * c * s.w, 5 * (1 + 0.6 * boost));
			if (!s.landed) out.cap(x, head, x, head, rb * 1.2, rb * 1.2);
			// two glugs sliding down the stream
			if (s.landed) {
				const len = head - tail;
				for (let j = 0; j < 2; j++) {
					const yy = tail + ((t * 58 * (1 + 0.5 * boost) + j * 0.5 * len + s.ph * 40) % len);
					const f = (yy - tail) / len;
					const gr = (ra + (rb - ra) * f) * 1.2;
					out.cap(x + wob * (1 - f), yy, x + wob * (1 - f), yy, gr, gr);
				}
				const m = c * (0.9 + 2.3 * s.w) * (1 + 0.35 * s.impact) * br;
				out.cap(x - m * 0.5, fy - 0.1 * c, x + m * 0.5, fy - 0.1 * c, m * 0.8, m * 0.8, 0.15 * c, 2);
			}
		}

		// beads riding the film, then the sides
		for (const b of beads) {
			if (!b.live) continue;
			if (b.mode === 0) out.cap(b.x, fy, b.x, fy, b.r, b.r);
			else {
				const x = sideX(b.side);
				out.cap(x, b.y - b.r * 2.6, x, b.y, b.r * 0.45, b.r);
			}
		}

		// the thin coat left on the sides
		for (let i = 0; i < 2; i++) {
			const len = trail[i];
			if (len <= 0) continue;
			const x = sideX(i);
			out.cap(x, -0.1 * c, x, len, c * 0.85 * br, c * 0.62);
		}

		// a drop gathering under each bottom corner
		for (let i = 0; i < 2; i++) {
			const p = pend[i];
			if (!p.on) continue;
			const x = sideX(i);
			const f = Math.min(1, p.fill);
			const r = c * (1.2 + 1.4 * (p.stretching ? 1 : f)) * (1 + 0.02 * Math.sin(t * 1.3 + p.ph));
			const y = H + 0.35 * r + p.st;
			if (p.stretching) {
				const k = Math.min(1, p.st / (3 * c));
				out.cap(x, H - 0.3 * c, x, y - r * 0.5, c * (1.0 - 0.7 * k), c * (0.85 - 0.65 * k));
				out.cap(x, H, x, H, c * 1.1, c * 1.1);
			}
			out.cap(x, y, x, y, r, r);
		}

		// falling drops, stretched along their speed
		for (const d of drops) {
			if (!d.live) continue;
			const s = Math.min(d.vy * 0.045, d.r * 2.4);
			out.cap(d.x, d.y, d.x, d.y - s, d.r, d.r * 0.5);
		}
	}

	return {
		setSize(w, h, cell, yTop, yBottom, isPhone) {
			const sx = W > 0 ? w / W : 1;
			for (const b of beads) if (b.live && b.mode === 0) b.x *= sx;
			for (const d of drops) if (d.live) d.live = false;
			W = w;
			H = h;
			c = cell;
			top = yTop;
			bottom = yBottom;
			phone = isPhone;
			streams[0].u = isPhone ? 0.2 : 0.17;
			streams[0].w = 0.72;
			streams[1].u = isPhone ? 0.66 : 0.64;
			streams[1].w = 1;
			lip = isPhone ? 24 : 44;
			const tx = isPhone ? TONGUES_PHONE : TONGUES_DESK;
			for (let i = 0; i < tongues.length; i++) {
				tongues[i].on = i < tx.length;
				if (i < tx.length) tongues[i].u = tx[i];
			}
			for (let i = 0; i < 2; i++) trail[i] = Math.min(trail[i], H);
		},
		reset,
		step,
		emit,
		time: () => t,
		_dbg: () => ({
			beads: beads.filter((b) => b.live).map((b) => b.mode + ':' + b.side + ':' + Math.round(b.mode ? b.y : b.x)).join(' '),
			pend: pend.map((p) => (p.on ? p.fill.toFixed(2) + (p.stretching ? 's' : '') : '-')).join(' '),
			drops: drops.filter((d) => d.live).length,
			fallen,
			streams: streams.map((s) => [s.u, s.on, s.landed, Math.round(s.grow)].join('/')).join(' '),
			W,
			trail: trail.map(Math.round).join(','),
		}),
		surge() {
			boost = 1;
			for (const s of streams) if (s.main && s.landed) spawnBead(s, Math.random() < 0.5 ? 0 : 1);
		},
		/** Run time forward to a settled pour, for the still version. */
		settle(seconds) {
			reset();
			const dt = 1 / 30;
			for (let i = 0; i < seconds * 30; i++) step(dt);
			drops.forEach((d) => (d.live = false));
			for (const p of pend) {
				p.stretching = false;
				p.st = 0;
				p.fill = Math.min(p.fill, 0.7);
			}
		},
	};
}
