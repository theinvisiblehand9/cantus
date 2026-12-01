// AIFF / AIFF-C to WAV, so the browser's decoder (which reads WAV but not
// AIFF) can take files exported from GarageBand, Logic and other Mac apps.
// Handles uncompressed audio: 8, 16, 24 and 32-bit integer samples
// (big-endian, or little-endian "sowt") and 32-bit float ("fl32").
// Returns null for anything else, such as compressed AIFF-C.

function readExtended(view: DataView, at: number): number {
	// The 80-bit IEEE extended float AIFF uses for the sample rate.
	const exp = ((view.getUint8(at) & 0x7f) << 8) | view.getUint8(at + 1);
	const hi = view.getUint32(at + 2);
	const lo = view.getUint32(at + 6);
	if (exp === 0 && hi === 0 && lo === 0) return 0;
	const sign = view.getUint8(at) & 0x80 ? -1 : 1;
	return sign * (hi * Math.pow(2, exp - 16383 - 31) + lo * Math.pow(2, exp - 16383 - 63));
}

function fourCC(view: DataView, at: number): string {
	return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
}

export function isAiff(data: ArrayBuffer): boolean {
	if (data.byteLength < 12) return false;
	const v = new DataView(data);
	const form = fourCC(v, 8);
	return fourCC(v, 0) === 'FORM' && (form === 'AIFF' || form === 'AIFC');
}

export function aiffToWav(data: ArrayBuffer): ArrayBuffer | null {
	if (!isAiff(data)) return null;
	const v = new DataView(data);
	const isAifc = fourCC(v, 8) === 'AIFC';
	let channels = 0, frames = 0, bits = 0, rate = 0;
	let compression = 'NONE';
	let soundStart = -1, soundEnd = -1;

	for (let at = 12; at + 8 <= data.byteLength; ) {
		const id = fourCC(v, at);
		const size = v.getUint32(at + 4);
		const body = at + 8;
		if (id === 'COMM') {
			channels = v.getInt16(body);
			frames = v.getUint32(body + 2);
			bits = v.getInt16(body + 6);
			rate = readExtended(v, body + 8);
			if (isAifc && size >= 22) compression = fourCC(v, body + 18);
		} else if (id === 'SSND') {
			const offset = v.getUint32(body);
			soundStart = body + 8 + offset;
			soundEnd = Math.min(data.byteLength, body + size);
		}
		at = body + size + (size % 2); // chunks are padded to an even length
	}
	if (!channels || !rate || soundStart < 0) return null;

	const cc = compression.toLowerCase();
	const float = cc === 'fl32';
	const little = cc === 'sowt';
	if (!(cc === 'none' || little || (float && bits === 32))) return null;
	if (!float && ![8, 16, 24, 32].includes(bits)) return null;

	const bytes = bits / 8;
	const available = Math.floor((soundEnd - soundStart) / (bytes * channels));
	const n = Math.min(frames || available, available) * channels;
	const out = new ArrayBuffer(44 + n * bytes);
	const w = new DataView(out);
	const put = (at: number, s: string) => { for (let i = 0; i < 4; i++) w.setUint8(at + i, s.charCodeAt(i)); };

	put(0, 'RIFF');
	w.setUint32(4, 36 + n * bytes, true);
	put(8, 'WAVE');
	put(12, 'fmt ');
	w.setUint32(16, 16, true);
	w.setUint16(20, float ? 3 : 1, true); // 3 = IEEE float, 1 = PCM
	w.setUint16(22, channels, true);
	w.setUint32(24, Math.round(rate), true);
	w.setUint32(28, Math.round(rate) * channels * bytes, true);
	w.setUint16(32, channels * bytes, true);
	w.setUint16(34, bits, true);
	put(36, 'data');
	w.setUint32(40, n * bytes, true);

	// WAV is little-endian, and its 8-bit samples are unsigned.
	const src = new Uint8Array(data, soundStart, n * bytes);
	const dst = new Uint8Array(out, 44);
	if (bytes === 1) {
		for (let i = 0; i < n; i++) dst[i] = (src[i] + 128) & 0xff;
	} else if (little) {
		dst.set(src);
	} else {
		for (let i = 0; i < n * bytes; i += bytes) {
			for (let b = 0; b < bytes; b++) dst[i + b] = src[i + bytes - 1 - b];
		}
	}
	return out;
}
