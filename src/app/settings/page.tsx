import SettingsApp from "@/components/settings/SettingsApp";
import { getAppName } from "@/server/appSettings";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: `설정 · ${getAppName()}` };
}

export default function SettingsPage() {
  return <SettingsApp />;
}
