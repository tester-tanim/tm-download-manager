// Renders every icon file from the SVGs in app/src-tauri/icons:
// source-16.svg for 16 px, source-small.svg for 20-32 px and source.svg above that.
// Needs `npm ci` in app/ first (it uses the Tauri CLI's SVG renderer).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const icons = join(root, "app/src-tauri/icons");
const extension = join(root, "extension/static/icons");
const tauri = join(root, "app/node_modules/@tauri-apps/cli/tauri.js");
const work = mkdtempSync(join(tmpdir(), "tmdm-icons-"));

/** Runs `tauri icon` on `svg`; returns the folder it wrote to. */
function tauriIcon(svg, ...options) {
  const out = mkdtempSync(join(work, "out-"));
  execFileSync(process.execPath, [tauri, "icon", svg, ...options, "-o", out], { stdio: "pipe" });
  return out;
}

/** PNGs of `svg` at `sizes`, keyed by size. */
function render(svg, sizes) {
  const out = tauriIcon(svg, "--png", sizes.join(","));
  return Object.fromEntries(sizes.map((n) => [n, readFileSync(join(out, `${n}x${n}.png`))]));
}

/** An .ico file holding PNG images, given as [size, png] pairs. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  let at = head.length;
  images.forEach(([size, png], i) => {
    const entry = 6 + 16 * i;
    head[entry] = size % 256; // 0 means 256
    head[entry + 1] = size % 256;
    head.writeUInt16LE(1, entry + 4); // planes
    head.writeUInt16LE(32, entry + 6); // bits per pixel
    head.writeUInt32LE(png.length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...images.map(([, png]) => png)]);
}

try {
  const small = join(icons, "source-small.svg");
  const large = join(icons, "source.svg");
  const a = render(join(icons, "source-16.svg"), [16]);
  const b = render(small, [20, 24, 32]);
  const c = render(large, [40, 48, 64, 128, 256]);

  // The tray shows an amber dot while something is downloading.
  const busySvg = join(work, "busy.svg");
  const dot = '<circle cx="824" cy="832" r="168" fill="#fbbf24" stroke="#0b2127" stroke-width="56"/>';
  writeFileSync(busySvg, readFileSync(small, "utf8").replace("</svg>", `${dot}</svg>`));
  const busy = render(busySvg, [32]);

  const defaults = tauriIcon(large);
  for (const name of ["icon.icns", "icon.png"]) {
    writeFileSync(join(icons, name), readFileSync(join(defaults, name)));
  }
  writeFileSync(
    join(icons, "icon.ico"),
    ico([
      [16, a[16]],
      [20, b[20]],
      [24, b[24]],
      [32, b[32]],
      [40, c[40]],
      [48, c[48]],
      [64, c[64]],
      [256, c[256]],
    ]),
  );
  writeFileSync(join(icons, "32x32.png"), b[32]);
  writeFileSync(join(icons, "128x128.png"), c[128]);
  writeFileSync(join(icons, "128x128@2x.png"), c[256]);
  writeFileSync(join(icons, "tray-idle.png"), b[32]);
  writeFileSync(join(icons, "tray-busy.png"), busy[32]);

  writeFileSync(join(extension, "icon-16.png"), a[16]);
  writeFileSync(join(extension, "icon-32.png"), b[32]);
  writeFileSync(join(extension, "icon-48.png"), c[48]);
  writeFileSync(join(extension, "icon-128.png"), c[128]);
  console.log("Icons written.");
} finally {
  rmSync(work, { recursive: true, force: true });
}
