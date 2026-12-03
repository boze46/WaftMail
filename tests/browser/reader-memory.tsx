import { memo } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { SandboxedEmailFrame } from "@/components/SandboxedEmailFrame";
import { applyDarkLuminanceInversion } from "@/lib/darkFormatter";
import { useMessageBody } from "@/lib/messageBody";
import { api } from "@/lib/tauri";
import type { AttachmentInfo, MessageDetail } from "@/types/mail";

let root: Root | undefined;
let host: HTMLElement;
let messages: MessageDetail[] = [];
let hold = false;
let calls = 0;
let started = 0;
let peak = 0;
let bytes = 0;
const awaiting = new Map<string, () => void>();
const pix = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+rXCsAAAAASUVORK5CYII=";

function uniqueImage(seed: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(canvas.width, canvas.height);
  let state = seed + 1;
  for (let i = 0; i < image.data.length; i += 4) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    image.data[i] = state & 255;
    image.data[i + 1] = (state >>> 8) & 255;
    image.data[i + 2] = (state >>> 16) & 255;
    image.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

const Card = memo(function Card({ message, active }: { message: MessageDetail; active: boolean }) {
  const { message: rendered, inlineImages } = useMessageBody(message, active);
  return active && rendered ? <SandboxedEmailFrame html={rendered.htmlBody}
    darken={true} isDark={true} declaresDarkScheme={true} allowRemoteImages={false}
    inlineImages={inlineImages} textZoom={1} messageId={message.id} /> : null;
});

export function mount(label: string, count: number, holdImages: boolean) {
  unmount();
  awaiting.clear();
  hold = holdImages;
  calls = 0;
  started = 0;
  peak = 0;
  bytes = 0;
  messages = Array.from({ length: count }, (_, index) => {
    const id = "fixture:graph:" + label + ":" + index;
    return {
      id, bodyVersion: 1,
      attachments: [{
        id: id + ":att:1", messageId: id, filename: "screen.png", mimeType: "image/png",
        isInline: true, size: 160_000,
      }],
    } as MessageDetail;
  });
  api.getMessageBody = async () => ({
    htmlBody: '<div style="background:#181818"><p style="color:#101010">Synthetic mail body</p><img src="cid:screen@fixture.test"></div>',
    textBody: "Synthetic mail body", inlinePreviews: {},
  });
  api.loadInlineImages = (id) => {
    calls += 1;
    const message = messages.find((msg) => msg.id === id)!;
    const preview = () => {
      const data = hold ? pix : uniqueImage(Number(id.split(":").at(-1)));
      bytes += data.length;
      return [{ ...message.attachments[0], contentId: "screen@fixture.test", previewDataUrl: data } as AttachmentInfo];
    };
    if (!hold) return Promise.resolve(preview());
    return new Promise((resolve) => {
      started += 1;
      awaiting.set(id, () => resolve(preview()));
      peak = Math.max(peak, awaiting.size);
    });
  };
  host = document.body.appendChild(document.createElement("main"));
  host.style.width = "475px";
  root = createRoot(host);
  select(-1);
}

export function select(index: number) {
  if (root) flushSync(() => root!.render(messages.map((message, position) => (
    <Card key={message.id} message={message} active={index === position} />
  ))));
}

export function settle() {
  const start = [...awaiting.values()];
  awaiting.clear();
  for (const done of start) done();
  return start.length;
}

export function stats() {
  const image = document.querySelector("iframe")?.contentDocument?.querySelector("img");
  return { started, calls, peak, inFlight: awaiting.size, bytes,
    frames: document.querySelectorAll("iframe").length,
    ready: !!image?.src.startsWith("data:image/") && image.complete };
}

export function unmount() {
  if (!root) return;
  flushSync(() => root!.unmount());
  root = undefined;
  host.remove();
}

export function dark(nodes: number) {
  const frame = document.body.appendChild(document.createElement("iframe"));
  try {
    const doc = frame.contentDocument!;
    const chunk = '<div><a style="color:#080808" href="#">Report</a><span>Mail detail</span></div>';
    doc.body.innerHTML = '<div style="background:#181818">' + chunk.repeat(nodes) + "</div>";
    void doc.body.offsetHeight;
    const start = performance.now();
    applyDarkLuminanceInversion(doc, true);
    void doc.body.offsetHeight;
    return performance.now() - start;
  } finally {
    frame.remove();
  }
}
