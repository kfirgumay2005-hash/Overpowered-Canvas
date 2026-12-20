import { Component, MarkdownRenderer, setIcon, setTooltip, TFile } from "obsidian";
import { defineModule } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { canvasCommand, capturePointer, goToCard, isImageCard, nodeType, onlyNodes, openCanvas, selectedNodes } from "../shared";

const MIN = 160;

/** A card in a small window that stays on top, over any board or note. Not kept after Obsidian closes. */
export const pinnedCardsModule = defineModule({
	id: "pinned-cards",
	name: "pinnedCards.name",
	description: "pinnedCards.desc",
	group: "navigation",
	defaultEnabled: true,
	defaultSettings: {},

	enable(ctx) {
		const { app, t } = ctx;
		interface Pin {
			id: string;
			path: string;
			update(node: CanvasNodeLike): void;
			close(): void;
		}
		const pins = new Map<string, Pin>();

		const can = (n: CanvasNodeLike | undefined): n is CanvasNodeLike => !!n && (nodeType(n) === "text" || (nodeType(n) === "file" && n.file instanceof TFile && (n.file.extension === "md" || isImageCard(n))));

		const pin = (canvas: CanvasLike, node: CanvasNodeLike) => {
			const old = pins.get(node.id);
			if (old) return old.close();
			const path = canvas.view.file?.path ?? "";
			const doc = canvas.wrapperEl.doc;
			const win = doc.win;
			const el = doc.body.createDiv({ cls: "opc-pin", attr: { role: "dialog", "data-node": node.id } });
			const bar = el.createDiv({ cls: "opc-pin-bar" });
			bar.createSpan({ cls: "opc-pin-title", text: nodeType(node) === "file" ? (node.file as TFile).basename : (canvas.view.file?.basename ?? ""), attr: { dir: "auto" } });
			const tool = (icon: string, label: string, run: () => void) => {
				const b = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
				setIcon(b, icon);
				setTooltip(b, label);
				b.addEventListener("click", run);
			};
			const body = el.createDiv({ cls: "opc-pin-body markdown-rendered" });
			const grip = el.createDiv({ cls: "opc-pin-grip" });

			let owner = new Component();
			let last: string | null = null;
			const draw = async (n: CanvasNodeLike) => {
				const file = n.file instanceof TFile ? n.file : null;
				const image = isImageCard(n) && file;
				const text = image ? file.path : file ? await app.vault.cachedRead(file) : (n.text ?? "");
				if (text === last || !el.isConnected) return;
				last = text;
				owner.unload();
				owner = new Component();
				owner.load();
				body.empty();
				if (image) body.createEl("img", { attr: { src: app.vault.getResourcePath(file), alt: file.basename, draggable: "false" } });
				else await MarkdownRenderer.render(app, text.replace(/^---\n[\s\S]*?\n---\n/, ""), body, file?.path ?? path, owner);
			};

			const entry: Pin = {
				id: node.id,
				path,
				update: (n) => void draw(n),
				close: () => {
					owner.unload();
					el.remove();
					win.removeEventListener("resize", clamp);
					pins.delete(node.id);
					ctx.events.emit("card-unpinned", node.id);
				},
			};
			tool("locate", t("pinnedCards.goTo"), () => {
				const file = app.vault.getAbstractFileByPath(path);
				if (file instanceof TFile) void openCanvas(ctx, file).then((c) => c && goToCard(c, node.id));
			});
			tool("x", t("pinnedCards.close"), entry.close);

			const place = (x: number, y: number) => {
				const maxX = Math.max(0, win.innerWidth - el.offsetWidth);
				const maxY = Math.max(0, win.innerHeight - 40);
				el.style.left = `${Math.min(maxX, Math.max(0, x))}px`;
				el.style.top = `${Math.min(maxY, Math.max(0, y))}px`;
			};
			const clamp = () => place(el.offsetLeft, el.offsetTop);
			/** A press on `target` runs `move` with how far the pointer went, until it is let go. */
			const gesture = (target: HTMLElement, start: () => (dx: number, dy: number) => void) =>
				target.addEventListener("pointerdown", (e) => {
					if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
					e.preventDefault();
					capturePointer(target, e.pointerId);
					const move = start();
					const onMove = (m: PointerEvent) => m.pointerId === e.pointerId && move(m.clientX - e.clientX, m.clientY - e.clientY);
					const end = () => {
						target.removeEventListener("pointermove", onMove);
						for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) target.removeEventListener(type, end);
					};
					target.addEventListener("pointermove", onMove);
					for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) target.addEventListener(type, end);
				});
			gesture(bar, () => {
				const x = el.offsetLeft;
				const y = el.offsetTop;
				return (dx, dy) => place(x + dx, y + dy);
			});
			gesture(grip, () => {
				const w = el.offsetWidth;
				const h = el.offsetHeight;
				const rtl = getComputedStyle(el).direction === "rtl";
				const x = el.offsetLeft;
				return (dx, dy) => {
					const width = Math.max(MIN, Math.min(win.innerWidth, w + (rtl ? -dx : dx)));
					el.style.width = `${width}px`;
					el.style.height = `${Math.max(MIN / 2, Math.min(win.innerHeight, h + dy))}px`;
					if (rtl) el.style.left = `${x + w - width}px`;
				};
			});

			el.style.width = `${Math.max(220, Math.min(420, node.width))}px`;
			el.style.height = `${Math.max(140, Math.min(360, node.height + 34))}px`;
			const step = pins.size * 28;
			pins.set(node.id, entry);
			place(win.innerWidth - el.offsetWidth - 80 - step, 80 + step);
			win.addEventListener("resize", clamp);
			entry.update(node);
			ctx.events.emit("card-pinned", canvas, node);
		};

		const live = (node: CanvasNodeLike) => pins.get(node.id)?.update(node);
		ctx.on("node-set-data", live);
		ctx.on("node-editing", (node, editing) => !editing && live(node));
		ctx.registerEvent(
			app.vault.on("modify", (file) => {
				if (pins.size) for (const c of ctx.canvases()) for (const n of c.nodes.values()) if (n.file === file) live(n);
			}),
		);
		ctx.addMenuButton({
			id: "pin-card",
			icon: "picture-in-picture-2",
			tooltip: () => t("pinnedCards.pin"),
			order: 640,
			readonly: true,
			command: false,
			isVisible: (sel) => onlyNodes(sel)?.length === 1 && can(onlyNodes(sel)![0]),
			isActive: (sel) => pins.has(onlyNodes(sel)?.[0]?.id ?? ""),
			onClick: ({ canvas }) => {
				const n = selectedNodes(canvas)[0];
				if (can(n)) pin(canvas, n);
			},
		});
		canvasCommand(ctx, { id: "pin", name: t("pinnedCards.pin"), icon: "picture-in-picture-2", can: (c) => selectedNodes(c).length === 1 && can(selectedNodes(c)[0]) }, (c) => pin(c, selectedNodes(c)[0]!));
		ctx.addCommand({
			id: "close-all",
			name: t("pinnedCards.closeAll"),
			icon: "picture-in-picture-2",
			checkCallback: (checking) => {
				if (!pins.size) return false;
				if (!checking) [...pins.values()].forEach((p) => p.close());
				return true;
			},
		});
		ctx.register(() => [...pins.values()].forEach((p) => p.close()));
	},
});
