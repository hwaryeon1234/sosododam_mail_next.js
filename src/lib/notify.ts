/** 데스크톱(시스템) 알림 표시. 권한이 없으면 false */
export function showDesktopNotification(
  title: string,
  opts: { body?: string; tag?: string; highlight?: boolean; onClick?: () => void } = {},
): boolean {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
  try {
    const n = new Notification(title, {
      body: opts.body,
      tag: opts.tag,
      icon: "/icon.svg",
      requireInteraction: !!opts.highlight,
    });
    n.onclick = () => {
      window.focus();
      opts.onClick?.();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

export function notificationPermission(): NotificationPermission | "unsupported" {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}
