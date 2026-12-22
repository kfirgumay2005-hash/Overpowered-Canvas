import { expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ Platform: {}, requestUrl: vi.fn(), normalizePath: (p: string) => p, TFile: class {}, TFolder: class {} }));
const { newestFirst } = await import("./kicad-sources");

it("the newest KiCad comes first", () => {
	expect(newestFirst(["8.0", "10.0", "backup", "9.0"])).toEqual(["10.0", "9.0", "8.0", "backup"]);
});
