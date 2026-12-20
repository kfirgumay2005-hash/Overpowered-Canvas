/** A minimal ZIP writer (stored, not compressed; UTF-8 names). Pure, unit-tested; works on mobile. */

export interface ZipEntry {
	path: string;
	data: Uint8Array | string;
}

const TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

export function crc32(data: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

export function zip(entries: readonly ZipEntry[], when = new Date()): Uint8Array<ArrayBuffer> {
	const enc = new TextEncoder();
	const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
	const date = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
	const files = entries.map((e) => {
		const data = typeof e.data === "string" ? enc.encode(e.data) : e.data;
		return { name: enc.encode(e.path), data, crc: crc32(data), offset: 0 };
	});
	const size = files.reduce((n, f) => n + 30 + f.name.length + f.data.length + 46 + f.name.length, 22);
	const out = new Uint8Array(new ArrayBuffer(size));
	const view = new DataView(out.buffer);
	let at = 0;
	const u16 = (v: number) => (view.setUint16(at, v, true), (at += 2));
	const u32 = (v: number) => (view.setUint32(at, v, true), (at += 4));
	const bytes = (b: Uint8Array) => (out.set(b, at), (at += b.length));
	/** The fields the local and the central headers share. */
	const common = (f: (typeof files)[number]) => {
		u16(20);
		u16(0x0800);
		u16(0);
		u16(time);
		u16(date);
		u32(f.crc);
		u32(f.data.length);
		u32(f.data.length);
		u16(f.name.length);
		u16(0);
	};
	for (const f of files) {
		f.offset = at;
		u32(0x04034b50);
		common(f);
		bytes(f.name);
		bytes(f.data);
	}
	const start = at;
	for (const f of files) {
		u32(0x02014b50);
		u16(20);
		common(f);
		u16(0);
		u16(0);
		u16(0);
		u32(0);
		u32(f.offset);
		bytes(f.name);
	}
	const length = at - start;
	u32(0x06054b50);
	u16(0);
	u16(0);
	u16(files.length);
	u16(files.length);
	u32(length);
	u32(start);
	u16(0);
	return out;
}
