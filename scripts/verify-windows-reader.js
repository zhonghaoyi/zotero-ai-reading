// Run the actual reader frame scripts on an offline composer with a virtual clock.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "..", "zotero-ai-reading.js"), "utf8");
const services = {
  chatgpt: { url: "https://chatgpt.com", editor: "#prompt-textarea", conversation: "/c/123" },
  claude: { url: "https://claude.ai", editor: ".ProseMirror[contenteditable='true']", conversation: "/chat/123" },
  gemini: { url: "https://gemini.google.com/app", editor: "rich-textarea .ql-editor[contenteditable='true']", conversation: "/app/123" }
};
const pdfPath = "C:\\文献\\A large paper.pdf";
const fileName = "zotero-ai-reading-1-AAA12345.pdf";
function fixture(scenario, site) {
  const { url, editor: editorSelector } = services[site];
  const { origin, pathname } = new URL(url);
  const options = { aiURL: url, transferMode: "file", pdfPath, prompt: "Read this PDF" };
  let now = 0;
  const events = [];
  const userListeners = new Set();
  const reads = [];
  let tooltip = false;
  const compactPreview = scenario === "tooltip" || scenario === "unrelated-tooltip";
  const reader = { _item: { libraryID: 1, key: "AAA12345" } };
  const card = {
    textContent: scenario === "attached" ? fileName : "",
    closest: selector => selector.includes("file-thumbnail") || (compactPreview && selector.includes("uploader-file-preview")) ? card : null,
    contains: () => false,
    getAttribute: name => tooltip && name === "aria-describedby" ? "hint related-file-name" : null,
    ownerDocument: {
      getElementById(id) {
        if (id === "hint") return null;
        const otherFile = id === "related-file-name" && scenario === "unrelated-tooltip";
        return { textContent: otherFile ? "another.pdf" : fileName };
      }
    },
    querySelector: () => null,
    matches: selector => selector.includes("aria-busy") &&
      (scenario === "pending" || (scenario === "busy" && now < 2600) || (scenario === "slow" && now < 12500)),
    getBoundingClientRect: () => ({ width: 160, height: 40 })
  };
  const wrapper = {
    ...card, get textContent() { return card.textContent; }, getAttribute: () => null,
    closest: () => null, querySelector: () => card
  };
  const extras = [];
  const removeButton = name => ({
    getAttribute: key => key === "aria-label" ? "Remove " + name : null,
    closest: () => null,
    getBoundingClientRect: () => ({ width: 20, height: 20 }),
    click() {
      events.push("remove " + name);
      if (scenario !== "stuck") extras.splice(extras.indexOf(this), 1);
    }
  });
  if (["restored", "edited", "duplicate", "stuck"].includes(scenario)) {
    extras.push(removeButton("notes.pdf"), removeButton("zotero-ai-reading-1-ZYXW8765.pdf"));
    if (scenario === "duplicate") {
      extras.push(removeButton(fileName), removeButton(fileName));
      card.textContent = fileName;
    }
  }
  const form = {
    querySelectorAll(selector) {
      if (selector === "input[type='file']") return scenario === "standalone" ? [] : inputs;
      if (selector.startsWith("button[aria-label]")) return now >= 500 ? extras : [];
      if (selector.startsWith("[role='status']")) {
        return scenario === "processing" && events.includes("file") && now < 4000 ? [{ textContent: "Processing " + fileName, closest: () => null }] : [];
      }
      return [wrapper, card];
    },
    contains: () => true
  };
  card.parentElement = form;
  function accept(file, pasted = false) {
    assert.equal(file.name, fileName);
    assert.equal(file.size, 46000426);
    if (scenario === "startup") assert(now >= 3000, "Attachment control is disabled");
    events.push("file");
    if (scenario === "ignore" && !pasted) return;
    if (compactPreview) {
      tooltip = true;
      card.textContent = "PDF";
      return;
    }
    card.textContent = fileName + (scenario === "error" ? " 上传失败" : "");
  }
  function fileInput(types = ".pdf") {
    return {
      form: scenario === "standalone" ? null : form, files: [],
      getAttribute(name) {
        if (name === "data-testid" && scenario === "standalone" && types === ".pdf") return "file-upload";
        return name === "accept" ? types : null;
      },
      closest: selector => site === "gemini" && selector === "images-files-uploader" && types === ".pdf" ? form : null,
      mozSetFileArray(files) { this.files = files; },
      dispatchEvent(event) {
        if (site === "claude") assert.equal(event.type, "change");
        if (event.type === "change") {
          if (types !== ".pdf") events.push("wrong-input");
          accept(this.files[0]);
          this.files = []; // Controlled inputs can clear themselves synchronously.
        }
      }
    };
  }
  const inputs = scenario === "paste" ? [] : [fileInput("image/*"), fileInput()];
  if (scenario === "standalone") inputs.unshift(fileInput(""));
  if (site === "gemini" && inputs.length) inputs.unshift(fileInput("application/pdf"));
  const editor = {
    isContentEditable: true, textContent: ["draft", "edited"].includes(scenario) ? "My draft" :
      extras.length ? options.prompt : "",
    closest: selector => /^(form|input-area-v2|\[data-testid='chat-input-container'\])/.test(selector) ? form : null,
    getBoundingClientRect: () => ({ width: 480, height: 120 }),
    contains: () => false, focus() {},
    addEventListener(type, fn) { assert.equal(type, "beforeinput"); userListeners.add(fn); },
    removeEventListener(type, fn) { userListeners.delete(fn); },
    dispatchEvent(event) {
      if (event.type === "paste") accept(event.clipboardData.files[0], true);
    }
  };
  const content = {
    location: { origin, pathname },
    setTimeout(fn, delay) {
      now += delay;
      if (delay === 800 && events.filter(e => e === "prompt").length === 1) {
        if (scenario === "erased") for (const listener of userListeners) listener();
        if (scenario === "erased" || scenario === "reset") editor.textContent = "";
      }
      fn();
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
    Event: class { constructor(type) { this.type = type; } },
    ClipboardEvent: class {
      constructor(type) {
        this.type = type;
        this.clipboardData = { items: { add() {} } };
      }
    },
    document: {
      readyState: "complete",
      createElement: () => fileInput(),
      querySelector(selector) {
        if (scenario === "login" && selector.includes(site === "gemini" ? "viewer-signed-out" : "login-with-google")) return {};
        if (scenario === "disabled" && selector.includes("images-files-uploader")) return { disabled: true };
        return null;
      },
      execCommand(command, _, value) {
        assert.equal(command, "insertText");
        editor.textContent = value;
        events.push("prompt");
        return true;
      },
      querySelectorAll(selector) {
        if (selector.startsWith("button[aria-label]") && scenario === "startup") {
          return [{
            disabled: now < 3000, closest: () => null, getBoundingClientRect: () => ({ width: 32, height: 32 }),
            getAttribute: key => key === "aria-label" ? (site === "chatgpt" ? "Add files and more" : "上传和工具") : null
          }];
        }
        if (selector === editorSelector && (scenario !== "late" || now >= 17000)) return [editor];
        if (selector === "input[type='file']") return inputs;
        return [];
      }
    }
  };
  const listeners = new Map();
  const bridge = {
    addMessageListener: (name, callback) => listeners.set(name, callback),
    removeMessageListener: name => listeners.delete(name),
    sendAsyncMessage(name, data) {
      assert(!data.pdfPath, "Direct file transfer must not pass the source path");
      listeners.get(name)({ data });
    }
  };
  const frame = {
    currentURI: { spec: url },
    messageManager: {
      ...bridge,
      loadFrameScript(url) {
        vm.runInNewContext(decodeURIComponent(url.slice(url.indexOf(",") + 1)), { content, ...bridge });
      }
    }
  };
  const context = {
    URL, Date: { now: () => now }, Services: { appinfo: { OS: "WINNT" } },
    Zotero: { Promise: { delay: async ms => { now += ms; } } },
    Cc: { "@mozilla.org/timer;1": { createInstance: () => ({ initWithCallback() {}, cancel() {} }) } },
    Ci: { nsITimer: { TYPE_ONE_SHOT: 1 } },
    File: {
      async createFromFileName(sourcePath, metadata) {
        reads.push(sourcePath);
        assert.equal(sourcePath, pdfPath);
        assert.equal(metadata.type, "application/pdf");
        return { ...metadata, size: 46000426 };
      }
    }
  };
  vm.runInNewContext(source, context);
  const api = context.ZoteroAIReading;
  const statuses = [];
  Object.assign(api, {
    log() {},
    getReaderPaneFrameForReader: () => frame,
    setReaderPDFStatus: (_, status) => statuses.push(status)
  });
  return { api, reader, frame, events, editor, content, statuses, listeners, userListeners, reads, options, elapsed: () => now };
}

async function verifySite(site) {
  const { url, conversation } = services[site];
  const { origin } = new URL(url);
  const scenarios = ["clear", "late", "paste", "ignore", "error", "draft", "attached", "closed", "redirect"];
  if (site !== "chatgpt") scenarios.push("login", "busy", "slow", "pending", "erased", "reset");
  if (site === "claude") scenarios.push("standalone", "restored", "duplicate", "stuck", "edited");
  else scenarios.push("startup");
  if (site === "chatgpt") scenarios.push("processing");
  if (site === "gemini") scenarios.push("disabled", "tooltip", "unrelated-tooltip");
  for (const scenario of scenarios) {
    const { api, reader, frame, content, events, editor, statuses, listeners, userListeners, reads, options, elapsed } = fixture(scenario, site);
    assert.equal(api.useDirectReaderFile(url, "file"), true);
    assert.equal(api.shouldUseLegacyReaderPanePaste(reader, options), false);
    const automatic = api.scheduleReaderPanePasteWhenEditorReady(reader, options);
    const manual = api.pasteIntoSpecialReaderPane(reader, options);
    if (scenario === "closed") api.readerPDFJobs.delete(reader);
    if (scenario === "redirect") frame.currentURI.spec = content.location.origin = origin + ".example.org";
    await Promise.all([automatic, manual]);
    assert.equal(listeners.size, 0);
    assert.equal(userListeners.size, 0);
    assert.equal(api.readerPDFJobs.has(reader), false);
    if (["closed", "redirect", "login", "disabled"].includes(scenario)) {
      assert.deepEqual(events, []);
      assert.deepEqual(reads, []);
      if (scenario === "login") assert.match(statuses.at(-1), /请先登录/);
      if (scenario === "disabled") assert.match(statuses.at(-1), /未开放文件上传/);
    }
    else if (["ignore", "error", "pending", "unrelated-tooltip"].includes(scenario)) {
      assert.deepEqual(events, ["file"]);
      assert.match(statuses.at(-1), /未确认 PDF|上传失败|仍在处理/);
      if (scenario === "pending") assert(elapsed() >= 59000 && elapsed() <= 61000);
      if (scenario === "ignore") {
        await api.pasteIntoSpecialReaderPane(reader, options);
        assert.deepEqual(events, ["file", "file", "prompt"]);
      }
    }
    else if (["restored", "edited", "duplicate", "stuck"].includes(scenario)) {
      const old = "remove zotero-ai-reading-1-ZYXW8765.pdf";
      const expected = { restored: [old, "file"], edited: [], duplicate: [old, "remove " + fileName], stuck: [old] };
      assert.deepEqual(events, expected[scenario], scenario);
      assert.equal(editor.textContent, scenario === "edited" ? "My draft" : options.prompt);
      if (scenario === "edited" || scenario === "stuck") assert.match(statuses.at(-1), /已保留旧附件/);
      else assert.match(statuses.at(-1), /已显示 PDF/);
    }
    else if (scenario === "draft") {
      assert.deepEqual(events, ["file"]);
      assert.equal(editor.textContent, "My draft");
    }
    else if (scenario === "reset" || scenario === "erased") {
      assert.deepEqual(events, scenario === "erased" ? ["file", "prompt"] : ["file", "prompt", "prompt"]);
      assert.equal(editor.textContent, scenario === "erased" ? "" : options.prompt);
    }
    else {
      assert.deepEqual(events, scenario === "attached" ? ["prompt"] : ["file", "prompt"], scenario);
      if (scenario === "processing") assert(elapsed() >= 4000);
      else if (scenario === "startup") assert(elapsed() >= 3000);
      else if (scenario === "slow") assert(elapsed() >= 12500 && elapsed() < 15000);
      else if (scenario === "busy") assert(elapsed() >= 2600);
      else if (scenario !== "late") assert(elapsed() < 2200);
    }
  }

  const { api, reader, events, options } = fixture("history", site);
  for (const route of ["/", "/login", "/auth/login", "/settings", "/g/explore", "/new", "/app", "/u/1/app"]) {
    assert.equal(api.isSaveableConversationURL(origin + route, url), false);
  }
  assert.equal(api.isSaveableConversationURL(origin + conversation, url), true);
  if (site === "chatgpt") assert(api.isSaveableConversationURL(origin + "/g/project/c/123", url));
  if (site === "gemini") assert(api.isSaveableConversationURL(origin + "/u/1/app/123", url));
  for (const invalid of [origin + ".example.org", origin + ":8443", origin.replace("https:", "http:")]) {
    assert.equal(api.useDirectReaderFile(invalid, "file"), false);
  }
  assert.equal(api.useDirectReaderFile(url, "text"), false);
  assert.equal(api.useDirectReaderFile(url, "gdrive"), false);
  let resumed = true;
  Object.assign(api, {
    getPDFForReader: async () => ({ attachment: reader._item, pdfPath }),
    getAIURL: () => url,
    getTransferMode: () => "file",
    getBoolPref: () => true,
    openAIInReaderPane: async () => ({ opened: true, resumed }),
    buildPrompt: async () => options.prompt,
    preparePDFUploadPath: () => { throw new Error("Unexpected synchronous copy"); },
    scheduleReaderPanePasteWhenEditorReady: (_, payload) => events.push(payload.pdfPath),
    showError: (_, error) => { throw error; }
  });
  await api.runFromReader(reader);
  assert.deepEqual(events, []);
  resumed = false;
  await api.runFromReader(reader);
  assert.deepEqual(events, [pdfPath]);
  console.log(site + ": " + scenarios.length + " Windows reader scenarios and routing checks passed");
}

Promise.all(Object.keys(services).map(verifySite)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
