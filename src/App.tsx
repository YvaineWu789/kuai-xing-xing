import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Keyboard, Platform, Pressable, SafeAreaView, ScrollView, StatusBar, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { Alarm, Difficulty, formatTime, makeQuestion, Question, QUIPS, WEEKDAYS } from './logic';
import { AlarmPermissions, cancelAlarm, getAlarmPermissions, prepareNotifications, requestAlarmPermissions, scheduleAlarm, scheduleCheck } from './notifications';
import { clock, ClockState, clockIssues, initializeClock, openClockSetting } from './androidClock';

const KEY = 'kx.alarm.v1';
const CHECK_KEY = 'kx.check.v1';
const CHANNEL_KEY = 'kx.channels.v2';
const EXACT_PROMPT_KEY = 'kx.exactPrompt.v1';
const blue = '#2439D8';
const initial = (): Alarm => ({ id: `${Date.now()}`, hour: 7, minute: 0, label: '起床啦', days: [1,2,3,4,5], enabled: true, vibrationOnly: false, sound: '系统默认', difficulty: '普通', questionCount: 3, antiOversleep: true, notificationIds: [] });

export default function App() {
  const [alarms, setAlarms] = useState<Alarm[]>([]);
  const [editing, setEditing] = useState<Alarm | null>(null);
  const [timeText, setTimeText] = useState({ hour: '', minute: '' });
  const [mode, setMode] = useState<'home'|'edit'|'challenge'|'check'>('home');
  const [active, setActive] = useState<Alarm | null>(null);
  const [question, setQuestion] = useState<Question>(() => makeQuestion('普通'));
  const [answer, setAnswer] = useState('');
  const [streak, setStreak] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [checkIds, setCheckIds] = useState<string[]>([]);
  const [device, setDevice] = useState<ClockState | null>(null);
  const [ready, setReady] = useState(!clock);
  const [previewing, setPreviewing] = useState(false);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const demo = useRef(false);
  const saving = useRef(false);
  const applyDevice = (state: ClockState) => {
    setDevice(state);
    alarmsRef.current = state.alarms;
    setAlarms(state.alarms);
    setReady(true);
  };
  const refreshDevice = async () => {
    if (clock) applyDevice(JSON.parse(await clock.status()));
  };
  const stopPreview = () => {
    clearTimeout(previewTimer.current);
    setPreviewing(false);
    clock?.preview(null).catch(() => {});
  };
  const trySound = async () => {
    if (!clock || !editing) return;
    if (previewing) { stopPreview(); return; }
    try {
      await clock.preview(JSON.stringify(editing));
      setPreviewing(true);
      previewTimer.current = setTimeout(() => setPreviewing(false), 8000);
    } catch { Alert.alert('无法试听', '请尝试更换铃声。'); }
  };
  const saveDevice = async (items: Alarm[], prompt: boolean) => {
    if (!clock || saving.current) return;
    saving.current = true;
    try {
      stopPreview();
      const state: ClockState = JSON.parse(await clock.save(JSON.stringify(items)));
      applyDevice(state);
      setEditing(null);
      setMode('home');
      if (prompt) {
        const first = clockIssues(state)[0];
        if (first) {
          Alert.alert('闹铃已保存，请检查设置', first[1], [
            { text: '稍后', style: 'cancel' },
            { text: '去开启', onPress: () => openClockSetting(first[0]).then(refreshDevice) },
          ]);
        }
      }
    } catch { Alert.alert('闹铃设置未完成', '请确认没有正在响铃的闹钟，并检查“闹钟与提醒”权限。'); }
    finally { saving.current = false; }
  };
  const [permission, setPermission] = useState<AlarmPermissions>({ notifications: true, exact: true });
  const permissionRef = useRef<AlarmPermissions>({ notifications: false, exact: false });
  const alarmsRef = useRef(alarms);
  const reschedulingRef = useRef<Promise<boolean> | null>(null);
  const handledNotifications = useRef(new Set<string>());
  useEffect(() => { alarmsRef.current = alarms; }, [alarms]);

  const updatePermissions = (next: AlarmPermissions) => {
    permissionRef.current = next;
    setPermission(next);
  };

  const persist = async (next: Alarm[]) => {
    alarmsRef.current = next;
    setAlarms(next);
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
  };

  const rescheduleAlarms = async (items: Alarm[], force: boolean): Promise<boolean> => {
    if (reschedulingRef.current) return reschedulingRef.current;
    const task = (async () => {
      const rights = await getAlarmPermissions();
      updatePermissions(rights);
      if (!rights.notifications || !rights.exact) return false;
      const next: Alarm[] = [];
      for (const alarm of items) {
        if (!alarm.enabled) { next.push(alarm); continue; }
        if (force || !alarm.notificationIds.length) {
          await cancelAlarm(alarm);
          next.push({ ...alarm, notificationIds: await scheduleAlarm(alarm) });
        } else next.push(alarm);
      }
      await persist(next);
      await AsyncStorage.setItem(CHANNEL_KEY, 'done');
      return true;
    })();
    reschedulingRef.current = task;
    try { return await task; } finally { reschedulingRef.current = null; }
  };

  const requestAccess = async () => {
    try {
      const rights = await requestAlarmPermissions();
      updatePermissions(rights);
      if (rights.notifications && rights.exact) await rescheduleAlarms(alarmsRef.current, true);
    } catch (error) {
      console.warn('无法申请闹铃权限', error);
      Alert.alert('闹铃权限未开启', '请在系统设置中允许通知和“闹钟与提醒”，然后返回应用。');
    }
  };

  useEffect(() => {
    if (clock) {
      const load = () => initializeClock().then(applyDevice).catch(() => {
        Alert.alert('闹铃加载失败', '无法读取本机闹铃，请重试。', [{ text: '重试', onPress: load }]);
      });
      load();
      const listener = AppState.addEventListener('change', state => {
        if (state === 'active') refreshDevice().catch(() => {});
        else stopPreview();
      });
      return () => { listener.remove(); stopPreview(); };
    }
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(KEY);
        const stored: Alarm[] = saved ? JSON.parse(saved) : [];
        alarmsRef.current = stored;
        setAlarms(stored);
        const pending = await AsyncStorage.getItem(CHECK_KEY);
        if (pending) setCheckIds(JSON.parse(pending).ids || []);
        const rights = await prepareNotifications();
        updatePermissions(rights);
        if (rights.notifications && rights.exact) {
          const migration = (await AsyncStorage.getItem(CHANNEL_KEY)) !== 'done';
          await rescheduleAlarms(stored, migration);
        } else if (stored.some(alarm => alarm.enabled) && rights.notifications && !rights.exact) {
          if (!(await AsyncStorage.getItem(EXACT_PROMPT_KEY))) {
            await AsyncStorage.setItem(EXACT_PROMPT_KEY, 'done');
            requestAccess();
          }
        }
      } catch { Alert.alert('读取失败', '请重启应用后重试。'); }
    })();
  }, []);

  const openEditor = (alarm: Alarm, isNew = false) => {
    setEditing({ ...alarm });
    setTimeText(isNew ? { hour: '', minute: '' } : { hour: String(alarm.hour).padStart(2, '0'), minute: String(alarm.minute).padStart(2, '0') });
    setMode('edit');
  };
  const start = (alarm: Alarm, ring = true) => {
    demo.current = !ring;
    setActive(alarm); setStreak(0); setQuestion(makeQuestion(alarm.difficulty));
    setAnswer(''); setFeedback(''); setMode('challenge');
    if (ring) {
      Alert.alert('闹铃响了', alarm.label || '开始答题，连续答对才能停止铃声。', [{ text: '开始答题' }], { cancelable: false });
    }
  };
  useEffect(() => {
    if (clock) return;
    const handle = (notification: Notifications.Notification) => {
      if (handledNotifications.current.has(notification.request.identifier)) return;
      handledNotifications.current.add(notification.request.identifier);
      const data = notification.request.content.data;
      const alarm = alarmsRef.current.find(a => a.id === data?.alarmId);
      if (!alarm) return;
      if (data?.kind === 'check') { setActive(alarm); setMode('check'); }
      else if (data?.kind === 'alarm' || data?.kind === 'retry') start(alarm);
    };
    const received = Notifications.addNotificationReceivedListener(handle);
    const response = Notifications.addNotificationResponseReceivedListener(r => handle(r.notification));
    Notifications.getLastNotificationResponseAsync().then(async r => {
      if (r && Date.now() - r.notification.date < 5 * 60 * 1000) handle(r.notification);
      await Notifications.clearLastNotificationResponseAsync();
    }).catch(() => {});
    return () => { received.remove(); response.remove(); };
  }, []);
  useEffect(() => {
    if (clock) return;
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      getAlarmPermissions().then(async rights => {
        const wasMissing = !permissionRef.current.notifications || !permissionRef.current.exact;
        updatePermissions(rights);
        if (wasMissing && rights.notifications && rights.exact) await rescheduleAlarms(alarmsRef.current, true);
      }).catch(error => console.warn('无法检查闹铃权限', error));
      if (checkIds.length && mode === 'home') {
        AsyncStorage.getItem(CHECK_KEY).then(raw => {
          if (!raw) return;
          const pending = JSON.parse(raw);
          const alarm = alarmsRef.current.find(a => a.id === pending.alarmId);
          if (alarm && Date.now() >= pending.dueAt && Date.now() < pending.dueAt + 60000) { setActive(alarm); setMode('check'); }
          else if (alarm && Date.now() >= pending.dueAt + 60000) start(alarm);
        }).catch(() => {});
      }
    });
    return () => sub.remove();
  }, [checkIds, mode]);

  const save = async () => {
    if (!editing) return;
    if (!timeText.hour && !timeText.minute) { Alert.alert('请先输入闹铃时间'); return; }
    const hour = timeText.hour === '' ? 0 : Number(timeText.hour);
    const minute = timeText.minute === '' ? 0 : Number(timeText.minute);
    if (hour > 23 || minute > 59) { Alert.alert('时间无效', '小时请输入 0–23，分钟请输入 0–59。'); return; }
    const alarmToSave = { ...editing, hour, minute };
    const old = alarms.find(a => a.id === editing.id);
    if (clock) return saveDevice(old ? alarms.map(a => a.id === editing.id ? alarmToSave : a) : [...alarms, alarmToSave], alarmToSave.enabled);
    try {
      const rights = await getAlarmPermissions();
      updatePermissions(rights);
      if (old) await cancelAlarm(old);
      const ids = alarmToSave.enabled && rights.notifications && rights.exact ? await scheduleAlarm(alarmToSave) : [];
      await persist(old ? alarms.map(a => a.id === editing.id ? { ...alarmToSave, notificationIds: ids } : a) : [...alarms, { ...alarmToSave, notificationIds: ids }]);
      setEditing(null); setMode('home');
      if (alarmToSave.enabled && (!rights.notifications || !rights.exact)) requestAccess();
    } catch { Alert.alert('保存失败', '请检查通知权限，并重试。'); }
  };
  const toggle = async (alarm: Alarm) => {
    if (clock) return saveDevice(alarms.map(a => a.id === alarm.id ? { ...a, enabled: !a.enabled } : a), !alarm.enabled);
    try {
      await cancelAlarm(alarm);
      const enabled = !alarm.enabled;
      const rights = await getAlarmPermissions();
      updatePermissions(rights);
      const notificationIds = enabled && rights.notifications && rights.exact ? await scheduleAlarm(alarm) : [];
      await persist(alarms.map(a => a.id === alarm.id ? { ...a, enabled, notificationIds } : a));
      if (enabled && (!rights.notifications || !rights.exact)) requestAccess();
    } catch { Alert.alert('设置失败', '请检查通知权限。'); }
  };
  const remove = (alarm: Alarm) => Alert.alert('删除闹铃？', `删除 ${formatTime(alarm.hour, alarm.minute)} 的闹铃`, [
    { text: '取消', style: 'cancel' }, { text: '删除', style: 'destructive', onPress: async () => {
      const remaining = alarms.filter(a => a.id !== alarm.id);
      if (clock) return saveDevice(remaining, false);
      await cancelAlarm(alarm); await persist(remaining); setMode('home');
    } },
  ]);
  const submit = async () => {
    if (!active) return;
    Keyboard.dismiss();
    if (Number(answer) !== question.answer || answer.trim() === '') {
      setStreak(0); setFeedback('答错了，连续次数重新开始。'); Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    } else {
      const count = streak + 1;
      if (count >= active.questionCount) {
        setFeedback(''); setMode('home');
        if (demo.current) Alert.alert('体验完成', '正式闹铃会在答题完成后停止。');
        else if (active.antiOversleep) {
          const ids = await scheduleCheck(active);
          setCheckIds(ids);
          await AsyncStorage.setItem(CHECK_KEY, JSON.stringify({ alarmId: active.id, dueAt: Date.now() + 300000, ids }));
          Alert.alert('第一关通过', '五分钟后会再次确认你是否清醒。');
        } else Alert.alert('成功起床！', '今天也要加油。');
      } else { setStreak(count); setFeedback('答对了，继续！'); setQuestion(makeQuestion(active.difficulty)); }
    }
    setAnswer('');
  };
  const confirmAwake = async () => {
    await Promise.all(checkIds.map(id => Notifications.cancelScheduledNotificationAsync(id).catch(() => {})));
    await AsyncStorage.removeItem(CHECK_KEY);
    setCheckIds([]); setMode('home'); Alert.alert('清醒确认完成', '祝你今天顺利。');
  };
  const pickSound = async () => {
    if (!editing) return;
    stopPreview();
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true });
      if (result.canceled) return;
      if (clock) {
        const soundFile = await clock.importSound(result.assets[0].uri);
        setEditing({ ...editing, sound: result.assets[0].name, soundFile });
        return;
      }
      setEditing({ ...editing, sound: result.assets[0].name });
      Alert.alert('已选择文件', '目前系统后台通知不能直接使用临时上传的铃声。该文件已记录在设置中，真正的自定义铃声需要打包进原生应用。');
    } catch { Alert.alert('无法读取铃声', '请选择本机可以播放的音频文件。'); }
  };
  const update = (patch: Partial<Alarm>) => { if (editing) setEditing({ ...editing, ...patch }); };
  const chip = (label: string, selected: boolean, action: () => void) => <Pressable key={label} onPress={action} style={[styles.chip, selected && styles.chipOn]}><Text style={[styles.chipText, selected && styles.chipTextOn]}>{label}</Text></Pressable>;

  if (!ready) return <SafeAreaView style={styles.safe}><Text style={styles.page}>正在读取闹铃…</Text></SafeAreaView>;
  return <SafeAreaView style={styles.safe}><StatusBar barStyle="dark-content" /><ScrollView key={mode} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
    {mode === 'home' && <>
      <View style={styles.header}><View><Text style={styles.eyebrow}>GOOD MORNING CLUB</Text><Text style={styles.title}>快醒醒！<Text style={{ color: blue }}>●</Text></Text></View><Text style={styles.sun}>☀</Text></View>
      <View style={styles.hero}><Text style={styles.heroSmall}>今天也要准时起床</Text><Text style={styles.heroText}>{QUIPS[new Date().getDate() % QUIPS.length]}</Text></View>
      {device && clockIssues(device).map(([key, title]) =>
        <Pressable key={key} style={styles.warning} onPress={() => openClockSetting(key).then(refreshDevice)}>
          <Text style={styles.warningText}>{title}</Text><Text style={styles.permissionLink}>打开设置 →</Text>
        </Pressable>)}
      {device && device.checkAt > 0 && <View style={styles.checkBanner}>
        <Text style={styles.checkBannerText}>{new Date(device.checkAt).toLocaleTimeString('zh-CN', { hour12: false })} 确认清醒，一分钟内未确认会再次响铃</Text>
      </View>}
      {(!permission.notifications || !permission.exact) && <View style={styles.warning}><Text style={styles.warningText}>{!permission.notifications ? '通知权限未开启。' : ''}{!permission.exact ? '闹钟与提醒权限未开启。' : ''}开启后才会准时响铃。</Text><Pressable onPress={requestAccess}><Text style={styles.permissionLink}>开启闹铃权限 →</Text></Pressable></View>}
      <View style={[styles.row, (!permission.notifications || !permission.exact) && styles.afterWarning]}><Text style={styles.section}>我的闹铃</Text><Text style={styles.muted}>{alarms.length} 个闹铃</Text></View>
      {alarms.length === 0 && <View style={styles.empty}><Text style={styles.emptyIcon}>⏰</Text><Text style={styles.emptyTitle}>还没有闹铃</Text><Text style={styles.muted}>添加第一个闹铃，明天准时醒来。</Text></View>}
      {alarms.map(alarm => <Pressable key={alarm.id} style={styles.card} onPress={() => openEditor(alarm)}>
        <View style={styles.row}><Text style={[styles.time, !alarm.enabled && styles.disabled]}>{formatTime(alarm.hour, alarm.minute)}</Text><Switch value={alarm.enabled} onValueChange={() => toggle(alarm)} trackColor={{ true: blue }} /></View>
        <Text style={styles.cardLabel}>{alarm.label || '起床闹铃'}</Text>
        <Text style={styles.muted}>{alarm.days.length ? alarm.days.map(d => `周${WEEKDAYS[d]}`).join(' · ') : '每天'}  ·  {alarm.vibrationOnly ? '仅震动' : alarm.sound}  ·  {alarm.questionCount} 道题</Text>
      </Pressable>)}
      <Pressable style={styles.primary} onPress={() => openEditor(initial(), true)}><Text style={styles.primaryText}>＋ 添加闹铃</Text></Pressable>
      <Pressable style={styles.demo} onPress={() => start(alarms[0] || initial(), false)}><Text style={styles.demoText}>体验计算题唤醒 →</Text></Pressable>
      {checkIds.length > 0 && <Pressable style={styles.checkBanner} onPress={async () => { const raw = await AsyncStorage.getItem(CHECK_KEY); if (!raw) return; const pending = JSON.parse(raw); if (Date.now() < pending.dueAt) Alert.alert('确认还没到时间', '五分钟后再来确认清醒。'); else { setActive(alarms.find(a => a.id === pending.alarmId) || null); setMode('check'); } }}><Text style={styles.checkBannerText}>五分钟清醒确认待完成 →</Text></Pressable>}
    </>}
    {mode === 'edit' && editing && <>
      <Pressable onPress={() => { stopPreview(); setMode('home'); }}><Text style={styles.back}>← 返回</Text></Pressable><Text style={styles.title}>{alarms.some(a => a.id === editing.id) ? '编辑闹铃' : '新建闹铃'}</Text>
      <View style={styles.timeEditor}><TextInput style={styles.timeInput} keyboardType="number-pad" maxLength={2} value={timeText.hour} placeholder="00" placeholderTextColor="#A8ADBE" selectTextOnFocus onChangeText={v => setTimeText(t => ({ ...t, hour: v.replace(/\D/g, '').slice(0, 2) }))}/><Text style={styles.timeColon}>:</Text><TextInput style={styles.timeInput} keyboardType="number-pad" maxLength={2} value={timeText.minute} placeholder="00" placeholderTextColor="#A8ADBE" selectTextOnFocus onChangeText={v => setTimeText(t => ({ ...t, minute: v.replace(/\D/g, '').slice(0, 2) }))}/></View>
      <Text style={styles.fieldLabel}>闹铃名称</Text><TextInput style={styles.input} value={editing.label} onChangeText={label => update({ label })} placeholder="给闹铃起个名字" />
      <Text style={styles.fieldLabel}>重复</Text><View style={styles.wrap}>{chip('每天', editing.days.length === 0, () => update({ days: [] }))}{chip('工作日', [1,2,3,4,5].every(d => editing.days.includes(d)) && editing.days.length === 5, () => update({ days: [1,2,3,4,5] }))}</View><View style={styles.weekdayRow}>{WEEKDAYS.map((d,i) => <Pressable key={i} style={[styles.weekdayChip, editing.days.includes(i) && styles.chipOn]} onPress={() => update({ days: editing.days.includes(i) ? editing.days.filter(n => n !== i) : [...editing.days, i].sort() })}><Text style={[styles.chipText, editing.days.includes(i) && styles.chipTextOn]}>{d}</Text></Pressable>)}</View>
      <Text style={styles.fieldLabel}>唤醒难度</Text><View style={styles.wrap}>{(['简单','普通','困难'] as Difficulty[]).map(d => chip(d, editing.difficulty === d, () => update({ difficulty: d })))}</View>
      <View style={styles.setting}><View><Text style={styles.settingTitle}>连续答对题数</Text><Text style={styles.muted}>每题至少三个运算符</Text></View><View style={styles.stepper}><Pressable onPress={() => update({ questionCount: Math.max(3, editing.questionCount-1) })}><Text style={styles.step}>−</Text></Pressable><Text style={styles.stepValue}>{editing.questionCount}</Text><Pressable onPress={() => update({ questionCount: Math.min(20, editing.questionCount+1) })}><Text style={styles.step}>＋</Text></Pressable></View></View>
      <View style={styles.setting}><View><Text style={styles.settingTitle}>仅震动</Text><Text style={styles.muted}>不播放铃声</Text></View><Switch value={editing.vibrationOnly} onValueChange={vibrationOnly => { stopPreview(); update({ vibrationOnly }); }} trackColor={{ true: blue }} /></View>
      {!editing.vibrationOnly && <><Text style={styles.fieldLabel}>铃声</Text><View style={styles.wrap}>
        {chip('系统默认', editing.sound === '系统默认', () => { stopPreview(); update({ sound: '系统默认', soundFile: undefined }); })}
        {chip('选择音频文件', editing.sound !== '系统默认', pickSound)}
      </View>{editing.sound !== '系统默认' && <Text style={styles.muted}>已选：{editing.sound}{!clock && '。系统通知仍使用默认声音。'}</Text>}</>}
      {clock && <Pressable onPress={trySound} style={styles.demo}><Text style={styles.demoText}>{previewing ? '停止试响' : '试响 8 秒'}</Text></Pressable>}
      <View style={styles.setting}><View style={{ flex: 1 }}><Text style={styles.settingTitle}>防赖床模式</Text><Text style={styles.muted}>答完后五分钟再次确认</Text></View><Switch value={editing.antiOversleep} onValueChange={antiOversleep => update({ antiOversleep })} trackColor={{ true: blue }} /></View>
      <Text style={styles.note}>无贪睡按钮。进入唤醒页后，连续答对题目才能完成本轮。</Text>
      <Pressable style={styles.primary} onPress={save}><Text style={styles.primaryText}>保存闹铃</Text></Pressable>
      {alarms.some(a => a.id === editing.id) && <Pressable style={styles.delete} onPress={() => remove(editing)}><Text style={styles.deleteText}>删除闹铃</Text></Pressable>}
    </>}
    {mode === 'challenge' && active && <View style={styles.challenge}><Text style={styles.eyebrow}>WAKE UP CHALLENGE</Text><Text style={styles.title}>醒来吧！</Text><Text style={styles.subtitle}>{QUIPS[(new Date().getDate()+1) % QUIPS.length]}</Text><View style={styles.progress}><Text style={styles.progressText}>连续答对 {streak} / {active.questionCount}</Text></View><Text style={styles.question}>{question.text} = ?</Text><TextInput style={styles.answer} value={answer} onChangeText={setAnswer} keyboardType="numeric" placeholder="输入答案" onSubmitEditing={submit} autoFocus /><Text style={styles.error}>{feedback}</Text><Pressable style={styles.primary} onPress={submit}><Text style={styles.primaryText}>提交答案 →</Text></Pressable><Text style={styles.note}>答错后会从第一题重新开始</Text></View>}
    {mode === 'check' && <View style={styles.challenge}><Text style={styles.eyebrow}>STAY AWAKE</Text><Text style={styles.title}>还清醒吗？</Text><Text style={styles.subtitle}>五分钟过去了，确认一下你已经离开被窝。</Text><Text style={styles.emptyIcon}>☀️</Text><Pressable style={styles.primary} onPress={confirmAwake}><Text style={styles.primaryText}>我已经清醒了</Text></Pressable><Text style={styles.note}>超时未确认会再次收到闹铃提醒。</Text></View>}
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F7F8FC' }, page: { padding: 24, paddingTop: Platform.OS === 'android' ? 44 : 18, paddingBottom: 60, flexGrow: 1 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }, eyebrow: { color: blue, fontSize: 11, fontWeight: '900', letterSpacing: 2, marginBottom: 10 }, title: { fontSize: 34, fontWeight: '900', color: '#161A2E' }, sun: { fontSize: 38, color: '#FFB238' },
  hero: { backgroundColor: '#E8EBFF', borderRadius: 26, padding: 25, marginBottom: 30 }, heroSmall: { color: blue, fontWeight: '800', marginBottom: 12 }, heroText: { color: '#1C2468', fontSize: 22, fontWeight: '800', lineHeight: 33 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, afterWarning: { marginTop: 18 }, section: { fontSize: 21, fontWeight: '900', color: '#1A1D2F' }, muted: { color: '#8A8FA2', fontSize: 13 },
  empty: { backgroundColor: '#fff', padding: 30, borderRadius: 24, alignItems: 'center', marginTop: 18, marginBottom: 16 }, emptyIcon: { fontSize: 52, marginVertical: 25 }, emptyTitle: { fontSize: 18, fontWeight: '800', marginBottom: 8 },
  card: { backgroundColor: '#fff', padding: 20, borderRadius: 23, marginTop: 16 }, time: { fontSize: 42, fontWeight: '800', color: '#171B32' }, disabled: { color: '#ABB0BE' }, cardLabel: { fontSize: 16, fontWeight: '800', marginBottom: 8, color: '#30354A' },
  primary: { backgroundColor: blue, borderRadius: 18, minHeight: 56, alignItems: 'center', justifyContent: 'center', marginTop: 25 }, primaryText: { color: '#fff', fontSize: 17, fontWeight: '900' }, demo: { alignItems: 'center', padding: 18 }, demoText: { color: blue, fontWeight: '800' },
  warning: { backgroundColor: '#FFF1DC', borderRadius: 12, padding: 12, marginVertical: 10 }, warningText: { color: '#92601D', lineHeight: 20 }, permissionLink: { color: blue, fontWeight: '800', marginTop: 8 }, checkBanner: { backgroundColor: '#FFEDC8', padding: 18, borderRadius: 16 }, checkBannerText: { color: '#754B00', fontWeight: '800' },
  back: { color: blue, fontWeight: '800', marginBottom: 20, fontSize: 16 }, timeEditor: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginVertical: 23 }, timeInput: { backgroundColor: '#fff', borderRadius: 18, width: 94, height: 82, textAlign: 'center', fontSize: 39, fontWeight: '900', color: '#171B32' }, timeColon: { fontSize: 34, fontWeight: '900', marginHorizontal: 10 },
  fieldLabel: { fontSize: 16, fontWeight: '900', marginTop: 23, marginBottom: 12, color: '#25293C' }, input: { backgroundColor: '#fff', borderRadius: 15, paddingHorizontal: 17, height: 52, fontSize: 16 }, wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 6 }, chip: { backgroundColor: '#fff', borderRadius: 13, paddingHorizontal: 15, paddingVertical: 12 }, weekdayRow: { flexDirection: 'row', gap: 5, marginTop: 6 }, weekdayChip: { flex: 1, minWidth: 0, height: 44, backgroundColor: '#fff', borderRadius: 12, alignItems: 'center', justifyContent: 'center' }, chipOn: { backgroundColor: blue }, chipText: { color: '#555B71', fontWeight: '800' }, chipTextOn: { color: '#fff' },
  setting: { backgroundColor: '#fff', padding: 17, borderRadius: 17, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 18 }, settingTitle: { fontSize: 15, color: '#25293C', fontWeight: '800', marginBottom: 5 }, stepper: { flexDirection: 'row', alignItems: 'center' }, step: { fontSize: 25, color: blue, paddingHorizontal: 10 }, stepValue: { fontSize: 18, fontWeight: '900' }, note: { color: '#8A8FA2', textAlign: 'center', fontSize: 12, marginTop: 20, lineHeight: 20 }, delete: { alignItems: 'center', marginTop: 25 }, deleteText: { color: '#D34848', fontWeight: '800' },
  challenge: { flex: 1, justifyContent: 'center', paddingTop: 45 }, subtitle: { fontSize: 18, color: '#666D85', lineHeight: 28, marginTop: 15 }, progress: { backgroundColor: '#E8EBFF', borderRadius: 16, padding: 18, marginTop: 38 }, progressText: { color: blue, fontWeight: '900', textAlign: 'center' }, question: { fontSize: 26, fontWeight: '900', textAlign: 'center', color: '#171B32', marginTop: 50, marginBottom: 22 }, answer: { backgroundColor: '#fff', height: 72, borderRadius: 18, textAlign: 'center', fontSize: 30 }, error: { color: '#D34848', textAlign: 'center', minHeight: 25, marginTop: 15 },
});
