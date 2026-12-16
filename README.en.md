# Zotero AI Reading

<p align="right">
  <a href="README.md">中文</a> | <strong>English</strong>
</p>

Zotero AI Reading is a Zotero 7+ plugin that sends the selected item's PDF and a saved prompt to a configurable web AI workflow. It is built for paper-reading workflows where Zotero remains the source of truth and web AI tools act as external reading assistants.

## Screenshots

<p align="center">
  <img src="image/Picture%201.png" alt="Zotero AI Reading context menu" width="820">
  <br>
  <sub>Send PDF to Web AI in the Zotero context menu</sub>
</p>

<p align="center">
  <img src="image/Picture%202.png" alt="Zotero AI Reading preferences" width="440">
  <br>
  <sub>Preferences for web AI, transfer mode, and prompts</sub>
</p>

<p align="center">
  <img src="image/Picture%203.png" alt="Reader pane Web AI workflow" width="620">
  <br>
  <sub>Web AI in the right-side Zotero reader pane</sub>
</p>

<p align="center">
  <img src="image/Picture%204.png" alt="External Web AI workflow" width="760">
  <br>
  <sub>Opening and pasting into an external web AI page</sub>
</p>

<p align="center">
  <img src="image/Picture%205.png" alt="PDF and prompt transfer workflow" width="700">
  <br>
  <sub>PDF file and prompt transfer workflow</sub>
</p>

## Features

- Adds **Send PDF to Web AI** to the Zotero item context menu.
- Finds the selected item's local PDF attachment.
- Builds a full prompt from a fixed mode-specific section and an optional saved extra prompt.
- Supports placeholders such as `{title}`, `{authors}`, and `{pdfText}`.
- Fills the prompt in the reader pane and supports manual pasting.
- Supports ChatGPT, Claude, Grok, Gemini, ChatGLM, DeepSeek, and custom URLs.
- In Google Drive mode, creates a human-viewable Google Drive URL for PDFs stored under Google Drive for desktop.
- Attaches PDFs directly in the macOS reader pane for ChatGPT, Claude, and Gemini and shows the attachment status.
- Can auto-paste into configured http/https web AI pages.
- Can open the configured web AI in a right-side Zotero reader pane for side-by-side reading.
- Remembers changed right-pane conversation URLs per PDF and AI service, so reopening the pane can continue the existing conversation.
- When a saved right-pane conversation is opened externally, it opens that conversation without auto-pasting the PDF or prompt again.
- Supports Google Drive link mode, PDF file mode, and PDF text mode.
- Adds a Zotero preferences pane for the web AI preset/custom URL, transfer mode, maximum text length, and optional extra prompt.

## Privacy

Zotero stores settings and conversation links in local preferences. The plugin has no API keys or private backend. Depending on the transfer mode, your chosen service receives the PDF, a Google Drive link, or indexed text. The site can start uploading an attachment before you click Send. Check the service and paper first.

## Upload limits

Page layout, sign-in status, account limits and file size can affect uploads. The plugin checks for the PDF card in the chat before it fills in the prompt. The service determines whether it can read the PDF. External browsers and other providers may still need the system clipboard.

## Install

For macOS, download [zotero-ai-reading-0.4.123.xpi](https://raw.githubusercontent.com/zhonghaoyi/zotero-ai-reading/main/dist/zotero-ai-reading-0.4.123.xpi). For Windows, see the [Windows branch](https://github.com/zhonghaoyi/zotero-ai-reading/tree/windows).

Make sure the downloaded file is the `.xpi` file, not GitHub's `Source code` archive, a repository HTML page, or a file automatically unzipped by the browser. Zotero can only install the XPI; selecting a source zip or the wrong downloaded file may show `it may be incompatible with this version of Zotero`.

Then install it from Zotero:

```text
Tools -> Add-ons -> Install Add-on From File...
```

You can also build the XPI locally:

```bash
bash scripts/build-xpi.sh
```

The generated file is:

```text
dist/zotero-ai-reading-0.4.123.xpi
```

## Development Install

Run the offline reader tests with `node --test tests/reader-pdf.test.js`. They use simulated pages and make no uploads.

You can also load the plugin from source by creating an extension proxy file in your Zotero profile `extensions` directory. The file name should match the plugin ID:

```text
zoteroaireading@zhonghaoyi.dev
```

The file contents should be the absolute path to this project directory. Restart Zotero after creating the proxy file.

## Prompt Placeholders

The prompt template supports:

- `{title}`
- `{authors}`
- `{year}`
- `{date}`
- `{doi}`
- `{abstractNote}`
- `{itemKey}`
- `{libraryID}`
- `{gdriveLink}`
- `{gdriveViewLink}`
- `{pdfText}`

If `{pdfText}` is omitted and the transfer mode includes PDF text, the plugin appends the text excerpt automatically.

## PDF File Mode

Enable PDF file mode, the right-side reader pane and auto-paste. ChatGPT, Claude and Gemini wait for the editor to load before attaching the file. Check the attachment card before retrying with **Paste** (粘贴). Reopening a saved conversation skips the upload. Use **Re-upload** (重新上传) to start a new chat.

When Claude restores a draft, the plugin replaces older plugin PDFs only if the prompt still matches your template. If you edited the draft, the plugin keeps the attachments and pauses. Review the draft and remove the previous paper before clicking **Paste** (粘贴).

With auto-paste off, the plugin copies the PDF to the clipboard for manual pasting.

## License

MIT
