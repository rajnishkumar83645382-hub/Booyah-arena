export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): BrowserNotificationPermission {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export interface LocalNotificationPayload {
  title: string;
  body: string;
  tag: string;
}

export function triggerWebNotification(payload: LocalNotificationPayload): boolean {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }
  try {
    const n = new Notification(payload.title, {
      body: payload.body,
      tag: payload.tag,
    });
    window.setTimeout(() => n.close(), 8000);
    return true;
  } catch {
    return false;
  }
}
