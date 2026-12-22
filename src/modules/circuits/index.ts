import { Notice } from "obsidian";
import { defineModule } from "../../core/module";
import { anchor, bestSide, polylinePath, wireRoute } from "../../geometry/routing";
import type { CanvasEdgeData, EdgeSide } from "../../data/json-canvas";
import { SCHEMA_KEY, SYMBOL_PARTS, type SymbolColors, type SymbolInfo, type SymbolTurn } from "../../data/schema";
import type { CanvasEdgeLike, CanvasItemLike, CanvasLike, CanvasNodeLike, Point } from "../../internals/types";
import { routeEdge, routingState } from "../edge-routing";
import { showPopover } from "../../ui/picker";
import { colorSwatches, toHex } from "../../ui/swatches";
import { iconLibrariesHost } from "../icon-libraries/api";
import { activeTool, canvasCommand, centerOn, claimTool, isEdgeOffBoard, isHiddenNode, mutate, nodeType, onEdgeDropped, onlyNodes, randomId, releaseTool } from "../shared";
import { circuitsHost } from "./api";
import { mergeWires, splitWire, takenSides } from "./joints";
import { LabelModal } from "./label-modal";
import { numberAndValue, partsRows, partsTable, withTable } from "./parts";
import { JOINT, jointInfo, jointSide, labelPlace, nearestPin, pinOf, pinPlaces, symbolOf, tapAt, type PinPlace, type Tap } from "./pins";

const TOOL = "wire";
/** How far from a pin a press still takes it (screen px), and the most of the board that may be. */
const REACH = { mouse: 10, touch: 18 };
const REACH_BOARD = 16;
/** Dropping is easier than taking: nothing else is meant there. */
const DROP_REACH = 26;
const DROP_REACH_BOARD = 40;
/** The same for the middle of a wire: closer, it is long and easy to hit. */
const TAP_REACH = 12;
const TAP_REACH_BOARD = 20;
/** A press that moves less is a click: the wire then follows the pointer to the next click. */
const CLICK_PX = 6;

const OPPOSITE: Record<EdgeSide, EdgeSide> = { left: "right", right: "left", top: "bottom", bottom: "top" };

/** What the parts of a symbol look like when nothing was chosen. */
const SYMBOL_COLORS: Required<SymbolColors> = { lines: "#c25450", body: "#c25450", names: "#2f9494", numbers: "#c25450", label: "var(--text-normal)" };
/** Where a part is in the drawing; a resistor has no pin names, say. The label is always there. */
const PART_IN_DRAWING: Partial<Record<keyof SymbolColors, string>> = { lines: '[stroke="#c25450"]', body: "[fill-opacity]", names: 'text[fill="#2f9494"]', numbers: 'text[fill="#c25450"]' };
const hasPart = (el: HTMLElement, part: keyof SymbolColors) => {
	const drawing = el.querySelector(".opc-icon-drawing");
	const where = PART_IN_DRAWING[part];
	return !drawing || !where || !!drawing.querySelector(where);
};
const paint = (el: HTMLElement, colors: SymbolColors | undefined) => {
	for (const part of SYMBOL_PARTS) {
		const color = colors?.[part];
		el.toggleClass(`opc-symbol-own-${part}`, !!color);
		if (color) el.style.setProperty(`--opc-symbol-${part}`, color);
		else el.style.removeProperty(`--opc-symbol-${part}`);
	}
};

type PinHit = PinPlace & { node: CanvasNodeLike };
/** Where a wire is held: a pin, or the side of a card that isn't a symbol. */
type WireEnd = Point & { node: CanvasNodeLike; side: EdgeSide; id?: string; free?: boolean };
/** Where a wire can end: a pin, a card's side, or the middle of another wire. */
type Target = Omit<WireEnd, "x" | "y"> | { edge: CanvasEdgeLike; tap: Tap };
/** A wire whose end is moved to another place. */
interface Moved {
	edge: CanvasEdgeLike;
	which: "from" | "to";
}

