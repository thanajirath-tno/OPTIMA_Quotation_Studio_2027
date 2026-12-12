// Wait for actual images without replacing application load handlers. A
// broken/missing logo or signature must not silently produce an incomplete PDF.
export async function waitForPrintAssets(document: Document, timeoutMs = 10000) {
  const cleanups: Array<() => void> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const allImages = Array.from(
      document.querySelectorAll<HTMLImageElement>(".paper img, .paginated-paper img"),
    );
    const paperImages = Array.from(document.querySelectorAll<HTMLImageElement>(".paper img"));
    const targetImages = paperImages.length > 0 ? paperImages : allImages;

    const assets = targetImages.map(
      (image) =>
        new Promise<void>((resolve, reject) => {
          const check = () =>
            image.naturalWidth > 0
              ? resolve()
              : reject(new Error("A document image could not be loaded. Retry before printing."));
          if (image.complete) {
            check();
            return;
          }
          const failed = () =>
            reject(new Error("A document image could not be loaded. Retry before printing."));
          image.addEventListener("load", check, { once: true });
          image.addEventListener("error", failed, { once: true });
          cleanups.push(() => {
            image.removeEventListener("load", check);
            image.removeEventListener("error", failed);
          });
        }),
    );
    await Promise.race([
      Promise.all([document.fonts?.ready ?? Promise.resolve(), ...assets]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Document fonts/images are still loading. Retry before printing.")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    for (const cleanup of cleanups) cleanup();
  }
}
