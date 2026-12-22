/** Emoji as pictures: a PNG in the plugin's folder, drawn with this device's emoji, the same on all others. */
import { normalizePath, TFile, type App } from "obsidian";
import { ensureFolder } from "../../settings/files-folder";
import { emojiFileName } from "./logic";

/** Large enough to stay sharp when the picture is made bigger on the board. */
const FONT_PX = 320;

async function draw(emoji: string, fontFamily: string): Promise<ArrayBuffer | null> {
	const canvas = createEl("canvas");
	const side = FONT_PX * 2;
	canvas.width = side;
	canvas.height = side;
	const g = canvas.getContext("2d", { willReadFrequently: true });
	if (!g) return null;
	g.font = `${FONT_PX}px ${fontFamily}`;
	g.textAlign = "center";
	g.textBaseline = "middle";
	g.fillText(emoji, side / 2, side / 2);
	// Cut to what is drawn: emoji fonts leave different room around it.
	const { data } = g.getImageData(0, 0, side, side);
	let [minX, minY, maxX, maxY] = [side, side, -1, -1];
	for (let y = 0; y < side; y++)
		for (let x = 0; x < side; x++) {
			if (!data[(y * side + x) * 4 + 3]) continue;
			minX = Math.min(minX, x);
			maxX = Math.max(maxX, x);
			minY = Math.min(minY, y);
			maxY = y;
		}
	if (maxX < 0) return null;
	const cut = createEl("canvas");
	cut.width = maxX - minX + 1;
	cut.height = maxY - minY + 1;
	cut.getContext("2d")!.drawImage(canvas, -minX, -minY);
	const blob = await new Promise<Blob | null>((resolve) => cut.toBlob(resolve, "image/png"));
	return blob ? blob.arrayBuffer() : null;
}

/** The emoji's picture in the vault, made the first time it is used. */
export async function emojiPicture(app: App, filesFolder: string, emoji: string, fontFamily: string): Promise<TFile | null> {
	const folder = normalizePath(`${filesFolder}/Emoji`);
	const path = `${folder}/${emojiFileName(emoji)}`;
	const there = app.vault.getAbstractFileByPath(path);
	if (there instanceof TFile) return there;
	const png = await draw(emoji, fontFamily);
	if (!png) return null;
	await ensureFolder(app, folder);
	return app.vault.createBinary(path, png);
}
