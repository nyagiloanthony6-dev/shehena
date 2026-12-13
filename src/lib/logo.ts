"use client";
// A company's logo: resized in the browser when uploaded, then drawn on PDFs and receipt printers.

/** Read an image file, shrink it (max 600×240 px) and return a data URL small enough to store. */
export async function prepareLogo(file: File): Promise<string> {
  if (!/^image\//.test(file.type)) throw new Error("Choose a picture file (PNG or JPG).");
  if (file.size > 8 * 1024 * 1024) throw new Error("That picture is too big (over 8 MB).");
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImg(url);
    const k = Math.min(1, 600 / img.width, 240 / img.height);
    const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0, w, h);
    let out = c.toDataURL("image/png");
    if (out.length > 200_000) { // photos: JPEG on white
      const c2 = document.createElement("canvas"); c2.width = w; c2.height = h;
      const g2 = c2.getContext("2d")!; g2.fillStyle = "#fff"; g2.fillRect(0, 0, w, h); g2.drawImage(c, 0, 0);
      out = c2.toDataURL("image/jpeg", 0.85);
    }
    if (out.length > 280_000) throw new Error("The logo is still too large. Use a simpler or smaller picture.");
    return out;
  } finally { URL.revokeObjectURL(url); }
}

const loadImg = (src: string) => new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("That picture can't be read.")); i.src = src; });

type Doc = { addImage: (d: string, f: string, x: number, y: number, w: number, h: number) => unknown };
/**
 * Draw the logo on a jsPDF page inside a box (mm), keeping its shape. align: where in the box.
 * Returns the size used ({w:0,h:0} when there is no logo or it can't be read).
 */
export async function pdfLogo(doc: Doc, logo: string | null | undefined, x: number, y: number, maxW: number, maxH: number, align: "left" | "center" | "right" = "left") {
  if (!logo) return { w: 0, h: 0 };
  try {
    const img = await loadImg(logo);
    const k = Math.min(maxW / img.width, maxH / img.height);
    const w = img.width * k, h = img.height * k;
    const left = align === "center" ? x + (maxW - w) / 2 : align === "right" ? x + maxW - w : x;
    doc.addImage(logo, logo.startsWith("data:image/jpeg") ? "JPEG" : "PNG", left, y, w, h);
    return { w, h };
  } catch { return { w: 0, h: 0 }; }
}

/** The logo as a 1-bit picture for thermal printers (ESC/POS "GS v 0"), `dots` wide at most. */
export async function logoRaster(logo: string, dots: number): Promise<{ w: number; h: number; data: number[] } | null> {
  try {
    const img = await loadImg(logo);
    const k = Math.min(1, dots / img.width, 120 / img.height);
    const w = Math.max(8, Math.round((img.width * k) / 8) * 8), h = Math.max(1, Math.round(img.height * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    const data: number[] = [];
    for (let yy = 0; yy < h; yy++) for (let xb = 0; xb < w / 8; xb++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const i = (yy * w + xb * 8 + bit) * 4;
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        if (px[i + 3] > 128 && lum < 140) byte |= 0x80 >> bit;
      }
      data.push(byte);
    }
    return { w, h, data };
  } catch { return null; }
}
