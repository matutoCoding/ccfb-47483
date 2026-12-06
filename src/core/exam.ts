// 考核出题与交卷排名逻辑。题目从 20 个测试组中按种子抽样，
// 每题绑定固定客体+指纹+推荐拍法；成绩由同一评分流水线给出，按平均分排名。

import type { ExamSession, ExamTask, RankEntry, ScoreResult } from './types';
import { CASES } from './catalog';
import { mulberry32, uid } from './rng';
import { idbPut, idbGetAll, STORE } from './db';

export function createExamSession(trainee: string, taskCount: number, seed?: number): ExamSession {
  const examSeed = seed ?? Math.floor(Math.random() * 0xffffffff);
  const rng = mulberry32(examSeed);
  const pool = CASES.slice();
  // Fisher-Yates 洗牌
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = pool.slice(0, Math.min(taskCount, pool.length));
  const tasks: ExamTask[] = picked.map((c, i) => ({
    id: uid('task'),
    index: i,
    specimenId: c.specimenId,
    fingerprintId: c.fingerprintId,
    targetMode: c.targetMode,
    done: false,
  }));
  return {
    id: uid('exam'),
    trainee: trainee.trim() || '学员',
    createdAt: Date.now(),
    tasks,
    status: 'ongoing',
  };
}

export async function saveExam(exam: ExamSession): Promise<void> {
  await idbPut(STORE.exams, exam);
}

export async function loadExams(): Promise<ExamSession[]> {
  const all = await idbGetAll<ExamSession>(STORE.exams);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function loadRanks(): Promise<RankEntry[]> {
  const all = await idbGetAll<RankEntry>(STORE.ranks);
  return all.sort((a, b) => b.avgClarity - a.avgClarity || a.finishedAt - b.finishedAt);
}

/** 记录某题成绩；全部完成则结算并写入排行榜 */
export async function submitTaskScore(
  exam: ExamSession, taskIndex: number, recordId: string, score: ScoreResult,
): Promise<{ exam: ExamSession; rank?: RankEntry }> {
  const task = exam.tasks[taskIndex];
  task.recordId = recordId;
  task.score = score;
  task.done = true;

  const allDone = exam.tasks.every((t) => t.done);
  let rank: RankEntry | undefined;
  if (allDone) {
    exam.status = 'finished';
    exam.finishedAt = Date.now();
    const scores = exam.tasks.map((t) => t.score?.clarity ?? 0);
    const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    exam.totalScore = scores.reduce((a, b) => a + b, 0);
    rank = {
      id: exam.id,
      trainee: exam.trainee,
      examId: exam.id,
      totalScore: exam.totalScore,
      avgClarity: avg,
      finishedAt: exam.finishedAt,
      taskCount: exam.tasks.length,
    };
    await idbPut(STORE.ranks, rank);
  }
  await saveExam(exam);
  return { exam, rank };
}

export function examProgress(exam: ExamSession): { done: number; total: number; avg: number | null } {
  const doneTasks = exam.tasks.filter((t) => t.done && t.score);
  const avg = doneTasks.length
    ? Math.round(doneTasks.reduce((s, t) => s + (t.score?.clarity ?? 0), 0) / doneTasks.length)
    : null;
  return { done: exam.tasks.filter((t) => t.done).length, total: exam.tasks.length, avg };
}
