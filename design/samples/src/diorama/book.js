// The journal: a real 3D object built from HTML, so its words stay text.
// Two boards, a few sheets under each page, the two open pages, and, while a page
// turns, leaves that bend as they swing over the spine (each leaf is three hinged
// strips, each showing its slice of the page). Light falls from the upper left, so a
// lifting leaf brightens, then darkens as it turns away, and shades the page under it.

import { page } from './pages.js';
import { glyph } from './glyphs.js';

const N = 3; // strips per leaf
const BEND = 30; // degrees the free edge leads at mid-turn
const LX = -0.5;
const LZ = 0.866; // light direction in the leaf's plane of rotation
const STAGGER = 0.3;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

const easeInOut = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t);
const easeOut = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
const smooth = (t) => t * t * (3 - 2 * t);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

// clones carry no ids (the static page keeps them) and are never focusable
const clone = (html) => html.replace(/ id="/g, ' data-id="');

export function createBook(root, { count, onSection, onTurnEnd, surface, grabs }) {
	root.innerHTML =
		`<div class="board bl"></div><div class="board br"></div><div class="spine"></div>` +
		`<div class="sheets l" aria-hidden="true"><i></i><i></i><i></i></div><div class="sheets r" aria-hidden="true"><i></i><i></i><i></i></div>` +
		`<div class="paper l static"><div class="content"></div><div class="cast"></div></div>` +
		`<div class="paper r static"><div class="content"></div><div class="cast"></div></div>`;

	// closed from the first paint, so nothing of the open book shows before the cover lifts
	if (!reduce.matches) root.classList.add('closed');

	const el = {
		pl: root.querySelector('.paper.l .content'),
		pr: root.querySelector('.paper.r .content'),
		pageL: root.querySelector('.paper.l'),
		castL: root.querySelector('.paper.l .cast'),
		castR: root.querySelector('.paper.r .cast'),
		grabL: grabs.l,
		grabR: grabs.r,
	};

	let mode = 'spread';
	let pageW = 400;
	let cur = 0;
	let shownL = -1;
	let shownR = -1;
	let T = null; // the turn in progress
	let queued = null;
	let raf = 0;

	function setStatic(side, i, force) {
		if (side === 'l') {
			if (shownL === i && !force) return;
			shownL = i;
			el.pl.innerHTML = page(i, 'l', mode);
			el.pageL.toggleAttribute('aria-hidden', mode !== 'spread');
		} else {
			if (shownR === i && !force) return;
			shownR = i;
			el.pr.innerHTML = page(i, 'r', mode);
		}
	}

	function syncGrabs() {
		// only a committed turn counts: a peeking corner must not hide the edge it is lifted from
		const at = T && T.kind === 'auto' ? T.to : cur;
		el.grabL.disabled = at <= 0;
		el.grabR.disabled = at >= count - 1;
	}

	// ---- leaves ----

	function face(html, side, strip) {
		// each face reaches 1px into the next strip so no seam shows between them
		const off = side === 'r' ? `calc(var(--W) * ${-strip / N})` : `calc(var(--W) * ${-(N - 1 - strip) / N}${strip < N - 1 ? ' + 1px' : ''})`;
		return `<div class="face ${side === 'r' ? 'f' : 'b'}"><div class="paper ${side}" style="left:${off}"><div class="content">${html}</div></div><i class="shade"></i></div>`;
	}

	function makeLeaf(k, cover) {
		const root2 = document.createElement('div');
		root2.className = cover ? 'leaf cover' : 'leaf';
		root2.setAttribute('aria-hidden', 'true');
		root2.inert = true;
		const front = cover ? null : clone(page(k, 'r', mode));
		const back = clone(page(cover ? k : k + 1, 'l', mode));
		const segs = [];
		const shades = [];
		let parent = root2;
		const n = cover ? 1 : N;
		for (let s = 0; s < n; s++) {
			const seg = document.createElement('div');
			seg.className = 'seg';
			if (cover) {
				seg.innerHTML =
					`<div class="face f coverface"><div class="emblem">${glyph('projects')}</div><i class="shade"></i></div>` +
					`<div class="face b coverback"><div class="paper l"><div class="content">${back}</div></div><i class="shade"></i></div>`;
			} else {
				if (s > 0) seg.style.left = `calc(var(--W) / ${N})`;
				if (s === n - 1) seg.className = 'seg end';
				seg.innerHTML = face(front, 'r', s) + face(back, 'l', s);
			}
			const sh = seg.querySelectorAll(':scope > .face > .shade');
			shades.push({ f: sh[0], b: sh[1], fs: '', bs: '' });
			parent.appendChild(seg);
			segs.push(seg);
			parent = seg;
		}
		return { el: root2, segs, shades, k, zR: 0, zL: 0, p: -1 };
	}

	function shadeFace(o, which, d) {
		// d: how squarely the face meets the light; flat on the table is LZ
		let bg;
		let a;
		if (d < LZ) {
			bg = 'd';
			a = ((LZ - d) / LZ) * 0.56;
		} else {
			bg = 'l';
			a = ((d - LZ) / (1 - LZ)) * 0.15;
		}
		const node = o[which];
		const key = which + 's';
		if (o[key] !== bg) {
			o[key] = bg;
			node.className = bg === 'd' ? 'shade' : 'shade lit';
		}
		node.style.opacity = a < 0.004 ? '0' : a.toFixed(3);
	}

	/** p: 0 = lying on the right, 1 = lying on the left. */
	function setLeaf(L, p, dir) {
		if (L.p === p) return;
		L.p = p;
		const a = -180 * p;
		const bend = BEND * Math.sin(Math.PI * p) * dir;
		const lift = L.zR + (L.zL - L.zR) * smooth(p) + Math.sin(Math.PI * p) * 2;
		L.el.style.transform = `translateZ(${lift.toFixed(2)}px)`;
		let prev = 0;
		const n = L.segs.length;
		for (let s = 0; s < n; s++) {
			const abs = n === 1 ? a : a - bend * (s === 0 ? 0 : s === 1 ? 0.45 : 1);
			L.segs[s].style.transform = `rotateY(${(abs - prev).toFixed(2)}deg)`;
			prev = abs;
			const r = (abs * Math.PI) / 180;
			const sn = Math.sin(r);
			const cs = Math.cos(r);
			shadeFace(L.shades[s], 'f', LX * sn + LZ * cs);
			shadeFace(L.shades[s], 'b', -LX * sn - LZ * cs);
		}
	}

	function setCasts() {
		// the page under a lifting leaf darkens near the spine, most at a quarter turn
		let r = 0;
		let l = 0;
		let wr = 0;
		let wl = 0;
		for (const L of T.leaves) {
			const p = L.p;
			if (p > 0 && p < 0.5) {
				const v = Math.sin(Math.PI * 2 * p);
				if (v > r) {
					r = v;
					wr = Math.cos(Math.PI * p);
				}
			} else if (p >= 0.5 && p < 1) {
				const v = Math.sin(Math.PI * 2 * (p - 0.5));
				if (v > l) {
					l = v;
					wl = -Math.cos(Math.PI * p);
				}
			}
		}
		el.castR.style.opacity = (r * 0.42).toFixed(3);
		el.castR.style.transform = `scaleX(${(0.15 + 0.85 * wr).toFixed(3)})`;
		el.castL.style.opacity = (l * 0.42).toFixed(3);
		el.castL.style.transform = `scaleX(${(0.15 + 0.85 * wl).toFixed(3)})`;
	}

	// ---- turning ----

	function begin(to, kind) {
		const from = cur;
		const dir = to > from ? 1 : -1;
		const ks = [];
		if (dir > 0) for (let k = from; k < to; k++) ks.push(k);
		else for (let k = from - 1; k >= to; k--) ks.push(k);
		const leaves = ks.map((k) => {
			const L = makeLeaf(k);
			L.zR = 1 + (count - k) * 0.5;
			L.zL = 1 + (k + 1) * 0.5;
			return L;
		});
		if (dir > 0) setStatic('r', to);
		else setStatic('l', to);
		for (const L of leaves) {
			root.appendChild(L.el);
			setLeaf(L, dir > 0 ? 0 : 1, dir);
		}
		T = { from, to, dir, leaves, kind, g: 0, tw: null };
		// a corner lifted on hover, or a page held by the hand, is not yet a choice:
		// the pins and the address change only once the turn is on its way
		if (kind === 'auto') onSection(to);
		syncGrabs();
		return T;
	}

	function apply() {
		const n = T.leaves.length;
		const span = 1 + (n - 1) * STAGGER;
		for (let i = 0; i < n; i++) {
			let q = clamp01(T.g * span - i * STAGGER);
			if (n > 1) q = smooth(q);
			setLeaf(T.leaves[i], T.dir > 0 ? q : 1 - q, T.dir);
		}
		setCasts();
	}

	function finish(done) {
		const t = T;
		T = null;
		if (t.cover) {
			root.classList.remove('closed');
		} else if (done) {
			cur = t.to;
			if (t.dir > 0) setStatic('l', t.to);
			else setStatic('r', t.to);
		} else {
			if (t.dir > 0) setStatic('r', t.from);
			else setStatic('l', t.from);
			onSection(t.from);
		}
		for (const L of t.leaves) L.el.remove();
		el.castR.style.opacity = '0';
		el.castL.style.opacity = '0';
		syncGrabs();
		if (done && !t.cover) onTurnEnd(cur);
		if (queued !== null) {
			const q = queued;
			queued = null;
			if (q !== cur) turnTo(q);
		}
	}

	function tween(g1, dur, ease) {
		T.tw = { g0: T.g, g1, t0: performance.now(), dur: Math.max(1, dur), ease };
		loop();
	}

	function frame(now) {
		raf = 0;
		if (!T || !T.tw) return;
		const tw = T.tw;
		const t = clamp01((now - tw.t0) / tw.dur);
		T.g = tw.g0 + (tw.g1 - tw.g0) * tw.ease(t);
		apply();
		if (t >= 1) {
			T.tw = null;
			if (T.g >= 1) finish(true);
			else if (T.g <= 0) finish(false);
			return;
		}
		loop();
	}
	function loop() {
		if (!raf && !document.hidden) raf = requestAnimationFrame(frame);
	}
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden && T && T.tw) loop();
	});

	function instant(to) {
		cur = to;
		setStatic('l', to);
		setStatic('r', to);
		onSection(to);
		syncGrabs();
		root.classList.remove('swap');
		void root.offsetWidth;
		root.classList.add('swap');
		onTurnEnd(cur);
	}

	function turnTo(to) {
		to = Math.max(0, Math.min(count - 1, to));
		if (T) {
			if (T.cover) {
				queued = to;
				return;
			}
			if (T.kind === 'drag') return;
			if (T.kind === 'peek') {
				// a click on the corner that was peeking: carry on from where it is
				if (T.to === to) {
					T.kind = 'auto';
					onSection(to);
					syncGrabs();
					tween(1, 900 * (1 - T.g) + 200, easeOut);
					return;
				}
				finish(false);
			} else {
				queued = to;
				return;
			}
		}
		if (to === cur) return;
		if (reduce.matches) return instant(to);
		begin(to, 'auto');
		const n = T.leaves.length;
		tween(1, 1150 + (n - 1) * 260, easeInOut);
	}

	// ---- the corner: peek on hover, drag to turn, click to turn ----

	function peek(dir, on) {
		root.classList.toggle(dir > 0 ? 'peek-r' : 'peek-l', on);
		if (reduce.matches) return;
		if (on) {
			if (T) return;
			const to = cur + dir;
			if (to < 0 || to >= count) return;
			begin(to, 'peek');
			tween(0.085, 520, easeOut);
		} else if (T && T.kind === 'peek') {
			tween(0, 360, easeOut);
		}
	}

	// where a further turn starts from: a turn already on its way counts as done
	const base = () => (T && T.kind === 'auto' ? (queued ?? T.to) : cur);

	let drag = null;
	function down(e) {
		if (e.button !== 0) return;
		if (T && T.cover) return;
		const onGrab = e.target.closest('.grab');
		if (e.pointerType === 'mouse' && !onGrab) return; // a mouse selects text elsewhere
		drag = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, dir: 0, hist: [[e.timeStamp, e.clientX]], grab: onGrab };
	}
	function move(e) {
		if (!drag || e.pointerId !== drag.id) return;
		const dx = e.clientX - drag.x;
		const dy = e.clientY - drag.y;
		if (!drag.on) {
			if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.3) {
				if (Math.abs(dy) > 14) drag = null; // a scroll
				return;
			}
			const dir = dx < 0 ? 1 : -1;
			const to = cur + dir;
			if (to < 0 || to >= count) {
				drag = null;
				return;
			}
			if (T && T.kind === 'peek' && T.to === to) T.kind = 'drag';
			else {
				if (T) finish(false);
				if (reduce.matches) {
					drag.on = true;
					drag.dir = dir;
					drag.reduced = true;
					return;
				}
				begin(to, 'drag');
			}
			T.tw = null;
			drag.on = true;
			drag.dir = dir;
			if (e.pointerType === 'mouse') document.body.classList.add('dragging');
			try {
				surface.setPointerCapture(e.pointerId);
			} catch {}
		}
		drag.hist.push([e.timeStamp, e.clientX]);
		if (drag.hist.length > 6) drag.hist.shift();
		if (drag.reduced) return;
		// the page's free edge follows the hand: edge x = spine + W cos(angle)
		const u = (-dx * drag.dir) / pageW;
		T.g = mode === 'single' && drag.dir < 0 ? clamp01(u * 0.9) : Math.acos(Math.max(-1, Math.min(1, 1 - u))) / Math.PI;
		apply();
		e.preventDefault();
	}
	function up(e) {
		if (!drag || e.pointerId !== drag.id) return;
		const d = drag;
		drag = null;
		document.body.classList.remove('dragging');
		if (!d.on) return; // a click: the button's own handler turns
		const h = d.hist;
		const [t0, x0] = h[0];
		const [t1, x1] = h[h.length - 1];
		const v = ((x1 - x0) / Math.max(1, t1 - t0)) * -d.dir; // px/ms toward the turn
		if (d.reduced) {
			if (Math.abs(e.clientX - d.x) > 60 || v > 0.3) instant(cur + d.dir);
			return;
		}
		suppressClick = true;
		setTimeout(() => (suppressClick = false), 0);
		if (T.g > 0.32 || v > 0.35) {
			T.kind = 'auto';
			onSection(T.to);
			syncGrabs();
			tween(1, 700 * (1 - T.g) + 160, easeOut);
		} else {
			T.kind = 'auto';
			tween(0, 420 * T.g + 120, easeOut);
		}
	}
	let suppressClick = false;
	surface.addEventListener('pointerdown', down);
	surface.addEventListener('pointermove', move);
	surface.addEventListener('pointerup', up);
	surface.addEventListener('pointercancel', up);
	surface.addEventListener(
		'click',
		(e) => {
			if (suppressClick) {
				e.preventDefault();
				e.stopPropagation();
			}
		},
		true,
	);
	el.grabR.addEventListener('click', () => turnTo(base() + 1));
	el.grabL.addEventListener('click', () => turnTo(base() - 1));
	el.grabR.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && peek(1, true));
	el.grabR.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && peek(1, false));
	el.grabL.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && peek(-1, true));
	el.grabL.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && peek(-1, false));

	// ---- the cover opening, once ----

	function open(delay = 300, dur = 1500) {
		if (reduce.matches) return root.classList.remove('closed');
		root.classList.add('closed');
		const L = makeLeaf(cur, true);
		L.zR = 4;
		L.zL = 1.5;
		root.appendChild(L.el);
		setLeaf(L, 0, 1);
		T = { from: cur, to: cur, dir: 1, leaves: [L], kind: 'cover', cover: true, g: 0, tw: null };
		setTimeout(() => {
			if (T && T.cover) tween(1, dur, easeInOut);
		}, delay);
	}
	function skipIntro() {
		if (T && T.cover) {
			T.g = 1;
			apply();
			finish(true);
		}
	}

	return {
		get current() {
			return cur;
		},
		get turning() {
			return !!T;
		},
		setWidth(w) {
			pageW = w;
		},
		setMode(m) {
			if (T) {
				queued = null;
				if (T.cover) skipIntro();
				else {
					const to = T.g > 0.5 ? T.to : T.from;
					for (const L of T.leaves) L.el.remove();
					T = null;
					cur = to;
				}
			}
			if (m !== mode) {
				mode = m;
				root.dataset.mode = m;
			}
			setStatic('l', cur, true);
			setStatic('r', cur, true);
			syncGrabs();
		},
		show(i) {
			cur = i;
			setStatic('l', i, true);
			setStatic('r', i, true);
			onSection(i);
			syncGrabs();
		},
		turnTo,
		next: () => turnTo(base() + 1),
		prev: () => turnTo(base() - 1),
		open,
		skipIntro,
	};
}
