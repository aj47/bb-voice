// Mobile push from bb's push-notifications plugin. bb sends Expo push messages
// on the "threads" channel with { kind, projectId, threadId, serverUrl } and a
// silent { kind: 'dismiss', threadId } once the thread is read on any client.
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

const CHANNEL_ID = 'threads';
const SUBSCRIBE_RPC = '/api/v1/plugins/push-notifications/rpc/pushSubscriptions.add';

export type PushTarget = { threadId: string };

type PushData = { kind?: string; projectId?: string; threadId?: string };

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const silent = (n.request.content.data as PushData | null)?.kind === 'dismiss';
    return { shouldShowBanner: !silent, shouldShowList: !silent, shouldPlaySound: !silent, shouldSetBadge: false };
  },
});

function projectId(): string | undefined {
  return Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

// Asks for permission, gets this install's Expo token and registers it with bb.
// bb upserts by token, so calling this on every launch just refreshes last-seen.
export async function registerForPush(server: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Threads',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return { ok: false, reason: 'Notification permission denied' };

  // With an EAS project bb sends through Expo. Without one, register the raw FCM
  // token; bb's expoPushUrl must then point at a relay that sends FCM directly.
  const id = projectId();
  if (!id && Platform.OS !== 'android') return { ok: false, reason: 'No EAS projectId in app.json (run `eas init`)' };
  const token = id
    ? (await Notifications.getExpoPushTokenAsync({ projectId: id })).data
    : String((await Notifications.getDevicePushTokenAsync()).data);

  const res = await fetch(`${server.replace(/\/+$/, '')}${SUBSCRIBE_RPC}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      expoPushToken: token,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      deviceLabel: `bb voice · ${String((Platform.constants as { Model?: string }).Model ?? Platform.OS)}`.slice(0, 120),
    }),
  });
  if (!res.ok) return { ok: false, reason: `bb ${res.status}: ${await res.text()}` };
  return { ok: true };
}

function targetOf(data: PushData | null | undefined): PushTarget | null {
  return data?.threadId ? { threadId: data.threadId } : null;
}

// bb's web UI routes threads at /threads/:id regardless of project.
export function threadPath({ threadId }: PushTarget) {
  return `/threads/${encodeURIComponent(threadId)}`;
}

// The thread whose notification launched the app, if any.
export async function launchTarget(): Promise<PushTarget | null> {
  const last = await Notifications.getLastNotificationResponseAsync();
  if (!last) return null;
  await Notifications.clearLastNotificationResponseAsync();
  return targetOf(last.notification.request.content.data as PushData);
}

// Taps open the thread; a dismiss push clears that thread's notifications.
export function listenForPush(onOpen: (target: PushTarget) => void) {
  const tap = Notifications.addNotificationResponseReceivedListener((r) => {
    const target = targetOf(r.notification.request.content.data as PushData);
    if (target) onOpen(target);
  });
  const received = Notifications.addNotificationReceivedListener(async (n) => {
    const data = n.request.content.data as PushData;
    if (data?.kind !== 'dismiss' || !data.threadId) return;
    for (const shown of await Notifications.getPresentedNotificationsAsync()) {
      if ((shown.request.content.data as PushData)?.threadId === data.threadId) {
        await Notifications.dismissNotificationAsync(shown.request.identifier);
      }
    }
  });
  return () => {
    tap.remove();
    received.remove();
  };
}
