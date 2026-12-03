<div align="center">

# Copy PDF File

在 Zotero 右键菜单里加两项：**复制 PDF 文件路径** / **复制 PDF 文件**

[![Zotero](https://img.shields.io/badge/Zotero-7%20%7C%209%20%7C%2010-green?style=flat-square&logo=zotero&logoColor=CC2936)](https://www.zotero.org)
[![Release](https://img.shields.io/github/v/release/Zzt-flash/zotero-copy-pdf?style=flat-square)](https://github.com/Zzt-flash/zotero-copy-pdf/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Zzt-flash/zotero-copy-pdf/latest/total?style=flat-square)](https://github.com/Zzt-flash/zotero-copy-pdf/releases/latest)
[![License](https://img.shields.io/github/license/Zzt-flash/zotero-copy-pdf?style=flat-square)](./LICENSE)

<img src="docs/menu.png" width="560">

</div>

## 功能

- **复制 PDF 文件路径** — 绝对路径写入剪贴板，例如 `D:\Zotero\storage\ABCD1234\paper.pdf`
- **复制 PDF 文件** — PDF 文件本身放进剪贴板，可直接粘贴到资源管理器、微信 / QQ、邮件客户端

标签页右键和条目列表右键都能用；翻译后的 PDF 复制的是当前打开的那一个文件；没有 PDF 时这两项自动隐藏。

## 安装

1. 从 [Releases](https://github.com/Zzt-flash/zotero-copy-pdf/releases/latest) 下载 `zotero-copy-pdf.xpi`
2. Zotero → `工具` → `插件` → 齿轮 → **从文件安装插件**，选中该文件（无需重启）

## 说明

- 「复制文件」用 Windows 剪贴板（CF_HDROP），目前仅 Windows 可用；「复制路径」全平台可用。
- 复制文件约 0.5 秒（内部调用一次 PowerShell），右下角出现提示后自动消失；复制路径是即时的，无提示。
- 只处理 PDF 附件，EPUB / 网页快照不会出现这两项。

## 开发

```bash
python3 build_xpi.py    # -> zotero-copy-pdf.xpi
```

源码就两个文件：`manifest.json` + `bootstrap.js`。标签页菜单走 Zotero 官方的 `Zotero.MenuManager`，条目菜单直接注入 `#zotero-itemmenu`。

## 许可

[AGPL-3.0](./LICENSE)
