// Run with node --test tests/reader-pdf.test.js. No network, system clipboard or Zotero profile.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const pluginSource = fs.readFileSync(path.join(root, "zotero-ai-reading.js"), "utf8");
// Packaged frame scripts may be decoded as legacy text by Zotero's message manager.
const frameSource = fs.readFileSync(path.join(root, "reader-pdf-frame.js"), "latin1");
const fileName = "zotero-ai-reading-1-ABCD1234.pdf";

function fixture(provider, config = {}) {
  let now = 0;
  const events = [];
  const delay = async ms => { now += ms; config.tick?.(now, env); };
  const sandbox = { URL, Date: { now: () => now }, Zotero: { Promise: { delay }, debug() {} } };
  vm.runInNewContext(pluginSource, sandbox);
  const plugin = sandbox.ZoteroAIReading;
  const aiURL = plugin.AI_PRESET_URLS[provider];
  const options = { aiURL, pdfPath: "/test/" + fileName, prompt: "Read this paper.", transferMode: "file" };
  const reader = { tabID: "tab", _item: { id: 12 }, _window: {
    setTimeout, clearTimeout, Zotero_Tabs: { selectedID: "tab" },
    File: { async createFromFileName() { return { name: fileName }; } }
  } };
  const listeners = new Map();
  const parent = new Map();
  const frame = {
    currentURI: { spec: aiURL }, isConnected: true,
    focus() { env.focusCalls = (env.focusCalls || 0) + 1; },
    messageManager: {
      loadFrameScript(url) {
        assert.ok(url.endsWith("reader-pdf-frame.js"));
        vm.runInNewContext(frameSource, child);
      },
      addMessageListener(name, fn) { parent.set(name, fn); },
      removeMessageListener(name) { parent.delete(name); },
      sendAsyncMessage(name, data) {
        config.beforeCommand?.(data.action, env);
        listeners.get(name)({ data });
      }
    }
  };
  const env = { plugin, frame, options, events, reader, parent, time: () => now, attached: config.attached };
  const element = (attrs = {}) => ({
    closest: () => null, matches: () => false, getAttribute: name => attrs[name] ?? null,
    getBoundingClientRect: () => ({ width: 120, height: 40 }),
    ...attrs
  });
  const editor = element({
    isContentEditable: true, className: { claude: "ProseMirror", gemini: "ql-editor" }[provider],
    id: provider === "chatgpt" ? "prompt-textarea" : "", textContent: config.draft || "",
    getRootNode: () => doc, focus() { doc.activeElement = this; }
  });
  const search = element({ localName: "textarea", "aria-label": "Search chats" });
  env.cards = (config.cards || []).map(name => element({
    "aria-label": "Remove " + name,
    click() {
      events.push(["remove", now, name]);
      if (!config.stuck) env.cards = env.cards.filter(card => card !== this);
    }
  }));
  env.fileEvents = [];
  const input = element({
    accept: ".doc, application/pdf",
    mozSetFileArray(files) { this.files = files; },
    dispatchEvent(event) {
      env.fileEvents.push(event.type);
      if (event.type !== "change") return;
      events.push(["upload", now, this.files[0].name]);
      env.started = now;
      if (!config.ignore && !config.busy && !config.reject && !config.cardDelay) env.attached = fileName;
    }
  });
  const image = element({ accept: "image/*", mozSetFileArray() { events.push(["wrong-input"]); } });
  const doc = {
    readyState: "complete",
    location: new URL(aiURL),
    querySelectorAll(selector) {
      if (selector.includes("#prompt-textarea")) return now < (config.readyAt || 0) ? [search] : [search, env.editor || editor];
      if (selector.startsWith("button[aria-label]") && selector.includes("[role='button']")) {
        return now < (config.restoreAt || 0) ? [] : env.cards;
      }
      if (selector.startsWith("button[aria-label]")) return config.unknownLocale ? [] :
        [element({ "aria-label": config.toolsLabel || (provider === "chatgpt" ? "Add files and more" : "上传和工具"),
          disabled: now < (config.toolsAt || 0), "aria-disabled": String(now < (config.ariaDisabledUntil || 0)) })];
      if (selector === "input[type='file']") return config.noInput ? [image] : [image, input];
      if (!selector.includes("[data-filename]")) return [];
      if (config.cardDelay && env.started !== undefined && now - env.started >= config.cardDelay) env.attached = fileName;
      if (now < (config.loadingUntil || 0)) {
        return [element({ "aria-busy": "true", matches: () => true, textContent: "Ask ChatGPT" })];
      }
      if (env.started !== undefined && now - env.started < (config.processing || 0)) {
        return [element({ "aria-label": "Remove " + fileName }),
          element({ textContent: "Processing " + fileName, getBoundingClientRect: () => ({ width: 1, height: 1 }) })];
      }
      if (env.progressUntil && now < env.progressUntil) {
        return [element({ matches: () => true, "aria-label": "正在加载附件" })];
      }
      if (env.progressUntil) env.attached = "close zotero-ai-...1-ABCD1234";
      if (env.started !== undefined && config.reject) return [element({ role: "alert", textContent: "上传失败" })];
      if (env.started !== undefined && config.busy) {
        if (now - env.started < config.busy) return [element({ matches: () => true, textContent: fileName + " uploading" })];
        env.attached = fileName;
      }
      return env.attached ? [element({ "data-filename": env.attached })] : [];
    },
    execCommand(command, _, text) {
      assert.equal(command, "insertText");
      doc.activeElement.textContent = text;
      events.push(["prompt", now, text]);
      return true;
    }
  };
  const child = {
    Date: sandbox.Date,
    content: { document: doc, performance: { timeOrigin: 12345 }, getComputedStyle: () => ({}),
      Event: class { constructor(type) { this.type = type; } } },
    docShell: { isCommandEnabled: () => now >= (config.focusAt || 0), doCommand(cmd) {
      events.push([cmd, now]);
      if (config.progress) env.progressUntil = now + config.progress;
      else if (!config.ignorePaste && now >= (config.handlerAt || 0)) env.attached = fileName;
    } },
    addMessageListener: (name, fn) => listeners.set(name, fn),
    removeMessageListener: name => listeners.delete(name),
    sendAsyncMessage: (name, data) => parent.get(name)?.({ data })
  };
  Object.assign(env, { doc, child, editor, run: () => plugin.runFromReader(reader, { openInReaderPane: true }) });
  Object.assign(plugin, {
    rootURI: "file:///test/", getReaderPaneFrameForReader: () => frame,
    getPDFForReader: async () => ({ pdfPath: options.pdfPath }), getAIURL: () => aiURL,
    getTransferMode: () => options.transferMode, getBoolPref: name => name !== "autoPaste" || !config.manual,
    openAIInReaderPane: async () => ({ opened: true, resumed: config.resumed, loadedFresh: true }),
    buildPrompt: async () => options.prompt, preparePDFUploadPath: p => p,
    setReaderPDFStatus: (_, label) => { env.status = label; },
    copyPDFFileToZoteroClipboard: () => events.push(["clipboard", now]),
    copyPDFFileToClipboardAsync: () => events.push(["manual"]),
    copyToClipboard: () => events.push(["text"]),
    scheduleReaderPanePaste: () => events.push(["legacy"]),
    scheduleReaderPanePasteWhenEditorReady: () => events.push(["legacy"]),
    showError: (_, error) => { throw error; }
  });
  return env;
}

