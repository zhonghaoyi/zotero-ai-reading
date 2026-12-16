/* global content, docShell, addMessageListener, removeMessageListener, sendAsyncMessage */

// Keep string and regex literals ASCII. Gecko can load packaged frame scripts
// using a legacy encoding, breaking non-ASCII searches and error messages.
// Runs in the reader's remote browser. Each command checks the live document again.
// Keep one listener per frame, including after an add-on reload or process switch.
(function () {
  const channel = "ZoteroAIReading:ReaderPDF";
  if (globalThis.zaiReaderPDFListener) {
    removeMessageListener(channel, globalThis.zaiReaderPDFListener);
  }

  function visible(element) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    const style = content.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
  }

  function findEditor(root) {
    const selector = [
      "#prompt-textarea", "rich-textarea [contenteditable='true']", ".ql-editor[contenteditable='true']",
      ".ProseMirror[contenteditable='true']", "[contenteditable='true']", "textarea"
    ].join(",");
    let best = null;
    let bestScore = -1;
    for (const el of root.querySelectorAll(selector)) {
      if (el.disabled || el.readOnly || el.getAttribute("aria-disabled") === "true" ||
          el.getAttribute("aria-readonly") === "true" || (!el.isContentEditable && el.localName !== "textarea")) continue;
      const hint = [el.id, el.className, el.getAttribute("placeholder"), el.getAttribute("aria-label"),
        el.getAttribute("data-testid")].join(" ");
      if (/search|filter|\u641c\u7d22|\u641c\u5c0b|\u7b5b\u9009/i.test(hint) ||
          el.closest("[role='search'], nav, aside, [aria-hidden='true'], [inert]") || !visible(el)) continue;
      const score = /prompt-textarea|ql-editor|ProseMirror|chat-input/i.test(hint) ? 2 :
        /message|prompt|ask|chat|gemini|\u8f93\u5165|\u63d0\u95ee|\u767c\u9001/i.test(hint) ? 1 : 0;
      if (score > bestScore) {
        best = el;
        bestScore = score;
      }
    }
    if (best) return best;
    // Only walk open shadow trees if the main document has no usable editor.
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot && (best = findEditor(el.shadowRoot))) return best;
    }
    return null;
  }

  // Gemini can mount a temporary editor before the upload handler is ready.
  // Only wait on a newly opened page. A replacement editor restarts the check.
  let lastEditor = null;
  let editorSince = 0;
  function geminiReady(editor, doc) {
    if (editor !== lastEditor) {
      lastEditor = editor;
      editorSince = Date.now();
      return false;
    }
    const age = Date.now() - editorSince;
    if (age < 600 || (doc.readyState !== "complete" && age < 3500)) return false;
    for (const button of doc.querySelectorAll("button[aria-label], button[data-test-id], button[title]")) {
      const hint = [button.getAttribute("aria-label"), button.getAttribute("data-test-id"),
        button.getAttribute("title")].join(" ");
      if (!/upload|add files|\u4e0a\u4f20|\u4e0a\u50b3/i.test(hint) ||
          button.closest("aside, nav, [aria-hidden='true'], [inert]") || !visible(button)) continue;
      return !button.disabled && button.getAttribute("aria-disabled") !== "true";
    }
    // Other locales or layouts can use a different label.
    return age >= 1800;
  }

  // ChatGPT paints an editable placeholder while "Add files and more" is
  // disabled. Wait for the real editor and its enabled attachment control.
  function chatGPTReady(editor, doc) {
    if (editor !== lastEditor) {
      lastEditor = editor;
      editorSince = Date.now();
    }
    const selector = "button[aria-label], button[title], button[data-testid], #composer-plus-btn";
    for (const button of doc.querySelectorAll(selector)) {
      const hint = [button.id, button.getAttribute("data-testid"), button.getAttribute("aria-label"),
        button.getAttribute("title")].join(" ");
      if (!/composer-plus-btn|composer-attach|add (?:files|photos|attachments)|(?:upload|attach) files|\u6dfb\u52a0(?:\u6587\u4ef6|\u7167\u7247|\u9644\u4ef6)|\u4e0a\u4f20\u6587\u4ef6|\u65b0\u589e\u6a94\u6848/i.test(hint) ||
          button.closest("aside, nav, [aria-hidden='true'], [inert]") || !visible(button)) continue;
      if (button.disabled || button.matches(":disabled") || button.getAttribute("aria-disabled") === "true") {
        editorSince = Date.now();
        return false;
      }
      return Date.now() - editorSince >= 400;
    }
    // A different layout or translation may not expose a recognizable button.
    return Date.now() - editorSince >= (doc.readyState === "complete" ? 1800 : 3500);
  }

  // Claude restores the last unsent draft on /new, including files belonging
  // to a different reader. Give it time to mount before examining the cards.
  const removedCards = new WeakSet();
  function claudeReady(editor, doc) {
    if (editor !== lastEditor) {
      lastEditor = editor;
      editorSince = Date.now();
    }
    return Date.now() - editorSince >= (doc.readyState === "complete" ? 800 : 3000);
  }

  function samePrompt(text, prompt) {
    const normalize = value => (value || "").normalize("NFC").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
    return Boolean(normalize(prompt)) && normalize(text) === normalize(prompt);
  }

  function claudeCards(roots, fileName) {
    const seen = new Set();
    const previous = [];
    let current = false;
    for (const root of roots) {
      for (const button of root.querySelectorAll("button[aria-label], button[title], [role='button'][aria-label]")) {
        if (seen.has(button)) continue;
        seen.add(button);
        const label = (button.getAttribute("aria-label") || button.getAttribute("title") || "").trim();
        const match = /^(?:remove|\u79fb\u9664|\u5220\u9664|\u522a\u9664)\s*(zotero-ai-reading-\d+-[a-z0-9]{8}\.pdf)$/i.exec(label);
        if (!match || button.closest("aside, nav, [role='dialog'], [aria-hidden='true'], [hidden], [inert], " +
            "[data-testid='user-message'], [data-message-author-role], [contenteditable='true']")) continue;
        // Claude can hide the remove button until hover. Its card is still
        // mounted, so check geometry rather than the button's opacity.
        const rect = button.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        if (!current && match[1].toLowerCase() === fileName.toLowerCase()) current = true;
        else previous.push(button);
      }
    }
    return { current, previous };
  }

  function fileInput(roots) {
    let best = null;
    let bestScore = -1;
    for (const root of roots) {
      for (const input of root.querySelectorAll("input[type='file']")) {
        if (input.disabled || input.webkitdirectory || input.closest("aside, nav, [role='dialog']")) continue;
        const accept = (input.getAttribute("accept") || "").trim().toLowerCase();
        const pdf = /(?:^|,)\s*(?:\.pdf|application\/pdf)\s*(?:,|$)/.test(accept);
        if (!pdf && accept && !/(?:^|,)\s*(?:\*|\*\/\*|application\/\*)\s*(?:,|$)/.test(accept)) continue;
        const hint = [input.id, input.name, input.getAttribute("aria-label"), input.getAttribute("data-testid")].join(" ");
        if (/avatar|profile|camera|image-only|\u5934\u50cf/i.test(hint)) continue;
        const score = (pdf ? 2 : 0) + (/attach|upload|file|document/i.test(hint) ? 1 : 0);
        if (score > bestScore) {
          best = input;
          bestScore = score;
        }
      }
      if (best) break;
    }
    return best;
  }

  function attachmentState(roots, fileName, composer, chatGPT) {
    const stem = fileName.normalize("NFC").toLowerCase().replace(/\.pdf$/, "");
    const key = /^zotero-ai-reading-(?:\d+-)?([a-z0-9]{8})$/.exec(stem)?.[1];
    const selector = [
      "[data-filename]", "[data-file-name]", "[data-file-id]", "[data-attachment-id]",
      "[aria-label]", "[title]", "[class*='file' i]", "[class*='attach' i]", "[class*='chip' i]",
      "[class*='upload' i]", "[class*='truncate' i]", "[data-test-id*='file' i]",
      "[data-testid*='file' i]", "[data-testid*='attach' i]", "[mattooltip]",
      "[role='alert']", "[role='progressbar']", "progress", "[aria-busy='true']",
      ...(chatGPT ? ["[role='status']", "[aria-live]", ".sr-only"] : [])
    ].join(",");
    let busy = false;
    let found = false;
    const seen = new Set();
    for (const root of roots) {
      for (const el of root.querySelectorAll(selector)) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (el.closest("nav, aside, [data-message-author-role], [data-testid='user-message'], " +
            "[data-testid^='conversation-turn'], user-query, model-response, [contenteditable='true']")) continue;
        const text = [el.getAttribute("data-filename"), el.getAttribute("data-file-name"), el.getAttribute("aria-label"),
          el.getAttribute("title"), el.getAttribute("mattooltip"), el.textContent?.slice(0, 500)].join(" ").normalize("NFC").toLowerCase();
        const named = text.includes(stem + ".pdf") || (stem.length >= 8 && text.includes(stem)) ||
          (key && text.includes(key) && /pdf|zotero/.test(text));
        // The whole ChatGPT composer can be aria-busy during startup. Only a
        // file-specific progress indicator counts as evidence of an upload.
        let pending = false;
        if (el.matches("progress, [role='progressbar'], [aria-busy='true']")) {
          pending = chatGPT
            ? named || /uploading|processing (?:file|attachment)|\u6b63\u5728\u4e0a\u4f20/.test(text) ||
              el.closest("[data-file-id], [data-attachment-id], [data-testid^='attachment-']")
            : named || composer?.contains(el) || /upload|loading attachment|\u6b63\u5728\u52a0\u8f7d\u9644\u4ef6|\u6b63\u5728\u4e0a\u4f20/.test(text) ||
              el.closest("[class*='upload' i], [class*='attach' i], [class*='file' i]");
        }
        const error = /failed|unsupported|too large|cannot upload|could not upload|error uploading|\u4e0a\u4f20\u5931\u8d25|\u4e0d\u652f\u6301|\u6587\u4ef6\u8fc7\u5927|\u8d85\u51fa\u9650\u5236|\u7121\u6cd5\u4e0a\u50b3|\u4e0a\u50b3\u5931\u6557/.test(text);
        // ChatGPT announces "Processing <name>" in a visually hidden label.
        // This can delay completion but never confirm an attachment by itself.
        if (chatGPT && named && /processing|uploading|\u6b63\u5728\u5904\u7406|\u5904\u7406\u4e2d|\u6b63\u5728\u8655\u7406/.test(text) &&
            !el.closest("[aria-hidden='true'], [hidden]")) busy = true;
        if (!(named || pending || (error && el.getAttribute("role") === "alert")) || !visible(el)) continue;
        if (error) return "failed";
        if (pending || /uploading|\u6b63\u5728\u4e0a\u4f20|\u4e0a\u4f20\u4e2d/.test(text)) busy = true;
        if (named) found = true;
      }
    }
    return busy ? "busy" : found ? "attached" : "ready";
  }

  function handle(data) {
    const doc = content.document;
    const { origin, pathname } = doc.location;
    if (origin !== data.origin || data.path !== (pathname.replace(/\/+$/, "") || "/")) {
      return data.documentId ? "changed" : "waiting";
    }
    if (data.documentId && content.performance.timeOrigin !== data.documentId) return "changed";
    if (doc.readyState === "loading") return "waiting";
    const editor = findEditor(doc);
    if (!editor) return "waiting";
    const composer = editor.closest("form, [data-testid='composer'], input-area-v2, [data-testid='chat-input-container']");
    const roots = [...new Set([composer, editor.getRootNode(), doc].filter(Boolean))];
    let state = attachmentState(roots, data.fileName, composer, data.chatGPT);
    const read = () => (editor.value || editor.innerText || editor.textContent || "").replace(/[\u200b\ufeff]/g, "").trim();
    if (data.claude) {
      if (!data.documentId && !claudeReady(editor, doc)) return "restoring";
      const cards = claudeCards(roots, data.fileName);
      if (cards.previous.length) {
        if (data.action !== "replace") return "previous";
        // Never clear a user's text, custom draft or manually named attachment.
        // Re-read the draft and remove just one exact plugin card per round.
        if (!data.documentId || !samePrompt(read(), data.prompt)) return "conflict";
        const button = cards.previous[0];
        if (removedCards.has(button) || button.disabled || button.getAttribute("aria-disabled") === "true") return "removing";
        removedCards.add(button);
        button.click();
        return "removing";
      }
      if (cards.current && state === "ready") state = "attached";
      if (data.action === "replace") return state;
    }
    if (data.chatGPT && state === "ready" && !chatGPTReady(editor, doc)) return "preparing";
    if (data.action === "probe") {
      if (state === "ready" && data.waitForGemini && !data.documentId && !geminiReady(editor, doc)) return "waiting";
      return state;
    }
    if (data.action === "prompt") {
      if (state !== "attached") return state;
      if (read()) return samePrompt(read(), data.prompt) ? "done" : "draft";
      editor.focus({ preventScroll: true });
      if (editor.getRootNode().activeElement !== editor) return "unfocused";
      doc.execCommand("insertText", false, data.prompt);
      return read() ? "done" : "unfocused";
    }
    if (state !== "ready") return state;
    editor.focus({ preventScroll: true });
    if (data.action === "paste") {
      if (editor.getRootNode().activeElement !== editor || !docShell.isCommandEnabled("cmd_paste")) return "unfocused";
      docShell.doCommand("cmd_paste");
      return "attempted";
    }
    if (data.action !== "upload" || !data.file) return "no-input";
    const input = fileInput(roots);
    if (input && typeof input.mozSetFileArray === "function") {
      let dispatched = false;
      try {
        input.mozSetFileArray([data.file]);
        if (input.files?.length) {
          for (const type of data.claude ? ["change"] : ["input", "change"]) {
            dispatched = true;
            input.dispatchEvent(new content.Event(type, { bubbles: true, composed: true }));
          }
          return "attempted";
        }
      }
      catch (_) {
        if (dispatched) return "unavailable";
      }
    }
    // Gecko can expose an empty FileList to the page for synthetic paste events.
    // Ask the parent to prepare the file clipboard and use cmd_paste instead.
    return "no-input";
  }

  globalThis.zaiReaderPDFListener = (message) => {
    const data = message.data;
    let state;
    try {
      state = handle(data);
    }
    catch (_) {
      state = "unavailable";
    }
    sendAsyncMessage(data.reply, { state, documentId: content.performance.timeOrigin });
  };
  addMessageListener(channel, globalThis.zaiReaderPDFListener);
})();
