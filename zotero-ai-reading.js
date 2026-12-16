/* global Zotero, Services, Cc, Ci */

var ZoteroAIReading = {
  id: null,
  version: null,
  rootURI: null,
  initialized: false,
  windowStates: new Map(),
  pasteTimers: [],
  readerPanePastePayloads: new Map(),
  readerPDFJobs: new WeakMap(),
  lastReaderPaneReader: null,
  _menuID: "zotero-ai-reading-menu",
  _usedMenuManager: false,
  MENU_LABEL: "Send PDF to Web AI",
  HTML_NS: "http://www.w3.org/1999/xhtml",
  XUL_NS: "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul",
  READER_PANE_ID: "zotero-ai-reading-reader-pane",
  READER_BUTTON_ID: "zotero-ai-reading-reader-button",

  PREF_PREFIX: "extensions.zotero-ai-reading.",
  AI_PRESET_URLS: {
    chatgpt: "https://chatgpt.com",
    claude: "https://claude.ai",
    grok: "https://grok.com",
    gemini: "https://gemini.google.com/app",
    chatglm: "https://chatglm.cn",
    deepseek: "https://chat.deepseek.com"
  },
  DEFAULTS: {
    aiURL: "https://chatgpt.com",
    aiPreset: "chatgpt",
    transferMode: "file",
    openAIPage: true,
    openInReaderPane: false,
    readerPaneWidth: 520,
    autoPaste: true,
    pasteDelayMs: 2500,
    maxTextChars: 120000,
    readerConversationURLs: "{}",
    linkPrompt: "请以这个 Google Drive PDF 链接作为主要来源：\n\n{gdriveLink}",
    filePrompt: "请以我刚上传的 PDF 文件作为主要来源。",
    prompt: "请以我刚上传的 PDF 文件作为主要来源。",
    extraPrompt: ""
  },

  init({ id, version, rootURI }) {
    if (this.initialized) {
      return;
    }
    this.id = id;
    this.version = version;
    this.rootURI = rootURI;
    this.initialized = true;
    Zotero.ZoteroAIReading = this;
    this.applyPreferenceMigrations();
  },

  applyPreferenceMigrations() {
    try {
      let pref = this.PREF_PREFIX + "pasteDelayMs";
      if (Number(Zotero.Prefs.get(pref, true)) === 4500) {
        Zotero.Prefs.set(pref, 2500, true);
      }

      let transferModePref = this.PREF_PREFIX + "transferMode";
      let transferMode = String(Zotero.Prefs.get(transferModePref, true) || "");
      if (transferMode === "hybrid") {
        Zotero.Prefs.set(transferModePref, "text", true);
      }
      else if (transferMode === "public-url") {
        Zotero.Prefs.set(transferModePref, "file", true);
      }
      else if (transferMode && transferMode !== "gdrive" && transferMode !== "file" && transferMode !== "text") {
        Zotero.Prefs.set(transferModePref, "gdrive", true);
      }

      let aiPresetMigratedPref = this.PREF_PREFIX + "aiPresetMigrated";
      if (!Zotero.Prefs.get(aiPresetMigratedPref, true)) {
        let aiURL = String(Zotero.Prefs.get(this.PREF_PREFIX + "aiURL", true) || this.DEFAULTS.aiURL);
        Zotero.Prefs.set(this.PREF_PREFIX + "aiPreset", this.getPresetForAIURL(aiURL), true);
        Zotero.Prefs.set(aiPresetMigratedPref, true, true);
      }

      let aiPresetPref = this.PREF_PREFIX + "aiPreset";
      let aiPreset = String(Zotero.Prefs.get(aiPresetPref, true) || "");
      let configuredAIURL = String(Zotero.Prefs.get(this.PREF_PREFIX + "aiURL", true) || "");
      if (aiPreset === "qwen" || this.isRetiredQwenURL(configuredAIURL)) {
        Zotero.Prefs.set(aiPresetPref, this.DEFAULTS.aiPreset, true);
        Zotero.Prefs.set(this.PREF_PREFIX + "aiURL", this.DEFAULTS.aiURL, true);
      }
      else if (aiPreset && aiPreset !== "custom" && !this.AI_PRESET_URLS[aiPreset]) {
        Zotero.Prefs.set(aiPresetPref, "custom", true);
      }

      let promptPref = this.PREF_PREFIX + "prompt";
      let prompt = String(Zotero.Prefs.get(promptPref, true) || "");
      let extraPromptPref = this.PREF_PREFIX + "extraPrompt";
      let extraPrompt = String(Zotero.Prefs.get(extraPromptPref, true) || "");

      if (extraPrompt && (this.isOldDefaultPrompt(extraPrompt) || this.isFixedLinkPrompt(extraPrompt))) {
        Zotero.Prefs.set(extraPromptPref, "", true);
      }
      else if (!extraPrompt && prompt && !this.isOldDefaultPrompt(prompt) && !this.isFixedLinkPrompt(prompt)) {
        Zotero.Prefs.set(extraPromptPref, prompt, true);
      }

      if (!prompt || this.isOldDefaultPrompt(prompt) || !this.isFixedLinkPrompt(prompt)) {
        Zotero.Prefs.set(promptPref, this.DEFAULTS.prompt, true);
      }
    }
    catch (error) {
      this.log("applyPreferenceMigrations failed: " + (error.stack || error.message || String(error)));
    }
  },

  isOldDefaultPrompt(prompt) {
    let normalizedPrompt = this.normalizePromptForMatch(prompt);
    return [
      "Use this Google Drive PDF download URL as the primary source:",
      "Human-viewable Drive URL:",
      "Use this Google Drive PDF URL as the primary source:",
      "Use this local Google Drive PDF path as the primary source:",
      "Use the Google Drive PDF link as the primary source:",
      "You are helping me read a research paper. Please answer in Chinese.",
      "论文元数据：\n标题：{title}\n作者：{authors}\n年份：{year}\nDOI：{doi}",
      "请完成以下任务：\n1. 总结论文的核心问题、方法和主要贡献。",
      "总结论文的核心问题、方法和主要贡献",
      "按步骤提取论文的关键pipeline",
      "列出重要假设、局限性和可能失败的情况",
      "说明这篇论文可能如何帮助我的研究方向",
      "给出一组我继续精读PDF时需要核对的问题"
    ].some((marker) => normalizedPrompt.includes(this.normalizePromptForMatch(marker)));
  },

  normalizePromptForMatch(text) {
    return String(text || "")
      .replace(/\s+/g, "")
      .replace(/[：:]/g, ":")
      .toLowerCase();
  },

  isFixedLinkPrompt(prompt) {
    let normalizedPrompt = this.normalizePromptForMatch(prompt);
    let normalizedLinkPrompt = this.normalizePromptForMatch(this.DEFAULTS.linkPrompt);
    return (
      normalizedPrompt === normalizedLinkPrompt ||
      (
        normalizedPrompt.includes(this.normalizePromptForMatch("请以这个 Google Drive PDF 链接作为主要来源")) &&
        (
          normalizedPrompt.includes("{gdrivelink}") ||
          normalizedPrompt.includes("drive.google.com/file/d/")
        ) &&
        !this.isOldDefaultPrompt(prompt)
      )
    );
  },

  getExtraPromptTemplate() {
    let template = this.getPref("extraPrompt") || "";
    if (this.isOldDefaultPrompt(template) || this.isFixedLinkPrompt(template)) {
      Zotero.Prefs.set(this.PREF_PREFIX + "extraPrompt", "", true);
      return "";
    }
    let sanitized = this.stripDriveLinkPromptSections(template).trim();
    if (sanitized !== String(template || "").trim()) {
      Zotero.Prefs.set(this.PREF_PREFIX + "extraPrompt", sanitized, true);
    }
    return sanitized;
  },

  stripDriveLinkPromptSections(text) {
    let value = String(text || "");
    value = value.replace(
      /(?:^|\n)\s*请以这个\s*Google\s*Drive\s*PDF\s*链接作为主要来源[：:]\s*(?:\n\s*)*(?:https?:\/\/drive\.google\.com\/file\/d\/[^\s]+\/view[^\s]*|\{gdriveLink\}|\{gdriveViewLink\})?\s*(?=\n|$)/gi,
      "\n"
    );
    value = value.replace(/(?:^|\n)\s*https?:\/\/drive\.google\.com\/file\/d\/[^\s]+\/view[^\s]*\s*(?=\n|$)/gi, "\n");
    return value.replace(/\n{3,}/g, "\n\n").trim();
  },

  log(message) {
    Zotero.debug("Zotero AI Reading: " + message);
  },

  getPlatform() {
    try {
      return String(Services.appinfo?.OS || "");
    }
    catch (_) {
      return "";
    }
  },

  isWindows() {
    return this.getPlatform() === "WINNT";
  },

  isMac() {
    return this.getPlatform() === "Darwin";
  },

  registerMenu() {
    if (Zotero.MenuManager && typeof Zotero.MenuManager.registerMenu === "function") {
      try {
        Zotero.MenuManager.registerMenu({
          menuID: this._menuID,
          pluginID: this.id,
          target: "main/library/item",
          menus: [
            {
              menuType: "menuitem",
              label: this.MENU_LABEL,
              icon: this.rootURI + "icons/icon.png",
              onShowing: (_event, context) => {
                try {
                  if (context?.menuElem) {
                    context.menuElem.setAttribute("label", this.MENU_LABEL);
                    this.applyMenuIcon(context.menuElem);
                  }
                }
                catch (_) {}
              },
              onCommand: () => this.runFromWindow(this.getActiveWindow())
            }
          ]
        });
        this._usedMenuManager = true;
        this.log("Menu registered via MenuManager");
        return;
      }
      catch (error) {
        this.log("MenuManager.registerMenu failed: " + error);
      }
    }

    this._usedMenuManager = false;
    this.addToAllWindows();
  },

  unregisterMenu() {
    try {
      if (this._usedMenuManager && Zotero.MenuManager?.unregisterMenu) {
        Zotero.MenuManager.unregisterMenu(this._menuID);
      }
      else {
        this.removeFromAllWindows();
      }
    }
    catch (error) {
      this.log("unregisterMenu failed: " + error);
    }
    this.clearPasteTimers();
  },

  registerReaderPanel() {
    try {
      if (Zotero.Reader && typeof Zotero.Reader.registerEventListener === "function") {
        Zotero.Reader.registerEventListener(
          "renderToolbar",
          (event) => {
            this.injectReaderToolbarButtonFromEvent(event);
          },
          this.id
        );
      }

      for (let reader of this.getOpenReaders()) {
        this.injectReaderToolbarButton(reader);
      }
      this.log("Reader panel integration registered");
    }
    catch (error) {
      this.log("registerReaderPanel failed: " + (error.stack || error.message || String(error)));
    }
  },

  unregisterReaderPanel() {
    try {
      for (let reader of this.getOpenReaders()) {
        let doc = reader?._iframeWindow?.document;
        this.detachReaderToolbarButtonClickBridge(reader);
        if (doc) {
          doc.getElementById(this.READER_BUTTON_ID)?.remove();
          doc.getElementById(this.READER_PANE_ID)?.remove();
          this.setReaderPaneOpen(doc, null, false);
        }
        this.closeReaderAIPane(reader);
      }
    }
    catch (error) {
      this.log("unregisterReaderPanel failed: " + (error.stack || error.message || String(error)));
    }
  },

  applyMenuIcon(menuitem) {
    if (!menuitem) {
      return;
    }
    try {
      let existingClass = menuitem.getAttribute("class") || "";
      if (!existingClass.includes("menuitem-iconic")) {
        menuitem.setAttribute("class", (existingClass + " menuitem-iconic").trim());
      }
      menuitem.setAttribute("image", this.rootURI + "icons/icon.png");
      menuitem.style.listStyleImage = "url(" + this.rootURI + "icons/icon.png)";
    }
    catch (error) {
      this.log("applyMenuIcon failed: " + (error.stack || error.message || String(error)));
    }
  },

  injectReaderToolbarButtonFromEvent(event) {
    try {
      let reader = event?.reader;
      let doc = event?.doc || reader?._iframeWindow?.document;
      if (!reader || reader.type !== "pdf" || !doc) {
        return;
      }
      this.injectReaderPaneStyle(doc);

      let existingButton = doc.getElementById(this.READER_BUTTON_ID);
      if (existingButton) {
        this.attachReaderToolbarButtonClickBridge(reader, existingButton);
        return;
      }

      let button = this.createReaderToolbarButton(doc, reader);
      if (typeof event?.append === "function") {
        event.append(button);
        this.attachReaderToolbarButtonClickBridge(reader, button);
        return;
      }

      if (this.appendReaderToolbarButtonToDOM(doc, button)) {
        this.attachReaderToolbarButtonClickBridge(reader, button);
      }
    }
    catch (error) {
      this.log("injectReaderToolbarButtonFromEvent failed: " + (error.stack || error.message || String(error)));
    }
  },

  async injectReaderToolbarButton(reader) {
    try {
      if (!reader || reader.type !== "pdf") {
        return;
      }
      try {
        await reader._initPromise;
      }
      catch (_) {}

      let doc = reader._iframeWindow?.document;
      if (!doc) {
        return;
      }
      this.injectReaderPaneStyle(doc);

      let existingButton = doc.getElementById(this.READER_BUTTON_ID);
      let toolbar = this.getReaderToolbarButtonContainer(doc);
      if (existingButton && toolbar && existingButton.parentNode !== toolbar) {
        toolbar.appendChild(existingButton);
        this.attachReaderToolbarButtonClickBridge(reader, existingButton);
        return;
      }
      if (existingButton) {
        this.attachReaderToolbarButtonClickBridge(reader, existingButton);
        return;
      }

      let button = this.createReaderToolbarButton(doc, reader);
      if (this.appendReaderToolbarButtonToDOM(doc, button)) {
        this.attachReaderToolbarButtonClickBridge(reader, button);
      }
    }
    catch (error) {
      this.log("injectReaderToolbarButton failed: " + (error.stack || error.message || String(error)));
    }
  },

  getReaderToolbarButtonContainer(doc) {
    return (
      doc?.querySelector?.(".toolbar .end .custom-sections") ||
      doc?.querySelector?.(".toolbar .end") ||
      doc?.querySelector?.(".toolbar")
    );
  },

  appendReaderToolbarButtonToDOM(doc, button) {
    let toolbar = this.getReaderToolbarButtonContainer(doc);
    if (!toolbar || !button) {
      return false;
    }
    toolbar.appendChild(button);
    return true;
  },

  createReaderToolbarButton(doc, reader) {
    let button = doc.createElementNS(this.HTML_NS, "button");
    button.id = this.READER_BUTTON_ID;
    button.setAttribute("type", "button");
    button.setAttribute("title", "Open Web AI in the right pane");
    button.setAttribute("aria-label", "Open Web AI in the right pane");
    button.className = "zai-reader-toolbar-button";
    button.textContent = "AI";

    let run = (event) => {
      try {
        if (!this.isLeftActivationEvent(event)) {
          return;
        }
        event?.preventDefault?.();
        event?.stopPropagation?.();
      }
      catch (_) {}
      this.runReaderToolbarButton(reader, button);
    };
    button.addEventListener("pointerdown", run, true);
    button.addEventListener("mousedown", run, true);
    button.addEventListener("click", run, true);
    button.addEventListener("command", run, true);
    return button;
  },

  isLeftActivationEvent(event) {
    return !(
      event &&
      (event.type === "pointerdown" || event.type === "mousedown" || event.type === "click") &&
      typeof event.button === "number" &&
      event.button !== 0
    );
  },

  runReaderToolbarButton(reader, button) {
    let now = Date.now();
    if (button?._zaiLastRunAt && now - button._zaiLastRunAt < 700) {
      return;
    }
    if (button) {
      button._zaiLastRunAt = now;
    }
    this.runFromReader(reader, { openInReaderPane: true });
  },

  attachReaderToolbarButtonClickBridge(reader, button) {
    try {
      let iframe = reader?._iframe;
      let doc = iframe?.ownerDocument;
      if (!iframe || !doc || !button) {
        return false;
      }

      this.detachReaderToolbarButtonClickBridge(reader);
      let listener = (event) => {
        try {
          if (!this.isLeftActivationEvent(event)) {
            return;
          }
          let iframeRect = iframe.getBoundingClientRect();
          if (
            event.clientX < iframeRect.left ||
            event.clientX > iframeRect.right ||
            event.clientY < iframeRect.top ||
            event.clientY > iframeRect.bottom
          ) {
            return;
          }
          let buttonRect = button.getBoundingClientRect();
          let x = event.clientX - iframeRect.left;
          let y = event.clientY - iframeRect.top;
          if (
            x < buttonRect.left ||
            x > buttonRect.right ||
            y < buttonRect.top ||
            y > buttonRect.bottom
          ) {
            return;
          }
          event.preventDefault?.();
          event.stopPropagation?.();
          this.runReaderToolbarButton(reader, button);
        }
        catch (error) {
          this.log("reader toolbar click bridge failed: " + (error.stack || error.message || String(error)));
        }
      };

      doc.addEventListener("pointerdown", listener, true);
      doc.addEventListener("mousedown", listener, true);
      doc.addEventListener("click", listener, true);
      iframe._zaiReaderToolbarButtonClickBridge = { doc, listener };
      this.ensureReaderToolbarButtonOverlay(reader, button);
      this.scheduleReaderToolbarButtonOverlaySync(reader, button);
      return true;
    }
    catch (error) {
      this.log("attachReaderToolbarButtonClickBridge failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  detachReaderToolbarButtonClickBridge(reader) {
    try {
      let iframe = reader?._iframe;
      let bridge = iframe?._zaiReaderToolbarButtonClickBridge;
      if (bridge) {
        bridge.doc?.removeEventListener?.("pointerdown", bridge.listener, true);
        bridge.doc?.removeEventListener?.("mousedown", bridge.listener, true);
        bridge.doc?.removeEventListener?.("click", bridge.listener, true);
        delete iframe._zaiReaderToolbarButtonClickBridge;
      }

      let overlayState = iframe?._zaiReaderToolbarButtonOverlay;
      if (overlayState) {
        try {
          overlayState.window?.removeEventListener?.("resize", overlayState.resizeListener, true);
        }
        catch (_) {}
        try {
          overlayState.overlay?.remove?.();
        }
        catch (_) {}
        delete iframe._zaiReaderToolbarButtonOverlay;
      }
    }
    catch (error) {
      this.log("detachReaderToolbarButtonClickBridge failed: " + (error.stack || error.message || String(error)));
    }
  },

  getReaderToolbarButtonOverlayID(reader) {
    return this.READER_BUTTON_ID + "-overlay-" + this.getReaderStableID(reader);
  },

  ensureReaderToolbarButtonOverlay(reader, button) {
    try {
      let iframe = reader?._iframe;
      let doc = iframe?.ownerDocument;
      if (!iframe || !doc || !button) {
        return false;
      }

      let overlay = doc.getElementById(this.getReaderToolbarButtonOverlayID(reader));
      if (!overlay) {
        overlay = doc.createXULElement
          ? doc.createXULElement("button")
          : doc.createElementNS(this.HTML_NS, "button");
        overlay.id = this.getReaderToolbarButtonOverlayID(reader);
        overlay.setAttribute("label", "AI");
        overlay.setAttribute("aria-label", "Open Web AI in the right pane");
        overlay.setAttribute("tooltiptext", "Open Web AI in the right pane");
        overlay.setAttribute("tabindex", "-1");

        let run = (event) => {
          try {
            if (!this.isLeftActivationEvent(event)) {
              return;
            }
            event?.preventDefault?.();
            event?.stopPropagation?.();
          }
          catch (_) {}
          this.runReaderToolbarButton(reader, button);
        };
        overlay.addEventListener("pointerdown", run, true);
        overlay.addEventListener("mousedown", run, true);
        overlay.addEventListener("click", run, true);
        overlay.addEventListener("command", run, true);

        (doc.documentElement || doc).appendChild(overlay);
      }

      let resizeListener = () => this.positionReaderToolbarButtonOverlay(reader, button);
      let win = doc.defaultView;
      try {
        win?.addEventListener?.("resize", resizeListener, true);
      }
      catch (_) {}
      iframe._zaiReaderToolbarButtonOverlay = { overlay, window: win, resizeListener };
      return this.positionReaderToolbarButtonOverlay(reader, button);
    }
    catch (error) {
      this.log("ensureReaderToolbarButtonOverlay failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  scheduleReaderToolbarButtonOverlaySync(reader, button) {
    let win = reader?._iframe?.ownerDocument?.defaultView;
    let delays = [0, 80, 250, 600, 1200, 2400];
    for (let delay of delays) {
      try {
        win?.setTimeout?.(() => this.positionReaderToolbarButtonOverlay(reader, button), delay);
      }
      catch (_) {}
    }
  },

  positionReaderToolbarButtonOverlay(reader, button) {
    try {
      let iframe = reader?._iframe;
      let overlay = iframe?._zaiReaderToolbarButtonOverlay?.overlay;
      if (!iframe || !overlay || !button?.isConnected) {
        return false;
      }

      let iframeRect = iframe.getBoundingClientRect();
      let buttonRect = button.getBoundingClientRect();
      if (
        !Number.isFinite(buttonRect.width) ||
        !Number.isFinite(buttonRect.height) ||
        buttonRect.width < 4 ||
        buttonRect.height < 4
      ) {
        overlay.setAttribute("hidden", "true");
        return false;
      }

      overlay.removeAttribute("hidden");
      let style = overlay.style;
      style.setProperty("position", "fixed", "important");
      style.setProperty("left", Math.round(iframeRect.left + buttonRect.left) + "px", "important");
      style.setProperty("top", Math.round(iframeRect.top + buttonRect.top) + "px", "important");
      style.setProperty("width", Math.ceil(buttonRect.width) + "px", "important");
      style.setProperty("height", Math.ceil(buttonRect.height) + "px", "important");
      style.setProperty("min-width", "0", "important");
      style.setProperty("min-height", "0", "important");
      style.setProperty("margin", "0", "important");
      style.setProperty("padding", "0", "important");
      style.setProperty("border", "0", "important");
      style.setProperty("background", "transparent", "important");
      style.setProperty("color", "transparent", "important");
      style.setProperty("display", "block", "important");
      style.setProperty("opacity", "0", "important");
      style.setProperty("pointer-events", "auto", "important");
      style.setProperty("z-index", "2147483647", "important");
      style.setProperty("appearance", "none", "important");
      return true;
    }
    catch (error) {
      this.log("positionReaderToolbarButtonOverlay failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  resetPromptUI(doc) {
    try {
      Zotero.Prefs.set(this.PREF_PREFIX + "prompt", this.DEFAULTS.prompt, true);
      Zotero.Prefs.set(this.PREF_PREFIX + "extraPrompt", "", true);
      doc?.getElementById?.("zai-extra-prompt")?.setAttribute("value", "");
      if (doc?.getElementById?.("zai-extra-prompt")) {
        doc.getElementById("zai-extra-prompt").value = "";
      }
    }
    catch (error) {
      this.log("resetPromptUI failed: " + (error.stack || error.message || String(error)));
    }
  },

  addToAllWindows() {
    for (let win of Zotero.getMainWindows()) {
      if (win.ZoteroPane) {
        this.addToWindow(win);
      }
    }
  },

  addToWindow(window) {
    if (this.windowStates.has(window)) {
      return;
    }

    let doc = window.document;
    let state = {
      addedIDs: [],
      listeners: []
    };

    this.addItemContextMenu(window, doc, state);
    this.addToolsMenu(window, doc, state);
    this.windowStates.set(window, state);
  },

  addItemContextMenu(window, doc, state) {
    let popup =
      doc.getElementById("zotero-itemmenu") ||
      doc.getElementById("zotero-itemmenu-popup");
    if (!popup || doc.getElementById("zotero-ai-reading-item-menu")) {
      return;
    }

    let separator = doc.createXULElement("menuseparator");
    separator.id = "zotero-ai-reading-item-separator";

    let menuitem = doc.createXULElement("menuitem");
    menuitem.id = "zotero-ai-reading-item-menu";
    menuitem.setAttribute("label", this.MENU_LABEL);
    this.applyMenuIcon(menuitem);
    menuitem.addEventListener("command", () => this.runFromWindow(window));

    let onPopupShowing = () => {
      menuitem.disabled = !this.hasUsableSelection(window);
    };
    popup.addEventListener("popupshowing", onPopupShowing);

    popup.appendChild(separator);
    popup.appendChild(menuitem);
    state.addedIDs.push(separator.id, menuitem.id);
    state.listeners.push({ target: popup, type: "popupshowing", listener: onPopupShowing });
  },

  addToolsMenu(window, doc, state) {
    let popup = doc.getElementById("menu_ToolsPopup");
    if (!popup || doc.getElementById("zotero-ai-reading-tools-menu")) {
      return;
    }

    let menuitem = doc.createXULElement("menuitem");
    menuitem.id = "zotero-ai-reading-tools-menu";
    menuitem.setAttribute("label", "Send Selected PDF to Web AI");
    this.applyMenuIcon(menuitem);
    menuitem.addEventListener("command", () => this.runFromWindow(window));

    popup.appendChild(menuitem);
    state.addedIDs.push(menuitem.id);
  },

  removeFromWindow(window) {
    let state = this.windowStates.get(window);
    if (!state) {
      return;
    }

    for (let { target, type, listener } of state.listeners) {
      target.removeEventListener(type, listener);
    }

    let doc = window.document;
    for (let id of state.addedIDs) {
      doc.getElementById(id)?.remove();
    }

    this.windowStates.delete(window);
  },

  removeFromAllWindows() {
    for (let win of Zotero.getMainWindows()) {
      if (win.ZoteroPane) {
        this.removeFromWindow(win);
      }
    }
  },

  hasUsableSelection(window) {
    let items = this.getSelectedItems(window);
    return items.length === 1 && !items[0].isNote();
  },

  getSelectedItems(window) {
    let pane = window?.ZoteroPane || Zotero.getActiveZoteroPane();
    return pane?.getSelectedItems() || [];
  },

  getActiveWindow() {
    try {
      return Zotero.getActiveZoteroPane()?.document?.defaultView || Zotero.getMainWindows()[0] || null;
    }
    catch (_) {
      return Zotero.getMainWindows()[0] || null;
    }
  },

  async runFromWindow(window) {
    try {
      this.clearPasteTimers();
      let aiURL = this.getAIURL();
      let { item, attachment, pdfPath } = await this.getSelectedPDF(window);
      if (this.getBoolPref("openInReaderPane")) {
        let reader = await this.openReaderForAttachment(attachment);
        await this.runFromReader(reader, { openInReaderPane: true });
        return;
      }
      let shouldOpenAIPage = this.getBoolPref("openAIPage");
      if (shouldOpenAIPage) {
        Zotero.launchURL(aiURL);
      }

      let prompt = await this.buildPrompt(item, attachment, pdfPath);
      let transferMode = this.getTransferMode();
      let uploadPDFPath = transferMode === "file" ? this.preparePDFUploadPath(pdfPath, attachment) : pdfPath;

      if (this.getBoolPref("autoPaste") && this.isAutoPasteTarget(aiURL)) {
        this.scheduleAutoPaste(aiURL, { pdfPath: uploadPDFPath, prompt, transferMode, useCurrentConversation: !shouldOpenAIPage });
      }
      else if (transferMode === "file") {
        this.copyPDFFileToClipboardAsync(uploadPDFPath);
      }
      else {
        this.copyToClipboard(prompt);
      }

    }
    catch (error) {
      this.log(error.stack || error.message || String(error));
      this.showError(window, error);
    }
  },

  async runFromReader(reader, options = {}) {
    try {
      this.clearPasteTimers();
      let selected = await this.getPDFForReader(reader);
      let aiURL = this.getAIURL();
      let transferMode = this.getTransferMode();
      let openedInReaderPane = false;
      let readerPaneResult = null;

      let shouldOpenInReaderPane = Boolean(options.openInReaderPane) || this.getBoolPref("openInReaderPane");
      let shouldOpenAIPage = shouldOpenInReaderPane || this.getBoolPref("openAIPage");
      if (shouldOpenAIPage) {
        if (shouldOpenInReaderPane) {
          readerPaneResult = await this.openAIInReaderPane(reader, aiURL, {
            forceNewConversation: Boolean(options.forceNewConversation)
          });
          openedInReaderPane = Boolean(readerPaneResult?.opened || readerPaneResult === true);
          if (!openedInReaderPane) {
            throw new Error("无法在当前 PDF 的阅读器右侧打开 Web AI。请重新打开该 PDF 后再试。");
          }
        }
        else {
          Zotero.launchURL(aiURL);
        }
      }

      // Only the explicit restart action resends a saved conversation's PDF.
      if (openedInReaderPane && readerPaneResult?.resumed && !options.forceNewConversation) {
        this.readerPDFJobs.delete(reader);
        this.clearReaderPanePastePayload(reader, aiURL);
        this.setReaderPDFStatus(reader, "已恢复历史对话。如需新对话，请点「重新上传」。");
        return;
      }

      let prompt = await this.buildPrompt(selected.item, selected.attachment, selected.pdfPath);
      let shouldAutoPaste = this.getBoolPref("autoPaste") && this.isAutoPasteTarget(aiURL);
      // Supported composers accept a File with an alias. Only clipboard
      // transfers need a physical copy with that name.
      let directFile = openedInReaderPane && shouldAutoPaste && this.useDirectReaderFile(aiURL, transferMode);
      let uploadPDFPath = transferMode === "file" && !directFile
        ? this.preparePDFUploadPath(selected.pdfPath, selected.attachment)
        : selected.pdfPath;

      let payload = { pdfPath: uploadPDFPath, prompt, transferMode, aiURL };
      if (openedInReaderPane) {
        this.rememberReaderPanePastePayload(reader, payload);
      }
      if (!shouldAutoPaste) {
        if (transferMode === "file") {
          this.copyPDFFileToClipboardAsync(uploadPDFPath);
        }
        else {
          this.copyToClipboard(prompt);
        }
        return;
      }
      if (openedInReaderPane) {
        if (transferMode !== "file") this.copyToClipboard(prompt);
        this.scheduleReaderPanePasteWhenEditorReady(reader, {
          ...payload,
          forceNewConversation: Boolean(options.forceNewConversation),
          readerPaneLoadedFresh: Boolean(readerPaneResult?.loadedFresh)
        });
      }
      else {
        this.scheduleAutoPaste(aiURL, { ...payload, useCurrentConversation: !shouldOpenAIPage });
      }
    }
    catch (error) {
      this.log("runFromReader failed: " + (error.stack || error.message || String(error)));
      this.showError(reader?._window || this.getActiveWindow(), error);
    }
  },

  async getPDFForReader(reader) {
    let attachment = reader?._item;
    if (!this.isPDF(attachment)) {
      throw new Error("The active reader does not expose a PDF attachment.");
    }
    let item = attachment.parentItem || attachment;
    let pdfPath = await this.getAttachmentPath(attachment);
    if (!pdfPath) {
      throw new Error("The PDF attachment does not have a local file path.");
    }
    return { item, attachment, pdfPath };
  },

  async getSelectedPDF(window) {
    let items = this.getSelectedItems(window);
    if (items.length !== 1) {
      throw new Error("Select exactly one Zotero item or one PDF attachment.");
    }

    let selected = items[0];
    let item = selected;
    let attachment = null;

    if (this.isPDF(selected)) {
      attachment = selected;
      item = selected.parentItem || selected;
    }
    else {
      item = selected.isRegularItem() ? selected : selected.parentItem;
      if (!item || !item.isRegularItem()) {
        throw new Error("Select a regular Zotero item or a PDF attachment.");
      }
      attachment = await this.findPDFAttachment(item);
    }

    if (!attachment) {
      throw new Error("No PDF attachment was found for the selected item.");
    }

    let pdfPath = await this.getAttachmentPath(attachment);
    if (!pdfPath) {
      throw new Error("The PDF attachment does not have a local file path.");
    }

    return { item, attachment, pdfPath };
  },

  async findPDFAttachment(item) {
    let attachments = Zotero.Items.get(item.getAttachments());
    let pdfs = attachments.filter((attachment) => this.isPDF(attachment));

    for (let attachment of pdfs) {
      if (await this.getAttachmentPath(attachment)) {
        return attachment;
      }
    }

    return pdfs[0] || null;
  },

  isPDF(item) {
    if (!item || !item.isAttachment?.()) {
      return false;
    }

    if (typeof item.isPDFAttachment === "function" && item.isPDFAttachment()) {
      return true;
    }

    if (item.attachmentContentType === "application/pdf") {
      return true;
    }

    let title = this.safeField(item, "title");
    return /\.pdf$/i.test(title);
  },

  async getAttachmentPath(attachment) {
    try {
      if (typeof attachment.getFilePathAsync === "function") {
        return (await attachment.getFilePathAsync()) || "";
      }
      if (typeof attachment.getFilePath === "function") {
        return attachment.getFilePath() || "";
      }
      return attachment.attachmentPath || "";
    }
    catch (error) {
      this.log(error.stack || error.message || String(error));
      return "";
    }
  },

  async buildPrompt(item, attachment, pdfPath) {
    let transferMode = this.getTransferMode();
    let maxTextChars = this.getIntPref("maxTextChars");
    let pdfText = "";
    let extraTemplate = this.getExtraPromptTemplate();
    let gdriveLink = "";
    let gdriveViewLink = "";

    if (transferMode === "text") {
      pdfText = await this.getAttachmentText(attachment, maxTextChars);
    }
    else if (transferMode === "gdrive") {
      let googleDriveLinks = await this.getGoogleDriveLinks(pdfPath);
      gdriveLink = googleDriveLinks.viewURL || "";
      gdriveViewLink = gdriveLink;
    }

    let data = {
      ...this.getItemMetadata(item),
      pdfPath: "",
      gdriveLink,
      gdriveViewLink,
      pdfText
    };

    let prompt = "";
    if (transferMode === "gdrive") {
      prompt = this.renderTemplate(this.DEFAULTS.linkPrompt, data);
    }
    else if (transferMode === "file") {
      prompt = this.renderTemplate(this.DEFAULTS.filePrompt, data);
    }
    let extraPrompt = this.renderTemplate(extraTemplate, data).trim();
    if (transferMode === "text") {
      extraPrompt = this.stripDriveLinkPromptSections(extraPrompt);
    }
    if (extraPrompt) {
      prompt = prompt ? prompt + "\n\n" + extraPrompt : extraPrompt;
    }

    if (transferMode === "text" && !extraTemplate.includes("{pdfText}")) {
      prompt = prompt ? prompt + "\n\nPDF text excerpt:\n" + pdfText : "PDF text excerpt:\n" + pdfText;
    }

    if (!pdfText && transferMode === "text") {
      prompt +=
        "\n\n[Zotero AI Reading note: Zotero did not return indexed full text for this PDF. " +
        "Switch back to Google Drive link mode or check Zotero's PDF text indexing.]";
    }

    return prompt;
  },

  getOpenReaders() {
    try {
      return Array.from(Zotero.Reader?._readers || []).filter(Boolean);
    }
    catch (_) {
      return [];
    }
  },

  async openReaderForAttachment(attachment) {
    let reader = await Zotero.Reader.open(attachment.id);
    // Selecting an unloaded reader tab can return before its reader is created.
    for (let i = 0; !reader && i < 50; i++) {
      reader = this.getOpenReaders().find(candidate => candidate.itemID === attachment.id);
      if (!reader) await Zotero.Promise.delay(100);
    }
    if ((reader?.itemID ?? reader?._item?.id) !== attachment.id) {
      throw new Error("无法打开所选 PDF 的 Zotero 阅读器。");
    }
    await reader._initPromise;
    return reader;
  },

  async openAIInReaderPane(reader, aiURL, options = {}) {
    try {
      if (!reader || reader.type !== "pdf") {
        return false;
      }
      try {
        await reader._initPromise;
      }
      catch (_) {}
      let rw = reader._iframeWindow;
      let doc = reader._window?.document || reader._iframe?.ownerDocument;
      if (!doc || !rw?.document || !/^https?:\/\//i.test(String(aiURL || ""))) {
        return false;
      }

      let contentAnchor = this.captureReaderContentAnchor(reader);
      this.resetLegacyReaderPaneLayout(rw.document);
      this.injectReaderChromePaneStyle(doc);
      let container = this.ensureReaderChromeWrapper(reader);
      if (!container) {
        return false;
      }

      let pane = container.querySelector(".zai-reader-ai-pane");
      if (!pane) {
        pane = this.createReaderAIPane(doc, reader);
        container.appendChild(this.createReaderPaneSplitter(doc, reader));
        container.appendChild(pane);
      }
      else {
        this.ensureReaderPaneSplitter(doc, reader, container, pane);
      }
      let paneWidth = this.getReaderPaneWidth();
      this.applyReaderPaneWidth(pane, paneWidth);
      this.scheduleReaderContentAnchorRestore(reader, contentAnchor);

      let savedConversationURL = this.getSavedReaderConversationURL(reader, aiURL);
      let webView = this.getReaderPaneWebView(pane);
      let currentURL = this.getWebViewCurrentURL(webView);
      if (this.getReaderFileSite(aiURL) && this.isSaveableConversationURL(currentURL, aiURL)) {
        savedConversationURL = currentURL;
        webView.setAttribute("data-zai-src", currentURL);
      }
      let forceUserNewConversation = Boolean(options.forceNewConversation);
      if (forceUserNewConversation) {
        this.clearSavedReaderConversationURL(reader, aiURL);
        savedConversationURL = "";
      }
      let forceFreshConversation =
        forceUserNewConversation ||
        (!savedConversationURL && this.shouldStartFreshReaderConversation(aiURL));
      let targetURL = forceFreshConversation
        ? aiURL
        : (savedConversationURL || aiURL);
      let resumed = !forceFreshConversation && !this.isSameURL(targetURL, aiURL);
      pane.setAttribute("data-zai-ai-base-url", aiURL);
      pane.setAttribute("data-zai-ai-target-url", targetURL);
      pane.setAttribute("data-zai-ai-resumed", resumed ? "true" : "false");

      let switchingService = currentURL && this.getURLOrigin(currentURL) !== this.getURLOrigin(aiURL);
      if ((forceUserNewConversation || switchingService) && webView && this.getReaderFileSite(aiURL)) {
        // Never let an editor or login page in the previous document win the readiness race.
        let replacement = this.createReaderWebView(doc);
        webView.replaceWith(replacement);
        webView = replacement;
      }
      let loadedFresh = false;
      if (webView) {
        loadedFresh = this.loadReaderWebView(webView, targetURL, {
          forceReload: forceUserNewConversation || (this.isChatGLMURL(aiURL) && forceFreshConversation)
        });
        this.activateReaderPaneWebView(webView);
        if (loadedFresh) {
          this.readerPDFJobs.delete(reader);
          this.setReaderPDFStatus(reader, "");
        }
      }

      this.lastReaderPaneReader = reader;
      pane.removeAttribute("hidden");
      doc.getElementById(this.getReaderSplitterID(reader))?.removeAttribute("hidden");
      reader._window?.setTimeout(() => this.focusReaderPaneFrame(reader), 800);
      return { opened: true, resumed, targetURL, loadedFresh };
    }
    catch (error) {
      this.log("openAIInReaderPane failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  getReaderStableID(reader) {
    return String(reader?.tabID || reader?.itemID || reader?._item?.id || "window")
      .replace(/[^A-Za-z0-9_-]/g, "-");
  },

  getReaderWrapperID(reader) {
    return this.READER_PANE_ID + "-wrap-" + this.getReaderStableID(reader);
  },

  getReaderPaneID(reader) {
    return this.READER_PANE_ID + "-" + this.getReaderStableID(reader);
  },

  getReaderSplitterID(reader) {
    return this.READER_PANE_ID + "-splitter-" + this.getReaderStableID(reader);
  },

  getReaderChromeWrapper(reader) {
    let iframe = reader?._iframe;
    let doc = reader?._window?.document || iframe?.ownerDocument;
    if (!doc) {
      return null;
    }
    let pane = doc.getElementById(this.getReaderPaneID(reader));
    if (pane?.parentNode) {
      return pane.parentNode;
    }
    let container = doc.querySelector?.('[data-zai-reader-container="' + this.getReaderStableID(reader) + '"]');
    if (container) {
      return container;
    }
    let wrapper = iframe?.parentNode;
    if (wrapper?.classList?.contains("zai-reader-chrome-wrap")) {
      return wrapper;
    }
    return null;
  },

  ensureReaderChromeWrapper(reader) {
    try {
      let iframe = reader?._iframe;
      let doc = reader?._window?.document || iframe?.ownerDocument;
      if (!iframe || !doc) {
        return null;
      }

      this.restoreLegacyMovedReader(reader);

      this.restoreReaderViewportFromReader(reader);

      let readerBox = doc.getElementById("zotero-reader");
      let primary = readerBox?.contains?.(iframe) ? readerBox : iframe;
      this.restoreReaderViewportElement(primary);

      let container = iframe.parentNode;
      if (readerBox?.contains?.(iframe) && readerBox.parentNode) {
        container = readerBox.parentNode;
      }
      if (!container) {
        return null;
      }

      let existingPane = doc.getElementById(this.getReaderPaneID(reader));
      if (existingPane && existingPane.parentNode !== container) {
        existingPane.remove();
      }

      if (!container.hasAttribute("data-zai-original-orient")) {
        container.setAttribute(
          "data-zai-original-orient",
          container.hasAttribute("orient") ? container.getAttribute("orient") : "__none__"
        );
      }
      if (!container.id) {
        container.id = this.getReaderWrapperID(reader);
      }
      container.setAttribute("data-zai-reader-container", this.getReaderStableID(reader));
      container.setAttribute("orient", "horizontal");
      container.classList.add("zai-reader-ai-layout");
      readerBox?.setAttribute?.("flex", "1");
      iframe.setAttribute("flex", "1");
      return container;
    }
    catch (error) {
      this.log("ensureReaderChromeWrapper failed: " + (error.stack || error.message || String(error)));
      return null;
    }
  },

  restoreLegacyMovedReader(reader) {
    try {
      let iframe = reader?._iframe;
      let wrapper = iframe?.parentNode;
      if (!wrapper?.classList?.contains("zai-reader-chrome-wrap")) {
        return;
      }
      wrapper.querySelector?.(".zai-reader-ai-pane")?.remove();
      let parent = wrapper.parentNode;
      if (!parent) {
        return;
      }
      parent.insertBefore(iframe, wrapper);
      wrapper.remove();
      iframe.setAttribute("flex", "1");
    }
    catch (error) {
      this.log("restoreLegacyMovedReader failed: " + (error.stack || error.message || String(error)));
    }
  },

  restoreReaderChromeWrapper(reader) {
    try {
      this.restoreLegacyMovedReader(reader);
      let container = this.getReaderChromeWrapper(reader);
      if (!container) {
        return;
      }
      if (container.querySelector(".zai-reader-ai-pane")) {
        return;
      }
      container.classList.remove("zai-reader-ai-layout");
      container.removeAttribute("data-zai-reader-container");
      container.style.removeProperty("--zai-reader-ai-pane-width");
      this.restoreReaderViewport(container);
      this.restoreReaderContainerOrient(container);
    }
    catch (error) {
      this.log("restoreReaderChromeWrapper failed: " + (error.stack || error.message || String(error)));
    }
  },

  restoreReaderViewport(container) {
    try {
      let viewport = null;
      for (let child of Array.from(container?.children || [])) {
        if (child.classList?.contains("zai-reader-ai-viewport")) {
          viewport = child;
          break;
        }
      }
      if (!viewport) {
        viewport = container?.querySelector?.(".zai-reader-ai-viewport");
      }
      if (!viewport) {
        return;
      }
      let primary = viewport.firstElementChild;
      if (primary) {
        container.insertBefore(primary, viewport);
      }
      viewport.remove();
    }
    catch (error) {
      this.log("restoreReaderViewport failed: " + (error.stack || error.message || String(error)));
    }
  },

  restoreReaderViewportFromReader(reader) {
    try {
      let iframe = reader?._iframe;
      this.restoreReaderViewportElement(iframe);
    }
    catch (error) {
      this.log("restoreReaderViewportFromReader failed: " + (error.stack || error.message || String(error)));
    }
  },

  restoreReaderViewportElement(primary) {
    try {
      let viewport = primary?.parentNode;
      if (!viewport?.classList?.contains("zai-reader-ai-viewport")) {
        return;
      }
      let container = viewport.parentNode;
      if (!container) {
        return;
      }
      container.insertBefore(primary, viewport);
      viewport.remove();
      primary.setAttribute?.("flex", "1");
    }
    catch (error) {
      this.log("restoreReaderViewportElement failed: " + (error.stack || error.message || String(error)));
    }
  },

  restoreReaderContainerOrient(container) {
    try {
      if (!container) {
        return;
      }
      let originalOrient = container.getAttribute("data-zai-original-orient");
      if (originalOrient) {
        if (originalOrient === "__none__") {
          container.removeAttribute("orient");
        }
        else {
          container.setAttribute("orient", originalOrient);
        }
        container.removeAttribute("data-zai-original-orient");
      }
    }
    catch (error) {
      this.log("restoreReaderContainerOrient failed: " + (error.stack || error.message || String(error)));
    }
  },

  closeReaderAIPane(reader) {
    this.readerPDFJobs.delete(reader);
    try {
      let contentAnchor = this.captureReaderContentAnchor(reader);
      let wrapper = this.getReaderChromeWrapper(reader);
      let pane = wrapper?.querySelector?.(".zai-reader-ai-pane");
      if (!pane) {
        pane = (reader?._window?.document || reader?._iframe?.ownerDocument)?.getElementById?.(this.getReaderPaneID(reader));
      }
      if (pane) {
        let webView = this.getReaderPaneWebView(pane);
        if (webView) {
          this.saveCurrentReaderConversationURL(reader, pane, webView);
          webView.setAttribute("src", "about:blank");
        }
        pane.remove();
      }
      (reader?._window?.document || reader?._iframe?.ownerDocument)
        ?.getElementById?.(this.getReaderSplitterID(reader))
        ?.remove();
      this.restoreReaderChromeWrapper(reader);
      this.scheduleReaderContentAnchorRestore(reader, contentAnchor);
    }
    catch (error) {
      this.log("closeReaderAIPane failed: " + (error.stack || error.message || String(error)));
    }
  },

  clampReaderPaneWidth(width) {
    let value = Number(width);
    if (!Number.isFinite(value)) {
      value = this.DEFAULTS.readerPaneWidth;
    }
    return Math.max(320, Math.min(900, Math.round(value)));
  },

  getReaderPaneWidth() {
    return this.clampReaderPaneWidth(this.getIntPref("readerPaneWidth"));
  },

  applyReaderPaneWidth(pane, width) {
    if (!pane) {
      return;
    }
    let value = this.clampReaderPaneWidth(width);
    pane.setAttribute("width", String(value));
    pane.style.setProperty("width", value + "px", "important");
    pane.style.setProperty("flex", "0 0 " + value + "px", "important");
    pane.parentNode?.style?.setProperty("--zai-reader-ai-pane-width", value + "px");
  },

  ensureReaderPaneSplitter(doc, reader, container, pane) {
    let splitterID = this.getReaderSplitterID(reader);
    let splitter = doc.getElementById(splitterID);
    if (!splitter) {
      splitter = this.createReaderPaneSplitter(doc, reader);
    }
    if (splitter.parentNode !== container || splitter.nextSibling !== pane) {
      container.insertBefore(splitter, pane);
    }
    return splitter;
  },

  createReaderPaneSplitter(doc, reader) {
    let splitter = doc.createXULElement("box");
    splitter.id = this.getReaderSplitterID(reader);
    splitter.setAttribute("class", "zai-reader-ai-splitter");
    splitter.setAttribute("tooltiptext", "拖动调整 Web AI 宽度");
    splitter.addEventListener("mousedown", (event) => this.startReaderPaneResize(event, reader));
    return splitter;
  },

  startReaderPaneResize(event, reader) {
    try {
      if (event.button !== 0) {
        return;
      }
      let doc = reader?._window?.document || reader?._iframe?.ownerDocument;
      let pane = doc?.getElementById?.(this.getReaderPaneID(reader));
      if (!doc || !pane) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();

      let win = doc.defaultView;
      let startX = event.screenX;
      let startWidth = pane.getBoundingClientRect?.().width || this.getReaderPaneWidth();
      let latestWidth = startWidth;
      let contentAnchor = this.captureReaderContentAnchor(reader);
      doc.documentElement.classList.add("zai-reader-ai-resizing");

      let onMove = (moveEvent) => {
        latestWidth = this.clampReaderPaneWidth(startWidth + startX - moveEvent.screenX);
        this.applyReaderPaneWidth(pane, latestWidth);
        this.restoreReaderContentAnchor(reader, contentAnchor);
      };
      let onUp = () => {
        try {
          doc.documentElement.classList.remove("zai-reader-ai-resizing");
          Zotero.Prefs.set(this.PREF_PREFIX + "readerPaneWidth", this.clampReaderPaneWidth(latestWidth), true);
          this.scheduleReaderContentAnchorRestore(reader, contentAnchor);
        }
        finally {
          win.removeEventListener("mousemove", onMove, true);
          win.removeEventListener("mouseup", onUp, true);
        }
      };

      win.addEventListener("mousemove", onMove, true);
      win.addEventListener("mouseup", onUp, true);
    }
    catch (error) {
      this.log("startReaderPaneResize failed: " + (error.stack || error.message || String(error)));
    }
  },

  createReaderAIPane(doc, reader) {
    let makeXUL = (tag, className) => {
      let el = doc.createXULElement(tag);
      if (className) {
        el.setAttribute("class", className);
      }
      return el;
    };
    let makeHTML = (tag, className, text) => {
      let el = doc.createElementNS(this.HTML_NS, tag);
      if (className) {
        el.setAttribute("class", className);
      }
      if (text !== undefined) {
        el.textContent = text;
      }
      return el;
    };

    let pane = makeXUL("vbox", "zai-reader-ai-pane");
    pane.id = this.getReaderPaneID(reader);
    pane.setAttribute("data-zai-reader-pane", "true");
    this.applyReaderPaneWidth(pane, this.getReaderPaneWidth());

    let header = makeXUL("hbox", "zai-reader-ai-header");
    header.setAttribute("align", "center");
    let left = makeXUL("hbox", "zai-reader-ai-title");
    left.setAttribute("align", "center");
    let badge = makeHTML("span", "zai-reader-ai-badge", "AI");
    let text = makeHTML("span", "", "Web AI");
    left.appendChild(badge);
    left.appendChild(text);

    let spacer = makeXUL("spacer", "");
    spacer.setAttribute("flex", "1");

    let actions = makeXUL("hbox", "zai-reader-ai-actions");
    actions.setAttribute("align", "center");
    let restart = makeXUL("button", "");
    restart.setAttribute("label", "重新上传");
    restart.setAttribute("tooltiptext", "新开对话并重新上传当前 PDF");
    restart.addEventListener("click", () => {
      this.runFromReader(reader, { forceNewConversation: true, openInReaderPane: true });
    });

    let paste = makeXUL("button", "");
    paste.setAttribute("label", "粘贴");
    paste.addEventListener("click", () => {
      let payload = this.getReaderPanePastePayload(reader, pane.getAttribute("data-zai-ai-base-url"));
      if (payload) {
        this.pasteIntoReaderPane(reader, payload);
      }
      else {
        this.setReaderPDFStatus(reader, "没有可粘贴的内容。请点「重新上传」开启新对话。");
      }
    });

    let external = makeXUL("button", "");
    external.setAttribute("label", "外部打开");
    external.addEventListener("click", () => {
      this.clearPasteTimers();
      this.readerPDFJobs.delete(reader);
      this.setReaderPDFStatus(reader, "");
      let frame = this.getReaderPaneWebView(pane);
      let baseURL = pane?.getAttribute?.("data-zai-ai-base-url") || this.getAIURL();
      let src = this.getWebViewCurrentURL(frame) || frame?.getAttribute("src") || baseURL;
      let opensSavedConversation = this.isSaveableConversationURL(src, baseURL);
      if (frame) {
        this.saveCurrentReaderConversationURL(reader, pane, frame);
      }
      Zotero.launchURL(src);
      let payload = this.getReaderPanePastePayload(reader, baseURL);
      // A sign-in redirect must never receive an automatic clipboard paste.
      let sameService = this.getURLOrigin(src) === this.getURLOrigin(baseURL);
      if (sameService && !this.isReaderSignInURL(src) && !opensSavedConversation
        && payload && this.getBoolPref("autoPaste") && this.isAutoPasteTarget(src)) {
        let pdfPath = this.useDirectReaderFile(payload.aiURL, payload.transferMode)
          ? this.preparePDFUploadPath(payload.pdfPath, reader._item) : payload.pdfPath;
        this.scheduleAutoPaste(src, { ...payload, pdfPath, aiURL: src, delayMs: 0 });
      }
    });

    let close = makeXUL("button", "");
    close.setAttribute("label", "×");
    close.setAttribute("tooltiptext", "关闭");
    close.addEventListener("click", () => {
      this.closeReaderAIPane(reader);
      reader?._iframe?.focus?.();
    });

    actions.appendChild(restart);
    actions.appendChild(paste);
    actions.appendChild(external);
    actions.appendChild(close);
    header.appendChild(left);
    header.appendChild(spacer);
    header.appendChild(actions);

    let frame = this.createReaderWebView(doc);

    let status = makeHTML("div", "zai-reader-pdf-status");
    status.setAttribute("role", "status");
    status.hidden = true;
    pane.appendChild(header);
    pane.appendChild(status);
    pane.appendChild(frame);
    return pane;
  },

  createReaderWebView(doc) {
    try {
      let browser = doc.createXULElement
        ? doc.createXULElement("browser")
        : doc.createElementNS(this.XUL_NS, "browser");
      browser.setAttribute("class", "zai-reader-ai-browser");
      browser.setAttribute("type", "content");
      browser.setAttribute("remote", "true");
      browser.setAttribute("maychangeremoteness", "true");
      browser.setAttribute("nodefaultsrc", "true");
      browser.setAttribute("transparent", "transparent");
      browser.setAttribute("disableglobalhistory", "true");
      browser.setAttribute("src", "about:blank");
      browser.setAttribute("flex", "1");
      return browser;
    }
    catch (error) {
      this.log("createReaderWebView browser fallback: " + (error.stack || error.message || String(error)));
      let frame = doc.createElementNS(this.HTML_NS, "iframe");
      frame.setAttribute("class", "zai-reader-ai-frame");
      frame.setAttribute("allow", "clipboard-read; clipboard-write; fullscreen; camera; microphone");
      frame.setAttribute("referrerpolicy", "no-referrer-when-downgrade");
      return frame;
    }
  },

  getReaderPaneWebView(pane) {
    return pane?.querySelector?.(".zai-reader-ai-browser, .zai-reader-ai-frame") || null;
  },

  loadReaderWebView(webView, aiURL, options = {}) {
    try {
      let currentTarget = webView.getAttribute("data-zai-src") || webView.getAttribute("src");
      if (!options.forceReload && currentTarget === aiURL) {
        return false;
      }
      if (options.forceReload) {
        try {
          webView.setAttribute("src", "about:blank");
        }
        catch (_) {}
      }
      this.activateReaderPaneWebView(webView);
      let loadedByAPI = false;
      if (typeof webView.loadURI === "function") {
        try {
          let principal = Services.scriptSecurityManager?.getSystemPrincipal?.();
          let uri = Services.io?.newURI ? Services.io.newURI(aiURL) : aiURL;
          if (principal) {
            webView.loadURI(uri, { triggeringPrincipal: principal });
          }
          else {
            webView.loadURI(uri);
          }
          loadedByAPI = true;
        }
        catch (error) {
          this.log("loadReaderWebView loadURI fallback: " + (error.stack || error.message || String(error)));
          try {
            webView.loadURI(aiURL);
            loadedByAPI = true;
          }
          catch (fallbackError) {
            this.log("loadReaderWebView string loadURI failed: " + (fallbackError.stack || fallbackError.message || String(fallbackError)));
          }
        }
      }
      if (!loadedByAPI) {
        webView.setAttribute("src", aiURL);
      }
      webView.setAttribute("data-zai-src", aiURL);
      return true;
    }
    catch (error) {
      this.log("loadReaderWebView failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  saveCurrentReaderConversationURL(reader, pane, webView) {
    try {
      let baseURL = pane?.getAttribute?.("data-zai-ai-base-url") || this.getAIURL();
      let currentURL = this.getWebViewCurrentURL(webView);
      this.saveReaderConversationURL(reader, baseURL, currentURL);
    }
    catch (error) {
      this.log("saveCurrentReaderConversationURL failed: " + (error.stack || error.message || String(error)));
    }
  },

  getWebViewCurrentURL(webView) {
    let candidates = [];
    try {
      candidates.push(webView?.currentURI?.spec);
    }
    catch (_) {}
    try {
      candidates.push(webView?.webNavigation?.currentURI?.spec);
    }
    catch (_) {}
    try {
      candidates.push(webView?.browsingContext?.currentURI?.spec);
    }
    catch (_) {}
    try {
      candidates.push(webView?.contentWindow?.location?.href);
    }
    catch (_) {}
    try {
      candidates.push(webView?.getAttribute?.("src"));
    }
    catch (_) {}
    try {
      candidates.push(webView?.getAttribute?.("data-zai-src"));
    }
    catch (_) {}

    return candidates.find((url) => /^https?:\/\//i.test(String(url || ""))) || "";
  },

  getSavedReaderConversationURL(reader, aiURL) {
    let key = this.getReaderConversationKey(reader, aiURL);
    if (!key) {
      return "";
    }
    let url = this.getReaderConversationURLs()[key] || "";
    return this.isSaveableConversationURL(url, aiURL) ? url : "";
  },

  saveReaderConversationURL(reader, aiURL, conversationURL) {
    let key = this.getReaderConversationKey(reader, aiURL);
    if (!key || !this.isSaveableConversationURL(conversationURL, aiURL)) {
      return false;
    }
    let urls = this.getReaderConversationURLs();
    urls[key] = String(conversationURL || "");
    this.setReaderConversationURLs(urls);
    return true;
  },

  clearSavedReaderConversationURL(reader, aiURL) {
    let key = this.getReaderConversationKey(reader, aiURL);
    if (!key) {
      return;
    }
    let urls = this.getReaderConversationURLs();
    if (Object.prototype.hasOwnProperty.call(urls, key)) {
      delete urls[key];
      this.setReaderConversationURLs(urls);
    }
  },

  getReaderConversationKey(reader, aiURL) {
    let origin = this.getURLOrigin(aiURL);
    let attachment = reader?._item;
    let itemID = attachment?.key || attachment?.id || this.getReaderStableID(reader);
    let libraryID = attachment?.libraryID || attachment?.library?.libraryID || "";
    if (!origin || !itemID) {
      return "";
    }
    return [libraryID, itemID, origin].join("|");
  },

  getReaderConversationURLs() {
    try {
      let raw = String(this.getPref("readerConversationURLs") || "{}");
      let parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    }
    catch (_) {
      return {};
    }
  },

  setReaderConversationURLs(urls) {
    try {
      Zotero.Prefs.set(this.PREF_PREFIX + "readerConversationURLs", JSON.stringify(urls || {}), true);
    }
    catch (error) {
      this.log("setReaderConversationURLs failed: " + (error.stack || error.message || String(error)));
    }
  },

  rememberReaderPanePastePayload(reader, payload = {}) {
    let key = this.getReaderConversationKey(reader, payload.aiURL || this.getAIURL());
    if (!key || !payload.prompt) {
      return;
    }
    this.readerPanePastePayloads.set(key, {
      pdfPath: payload.pdfPath || "",
      prompt: payload.prompt || "",
      transferMode: payload.transferMode || this.getTransferMode(),
      aiURL: payload.aiURL || this.getAIURL()
    });
  },

  getReaderPanePastePayload(reader, aiURL = "") {
    let key = this.getReaderConversationKey(reader, aiURL || this.getAIURL());
    let payload = (key && this.readerPanePastePayloads.get(key)) || null;
    if (payload && payload.transferMode && payload.transferMode !== this.getTransferMode()) {
      return null;
    }
    return payload;
  },

  clearReaderPanePastePayload(reader, aiURL = "") {
    let key = this.getReaderConversationKey(reader, aiURL || this.getAIURL());
    if (key) {
      this.readerPanePastePayloads.delete(key);
    }
  },

  getURLOrigin(url) {
    try {
      return new URL(String(url || "")).origin;
    }
    catch (_) {
      return "";
    }
  },

  isSameURL(a, b) {
    try {
      let first = new URL(String(a || ""));
      let second = new URL(String(b || ""));
      first.hash = "";
      second.hash = "";
      return first.href.replace(/\/$/, "") === second.href.replace(/\/$/, "");
    }
    catch (_) {
      return String(a || "") === String(b || "");
    }
  },

  isValidSavedConversationURL(url, aiURL) {
    try {
      let current = new URL(String(url || ""));
      let base = new URL(String(aiURL || ""));
      return /^https?:$/i.test(current.protocol) && current.origin === base.origin;
    }
    catch (_) {
      return false;
    }
  },

  isSaveableConversationURL(url, aiURL) {
    if (!this.isValidSavedConversationURL(url, aiURL) || this.isSameURL(url, aiURL)) {
      return false;
    }
    try {
      let current = new URL(String(url || ""));
      let path = current.pathname.replace(/\/+$/, "") || "/";
      let site = this.getReaderFileSite(aiURL);
      if (site === "chatgpt") return /\/c\/[^/]+$/i.test(path);
      if (site === "claude") return /^\/chat\/[^/]+$/i.test(path);
      if (site === "gemini") {
        return /^\/(?:u\/\d+\/)?(?:app|gem\/[^/]+)\/[^/]+$/i.test(path);
      }
      if (path === "/" || path === "/new" || this.isChatGLMNonConversationURL(current, aiURL)) {
        return false;
      }
      return true;
    }
    catch (_) {
      return false;
    }
  },

  setReaderPaneOpen(doc, pane, open) {
    try {
      if (!doc?.documentElement) {
        return;
      }
      if (!open) {
        doc.documentElement.classList.remove("zotero-ai-reading-pane-open");
        doc.documentElement.style.removeProperty("--zai-reader-ai-pane-width");
        this.applyReaderPaneInlineLayout(doc, "", false);
        return;
      }
      let width = pane?.getBoundingClientRect?.().width || 520;
      let widthValue = Math.ceil(width) + "px";
      doc.documentElement.style.setProperty("--zai-reader-ai-pane-width", widthValue);
      doc.documentElement.classList.add("zotero-ai-reading-pane-open");
      this.applyReaderPaneInlineLayout(doc, widthValue, true);
    }
    catch (error) {
      this.log("setReaderPaneOpen failed: " + (error.stack || error.message || String(error)));
    }
  },

  applyReaderPaneInlineLayout(doc, widthValue, open) {
    try {
      let ids = ["outerContainer", "mainContainer", "toolbarContainer"];
      for (let id of ids) {
        let element = doc.getElementById(id);
        if (!element) {
          continue;
        }
        if (open) {
          element.style.setProperty("right", widthValue, "important");
        }
        else {
          element.style.removeProperty("right");
        }
      }
      if (doc.body) {
        if (open) {
          doc.body.style.setProperty("padding-right", widthValue, "important");
          doc.body.style.setProperty("box-sizing", "border-box", "important");
        }
        else {
          doc.body.style.removeProperty("padding-right");
          doc.body.style.removeProperty("box-sizing");
        }
      }
    }
    catch (error) {
      this.log("applyReaderPaneInlineLayout failed: " + (error.stack || error.message || String(error)));
    }
  },

  resetLegacyReaderPaneLayout(doc) {
    try {
      if (!doc) {
        return;
      }
      doc.getElementById(this.READER_PANE_ID)?.remove();
      this.setReaderPaneOpen(doc, null, false);
      doc.documentElement?.classList?.remove("zotero-ai-reading-pane-open");
      doc.documentElement?.style?.removeProperty("--zai-reader-ai-pane-width");
      for (let id of ["outerContainer", "mainContainer", "toolbarContainer", "viewerContainer"]) {
        doc.getElementById(id)?.style?.removeProperty("right");
      }
      if (doc.body) {
        doc.body.style.removeProperty("padding-right");
        doc.body.style.removeProperty("box-sizing");
      }
    }
    catch (error) {
      this.log("resetLegacyReaderPaneLayout failed: " + (error.stack || error.message || String(error)));
    }
  },

  scheduleReaderContentAnchorRestore(reader, anchor) {
    try {
      this.resetReaderOuterHorizontalScroll(reader);
      if (!anchor) {
        return;
      }
      this.restoreReaderContentAnchor(reader, anchor);
      let win = reader?._window || reader?._iframeWindow;
      if (!win?.setTimeout) {
        return;
      }
      for (let delay of [50, 150, 350, 800, 1600]) {
        win.setTimeout(() => this.restoreReaderContentAnchor(reader, anchor), delay);
      }
    }
    catch (error) {
      this.log("scheduleReaderContentAnchorRestore failed: " + (error.stack || error.message || String(error)));
    }
  },

  captureReaderContentAnchor(reader) {
    try {
      for (let doc of this.getReaderPDFDocuments(reader)) {
        let element = this.findReaderPDFAnchorElement(doc);
        if (!element) {
          continue;
        }
        let rect = this.getElementGlobalRect(element);
        return {
          pageNumber: element.getAttribute?.("data-page-number") || "",
          left: rect.left,
          element,
          viewerContainer: doc.getElementById("viewerContainer")
        };
      }
    }
    catch (error) {
      this.log("captureReaderContentAnchor failed: " + (error.stack || error.message || String(error)));
    }
    return null;
  },

  restoreReaderContentAnchor(reader, anchor) {
    try {
      this.resetReaderOuterHorizontalScroll(reader);
      if (!anchor) {
        return;
      }
      let element = anchor.element;
      if (!element?.isConnected) {
        element = this.findReaderPDFAnchorElementForAnchor(reader, anchor);
      }
      if (!element) {
        return;
      }
      let viewerContainer =
        anchor.viewerContainer?.isConnected ? anchor.viewerContainer : element.ownerDocument?.getElementById?.("viewerContainer");
      if (!viewerContainer) {
        return;
      }

      let rect = this.getElementGlobalRect(element);
      let delta = rect.left - anchor.left;
      if (Math.abs(delta) < 0.5) {
        return;
      }
      let maxScrollLeft = Math.max(0, viewerContainer.scrollWidth - viewerContainer.clientWidth);
      let nextScrollLeft = Math.max(0, Math.min(maxScrollLeft, viewerContainer.scrollLeft + delta));
      viewerContainer.scrollLeft = nextScrollLeft;
    }
    catch (error) {
      this.log("restoreReaderContentAnchor failed: " + (error.stack || error.message || String(error)));
    }
  },

  resetReaderOuterHorizontalScroll(reader) {
    try {
      let docs = [
        reader?._iframeWindow?.document,
        reader?._window?.document,
        reader?._iframe?.ownerDocument
      ].filter(Boolean);
      for (let doc of docs) {
        try {
          doc.defaultView?.scrollTo?.(0, doc.defaultView?.scrollY || 0);
        }
        catch (_) {}
        if (doc.documentElement) {
          doc.documentElement.scrollLeft = 0;
        }
        if (doc.body) {
          doc.body.scrollLeft = 0;
        }
      }
    }
    catch (error) {
      this.log("resetReaderOuterHorizontalScroll failed: " + (error.stack || error.message || String(error)));
    }
  },

  findReaderPDFAnchorElementForAnchor(reader, anchor) {
    for (let doc of this.getReaderPDFDocuments(reader)) {
      if (anchor.pageNumber) {
        let page = doc.querySelector?.('.page[data-page-number="' + anchor.pageNumber + '"]');
        if (page) {
          return page;
        }
      }
      let element = this.findReaderPDFAnchorElement(doc);
      if (element) {
        return element;
      }
    }
    return null;
  },

  findReaderPDFAnchorElement(doc) {
    try {
      let viewerContainer = doc.getElementById("viewerContainer");
      let pages = Array.from(doc.querySelectorAll?.(".page[data-page-number], .page") || []);
      if (pages.length) {
        let viewportRect = viewerContainer?.getBoundingClientRect?.() || { top: 0, bottom: doc.defaultView?.innerHeight || 0 };
        let targetY = viewportRect.top + Math.max(40, (viewportRect.bottom - viewportRect.top) * 0.25);
        let visible = pages
          .map((page) => ({ page, rect: page.getBoundingClientRect() }))
          .filter(({ rect }) => rect.bottom > viewportRect.top && rect.top < viewportRect.bottom);
        let candidate = visible.find(({ rect }) => rect.top <= targetY && rect.bottom >= targetY) || visible[0];
        if (candidate?.page) {
          return candidate.page;
        }
        return pages[0];
      }
      return doc.getElementById("viewer") || doc.querySelector?.(".pdfViewer") || null;
    }
    catch (_) {
      return null;
    }
  },

  getElementGlobalRect(element) {
    let rect = element.getBoundingClientRect();
    let left = rect.left;
    let top = rect.top;
    let win = element.ownerDocument?.defaultView;
    try {
      while (win?.frameElement) {
        let frameRect = win.frameElement.getBoundingClientRect();
        left += frameRect.left;
        top += frameRect.top;
        win = win.frameElement.ownerDocument?.defaultView;
      }
    }
    catch (_) {}
    return { left, top, width: rect.width, height: rect.height };
  },

  getReaderPDFDocuments(reader) {
    let docs = [];
    let addDoc = (doc) => {
      if (doc && !docs.includes(doc)) {
        docs.push(doc);
      }
    };

    try {
      addDoc(reader?._internalReader?._primaryView?._iframeWindow?.document);
      addDoc(reader?._internalReader?._primaryView?._iframeDocument);
    }
    catch (_) {}

    try {
      let outerDoc = reader?._iframeWindow?.document;
      for (let frame of Array.from(outerDoc?.querySelectorAll?.("iframe") || [])) {
        try {
          addDoc(frame.contentDocument);
        }
        catch (_) {}
      }
    }
    catch (_) {}

    return docs.filter((doc) => doc.getElementById?.("viewer") || doc.querySelector?.(".pdfViewer"));
  },

  injectReaderPaneStyle(doc) {
    try {
      let style = doc.getElementById("zotero-ai-reading-reader-style");
      if (!style) {
        style = doc.createElementNS(this.HTML_NS, "style");
        style.id = "zotero-ai-reading-reader-style";
        (doc.head || doc.documentElement).appendChild(style);
      }
      style.textContent = [
        "html,body{max-width:100%!important;overflow-x:hidden!important;}",
        "#toolbarContainer,.toolbar{max-width:100%!important;overflow-x:hidden!important;}",
        ".toolbar .end{min-width:0!important;}",
        ".zai-reader-toolbar-button{height:28px;min-width:34px;margin:0 3px;padding:0 8px;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;line-height:1;border:1px solid var(--fill-quarternary,rgba(128,128,128,.35));border-radius:6px;background:var(--fill-quinary,rgba(128,128,128,.12));color:var(--fill-primary,currentColor);font-weight:700;font-size:12px;cursor:pointer;vertical-align:middle;}",
        ".zai-reader-toolbar-button:hover{background:var(--fill-quarternary,rgba(128,128,128,.20));}"
      ].join("\n");
    }
    catch (error) {
      this.log("injectReaderPaneStyle failed: " + (error.stack || error.message || String(error)));
    }
  },

  injectReaderChromePaneStyle(doc) {
    try {
      let style = doc.getElementById("zotero-ai-reading-reader-chrome-style");
      if (!style) {
        style = doc.createElementNS(this.HTML_NS, "style");
        style.id = "zotero-ai-reading-reader-chrome-style";
        (doc.head || doc.documentElement).appendChild(style);
      }
      style.textContent = [
        ".zai-reader-ai-layout{display:flex!important;flex-direction:row!important;min-width:0!important;min-height:0!important;overflow:hidden!important;}",
        ".zai-reader-ai-layout>.reader,.zai-reader-ai-layout>#zotero-reader{flex:1 1 auto!important;min-width:0!important;min-height:0!important;}",
        ".zai-reader-ai-splitter{flex:0 0 6px!important;width:6px!important;min-width:6px!important;cursor:ew-resize;background:var(--fill-quinary,rgba(128,128,128,.10));border-left:1px solid var(--fill-quarternary,rgba(128,128,128,.25));}",
        ".zai-reader-ai-splitter:hover,.zai-reader-ai-resizing .zai-reader-ai-splitter{background:var(--accent-blue,#2563eb);}",
        ".zai-reader-ai-resizing .reader,.zai-reader-ai-resizing .zai-reader-ai-browser{pointer-events:none!important;}",
        ".zai-reader-ai-pane{display:flex!important;flex-direction:column!important;flex:0 0 520px;width:520px;min-width:320px;max-width:900px;min-height:0;overflow:hidden;position:relative!important;z-index:20!important;background:var(--material-sidepane,#fff);color:var(--fill-primary,#111);border-left:1px solid var(--fill-quarternary,rgba(128,128,128,.35));box-shadow:-8px 0 24px rgba(0,0,0,.16);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;}",
        ".zai-reader-ai-header{min-height:42px;padding:0 10px;border-bottom:1px solid var(--fill-quarternary,rgba(128,128,128,.25));}",
        ".zai-reader-ai-title{gap:8px;font-weight:650;font-size:13px;white-space:nowrap;}",
        ".zai-reader-ai-badge{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:7px;background:#2563eb;color:#fff;font-size:11px;font-weight:800;}",
        ".zai-reader-pdf-status{padding:5px 12px;font-size:12px;line-height:1.5;overflow-wrap:anywhere;background:var(--fill-quinary,rgba(128,128,128,.10));}",
        ".zai-reader-ai-actions{gap:6px;}",
        ".zai-reader-ai-actions button{min-height:24px;font-size:12px;}",
        ".zai-reader-ai-frame,.zai-reader-ai-browser{display:block!important;flex:1 1 auto!important;width:100%;height:100%;min-width:0;min-height:0;border:0;background:#fff;pointer-events:auto!important;position:relative!important;z-index:21!important;}",
        "@media (max-width:1100px){.zai-reader-ai-pane{min-width:300px;}}"
      ].join("\n");
    }
    catch (error) {
      this.log("injectReaderChromePaneStyle failed: " + (error.stack || error.message || String(error)));
    }
  },

  async getAttachmentText(attachment, maxTextChars) {
    let text = "";

    try {
      text = (await attachment.attachmentText) || "";
    }
    catch (error) {
      this.log(error.stack || error.message || String(error));
    }

    text = text.replace(/\s+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text.length > maxTextChars) {
      text =
        text.slice(0, maxTextChars) +
        "\n\n[Text truncated by Zotero AI Reading at " +
        maxTextChars +
        " characters.]";
    }
    return text;
  },

  getItemMetadata(item) {
    return {
      title: this.safeField(item, "title"),
      authors: this.getCreatorString(item),
      year: this.safeField(item, "year") || this.extractYear(this.safeField(item, "date")),
      date: this.safeField(item, "date"),
      doi: this.safeField(item, "DOI"),
      abstractNote: this.safeField(item, "abstractNote"),
      itemKey: item.key || "",
      libraryID: item.libraryID ? String(item.libraryID) : ""
    };
  },

  safeField(item, field) {
    try {
      return item.getField(field) || "";
    }
    catch (_) {
      return "";
    }
  },

  getCreatorString(item) {
    try {
      return item
        .getCreators()
        .map((creator) => {
          let parts = [creator.firstName, creator.lastName].filter(Boolean);
          return parts.length ? parts.join(" ") : creator.name || "";
        })
        .filter(Boolean)
        .join(", ");
    }
    catch (_) {
      return "";
    }
  },

  extractYear(date) {
    let match = String(date || "").match(/\b(1[5-9]\d{2}|20\d{2}|21\d{2})\b/);
    return match ? match[1] : "";
  },

  renderTemplate(template, data) {
    return String(template || "").replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] || "" : match;
    });
  },

  async getGoogleDriveLinks(pdfPath) {
    try {
      let fileID =
        await this.getGoogleDriveFileIDFromXAttr(pdfPath) ||
        this.getGoogleDriveFileID(pdfPath);
      if (fileID) {
        let viewURL = "https://drive.google.com/file/d/" + encodeURIComponent(fileID) + "/view";
        return {
          downloadURL: viewURL,
          viewURL
        };
      }
      let searchURL = this.getGoogleDriveSearchLink(pdfPath);
      return {
        downloadURL: searchURL,
        viewURL: searchURL
      };
    }
    catch (error) {
      this.log("getGoogleDriveLinks failed: " + (error.stack || error.message || String(error)));
      return {
        downloadURL: "",
        viewURL: ""
      };
    }
  },

  async getGoogleDriveFileIDFromXAttr(pdfPath) {
    if (!this.isMac()) {
      return "";
    }

    let outputFile = this.getTempFile("zotero-ai-reading-drive-id");
    try {
      let command =
        "/usr/bin/xattr -p " +
        this.shellQuote("com.google.drivefs.item-id#S") +
        " " +
        this.shellQuote(pdfPath) +
        " > " +
        this.shellQuote(outputFile.path) +
        " 2>/dev/null";
      this.runShellCommand(command);

      let value = (await Zotero.File.getContentsAsync(outputFile.path)).trim();
      return this.normalizeGoogleDriveID(value);
    }
    catch (error) {
      this.log("getGoogleDriveFileIDFromXAttr failed: " + (error.stack || error.message || String(error)));
      return "";
    }
    finally {
      try {
        if (outputFile.exists()) {
          outputFile.remove(false);
        }
      }
      catch (_) {}
    }
  },

  normalizeGoogleDriveID(value) {
    let text = String(value || "").trim();
    let match = text.match(/[A-Za-z0-9_-]{10,}/);
    return match ? match[0] : "";
  },

  getTempFile(prefix) {
    let dirService = Cc["@mozilla.org/file/directory_service;1"].getService(Ci.nsIProperties);
    let file = dirService.get("TmpD", Ci.nsIFile);
    let suffix = Date.now() + "-" + Math.floor(Math.random() * 1000000) + ".txt";
    file.append(prefix + "-" + suffix);
    return file;
  },

  getTempFileWithExtension(prefix, extension) {
    let dirService = Cc["@mozilla.org/file/directory_service;1"].getService(Ci.nsIProperties);
    let file = dirService.get("TmpD", Ci.nsIFile);
    let safeExtension = String(extension || "").replace(/[^A-Za-z0-9.]/g, "") || ".tmp";
    if (!safeExtension.startsWith(".")) {
      safeExtension = "." + safeExtension;
    }
    let suffix = Date.now() + "-" + Math.floor(Math.random() * 1000000) + safeExtension;
    file.append(prefix + "-" + suffix);
    return file;
  },

  writeTextFile(file, text) {
    let output = Cc["@mozilla.org/network/file-output-stream;1"]
      .createInstance(Ci.nsIFileOutputStream);
    output.init(file, 0x02 | 0x08 | 0x20, 0o600, 0);
    let converter = Cc["@mozilla.org/intl/converter-output-stream;1"]
      .createInstance(Ci.nsIConverterOutputStream);
    converter.init(output, "UTF-8");
    converter.writeString(String(text || ""));
    converter.close();
  },

  createLocalFile(path) {
    if (!path) {
      return null;
    }
    let file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    file.initWithPath(String(path));
    return file;
  },

  appendPathParts(file, parts) {
    let target = file.clone();
    for (let part of parts || []) {
      target.append(part);
    }
    return target;
  },

  getEnvironmentVariable(name) {
    try {
      return Cc["@mozilla.org/process/environment;1"]
        .getService(Ci.nsIEnvironment)
        .get(name) || "";
    }
    catch (_) {
      return "";
    }
  },

  runShellCommand(command) {
    let executable = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    executable.initWithPath("/bin/sh");
    let process = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
    process.init(executable);
    let args = ["-c", command];
    process.run(true, args, args.length);
  },

  shellQuote(value) {
    return "'" + String(value || "").replace(/'/g, "'\"'\"'") + "'";
  },

  getGoogleDriveSearchLink(pdfPath) {
    let fileName = this.getFileName(pdfPath);
    return "https://drive.google.com/drive/search?q=" + encodeURIComponent(fileName);
  },

  getGoogleDriveFileID(pdfPath) {
    let drivePath = this.parseGoogleDrivePath(pdfPath);
    if (!drivePath) {
      return "";
    }

    for (let dbFile of this.getDriveFSMetadataDBs()) {
      let fileID = this.lookupDriveFileID(dbFile, drivePath.parts);
      if (fileID) {
        return fileID;
      }
    }

    return "";
  },

  parseGoogleDrivePath(pdfPath) {
    let normalizedPath = String(pdfPath || "").replace(/\\/g, "/");
    let pathParts = normalizedPath.split("/").filter(Boolean);
    let cloudStorageIndex = normalizedPath.indexOf("/Library/CloudStorage/");
    let parts = [];

    if (cloudStorageIndex !== -1) {
      let relative = normalizedPath
        .slice(cloudStorageIndex + "/Library/CloudStorage/".length)
        .split("/")
        .filter(Boolean);
      if (!relative[0]?.startsWith("GoogleDrive-")) {
        return null;
      }
      pathParts = relative.slice(1);
    }

    let rootIndex = pathParts.findIndex((part) => (
      part === "My Drive" ||
      part === "我的云端硬盘"
    ));
    if (rootIndex === -1) {
      return null;
    }

    parts = pathParts.slice(rootIndex + 1);
    return parts.length ? { parts } : null;
  },

  getDriveFSMetadataDBs() {
    let results = [];
    try {
      let driveFSRoots = [];
      let dirService = Cc["@mozilla.org/file/directory_service;1"].getService(Ci.nsIProperties);

      if (this.isWindows()) {
        let localAppData = this.createLocalFile(this.getEnvironmentVariable("LOCALAPPDATA"));
        if (localAppData) {
          driveFSRoots.push(this.appendPathParts(localAppData, ["Google", "DriveFS"]));
        }

        let home = dirService.get("Home", Ci.nsIFile);
        driveFSRoots.push(this.appendPathParts(home, ["AppData", "Local", "Google", "DriveFS"]));
      }
      else {
        let home = dirService.get("Home", Ci.nsIFile);
        driveFSRoots.push(this.appendPathParts(home, ["Library", "Application Support", "Google", "DriveFS"]));
      }

      let seen = new Set();
      for (let driveFS of driveFSRoots) {
        if (!driveFS || !driveFS.exists() || !driveFS.isDirectory()) {
          continue;
        }

        let entries = driveFS.directoryEntries;
        while (entries.hasMoreElements()) {
          let entry = entries.getNext().QueryInterface(Ci.nsIFile);
          if (!entry.isDirectory()) {
            continue;
          }
          let dbFile = entry.clone();
          dbFile.append("metadata_sqlite_db");
          if (dbFile.exists() && dbFile.isFile() && !seen.has(dbFile.path)) {
            seen.add(dbFile.path);
            results.push(dbFile);
          }
        }
      }
    }
    catch (error) {
      this.log("getDriveFSMetadataDBs failed: " + (error.stack || error.message || String(error)));
    }
    return results;
  },

  lookupDriveFileID(dbFile, pathParts) {
    let db = null;
    try {
      let storage = Cc["@mozilla.org/storage/service;1"].getService(Ci.mozIStorageService);
      db = storage.openDatabase(dbFile);

      let parentID = this.getMyDriveStableID(db);
      if (!parentID) {
        return "";
      }

      let child = null;
      for (let i = 0; i < pathParts.length; i++) {
        let isLast = i === pathParts.length - 1;
        child = this.findDriveChild(db, parentID, pathParts[i], !isLast);
        if (!child) {
          return "";
        }
        if (!isLast && !child.isFolder) {
          return "";
        }
        parentID = child.stableID;
      }

      return child?.cloudID || "";
    }
    catch (error) {
      this.log("lookupDriveFileID failed: " + (error.stack || error.message || String(error)));
      return "";
    }
    finally {
      try {
        db?.close();
      }
      catch (_) {}
    }
  },

  getMyDriveStableID(db) {
    let sql =
      "SELECT stable_id FROM items " +
      "WHERE is_folder=1 AND local_title IN ('My Drive', '我的云端硬盘') " +
      "ORDER BY stable_id LIMIT 1";
    let stableID = this.querySingleStableID(db, sql, {});
    if (stableID) {
      return stableID;
    }

    sql =
      "SELECT i.stable_id FROM items i " +
      "LEFT JOIN stable_parents sp ON i.stable_id=sp.item_stable_id " +
      "WHERE i.is_folder=1 AND sp.parent_stable_id IS NULL " +
      "ORDER BY i.stable_id LIMIT 1";
    return this.querySingleStableID(db, sql, {});
  },

  querySingleStableID(db, sql, params) {
    let stmt = db.createStatement(sql);
    try {
      this.bindStatementParams(stmt, params);
      if (stmt.executeStep()) {
        return Number(stmt.getInt64(0));
      }
    }
    finally {
      stmt.finalize();
    }
    return 0;
  },

  findDriveChild(db, parentID, title, requireFolder) {
    let sql =
      "SELECT i.stable_id, i.id, i.local_title, i.is_folder FROM items i " +
      "JOIN stable_parents sp ON i.stable_id=sp.item_stable_id " +
      "WHERE sp.parent_stable_id=:parentID AND i.local_title=:title " +
      "AND i.trashed=0 AND i.is_tombstone=0 " +
      (requireFolder ? "AND i.is_folder=1 " : "") +
      "ORDER BY i.is_folder DESC, i.modified_date DESC LIMIT 5";
    let exact = this.queryDriveChildren(db, sql, { parentID, title });
    if (exact.length) {
      return exact[0];
    }

    sql =
      "SELECT i.stable_id, i.id, i.local_title, i.is_folder FROM items i " +
      "JOIN stable_parents sp ON i.stable_id=sp.item_stable_id " +
      "WHERE sp.parent_stable_id=:parentID AND i.trashed=0 AND i.is_tombstone=0 " +
      (requireFolder ? "AND i.is_folder=1 " : "") +
      "ORDER BY i.is_folder DESC, i.modified_date DESC";
    let normalizedTitle = title.normalize("NFC");
    return this.queryDriveChildren(db, sql, { parentID }).find((child) => {
      return child.title.normalize("NFC") === normalizedTitle;
    }) || null;
  },

  queryDriveChildren(db, sql, params) {
    let stmt = db.createStatement(sql);
    let rows = [];
    try {
      this.bindStatementParams(stmt, params);
      while (stmt.executeStep()) {
        rows.push({
          stableID: Number(stmt.getInt64(0)),
          cloudID: stmt.getString(1),
          title: stmt.getString(2),
          isFolder: Boolean(stmt.getInt32(3))
        });
      }
    }
    finally {
      stmt.finalize();
    }
    return rows;
  },

  bindStatementParams(stmt, params) {
    for (let [key, value] of Object.entries(params || {})) {
      stmt.params[key] = value;
    }
  },

  getFileName(path) {
    let parts = String(path || "").split(/[\\/]/);
    return parts[parts.length - 1] || String(path || "");
  },

  getPDFUploadName(pdfPath, attachment = null) {
    let stablePart = [
      attachment?.libraryID || attachment?.library?.libraryID || "",
      attachment?.key || attachment?.id || this.hashStringForFilename(pdfPath)
    ].join("-");
    stablePart = String(stablePart || "")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || this.hashStringForFilename(pdfPath);
    return "zotero-ai-reading-" + stablePart + ".pdf";
  },

  preparePDFUploadPath(pdfPath, attachment = null) {
    try {
      let source = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      source.initWithPath(String(pdfPath || ""));
      if (!source.exists() || !source.isFile()) {
        return pdfPath;
      }
      let tempDir = Services.dirsvc.get("TmpD", Ci.nsIFile);
      tempDir.append("zotero-ai-reading-uploads");
      if (!tempDir.exists()) {
        tempDir.create(Ci.nsIFile.DIRECTORY_TYPE, 0o700);
      }

      let safeName = this.getPDFUploadName(pdfPath, attachment);
      let target = tempDir.clone();
      target.append(safeName);
      if (target.exists()) {
        try {
          if (
            target.isFile() &&
            target.fileSize === source.fileSize &&
            target.lastModifiedTime >= source.lastModifiedTime
          ) {
            return target.path;
          }
        }
        catch (_) {}
        try {
          target.remove(false);
        }
        catch (_) {}
      }
      if (this.createHardLink(source.path, target.path) && target.exists()) {
        return target.path;
      }
      if (this.copyFileToUploadPath(source, target) && target.exists()) {
        return target.path;
      }
      return source.path;
    }
    catch (error) {
      this.log("preparePDFUploadPath failed: " + (error.stack || error.message || String(error)));
      return pdfPath;
    }
  },

  createHardLink(sourcePath, targetPath) {
    if (!this.isMac()) {
      return false;
    }

    try {
      let executable = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      executable.initWithPath("/bin/ln");
      let process = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
      process.init(executable);
      let args = [String(sourcePath || ""), String(targetPath || "")];
      process.run(true, args, args.length);
      return process.exitValue === 0;
    }
    catch (error) {
      this.log("createHardLink failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  copyFileToUploadPath(source, target) {
    try {
      if (!source?.exists?.() || !source.isFile()) {
        return false;
      }
      let parent = target.parent;
      let leafName = target.leafName;
      source.copyTo(parent, leafName);
      if (!target.exists() || !target.isFile()) {
        return false;
      }
      try {
        target.lastModifiedTime = source.lastModifiedTime;
      }
      catch (_) {}
      return target.fileSize === source.fileSize;
    }
    catch (error) {
      this.log("copyFileToUploadPath failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  hashStringForFilename(value) {
    let hash = 0;
    let text = String(value || "");
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    }
    return Math.abs(hash).toString(36);
  },

  isAutoPasteTarget(aiURL) {
    return /^https?:\/\//i.test(String(aiURL || ""));
  },

  scheduleAutoPaste(aiURL, options = {}) {
    let delay = Object.prototype.hasOwnProperty.call(options, "delayMs")
      ? Math.max(0, Number(options.delayMs) || 0)
      : Math.max(1000, this.getIntPref("pasteDelayMs"));
    let timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    let callback = () => {
      try {
        this.pasteIntoBrowser(aiURL, options);
      }
      finally {
        this.pasteTimers = this.pasteTimers.filter((candidate) => candidate !== timer);
      }
    };
    timer.initWithCallback(callback, delay, Ci.nsITimer.TYPE_ONE_SHOT);
    this.pasteTimers.push(timer);
  },

  scheduleReaderPanePaste(reader, options = {}) {
    let configuredDelay = Math.max(1000, this.getIntPref("pasteDelayMs"));
    let delay = options.transferMode === "file" ? 150 : configuredDelay;
    let timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    let callback = () => {
      Promise.resolve().then(async () => {
        let targetReader = reader || this.lastReaderPaneReader;
        if (!(await this.pasteIntoSpecialReaderPane(targetReader, options))) {
          let aiURL = options.aiURL || this.getReaderPaneURL(targetReader) || this.getAIURL();
          await this.waitForReaderPaneEditorReady(targetReader);
          this.focusReaderPaneFrame(targetReader);
          this.focusClaudeEditorInReaderPane(targetReader);
          this.pasteWithOptions(aiURL, true, Object.assign({}, options, { readerPaneReader: targetReader }));
        }
      }).catch((error) => {
        this.log("scheduleReaderPanePaste failed: " + (error.stack || error.message || String(error)));
      }).finally(() => {
        this.pasteTimers = this.pasteTimers.filter((candidate) => candidate !== timer);
      });
    };
    timer.initWithCallback(callback, delay, Ci.nsITimer.TYPE_ONE_SHOT);
    this.pasteTimers.push(timer);
  },

  getReaderFileSite(url) {
    // Match the full HTTPS origin, including the port, before handing off a File.
    switch (this.getURLOrigin(url)) {
      case "https://chatgpt.com":
      case "https://www.chatgpt.com":
      case "https://chat.openai.com":
        return "chatgpt";
      case "https://claude.ai":
      case "https://www.claude.ai":
        return "claude";
      case "https://gemini.google.com":
        return "gemini";
      default:
        return "";
    }
  },

  isReaderSignInURL(url) {
    try {
      let current = new URL(url);
      return current.hostname === "accounts.google.com"
        || /^\/(?:u\/\d+\/)?(?:login|sign-?in|sign-?up|auth|oauth|onboarding)(?:\/|$)/i.test(current.pathname);
    }
    catch (_) {
      return false;
    }
  },

  useDirectReaderFile(aiURL, mode) {
    return mode === "file" && this.isWindows() && !!this.getReaderFileSite(aiURL)
      && typeof File !== "undefined" && typeof File.createFromFileName === "function";
  },

  setReaderPDFStatus(reader, text) {
    let frame = this.getReaderPaneFrameForReader(reader);
    let status = frame?.parentNode?.querySelector?.(".zai-reader-pdf-status");
    if (status) {
      status.textContent = text;
      status.hidden = !text;
    }
  },

  async sendReaderPDF(reader, { pdfPath, prompt, aiURL }) {
    let site = this.getReaderFileSite(aiURL);
    let frame = this.getReaderPaneFrameForReader(reader);
    if (!site || !frame || !pdfPath || this.readerPDFJobs.get(reader)?.frame === frame) {
      return true;
    }
    let name = { chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini" }[site];
    let job = { frame };
    this.readerPDFJobs.set(reader, job);
    let active = () => this.readerPDFJobs.get(reader) === job && this.getReaderPaneFrameForReader(reader) === frame;
    let started = Date.now();
    let status = (message, stage) => {
      if (!active()) return;
      this.setReaderPDFStatus(reader, message);
      this.log(name + " reader PDF: " + stage + " (" + (Date.now() - started) + " ms)");
    };
    try {
      status("正在等待 " + name + " 输入框…", "waiting for editor");
      let result, target, file;
      let inputWaitStart = null;
      let previousCards = null;
      let removalStart = 0;
      while (active() && Date.now() - started < 30000) {
        let url = this.getReaderPaneURL(reader);
        if (this.isReaderSignInURL(url) && (this.getReaderFileSite(url) === site
          || (site === "gemini" && this.getURLOrigin(url) === "https://accounts.google.com"))) {
          result = { reason: "login" };
          break;
        }
        if (this.getReaderFileSite(url) === site) {
          target = { site, origin: this.getURLOrigin(url) };
          let state = await this.getReaderPaneEditorState(reader, 1700, 5, { ...target, waitForMount: !file });
          if (!active()) return true;
          if (state.reason === "login" || state.reason === "disabled") {
            result = state;
            break;
          }
          if (state.ready && this.getURLOrigin(this.getReaderPaneURL(reader)) === target.origin) {
            // The remote Gecko process cannot open a Windows file by path.
            // Clone a file-backed Blob only after the intended editor is ready.
            if (!file) {
              file = await File.createFromFileName(pdfPath, {
                name: this.getPDFUploadName(pdfPath, reader._item), type: "application/pdf"
              });
              if (!file.size) throw new Error("Empty PDF");
            }
            if (!active()) return true;
            if (this.getURLOrigin(this.getReaderPaneURL(reader)) !== target.origin) continue;
            const selected = reader._window?.Zotero_Tabs?.selectedID;
            if (reader.tabID && selected && selected !== reader.tabID) {
              status("请返回此标签页，点「粘贴」重试。", "inactive tab");
              return true;
            }
            let preferPaste = frame._zaiUnconfirmedFile === file.name;
            result = await this.uploadPDFFileIntoReaderPaneByDOM(reader, "", true, {
              file, target, preferPaste, previousCards, prompt: site === "claude" ? prompt : "",
              allowPaste: preferPaste || (inputWaitStart !== null && Date.now() - inputWaitStart >= 800)
            });
            if (result.reason === "removing") {
              if (previousCards === null) removalStart = Date.now();
              previousCards = result.remaining;
              if (Date.now() - removalStart >= 5000) break;
              status("正在核对 Claude 草稿中的旧附件…", "checking previous attachment");
            }
            else if (result.reason === "no-input") {
              // The stable-editor checks already waited for the picker to mount.
              inputWaitStart ??= Date.now() - (state.stableMs || 0);
            }
            else if (result.reason !== "not-ready") {
              break;
            }
          }
        }
        await Zotero.Promise.delay(200);
      }
      if (!active()) return true;
      if (result?.reason === "conflict" || result?.reason === "removing") {
        status("已保留旧附件。请检查草稿，手动移除旧 PDF 后点「粘贴」。", "draft protected");
        return true;
      }
      if (result?.reason === "login") {
        status("请先登录 " + name + "，回到对话页后点「粘贴」。", "sign-in required");
        return true;
      }
      if (result?.reason === "disabled") {
        status(name + " 当前未开放文件上传，请检查账号和所选模式。", "file control disabled");
        return true;
      }
      if (!result || result.reason === "not-ready" || result.reason === "no-input") {
        status("输入框未就绪，请检查登录状态，页面加载后点「粘贴」。", "editor timeout");
        return true;
      }
      if (!result.ok && result.reason !== "timeout") {
        status("PDF 未附上，请检查页面后点「粘贴」重试。", result.reason);
        return true;
      }
      status("正在确认 PDF 附件…", result.reason);
      // Some sites immediately clear input.files, others leave it set even on
      // failure. Only the current composer's attachment counts.
      let attachment = result.reason === "attached" ? { attached: true }
        : await this.getReaderPaneAttachmentState(reader, file.name, site === "claude" ? 16000 : 8000, target, () => {
          status(name + " 正在处理 PDF，完成后将自动填写提示词。", "upload in progress");
        });
      if (!active()) return true;
      if (attachment.reason === "uploading") {
        status(name + " 仍在处理 PDF，处理完后可点「粘贴」。", "upload still pending");
        return true;
      }
      if (attachment.reason === "failed") {
        status(name + " 显示附件上传失败，请检查文件大小和格式后重试。", "attachment rejected");
        return true;
      }
      frame._zaiUnconfirmedFile = !attachment.attached && result.reason === "input-selected" ? file.name : "";
      if (!attachment.attached) {
        status("未确认 PDF 附件，暂未填写提示词。若没有附件，请点「粘贴」重试。", "attachment not confirmed");
        return true;
      }
      status("已看到 PDF 附件，正在填写提示词…", "attachment visible");
      let guard = { ...target, fileName: file.name };
      let textResult = prompt ? await this.insertReaderPaneTextAndVerify(reader, prompt, guard) : { ok: true };
      if (!active()) return true;
      if (textResult.reason === "text-not-retained" && site !== "chatgpt") {
        // A controlled editor can reset itself after the attachment renders.
        // Retry just the prompt, in a still-empty composer with the same file.
        textResult = await this.insertReaderPaneTextAndVerify(reader, prompt, { ...guard, preferPaste: true });
      }
      if (textResult.ok) {
        status("输入框已显示 PDF 附件。", "ready");
      }
      else if (textResult.reason === "draft-present" || textResult.reason === "user-edited") {
        status("已保留你的草稿，未覆盖输入框。", "draft preserved");
      }
      else {
        status("未确认提示词，请检查附件和输入框中的草稿。", "prompt not confirmed");
      }
    }
    catch (error) {
      status("无法添加 PDF，请检查本地文件和页面后点「粘贴」重试。", error.name || "failed");
    }
    finally {
      if (this.readerPDFJobs.get(reader) === job) this.readerPDFJobs.delete(reader);
    }
    return true;
  },

  scheduleReaderPanePasteWhenEditorReady(reader, options = {}) {
    let targetReader = reader || this.lastReaderPaneReader;
    if (this.useDirectReaderFile(options.aiURL, options.transferMode)) {
      return this.sendReaderPDF(targetReader, options);
    }
    let startedAt = Date.now();
    let isChatGLM = this.isChatGLMURL(options.aiURL);
    let isFreshGLMPage = isChatGLM && (options.forceNewConversation || options.readerPaneLoadedFresh);
    let maxWaitMs = isChatGLM ? (isFreshGLMPage ? 30000 : 18000) : 15000;
    let pollDelayMs = isChatGLM ? 700 : 200;
    let readyTimeoutMs = isChatGLM ? 1800 : 900;
    let readyAttempts = isChatGLM ? 8 : 2;

    let tryPaste = () => {
      Promise.resolve(this.waitForReaderPaneEditorReady(targetReader, readyTimeoutMs, readyAttempts))
        .then((ready) => {
          if (ready) {
            this.pasteIntoReaderPane(targetReader, options);
            return;
          }
          if (Date.now() - startedAt >= maxWaitMs) {
            this.log("Reader pane editor did not report ready before paste timeout; attempting one final paste");
            this.pasteIntoReaderPane(targetReader, options);
            return;
          }
          this.schedulePasteTimer(tryPaste, pollDelayMs);
        })
        .catch((error) => {
          this.log("scheduleReaderPanePasteWhenEditorReady failed: " + (error.stack || error.message || String(error)));
          this.pasteIntoReaderPane(targetReader, options);
        });
    };

    this.schedulePasteTimer(tryPaste, isFreshGLMPage ? 600 : (options.forceNewConversation ? 1500 : 0));
  },

  getReaderPaneFrameForReader(reader) {
    try {
      let container = this.getReaderChromeWrapper(reader);
      let pane = container?.querySelector?.(".zai-reader-ai-pane");
      if (!pane) {
        pane = (reader?._window?.document || reader?._iframe?.ownerDocument)?.getElementById?.(this.getReaderPaneID(reader));
      }
      return this.getReaderPaneWebView(pane);
    }
    catch (_) {
      return null;
    }
  },

  async pasteIntoReaderPane(reader, options = {}) {
    try {
      if (reader?._window?.focus) {
        reader._window.focus();
      }
      if (!(await this.pasteIntoSpecialReaderPane(reader, options))) {
        let aiURL = options.aiURL || this.getReaderPaneURL(reader) || this.getAIURL();
        await this.waitForReaderPaneEditorReady(reader);
        this.focusReaderPaneFrame(reader);
        this.focusClaudeEditorInReaderPane(reader);
        this.pasteWithOptions(aiURL, true, Object.assign({}, options, { readerPaneReader: reader }));
      }
    }
    catch (error) {
      this.log("pasteIntoReaderPane failed: " + (error.stack || error.message || String(error)));
    }
  },

  async pasteIntoSpecialReaderPane(reader, options = {}) {
    if (this.useDirectReaderFile(options.aiURL, options.transferMode)) {
      return this.sendReaderPDF(reader, options);
    }
    if (this.shouldUseChatGLMReaderPaneClipboard(reader, options)) {
      return this.pasteIntoChatGLMReaderPane(reader, options);
    }

    if (this.shouldUseLegacyReaderPanePaste(reader, options)) {
      return this.pasteIntoLegacyReaderPane(reader, options);
    }

    if (!options.prompt) {
      return false;
    }

    if (options.transferMode === "file" && options.pdfPath) {
      let aiURL = options.aiURL || this.getReaderPaneURL(reader) || this.getAIURL();
      await this.waitForReaderPaneEditorReady(reader, 1200, 5);
      let alreadyAttached =
        !options.forceNewConversation &&
        !options.readerPaneLoadedFresh &&
        await this.isReaderPanePDFAlreadyAttached(reader, options.pdfPath, 600);
      if (!alreadyAttached) {
        // Robust DOM upload first: the injected frame script sets the page input
        // type=file directly, so it works without a user gesture, OS clipboard, or a
        // synthetic Ctrl+V -- the things that made timer-triggered auto-paste miss on
        // ChatGPT while a manual click still worked. Same path that already makes
        // ChatGLM auto-upload reliable; clipboard paste stays only as a fallback.
        let domUpload = await this.uploadPDFFileIntoReaderPaneByDOM(reader, options.pdfPath, true);
        let uploaded = Boolean(domUpload?.ok);
        if (uploaded && domUpload.reason === "input-selected") {
          let attachmentTimeout = this.isClaudeURL(aiURL) ? 5000 : 3500;
          let attachmentDetected =
            await this.waitForReaderPanePDFAttachment(reader, options.pdfPath, attachmentTimeout);
          if (!attachmentDetected) {
            this.log("PDF attachment not confirmed; prompt paste skipped to avoid text-only state");
            this.setReaderPDFStatus(reader, "未确认 PDF 附件，请检查输入框后再重试。");
            return true;
          }
        }
        if (!uploaded) {
          uploaded = await this.pastePDFFileClipboardIntoFocusedReaderPane(reader, options.pdfPath);
        }
        if (!uploaded) {
          this.log("Reader pane PDF upload was not detected; prompt paste skipped to avoid text-only state");
          this.copyPDFFileToClipboardAsync(options.pdfPath);
          return true;
        }
      }
      else {
        this.log("Reader pane already has this PDF attached; skipping duplicate PDF paste");
      }
      if (options.prompt) {
        if (this.isClaudeURL(aiURL)) {
          // Claude's ProseMirror editor can briefly retain a synthetic DOM write
          // and then restore its framework state. Use an acknowledged focus plus
          // a real clipboard paste for Claude so the editor receives trusted key
          // events after the attachment UI has finished rebuilding.
          await this.waitForReaderPaneEditorReady(reader, 5000, 20);
          this.pasteTextClipboardIntoReaderPane(reader, options.prompt, alreadyAttached ? 300 : 600);
        }
        else {
          this.pasteTextIntoReaderPaneEditorOrClipboard(
            reader,
            options.prompt,
            alreadyAttached ? 300 : 400
          );
        }
      }
      return true;
    }

    return this.pasteTextClipboardIntoClaudeReaderPane(reader, options.prompt || "", 600);
  },

  async pasteIntoLegacyReaderPane(reader, options = {}) {
    if (!options.prompt) {
      return false;
    }

    if (options.transferMode === "file" && options.pdfPath) {
      // Compatibility path for DeepSeek and runtimes without the parent File API.
      await this.waitForReaderPaneEditorReady(reader, 2500, 10);
      let alreadyAttached =
        !options.forceNewConversation &&
        await this.isReaderPanePDFAlreadyAttached(reader, options.pdfPath, 900);
      if (!alreadyAttached) {
        let uploaded =
          await this.uploadPDFFileIntoReaderPaneByDOM(reader, options.pdfPath) ||
          await this.pastePDFFileClipboardIntoReaderPaneAndWait(reader, options.pdfPath);
        if (!uploaded) {
          // Returning false deliberately re-opens the unchanged 0.4.136
          // pasteWithOptions fallback in pasteIntoReaderPane.
          return false;
        }
      }
      else {
        this.log("Reader pane already has this PDF attached; skipping duplicate PDF paste");
      }

      if (alreadyAttached) {
        this.pasteTextClipboardIntoLegacyReaderPane(reader, options.prompt, 300);
      }
      else {
        this.pastePromptAfterLegacyReaderPanePDFAttachment(
          reader,
          options.pdfPath,
          () => this.pasteTextClipboardIntoLegacyReaderPane(reader, options.prompt, 300),
          2500,
          6000
        );
      }
      return true;
    }

    return this.pasteTextClipboardIntoLegacyReaderPane(reader, options.prompt, 600);
  },

  async pasteIntoChatGLMReaderPane(reader, options = {}) {
    try {
      if (!options.prompt) {
        return false;
      }

      if (options.transferMode === "file" && options.pdfPath) {
        let uploaded =
          await this.uploadPDFFileIntoReaderPaneByDOM(reader, options.pdfPath) ||
          await this.pastePDFFileClipboardIntoFocusedReaderPane(reader, options.pdfPath);
        if (!uploaded) {
          this.log("ChatGLM PDF upload was not detected; prompt paste skipped to avoid text-only state");
          return true;
        }
        this.schedulePasteTimer(() => {
          Promise.resolve(this.insertTextIntoReaderPaneEditor(reader, options.prompt))
            .then(() => this.closeChatGLMTransientUI(reader))
            .catch((error) => {
              this.log("insert ChatGLM prompt failed: " + (error.stack || error.message || String(error)));
            });
        }, 1800);
        return true;
      }

      return this.insertTextIntoReaderPaneEditor(reader, options.prompt);
    }
    catch (error) {
      this.log("pasteIntoChatGLMReaderPane failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  uploadPDFFileIntoReaderPaneByDOM(reader, pdfPath, returnDetails = false, delivery = null) {
    return new Promise((resolve) => {
      let settled = false;
      let done = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        try {
          timeoutTimer?.cancel?.();
        }
        catch (_) {}
        try {
          messageManager?.removeMessageListener?.(replyName, onReply);
        }
        catch (_) {}
        let data =
          result && typeof result === "object"
            ? Object.assign({ ok: false, reason: "unknown" }, result)
            : { ok: Boolean(result), reason: result ? "ok" : "failed" };
        resolve(returnDetails ? data : Boolean(data.ok));
      };

      let frame = null;
      let messageManager = null;
      let replyName = "";
      let onReply = null;
      let timeoutTimer = null;

      try {
        frame = this.getReaderPaneFrameForReader(reader);
        messageManager = frame?.messageManager || frame?.frameLoader?.messageManager;
        if (!messageManager?.loadFrameScript || !messageManager?.sendAsyncMessage || !messageManager?.addMessageListener) {
          done(false);
          return;
        }

        let requestName = "ZoteroAIReading:UploadPDFByDOM:" + Date.now() + ":" + Math.random();
        replyName = requestName + ":Done";
        onReply = (message) => {
          done(message?.data || { ok: false, reason: "empty-reply" });
        };
        timeoutTimer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
        timeoutTimer.initWithCallback(() => done({ ok: false, reason: "timeout" }), delivery ? 2500 : 22000, Ci.nsITimer.TYPE_ONE_SHOT);
        messageManager.addMessageListener(replyName, onReply);
        let scriptURL =
          "data:application/javascript;charset=utf-8," +
          encodeURIComponent(this.getReaderPanePDFDOMUploadFrameScript(requestName, replyName));
        messageManager.loadFrameScript(scriptURL, false);
        messageManager.sendAsyncMessage(requestName, delivery || { pdfPath: String(pdfPath || "") });
      }
      catch (error) {
        this.log("uploadPDFFileIntoReaderPaneByDOM failed: " + (error.stack || error.message || String(error)));
        done(false);
      }
    });
  },

  async pastePDFFileClipboardIntoFocusedReaderPane(reader, pdfPath) {
    try {
      this.focusReaderPaneFrame(reader);
      await this.waitForReaderPaneEditorReady(reader, 2200, 8);
      this.focusReaderPaneFrame(reader);
      let pasted = await this.pastePDFFileClipboardIntoReaderPaneAndWait(reader, pdfPath);
      if (!pasted) {
        return false;
      }
      return await this.waitForReaderPanePDFAttachment(reader, pdfPath, 6000);
    }
    catch (error) {
      this.log("pastePDFFileClipboardIntoFocusedReaderPane failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  async waitForReaderPanePDFAttachment(reader, pdfPath, timeoutMs = 6000) {
    let result = await this.getReaderPaneAttachmentState(reader, pdfPath, timeoutMs);
    return Boolean(result.attached);
  },

  getReaderPaneAttachmentState(reader, pdfPath, timeoutMs, target = null, onProgress = null) {
    return new Promise((resolve) => {
      let settled = false;
      let done = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        try {
          timeoutTimer?.cancel?.();
        }
        catch (_) {}
        try {
          messageManager?.removeMessageListener?.(replyName, onReply);
        }
        catch (_) {}
        resolve(result || { attached: false });
      };

      let frame = null;
      let messageManager = null;
      let replyName = "";
      let onReply = null;
      let timeoutTimer = null;

      try {
        frame = this.getReaderPaneFrameForReader(reader);
        messageManager = frame?.messageManager || frame?.frameLoader?.messageManager;
        if (!messageManager?.loadFrameScript || !messageManager?.sendAsyncMessage || !messageManager?.addMessageListener) {
          done(false);
          return;
        }

        let requestName = "ZoteroAIReading:DetectPDFAttachment:" + Date.now() + ":" + Math.random();
        replyName = requestName + ":Done";
        onReply = (message) => {
          if (target && message?.data?.pending) {
            // A matching tile has appeared. Extend only this transfer, never a
            // missing attachment, and let the same frame continue monitoring it.
            timeoutTimer.cancel();
            timeoutTimer.initWithCallback(() => done({ attached: false, reason: "uploading" }),
              60000, Ci.nsITimer.TYPE_ONE_SHOT);
            onProgress?.();
            return;
          }
          done(message?.data);
        };
        let effectiveTimeoutMs = Math.max(1000, Number(timeoutMs) || 6000);
        let probeAttempts = Math.max(0, Math.min(64, Math.ceil(effectiveTimeoutMs / 250) - 1));
        timeoutTimer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
        timeoutTimer.initWithCallback(() => done(false), effectiveTimeoutMs, Ci.nsITimer.TYPE_ONE_SHOT);
        messageManager.addMessageListener(replyName, onReply);
        let scriptURL =
          "data:application/javascript;charset=utf-8," +
          encodeURIComponent(this.getReaderPanePDFAttachmentProbeFrameScript(requestName, replyName));
        messageManager.loadFrameScript(scriptURL, false);
        messageManager.sendAsyncMessage(requestName, {
          fileName: this.getFileName(pdfPath),
          target,
          attempts: probeAttempts
        });
      }
      catch (error) {
        this.log("waitForReaderPanePDFAttachment failed: " + (error.stack || error.message || String(error)));
        done(false);
      }
    });
  },

  pastePDFFileClipboardIntoReaderPaneAndWait(reader, pdfPath) {
    return new Promise((resolve) => {
      try {
        if (!this.pastePDFFileClipboardIntoFocusedReaderPaneNow(reader, pdfPath, (ok) => resolve(Boolean(ok)))) {
          resolve(false);
        }
      }
      catch (error) {
        this.log("pastePDFFileClipboardIntoReaderPaneAndWait failed: " + (error.stack || error.message || String(error)));
        resolve(false);
      }
    });
  },

  async isReaderPanePDFAlreadyAttached(reader, pdfPath, timeoutMs = 900) {
    try {
      if (!reader || !pdfPath) {
        return false;
      }
      return Boolean(await this.waitForReaderPanePDFAttachment(reader, pdfPath, timeoutMs));
    }
    catch (error) {
      this.log("isReaderPanePDFAlreadyAttached failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  pastePDFFileClipboardIntoFocusedReaderPaneNow(reader, pdfPath, onComplete = null) {
    try {
      this.focusReaderPaneFrame(reader);
      this.focusClaudeEditorInReaderPane(reader);
      if (this.isWindows()) {
        return this.runPowerShellAsync(
          this.getSetFileClipboardPowerShell(pdfPath).concat(this.getPastePowerShell("", true)),
          onComplete
        );
      }

      this.copyPDFFileToClipboard(pdfPath);
      return this.runPasteKeystroke("", true, true, onComplete);
    }
    catch (error) {
      this.log("pastePDFFileClipboardIntoFocusedReaderPaneNow failed: " + (error.stack || error.message || String(error)));
      if (onComplete) {
        try {
          onComplete(false);
        }
        catch (_) {}
      }
      return false;
    }
  },

  pastePromptAfterReaderPanePDFAttachment(reader, pdfPath, pastePrompt, timeoutMs = 10000, minDelayMs = 6000) {
    void minDelayMs;
    let startedAt = Date.now();
    Promise.resolve(this.waitForReaderPanePDFAttachment(reader, pdfPath, timeoutMs))
      .then((attached) => {
        if (!attached) {
          this.log("Reader pane PDF attachment was not detected before timeout; prompt paste skipped to avoid text-only state");
          return;
        }
        let elapsed = Date.now() - startedAt;
        let requiredDelay = 1200;
        let remainingDelay = Math.max(0, requiredDelay - elapsed);
        this.schedulePasteTimer(pastePrompt, remainingDelay);
      })
      .catch((error) => {
        this.log("Reader pane PDF attachment wait failed: " + (error.stack || error.message || String(error)));
      });
  },

  pastePromptAfterLegacyReaderPanePDFAttachment(reader, pdfPath, pastePrompt, timeoutMs = 10000, minDelayMs = 6000) {
    let startedAt = Date.now();
    Promise.resolve(this.waitForReaderPanePDFAttachment(reader, pdfPath, timeoutMs))
      .then((attached) => {
        let elapsed = Date.now() - startedAt;
        let requiredDelay = attached ? 1200 : Math.max(0, Number(minDelayMs) || 0);
        let remainingDelay = Math.max(0, requiredDelay - elapsed);
        this.schedulePasteTimer(() => {
          if (!attached) {
            this.log("Reader pane PDF attachment was not detected before timeout; pasting prompt after PDF paste attempt");
          }
          pastePrompt();
        }, remainingDelay);
      })
      .catch((error) => {
        this.log("Reader pane PDF attachment wait failed: " + (error.stack || error.message || String(error)));
        let elapsed = Date.now() - startedAt;
        let remainingDelay = Math.max(0, (Number(minDelayMs) || 0) - elapsed);
        this.schedulePasteTimer(pastePrompt, remainingDelay);
      });
  },

  pasteTextClipboardIntoLegacyReaderPane(reader, prompt, delay = 600) {
    try {
      if (!prompt) {
        return false;
      }

      this.focusReaderPaneFrame(reader);
      this.focusClaudeEditorInReaderPane(reader);

      let timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
      let callback = () => {
        try {
          this.copyToClipboard(prompt);
          this.focusReaderPaneFrame(reader);
          this.focusClaudeEditorInReaderPane(reader);
          this.runPasteKeystroke("", true, true);
        }
        finally {
          this.pasteTimers = this.pasteTimers.filter((candidate) => candidate !== timer);
        }
      };
      timer.initWithCallback(callback, Math.max(300, delay), Ci.nsITimer.TYPE_ONE_SHOT);
      this.pasteTimers.push(timer);
      return true;
    }
    catch (error) {
      this.log("pasteTextClipboardIntoLegacyReaderPane failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  pasteTextClipboardIntoClaudeReaderPane(reader, prompt, delay = 600) {
    return this.pasteTextClipboardIntoReaderPane(reader, prompt, delay);
  },

  pasteTextClipboardIntoReaderPane(reader, prompt, delay = 600) {
    try {
      if (!prompt) {
        return false;
      }

      this.schedulePasteTimer(() => {
        this.copyToClipboard(prompt);
        this.focusReaderPaneFrame(reader);
        Promise.resolve(this.focusReaderPaneEditorAndWait(reader, 5500, 22))
          .then((focused) => {
            let paste = () => {
              this.runPasteKeystroke("", true, false, (ok) => {
                if (!ok) {
                  this.log("Reader pane clipboard paste keystroke failed");
                }
              });
            };
            if (focused) {
              paste();
              return;
            }

            // Last-resort compatibility path for older Zotero webviews that do
            // not return a focus acknowledgement from frame scripts.
            this.log("Reader pane editor focus was not acknowledged; using delayed paste fallback");
            this.focusReaderPaneFrame(reader);
            this.focusClaudeEditorInReaderPane(reader);
            this.schedulePasteTimer(paste, 300);
          })
          .catch((error) => {
            this.log("Reader pane acknowledged focus failed: " + (error.stack || error.message || String(error)));
            this.focusReaderPaneFrame(reader);
            this.focusClaudeEditorInReaderPane(reader);
            this.schedulePasteTimer(() => this.runPasteKeystroke("", true, false), 300);
          });
      }, Math.max(300, delay));
      return true;
    }
    catch (error) {
      this.log("pasteTextClipboardIntoReaderPane failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  pasteTextIntoReaderPaneEditorOrClipboard(reader, prompt, delay = 600) {
    try {
      if (!prompt) {
        return false;
      }

      this.schedulePasteTimer(() => {
        Promise.resolve()
          .then(() => {
            this.focusReaderPaneFrame(reader);
            this.focusClaudeEditorInReaderPane(reader);
            return this.insertTextIntoReaderPaneEditorWithRetry(reader, prompt, 3, 900);
          })
          .then((inserted) => {
            if (inserted) {
              return;
            }
            this.log("Reader pane direct text insert failed; falling back to clipboard paste");
            this.pasteTextClipboardIntoReaderPane(reader, prompt, 300);
          })
          .catch((error) => {
            this.log("pasteTextIntoReaderPaneEditorOrClipboard failed: " + (error.stack || error.message || String(error)));
            this.pasteTextClipboardIntoReaderPane(reader, prompt, 300);
          });
      }, Math.max(300, delay));
      return true;
    }
    catch (error) {
      this.log("pasteTextIntoReaderPaneEditorOrClipboard failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  shouldUseLegacyReaderPanePaste(reader, options = {}) {
    if (!options.prompt) {
      return false;
    }
    let aiURL = options.aiURL || this.getReaderPaneURL(reader) || this.getAIURL();
    return !this.useDirectReaderFile(aiURL, options.transferMode)
      && (this.isClaudeURL(aiURL) || this.isDeepSeekURL(aiURL) || this.isGeminiURL(aiURL));
  },

  shouldUseChatGLMReaderPaneClipboard(reader, options = {}) {
    if (!options.prompt) {
      return false;
    }
    let aiURL = options.aiURL || this.getReaderPaneURL(reader) || this.getAIURL();
    return this.isChatGLMURL(aiURL);
  },

  insertTextIntoReaderPaneEditorWithRetry(reader, text, attempts = 3, retryDelay = 900) {
    return new Promise((resolve) => {
      let attemptIndex = 0;
      let tryInsert = () => {
        Promise.resolve(this.insertTextIntoReaderPaneEditor(reader, text))
          .then((ok) => {
            if (ok) {
              resolve(true);
              return;
            }
            if (attemptIndex + 1 >= Math.max(1, attempts)) {
              this.log("Reader pane text insert was not verified");
              resolve(false);
              return;
            }
            attemptIndex++;
            this.schedulePasteTimer(tryInsert, retryDelay);
          })
          .catch((error) => {
            this.log("insertTextIntoReaderPaneEditorWithRetry attempt failed: " + (error.stack || error.message || String(error)));
            if (attemptIndex + 1 >= Math.max(1, attempts)) {
              resolve(false);
              return;
            }
            attemptIndex++;
            this.schedulePasteTimer(tryInsert, retryDelay);
          });
      };
      tryInsert();
    });
  },

  async insertTextIntoReaderPaneEditor(reader, text) {
    let result = await this.insertReaderPaneTextAndVerify(reader, text);
    return Boolean(result.ok);
  },

  insertReaderPaneTextAndVerify(reader, text, guard = null) {
    return new Promise((resolve) => {
      let settled = false;
      let done = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        try {
          timeoutTimer?.cancel?.();
        }
        catch (_) {}
        try {
          messageManager?.removeMessageListener?.(replyName, onReply);
        }
        catch (_) {}
        resolve(result || { ok: false, reason: "no-reply" });
      };

      let frame = null;
      let messageManager = null;
      let replyName = "";
      let onReply = null;
      let timeoutTimer = null;

      try {
        frame = this.getReaderPaneFrameForReader(reader);
        messageManager = frame?.messageManager || frame?.frameLoader?.messageManager;
        if (!messageManager?.loadFrameScript || !messageManager?.sendAsyncMessage || !messageManager?.addMessageListener) {
          done(false);
          return;
        }

        let requestName = "ZoteroAIReading:InsertEditorText:" + Date.now() + ":" + Math.random();
        replyName = requestName + ":Done";
        onReply = (message) => {
          done(message?.data);
        };
        timeoutTimer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
        timeoutTimer.initWithCallback(() => done(false), 7500, Ci.nsITimer.TYPE_ONE_SHOT);
        messageManager.addMessageListener(replyName, onReply);
        let scriptURL =
          "data:application/javascript;charset=utf-8," +
          encodeURIComponent(this.getReaderPaneTextInsertFrameScript(requestName, replyName));
        messageManager.loadFrameScript(scriptURL, false);
        messageManager.sendAsyncMessage(requestName, { text: String(text || ""), guard });
      }
      catch (error) {
        this.log("insertTextIntoReaderPaneEditor failed: " + (error.stack || error.message || String(error)));
        done(false);
      }
    });
  },

  closeChatGLMTransientUI(reader) {
    try {
      let frame = this.getReaderPaneFrameForReader(reader);
      let messageManager = frame?.messageManager || frame?.frameLoader?.messageManager;
      if (!messageManager?.loadFrameScript || !messageManager?.sendAsyncMessage) {
        return false;
      }

      let messageName = "ZoteroAIReading:CloseChatGLMTransientUI:" + Date.now() + ":" + Math.random();
      let scriptURL =
        "data:application/javascript;charset=utf-8," +
        encodeURIComponent(this.getChatGLMCloseTransientUIFrameScript(messageName));
      messageManager.loadFrameScript(scriptURL, false);
      messageManager.sendAsyncMessage(messageName, {});
      return true;
    }
    catch (error) {
      this.log("closeChatGLMTransientUI failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  shouldAutoPasteIntoResumedChatGLMReaderPane(reader) {
    return new Promise((resolve) => {
      let settled = false;
      let done = (shouldPaste) => {
        if (settled) {
          return;
        }
        settled = true;
        try {
          timeoutTimer?.cancel?.();
        }
        catch (_) {}
        try {
          messageManager?.removeMessageListener?.(replyName, onReply);
        }
        catch (_) {}
        resolve(Boolean(shouldPaste));
      };

      let frame = null;
      let messageManager = null;
      let replyName = "";
      let onReply = null;
      let timeoutTimer = null;

      try {
        frame = this.getReaderPaneFrameForReader(reader);
        messageManager = frame?.messageManager || frame?.frameLoader?.messageManager;
        if (!messageManager?.loadFrameScript || !messageManager?.sendAsyncMessage || !messageManager?.addMessageListener) {
          done(false);
          return;
        }

        let requestName = "ZoteroAIReading:DetectConversationState:" + Date.now() + ":" + Math.random();
        replyName = requestName + ":Done";
        onReply = (message) => {
          let data = message?.data || {};
          done(Boolean(data.ready && !data.hasHistory));
        };
        timeoutTimer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
        timeoutTimer.initWithCallback(() => done(false), 6000, Ci.nsITimer.TYPE_ONE_SHOT);
        messageManager.addMessageListener(replyName, onReply);
        let scriptURL =
          "data:application/javascript;charset=utf-8," +
          encodeURIComponent(this.getReaderPaneConversationStateFrameScript(requestName, replyName));
        messageManager.loadFrameScript(scriptURL, false);
        messageManager.sendAsyncMessage(requestName, {});
      }
      catch (error) {
        this.log("shouldAutoPasteIntoResumedChatGLMReaderPane failed: " + (error.stack || error.message || String(error)));
        done(false);
      }
    });
  },

  getReaderPaneURL(reader) {
    try {
      let frame = this.getReaderPaneFrameForReader(reader);
      return frame?.currentURI?.spec || frame?.getAttribute?.("src") || "";
    }
    catch (_) {
      return "";
    }
  },

  isClaudeURL(aiURL) {
    try {
      let host = new URL(String(aiURL || "")).hostname;
      return host === "claude.ai" || host.endsWith(".claude.ai");
    }
    catch (_) {
      return false;
    }
  },

  focusClaudeEditorInReaderPane(reader) {
    try {
      let frame = this.getReaderPaneFrameForReader(reader);
      let messageManager = frame?.messageManager || frame?.frameLoader?.messageManager;
      if (!messageManager?.loadFrameScript || !messageManager?.sendAsyncMessage) {
        return false;
      }

      let messageName = "ZoteroAIReading:FocusClaudeEditor:" + Date.now() + ":" + Math.random();
      let scriptURL =
        "data:application/javascript;charset=utf-8," +
        encodeURIComponent(this.getClaudeEditorFocusFrameScript(messageName));
      messageManager.loadFrameScript(scriptURL, false);
      messageManager.sendAsyncMessage(messageName, {});
      return true;
    }
    catch (error) {
      this.log("focusClaudeEditorInReaderPane failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  focusReaderPaneEditorAndWait(reader, timeoutMs = 5000, attempts = 20) {
    return new Promise((resolve) => {
      let settled = false;
      let done = (focused) => {
        if (settled) {
          return;
        }
        settled = true;
        try {
          timeoutTimer?.cancel?.();
        }
        catch (_) {}
        try {
          messageManager?.removeMessageListener?.(replyName, onReply);
        }
        catch (_) {}
        resolve(Boolean(focused));
      };

      let messageManager = null;
      let replyName = "";
      let onReply = null;
      let timeoutTimer = null;

      try {
        let frame = this.getReaderPaneFrameForReader(reader);
        messageManager = frame?.messageManager || frame?.frameLoader?.messageManager;
        if (!messageManager?.loadFrameScript || !messageManager?.sendAsyncMessage || !messageManager?.addMessageListener) {
          done(false);
          return;
        }

        let requestName = "ZoteroAIReading:FocusEditorAndWait:" + Date.now() + ":" + Math.random();
        replyName = requestName + ":Done";
        onReply = (message) => done(Boolean(message?.data?.focused));
        timeoutTimer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
        timeoutTimer.initWithCallback(
          () => done(false),
          Math.max(500, Number(timeoutMs) || 5000),
          Ci.nsITimer.TYPE_ONE_SHOT
        );
        messageManager.addMessageListener(replyName, onReply);
        let scriptURL =
          "data:application/javascript;charset=utf-8," +
          encodeURIComponent(this.getClaudeEditorFocusFrameScript(requestName, replyName, attempts));
        messageManager.loadFrameScript(scriptURL, false);
        messageManager.sendAsyncMessage(requestName, {});
      }
      catch (error) {
        this.log("focusReaderPaneEditorAndWait failed: " + (error.stack || error.message || String(error)));
        done(false);
      }
    });
  },

  async waitForReaderPaneEditorReady(reader, timeoutMs = 5000, attempts = 20) {
    let state = await this.getReaderPaneEditorState(reader, timeoutMs, attempts);
    return Boolean(state.ready);
  },

  getReaderPaneEditorState(reader, timeoutMs, attempts, target = null) {
    return new Promise((resolve) => {
      let settled = false;
      let done = (state) => {
        if (settled) {
          return;
        }
        settled = true;
        try {
          timeoutTimer?.cancel?.();
        }
        catch (_) {}
        try {
          messageManager?.removeMessageListener?.(replyName, onReply);
        }
        catch (_) {}
        resolve(state || { ready: false });
      };

      let frame = null;
      let messageManager = null;
      let replyName = "";
      let onReply = null;
      let timeoutTimer = null;

      try {
        frame = this.getReaderPaneFrameForReader(reader);
        messageManager = frame?.messageManager || frame?.frameLoader?.messageManager;
        if (!messageManager?.loadFrameScript || !messageManager?.sendAsyncMessage || !messageManager?.addMessageListener) {
          done(false);
          return;
        }

        let requestName = "ZoteroAIReading:WaitEditor:" + Date.now() + ":" + Math.random();
        replyName = requestName + ":Ready";
        onReply = (message) => {
          done(message?.data);
        };
        timeoutTimer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
        timeoutTimer.initWithCallback(() => done(false), Math.max(300, Number(timeoutMs) || 5000), Ci.nsITimer.TYPE_ONE_SHOT);
        messageManager.addMessageListener(replyName, onReply);
        let scriptURL =
          "data:application/javascript;charset=utf-8," +
          encodeURIComponent(this.getReaderPaneEditorReadyFrameScript(requestName, replyName, attempts, target));
        messageManager.loadFrameScript(scriptURL, false);
        messageManager.sendAsyncMessage(requestName, {});
      }
      catch (error) {
        this.log("waitForReaderPaneEditorReady failed: " + (error.stack || error.message || String(error)));
        done(false);
      }
    });
  },

  getReaderComposerHelpers() {
    return String.raw`
  function composerBlocked(target) {
    if (content.location.origin !== target.origin) return "";
    const doc = content.document;
    if (target.site === "claude") {
      if (/^\/(?:login|sign-?in|auth)(?:\/|$)/i.test(content.location.pathname)
          || doc.querySelector("[data-testid='login-with-google'],[data-testid='login-use-another-account']")) {
        return "login";
      }
    }
    if (target.site === "gemini") {
      // Gemini renders the editor and several enabled hidden file inputs even
      // when its public Files action is disabled for a signed-out visitor.
      if (doc.querySelector("body.viewer-signed-out, .signed-out-buttons, .capabilities-disclaimer.signed-out, [data-test-id='sign-out-banner']")) {
        return "login";
      }
      const filesButton = doc.querySelector("input-area-v2 images-files-uploader button:not([data-test-id*='hidden'])");
      if (filesButton && (filesButton.disabled || filesButton.getAttribute("aria-disabled") === "true")) return "disabled";
    }
    return "";
  }

  function uploadDisabled(site) {
    if (site === "claude") return false;
    const buttons = content.document.querySelectorAll("button[aria-label],button[data-testid],#composer-plus-btn");
    for (const button of buttons) {
      const hint = [button.id, button.getAttribute("aria-label"), button.getAttribute("data-testid")].join(" ");
      if (!/composer-plus-btn|add (?:files|photos|attachments)|upload|attach files|添加(?:文件|照片|附件)|上传|上傳|新增檔案/i.test(hint)
          || button.closest("aside,nav,[inert],[aria-hidden='true']") || !isVisible(button)) continue;
      return button.disabled || button.getAttribute("aria-disabled") === "true";
    }
    return false;
  }

  function composerEditor(target) {
    const doc = content.document;
    if (content.location.origin !== target.origin || doc.readyState === "loading") return null;
    const selectors = {
      chatgpt: [
        "#prompt-textarea", "form .ProseMirror[contenteditable='true']",
        "[data-testid='composer'] [contenteditable='true']", "form textarea"
      ],
      claude: [
        "[data-testid='chat-input'][contenteditable='true']", "[data-testid='chat-input'] [contenteditable='true']",
        ".ProseMirror[contenteditable='true']", "textarea[data-testid='chat-input']"
      ],
      gemini: [
        "rich-textarea .ql-editor[contenteditable='true']", "rich-textarea [contenteditable='true']",
        "input-area-v2 [role='textbox'][contenteditable='true']", ".ql-editor[role='textbox'][contenteditable='true']"
      ]
    };
    for (const selector of selectors[target.site] || []) {
      for (const editor of doc.querySelectorAll(selector)) {
        if ((editor.isContentEditable || editor.tagName === "TEXTAREA")
            && !editor.disabled && !editor.readOnly && !editor.closest("[inert],[aria-disabled='true'],[aria-hidden='true']")
            && !editor.closest("article,[data-message-author-role],[data-testid='user-message'],[role='search']")
            && isVisible(editor)) return editor;
      }
    }
    return null;
  }

  function composerRoot(editor, site) {
    if (site === "gemini") {
      return editor.closest("input-area-v2, input-area") || editor.closest("input-container, .input-area, form")
        || editor.closest("rich-textarea")?.parentElement || editor.parentElement;
    }
    if (site === "claude") {
      const root = editor.closest("[data-testid='chat-input-container'],[data-testid='composer'],form");
      if (root) return root;
      // Claude can put files next to the ProseMirror wrapper instead of inside it.
      // Stop before the surrounding chat transcript.
      let parent = editor.parentElement;
      for (let i = 0; parent && i < 7; i++, parent = parent.parentElement) {
        if (parent.matches("body,main,[role='main']") ||
            parent.querySelector("[data-testid='user-message'],[data-testid='conversation-turn']")) break;
        if (parent.querySelector("input[type='file'],[data-testid*='file-thumbnail'],[data-testid*='attachment'],button[aria-label*='Add files' i],button[aria-label*='Attach' i]")) return parent;
      }
      return editor.parentElement;
    }
    return editor.closest("form, [data-testid='composer'], [data-type='unified-composer']")
      || editor.closest("#thread-bottom-container") || editor.parentElement;
  }

  function composerAttachmentState(editor, fileName, site) {
    if (!editor || !fileName) return "missing";
    const root = composerRoot(editor, site);
    if (!root) return "missing";
    const stem = fileName.toLowerCase().replace(/\.pdf$/, "");
    if (site === "chatgpt") {
      for (const el of root.querySelectorAll("[role='status'],[aria-live],.sr-only")) {
        const label = (el.textContent || "").toLowerCase();
        if (label.includes(stem) && /processing|uploading|正在处理|处理中|正在上传|正在處理/.test(label) &&
            !el.closest("[hidden],[aria-hidden='true'],[contenteditable='true'],article")) return "uploading";
      }
    }
    // Check only the active composer. A past message or a draft that quotes
    // this paper's name is not proof that the PDF is attached to the new turn.
    const cardSelector = "uploader-file-preview,file-preview,file-chip,[data-file-id],[data-attachment-id],[data-testid*='attachment'],[data-testid*='file-thumbnail'],[data-test-id*='file-preview'],[class*='file-chip']";
    const selector = "div,span,button,a,[title],[aria-label],[aria-describedby],[data-filename],[data-file-name],[data-test-id*='file'],[data-testid*='file']," + cardSelector;
    for (const el of root.querySelectorAll(selector)) {
      if (el.contains(editor) || editor.contains(el) || el.closest("[data-message-author-role],article,[role='alert'],[data-testid='user-message'],[aria-hidden='true']")) continue;
      const parts = [el.getAttribute("title"), el.getAttribute("aria-label"), el.getAttribute("data-filename"),
        el.getAttribute("data-file-name"), el.innerText || el.textContent];
      // Gemini's compact layout displays just “PDF”. The filename lives in
      // an external tooltip referenced by this particular preview tile.
      const geminiTile = site === "gemini" && el.closest("uploader-file-preview, .file-preview-container");
      if (geminiTile) {
        const ids = [el.getAttribute("aria-describedby"), el.getAttribute("aria-labelledby")].join(" ");
        for (const id of ids.split(/\s+/).filter(Boolean)) {
          parts.push(el.ownerDocument.getElementById(id)?.textContent);
        }
      }
      const label = parts.join(" ").toLowerCase();
      if (!label.includes(stem) || !isVisible(el)) continue;
      // An outer wrapper also contains the filename. It cannot tell whether
      // the nested file is still uploading or has failed.
      if (!geminiTile && site !== "chatgpt" && el.querySelector(cardSelector)) continue;
      const card = el.closest(cardSelector) || geminiTile || el.parentElement;
      const context = card && !card.contains(editor) ? card.innerText || card.textContent : "";
      if (/failed|unsupported|too large|cannot upload|error|上传失败|不支持|过大|无法上传|超出限制/i.test(label + " " + context)) {
        return site === "chatgpt" ? "missing" : "failed";
      }
      if (site !== "chatgpt" && card && !card.contains(editor)) {
        const progress = card.querySelector("[role='progressbar'],progress,mat-progress-spinner,[aria-busy='true']");
        if (card.matches("[data-state='failed'],[data-state='error']")) return "failed";
        if (card.matches("[aria-busy='true'],[data-state='uploading']") || (progress && isVisible(progress))) return "uploading";
      }
      return "attached";
    }
    return "missing";
  }

  // Only touch the plugin's own named PDF cards in Claude's new-chat draft.
  // A changed prompt, a stale button or a missing confirmation stops replacement.
  function reconcileClaudeDraft(editor, fileName, prompt, previousCards) {
    if (!["/", "/new", "/new/"].includes(content.location.pathname)) return null;
    const root = composerRoot(editor, "claude");
    if (!root) return null;
    const extra = [];
    let current = false;
    for (const button of root.querySelectorAll("button[aria-label],button[title],[role='button'][aria-label]")) {
      const label = (button.getAttribute("aria-label") || button.getAttribute("title") || "").trim();
      const match = /^(?:remove|移除|删除|刪除)\s*(zotero-ai-reading-\d+-[a-z0-9]{8}\.pdf)$/i.exec(label);
      if (!match || button.closest("article,aside,nav,[role='dialog'],[aria-hidden='true'],[hidden],[inert],[contenteditable='true']")) continue;
      const rect = button.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (!current && match[1].toLowerCase() === fileName.toLowerCase()) current = true;
      else extra.push(button);
    }
    if (!extra.length) return null;
    const clean = value => (value || "").normalize("NFC").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
    if (!clean(prompt) || clean(editor.value || editor.innerText || editor.textContent) !== clean(prompt)) {
      return { ok: false, reason: "conflict" };
    }
    const button = extra[0];
    if ((previousCards === null || extra.length < previousCards) && !button.disabled && button.getAttribute("aria-disabled") !== "true") {
      button.click();
    }
    return { ok: false, reason: "removing", remaining: extra.length };
  }

  function composerAttachment(editor, fileName, site) {
    return composerAttachmentState(editor, fileName, site) === "attached";
  }
`;
  },

  getReaderPanePDFDOMUploadFrameScript(messageName, replyName) {
    return `
(function() {
  const messageName = ${JSON.stringify(messageName)};
  const replyName = ${JSON.stringify(replyName)};

  function normalize(value) {
    return String(value || "")
      .normalize("NFC")
      .replace(/\\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function getFileName(path) {
    const parts = String(path || "").split(/[\\\\/]/);
    return parts[parts.length - 1] || "document.pdf";
  }

  function getUploadPreparationState() {
    const host = String(content.location && content.location.hostname || "").toLowerCase();
    if (host === "chatgpt.com" || host.endsWith(".chatgpt.com") || host === "chat.openai.com") {
      return { site: "chatgpt", allowUIClick: true, explicitOnly: false, menuOpened: false, localOptionClicked: false, attemptsLeft: 10, retryDelay: 200 };
    }
    if (host === "chatglm.cn" || host.endsWith(".chatglm.cn")) {
      return { site: "chatglm", allowUIClick: true, explicitOnly: false, menuOpened: false, localOptionClicked: false, attemptsLeft: 20, retryDelay: 250 };
    }
    if (host === "chat.deepseek.com" || host.endsWith(".chat.deepseek.com")) {
      return { site: "deepseek", allowUIClick: true, explicitOnly: false, menuOpened: false, localOptionClicked: false, attemptsLeft: 16, retryDelay: 250 };
    }
    if (host === "gemini.google.com" || host.endsWith(".gemini.google.com")) {
      return { site: "gemini", allowUIClick: true, explicitOnly: true, menuOpened: false, localOptionClicked: false, attemptsLeft: 16, retryDelay: 250 };
    }
    return { site: "other", allowUIClick: false, explicitOnly: true, menuOpened: false, localOptionClicked: false, attemptsLeft: 0, retryDelay: 0 };
  }

  function isVisible(element) {
    if (!element || !element.getBoundingClientRect) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width < 5 || rect.height < 5) {
      return false;
    }
    const style = content.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function collectOpenRoots(start = content.document) {
    const roots = [];
    const queue = [start];
    const visited = new Set();
    while (queue.length) {
      const root = queue.shift();
      if (!root || visited.has(root) || !root.querySelectorAll) {
        continue;
      }
      visited.add(root);
      roots.push(root);
      try {
        for (const element of root.querySelectorAll("*")) {
          if (element.shadowRoot) {
            queue.push(element.shadowRoot);
          }
        }
      }
      catch (_) {}
    }
    return roots;
  }

  function queryRoots(roots, selector) {
    const results = [];
    for (const root of roots) {
      try {
        for (const element of root.querySelectorAll(selector)) {
          results.push(element);
        }
      }
      catch (_) {}
    }
    return results;
  }

  function parentAcrossShadow(element) {
    if (!element) {
      return null;
    }
    const root = element.getRootNode && element.getRootNode();
    return element.parentElement || (root && root.host) || null;
  }

  function normalizeEditor(element) {
    if (!element) {
      return null;
    }
    const tag = String(element.tagName || "").toLowerCase();
    if (element.isContentEditable || tag === "textarea" || tag === "input") {
      return element;
    }
    const roots = collectOpenRoots(element.shadowRoot || element);
    return queryRoots(
      roots,
      "textarea, input[type='text'], input:not([type]), [contenteditable='true'], [role='textbox'][contenteditable='true']"
    )[0] || null;
  }

  function querySelectorAllDeep(root, selector) {
    const results = [];
    const queue = [root];
    const visited = new Set();
    while (queue.length) {
      const current = queue.shift();
      if (!current || visited.has(current) || !current.querySelectorAll) {
        continue;
      }
      visited.add(current);
      try {
        for (const element of current.querySelectorAll(selector)) {
          results.push(element);
        }
      }
      catch (_) {}
      try {
        for (const element of current.querySelectorAll("*")) {
          if (element.shadowRoot) {
            queue.push(element.shadowRoot);
          }
        }
      }
      catch (_) {}
    }
    return results;
  }

  function isEditorEnabled(element) {
    let current = element;
    for (let depth = 0; current && depth < 6; depth++) {
      const contentEditable = String(current.getAttribute && current.getAttribute("contenteditable") || "").toLowerCase();
      if (
        current.disabled ||
        current.readOnly ||
        current.hasAttribute && (current.hasAttribute("readonly") || current.hasAttribute("inert")) ||
        contentEditable === "false" ||
        String(current.getAttribute && current.getAttribute("aria-disabled") || "").toLowerCase() === "true" ||
        String(current.getAttribute && current.getAttribute("data-disabled") || "").toLowerCase() === "true"
      ) {
        return false;
      }
      const nodeRoot = current.getRootNode && current.getRootNode();
      current = current.parentElement || (nodeRoot && nodeRoot.host) || null;
    }
    return true;
  }

  function getEditorHint(element) {
    return [
      element.getAttribute("aria-label"),
      element.getAttribute("placeholder"),
      element.getAttribute("data-testid"),
      element.id,
      element.className
    ].map((value) => String(value || "")).join(" ").toLowerCase();
  }

  function scoreEditor(element) {
    const rect = element.getBoundingClientRect();
    const hint = getEditorHint(element);
    const tag = String(element.tagName || "").toLowerCase();
    let score = rect.top;
    if (rect.top > content.innerHeight * 0.45) {
      score += 1000;
    }
    if (rect.width > Math.min(360, content.innerWidth * 0.35)) {
      score += 150;
    }
    if (tag === "textarea" || tag === "input") {
      score += 300;
    }
    if (element.isContentEditable) {
      score += 260;
    }
    if (String(element.getAttribute("role") || "").toLowerCase() === "textbox") {
      score += 220;
    }
    if (/chat|message|prompt|input|ask|textarea|editor|输入|发送|聊聊/.test(hint)) {
      score += 350;
    }
    if (/search|filter|model|上传/.test(hint)) {
      score -= 500;
    }
    return score;
  }

  function findEditor() {
    const selectors = [
      "rich-textarea [contenteditable='true']",
      ".ql-editor[contenteditable='true']",
      "[aria-label*='Gemini'][contenteditable='true']",
      "[data-testid='chat-input']",
      "[data-testid*='chat-input']",
      "[data-testid*='input']",
      "[id*='input']",
      "[class*='input']",
      "[class*='editor']",
      "[class*='textarea']",
      "[aria-label*='Message']",
      "[aria-label*='message']",
      "[aria-label*='Ask']",
      "[aria-label*='ask']",
      "[aria-label*='输入']",
      "[placeholder]",
      "div.ProseMirror[contenteditable='true']",
      "div[role='textbox'][contenteditable='true']",
      "div[role='textbox']",
      "[role='textbox']",
      "[contenteditable]",
      "[contenteditable='true']",
      "textarea",
      "input[type='text']",
      "input:not([type])"
    ];
    const candidates = [];
    const roots = collectOpenRoots();
    for (const selector of selectors) {
      try {
        for (const element of queryRoots(roots, selector)) {
          const editor = normalizeEditor(element);
          if (editor && isVisible(editor) && isEditorEnabled(editor) && !candidates.includes(editor)) {
            candidates.push(editor);
          }
        }
      }
      catch (_) {}
    }
    candidates.sort((a, b) => scoreEditor(b) - scoreEditor(a));
    return candidates[0] || null;
  }

	  function focusEditor(editor) {
	    if (!editor) {
	      return;
	    }
    try {
      editor.scrollIntoView({ block: "center", inline: "nearest" });
    }
    catch (_) {}
    try {
      editor.focus({ preventScroll: true });
    }
    catch (_) {
      try {
        editor.focus();
      }
      catch (_) {}
    }
    if (editor.isContentEditable) {
      try {
        const range = editor.ownerDocument.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        const selection = content.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
	      catch (_) {}
	    }
	  }

	  function getElementHint(element) {
	    return normalize([
	      element.getAttribute("aria-label"),
	      element.getAttribute("title"),
	      element.getAttribute("placeholder"),
	      element.getAttribute("data-testid"),
	      element.id,
	      element.className,
	      element.innerText || element.textContent
	    ].map((value) => String(value || "")).join(" "));
	  }

	  function dispatchClick(element) {
	    if (!element || !isVisible(element)) {
	      return false;
	    }
	    try {
	      element.scrollIntoView({ block: "center", inline: "nearest" });
	    }
	    catch (_) {}
	    const rect = element.getBoundingClientRect();
	    const eventOptions = {
	      bubbles: true,
	      cancelable: true,
	      composed: true,
	      view: content,
	      clientX: Math.round(rect.left + rect.width / 2),
	      clientY: Math.round(rect.top + rect.height / 2)
	    };
	    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
	      try {
	        element.dispatchEvent(new content.MouseEvent(type, eventOptions));
	      }
	      catch (_) {}
	    }
	    try {
	      element.click();
	      return true;
	    }
	    catch (_) {
	      try {
	        element.dispatchEvent(new content.MouseEvent("click", eventOptions));
	        return true;
	      }
	      catch (_) {
	        return false;
	      }
	    }
	  }

	  function interactiveAncestor(element) {
	    let current = element;
	    for (let i = 0; current && i < 5; i++) {
	      const tag = String(current.tagName || "").toLowerCase();
	      const role = String(current.getAttribute("role") || "").toLowerCase();
	      const hint = getElementHint(current);
	      if (
	        tag === "button" ||
	        role === "button" ||
	        current.onclick ||
	        current.tabIndex >= 0 ||
	        /button|btn|upload|attach|file|paperclip|附件|上传|文件/.test(hint)
	      ) {
	        return current;
	      }
	      current = parentAcrossShadow(current);
	    }
	    return element;
	  }

	  function uniqueElements(elements) {
	    const seen = new Set();
	    const result = [];
	    for (const element of elements) {
	      if (!element || seen.has(element)) {
	        continue;
	      }
	      seen.add(element);
	      result.push(element);
	    }
	    return result;
	  }

	  function isForbiddenAttachmentCandidate(element) {
	    const hint = getElementHint(element);
	    return /agent|研究报告|ppt|数据分析|创意海报|网页应用|文档智读|联网模式|alltools|all[-_\\s]?tools|tool|config|setting|设置|配置|更多|快速|模式/.test(hint);
	  }

	  function isExplicitAttachmentCandidate(element) {
	    return /composer[-_\\s]?plus|add[-_\\s]?(files?|attachments?)|attach|attachment|paperclip|upload|file|document|pdf|附件|上传|文件|本地|文档/.test(getElementHint(element));
	  }

	  function isGeminiUploadOpener(element) {
	    return /^(?:add files?|upload and tools?|添加文件|上传和工具)$|add[-_\\s]?files?|upload[-_\\s]?(?:and[-_\\s]?)?tools?|添加文件|上传和工具/i.test(getElementHint(element));
	  }

	  function isBottomLeftEditorControl(element, editorRect) {
	    if (!editorRect || !isVisible(element) || isForbiddenAttachmentCandidate(element)) {
	      return false;
	    }
	    const rect = element.getBoundingClientRect();
	    const leftDistance = rect.left - editorRect.left;
	    if (rect.width < 12 || rect.height < 12 || rect.width > 74 || rect.height > 74) {
	      return false;
	    }
	    if (leftDistance < -12 || leftDistance > 118) {
	      return false;
	    }
	    if (rect.left > editorRect.left + Math.min(118, editorRect.width * 0.28)) {
	      return false;
	    }
	    if (rect.left > editorRect.right - 140) {
	      return false;
	    }
	    return rect.top >= editorRect.bottom - Math.max(86, editorRect.height * 0.75) && rect.bottom <= editorRect.bottom + 42;
	  }

	  function findAttachmentButton(state) {
	    const editor = findEditor();
	    const editorRect = editor && editor.getBoundingClientRect ? editor.getBoundingClientRect() : null;
	    if (!editorRect && !state.explicitOnly) {
	      return null;
	    }
	    const raw = [];
	    const roots = collectOpenRoots();
	    const selectors = [
	      "button",
	      "[role='button']",
	      "[aria-label]",
	      "[title]",
	      "[data-testid]",
	      "[class*='attach']",
	      "[class*='Attach']",
	      "[class*='upload']",
	      "[class*='Upload']",
	      "[class*='file']",
	      "[class*='File']",
	      "svg",
	      "path",
	      "img",
	      "i"
	    ];
	    for (const selector of selectors) {
	      try {
	        for (const element of queryRoots(roots, selector)) {
	          raw.push(interactiveAncestor(element));
	        }
	      }
	      catch (_) {}
	    }
	    let candidates = uniqueElements(raw)
	      .filter((element) =>
	        isVisible(element) &&
	        ((state.site === "gemini" && isGeminiUploadOpener(element)) || !isForbiddenAttachmentCandidate(element))
	      )
	      .map((element) => ({ element, rect: element.getBoundingClientRect(), explicit: isExplicitAttachmentCandidate(element) }));
	    if (state.site === "gemini") {
	      const geminiOpeners = candidates.filter(({ element }) => isGeminiUploadOpener(element));
	      if (geminiOpeners.length) {
	        geminiOpeners.sort((a, b) => (a.rect.width * a.rect.height) - (b.rect.width * b.rect.height));
	        return geminiOpeners[0].element;
	      }
	    }
	    if (state.explicitOnly) {
	      candidates = candidates.filter((candidate) => candidate.explicit);
	    }
	    else {
	      candidates = candidates.filter((candidate) => isBottomLeftEditorControl(candidate.element, editorRect));
	    }
	    if (!candidates.length) {
	      return null;
	    }
	    candidates.sort((a, b) => {
	      if (a.explicit !== b.explicit) {
	        return a.explicit ? -1 : 1;
	      }
	      return a.rect.left - b.rect.left || a.rect.top - b.rect.top || (a.rect.width * a.rect.height) - (b.rect.width * b.rect.height);
	    });
	    if (candidates[0].explicit || state.explicitOnly) {
	      return candidates[0].element;
	    }
	    if (candidates.length >= 2) {
	      return candidates[0].element;
	    }
	    return null;
	  }

	  function findLocalFileOption(state) {
	    const candidates = [];
	    const roots = collectOpenRoots();
	    try {
	      for (const element of queryRoots(roots, "button, [role='button'], [role='menuitem'], [aria-label], [title], div, span, li")) {
	        if (!isVisible(element)) {
	          continue;
	        }
	        const text = getElementHint(element);
	        if (state.site === "gemini") {
	          if (/add[-_\\s]?files?|upload[-_\\s]?(?:and[-_\\s]?)?tools?|添加文件|上传和工具/i.test(text)) {
	            continue;
	          }
	          if (!/(?:^|\\s)(?:files?|upload files?|files from (?:computer|device)|upload from (?:computer|device)|文件|上传文件|从(?:计算机|设备)上传)(?:\\s|$)/i.test(text)) {
	            continue;
	          }
	          const rect = element.getBoundingClientRect();
	          candidates.push({ element: interactiveAncestor(element), area: rect.width * rect.height });
	          continue;
	        }
	        if (!/(本地文件选择|本地文件|本地上传|上传文件|从计算机上传|添加(?:照片和)?文件|local file|upload file|upload from (?:computer|device)|add (?:photos? (?:and|&) )?files?)/i.test(text)) {
	          continue;
	        }
	        const rect = element.getBoundingClientRect();
	        candidates.push({ element: interactiveAncestor(element), area: rect.width * rect.height });
	      }
	    }
	    catch (_) {}
	    candidates.sort((a, b) => a.area - b.area);
	    return candidates[0]?.element || null;
	  }

	  function prepareUploadUI(state) {
	    let prepared = false;
	    const localOption =
	      !state.localOptionClicked &&
	      (state.site !== "gemini" || state.menuOpened) &&
	      findLocalFileOption(state);
	    if (localOption) {
	      state.localOptionClicked = dispatchClick(localOption);
	      prepared = state.localOptionClicked || prepared;
	    }
	    else if (!state.menuOpened) {
	      const attachButton = findAttachmentButton(state);
	      if (attachButton) {
	        state.menuOpened = dispatchClick(attachButton);
	        prepared = state.menuOpened || prepared;
	      }
	    }
	    return prepared;
	  }

	  function createNsFile(pdfPath) {
	    if (typeof Components === "undefined" || !pdfPath) {
	      return null;
	    }
    const file = Components.classes["@mozilla.org/file/local;1"].createInstance(Components.interfaces.nsIFile);
    file.initWithPath(pdfPath);
    return file;
  }

  function createDOMFile(pdfPath) {
    const nsFile = createNsFile(pdfPath);
    if (!nsFile) {
      return null;
    }
    try {
      if (content.File && typeof content.File.createFromNsIFile === "function") {
        return content.File.createFromNsIFile(nsFile);
      }
    }
    catch (_) {}
    try {
      if (typeof File !== "undefined" && typeof File.createFromNsIFile === "function") {
        return File.createFromNsIFile(nsFile);
      }
    }
    catch (_) {}
    return nsFile;
  }

  ${this.getReaderComposerHelpers()}

  function composerFileInputs(editor, site) {
    if (site === "chatgpt") return findFileInputs();
    const root = composerRoot(editor, site);
    const eligible = input => !input.disabled && acceptsPDF(input)
      && !input.closest("fieldset[disabled],[inert],[aria-disabled='true']");
    const inputs = Array.from(root?.querySelectorAll("input[type='file']") || []).filter(eligible);
    if (!inputs.length && site === "claude") {
      // Some Claude layouts mount the file picker separately from the editor.
      const standalone = Array.from(content.document.querySelectorAll("input[type='file']")).filter(input =>
        eligible(input) && !input.closest("form,article,dialog,[role='dialog'],[data-testid='user-message']"));
      const picker = standalone.find(input => input.getAttribute("data-testid") === "file-upload");
      if (picker) return [picker];
      if (standalone.length === 1) return standalone;
    }
    const rank = input => scoreFileInput(input)
      + (site === "gemini" && input.closest("images-files-uploader") ? 100 : 0);
    return inputs.sort((a, b) => rank(b) - rank(a));
  }

  function attachReaderFile({ file, target, allowPaste, preferPaste, prompt, previousCards }) {
    const blocked = composerBlocked(target);
    if (blocked) return { ok: false, reason: blocked };
    const editor = composerEditor(target);
    if (!editor || uploadDisabled(target.site)) return { ok: false, reason: "not-ready" };
    if (target.site === "claude") {
      const result = reconcileClaudeDraft(editor, file.name, prompt, previousCards);
      if (result) return result;
    }
    const existing = composerAttachmentState(editor, file.name, target.site);
    if (existing !== "missing") return { ok: true, reason: existing };
    const form = editor.closest("form");
    for (const input of preferPaste ? [] : composerFileInputs(editor, target.site)) {
      if (input.form && input.form !== form) continue;
      try {
        input.mozSetFileArray([file]);
      }
      catch (_) {
        try {
          const transfer = createDataTransfer(file);
          if (!transfer) continue;
          input.files = transfer.files;
        }
        catch (_) { continue; }
      }
      if (input.files?.[0]?.name !== file.name) continue;
      dispatchInputEvents(input, target.site === "claude");
      return { ok: true, reason: "input-selected" };
    }
    if (!allowPaste) return { ok: false, reason: "no-input" };
    // Firefox creates an empty clipboardData for a synthetic paste. Supply
    // a content-owned FileList, scoped to this single event (no OS clipboard).
    const input = content.document.createElement("input");
    input.type = "file";
    input.mozSetFileArray([file]);
    const event = new content.ClipboardEvent("paste", { bubbles: true, cancelable: true, composed: true });
    const data = event.clipboardData;
    data.items.add(file);
    Object.defineProperty(data.wrappedJSObject || data, "files", { value: input.files });
    focusEditor(editor);
    editor.dispatchEvent(event);
    return { ok: true, reason: "paste-dispatched" };
  }

  function dispatchInputEvents(input, changeOnly = false) {
    for (const type of changeOnly ? ["change"] : ["input", "change"]) {
      try {
        input.dispatchEvent(new content.Event(type, { bubbles: true, composed: true }));
      }
      catch (_) {}
    }
  }

  function setFileInput(input, pdfPath) {
    const nsFile = createNsFile(pdfPath);
    const domFile = createDOMFile(pdfPath);
    const targets = [input, input && input.wrappedJSObject].filter(Boolean);
    for (const target of targets) {
      try {
        if (typeof target.mozSetFileNameArray === "function") {
          target.mozSetFileNameArray([pdfPath], 1);
          dispatchInputEvents(input);
          return true;
        }
      }
      catch (_) {}
      try {
        if (typeof target.mozSetFileArray === "function") {
          target.mozSetFileArray([domFile || nsFile]);
          dispatchInputEvents(input);
          return true;
        }
      }
      catch (_) {
        try {
          if (typeof target.mozSetFileArray === "function") {
            target.mozSetFileArray([nsFile]);
            dispatchInputEvents(input);
            return true;
          }
        }
        catch (_) {}
      }
    }
    const dataTransfer = createDataTransfer(domFile);
    if (dataTransfer) {
      try {
        const prototype = Object.getPrototypeOf(input);
        const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, "files");
        if (descriptor && typeof descriptor.set === "function") {
          descriptor.set.call(input, dataTransfer.files);
        }
        else {
          Object.defineProperty(input, "files", { configurable: true, value: dataTransfer.files });
        }
        dispatchInputEvents(input);
        return Boolean(input.files && input.files.length);
      }
      catch (_) {}
    }
    return false;
  }

  function acceptsPDF(input) {
    const accept = String(input.getAttribute("accept") || "").trim().toLowerCase();
    if (!accept) {
      return true;
    }
    return accept.split(",").some((part) => {
      const value = part.trim();
      return value === ".pdf" || value === "application/pdf" || value === "application/*" || value === "*/*" || value === "*";
    });
  }

  function scoreFileInput(input) {
    const accept = String(input.getAttribute("accept") || "").toLowerCase();
    const hint = [
      input.id,
      input.name,
      input.className,
      input.getAttribute("aria-label"),
      input.getAttribute("data-testid")
    ].map((value) => String(value || "")).join(" ").toLowerCase();
    let score = 0;
    if (/pdf|application\\/pdf/.test(accept)) {
      score += 300;
    }
    else if (!accept || /application\\/\\*|\\*\\/\\*|^\\*$/.test(accept)) {
      score += 180;
    }
    if (/file|upload|attach|document|pdf|上传|附件/.test(hint)) {
      score += 120;
    }
    if (/upload-files|composer|attachment/.test(hint)) {
      score += 80;
    }
    if (!input.disabled) {
      score += 40;
    }
    return score;
  }

  function findFileInputs() {
    const inputs = queryRoots(collectOpenRoots(), "input[type='file']")
      .filter((input) => !input.disabled && acceptsPDF(input));
    inputs.sort((a, b) => scoreFileInput(b) - scoreFileInput(a));
    return inputs;
  }

  function createDataTransfer(file) {
    if (!file || typeof content.DataTransfer !== "function") {
      return null;
    }
    try {
      const dt = new content.DataTransfer();
      dt.items.add(file);
      return dt;
    }
    catch (_) {
      return null;
    }
  }

  function dispatchWithDataTransfer(target, type, dataTransfer) {
    if (!target || !dataTransfer) {
      return false;
    }
    let event = null;
    try {
      if (type === "paste" && typeof content.ClipboardEvent === "function") {
        event = new content.ClipboardEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          clipboardData: dataTransfer
        });
      }
    }
    catch (_) {
      event = null;
    }
    try {
      if (!event && /^drag|drop$/.test(type) && typeof content.DragEvent === "function") {
        event = new content.DragEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          dataTransfer
        });
      }
    }
    catch (_) {
      event = null;
    }
    try {
      if (!event) {
        event = new content.Event(type, { bubbles: true, cancelable: true, composed: true });
      }
      try {
        Object.defineProperty(event, "clipboardData", { value: dataTransfer });
      }
      catch (_) {}
      try {
        Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
      }
      catch (_) {}
      target.dispatchEvent(event);
      return true;
    }
    catch (_) {
      return false;
    }
  }

  function dispatchFileDropAndPaste(pdfPath) {
    const file = createDOMFile(pdfPath);
    const dataTransfer = createDataTransfer(file);
    const editor = findEditor();
    const targets = [];
    if (editor) {
      targets.push(editor);
      let parent = parentAcrossShadow(editor);
      for (let i = 0; parent && i < 4; i++) {
        targets.push(parent);
        parent = parentAcrossShadow(parent);
      }
    }
    targets.push(content.document.activeElement, content.document.body, content.document.documentElement);
    let dispatched = false;
    for (const target of targets.filter(Boolean)) {
      focusEditor(editor);
      dispatched = dispatchWithDataTransfer(target, "paste", dataTransfer) || dispatched;
      dispatched = dispatchWithDataTransfer(target, "dragenter", dataTransfer) || dispatched;
      dispatched = dispatchWithDataTransfer(target, "dragover", dataTransfer) || dispatched;
      dispatched = dispatchWithDataTransfer(target, "drop", dataTransfer) || dispatched;
    }
    return dispatched;
  }

  function getVisibleText(element) {
    if (!element) {
      return "";
    }
    const pieces = [
      element.innerText || "",
      element.textContent || "",
      element.getAttribute && element.getAttribute("title"),
      element.getAttribute && element.getAttribute("aria-label"),
      element.getAttribute && element.getAttribute("data-filename"),
      element.getAttribute && element.getAttribute("data-file-name"),
      element.getAttribute && element.getAttribute("data-testid")
    ];
    return normalize(pieces.filter(Boolean).join(" "));
  }

  function buildNeedles(fileName) {
    const normalized = normalize(fileName);
    const withoutExt = normalized.replace(/\\.pdf$/i, "");
    const shortStem = withoutExt.replace(/[^\\p{L}\\p{N}]+/gu, " ").trim();
    const tokens = shortStem.split(" ").filter((token) => token.length >= 6 && !/^(zotero|reading|upload|file|document)$/i.test(token));
    const needles = [normalized];
    if (withoutExt && withoutExt !== normalized) {
      needles.push(withoutExt);
    }
    if (shortStem && shortStem.length >= 10) {
      needles.push(shortStem.slice(0, 32));
    }
    for (const token of tokens) {
      needles.push(token);
    }
    return needles.filter(Boolean);
  }

  function isAttachmentUploadSignalText(text) {
    return !/(failed|unsupported|corrupt|error|too large|exceed|exceeded|already|duplicate|exists|same file|previously|cannot upload|can't upload)/i.test(text);
  }

  function getAttachmentElementHint(element) {
    return normalize([
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element.getAttribute("data-testid"),
      element.getAttribute("data-filename"),
      element.getAttribute("data-file-name"),
      element.getAttribute("data-file-id"),
      element.getAttribute("data-attachment-id"),
      element.id,
      element.className
    ].map((value) => String(value || "")).join(" "));
  }

  function isLikelyAttachmentElement(element, text) {
    let current = element;
    for (let depth = 0; current && depth < 4; depth++) {
      const tag = String(current.tagName || "").toLowerCase();
      const role = String(current.getAttribute("role") || "").toLowerCase();
      const hint = getAttachmentElementHint(current);
      if (
        current.hasAttribute("data-filename") ||
        current.hasAttribute("data-file-name") ||
        current.hasAttribute("data-file-id") ||
        current.hasAttribute("data-attachment-id") ||
        /attach|attachment|paperclip|upload|file|document|pdf|chip|pill/.test(hint) ||
        ((tag === "button" || tag === "a" || role === "button" || role === "listitem") && /\\.pdf\\b|pdf|file|document/.test(text))
      ) {
        return true;
      }
      current = parentAcrossShadow(current);
    }
    return false;
  }

  function matchesAttachmentText(text, needles, element) {
    if (!isAttachmentUploadSignalText(text) || !isLikelyAttachmentElement(element, text)) {
      return false;
    }
    if (text.length > 520 && !/\\.pdf\\b/.test(text)) {
      return false;
    }
    const hasPdfContext = /\\.pdf\\b|pdf|uploaded|attached|file|document/.test(text);
    if (hasPdfContext && needles.some((needle) => needle.length >= 6 && text.includes(needle))) {
      return true;
    }
    if (needles.some((needle) => /^[a-z0-9_-]{8,}$/i.test(needle) && text.includes(needle))) {
      return true;
    }
    if (!hasPdfContext) {
      return false;
    }
    return needles.some((needle) => {
      if (needle.length < 12) {
        return false;
      }
      const prefix = needle.slice(0, Math.min(needle.length, 28));
      return prefix.length >= 12 && text.includes(prefix);
    });
  }

  function hasSelectedInputFile(fileName) {
    try {
      const expectedName = normalize(fileName);
      for (const input of queryRoots(collectOpenRoots(), "input[type='file']")) {
        for (const file of Array.from(input.files || [])) {
          if (normalize(file && file.name) === expectedName) {
            return true;
          }
        }
      }
    }
    catch (_) {}
    return false;
  }

  function hasAttachment(fileName) {
    const needles = buildNeedles(fileName);
    const roots = collectOpenRoots();
    const selectors = [
      "[data-filename]",
      "[data-file-name]",
      "[data-file-id]",
      "[data-attachment-id]",
      "[data-testid*='file']",
      "[data-testid*='attach']",
      "[class*='file']",
      "[class*='File']",
      "[class*='attach']",
      "[class*='Attach']",
      "[class*='upload']",
      "[class*='Upload']",
      "[class*='document']",
      "[class*='Document']",
	  "[aria-label]",
      "[title]",
      "button",
      "a",
      "[role='button']",
      "[role='listitem']"
    ];
    for (const selector of selectors) {
      try {
        for (const element of queryRoots(roots, selector)) {
          if (!isVisible(element)) {
            continue;
          }
          const text = getVisibleText(element);
          if (!text) {
            continue;
          }
          if (matchesAttachmentText(text, needles, element)) {
            return true;
          }
        }
      }
      catch (_) {}
    }
    return false;
  }

  function waitForAttachment(fileName, attemptsLeft, callback) {
    if (hasAttachment(fileName)) {
      callback(true);
      return true;
    }
    if (attemptsLeft > 0) {
      content.setTimeout(() => waitForAttachment(fileName, attemptsLeft - 1, callback), 250);
      return true;
    }
    callback(false);
    return false;
  }

	  function tryUpload(pdfPath, state) {
	    const fileName = getFileName(pdfPath);
	    const inputs = findFileInputs();
	    let attempted = false;
	    for (const input of inputs) {
	      attempted = setFileInput(input, pdfPath) || attempted;
      if (attempted) {
	        break;
	      }
	    }
	    if (attempted && hasSelectedInputFile(fileName)) {
	      sendAsyncMessage(replyName, { ok: true, reason: "input-selected", inputCount: inputs.length });
	      return;
	    }
	    if (!attempted && state.allowUIClick) {
	      prepareUploadUI(state);
	      if (state.attemptsLeft > 0) {
	        state.attemptsLeft -= 1;
	        content.setTimeout(() => tryUpload(pdfPath, state), state.retryDelay);
	        return;
	      }
	    }
	    if (!attempted) {
	      attempted = dispatchFileDropAndPaste(pdfPath);
	    }
	    if (!attempted) {
	      sendAsyncMessage(replyName, { ok: false, reason: "no-upload-path", inputCount: inputs.length });
      return;
    }
    waitForAttachment(fileName, 64, (attached) => {
      sendAsyncMessage(replyName, {
        ok: attached,
        reason: attached ? "attached" : "not-detected",
        inputCount: inputs.length
      });
    });
  }

	  function waitAndUpload(pdfPath, attemptsLeft) {
	    const editor = findEditor();
	    const inputs = findFileInputs();
	    const preparationState = getUploadPreparationState();
	    if (editor || inputs.length || preparationState.allowUIClick) {
	      focusEditor(editor);
	      tryUpload(pdfPath, preparationState);
	      return true;
	    }
    if (attemptsLeft > 0) {
      content.setTimeout(() => waitAndUpload(pdfPath, attemptsLeft - 1), 250);
      return true;
    }
    sendAsyncMessage(replyName, { ok: false, reason: "not-ready", inputCount: 0 });
    return false;
  }

  addMessageListener(messageName, function onMessage(message) {
    removeMessageListener(messageName, onMessage);
    if (message.data?.file) {
      let result;
      try {
        result = attachReaderFile(message.data);
      }
      catch (_) {
        result = { ok: false, reason: "file-dispatch-failed" };
      }
      sendAsyncMessage(replyName, result);
      return;
    }
    waitAndUpload(String(message && message.data && message.data.pdfPath || ""), 16);
  });
})();
`;
  },

  getChatGLMCloseTransientUIFrameScript(messageName) {
    return `
(function() {
  const messageName = ${JSON.stringify(messageName)};

  function isVisible(element) {
    if (!element || !element.getBoundingClientRect) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width < 5 || rect.height < 5) {
      return false;
    }
    const style = content.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function normalizeEditor(element) {
    if (!element) {
      return null;
    }
    const tag = String(element.tagName || "").toLowerCase();
    if (element.isContentEditable || tag === "textarea" || tag === "input") {
      return element;
    }
    return element.querySelector("textarea, input[type='text'], input:not([type]), [contenteditable], [role='textbox']");
  }

  function findEditor() {
    const selectors = [
      "[data-testid='chat-input']",
      "[data-testid*='chat-input']",
      "[id*='input']",
      "[class*='input']",
      "[class*='editor']",
      "[aria-label*='输入']",
      "[placeholder]",
      "div.ProseMirror[contenteditable='true']",
      "div[role='textbox'][contenteditable='true']",
      "div[role='textbox']",
      "[role='textbox']",
      "[contenteditable]",
      "[contenteditable='true']",
      "textarea",
      "input[type='text']",
      "input:not([type])"
    ];
    const candidates = [];
    for (const selector of selectors) {
      try {
        for (const element of content.document.querySelectorAll(selector)) {
          const editor = normalizeEditor(element);
          if (editor && isVisible(editor)) {
            candidates.push(editor);
          }
        }
      }
      catch (_) {}
    }
    candidates.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top);
    return candidates[0] || null;
  }

  function dispatchEscape(target) {
    if (!target) {
      return;
    }
    for (const type of ["keydown", "keyup"]) {
      try {
        target.dispatchEvent(new content.KeyboardEvent(type, {
          key: "Escape",
          code: "Escape",
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true,
          composed: true
        }));
      }
      catch (_) {}
    }
  }

  function closeTransientUI() {
    const doc = content.document;
    for (const target of [doc.activeElement, doc.body, doc.documentElement].filter(Boolean)) {
      dispatchEscape(target);
    }
    const editor = findEditor();
    if (editor) {
      try {
        editor.focus({ preventScroll: true });
      }
      catch (_) {
        try {
          editor.focus();
        }
        catch (_) {}
      }
    }
  }

  addMessageListener(messageName, function onMessage() {
    removeMessageListener(messageName, onMessage);
    closeTransientUI();
    content.setTimeout(closeTransientUI, 120);
  });
})();
`;
  },

  getReaderPaneConversationStateFrameScript(messageName, replyName) {
    return `
(function() {
  const messageName = ${JSON.stringify(messageName)};
  const replyName = ${JSON.stringify(replyName)};

  function querySelectorAllDeep(root, selector) {
    const results = [];
    const queue = [root];
    const visited = new Set();
    while (queue.length) {
      const current = queue.shift();
      if (!current || visited.has(current) || !current.querySelectorAll) {
        continue;
      }
      visited.add(current);
      try {
        for (const element of current.querySelectorAll(selector)) {
          results.push(element);
        }
      }
      catch (_) {}
      try {
        for (const element of current.querySelectorAll("*")) {
          if (element.shadowRoot) {
            queue.push(element.shadowRoot);
          }
        }
      }
      catch (_) {}
    }
    return results;
  }

  function isEditorEnabled(element) {
    let current = element;
    for (let depth = 0; current && depth < 6; depth++) {
      const contentEditable = String(current.getAttribute && current.getAttribute("contenteditable") || "").toLowerCase();
      if (
        current.disabled ||
        current.readOnly ||
        current.hasAttribute && (current.hasAttribute("readonly") || current.hasAttribute("inert")) ||
        contentEditable === "false" ||
        String(current.getAttribute && current.getAttribute("aria-disabled") || "").toLowerCase() === "true" ||
        String(current.getAttribute && current.getAttribute("data-disabled") || "").toLowerCase() === "true"
      ) {
        return false;
      }
      const nodeRoot = current.getRootNode && current.getRootNode();
      current = current.parentElement || (nodeRoot && nodeRoot.host) || null;
    }
    return true;
  }

  function isVisible(element) {
    if (!element || !element.getBoundingClientRect) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) {
      return false;
    }
    const style = content.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function normalizeEditor(element) {
    if (!element) {
      return null;
    }
    const tag = String(element.tagName || "").toLowerCase();
    if (element.isContentEditable || tag === "textarea" || tag === "input") {
      return element;
    }
    return element.querySelector("textarea, input[type='text'], input:not([type]), [contenteditable], [role='textbox']");
  }

  function getEditorHint(element) {
    return [
      element.getAttribute("aria-label"),
      element.getAttribute("placeholder"),
      element.getAttribute("data-testid"),
      element.id,
      element.className
    ].map((value) => String(value || "")).join(" ").toLowerCase();
  }

  function scoreEditor(element) {
    const rect = element.getBoundingClientRect();
    const hint = getEditorHint(element);
    const tag = String(element.tagName || "").toLowerCase();
    let score = rect.top;
    if (rect.top > content.innerHeight * 0.45) {
      score += 1000;
    }
    if (rect.width > Math.min(360, content.innerWidth * 0.35)) {
      score += 150;
    }
    if (tag === "textarea" || tag === "input") {
      score += 300;
    }
    if (element.isContentEditable) {
      score += 260;
    }
    if (String(element.getAttribute("role") || "").toLowerCase() === "textbox") {
      score += 220;
    }
    if (/chat|message|prompt|input|ask|textarea|editor|输入|发送|聊聊/.test(hint)) {
      score += 350;
    }
    if (/search|filter|model|upload|上传/.test(hint)) {
      score -= 500;
    }
    return score;
  }

  function findEditor() {
    const doc = content.document;
    const selectors = [
      "[data-testid='chat-input']",
      "[data-testid*='chat-input']",
      "[data-testid*='input']",
      "[id*='input']",
      "[class*='input']",
      "[class*='editor']",
      "[class*='textarea']",
      "[aria-label*='Message']",
      "[aria-label*='message']",
      "[aria-label*='Ask']",
      "[aria-label*='ask']",
      "[aria-label*='输入']",
      "[placeholder]",
      "div[role='textbox'][contenteditable='true']",
      "[contenteditable='true']",
      "textarea",
      "input[type='text']",
      "input:not([type])"
    ];
    const candidates = [];
    for (const selector of selectors) {
      try {
        for (const element of querySelectorAllDeep(doc, selector)) {
          const editor = normalizeEditor(element);
          if (editor && isVisible(editor) && isEditorEnabled(editor) && !candidates.includes(editor)) {
            candidates.push(editor);
          }
        }
      }
      catch (_) {}
    }
    candidates.sort((a, b) => scoreEditor(b) - scoreEditor(a));
    return candidates[0] || null;
  }

  function isInsideChrome(element) {
    return Boolean(element.closest("nav, aside, header, footer, button, input, textarea, select, [role='button'], [role='navigation'], [class*='sidebar'], [class*='menu'], [class*='toolbar']"));
  }

  function normalizeText(text) {
    return String(text || "").replace(/\\s+/g, " ").trim();
  }

  function looksLikeHomeChrome(text) {
    return /今天.*新想法|和我聊聊天吧|内容由AI生成|用户协议|隐私政策|升级|快速|更多|Agent|研究报告|PPT制作|数据分析|GLM-/.test(text);
  }

  function looksLikeMessageElement(element, editorRect) {
    if (!isVisible(element) || isInsideChrome(element)) {
      return false;
    }
    if (editorRect && element.contains(content.document.elementFromPoint(editorRect.left + 5, editorRect.top + 5))) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (editorRect && rect.top >= editorRect.top - 8) {
      return false;
    }
    if (rect.width < Math.min(220, content.innerWidth * 0.22) || rect.height < 18) {
      return false;
    }
    const text = normalizeText(element.innerText || element.textContent || "");
    if (!text || looksLikeHomeChrome(text)) {
      return false;
    }
    if (/\\.pdf\\b/i.test(text) && text.length >= 10) {
      return true;
    }
    return text.length >= 45;
  }

  function hasHistoryMessages(editor) {
    const doc = content.document;
    const editorRect = editor && editor.getBoundingClientRect ? editor.getBoundingClientRect() : null;
    const selectors = [
      "[data-testid*='message']",
      "[class*='message']",
      "[class*='Message']",
      "[class*='conversation']",
      "[class*='Conversation']",
      "[class*='chat-item']",
      "[class*='chatItem']",
      "[class*='answer']",
      "[class*='Answer']",
      "[class*='question']",
      "[class*='Question']",
      "[class*='markdown']",
      "[class*='Markdown']",
      "[class*='prose']",
      "[role='article']",
      "main article",
      "main section",
      "main p"
    ];
    for (const selector of selectors) {
      try {
        for (const element of doc.querySelectorAll(selector)) {
          if (editor && (element === editor || element.contains(editor))) {
            continue;
          }
          if (looksLikeMessageElement(element, editorRect)) {
            return true;
          }
        }
      }
      catch (_) {}
    }
    return false;
  }

  function waitForState(attemptsLeft) {
    const editor = findEditor();
    if (editor) {
      sendAsyncMessage(replyName, {
        ready: true,
        hasHistory: hasHistoryMessages(editor)
      });
      return true;
    }
    if (attemptsLeft > 0) {
      content.setTimeout(() => waitForState(attemptsLeft - 1), 250);
      return true;
    }
    sendAsyncMessage(replyName, { ready: false, hasHistory: true });
    return false;
  }

  addMessageListener(messageName, function onMessage() {
    removeMessageListener(messageName, onMessage);
    waitForState(20);
  });
})();
`;
  },

  getReaderPanePDFAttachmentProbeFrameScript(messageName, replyName) {
    return `
(function() {
  const messageName = ${JSON.stringify(messageName)};
  const replyName = ${JSON.stringify(replyName)};

  function normalize(value) {
    return String(value || "")
      .normalize("NFC")
      .replace(/\\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function isVisible(element) {
    if (!element || !element.getBoundingClientRect) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width < 5 || rect.height < 5) {
      return false;
    }
    const style = content.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function collectOpenRoots() {
    const roots = [];
    const queue = [content.document];
    const visited = new Set();
    while (queue.length) {
      const root = queue.shift();
      if (!root || visited.has(root) || !root.querySelectorAll) {
        continue;
      }
      visited.add(root);
      roots.push(root);
      try {
        for (const element of root.querySelectorAll("*")) {
          if (element.shadowRoot) {
            queue.push(element.shadowRoot);
          }
        }
      }
      catch (_) {}
    }
    return roots;
  }

  function queryRoots(roots, selector) {
    const results = [];
    for (const root of roots) {
      try {
        for (const element of root.querySelectorAll(selector)) {
          results.push(element);
        }
      }
      catch (_) {}
    }
    return results;
  }

  function parentAcrossShadow(element) {
    if (!element) {
      return null;
    }
    const root = element.getRootNode && element.getRootNode();
    return element.parentElement || (root && root.host) || null;
  }

  function getVisibleText(element) {
    if (!element) {
      return "";
    }
    const pieces = [
      element.innerText || "",
      element.textContent || "",
      element.getAttribute && element.getAttribute("title"),
      element.getAttribute && element.getAttribute("aria-label"),
      element.getAttribute && element.getAttribute("data-filename"),
      element.getAttribute && element.getAttribute("data-file-name")
    ];
    return normalize(pieces.filter(Boolean).join(" "));
  }

  function getAttachmentElementHint(element) {
    return normalize([
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element.getAttribute("data-testid"),
      element.getAttribute("data-filename"),
      element.getAttribute("data-file-name"),
      element.getAttribute("data-file-id"),
      element.getAttribute("data-attachment-id"),
      element.id,
      element.className
    ].map((value) => String(value || "")).join(" "));
  }

  function buildNeedles(fileName) {
    const normalized = normalize(fileName);
    const withoutExt = normalized.replace(/\\.pdf$/i, "");
    const shortStem = withoutExt.replace(/[^\\p{L}\\p{N}]+/gu, " ").trim();
    const needles = [normalized];
    if (withoutExt && withoutExt !== normalized) {
      needles.push(withoutExt);
    }
    if (shortStem && shortStem.length >= 10) {
      needles.push(shortStem.slice(0, 32));
    }
    return needles.filter(Boolean);
  }

  function isAttachmentUploadSignalText(text) {
    return !/(failed|unsupported|corrupt|error|too large|exceed|exceeded|already|duplicate|exists|same file|previously|cannot upload|can't upload)/i.test(text);
  }

  function isLikelyAttachmentElement(element, text) {
    let current = element;
    for (let depth = 0; current && depth < 4; depth++) {
      const tag = String(current.tagName || "").toLowerCase();
      const role = String(current.getAttribute("role") || "").toLowerCase();
      const hint = getAttachmentElementHint(current);
      if (
        current.hasAttribute("data-filename") ||
        current.hasAttribute("data-file-name") ||
        current.hasAttribute("data-file-id") ||
        current.hasAttribute("data-attachment-id") ||
        /attach|attachment|paperclip|upload|file|document|pdf|chip|pill/.test(hint) ||
        ((tag === "button" || tag === "a" || role === "button" || role === "listitem") && /\\.pdf\\b|pdf|file|document/.test(text))
      ) {
        return true;
      }
      current = parentAcrossShadow(current);
    }
    return false;
  }

  function matchesAttachmentText(text, needles, element) {
    if (!isAttachmentUploadSignalText(text) || !isLikelyAttachmentElement(element, text)) {
      return false;
    }
    if (text.length > 520 && !/\\.pdf\\b/.test(text)) {
      return false;
    }
    return (
      (text.includes(".pdf") && needles.some((needle) => text.includes(needle.slice(0, Math.min(needle.length, 40))))) ||
      needles.some((needle) => needle.length >= 12 && text.includes(needle))
    );
  }

  function hasAttachment(fileName) {
    const needles = buildNeedles(fileName);
    const roots = collectOpenRoots();
    const selectors = [
      "[data-filename]",
      "[data-file-name]",
      "[data-file-id]",
      "[data-attachment-id]",
      "[data-testid]",
      "[aria-label]",
      "[title]",
      "[class]",
      "button",
      "a",
      "[role='button']",
      "[role='listitem']"
    ];
    for (const selector of selectors) {
      try {
        for (const element of queryRoots(roots, selector)) {
          if (!isVisible(element)) {
            continue;
          }
          const text = getVisibleText(element);
          if (!text) {
            continue;
          }
          if (matchesAttachmentText(text, needles, element)) {
            return true;
          }
        }
      }
      catch (_) {}
    }
    return false;
  }

  ${this.getReaderComposerHelpers()}

  function waitForAttachment(fileName, attemptsLeft, target, processing = false) {
    const reason = target ? composerAttachmentState(composerEditor(target), fileName, target.site)
      : (hasAttachment(fileName) ? "attached" : "missing");
    if (reason === "uploading" && !processing) {
      sendAsyncMessage(replyName, { pending: true });
      processing = true;
      attemptsLeft = 65;
    }
    if (attemptsLeft > 0 && (processing ? reason === "uploading" : reason === "missing")) {
      // Check promptly for small PDFs, then once per second for large ones.
      const delay = processing && attemptsLeft <= 57 ? 1000 : 250;
      content.setTimeout(() => waitForAttachment(fileName, attemptsLeft - 1, target, processing), delay);
      return;
    }
    sendAsyncMessage(replyName, { attached: reason === "attached", reason });
  }

  addMessageListener(messageName, function onMessage(message) {
    removeMessageListener(messageName, onMessage);
    const requestedAttempts = Number(message && message.data && message.data.attempts);
    const attempts = Number.isFinite(requestedAttempts)
      ? Math.max(0, Math.min(64, Math.floor(requestedAttempts)))
      : 64;
    waitForAttachment(String(message && message.data && message.data.fileName || ""), attempts, message.data?.target);
  });
})();
`;
  },

  getReaderPaneTextInsertFrameScript(messageName, replyName) {
    return `
(function() {
  const messageName = ${JSON.stringify(messageName)};
  const replyName = ${JSON.stringify(replyName)};

  function isVisible(element) {
    if (!element || !element.getBoundingClientRect) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) {
      return false;
    }
    const style = content.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function collectOpenRoots() {
    const roots = [];
    const queue = [content.document];
    const visited = new Set();
    while (queue.length) {
      const root = queue.shift();
      if (!root || visited.has(root) || !root.querySelectorAll) {
        continue;
      }
      visited.add(root);
      roots.push(root);
      try {
        for (const element of root.querySelectorAll("*")) {
          if (element.shadowRoot) {
            queue.push(element.shadowRoot);
          }
        }
      }
      catch (_) {}
    }
    return roots;
  }

  function queryRoots(roots, selector) {
    const results = [];
    for (const root of roots) {
      try {
        for (const element of root.querySelectorAll(selector)) {
          results.push(element);
        }
      }
      catch (_) {}
    }
    return results;
  }

  function parentAcrossShadow(element) {
    if (!element) {
      return null;
    }
    const root = element.getRootNode && element.getRootNode();
    return element.parentElement || (root && root.host) || null;
  }

  function isEditorEnabled(element) {
    let current = element;
    for (let depth = 0; current && depth < 6; depth++) {
      const contentEditable = String(current.getAttribute && current.getAttribute("contenteditable") || "").toLowerCase();
      if (
        current.disabled ||
        current.readOnly ||
        current.hasAttribute && (current.hasAttribute("readonly") || current.hasAttribute("inert")) ||
        contentEditable === "false" ||
        String(current.getAttribute && current.getAttribute("aria-disabled") || "").toLowerCase() === "true" ||
        String(current.getAttribute && current.getAttribute("data-disabled") || "").toLowerCase() === "true"
      ) {
        return false;
      }
      const root = current.getRootNode && current.getRootNode();
      current = current.parentElement || (root && root.host) || null;
    }
    return true;
  }

	  function normalizeEditor(element) {
	    if (!element) {
	      return null;
	    }
	    const tag = String(element.tagName || "").toLowerCase();
	    if (element.isContentEditable || tag === "textarea" || tag === "input") {
	      return element;
	    }
	    return querySelectorAllDeep(
	      element.shadowRoot || element,
	      "textarea, input[type='text'], input:not([type]), [contenteditable='true'], [role='textbox'][contenteditable='true']"
	    )[0] || null;
	  }

	  function querySelectorAllDeep(root, selector) {
	    const results = [];
	    const visit = (node) => {
	      if (!node || !node.querySelectorAll) {
	        return;
	      }
	      try {
	        for (const element of node.querySelectorAll(selector)) {
	          results.push(element);
	        }
	      }
	      catch (_) {}
	      try {
	        for (const element of node.querySelectorAll("*")) {
	          if (element.shadowRoot) {
	            visit(element.shadowRoot);
	          }
	        }
	      }
	      catch (_) {}
	    };
	    visit(root);
	    return results;
	  }

  function getEditorHint(element) {
    return [
      element.getAttribute("aria-label"),
      element.getAttribute("placeholder"),
      element.getAttribute("data-testid"),
      element.id,
      element.className
    ].map((value) => String(value || "")).join(" ").toLowerCase();
  }

  function scoreEditor(element) {
    const rect = element.getBoundingClientRect();
    const hint = getEditorHint(element);
    const tag = String(element.tagName || "").toLowerCase();
    let score = rect.top;
    if (rect.top > content.innerHeight * 0.45) {
      score += 1000;
    }
    if (rect.width > Math.min(360, content.innerWidth * 0.35)) {
      score += 150;
    }
    if (tag === "textarea" || tag === "input") {
      score += 300;
    }
    if (element.isContentEditable) {
      score += 260;
    }
    if (String(element.getAttribute("role") || "").toLowerCase() === "textbox") {
      score += 220;
    }
	    if (/chat|message|prompt|gemini|input|ask|textarea|editor|输入|发送|聊聊/.test(hint)) {
	      score += 350;
	    }
    if (/search|filter|model|upload|上传/.test(hint)) {
      score -= 500;
    }
    return score;
  }

  function findEditor() {
    const doc = content.document;
    const selectors = [
	      "[data-testid='chat-input']",
	      "[data-testid*='chat-input']",
	      "[data-testid*='input']",
	      "[data-test-id*='input']",
	      "[id*='input']",
	      "[class*='input']",
	      "[class*='editor']",
	      "[class*='textarea']",
	      "[class*='ql-editor']",
	      "[aria-label*='Message']",
	      "[aria-label*='message']",
	      "[aria-label*='Ask']",
	      "[aria-label*='ask']",
	      "[aria-label*='Prompt']",
	      "[aria-label*='prompt']",
	      "[aria-label*='Gemini']",
	      "[aria-label*='Enter']",
	      "[aria-label*='输入']",
	      "[placeholder]",
	      "rich-textarea [contenteditable='true']",
	      ".ql-editor[contenteditable='true']",
	      "div.ProseMirror[contenteditable='true']",
      "div[role='textbox'][contenteditable='true']",
      "div[role='textbox']",
      "[role='textbox']",
      "[contenteditable]",
      "[contenteditable='true']",
      "textarea",
      "input[type='text']",
      "input:not([type])"
    ];
	    const candidates = [];
	    for (const selector of selectors) {
	      try {
	        for (const element of querySelectorAllDeep(doc, selector)) {
	          const editor = normalizeEditor(element);
	          if (editor && isVisible(editor) && isEditorEnabled(editor) && !candidates.includes(editor)) {
            candidates.push(editor);
          }
        }
      }
      catch (_) {}
    }
    candidates.sort((a, b) => scoreEditor(b) - scoreEditor(a));
    return candidates[0] || null;
  }

  function focusEditor(editor) {
    try {
      editor.scrollIntoView({ block: "center", inline: "nearest" });
    }
    catch (_) {}
    try {
      editor.focus({ preventScroll: true });
    }
    catch (_) {
      try {
        editor.focus();
      }
      catch (_) {}
    }
  }

  function dispatchTextEvents(editor, text) {
    try {
      editor.dispatchEvent(new content.InputEvent("input", {
        bubbles: true,
        composed: true,
        inputType: "insertText",
        data: text
      }));
    }
    catch (_) {
      try {
        editor.dispatchEvent(new content.Event("input", { bubbles: true, composed: true }));
      }
      catch (_) {}
    }
    try {
      editor.dispatchEvent(new content.Event("change", { bubbles: true, composed: true }));
    }
    catch (_) {}
  }

  function setNativeInputValue(editor, text) {
    const tag = String(editor.tagName || "").toLowerCase();
    const prototype =
      tag === "textarea" ? content.HTMLTextAreaElement.prototype :
      tag === "input" ? content.HTMLInputElement.prototype :
      null;
    const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, "value");
    if (descriptor && descriptor.set) {
      descriptor.set.call(editor, text);
    }
    else {
      editor.value = text;
    }
  }

  function placeCaretAtEnd(editor) {
    try {
      const range = editor.ownerDocument.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      const selection = content.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    catch (_) {}
  }

  function normalizeText(value) {
    return String(value || "").replace(/\\u00a0/g, " ").replace(/\\s+/g, " ").trim();
  }

  function editorContainsText(editor, text) {
    if (!editor) {
      return false;
    }
    const tag = String(editor.tagName || "").toLowerCase();
    const current = tag === "textarea" || tag === "input" ? editor.value : (editor.innerText || editor.textContent);
    const expected = normalizeText(text);
    return Boolean(expected) && normalizeText(current).includes(expected);
  }

  function insertText(editor, text, guard) {
    focusEditor(editor);
    const tag = String(editor.tagName || "").toLowerCase();
    if (tag === "textarea" || tag === "input") {
      setNativeInputValue(editor, text);
      dispatchTextEvents(editor, text);
      return true;
    }

    try {
      const range = editor.ownerDocument.createRange();
      range.selectNodeContents(editor);
      const selection = content.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
    catch (_) {}
    if (guard?.site === "claude" && /[\\r\\n]/.test(text)) {
      // ProseMirror folds newlines in insertText. Use text nodes to escape all
      // prompt content and make one editor transaction for all paragraphs.
      try {
        const paragraphs = text.split(/\\r\\n?|\\n/).map(line => {
          const p = content.document.createElement("p");
          if (line) p.textContent = line;
          else p.appendChild(content.document.createElement("br"));
          return p.outerHTML;
        }).join("");
        if (content.document.execCommand("insertHTML", false, paragraphs)) return true;
      }
      catch (_) {}
    }
    if (guard?.preferPaste) {
      try {
        const event = new content.ClipboardEvent("paste", {
          bubbles: true, cancelable: true, composed: true, dataType: "text/plain", data: text
        });
        if (event.clipboardData?.getData("text/plain") && !editor.dispatchEvent(event)) return true;
        if (editorContainsText(editor, text)) return true;
      }
      catch (_) {}
    }
    try {
      if (content.document.execCommand("insertText", false, text)) {
        return true;
      }
    }
    catch (_) {}

    try {
      editor.textContent = text;
      placeCaretAtEnd(editor);
      dispatchTextEvents(editor, text);
      return true;
    }
    catch (_) {
      return false;
    }
  }

  ${this.getReaderComposerHelpers()}

  function waitAndInsert(text, attemptsLeft, guard) {
    const editor = guard ? composerEditor(guard) : findEditor();
    if (guard && (composerBlocked(guard) || !composerAttachment(editor, guard.fileName, guard.site))) {
      sendAsyncMessage(replyName, { ok: false, reason: "attachment-missing" });
      return false;
    }
    if (editor) {
      if (editorContainsText(editor, text)) {
        sendAsyncMessage(replyName, { ok: true, reason: "already-present" });
        return true;
      }
      if (guard && normalizeText(editor.isContentEditable ? editor.textContent : editor.value).replace(/[\\u200B\\uFEFF]/g, "")) {
        sendAsyncMessage(replyName, { ok: false, reason: "draft-present" });
        return false;
      }
      if (!insertText(editor, text, guard)) {
        sendAsyncMessage(replyName, { ok: false, reason: "insert-failed" });
        return false;
      }
      // Only record whether the user intervened during the two readbacks.
      // No input data is retained and no listener survives verification.
      let edited = false;
      const onEdit = () => { edited = true; };
      const trackEdit = guard && guard.site !== "chatgpt" && !guard.preferPaste;
      if (trackEdit) editor.addEventListener("beforeinput", onEdit, { once: true });
      const finish = result => {
        if (trackEdit) editor.removeEventListener("beforeinput", onEdit);
        if (edited && !result.ok) result.reason = "user-edited";
        sendAsyncMessage(replyName, result);
      };
      content.setTimeout(() => {
        const firstEditor = guard ? composerEditor(guard) : findEditor() || editor;
        if (!editorContainsText(firstEditor, text)) {
          finish({ ok: false, reason: "text-not-retained" });
          return;
        }
        // Controlled editors such as Claude's ProseMirror may restore framework
        // state after a short-lived DOM mutation. Require a second, later readback
        // before treating a synthetic insert as successful.
        content.setTimeout(() => {
          const stableEditor = guard ? composerEditor(guard) : findEditor() || firstEditor;
          const stable = editorContainsText(stableEditor, text)
            && (!guard || composerAttachment(stableEditor, guard.fileName, guard.site));
          finish({
            ok: stable,
            reason: stable ? "verified-stable" : "text-not-retained"
          });
        }, 800);
      }, 200);
      return true;
    }
    if (attemptsLeft > 0) {
      content.setTimeout(() => waitAndInsert(text, attemptsLeft - 1, guard), 250);
      return true;
    }
    sendAsyncMessage(replyName, { ok: false });
    return false;
  }

  addMessageListener(messageName, function onMessage(message) {
    removeMessageListener(messageName, onMessage);
    waitAndInsert(String(message && message.data && message.data.text || ""), 20, message.data?.guard);
  });
})();
`;
  },

  getReaderPaneEditorReadyFrameScript(messageName, replyName, attempts = 20, target = null) {
    return `
(function() {
  const messageName = ${JSON.stringify(messageName)};
  const replyName = ${JSON.stringify(replyName)};
  const maxAttempts = ${Math.max(0, Number(attempts) || 20)};

  function isVisible(element) {
    if (!element || !element.getBoundingClientRect) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) {
      return false;
    }
    const style = content.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function isEditorEnabled(element) {
    let current = element;
    for (let depth = 0; current && depth < 6; depth++) {
      const contentEditable = String(current.getAttribute && current.getAttribute("contenteditable") || "").toLowerCase();
      if (
        current.disabled ||
        current.readOnly ||
        current.hasAttribute && (current.hasAttribute("readonly") || current.hasAttribute("inert")) ||
        contentEditable === "false" ||
        String(current.getAttribute && current.getAttribute("aria-disabled") || "").toLowerCase() === "true" ||
        String(current.getAttribute && current.getAttribute("data-disabled") || "").toLowerCase() === "true"
      ) {
        return false;
      }
      const root = current.getRootNode && current.getRootNode();
      current = current.parentElement || (root && root.host) || null;
    }
    return true;
  }

	  function normalizeEditor(element) {
	    if (!element) {
	      return null;
	    }
	    const tag = String(element.tagName || "").toLowerCase();
	    if (element.isContentEditable || tag === "textarea" || tag === "input") {
	      return element;
	    }
	    return querySelectorAllDeep(
	      element.shadowRoot || element,
	      "textarea, input[type='text'], input:not([type]), [contenteditable='true'], [role='textbox'][contenteditable='true']"
	    )[0] || null;
	  }

	  function querySelectorAllDeep(root, selector) {
	    const results = [];
	    const visit = (node) => {
	      if (!node || !node.querySelectorAll) {
	        return;
	      }
	      try {
	        for (const element of node.querySelectorAll(selector)) {
	          results.push(element);
	        }
	      }
	      catch (_) {}
	      try {
	        for (const element of node.querySelectorAll("*")) {
	          if (element.shadowRoot) {
	            visit(element.shadowRoot);
	          }
	        }
	      }
	      catch (_) {}
	    };
	    visit(root);
	    return results;
	  }

  function getEditorHint(element) {
    return [
      element.getAttribute("aria-label"),
      element.getAttribute("placeholder"),
      element.getAttribute("data-testid"),
      element.id,
      element.className
    ].map((value) => String(value || "")).join(" ").toLowerCase();
  }

  function scoreEditor(element) {
    const rect = element.getBoundingClientRect();
    const hint = getEditorHint(element);
    const tag = String(element.tagName || "").toLowerCase();
    let score = rect.top;
    if (rect.top > content.innerHeight * 0.45) {
      score += 1000;
    }
    if (rect.width > Math.min(360, content.innerWidth * 0.35)) {
      score += 150;
    }
    if (tag === "textarea" || tag === "input") {
      score += 300;
    }
    if (element.isContentEditable) {
      score += 260;
    }
    if (String(element.getAttribute("role") || "").toLowerCase() === "textbox") {
      score += 220;
    }
	    if (/chat|message|prompt|gemini|input|ask|textarea|editor|输入|发送/.test(hint)) {
	      score += 350;
	    }
    if (/search|filter|model|upload|上传/.test(hint)) {
      score -= 500;
    }
    return score;
  }

  function findEditor() {
    const doc = content.document;
    const selectors = [
	      "[data-testid='chat-input']",
	      "[data-testid*='chat-input']",
	      "[data-testid*='input']",
	      "[data-test-id*='input']",
	      "[id*='input']",
	      "[class*='input']",
	      "[class*='editor']",
	      "[class*='textarea']",
	      "[class*='ql-editor']",
	      "[aria-label*='Message']",
	      "[aria-label*='message']",
	      "[aria-label*='Ask']",
	      "[aria-label*='ask']",
	      "[aria-label*='Prompt']",
	      "[aria-label*='prompt']",
	      "[aria-label*='Gemini']",
	      "[aria-label*='Enter']",
	      "[aria-label*='输入']",
	      "[placeholder]",
	      "rich-textarea [contenteditable='true']",
	      ".ql-editor[contenteditable='true']",
	      "div.ProseMirror[contenteditable='true']",
      "div[role='textbox'][contenteditable='true']",
      "div[role='textbox']",
      "[role='textbox']",
      "[contenteditable]",
      "[contenteditable='true']",
      "textarea",
      "input[type='text']",
      "input:not([type])"
    ];
	    const candidates = [];
	    for (const selector of selectors) {
	      try {
	        for (const element of querySelectorAllDeep(doc, selector)) {
	          const editor = normalizeEditor(element);
	          if (editor && isVisible(editor) && isEditorEnabled(editor) && !candidates.includes(editor)) {
            candidates.push(editor);
          }
        }
      }
      catch (_) {}
    }
    candidates.sort((a, b) => scoreEditor(b) - scoreEditor(a));
    return candidates[0] || null;
  }

  function focusEditor(editor) {
    try {
      editor.scrollIntoView({ block: "center", inline: "nearest" });
    }
    catch (_) {}
    try {
      editor.focus({ preventScroll: true });
    }
    catch (_) {
      try {
        editor.focus();
      }
      catch (_) {}
    }
    if (editor.isContentEditable) {
      try {
        const range = editor.ownerDocument.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        const selection = content.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
      catch (_) {}
    }
  }

  ${this.getReaderComposerHelpers()}

  const target = ${JSON.stringify(target)};
  let lastEditor = null, stable = 0;
  function waitForEditor(attemptsLeft) {
    const blocked = target && composerBlocked(target);
    if (blocked && (blocked !== "disabled" || attemptsLeft <= 0)) {
      sendAsyncMessage(replyName, { ready: false, reason: blocked });
      return false;
    }
    const editor = target ? (!blocked && !uploadDisabled(target.site) && composerEditor(target)) : findEditor();
    // An editor can be replaced while the page restores a previous draft.
    stable = editor && editor === lastEditor ? stable + 1 : 0;
    lastEditor = editor;
    const required = target?.waitForMount ? (target.site === "claude" ? 3 : 2) : 0;
    if (editor && stable >= required) {
      if (!target) focusEditor(editor);
      sendAsyncMessage(replyName, { ready: true, stableMs: stable * 250 });
      return true;
    }
    if (attemptsLeft > 0) {
      content.setTimeout(() => waitForEditor(attemptsLeft - 1), 250);
      return true;
    }
    sendAsyncMessage(replyName, { ready: false });
    return false;
  }

  addMessageListener(messageName, function onMessage() {
    removeMessageListener(messageName, onMessage);
    waitForEditor(maxAttempts);
  });
})();
`;
  },

  getClaudeEditorFocusFrameScript(messageName, replyName = "", attempts = 12) {
    return `
(function() {
  const messageName = ${JSON.stringify(messageName)};
  const replyName = ${JSON.stringify(replyName)};
  const maxAttempts = ${Math.max(0, Number(attempts) || 12)};

  function isVisible(element) {
    if (!element || !element.getBoundingClientRect) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) {
      return false;
    }
    const style = content.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function querySelectorAllDeep(root, selector) {
    const results = [];
    const queue = [root];
    const visited = new Set();
    while (queue.length) {
      const current = queue.shift();
      if (!current || visited.has(current) || !current.querySelectorAll) {
        continue;
      }
      visited.add(current);
      try {
        for (const element of current.querySelectorAll(selector)) {
          results.push(element);
        }
      }
      catch (_) {}
      try {
        for (const element of current.querySelectorAll("*")) {
          if (element.shadowRoot) {
            queue.push(element.shadowRoot);
          }
        }
      }
      catch (_) {}
    }
    return results;
  }

  function isEditorEnabled(element) {
    let current = element;
    for (let depth = 0; current && depth < 6; depth++) {
      const contentEditable = String(current.getAttribute && current.getAttribute("contenteditable") || "").toLowerCase();
      if (
        current.disabled ||
        current.readOnly ||
        current.hasAttribute && (current.hasAttribute("readonly") || current.hasAttribute("inert")) ||
        contentEditable === "false" ||
        String(current.getAttribute && current.getAttribute("aria-disabled") || "").toLowerCase() === "true" ||
        String(current.getAttribute && current.getAttribute("data-disabled") || "").toLowerCase() === "true"
      ) {
        return false;
      }
      const root = current.getRootNode && current.getRootNode();
      current = current.parentElement || (root && root.host) || null;
    }
    return true;
  }

  function normalizeEditor(element) {
    if (!element) {
      return null;
    }
    const tag = String(element.tagName || "").toLowerCase();
    if (element.isContentEditable || tag === "textarea" || tag === "input") {
      return element;
    }
    return querySelectorAllDeep(
      element.shadowRoot || element,
      "textarea, input[type='text'], input:not([type]), [contenteditable='true'], [role='textbox'][contenteditable='true']"
    )[0] || null;
  }

  function getEditorHint(element) {
    return [
      element.getAttribute("aria-label"),
      element.getAttribute("placeholder"),
      element.getAttribute("data-testid"),
      element.id,
      element.className
    ].map((value) => String(value || "")).join(" ").toLowerCase();
  }

  function scoreEditor(element) {
    const rect = element.getBoundingClientRect();
    const hint = getEditorHint(element);
    const tag = String(element.tagName || "").toLowerCase();
    let score = rect.top;
    if (rect.top > content.innerHeight * 0.45) {
      score += 1000;
    }
    if (rect.width > Math.min(360, content.innerWidth * 0.35)) {
      score += 150;
    }
    if (tag === "textarea" || tag === "input") {
      score += 300;
    }
    if (element.isContentEditable) {
      score += 260;
    }
    if (String(element.getAttribute("role") || "").toLowerCase() === "textbox") {
      score += 220;
    }
    if (/chat|message|prompt|input|ask|textarea|editor|输入|发送/.test(hint)) {
      score += 350;
    }
    if (/search|filter|model|upload|上传/.test(hint)) {
      score -= 500;
    }
    return score;
  }

  function findEditor() {
    const doc = content.document;
    const selectors = [
      "[data-testid='chat-input'] .ProseMirror[contenteditable='true']",
      ".ProseMirror[contenteditable='true']",
      ".ql-editor[contenteditable='true']",
      "rich-textarea [contenteditable='true']",
      "[aria-label*='Gemini'][contenteditable='true']",
      "[data-testid='chat-input']",
      "[data-testid*='chat-input']",
      "[data-testid*='input']",
      "[id*='input']",
      "[class*='input']",
      "[class*='editor']",
      "[class*='textarea']",
      "[aria-label*='Message']",
      "[aria-label*='message']",
      "[aria-label*='Ask']",
      "[aria-label*='ask']",
      "[aria-label*='输入']",
      "[placeholder]",
      "div.ProseMirror[contenteditable='true']",
      "div[role='textbox'][contenteditable='true']",
      "div[role='textbox']",
      "[role='textbox']",
      "[contenteditable]",
      "[contenteditable='true']",
      "textarea",
      "input[type='text']",
      "input:not([type])"
    ];
    const candidates = [];
    for (const selector of selectors) {
      try {
        for (const element of querySelectorAllDeep(doc, selector)) {
          const editor = normalizeEditor(element);
          if (editor && isVisible(editor) && isEditorEnabled(editor) && !candidates.includes(editor)) {
            candidates.push(editor);
          }
        }
      }
      catch (_) {}
    }
    candidates.sort((a, b) => scoreEditor(b) - scoreEditor(a));
    return candidates[0] || null;
  }

  function getDeepActiveElement() {
    let active = content.document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active;
  }

  function hasEditorFocus(editor) {
    const active = getDeepActiveElement();
    return Boolean(active && (active === editor || editor.contains(active)));
  }

  function sendFocusResult(focused) {
    if (replyName) {
      sendAsyncMessage(replyName, { focused: Boolean(focused) });
    }
  }

  function focusEditor(attemptsLeft) {
    const editor = findEditor();
    if (editor) {
      try {
        editor.scrollIntoView({ block: "center", inline: "nearest" });
      }
      catch (_) {}
      try {
        editor.focus({ preventScroll: true });
      }
      catch (_) {
        try {
          editor.focus();
        }
        catch (_) {}
      }
      if (editor.isContentEditable) {
        try {
          const range = editor.ownerDocument.createRange();
          range.selectNodeContents(editor);
          range.collapse(false);
          const selection = content.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        }
        catch (_) {}
      }
      content.setTimeout(() => {
        if (hasEditorFocus(editor) && isEditorEnabled(editor)) {
          sendFocusResult(true);
          return;
        }
        if (attemptsLeft > 0) {
          focusEditor(attemptsLeft - 1);
          return;
        }
        sendFocusResult(false);
      }, 80);
      return true;
    }
    if (attemptsLeft > 0) {
      content.setTimeout(() => focusEditor(attemptsLeft - 1), 250);
      return true;
    }
    sendFocusResult(false);
    return false;
  }

  addMessageListener(messageName, function onMessage() {
    removeMessageListener(messageName, onMessage);
    focusEditor(maxAttempts);
  });
})();
`;
  },

  focusReaderPaneFrame(targetReader) {
    let readers = targetReader ? [targetReader] : this.getOpenReaders();
    for (let reader of readers) {
      try {
        let container = this.getReaderChromeWrapper(reader);
        let pane = container?.querySelector?.(".zai-reader-ai-pane");
        if (!pane) {
          pane = (reader?._window?.document || reader?._iframe?.ownerDocument)?.getElementById?.(this.getReaderPaneID(reader));
        }
        if (!pane || pane.hidden || pane.getAttribute("hidden") === "true") {
          continue;
        }
        let frame = this.getReaderPaneWebView(pane);
        if (!frame) {
          continue;
        }
        try {
          frame.docShellIsActive = true;
        }
        catch (_) {}
        try {
          Services.focus?.setFocus?.(frame, Services.focus.FLAG_BYMOUSE);
        }
        catch (_) {}
        try {
          frame.ownerDocument?.commandDispatcher?.advanceFocusIntoSubtree?.(frame);
        }
        catch (_) {}
        try {
          frame.ownerGlobal?.focus?.();
        }
        catch (_) {}
        frame.focus();
        try {
          frame.contentWindow?.focus?.();
        }
        catch (_) {}
        return true;
      }
      catch (_) {}
    }
    return false;
  },

  clearPasteTimers() {
    this.cancelWindowsChatGPTTransfer();
    for (let timer of this.pasteTimers) {
      try {
        timer.cancel();
      }
      catch (_) {}
    }
    this.pasteTimers = [];
  },

  pasteIntoBrowser(aiURL, options = {}) {
    try {
      if (this.isWindows() && options.transferMode === "file" && this.isChatGPTWebURL(aiURL)) {
        return this.pastePDFIntoWindowsChatGPT(aiURL, options);
      }
      this.pasteWithOptions(aiURL, false, options);
    }
    catch (error) {
      this.log("pasteIntoBrowser failed: " + (error.stack || error.message || String(error)));
    }
  },

  isChatGPTWebURL(value) {
    try {
      let url = new URL(value);
      return url.protocol === "https:" && ["chatgpt.com", "www.chatgpt.com", "chat.openai.com"].includes(url.hostname);
    }
    catch (_) {
      return false;
    }
  },

  cancelWindowsChatGPTTransfer() {
    let job = this.windowsChatGPTTransfer;
    this.windowsChatGPTTransfer = null;
    job?.process?.kill().catch(error => this.log("Stopping Windows paste helper: " + error));
  },

  async pastePDFIntoWindowsChatGPT(aiURL, { pdfPath, prompt, useCurrentConversation = false }) {
    this.cancelWindowsChatGPTTransfer();
    let job = {};
    this.windowsChatGPTTransfer = job;
    try {
      // Keep a native file drop available for manual paste if the page never becomes ready.
      this.copyPDFFileToZoteroClipboard(pdfPath);
      let resourceURI = Services.io.newURI(this.rootURI + "scripts/paste-chatgpt-windows.ps1");
      let channel = Services.io.newChannelFromURI(resourceURI, null,
        Services.scriptSecurityManager.getSystemPrincipal(), null,
        Ci.nsILoadInfo.SEC_ALLOW_CROSS_ORIGIN_SEC_CONTEXT_IS_NULL, Ci.nsIContentPolicy.TYPE_OTHER);
      let script = await Zotero.File.getContentsAsync(channel, "UTF-8");
      let Subprocess;
      try {
        ({ Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs"));
      }
      catch (_) {
        ({ Subprocess } = ChromeUtils.import("resource://gre/modules/Subprocess.jsm"));
      }
      if (this.windowsChatGPTTransfer !== job) return;
      job.process = await Subprocess.call({
        command: this.getWindowsPowerShellExecutable().path,
        arguments: ["-NoProfile", "-NonInteractive", "-STA", "-WindowStyle", "Hidden",
          "-EncodedCommand", this.encodePowerShellCommand(script)]
      });
      if (this.windowsChatGPTTransfer !== job) {
        await job.process.kill();
        return;
      }
      // Pass user data through stdin, including long prompts and non-ASCII filenames.
      await job.process.stdin.write(JSON.stringify({ aiURL, pdfPath, prompt, useCurrentConversation }));
      await job.process.stdin.close();
      let { exitCode } = await job.process.wait();
      if (exitCode === 0 || this.windowsChatGPTTransfer !== job) return;
      let messages = {
        2: "未找到可输入的 ChatGPT 对话框。请打开目标对话并登录，然后在输入框按 Ctrl+V 粘贴 PDF。",
        3: "未能确认 ChatGPT 已显示 PDF 附件。请先检查输入框旁的附件，缺少时按 Ctrl+V 粘贴 PDF。",
        4: "目标页面、输入焦点或剪贴板已改变，自动粘贴已停止。请检查附件后再试。",
        5: "ChatGPT 已显示 PDF 附件。请在目标对话中补充提示词。"
      };
      throw new Error(messages[exitCode] || "无法自动附加 PDF。请在 ChatGPT 输入框中按 Ctrl+V 手动粘贴。");
    }
    catch (error) {
      if (this.windowsChatGPTTransfer === job) {
        this.log("Windows ChatGPT PDF transfer: " + error);
        this.showError(this.getActiveWindow(), error);
      }
    }
    finally {
      if (this.windowsChatGPTTransfer === job) {
        this.cancelWindowsChatGPTTransfer();
      }
    }
  },

  pasteWithOptions(aiURL, allowZotero, options = {}) {
    let profile = this.getPasteProfile(aiURL, options);
    let useAsyncExternalPaste = options.transferMode === "file" && !allowZotero && !options.readerPaneReader;
    let focusBeforePaste = () => {
      if (options.readerPaneReader) {
        this.focusReaderPaneFrame(options.readerPaneReader);
        this.focusClaudeEditorInReaderPane(options.readerPaneReader);
      }
    };
    let pasteNow = (wait = true, onComplete = null) => {
      focusBeforePaste();
      return this.runPasteKeystroke(aiURL, allowZotero, wait, onComplete);
    };

    if (options.transferMode === "file" && options.pdfPath) {
      let fileAttempts = Math.max(1, Number(profile.filePasteAttempts) || 1);
      let retryDelay = Math.max(500, Number(profile.filePasteRetryDelay) || 1200);
      let fileDelay = Math.max(0, Number(profile.filePasteDelay) || 0);
      let promptDelay = Math.max(300, Number(profile.promptPasteDelay) || 1600);
      let afterFilePaste = (attempt, pasted) => {
        if (!pasted) {
          this.log("External PDF paste did not complete; prompt paste skipped to avoid text-only state");
          return;
        }
        if (attempt + 1 < fileAttempts) {
          this.schedulePasteTimer(() => pasteFile(attempt + 1), retryDelay);
          return;
        }

        let timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
        let callback = () => {
          try {
            if (options.prompt) {
              let useLegacyReaderPanePaste =
                options.readerPaneReader &&
                this.shouldUseLegacyReaderPanePaste(options.readerPaneReader, options);
              let pastePrompt = () => {
                if (useLegacyReaderPanePaste) {
                  this.pasteTextClipboardIntoLegacyReaderPane(options.readerPaneReader, options.prompt, 300);
                  return;
                }
                if (options.readerPaneReader && this.isGeminiURL(aiURL)) {
                  this.pasteTextIntoReaderPaneEditorOrClipboard(options.readerPaneReader, options.prompt, 300);
                  return;
                }
                this.copyToClipboard(options.prompt);
                pasteNow(false);
              };
              if (options.readerPaneReader && options.pdfPath) {
                let waitForAttachment = useLegacyReaderPanePaste
                  ? this.pastePromptAfterLegacyReaderPanePDFAttachment
                  : this.pastePromptAfterReaderPanePDFAttachment;
                waitForAttachment.call(
                  this,
                  options.readerPaneReader,
                  options.pdfPath,
                  pastePrompt,
                  this.isGeminiURL(aiURL) ? 2000 : 2500,
                  this.isGeminiURL(aiURL) ? 3000 : 6000
                );
              }
              else {
                pastePrompt();
              }
            }
          }
          finally {
            this.pasteTimers = this.pasteTimers.filter((candidate) => candidate !== timer);
          }
        };
        timer.initWithCallback(callback, promptDelay, Ci.nsITimer.TYPE_ONE_SHOT);
        this.pasteTimers.push(timer);
      };

      let pasteFile = (attempt) => {
        if (useAsyncExternalPaste) {
          this.pastePDFFileIntoBrowserAsync(aiURL, options.pdfPath, (pasted) => afterFilePaste(attempt, pasted));
          return;
        }
        if (options.readerPaneReader) {
          Promise.resolve(
            !options.forceNewConversation
              ? this.isReaderPanePDFAlreadyAttached(options.readerPaneReader, options.pdfPath, 900)
              : false
          )
            .then((alreadyAttached) => {
              if (alreadyAttached) {
                this.log("Reader pane already has this PDF attached; skipping duplicate PDF paste");
                afterFilePaste(attempt, true);
                return;
              }
              this.pastePDFFileClipboardIntoFocusedReaderPaneNow(
                options.readerPaneReader,
                options.pdfPath,
                (pasted) => afterFilePaste(attempt, pasted)
              );
            })
            .catch((error) => {
              this.log("Reader pane duplicate PDF check failed: " + (error.stack || error.message || String(error)));
              this.pastePDFFileClipboardIntoFocusedReaderPaneNow(
                options.readerPaneReader,
                options.pdfPath,
                (pasted) => afterFilePaste(attempt, pasted)
              );
            });
          return;
        }
        this.copyPDFFileToClipboard(options.pdfPath);
        afterFilePaste(attempt, pasteNow(true));
      };

      if (fileDelay > 0) {
        this.schedulePasteTimer(() => pasteFile(0), fileDelay);
      }
      else {
        pasteFile(0);
      }
      return;
    }
    if (!options.prompt) {
      this.log("No prompt available for non-file transfer; paste skipped");
      return;
    }
    this.copyToClipboard(options.prompt);
    pasteNow(false);
  },

  schedulePasteTimer(callback, delay) {
    let timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    timer.initWithCallback(() => {
      try {
        callback();
      }
      finally {
        this.pasteTimers = this.pasteTimers.filter((candidate) => candidate !== timer);
      }
    }, Math.max(0, delay), Ci.nsITimer.TYPE_ONE_SHOT);
    this.pasteTimers.push(timer);
    return timer;
  },

  getPasteProfile(aiURL, options = {}) {
    let profile = {
      filePasteDelay: 0,
      filePasteAttempts: 1,
      filePasteRetryDelay: 1200,
      promptPasteDelay: options.readerPaneReader ? 500 : 1600
    };

    if (this.isChatGLMURL(aiURL)) {
      profile.filePasteDelay = 1000;
      profile.promptPasteDelay = options.readerPaneReader ? 600 : 2600;
    }
    return profile;
  },

  isGeminiURL(aiURL) {
    try {
      let host = new URL(String(aiURL || "")).hostname;
      return host === "gemini.google.com" || host.endsWith(".gemini.google.com");
    }
    catch (_) {
      return false;
    }
  },

  isDeepSeekURL(aiURL) {
    try {
      let host = new URL(String(aiURL || "")).hostname;
      return host === "chat.deepseek.com" || host.endsWith(".chat.deepseek.com");
    }
    catch (_) {
      return false;
    }
  },

  isChatGLMURL(aiURL) {
    try {
      let host = new URL(String(aiURL || "")).hostname;
      return host === "chatglm.cn" || host.endsWith(".chatglm.cn");
    }
    catch (_) {
      return false;
    }
  },

  isChatGLMNonConversationURL(currentURL, aiURL) {
    if (!this.isChatGLMURL(aiURL)) {
      return false;
    }
    try {
      let current = currentURL instanceof URL ? currentURL : new URL(String(currentURL || ""));
      let path = current.pathname.replace(/\/+$/, "") || "/";
      if (this.hasChatGLMConversationMarker(current)) {
        return false;
      }
      if (path === "/" || path === "/new" || path === "/main") {
        return true;
      }
      if (/^\/main\/(?:alltoolsdetail|toolsdetail|agent|agents|explore|search|discover)(?:\/|$)/i.test(path)) {
        return true;
      }
      return false;
    }
    catch (_) {
      return false;
    }
  },

  hasChatGLMConversationMarker(url) {
    try {
      let current = url instanceof URL ? url : new URL(String(url || ""));
      let conversationKeys = [
        "cid",
        "conversationId",
        "conversation_id",
        "chatId",
        "chat_id",
        "sessionId",
        "session_id",
        "threadId",
        "thread_id"
      ];
      for (let key of conversationKeys) {
        let value = current.searchParams.get(key);
        if (value && String(value).trim().length >= 6) {
          return true;
        }
      }
      let hash = String(current.hash || "").replace(/^#/, "");
      if (/(?:cid|conversation|chat|session|thread)(?:=|\/)[A-Za-z0-9_-]{6,}/i.test(hash)) {
        return true;
      }
      return false;
    }
    catch (_) {
      return false;
    }
  },

  shouldStartFreshReaderConversation(aiURL) {
    return this.isChatGLMURL(aiURL);
  },

  isRetiredQwenURL(aiURL) {
    try {
      let host = new URL(String(aiURL || "")).hostname;
      return host === "chat.qwen.ai" || host.endsWith(".chat.qwen.ai");
    }
    catch (_) {
      return false;
    }
  },

  copyPDFFileToClipboard(pdfPath) {
    if (this.copyPDFFileToSystemClipboard(pdfPath)) {
      return;
    }
    this.copyPDFFileToZoteroClipboard(pdfPath);
  },

  copyPDFFileToClipboardAsync(pdfPath, onComplete = null) {
    this.copyPDFFileToSystemClipboardAsync(pdfPath, (ok) => {
      let copied = Boolean(ok);
      if (!copied) {
        try {
          this.copyPDFFileToZoteroClipboard(pdfPath);
          copied = true;
        }
        catch (error) {
          this.log("copyPDFFileToClipboardAsync fallback failed: " + (error.stack || error.message || String(error)));
        }
      }
      if (onComplete) {
        try {
          onComplete(copied);
        }
        catch (error) {
          this.log("copyPDFFileToClipboardAsync callback failed: " + (error.stack || error.message || String(error)));
        }
      }
    });
  },

  copyPDFFileToSystemClipboard(pdfPath) {
    try {
      if (this.isWindows()) {
        return this.runPowerShell(this.getSetFileClipboardPowerShell(pdfPath), true);
      }
      if (!this.isMac()) {
        return false;
      }
      return this.runAppleScript(this.getSetFileClipboardAppleScript(pdfPath), true);
    }
    catch (error) {
      this.log("copyPDFFileToSystemClipboard failed: " + (error.stack || error.message || String(error)));
      return false;
    }
  },

  copyPDFFileToSystemClipboardAsync(pdfPath, onComplete = null) {
    try {
      if (this.isWindows()) {
        return this.runPowerShellAsync(this.getSetFileClipboardPowerShell(pdfPath), onComplete);
      }
      if (!this.isMac()) {
        if (onComplete) {
          onComplete(false);
        }
        return false;
      }
      return this.runAppleScriptAsync(this.getSetFileClipboardAppleScript(pdfPath), onComplete);
    }
    catch (error) {
      this.log("copyPDFFileToSystemClipboardAsync failed: " + (error.stack || error.message || String(error)));
      if (onComplete) {
        try {
          onComplete(false);
        }
        catch (_) {}
      }
      return false;
    }
  },

  pastePDFFileIntoBrowserAsync(aiURL, pdfPath, onComplete = null) {
    try {
      if (this.isWindows()) {
        return this.runPowerShellAsync(
          this.getSetFileClipboardPowerShell(pdfPath).concat(this.getPastePowerShell(aiURL, false)),
          onComplete
        );
      }
      if (!this.isMac()) {
        if (onComplete) {
          onComplete(false);
        }
        return false;
      }
      return this.runAppleScriptAsync(
        this.getSetFileClipboardAppleScript(pdfPath).concat(this.getPasteAppleScript(aiURL, false)),
        onComplete
      );
    }
    catch (error) {
      this.log("pastePDFFileIntoBrowserAsync failed: " + (error.stack || error.message || String(error)));
      if (onComplete) {
        try {
          onComplete(false);
        }
        catch (_) {}
      }
      return false;
    }
  },

  activateReaderPaneWebView(webView) {
    if (!webView) {
      return false;
    }
    try {
      webView.docShellIsActive = true;
    }
    catch (_) {}
    try {
      webView.setAttribute("tabindex", "0");
    }
    catch (_) {}
    try {
      webView.style.setProperty("pointer-events", "auto", "important");
    }
    catch (_) {}
    try {
      webView.focus();
    }
    catch (_) {}
    return true;
  },

  runPasteKeystroke(aiURL, allowZotero, wait = false, onComplete = null) {
    if (this.isWindows()) {
      let script = this.getPastePowerShell(aiURL, allowZotero);
      if (onComplete) {
        return this.runPowerShellAsync(script, onComplete);
      }
      return this.runPowerShell(script, wait);
    }

    if (this.isMac()) {
      let script = this.getPasteAppleScript(aiURL, allowZotero);
      if (onComplete) {
        return this.runAppleScriptAsync(script, onComplete);
      }
      return this.runAppleScript(script, wait);
    }

    if (onComplete) {
      onComplete(false);
    }
    return false;
  },

  copyPDFFileToZoteroClipboard(pdfPath) {
    let file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    file.initWithPath(pdfPath);
    if (!file.exists()) {
      throw new Error("The PDF file does not exist: " + pdfPath);
    }

    let transferable = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
    if (typeof transferable.init === "function") {
      transferable.init(null);
    }
    transferable.addDataFlavor("application/x-moz-file");
    try {
      transferable.setTransferData("application/x-moz-file", file);
    }
    catch (_) {
      transferable.setTransferData("application/x-moz-file", file, 0);
    }
    Services.clipboard.setData(transferable, null, Services.clipboard.kGlobalClipboard);
  },

  getSetFileClipboardAppleScript(pdfPath) {
    return [
      "use framework \"AppKit\"",
      "use scripting additions",
      "set pdfPath to " + this.appleScriptQuote(pdfPath),
      "set pdfURL to current application's NSURL's fileURLWithPath:pdfPath",
      "set pasteboard to current application's NSPasteboard's generalPasteboard()",
      "pasteboard's clearContents()",
      "if not (pasteboard's writeObjects:{pdfURL}) then error \"Could not place PDF file on clipboard\"",
      "set fileURLString to (pdfURL's absoluteString()) as text",
      "pasteboard's setString:fileURLString forType:(current application's NSPasteboardTypeFileURL)",
      "pasteboard's setString:fileURLString forType:\"public.file-url\"",
      "try",
      "pasteboard's setString:fileURLString forType:\"NSURLPboardType\"",
      "end try",
      "try",
      "pasteboard's setPropertyList:{pdfPath} forType:\"NSFilenamesPboardType\"",
      "end try"
    ];
  },

  getPasteAppleScript(aiURL, allowZotero) {
    void aiURL;
    if (allowZotero) {
      return [
        "tell application \"System Events\"",
        "keystroke \"v\" using command down",
        "end tell"
      ];
    }
    return [
      "tell application \"System Events\"",
      "set didPaste to false",
      "set browserNames to {\"Google Chrome\", \"Safari\", \"Microsoft Edge\", \"Brave Browser\", \"Arc\", \"Dia\", \"Firefox\", \"Orion\", \"ChatGPT\", \"ChatGPT Atlas\"}",
      "repeat with i from 1 to 80",
      "set frontApp to name of first application process whose frontmost is true",
      "if frontApp is not \"Zotero\" and frontApp is not \"osascript\" then",
      "if (browserNames contains frontApp) or i > 20 then",
      "delay 0.35",
      "keystroke \"v\" using command down",
      "set didPaste to true",
      "exit repeat",
      "end if",
      "end if",
      "delay 0.2",
      "end repeat",
      "if didPaste is false then error \"Target browser did not become frontmost\"",
      "end tell"
    ];
  },

  getSetFileClipboardPowerShell(pdfPath) {
    return [
      "$ErrorActionPreference = 'Stop'",
      "Add-Type -AssemblyName System.Windows.Forms",
      "$pdfPath = " + this.powerShellQuote(pdfPath),
      "if (-not [System.IO.File]::Exists($pdfPath)) { throw ('The PDF file does not exist: ' + $pdfPath) }",
      "$files = New-Object System.Collections.Specialized.StringCollection",
      "[void]$files.Add($pdfPath)",
      "$lastError = $null",
      "for ($i = 0; $i -lt 10; $i++) {",
      "  try {",
      "    [System.Windows.Forms.Clipboard]::Clear()",
      "    [System.Windows.Forms.Clipboard]::SetFileDropList($files)",
      "    $lastError = $null",
      "    break",
      "  }",
      "  catch {",
      "    $lastError = $_",
      "    Start-Sleep -Milliseconds 120",
      "  }",
      "}",
      "if ($lastError) { throw $lastError }"
    ];
  },

  getPastePowerShell(aiURL, allowZotero) {
    void aiURL;
    let lines = [
      "$ErrorActionPreference = 'Stop'",
      "Add-Type -AssemblyName System.Windows.Forms"
    ];

    if (allowZotero) {
      return lines.concat([
        "Start-Sleep -Milliseconds 30",
        "[System.Windows.Forms.SendKeys]::SendWait('^v')"
      ]);
    }

    return lines.concat([
      "Add-Type -TypeDefinition @\"",
      "using System;",
      "using System.Runtime.InteropServices;",
      "public static class ZoteroAIReadingWin32 {",
      "  [DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow();",
      "  [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);",
      "}",
      "\"@",
      "function Get-ForegroundProcessName {",
      "  $handle = [ZoteroAIReadingWin32]::GetForegroundWindow()",
      "  if ($handle -eq [IntPtr]::Zero) { return '' }",
      "  [uint32]$processId = 0",
      "  [void][ZoteroAIReadingWin32]::GetWindowThreadProcessId($handle, [ref]$processId)",
      "  if ($processId -eq 0) { return '' }",
      "  try { return (Get-Process -Id $processId -ErrorAction Stop).ProcessName } catch { return '' }",
      "}",
      "$skipProcesses = @('zotero', 'powershell', 'pwsh', 'windowsterminal', 'openconsole')",
      "$browserProcesses = @('chrome', 'msedge', 'firefox', 'brave', 'bravebrowser', 'arc', 'dia', 'chatgpt', 'msedgewebview2')",
      "for ($i = 1; $i -le 80; $i++) {",
      "  $frontProcess = [string](Get-ForegroundProcessName)",
      "  $frontProcess = $frontProcess.ToLowerInvariant()",
      "  if ($frontProcess -and ($skipProcesses -notcontains $frontProcess)) {",
      "    if (($browserProcesses -contains $frontProcess) -or $i -gt 20) {",
      "      Start-Sleep -Milliseconds 350",
      "      [System.Windows.Forms.SendKeys]::SendWait('^v')",
      "      exit 0",
      "    }",
      "  }",
      "  Start-Sleep -Milliseconds 200",
      "}",
      "throw 'Target browser did not become frontmost'"
    ]);
  },

  runAppleScript(lines, wait = false) {
    let executable = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    executable.initWithPath("/usr/bin/osascript");
    let process = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
    process.init(executable);

    let args = [];
    for (let line of lines) {
      args.push("-e", line);
    }
    process.run(Boolean(wait), args, args.length);
    if (wait) {
      return process.exitValue === 0;
    }
    return true;
  },

  runAppleScriptAsync(lines, onComplete = null) {
    try {
      let executable = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      executable.initWithPath("/usr/bin/osascript");
      let process = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
      process.init(executable);

      let args = [];
      for (let line of lines) {
        args.push("-e", line);
      }
      let observer = {
        observe: () => {
          let ok = false;
          try {
            ok = process.exitValue === 0;
          }
          catch (_) {}
          if (onComplete) {
            try {
              onComplete(ok);
            }
            catch (error) {
              this.log("runAppleScriptAsync callback failed: " + (error.stack || error.message || String(error)));
            }
          }
        }
      };
      process.runAsync(args, args.length, observer, false);
      return true;
    }
    catch (error) {
      this.log("runAppleScriptAsync failed: " + (error.stack || error.message || String(error)));
      if (onComplete) {
        try {
          onComplete(false);
        }
        catch (_) {}
      }
      return false;
    }
  },

  getWindowsPowerShellExecutable() {
    let candidates = [];
    try {
      let windowsDir = Services.dirsvc.get("WinD", Ci.nsIFile);
      candidates.push(this.appendPathParts(windowsDir, ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"]));
      candidates.push(this.appendPathParts(windowsDir, ["Sysnative", "WindowsPowerShell", "v1.0", "powershell.exe"]));
    }
    catch (_) {}

    let windir = this.createLocalFile(this.getEnvironmentVariable("WINDIR"));
    if (windir) {
      candidates.push(this.appendPathParts(windir, ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"]));
      candidates.push(this.appendPathParts(windir, ["Sysnative", "WindowsPowerShell", "v1.0", "powershell.exe"]));
    }

    for (let executable of candidates) {
      try {
        if (executable?.exists?.() && executable.isFile()) {
          return executable;
        }
      }
      catch (_) {}
    }

    throw new Error("Windows PowerShell was not found");
  },

  getWindowsScriptHostExecutable() {
    let candidates = [];
    try {
      let windowsDir = Services.dirsvc.get("WinD", Ci.nsIFile);
      candidates.push(this.appendPathParts(windowsDir, ["System32", "wscript.exe"]));
      candidates.push(this.appendPathParts(windowsDir, ["Sysnative", "wscript.exe"]));
    }
    catch (_) {}

    let windir = this.createLocalFile(this.getEnvironmentVariable("WINDIR"));
    if (windir) {
      candidates.push(this.appendPathParts(windir, ["System32", "wscript.exe"]));
      candidates.push(this.appendPathParts(windir, ["Sysnative", "wscript.exe"]));
    }

    for (let executable of candidates) {
      try {
        if (executable?.exists?.() && executable.isFile()) {
          return executable;
        }
      }
      catch (_) {}
    }

    throw new Error("Windows Script Host was not found");
  },

  getPowerShellCommandLine(lines) {
    let executable = this.getWindowsPowerShellExecutable();
    let args = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-STA",
      "-WindowStyle",
      "Hidden",
      "-EncodedCommand",
      this.encodePowerShellCommand(lines.join("\r\n"))
    ];
    return [this.windowsCommandQuote(executable.path)]
      .concat(args.map((arg) => this.windowsCommandQuote(arg)))
      .join(" ");
  },

  createHiddenPowerShellVBS(lines, waitForPowerShell) {
    let scriptFile = this.getTempFileWithExtension("zotero-ai-reading-ps", ".vbs");
    let command = this.getPowerShellCommandLine(lines);
    let script = [
      "Option Explicit",
      "Dim shell, fso, command, exitCode",
      "command = " + this.vbScriptQuote(command),
      "Set shell = CreateObject(\"WScript.Shell\")",
      waitForPowerShell
        ? "exitCode = shell.Run(command, 0, True)"
        : "exitCode = 0: shell.Run command, 0, False",
      "On Error Resume Next",
      "Set fso = CreateObject(\"Scripting.FileSystemObject\")",
      "fso.DeleteFile WScript.ScriptFullName, True",
      "WScript.Quit exitCode"
    ].join("\r\n");
    this.writeTextFile(scriptFile, script);
    return scriptFile;
  },

  runPowerShell(lines, wait = false) {
    let executable = this.getWindowsScriptHostExecutable();
    let scriptFile = this.createHiddenPowerShellVBS(lines, Boolean(wait));
    let process = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
    process.init(executable);

    let args = ["//B", "//Nologo", scriptFile.path];
    process.run(Boolean(wait), args, args.length);
    if (wait) {
      try {
        if (scriptFile.exists()) {
          scriptFile.remove(false);
        }
      }
      catch (_) {}
      return process.exitValue === 0;
    }
    return true;
  },

  runPowerShellAsync(lines, onComplete = null) {
    try {
      let executable = this.getWindowsScriptHostExecutable();
      let scriptFile = this.createHiddenPowerShellVBS(lines, true);
      let process = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
      process.init(executable);

      let args = ["//B", "//Nologo", scriptFile.path];
      let observer = {
        observe: () => {
          let ok = false;
          try {
            ok = process.exitValue === 0;
          }
          catch (_) {}
          try {
            if (scriptFile.exists()) {
              scriptFile.remove(false);
            }
          }
          catch (_) {}
          if (onComplete) {
            try {
              onComplete(ok);
            }
            catch (error) {
              this.log("runPowerShellAsync callback failed: " + (error.stack || error.message || String(error)));
            }
          }
        }
      };
      process.runAsync(args, args.length, observer, false);
      return true;
    }
    catch (error) {
      this.log("runPowerShellAsync failed: " + (error.stack || error.message || String(error)));
      if (onComplete) {
        try {
          onComplete(false);
        }
        catch (_) {}
      }
      return false;
    }
  },

  copyToClipboard(text) {
    Cc["@mozilla.org/widget/clipboardhelper;1"]
      .getService(Ci.nsIClipboardHelper)
      .copyString(text);
  },

  encodePowerShellCommand(script) {
    let bytes = "";
    let text = String(script || "");
    for (let i = 0; i < text.length; i++) {
      let code = text.charCodeAt(i);
      bytes += String.fromCharCode(code & 0xff, (code >> 8) & 0xff);
    }
    return btoa(bytes);
  },

  powerShellQuote(value) {
    return "'" + String(value || "").replace(/'/g, "''") + "'";
  },

  windowsCommandQuote(value) {
    return "\"" + String(value || "").replace(/"/g, "\\\"") + "\"";
  },

  vbScriptQuote(value) {
    return "\"" + String(value || "").replace(/"/g, "\"\"") + "\"";
  },

  appleScriptQuote(value) {
    return "\"" + String(value || "").replace(/\\/g, "\\\\").replace(/"/g, "\\\"") + "\"";
  },

  revealFile(path) {
    try {
      let file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      file.initWithPath(path);
      if (!file.exists()) {
        throw new Error("File does not exist: " + path);
      }
      file.reveal();
      return true;
    }
    catch (error) {
      this.log("revealFile failed: " + (error.stack || error.message || String(error)));
    }

    try {
      let file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      file.initWithPath(path);
      if (file.parent?.exists()) {
        file.parent.launch();
        return true;
      }
    }
    catch (error) {
      this.log("revealFile fallback failed: " + (error.stack || error.message || String(error)));
    }

    return false;
  },

  getPref(name) {
    let value = Zotero.Prefs.get(this.PREF_PREFIX + name, true);
    if (value === undefined || value === null || value === "") {
      return this.DEFAULTS[name];
    }
    return value;
  },

  getAIURL() {
    let preset = String(this.getPref("aiPreset") || this.DEFAULTS.aiPreset);
    if (preset !== "custom" && this.AI_PRESET_URLS[preset]) {
      return this.AI_PRESET_URLS[preset];
    }
    return String(this.getPref("aiURL") || this.DEFAULTS.aiURL).trim();
  },

  getPresetForAIURL(aiURL) {
    let candidate = null;
    try {
      candidate = new URL(String(aiURL || ""));
    }
    catch (_) {}

    for (let [preset, url] of Object.entries(this.AI_PRESET_URLS)) {
      if (this.isSameURL(aiURL, url)) {
        return preset;
      }
      if (candidate) {
        try {
          let presetURL = new URL(url);
          let path = candidate.pathname.replace(/\/+$/, "") || "/";
          if (candidate.origin === presetURL.origin && (path === "/" || path === "/new")) {
            return preset;
          }
        }
        catch (_) {}
      }
    }
    return "custom";
  },

  getTransferMode() {
    let mode = this.getPref("transferMode");
    if (mode === "hybrid") {
      Zotero.Prefs.set(this.PREF_PREFIX + "transferMode", "text", true);
      return "text";
    }
    if (mode === "public-url") {
      Zotero.Prefs.set(this.PREF_PREFIX + "transferMode", "file", true);
      return "file";
    }
    if (mode !== "gdrive" && mode !== "file" && mode !== "text") {
      Zotero.Prefs.set(this.PREF_PREFIX + "transferMode", "file", true);
      return "file";
    }
    return mode;
  },

  getBoolPref(name) {
    return Boolean(this.getPref(name));
  },

  getIntPref(name) {
    let value = Number.parseInt(this.getPref(name), 10);
    return Number.isFinite(value) && value > 0 ? value : this.DEFAULTS[name];
  },

  alert(window, title, message) {
    Services.prompt.alert(window, title, message);
  },

  showError(window, error) {
    try {
      let message = error?.message || String(error || "Unknown error");
      this.alert(window || this.getActiveWindow(), "Zotero AI Reading", message);
    }
    catch (_) {}
  }
};