const actions = env => env.events.map(e => e[0]);

for (const provider of ["chatgpt", "gemini", "claude"]) {
  test(provider + " waits for a real editor, ignores search and image inputs, and attaches once", async () => {
    const env = fixture(provider, { readyAt: 5200 });
    await env.run();
    assert.deepEqual(actions(env), ["upload", "prompt"]);
    assert.equal(env.events[0][1], { gemini: 5800, chatgpt: 5600, claude: 6000 }[provider]);
    assert.equal(env.events[0][2], fileName);
    assert.equal(env.parent.size, 0);
    assert.equal(env.status, "PDF 已附加");
    await env.plugin.pasteIntoReaderPane(env.reader, env.options);
    assert.deepEqual(actions(env), ["upload", "prompt"]);
  });
}

test("fast page with no PDF input uses a single targeted paste without a fixed startup delay", async () => {
  const env = fixture("gemini", { noInput: true });
  await env.run();
  assert.deepEqual(actions(env), ["clipboard", "cmd_paste", "prompt"]);
  assert.ok(env.time() < 1000);
});

test("progress lasting longer than the fallback delay never triggers a second upload", async () => {
  const env = fixture("claude", { busy: 8400 });
  await env.run();
  assert.deepEqual(actions(env), ["upload", "prompt"]);
  assert.ok(env.events[1][1] >= 8400);
});

