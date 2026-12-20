/**
 * The board as one web page: the same clone the picture export makes, with its text selectable
 * and its web links working, plus a few lines of script to move and zoom. No files beside it,
 * nothing loaded from the network. Pure.
 */
import type { ExportResult } from "./exporter";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Runs in the exported page: drag, wheel, pinch and buttons move the board. */
function viewer(): void {
	const doc = document;
	const stage = doc.getElementById("stage")!;
	const w = Number(stage.dataset.w);
	const h = Number(stage.dataset.h);
	let x = 0;
	let y = 0;
	let k = 1;
	const draw = () => (stage.style.transform = `translate(${x}px,${y}px) scale(${k})`);
	const fit = () => {
		k = Math.min(1, innerWidth / w, innerHeight / h);
		x = (innerWidth - w * k) / 2;
		y = (innerHeight - h * k) / 2;
		draw();
	};
	const zoom = (f: number, cx = innerWidth / 2, cy = innerHeight / 2) => {
		const n = Math.min(4, Math.max(0.02, k * f));
		x = cx - ((cx - x) * n) / k;
		y = cy - ((cy - y) * n) / k;
		k = n;
		draw();
	};
	const points = new Map<number, { x: number; y: number }>();
	addEventListener("wheel", (e) => {
		e.preventDefault();
		if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
		else {
			x -= e.shiftKey ? e.deltaY : e.deltaX;
			y -= e.shiftKey ? 0 : e.deltaY;
			draw();
		}
	}, { passive: false });
	addEventListener("pointerdown", (e) => {
		const on = e.target as Element;
		// Text of a card can be selected with the mouse; everywhere else a press moves the board.
		if (on.closest("button,a") || (e.pointerType === "mouse" && on.closest(".canvas-node-content"))) return;
		points.set(e.pointerId, { x: e.clientX, y: e.clientY });
	});
	addEventListener("pointermove", (e) => {
		const p = points.get(e.pointerId);
		if (!p) return;
		const other = [...points].find(([id]) => id !== e.pointerId)?.[1];
		if (other) {
			const was = Math.hypot(p.x - other.x, p.y - other.y);
			if (was > 0) zoom(Math.hypot(e.clientX - other.x, e.clientY - other.y) / was, other.x, other.y);
		} else {
			x += e.clientX - p.x;
			y += e.clientY - p.y;
			draw();
		}
		points.set(e.pointerId, { x: e.clientX, y: e.clientY });
	});
	const up = (e: PointerEvent) => points.delete(e.pointerId);
	addEventListener("pointerup", up);
	addEventListener("pointercancel", up);
	addEventListener("resize", fit);
	addEventListener("keydown", (e) => {
		if (e.key === "+" || e.key === "=") zoom(1.25);
		else if (e.key === "-") zoom(0.8);
		else if (e.key === "0") fit();
	});
	doc.getElementById("in")!.onclick = () => zoom(1.25);
	doc.getElementById("out")!.onclick = () => zoom(0.8);
	doc.getElementById("fit")!.onclick = fit;
	fit();
}

export function htmlPage(title: string, result: ExportResult, background: string, labels: { in: string; out: string; fit: string }): string {
	const css = result.css.replace(/<\/style/gi, "<\\/style");
	return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<title>${esc(title)}</title>
<style>${css}
html, body { margin: 0; height: 100%; overflow: hidden; background: ${background}; touch-action: none; }
#stage { position: absolute; left: 0; top: 0; width: ${result.width}px; height: ${result.height}px; transform-origin: 0 0; }
#stage .canvas-node, #stage .canvas-node * { pointer-events: auto; user-select: text; -webkit-user-select: text; }
#stage a.internal-link { cursor: default; }
#bar { position: fixed; right: 16px; bottom: 16px; display: flex; gap: 6px; z-index: 10; }
#bar button { min-width: 36px; height: 36px; padding: 0 10px; border: 1px solid #8886; border-radius: 8px; background: #fffd; color: #222; font: 600 16px system-ui, sans-serif; cursor: pointer; }
</style>
</head>
<body>
<div id="stage" data-w="${result.width}" data-h="${result.height}">${result.xhtml.replace(/<a ([^>]*class="[^"]*internal-link[^"]*"[^>]*)>/g, (_m, attrs: string) => `<a ${attrs.replace(/\s(?:href|target)="[^"]*"/g, "")}>`)}</div>
<div id="bar"><button id="out" aria-label="${esc(labels.out)}">−</button><button id="fit">${esc(labels.fit)}</button><button id="in" aria-label="${esc(labels.in)}">+</button></div>
<script>(${viewer.toString()})();</script>
</body>
</html>
`;
}
