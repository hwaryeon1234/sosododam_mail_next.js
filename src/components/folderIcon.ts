import { Archive, FileText, Folder, Inbox, Mails, Send, ShieldAlert, Star, Trash2, type LucideIcon } from "lucide-react";
import type { SpecialUse } from "@/lib/types";

export function folderIcon(special: SpecialUse): LucideIcon {
  switch (special) {
    case "\\Inbox":
      return Inbox;
    case "\\Sent":
      return Send;
    case "\\Drafts":
      return FileText;
    case "\\Trash":
      return Trash2;
    case "\\Junk":
      return ShieldAlert;
    case "\\Archive":
      return Archive;
    case "\\Flagged":
      return Star;
    case "\\All":
      return Mails;
    default:
      return Folder;
  }
}

const SPECIAL_NAMES: Record<string, string> = {
  "\\Inbox": "받은편지함",
  "\\Sent": "보낸편지함",
  "\\Drafts": "임시보관함",
  "\\Trash": "휴지통",
  "\\Junk": "스팸편지함",
  "\\Archive": "보관함",
  "\\Flagged": "중요",
  "\\All": "전체 메일",
};

export function folderLabel(f: { name: string; specialUse: SpecialUse }): string {
  return (f.specialUse && SPECIAL_NAMES[f.specialUse]) || f.name;
}