test("ignored upload gets only one fallback and no text without confirmation", async () => {
  const env = fixture("chatgpt", { ignore: true, ignorePaste: true });
  await env.run();
  assert.deepEqual(actions(env), ["upload", "clipboard", "cmd_paste"]);
  assert.equal(env.status, "未见附件");
  assert.equal(env.parent.size, 0);
});

test("explicit failure and missing editor never trigger blind pastes", async () => {
  const reject = fixture("gemini", { reject: true });
  await reject.run();
  assert.deepEqual(actions(reject), ["upload"]);
  assert.equal(reject.status, "上传失败");
  const missing = fixture("claude", { readyAt: Infinity });
  await missing.run();
  assert.deepEqual(actions(missing), []);
  assert.equal(missing.status, "未确认 PDF");
});

test("another PDF with the same prefix is not a match, and the user's draft survives", async () => {
  const env = fixture("chatgpt", { attached: "zotero-ai-reading-1-ABC99999.pdf", draft: "My notes" });
  await env.run();
  assert.deepEqual(actions(env), ["upload"]);
  assert.equal(env.status, "保留草稿");
});

test("closing a pane cancels a pending upload, including a pending file read", async () => {
  const env = fixture("gemini", { readyAt: 600, tick: (_, e) => e.plugin.cancelReaderPDFUpload(e.reader) });
  await env.run();
  assert.deepEqual(actions(env), []);
  const later = fixture("chatgpt");
  later.reader._window.File.createFromFileName = async () => {
    later.plugin.cancelReaderPDFUpload(later.reader);
    return { name: fileName };
  };
  await later.run();
  assert.deepEqual(actions(later), []);
});

test("a different page cannot receive the file, even between probe and upload", async () => {
  const env = fixture("claude", { beforeCommand: (action, e) => {
    if (action === "upload") e.doc.location = new URL("https://example.org/");
  } });
  await env.run();
  assert.deepEqual(actions(env), []);
});

test("reopened chats skip the whole transfer, while manual and text modes stay separate", async () => {
  const resumed = fixture("gemini", { resumed: true });
  resumed.plugin.buildPrompt = () => { throw new Error("unexpected prompt"); };
  await resumed.run();
  assert.deepEqual(actions(resumed), []);
  const manual = fixture("claude", { manual: true });
  await manual.run();
  assert.deepEqual(actions(manual), ["manual"]);
  const text = fixture("chatgpt");
  text.options.transferMode = "text";
  await text.run();
  assert.deepEqual(actions(text), ["text", "legacy"]);
});

