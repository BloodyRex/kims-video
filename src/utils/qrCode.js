import qrcode from "qrcode-generator";

/** 本地生成二维码 SVG（不依赖第三方二维码 API）。 */
export function buildQrSvg(text, { cellSize = 6, margin = 2 } = {}) {
  try {
    const qr = qrcode(0, "M");
    qr.addData(String(text || ""));
    qr.make();
    return qr.createSvgTag({ cellSize, margin, scalable: true });
  } catch {
    return "";
  }
}

/**
 * 把二维码直接画到 canvas（卡片图片右下角用）——矢量方块，无二次缩放。
 * @returns {boolean} 是否绘制成功
 */
export function drawQrToCanvas(ctx, text, { x = 0, y = 0, size = 96, dark = "#000000", light = "#ffffff" } = {}) {
  try {
    const qr = qrcode(0, "M");
    qr.addData(String(text || ""));
    qr.make();
    const count = qr.getModuleCount();
    if (!count) return false;
    const margin = 2; // 静区（模块数）
    const cell = size / (count + margin * 2);
    ctx.fillStyle = light;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = dark;
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (!qr.isDark(r, c)) continue;
        const px = x + (c + margin) * cell;
        const py = y + (r + margin) * cell;
        // 稍微放大 0.5px 消除方块之间的缝隙（向下取整会导致细白线）
        ctx.fillRect(px, py, cell + 0.5, cell + 0.5);
      }
    }
    return true;
  } catch {
    return false;
  }
}
