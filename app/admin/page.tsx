import { redirect } from "next/navigation";

// The bundler moved to /bundler. Old links keep working.
export default function AdminRedirect() {
  redirect("/bundler");
}
