#!/usr/bin/env python3
"""Build zotero-copy-pdf.xpi from manifest.json + bootstrap.js.

Usage (repo root):
    python3 build_xpi.py
"""
import json
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = ["manifest.json", "bootstrap.js"]
OUT = os.path.join(HERE, "zotero-copy-pdf.xpi")
REQUIRED_ID = "zotero-copy-pdf@workbuddy"


def main():
    with open(os.path.join(HERE, "manifest.json"), encoding="utf-8") as fh:
        man = json.load(fh)

    # Fail on the manifest mistakes that cost real debugging time before.
    assert man["manifest_version"] == 2, "manifest_version must be 2"
    assert man["applications"]["zotero"]["id"] == REQUIRED_ID, "unexpected add-on id"
    # Gecko's XPIInstall.loadManifest() throws without it, and Zotero then only
    # says "may not be compatible with this version" (ERROR_CORRUPT_FILE).
    assert man["applications"]["zotero"].get("update_url"), (
        "applications.zotero.update_url is required"
    )

    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as zf:
        for name in FILES:
            zf.write(os.path.join(HERE, name), name)

    print(f"{OUT}  (v{man['version']}, {os.path.getsize(OUT)} bytes)")


if __name__ == "__main__":
    main()
