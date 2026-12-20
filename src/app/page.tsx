import MailApp from "@/components/MailApp";
import { authEnabled } from "@/lib/session";
import { getAppName } from "@/server/appSettings";

export const dynamic = "force-dynamic";

export default function Page() {
  return <MailApp authEnabled={authEnabled()} initialAppName={getAppName()} />;
}
