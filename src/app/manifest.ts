import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "소소도담 메일",
    short_name: "소소도담 메일",
    description: "여러 메일 계정을 한곳에서 실시간으로",
    start_url: "/",
    display: "standalone",
    background_color: "#FFFFFF",
    theme_color: "#FAF8F5",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
