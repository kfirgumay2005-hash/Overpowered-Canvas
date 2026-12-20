import { expect, it } from "vitest";
import { dailyPath, fillTemplate } from "./logic";

const f = (p: string) => `<${p}>`;
it("finds the daily note as the settings say", () => {
	expect(dailyPath({}, () => "2026-01-05")).toBe("2026-01-05.md");
	expect(dailyPath({ folder: "/Journal/", format: "YYYY/MM-DD" }, (p) => p)).toBe("Journal/YYYY/MM-DD.md");
});
it("fills a template", () => expect(fillTemplate("{{title}} {{date}} {{date:dddd}} {{ time }} {{other}}", "T", f)).toBe("T <YYYY-MM-DD> <dddd> <HH:mm> {{other}}"));
