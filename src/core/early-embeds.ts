/**
 * Notes restored at start-up are drawn before the modules run (they start when the layout is
 * ready), so canvases embedded in them would stay the core's small map until the note is opened
 * again. Until then such an embed waits, and is made when the modules have had their say.
 */
import { Component, type App, type TFile } from "obsidian";
import { embedRegistry, type EmbedContext, type EmbedCreator } from "../internals/app";
import type { Patcher } from "./patcher";

class WaitingEmbed extends Component {
	private gone = false;

	constructor(
		private readonly ready: Promise<void>,
		private readonly make: () => unknown,
	) {
		super();
	}

	loadFile(): void {
		void this.ready.then(() => {
			if (this.gone) return;
			const embed = this.make() as Component & { loadFile?(): unknown };
			this.addChild(embed);
			void embed.loadFile?.();
		});
	}

	override onunload(): void {
		this.gone = true;
	}
}

/** Returns what to call when the modules have started. */
export function holdEarlyEmbeds(app: App, patcher: Patcher): () => void {
	const creators = embedRegistry(app)?.embedByExtension;
	if (app.workspace.layoutReady || !creators?.canvas) return () => {};
	let release = () => {};
	let started = false;
	const ready = new Promise<void>((resolve) => (release = resolve));
	const undo = patcher.apply("core", "embedRegistry.canvas (start)", creators, {
		canvas: (next: EmbedCreator) =>
			function (this: unknown, ctx: EmbedContext, file: TFile, subpath: string) {
				return started ? next.call(this, ctx, file, subpath) : new WaitingEmbed(ready, () => creators.canvas!(ctx, file, subpath));
			},
	});
	return () => {
		started = true;
		undo();
		release();
	};
}
