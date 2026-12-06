import { h, clear, sliderRow, toast, badge } from "/src/ui/dom.ts";
import {
  SPECIMENS,
  FINGERPRINTS,
  MATERIAL_LABEL,
  PATTERN_LABEL,
  POWDER_META,
  CASES,
  defaultDevelop,
  referenceParams,
  developSeedFor,
  FIELD_N
} from "/src/core/catalog.ts";
import { session } from "/src/core/session.ts?t=1796577788174";
import { composeDevelopImage, simulateDevelop } from "/src/core/powder.ts";
import { configFingerprint } from "/src/core/rng.ts";
const POWDER_ORDER = ["black", "magnetic", "fluorescent"];
function recommendDevelop() {
  const pair = CASES.find((c) => c.specimenId === session.specimenId && c.fingerprintId === session.fingerprintId);
  if (pair) return referenceParams(pair).develop;
  const spec = session.getSpecimen();
  const powder = POWDER_ORDER.reduce((a, b) => spec.powderAffinity[a] >= spec.powderAffinity[b] ? a : b);
  const p = defaultDevelop(powder);
  p.brushPasses = 5;
  p.brushPressure = spec.material === "paper" ? 0.45 : 0.55;
  p.powderLoad = spec.material === "paper" ? 0.5 : 0.6;
  p.coverage = 0.85;
  p.magneticMethod = "wand";
  p.seed = developSeedFor(session.specimenId, session.fingerprintId, p);
  return p;
}
export const developPage = {
  mount(root) {
    const examCtx = session.examContext;
    const examCase = examCtx ? CASES.find((c) => c.id === examCtx.caseId) : void 0;
    const stageCanvas = h("canvas", { class: "stage-canvas", attrs: { width: FIELD_N, height: FIELD_N } });
    const sctx = stageCanvas.getContext("2d");
    const cursor = h("div", { class: "brush-cursor" });
    const flash = h("div", { class: "flash" });
    const phaseText = h("span", { class: "phase-text", text: "设置参数后点击「开始刷显」" });
    const progressFill = h("div", { class: "progress-fill" });
    const hudPowder = h("span", { class: "hud-chip", text: POWDER_META[session.develop.powder].name });
    const hudMat = h("span", { class: "hud-chip" });
    const statCover = h("b", { text: "—" });
    const statPowder = h("b", { text: "—" });
    const statDust = h("b", { text: "—" });
    const statHint = h("p", { class: "panel-hint", text: "刷显后在此显示附着统计。" });
    const stage = h(
      "div",
      { class: "stage" },
      stageCanvas,
      h("div", { class: "stage-hud" }, hudMat, hudPowder),
      cursor,
      flash,
      h(
        "div",
        { class: "stage-bottom" },
        phaseText,
        h("div", { class: "progress-track" }, progressFill)
      )
    );
    function paintResult(result) {
      const img = composeDevelopImage(result, session.getSpecimen(), session.develop.seed);
      sctx.putImageData(img, 0, 0);
    }
    function updateStats(r) {
      statCover.textContent = `${Math.round(r.stats.ridgeCoverage * 100)}%`;
      statPowder.textContent = `${Math.round(r.stats.ridgePowderMean * 100)}%`;
      statDust.textContent = `${Math.round(r.stats.bgDustRatio * 100)}%`;
      if (r.stats.overBrush > 0.25) {
        statHint.textContent = `⚠ 过刷指数 ${Math.round(r.stats.overBrush * 100)}%：刷压/遍数偏高，纹线可能被磨断。`;
        statHint.style.color = "var(--warn)";
      } else if (r.stats.bgDustMean > 0.05) {
        statHint.textContent = `背景有一定底灰（均值 ${r.stats.bgDustMean.toFixed(3)}），可轻扫去浮粉或降低粉量。`;
        statHint.style.color = "var(--fg-muted)";
      } else {
        statHint.textContent = "粉末选择性良好：纹线着粉充分、背景干净。";
        statHint.style.color = "var(--good)";
      }
    }
    const cached = session.getCachedSim();
    if (cached && cached.result) {
      paintResult(cached.result);
      updateStats(cached.result);
      phaseText.textContent = "已载入上次刷显结果，可直接进入打光拍照";
    } else {
      const bare = session.createDevelopSim();
      paintResult(bare.finish());
    }
    const specSel = h("select", { class: "select", on: { change: () => {
      session.setSpecimenId(specSel.value);
      refreshSpecInfo();
      syncSeedText();
      markDirty();
    } } });
    for (const mat of ["glass", "plastic", "paper", "metal"]) {
      const og = h("optgroup", { attrs: { label: MATERIAL_LABEL[mat] } });
      for (const s of SPECIMENS.filter((x) => x.material === mat)) {
        og.append(h("option", { attrs: { value: s.id }, text: `${s.name}` }));
      }
      specSel.append(og);
    }
    specSel.value = session.specimenId;
    const fpSel = h("select", { class: "select", on: { change: () => {
      session.setFingerprintId(fpSel.value);
      ageSlider.set(session.getFpDef().ageHours);
      syncSeedText();
      markDirty();
    } } });
    for (const pat of ["loop", "whorl", "arch", "tented", "composite"]) {
      const og = h("optgroup", { attrs: { label: PATTERN_LABEL[pat] } });
      for (const f of FINGERPRINTS.filter((x) => x.pattern === pat)) {
        og.append(h("option", { attrs: { value: f.id }, text: f.name }));
      }
      fpSel.append(og);
    }
    fpSel.value = session.fingerprintId;
    function ageText(v) {
      return v < 24 ? `遗留 ${v} h` : `遗留 ${v}h（${(v / 24).toFixed(v % 24 === 0 ? 0 : 1)} 天）`;
    }
    const ageSlider = sliderRow("遗留时间", {
      min: 0,
      max: 336,
      step: 1,
      value: session.getFpDef().ageHours,
      format: (v) => ageText(v),
      onChange: (v) => {
        void session.setFingerprintAge(session.fingerprintId, v);
        syncSeedText();
        markDirty();
      }
    });
    const specInfo = h("div", { class: "panel", style: { padding: "12px 14px", background: "var(--panel-2)" } });
    function refreshSpecInfo() {
      clear(specInfo);
      const s = session.getSpecimen();
      hudMat.textContent = MATERIAL_LABEL[s.material];
      hudMat.className = `hud-chip badge ${s.material}`;
      specInfo.append(
        h(
          "div",
          { class: "flex between align-center" },
          h("b", { style: { fontSize: "13.5px" }, text: s.name }),
          badge(MATERIAL_LABEL[s.material], s.material)
        ),
        h("p", { class: "panel-hint", style: { fontSize: "12.5px", margin: "6px 0 10px" }, text: s.note }),
        h(
          "div",
          { class: "affinity-mini", style: { gap: "10px" } },
          ...POWDER_ORDER.map((p) => h(
            "span",
            { class: "am", dataset: { p }, style: { flex: "1" }, title: POWDER_META[p].name },
            h("i", { style: { width: "100%", height: "5px" } }, h("b", {
              style: { width: `${Math.round(s.powderAffinity[p] * 100)}%`, background: p === "fluorescent" ? "#a3e635" : p === "magnetic" ? "#b8c4d4" : "#8b98a8" }
            })),
            `${POWDER_META[p].short} ${Math.round(s.powderAffinity[p] * 100)}%`
          ))
        )
      );
    }
    refreshSpecInfo();
    const powderCards = {};
    const powderWrap = h("div", { class: "powder-cards" });
    for (const p of POWDER_ORDER) {
      const meta = POWDER_META[p];
      const dotColor = p === "fluorescent" ? "radial-gradient(circle at 35% 30%, #e6f5b0, #9cc23a)" : p === "magnetic" ? "radial-gradient(circle at 35% 30%, #8b95a5, #2c313a)" : "radial-gradient(circle at 35% 30%, #555a64, #0c0d10)";
      const card = h(
        "div",
        {
          class: `powder-card ${session.develop.powder === p ? "selected" : ""}`,
          on: { click: () => selectPowder(p) }
        },
        h("span", { class: "powder-dot", style: { background: dotColor } }),
        h(
          "div",
          { style: { minWidth: "0" } },
          h("div", { class: "pc-name" }, meta.name, badge(p === "fluorescent" ? "紫外/蓝光激发" : p === "magnetic" ? "含铁粉" : "碳黑", p === "fluorescent" ? "uv" : "")),
          h("div", { class: "pc-desc", text: meta.desc })
        )
      );
      powderCards[p] = card;
      powderWrap.append(card);
    }
    const methodRow = h("div", { class: "field" });
    const methodSelect = h("select", { class: "select", on: { change: () => {
      session.patchDevelop({ magneticMethod: methodSelect.value });
      markDirty();
    } } });
    methodSelect.append(
      h("option", { attrs: { value: "wand" }, text: "磁棒悬扫（推荐：粉束柔软、不伤纹线、背景干净）" }),
      h("option", { attrs: { value: "brush" }, text: "普通刷扫（机械接触，底灰较多）" })
    );
    methodSelect.value = session.develop.magneticMethod;
    methodRow.append(h("label", { class: "field-label", text: "磁性粉施粉方式" }), methodSelect);
    methodRow.classList.toggle("hidden", session.develop.powder !== "magnetic");
    function selectPowder(p) {
      session.patchDevelop({ powder: p }, `选择粉末：${POWDER_META[p].name}`);
      for (const k of POWDER_ORDER) powderCards[k].classList.toggle("selected", k === p);
      hudPowder.textContent = POWDER_META[p].name;
      methodRow.classList.toggle("hidden", p !== "magnetic");
      if (p === "magnetic") session.patchDevelop({ magneticMethod: "wand" });
      syncSeedText();
      markDirty();
    }
    const passesSlider = sliderRow("刷显遍数", { min: 1, max: 10, step: 1, value: session.develop.brushPasses, unit: " 遍", onChange: (v) => {
      session.patchDevelop({ brushPasses: v });
      syncSeedText();
      markDirty();
    } });
    const pressureSlider = sliderRow("刷压", { min: 0.1, max: 1, step: 0.01, value: session.develop.brushPressure, format: (v) => `${Math.round(v * 100)}%`, onChange: (v) => {
      session.patchDevelop({ brushPressure: v });
      syncSeedText();
      markDirty();
    } });
    const coverageSlider = sliderRow("扫过覆盖", { min: 0.2, max: 1, step: 0.01, value: session.develop.coverage, format: (v) => `${Math.round(v * 100)}%`, onChange: (v) => {
      session.patchDevelop({ coverage: v });
      syncSeedText();
      markDirty();
    } });
    const loadSlider = sliderRow("粉末用量", { min: 0.1, max: 1, step: 0.01, value: session.develop.powderLoad, format: (v) => `${Math.round(v * 100)}%`, onChange: (v) => {
      session.patchDevelop({ powderLoad: v });
      syncSeedText();
      markDirty();
    } });
    const seedText = h("span", { class: "mono", text: "" });
    const dirtyDot = h("span", { class: "badge warn hidden", text: "参数已修改，需重新刷显" });
    function syncSeedText() {
      const fpDef = session.getFpDef();
      const fp = configFingerprint(session.specimenId, session.fingerprintId, fpDef.ageHours, session.develop);
      seedText.textContent = `参数指纹 #${fp} · 仿真种子 ${session.develop.seed.toString(16).padStart(8, "0")}`;
    }
    syncSeedText();
    function markDirty() {
      dirtyDot.classList.remove("hidden");
    }
    let running = false;
    let cancelled = false;
    let rafId = 0;
    const runBtn = h("button", { class: "btn btn-primary btn-block", style: { padding: "13px", fontSize: "15px" }, text: "🖌️ 开始刷显（逐遍模拟）" });
    const recommendBtn = h("button", { class: "btn btn-ghost", text: "✨ 填入推荐参数" });
    const verifyBtn = h("button", { class: "btn btn-ghost", text: "🔁 复现校验" });
    const nextBtn = h("button", { class: "btn btn-cyan btn-block", style: { padding: "12px" }, text: "下一步：打光拍照 →" });
    const controlsFieldset = h(
      "fieldset",
      { style: { border: "none", margin: "0", padding: "0", minWidth: "0" } },
      h(
        "div",
        { class: "field" },
        h("label", { class: "field-label", text: "① 选择客体" }),
        specSel
      ),
      h(
        "div",
        { class: "field" },
        h("label", { class: "field-label", text: "② 选择指纹" }),
        fpSel
      ),
      ageSlider.el,
      specInfo,
      h(
        "div",
        { class: "field", style: { marginTop: "14px" } },
        h("label", { class: "field-label", text: "③ 选择粉末" }),
        powderWrap
      ),
      methodRow,
      h(
        "div",
        { class: "field", style: { marginTop: "14px" } },
        h("label", { class: "field-label", text: "④ 刷显手法参数" }),
        passesSlider.el,
        pressureSlider.el,
        coverageSlider.el,
        loadSlider.el
      )
    );
    function syncControlsFromParams(p) {
      for (const k of POWDER_ORDER) powderCards[k].classList.toggle("selected", k === p.powder);
      hudPowder.textContent = POWDER_META[p.powder].name;
      methodRow.classList.toggle("hidden", p.powder !== "magnetic");
      methodSelect.value = p.magneticMethod;
      passesSlider.set(p.brushPasses);
      pressureSlider.set(p.brushPressure);
      coverageSlider.set(p.coverage);
      loadSlider.set(p.powderLoad);
      syncSeedText();
    }
    function wait(ms) {
      return new Promise((res) => setTimeout(res, ms));
    }
    function animateCursor(path, duration) {
      if (!path || path.pts.length < 2) return wait(duration * 0.5);
      cursor.style.display = "block";
      const rect = stage.getBoundingClientRect();
      const diam = Math.max(34, Math.min(120, path.halfWidth * 2 * rect.width * 1.15));
      cursor.style.width = `${diam}px`;
      cursor.style.height = `${diam}px`;
      cursor.style.margin = "0";
      cursor.style.transform = "translate(-50%, -50%)";
      const t0 = performance.now();
      return new Promise((resolve) => {
        const step = (now) => {
          if (cancelled) {
            cursor.style.display = "none";
            resolve();
            return;
          }
          const t = Math.min(1, (now - t0) / duration);
          const f = t * (path.pts.length - 1);
          const i = Math.min(path.pts.length - 2, Math.floor(f));
          const lt = f - i;
          const [x0, y0] = path.pts[i];
          const [x1, y1] = path.pts[i + 1];
          const x = (x0 + (x1 - x0) * lt) * rect.width;
          const y = (y0 + (y1 - y0) * lt) * rect.height;
          cursor.style.left = `${x}px`;
          cursor.style.top = `${y}px`;
          if (t < 1) rafId = requestAnimationFrame(step);
          else {
            cursor.style.display = "none";
            resolve();
          }
        };
        rafId = requestAnimationFrame(step);
      });
    }
    async function runAnimation() {
      if (running) return;
      running = true;
      runBtn.disabled = true;
      controlsFieldset.disabled = true;
      dirtyDot.classList.add("hidden");
      cancelled = false;
      session.refreshDevelopSeed();
      const sim = session.createDevelopSim();
      const passes = session.develop.brushPasses;
      progressFill.style.width = "4%";
      phaseText.textContent = "开始刷显…";
      paintResult(sim.finish());
      try {
        for (let p = 0; p < passes; p++) {
          if (cancelled) return;
          phaseText.textContent = `第 ${p + 1}/${passes} 遍刷显 · 粉末选择性附着于纹线`;
          sim.applyPass(p);
          const snap = sim.finish();
          paintResult(snap);
          updateStats(snap);
          progressFill.style.width = `${Math.round((p + 1) / passes * 100)}%`;
          const paths = sim.pathsByPass[p] ?? [];
          await animateCursor(paths[0], 380);
          if (cancelled) return;
          await wait(60);
        }
        const result = sim.finish();
        session.setSimFromSimulator(sim, result);
        session.logStep(
          "develop",
          `刷显完成：${POWDER_META[session.develop.powder].name}，${passes} 遍，刷压 ${Math.round(session.develop.brushPressure * 100)}%，粉量 ${Math.round(session.develop.powderLoad * 100)}%`
        );
        phaseText.textContent = `✓ 刷显完成（参数指纹 ${configFingerprint(session.specimenId, session.fingerprintId, session.getFpDef().ageHours, session.develop).slice(0, 8)}）`;
        toast("刷显完成，可进入打光拍照", "success");
      } finally {
        running = false;
        runBtn.disabled = false;
        controlsFieldset.disabled = false;
        cursor.style.display = "none";
      }
    }
    runBtn.addEventListener("click", () => void runAnimation());
    recommendBtn.addEventListener("click", () => {
      const p = recommendDevelop();
      session.applyDevelopParams(p, "填入推荐参数");
      syncControlsFromParams(p);
      toast("已按当前客体/指纹填入推荐粉末与手法", "success");
      void runAnimation();
    });
    verifyBtn.addEventListener("click", () => {
      const cached2 = session.getSimulation();
      const fresh = simulateDevelop(cached2.field, session.getSpecimen(), session.develop);
      if (fresh.checksum === cached2.result.checksum && fresh.powder.length === cached2.result.powder.length) {
        toast(`复现一致：同参数粉末场校验和 ${fresh.checksum.toString(16).padStart(8, "0")}`, "success", 3600);
        session.logStep("develop", `复现校验通过（checksum ${fresh.checksum.toString(16)}）`);
      } else {
        toast("复现校验不一致，请检查种子逻辑", "error");
      }
    });
    nextBtn.addEventListener("click", () => {
      session.logStep("light", "进入打光拍照页");
      location.hash = "#/lighting";
    });
    if (examCtx) {
      specSel.value = session.specimenId;
      fpSel.value = session.fingerprintId;
      specSel.disabled = true;
      fpSel.disabled = true;
      ageSlider.input.disabled = true;
      ageSlider.el.classList.add("is-disabled");
    }
    const examBanner = examCase ? h(
      "div",
      { class: "flag-banner exam" },
      h("span", { class: "fb-ico", text: "📝" }),
      h(
        "div",
        { style: { flex: "1" } },
        h("b", { text: `考核任务 ${String(examCtx.taskIndex + 1).padStart(2, "0")} · ${examCase.title}` }),
        h("div", { text: examCase.scenario, style: { marginTop: "2px" } })
      ),
      h("button", { class: "btn btn-sm btn-ghost", on: { click: () => {
        location.hash = "#/exam";
      } }, text: "任务列表" })
    ) : h("div");
    root.append(
      h(
        "div",
        { class: "page-head" },
        h(
          "div",
          {},
          h("h1", {}, "🖌️ 潜在指纹显现工作台"),
          h("p", { class: "sub", text: "选择客体与指纹（可设遗留时间），选择粉末与刷显手法后开始刷显。粉末附着、背景滞留、刷扫清理与过刷磨损均由确定性仿真计算；同一组参数生成逐像素相同的显现结果（见参数指纹与复现校验）。" })
        )
      ),
      examBanner,
      h(
        "div",
        { class: "grid-2" },
        h(
          "div",
          {},
          h(
            "section",
            { class: "panel" },
            h("div", { class: "panel-title" }, h("span", { class: "step-no", text: "1" }), "检材与显现参数", dirtyDot),
            controlsFieldset,
            h("div", { class: "mt-16" }, seedText)
          ),
          h(
            "section",
            { class: "panel" },
            h("div", { class: "panel-title" }, h("span", { class: "step-no", text: "2" }), "执行刷显"),
            h("div", { class: "btn-row" }, runBtn),
            h("div", { class: "btn-row mt-10" }, recommendBtn, verifyBtn),
            h("div", { class: "mt-16" }, nextBtn)
          )
        ),
        h(
          "div",
          {},
          h(
            "section",
            { class: "panel stage-card" },
            h("div", { class: "panel-title" }, "显现效果（粉末场实时合成预览）"),
            stage,
            h(
              "div",
              { class: "stat-chips" },
              h("div", { class: "stat-chip" }, statCover, h("span", { text: "纹线有效覆盖" })),
              h("div", { class: "stat-chip" }, statPowder, h("span", { text: "纹线着粉密度" })),
              h("div", { class: "stat-chip" }, statDust, h("span", { text: "背景底灰指数" }))
            ),
            statHint,
            h("p", { class: "panel-hint" }, "提示：黑粉/磁粉在可见光下呈深色纹线；荧光粉的发光着色在「打光拍照」页的紫外/蓝光激发与滤光片下呈现。")
          )
        )
      )
    );
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      running = false;
    };
  }
};

