// Runs in a Web Worker so encoding never freezes Obsidian. esbuild bundles
// this file (with the LAME encoder) into a string that convert.ts starts as
// a worker from a Blob URL.
//
// In:  { channels: Float32Array[], sampleRate, kbps }
// Out: { type: 'progress', done: 0..1 } … then { type: 'done', mp3: ArrayBuffer }
//      or { type: 'error', message }
import { Mp3Encoder } from '@breezystack/lamejs';

interface EncodeRequest {
	channels: Float32Array[];
	sampleRate: number;
	kbps: number;
}

type WorkerReply =
	| { type: 'progress'; done: number }
	| { type: 'done'; mp3: ArrayBuffer }
	| { type: 'error'; message: string };

// The worker's own global scope, typed just as far as this file uses it.
interface WorkerScope {
	onmessage: ((e: MessageEvent<EncodeRequest>) => void) | null;
	postMessage(message: WorkerReply, transfer?: Transferable[]): void;
}
const ctx = self as unknown as WorkerScope;

// Float samples (-1..1) to the 16-bit integers LAME takes.
function toInt16(src: Float32Array, start: number, end: number): Int16Array {
	const out = new Int16Array(end - start);
	for (let i = start; i < end; i++) {
		const s = Math.max(-1, Math.min(1, src[i]));
		out[i - start] = s < 0 ? s * 0x8000 : s * 0x7fff;
	}
	return out;
}

ctx.onmessage = (e: MessageEvent<EncodeRequest>) => {
	try {
		const { channels, sampleRate, kbps } = e.data;
		const stereo = channels.length > 1;
		const encoder = new Mp3Encoder(stereo ? 2 : 1, sampleRate, kbps);
		const length = channels[0].length;
		const BLOCK = 1152 * 32; // a multiple of LAME's frame size
		const parts: Uint8Array[] = [];
		let total = 0;
		let lastReport = 0;
		for (let i = 0; i < length; i += BLOCK) {
			const end = Math.min(length, i + BLOCK);
			const left = toInt16(channels[0], i, end);
			const chunk = stereo ? encoder.encodeBuffer(left, toInt16(channels[1], i, end)) : encoder.encodeBuffer(left);
			if (chunk.length) {
				parts.push(chunk);
				total += chunk.length;
			}
			const done = end / length;
			if (done - lastReport >= 0.02) {
				lastReport = done;
				ctx.postMessage({ type: 'progress', done });
			}
		}
		const tail = encoder.flush();
		if (tail.length) {
			parts.push(tail);
			total += tail.length;
		}
		const mp3 = new Uint8Array(total);
		let offset = 0;
		for (const p of parts) {
			mp3.set(p, offset);
			offset += p.length;
		}
		ctx.postMessage({ type: 'done', mp3: mp3.buffer }, [mp3.buffer]);
	} catch (err) {
		ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
	}
};
