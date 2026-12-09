import { rng } from './gl.js';

/**
 * Water on the face, in face-local CSS px (x right, y down from the face's
 * top-left). Rain lands as small beads. Beads that grow, from landing on each
 * other or from water gathering on the top lip, let go and run down slowly,
 * stopping and starting, sweeping up the beads in their way and leaving a
 * thin wet trail and a few tiny beads behind them, then fade off the bottom.
 *
 * Everything lives in preallocated typed arrays; the per-frame work is a few
 * hundred multiply-adds.
 */

const CAP = 220;
const TCAP = 900;
const TLIFE = 11; // s a trail stays visibly wet

export function createWater() {
	let rand = rng(7);
	const x = new Float32Array(CAP);
	const y = new Float32Array(CAP);
	const r = new Float32Array(CAP);
	const vy = new Float32Array(CAP);
	const born = new Float32Array(CAP);
	const fade = new Float32Array(CAP); // 1 normally, falls to 0 as it dries
	const seed = new Float32Array(CAP);
	const travel = new Float32Array(CAP);
	const dist = new Float32Array(CAP);
	const dropAt = new Float32Array(CAP);
	const lastX = new Float32Array(CAP);
	const lastY = new Float32Array(CAP);
	const over = new Float32Array(CAP);
	const dryK = new Float32Array(CAP); // how fast a drying bead goes, 1/s
	// 0 free, 1 resting bead, 2 running, 3 gathering on the lip, 4 drying away
	const st = new Uint8Array(CAP);

	const tx0 = new Float32Array(TCAP);
	const ty0 = new Float32Array(TCAP);
	const tx1 = new Float32Array(TCAP);
	const ty1 = new Float32Array(TCAP);
	const tw = new Float32Array(TCAP);
	const tb = new Float32Array(TCAP);
	const tover = new Float32Array(TCAP);
	const td = new Float32Array(TCAP);
	let thead = 0;

	const beadData = new Float32Array(CAP * 8);
	const trailData = new Float32Array(TCAP * 8);

	// text boxes on the face (x, y, w, h), so water can keep its body off them
	let rects = new Float32Array(0);
	let nRects = 0;

	const cfg = {
		W: 600,
		H: 600,
		rMin: 0.8,
		rMax: 2.6,
		rRun: 3.9,
		rStop: 2.1,
		rLip: 4.4,
		spawn: 2.2,
		spray: 120,
		maxRest: 110,
		vMax: 46,
		channels: [],
		sites: [],
	};
	let t = 0;
	let nAct = 0;
	let nRest = 0;

	function overText(px, py, pr) {
		for (let i = 0; i < nRects; i++) {
			const o = i * 4;
			if (px + pr > rects[o] && px - pr < rects[o] + rects[o + 2] && py + pr > rects[o + 1] && py - pr < rects[o + 1] + rects[o + 3]) return 1;
		}
		return 0;
	}

	/** Text somewhere straight below: a drop let go here would run over it. */
	function pathBlocked(px, py, pr) {
		for (let i = 0; i < nRects; i++) {
			const o = i * 4;
			if (px + pr > rects[o] && px - pr < rects[o] + rects[o + 2] && rects[o + 1] + rects[o + 3] > py) return 1;
		}
		return 0;
	}

	function alloc() {
		for (let i = 0; i < CAP; i++) if (st[i] === 0) return i;
		// full: take the oldest resting bead
		let best = -1;
		let bt = 1e9;
		for (let i = 0; i < CAP; i++) {
			if ((st[i] === 1 || st[i] === 4) && born[i] < bt) {
				bt = born[i];
				best = i;
			}
		}
		return best;
	}

	function add(px, py, pr, state) {
		const i = alloc();
		if (i < 0) return -1;
		x[i] = px;
		y[i] = py;
		r[i] = pr;
		vy[i] = 0;
		born[i] = t;
		fade[i] = 1;
		seed[i] = rand();
		travel[i] = 0;
		dist[i] = 0;
		dropAt[i] = 6 + rand() * 14;
		lastX[i] = px;
		lastY[i] = py;
		over[i] = overText(px, py, pr);
		st[i] = state;
		return i;
	}

	function merge(into, from) {
		const a = r[into] ** 3;
		const b = r[from] ** 3;
		const k = b / (a + b);
		x[into] += (x[from] - x[into]) * k * 0.6;
		if (st[into] !== 2) y[into] += (y[from] - y[into]) * k * 0.6;
		r[into] = Math.cbrt(a + b);
		// picking up still water slows a runner down
		if (st[into] === 2) vy[into] *= a / (a + b);
		over[into] = overText(x[into], y[into], r[into]);
		st[from] = 0;
	}

	/** A raindrop lands on the face. */
	function land() {
		const { W, H } = cfg;
		let px = 0;
		let py = 0;
		const pr = cfg.rMin + (cfg.rMax - cfg.rMin) * Math.pow(rand(), 1.25);
		// rain falls almost straight down, so little of it strikes the face
		// itself: most of the water there is spray thrown off the top lip,
		// thick just under it and thinning out lower down. Words stay dry.
		let ok = false;
		for (let k = 0; k < 8 && !ok; k++) {
			px = cfg.rMax + 3 + rand() * (W - 2 * cfg.rMax - 6);
			py = rand() < 0.6 ? 5 + cfg.spray * Math.pow(rand(), 1.6) : 6 + rand() * (H - 10);
			ok = !overText(px, py, pr + 2);
		}
		if (!ok) return;
		// lands on a bead: they join
		for (let i = 0; i < CAP; i++) {
			if (st[i] !== 1 && st[i] !== 3) continue;
			const dx = x[i] - px;
			const dy = y[i] - py;
			const rr = (r[i] + pr) * 0.9;
			if (dx * dx + dy * dy < rr * rr) {
				const j = add(px, py, pr, 1);
				if (j >= 0) merge(i, j);
				return;
			}
		}
		add(px, py, pr, 1);
		// a fine spray of satellites, now and then
		if (pr > cfg.rMax * 0.6 && rand() < 0.35) {
			const n = 1 + ((rand() * 2) | 0);
			for (let k = 0; k < n; k++) {
				const a = rand() * Math.PI * 2;
				const d = pr * (2.2 + rand() * 2.5);
				const sx = px + Math.cos(a) * d;
				const sy = py + Math.sin(a) * d;
				const sr = cfg.rMin * (0.55 + rand() * 0.3);
				if (!overText(sx, sy, sr + 2) && sx > sr + 2 && sx < cfg.W - sr - 2) add(sx, sy, sr, 1);
			}
		}
	}

	function trail(i, nx, ny) {
		const h = thead;
		thead = (thead + 1) % TCAP;
		tx0[h] = lastX[i];
		ty0[h] = lastY[i];
		tx1[h] = nx;
		ty1[h] = ny;
		tw[h] = Math.max(1.5, r[i] * 1.1);
		td[h] = dist[i];
		tb[h] = t;
		tover[h] = overText(nx, ny, 1);
		lastX[i] = nx;
		lastY[i] = ny;
	}

	// slow value noise in time, for stick-slip
	function wobble(s, time) {
		const a = time * 0.55 + s * 17.0;
		return 0.5 + 0.3 * Math.sin(a) + 0.2 * Math.sin(a * 2.31 + s * 5.0);
	}

	function step(dt) {
		t += dt;
		const { H } = cfg;

		// rain on the face
		acc += cfg.spawn * dt;
		while (acc >= 1) {
			acc -= 1;
			land();
		}

		// water gathering on the top lip, in the channels between the text
		for (let si = 0; si < cfg.sites.length; si++) {
			const s = cfg.sites[si];
			if (s.bead < 0 || (st[s.bead] !== 3)) {
				if (s.wait > 0) {
					s.wait -= dt;
					continue;
				}
				const lo = Math.max(s.x0, cfg.rLip + 3);
				const hi = Math.min(s.x1, cfg.W - cfg.rLip - 3);
				const px = lo + rand() * Math.max(0, hi - lo);
				s.bead = add(px, 2.2, cfg.rMin, 3);
				s.grow = 0.18 + rand() * 0.22;
				continue;
			}
			const i = s.bead;
			r[i] += s.grow * dt * (1.2 - r[i] / (cfg.rLip * 1.6));
			y[i] = 1.6 + r[i] * 0.75;
			if (r[i] >= cfg.rLip) {
				st[i] = 2;
				vy[i] = 2;
				lastX[i] = x[i];
				lastY[i] = y[i];
				s.bead = -1;
				s.wait = 4 + rand() * 10;
			}
		}

		nAct = 0;
		nRest = 0;
		for (let i = 0; i < CAP; i++) {
			const s = st[i];
			if (s === 0) continue;
			nAct++;
			if (s === 1) {
				nRest++;
				if (r[i] > cfg.rRun) {
					// rivulets only start where their way down is clear of words;
					// elsewhere the bead stays just short of letting go
					if (pathBlocked(x[i], y[i], r[i])) r[i] = cfg.rRun * 0.97;
					else {
						st[i] = 2;
						lastX[i] = x[i];
						lastY[i] = y[i];
					}
				}
				continue;
			}
			if (s === 4) {
				fade[i] -= dt * dryK[i];
				if (fade[i] <= 0) st[i] = 0;
				continue;
			}
			if (s !== 2) continue;

			// a running drop
			const drive = Math.min(1, Math.max(0, (r[i] - cfg.rStop) / (cfg.rRun * 1.5 - cfg.rStop)));
			const w = wobble(seed[i], t);
			const target = cfg.vMax * drive * (w < 0.3 ? w * 0.4 : w);
			vy[i] += (target - vy[i]) * Math.min(1, dt * 2.5);
			const dy = vy[i] * dt;
			// words ahead (the section changed under it): it stops short
			if (overText(x[i], y[i] + dy + r[i] * 0.6, r[i])) {
				st[i] = 1;
				vy[i] = 0;
				r[i] = Math.min(r[i], cfg.rRun * 0.97);
				continue;
			}
			y[i] += dy;
			// rivulets wander a little as they go, by distance, not time
			dist[i] += dy;
			const d = dist[i];
			x[i] += dy * (0.1 * Math.sin(d * 0.06 + seed[i] * 40) + 0.05 * Math.sin(d * 0.19 + seed[i] * 13));
			if (x[i] < r[i] + 2) x[i] = r[i] + 2;
			else if (x[i] > cfg.W - r[i] - 2) x[i] = cfg.W - r[i] - 2;
			travel[i] += dy;
			const tyy = y[i] - r[i] * 0.5;
			if (tyy - lastY[i] > 3) trail(i, x[i], tyy);
			if (travel[i] > dropAt[i]) {
				travel[i] = 0;
				dropAt[i] = 10 + rand() * 26;
				const rt = r[i] * (0.18 + rand() * 0.16);
				const bx = x[i] + (rand() - 0.5) * r[i] * 1.2;
				const by = y[i] - r[i] * (1.3 + rand() * 0.8);
				// a droplet left behind, except on the words
				if (!overText(bx, by, rt + 2)) {
					r[i] = Math.cbrt(Math.max(r[i] ** 3 - rt ** 3, 0.1));
					add(bx, by, rt, 1);
				}
			}
			// sweep up what it touches
			for (let j = 0; j < CAP; j++) {
				if (j === i || (st[j] !== 1 && st[j] !== 4)) continue;
				const ex = x[j] - x[i];
				const ey = y[j] - y[i];
				const rr = r[i] + r[j];
				if (ex * ex + ey * ey * 0.5 < rr * rr * 0.8 && ey > -r[i] * 0.5) merge(i, j);
			}
			over[i] = overText(x[i], y[i], r[i]);
			if (r[i] < cfg.rStop * 0.9) st[i] = 1;
			else if (y[i] - r[i] * 3 > H) st[i] = 0;
		}

		// too many resting beads: the oldest small ones dry off
		if (nRest > cfg.maxRest) {
			let best = -1;
			let bt = 1e9;
			for (let i = 0; i < CAP; i++) {
				if (st[i] === 1 && born[i] < bt && r[i] < cfg.rRun * 0.7) {
					bt = born[i];
					best = i;
				}
			}
			if (best >= 0) {
				st[best] = 4;
				dryK[best] = 1 / 3.5;
			}
		}
	}
	let acc = 0;

	/** Instance data for the renderer; returns counts. */
	function fill(out) {
		let n = 0;
		for (let i = 0; i < CAP; i++) {
			const s = st[i];
			if (s === 0) continue;
			const o = n * 8;
			const run = s === 2;
			const appear = Math.min(1, (t - born[i]) / 0.18);
			beadData[o] = x[i];
			beadData[o + 1] = y[i];
			// a landing bead spreads to its size quickly
			beadData[o + 2] = r[i] * (0.55 + 0.45 * appear);
			beadData[o + 3] = run ? Math.min(0.9, vy[i] / 40) * 0.75 + 0.12 : s === 3 ? 0.18 : 0;
			beadData[o + 4] = over[i];
			beadData[o + 5] = (s === 4 ? fade[i] : 1) * Math.min(1, appear * 1.6);
			beadData[o + 6] = seed[i];
			beadData[o + 7] = run ? 1 : 0;
			n++;
		}
		let m = 0;
		for (let k = 0; k < TCAP; k++) {
			const age = t - tb[k];
			if (tb[k] === 0 || age > TLIFE || age < 0) continue;
			const o = m * 8;
			trailData[o] = tx0[k];
			trailData[o + 1] = ty0[k];
			trailData[o + 2] = tx1[k];
			trailData[o + 3] = ty1[k];
			trailData[o + 4] = tw[k];
			const f = 1 - age / TLIFE;
			trailData[o + 5] = f * f * Math.min(1, age / 0.4);
			trailData[o + 6] = tover[k];
			trailData[o + 7] = td[k];
			m++;
		}
		out.beads = n;
		out.trails = m;
		return out;
	}

	/** New face size, text boxes and channels (x ranges clear of text). */
	function configure(c) {
		Object.assign(cfg, c);
		for (const s of cfg.sites) {
			s.bead = -1;
			s.wait = rand() * 6;
		}
	}

	function setText(list, instant) {
		nRects = list.length / 4;
		rects = list;
		// new words under resting water (the section changed): that water
		// wicks away quickly (at once in the still version), so no bead ever
		// sits on a word like a stray mark
		for (let i = 0; i < CAP; i++) {
			if (!st[i]) continue;
			over[i] = overText(x[i], y[i], r[i] + 2);
			if (over[i] && st[i] !== 3) {
				if (st[i] !== 4) fade[i] = 1;
				st[i] = instant ? 0 : 4;
				dryK[i] = 1.6;
			}
		}
		for (let k = 0; k < TCAP; k++) if (tb[k]) tover[k] = overText(tx1[k], ty1[k], 1);
	}

	/** Start wet: beads everywhere, a couple of old trails. */
	function warm(seconds) {
		rand = rng(7);
		st.fill(0);
		tb.fill(0);
		t = 0.001;
		acc = 0;
		const keep = cfg.spawn;
		cfg.spawn = keep * 4;
		const dt = 1 / 20;
		for (let s = 0; s < seconds; s += dt) {
			if (s > seconds * 0.5) cfg.spawn = keep;
			step(dt);
		}
		cfg.spawn = keep;
	}

	/** A few drops let go at once (a section changes). */
	function shed(n) {
		let k = 0;
		for (const s of cfg.sites) {
			if (k >= n) break;
			if (s.bead >= 0 && st[s.bead] === 3 && r[s.bead] > cfg.rLip * 0.5) {
				r[s.bead] = Math.max(r[s.bead], cfg.rLip * 0.95);
				st[s.bead] = 2;
				vy[s.bead] = 4;
				lastX[s.bead] = x[s.bead];
				lastY[s.bead] = y[s.bead];
				s.bead = -1;
				s.wait = 3 + rand() * 6;
				k++;
			}
		}
		// and the biggest resting beads nearby join in
		for (let pass = k; pass < n; pass++) {
			let best = -1;
			let br = 0;
			for (let i = 0; i < CAP; i++) {
				if (st[i] === 1 && r[i] > br && !over[i]) {
					br = r[i];
					best = i;
				}
			}
			if (best < 0 || br < cfg.rMax * 0.75) break;
			r[best] = Math.max(r[best], cfg.rRun * 1.02);
		}
	}

	return { configure, setText, step, fill, warm, shed, beadData, trailData, cfg, CAP, TCAP, get time() { return t; } };
}
