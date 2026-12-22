/**
 * A real canvas view living outside the workspace, so a note can show a board exactly as it looks:
 * cards, arrows, shapes, drawings, layers. It is read-only and can never write the file; the core
 * reloads it when the file changes. It is a "guest" of the canvas tracker (core/canvas-tracker.ts):
 * modules that only change looks dress it, the others don't know it exists.
 */
import { WorkspaceLeaf, type App, type TFile } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { isCanvasView } from "../../internals/guards";
import type { CanvasLike, CanvasViewLike } from "../../internals/types";

export interface LiveBoard {
	readonly el: HTMLElement;
	readonly canvas: CanvasLike;
	readonly path: string;
	/** Runs whenever the core wants to frame the board by itself (first shown, reloaded). */
	reframe: () => void;
	end(): void;
}

type ViewMaker = (leaf: WorkspaceLeaf) => CanvasViewLike;

export async function openLive(ctx: ModuleContext<object>, file: TFile, into: HTMLElement): Promise<LiveBoard | null> {
	const { app } = ctx;
	const make = (app as unknown as { viewRegistry?: { getViewCreatorByType?(type: string): ViewMaker | undefined } }).viewRegistry?.getViewCreatorByType?.("canvas");
	if (!make) return null;
	const leaf = new (WorkspaceLeaf as unknown as new (app: App) => WorkspaceLeaf & { containerEl: HTMLElement })(app);
	const el = leaf.containerEl;
	into.appendChild(el);
	const view = make(leaf);
	let endVisit: (() => void) | null = null;
	const end = () => {
		endVisit?.();
		endVisit = null;
		leaf.detach();
		el.remove();
	};
	// Whatever happens on this board stays off the disk.
	const quiet = view as unknown as Record<string, unknown>;
	quiet.save = () => Promise.resolve();
	quiet.requestSave = () => {};
	try {
		await leaf.open(view);
		if (!isCanvasView(view)) throw new Error("not a canvas view");
		const canvas = view.canvas;
		canvas.requestSave = () => {};
		const live: LiveBoard = { el, canvas, path: file.path, reframe: () => {}, end };
		canvas.zoomToFit = () => live.reframe();
		endVisit = ctx.hostGuest(view);
		if (!endVisit) throw new Error("canvas internals changed");
		await view.setState({ file: file.path }, { history: false });
		canvas.setReadonly(true);
		return live;
	} catch (error) {
		end();
		throw error;
	}
}
