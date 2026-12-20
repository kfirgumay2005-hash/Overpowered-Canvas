/**
 * Pictures shown small are drawn from a small copy: a board of large photos holds each one
 * decoded at full size otherwise (a 12-megapixel photo takes 48 MB), however far out it is
 * zoomed. The copies are made once the view is still, one at a time, kept in memory only, and the
 * picture itself comes back as soon as it is shown larger.
 */
import { TFile } from "obsidian";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { isImageCard, isOffBoard } from "../shared";

/** Longest side of the copies, in pixels. */
const SIZES = [256, 512, 1024] as const;
/** Pictures smaller than this are left alone. */
const MIN_SIDE = 1400;
const MAX_COPIES = 400;
const SETTLE = 300;
/** On the picture: the address of the file itself (exports and copies use it). */
export const ORIGINAL = "data-opc-original";

/** The copy to show a picture from; 0 = the picture itself. */
export function copySize(shown: number, natural: number): number {
	if (natural < MIN_SIDE) return 0;
	const size = SIZES.find((s) => s >= shown);
	return size && size * 1.5 < natural ? size : 0;
}

export class ImageCopies {
	private readonly copies = new Map<string, string>();
	private readonly natural = new WeakMap<HTMLImageElement, number>();
	private readonly timers = new Map<CanvasLike, number>();
	private queue: Promise<void> = Promise.resolve();
	private readonly waiting = new Set<string>();
	private stopped = false;

	constructor(private readonly enabled: () => boolean) {}

	/** The view moved or the board changed: look at it again once it is still. */
	later(canvas: CanvasLike): void {
		const win = canvas.wrapperEl.win;
		win.clearTimeout(this.timers.get(canvas));
		this.timers.set(canvas, win.setTimeout(() => this.update(canvas), SETTLE));
	}

	private update(canvas: CanvasLike): void {
		this.timers.delete(canvas);
		if (this.stopped || !canvas.wrapperEl.isConnected) return;
		const ratio = canvas.scale * (canvas.wrapperEl.win.devicePixelRatio || 1);
		for (const node of canvas.nodes.values()) {
			const img = this.imageOf(node);
			if (!img) continue;
			const own = img.getAttribute(ORIGINAL);
			if (!own && img.complete && img.naturalWidth) this.natural.set(img, Math.max(img.naturalWidth, img.naturalHeight));
			// Cropped pictures show a part larger: their own size is what counts.
			const shown = Math.max(img.offsetWidth, img.offsetHeight, 1) * ratio;
			const size = this.enabled() && !isOffBoard(node) ? copySize(shown, this.natural.get(img) ?? 0) : 0;
			if (!size) this.restore(img);
			else this.use(canvas, node, img, size);
		}
	}

	private imageOf(node: CanvasNodeLike): HTMLImageElement | null {
		if (!isImageCard(node) || !(node.file instanceof TFile) || /^(svg|gif)$/i.test(node.file.extension)) return null;
		return node.contentEl?.querySelector("img") ?? null;
	}

	private restore(img: HTMLImageElement): void {
		const own = img.getAttribute(ORIGINAL);
		if (!own) return;
		img.removeAttribute(ORIGINAL);
		img.src = own;
	}

	private use(canvas: CanvasLike, node: CanvasNodeLike, img: HTMLImageElement, size: number): void {
		const file = node.file!;
		const key = `${file.path}|${file.stat.mtime}|${size}`;
		const copy = this.copies.get(key);
		if (copy) {
			if (img.getAttribute("src") === copy) return;
			if (!img.hasAttribute(ORIGINAL)) img.setAttribute(ORIGINAL, img.src);
			img.src = copy;
			return;
		}
		if (this.waiting.has(key)) return;
		this.waiting.add(key);
		this.queue = this.queue
			.then(() => (this.stopped ? undefined : this.make(node, key, size)))
			.catch(() => undefined)
			.then(() => {
				this.waiting.delete(key);
				if (!this.stopped) this.later(canvas);
			});
	}

	private async make(node: CanvasNodeLike, key: string, size: number): Promise<void> {
		const blob = new Blob([await node.app.vault.readBinary(node.file!)]);
		const full = await createImageBitmap(blob);
		const k = size / Math.max(full.width, full.height);
		const cv = createEl("canvas");
		cv.width = Math.max(1, Math.round(full.width * k));
		cv.height = Math.max(1, Math.round(full.height * k));
		const g = cv.getContext("2d")!;
		g.imageSmoothingQuality = "high";
		g.drawImage(full, 0, 0, cv.width, cv.height);
		full.close();
		const small = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/webp", 0.85));
		if (!small || this.stopped) return;
		if (this.copies.size >= MAX_COPIES) {
			const [oldest, url] = this.copies.entries().next().value!;
			// A picture still showing it keeps its pixels; the next look makes it again.
			this.copies.delete(oldest);
			URL.revokeObjectURL(url);
		}
		this.copies.set(key, URL.createObjectURL(small));
	}

	forget(canvas: CanvasLike): void {
		canvas.wrapperEl.win.clearTimeout(this.timers.get(canvas));
		this.timers.delete(canvas);
		for (const n of canvas.nodes.values()) {
			const img = n.contentEl?.querySelector<HTMLImageElement>(`img[${ORIGINAL}]`);
			if (img) this.restore(img);
		}
	}

	destroy(): void {
		this.stopped = true;
		for (const url of this.copies.values()) URL.revokeObjectURL(url);
		this.copies.clear();
	}
}
