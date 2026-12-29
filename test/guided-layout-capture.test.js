import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { architectureFingerprintSource } from '../public/theme-architecture-fingerprint.js';
import { visualEvidenceItemsForMission, isVisualEvidenceComplete } from '../public/theme-guided-capture-evidence.js';
import { buildEvidenceZip } from '../public/layout-evidence-export.js';

const html = await readFile(new URL('../public/theme.html', import.meta.url), 'utf8');
const capture = await readFile(new URL('../public/theme-guided-capture.js', import.meta.url), 'utf8');
const companion = await readFile(new URL('../apps/layout-camera/src/main.js', import.meta.url), 'utf8');

test('XML window requires a deliberate Examinar meu tema action after selecting or restoring the XML', () => {
  assert.match(html, /id="examineTheme" class="button" type="button" disabled>Examinar meu tema/);
  assert.match(html, /examine\.addEventListener\('click'/);
  assert.match(html, /examine\.disabled=false/);
  assert.match(html, /Toque em Examinar meu tema para iniciar/);
});

test('guided Layout capture is unlocked only after the Blogger XML is validated', () => {
  assert.match(html, /blogger-theme:validated/);
  assert.match(html, /detail:\{xml:source\.value,blogId\}/);
  assert.match(capture, /document\.addEventListener\('blogger-theme:validated'/);
  assert.match(capture, /extractBloggerLayoutArchitecture\(xml\)/);
});

test('capture missions allow complementary images without a fixed per-mission count and require explicit confirmation', () => {
  assert.doesNotMatch(capture, /MAX_PER_MISSION/);
  assert.doesNotMatch(capture, /pending\.length >= MAX_PER_MISSION/);
  assert.match(html, /data-mission-confirm/);
  assert.match(html, /data-confirm-mission disabled/);
  assert.match(capture, /const ready = Boolean\(confirmBox\.checked && pending\.length && reviewed\)/);
  assert.match(capture, /confirmBox\.addEventListener\('change', updateConfirmAvailability\)/);
  assert.match(companion, /confirmLayoutMissionCaptures/);
  assert.match(companion, /Capturas confirmadas/);
});

test('legacy embedded camera controls remain inert while the independent app owns the capture experience', () => {
  assert.match(html, /class="camera-window" id="guidedLayoutCapture" hidden role="dialog" aria-modal="true"/);
  assert.match(html, /data-screen-preview/);
  assert.match(html, /data-camera-empty/);
  assert.match(html, /class="camera-shutter" type="button" data-take-frame disabled/);
  assert.match(html, /\.camera-shutter\{position:absolute;left:50%;top:50%/);
  assert.match(capture, /preview\.srcObject = stream/);
  assert.match(capture, /if \(xmlWindow\) xmlWindow\.hidden = true/);
  assert.match(capture, /if \(report\) report\.hidden = false/);
  assert.match(html, /value="manual" checked/);
  assert.match(html, /value="automatic" disabled/);
  assert.match(html, /\.wrap > section:not\(#xml-required\):not\(#guidedLayoutCapture\):not\(#guidedLayoutReport\)\{display:none!important\}/);
  assert.match(html, /#guidedLayoutReport\{position:fixed;inset:0/);
  assert.match(html, /id="exportLayoutEvidence"[^>]*hidden>Baixar ZIP das capturas desta inspeção/);
  assert.match(capture, /guided-capture:export-current-run/);
  assert.match(capture, /exportReportButton\.hidden = reportCaptures\.length === 0/);
  assert.match(capture, /document\.body\.style\.overflow = ''/);
  assert.ok(html.includes('#guidedCaptureFrame,#guidedLayoutCapture{display:none!important}'));
});

test('guided capture offers direct screen sharing and gallery upload fallback', () => {
  assert.match(html, /data-capture-screen/);
  assert.match(html, /data-take-frame/);
  assert.match(html, /data-upload-button/);
  assert.match(capture, /getDisplayMedia/);
  assert.match(capture, /data-upload-capture/);
});

test('capture images are checked, deduplicated and optimized to WebP before persistence', () => {
  assert.match(capture, /image\/webp/);
  assert.match(capture, /MAX_IMAGE_BYTES = 20 \* 1024 \* 1024/);
  assert.match(capture, /imageDigest/);
  assert.match(capture, /seenDigests\.has\(digest\)/);
  assert.match(capture, /persistCapture/);
});

test('capture validation accepts portrait and landscape mobile screenshots with minimum readable dimensions', () => {
  assert.match(capture, /Math\.max\(width, height\) < 800/);
  assert.match(capture, /Math\.min\(width, height\) < 360/);
  assert.match(capture, /800 pixels no lado maior e 360 pixels no lado menor, em qualquer orientação/);
});

test('correction report displays each mission original screenshots before its matching instructions', () => {
  assert.match(capture, /const finishMissions = async/);
  assert.match(capture, /readApprovedCaptures\(blogId, captureRunId\)/);
  assert.match(capture, /item\.architectureFingerprint === architectureKey/);
  assert.match(capture, /item\.missionId === mission\.id/);
  assert.match(capture, /createElement\('img'\)/);
  assert.match(capture, /Captura registrada nesta missão/);
  assert.match(capture, /buildWrittenGuide\(architecture, \[mission\]/);
  assert.match(capture, /layout-report-evidence-missing/);
  assert.match(html, /id="guidedLayoutReport"/);
  assert.match(html, /capturas registradas na missão correspondente/);
  assert.match(html, /\.layout-report-capture img/);
  assert.match(html, /\.layout-report-instructions/);
});

test('each focused screenshot is followed immediately by guidance scoped to its section or Gadget', () => {
  assert.match(capture, /const focusGroups = new Map\(\)/);
  assert.match(capture, /Ponto analisado: ' \+ focusTitle/);
  assert.match(capture, /focusedWidget/);
  assert.match(capture, /focusedMission = \{[\s\S]*?focusedWidget\.section, widgets: \[focusedWidget\.widget\]/);
  assert.match(capture, /focusBlock\.append\(figure\)[\s\S]*?focusBlock\.append\(instructions\)/);
  assert.match(html, /\.layout-report-focus h5/);
});

test('each screenshot can be associated with the section or Gadget it focuses on', () => {
  assert.match(capture, /focusOptionsForMission/);
  assert.match(capture, /Ponto principal desta imagem/);
  assert.match(capture, /item\.focusId = select\.value/);
  assert.match(capture, /item\.focusTitle = selected\?\.title \|\| mission\.title/);
  assert.match(capture, /foco: ' \+ focusTitle/);
  assert.match(html, /indique o ponto principal mostrado nela/);
  assert.match(html, /guide-capture-item select/);
});

test('screen indicator is a thin orange frame without shadow or dark overlay', () => {
  assert.match(html, /#guidedCaptureFrame\{position:fixed;inset:0;border:3px solid #f59e0b/);
  assert.match(html, /#guidedLayoutCapture\{[^}]*background:transparent;[^}]*box-shadow:none/s);
  assert.doesNotMatch(html, /#guidedCaptureFrame\{[^}]*box-shadow:/s);
});

test('approved images can be restored after reopening but legacy manual progress cannot skip AI validation', () => {
  assert.match(capture, /readApprovedCaptures\(blogId, captureRunId\)/);
  assert.match(capture, /architectureFingerprint\(architecture\)/);
  assert.match(capture, /Ignore legacy manual progress/);
  assert.doesNotMatch(capture, /savedProgress\?\.architectureKey/);
  assert.doesNotMatch(capture, /nextIndex: missionIndex \+ 1/);
});


test('new Layout inspections isolate captures and progress by a unique run ID', () => {
  assert.match(capture, /let captureRunId = ''/);
  assert.match(capture, /captureRunId = createCaptureRunId\(\)/);
  assert.match(capture, /crypto\.getRandomValues/);
  assert.match(capture, /id: 'active-run:' \+ blogId/);
  assert.match(capture, /dbActiveRun.status === 'active'/);
  assert.match(capture, /dbActiveRun\?\.architectureKey === architectureKey/);
  assert.match(capture, /item\.captureRunId === captureRunId/);
  assert.match(capture, /readApprovedCaptures\(blogId, captureRunId\)/);
});

test('legacy Layout captures without a run ID cannot enter a new inspection report', () => {
  assert.match(capture, /item && item\.blogId === blogId && item\.captureRunId === captureRunId/);
  assert.match(capture, /item\.captureRunId === captureRunId && item\.architectureFingerprint === architectureKey/);
});

test('reopened Layout sessions always restart mission approval at the first unvalidated area', () => {
  assert.match(capture, /missionIndex = 0/);
  assert.match(capture, /Ignore legacy manual progress/);
  assert.match(capture, /for \(const item of savedCaptures\) if \(item\.digest\) seenDigests\.add/);
  assert.doesNotMatch(capture, /missionIndex = Math\.max\(0, Math\.min\(missions\.length/);
});

test('the companion does not advance a mission until a real local visual validator is integrated', () => {
  assert.match(companion, /session = confirmLayoutMissionCaptures/);
  assert.doesNotMatch(companion, /invoke\('validate_companion_mission'/);
  assert.match(companion, /validação visual local e gratuita ainda não está integrada/);
  assert.match(companion, /reopenLayoutMissionAfterValidationError/);
  assert.doesNotMatch(companion, /currentMissionIndex\s*\+\+/);
});

test('companion images are stored locally and uploaded only after the user confirms the area', () => {
  assert.match(companion, /persistImage\(captureId, blob, metadata\)/);
  assert.match(companion, /confirmLayoutMissionCaptures/);
  assert.match(companion, /uploadMissionCaptures\(mission\)/);
  assert.match(companion, /As cópias locais foram preservadas/);
});

test('visual checklist is explicitly user-reviewed and not represented as automated AI image recognition', () => {
  assert.match(capture, /Esta conferência é feita por você/);
  assert.match(capture, /não é uma decisão automática por IA/);
});

test('capture optimization rejects almost blank white or black images before saving and uses compressed WebP', () => {
  assert.match(capture, /getImageData\(0, 0, canvas\.width, canvas\.height\)/);
  assert.match(capture, /variance < 1\.4/);
  assert.match(capture, /tela praticamente branca ou preta/);
  assert.match(capture, /'image\/webp', 0\.84/);
});

test('written guide gives precise safe activation and visibility steps using XML and visual evidence', () => {
  assert.match(capture, /Blogger abra Layout/);
  assert.match(capture, /habilite-a → Salvar/);
  assert.match(capture, /arquivo do tema indica que o Gadget está visível/);
  assert.match(capture, /arquivo do tema indica que o Gadget está oculto/);
  assert.match(capture, /oculto em celulares/);
  assert.match(capture, /Gadget como protegido/);
  assert.match(capture, /limite de Gadgets permitido nesta área/);
  assert.match(capture, /não exclua o Gadget como atalho/);
});


test('architecture fingerprint changes when any guidance-relevant Blogger XML attribute changes', () => {
  const base = {
    version: { templateVersion: '2', layoutsVersion: '3' },
    familyCandidates: ['Emporio'],
    sections: [{
      id: 'sidebar',
      name: 'Barra lateral',
      className: 'sidebar',
      maxWidgets: '10',
      showAddElement: 'yes',
      growth: 'vertical',
      widgets: [{
        id: 'PopularPosts1',
        type: 'PopularPosts',
        title: 'Artigos populares',
        locked: 'false',
        visible: 'true',
        mobile: 'yes'
      }]
    }]
  };
  const original = architectureFingerprintSource(base);
  assert.equal(architectureFingerprintSource(base), original);
  const variants = [
    { ...base, sections: [{ ...base.sections[0], widgets: [{ ...base.sections[0].widgets[0], visible: 'false' }] }] },
    { ...base, sections: [{ ...base.sections[0], widgets: [{ ...base.sections[0].widgets[0], locked: 'true' }] }] },
    { ...base, sections: [{ ...base.sections[0], widgets: [{ ...base.sections[0].widgets[0], mobile: 'no' }] }] },
    { ...base, sections: [{ ...base.sections[0], widgets: [{ ...base.sections[0].widgets[0], title: 'Mais populares' }] }] },
    { ...base, sections: [{ ...base.sections[0], widgets: [{ ...base.sections[0].widgets[0], type: 'HTML' }] }] },
    { ...base, sections: [{ ...base.sections[0], showAddElement: 'no' }] },
    { ...base, sections: [{ ...base.sections[0], maxWidgets: '4' }] },
    { ...base, version: { ...base.version, templateVersion: '4' } },
    { ...base, familyCandidates: ['Contempo'] }
  ];
  for (const changed of variants) {
    assert.notEqual(architectureFingerprintSource(changed), original);
  }
});

test('architecture fingerprint safely normalizes missing optional XML attributes', () => {
  const minimal = { sections: [{ id: 'main', widgets: [{ id: 'Blog1' }] }] };
  assert.doesNotThrow(() => architectureFingerprintSource(minimal));
  assert.equal(architectureFingerprintSource(minimal), architectureFingerprintSource(minimal));
});


test('guided capture explains the platform-only border and Android gallery fallback', async () => {
  assert.match(capture, /borda laranja marca apenas esta plataforma/);
  assert.match(capture, /não aparece por cima do Blogger em outra aba/);
  assert.match(capture, /envie uma captura pela galeria/);
});


test('guided Layout interface has responsive tablet, notebook and desktop breakpoints with touch-sized controls', () => {
  assert.match(html, /@media\(max-width:900px\)/);
  assert.match(html, /@media\(min-width:641px\) and \(max-width:1024px\)/);
  assert.match(html, /@media\(max-width:640px\)/);
  assert.match(html, /@media\(max-height:520px\) and \(orientation:landscape\)/);
  assert.match(html, /min-height:44px/);
  assert.match(html, /min-height:46px/);
  assert.match(html, /max-height:min\(62dvh,680px\)/);
  assert.match(html, /prefers-reduced-motion:reduce/);
});


test('Layout menu replaces the generic step-by-step Gadget guide with guided screenshot inspection', () => {
  assert.doesNotMatch(html, /id="gadgetInstallGuide"/);
  assert.doesNotMatch(html, /gadgetGuidePrevious|gadgetGuideNext|gadgetGuideStepStatus/);
  assert.match(html, /id="guidedLayoutWorkflowNotice"/);
  assert.match(html, /ferramenta de captura guiada/);
  assert.doesNotMatch(html, /Anexe essas imagens na conversa de suporte/);
  assert.match(html, /id="guidedLayoutWorkflowNotice"/);
  assert.match(html, /orientações organizadas por seção/);
});


test('focused screenshots can target a section even when that section contains Gadgets', () => {
  assert.match(capture, /const sectionOptions = mission\.sections\.map\(section =>/);
  assert.match(capture, /const widgetOptions = mission\.sections\.flatMap\(section => \(section\.widgets \|\| \[\]\)\.map\(widget =>/);
  assert.match(capture, /return \[\.\.\.sectionOptions, \.\.\.widgetOptions\]/);
  assert.match(capture, /focusedSection = focusId === '__whole_mission__' \? null :[\s\S]*?mission\.sections\.find\(section => String\(section\.id\) === String\(focusId\)\)/);
});

test('local capture persistence closes IndexedDB on success, transaction error or abort', () => {
  const start = capture.indexOf('async function persistCapture(record)');
  const end = capture.indexOf('async function readCaptureProgress', start);
  const persist = capture.slice(start, end);
  assert.match(persist, /try \{/);
  assert.match(persist, /tx\.onerror = \(\) => reject/);
  assert.match(persist, /tx\.onabort = \(\) => reject/);
  assert.match(persist, /finally \{\s*db\.close\(\);\s*\}/);
});

test('visual review requires both the selected Layout section and each Gadget in that section', () => {
  const mission = {
    role: 'sidebar',
    sections: [{
      id: 'sidebar',
      name: 'Barra lateral',
      widgets: [
        { id: 'PopularPosts1', title: 'Artigos populares', type: 'PopularPosts' },
        { id: 'HTML2', title: 'Aviso', type: 'HTML' }
      ]
    }]
  };
  const items = visualEvidenceItemsForMission(mission);
  assert.deepEqual(items.map(item => [item.id, item.kind]), [
    ['sidebar', 'section'],
    ['PopularPosts1', 'widget'],
    ['HTML2', 'widget']
  ]);
  assert.equal(isVisualEvidenceComplete(mission, {
    sidebar: 'visible',
    PopularPosts1: 'visible'
  }), false);
  assert.equal(isVisualEvidenceComplete(mission, {
    sidebar: 'visible',
    PopularPosts1: 'not_visible',
    HTML2: 'uncertain'
  }), true);
});

test('overview visual review remains section-based and does not invent Gadget checks', () => {
  const mission = {
    role: 'overview',
    sections: [
      { id: 'header', name: 'Cabeçalho', widgets: [{ id: 'Logo1' }] },
      { id: 'footer', name: 'Rodapé', widgets: [{ id: 'HTML9' }] }
    ]
  };
  const items = visualEvidenceItemsForMission(mission);
  assert.deepEqual(items.map(item => item.id), ['header', 'footer']);
  assert.equal(isVisualEvidenceComplete(mission, { header: 'visible' }), false);
  assert.equal(isVisualEvidenceComplete(mission, { header: 'visible', footer: 'uncertain' }), true);
});

test('completed inspection report is persisted locally under the exact blog and run IDs', () => {
  assert.match(capture, /id: 'report:' \+ blogId \+ ':' \+ captureRunId/);
  assert.match(capture, /kind: 'report'/);
  assert.match(capture, /reportText,/);
  assert.match(capture, /captureRunId,/);
});

test('gallery exports only a selected inspection run and includes a manifest and saved report', async () => {
  const library = await readFile(new URL('../public/theme-guided-capture-library.js', import.meta.url), 'utf8');
  assert.match(library, /async function readRunRecords\(blogId, captureRunId\)/);
  assert.match(library, /item\.blogId === String\(blogId\) && item\.captureRunId === captureRunId/);
  assert.match(library, /async function downloadRunArchive/);
  assert.match(library, /kind === 'report'/);
  assert.match(library, /name: 'manifest\.json'/);
  assert.match(library, /name: 'relatorio-layout\.txt'/);
  assert.match(library, /item\.digest !== digest/);
  assert.match(library, /cópias locais e centrais não foram apagadas/);
  assert.match(library, /Baixar pacote desta inspeção/);
  assert.match(html, /pacote ZIP separado para cada inspeção/);
});

test('ZIP archive generation rejects path traversal and duplicate file names', async () => {
  await assert.rejects(buildEvidenceZip([{ name: '../other-user.webp', data: 'x' }]), /Nome de arquivo inválido/);
  await assert.rejects(buildEvidenceZip([
    { name: 'manifest.json', data: '{}' },
    { name: 'manifest.json', data: '{}' }
  ]), /nomes de arquivo duplicados/);
});


test('customer-facing Layout guidance uses friendly theme-file wording instead of technical XML terminology', () => {
  const customerLines = capture.split('\n').filter(line =>
    /(?:lines|sections)\.push|(?:heading|help|reportStatus|missionInstruction|status)\.textContent|createTextNode/.test(line)
  );
  assert.doesNotMatch(customerLines.join('\n'), /\bXML\b/i);
  assert.match(capture, /arquivo do tema/i);
});


test('the independent camera app receives XML-derived missions through its own URI scheme', () => {
  assert.match(html, /data-open-companion/);
  assert.match(capture, /blogger-layout-camera:\/\/start\?payload=/);
  assert.match(capture, /architectureFingerprint: architectureKey/);
  assert.match(capture, /missions: missionPayload/);
  assert.match(capture, /textInstructions\(mission/);
  assert.match(capture, /missions: missionPayload/);
  assert.doesNotMatch(capture.slice(capture.indexOf('const payload = {'), capture.indexOf('const bytes =')), /missions:/);
});


test('platform launcher requests a short-lived scoped token before opening the independent camera', () => {
  assert.match(capture, /guided-captures\/runs/);
  assert.match(capture, /sourceCaptureRunId: captureRunId/);
  assert.match(capture, /captureRunId: serverCaptureRunId/);
  assert.match(capture, /guided-captures\/companion-code/);
  assert.match(capture, /x-csrf-token/);
  assert.match(capture, /handoffCode: codeResult\.handoffCode/);
  assert.match(capture, /blogger-layout-camera:\/\/start\?payload=/);
});


test('captures uploaded by the independent companion are restored into the current platform mission for visual review', () => {
  assert.match(capture, /const recovered = await readApprovedCaptures\(blogId, captureRunId\)/);
  assert.match(capture, /item\.missionId === currentMissionId/);
  assert.match(capture, /item\.architectureFingerprint === architectureKey/);
  assert.match(capture, /url: URL\.createObjectURL\(item\.blob\)/);
  assert.match(capture, /captura\(s\) recuperada\(s\) desta missão/);
});


test('Layout mission generation and companion handoff do not truncate at thirty missions', () => {
  assert.doesNotMatch(capture, /missions\.slice\(0, 30\)/);
  assert.doesNotMatch(capture, /payload\.missions\.length > 30/);
  assert.match(capture, /return missions;/);
});


test('the XML step launches only the independent camera app and never opens the legacy in-page camera', () => {
  assert.ok(html.includes('id="layoutCompanionLauncher" class="step" hidden'));
  assert.ok(html.includes('id="layoutCompanionLaunch" class="button" type="button" data-open-companion disabled'));
  assert.ok(html.includes('#guidedCaptureFrame,#guidedLayoutCapture{display:none!important}'));
  assert.ok(html.includes('#layoutCompanionLauncher[hidden]{display:none!important}'));
  assert.ok(capture.includes("document.querySelector('[data-open-companion]')"));
  assert.ok(capture.includes('companionLauncher.hidden = false'));
  assert.ok(capture.includes('root.hidden = true'));
  assert.ok(!capture.includes('root.hidden = false'));
});



test('the retired in-page confirmation cannot persist progress or advance a mission', () => {
  const start = capture.indexOf('const confirmMission = async () => {');
  const end = capture.indexOf('const finishMissions = async () => {', start);
  const retiredHandler = capture.slice(start, end);
  assert.match(retiredHandler, /captura nesta página foi desativada/);
  assert.doesNotMatch(retiredHandler, /persistCapture|nextIndex|missionIndex\+\+|finishMissions\(/);
});


test('the platform polls AI validation, imports private captures, and builds the third-window attention summary', () => {
  assert.match(capture, /validation-status\?blogId=/);
  assert.match(capture, /startValidationPolling/);
  assert.match(capture, /finishValidatedMissions/);
  assert.match(capture, /importLatestCentralCaptures/);
  assert.match(capture, /finding\.evidenceIndices/);
  assert.match(capture, /Ação sugerida:/);
  assert.match(capture, /O que fazer:/);
  assert.match(capture, /Por quê:/);
  assert.match(capture, /O resumo mostra somente os pontos que merecem atenção/);
});


test('independent companion exposes minimize, maximize/restore and close controls', async () => {
  const app = await readFile(new URL('../apps/layout-camera/src/main.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../apps/layout-camera/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="minimize-app"/);
  assert.match(html, /id="maximize-app"/);
  assert.match(html, /id="close-app"/);
  assert.match(app, /getCurrentWindow\(\)\.minimize\(\)/);
  assert.match(app, /appWindow\.isMaximized\(\)/);
  assert.match(app, /appWindow\.unmaximize\(\)/);
  assert.match(app, /appWindow\.maximize\(\)/);
  assert.match(app, /\$\('close-app'\)\.addEventListener\('click', closeApp\)/);
});
