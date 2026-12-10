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

/** Lets the user pick a file; resolves with its bytes and name (null if cancelled). */
export function pickFile(accept: string): Promise<{ name: string; data: Uint8Array } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      void f.arrayBuffer().then((b) => resolve({ name: f.name, data: new Uint8Array(b) }));
    };
    input.click();
  });
}
