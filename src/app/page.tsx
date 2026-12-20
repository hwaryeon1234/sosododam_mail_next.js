import MailApp from "@/components/MailApp";
import { authEnabled } from "@/lib/session";
import { getAppName } from "@/server/appSettings";
import { requirePageSession } from "@/server/pageAuth";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requirePageSession("/");
  return <MailApp authEnabled={authEnabled()} initialAppName={getAppName()} />;
}
