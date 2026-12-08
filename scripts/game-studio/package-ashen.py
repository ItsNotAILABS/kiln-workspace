"""Package the reviewed Mercy Bell build as a downloadable Studio showcase."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

REVISION = "93377be9a0e25e7bc1b27f1fe3972f3f3777f721"
REPO = "https://github.com/FreddyCreates/Ashen-Reach"

def package(checkout, output):
    # Only export committed files, so dirty worktrees cannot mislabel a release.
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        archive = root / "source.zip"
        subprocess.run(["git", "-C", checkout, "archive", "--format=zip", "-o", archive, REVISION], check=True)
        with ZipFile(archive) as source:
            source.extractall(root)
        subprocess.run(["node", "--test", *sorted((root / "test").glob("*.mjs"))], cwd=root, check=True)
        subprocess.run([sys.executable, "release/build.py"], cwd=root, check=True)
        release = root / "release-output"
        subprocess.run([sys.executable, "release/smoke.py", *release.glob("*.zip")], cwd=root, check=True)
        game = (release / "Play Ashen Reach.html").read_bytes()
        digest = hashlib.sha256(game).hexdigest()
        metadata = {"title":"Operation Mercy Bell","repository":REPO,"commit":REVISION,"entry":"play.html","sha256":digest}
        with ZipFile(root / "showcase.zip", "w", ZIP_DEFLATED) as bundle:
            bundle.writestr("index.html", Path(__file__).with_name("showcase.html").read_bytes())
            bundle.writestr("play.html", game)
            bundle.writestr("release.json", json.dumps(metadata, indent=2))
            bundle.write(root / "dist/art/hero-0.webp", "peregrine.webp")
            bundle.write(root / "LICENSE", "LICENSE")
            bundle.write(root / "dist/THREE-LICENSE", "THREE-LICENSE")
        output.write_bytes((root / "showcase.zip").read_bytes())

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    package(args.checkout.resolve(), args.output)
