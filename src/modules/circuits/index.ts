import { Notice } from "obsidian";
import { defineModule } from "../../core/module";
import { anchor, bestSide, polylinePath, wireRoute } from "../../geometry/routing";
import type { CanvasEdgeData, EdgeSide } from "../../data/json-canvas";
import { SCHEMA_KEY, type SymbolInfo, type SymbolTurn } from "../../data/schema";
import type { CanvasEdgeLike, CanvasItemLike, CanvasLike, CanvasNodeLike, Point } from "../../internals/types";
import { TextPromptModal } from "../../ui/text-prompt";
import { iconLibrariesHost } from "../icon-libraries/api";
import { activeTool, canvasCommand, claimTool, isHiddenNode, mutate, nodeType, onEdgeDropped, onlyNodes, randomId, releaseTool } from "../shared";
import { labelPlace, nearestPin, pinOf, pinPlaces, symbolOf, type PinPlace } from "./pins";

const TOOL = "wire";
/** How far from a pin a press still takes it (screen px), and the most of the board that may be. */
const REACH = { mouse: 10, touch: 18 };
const REACH_BOARD = 16;
/** Dropping is easier than taking: nothing else is meant there. */
const DROP_REACH = 26;
const DROP_REACH_BOARD = 40;
/** A press that moves less is a click: the wire then follows the pointer to the next click. */
const CLICK_PX = 6;

const OPPOSITE: Record<EdgeSide, EdgeSide> = { left: "right", right: "left", top: "bottom", bottom: "top" };

type PinHit = PinPlace & { node: CanvasNodeLike };
/** Where a wire is held: a pin, or the side of a card that isn't a symbol. */
type WireEnd = Point & { node: CanvasNodeLike; side: EdgeSide; id?: string };
/** A wire whose end is moved to another place. */
interface Moved {
	edge: CanvasEdgeLike;
	which: "from" | "to";
}

/** Symbols in a selection of cards, null when there is anything else in it. */
const symbolsIn = (selection: CanvasItemLike[]): CanvasNodeLike[] | null => {
	const nodes = onlyNodes(selection);
	return nodes?.every(symbolOf) ? nodes : null;
};

