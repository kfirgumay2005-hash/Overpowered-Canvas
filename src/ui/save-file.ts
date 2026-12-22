import { Platform, type App, type TFile } from "obsidian";

/** Writes the file: native save dialog on desktop, the vault's attachment folder on mobile. */
export async function saveFile(app: App, canvasFile: TFile | null, name: string, data: ArrayBuffer | string): Promise<string | null> {
	const electron = (window as unknown as { electron?: { remote?: { dialog?: { showSaveDialog(opts: object): Promise<{ canceled: boolean; filePath?: string }> } } } }).electron;
	const nodeRequire = (window as unknown as { require?: (m: string) => unknown }).require;
	if (Platform.isDesktopApp && electron?.remote?.dialog && nodeRequire) {
		const ext = name.split(".").pop() ?? "png";
		const res = await electron.remote.dialog.showSaveDialog({ defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }], properties: ["showOverwriteConfirmation"] });
		if (res.canceled || !res.filePath) return null;
		const fs = nodeRequire("fs") as { promises: { writeFile(p: string, d: Uint8Array | string): Promise<void> } };
		await fs.promises.writeFile(res.filePath, typeof data === "string" ? data : new Uint8Array(data));
		return res.filePath;
	}
	const path = await app.fileManager.getAvailablePathForAttachment(name, canvasFile?.path);
	if (typeof data === "string") await app.vault.create(path, data);
	else await app.vault.createBinary(path, data);
	return path;
}
