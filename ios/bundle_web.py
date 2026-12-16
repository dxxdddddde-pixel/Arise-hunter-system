"""Build a local-only dashboard for the HealthKit target."""
from pathlib import Path
import re
import shutil
import sys

root = Path(__file__).resolve().parents[1]
dest = Path(sys.argv[1])
(dest / "js").mkdir(parents=True)
if dest.name == "Web" and dest.parent.suffix == ".app":
    shutil.copyfile(root / "ios/ARISE/ARISE/PrivacyInfo.xcprivacy", dest.parent / "PrivacyInfo.xcprivacy")
shutil.copytree(root / "assets", dest / "assets", ignore=shutil.ignore_patterns("*-source.png", "dashboard-logo.png", "*.cjs", "icon.svg"))
shutil.copyfile(root / "styles.css", dest / "styles.css")


# Only bundle the dashboard and the native adapter. No third-party code runs
# in the WebView that receives HealthKit data.
scripts = ["scoring", "health-model", "data", "ui", "profile", "score-details", "lean", "training", "body", "apple-health", "app"]
for name in scripts:
    folder = "ios" if name == "apple-health" else "js"
    shutil.copyfile(root / folder / f"{name}.js", dest / "js" / f"{name}.js")

html = (root / "index.html").read_text(encoding="utf-8")
html = html.replace("<!-- LINK -->", (root / "ios/hydration.html").read_text(encoding="utf-8"))
html = re.sub(r'<article class="panel cloud-panel">.*?</article>', '', html, flags=re.S)
html = re.sub(r'<details class="panel" id="appleHealthGuide".*?</details>', '', html, flags=re.S)
html = re.sub(r'<script\b[^>]*>.*?</script>', '', html, flags=re.S)
html = re.sub(r'<link rel="manifest"[^>]*>', '', html)
policy = "default-src 'none'; script-src 'self' file:; style-src 'self' file: 'unsafe-inline'; img-src 'self' file: data:; font-src 'self' file:; base-uri 'none'; form-action 'none'"
html = html.replace("<head>", f'<head>\n  <meta http-equiv="Content-Security-Policy" content="{policy}">')
tags = "\n".join(f'  <script src="js/{name}.js"></script>' for name in scripts)
(dest / "index.html").write_text(html.replace("</body>", tags + "\n</body>"), encoding="utf-8")
