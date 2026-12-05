import { CASES } from '../src/core/catalog';
import { referenceDevParams, referenceLightParams, runPipeline } from '../src/core/pipeline';
import { generateRidges } from '../src/core/fingerprint';
import { otsuThreshold, RIDGE_GT_THRESHOLD } from '../src/core/score';

for (const idx of [1, 6, 18, 0, 10]) {
  const c = CASES[idx];
  const dev = referenceDevParams(c);
  const light = referenceLightParams(c);
  const p = runPipeline(c, dev, light);
  const rf = generateRidges(c.fingerprint);
  const th = otsuThreshold(p.photo.observed, rf.mask);
  let gtCore = 0, sigOnCore = 0, obsOnCore = 0, obsOnValley = 0, valleyN = 0;
  let sigMax = 0;
  for (let i = 0; i < 512 * 512; i++) {
    if (rf.mask[i] <= 0.5) continue;
    if (p.dev.sig[i] > sigMax) sigMax = p.dev.sig[i];
    if (rf.ridge[i] >= RIDGE_GT_THRESHOLD) {
      gtCore++;
      sigOnCore += p.dev.sig[i];
      obsOnCore += p.photo.observed[i];
    } else {
      obsOnValley += p.photo.observed[i];
      valleyN++;
    }
  }
  console.log(`\n${c.caseId} ${c.object.name} / ${c.fingerprint.name} age=${c.fingerprint.ageHours}h pow=${dev.powderId} mode=${light.mode} wl=${light.wavelength} filter=${light.filterId} ang=${light.angle}`);
  console.log(`  dev: strokes=${dev.strokes} pressure=${dev.pressure} applicator=${dev.applicator} traces=${p.dev.strokes.length} wear=${p.dev.wear.toFixed(2)} sigMax=${sigMax.toFixed(2)}`);
  console.log(`  GT core px=${gtCore}  meanSigOnCore=${(sigOnCore / gtCore).toFixed(3)}  meanObsOnCore=${(obsOnCore / gtCore).toFixed(3)}  meanObsValley=${(obsOnValley / valleyN).toFixed(4)}`);
  console.log(`  Otsu threshold=${th.toFixed(3)}  score=${JSON.stringify(p.score)}`);
  console.log(`  diag=${JSON.stringify(p.photo.diagnostics)} filterVec=${p.photo.filterVec.map((x) => x.toFixed(2)).join(',')}`);
}
