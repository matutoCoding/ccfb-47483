// 核心确定性冒烟测试（Node 下经 esbuild 打包运行，不依赖 DOM/WebGL）：
// 1) 同一指纹几何两次生成逐字节一致；2) 同一显现参数粉末场逐像素一致；
// 3) 斗型纹相邻环不再粘连（纹线二值占比合理）；4) 参数种子稳定。
import { FINGERPRINTS, CASES, getSpecimen, referenceParams, developSeedFor } from '../src/core/catalog';
import { getRidgeGeometry, buildFingerprintField } from '../src/core/fingerprint';
import { simulateDevelop } from '../src/core/powder';
import { hashString } from '../src/core/rng';

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (cond) console.log(`  ✓ ${msg}`);
  else { console.error(`  ✗ ${msg}`); failures++; }
}

console.log('[1] 纹线几何确定性');
for (const fp of FINGERPRINTS.slice(0, 6)) {
  const g1 = getRidgeGeometry(fp);
  const g2 = getRidgeGeometry(fp);
  let same = true;
  for (let i = 0; i < g1.ridge.length; i++) if (g1.ridge[i] !== g2.ridge[i]) { same = false; break; }
  assert(same, `${fp.id} ${fp.pattern} 几何两次生成一致`);
  assert(g1.minutiae.length === 18, `${fp.id} 特征点数量=18（实际 ${g1.minutiae.length}）`);
}

console.log('[2] 斗型纹环间距（防粘连回归）');
for (const id of ['f-02', 'f-11', 'f-16', 'f-19']) {
  const fp = FINGERPRINTS.find((f) => f.id === id)!;
  const g = getRidgeGeometry(fp);
  const ratio = g.binary.reduce((s, v) => s + v, 0) / g.binary.length;
  assert(ratio > 0.02 && ratio < 0.22, `${id} 二值纹线占比 ${(ratio * 100).toFixed(1)}% 在合理区间`);
}

console.log('[3] 粉末仿真可复现');
const c = CASES[10]; // t-11 A4 + 荧光
const ref = referenceParams(c);
const fpDef = FINGERPRINTS.find((f) => f.id === c.fingerprintId)!;
const field = buildFingerprintField(fpDef);
const spec = getSpecimen(c.specimenId);
const r1 = simulateDevelop(field, spec, ref.develop);
const r2 = simulateDevelop(field, spec, ref.develop);
let powderSame = r1.powder.length === r2.powder.length;
for (let i = 0; i < r1.powder.length; i++) if (r1.powder[i] !== r2.powder[i]) { powderSame = false; break; }
assert(powderSame, '同参数粉末场逐像素一致');
assert(r1.checksum === r2.checksum, `校验和一致 (${r1.checksum.toString(16)})`);
assert(r1.stats.ridgeCoverage > 0.5, `标准参数纹线覆盖 ${(r1.stats.ridgeCoverage * 100).toFixed(0)}%`);

console.log('[4] 种子派生稳定性');
const seedA = developSeedFor(c.specimenId, c.fingerprintId, ref.develop);
const seedB = developSeedFor(c.specimenId, c.fingerprintId, { ...ref.develop });
assert(seedA === seedB, '相同参数派生种子相同');
const changed = developSeedFor(c.specimenId, c.fingerprintId, { ...ref.develop, brushPasses: 9 });
assert(changed !== seedA, '参数变化 => 种子变化');
assert(hashString('abc') === hashString('abc'), 'PRNG 哈希稳定');

if (failures > 0) {
  console.error(`\n核心冒烟测试失败 ${failures} 项`);
  process.exit(1);
}
console.log('\n核心冒烟测试全部通过');
