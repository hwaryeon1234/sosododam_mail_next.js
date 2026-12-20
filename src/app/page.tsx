import MailApp from "@/components/MailApp";
import { authEnabled } from "@/lib/session";

export const dynamic = "force-dynamic";

export default function Page() {
  return <MailApp authEnabled={authEnabled()} />;
}
