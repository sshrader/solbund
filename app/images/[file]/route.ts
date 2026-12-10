import fs from "fs";
import path from "path";
import { dirs } from "@/lib/serverStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  if (!/^[a-f0-9]{16}\.png$/.test(file)) return new Response("Not found", { status: 404 });
  try {
    const data = fs.readFileSync(path.join(dirs().img, file));
    return new Response(data, {
      headers: {
        "content-type": "image/png",
        "access-control-allow-origin": "*",
        "cache-control": "public, max-age=3600",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
