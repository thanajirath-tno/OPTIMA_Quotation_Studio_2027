import { readFile } from "node:fs/promises";
import { join } from "node:path";

export async function withholdingAssets(origin: string) {
  const load = async (name: string) => {
    try {
      const bytes = await readFile(join(process.cwd(), "public", "assets", "wht", name));
      return new Uint8Array(bytes);
    } catch {
      const r = await fetch(origin + "/assets/wht/" + name);
      if (!r.ok) {
        throw Error("โหลดแบบหนังสือรับรองหรือฟอนต์ไม่สำเร็จ กรุณาลองใหม่");
      }
      return new Uint8Array(await r.arrayBuffer());
    }
  };
  const [template, thai, latin] = await Promise.all(
    ["form.pdf", "noto-thai.ttf", "noto-latin.ttf"].map(load),
  );
  return { template, thai, latin };
}
