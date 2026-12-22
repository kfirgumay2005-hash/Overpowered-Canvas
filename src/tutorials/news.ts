/** Which tutorials came with an update. Pure, unit-tested. */
import type { PluginSettings } from "../settings/settings";

/** The tutorials there were before the plugin kept track of them (0.26.1): not news to anyone. */
const BEFORE_NEWS =
	"basics notes shapes edges drawing layers present present-layers mindmap columns columns-down toc auto-headers handwriting paper navigate organize markdown select blocks vault style big direction pdf pages arrows bars images file smart-groups indent font-size shortcuts flowshapes review cardtools comments filter looks build noteviews icons".split(" ");

/**
 * Notes tutorials this vault hasn't had before; returns their ids. In a new installation nothing is
 * news. Returns null when there was nothing to write down.
 */
export function noteNewTutorials(state: PluginSettings["tutorials"], catalog: readonly string[], firstRun: boolean): string[] | null {
	const known = new Set(state.known.length ? state.known : firstRun ? catalog : BEFORE_NEWS);
	const added = catalog.filter((id) => !known.has(id) && !state.done.includes(id));
	if (state.known.length && catalog.every((id) => known.has(id))) return null;
	state.known = [...new Set([...known, ...catalog])];
	if (added.length) {
		state.fresh = [...new Set([...state.fresh, ...added])];
		state.unread = true;
	}
	return added;
}