//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJzb3VyY2VzIjpbImRldmVsb3AudHMiXSwic291cmNlc0NvbnRlbnQiOlsiLy8g5pi+546w6aG177ya6YCJ5a6i5L2TL+aMh+e6uS/pgZfnlZnml7bpl7QgLT4g6YCJ57KJ5pyr5LiO5Yi35pi+5omL5rOVIC0+IOmAkOmBjeWIt+aYvuWKqOeUuyAtPiDnoa7lrprmgKfnsonmnKvlnLrpooTop4jjgIJcbi8vIOaJgOacieWPguaVsOi/m+WFpSBzZXNzaW9u77yM55Sf5oiQ5Y+v5aSN546w55qEIFBvd2RlclJlc3VsdO+8jOS+m+aJk+WFieaLjeeFp+mhtSBXZWJHTCDmuLLmn5PjgIJcblxuaW1wb3J0IHsgaCwgY2xlYXIsIHNsaWRlclJvdywgdG9hc3QsIGJhZGdlIH0gZnJvbSAnLi4vZG9tJztcbmltcG9ydCB0eXBlIHsgU2xpZGVyUm93IH0gZnJvbSAnLi4vZG9tJztcbmltcG9ydCB0eXBlIHsgUGFnZU1vZHVsZSB9IGZyb20gJy4uLy4uL21haW4nO1xuaW1wb3J0IHtcbiAgU1BFQ0lNRU5TLCBGSU5HRVJQUklOVFMsIE1BVEVSSUFMX0xBQkVMLCBQQVRURVJOX0xBQkVMLCBQT1dERVJfTUVUQSwgQ0FTRVMsXG4gIGRlZmF1bHREZXZlbG9wLCByZWZlcmVuY2VQYXJhbXMsIGRldmVsb3BTZWVkRm9yLCBGSUVMRF9OLFxufSBmcm9tICcuLi8uLi9jb3JlL2NhdGFsb2cnO1xuaW1wb3J0IHR5cGUgeyBQb3dkZXJLaW5kLCBEZXZlbG9wUGFyYW1zIH0gZnJvbSAnLi4vLi4vY29yZS90eXBlcyc7XG5pbXBvcnQgeyBzZXNzaW9uIH0gZnJvbSAnLi4vLi4vY29yZS9zZXNzaW9uJztcbmltcG9ydCB7IERldmVsb3BTaW0sIGNvbXBvc2VEZXZlbG9wSW1hZ2UsIHNpbXVsYXRlRGV2ZWxvcCB9IGZyb20gJy4uLy4uL2NvcmUvcG93ZGVyJztcbmltcG9ydCB0eXBlIHsgUG93ZGVyUmVzdWx0LCBTdHJva2VQYXRoIH0gZnJvbSAnLi4vLi4vY29yZS9wb3dkZXInO1xuaW1wb3J0IHsgY29uZmlnRmluZ2VycHJpbnQgfSBmcm9tICcuLi8uLi9jb3JlL3JuZyc7XG5cbmNvbnN0IFBPV0RFUl9PUkRFUjogUG93ZGVyS2luZFtdID0gWydibGFjaycsICdtYWduZXRpYycsICdmbHVvcmVzY2VudCddO1xuXG5mdW5jdGlvbiByZWNvbW1lbmREZXZlbG9wKCk6IERldmVsb3BQYXJhbXMge1xuICBjb25zdCBwYWlyID0gQ0FTRVMuZmluZCgoYykgPT4gYy5zcGVjaW1lbklkID09PSBzZXNzaW9uLnNwZWNpbWVuSWQgJiYgYy5maW5nZXJwcmludElkID09PSBzZXNzaW9uLmZpbmdlcnByaW50SWQpO1xuICBpZiAocGFpcikgcmV0dXJuIHJlZmVyZW5jZVBhcmFtcyhwYWlyKS5kZXZlbG9wO1xuICBjb25zdCBzcGVjID0gc2Vzc2lvbi5nZXRTcGVjaW1lbigpO1xuICBjb25zdCBwb3dkZXIgPSBQT1dERVJfT1JERVIucmVkdWNlKChhLCBiKSA9PiAoc3BlYy5wb3dkZXJBZmZpbml0eVthXSA+PSBzcGVjLnBvd2RlckFmZmluaXR5W2JdID8gYSA6IGIpKTtcbiAgY29uc3QgcCA9IGRlZmF1bHREZXZlbG9wKHBvd2Rlcik7XG4gIHAuYnJ1c2hQYXNzZXMgPSA1O1xuICBwLmJydXNoUHJlc3N1cmUgPSBzcGVjLm1hdGVyaWFsID09PSAncGFwZXInID8gMC40NSA6IDAuNTU7XG4gIHAucG93ZGVyTG9hZCA9IHNwZWMubWF0ZXJpYWwgPT09ICdwYXBlcicgPyAwLjUgOiAwLjY7XG4gIHAuY292ZXJhZ2UgPSAwLjg1O1xuICBwLm1hZ25ldGljTWV0aG9kID0gJ3dhbmQnO1xuICBwLnNlZWQgPSBkZXZlbG9wU2VlZEZvcihzZXNzaW9uLnNwZWNpbWVuSWQsIHNlc3Npb24uZmluZ2VycHJpbnRJZCwgcCk7XG4gIHJldHVybiBwO1xufVxuXG5leHBvcnQgY29uc3QgZGV2ZWxvcFBhZ2U6IFBhZ2VNb2R1bGUgPSB7XG4gIG1vdW50KHJvb3QpIHtcbiAgICBjb25zdCBleGFtQ3R4ID0gc2Vzc2lvbi5leGFtQ29udGV4dDtcbiAgICBjb25zdCBleGFtQ2FzZSA9IGV4YW1DdHggPyBDQVNFUy5maW5kKChjKSA9PiBjLmlkID09PSBleGFtQ3R4LmNhc2VJZCkgOiB1bmRlZmluZWQ7XG5cbiAgICAvLyAtLS0tLS0tLS0tIOiInuWPsCAtLS0tLS0tLS0tXG4gICAgY29uc3Qgc3RhZ2VDYW52YXMgPSBoKCdjYW52YXMnLCB7IGNsYXNzOiAnc3RhZ2UtY2FudmFzJywgYXR0cnM6IHsgd2lkdGg6IEZJRUxEX04sIGhlaWdodDogRklFTERfTiB9IH0pIGFzIEhUTUxDYW52YXNFbGVtZW50O1xuICAgIGNvbnN0IHNjdHggPSBzdGFnZUNhbnZhcy5nZXRDb250ZXh0KCcyZCcpITtcbiAgICBjb25zdCBjdXJzb3IgPSBoKCdkaXYnLCB7IGNsYXNzOiAnYnJ1c2gtY3Vyc29yJyB9KTtcbiAgICBjb25zdCBmbGFzaCA9IGgoJ2RpdicsIHsgY2xhc3M6ICdmbGFzaCcgfSk7XG4gICAgY29uc3QgcGhhc2VUZXh0ID0gaCgnc3BhbicsIHsgY2xhc3M6ICdwaGFzZS10ZXh0JywgdGV4dDogJ+iuvue9ruWPguaVsOWQjueCueWHu+OAjOW8gOWni+WIt+aYvuOAjScgfSk7XG4gICAgY29uc3QgcHJvZ3Jlc3NGaWxsID0gaCgnZGl2JywgeyBjbGFzczogJ3Byb2dyZXNzLWZpbGwnIH0pO1xuICAgIGNvbnN0IGh1ZFBvd2RlciA9IGgoJ3NwYW4nLCB7IGNsYXNzOiAnaHVkLWNoaXAnLCB0ZXh0OiBQT1dERVJfTUVUQVtzZXNzaW9uLmRldmVsb3AucG93ZGVyXS5uYW1lIH0pO1xuICAgIGNvbnN0IGh1ZE1hdCA9IGgoJ3NwYW4nLCB7IGNsYXNzOiAnaHVkLWNoaXAnIH0pO1xuXG4gICAgY29uc3Qgc3RhdENvdmVyID0gaCgnYicsIHsgdGV4dDogJ+KAlCcgfSk7XG4gICAgY29uc3Qgc3RhdFBvd2RlciA9IGgoJ2InLCB7IHRleHQ6ICfigJQnIH0pO1xuICAgIGNvbnN0IHN0YXREdXN0ID0gaCgnYicsIHsgdGV4dDogJ+KAlCcgfSk7XG4gICAgY29uc3Qgc3RhdEhpbnQgPSBoKCdwJywgeyBjbGFzczogJ3BhbmVsLWhpbnQnLCB0ZXh0OiAn5Yi35pi+5ZCO5Zyo5q2k5pi+56S66ZmE552A57uf6K6h44CCJyB9KTtcblxuICAgIGNvbnN0IHN0YWdlID0gaCgnZGl2JywgeyBjbGFzczogJ3N0YWdlJyB9LFxuICAgICAgc3RhZ2VDYW52YXMsXG4gICAgICBoKCdkaXYnLCB7IGNsYXNzOiAnc3RhZ2UtaHVkJyB9LCBodWRNYXQsIGh1ZFBvd2RlciksXG4gICAgICBjdXJzb3IsIGZsYXNoLFxuICAgICAgaCgnZGl2JywgeyBjbGFzczogJ3N0YWdlLWJvdHRvbScgfSxcbiAgICAgICAgcGhhc2VUZXh0LFxuICAgICAgICBoKCdkaXYnLCB7IGNsYXNzOiAncHJvZ3Jlc3MtdHJhY2snIH0sIHByb2dyZXNzRmlsbCksXG4gICAgICApLFxuICAgICk7XG5cbiAgICBmdW5jdGlvbiBwYWludFJlc3VsdChyZXN1bHQ6IFBvd2RlclJlc3VsdCk6IHZvaWQge1xuICAgICAgY29uc3QgaW1nID0gY29tcG9zZURldmVsb3BJbWFnZShyZXN1bHQsIHNlc3Npb24uZ2V0U3BlY2ltZW4oKSwgc2Vzc2lvbi5kZXZlbG9wLnNlZWQpO1xuICAgICAgc2N0eC5wdXRJbWFnZURhdGEoaW1nLCAwLCAwKTtcbiAgICB9XG5cbiAgICBmdW5jdGlvbiB1cGRhdGVTdGF0cyhyOiBQb3dkZXJSZXN1bHQpOiB2b2lkIHtcbiAgICAgIHN0YXRDb3Zlci50ZXh0Q29udGVudCA9IGAke01hdGgucm91bmQoci5zdGF0cy5yaWRnZUNvdmVyYWdlICogMTAwKX0lYDtcbiAgICAgIHN0YXRQb3dkZXIudGV4dENvbnRlbnQgPSBgJHtNYXRoLnJvdW5kKHIuc3RhdHMucmlkZ2VQb3dkZXJNZWFuICogMTAwKX0lYDtcbiAgICAgIHN0YXREdXN0LnRleHRDb250ZW50ID0gYCR7TWF0aC5yb3VuZChyLnN0YXRzLmJnRHVzdFJhdGlvICogMTAwKX0lYDtcbiAgICAgIGlmIChyLnN0YXRzLm92ZXJCcnVzaCA+IDAuMjUpIHtcbiAgICAgICAgc3RhdEhpbnQudGV4dENvbnRlbnQgPSBg4pqgIOi/h+WIt+aMh+aVsCAke01hdGgucm91bmQoci5zdGF0cy5vdmVyQnJ1c2ggKiAxMDApfSXvvJrliLfljosv6YGN5pWw5YGP6auY77yM57q557q/5Y+v6IO96KKr56Oo5pat44CCYDtcbiAgICAgICAgc3RhdEhpbnQuc3R5bGUuY29sb3IgPSAndmFyKC0td2FybiknO1xuICAgICAgfSBlbHNlIGlmIChyLnN0YXRzLmJnRHVzdE1lYW4gPiAwLjA1KSB7XG4gICAgICAgIHN0YXRIaW50LnRleHRDb250ZW50ID0gYOiDjOaZr+acieS4gOWumuW6leeBsO+8iOWdh+WAvCAke3Iuc3RhdHMuYmdEdXN0TWVhbi50b0ZpeGVkKDMpfe+8ie+8jOWPr+i9u+aJq+WOu+a1rueyieaIlumZjeS9jueyiemHj+OAgmA7XG4gICAgICAgIHN0YXRIaW50LnN0eWxlLmNvbG9yID0gJ3ZhcigtLWZnLW11dGVkKSc7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBzdGF0SGludC50ZXh0Q29udGVudCA9ICfnsonmnKvpgInmi6nmgKfoia/lpb3vvJrnurnnur/nnYDnsonlhYXliIbjgIHog4zmma/lubLlh4DjgIInO1xuICAgICAgICBzdGF0SGludC5zdHlsZS5jb2xvciA9ICd2YXIoLS1nb29kKSc7XG4gICAgICB9XG4gICAgfVxuXG4gICAgLy8g5Yid5aeL55S76Z2i77ya5bey5pyJ57yT5a2Y5YiZ5oGi5aSN77yM5ZCm5YiZ57uY5Yi26KO45a6i5L2TXG4gICAgY29uc3QgY2FjaGVkID0gc2Vzc2lvbi5nZXRDYWNoZWRTaW0oKTtcbiAgICBpZiAoY2FjaGVkICYmIGNhY2hlZC5yZXN1bHQpIHtcbiAgICAgIHBhaW50UmVzdWx0KGNhY2hlZC5yZXN1bHQpO1xuICAgICAgdXBkYXRlU3RhdHMoY2FjaGVkLnJlc3VsdCk7XG4gICAgICBwaGFzZVRleHQudGV4dENvbnRlbnQgPSAn5bey6L295YWl5LiK5qyh5Yi35pi+57uT5p6c77yM5Y+v55u05o6l6L+b5YWl5omT5YWJ5ouN54WnJztcbiAgICB9IGVsc2Uge1xuICAgICAgY29uc3QgYmFyZSA9IHNlc3Npb24uY3JlYXRlRGV2ZWxvcFNpbSgpO1xuICAgICAgcGFpbnRSZXN1bHQoYmFyZS5maW5pc2goKSk7XG4gICAgfVxuXG4gICAgLy8gLS0tLS0tLS0tLSDlt6bkvqfmjqfku7YgLS0tLS0tLS0tLVxuICAgIGNvbnN0IHNwZWNTZWwgPSBoKCdzZWxlY3QnLCB7IGNsYXNzOiAnc2VsZWN0Jywgb246IHsgY2hhbmdlOiAoKSA9PiB7XG4gICAgICBzZXNzaW9uLnNldFNwZWNpbWVuSWQoc3BlY1NlbC52YWx1ZSk7XG4gICAgICByZWZyZXNoU3BlY0luZm8oKTtcbiAgICAgIHN5bmNTZWVkVGV4dCgpO1xuICAgICAgbWFya0RpcnR5KCk7XG4gICAgfSB9IH0pIGFzIEhUTUxTZWxlY3RFbGVtZW50O1xuICAgIGZvciAoY29uc3QgbWF0IG9mIFsnZ2xhc3MnLCAncGxhc3RpYycsICdwYXBlcicsICdtZXRhbCddIGFzIGNvbnN0KSB7XG4gICAgICBjb25zdCBvZyA9IGgoJ29wdGdyb3VwJywgeyBhdHRyczogeyBsYWJlbDogTUFURVJJQUxfTEFCRUxbbWF0XSB9IH0pO1xuICAgICAgZm9yIChjb25zdCBzIG9mIFNQRUNJTUVOUy5maWx0ZXIoKHgpID0+IHgubWF0ZXJpYWwgPT09IG1hdCkpIHtcbiAgICAgICAgb2cuYXBwZW5kKGgoJ29wdGlvbicsIHsgYXR0cnM6IHsgdmFsdWU6IHMuaWQgfSwgdGV4dDogYCR7cy5uYW1lfWAgfSkpO1xuICAgICAgfVxuICAgICAgc3BlY1NlbC5hcHBlbmQob2cpO1xuICAgIH1cbiAgICBzcGVjU2VsLnZhbHVlID0gc2Vzc2lvbi5zcGVjaW1lbklkO1xuXG4gICAgY29uc3QgZnBTZWwgPSBoKCdzZWxlY3QnLCB7IGNsYXNzOiAnc2VsZWN0Jywgb246IHsgY2hhbmdlOiAoKSA9PiB7XG4gICAgICBzZXNzaW9uLnNldEZpbmdlcnByaW50SWQoZnBTZWwudmFsdWUpO1xuICAgICAgYWdlU2xpZGVyLnNldChzZXNzaW9uLmdldEZwRGVmKCkuYWdlSG91cnMpO1xuICAgICAgc3luY1NlZWRUZXh0KCk7XG4gICAgICBtYXJrRGlydHkoKTtcbiAgICB9IH0gfSkgYXMgSFRNTFNlbGVjdEVsZW1lbnQ7XG4gICAgZm9yIChjb25zdCBwYXQgb2YgWydsb29wJywgJ3dob3JsJywgJ2FyY2gnLCAndGVudGVkJywgJ2NvbXBvc2l0ZSddIGFzIGNvbnN0KSB7XG4gICAgICBjb25zdCBvZyA9IGgoJ29wdGdyb3VwJywgeyBhdHRyczogeyBsYWJlbDogUEFUVEVSTl9MQUJFTFtwYXRdIH0gfSk7XG4gICAgICBmb3IgKGNvbnN0IGYgb2YgRklOR0VSUFJJTlRTLmZpbHRlcigoeCkgPT4geC5wYXR0ZXJuID09PSBwYXQpKSB7XG4gICAgICAgIG9nLmFwcGVuZChoKCdvcHRpb24nLCB7IGF0dHJzOiB7IHZhbHVlOiBmLmlkIH0sIHRleHQ6IGYubmFtZSB9KSk7XG4gICAgICB9XG4gICAgICBmcFNlbC5hcHBlbmQob2cpO1xuICAgIH1cbiAgICBmcFNlbC52YWx1ZSA9IHNlc3Npb24uZmluZ2VycHJpbnRJZDtcblxuICAgIGZ1bmN0aW9uIGFnZVRleHQodjogbnVtYmVyKTogc3RyaW5nIHtcbiAgICAgIHJldHVybiB2IDwgMjQgPyBg6YGX55WZICR7dn0gaGAgOiBg6YGX55WZICR7dn1o77yIJHsodiAvIDI0KS50b0ZpeGVkKHYgJSAyNCA9PT0gMCA/IDAgOiAxKX0g5aSp77yJYDtcbiAgICB9XG4gICAgY29uc3QgYWdlU2xpZGVyID0gc2xpZGVyUm93KCfpgZfnlZnml7bpl7QnLCB7XG4gICAgICBtaW46IDAsIG1heDogMzM2LCBzdGVwOiAxLCB2YWx1ZTogc2Vzc2lvbi5nZXRGcERlZigpLmFnZUhvdXJzLFxuICAgICAgZm9ybWF0OiAodikgPT4gYWdlVGV4dCh2KSxcbiAgICAgIG9uQ2hhbmdlOiAodikgPT4ge1xuICAgICAgICB2b2lkIHNlc3Npb24uc2V0RmluZ2VycHJpbnRBZ2Uoc2Vzc2lvbi5maW5nZXJwcmludElkLCB2KTtcbiAgICAgICAgc3luY1NlZWRUZXh0KCk7XG4gICAgICAgIG1hcmtEaXJ0eSgpO1xuICAgICAgfSxcbiAgICB9KTtcblxuICAgIGNvbnN0IHNwZWNJbmZvID0gaCgnZGl2JywgeyBjbGFzczogJ3BhbmVsJywgc3R5bGU6IHsgcGFkZGluZzogJzEycHggMTRweCcsIGJhY2tncm91bmQ6ICd2YXIoLS1wYW5lbC0yKScgfSB9KTtcbiAgICBmdW5jdGlvbiByZWZyZXNoU3BlY0luZm8oKTogdm9pZCB7XG4gICAgICBjbGVhcihzcGVjSW5mbyk7XG4gICAgICBjb25zdCBzID0gc2Vzc2lvbi5nZXRTcGVjaW1lbigpO1xuICAgICAgaHVkTWF0LnRleHRDb250ZW50ID0gTUFURVJJQUxfTEFCRUxbcy5tYXRlcmlhbF07XG4gICAgICBodWRNYXQuY2xhc3NOYW1lID0gYGh1ZC1jaGlwIGJhZGdlICR7cy5tYXRlcmlhbH1gO1xuICAgICAgc3BlY0luZm8uYXBwZW5kKFxuICAgICAgICBoKCdkaXYnLCB7IGNsYXNzOiAnZmxleCBiZXR3ZWVuIGFsaWduLWNlbnRlcicgfSxcbiAgICAgICAgICBoKCdiJywgeyBzdHlsZTogeyBmb250U2l6ZTogJzEzLjVweCcgfSwgdGV4dDogcy5uYW1lIH0pLFxuICAgICAgICAgIGJhZGdlKE1BVEVSSUFMX0xBQkVMW3MubWF0ZXJpYWxdLCBzLm1hdGVyaWFsKSxcbiAgICAgICAgKSxcbiAgICAgICAgaCgncCcsIHsgY2xhc3M6ICdwYW5lbC1oaW50Jywgc3R5bGU6IHsgZm9udFNpemU6ICcxMi41cHgnLCBtYXJnaW46ICc2cHggMCAxMHB4JyB9LCB0ZXh0OiBzLm5vdGUgfSksXG4gICAgICAgIGgoJ2RpdicsIHsgY2xhc3M6ICdhZmZpbml0eS1taW5pJywgc3R5bGU6IHsgZ2FwOiAnMTBweCcgfSB9LFxuICAgICAgICAgIC4uLlBPV0RFUl9PUkRFUi5tYXAoKHApID0+IGgoJ3NwYW4nLCB7IGNsYXNzOiAnYW0nLCBkYXRhc2V0OiB7IHAgfSwgc3R5bGU6IHsgZmxleDogJzEnIH0sIHRpdGxlOiBQT1dERVJfTUVUQVtwXS5uYW1lIH0sXG4gICAgICAgICAgICBoKCdpJywgeyBzdHlsZTogeyB3aWR0aDogJzEwMCUnLCBoZWlnaHQ6ICc1cHgnIH0gfSwgaCgnYicsIHtcbiAgICAgICAgICAgICAgc3R5bGU6IHsgd2lkdGg6IGAke01hdGgucm91bmQocy5wb3dkZXJBZmZpbml0eVtwXSAqIDEwMCl9JWAsIGJhY2tncm91bmQ6IHAgPT09ICdmbHVvcmVzY2VudCcgPyAnI2EzZTYzNScgOiBwID09PSAnbWFnbmV0aWMnID8gJyNiOGM0ZDQnIDogJyM4Yjk4YTgnIH0sXG4gICAgICAgICAgICB9KSksXG4gICAgICAgICAgICBgJHtQT1dERVJfTUVUQVtwXS5zaG9ydH0gJHtNYXRoLnJvdW5kKHMucG93ZGVyQWZmaW5pdHlbcF0gKiAxMDApfSVgLFxuICAgICAgICAgICkpLFxuICAgICAgICApLFxuICAgICAgKTtcbiAgICB9XG4gICAgcmVmcmVzaFNwZWNJbmZvKCk7XG5cbiAgICAvLyAtLS0tLS0tLS0tIOeyieacq+WNoSAtLS0tLS0tLS0tXG4gICAgY29uc3QgcG93ZGVyQ2FyZHM6IFJlY29yZDxQb3dkZXJLaW5kLCBIVE1MRWxlbWVudD4gPSB7fSBhcyBSZWNvcmQ8UG93ZGVyS2luZCwgSFRNTEVsZW1lbnQ+O1xuICAgIGNvbnN0IHBvd2RlcldyYXAgPSBoKCdkaXYnLCB7IGNsYXNzOiAncG93ZGVyLWNhcmRzJyB9KTtcbiAgICBmb3IgKGNvbnN0IHAgb2YgUE9XREVSX09SREVSKSB7XG4gICAgICBjb25zdCBtZXRhID0gUE9XREVSX01FVEFbcF07XG4gICAgICBjb25zdCBkb3RDb2xvciA9IHAgPT09ICdmbHVvcmVzY2VudCcgPyAncmFkaWFsLWdyYWRpZW50KGNpcmNsZSBhdCAzNSUgMzAlLCAjZTZmNWIwLCAjOWNjMjNhKSdcbiAgICAgICAgOiBwID09PSAnbWFnbmV0aWMnID8gJ3JhZGlhbC1ncmFkaWVudChjaXJjbGUgYXQgMzUlIDMwJSwgIzhiOTVhNSwgIzJjMzEzYSknXG4gICAgICAgIDogJ3JhZGlhbC1ncmFkaWVudChjaXJjbGUgYXQgMzUlIDMwJSwgIzU1NWE2NCwgIzBjMGQxMCknO1xuICAgICAgY29uc3QgY2FyZCA9IGgoJ2RpdicsIHtcbiAgICAgICAgY2xhc3M6IGBwb3dkZXItY2FyZCAke3Nlc3Npb24uZGV2ZWxvcC5wb3dkZXIgPT09IHAgPyAnc2VsZWN0ZWQnIDogJyd9YCxcbiAgICAgICAgb246IHsgY2xpY2s6ICgpID0+IHNlbGVjdFBvd2RlcihwKSB9LFxuICAgICAgfSxcbiAgICAgICAgaCgnc3BhbicsIHsgY2xhc3M6ICdwb3dkZXItZG90Jywgc3R5bGU6IHsgYmFja2dyb3VuZDogZG90Q29sb3IgfSB9KSxcbiAgICAgICAgaCgnZGl2JywgeyBzdHlsZTogeyBtaW5XaWR0aDogJzAnIH0gfSxcbiAgICAgICAgICBoKCdkaXYnLCB7IGNsYXNzOiAncGMtbmFtZScgfSwgbWV0YS5uYW1lLCBiYWRnZShwID09PSAnZmx1b3Jlc2NlbnQnID8gJ+e0q+Wkli/ok53lhYnmv4Dlj5EnIDogcCA9PT0gJ21hZ25ldGljJyA/ICflkKvpk4HnsoknIDogJ+eis+m7kScsIHAgPT09ICdmbHVvcmVzY2VudCcgPyAndXYnIDogJycpKSxcbiAgICAgICAgICBoKCdkaXYnLCB7IGNsYXNzOiAncGMtZGVzYycsIHRleHQ6IG1ldGEuZGVzYyB9KSxcbiAgICAgICAgKSxcbiAgICAgICk7XG4gICAgICBwb3dkZXJDYXJkc1twXSA9IGNhcmQ7XG4gICAgICBwb3dkZXJXcmFwLmFwcGVuZChjYXJkKTtcbiAgICB9XG5cbiAgICBjb25zdCBtZXRob2RSb3cgPSBoKCdkaXYnLCB7IGNsYXNzOiAnZmllbGQnIH0pO1xuICAgIGNvbnN0IG1ldGhvZFNlbGVjdCA9IGgoJ3NlbGVjdCcsIHsgY2xhc3M6ICdzZWxlY3QnLCBvbjogeyBjaGFuZ2U6ICgpID0+IHtcbiAgICAgIHNlc3Npb24ucGF0Y2hEZXZlbG9wKHsgbWFnbmV0aWNNZXRob2Q6IChtZXRob2RTZWxlY3QgYXMgSFRNTFNlbGVjdEVsZW1lbnQpLnZhbHVlIGFzICd3YW5kJyB8ICdicnVzaCcgfSk7XG4gICAgICBtYXJrRGlydHkoKTtcbiAgICB9IH0gfSkgYXMgSFRNTFNlbGVjdEVsZW1lbnQ7XG4gICAgbWV0aG9kU2VsZWN0LmFwcGVuZChcbiAgICAgIGgoJ29wdGlvbicsIHsgYXR0cnM6IHsgdmFsdWU6ICd3YW5kJyB9LCB0ZXh0OiAn56OB5qOS5oKs5omr77yI5o6o6I2Q77ya57KJ5p2f5p+U6L2v44CB5LiN5Lyk57q557q/44CB6IOM5pmv5bmy5YeA77yJJyB9KSxcbiAgICAgIGgoJ29wdGlvbicsIHsgYXR0cnM6IHsgdmFsdWU6ICdicnVzaCcgfSwgdGV4dDogJ+aZrumAmuWIt+aJq++8iOacuuaisOaOpeinpu+8jOW6leeBsOi+g+Wkmu+8iScgfSksXG4gICAgKTtcbiAgICBtZXRob2RTZWxlY3QudmFsdWUgPSBzZXNzaW9uLmRldmVsb3AubWFnbmV0aWNNZXRob2Q7XG4gICAgbWV0aG9kUm93LmFwcGVuZChoKCdsYWJlbCcsIHsgY2xhc3M6ICdmaWVsZC1sYWJlbCcsIHRleHQ6ICfno4HmgKfnsonmlr3nsonmlrnlvI8nIH0pLCBtZXRob2RTZWxlY3QpO1xuICAgIG1ldGhvZFJvdy5jbGFzc0xpc3QudG9nZ2xlKCdoaWRkZW4nLCBzZXNzaW9uLmRldmVsb3AucG93ZGVyICE9PSAnbWFnbmV0aWMnKTtcblxuICAgIGZ1bmN0aW9uIHNlbGVjdFBvd2RlcihwOiBQb3dkZXJLaW5kKTogdm9pZCB7XG4gICAgICBzZXNzaW9uLnBhdGNoRGV2ZWxvcCh7IHBvd2RlcjogcCB9LCBg6YCJ5oup57KJ5pyr77yaJHtQT1dERVJfTUVUQVtwXS5uYW1lfWApO1xuICAgICAgZm9yIChjb25zdCBrIG9mIFBPV0RFUl9PUkRFUikgcG93ZGVyQ2FyZHNba10uY2xhc3NMaXN0LnRvZ2dsZSgnc2VsZWN0ZWQnLCBrID09PSBwKTtcbiAgICAgIGh1ZFBvd2Rlci50ZXh0Q29udGVudCA9IFBPV0RFUl9NRVRBW3BdLm5hbWU7XG4gICAgICBtZXRob2RSb3cuY2xhc3NMaXN0LnRvZ2dsZSgnaGlkZGVuJywgcCAhPT0gJ21hZ25ldGljJyk7XG4gICAgICBpZiAocCA9PT0gJ21hZ25ldGljJykgc2Vzc2lvbi5wYXRjaERldmVsb3AoeyBtYWduZXRpY01ldGhvZDogJ3dhbmQnIH0pO1xuICAgICAgc3luY1NlZWRUZXh0KCk7XG4gICAgICBtYXJrRGlydHkoKTtcbiAgICB9XG5cbiAgICBjb25zdCBwYXNzZXNTbGlkZXIgPSBzbGlkZXJSb3coJ+WIt+aYvumBjeaVsCcsIHsgbWluOiAxLCBtYXg6IDEwLCBzdGVwOiAxLCB2YWx1ZTogc2Vzc2lvbi5kZXZlbG9wLmJydXNoUGFzc2VzLCB1bml0OiAnIOmBjScsIG9uQ2hhbmdlOiAodikgPT4geyBzZXNzaW9uLnBhdGNoRGV2ZWxvcCh7IGJydXNoUGFzc2VzOiB2IH0pOyBzeW5jU2VlZFRleHQoKTsgbWFya0RpcnR5KCk7IH0gfSk7XG4gICAgY29uc3QgcHJlc3N1cmVTbGlkZXIgPSBzbGlkZXJSb3coJ+WIt+WOiycsIHsgbWluOiAwLjEsIG1heDogMSwgc3RlcDogMC4wMSwgdmFsdWU6IHNlc3Npb24uZGV2ZWxvcC5icnVzaFByZXNzdXJlLCBmb3JtYXQ6ICh2KSA9PiBgJHtNYXRoLnJvdW5kKHYgKiAxMDApfSVgLCBvbkNoYW5nZTogKHYpID0+IHsgc2Vzc2lvbi5wYXRjaERldmVsb3AoeyBicnVzaFByZXNzdXJlOiB2IH0pOyBzeW5jU2VlZFRleHQoKTsgbWFya0RpcnR5KCk7IH0gfSk7XG4gICAgY29uc3QgY292ZXJhZ2VTbGlkZXIgPSBzbGlkZXJSb3coJ+aJq+i/h+imhueblicsIHsgbWluOiAwLjIsIG1heDogMSwgc3RlcDogMC4wMSwgdmFsdWU6IHNlc3Npb24uZGV2ZWxvcC5jb3ZlcmFnZSwgZm9ybWF0OiAodikgPT4gYCR7TWF0aC5yb3VuZCh2ICogMTAwKX0lYCwgb25DaGFuZ2U6ICh2KSA9PiB7IHNlc3Npb24ucGF0Y2hEZXZlbG9wKHsgY292ZXJhZ2U6IHYgfSk7IHN5bmNTZWVkVGV4dCgpOyBtYXJrRGlydHkoKTsgfSB9KTtcbiAgICBjb25zdCBsb2FkU2xpZGVyID0gc2xpZGVyUm93KCfnsonmnKvnlKjph48nLCB7IG1pbjogMC4xLCBtYXg6IDEsIHN0ZXA6IDAuMDEsIHZhbHVlOiBzZXNzaW9uLmRldmVsb3AucG93ZGVyTG9hZCwgZm9ybWF0OiAodikgPT4gYCR7TWF0aC5yb3VuZCh2ICogMTAwKX0lYCwgb25DaGFuZ2U6ICh2KSA9PiB7IHNlc3Npb24ucGF0Y2hEZXZlbG9wKHsgcG93ZGVyTG9hZDogdiB9KTsgc3luY1NlZWRUZXh0KCk7IG1hcmtEaXJ0eSgpOyB9IH0pO1xuXG4gICAgY29uc3Qgc2VlZFRleHQgPSBoKCdzcGFuJywgeyBjbGFzczogJ21vbm8nLCB0ZXh0OiAnJyB9KTtcbiAgICBjb25zdCBkaXJ0eURvdCA9IGgoJ3NwYW4nLCB7IGNsYXNzOiAnYmFkZ2Ugd2FybiBoaWRkZW4nLCB0ZXh0OiAn5Y+C5pWw5bey5L+u5pS577yM6ZyA6YeN5paw5Yi35pi+JyB9KTtcbiAgICBmdW5jdGlvbiBzeW5jU2VlZFRleHQoKTogdm9pZCB7XG4gICAgICBjb25zdCBmcERlZiA9IHNlc3Npb24uZ2V0RnBEZWYoKTtcbiAgICAgIGNvbnN0IGZwID0gY29uZmlnRmluZ2VycHJpbnQoc2Vzc2lvbi5zcGVjaW1lbklkLCBzZXNzaW9uLmZpbmdlcnByaW50SWQsIGZwRGVmLmFnZUhvdXJzLCBzZXNzaW9uLmRldmVsb3ApO1xuICAgICAgc2VlZFRleHQudGV4dENvbnRlbnQgPSBg5Y+C5pWw5oyH57q5ICMke2ZwfSDCtyDku7/nnJ/np43lrZAgJHtzZXNzaW9uLmRldmVsb3Auc2VlZC50b1N0cmluZygxNikucGFkU3RhcnQoOCwgJzAnKX1gO1xuICAgIH1cbiAgICBzeW5jU2VlZFRleHQoKTtcbiAgICBmdW5jdGlvbiBtYXJrRGlydHkoKTogdm9pZCB7IGRpcnR5RG90LmNsYXNzTGlzdC5yZW1vdmUoJ2hpZGRlbicpOyB9XG5cbiAgICAvLyAtLS0tLS0tLS0tIOWKqOS9nOaMiemSriAtLS0tLS0tLS0tXG4gICAgbGV0IHJ1bm5pbmcgPSBmYWxzZTtcbiAgICBsZXQgY2FuY2VsbGVkID0gZmFsc2U7XG4gICAgbGV0IHJhZklkID0gMDtcblxuICAgIGNvbnN0IHJ1bkJ0biA9IGgoJ2J1dHRvbicsIHsgY2xhc3M6ICdidG4gYnRuLXByaW1hcnkgYnRuLWJsb2NrJywgc3R5bGU6IHsgcGFkZGluZzogJzEzcHgnLCBmb250U2l6ZTogJzE1cHgnIH0sIHRleHQ6ICfwn5aM77iPIOW8gOWni+WIt+aYvu+8iOmAkOmBjeaooeaLn++8iScgfSkgYXMgSFRNTEJ1dHRvbkVsZW1lbnQ7XG4gICAgY29uc3QgcmVjb21tZW5kQnRuID0gaCgnYnV0dG9uJywgeyBjbGFzczogJ2J0biBidG4tZ2hvc3QnLCB0ZXh0OiAn4pyoIOWhq+WFpeaOqOiNkOWPguaVsCcgfSk7XG4gICAgY29uc3QgdmVyaWZ5QnRuID0gaCgnYnV0dG9uJywgeyBjbGFzczogJ2J0biBidG4tZ2hvc3QnLCB0ZXh0OiAn8J+UgSDlpI3njrDmoKHpqownIH0pO1xuICAgIGNvbnN0IG5leHRCdG4gPSBoKCdidXR0b24nLCB7IGNsYXNzOiAnYnRuIGJ0bi1jeWFuIGJ0bi1ibG9jaycsIHN0eWxlOiB7IHBhZGRpbmc6ICcxMnB4JyB9LCB0ZXh0OiAn5LiL5LiA5q2l77ya5omT5YWJ5ouN54WnIOKGkicgfSk7XG5cbiAgICBjb25zdCBjb250cm9sc0ZpZWxkc2V0ID0gaCgnZmllbGRzZXQnLCB7IHN0eWxlOiB7IGJvcmRlcjogJ25vbmUnLCBtYXJnaW46ICcwJywgcGFkZGluZzogJzAnLCBtaW5XaWR0aDogJzAnIH0gfSxcbiAgICAgIGgoJ2RpdicsIHsgY2xhc3M6ICdmaWVsZCcgfSxcbiAgICAgICAgaCgnbGFiZWwnLCB7IGNsYXNzOiAnZmllbGQtbGFiZWwnLCB0ZXh0OiAn4pGgIOmAieaLqeWuouS9kycgfSksIHNwZWNTZWwsXG4gICAgICApLFxuICAgICAgaCgnZGl2JywgeyBjbGFzczogJ2ZpZWxkJyB9LFxuICAgICAgICBoKCdsYWJlbCcsIHsgY2xhc3M6ICdmaWVsZC1sYWJlbCcsIHRleHQ6ICfikaEg6YCJ5oup5oyH57q5JyB9KSwgZnBTZWwsXG4gICAgICApLFxuICAgICAgYWdlU2xpZGVyLmVsLFxuICAgICAgc3BlY0luZm8sXG4gICAgICBoKCdkaXYnLCB7IGNsYXNzOiAnZmllbGQnLCBzdHlsZTogeyBtYXJnaW5Ub3A6ICcxNHB4JyB9IH0sXG4gICAgICAgIGgoJ2xhYmVsJywgeyBjbGFzczogJ2ZpZWxkLWxhYmVsJywgdGV4dDogJ+KRoiDpgInmi6nnsonmnKsnIH0pLCBwb3dkZXJXcmFwLFxuICAgICAgKSxcbiAgICAgIG1ldGhvZFJvdyxcbiAgICAgIGgoJ2RpdicsIHsgY2xhc3M6ICdmaWVsZCcsIHN0eWxlOiB7IG1hcmdpblRvcDogJzE0cHgnIH0gfSxcbiAgICAgICAgaCgnbGFiZWwnLCB7IGNsYXNzOiAnZmllbGQtbGFiZWwnLCB0ZXh0OiAn4pGjIOWIt+aYvuaJi+azleWPguaVsCcgfSksXG4gICAgICAgIHBhc3Nlc1NsaWRlci5lbCwgcHJlc3N1cmVTbGlkZXIuZWwsIGNvdmVyYWdlU2xpZGVyLmVsLCBsb2FkU2xpZGVyLmVsLFxuICAgICAgKSxcbiAgICApIGFzIEhUTUxGaWVsZFNldEVsZW1lbnQ7XG5cbiAgICBmdW5jdGlvbiBzeW5jQ29udHJvbHNGcm9tUGFyYW1zKHA6IERldmVsb3BQYXJhbXMpOiB2b2lkIHtcbiAgICAgIGZvciAoY29uc3QgayBvZiBQT1dERVJfT1JERVIpIHBvd2RlckNhcmRzW2tdLmNsYXNzTGlzdC50b2dnbGUoJ3NlbGVjdGVkJywgayA9PT0gcC5wb3dkZXIpO1xuICAgICAgaHVkUG93ZGVyLnRleHRDb250ZW50ID0gUE9XREVSX01FVEFbcC5wb3dkZXJdLm5hbWU7XG4gICAgICBtZXRob2RSb3cuY2xhc3NMaXN0LnRvZ2dsZSgnaGlkZGVuJywgcC5wb3dkZXIgIT09ICdtYWduZXRpYycpO1xuICAgICAgbWV0aG9kU2VsZWN0LnZhbHVlID0gcC5tYWduZXRpY01ldGhvZDtcbiAgICAgIHBhc3Nlc1NsaWRlci5zZXQocC5icnVzaFBhc3Nlcyk7XG4gICAgICBwcmVzc3VyZVNsaWRlci5zZXQocC5icnVzaFByZXNzdXJlKTtcbiAgICAgIGNvdmVyYWdlU2xpZGVyLnNldChwLmNvdmVyYWdlKTtcbiAgICAgIGxvYWRTbGlkZXIuc2V0KHAucG93ZGVyTG9hZCk7XG4gICAgICBzeW5jU2VlZFRleHQoKTtcbiAgICB9XG5cbiAgICBmdW5jdGlvbiB3YWl0KG1zOiBudW1iZXIpOiBQcm9taXNlPHZvaWQ+IHtcbiAgICAgIHJldHVybiBuZXcgUHJvbWlzZSgocmVzKSA9PiBzZXRUaW1lb3V0KHJlcywgbXMpKTtcbiAgICB9XG5cbiAgICBmdW5jdGlvbiBhbmltYXRlQ3Vyc29yKHBhdGg6IFN0cm9rZVBhdGggfCB1bmRlZmluZWQsIGR1cmF0aW9uOiBudW1iZXIpOiBQcm9taXNlPHZvaWQ+IHtcbiAgICAgIGlmICghcGF0aCB8fCBwYXRoLnB0cy5sZW5ndGggPCAyKSByZXR1cm4gd2FpdChkdXJhdGlvbiAqIDAuNSk7XG4gICAgICBjdXJzb3Iuc3R5bGUuZGlzcGxheSA9ICdibG9jayc7XG4gICAgICBjb25zdCByZWN0ID0gc3RhZ2UuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XG4gICAgICBjb25zdCBkaWFtID0gTWF0aC5tYXgoMzQsIE1hdGgubWluKDEyMCwgcGF0aC5oYWxmV2lkdGggKiAyICogcmVjdC53aWR0aCAqIDEuMTUpKTtcbiAgICAgIGN1cnNvci5zdHlsZS53aWR0aCA9IGAke2RpYW19cHhgO1xuICAgICAgY3Vyc29yLnN0eWxlLmhlaWdodCA9IGAke2RpYW19cHhgO1xuICAgICAgY3Vyc29yLnN0eWxlLm1hcmdpbiA9ICcwJztcbiAgICAgIGN1cnNvci5zdHlsZS50cmFuc2Zvcm0gPSAndHJhbnNsYXRlKC01MCUsIC01MCUpJztcbiAgICAgIGNvbnN0IHQwID0gcGVyZm9ybWFuY2Uubm93KCk7XG4gICAgICByZXR1cm4gbmV3IFByb21pc2UoKHJlc29sdmUpID0+IHtcbiAgICAgICAgY29uc3Qgc3RlcCA9IChub3c6IG51bWJlcikgPT4ge1xuICAgICAgICAgIGlmIChjYW5jZWxsZWQpIHsgY3Vyc29yLnN0eWxlLmRpc3BsYXkgPSAnbm9uZSc7IHJlc29sdmUoKTsgcmV0dXJuOyB9XG4gICAgICAgICAgY29uc3QgdCA9IE1hdGgubWluKDEsIChub3cgLSB0MCkgLyBkdXJhdGlvbik7XG4gICAgICAgICAgY29uc3QgZiA9IHQgKiAocGF0aC5wdHMubGVuZ3RoIC0gMSk7XG4gICAgICAgICAgY29uc3QgaSA9IE1hdGgubWluKHBhdGgucHRzLmxlbmd0aCAtIDIsIE1hdGguZmxvb3IoZikpO1xuICAgICAgICAgIGNvbnN0IGx0ID0gZiAtIGk7XG4gICAgICAgICAgY29uc3QgW3gwLCB5MF0gPSBwYXRoLnB0c1tpXTtcbiAgICAgICAgICBjb25zdCBbeDEsIHkxXSA9IHBhdGgucHRzW2kgKyAxXTtcbiAgICAgICAgICBjb25zdCB4ID0gKHgwICsgKHgxIC0geDApICogbHQpICogcmVjdC53aWR0aDtcbiAgICAgICAgICBjb25zdCB5ID0gKHkwICsgKHkxIC0geTApICogbHQpICogcmVjdC5oZWlnaHQ7XG4gICAgICAgICAgY3Vyc29yLnN0eWxlLmxlZnQgPSBgJHt4fXB4YDtcbiAgICAgICAgICBjdXJzb3Iuc3R5bGUudG9wID0gYCR7eX1weGA7XG4gICAgICAgICAgaWYgKHQgPCAxKSByYWZJZCA9IHJlcXVlc3RBbmltYXRpb25GcmFtZShzdGVwKTtcbiAgICAgICAgICBlbHNlIHsgY3Vyc29yLnN0eWxlLmRpc3BsYXkgPSAnbm9uZSc7IHJlc29sdmUoKTsgfVxuICAgICAgICB9O1xuICAgICAgICByYWZJZCA9IHJlcXVlc3RBbmltYXRpb25GcmFtZShzdGVwKTtcbiAgICAgIH0pO1xuICAgIH1cblxuICAgIGFzeW5jIGZ1bmN0aW9uIHJ1bkFuaW1hdGlvbigpOiBQcm9taXNlPHZvaWQ+IHtcbiAgICAgIGlmIChydW5uaW5nKSByZXR1cm47XG4gICAgICBydW5uaW5nID0gdHJ1ZTtcbiAgICAgIHJ1bkJ0bi5kaXNhYmxlZCA9IHRydWU7XG4gICAgICBjb250cm9sc0ZpZWxkc2V0LmRpc2FibGVkID0gdHJ1ZTtcbiAgICAgIGRpcnR5RG90LmNsYXNzTGlzdC5hZGQoJ2hpZGRlbicpO1xuICAgICAgY2FuY2VsbGVkID0gZmFsc2U7XG4gICAgICBzZXNzaW9uLnJlZnJlc2hEZXZlbG9wU2VlZCgpO1xuICAgICAgY29uc3Qgc2ltID0gc2Vzc2lvbi5jcmVhdGVEZXZlbG9wU2ltKCk7XG4gICAgICBjb25zdCBwYXNzZXMgPSBzZXNzaW9uLmRldmVsb3AuYnJ1c2hQYXNzZXM7XG4gICAgICBwcm9ncmVzc0ZpbGwuc3R5bGUud2lkdGggPSAnNCUnO1xuICAgICAgcGhhc2VUZXh0LnRleHRDb250ZW50ID0gJ+W8gOWni+WIt+aYvuKApic7XG4gICAgICBwYWludFJlc3VsdChzaW0uZmluaXNoKCkpO1xuICAgICAgdHJ5IHtcbiAgICAgICAgZm9yIChsZXQgcCA9IDA7IHAgPCBwYXNzZXM7IHArKykge1xuICAgICAgICAgIGlmIChjYW5jZWxsZWQpIHJldHVybjtcbiAgICAgICAgICBwaGFzZVRleHQudGV4dENvbnRlbnQgPSBg56ysICR7cCArIDF9LyR7cGFzc2VzfSDpgY3liLfmmL4gwrcg57KJ5pyr6YCJ5oup5oCn6ZmE552A5LqO57q557q/YDtcbiAgICAgICAgICBzaW0uYXBwbHlQYXNzKHApO1xuICAgICAgICAgIGNvbnN0IHNuYXAgPSBzaW0uZmluaXNoKCk7XG4gICAgICAgICAgcGFpbnRSZXN1bHQoc25hcCk7XG4gICAgICAgICAgdXBkYXRlU3RhdHMoc25hcCk7XG4gICAgICAgICAgcHJvZ3Jlc3NGaWxsLnN0eWxlLndpZHRoID0gYCR7TWF0aC5yb3VuZCgoKHAgKyAxKSAvIHBhc3NlcykgKiAxMDApfSVgO1xuICAgICAgICAgIGNvbnN0IHBhdGhzID0gc2ltLnBhdGhzQnlQYXNzW3BdID8/IFtdO1xuICAgICAgICAgIGF3YWl0IGFuaW1hdGVDdXJzb3IocGF0aHNbMF0sIDM4MCk7XG4gICAgICAgICAgaWYgKGNhbmNlbGxlZCkgcmV0dXJuO1xuICAgICAgICAgIGF3YWl0IHdhaXQoNjApO1xuICAgICAgICB9XG4gICAgICAgIGNvbnN0IHJlc3VsdCA9IHNpbS5maW5pc2goKTtcbiAgICAgICAgc2Vzc2lvbi5zZXRTaW1Gcm9tU2ltdWxhdG9yKHNpbSwgcmVzdWx0KTtcbiAgICAgICAgc2Vzc2lvbi5sb2dTdGVwKCdkZXZlbG9wJyxcbiAgICAgICAgICBg5Yi35pi+5a6M5oiQ77yaJHtQT1dERVJfTUVUQVtzZXNzaW9uLmRldmVsb3AucG93ZGVyXS5uYW1lfe+8jCR7cGFzc2VzfSDpgY3vvIzliLfljosgJHtNYXRoLnJvdW5kKHNlc3Npb24uZGV2ZWxvcC5icnVzaFByZXNzdXJlICogMTAwKX0l77yM57KJ6YePICR7TWF0aC5yb3VuZChzZXNzaW9uLmRldmVsb3AucG93ZGVyTG9hZCAqIDEwMCl9JWApO1xuICAgICAgICBwaGFzZVRleHQudGV4dENvbnRlbnQgPSBg4pyTIOWIt+aYvuWujOaIkO+8iOWPguaVsOaMh+e6uSAke2NvbmZpZ0ZpbmdlcnByaW50KHNlc3Npb24uc3BlY2ltZW5JZCwgc2Vzc2lvbi5maW5nZXJwcmludElkLCBzZXNzaW9uLmdldEZwRGVmKCkuYWdlSG91cnMsIHNlc3Npb24uZGV2ZWxvcCkuc2xpY2UoMCwgOCl977yJYDtcbiAgICAgICAgdG9hc3QoJ+WIt+aYvuWujOaIkO+8jOWPr+i/m+WFpeaJk+WFieaLjeeFpycsICdzdWNjZXNzJyk7XG4gICAgICB9IGZpbmFsbHkge1xuICAgICAgICBydW5uaW5nID0gZmFsc2U7XG4gICAgICAgIHJ1bkJ0bi5kaXNhYmxlZCA9IGZhbHNlO1xuICAgICAgICBjb250cm9sc0ZpZWxkc2V0LmRpc2FibGVkID0gZmFsc2U7XG4gICAgICAgIGN1cnNvci5zdHlsZS5kaXNwbGF5ID0gJ25vbmUnO1xuICAgICAgfVxuICAgIH1cblxuICAgIHJ1bkJ0bi5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHZvaWQgcnVuQW5pbWF0aW9uKCkpO1xuICAgIHJlY29tbWVuZEJ0bi5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHtcbiAgICAgIGNvbnN0IHAgPSByZWNvbW1lbmREZXZlbG9wKCk7XG4gICAgICBzZXNzaW9uLmFwcGx5RGV2ZWxvcFBhcmFtcyhwLCAn5aGr5YWl5o6o6I2Q5Y+C5pWwJyk7XG4gICAgICBzeW5jQ29udHJvbHNGcm9tUGFyYW1zKHApO1xuICAgICAgdG9hc3QoJ+W3suaMieW9k+WJjeWuouS9ky/mjIfnurnloavlhaXmjqjojZDnsonmnKvkuI7miYvms5UnLCAnc3VjY2VzcycpO1xuICAgICAgdm9pZCBydW5BbmltYXRpb24oKTtcbiAgICB9KTtcbiAgICB2ZXJpZnlCdG4uYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgICBjb25zdCBjYWNoZWQgPSBzZXNzaW9uLmdldFNpbXVsYXRpb24oKTtcbiAgICAgIGNvbnN0IGZyZXNoID0gc2ltdWxhdGVEZXZlbG9wKGNhY2hlZC5maWVsZCwgc2Vzc2lvbi5nZXRTcGVjaW1lbigpLCBzZXNzaW9uLmRldmVsb3ApO1xuICAgICAgaWYgKGZyZXNoLmNoZWNrc3VtID09PSBjYWNoZWQucmVzdWx0LmNoZWNrc3VtICYmIGZyZXNoLnBvd2Rlci5sZW5ndGggPT09IGNhY2hlZC5yZXN1bHQucG93ZGVyLmxlbmd0aCkge1xuICAgICAgICB0b2FzdChg5aSN546w5LiA6Ie077ya5ZCM5Y+C5pWw57KJ5pyr5Zy65qCh6aqM5ZKMICR7ZnJlc2guY2hlY2tzdW0udG9TdHJpbmcoMTYpLnBhZFN0YXJ0KDgsICcwJyl9YCwgJ3N1Y2Nlc3MnLCAzNjAwKTtcbiAgICAgICAgc2Vzc2lvbi5sb2dTdGVwKCdkZXZlbG9wJywgYOWkjeeOsOagoemqjOmAmui/h++8iGNoZWNrc3VtICR7ZnJlc2guY2hlY2tzdW0udG9TdHJpbmcoMTYpfe+8iWApO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgdG9hc3QoJ+WkjeeOsOagoemqjOS4jeS4gOiHtO+8jOivt+ajgOafpeenjeWtkOmAu+i+kScsICdlcnJvcicpO1xuICAgICAgfVxuICAgIH0pO1xuICAgIG5leHRCdG4uYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgICBzZXNzaW9uLmxvZ1N0ZXAoJ2xpZ2h0JywgJ+i/m+WFpeaJk+WFieaLjeeFp+mhtScpO1xuICAgICAgbG9jYXRpb24uaGFzaCA9ICcjL2xpZ2h0aW5nJztcbiAgICB9KTtcblxuICAgIC8vIOiAg+ivleaooeW8j+mUgeWumuajgOadkOmAieaLqVxuICAgIGlmIChleGFtQ3R4KSB7XG4gICAgICBzcGVjU2VsLnZhbHVlID0gc2Vzc2lvbi5zcGVjaW1lbklkO1xuICAgICAgZnBTZWwudmFsdWUgPSBzZXNzaW9uLmZpbmdlcnByaW50SWQ7XG4gICAgICBzcGVjU2VsLmRpc2FibGVkID0gdHJ1ZTtcbiAgICAgIGZwU2VsLmRpc2FibGVkID0gdHJ1ZTtcbiAgICAgIGFnZVNsaWRlci5pbnB1dC5kaXNhYmxlZCA9IHRydWU7XG4gICAgICBhZ2VTbGlkZXIuZWwuY2xhc3NMaXN0LmFkZCgnaXMtZGlzYWJsZWQnKTtcbiAgICB9XG5cbiAgICBjb25zdCBleGFtQmFubmVyID0gZXhhbUNhc2UgPyBoKCdkaXYnLCB7IGNsYXNzOiAnZmxhZy1iYW5uZXIgZXhhbScgfSxcbiAgICAgIGgoJ3NwYW4nLCB7IGNsYXNzOiAnZmItaWNvJywgdGV4dDogJ/Cfk50nIH0pLFxuICAgICAgaCgnZGl2JywgeyBzdHlsZTogeyBmbGV4OiAnMScgfSB9LFxuICAgICAgICBoKCdiJywgeyB0ZXh0OiBg6ICD5qC45Lu75YqhICR7U3RyaW5nKGV4YW1DdHghLnRhc2tJbmRleCArIDEpLnBhZFN0YXJ0KDIsICcwJyl9IMK3ICR7ZXhhbUNhc2UudGl0bGV9YCB9KSxcbiAgICAgICAgaCgnZGl2JywgeyB0ZXh0OiBleGFtQ2FzZS5zY2VuYXJpbywgc3R5bGU6IHsgbWFyZ2luVG9wOiAnMnB4JyB9IH0pLFxuICAgICAgKSxcbiAgICAgIGgoJ2J1dHRvbicsIHsgY2xhc3M6ICdidG4gYnRuLXNtIGJ0bi1naG9zdCcsIG9uOiB7IGNsaWNrOiAoKSA9PiB7IGxvY2F0aW9uLmhhc2ggPSAnIy9leGFtJzsgfSB9LCB0ZXh0OiAn5Lu75Yqh5YiX6KGoJyB9KSxcbiAgICApIDogaCgnZGl2Jyk7XG5cbiAgICByb290LmFwcGVuZChcbiAgICAgIGgoJ2RpdicsIHsgY2xhc3M6ICdwYWdlLWhlYWQnIH0sXG4gICAgICAgIGgoJ2RpdicsIHt9LFxuICAgICAgICAgIGgoJ2gxJywge30sICfwn5aM77iPIOa9nOWcqOaMh+e6ueaYvueOsOW3peS9nOWPsCcpLFxuICAgICAgICAgIGgoJ3AnLCB7IGNsYXNzOiAnc3ViJywgdGV4dDogJ+mAieaLqeWuouS9k+S4juaMh+e6ue+8iOWPr+iuvumBl+eVmeaXtumXtO+8ie+8jOmAieaLqeeyieacq+S4juWIt+aYvuaJi+azleWQjuW8gOWni+WIt+aYvuOAgueyieacq+mZhOedgOOAgeiDjOaZr+a7nueVmeOAgeWIt+aJq+a4heeQhuS4jui/h+WIt+ejqOaNn+Wdh+eUseehruWumuaAp+S7v+ecn+iuoeeul++8m+WQjOS4gOe7hOWPguaVsOeUn+aIkOmAkOWDj+e0oOebuOWQjOeahOaYvueOsOe7k+aenO+8iOingeWPguaVsOaMh+e6ueS4juWkjeeOsOagoemqjO+8ieOAgicgfSksXG4gICAgICAgICksXG4gICAgICApLFxuICAgICAgZXhhbUJhbm5lcixcbiAgICAgIGgoJ2RpdicsIHsgY2xhc3M6ICdncmlkLTInIH0sXG4gICAgICAgIGgoJ2RpdicsIHt9LFxuICAgICAgICAgIGgoJ3NlY3Rpb24nLCB7IGNsYXNzOiAncGFuZWwnIH0sXG4gICAgICAgICAgICBoKCdkaXYnLCB7IGNsYXNzOiAncGFuZWwtdGl0bGUnIH0sIGgoJ3NwYW4nLCB7IGNsYXNzOiAnc3RlcC1ubycsIHRleHQ6ICcxJyB9KSwgJ+ajgOadkOS4juaYvueOsOWPguaVsCcsIGRpcnR5RG90KSxcbiAgICAgICAgICAgIGNvbnRyb2xzRmllbGRzZXQsXG4gICAgICAgICAgICBoKCdkaXYnLCB7IGNsYXNzOiAnbXQtMTYnIH0sIHNlZWRUZXh0KSxcbiAgICAgICAgICApLFxuICAgICAgICAgIGgoJ3NlY3Rpb24nLCB7IGNsYXNzOiAncGFuZWwnIH0sXG4gICAgICAgICAgICBoKCdkaXYnLCB7IGNsYXNzOiAncGFuZWwtdGl0bGUnIH0sIGgoJ3NwYW4nLCB7IGNsYXNzOiAnc3RlcC1ubycsIHRleHQ6ICcyJyB9KSwgJ+aJp+ihjOWIt+aYvicpLFxuICAgICAgICAgICAgaCgnZGl2JywgeyBjbGFzczogJ2J0bi1yb3cnIH0sIHJ1bkJ0biksXG4gICAgICAgICAgICBoKCdkaXYnLCB7IGNsYXNzOiAnYnRuLXJvdyBtdC0xMCcgfSwgcmVjb21tZW5kQnRuLCB2ZXJpZnlCdG4pLFxuICAgICAgICAgICAgaCgnZGl2JywgeyBjbGFzczogJ210LTE2JyB9LCBuZXh0QnRuKSxcbiAgICAgICAgICApLFxuICAgICAgICApLFxuICAgICAgICBoKCdkaXYnLCB7fSxcbiAgICAgICAgICBoKCdzZWN0aW9uJywgeyBjbGFzczogJ3BhbmVsIHN0YWdlLWNhcmQnIH0sXG4gICAgICAgICAgICBoKCdkaXYnLCB7IGNsYXNzOiAncGFuZWwtdGl0bGUnIH0sICfmmL7njrDmlYjmnpzvvIjnsonmnKvlnLrlrp7ml7blkIjmiJDpooTop4jvvIknKSxcbiAgICAgICAgICAgIHN0YWdlLFxuICAgICAgICAgICAgaCgnZGl2JywgeyBjbGFzczogJ3N0YXQtY2hpcHMnIH0sXG4gICAgICAgICAgICAgIGgoJ2RpdicsIHsgY2xhc3M6ICdzdGF0LWNoaXAnIH0sIHN0YXRDb3ZlciwgaCgnc3BhbicsIHsgdGV4dDogJ+e6uee6v+acieaViOimhueblicgfSkpLFxuICAgICAgICAgICAgICBoKCdkaXYnLCB7IGNsYXNzOiAnc3RhdC1jaGlwJyB9LCBzdGF0UG93ZGVyLCBoKCdzcGFuJywgeyB0ZXh0OiAn57q557q/552A57KJ5a+G5bqmJyB9KSksXG4gICAgICAgICAgICAgIGgoJ2RpdicsIHsgY2xhc3M6ICdzdGF0LWNoaXAnIH0sIHN0YXREdXN0LCBoKCdzcGFuJywgeyB0ZXh0OiAn6IOM5pmv5bqV54Gw5oyH5pWwJyB9KSksXG4gICAgICAgICAgICApLFxuICAgICAgICAgICAgc3RhdEhpbnQsXG4gICAgICAgICAgICBoKCdwJywgeyBjbGFzczogJ3BhbmVsLWhpbnQnIH0sICfmj5DnpLrvvJrpu5Hnsokv56OB57KJ5Zyo5Y+v6KeB5YWJ5LiL5ZGI5rex6Imy57q557q/77yb6I2n5YWJ57KJ55qE5Y+R5YWJ552A6Imy5Zyo44CM5omT5YWJ5ouN54Wn44CN6aG155qE57Sr5aSWL+iTneWFiea/gOWPkeS4jua7pOWFieeJh+S4i+WRiOeOsOOAgicpLFxuICAgICAgICAgICksXG4gICAgICAgICksXG4gICAgICApLFxuICAgICk7XG5cbiAgICByZXR1cm4gKCkgPT4geyBjYW5jZWxsZWQgPSB0cnVlOyBjYW5jZWxBbmltYXRpb25GcmFtZShyYWZJZCk7IHJ1bm5pbmcgPSBmYWxzZTsgfTtcbiAgfSxcbn07XG4iXSwibWFwcGluZ3MiOiJBQUdBLFNBQVMsR0FBRyxPQUFPLFdBQVcsT0FBTyxhQUFhO0FBR2xEO0FBQUEsRUFDRTtBQUFBLEVBQVc7QUFBQSxFQUFjO0FBQUEsRUFBZ0I7QUFBQSxFQUFlO0FBQUEsRUFBYTtBQUFBLEVBQ3JFO0FBQUEsRUFBZ0I7QUFBQSxFQUFpQjtBQUFBLEVBQWdCO0FBQUEsT0FDNUM7QUFFUCxTQUFTLGVBQWU7QUFDeEIsU0FBcUIscUJBQXFCLHVCQUF1QjtBQUVqRSxTQUFTLHlCQUF5QjtBQUVsQyxNQUFNLGVBQTZCLENBQUMsU0FBUyxZQUFZLGFBQWE7QUFFdEUsU0FBUyxtQkFBa0M7QUFDekMsUUFBTSxPQUFPLE1BQU0sS0FBSyxDQUFDLE1BQU0sRUFBRSxlQUFlLFFBQVEsY0FBYyxFQUFFLGtCQUFrQixRQUFRLGFBQWE7QUFDL0csTUFBSSxLQUFNLFFBQU8sZ0JBQWdCLElBQUksRUFBRTtBQUN2QyxRQUFNLE9BQU8sUUFBUSxZQUFZO0FBQ2pDLFFBQU0sU0FBUyxhQUFhLE9BQU8sQ0FBQyxHQUFHLE1BQU8sS0FBSyxlQUFlLENBQUMsS0FBSyxLQUFLLGVBQWUsQ0FBQyxJQUFJLElBQUksQ0FBRTtBQUN2RyxRQUFNLElBQUksZUFBZSxNQUFNO0FBQy9CLElBQUUsY0FBYztBQUNoQixJQUFFLGdCQUFnQixLQUFLLGFBQWEsVUFBVSxPQUFPO0FBQ3JELElBQUUsYUFBYSxLQUFLLGFBQWEsVUFBVSxNQUFNO0FBQ2pELElBQUUsV0FBVztBQUNiLElBQUUsaUJBQWlCO0FBQ25CLElBQUUsT0FBTyxlQUFlLFFBQVEsWUFBWSxRQUFRLGVBQWUsQ0FBQztBQUNwRSxTQUFPO0FBQ1Q7QUFFTyxhQUFNLGNBQTBCO0FBQUEsRUFDckMsTUFBTSxNQUFNO0FBQ1YsVUFBTSxVQUFVLFFBQVE7QUFDeEIsVUFBTSxXQUFXLFVBQVUsTUFBTSxLQUFLLENBQUMsTUFBTSxFQUFFLE9BQU8sUUFBUSxNQUFNLElBQUk7QUFHeEUsVUFBTSxjQUFjLEVBQUUsVUFBVSxFQUFFLE9BQU8sZ0JBQWdCLE9BQU8sRUFBRSxPQUFPLFNBQVMsUUFBUSxRQUFRLEVBQUUsQ0FBQztBQUNyRyxVQUFNLE9BQU8sWUFBWSxXQUFXLElBQUk7QUFDeEMsVUFBTSxTQUFTLEVBQUUsT0FBTyxFQUFFLE9BQU8sZUFBZSxDQUFDO0FBQ2pELFVBQU0sUUFBUSxFQUFFLE9BQU8sRUFBRSxPQUFPLFFBQVEsQ0FBQztBQUN6QyxVQUFNLFlBQVksRUFBRSxRQUFRLEVBQUUsT0FBTyxjQUFjLE1BQU0sZ0JBQWdCLENBQUM7QUFDMUUsVUFBTSxlQUFlLEVBQUUsT0FBTyxFQUFFLE9BQU8sZ0JBQWdCLENBQUM7QUFDeEQsVUFBTSxZQUFZLEVBQUUsUUFBUSxFQUFFLE9BQU8sWUFBWSxNQUFNLFlBQVksUUFBUSxRQUFRLE1BQU0sRUFBRSxLQUFLLENBQUM7QUFDakcsVUFBTSxTQUFTLEVBQUUsUUFBUSxFQUFFLE9BQU8sV0FBVyxDQUFDO0FBRTlDLFVBQU0sWUFBWSxFQUFFLEtBQUssRUFBRSxNQUFNLElBQUksQ0FBQztBQUN0QyxVQUFNLGFBQWEsRUFBRSxLQUFLLEVBQUUsTUFBTSxJQUFJLENBQUM7QUFDdkMsVUFBTSxXQUFXLEVBQUUsS0FBSyxFQUFFLE1BQU0sSUFBSSxDQUFDO0FBQ3JDLFVBQU0sV0FBVyxFQUFFLEtBQUssRUFBRSxPQUFPLGNBQWMsTUFBTSxlQUFlLENBQUM7QUFFckUsVUFBTSxRQUFRO0FBQUEsTUFBRTtBQUFBLE1BQU8sRUFBRSxPQUFPLFFBQVE7QUFBQSxNQUN0QztBQUFBLE1BQ0EsRUFBRSxPQUFPLEVBQUUsT0FBTyxZQUFZLEdBQUcsUUFBUSxTQUFTO0FBQUEsTUFDbEQ7QUFBQSxNQUFRO0FBQUEsTUFDUjtBQUFBLFFBQUU7QUFBQSxRQUFPLEVBQUUsT0FBTyxlQUFlO0FBQUEsUUFDL0I7QUFBQSxRQUNBLEVBQUUsT0FBTyxFQUFFLE9BQU8saUJBQWlCLEdBQUcsWUFBWTtBQUFBLE1BQ3BEO0FBQUEsSUFDRjtBQUVBLGFBQVMsWUFBWSxRQUE0QjtBQUMvQyxZQUFNLE1BQU0sb0JBQW9CLFFBQVEsUUFBUSxZQUFZLEdBQUcsUUFBUSxRQUFRLElBQUk7QUFDbkYsV0FBSyxhQUFhLEtBQUssR0FBRyxDQUFDO0FBQUEsSUFDN0I7QUFFQSxhQUFTLFlBQVksR0FBdUI7QUFDMUMsZ0JBQVUsY0FBYyxHQUFHLEtBQUssTUFBTSxFQUFFLE1BQU0sZ0JBQWdCLEdBQUcsQ0FBQztBQUNsRSxpQkFBVyxjQUFjLEdBQUcsS0FBSyxNQUFNLEVBQUUsTUFBTSxrQkFBa0IsR0FBRyxDQUFDO0FBQ3JFLGVBQVMsY0FBYyxHQUFHLEtBQUssTUFBTSxFQUFFLE1BQU0sY0FBYyxHQUFHLENBQUM7QUFDL0QsVUFBSSxFQUFFLE1BQU0sWUFBWSxNQUFNO0FBQzVCLGlCQUFTLGNBQWMsVUFBVSxLQUFLLE1BQU0sRUFBRSxNQUFNLFlBQVksR0FBRyxDQUFDO0FBQ3BFLGlCQUFTLE1BQU0sUUFBUTtBQUFBLE1BQ3pCLFdBQVcsRUFBRSxNQUFNLGFBQWEsTUFBTTtBQUNwQyxpQkFBUyxjQUFjLGNBQWMsRUFBRSxNQUFNLFdBQVcsUUFBUSxDQUFDLENBQUM7QUFDbEUsaUJBQVMsTUFBTSxRQUFRO0FBQUEsTUFDekIsT0FBTztBQUNMLGlCQUFTLGNBQWM7QUFDdkIsaUJBQVMsTUFBTSxRQUFRO0FBQUEsTUFDekI7QUFBQSxJQUNGO0FBR0EsVUFBTSxTQUFTLFFBQVEsYUFBYTtBQUNwQyxRQUFJLFVBQVUsT0FBTyxRQUFRO0FBQzNCLGtCQUFZLE9BQU8sTUFBTTtBQUN6QixrQkFBWSxPQUFPLE1BQU07QUFDekIsZ0JBQVUsY0FBYztBQUFBLElBQzFCLE9BQU87QUFDTCxZQUFNLE9BQU8sUUFBUSxpQkFBaUI7QUFDdEMsa0JBQVksS0FBSyxPQUFPLENBQUM7QUFBQSxJQUMzQjtBQUdBLFVBQU0sVUFBVSxFQUFFLFVBQVUsRUFBRSxPQUFPLFVBQVUsSUFBSSxFQUFFLFFBQVEsTUFBTTtBQUNqRSxjQUFRLGNBQWMsUUFBUSxLQUFLO0FBQ25DLHNCQUFnQjtBQUNoQixtQkFBYTtBQUNiLGdCQUFVO0FBQUEsSUFDWixFQUFFLEVBQUUsQ0FBQztBQUNMLGVBQVcsT0FBTyxDQUFDLFNBQVMsV0FBVyxTQUFTLE9BQU8sR0FBWTtBQUNqRSxZQUFNLEtBQUssRUFBRSxZQUFZLEVBQUUsT0FBTyxFQUFFLE9BQU8sZUFBZSxHQUFHLEVBQUUsRUFBRSxDQUFDO0FBQ2xFLGlCQUFXLEtBQUssVUFBVSxPQUFPLENBQUMsTUFBTSxFQUFFLGFBQWEsR0FBRyxHQUFHO0FBQzNELFdBQUcsT0FBTyxFQUFFLFVBQVUsRUFBRSxPQUFPLEVBQUUsT0FBTyxFQUFFLEdBQUcsR0FBRyxNQUFNLEdBQUcsRUFBRSxJQUFJLEdBQUcsQ0FBQyxDQUFDO0FBQUEsTUFDdEU7QUFDQSxjQUFRLE9BQU8sRUFBRTtBQUFBLElBQ25CO0FBQ0EsWUFBUSxRQUFRLFFBQVE7QUFFeEIsVUFBTSxRQUFRLEVBQUUsVUFBVSxFQUFFLE9BQU8sVUFBVSxJQUFJLEVBQUUsUUFBUSxNQUFNO0FBQy9ELGNBQVEsaUJBQWlCLE1BQU0sS0FBSztBQUNwQyxnQkFBVSxJQUFJLFFBQVEsU0FBUyxFQUFFLFFBQVE7QUFDekMsbUJBQWE7QUFDYixnQkFBVTtBQUFBLElBQ1osRUFBRSxFQUFFLENBQUM7QUFDTCxlQUFXLE9BQU8sQ0FBQyxRQUFRLFNBQVMsUUFBUSxVQUFVLFdBQVcsR0FBWTtBQUMzRSxZQUFNLEtBQUssRUFBRSxZQUFZLEVBQUUsT0FBTyxFQUFFLE9BQU8sY0FBYyxHQUFHLEVBQUUsRUFBRSxDQUFDO0FBQ2pFLGlCQUFXLEtBQUssYUFBYSxPQUFPLENBQUMsTUFBTSxFQUFFLFlBQVksR0FBRyxHQUFHO0FBQzdELFdBQUcsT0FBTyxFQUFFLFVBQVUsRUFBRSxPQUFPLEVBQUUsT0FBTyxFQUFFLEdBQUcsR0FBRyxNQUFNLEVBQUUsS0FBSyxDQUFDLENBQUM7QUFBQSxNQUNqRTtBQUNBLFlBQU0sT0FBTyxFQUFFO0FBQUEsSUFDakI7QUFDQSxVQUFNLFFBQVEsUUFBUTtBQUV0QixhQUFTLFFBQVEsR0FBbUI7QUFDbEMsYUFBTyxJQUFJLEtBQUssTUFBTSxDQUFDLE9BQU8sTUFBTSxDQUFDLE1BQU0sSUFBSSxJQUFJLFFBQVEsSUFBSSxPQUFPLElBQUksSUFBSSxDQUFDLENBQUM7QUFBQSxJQUNsRjtBQUNBLFVBQU0sWUFBWSxVQUFVLFFBQVE7QUFBQSxNQUNsQyxLQUFLO0FBQUEsTUFBRyxLQUFLO0FBQUEsTUFBSyxNQUFNO0FBQUEsTUFBRyxPQUFPLFFBQVEsU0FBUyxFQUFFO0FBQUEsTUFDckQsUUFBUSxDQUFDLE1BQU0sUUFBUSxDQUFDO0FBQUEsTUFDeEIsVUFBVSxDQUFDLE1BQU07QUFDZixhQUFLLFFBQVEsa0JBQWtCLFFBQVEsZUFBZSxDQUFDO0FBQ3ZELHFCQUFhO0FBQ2Isa0JBQVU7QUFBQSxNQUNaO0FBQUEsSUFDRixDQUFDO0FBRUQsVUFBTSxXQUFXLEVBQUUsT0FBTyxFQUFFLE9BQU8sU0FBUyxPQUFPLEVBQUUsU0FBUyxhQUFhLFlBQVksaUJBQWlCLEVBQUUsQ0FBQztBQUMzRyxhQUFTLGtCQUF3QjtBQUMvQixZQUFNLFFBQVE7QUFDZCxZQUFNLElBQUksUUFBUSxZQUFZO0FBQzlCLGFBQU8sY0FBYyxlQUFlLEVBQUUsUUFBUTtBQUM5QyxhQUFPLFlBQVksa0JBQWtCLEVBQUUsUUFBUTtBQUMvQyxlQUFTO0FBQUEsUUFDUDtBQUFBLFVBQUU7QUFBQSxVQUFPLEVBQUUsT0FBTyw0QkFBNEI7QUFBQSxVQUM1QyxFQUFFLEtBQUssRUFBRSxPQUFPLEVBQUUsVUFBVSxTQUFTLEdBQUcsTUFBTSxFQUFFLEtBQUssQ0FBQztBQUFBLFVBQ3RELE1BQU0sZUFBZSxFQUFFLFFBQVEsR0FBRyxFQUFFLFFBQVE7QUFBQSxRQUM5QztBQUFBLFFBQ0EsRUFBRSxLQUFLLEVBQUUsT0FBTyxjQUFjLE9BQU8sRUFBRSxVQUFVLFVBQVUsUUFBUSxhQUFhLEdBQUcsTUFBTSxFQUFFLEtBQUssQ0FBQztBQUFBLFFBQ2pHO0FBQUEsVUFBRTtBQUFBLFVBQU8sRUFBRSxPQUFPLGlCQUFpQixPQUFPLEVBQUUsS0FBSyxPQUFPLEVBQUU7QUFBQSxVQUN4RCxHQUFHLGFBQWEsSUFBSSxDQUFDLE1BQU07QUFBQSxZQUFFO0FBQUEsWUFBUSxFQUFFLE9BQU8sTUFBTSxTQUFTLEVBQUUsRUFBRSxHQUFHLE9BQU8sRUFBRSxNQUFNLElBQUksR0FBRyxPQUFPLFlBQVksQ0FBQyxFQUFFLEtBQUs7QUFBQSxZQUNuSCxFQUFFLEtBQUssRUFBRSxPQUFPLEVBQUUsT0FBTyxRQUFRLFFBQVEsTUFBTSxFQUFFLEdBQUcsRUFBRSxLQUFLO0FBQUEsY0FDekQsT0FBTyxFQUFFLE9BQU8sR0FBRyxLQUFLLE1BQU0sRUFBRSxlQUFlLENBQUMsSUFBSSxHQUFHLENBQUMsS0FBSyxZQUFZLE1BQU0sZ0JBQWdCLFlBQVksTUFBTSxhQUFhLFlBQVksVUFBVTtBQUFBLFlBQ3RKLENBQUMsQ0FBQztBQUFBLFlBQ0YsR0FBRyxZQUFZLENBQUMsRUFBRSxLQUFLLElBQUksS0FBSyxNQUFNLEVBQUUsZUFBZSxDQUFDLElBQUksR0FBRyxDQUFDO0FBQUEsVUFDbEUsQ0FBQztBQUFBLFFBQ0g7QUFBQSxNQUNGO0FBQUEsSUFDRjtBQUNBLG9CQUFnQjtBQUdoQixVQUFNLGNBQStDLENBQUM7QUFDdEQsVUFBTSxhQUFhLEVBQUUsT0FBTyxFQUFFLE9BQU8sZUFBZSxDQUFDO0FBQ3JELGVBQVcsS0FBSyxjQUFjO0FBQzVCLFlBQU0sT0FBTyxZQUFZLENBQUM7QUFDMUIsWUFBTSxXQUFXLE1BQU0sZ0JBQWdCLHlEQUNuQyxNQUFNLGFBQWEseURBQ25CO0FBQ0osWUFBTSxPQUFPO0FBQUEsUUFBRTtBQUFBLFFBQU87QUFBQSxVQUNwQixPQUFPLGVBQWUsUUFBUSxRQUFRLFdBQVcsSUFBSSxhQUFhLEVBQUU7QUFBQSxVQUNwRSxJQUFJLEVBQUUsT0FBTyxNQUFNLGFBQWEsQ0FBQyxFQUFFO0FBQUEsUUFDckM7QUFBQSxRQUNFLEVBQUUsUUFBUSxFQUFFLE9BQU8sY0FBYyxPQUFPLEVBQUUsWUFBWSxTQUFTLEVBQUUsQ0FBQztBQUFBLFFBQ2xFO0FBQUEsVUFBRTtBQUFBLFVBQU8sRUFBRSxPQUFPLEVBQUUsVUFBVSxJQUFJLEVBQUU7QUFBQSxVQUNsQyxFQUFFLE9BQU8sRUFBRSxPQUFPLFVBQVUsR0FBRyxLQUFLLE1BQU0sTUFBTSxNQUFNLGdCQUFnQixZQUFZLE1BQU0sYUFBYSxRQUFRLE1BQU0sTUFBTSxnQkFBZ0IsT0FBTyxFQUFFLENBQUM7QUFBQSxVQUNuSixFQUFFLE9BQU8sRUFBRSxPQUFPLFdBQVcsTUFBTSxLQUFLLEtBQUssQ0FBQztBQUFBLFFBQ2hEO0FBQUEsTUFDRjtBQUNBLGtCQUFZLENBQUMsSUFBSTtBQUNqQixpQkFBVyxPQUFPLElBQUk7QUFBQSxJQUN4QjtBQUVBLFVBQU0sWUFBWSxFQUFFLE9BQU8sRUFBRSxPQUFPLFFBQVEsQ0FBQztBQUM3QyxVQUFNLGVBQWUsRUFBRSxVQUFVLEVBQUUsT0FBTyxVQUFVLElBQUksRUFBRSxRQUFRLE1BQU07QUFDdEUsY0FBUSxhQUFhLEVBQUUsZ0JBQWlCLGFBQW1DLE1BQTBCLENBQUM7QUFDdEcsZ0JBQVU7QUFBQSxJQUNaLEVBQUUsRUFBRSxDQUFDO0FBQ0wsaUJBQWE7QUFBQSxNQUNYLEVBQUUsVUFBVSxFQUFFLE9BQU8sRUFBRSxPQUFPLE9BQU8sR0FBRyxNQUFNLDBCQUEwQixDQUFDO0FBQUEsTUFDekUsRUFBRSxVQUFVLEVBQUUsT0FBTyxFQUFFLE9BQU8sUUFBUSxHQUFHLE1BQU0sa0JBQWtCLENBQUM7QUFBQSxJQUNwRTtBQUNBLGlCQUFhLFFBQVEsUUFBUSxRQUFRO0FBQ3JDLGNBQVUsT0FBTyxFQUFFLFNBQVMsRUFBRSxPQUFPLGVBQWUsTUFBTSxVQUFVLENBQUMsR0FBRyxZQUFZO0FBQ3BGLGNBQVUsVUFBVSxPQUFPLFVBQVUsUUFBUSxRQUFRLFdBQVcsVUFBVTtBQUUxRSxhQUFTLGFBQWEsR0FBcUI7QUFDekMsY0FBUSxhQUFhLEVBQUUsUUFBUSxFQUFFLEdBQUcsUUFBUSxZQUFZLENBQUMsRUFBRSxJQUFJLEVBQUU7QUFDakUsaUJBQVcsS0FBSyxhQUFjLGFBQVksQ0FBQyxFQUFFLFVBQVUsT0FBTyxZQUFZLE1BQU0sQ0FBQztBQUNqRixnQkFBVSxjQUFjLFlBQVksQ0FBQyxFQUFFO0FBQ3ZDLGdCQUFVLFVBQVUsT0FBTyxVQUFVLE1BQU0sVUFBVTtBQUNyRCxVQUFJLE1BQU0sV0FBWSxTQUFRLGFBQWEsRUFBRSxnQkFBZ0IsT0FBTyxDQUFDO0FBQ3JFLG1CQUFhO0FBQ2IsZ0JBQVU7QUFBQSxJQUNaO0FBRUEsVUFBTSxlQUFlLFVBQVUsUUFBUSxFQUFFLEtBQUssR0FBRyxLQUFLLElBQUksTUFBTSxHQUFHLE9BQU8sUUFBUSxRQUFRLGFBQWEsTUFBTSxNQUFNLFVBQVUsQ0FBQyxNQUFNO0FBQUUsY0FBUSxhQUFhLEVBQUUsYUFBYSxFQUFFLENBQUM7QUFBRyxtQkFBYTtBQUFHLGdCQUFVO0FBQUEsSUFBRyxFQUFFLENBQUM7QUFDaE4sVUFBTSxpQkFBaUIsVUFBVSxNQUFNLEVBQUUsS0FBSyxLQUFLLEtBQUssR0FBRyxNQUFNLE1BQU0sT0FBTyxRQUFRLFFBQVEsZUFBZSxRQUFRLENBQUMsTUFBTSxHQUFHLEtBQUssTUFBTSxJQUFJLEdBQUcsQ0FBQyxLQUFLLFVBQVUsQ0FBQyxNQUFNO0FBQUUsY0FBUSxhQUFhLEVBQUUsZUFBZSxFQUFFLENBQUM7QUFBRyxtQkFBYTtBQUFHLGdCQUFVO0FBQUEsSUFBRyxFQUFFLENBQUM7QUFDdFAsVUFBTSxpQkFBaUIsVUFBVSxRQUFRLEVBQUUsS0FBSyxLQUFLLEtBQUssR0FBRyxNQUFNLE1BQU0sT0FBTyxRQUFRLFFBQVEsVUFBVSxRQUFRLENBQUMsTUFBTSxHQUFHLEtBQUssTUFBTSxJQUFJLEdBQUcsQ0FBQyxLQUFLLFVBQVUsQ0FBQyxNQUFNO0FBQUUsY0FBUSxhQUFhLEVBQUUsVUFBVSxFQUFFLENBQUM7QUFBRyxtQkFBYTtBQUFHLGdCQUFVO0FBQUEsSUFBRyxFQUFFLENBQUM7QUFDOU8sVUFBTSxhQUFhLFVBQVUsUUFBUSxFQUFFLEtBQUssS0FBSyxLQUFLLEdBQUcsTUFBTSxNQUFNLE9BQU8sUUFBUSxRQUFRLFlBQVksUUFBUSxDQUFDLE1BQU0sR0FBRyxLQUFLLE1BQU0sSUFBSSxHQUFHLENBQUMsS0FBSyxVQUFVLENBQUMsTUFBTTtBQUFFLGNBQVEsYUFBYSxFQUFFLFlBQVksRUFBRSxDQUFDO0FBQUcsbUJBQWE7QUFBRyxnQkFBVTtBQUFBLElBQUcsRUFBRSxDQUFDO0FBRTlPLFVBQU0sV0FBVyxFQUFFLFFBQVEsRUFBRSxPQUFPLFFBQVEsTUFBTSxHQUFHLENBQUM7QUFDdEQsVUFBTSxXQUFXLEVBQUUsUUFBUSxFQUFFLE9BQU8scUJBQXFCLE1BQU0sY0FBYyxDQUFDO0FBQzlFLGFBQVMsZUFBcUI7QUFDNUIsWUFBTSxRQUFRLFFBQVEsU0FBUztBQUMvQixZQUFNLEtBQUssa0JBQWtCLFFBQVEsWUFBWSxRQUFRLGVBQWUsTUFBTSxVQUFVLFFBQVEsT0FBTztBQUN2RyxlQUFTLGNBQWMsU0FBUyxFQUFFLFdBQVcsUUFBUSxRQUFRLEtBQUssU0FBUyxFQUFFLEVBQUUsU0FBUyxHQUFHLEdBQUcsQ0FBQztBQUFBLElBQ2pHO0FBQ0EsaUJBQWE7QUFDYixhQUFTLFlBQWtCO0FBQUUsZUFBUyxVQUFVLE9BQU8sUUFBUTtBQUFBLElBQUc7QUFHbEUsUUFBSSxVQUFVO0FBQ2QsUUFBSSxZQUFZO0FBQ2hCLFFBQUksUUFBUTtBQUVaLFVBQU0sU0FBUyxFQUFFLFVBQVUsRUFBRSxPQUFPLDZCQUE2QixPQUFPLEVBQUUsU0FBUyxRQUFRLFVBQVUsT0FBTyxHQUFHLE1BQU0saUJBQWlCLENBQUM7QUFDdkksVUFBTSxlQUFlLEVBQUUsVUFBVSxFQUFFLE9BQU8saUJBQWlCLE1BQU0sV0FBVyxDQUFDO0FBQzdFLFVBQU0sWUFBWSxFQUFFLFVBQVUsRUFBRSxPQUFPLGlCQUFpQixNQUFNLFVBQVUsQ0FBQztBQUN6RSxVQUFNLFVBQVUsRUFBRSxVQUFVLEVBQUUsT0FBTywwQkFBMEIsT0FBTyxFQUFFLFNBQVMsT0FBTyxHQUFHLE1BQU0sYUFBYSxDQUFDO0FBRS9HLFVBQU0sbUJBQW1CO0FBQUEsTUFBRTtBQUFBLE1BQVksRUFBRSxPQUFPLEVBQUUsUUFBUSxRQUFRLFFBQVEsS0FBSyxTQUFTLEtBQUssVUFBVSxJQUFJLEVBQUU7QUFBQSxNQUMzRztBQUFBLFFBQUU7QUFBQSxRQUFPLEVBQUUsT0FBTyxRQUFRO0FBQUEsUUFDeEIsRUFBRSxTQUFTLEVBQUUsT0FBTyxlQUFlLE1BQU0sU0FBUyxDQUFDO0FBQUEsUUFBRztBQUFBLE1BQ3hEO0FBQUEsTUFDQTtBQUFBLFFBQUU7QUFBQSxRQUFPLEVBQUUsT0FBTyxRQUFRO0FBQUEsUUFDeEIsRUFBRSxTQUFTLEVBQUUsT0FBTyxlQUFlLE1BQU0sU0FBUyxDQUFDO0FBQUEsUUFBRztBQUFBLE1BQ3hEO0FBQUEsTUFDQSxVQUFVO0FBQUEsTUFDVjtBQUFBLE1BQ0E7QUFBQSxRQUFFO0FBQUEsUUFBTyxFQUFFLE9BQU8sU0FBUyxPQUFPLEVBQUUsV0FBVyxPQUFPLEVBQUU7QUFBQSxRQUN0RCxFQUFFLFNBQVMsRUFBRSxPQUFPLGVBQWUsTUFBTSxTQUFTLENBQUM7QUFBQSxRQUFHO0FBQUEsTUFDeEQ7QUFBQSxNQUNBO0FBQUEsTUFDQTtBQUFBLFFBQUU7QUFBQSxRQUFPLEVBQUUsT0FBTyxTQUFTLE9BQU8sRUFBRSxXQUFXLE9BQU8sRUFBRTtBQUFBLFFBQ3RELEVBQUUsU0FBUyxFQUFFLE9BQU8sZUFBZSxNQUFNLFdBQVcsQ0FBQztBQUFBLFFBQ3JELGFBQWE7QUFBQSxRQUFJLGVBQWU7QUFBQSxRQUFJLGVBQWU7QUFBQSxRQUFJLFdBQVc7QUFBQSxNQUNwRTtBQUFBLElBQ0Y7QUFFQSxhQUFTLHVCQUF1QixHQUF3QjtBQUN0RCxpQkFBVyxLQUFLLGFBQWMsYUFBWSxDQUFDLEVBQUUsVUFBVSxPQUFPLFlBQVksTUFBTSxFQUFFLE1BQU07QUFDeEYsZ0JBQVUsY0FBYyxZQUFZLEVBQUUsTUFBTSxFQUFFO0FBQzlDLGdCQUFVLFVBQVUsT0FBTyxVQUFVLEVBQUUsV0FBVyxVQUFVO0FBQzVELG1CQUFhLFFBQVEsRUFBRTtBQUN2QixtQkFBYSxJQUFJLEVBQUUsV0FBVztBQUM5QixxQkFBZSxJQUFJLEVBQUUsYUFBYTtBQUNsQyxxQkFBZSxJQUFJLEVBQUUsUUFBUTtBQUM3QixpQkFBVyxJQUFJLEVBQUUsVUFBVTtBQUMzQixtQkFBYTtBQUFBLElBQ2Y7QUFFQSxhQUFTLEtBQUssSUFBMkI7QUFDdkMsYUFBTyxJQUFJLFFBQVEsQ0FBQyxRQUFRLFdBQVcsS0FBSyxFQUFFLENBQUM7QUFBQSxJQUNqRDtBQUVBLGFBQVMsY0FBYyxNQUE4QixVQUFpQztBQUNwRixVQUFJLENBQUMsUUFBUSxLQUFLLElBQUksU0FBUyxFQUFHLFFBQU8sS0FBSyxXQUFXLEdBQUc7QUFDNUQsYUFBTyxNQUFNLFVBQVU7QUFDdkIsWUFBTSxPQUFPLE1BQU0sc0JBQXNCO0FBQ3pDLFlBQU0sT0FBTyxLQUFLLElBQUksSUFBSSxLQUFLLElBQUksS0FBSyxLQUFLLFlBQVksSUFBSSxLQUFLLFFBQVEsSUFBSSxDQUFDO0FBQy9FLGFBQU8sTUFBTSxRQUFRLEdBQUcsSUFBSTtBQUM1QixhQUFPLE1BQU0sU0FBUyxHQUFHLElBQUk7QUFDN0IsYUFBTyxNQUFNLFNBQVM7QUFDdEIsYUFBTyxNQUFNLFlBQVk7QUFDekIsWUFBTSxLQUFLLFlBQVksSUFBSTtBQUMzQixhQUFPLElBQUksUUFBUSxDQUFDLFlBQVk7QUFDOUIsY0FBTSxPQUFPLENBQUMsUUFBZ0I7QUFDNUIsY0FBSSxXQUFXO0FBQUUsbUJBQU8sTUFBTSxVQUFVO0FBQVEsb0JBQVE7QUFBRztBQUFBLFVBQVE7QUFDbkUsZ0JBQU0sSUFBSSxLQUFLLElBQUksSUFBSSxNQUFNLE1BQU0sUUFBUTtBQUMzQyxnQkFBTSxJQUFJLEtBQUssS0FBSyxJQUFJLFNBQVM7QUFDakMsZ0JBQU0sSUFBSSxLQUFLLElBQUksS0FBSyxJQUFJLFNBQVMsR0FBRyxLQUFLLE1BQU0sQ0FBQyxDQUFDO0FBQ3JELGdCQUFNLEtBQUssSUFBSTtBQUNmLGdCQUFNLENBQUMsSUFBSSxFQUFFLElBQUksS0FBSyxJQUFJLENBQUM7QUFDM0IsZ0JBQU0sQ0FBQyxJQUFJLEVBQUUsSUFBSSxLQUFLLElBQUksSUFBSSxDQUFDO0FBQy9CLGdCQUFNLEtBQUssTUFBTSxLQUFLLE1BQU0sTUFBTSxLQUFLO0FBQ3ZDLGdCQUFNLEtBQUssTUFBTSxLQUFLLE1BQU0sTUFBTSxLQUFLO0FBQ3ZDLGlCQUFPLE1BQU0sT0FBTyxHQUFHLENBQUM7QUFDeEIsaUJBQU8sTUFBTSxNQUFNLEdBQUcsQ0FBQztBQUN2QixjQUFJLElBQUksRUFBRyxTQUFRLHNCQUFzQixJQUFJO0FBQUEsZUFDeEM7QUFBRSxtQkFBTyxNQUFNLFVBQVU7QUFBUSxvQkFBUTtBQUFBLFVBQUc7QUFBQSxRQUNuRDtBQUNBLGdCQUFRLHNCQUFzQixJQUFJO0FBQUEsTUFDcEMsQ0FBQztBQUFBLElBQ0g7QUFFQSxtQkFBZSxlQUE4QjtBQUMzQyxVQUFJLFFBQVM7QUFDYixnQkFBVTtBQUNWLGFBQU8sV0FBVztBQUNsQix1QkFBaUIsV0FBVztBQUM1QixlQUFTLFVBQVUsSUFBSSxRQUFRO0FBQy9CLGtCQUFZO0FBQ1osY0FBUSxtQkFBbUI7QUFDM0IsWUFBTSxNQUFNLFFBQVEsaUJBQWlCO0FBQ3JDLFlBQU0sU0FBUyxRQUFRLFFBQVE7QUFDL0IsbUJBQWEsTUFBTSxRQUFRO0FBQzNCLGdCQUFVLGNBQWM7QUFDeEIsa0JBQVksSUFBSSxPQUFPLENBQUM7QUFDeEIsVUFBSTtBQUNGLGlCQUFTLElBQUksR0FBRyxJQUFJLFFBQVEsS0FBSztBQUMvQixjQUFJLFVBQVc7QUFDZixvQkFBVSxjQUFjLEtBQUssSUFBSSxDQUFDLElBQUksTUFBTTtBQUM1QyxjQUFJLFVBQVUsQ0FBQztBQUNmLGdCQUFNLE9BQU8sSUFBSSxPQUFPO0FBQ3hCLHNCQUFZLElBQUk7QUFDaEIsc0JBQVksSUFBSTtBQUNoQix1QkFBYSxNQUFNLFFBQVEsR0FBRyxLQUFLLE9BQVEsSUFBSSxLQUFLLFNBQVUsR0FBRyxDQUFDO0FBQ2xFLGdCQUFNLFFBQVEsSUFBSSxZQUFZLENBQUMsS0FBSyxDQUFDO0FBQ3JDLGdCQUFNLGNBQWMsTUFBTSxDQUFDLEdBQUcsR0FBRztBQUNqQyxjQUFJLFVBQVc7QUFDZixnQkFBTSxLQUFLLEVBQUU7QUFBQSxRQUNmO0FBQ0EsY0FBTSxTQUFTLElBQUksT0FBTztBQUMxQixnQkFBUSxvQkFBb0IsS0FBSyxNQUFNO0FBQ3ZDLGdCQUFRO0FBQUEsVUFBUTtBQUFBLFVBQ2QsUUFBUSxZQUFZLFFBQVEsUUFBUSxNQUFNLEVBQUUsSUFBSSxJQUFJLE1BQU0sU0FBUyxLQUFLLE1BQU0sUUFBUSxRQUFRLGdCQUFnQixHQUFHLENBQUMsUUFBUSxLQUFLLE1BQU0sUUFBUSxRQUFRLGFBQWEsR0FBRyxDQUFDO0FBQUEsUUFBRztBQUMzSyxrQkFBVSxjQUFjLGVBQWUsa0JBQWtCLFFBQVEsWUFBWSxRQUFRLGVBQWUsUUFBUSxTQUFTLEVBQUUsVUFBVSxRQUFRLE9BQU8sRUFBRSxNQUFNLEdBQUcsQ0FBQyxDQUFDO0FBQzdKLGNBQU0sZ0JBQWdCLFNBQVM7QUFBQSxNQUNqQyxVQUFFO0FBQ0Esa0JBQVU7QUFDVixlQUFPLFdBQVc7QUFDbEIseUJBQWlCLFdBQVc7QUFDNUIsZUFBTyxNQUFNLFVBQVU7QUFBQSxNQUN6QjtBQUFBLElBQ0Y7QUFFQSxXQUFPLGlCQUFpQixTQUFTLE1BQU0sS0FBSyxhQUFhLENBQUM7QUFDMUQsaUJBQWEsaUJBQWlCLFNBQVMsTUFBTTtBQUMzQyxZQUFNLElBQUksaUJBQWlCO0FBQzNCLGNBQVEsbUJBQW1CLEdBQUcsUUFBUTtBQUN0Qyw2QkFBdUIsQ0FBQztBQUN4QixZQUFNLHNCQUFzQixTQUFTO0FBQ3JDLFdBQUssYUFBYTtBQUFBLElBQ3BCLENBQUM7QUFDRCxjQUFVLGlCQUFpQixTQUFTLE1BQU07QUFDeEMsWUFBTUEsVUFBUyxRQUFRLGNBQWM7QUFDckMsWUFBTSxRQUFRLGdCQUFnQkEsUUFBTyxPQUFPLFFBQVEsWUFBWSxHQUFHLFFBQVEsT0FBTztBQUNsRixVQUFJLE1BQU0sYUFBYUEsUUFBTyxPQUFPLFlBQVksTUFBTSxPQUFPLFdBQVdBLFFBQU8sT0FBTyxPQUFPLFFBQVE7QUFDcEcsY0FBTSxrQkFBa0IsTUFBTSxTQUFTLFNBQVMsRUFBRSxFQUFFLFNBQVMsR0FBRyxHQUFHLENBQUMsSUFBSSxXQUFXLElBQUk7QUFDdkYsZ0JBQVEsUUFBUSxXQUFXLG1CQUFtQixNQUFNLFNBQVMsU0FBUyxFQUFFLENBQUMsR0FBRztBQUFBLE1BQzlFLE9BQU87QUFDTCxjQUFNLG1CQUFtQixPQUFPO0FBQUEsTUFDbEM7QUFBQSxJQUNGLENBQUM7QUFDRCxZQUFRLGlCQUFpQixTQUFTLE1BQU07QUFDdEMsY0FBUSxRQUFRLFNBQVMsU0FBUztBQUNsQyxlQUFTLE9BQU87QUFBQSxJQUNsQixDQUFDO0FBR0QsUUFBSSxTQUFTO0FBQ1gsY0FBUSxRQUFRLFFBQVE7QUFDeEIsWUFBTSxRQUFRLFFBQVE7QUFDdEIsY0FBUSxXQUFXO0FBQ25CLFlBQU0sV0FBVztBQUNqQixnQkFBVSxNQUFNLFdBQVc7QUFDM0IsZ0JBQVUsR0FBRyxVQUFVLElBQUksYUFBYTtBQUFBLElBQzFDO0FBRUEsVUFBTSxhQUFhLFdBQVc7QUFBQSxNQUFFO0FBQUEsTUFBTyxFQUFFLE9BQU8sbUJBQW1CO0FBQUEsTUFDakUsRUFBRSxRQUFRLEVBQUUsT0FBTyxVQUFVLE1BQU0sS0FBSyxDQUFDO0FBQUEsTUFDekM7QUFBQSxRQUFFO0FBQUEsUUFBTyxFQUFFLE9BQU8sRUFBRSxNQUFNLElBQUksRUFBRTtBQUFBLFFBQzlCLEVBQUUsS0FBSyxFQUFFLE1BQU0sUUFBUSxPQUFPLFFBQVMsWUFBWSxDQUFDLEVBQUUsU0FBUyxHQUFHLEdBQUcsQ0FBQyxNQUFNLFNBQVMsS0FBSyxHQUFHLENBQUM7QUFBQSxRQUM5RixFQUFFLE9BQU8sRUFBRSxNQUFNLFNBQVMsVUFBVSxPQUFPLEVBQUUsV0FBVyxNQUFNLEVBQUUsQ0FBQztBQUFBLE1BQ25FO0FBQUEsTUFDQSxFQUFFLFVBQVUsRUFBRSxPQUFPLHdCQUF3QixJQUFJLEVBQUUsT0FBTyxNQUFNO0FBQUUsaUJBQVMsT0FBTztBQUFBLE1BQVUsRUFBRSxHQUFHLE1BQU0sT0FBTyxDQUFDO0FBQUEsSUFDakgsSUFBSSxFQUFFLEtBQUs7QUFFWCxTQUFLO0FBQUEsTUFDSDtBQUFBLFFBQUU7QUFBQSxRQUFPLEVBQUUsT0FBTyxZQUFZO0FBQUEsUUFDNUI7QUFBQSxVQUFFO0FBQUEsVUFBTyxDQUFDO0FBQUEsVUFDUixFQUFFLE1BQU0sQ0FBQyxHQUFHLGVBQWU7QUFBQSxVQUMzQixFQUFFLEtBQUssRUFBRSxPQUFPLE9BQU8sTUFBTSw2RkFBNkYsQ0FBQztBQUFBLFFBQzdIO0FBQUEsTUFDRjtBQUFBLE1BQ0E7QUFBQSxNQUNBO0FBQUEsUUFBRTtBQUFBLFFBQU8sRUFBRSxPQUFPLFNBQVM7QUFBQSxRQUN6QjtBQUFBLFVBQUU7QUFBQSxVQUFPLENBQUM7QUFBQSxVQUNSO0FBQUEsWUFBRTtBQUFBLFlBQVcsRUFBRSxPQUFPLFFBQVE7QUFBQSxZQUM1QixFQUFFLE9BQU8sRUFBRSxPQUFPLGNBQWMsR0FBRyxFQUFFLFFBQVEsRUFBRSxPQUFPLFdBQVcsTUFBTSxJQUFJLENBQUMsR0FBRyxXQUFXLFFBQVE7QUFBQSxZQUNsRztBQUFBLFlBQ0EsRUFBRSxPQUFPLEVBQUUsT0FBTyxRQUFRLEdBQUcsUUFBUTtBQUFBLFVBQ3ZDO0FBQUEsVUFDQTtBQUFBLFlBQUU7QUFBQSxZQUFXLEVBQUUsT0FBTyxRQUFRO0FBQUEsWUFDNUIsRUFBRSxPQUFPLEVBQUUsT0FBTyxjQUFjLEdBQUcsRUFBRSxRQUFRLEVBQUUsT0FBTyxXQUFXLE1BQU0sSUFBSSxDQUFDLEdBQUcsTUFBTTtBQUFBLFlBQ3JGLEVBQUUsT0FBTyxFQUFFLE9BQU8sVUFBVSxHQUFHLE1BQU07QUFBQSxZQUNyQyxFQUFFLE9BQU8sRUFBRSxPQUFPLGdCQUFnQixHQUFHLGNBQWMsU0FBUztBQUFBLFlBQzVELEVBQUUsT0FBTyxFQUFFLE9BQU8sUUFBUSxHQUFHLE9BQU87QUFBQSxVQUN0QztBQUFBLFFBQ0Y7QUFBQSxRQUNBO0FBQUEsVUFBRTtBQUFBLFVBQU8sQ0FBQztBQUFBLFVBQ1I7QUFBQSxZQUFFO0FBQUEsWUFBVyxFQUFFLE9BQU8sbUJBQW1CO0FBQUEsWUFDdkMsRUFBRSxPQUFPLEVBQUUsT0FBTyxjQUFjLEdBQUcsaUJBQWlCO0FBQUEsWUFDcEQ7QUFBQSxZQUNBO0FBQUEsY0FBRTtBQUFBLGNBQU8sRUFBRSxPQUFPLGFBQWE7QUFBQSxjQUM3QixFQUFFLE9BQU8sRUFBRSxPQUFPLFlBQVksR0FBRyxXQUFXLEVBQUUsUUFBUSxFQUFFLE1BQU0sU0FBUyxDQUFDLENBQUM7QUFBQSxjQUN6RSxFQUFFLE9BQU8sRUFBRSxPQUFPLFlBQVksR0FBRyxZQUFZLEVBQUUsUUFBUSxFQUFFLE1BQU0sU0FBUyxDQUFDLENBQUM7QUFBQSxjQUMxRSxFQUFFLE9BQU8sRUFBRSxPQUFPLFlBQVksR0FBRyxVQUFVLEVBQUUsUUFBUSxFQUFFLE1BQU0sU0FBUyxDQUFDLENBQUM7QUFBQSxZQUMxRTtBQUFBLFlBQ0E7QUFBQSxZQUNBLEVBQUUsS0FBSyxFQUFFLE9BQU8sYUFBYSxHQUFHLHFEQUFxRDtBQUFBLFVBQ3ZGO0FBQUEsUUFDRjtBQUFBLE1BQ0Y7QUFBQSxJQUNGO0FBRUEsV0FBTyxNQUFNO0FBQUUsa0JBQVk7QUFBTSwyQkFBcUIsS0FBSztBQUFHLGdCQUFVO0FBQUEsSUFBTztBQUFBLEVBQ2pGO0FBQ0Y7IiwibmFtZXMiOlsiY2FjaGVkIl19