import { CHART_LOOKS, chartSvg, type ChartLook, type ChartSpec } from "../utils/chartSpec";
import { imageBlob, isImageRef } from "./noteImageStore";

/** Pictures for exported files: charts and diagrams drawn to PNG, and stored images as bytes. */
export interface Picture { bytes: Uint8Array; type: "png" | "jpg" | "gif"; width: number; height: number }

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
const loadImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("The picture could not be drawn.")); image.src = url; });
async function toPng(url: string, width: number, height: number, scale: number, background?: string): Promise<Picture> {
  const image = await loadImage(url), canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d")!;
  if (background) { context.fillStyle = background; context.fillRect(0, 0, canvas.width, canvas.height); }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("The picture could not be drawn.")), "image/png"));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: "png", width, height };
}
export async function svgPicture(svg: string, width: number, height: number, background?: string): Promise<Picture> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try { return await toPng(url, width, height, 2.5, background); } finally { URL.revokeObjectURL(url); }
}
export const chartPicture = (chart: ChartSpec, look: ChartLook = { ...CHART_LOOKS.light, font: "Arial, sans-serif" }, width = 640, height = 340) => svgPicture(chartSvg(chart, look, width, height), width, height, look.surface);

export async function diagramPicture(code: string): Promise<Picture> {
  const mermaid = (await import("mermaid")).default;
  // Labels as plain SVG text: HTML labels can't be drawn to a picture.
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "neutral", htmlLabels: false, flowchart: { htmlLabels: false } });
  const { svg } = await mermaid.render(`export-diagram-${crypto.randomUUID().slice(0, 8)}`, code);
  const box = /viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/.exec(svg), width = box ? Number(box[1]) : 600, height = box ? Number(box[2]) : 400;
  return svgPicture(svg.replace(/<svg /, `<svg width="${width}" height="${height}" `).replace(/(<svg [^>]*?) width="100%"/, "$1"), width, height, "#ffffff");
}
/** Only the user's stored images: a document never fetches a picture from the web. */
export async function storedPicture(src: string): Promise<Picture | null> {
  if (!isImageRef(src)) return null;
  try {
    const blob = await imageBlob(src), url = URL.createObjectURL(blob);
    try {
      const image = await loadImage(url), size = { width: image.naturalWidth || 640, height: image.naturalHeight || 400 };
      if (blob.type === "image/webp") return await toPng(url, size.width, size.height, 1);
      return { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type === "image/jpeg" ? "jpg" : blob.type === "image/gif" ? "gif" : "png", ...size };
    } finally { URL.revokeObjectURL(url); }
  } catch { return null; }
}