/** Symbols in a selection of cards, null when there is anything else in it. Dots where wires meet don't count. */
const symbolsIn = (selection: CanvasItemLike[]): CanvasNodeLike[] | null => {
	const nodes = onlyNodes(selection);
	return nodes?.every(symbolOf) ? nodes.filter((node) => !symbolOf(node)?.joint) : null;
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

		const jointsOf = (canvas: CanvasLike) => [...symbols].filter((node) => canvas.nodes.get(node.id) === node && symbolOf(node)?.joint);
		/** A dot with two wires is one wire again, and one with none is gone. */
		const tidy = (canvas: CanvasLike): boolean => {
			let changed = false;
			for (const node of jointsOf(canvas)) {
				const wires = canvas.getEdgesForNode(node);
				const pinned = wires.every((edge) => (["from", "to"] as const).some((which) => edge[which].node === node && ctx.data.edge(edge).get().pins?.[which]));
				if (wires.length === 1 || wires.length > 2 || !pinned) continue;
				const [one, other] = wires;
				const merged = one && other && mergeWires(one.getData(), other.getData(), node.id, { x: node.x + node.width / 2, y: node.y + node.height / 2 });
				for (const edge of wires) canvas.removeEdge(edge);
				canvas.removeNode(node);
				if (merged) canvas.importData({ nodes: [], edges: [merged] }, false);
				changed = true;
			}
			return changed;
		};
		// After wires or symbols were deleted, within the same undo step: the core saves a moment later.
		const untidy = new Set<CanvasLike>();
		ctx.on("edge-removed", ({ canvas }) => {
			if (untidy.has(canvas)) return;
			untidy.add(canvas);
			queueMicrotask(() => {
				untidy.delete(canvas);
				if (!canvas.readonly && tidy(canvas)) canvas.requestSave();
			});
		});

		/** Ends a wire in the middle of another one: a dot there, with both halves of that wire on it. */
		const join = async (canvas: CanvasLike, from: WireEnd, edge: CanvasEdgeLike, tap: Tap, moved?: Moved) => {
			const file = await iconLibrariesHost.api?.joint();
			if (!file || canvas.edges.get(edge.id) !== edge || canvas.nodes.get(from.node.id) !== from.node || (moved && canvas.edges.get(moved.edge.id) !== moved.edge)) return;
			const id = randomId();
			let joined = false;
			mutate(ctx, canvas, () => {
				const data = edge.getData();
				canvas.removeEdge(edge);
				canvas.importData(
					{
						nodes: [{ id, type: "file", file: file.path, x: tap.x - JOINT / 2, y: tap.y - JOINT / 2, width: JOINT, height: JOINT, ...(data.color ? { color: data.color } : {}), [SCHEMA_KEY]: { sticker: true, symbol: jointInfo() } }],
						edges: splitWire(data, tap, id, randomId()),
					},
					false,
				);
				const node = canvas.nodes.get(id);
				if (!node) return;
				joined = true;
				symbols.add(node);
				connect(canvas, from, { node, side: tap.from, id: tap.from, free: true }, moved);
			});
			if (joined) canvas.requestFrame();
		};

		/** On a dot, the wire takes a side that has none yet. */
		const seated = <T extends Omit<WireEnd, "x" | "y">>(canvas: CanvasLike, end: T, toward: Point, except?: CanvasEdgeLike): T => {
			if (!end.free) return end;
			const { x, y, width, height } = end.node;
			const side = jointSide({ x: x + width / 2, y: y + height / 2 }, toward, takenSides([...canvas.getEdgesForNode(end.node)].filter((e) => e !== except), end.node.id));
			return { ...end, side, id: side };
		};

		const connect = (canvas: CanvasLike, start: WireEnd, target: Omit<WireEnd, "x" | "y">, moved?: Moved) => {
			const to = seated(canvas, target, start, moved?.edge);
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
					tidy(canvas);
				});
				return;
			}
			const box = to.node.getBBox();
			const from = seated(canvas, start, { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 });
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

			/** The other wires, as they are drawn: nothing moves meanwhile. */
			let wires: { edge: CanvasEdgeLike; points: Point[] }[] | null = null;
			const readWires = () =>
				[...canvas.edges.values()].flatMap((edge) => {
					const extra = ctx.data.edge(edge).get();
					// One that starts at the same pin is connected already.
					const same = (["from", "to"] as const).some((which) => edge[which].node === from.node && (from.free || extra.pins?.[which] === from.id));
					const points = edge === moved?.edge || same || !extra.pins || isEdgeOffBoard(edge) ? undefined : routeEdge(edge, extra, routingState.defaultRoute, 0)?.points;
					return points ? [{ edge, points }] : [];
				});
			const targetAt = (evt: PointerEvent): { pin?: PinHit; tap?: Tap; edge?: CanvasEdgeLike } => {
				const at = canvas.posFromEvt(evt);
				const near = nearestPin(pinsOf(canvas), at, Math.min(DROP_REACH / canvas.scale, DROP_REACH_BOARD));
				const pin = near && (near.node !== from.node || (near.id !== from.id && !from.free)) ? near : undefined;
				const away = (p: Point) => Math.hypot(p.x - at.x, p.y - at.y);
				// Right at a pin, the pin is meant and not the wire that is on it.
				if (pin && away(pin) <= REACH.mouse / canvas.scale) return { pin };
				let best: { tap: Tap; edge: CanvasEdgeLike } | undefined;
				for (const { edge, points } of (wires ??= readWires())) {
					const tap = tapAt(points, at, Math.min(TAP_REACH / canvas.scale, TAP_REACH_BOARD));
					if (tap && (!best || away(tap) < away(best.tap))) best = { tap, edge };
				}
				return best && !(pin && away(pin) < away(best.tap)) ? best : { pin };
			};
			const show = (evt: PointerEvent) => {
				const { pin, tap } = targetAt(evt);
				const at = pin ?? tap ?? canvas.posFromEvt(evt);
				const side = pin?.side ?? OPPOSITE[bestSide({ minX: from.x, minY: from.y, maxX: from.x, maxY: from.y }, at)];
				line.setAttribute("d", polylinePath(wireRoute(from, from.side, at, side, [...(from.free ? [] : [from.node.getBBox()]), ...(pin && !pin.free && pin.node !== from.node ? [pin.node.getBBox()] : [])], 20, { a: from.free, b: !!tap || pin?.free })));
				mark.setAttribute("cx", String(at.x));
				mark.setAttribute("cy", String(at.y));
				mark.toggleClass("is-on", !!pin || !!tap);
			};
			/** Ends on a pin, or on the side of a card that isn't a symbol. False: there is nothing here. */
			const finish = (evt: PointerEvent): boolean => {
				const { pin, tap, edge } = targetAt(evt);
				if (pin) {
					connect(canvas, from, pin, moved);
					return true;
				}
				if (tap && edge) {
					void join(canvas, from, edge, tap, moved);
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
				if (!dragged && evt.type === "pointerup") {
					if (!from.free) return;
					// A dot is a card one can also select, to move it.
					stop();
					canvas.selectOnly(from.node);
					return;
				}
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
			new LabelModal(ctx.app, t, numberAndValue(symbol), ({ number, value }) => {
				const now = symbolOf(node);
				if (!now || canvas.nodes.get(node.id) !== node) return;
				const { label: _, value: __, ...rest } = now;
				mutate(ctx, canvas, () => ctx.data.node(node).set({ symbol: { ...rest, ...(number ? { label: number } : {}), ...(value ? { value } : {}) } }));
			}).open();
		};
		/** In the toolbar of selected symbols, and as a command. */
		const action = (id: string, icon: string, name: string, order: number, fits: (nodes: CanvasNodeLike[] | null) => boolean, run: (canvas: CanvasLike, nodes: CanvasNodeLike[]) => void) => {
			ctx.addMenuButton({ id, icon, tooltip: () => name, order, isVisible: (selection) => fits(symbolsIn(selection)), onClick: ({ canvas, selection }) => run(canvas, symbolsIn(selection) ?? []) });
			canvasCommand(ctx, { id, name, icon, writable: true, can: (canvas) => fits(symbolsIn([...canvas.selection])) }, (canvas) => run(canvas, symbolsIn([...canvas.selection]) ?? []));
		};
		action("turn", "rotate-cw", t("circuits.turn"), 12, (nodes) => !!nodes?.length, turn);
		action("mirror", "flip-horizontal-2", t("circuits.mirror"), 13, (nodes) => !!nodes?.length, mirror);
		action("label", "tag", t("circuits.label"), 14, (nodes) => nodes?.length === 1, (canvas, nodes) => nodes[0] && editLabel(canvas, nodes[0]));

		/** A color for each part of the selected symbols. */
		const editColors = (canvas: CanvasLike, nodes: CanvasNodeLike[], anchor: HTMLElement) => {
			const first = nodes[0];
			if (!first || canvas.readonly) return;
			let flush = () => {};
			const of = (node: CanvasNodeLike) => ctx.data.node(node).get().symbolColors;
			const save = (next: (now: SymbolColors | undefined) => SymbolColors | undefined) =>
				mutate(ctx, canvas, () => {
					for (const node of nodes) if (canvas.nodes.get(node.id) === node) ctx.data.node(node).set({ symbolColors: next(of(node)) });
				});
			showPopover(
				anchor,
				(el) => {
					el.addClass("opc-symbol-colors");
					const fill = () => {
						el.empty();
						el.createDiv({ cls: "opc-picker-title", text: t("circuits.colors") });
						flush = colorSwatches(
							el,
							SYMBOL_PARTS.filter((id) => nodes.some((node) => hasPart(node.nodeEl, id))).map((id) => ({ id, label: t(`circuits.colors.${id}`), color: of(first)?.[id] ?? toHex(SYMBOL_COLORS[id], first.nodeEl) })),
							{
								preview: (part, color) => nodes.forEach((node) => paint(node.nodeEl, { ...of(node), [part]: color })),
								commit: (part, color) => save((now) => ({ ...now, [part]: color })),
								reset: {
									label: t("effects.colors.reset"),
									run: () => {
										save(() => undefined);
										fill();
									},
								},
							},
						);
					};
					fill();
				},
				() => flush(),
			);
		};
		ctx.addMenuButton({ id: "symbol-colors", icon: "paint-bucket", tooltip: () => t("circuits.colors"), order: 15, command: false, isVisible: (selection) => !!symbolsIn(selection)?.length, onClick: ({ canvas, selection, buttonEl }) => editColors(canvas, symbolsIn(selection) ?? [], buttonEl) });
		canvasCommand(ctx, { id: "colors", name: t("circuits.colors"), icon: "paint-bucket", writable: true, can: (canvas) => !!symbolsIn([...canvas.selection])?.length }, (canvas) =>
			editColors(canvas, symbolsIn([...canvas.selection]) ?? [], canvas.menu.menuEl.querySelector<HTMLElement>(".opc-menu-symbol-colors") ?? canvas.menu.menuEl),
		);

		const partsOn = (canvas: CanvasLike) => [...canvas.nodes.values()].flatMap((node) => (node.nodeEl.hasClass("opc-page-hidden") ? [] : (symbolOf(node) ?? [])));
		const listParts = (canvas: CanvasLike) => {
			const rows = partsRows(partsOn(canvas));
			if (!rows.length) return void new Notice(t("circuits.noParts"));
			const table = partsTable(rows, { numbers: t("circuits.number"), value: t("circuits.value"), part: t("circuits.part"), count: t("circuits.count") });
			const there = [...canvas.nodes.values()].find((node) => nodeType(node) === "text" && !isHiddenNode(node) && ctx.data.node(node).get().partsList);
			const id = there?.id ?? randomId();
			mutate(ctx, canvas, () => {
				if (there) {
					const data = there.getData();
					return void there.setData({ ...data, text: withTable(data.text ?? "", table) });
				}
				const boxes = [...symbols].filter((node) => canvas.nodes.get(node.id) === node && !isHiddenNode(node)).map((node) => node.getBBox());
				const x = Math.min(...boxes.map((b) => b.minX));
				const y = Math.max(...boxes.map((b) => b.maxY));
				const height = Math.min(900, 80 + rows.length * 40);
				canvas.importData({ nodes: [{ id, type: "text", text: table, x: Math.round(x), y: Math.round(y + 100), width: 440, height, [SCHEMA_KEY]: { partsList: true } }], edges: [] }, false);
			});
			const card = canvas.nodes.get(id);
			if (!card) return;
			canvas.selectOnly(card);
			centerOn(canvas, card);
		};
		canvasCommand(ctx, { id: "parts", name: t("circuits.parts"), icon: "table", writable: true, can: (canvas) => partsOn(canvas).length > 0 }, listParts);
		circuitsHost.api = { listParts };
		ctx.register(() => (circuitsHost.api = null));

		/** Marks the pins nothing is connected to; they are only shown when the user asks for it. */
		const checking = new Map<CanvasLike, number>();
		const checkPins = (canvas: CanvasLike) => {
			const wired = new Set<string>();
			for (const edge of canvas.edges.values()) {
				const pins = ctx.data.edge(edge).get().pins;
				for (const which of ["from", "to"] as const) if (pins?.[which] !== undefined) wired.add(JSON.stringify([edge[which].node.id, pins[which]]));
			}
			const mine = [...symbols].flatMap((node) => {
				const symbol = canvas.nodes.get(node.id) === node ? symbolOf(node) : undefined;
				return symbol ? [{ node, symbol, pins: pinPlaces(node, symbol) }] : [];
			});
			// Two pins in one place touch: a ground symbol put right on a pin.
			const placeOf = (p: Point) => `${Math.round(p.x)},${Math.round(p.y)}`;
			const at = new Map<string, number>();
			for (const { symbol, pins } of mine) if (!symbol.joint) for (const pin of pins) at.set(placeOf(pin), (at.get(placeOf(pin)) ?? 0) + 1);
			for (const { node, symbol, pins } of mine) {
				if (symbol.joint) continue;
				const dots = node.nodeEl.querySelectorAll(":scope > .opc-symbol-marks > .opc-symbol-pin");
				pins.forEach((pin, i) => dots[i]?.toggleClass("is-open", !wired.has(JSON.stringify([node.id, pin.id])) && (at.get(placeOf(pin)) ?? 0) < 2 && !symbol.nc?.includes(pin.id)));
			}
		};
		const checkSoon = (canvas: CanvasLike) => {
			if (!symbols.size || checking.has(canvas)) return;
			const win = canvas.wrapperEl.win;
			checking.set(canvas, win.requestAnimationFrame(() => {
				checking.delete(canvas);
				checkPins(canvas);
			}));
		};
		for (const hook of ["edge-added", "edge-removed", "edge-set-data", "edge-extra-change"] as const) ctx.on(hook, (edge) => checkSoon(edge.canvas));
		for (const hook of ["node-moved", "node-removed"] as const) ctx.on(hook, (node) => checkSoon(node.canvas));
		ctx.register(() => {
			for (const [canvas, frame] of checking) canvas.wrapperEl.win.cancelAnimationFrame(frame);
		});

		const clear = (node: CanvasNodeLike) => {
			if (!symbols.delete(node) && !node.nodeEl.hasClass("opc-symbol")) return;
			node.nodeEl.removeClasses(["opc-symbol", "opc-joint"]);
			paint(node.nodeEl, undefined);
			node.nodeEl.querySelector(":scope > .opc-symbol-marks")?.remove();
		};

		ctx.decorateNodes({
			apply: (node, extra) => {
				const symbol = extra.symbol;
				if (!symbol) return clear(node);
				symbols.add(node);
				node.nodeEl.addClass("opc-symbol");
				node.nodeEl.toggleClass("opc-joint", !!symbol.joint);
				paint(node.nodeEl, extra.symbolColors);
				checkSoon(node.canvas);
				const drawn = JSON.stringify([symbol.pins, symbol.w, symbol.h, symbol.label, symbol.value]);
				let marks = node.nodeEl.querySelector<HTMLElement>(":scope > .opc-symbol-marks");
				if (marks?.dataset.drawn === drawn) return;
				marks?.remove();
				marks = node.nodeEl.createDiv({ cls: "opc-symbol-marks" });
				marks.dataset.drawn = drawn;
				// All pins of a dot are in one place.
				for (const [, x, y] of symbol.joint ? symbol.pins.slice(0, 1) : symbol.pins) {
					const dot = marks.createDiv({ cls: "opc-symbol-pin" });
					dot.style.left = `${(x / symbol.w) * 100}%`;
					dot.style.top = `${(y / symbol.h) * 100}%`;
				}
				if (!symbol.label && !symbol.value) return;
				const label = marks.createDiv({ cls: `opc-symbol-label is-${labelPlace(symbol)}` });
				if (symbol.label) label.createDiv({ text: symbol.label, attr: { dir: "auto" } });
				if (symbol.value) label.createDiv({ cls: "opc-symbol-value", text: symbol.value, attr: { dir: "auto" } });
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
				// A selected dot is moved, like any card.
				if (pin.free && canvas.selection.has(pin.node)) return;
				evt.preventDefault();
				evt.stopImmediatePropagation();
				swallowClick(root.win);
				draw(canvas, pin, evt);
			};
			// The pointer says that a press here draws a wire.
			let lit: Element | null = null;
			const light = (pin?: PinHit) => {
				root.toggleClass("opc-on-pin", !!pin);
				const dot = pin ? (pin.node.nodeEl.querySelectorAll(":scope > .opc-symbol-marks > .opc-symbol-pin")[pin.free ? 0 : symbolOf(pin.node)?.pins.findIndex((p) => p[0] === pin.id) ?? -1] ?? null) : null;
				if (dot === lit) return;
				lit?.removeClass("is-on");
				lit = dot;
				lit?.addClass("is-on");
			};
			const hover = (evt: PointerEvent) => {
				// A finger doesn't hover; a pen may.
				if (evt.pointerType === "touch" || evt.buttons) return;
				const pin = free(evt) ? pinAt(canvas, evt) : undefined;
				light(pin?.free && canvas.selection.has(pin.node) ? undefined : pin);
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