test("only conversation routes count as history, including multi-account Gemini", () => {
  const { plugin } = fixture("gemini");
  for (const [provider, home, chat] of [
    ["gemini", "/u/1/app?hl=en", "/u/1/app/abc123"],
    ["gemini", "/app?hl=zh", "/app/abc123"],
    ["chatgpt", "/auth/login", "/g/g-id/c/chat-id"],
    ["claude", "/new?foo=1", "/chat/abc123"]
  ]) {
    const base = plugin.AI_PRESET_URLS[provider];
    assert.equal(plugin.isSaveableConversationURL(new URL(home, base), base), false);
    assert.equal(plugin.isSaveableConversationURL(new URL(chat, base), base), true);
  }
});

test("repeated clicks while the website is loading share a single upload", async () => {
  let clicked = false;
  const env = fixture("chatgpt", { readyAt: 800, tick: (_, e) => {
    if (clicked) return;
    clicked = true;
    void e.run();
    void e.plugin.pasteIntoReaderPane(e.reader, e.options);
  } });
  await env.run();
  assert.deepEqual(actions(env), ["upload", "prompt"]);
});

test("the previous window is skipped during a fresh load, even on the same origin", async () => {
  const env = fixture("gemini", { tick: (now, e) => {
    if (now >= 600) e.frame.browsingContext.currentWindowGlobal.innerWindowId = 2;
  } });
  env.frame.browsingContext = { currentWindowGlobal: { innerWindowId: 1 } };
  env.frame.currentURI.spec = "https://gemini.google.com/u/0/app?hl=en";
  env.doc.location = new URL(env.frame.currentURI.spec);
  env.plugin.openAIInReaderPane = async () => ({ opened: true, loadedFresh: true, previousWindow: 1 });
  await env.run();
  assert.equal(env.events[0][1], 1200);
  assert.deepEqual(actions(env), ["upload", "prompt"]);
});

test("switching tabs during startup or replacing a document stops the transfer", async () => {
  const env = fixture("claude", { ignore: true, tick: (_, e) => { e.reader._window.Zotero_Tabs.selectedID = "other"; } });
  await env.run();
  assert.deepEqual(actions(env), []);
  const reload = fixture("chatgpt", { ignore: true, tick: (_, e) => {
    if (e.started !== undefined) e.child.content.performance.timeOrigin++;
  } });
  await reload.run();
  assert.deepEqual(actions(reload), ["upload"]);
});

test("a matching attachment can be reused without reuploading", async () => {
  const env = fixture("claude", { attached: fileName });
  await env.run();
  assert.deepEqual(actions(env), ["prompt"]);
});

test("a ready editor in an unfocused frame retries only until the first real paste", async () => {
  const env = fixture("gemini", { noInput: true, focusAt: 880 });
  await env.run();
  assert.equal(env.focusCalls, 3);
  assert.deepEqual(actions(env).filter(a => a !== "clipboard"), ["cmd_paste", "prompt"]);
  assert.equal(env.events.find(e => e[0] === "cmd_paste")[1], 900);
});

test("a tab switch stops focus attempts and a manual paste is never repeated", async () => {
  const env = fixture("gemini", { noInput: true, focusAt: 880, tick: (now, e) => {
    if (now > 600) e.reader._window.Zotero_Tabs.selectedID = "other";
  } });
  await env.run();
  assert.deepEqual(actions(env), ["clipboard"]);
  const ignored = fixture("gemini", { noInput: true, ignorePaste: true });
  await ignored.plugin.pasteIntoReaderPane(ignored.reader, ignored.options);
  assert.deepEqual(actions(ignored), ["clipboard", "cmd_paste"]);
});

test("Gemini waits for a stable editor and enabled tools, with a fallback for other locales", async () => {
  const env = fixture("gemini", { toolsAt: 1400, tick: (now, e) => {
    if (now === 1200) e.editor = { ...e.editor };
  } });
  await env.run();
  assert.equal(env.events[0][1], 1800);
  const other = fixture("gemini", { unknownLocale: true });
  await other.run();
  assert.equal(other.events[0][1], 1800);
});

