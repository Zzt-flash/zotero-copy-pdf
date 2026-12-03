/*
 * Copy PDF File -- a tiny bootstrapped Zotero plugin (Zotero 7 / 9 / 10).
 *
 * Adds two entries to the context menus you get by right-clicking
 *   - a tab in Zotero's tab bar   (registered through Zotero.MenuManager,
 *                                  target "main/tab")
 *   - an item in the item list    (injected straight into
 *                                  #zotero-itemmenu; MenuManager would push
 *                                  it into the crowded "more plugins"
 *                                  submenu on a long item context menu)
 *
 *   1) 复制 PDF 文件路径  -- absolute Windows path of the PDF, as plain text
 *   2) 复制 PDF 文件      -- the PDF itself on the clipboard as a file
 *                            (CF_HDROP, so it can be pasted into Explorer,
 *                             WeChat / QQ, mail clients, Word, ...)
 *
 * Everything is registered through Zotero.MenuManager, so Zotero itself
 * creates / removes the <menuitem> elements; there is no DOM surgery here and
 * nothing is written to the library database.
 *
 * Why PowerShell for (2): Zotero/Gecko can only put text on the clipboard.
 * A file drop list needs the Win32 clipboard API, so this calls
 * powershell.exe -STA with a tiny script that builds a DataObject containing
 * CF_HDROP and flushes it to the clipboard. The script is passed via
 * -EncodedCommand (UTF-16LE base64), so paths with spaces, quotes, `%`, or
 * non-ASCII characters need no shell quoting at all.
 *
 * Uninstall: disable/remove the plugin in Tools -> Plugins. The menu entries
 * disappear immediately; no restart required.
 */

/* eslint-disable no-var */
if (typeof Zotero == "undefined") {
	var Zotero;
}

