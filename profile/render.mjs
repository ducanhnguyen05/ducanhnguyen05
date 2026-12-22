// Draws every card in profile/cards/ and writes README.md.
// Edit profile/config.json, then run: npm run build
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as fontkit from "fontkit";
import sharp from "sharp";
import * as icons from "simple-icons";
import * as icons11 from "simple-icons-11"; // still has LinkedIn and Azure

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const require = createRequire(import.meta.url);
const config = JSON.parse(await readFile(path.join(here, "config.json"), "utf8"));
const lineIcons = JSON.parse(await readFile(path.join(here, "line-icons.json"), "utf8"));

// Same palette as the portfolio
const C = {
  navy: "#0b3048", deep: "#082538", deepest: "#061c2b", raised: "#0f3a57", high: "#144766",
  paper: "#f2f0e9", lime: "#b9f12f", muted: "#afc1cd", border: "#1e4b69", dim: "#2e6283",
};

// ---------- fonts and text ----------

// Text is drawn as shapes. An embedded font loads a moment after its card, so
// real text could blink in late or go missing.
const loadFont = async (file) => fontkit.create(await readFile(require.resolve(file)));
const FONTS = {
  heading: await loadFont("@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-opsz-normal.woff2"),
  body: await loadFont("@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2"),
  mono: await loadFont("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2"),
};

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const r1 = (n) => Math.round(n * 10) / 10;

const instances = new Map();
function instance(font, size, weight) {
  const key = `${font}/${size}/${weight}`;
  if (!instances.has(key)) {
    const base = FONTS[font], axes = base.variationAxes ?? {}, settings = {};
    if (axes.wght) settings.wght = weight;
    if (axes.opsz) settings.opsz = Math.min(axes.opsz.max, Math.max(axes.opsz.min, size));
    instances.set(key, Object.keys(settings).length ? base.getVariation(settings) : base);
  }
  return instances.get(key);
}

function measure(font, size, weight, value, spacing = 0) {
  const kit = instance(font, size, weight);
  return (kit.layout(value).advanceWidth / kit.unitsPerEm) * size + spacing * value.length;
}

/** One line of text. Fails the build if it would not fit in maxWidth. */
function text(x, y, value, { font = "body", size = 24, weight = 400, fill = C.paper, anchor = "start", spacing = 0, maxWidth = Infinity } = {}) {
  const width = measure(font, size, weight, value, spacing);
  if (width > maxWidth) throw new Error(`"${value}" is ${Math.round(width - maxWidth)} units too wide for its card`);
  const kit = instance(font, size, weight), scale = size / kit.unitsPerEm;
  const { glyphs, positions } = kit.layout(value);
  let pen = anchor === "middle" ? x - width / 2 : x, d = "";
  glyphs.forEach((glyph, i) => {
    if (glyph.id === 0) throw new Error(`The ${font} font has no "${value[i]}" (in "${value}")`);
    const { xAdvance, xOffset, yOffset } = positions[i];
    const ox = pen + xOffset * scale, oy = y - yOffset * scale;
    for (const { command: name, args } of glyph.path.commands) {
      const points = args.map((n, k) => r1(k % 2 ? oy - n * scale : ox + n * scale));
      d += { moveTo: "M", lineTo: "L", quadraticCurveTo: "Q", bezierCurveTo: "C", closePath: "Z" }[name] + points.join(" ");
    }
    pen += xAdvance * scale + spacing;
  });
  return `<path fill="${fill}" d="${d}"/>`;
}

function wrap(value, { font = "body", size, weight = 400, maxWidth, maxLines }) {
  const lines = [""];
  for (const word of value.split(" ")) {
    const next = `${lines.at(-1)} ${word}`.trim();
    if (measure(font, size, weight, next) <= maxWidth) lines[lines.length - 1] = next;
    else lines.push(word);
  }
  if (lines.length > maxLines) throw new Error(`"${value}" needs ${lines.length} lines, the card has room for ${maxLines}`);
  return lines;
}

const command = (x, y, value, size = 34) =>
  text(x, y, "$", { font: "mono", size, weight: 500, fill: C.lime }) + text(x + size * 1.1, y, value, { font: "mono", size, weight: 500 });

