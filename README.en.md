# Zotero AI Reading (Windows)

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
- Attaches PDFs directly in the Windows reader pane for ChatGPT, Claude, and Gemini and shows attachment status.
- Can auto-paste into configured http/https web AI pages.
- Can open the configured web AI in a right-side Zotero reader pane for side-by-side reading.
- Remembers changed right-pane conversation URLs per PDF and AI service, so reopening the pane can continue the existing conversation.
- When a saved right-pane conversation is opened externally, it opens that conversation without auto-pasting the PDF or prompt again.
- Supports Google Drive link mode, PDF file mode, and PDF text mode.
- Adds a Zotero preferences pane for the web AI preset/custom URL, transfer mode, maximum text length, and optional extra prompt.

## Privacy

Zotero stores settings and saved conversation links in local preferences. The plugin has no API keys or private backend. Depending on your transfer mode, the selected AI service receives a PDF file, a Google Drive link, or indexed PDF text. The site may start uploading an attachment before you click Send. Check the selected service and paper first.

## Important Limitation

Page layout, account permissions, and file size limits can affect uploads. The plugin checks the attachment shown in the current composer before filling the prompt. The AI service determines whether it can parse the PDF.

External browsers, other AI services, and older Zotero runtimes may still need the system clipboard. Keep the target page in the foreground.

## Install

For Windows, download [zotero-ai-reading-0.4.144.xpi](https://raw.githubusercontent.com/zhonghaoyi/zotero-ai-reading/windows/dist/zotero-ai-reading-0.4.144.xpi). For macOS, see the [main branch](https://github.com/zhonghaoyi/zotero-ai-reading/tree/main).

Open the gear menu in Zotero’s plugin manager, choose **Install Plugin From File**, and select the downloaded XPI.

To build the package from source, run this PowerShell command in the project root.

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-xpi.ps1
```

## Development Install

Run the offline regression tests with Node.js from the project root. They use simulated pages and do not upload files to AI services.

```powershell
node scripts/verify-windows-reader.js
node scripts/verify-reader-pane-upload.js
node scripts/verify-windows-send.js
```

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

On Windows, select PDF file mode and enable the right-side reader pane and auto-paste. Open the pane with the reader’s AI button or the item context menu. If you turn off auto-paste, the plugin puts the PDF on the clipboard for manual pasting.

On compatible Zotero runtimes, the plugin waits for the ChatGPT, Claude, or Gemini composer, checks for the current PDF attachment, and fills the prompt while preserving existing drafts. The external paste delay does not affect this workflow.

- When Claude restores a draft, the plugin replaces older plugin PDFs only if the prompt still matches your template. If you edited the draft, the plugin keeps the attachments and pauses. Review the draft and remove the previous paper before clicking **Paste** (粘贴).
- If the pane asks you to sign in, sign in there, return to the chat, and click **Paste** (粘贴).
- If attachment confirmation times out, check the composer first. Click **Paste** only if the PDF is missing.
- If the site shows the matching file is still processing, the plugin waits up to about one more minute without attaching it again.
- Reopening a saved conversation skips the upload. Click **Re-upload** (重新上传) to start a new conversation with the same PDF.

When using ChatGPT in an external Windows browser, keep the target tab in the foreground. The plugin waits for the composer, pastes the PDF, and inserts the prompt after confirming the attachment filename.

## License

MIT