test("Gemini recovers once when the first paste arrives before the upload handler", async () => {
  for (const handlerAt of [2100, Infinity]) {
    const env = fixture("gemini", { noInput: true, handlerAt });
    await env.run();
    const pastes = env.events.filter(e => e[0] === "cmd_paste");
    assert.deepEqual(pastes.map(e => e[1]), [600, 3600]);
    assert.equal(actions(env).includes("prompt"), handlerAt !== Infinity);
    assert.equal(env.status, handlerAt === Infinity ? "未见附件" : "PDF 已附加");
  }
});

test("Gemini's progress indicator prevents a retry even before the shortened filename appears", async () => {
  const env = fixture("gemini", { noInput: true, progress: 5000 });
  await env.run();
  assert.deepEqual(actions(env), ["clipboard", "cmd_paste", "prompt"]);
  assert.equal(env.status, "PDF 已附加");
  assert.ok(env.events.at(-1)[1] >= 5600);
});

test("Gemini never retries after navigation, tab switch, interruption or a late card", async () => {
  for (const change of [
    e => e.child.content.performance.timeOrigin++,
    e => { e.reader._window.Zotero_Tabs.selectedID = "other"; },
    e => { e.doc.readyState = "loading"; },
    e => { e.attached = fileName; }
  ]) {
    const env = fixture("gemini", { noInput: true, ignorePaste: true, tick: (now, e) => {
      if (now === 3400) change(e);
      if (now === 3600) e.doc.readyState = "complete";
    } });
    await env.run();
    assert.equal(actions(env).filter(a => a === "cmd_paste").length, 1);
  }
});

test("ChatGPT waits through its disabled upload button and temporary editor, ignoring page loading", async () => {
  for (const toolsLabel of ["Add files and more", "添加文件及更多内容"]) {
    const env = fixture("chatgpt", { toolsLabel, toolsAt: 2400, ariaDisabledUntil: 3200, loadingUntil: 2500,
      tick: (now, e) => { if (now === 3200) e.editor = { ...e.editor }; } });
    const composer = { contains: () => true, querySelectorAll: selector => env.doc.querySelectorAll(selector) };
    env.editor.closest = selector => selector.startsWith("form,") ? composer : null;
    await env.run();
    assert.deepEqual(actions(env), ["upload", "prompt"]);
    assert.equal(env.events[0][1], 3600);
    assert.equal(env.status, "PDF 已附加");
  }
});

test("ChatGPT never pastes into a disabled uploader or a reader left during startup", async () => {
  const disabled = fixture("chatgpt", { toolsAt: Infinity });
  await disabled.run();
  assert.deepEqual(actions(disabled), []);
  assert.equal(disabled.status, "上传按钮未就绪");
  const hidden = fixture("chatgpt", { tick: (_, e) => { e.reader._window.Zotero_Tabs.selectedID = "other"; } });
  await hidden.run();
  assert.deepEqual(actions(hidden), []);
});

test("ChatGPT waits for Processing to end even when a Remove button is already visible", async () => {
  const env = fixture("chatgpt", { processing: 5600 });
  await env.run();
  assert.deepEqual(actions(env), ["upload", "prompt"]);
  assert.ok(env.events[1][1] - env.events[0][1] >= 5600);
  assert.equal(env.status, "PDF 已附加");
});

test("ChatGPT can recover a missed paste once when the page has no file input", async () => {
  const env = fixture("chatgpt", { noInput: true, handlerAt: 2000 });
  await env.run();
  assert.deepEqual(actions(env), ["clipboard", "cmd_paste", "clipboard", "cmd_paste", "prompt"]);
  assert.equal(env.status, "PDF 已附加");
  const manual = fixture("chatgpt", { noInput: true, ignorePaste: true });
  await manual.plugin.pasteIntoReaderPane(manual.reader, manual.options);
  assert.deepEqual(actions(manual), ["clipboard", "cmd_paste"]);
});