// ---------- svg ----------

// Cards loop: build up, hold, fade, repeat. The resting state is the finished
// card, so reduced motion (or no animation support) shows everything.
const MOTION = {
  build: "@keyframes build{0%{opacity:0}4%,92%{opacity:1}100%{opacity:0}}.build{animation:build 14s linear infinite backwards}",
  light: "@keyframes light{0%{opacity:0}7%,86%{opacity:1}96%,100%{opacity:0}}.light{animation:light 11s ease-out infinite backwards}",
  drop: "@keyframes drop{0%,20%{transform:translateY(-40px)}45%,80%{transform:none}100%{transform:translateY(-40px)}}.drop{animation:drop 7s ease-in-out infinite}",
};

function svg(width, height, label, body) {
  const moving = Object.keys(MOTION).filter((name) => body.includes(`class="${name}"`));
  let css = moving.map((name) => MOTION[name]).join("");
  if (moving.length) css += `@media (prefers-reduced-motion:reduce){${moving.map((n) => `.${n}`).join(",")}{animation:none}}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(label)}">` +
    `<title>${esc(label)}</title>${css ? `<style>${css}</style>` : ""}${body}</svg>\n`;
}

const M = 48; // side margin of the sheet
// Slices bleed past their edges, or hairlines show between them at some zoom levels.
const sheet = (width, height, { top = false, bottom = false } = {}) => {
  const R = 24, x1 = top || bottom ? 0 : -6, x2 = width - x1, y1 = top ? 0 : -6, y2 = bottom ? height : height + 6;
  const start = top ? `M0 ${R}Q0 0 ${R} 0H${width - R}Q${width} 0 ${width} ${R}` : `M${x1} ${y1}H${x2}`;
  const end = bottom ? `V${height - R}Q${width} ${height} ${width - R} ${height}H${R}Q0 ${height} 0 ${height - R}z` : `V${y2}H${x1}z`;
  return `<path fill="${C.navy}" d="${start}${end}"/>`;
};
const raised = (x, y, w, h, fill = C.raised) => `<rect x="${r1(x)}" y="${y}" width="${r1(w)}" height="${h}" rx="16" fill="${fill}"/>`;
const rule = (x1, x2, y) => `<path stroke="${C.border}" stroke-width="2" d="M${r1(x1)} ${y}H${r1(x2)}"/>`;
const heading = (y, value) => command(M, y, value) + rule(M + 34 * 1.1 + measure("mono", 34, 500, value) + 28, 1280 - M, y - 10);
const delay = (seconds) => `style="animation-delay:${seconds.toFixed(2)}s"`;
const dot = (x, y, r) => `M${r1(x - r)} ${r1(y)}a${r1(r)} ${r1(r)} 0 1 0 ${r1(2 * r)} 0a${r1(r)} ${r1(r)} 0 1 0 ${r1(-2 * r)} 0`;

function lineIcon(name) {
  if (!lineIcons[name]) throw new Error(`No icon called "line:${name}" in line-icons.json`);
  return lineIcons[name];
}

/** "line:name" is one of line-icons.json, anything else is a simple-icons slug. */
function icon(id, x, y, size, color, strokeWidth = 1.7) {
  const place = `transform="translate(${r1(x)} ${r1(y)}) scale(${size / 24})"`;
  if (id.startsWith("line:")) {
    return `<g ${place} fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${lineIcon(id.slice(5))}</g>`;
  }
  const key = `si${id[0].toUpperCase()}${id.slice(1)}`;
  const found = icons[key] ?? icons11[key] ?? icons11.default?.[key];
  if (!found) throw new Error(`simple-icons has no "${id}"`);
  return `<path ${place} fill="${color}" d="${found.path}"/>`;
}

