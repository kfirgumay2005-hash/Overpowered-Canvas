import { setIcon, setTooltip, Setting } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import type { CardComment } from "../../data/schema";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { ChoiceModal } from "../../ui/choice-modal";
import { showPopover } from "../../ui/picker";
import { canvasCommand, goToCard, mutate, onlyNodes, pressThrough, randomId, selectedNodes } from "../shared";

interface CommentSettings {
	/** Signs new comments ("" = unsigned). */
	author: string;
}
type Ctx = ModuleContext<CommentSettings>;

const open = (list: readonly CardComment[] | undefined) => (list ?? []).filter((c) => !c.done).length;

/** The thread of one card. */
function thread(ctx: Ctx, anchor: HTMLElement, node: CanvasNodeLike): void {
	const { t } = ctx;
	const list = () => ctx.data.node(node).get().comments ?? [];
	const save = (next: CardComment[]) => {
		const ok = mutate(ctx, node.canvas, () => ctx.data.node(node).set({ comments: next.length ? next : undefined }));
		if (ok) ctx.events.emit("comments-changed", node.canvas, node, open(next));
	};
	const signed = () => ({ id: randomId(8), created: Date.now(), ...(ctx.settings.author.trim() ? { author: ctx.settings.author.trim() } : {}) });
	showPopover(anchor, (el) => {
		el.addClass("opc-comments");
		const draw = () => {
			el.empty();
			const readonly = node.canvas.readonly;
			const box = el.createDiv({ cls: "opc-comment-list" });
			const line = (parent: HTMLElement, c: { text: string; created: number; author?: string }) => {
				const head = parent.createDiv({ cls: "opc-comment-head" });
				head.createSpan({ cls: "opc-comment-who", text: [c.author, new Date(c.created).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })].filter(Boolean).join(" · ") });
				parent.createDiv({ cls: "opc-comment-text", text: c.text, attr: { dir: "auto" } });
				return head;
			};
			const tool = (head: HTMLElement, icon: string, label: string, run: () => void) => {
				if (readonly) return;
				const b = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
				setIcon(b, icon);
				setTooltip(b, label);
				b.addEventListener("click", run);
			};
			const all = list();
			if (!all.length) box.createDiv({ cls: "opc-comment-none", text: t("comments.none") });
			for (const c of all) {
				const item = box.createDiv({ cls: "opc-comment", attr: { "data-id": c.id } });
				item.toggleClass("is-done", !!c.done);
				const head = line(item, c);
				const change = (patch: Partial<CardComment> | null) => {
					save(list().flatMap((x) => (x.id !== c.id ? [x] : patch ? [{ ...x, ...patch }] : [])));
					draw();
				};
				tool(head, c.done ? "rotate-ccw" : "check", t(c.done ? "comments.reopen" : "comments.resolve"), () => change({ done: c.done ? undefined : true }));
				tool(head, "trash-2", t("comments.delete"), () => change(null));
				for (const r of c.replies ?? []) line(item.createDiv({ cls: "opc-comment mod-reply" }), r);
				if (!readonly && !c.done) field(item, t("comments.reply"), (text) => change({ replies: [...(c.replies ?? []), { ...signed(), text }] }));
			}
			if (!readonly) {
				const input = field(el, t("comments.add"), (text) => {
					save([...list(), { ...signed(), text }]);
					draw();
				});
				input.addClass("mod-new");
				if (!all.length) window.setTimeout(() => input.focus());
			}
		};
		const field = (parent: HTMLElement, label: string, send: (text: string) => void) => {
			const row = parent.createDiv({ cls: "opc-comment-field" });
			const input = row.createEl("textarea", { attr: { rows: "1", placeholder: label, "aria-label": label, dir: "auto" } });
			const submit = () => input.value.trim() && send(input.value.trim());
			input.addEventListener("keydown", (e) => {
				e.stopPropagation();
				if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
				e.preventDefault();
				submit();
			});
			const b = row.createEl("button", { cls: "clickable-icon opc-comment-send", attr: { "aria-label": label } });
			setIcon(b, "send");
			b.addEventListener("click", submit);
			return input;
		};
		draw();
	});
}

/** Comments on cards: a thread with answers that can be resolved; cards with open comments show how many. */
export const commentsModule = defineModule<CommentSettings>({
	id: "comments",
	name: "comments.name",
	description: "comments.desc",
	group: "nodes",
	defaultEnabled: true,
	defaultSettings: { author: "" },
	sanitizeSettings: (raw, defaults) => {
		const a = (raw as Partial<CommentSettings> | null)?.author;
		return { author: typeof a === "string" ? a : defaults.author };
	},

	enable(ctx) {
		const { t } = ctx;
		const badgeOf = (node: CanvasNodeLike) => node.nodeEl.querySelector<HTMLElement>(":scope > .opc-comment-badge");
		const show = (node: CanvasNodeLike) => thread(ctx, badgeOf(node) ?? node.nodeEl, node);

		ctx.addMenuButton({
			id: "comments",
			icon: "message-square",
			tooltip: () => t("comments.open"),
			order: 620,
			readonly: true,
			command: false,
			isVisible: (sel) => onlyNodes(sel)?.length === 1,
			onClick: ({ canvas, buttonEl }) => {
				const node = selectedNodes(canvas)[0];
				if (node) thread(ctx, buttonEl, node);
			},
		});
		canvasCommand(ctx, { id: "open", name: t("comments.open"), icon: "message-square", can: (c) => selectedNodes(c).length === 1 }, (c) => show(selectedNodes(c)[0]!));
		canvasCommand(ctx, { id: "list", name: t("comments.list"), icon: "messages-square" }, (canvas: CanvasLike) => {
			const choices = [...canvas.nodes.values()].flatMap((n) =>
				(ctx.data.node(n).get().comments ?? []).map((c) => ({ id: `${n.id}:${c.id}`, label: c.text, icon: c.done ? "check" : "message-square" })),
			);
			new ChoiceModal(ctx.app, t(choices.length ? "comments.list" : "comments.none"), choices, (id) => {
				const card = id.slice(0, id.lastIndexOf(":"));
				goToCard(canvas, card);
				const node = canvas.nodes.get(card);
				if (node) window.setTimeout(() => show(node), 400);
			}).open();
		});

		ctx.decorateNodes({
			apply: (node, extra) => {
				const count = open(extra.comments);
				let badge = badgeOf(node);
				if (!extra.comments?.length) return void badge?.remove();
				if (!badge) {
					badge = node.nodeEl.createDiv({ cls: "opc-comment-badge", attr: { role: "button" } });
					setIcon(badge.createSpan(), "message-square");
					badge.createSpan({ cls: "opc-comment-count" });
					const stop = (e: Event) => e.stopPropagation();
					badge.addEventListener("pointerdown", stop);
					badge.addEventListener("dblclick", stop);
					badge.addEventListener("click", (e) => {
						e.stopPropagation();
						thread(ctx, e.currentTarget as HTMLElement, node);
					});
				}
				badge.toggleClass("is-done", count === 0);
				badge.setAttr("aria-label", t("comments.badge", { count }));
				badge.querySelector(".opc-comment-count")!.setText(count ? String(count) : "✓");
			},
			clear: (node) => badgeOf(node)?.remove(),
		});
		ctx.onCanvas((canvas) => pressThrough(canvas, ".opc-comment-badge"));
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("comments.author.name"))
			.setDesc(ctx.t("comments.author.desc"))
			.addText((x) => x.setValue(ctx.settings.author).onChange((v) => void ctx.updateSettings({ author: v })));
	},
});
