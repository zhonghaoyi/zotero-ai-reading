# Zotero AI Reading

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
- 支持自动填写提示词和手动粘贴。
- 支持 ChatGPT、Claude、Grok、Gemini、ChatGLM、DeepSeek 和自定义 URL。
- Google Drive 模式会为 Google Drive for desktop 下的 PDF 生成可访问链接。
- 在 macOS 阅读器面板内向 ChatGPT、Claude 和 Gemini 直接添加 PDF，并显示附件状态。
- 支持向配置好的 http/https 网页 AI 自动粘贴。
- 支持在 Zotero 阅读器右侧打开 Web AI 面板，进行左右分栏阅读。
- 会按 PDF 和 AI 服务记录右侧面板变化后的会话 URL，再次打开时可继续历史对话。
- 右侧面板已有历史对话时，点击外部打开只打开该历史对话，不会重复自动粘贴 PDF 或提示词。
- 支持 Google Drive 链接、PDF 文件、PDF 文本三种传输模式。
- 提供 Zotero 偏好设置面板，用来配置网页 AI、传输模式、最大文本长度和追加提示词。

## 隐私

设置和历史对话链接保存在本机 Zotero 偏好设置中。插件不包含 API 密钥，也没有自建后端。根据传输模式，所选 AI 服务会收到 PDF 文件、Google Drive 链接或已索引的 PDF 文本。网页可能在点击发送前就开始上传附件，请先确认服务和文献是否选对。

## 上传限制

网页布局、登录状态、账号权限和文件大小都可能影响上传。插件会在确认当前 PDF 的附件卡片后填写提示词。能否解析文件取决于 AI 服务。外部浏览器和其他服务仍可能需要系统剪贴板。

## 安装

macOS 用户请下载 [zotero-ai-reading-0.4.123.xpi](https://raw.githubusercontent.com/zhonghaoyi/zotero-ai-reading/main/dist/zotero-ai-reading-0.4.123.xpi)。Windows 用户请前往 [Windows 分支](https://github.com/zhonghaoyi/zotero-ai-reading/tree/windows)。

请确认下载到的是 `.xpi` 文件，不是 GitHub 的 `Source code` 压缩包、仓库页面 HTML，或被浏览器自动解压后的文件。Zotero 只能安装 XPI；如果把源码 zip 或错误文件选进 Zotero，可能会显示 `it may be incompatible with this version of Zotero`。

然后在 Zotero 中安装：

```text
Tools -> Add-ons -> Install Add-on From File...
```

也可以从源码构建：

```bash
bash scripts/build-xpi.sh
```

生成文件位于：

```text
dist/zotero-ai-reading-0.4.123.xpi
```

## 开发安装

在项目根目录运行 `node --test tests/reader-pdf.test.js` 即可进行离线测试。测试使用模拟页面，不会上传文件。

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

在设置中选择「PDF 文件」，开启右侧阅读面板和自动粘贴。插件会等待 ChatGPT、Claude 或 Gemini 的输入框就绪后再添加文件。若未确认附件，请先检查输入框旁是否已有 PDF，没有时再点「粘贴」。恢复历史对话时不会重复上传。如需新开对话，点「重新上传」。

Claude 恢复草稿时，只有提示词仍与模板一致，插件才会替换之前自动添加的 PDF。如果你已编辑草稿，插件会保留附件并暂停上传。请检查草稿，移除旧 PDF 后再点「粘贴」。

关闭自动粘贴时，插件会将 PDF 放入剪贴板以便手动粘贴。

## 许可证

MIT
