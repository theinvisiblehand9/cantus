// Converting non-mp3 files in the music folder to mp3 (desktop only, opt-in).
//
// The audio is decoded with the browser's own decoder (decodeAudioData, which
// reads the sound out of video files too), encoded to mp3 in a worker, saved
// beside the original, and the original goes to the trash the user has chosen
// in Obsidian's settings, so it can be recovered.
import { App, Notice, Platform, TFile, TFolder, normalizePath } from 'obsidian';
import { aiffToWav, isAiff } from './aiff';

// Built by esbuild.config.mjs from src/encoder.worker.ts.
declare const ENCODER_WORKER_SRC: string;

// Everything the player lists except mp3 itself, plus AIFF, which the player
// can't play but the converter reads (via aiff.ts). Formats the browser's
// decoder can't read (wma, wmv, avi, alac, ac3, caf, flv, mpg, ts) are left out.
export const CONVERT_EXTENSIONS = [
	'wav', 'm4a', 'm4b', 'aac', 'ogg', 'oga', 'opus', 'flac',
	'webm', 'weba', 'mkv', 'mka', 'mp4', 'm4v', 'mov', '3gp',
	'aif', 'aiff', 'aifc',
];

const SAMPLE_RATE = 44100;
const KBPS = 256;
// A file still being copied or downloaded keeps growing; wait until its size holds.
const SETTLE_MS = 1500;
const SETTLE_TRIES = 40;

// What the encoder worker sends back (see encoder.worker.ts).
type EncoderReply =
	| { type: 'progress'; done: number }
	| { type: 'done'; mp3: ArrayBuffer }
	| { type: 'error'; message: string };

export function canConvert(): boolean {
	return Platform.isDesktopApp;
}

// A piece of an unfinished download: yt-dlp fetches the picture and the
// sound separately as "Title [id].f137.mp4" and "Title [id].f251.webm" and
// joins them at the end, so a piece may have no sound at all.
export function isDownloadPiece(file: TFile): boolean {
	return /\.f\d{2,4}(-\d+)?$/.test(file.basename);
}

export function isConvertible(file: TFile): boolean {
	return CONVERT_EXTENSIONS.includes(file.extension.toLowerCase()) && !isDownloadPiece(file);
}

export class Mp3Converter {
	private queue: TFile[] = [];
	private queued = new Set<string>();
	private running = false;
	private worker: Worker | null = null;
	private workerUrl: string | null = null;
	private stopped = false;

	constructor(private app: App) {}

	enqueue(file: TFile): void {
		if (this.stopped || !canConvert() || !isConvertible(file) || this.queued.has(file.path)) return;
		this.queued.add(file.path);
		this.queue.push(file);
		void this.run();
	}

	// Every convertible file under a folder, for "Convert existing files".
	enqueueFolder(folder: TFolder): number {
		let count = 0;
		const walk = (f: TFolder) => {
			for (const c of f.children) {
				if (c instanceof TFolder) walk(c);
				else if (c instanceof TFile && isConvertible(c) && !this.queued.has(c.path)) {
					this.enqueue(c);
					count++;
				}
			}
		};
		walk(folder);
		return count;
	}

	destroy(): void {
		this.stopped = true;
		this.queue = [];
		this.worker?.terminate();
		this.worker = null;
		if (this.workerUrl) URL.revokeObjectURL(this.workerUrl);
		this.workerUrl = null;
	}

	private async run(): Promise<void> {
		if (this.running) return;
		this.running = true;
		try {
			while (this.queue.length && !this.stopped) {
				const file = this.queue.shift()!;
				try {
					await this.convert(file);
				} finally {
					this.queued.delete(file.path);
				}
			}
		} finally {
			this.running = false;
		}
	}

	private async waitUntilSettled(file: TFile): Promise<boolean> {
		let last = -1;
		for (let i = 0; i < SETTLE_TRIES; i++) {
			const stat = await this.app.vault.adapter.stat(file.path);
			if (!stat) return false; // gone (moved or deleted meanwhile)
			if (stat.size > 0 && stat.size === last) return true;
			last = stat.size;
			await sleep(SETTLE_MS);
		}
		return true;
	}

	private async convert(file: TFile): Promise<void> {
		if (!(await this.waitUntilSettled(file)) || this.stopped) return;
		const target = normalizePath(`${file.parent?.path ?? ''}/${file.basename}.mp3`);
		if (this.app.vault.getAbstractFileByPath(target)) {
			new Notice(`Cantus: ${file.basename}.mp3 already exists, so ${file.name} was left as it is.`);
			return;
		}

		const notice = new Notice(`Converting ${file.basename} to mp3…`, 0);
		try {
			let data = await this.app.vault.readBinary(file);
			if (isAiff(data)) {
				const wav = aiffToWav(data);
				if (!wav) {
					notice.hide();
					new Notice(`Cantus can't read compressed AIFF files like ${file.name}, so it was left as it is.`);
					return;
				}
				data = wav;
			}
			let audio: AudioBuffer;
			try {
				// OfflineAudioContext decodes without opening a sound device, and
				// resamples to its own rate, which LAME handles well.
				audio = await new OfflineAudioContext(2, 1, SAMPLE_RATE).decodeAudioData(data);
			} catch {
				notice.hide();
				new Notice(`Cantus couldn't read the audio in ${file.name}, so it was left as it is.`);
				return;
			}
			const channels: Float32Array[] = [];
			for (let c = 0; c < Math.min(2, audio.numberOfChannels); c++) channels.push(audio.getChannelData(c).slice());

			const mp3 = await this.encode(channels, (done) => {
				notice.setMessage(`Converting ${file.basename} to mp3… ${Math.round(done * 100)}%`);
			});
			if (this.stopped) return;
			// The original may have been moved or renamed while we worked.
			if (this.app.vault.getAbstractFileByPath(target)) {
				notice.hide();
				new Notice(`Cantus: ${file.basename}.mp3 appeared meanwhile, so ${file.name} was left as it is.`);
				return;
			}
			await this.app.vault.createBinary(target, mp3);
			if (this.app.vault.getAbstractFileByPath(file.path) === file) await this.app.fileManager.trashFile(file);
			notice.hide();
			new Notice(`Converted ${file.basename} to mp3.`);
		} catch (err) {
			notice.hide();
			new Notice(`Cantus couldn't convert ${file.name}: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	private getWorker(): Worker {
		if (!this.worker) {
			this.workerUrl = URL.createObjectURL(new Blob([ENCODER_WORKER_SRC], { type: 'text/javascript' }));
			this.worker = new Worker(this.workerUrl);
		}
		return this.worker;
	}

	private encode(channels: Float32Array[], onProgress: (done: number) => void): Promise<ArrayBuffer> {
		const worker = this.getWorker();
		return new Promise((resolve, reject) => {
			worker.onmessage = (e: MessageEvent<EncoderReply>) => {
				const msg = e.data;
				if (msg.type === 'progress') onProgress(msg.done);
				else if (msg.type === 'done') resolve(msg.mp3);
				else reject(new Error(msg.message));
			};
			worker.onerror = (e) => reject(new Error(e.message || 'the encoder stopped'));
			worker.postMessage(
				{ channels, sampleRate: SAMPLE_RATE, kbps: KBPS },
				channels.map((c) => c.buffer)
			);
		});
	}
}
