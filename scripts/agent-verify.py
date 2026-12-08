#!/usr/bin/env python3
import os, shutil, sys
b = os.environ.get("RONIN_BIN") or shutil.which("ronin") or os.path.expanduser("~/.local/bin/ronin")
if not os.path.isfile(b): sys.exit(f"ronin binary not found: {b}")
os.environ["RONIN_VERIFY_SHIM_ROOT"] = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
os.execv(b, [b, "verify", *sys.argv[1:]])
