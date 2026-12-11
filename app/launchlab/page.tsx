import { redirect } from "next/navigation";

// The launcher moved to the home page. Old links to /launchlab keep working.
export default function LaunchLabRedirect() {
  redirect("/");
}
