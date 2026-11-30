/* woodshed — built from src/main.ts, do not edit main.js by hand */
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => WoodshedPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var VIEW_TYPE = "woodshed-view";
var AUDIO_EXTENSIONS = ["mp3", "wav", "m4a", "ogg", "flac"];
var REFRESH_DEBOUNCE_MS = 400;
var DEFAULT_SETTINGS = {
  jamsFolder: "Jams"
};
function formatTime(sec) {
  if (!isFinite(sec) || sec < 0)
    sec = 0;
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor(total % 3600 / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
var WoodshedView = class extends import_obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.currentPlaylist = [];
    this.currentIndex = -1;
    this.refreshTimer = null;
    // Folders left open, kept across refreshes so a new file doesn't fold everything shut.
    this.expanded = /* @__PURE__ */ new Set();
    this.seeking = false;
    this.plugin = plugin;
  }
  get rootPath() {
    return this.plugin.settings.jamsFolder;
  }
  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return "The Woodshed";
  }
  getIcon() {
    return "music";
  }
  async onOpen() {
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("woodshed-container");
    const header = container.createDiv({ cls: "ws-header" });
    header.createDiv({ cls: "ws-title", text: "The Woodshed" });
    this.countEl = header.createDiv({ cls: "ws-count" });
    this.cardEl = container.createDiv({ cls: "ws-player ws-idle" });
    const top = this.cardEl.createDiv({ cls: "ws-player-top" });
    this.artEl = top.createDiv({ cls: "ws-art" });
    (0, import_obsidian.setIcon)(this.artEl, "music");
    const meta = top.createDiv({ cls: "ws-meta" });
    this.titleEl = meta.createDiv({ cls: "ws-np-title", text: "Not playing" });
    this.subtitleEl = meta.createDiv({ cls: "ws-np-sub", text: "Pick a jam below" });
    const scrub = this.cardEl.createDiv({ cls: "ws-scrub" });
    this.scrubEl = scrub.createEl("input", {
      type: "range",
      cls: "ws-scrub-range",
      attr: { min: "0", max: "1000", step: "1", value: "0", "aria-label": "Position" }
    });
    const times = scrub.createDiv({ cls: "ws-times" });
    this.elapsedEl = times.createSpan({ text: "0:00" });
    this.remainEl = times.createSpan({ text: "-0:00" });
    const transport = this.cardEl.createDiv({ cls: "ws-transport" });
    this.transportButton(transport, "skip-back", "Previous", () => this.playPrev());
    this.playBtn = this.transportButton(transport, "play", "Play", () => this.togglePlay());
    this.playBtn.addClass("ws-btn-play");
    this.transportButton(transport, "skip-forward", "Next", () => this.playNext());
    this.audioEl = container.createEl("audio", { cls: "ws-audio" });
    this.audioEl.addEventListener("ended", () => this.playNext());
    this.audioEl.addEventListener("play", () => this.updatePlayState());
    this.audioEl.addEventListener("pause", () => this.updatePlayState());
    for (const ev of ["timeupdate", "loadedmetadata", "durationchange", "seeked"]) {
      this.audioEl.addEventListener(ev, () => this.updateProgress());
    }
    this.scrubEl.addEventListener("input", () => {
      this.seeking = true;
      this.updateProgress();
    });
    this.scrubEl.addEventListener("change", () => {
      const d = this.audioEl.duration;
      if (isFinite(d) && d > 0)
        this.audioEl.currentTime = Number(this.scrubEl.value) / 1e3 * d;
      this.seeking = false;
      this.updateProgress();
    });
    container.createDiv({ cls: "ws-section", text: "Library" });
    this.browserEl = container.createDiv({ cls: "ws-library" });
    this.renderTree();
    this.setupMediaSession();
    const scheduleRefresh = (path, oldPath) => {
      if (!this.isUnderRoot(path) && !this.isUnderRoot(oldPath))
        return;
      if (this.refreshTimer)
        window.clearTimeout(this.refreshTimer);
      this.refreshTimer = window.setTimeout(() => this.renderTree(), REFRESH_DEBOUNCE_MS);
    };
    this.registerEvent(this.app.vault.on("create", (f) => scheduleRefresh(f.path)));
    this.registerEvent(this.app.vault.on("delete", (f) => scheduleRefresh(f.path)));
    this.registerEvent(this.app.vault.on("rename", (f, oldPath) => scheduleRefresh(f.path, oldPath)));
  }
  transportButton(parent, icon, label, onClick) {
    const btn = parent.createEl("button", { cls: "ws-btn", attr: { "aria-label": label } });
    (0, import_obsidian.setIcon)(btn, icon);
    btn.addEventListener("click", onClick);
    return btn;
  }
  isUnderRoot(path) {
    const root = this.rootPath;
    return !!path && (path === root || path.startsWith(root + "/"));
  }
  renderTree() {
    this.browserEl.empty();
    const rootFolder = this.app.vault.getAbstractFileByPath(this.rootPath);
    if (!rootFolder || !(rootFolder instanceof import_obsidian.TFolder)) {
      this.countEl.setText("");
      const empty = this.browserEl.createDiv({ cls: "ws-empty" });
      empty.createDiv({ text: `Folder not found: ${this.rootPath}` });
      empty.createDiv({ cls: "ws-empty-hint", text: "Set the jams folder in Settings \u2192 The Woodshed." });
      return;
    }
    const total = this.countAudioRecursive(rootFolder);
    this.countEl.setText(total ? `${total} ${total === 1 ? "jam" : "jams"}` : "");
    if (total === 0) {
      this.browserEl.createDiv({ cls: "ws-empty", text: "No audio files yet." });
      return;
    }
    const list = this.browserEl.createDiv({ cls: "ws-list" });
    this.renderFolderContents(rootFolder, list, 0);
    this.highlightCurrentTrack();
  }
  // Renders a folder's direct tracks, then its subfolders as nested nodes,
  // mirroring the real on-disk layout instead of flattening it.
  renderFolderContents(folder, container, depth) {
    const files = this.getDirectAudioFiles(folder);
    files.forEach((file, idx) => {
      const row = container.createDiv({ cls: "ws-row ws-track", attr: { "aria-label": file.basename } });
      row.style.setProperty("--ws-depth", String(depth));
      row.dataset.path = file.path;
      const lead = row.createDiv({ cls: "ws-lead" });
      lead.createSpan({ cls: "ws-num", text: String(idx + 1) });
      const bars = lead.createDiv({ cls: "ws-bars" });
      for (let i = 0; i < 3; i++)
        bars.createSpan();
      row.createDiv({ cls: "ws-row-title", text: file.basename });
      row.addEventListener("click", () => {
        this.currentPlaylist = files;
        this.currentIndex = idx;
        this.playCurrent();
      });
    });
    const subfolders = folder.children.filter((c) => c instanceof import_obsidian.TFolder).filter((f) => this.folderHasAudio(f)).sort((a, b) => a.name.localeCompare(b.name, void 0, { numeric: true }));
    subfolders.forEach((sub) => this.renderFolderNode(sub, container, depth));
  }
  renderFolderNode(folder, parentEl, depth) {
    const nodeEl = parentEl.createDiv({ cls: "ws-folder" });
    nodeEl.toggleClass("ws-open", this.expanded.has(folder.path));
    const head = nodeEl.createDiv({ cls: "ws-row ws-folder-head" });
    head.style.setProperty("--ws-depth", String(depth));
    const icon = head.createDiv({ cls: "ws-lead ws-folder-icon" });
    (0, import_obsidian.setIcon)(icon, "folder");
    head.createDiv({ cls: "ws-row-title", text: folder.name });
    head.createDiv({ cls: "ws-row-count", text: `${this.countAudioRecursive(folder)}` });
    const chevron = head.createDiv({ cls: "ws-chevron" });
    (0, import_obsidian.setIcon)(chevron, "chevron-right");
    const body = nodeEl.createDiv({ cls: "ws-folder-body" });
    const inner = body.createDiv({ cls: "ws-folder-inner" });
    head.addEventListener("click", () => {
      const open = !this.expanded.has(folder.path);
      if (open)
        this.expanded.add(folder.path);
      else
        this.expanded.delete(folder.path);
      nodeEl.toggleClass("ws-open", open);
    });
    this.renderFolderContents(folder, inner, depth + 1);
  }
  getDirectAudioFiles(folder) {
    return folder.children.filter((c) => c instanceof import_obsidian.TFile && AUDIO_EXTENSIONS.includes(c.extension.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name, void 0, { numeric: true }));
  }
  folderHasAudio(folder) {
    if (this.getDirectAudioFiles(folder).length > 0)
      return true;
    return folder.children.some((c) => c instanceof import_obsidian.TFolder && this.folderHasAudio(c));
  }
  countAudioRecursive(folder) {
    let count = this.getDirectAudioFiles(folder).length;
    for (const child of folder.children) {
      if (child instanceof import_obsidian.TFolder)
        count += this.countAudioRecursive(child);
    }
    return count;
  }
  // The folder a track sits in, as the card's second line.
  albumName(file) {
    const parent = file.parent;
    if (!parent || parent.path === this.rootPath)
      return "The Woodshed";
    return parent.name;
  }
  playCurrent() {
    const file = this.currentPlaylist[this.currentIndex];
    if (!file)
      return;
    this.audioEl.src = this.app.vault.getResourcePath(file);
    void this.audioEl.play().catch(() => this.updatePlayState());
    this.titleEl.setText(file.basename);
    this.subtitleEl.setText(this.albumName(file));
    this.cardEl.removeClass("ws-idle");
    this.seeking = false;
    this.updateProgress();
    this.highlightCurrentTrack();
    if ("mediaSession" in navigator && typeof MediaMetadata !== "undefined") {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: file.basename,
        artist: this.albumName(file),
        album: "The Woodshed"
      });
    }
  }
  togglePlay() {
    var _a;
    if (!this.audioEl.src) {
      (_a = this.browserEl.querySelector(".ws-track")) == null ? void 0 : _a.click();
      return;
    }
    if (this.audioEl.paused)
      void this.audioEl.play().catch(() => this.updatePlayState());
    else
      this.audioEl.pause();
  }
  updatePlayState() {
    const playing = !this.audioEl.paused;
    (0, import_obsidian.setIcon)(this.playBtn, playing ? "pause" : "play");
    this.playBtn.setAttr("aria-label", playing ? "Pause" : "Play");
    this.cardEl.toggleClass("ws-playing", playing);
    this.browserEl.toggleClass("ws-is-playing", playing);
    if ("mediaSession" in navigator)
      navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }
  updateProgress() {
    const d = this.audioEl.duration;
    const known = isFinite(d) && d > 0;
    if (!this.seeking) {
      this.scrubEl.value = known ? String(Math.round(this.audioEl.currentTime / d * 1e3)) : "0";
    }
    const t = known ? Number(this.scrubEl.value) / 1e3 * d : 0;
    this.scrubEl.style.setProperty("--ws-progress", `${Number(this.scrubEl.value) / 10}%`);
    this.elapsedEl.setText(formatTime(t));
    this.remainEl.setText(`-${formatTime(known ? d - t : 0)}`);
  }
  highlightCurrentTrack() {
    const current = this.currentPlaylist[this.currentIndex];
    this.browserEl.querySelectorAll(".ws-track").forEach((el) => {
      el.toggleClass("ws-current", !!current && el.dataset.path === current.path);
    });
  }
  playNext() {
    if (!this.currentPlaylist.length)
      return;
    this.currentIndex = (this.currentIndex + 1) % this.currentPlaylist.length;
    this.playCurrent();
  }
  // As in Music: a few seconds in, Previous restarts the song; at the start it goes back one.
  playPrev() {
    if (!this.currentPlaylist.length)
      return;
    if (this.audioEl.currentTime > 3) {
      this.audioEl.currentTime = 0;
      return;
    }
    this.currentIndex = (this.currentIndex - 1 + this.currentPlaylist.length) % this.currentPlaylist.length;
    this.playCurrent();
  }
  // Media keys, AirPods and the macOS Now Playing widget.
  setupMediaSession() {
    if (!("mediaSession" in navigator))
      return;
    const ms = navigator.mediaSession;
    ms.setActionHandler("play", () => this.togglePlay());
    ms.setActionHandler("pause", () => this.audioEl.pause());
    ms.setActionHandler("previoustrack", () => this.playPrev());
    ms.setActionHandler("nexttrack", () => this.playNext());
    try {
      ms.setActionHandler("seekto", (details) => {
        if (details.seekTime != null)
          this.audioEl.currentTime = details.seekTime;
      });
    } catch (e) {
    }
  }
  async onClose() {
    if (this.refreshTimer)
      window.clearTimeout(this.refreshTimer);
    if (this.audioEl) {
      this.audioEl.pause();
    }
    if ("mediaSession" in navigator) {
      const ms = navigator.mediaSession;
      for (const a of ["play", "pause", "previoustrack", "nexttrack", "seekto"]) {
        try {
          ms.setActionHandler(a, null);
        } catch (e) {
        }
      }
      ms.metadata = null;
    }
  }
};
var WoodshedPlugin = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.settings = DEFAULT_SETTINGS;
  }
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE, (leaf) => new WoodshedView(leaf, this));
    this.addRibbonIcon("music", "Open The Woodshed", () => {
      this.activateView();
    });
    this.addCommand({
      id: "open-woodshed",
      name: "Open The Woodshed",
      callback: () => this.activateView()
    });
    this.addSettingTab(new WoodshedSettingTab(this.app, this));
  }
  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }
  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeftLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    workspace.revealLeaf(leaf);
  }
  async loadSettings() {
    var _a, _b;
    const saved = (_a = await this.loadData()) != null ? _a : {};
    this.settings = { jamsFolder: (_b = saved.jamsFolder) != null ? _b : DEFAULT_SETTINGS.jamsFolder };
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
};
var WoodshedSettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new import_obsidian.Setting(containerEl).setName("Jams folder").setDesc("Vault-relative folder the sidebar browses and plays as playlists.").addText(
      (text) => text.setPlaceholder(DEFAULT_SETTINGS.jamsFolder).setValue(this.plugin.settings.jamsFolder).onChange(async (value) => {
        this.plugin.settings.jamsFolder = value.trim() || DEFAULT_SETTINGS.jamsFolder;
        await this.plugin.saveSettings();
      })
    );
  }
};
