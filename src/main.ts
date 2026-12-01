import {
	App,
	ItemView,
	Plugin,
	PluginSettingTab,
	TFolder,
	Notice,
	TFile,
	TAbstractFile,
	WorkspaceLeaf,
	setIcon,
} from 'obsidian';
import type { SettingDefinitionItem } from 'obsidian';
import { renderDefinitions } from './settings-compat';
import { Mp3Converter, canConvert, isConvertible, isDownloadPiece } from './convert';

const VIEW_TYPE = 'cantus-view';
// webm and mkv are video downloads; the audio element plays their sound track.
const AUDIO_EXTENSIONS = [
	'mp3', 'wav', 'm4a', 'm4b', 'aac', 'ogg', 'oga', 'opus', 'flac',
	'webm', 'weba', 'mkv', 'mka', 'mp4', 'm4v', 'mov', '3gp',
];
const REFRESH_DEBOUNCE_MS = 400;

interface CantusSettings {
	jamsFolder: string;
	// Turn new non-mp3 files in the folder into mp3 (desktop only).
	convertToMp3: boolean;
}

const DEFAULT_SETTINGS: CantusSettings = {
	jamsFolder: 'Music',
	convertToMp3: false,
};

// "3:07", or "1:02:45" past an hour; "0:00" while the length is unknown.
function formatTime(sec: number): string {
	if (!isFinite(sec) || sec < 0) sec = 0;
	const total = Math.floor(sec);
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = String(total % 60).padStart(2, '0');
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

// Cantus, styled after Apple Music (2026-11-27): a large title, a
// now-playing card (artwork tile that shrinks on pause, a thin scrubber
// with elapsed and remaining time, round transport buttons), and the
// library as a grouped inset list with folders that fold open and an
// equaliser in place of the track number for the song playing. The
// native audio element is hidden; the card drives it. Media keys and the
// macOS Now Playing widget work through the Media Session API.
class CantusView extends ItemView {
	plugin: CantusPlugin;
	currentPlaylist: TFile[] = [];
	currentIndex = -1;
	refreshTimer: number | null = null;
	// Folders left open, kept across refreshes so a new file doesn't fold everything shut.
	expanded = new Set<string>();
	seeking = false;

	cardEl!: HTMLDivElement;
	artEl!: HTMLDivElement;
	titleEl!: HTMLDivElement;
	subtitleEl!: HTMLDivElement;
	scrubEl!: HTMLInputElement;
	elapsedEl!: HTMLSpanElement;
	remainEl!: HTMLSpanElement;
	playBtn!: HTMLButtonElement;
	countEl!: HTMLDivElement;
	audioEl!: HTMLAudioElement;
	browserEl!: HTMLDivElement;

	constructor(leaf: WorkspaceLeaf, plugin: CantusPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	get rootPath(): string {
		return this.plugin.settings.jamsFolder;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Cantus';
	}

	getIcon(): string {
		return 'music';
	}

	async onOpen(): Promise<void> {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.addClass('cantus-container');

		const header = container.createDiv({ cls: 'ws-header' });
		header.createDiv({ cls: 'ws-title', text: 'Cantus' });
		this.countEl = header.createDiv({ cls: 'ws-count' });

		// ---- Now playing ----
		this.cardEl = container.createDiv({ cls: 'ws-player ws-idle' });
		const top = this.cardEl.createDiv({ cls: 'ws-player-top' });
		this.artEl = top.createDiv({ cls: 'ws-art' });
		setIcon(this.artEl, 'music');
		const meta = top.createDiv({ cls: 'ws-meta' });
		this.titleEl = meta.createDiv({ cls: 'ws-np-title', text: 'Not playing' });
		this.subtitleEl = meta.createDiv({ cls: 'ws-np-sub', text: 'Pick a jam below' });

		const scrub = this.cardEl.createDiv({ cls: 'ws-scrub' });
		this.scrubEl = scrub.createEl('input', {
			type: 'range',
			cls: 'ws-scrub-range',
			attr: { min: '0', max: '1000', step: '1', value: '0', 'aria-label': 'Position' },
		});
		const times = scrub.createDiv({ cls: 'ws-times' });
		this.elapsedEl = times.createSpan({ text: '0:00' });
		this.remainEl = times.createSpan({ text: '-0:00' });

		const transport = this.cardEl.createDiv({ cls: 'ws-transport' });
		this.transportButton(transport, 'skip-back', 'Previous', () => this.playPrev());
		this.playBtn = this.transportButton(transport, 'play', 'Play', () => this.togglePlay());
		this.playBtn.addClass('ws-btn-play');
		this.transportButton(transport, 'skip-forward', 'Next', () => this.playNext());

		this.audioEl = container.createEl('audio', { cls: 'ws-audio' });
		this.audioEl.addEventListener('ended', () => this.playNext());
		this.audioEl.addEventListener('play', () => this.updatePlayState());
		this.audioEl.addEventListener('pause', () => this.updatePlayState());
		for (const ev of ['timeupdate', 'loadedmetadata', 'durationchange', 'seeked']) {
			this.audioEl.addEventListener(ev, () => this.updateProgress());
		}

		// Dragging only previews the time; letting go seeks.
		this.scrubEl.addEventListener('input', () => {
			this.seeking = true;
			this.updateProgress();
		});
		this.scrubEl.addEventListener('change', () => {
			const d = this.audioEl.duration;
			if (isFinite(d) && d > 0) this.audioEl.currentTime = (Number(this.scrubEl.value) / 1000) * d;
			this.seeking = false;
			this.updateProgress();
		});

		// ---- Library ----
		container.createDiv({ cls: 'ws-section', text: 'Library' });
		this.browserEl = container.createDiv({ cls: 'ws-library' });
		this.renderTree();
		this.setupMediaSession();

		// Auto-refresh the tree whenever files/folders change under the music folder,
		// so songs dropped onto the filesystem show up without a manual refresh.
		const scheduleRefresh = (path: string, oldPath?: string) => {
			if (!this.isUnderRoot(path) && !this.isUnderRoot(oldPath)) return;
			if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
			this.refreshTimer = window.setTimeout(() => this.renderTree(), REFRESH_DEBOUNCE_MS);
		};
		this.registerEvent(this.app.vault.on('create', (f: TAbstractFile) => scheduleRefresh(f.path)));
		this.registerEvent(this.app.vault.on('delete', (f: TAbstractFile) => scheduleRefresh(f.path)));
		this.registerEvent(this.app.vault.on('rename', (f: TAbstractFile, oldPath: string) => scheduleRefresh(f.path, oldPath)));
	}

	transportButton(parent: HTMLElement, icon: string, label: string, onClick: () => void): HTMLButtonElement {
		const btn = parent.createEl('button', { cls: 'ws-btn', attr: { 'aria-label': label } });
		setIcon(btn, icon);
		btn.addEventListener('click', onClick);
		return btn;
	}

	isUnderRoot(path?: string): boolean {
		const root = this.rootPath;
		return !!path && (path === root || path.startsWith(root + '/'));
	}

	renderTree(): void {
		this.browserEl.empty();
		const rootFolder = this.app.vault.getAbstractFileByPath(this.rootPath);
		if (!rootFolder || !(rootFolder instanceof TFolder)) {
			this.countEl.setText('');
			const empty = this.browserEl.createDiv({ cls: 'ws-empty' });
			empty.createDiv({ text: `Folder not found: ${this.rootPath}` });
			empty.createDiv({ cls: 'ws-empty-hint', text: 'Set the music folder in Settings → Cantus.' });
			return;
		}
		const total = this.countAudioRecursive(rootFolder);
		this.countEl.setText(total ? `${total} ${total === 1 ? 'track' : 'tracks'}` : '');
		if (total === 0) {
			this.browserEl.createDiv({ cls: 'ws-empty', text: 'No audio files yet.' });
			return;
		}
		const list = this.browserEl.createDiv({ cls: 'ws-list' });
		this.renderFolderContents(rootFolder, list, 0);
		this.highlightCurrentTrack();
	}

	// Renders a folder's direct tracks, then its subfolders as nested nodes,
	// mirroring the real on-disk layout instead of flattening it.
	renderFolderContents(folder: TFolder, container: HTMLElement, depth: number): void {
		const files = this.getDirectAudioFiles(folder);
		files.forEach((file, idx) => {
			const row = container.createDiv({ cls: 'ws-row ws-track', attr: { 'aria-label': file.basename } });
			row.style.setProperty('--ws-depth', String(depth));
			row.dataset.path = file.path;
			const lead = row.createDiv({ cls: 'ws-lead' });
			lead.createSpan({ cls: 'ws-num', text: String(idx + 1) });
			const bars = lead.createDiv({ cls: 'ws-bars' });
			for (let i = 0; i < 3; i++) bars.createSpan();
			row.createDiv({ cls: 'ws-row-title', text: file.basename });
			row.addEventListener('click', () => {
				this.currentPlaylist = files;
				this.currentIndex = idx;
				this.playCurrent();
			});
		});

		const subfolders = folder.children
			.filter((c): c is TFolder => c instanceof TFolder)
			.filter((f) => this.folderHasAudio(f))
			.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

		subfolders.forEach((sub) => this.renderFolderNode(sub, container, depth));
	}

	renderFolderNode(folder: TFolder, parentEl: HTMLElement, depth: number): void {
		const nodeEl = parentEl.createDiv({ cls: 'ws-folder' });
		nodeEl.toggleClass('ws-open', this.expanded.has(folder.path));
		const head = nodeEl.createDiv({ cls: 'ws-row ws-folder-head' });
		head.style.setProperty('--ws-depth', String(depth));
		const icon = head.createDiv({ cls: 'ws-lead ws-folder-icon' });
		setIcon(icon, 'folder');
		head.createDiv({ cls: 'ws-row-title', text: folder.name });
		head.createDiv({ cls: 'ws-row-count', text: `${this.countAudioRecursive(folder)}` });
		const chevron = head.createDiv({ cls: 'ws-chevron' });
		setIcon(chevron, 'chevron-right');

		// The body folds with a grid-rows transition, so it can animate to its real height.
		const body = nodeEl.createDiv({ cls: 'ws-folder-body' });
		const inner = body.createDiv({ cls: 'ws-folder-inner' });
		head.addEventListener('click', () => {
			const open = !this.expanded.has(folder.path);
			if (open) this.expanded.add(folder.path);
			else this.expanded.delete(folder.path);
			nodeEl.toggleClass('ws-open', open);
		});

		this.renderFolderContents(folder, inner, depth + 1);
	}

	getDirectAudioFiles(folder: TFolder): TFile[] {
		return folder.children
			.filter((c): c is TFile => c instanceof TFile && AUDIO_EXTENSIONS.includes(c.extension.toLowerCase()) && !isDownloadPiece(c))
			.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
	}

	folderHasAudio(folder: TFolder): boolean {
		if (this.getDirectAudioFiles(folder).length > 0) return true;
		return folder.children.some((c) => c instanceof TFolder && this.folderHasAudio(c));
	}

	countAudioRecursive(folder: TFolder): number {
		let count = this.getDirectAudioFiles(folder).length;
		for (const child of folder.children) {
			if (child instanceof TFolder) count += this.countAudioRecursive(child);
		}
		return count;
	}

	// The folder a track sits in, as the card's second line.
	albumName(file: TFile): string {
		const parent = file.parent;
		if (!parent || parent.path === this.rootPath) return 'Cantus';
		return parent.name;
	}

	playCurrent(): void {
		const file = this.currentPlaylist[this.currentIndex];
		if (!file) return;
		this.audioEl.src = this.app.vault.getResourcePath(file);
		void this.audioEl.play().catch(() => this.updatePlayState());
		this.titleEl.setText(file.basename);
		this.subtitleEl.setText(this.albumName(file));
		this.cardEl.removeClass('ws-idle');
		this.seeking = false;
		this.updateProgress();
		this.highlightCurrentTrack();
		if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
			navigator.mediaSession.metadata = new MediaMetadata({
				title: file.basename,
				artist: this.albumName(file),
				album: 'Cantus',
			});
		}
	}

	togglePlay(): void {
		if (!this.audioEl.src) {
			// Nothing loaded yet: start with the first track in the library.
			this.browserEl.querySelector<HTMLElement>('.ws-track')?.click();
			return;
		}
		if (this.audioEl.paused) void this.audioEl.play().catch(() => this.updatePlayState());
		else this.audioEl.pause();
	}

	updatePlayState(): void {
		const playing = !this.audioEl.paused;
		setIcon(this.playBtn, playing ? 'pause' : 'play');
		this.playBtn.setAttr('aria-label', playing ? 'Pause' : 'Play');
		this.cardEl.toggleClass('ws-playing', playing);
		this.browserEl.toggleClass('ws-is-playing', playing);
		if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
	}

	updateProgress(): void {
		const d = this.audioEl.duration;
		const known = isFinite(d) && d > 0;
		if (!this.seeking) {
			this.scrubEl.value = known ? String(Math.round((this.audioEl.currentTime / d) * 1000)) : '0';
		}
		const t = known ? (Number(this.scrubEl.value) / 1000) * d : 0;
		this.scrubEl.style.setProperty('--ws-progress', `${Number(this.scrubEl.value) / 10}%`);
		this.elapsedEl.setText(formatTime(t));
		this.remainEl.setText(`-${formatTime(known ? d - t : 0)}`);
	}

	highlightCurrentTrack(): void {
		const current = this.currentPlaylist[this.currentIndex];
		this.browserEl.querySelectorAll('.ws-track').forEach((el) => {
			el.toggleClass('ws-current', !!current && (el as HTMLElement).dataset.path === current.path);
		});
	}

	playNext(): void {
		if (!this.currentPlaylist.length) return;
		this.currentIndex = (this.currentIndex + 1) % this.currentPlaylist.length;
		this.playCurrent();
	}

	// As in Music: a few seconds in, Previous restarts the song; at the start it goes back one.
	playPrev(): void {
		if (!this.currentPlaylist.length) return;
		if (this.audioEl.currentTime > 3) {
			this.audioEl.currentTime = 0;
			return;
		}
		this.currentIndex = (this.currentIndex - 1 + this.currentPlaylist.length) % this.currentPlaylist.length;
		this.playCurrent();
	}

	// Media keys, AirPods and the macOS Now Playing widget.
	setupMediaSession(): void {
		if (!('mediaSession' in navigator)) return;
		const ms = navigator.mediaSession;
		ms.setActionHandler('play', () => this.togglePlay());
		ms.setActionHandler('pause', () => this.audioEl.pause());
		ms.setActionHandler('previoustrack', () => this.playPrev());
		ms.setActionHandler('nexttrack', () => this.playNext());
		try {
			ms.setActionHandler('seekto', (details) => {
				if (details.seekTime != null) this.audioEl.currentTime = details.seekTime;
			});
		} catch {
			// older Electron without seekto
		}
	}

	async onClose(): Promise<void> {
		if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
		if (this.audioEl) {
			this.audioEl.pause();
		}
		if ('mediaSession' in navigator) {
			const ms = navigator.mediaSession;
			for (const a of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto'] as MediaSessionAction[]) {
				try {
					ms.setActionHandler(a, null);
				} catch {
					// unsupported action
				}
			}
			ms.metadata = null;
		}
	}
}

export default class CantusPlugin extends Plugin {
	settings: CantusSettings = DEFAULT_SETTINGS;
	converter: Mp3Converter | null = null;

	isUnderJams(path?: string): boolean {
		const root = this.settings.jamsFolder;
		return !!path && path.startsWith(root + '/');
	}

	async onload(): Promise<void> {
		await this.loadSettings();

		this.registerView(VIEW_TYPE, (leaf) => new CantusView(leaf, this));

		this.addRibbonIcon('music', 'Open Cantus', () => {
			void this.activateView();
		});

		this.addCommand({
			id: 'open-player',
			name: 'Open player',
			callback: () => this.activateView(),
		});

		this.addSettingTab(new CantusSettingTab(this.app, this));

		// Files that land in the music folder (added, or moved in from elsewhere)
		// get converted when the setting is on. Registered after the layout is
		// ready, because Obsidian reports every existing file as "created" while
		// it loads the vault.
		if (canConvert()) {
			this.converter = new Mp3Converter(this.app);
			this.app.workspace.onLayoutReady(() => {
				const consider = (f: TAbstractFile, oldPath?: string) => {
					if (!this.settings.convertToMp3 || !(f instanceof TFile) || !isConvertible(f)) return;
					if (!this.isUnderJams(f.path) || (oldPath && this.isUnderJams(oldPath))) return;
					this.converter?.enqueue(f);
				};
				this.registerEvent(this.app.vault.on('create', (f) => consider(f)));
				this.registerEvent(this.app.vault.on('rename', (f, oldPath) => consider(f, oldPath)));
			});
		}
	}

	convertExisting(): number {
		const root = this.app.vault.getAbstractFileByPath(this.settings.jamsFolder);
		if (!this.converter || !(root instanceof TFolder)) return 0;
		return this.converter.enqueueFolder(root);
	}

	onunload(): void {
		this.converter?.destroy();
	}

	async activateView(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (!leaf) {
			leaf = workspace.getLeftLeaf(false)!;
			await leaf.setViewState({ type: VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
	}

	async loadSettings(): Promise<void> {
		const saved = ((await this.loadData()) ?? {}) as Partial<CantusSettings>;
		// Settings from older versions (the unused Apple Music key) are dropped.
		this.settings = {
			jamsFolder: saved.jamsFolder ?? DEFAULT_SETTINGS.jamsFolder,
			convertToMp3: saved.convertToMp3 === true,
		};
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}

class CantusSettingTab extends PluginSettingTab {
	plugin: CantusPlugin;

	constructor(app: App, plugin: CantusPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	// Obsidian 1.13+ draws the tab from these and lists them in settings search.
	getSettingDefinitions(): SettingDefinitionItem[] {
		const st = this.plugin.settings;
		const desktop = canConvert();
		return [
			{
				name: 'Music folder',
				desc: 'Vault-relative folder the sidebar browses and plays as playlists.',
				aliases: ['playlist', 'library', 'folder'],
				render: (setting) => {
					setting.addText((text) =>
						text
							.setPlaceholder(DEFAULT_SETTINGS.jamsFolder)
							.setValue(st.jamsFolder)
							.onChange(async (value) => {
								st.jamsFolder = value.trim() || DEFAULT_SETTINGS.jamsFolder;
								await this.plugin.saveSettings();
							})
					);
				},
			},
			{
				name: 'Convert new files to mp3',
				desc: desktop
					? 'Audio and video files added to the music folder (webm, mkv, mp4, m4a, flac, wav and others) become mp3 files. The original goes to the trash. Long recordings take a minute or so each.'
					: 'Available in the desktop app. The mp3 files it makes sync to your phone like any other file.',
				aliases: ['mp3', 'convert', 'video', 'webm', 'mp4'],
				render: (setting) => {
					setting.addToggle((toggle) =>
						toggle
							.setDisabled(!desktop)
							.setValue(desktop && st.convertToMp3)
							.onChange(async (value) => {
								st.convertToMp3 = value;
								await this.plugin.saveSettings();
							})
					);
				},
			},
			{
				name: 'Convert existing files',
				desc: 'Converts the files already in the music folder that are not mp3, the same way.',
				aliases: ['mp3', 'convert'],
				visible: desktop,
				render: (setting) => {
					setting.addButton((button) =>
						button.setButtonText('Convert now').onClick(() => {
							const n = this.plugin.convertExisting();
							new Notice(n ? `Cantus: converting ${n} file${n === 1 ? '' : 's'} to mp3.` : 'Cantus: no files to convert.');
						})
					);
				},
			},
		];
	}

	// For Obsidian before 1.13, which calls display() instead.
	display(): void {
		this.containerEl.empty();
		renderDefinitions(this.containerEl, this.getSettingDefinitions());
	}
}
