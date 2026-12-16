# Zotero AI Reading (Windows)

<p align="right">
  <strong>中文</strong> | <a href="README.en.md">English</a>
</p>

Zotero AI Reading 是一个 Zotero 7+ 插件，用来把当前选中文献的 PDF 和预设提示词发送到网页 AI。它面向论文阅读场景：Zotero 负责管理文献和 PDF，网页 AI 作为外部阅读助手。

## 截图

<p align="center">
  <img src="image/Picture%201.png" alt="Zotero AI Reading context menu" width="820">
  <br>
  <sub>Zotero 右键菜单中的 Send PDF to Web AI</sub>
</p>

<p align="center">
  <img src="image/Picture%202.png" alt="Zotero AI Reading preferences" width="440">
  <br>
  <sub>插件偏好设置：选择网页 AI、传输模式和提示词</sub>
</p>

<p align="center">
  <img src="image/Picture%203.png" alt="Reader pane Web AI workflow" width="620">
  <br>
  <sub>Zotero 阅读器右侧 Web AI 面板</sub>
</p>

<p align="center">
  <img src="image/Picture%204.png" alt="External Web AI workflow" width="760">
  <br>
  <sub>外部网页 AI 打开与粘贴流程</sub>
</p>

<p align="center">
  <img src="image/Picture%205.png" alt="PDF and prompt transfer workflow" width="700">
  <br>
  <sub>PDF 文件和提示词传输模式</sub>
</p>

## 功能

- 在 Zotero 条目右键菜单中加入 **Send PDF to Web AI**。
- 自动找到当前选中文献的本地 PDF 附件。
- 根据固定提示和用户追加提示生成完整提示词。
- 支持 `{title}`、`{authors}`、`{pdfText}` 等占位符。
- 在阅读器内自动填写提示词，支持手动粘贴。
- 支持 ChatGPT、Claude、Grok、Gemini、ChatGLM、DeepSeek 和自定义 URL。
- Google Drive 模式会为 Google Drive for desktop 下的 PDF 生成可访问链接。
- 在 Windows 阅读器面板内向 ChatGPT、Claude 和 Gemini 直接添加 PDF，并显示附件状态。
- 支持向配置好的 http/https 网页 AI 自动粘贴。
- 支持在 Zotero 阅读器右侧打开 Web AI 面板，进行左右分栏阅读。
- 会按 PDF 和 AI 服务记录右侧面板变化后的会话 URL，再次打开时可继续历史对话。
- 右侧面板已有历史对话时，点击外部打开只打开该历史对话，不会重复自动粘贴 PDF 或提示词。
- 支持 Google Drive 链接、PDF 文件、PDF 文本三种传输模式。
- 提供 Zotero 偏好设置面板，用来配置网页 AI、传输模式、最大文本长度和追加提示词。

## 隐私

设置和历史对话链接保存在本机 Zotero 偏好设置中。插件不包含 API 密钥，也没有自建后端。根据传输模式，所选 AI 服务会收到 PDF 文件、Google Drive 链接或已索引的 PDF 文本。网页可能在点击发送前就开始上传附件，请先确认服务和文献是否选对。

## 重要限制

网页布局、账号权限和文件大小限制都会影响附件上传。插件根据当前输入框旁的附件状态判断是否可以填写提示词。文件是否能被解析取决于 AI 服务。

外部浏览器、其他 AI 服务以及不支持直接传递文件的旧版运行环境仍可能需要系统剪贴板。请让目标页面保持在前台。

## 安装

Windows 用户请下载 [zotero-ai-reading-0.4.144.xpi](https://raw.githubusercontent.com/zhonghaoyi/zotero-ai-reading/windows/dist/zotero-ai-reading-0.4.144.xpi)。macOS 用户请前往 [main 分支](https://github.com/zhonghaoyi/zotero-ai-reading/tree/main)。

在 Zotero 的插件管理器中打开齿轮菜单，选择「从文件安装插件」，再选择下载的 XPI。

也可以在项目根目录用 PowerShell 构建安装包。

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-xpi.ps1
```

## 开发安装

在项目根目录用 Node.js 运行离线回归测试。测试使用模拟页面，不会向 AI 服务上传文件。

```powershell
node scripts/verify-windows-reader.js
node scripts/verify-reader-pane-upload.js
node scripts/verify-windows-send.js
```

可以通过 Zotero 的 extension proxy 从源码加载插件。先在 Zotero profile 的 `extensions` 目录中创建一个文件，文件名为插件 ID：

```text
zoteroaireading@zhonghaoyi.dev
```

文件内容写入本项目目录的绝对路径。完成后重启 Zotero。

## 提示词占位符

提示词模板支持：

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

如果没有显式写入 `{pdfText}`，并且当前传输模式包含 PDF 文本，插件会自动把文本摘录附加到提示词后面。

## PDF 文件模式

在 Windows 上选择「PDF 文件」，勾选「阅读器右侧面板打开」和「打开网页后自动粘贴」，然后用阅读器的 AI 按钮或条目右键菜单打开面板。关闭自动粘贴时，插件会把 PDF 放入剪贴板。

在支持直接传递文件的 Zotero 环境中，插件会等待 ChatGPT、Claude 或 Gemini 的输入框就绪。确认当前 PDF 的附件后，插件才会填写提示词，并保留已有草稿。外部粘贴延迟设置不影响这个流程。

- Claude 恢复草稿时，只有提示词仍与模板一致，插件才会替换之前自动添加的 PDF。如果你已编辑草稿，插件会保留附件并暂停上传。请检查草稿，移除旧 PDF 后再点「粘贴」。
- 若提示需要登录，请在面板内登录，回到对话页后点「粘贴」。
- 若提示未确认附件，请先检查输入框旁是否已有 PDF。没有附件时再点「粘贴」重试。
- 若页面显示当前 PDF 仍在处理中，插件会继续等待约一分钟，不会自动重复添加文件。
- 恢复历史对话时不会重复上传。需要在新对话中添加同一篇文献时，点「重新上传」。

在 Windows 外部浏览器中使用 ChatGPT 时，请保持目标标签页在前台。插件会等待输入框就绪，粘贴 PDF，并在确认附件文件名后填入提示词。

## 许可证

MIT
