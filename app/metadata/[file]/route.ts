import fs from "fs";
import path from "path";
import { dirs } from "@/lib/serverStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  if (!/^[a-f0-9]{16}\.json$/.test(file)) return new Response("Not found", { status: 404 });
  try {
    const data = fs.readFileSync(path.join(dirs().meta, file));
    return new Response(data, {
      headers: {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
        "cache-control": "public, max-age=300",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
