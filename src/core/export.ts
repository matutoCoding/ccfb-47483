// 导出工具：全量 JSON（含训练记录/考核/操作日志）与操作日志 CSV。
import { exportAllData, getAllLogs, getAllRecords } from './db';
import { formatTime } from './rng';

function download(filename: string, content: string | Blob, mime: string): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export async function exportOperationsJSON(): Promise<void> {
  const data = await exportAllData();
  download(`指纹仿真-操作记录-${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json');
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function exportLogsCSV(): Promise<void> {
  const logs = await getAllLogs();
  const header = ['时间', '类别', '操作', '详情'];
  const lines = [header.join(',')];
  for (const l of logs) {
    lines.push([formatTime(l.ts), l.category, l.action, l.detail ?? ''].map(csvCell).join(','));
  }
  // 加 BOM 便于 Excel 识别中文
  download(`指纹仿真-操作日志-${stamp()}.csv`, '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
}

export async function exportRecordsCSV(): Promise<void> {
  const records = await getAllRecords();
  const header = ['保存时间', '学员', '案例', '客体', '指纹', '遗留时间', '粉种', '施加方式', '刷次', '压力', '刷角', '手法', '光法', '波长nm', '入射角', '方位角', '滤光片', '清晰度', '还原率', 'Dice', '精确率', '等级', '种子'];
  const lines = [header.join(',')];
  for (const r of records) {
    lines.push([
      formatTime(r.createdAt), r.trainee, r.caseId, r.objectName, r.fingerprintName, r.ageLabel,
      r.devParams.powderId, r.devParams.applicator, r.devParams.strokes, r.devParams.pressure,
      r.devParams.brushAngle, r.devParams.technique, r.lightParams.mode, r.lightParams.wavelength,
      r.lightParams.angle, r.lightParams.azimuth, r.lightParams.filterId,
      r.score.clarity, r.score.recovery, r.score.dice, r.score.precision, r.score.grade, r.seed,
    ].map(csvCell).join(','));
  }
  download(`指纹仿真-训练记录-${stamp()}.csv`, '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
}

/** 导出单条训练记录为 JSON（含参数与评分，不含图片以免过大） */
export function exportRecordJSON(record: unknown): void {
  download(`指纹训练记录-${stamp()}.json`, JSON.stringify(record, null, 2), 'application/json');
}