/** A line icon redrawn in dots that light up from the bottom row to the top. */
async function dotIcon(id, x, y, grid, size, start = 0) {
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${grid * 12}" height="${grid * 12}" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.15" stroke-linecap="round">${lineIcon(id.slice(5))}</svg>`;
  const alpha = await sharp(Buffer.from(source)).resize(grid, grid).ensureAlpha().extractChannel(3).raw().toBuffer();
  const step = size / grid;
  let background = "", unlit = "", lit = "";
  for (let row = 0; row < grid; row++) {
    let dots = "";
    for (let col = 0; col < grid; col++) {
      const value = alpha[row * grid + col] / 255;
      const cx = x + (col + 0.5) * step, cy = y + (row + 0.5) * step;
      if (value > 0.2) dots += dot(cx, cy, step * (0.2 + 0.27 * Math.min(1, value * 1.3)));
      else background += dot(cx, cy, step * 0.11);
    }
    if (!dots) continue;
    unlit += dots;
    lit += `<path class="light" ${delay(start + (grid - 1 - row) * 0.075)} d="${dots}"/>`;
  }
  return `<path fill="${C.dim}" d="${background}${unlit}"/><g fill="${C.lime}">${lit}</g>`;
}

// ---------- header ----------

// Everything below is tied to profile/photo.jpg (780x928). A new photo needs a
// new outline and a new accent test.
const PHOTO = {
  file: "photo.jpg", width: 780, height: 928,
  outline: [[218, 115], [220, 63], [246, 31], [300, 13], [360, 17], [408, 43], [434, 95], [430, 155], [416, 195], [400, 223], [388, 245], [388, 270], [402, 280], [414, 321], [500, 363], [545, 398], [552, 447], [580, 453], [586, 485], [625, 503], [628, 545], [652, 560], [662, 587], [715, 613], [766, 665], [762, 683], [732, 693], [756, 723], [760, 771], [725, 767], [694, 739], [692, 805], [662, 807], [654, 747], [600, 739], [586, 719], [580, 765], [542, 817], [522, 847], [528, 955], [94, 955], [100, 865], [106, 797], [58, 745], [16, 665], [20, 600], [58, 505], [90, 415], [123, 367], [255, 320], [274, 305], [270, 270], [245, 245], [230, 205], [230, 145]],
  // Saturated pixels right of the coat are flowers and stems; skin tones are not
  isAccent: (x, y, r, g, b) => {
    const max = Math.max(r, g, b), saturation = max ? (max - Math.min(r, g, b)) / max : 0;
    const isHand = x < 460 && y > 640 && y < 840 && r > g * 1.12 && g > b;
    const isCoat = r > g * 0.94 && max < 150;
    return x > 310 && y > 445 && max > 60 && saturation > 0.45 && !isHand && !isCoat;
  },
};

function insideOutline(x, y) {
  let inside = false;
  const points = PHOTO.outline;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i], [bx, by] = points[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/** The photo as halftone dots: brighter pixels are bigger dots, flowers are lime. */
async function portrait(columns, width) {
  const rows = Math.round((columns * PHOTO.height) / PHOTO.width), step = width / columns;
  const pixels = await sharp(path.join(here, PHOTO.file))
    .resize(columns, rows, { kernel: "lanczos3", fit: "fill" }).sharpen({ sigma: 0.8 }).removeAlpha().raw().toBuffer();
  let out = "";
  for (let col = 0; col < columns; col++) {
    let plain = "", accent = "";
    for (let row = 0; row < rows; row++) {
      const px = ((col + 0.5) * PHOTO.width) / columns, py = ((row + 0.5) * PHOTO.height) / rows;
      if (!insideOutline(px, py)) continue;
      const [r, g, b] = pixels.subarray((row * columns + col) * 3);
      const isAccent = PHOTO.isAccent(px, py, r, g, b);
      let level = Math.max(0, ((0.3 * r + 0.59 * g + 0.11 * b) / 255 - 0.03) / 0.86) ** 0.8;
      if (isAccent) level = level * 1.15 + 0.02;
      const fade = Math.min(1, (rows - row) / (rows * 0.2));
      const radius = Math.min(1, level) * 0.5 * step * fade;
      if (radius < step * 0.09) continue;
      const d = dot((col + 0.5) * step, (row + 0.5) * step, radius);
      if (isAccent) accent += d;
      else plain += d;
    }
    if (plain || accent) {
      out += `<g class="build" ${delay(col * 0.022)}>${plain && `<path fill="${C.paper}" d="${plain}"/>`}${accent && `<path fill="${C.lime}" d="${accent}"/>`}</g>`;
    }
  }
  return out;
}

// 5x7 pixel letters. Add a letter here before using it in config "blocks".
const LETTERS = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10101", "10011", "10001", "10001"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
};

/** Two words as isometric block walls meeting at a front corner (x, y). */
function blockName([left, right], x, y, s) {
  const dx = s * 0.866, dy = s * 0.5;
  const cube = (cx, cy, [top, west, east]) => {
    const m = `M${r1(cx)} ${r1(cy - s)}`;
    return `<path fill="${top}" d="${m}l${r1(dx)} ${r1(-dy)}l${r1(dx)} ${r1(dy)}l${r1(-dx)} ${r1(dy)}z"/>` +
      `<path fill="${west}" d="${m}l${r1(dx)} ${r1(dy)}v${s}l${r1(-dx)} ${r1(-dy)}z"/>` +
      `<path fill="${east}" d="M${r1(cx + 2 * dx)} ${r1(cy - s)}l${r1(-dx)} ${r1(dy)}v${s}l${r1(dx)} ${r1(-dy)}z"/>`;
  };
  const columns = (word) => [...word].flatMap((letter, i) => {
    if (!LETTERS[letter]) throw new Error(`Add the letter "${letter}" to LETTERS in render.mjs`);
    const cols = [0, 1, 2, 3, 4].map((c) => LETTERS[letter].map((row) => row[c] === "1").reverse());
    return i ? [null, ...cols] : cols;
  });
  const L = columns(left), R = columns(right);
  const shade = "#7f9cad", leftWall = ["#ffffff", C.paper, shade], rightWall = ["#ffffff", shade, C.paper];

  // Base plate
  const at = (u, v) => [x + (u - v) * dx, y + dy + (u + v) * dy];
  const far = Math.max(L.length, R.length) + 1.6, near = 2.6, back = -1.2, thick = 16;
  const plate = [at(-far, near), at(near, near), at(near, -far), at(back, -far), at(back, back), at(-far, back)];
  const lower = ([px, py]) => [px, py + thick];
  const polygon = (fill, points) => `<polygon fill="${fill}" points="${points.map((p) => p.map(r1).join(",")).join(" ")}"/>`;
  let out = polygon(C.deep, [plate[0], plate[1], lower(plate[1]), lower(plate[0])]) +
    polygon(C.deepest, [plate[1], plate[2], lower(plate[2]), lower(plate[1])]) + polygon(C.high, plate);

  // Walls, back to front. The top block of the last column is the lime one.
  const wall = (cells, distance, side, colors, order, skipTop) => {
    if (!cells) return "";
    const cx = side < 0 ? x - (distance + 2) * dx : x + distance * dx, cy = y - distance * dy;
    const blocks = cells.map((on, h) => (on && !(skipTop && h === 6) ? cube(cx, cy - h * s, colors) : "")).join("");
    return `<g class="build" ${delay(0.2 + order * 0.05)}>${blocks}</g>`;
  };
  for (let c = R.length - 1; c >= 0; c--) out += wall(R[c], c + 1, 1, rightWall, L.length + c, c === R.length - 1);
  for (let c = 0; c < L.length; c++) out += wall(L[c], L.length - c, -1, leftWall, c, false);

  const lx = x + R.length * dx, ly = y - R.length * dy - 6 * s;
  out += `<path fill="${C.lime}" fill-opacity=".12" stroke="${C.lime}" stroke-width="1.6" stroke-dasharray="5 4" d="M${r1(lx)} ${r1(ly - s)}l${r1(dx)} ${r1(-dy)}l${r1(dx)} ${r1(dy)}v${s}l${r1(-dx)} ${r1(dy)}l${r1(-dx)} ${r1(-dy)}z"/>`;
  return `${out}<g class="drop">${cube(lx, ly, ["#dcff84", C.lime, "#86b41a"])}</g>`;
}

async function headerCard() {
  const width = 1280, height = 688, center = 884;
  const line = { anchor: "middle", maxWidth: 720 };
  return svg(width, height, `${config.name}, ${config.title}. ${config.location}.`,
    `<defs><radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="${center}" cy="328" r="400"><stop offset="0" stop-color="#17527a" stop-opacity=".75"/><stop offset="1" stop-color="${C.navy}" stop-opacity="0"/></radialGradient></defs>` +
    `${sheet(width, height, { top: true })}<rect x="400" y="2" width="880" height="${height - 2}" fill="url(#glow)"/>` +
    heading(76, "whoami") +
    `<g transform="translate(22 104)">${await portrait(124, 484)}</g>${blockName(config.blocks, center, 456, 20)}` +
    text(center, 594, config.title, { font: "heading", size: 40, weight: 600, ...line }) +
    text(center, 634, config.location, { size: 26, fill: C.muted, ...line }));
}

// ---------- other cards ----------

// Images in a row touch each other, so each one is a slice of the sheet that
// ends halfway through the gap between two items.
const slices = (count, gap) => {
  const width = (1280 - 2 * M - gap * (count - 1)) / count;
  const cut = (i) => (i === 0 ? 0 : i === count ? 100 : Math.round((M + i * (width + gap) - gap / 2) / 0.128) / 100);
  return Array.from({ length: count }, (_, i) => {
    const from = cut(i) * 12.8, percent = Math.round((cut(i + 1) - cut(i)) * 100) / 100;
    return { width, percent, slice: percent * 12.8, x: M + i * (width + gap) - from };
  });
};

function linkCard({ label, icon: id }, { width, slice, x }, primary) {
  const height = 96, color = primary ? C.navy : C.paper;
  const start = x + (width - measure("body", 29, 600, label) - 48) / 2;
  return svg(slice, height, label, sheet(slice, height) + raised(x, 4, width, 84, primary ? C.lime : C.raised) +
    icon(id, start, 30, 32, primary ? C.navy : C.lime, 2) + text(start + 48, 57, label, { size: 29, weight: 600, fill: color }));
}

function stackCard() {
  const groupWidth = 582, groupHeight = 196, top = 156;
  const rows = Math.ceil(config.stack.length / 2), height = top + rows * (groupHeight + 20) + 6;
  let body = sheet(1280, height) + heading(104, "ls stack/"), order = 0;
  config.stack.forEach(({ group, tools }, i) => {
    const x = M + (i % 2) * (groupWidth + 20), y = top + Math.floor(i / 2) * (groupHeight + 20);
    body += raised(x, y, groupWidth, groupHeight) +
      text(x + 24, y + 40, group, { size: 23, weight: 600, fill: C.muted, maxWidth: groupWidth - 48 });
    const column = (groupWidth - 8) / tools.length;
    tools.forEach((tool, j) => {
      const center = x + 4 + (j + 0.5) * column;
      body += `<g class="build" ${delay(order++ * 0.05)}>${icon(tool.icon, center - 27, y + 66, 54, C.paper)}</g>` +
        text(center, y + 160, tool.name, { size: 23, weight: 500, anchor: "middle", maxWidth: column - 8 });
    });
  });
  const list = config.stack.map(({ group, tools }) => `${group}: ${tools.map((t) => t.name).join(", ")}`).join(". ");
  return { file: svg(1280, height, `Stack. ${list}.`, body), alt: `Stack. ${list}.` };
}

const status = (x, y, project) =>
  `<circle cx="${r1(x + 7)}" cy="${y - 8}" r="6" fill="${project.done ? C.lime : "none"}" stroke="${C.lime}" stroke-width="2.5"/>` +
  text(x + 24, y, project.status, { size: 23, fill: C.muted });

async function wideProject(project) {
  const height = 300, body = { size: 26, maxWidth: 880 };
  const techWidth = measure("body", 24, 600, project.tech);
  return svg(1280, height, project.name,
    sheet(1280, height) + (await dotIcon(project.icon, 1280 - M - 200, 40, 32, 200)) +
    text(M, 66, project.name, { font: "heading", size: 42, weight: 700, spacing: -1, maxWidth: 940 }) +
    wrap(project.description, { ...body, maxLines: 3 }).map((line, i) => text(M, 116 + i * 35, line, { ...body, fill: C.muted })).join("") +
    text(M, 242, project.tech, { size: 24, weight: 600 }) + status(M + techWidth + 26, 242, project));
}

async function halfProject(project, index, side) {
  const { width, slice, x } = slices(2, 72)[side];
  const height = 372, iconSize = 122;
  const body = { size: 25, maxWidth: 440 };
  return svg(slice, height, project.name,
    sheet(slice, height) + rule(side ? 0 : M, side ? slice - M : slice, 1) + (await dotIcon(project.icon, x + width - iconSize, 62, 28, iconSize, index * 0.35)) +
    text(x, 96, project.name, { font: "heading", size: 31, weight: 700, spacing: -0.6, maxWidth: width - iconSize - 8 }) + status(x, 138, project) +
    wrap(project.description, { ...body, maxLines: 3 }).map((line, i) => text(x, 206 + i * 34, line, { ...body, fill: C.muted })).join("") +
    text(x, 324, project.tech, { size: 23, weight: 600, maxWidth: width }));
}

async function backgroundCard() {
  let y = 172, rows = "";
  const branches = [];
  for (const { key, title, detail } of config.background) {
    branches.push(y - 8);
    rows += text(104, y, key, { font: "mono", size: 25, weight: 500, fill: C.lime, maxWidth: 150 }) + text(270, y, title, { size: 27, weight: 600, maxWidth: 740 });
    if (detail) rows += text(270, (y += 35), detail, { size: 24, fill: C.muted, maxWidth: 740 });
    y += 56;
  }
  const height = y + 18, trophy = 206;
  const lines = `<path fill="none" stroke="${C.dim}" stroke-width="3" d="M60 130V${branches.at(-1)}${branches.map((b) => `M60 ${b}h28`).join("")}"/>`;
  const alt = `Background. ${config.background.map((b) => [b.title, b.detail].filter(Boolean).join(": ")).join(". ")}.`;
  return {
    file: svg(1280, height, alt, sheet(1280, height, { bottom: true }) + heading(104, "tree background/") + lines + rows + (await dotIcon("line:trophy", 1280 - M - trophy, 158, 32, trophy, 0.4))),
    alt,
  };
}

// ---------- write ----------

if (config.projects.length % 2 === 0) throw new Error("Use an odd number of projects: one wide card, then pairs");

const cards = path.join(here, "cards");
await mkdir(cards, { recursive: true });
for (const old of await readdir(cards)) if (old.endsWith(".svg")) await rm(path.join(cards, old));
const save = (name, file) => writeFile(path.join(cards, `${name}.svg`), file);

const image = (name, width, alt, url) => {
  const img = `<img src="profile/cards/${name}.svg" width="${width}" align="top" alt="${esc(alt)}">`;
  return url ? `<a href="${esc(url)}">${img}</a>` : img;
};
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

await save("header", await headerCard());
const links = [];
for (const [i, link] of config.links.entries()) {
  const name = `link-${slug(link.label)}`, count = config.links.length;
  await save(name, linkCard(link, slices(count, 20)[i], i === 0));
  links.push(image(name, `${slices(count, 20)[i].percent}%`, link.label, link.url));
}
const stack = stackCard();
await save("stack", stack.file);
await save("projects", svg(1280, 150, "Projects", sheet(1280, 150) + heading(104, "ls projects/")));
const projects = [];
for (const [i, project] of config.projects.entries()) {
  const name = `project-${slug(project.name)}`;
  await save(name, i === 0 ? await wideProject(project) : await halfProject(project, i, (i - 1) % 2));
  projects.push(image(name, i === 0 ? "100%" : "50%", `${project.name}: ${project.description} ${project.tech}. ${project.status}.`, project.url));
}
const background = await backgroundCard();
await save("background", background.file);

// Images that share a row must have no space between them, or they wrap.
const pairs = [];
for (let i = 1; i < projects.length; i += 2) pairs.push(projects[i] + projects[i + 1]);
await writeFile(path.join(root, "README.md"), `<!-- Generated by profile/render.mjs. Edit profile/config.json, then run "npm run build". -->

<p align="center">
${image("header", "100%", `${config.name}, ${config.title}. ${config.location}.`)}
${links.join("")}
${image("stack", "100%", stack.alt)}
${[image("projects", "100%", "Projects"), projects[0], ...pairs].join("\n")}
${image("background", "100%", background.alt)}
</p>
`);
console.log(`Wrote README.md and ${(await readdir(cards)).length} cards`);