var CopyPdfFile = {
	pluginID: "zotero-copy-pdf@workbuddy",
	version: "1.0.7",
	registeredMenuIDs: [],
	copying: false,
	oast: null,
	toastTimer: null,
	itemMenuClass: "copy-pdf-file-menuitem",

	/* ------------------------------------------------------------------ *
	 * UI strings
	 * ------------------------------------------------------------------ */
	strings() {
		var locale = String((Zotero && Zotero.locale) || "").toLowerCase();
		var zh = locale.indexOf("zh") === 0;
		if (zh) {
			return {
				copyPath: "复制 PDF 文件路径",
				copyFile: "复制 PDF 文件",
				copiedFile: "已复制 PDF 文件",
				copyFailed: "复制 PDF 文件失败",
				windowsOnly: "复制文件仅支持 Windows"
			};
		}
		return {
			copyPath: "Copy PDF File Path",
			copyFile: "Copy PDF File",
			copiedFile: "PDF file copied",
			copyFailed: "Failed to copy PDF file",
			windowsOnly: "Copying files is only supported on Windows"
		};
	},

	/* ------------------------------------------------------------------ *
	 * Resolving "the PDF behind this menu"
	 * ------------------------------------------------------------------ */
	// Absolute path of a PDF attachment, or null if it is not a usable PDF file.
	filePathOf(item) {
		try {
			if (!item || typeof item.isAttachment !== "function" || !item.isAttachment()) {
				return null;
			}
			if (item.attachmentContentType !== "application/pdf") {
				return null;
			}
			var path = item.getFilePath();
			if (!path) {
				return null;
			}
			try {
				if (!Zotero.File.pathToFile(path).exists()) {
					return null;
				}
			}
			catch (e) {
				// pathToFile/exists() failing is not fatal; let PowerShell report it
			}
			return path;
		}
		catch (e) {
			return null;
		}
	},

	// The attachment itself, or (for a regular item) its first usable PDF child.
	attachmentFor(item) {
		try {
			if (!item || typeof item.isAttachment !== "function") {
				return null;
			}
			if (item.isAttachment()) {
				return this.filePathOf(item) ? item : null;
			}
			if (!item.isRegularItem()) {
				return null;
			}
			var ids = item.getAttachments() || [];
			for (var i = 0; i < ids.length; i++) {
				var att = Zotero.Items.get(ids[i]);
				if (this.filePathOf(att)) {
					return att;
				}
			}
		}
		catch (e) {
			this.logError(e);
		}
		return null;
	},

	// All PDF paths for the items a context menu was opened on (deduplicated).
	pdfPaths(context) {
		var paths = [];
		try {
			var items = (context && context.items) || [];
			for (var i = 0; i < items.length; i++) {
				var att = this.attachmentFor(items[i]);
				if (!att) continue;
				var path = this.filePathOf(att);
				if (path && paths.indexOf(path) === -1) {
					paths.push(path);
				}
			}
		}
		catch (e) {
			this.logError(e);
		}
		return paths;
	},

	baseName(path) {
		var parts = String(path).split(/[\\\/]/);
		return parts[parts.length - 1] || String(path);
	},

	/* ------------------------------------------------------------------ *
	 * Clipboard
	 * ------------------------------------------------------------------ */
	copyPath(paths) {
		// silent, like Zotero's own "Copy Item Link" -- no toast spam when
		// copying several paths in a row
		Zotero.Utilities.Internal.copyTextToClipboard(paths.join("\n"));
	},

	async copyFiles(paths) {
		if (!Zotero.isWin) {
			this.notify(this.strings().windowsOnly);
			return;
		}
		if (this.copying) {
			return;
		}
		this.copying = true;
		var proc = null;
		var timer = null;
		try {
			var { Subprocess } = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
			proc = await Subprocess.call({
				command: this.powerShellPath(),
				arguments: [
					"-NoProfile",
					"-NonInteractive",
					"-STA",
					// no -WindowStyle: Zotero spawns the process with
					// CREATE_NO_WINDOW, and asking PowerShell to hide a console
					// that does not exist makes it hang for ~30s and fail
					"-ExecutionPolicy", "Bypass",
					"-EncodedCommand", this.encodePowerShell(this.powerShellScript(paths))
				],
				stderr: "pipe"
			});

			// Never leave the menu hanging if PowerShell wedges
			timer = setTimeout(function (p) {
				try { p.kill(); } catch (e) {}
			}, 15000, proc);

			var stdout = "";
			var stderr = "";
			var chunk;
			while ((chunk = await proc.stdout.readString())) stdout += chunk;
			while ((chunk = await proc.stderr.readString())) stderr += chunk;
			var { exitCode } = await proc.wait();

			if (exitCode === 0 && stdout.indexOf("OK") !== -1) {
				this.notify(this.strings().copiedFile, this.baseName(paths[0]));
			}
			else {
				this.log("powershell exit=" + exitCode + " stdout=" + stdout.trim() +
					" stderr=" + stderr.replace(/\s+/g, " ").slice(0, 400));
				this.notify(this.strings().copyFailed);
			}
		}
		catch (e) {
			this.logError(e);
			this.notify(this.strings().copyFailed);
		}
		finally {
			if (timer) clearTimeout(timer);
			this.copying = false;
		}
	},

	powerShellPath() {
		try {
			var sys32 = Services.dirsvc.get("SysD", Components.interfaces.nsIFile).path;
			return sys32 + "\\WindowsPowerShell\\v1.0\\powershell.exe";
		}
		catch (e) {
			return "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
		}
	},

	// Builds a PowerShell script that puts `paths` on the clipboard as CF_HDROP.
	powerShellScript(paths) {
		var quoted = paths.map(function (p) {
			return "'" + String(p).replace(/'/g, "''") + "'";
		}).join(", ");
		return [
			"$ErrorActionPreference = 'Stop'",
			"Add-Type -AssemblyName System.Windows.Forms",
			"$files = New-Object System.Collections.Specialized.StringCollection",
			"$paths = @(" + quoted + ")",
			"foreach ($p in $paths) {",
			"  if (Test-Path -LiteralPath $p) { [void]$files.Add((Resolve-Path -LiteralPath $p).ProviderPath) }",
			"}",
			"if ($files.Count -eq 0) { Write-Output 'NOFILE'; exit 2 }",
			"$data = New-Object System.Windows.Forms.DataObject",
			"$data.SetFileDropList($files)",
			// copy=true flushes the data, so it survives this process exiting
			"[System.Windows.Forms.Clipboard]::SetDataObject($data, $true)",
			"Write-Output ('OK ' + $files.Count)"
		].join("\r\n");
	},

	// -EncodedCommand wants base64 of the UTF-16LE bytes; no shell quoting needed
	encodePowerShell(script) {
		var bytes = new Uint8Array(script.length * 2);
		for (var i = 0; i < script.length; i++) {
			var code = script.charCodeAt(i);
			bytes[i * 2] = code & 0xff;
			bytes[i * 2 + 1] = (code >> 8) & 0xff;
		}
		// Hand-rolled base64: the bootstrap sandbox has no btoa()
		var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
		var out = "";
		for (var j = 0; j < bytes.length; j += 3) {
			var b0 = bytes[j];
			var b1 = j + 1 < bytes.length ? bytes[j + 1] : null;
			var b2 = j + 2 < bytes.length ? bytes[j + 2] : null;
			out += chars.charAt(b0 >> 2);
			out += chars.charAt(((b0 & 3) << 4) | (b1 === null ? 0 : b1 >> 4));
			out += b1 === null ? "=" : chars.charAt(((b1 & 15) << 2) | (b2 === null ? 0 : b2 >> 6));
			out += b2 === null ? "=" : chars.charAt(b2 & 63);
		}
		return out;
	},

	/* ------------------------------------------------------------------ *
	 * Feedback
	 *
	 * One toast at a time. Zotero's startCloseTimer() has been seen to not
	 * fire (a failure toast then sat in the corner forever and every later
	 * success toast was tiled next to it), so we close our previous toast
	 * first, sweep leftovers from earlier plugin instances, and keep an
	 * independent fallback timer.
	 * ------------------------------------------------------------------ */
	notify(headline, description) {
		try {
			this.closeToast();
			this.closeStaleToasts();

			var pw = new Zotero.ProgressWindow({ closeOnClick: true });
			pw.changeHeadline(headline);
			if (description) {
				pw.addDescription(description);
			}
			pw.show();
			pw.startCloseTimer(2500);

			this.toast = pw;
			var self = this;
			this.toastTimer = setTimeout(function () {
				if (self.toast === pw) {
					self.closeToast();
				}
			}, 4000);
		}
		catch (e) {
			this.logError(e);
		}
	},

	closeToast() {
		try {
			if (this.toastTimer) {
				clearTimeout(this.toastTimer);
				this.toastTimer = null;
			}
			var pw = this.toast;
			this.toast = null;
			if (pw) {
				pw.close();
			}
		}
		catch (e) {
			this.logError(e);
		}
	},

	// Close progress windows that show one of our headlines (left over from a
	// previous version's plugin scope, which we can no longer reach).
	closeStaleToasts() {
		try {
			var strings = this.strings();
			var mine = [strings.copiedFile, strings.copyFailed, strings.windowsOnly];
			var e = Services.wm.getEnumerator(null);
			while (e.hasMoreElements()) {
				var w = e.getNext();
				try {
					var doc = w.document;
					if (!doc || !/progressWindow\.xhtml$/.test(doc.documentURI || "")) continue;
					var label = doc.querySelector("#zotero-progress-text-headline label");
					if (label && mine.indexOf(label.getAttribute("value")) !== -1) {
						w.close();
					}
				}
				catch (err) {
					// a window may be mid-close; ignore
				}
			}
		}
		catch (e) {
			this.logError(e);
		}
	},

	/* ------------------------------------------------------------------ *
	 * Menus
	 * ------------------------------------------------------------------ */
	buildMenus(withSeparator) {
		var self = this;
		var menus = [];

		if (withSeparator) {
			menus.push({
				menuType: "separator",
				onShowing(event, context) {
					context.setVisible(self.pdfPaths(context).length > 0);
				}
			});
		}

		menus.push({
			menuType: "menuitem",
			onShowing(event, context) {
				var paths = self.pdfPaths(context);
				context.menuElem.setAttribute("label", self.strings().copyPath);
				context.setVisible(paths.length > 0);
			},
			onCommand(event, context) {
				var paths = self.pdfPaths(context);
				if (!paths.length) return;
				self.copyPath(paths);
			}
		});

		menus.push({
			menuType: "menuitem",
			onShowing(event, context) {
				var paths = self.pdfPaths(context);
				context.menuElem.setAttribute("label", self.strings().copyFile);
				context.setVisible(paths.length > 0);
			},
			onCommand(event, context) {
				var paths = self.pdfPaths(context);
				if (!paths.length) return;
				return self.copyFiles(paths);
			}
		});

		return menus;
	},

	/* ------------------------------------------------------------------ *
	 * Tab context menu (Zotero.MenuManager)
	 * ------------------------------------------------------------------ */
	registerTabMenu() {
		if (this.registeredMenuIDs.length) {
			return;
		}
		if (!Zotero.MenuManager || typeof Zotero.MenuManager.registerMenu !== "function") {
			this.log("Zotero.MenuManager not available -- tab menu not added");
			return;
		}
		try {
			var result = Zotero.MenuManager.registerMenu({
				menuID: "zotero-copy-pdf-tab",
				pluginID: this.pluginID,
				target: "main/tab",
				menus: this.buildMenus(true)
			});
			if (result) {
				this.registeredMenuIDs.push("zotero-copy-pdf-tab");
				this.log("registered tab menu");
			}
			else {
				this.log("failed to register tab menu");
			}
		}
		catch (e) {
			this.logError(e);
		}
	},

	unregisterTabMenu() {
		if (Zotero.MenuManager) {
			for (var i = 0; i < this.registeredMenuIDs.length; i++) {
				try {
					Zotero.MenuManager.unregisterMenu(this.registeredMenuIDs[i]);
				}
				catch (e) {
					this.logError(e);
				}
			}
		}
		this.registeredMenuIDs = [];
	},

	/* ------------------------------------------------------------------ *
	 * Item context menu (injected into #zotero-itemmenu)
	 * ------------------------------------------------------------------ */
	setupItemMenu(win) {
		try {
			var doc = win && win.document;
			if (!doc) return;
			var popup = doc.getElementById("zotero-itemmenu");
			if (!popup || popup.querySelector("." + this.itemMenuClass)) return;

			var self = this;
			var sep = doc.createXULElement("menuseparator");
			sep.classList.add(this.itemMenuClass, "copy-pdf-file-separator");

			var pathItem = doc.createXULElement("menuitem");
			pathItem.classList.add(this.itemMenuClass, "copy-pdf-file-path");
			pathItem.setAttribute("label", this.strings().copyPath);
			pathItem.addEventListener("command", function () {
				var paths = self.pdfPaths(self.itemMenuContext(win));
				if (paths.length) self.copyPath(paths);
			});

			var fileItem = doc.createXULElement("menuitem");
			fileItem.classList.add(this.itemMenuClass, "copy-pdf-file-file");
			fileItem.setAttribute("label", this.strings().copyFile);
			fileItem.addEventListener("command", function () {
				var paths = self.pdfPaths(self.itemMenuContext(win));
				if (paths.length) self.copyFiles(paths);
			});

			// sit right under "打开文件目录" / "在文件管理器中显示" when Zotero
			// provides it, otherwise at the end of the menu
			var nodes = [sep, pathItem, fileItem];
			var anchor = popup.querySelector(".zotero-menuitem-show-file");
			if (anchor && anchor.parentNode === popup && anchor.nextSibling) {
				var ref = anchor.nextSibling;
				for (var i = 0; i < nodes.length; i++) {
					popup.insertBefore(nodes[i], ref);
				}
			}
			else {
				for (var j = 0; j < nodes.length; j++) {
					popup.appendChild(nodes[j]);
				}
			}

			popup.addEventListener("popupshowing", function (event) {
				if (event.target !== popup) return;
				self.updateItemMenu(win, popup);
			});
			this.log("item menu injected");
		}
		catch (e) {
			this.logError(e);
		}
	},

	itemMenuContext(win) {
		try {
			var pane = win && win.ZoteroPane;
			return { items: (pane && pane.getSelectedItems()) || [] };
		}
		catch (e) {
			return { items: [] };
		}
	},

	updateItemMenu(win, popup) {
		try {
			var show = this.pdfPaths(this.itemMenuContext(win)).length > 0;
			var nodes = popup.querySelectorAll("." + this.itemMenuClass);
			for (var i = 0; i < nodes.length; i++) {
				nodes[i].hidden = !show;
			}
		}
		catch (e) {
			this.logError(e);
		}
	},

	teardownItemMenu(win) {
		try {
			var doc = win && win.document;
			if (!doc) return;
			var nodes = doc.querySelectorAll("#zotero-itemmenu ." + this.itemMenuClass);
			for (var i = 0; i < nodes.length; i++) {
				nodes[i].remove();
			}
		}
		catch (e) {
			this.logError(e);
		}
	},

	/* ------------------------------------------------------------------ *
	 * Logging
	 * ------------------------------------------------------------------ */
	log(msg) {
		try { Zotero.debug("[copy-pdf-file] " + msg); } catch (e) {}
	},

	logError(e) {
		try { Zotero.logError(e); } catch (err) {}
	}
};

function startup({ id, version, rootURI }, reason) {
	try {
		if (version) {
			CopyPdfFile.version = version;
		}
		// handy for poking at the plugin from Tools -> Developer -> Run JS
		Zotero.CopyPdfFile = CopyPdfFile;
		var ready = Zotero.initializationPromise || Zotero.uiReadyPromise;
		var run = function () {
			CopyPdfFile.registerTabMenu();
			// clean up a toast a previous plugin instance may have left behind
			CopyPdfFile.closeStaleToasts();
			var wins = Zotero.getMainWindows ? Zotero.getMainWindows() : [];
			for (var i = 0; i < wins.length; i++) {
				CopyPdfFile.setupItemMenu(wins[i]);
			}
		};
		if (ready && ready.then) {
			ready.then(run);
		}
		else {
			run();
		}
		CopyPdfFile.log("started v" + CopyPdfFile.version);
	}
	catch (e) {
		CopyPdfFile.logError(e);
	}
}

// Zotero 7 passes { window }
function onMainWindowLoad(arg) {
	try {
		CopyPdfFile.setupItemMenu((arg && arg.window) || arg);
	}
	catch (e) {
		CopyPdfFile.logError(e);
	}
}

function onMainWindowUnload(arg) {
	try {
		CopyPdfFile.teardownItemMenu((arg && arg.window) || arg);
	}
	catch (e) {
		CopyPdfFile.logError(e);
	}
}

function shutdown(data, reason) {
	// Zotero is going away: nothing to clean up
	if (reason === APP_SHUTDOWN) {
		return;
	}
	try {
		CopyPdfFile.closeToast();
		CopyPdfFile.unregisterTabMenu();
		var wins = Zotero.getMainWindows ? Zotero.getMainWindows() : [];
		for (var i = 0; i < wins.length; i++) {
			CopyPdfFile.teardownItemMenu(wins[i]);
		}
	}
	catch (e) {
		CopyPdfFile.logError(e);
	}
}

function install(data, reason) {}

function uninstall(data, reason) {}
