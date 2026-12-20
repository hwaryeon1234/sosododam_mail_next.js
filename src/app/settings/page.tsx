import SettingsApp from "@/components/settings/SettingsApp";
import { authEnabled } from "@/lib/session";
import { getAppName } from "@/server/appSettings";
import { requirePageSession } from "@/server/pageAuth";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: `설정 · ${getAppName()}` };
}

export default async function SettingsPage() {
  await requirePageSession("/settings");
  return <SettingsApp authEnabled={authEnabled()} />;
}
