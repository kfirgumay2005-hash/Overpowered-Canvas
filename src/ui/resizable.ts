/** Lets a floating panel be resized by its edges and corners, with a mouse, a finger or a pen. */

export interface PanelSize {
	width: number;
	height: number;
}

const MARGIN = 8;
const EDGES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const;

/** Call it once the panel is filled. The corner away from `anchor` shows a grip. */
export function makeResizable(el: HTMLElement, anchor: HTMLElement, min: PanelSize, onDone: (size: PanelSize) => void): void {
	const win = el.doc.win;
	const handles = new Map<string, HTMLElement>();
	for (const edge of EDGES) {
		const handle = el.createDiv({ cls: `opc-panel-resize mod-${edge}` });
		handles.set(edge, handle);
		handle.addEventListener("pointerdown", (down) => {
			if (down.button !== 0 || !down.isPrimary) return;
			down.preventDefault();
			down.stopPropagation();
			const r = el.getBoundingClientRect();
			const move = (evt: PointerEvent) => {
				if (evt.pointerId !== down.pointerId) return;
				const dx = evt.clientX - down.clientX;
				const dy = evt.clientY - down.clientY;
				let { left, top, right, bottom } = r;
				if (edge.includes("e")) right = Math.max(left + min.width, Math.min(win.innerWidth - MARGIN, right + dx));
				if (edge.includes("w")) left = Math.min(right - min.width, Math.max(MARGIN, left + dx));
				if (edge.includes("s")) bottom = Math.max(top + min.height, Math.min(win.innerHeight - MARGIN, bottom + dy));
				if (edge.includes("n")) top = Math.min(bottom - min.height, Math.max(MARGIN, top + dy));
				// From here on it stays where it is, instead of being centered on its button.
				el.setCssStyles({ transform: "none", left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
			};
			const stop = (evt: PointerEvent) => {
				// A new press ends it too: the release of this one may never come.
				if (evt.type !== "pointerdown" && evt.pointerId !== down.pointerId) return;
				win.removeEventListener("pointermove", move, true);
				for (const type of ["pointerup", "pointercancel", "pointerdown"] as const) win.removeEventListener(type, stop, true);
				const now = el.getBoundingClientRect();
				if (el.isConnected && (now.width !== r.width || now.height !== r.height)) onDone({ width: Math.round(now.width), height: Math.round(now.height) });
			};
			win.addEventListener("pointermove", move, true);
			for (const type of ["pointerup", "pointercancel", "pointerdown"] as const) win.addEventListener(type, stop, true);
		});
	}
	// Once the panel has its place.
	win.requestAnimationFrame(() => {
		const r = el.getBoundingClientRect();
		const a = anchor.getBoundingClientRect();
		const down = r.top + r.height / 2 > a.top + a.height / 2;
		const right = r.left + r.width / 2 >= a.left + a.width / 2 - 1;
		handles.get(`${down ? "s" : "n"}${right ? "e" : "w"}`)?.addClass("is-grip");
	});
}
