import { NativeModules, Platform } from 'react-native';

const alarmSound = NativeModules.AlarmSound;

export function startAlarmSound(vibrationOnly: boolean) {
  if (Platform.OS === 'android') alarmSound?.start(vibrationOnly);
}

export function stopAlarmSound() {
  if (Platform.OS === 'android') alarmSound?.stop();
}