test("ChatGPT still works with an unrecognized button label", async () => {
  const env = fixture("chatgpt", { unknownLocale: true });
  await env.run();
  assert.deepEqual(actions(env), ["upload", "prompt"]);
  assert.equal(env.events[0][1], 1800);
});

const oldPDF = "zotero-ai-reading-1-ZYXW8765.pdf";

test("Claude dispatches one file change and no paste before a late or missing card", async () => {
  for (const cardDelay of [4100, 16400, Infinity]) {
    const env = fixture("claude", { cardDelay });
    await env.run();
    assert.deepEqual(env.fileEvents, ["change"]);
    assert.deepEqual(actions(env), cardDelay === Infinity ? ["upload"] : ["upload", "prompt"]);
    assert.equal(env.status, cardDelay === Infinity ? "未见附件" : "PDF 已附加");
  }
});

test("Claude uses one paste when no PDF input is available", async () => {
  const env = fixture("claude", { noInput: true });
  await env.run();
  assert.deepEqual(actions(env), ["clipboard", "cmd_paste", "prompt"]);
});

test("Claude restores a generated draft, replaces only the older paper and keeps manual files", async () => {
  const env = fixture("claude", { cards: [oldPDF, "notes.pdf", "notes-zotero-ai-reading-1-ZYXW8765.pdf"],
    restoreAt: 600, draft: "Read this\npaper." });
  await env.run();
  assert.deepEqual(actions(env), ["remove", "upload"]);
  assert.equal(env.events[0][2], oldPDF);
  assert.equal(env.cards.length, 2);
  assert.equal(env.status, "PDF 已附加");
  assert.equal(env.editor.textContent, "Read this\npaper.");
});

test("Claude retains one current card and removes only extra plugin cards", async () => {
  const env = fixture("claude", { cards: [fileName, oldPDF, fileName, "appendix.pdf"], draft: "Read this paper." });
  await env.run();
  assert.deepEqual(actions(env), ["remove", "remove"]);
  assert.deepEqual(env.events.map(e => e[2]), [oldPDF, fileName]);
  assert.deepEqual(env.cards.map(c => c.getAttribute("aria-label")), ["Remove " + fileName, "Remove appendix.pdf"]);
  assert.equal(env.status, "PDF 已附加");
});

test("Claude never modifies an edited draft, including edits made between the probe and removal", async () => {
  for (const draft of ["My notes", "Read this paper.", ""]) {
    const env = fixture("claude", { cards: [oldPDF], draft, beforeCommand(action, e) {
      if (action === "replace" && draft === "Read this paper.") e.editor.textContent += " New note.";
    } });
    await env.run();
    assert.deepEqual(actions(env), []);
    assert.equal(env.status, "已保留旧附件");
    assert.equal(env.cards.length, 1);
  }
});

test("Claude never adds a file if an earlier card cannot be removed or the document changed", async () => {
  const stuck = fixture("claude", { cards: [oldPDF], draft: "Read this paper.", stuck: true });
  await stuck.run();
  assert.deepEqual(actions(stuck), ["remove"]);
  assert.equal(stuck.status, "已保留旧附件");
  const navigated = fixture("claude", { cards: [oldPDF], draft: "Read this paper.", beforeCommand(action, e) {
    if (action === "replace") e.child.content.performance.timeOrigin++;
  } });
  await navigated.run();
  assert.deepEqual(actions(navigated), []);
});

test("Claude shares one upload if paste or the reader toolbar is clicked while waiting", async () => {
  const env = fixture("claude", { cardDelay: 5000, tick(now, e) {
    if (now === 3200) {
      void e.run();
      void e.plugin.pasteIntoReaderPane(e.reader, e.options);
    }
  } });
  await env.run();
  assert.deepEqual(actions(env), ["upload", "prompt"]);
  await env.plugin.pasteIntoReaderPane(env.reader, env.options);
  assert.deepEqual(actions(env), ["upload", "prompt"]);
});
