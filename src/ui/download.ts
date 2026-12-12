/** Saves data through the browser's download (works in the desktop app too). */
export function downloadBlob(name: string, data: BlobPart, type = "application/octet-stream"): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(name: string, text: string, type = "application/json"): void {
  downloadBlob(name, text, type);
}

/** A file name from free text ("Classic 12/9/2026" → "classic-12-9-2026"). */
export function fileStem(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "game";
}

/**
 * Lets the user pick a file; resolves with its bytes, name and type (null if cancelled). The input
 * stays in the page until a file is chosen: mobile browsers may drop a detached input (and its
 * change event) while their file picker or camera is open.
 */
export function pickFile(accept: string): Promise<{ name: string; data: Uint8Array; type: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0";
    document.body.appendChild(input);
    let done = false;
    const finish = (v: { name: string; data: Uint8Array; type: string } | null) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(v);
    };
    input.addEventListener("change", () => {
      const f = input.files?.[0];
      if (!f) return finish(null);
      f.arrayBuffer().then((b) => finish({ name: f.name, data: new Uint8Array(b), type: f.type }), () => finish(null));
    });
    input.addEventListener("cancel", () => finish(null));
    input.click();
  });
}
