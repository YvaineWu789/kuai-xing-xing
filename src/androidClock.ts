import { Alert, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Alarm } from './logic';

export type ClockState = {
  alarms: Alarm[];
  notifications: boolean;
  exact: boolean;
  fullscreen: boolean;
  channel: string;
  muted: boolean;
  checkAt: number;
};

type ClockModule = {
  initialize(legacy: string, pending: string | null): Promise<string>;
  status(): Promise<string>;
  settings(which: string): Promise<boolean>;
  importSound(uri: string): Promise<string>;
  preview(json: string | null): Promise<boolean>;
  save(json: string): Promise<string>;
};
export const clock: ClockModule | undefined = Platform.OS === 'android' ? NativeModules.AlarmSound : undefined;

export async function initializeClock(): Promise<ClockState> {
  const [saved, pending, migrated] = await Promise.all(
    ['kx.alarm.v1', 'kx.check.v1', 'kx.native.v3'].map(key => AsyncStorage.getItem(key))
  );
  // Old versions stored only the display name of imported audio.
  const items = (JSON.parse(saved || '[]') as Alarm[]).map(alarm => ({
    ...alarm, notificationIds: [], sound: '系统默认',
  }));
  const result = JSON.parse(await clock!.initialize(JSON.stringify(items), pending));
  if (!migrated) {
    await Notifications.cancelAllScheduledNotificationsAsync();
    await AsyncStorage.setItem('kx.native.v3', 'done');
    if ((JSON.parse(saved || '[]') as Alarm[]).some(a => a.sound !== '系统默认')) {
      Alert.alert('请重新选择自定义铃声', '旧版只记录了文件名，已暂时使用系统铃声。重新选择一次后就能在后台播放。');
    }
  }
  return result;
}

export function clockIssues(state: ClockState): [string, string][] {
  const issues: [string, string][] = [];
  if (!state.exact) issues.push(['exact', '允许“闹钟与提醒”，才能按时响铃']);
  if (!state.notifications) issues.push(['notifications', '允许通知，才能看到闹铃和清醒提醒']);
  if (state.notifications && state.channel) issues.push([state.channel, '开启闹铃通知并允许横幅弹出']);
  if (!state.fullscreen) issues.push(['fullscreen', '允许全屏通知，锁屏时可直接答题']);
  if (state.muted && state.alarms.some(a => a.enabled && !a.vibrationOnly)) {
    issues.push(['volume', '闹钟音量为零，请调高音量']);
  }
  return issues;
}

export async function openClockSetting(which: string) {
  try {
    if (which === 'notifications' && Number(Platform.Version) >= 33) {
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if (result !== PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) return;
    }
    await clock!.settings(which);
  } catch {
    Alert.alert('请打开系统设置', '在“快醒醒！”的应用信息中检查通知、闹钟与提醒、全屏通知和闹钟音量。');
  }
}
