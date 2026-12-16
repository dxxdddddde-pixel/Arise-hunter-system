// Render the single SVG master at high resolution, then downsample for crisp small icons.
const { chromium } = require("../../build/audit.cjs");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
    await page.setContent('<style>body{margin:0}svg{display:block;width:1024px;height:1024px}</style>' +
      fs.readFileSync(path.join(__dirname, "icon.svg"), "utf8"));
    await page.screenshot({ path: path.join(__dirname, "icon-1024.png") });
    execFileSync("python", ["-c", `
from PIL import Image
from pathlib import Path
p = Path(r"${__dirname}")
master = Image.open(p / "icon-1024.png").convert("RGB")
for name, size in [("icon-512.png",512),("icon-192.png",192),("apple-touch-icon.png",180),("favicon-32.png",32)]:
    master.resize((size,size), Image.Resampling.LANCZOS).save(p / name)
    with Image.open(p / name) as result:
        assert result.size == (size,size) and result.mode == "RGB"
`]);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