/** Circuit symbols (from KiCad libraries): wires between their pins, turning, mirroring, labels. */
export const circuitsModule = defineModule({
	id: "circuits",
	name: "circuits.name",
	description: "circuits.desc",
	group: "drawing",
	defaultEnabled: true,
	guests: true,
	defaultSettings: {},
	dependsOn: ["icon-libraries", "edge-routing"],

	enable(ctx) {
		const { t } = ctx;
		/** Symbols on the boards shown now. */
		const symbols = new Set<CanvasNodeLike>();
		const pinsOf = (canvas: CanvasLike): PinHit[] => {
			const out: PinHit[] = [];
			for (const node of symbols) {
				if (canvas.nodes.get(node.id) !== node) {
					if (node.canvas === canvas) symbols.delete(node);
					continue;
				}
				const symbol = isHiddenNode(node) ? undefined : symbolOf(node);
				if (symbol) for (const pin of pinPlaces(node, symbol)) out.push({ ...pin, node });
			}
			return out;
		};
		/** Something else on the board, on top of the pin's symbol, is what the pointer is on. */
		const covered = (canvas: CanvasLike, pin: PinHit, at: Point) => {
			const top = canvas.hitTestNode?.(at, 0);
			return !!top && top !== pin.node && nodeType(top) !== "group" && !symbolOf(top);
		};
		const pinAt = (canvas: CanvasLike, evt: PointerEvent): PinHit | undefined => {
			const at = canvas.posFromEvt(evt);
			const pin = nearestPin(pinsOf(canvas), at, Math.min((evt.pointerType === "mouse" ? REACH.mouse : REACH.touch) / canvas.scale, REACH_BOARD));
			return pin && !covered(canvas, pin, at) ? pin : undefined;
		};

		const connect = (canvas: CanvasLike, from: WireEnd, to: Omit<WireEnd, "x" | "y">, moved?: Moved) => {
			if (moved) {
				const { edge, which } = moved;
				mutate(ctx, canvas, () => {
					const extra = ctx.data.edge(edge).get();
					const pins = { ...extra.pins };
					const floating = { ...extra.floating };
					if (to.id === undefined) delete pins[which];
					else pins[which] = to.id;
					delete floating[which];
					const end = { ...edge[which], node: to.node, side: to.side };
					if (which === "from") edge.update(end, edge.to);
					else edge.update(edge.from, end);
					ctx.data.edge(edge).set({ pins: Object.keys(pins).length ? pins : undefined, floating: Object.keys(floating).length ? floating : undefined, waypoints: undefined });
					canvas.markMoved(edge);
				});
				return;
			}
			const id = randomId();
			const pins = { ...(from.id === undefined ? {} : { from: from.id }), ...(to.id === undefined ? {} : { to: to.id }) };
			const data: CanvasEdgeData = { id, fromNode: from.node.id, fromSide: from.side, toNode: to.node.id, toSide: to.side, toEnd: "none", [SCHEMA_KEY]: { route: "orthogonal", pins } };
			mutate(ctx, canvas, () => canvas.importData({ nodes: [], edges: [data] }, false));
			const edge = canvas.edges.get(id);
			if (edge) ctx.events.emit("wire-added", canvas, edge);
		};

		/** The wire being drawn, one at a time. */
		let end: (() => void) | null = null;
		const draw = (canvas: CanvasLike, from: WireEnd, down: PointerEvent, moved?: Moved) => {
			end?.();
			const win = canvas.wrapperEl.win;
			const svg = canvas.canvasEl.createSvg("svg", { cls: "opc-wire-draft" });
			const line = svg.createSvg("path");
			const mark = svg.createSvg("circle", { attr: { r: 7 } });
			let pointer = down.pointerId;
			let held = true;
			let dragged = !!moved;
			moved?.edge.lineGroupEl.addClass("opc-wire-moving");

			const targetAt = (evt: PointerEvent): PinHit | undefined => {
				const near = nearestPin(pinsOf(canvas), canvas.posFromEvt(evt), Math.min(DROP_REACH / canvas.scale, DROP_REACH_BOARD));
				return near && (near.node !== from.node || near.id !== from.id) ? near : undefined;
			};
			const show = (evt: PointerEvent) => {
				const pin = targetAt(evt);
				const at = pin ?? canvas.posFromEvt(evt);
				const side = pin?.side ?? OPPOSITE[bestSide({ minX: from.x, minY: from.y, maxX: from.x, maxY: from.y }, at)];
				line.setAttribute("d", polylinePath(wireRoute(from, from.side, at, side, [from.node.getBBox(), ...(pin && pin.node !== from.node ? [pin.node.getBBox()] : [])])));
				mark.setAttribute("cx", String(at.x));
				mark.setAttribute("cy", String(at.y));
				mark.toggleClass("is-on", !!pin);
			};
			/** Ends on a pin, or on the side of a card that isn't a symbol. False: there is nothing here. */
			const finish = (evt: PointerEvent): boolean => {
				const pin = targetAt(evt);
				if (pin) {
					connect(canvas, from, pin, moved);
					return true;
				}
				const at = canvas.posFromEvt(evt);
				const node = canvas.hitTestNode?.(at, 0);
				if (!node || node === from.node || nodeType(node) === "group" || symbolOf(node)) return false;
				connect(canvas, from, { node, side: bestSide(node.getBBox(), from) }, moved);
				return true;
			};
			const move = (evt: PointerEvent) => {
				if (held && evt.pointerId !== pointer) return;
				if (held && Math.hypot(evt.clientX - down.clientX, evt.clientY - down.clientY) >= CLICK_PX) dragged = true;
				if (dragged || !held) show(evt);
			};
			const up = (evt: PointerEvent) => {
				if (!held || evt.pointerId !== pointer) return;
				held = false;
				// Pressed and let go in place: the next click says where it ends.
				if (!dragged && evt.type === "pointerup") return;
				if (evt.type === "pointerup") finish(evt);
				stop();
			};
			/** The next press (also when the release of this one never came). */
			const press = (evt: PointerEvent) => {
				if (evt.pointerId === pointer && held && evt === down) return;
				const onBoard = canvas.wrapperEl.contains(evt.target as Node) && !(evt.target as Element).closest(".canvas-controls, .canvas-card-menu, .canvas-menu-container");
				if (onBoard && evt.button === 0 && evt.isPrimary && finish(evt)) {
					evt.preventDefault();
					evt.stopImmediatePropagation();
					swallowClick(win);
				}
				pointer = evt.pointerId;
				stop();
			};
			const key = (evt: KeyboardEvent) => {
				if (evt.key !== "Escape") return;
				evt.preventDefault();
				evt.stopImmediatePropagation();
				stop();
			};
			const stop = () => {
				if (end === stop) end = null;
				win.removeEventListener("pointermove", move, true);
				win.removeEventListener("pointerup", up, true);
				win.removeEventListener("pointercancel", up, true);
				win.removeEventListener("pointerdown", press, true);
				win.removeEventListener("keydown", key, true);
				svg.remove();
				moved?.edge.lineGroupEl.removeClass("opc-wire-moving");
				canvas.wrapperEl.removeClass("opc-wiring");
				releaseTool(canvas, TOOL);
			};
			end = stop;
			claimTool(canvas, TOOL, stop);
			canvas.wrapperEl.addClass("opc-wiring");
			win.addEventListener("pointermove", move, true);
			win.addEventListener("pointerup", up, true);
			win.addEventListener("pointercancel", up, true);
			win.addEventListener("pointerdown", press, true);
			win.addEventListener("keydown", key, true);
			show(down);
		};
		ctx.register(() => end?.());

		/**
		 * A press on a wire: dragging it takes its nearer end to another pin. The core would measure from
		 * the middles of the cards' sides and take the wrong end of a wire on a tall chip.
		 */
		const grabWire = (canvas: CanvasLike, down: PointerEvent) => {
			const g = (down.target as Element | null)?.closest(".canvas-edges g");
			const edge = g && [...canvas.edges.values()].find((e) => e.lineGroupEl === g);
			const pins = edge && ctx.data.edge(edge).get().pins;
			// Like the core: a finger moves only the edge that is selected, any other one it scrolls past.
			if (!edge || !pins || (down.pointerType === "touch" && !canvas.selection.has(edge))) return;
			const place = (which: "from" | "to"): WireEnd => {
				const { node, side } = edge[which];
				return { node, ...(pinOf(node, pins[which]) ?? { side, ...anchor(node.getBBox(), side) }) };
			};
			const at = canvas.posFromEvt(down);
			const far = (p: Point) => Math.hypot(p.x - at.x, p.y - at.y);
			const [from, to] = [place("from"), place("to")];
			const which = far(from) < far(to) ? "from" : "to";
			// The click that follows still selects the wire.
			down.stopImmediatePropagation();
			const win = canvas.wrapperEl.win;
			const move = (evt: PointerEvent) => {
				if (evt.pointerId !== down.pointerId || Math.hypot(evt.clientX - down.clientX, evt.clientY - down.clientY) < CLICK_PX) return;
				done();
				if (canvas.edges.get(edge.id) !== edge) return;
				swallowClick(win);
				draw(canvas, which === "from" ? to : from, down, { edge, which });
			};
			const done = () => {
				win.removeEventListener("pointermove", move, true);
				for (const type of ["pointerup", "pointercancel", "pointerdown"]) win.removeEventListener(type, done, true);
			};
			win.addEventListener("pointermove", move, true);
			// A new press too: the release of this one may never come.
			for (const type of ["pointerup", "pointercancel", "pointerdown"]) win.addEventListener(type, done, true);
		};

		const orient = async (canvas: CanvasLike, nodes: CanvasNodeLike[], next: (s: SymbolInfo) => Pick<SymbolInfo, "turn" | "mirror">) => {
			const all = await Promise.all(
				nodes.map(async (node) => {
					const symbol = symbolOf(node);
					return { node, symbol, to: symbol ? ((await iconLibrariesHost.api?.orient(symbol, next(symbol))) ?? null) : null };
				}),
			);
			if (all.some((x) => !x.to)) new Notice(t("circuits.noLibrary"), 8000);
			mutate(ctx, canvas, () => {
				for (const { node, symbol, to } of all) {
					if (!symbol || !to || canvas.nodes.get(node.id) !== node || ctx.data.node(node).get().locked) continue;
					const k = node.width / symbol.w;
					const { info, origin, was } = to;
					node.setData({
						...node.getData(),
						file: to.file.path,
						// Around the symbol's own middle, so its pins stay on the grid.
						x: Math.round(node.x + (was[0] - origin[0]) * k),
						y: Math.round(node.y + (was[1] - origin[1]) * k),
						width: Math.round(info.w * k),
						height: Math.round(info.h * k),
					});
					ctx.data.node(node).set({ symbol: info });
					for (const edge of canvas.getEdgesForNode(node)) {
						const pins = ctx.data.edge(edge).get().pins;
						for (const which of ["from", "to"] as const) {
							const side = edge[which].node === node && info.pins.find((p) => p[0] === pins?.[which])?.[3];
							if (side) edge[which].side = side;
						}
						// Bends were made for the old places of the pins.
						if (ctx.data.edge(edge).get().waypoints) ctx.data.edge(edge).set({ waypoints: undefined });
						canvas.markMoved(edge);
					}
				}
			});
			for (const { node, to } of all) if (to) ctx.events.emit("symbol-turned", canvas, node);
			canvas.menu.render(true);
		};
		const turn = (canvas: CanvasLike, nodes: CanvasNodeLike[]) => void orient(canvas, nodes, (s) => ({ turn: (((s.turn ?? 0) + 90) % 360) as SymbolTurn, mirror: s.mirror }));
		// The drawing is mirrored before it is turned: as seen on the board, that turns the other way round.
		const mirror = (canvas: CanvasLike, nodes: CanvasNodeLike[]) => void orient(canvas, nodes, (s) => ({ turn: ((360 - (s.turn ?? 0)) % 360) as SymbolTurn, mirror: !s.mirror }));
		const editLabel = (canvas: CanvasLike, node: CanvasNodeLike) => {
			const symbol = symbolOf(node);
			if (!symbol || canvas.readonly) return;
			new TextPromptModal(ctx.app, t, { title: t("circuits.label"), help: t("circuits.label.help"), value: symbol.label, placeholder: "R1 10k" }, (label) =>
				mutate(ctx, canvas, () => ctx.data.node(node).set({ symbol: { ...symbolOf(node)!, label } })),
			).open();
		};
		/** In the toolbar of selected symbols, and as a command. */
		const action = (id: string, icon: string, name: string, order: number, fits: (nodes: CanvasNodeLike[] | null) => boolean, run: (canvas: CanvasLike, nodes: CanvasNodeLike[]) => void) => {
			ctx.addMenuButton({ id, icon, tooltip: () => name, order, isVisible: (selection) => fits(symbolsIn(selection)), onClick: ({ canvas, selection }) => run(canvas, symbolsIn(selection) ?? []) });
			canvasCommand(ctx, { id, name, icon, writable: true, can: (canvas) => fits(symbolsIn([...canvas.selection])) }, (canvas) => run(canvas, symbolsIn([...canvas.selection]) ?? []));
		};
		action("turn", "rotate-cw", t("circuits.turn"), 12, (nodes) => !!nodes?.length, turn);
		action("mirror", "flip-horizontal-2", t("circuits.mirror"), 13, (nodes) => !!nodes?.length, mirror);
		action("label", "tag", t("circuits.label"), 14, (nodes) => nodes?.length === 1, (canvas, nodes) => nodes[0] && editLabel(canvas, nodes[0]));

		const clear = (node: CanvasNodeLike) => {
			if (!symbols.delete(node) && !node.nodeEl.hasClass("opc-symbol")) return;
			node.nodeEl.removeClass("opc-symbol");
			node.nodeEl.querySelector(":scope > .opc-symbol-marks")?.remove();
		};

		ctx.decorateNodes({
			apply: (node, extra) => {
				const symbol = extra.symbol;
				if (!symbol) return clear(node);
				symbols.add(node);
				node.nodeEl.addClass("opc-symbol");
				const drawn = JSON.stringify([symbol.pins, symbol.w, symbol.h, symbol.label]);
				let marks = node.nodeEl.querySelector<HTMLElement>(":scope > .opc-symbol-marks");
				if (marks?.dataset.drawn === drawn) return;
				marks?.remove();
				marks = node.nodeEl.createDiv({ cls: "opc-symbol-marks" });
				marks.dataset.drawn = drawn;
				for (const [, x, y] of symbol.pins) {
					const dot = marks.createDiv({ cls: "opc-symbol-pin" });
					dot.style.left = `${(x / symbol.w) * 100}%`;
					dot.style.top = `${(y / symbol.h) * 100}%`;
				}
				if (symbol.label) marks.createDiv({ cls: `opc-symbol-label is-${labelPlace(symbol)}`, text: symbol.label, attr: { dir: "auto" } });
			},
			clear,
		});

		ctx.onCanvas((canvas) => {
			const root = canvas.wrapperEl;
			const free = (evt: PointerEvent) => !canvas.readonly && !activeTool(canvas) && symbols.size > 0 && !(evt.target as Element | null)?.closest(".canvas-controls, .canvas-card-menu, .canvas-menu-container, .canvas-path-label-wrapper, .opc-edge-handles");
			const down = (evt: PointerEvent) => {
				if (evt.button !== 0 || !evt.isPrimary || evt.ctrlKey || evt.metaKey || evt.shiftKey || !free(evt)) return;
				const pin = pinAt(canvas, evt);
				if (!pin) return grabWire(canvas, evt);
				evt.preventDefault();
				evt.stopImmediatePropagation();
				swallowClick(root.win);
				draw(canvas, pin, evt);
			};
			// The pointer says that a press here draws a wire.
			let lit: Element | null = null;
			const light = (pin?: PinHit) => {
				root.toggleClass("opc-on-pin", !!pin);
				const dot = pin ? (pin.node.nodeEl.querySelectorAll(":scope > .opc-symbol-marks > .opc-symbol-pin")[symbolOf(pin.node)?.pins.findIndex((p) => p[0] === pin.id) ?? -1] ?? null) : null;
				if (dot === lit) return;
				lit?.removeClass("is-on");
				lit = dot;
				lit?.addClass("is-on");
			};
			const hover = (evt: PointerEvent) => {
				// A finger doesn't hover; a pen may.
				if (evt.pointerType === "touch" || evt.buttons) return;
				light(free(evt) ? pinAt(canvas, evt) : undefined);
			};
			const leave = () => light();
			root.addEventListener("pointerdown", down, true);
			root.addEventListener("pointermove", hover);
			root.addEventListener("pointerleave", leave);
			// An arrow of the core dropped at a pin holds on to it; moved elsewhere it lets go.
			const undrop = onEdgeDropped(canvas, (edge, which, pos) => {
				const extra = ctx.data.edge(edge).get();
				const symbol = symbolOf(edge[which].node);
				const pin = symbol && nearestPin(pinPlaces(edge[which].node, symbol), pos, Math.min(DROP_REACH / canvas.scale, DROP_REACH_BOARD));
				if (pin?.id === extra.pins?.[which]) return;
				const pins = { ...extra.pins };
				const floating = { ...extra.floating };
				delete pins[which];
				if (pin) {
					pins[which] = pin.id;
					edge[which].side = pin.side;
					delete floating[which];
				}
				ctx.data.edge(edge).set({ pins: Object.keys(pins).length ? pins : undefined, floating: Object.keys(floating).length ? floating : undefined });
				canvas.markMoved(edge);
			});
			return () => {
				root.removeEventListener("pointerdown", down, true);
				root.removeEventListener("pointermove", hover);
				root.removeEventListener("pointerleave", leave);
				light();
				undrop();
			};
		});
	},
});

/** The click that ends this press is not a click on the card under it. */
function swallowClick(win: Window): void {
	const swallow = (evt: Event) => evt.stopImmediatePropagation();
	win.addEventListener("click", swallow, { capture: true, once: true });
	win.addEventListener("pointerup", () => win.setTimeout(() => win.removeEventListener("click", swallow, true), 50), { capture: true, once: true });
}
