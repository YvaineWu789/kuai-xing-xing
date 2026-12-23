export type Difficulty = '简单' | '普通' | '困难';
export type Alarm = {
  id: string; hour: number; minute: number; label: string; days: number[];
  enabled: boolean; vibrationOnly: boolean; sound: string; soundFile?: string; difficulty: Difficulty;
  questionCount: number; antiOversleep: boolean; notificationIds: string[];
};
export type Question = { text: string; answer: number };

export const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
export const QUIPS = [
  '你的床已经被判定为非法拘禁场所。',
  '醒醒，你不是来冬眠的。',
  '今天的你，先从离开被窝开始。',
  '闹钟已经起床了，就差你了。',
];

const rand = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;

export function makeQuestion(difficulty: Difficulty): Question {
  // Every question has three operators, and removing its parentheses changes the result.
  if (difficulty === '简单') {
    const b = rand(1, 9);
    const c = rand(1, b);
    const d = rand(1, 9);
    const addInside = Math.random() < 0.5;
    const a = addInside ? rand(b + c, b + c + 9) : rand(b, b + 9);
    return {
      text: `${a} − (${b} ${addInside ? '+' : '−'} ${c}) + ${d}`,
      answer: a - b + (addInside ? -c : c) + d,
    };
  }

  if (difficulty === '普通') {
    const a = rand(2, 20);
    const b = rand(2, 20);
    const c = rand(2, 6);
    const d = rand(1, Math.min(20, (a + b) * c - 1));
    return { text: `(${a} + ${b}) × ${c} − ${d}`, answer: (a + b) * c - d };
  }

  const a = rand(2, 9);
  const b = rand(5, 30);
  const c = rand(2, 30);
  const d = rand(1, Math.min(40, a * (b + c) - 1));
  return { text: `${a} × (${b} + ${c}) − ${d}`, answer: a * (b + c) - d };
}

export const formatTime = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
