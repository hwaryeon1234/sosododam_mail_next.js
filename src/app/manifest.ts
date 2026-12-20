import type { MetadataRoute } from "next";
import { getAppName } from "@/server/appSettings";

export const dynamic = "force-dynamic";

export default function manifest(): MetadataRoute.Manifest {
  const name = getAppName();
  return {
    name,
    short_name: name,
    description: "여러 메일 계정을 한곳에서 실시간으로",
    start_url: "/",
    display: "standalone",
    background_color: "#FFFFFF",
    theme_color: "#FAF8F5",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
