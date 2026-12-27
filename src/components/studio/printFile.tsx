import { createRoot } from "react-dom/client";
import type { StudioFile } from "../../types";
import { isImageRef, resolveImageUrl } from "../../services/noteImageStore";
import { loadKatex } from "../../utils/katexLoader";
import { fileName } from "../../utils/studioFiles";
import { parseSlides } from "../../utils/slides";
import { DocumentView } from "./DocumentView";
import { SlideFace } from "./SlideStage";
import "../../studio.css";

/**
 * Opens the print window on just this file, where "Save as PDF" makes the PDF. Text stays selectable and math, charts and
 * diagrams stay sharp, which a picture-based PDF could not offer.
 */
export async function printFile(file: StudioFile): Promise<void> {
  const slides = file.kind === "slides" ? parseSlides(file.content) : null;
  const root = document.createElement("div"), page = document.createElement("style"), title = document.title;
  root.className = `studio-print ${slides ? "is-slides" : ""}`;
  page.textContent = slides ? "@page { size: 1280px 720px; margin: 0; }" : "@page { size: letter; margin: 0.9in; }";
  // Pictures and math must be ready before the window opens: it prints what is on the page at that moment.
  await Promise.all([...[...file.content.matchAll(/\((synapse-img:[^)\s]+)\)/g)].map(m => isImageRef(m[1]) ? resolveImageUrl(m[1]).catch(() => "") : ""), /\$|\\\[|\\\(/.test(file.content) ? loadKatex().catch(() => null) : null]);
  document.head.append(page); document.body.append(root);
  const app = createRoot(root);
  app.render(slides ? <>{slides.map((slide, i) => <SlideFace key={i} slide={slide} theme={file.theme} index={i} total={slides.length} />)}</> : <DocumentView content={file.content} print />);
  await new Promise(resolve => setTimeout(resolve, 60));
  for (let i = 0; i < 50 && root.querySelector(".ac-diagram.is-loading, [aria-busy=true]"); i++) await new Promise(resolve => setTimeout(resolve, 100));
  await Promise.all([...root.querySelectorAll("img")].map(image => image.decode().catch(() => {})));
  document.documentElement.classList.add("is-printing-file");
  // Browsers offer the page title as the PDF's name.
  document.title = fileName(file.title, "pdf").replace(/\.pdf$/, "");
  const clean = () => { document.documentElement.classList.remove("is-printing-file"); document.title = title; app.unmount(); root.remove(); page.remove(); };
  const printed = new Promise<void>(resolve => { addEventListener("afterprint", () => resolve(), { once: true }); setTimeout(resolve, 5 * 60_000); });
  window.print();
  void printed.then(clean);
}
