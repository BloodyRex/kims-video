import domtoimage from "dom-to-image-more";

/** Simple branded PNG placeholder (canvas-generated, no SVG-in-SVG recursion). */
function placeholderImage(alt = "") {
  const c = document.createElement("canvas");
  c.width = 480;
  c.height = 480;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#05050a";
  ctx.fillRect(0, 0, 480, 480);
  const grad = ctx.createLinearGradient(0, 0, 480, 480);
  grad.addColorStop(0, "#ff00ff");
  grad.addColorStop(1, "#00ffff");
  ctx.strokeStyle = grad;
  ctx.lineWidth = 8;
  ctx.strokeRect(16, 16, 448, 448);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 26px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(String(alt || "KIM'S VIDEO").slice(0, 24), 240, 250);
  return c.toDataURL("image/png");
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);
}

async function inlineImage(img) {
  const src = img.getAttribute("src") || "";
  if (!src || src.startsWith("data:")) return;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const res = await fetch(src, { mode: "cors", credentials: "omit", signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    img.setAttribute("src", dataUrl);
  } catch {
    img.setAttribute("src", placeholderImage(img.getAttribute("alt") || ""));
  } finally {
    clearTimeout(timer);
  }
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function blobToFile(blob, filename) {
  return new File([blob], filename, { type: "image/png" });
}

export function safeImageFilename(title = "") {
  const slug = String(title || "card")
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `kims-video-card-${slug || "card"}.png`;
}

/**
 * Render a full card detail DOM node to a high-resolution PNG.
 * External images are inlined first so dom-to-image-more does not fail on CORS;
 * audio/video nodes are removed because they block SVG serialization.
 */
export async function captureDetailPng(node, { width = 760, scale = 2 } = {}) {
  if (!node) throw new Error("No detail element");
  const originals = Array.from(node.querySelectorAll("img"));
  await Promise.all(originals.map((img) => img.complete
    ? Promise.resolve()
    : new Promise((resolve) => {
        const timer = setTimeout(resolve, 3000);
        img.addEventListener("load", () => { clearTimeout(timer); resolve(); }, { once: true });
        img.addEventListener("error", () => { clearTimeout(timer); resolve(); }, { once: true });
      })));

  const clone = node.cloneNode(true);
  clone.querySelectorAll("audio, video, iframe, script, object, embed").forEach((el) => el.remove());
  clone.style.width = `${width}px`;
  clone.style.maxWidth = "none";
  clone.style.margin = "0";
  clone.style.position = "relative";
  clone.style.left = "auto";
  clone.style.top = "auto";
  clone.style.transform = "none";
  clone.querySelectorAll("[style*='position: sticky']").forEach((el) => { el.style.position = "static"; });

  const cloneImgs = Array.from(clone.querySelectorAll("img"));
  await Promise.all(cloneImgs.map((img, i) => (originals[i] && originals[i].naturalWidth === 0
    ? Promise.resolve(img.setAttribute("src", placeholderImage(img.getAttribute("alt") || "")))
    : inlineImage(img))));

  // Replace <img> with CSS background spans so dom-to-image never fetches or
  // re-encodes image resources (the source of first-render stalls).
  cloneImgs.forEach((img, i) => {
    const src = img.getAttribute("src") || "";
    if (!src) { img.remove(); return; }
    const span = document.createElement("span");
    const cls = img.getAttribute("class") || "";
    if (cls) span.setAttribute("class", cls);
    const fit = /object-contain/.test(cls) ? "contain" : /object-cover/.test(cls) ? "cover" : "contain";
    const hasPad = /\bp-\d/.test(cls);
    span.setAttribute("style", [
      img.getAttribute("style") || "",
      "display:inline-block",
      "flex-shrink:0",
      `background-image:url("${src.replace(/"/g, "%22")}")`,
      "background-repeat:no-repeat",
      "background-position:center",
      `background-size:${fit}`,
      `background-origin:${hasPad ? "content-box" : "border-box"}`,
      `background-clip:${hasPad ? "content-box" : "border-box"}`,
    ].filter(Boolean).join(";"));
    const orig = originals[i];
    if (/\bh-auto\b/.test(cls) && orig?.naturalWidth && orig?.naturalHeight) {
      span.style.aspectRatio = `${orig.naturalWidth} / ${orig.naturalHeight}`;
    }
    img.replaceWith(span);
  });

  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;background:#05050a;z-index:-1;pointer-events:none;`;
  host.appendChild(clone);
  document.body.appendChild(host);
  try {
    const svgOptions = {
      width,
      height: Math.max(clone.scrollHeight, 320),
      httpTimeout: 2500,
      filter: (el) => !(el && el.tagName && ["SCRIPT", "AUDIO", "VIDEO", "IFRAME", "OBJECT", "EMBED"].includes(String(el.tagName).toUpperCase())),
    };
    let svgDataUrl;
    try {
      svgDataUrl = await withTimeout(domtoimage.toSvg(clone, svgOptions), 10000, "SVG render");
    } catch (e) {
      // Some browsers stall the first stylesheet/resource pass on complex
      // nodes; one retry normally resolves from the warmed cache.
      svgDataUrl = await withTimeout(domtoimage.toSvg(clone, svgOptions), 15000, "SVG render retry");
    }
    const img = new Image();
    img.src = svgDataUrl;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#05050a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("PNG export failed");
    return { blob, dataUrl: canvas.toDataURL("image/png") };
  } finally {
    document.body.removeChild(host);
  }
}
