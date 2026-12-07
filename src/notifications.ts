import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { Alarm } from './logic';

const ALARM_CHANNEL = 'alarm-v2';
const VIBRATE_CHANNEL = 'vibrate-v2';

export type AlarmPermissions = { notifications: boolean; exact: boolean };

Notifications.setNotificationHandler({
  handleNotification: async notification => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: notification.request.content.data?.vibrationOnly !== true,
    shouldSetBadge: false,
  }),
});

async function createChannels() {
  if (Platform.OS === 'android') {
    const common = {
      importance: Notifications.AndroidImportance.MAX,
      enableVibrate: true,
      vibrationPattern: [0, 800, 350, 800, 350],
    };
    await Notifications.setNotificationChannelAsync(ALARM_CHANNEL, {
      ...common, name: '闹铃提醒', sound: 'default',
    });
    await Notifications.setNotificationChannelAsync(VIBRATE_CHANNEL, {
      ...common, name: '仅震动闹铃', sound: null,
    });
  }
}

export async function getAlarmPermissions(): Promise<AlarmPermissions> {
  const notification = await Notifications.getPermissionsAsync();
  const exact = Platform.OS === 'android' ? await Notifications.getExactAlarmPermissionsAsync() : { granted: true };
  return { notifications: notification.granted, exact: exact.granted };
}

export async function prepareNotifications(): Promise<AlarmPermissions> {
  await createChannels();
  const current = await Notifications.getPermissionsAsync();
  if (!current.granted) await Notifications.requestPermissionsAsync();
  return getAlarmPermissions();
}

export async function requestAlarmPermissions(): Promise<AlarmPermissions> {
  await createChannels();
  const current = await getAlarmPermissions();
  if (!current.notifications) await Notifications.requestPermissionsAsync();
  if (Platform.OS === 'android' && !current.exact) {
    await Notifications.requestExactAlarmPermissionsAsync();
  }
  return getAlarmPermissions();
}

export async function cancelAlarm(alarm: Alarm) {
  await Promise.all(alarm.notificationIds.map(id => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})));
}

export async function scheduleAlarm(alarm: Alarm): Promise<string[]> {
  const permissions = await getAlarmPermissions();
  if (!permissions.notifications || !permissions.exact) throw new Error('闹铃权限尚未开启');
  const channelId = alarm.vibrationOnly ? VIBRATE_CHANNEL : ALARM_CHANNEL;
  const content = {
    title: '快醒醒！', body: alarm.label || '做完计算题，开启今天。',
    sound: alarm.vibrationOnly ? false : 'default' as const,
    data: { kind: 'alarm', alarmId: alarm.id, vibrationOnly: alarm.vibrationOnly },
    ...(Platform.OS === 'android' ? { priority: Notifications.AndroidNotificationPriority.MAX } : {}),
  };
  if (alarm.days.length === 0) {
    return [await Notifications.scheduleNotificationAsync({
      content,
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour: alarm.hour, minute: alarm.minute, channelId, delivery: 'alarmClock' },
    })];
  }
  return Promise.all(alarm.days.map(day => Notifications.scheduleNotificationAsync({
    content,
    trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: day + 1, hour: alarm.hour, minute: alarm.minute, channelId, delivery: 'alarmClock' },
  })));
}

export async function scheduleCheck(alarm: Alarm) {
  const channelId = alarm.vibrationOnly ? VIBRATE_CHANNEL : ALARM_CHANNEL;
  const checkId = await Notifications.scheduleNotificationAsync({
    content: { title: '还清醒吗？', body: '打开快醒醒！确认一下。', data: { kind: 'check', alarmId: alarm.id, vibrationOnly: alarm.vibrationOnly }, sound: alarm.vibrationOnly ? false : 'default' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 300, channelId },
  });
  const repeatId = await Notifications.scheduleNotificationAsync({
    content: { title: '快醒醒！再次响铃', body: '未确认清醒，再做一轮计算题。', data: { kind: 'retry', alarmId: alarm.id, vibrationOnly: alarm.vibrationOnly }, sound: alarm.vibrationOnly ? false : 'default' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 360, channelId },
  });
  return [checkId, repeatId];
}
