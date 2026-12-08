"""Create the updater payload from the same ZIP offered for manual installs."""

import base64
import json
import re
import sys
from pathlib import Path
from zipfile import ZipFile


def main():
    archive, output = map(Path, sys.argv[1:])
    with ZipFile(archive) as package:
        names = package.namelist()
        if len(names) != len(set(names)) or any(
            not re.fullmatch(r"[a-z0-9][a-z0-9-]*\.(js|css|html|json|png|md)", name, re.I)
            for name in names
        ):
            raise ValueError("Invalid top-level files in the Chrome extension ZIP")

        files = {
            name: base64.b64encode(package.read(name)).decode("ascii")
            for name in sorted(names)
        }
        manifest = json.loads(package.read("manifest.json"))
    output.write_text(json.dumps({"version": manifest["version"], "files": files}, separators=(",", ":")))


if __name__ == "__main__":
    main()
