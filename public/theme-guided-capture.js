import { extractBloggerLayoutArchitecture, gadgetPlanForCategory, sectionCanAcceptGadget } from './theme-audit.js';
import { architectureFingerprintSource } from './theme-architecture-fingerprint.js';
import { visualEvidenceItemsForMission, isVisualEvidenceComplete } from './theme-guided-capture-evidence.js';

const DB_NAME = 'bc-guided-layout-capture-v1';
const STORE = 'approved-captures';
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

function createCaptureRunId() {
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  if (!crypto?.getRandomValues) throw new Error('Este navegador não oferece geração segura de identificadores para a inspeção.');
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}

const roleLabels = {
  header: 'Cabeçalho',
  navigation: 'Menu e navegação',
  sidebar: 'Barra lateral',
  main: 'Área principal',
  footer: 'Rodapé',
  other: 'Outras seções'
};

function classify(section) {
  const text = [section.id, section.name, section.className].join(' ').toLowerCase();
  if (/(header|cabec|topo|top-banner)/.test(text)) return 'header';
  if (/(nav|menu|navigation|navega)/.test(text)) return 'navigation';
  if (/(footer|rodap|bottom)/.test(text)) return 'footer';
  if (/(sidebar|side-bar|aside|lateral)/.test(text)) return 'sidebar';
  if (/(main|content|conteudo|blog|post)/.test(text)) return 'main';
  return 'other';
}

function makeMissions(architecture) {
  const missions = [{ id: 'layout-overview', role: 'overview', title: 'Layout completo', sections: architecture.sections }];
  const groups = new Map();
  let sectionIndex = 0;
  for (const section of architecture.sections) {
    const role = classify(section);
    if (role === 'other') {
      const safeId = String(section.id || 'section').replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 80);
      missions.push({
        id: 'section-' + sectionIndex + '-' + safeId,
        role,
        title: String(section.name || 'Outra seção').slice(0, 180),
        sections: [section]
      });
      sectionIndex++;
      continue;
    }
    sectionIndex++;
    if (!groups.has(role)) groups.set(role, []);
    groups.get(role).push(section);
  }
  for (const role of ['header', 'navigation', 'sidebar', 'main', 'footer']) {
    const sections = groups.get(role) || [];
    if (sections.length) missions.push({ id: role, role, title: roleLabels[role], sections });
  }
  return missions;
}

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function persistCapture(record) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(record);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Não foi possível guardar a captura local.'));
      tx.onabort = () => reject(tx.error || new Error('A gravação da captura local foi cancelada.'));
    });
  } finally {
    db.close();
  }
}

async function readCaptureProgress(blogId, captureRunId) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get('progress:' + blogId + ':' + captureRunId);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function readApprovedCaptures(blogId, captureRunId) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).getAll();
      request.onsuccess = () => resolve((request.result || []).filter(item =>
        item && item.blogId === blogId && item.captureRunId === captureRunId && item.blob instanceof Blob
      ));
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function architectureFingerprint(architecture) {
  const stable = architectureFingerprintSource(architecture);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stable));
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}

async function imageDigest(blob) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Este navegador não oferece hash seguro para validar as capturas. Abra a plataforma em uma conexão HTTPS atualizada e tente novamente.');
  }
  const bytes = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}

function decodeImage(blob) {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível abrir esta imagem.')); };
    image.src = url;
  });
}

async function toWebP(blob) {
  if (blob.size > MAX_IMAGE_BYTES) throw new Error('A imagem original ultrapassa 20 MB. Reduza a captura ou envie uma imagem menor.');
  const image = await decodeImage(blob);
  const width = image.width;
  const height = image.height;
  if (!width || !height || Math.max(width, height) < 800 || Math.min(width, height) < 360) {
    image.close?.();
    throw new Error('A captura está pequena demais. Use uma imagem com pelo menos 800 pixels no lado maior e 360 pixels no lado menor, em qualquer orientação.');
  }
  const scale = Math.min(1, 1920 / width, 1920 / height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close?.();
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const sampleStep = Math.max(4, Math.floor(pixels.length / (4096 * 4)) * 4);
  let sampleCount = 0;
  let luminanceSum = 0;
  let luminanceSquared = 0;
  for (let index = 0; index < pixels.length; index += sampleStep) {
    const luminance = 0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2];
    luminanceSum += luminance;
    luminanceSquared += luminance * luminance;
    sampleCount++;
  }
  const averageLuminance = luminanceSum / Math.max(1, sampleCount);
  const variance = luminanceSquared / Math.max(1, sampleCount) - averageLuminance * averageLuminance;
  if (variance < 1.4 && (averageLuminance > 248 || averageLuminance < 7)) {
    throw new Error('A captura parece quase vazia (tela praticamente branca ou preta). Abra a área do Layout e capture novamente.');
  }
  const converted = await new Promise((resolve, reject) => {
    canvas.toBlob(value => value ? resolve(value) : reject(new Error('Não foi possível otimizar a imagem.')), 'image/webp', 0.84);
  });
  if (converted.type !== 'image/webp') throw new Error('Este navegador não conseguiu gerar WebP. A imagem não foi guardada; tente enviar outra captura.');
  return { blob: converted, width: canvas.width, height: canvas.height };
}

function textInstructions(mission, category, architecture) {
  const widgets = mission.sections.flatMap(section => section.widgets || []);
  const lines = [];
  lines.push('Área identificada no arquivo do tema: ' + mission.title + '.');
  lines.push('Seções: ' + mission.sections.map(section => section.name + ' (ID ' + section.id + ')').join('; ') + '.');
  if (widgets.length) {
    lines.push('Gadgets encontrados: ' + widgets.map(widget => widget.title + ' [' + widget.type + ', ' + widget.id + ', visível: ' + widget.visible + ', bloqueado: ' + widget.locked + ']').join('; ') + '.');
  } else {
    lines.push('O arquivo do tema não lista Gadgets nesta área. Isso não prova que a área esteja vazia na tela publicada.');
  }
  if (mission.role === 'overview') {
    lines.push('Capture a visão geral do Layout, incluindo o início e o final da página. Se a tela for longa, use quantas capturas complementares forem necessárias, sem repetir o mesmo trecho; somente as cotas gerais de armazenamento da conta se aplicam.');
    lines.push('Depois da captura, abra cada área identificada nas missões seguintes e registre seus Gadgets.');
  } else {
    lines.push('No Blogger, abra Layout e localize a seção pelo nome/ID indicado. Capture a área inteira e os detalhes necessários para que os nomes dos Gadgets e suas opções fiquem legíveis.');
  }
  lines.push('Não desative, remova ou instale um Gadget apenas por esta lista. A recomendação deve considerar a finalidade do blog (' + (category || 'categoria ainda não confirmada') + '), a função do elemento e as dependências do tema.');
  return lines;
}

function buildWrittenGuide(architecture, missions, category, captureSummary, evidenceByMission = {}) {
  const sections = [];
  sections.push('GUIA DE MELHORIAS DO LAYOUT');
  sections.push('Categoria editorial: ' + (category || 'não confirmada'));
  sections.push('Base estrutural: ' + architecture.totalSections + ' seções e ' + architecture.totalWidgets + ' Gadgets identificados no arquivo do tema.');
  sections.push('Capturas concluídas: ' + captureSummary + '.');
  sections.push('As capturas registradas de cada missão são exibidas junto das orientações correspondentes no relatório.');
  for (const mission of missions) {
    const widgets = mission.sections.flatMap(section => section.widgets || []);
    sections.push('');
    sections.push(mission.title.toUpperCase());
    sections.push('1. Abra o Blogger e selecione o blog analisado.');
    sections.push('2. Entre em Tema/Layout conforme a área solicitada e localize: ' + mission.sections.map(section => section.name + ' (ID ' + section.id + ')').join('; ') + '.');
    const evidence = evidenceByMission[mission.id] || {};
    if (mission.role === 'overview') {
      sections.push('Conferência visual feita pelo usuário para as seções:');
      mission.sections.forEach(section => {
        const state = evidence[section.id] || 'not_reviewed';
        const label = state === 'visible' ? 'identificada na captura' : state === 'not_visible' ? 'não localizada na captura' : state === 'uncertain' ? 'não foi possível confirmar' : 'não revisada';
        sections.push('   - ' + section.name + ': ' + label + '.');
      });
    } else if (widgets.length) {
      sections.push('3. Compare os Gadgets listados no arquivo do tema com a conferência visual registrada:');
      widgets.forEach(widget => {
        const state = evidence[widget.id] || 'not_reviewed';
        const label = state === 'visible' ? 'identificado na captura' : state === 'not_visible' ? 'não localizado na captura' : state === 'uncertain' ? 'não foi possível confirmar' : 'não revisado';
        sections.push('   - ' + widget.title + ' (' + widget.type + ', ID ' + widget.id + '): No tema, visível=' + widget.visible + '; bloqueado=' + widget.locked + '; mobile=' + widget.mobile + '; conferência visual=' + label + '.');
        const xmlHidden = String(widget.visible).toLowerCase() === 'false';
        const xmlLocked = String(widget.locked).toLowerCase() === 'true';
        const mobileHidden = String(widget.mobile).toLowerCase() === 'no';
        if (xmlLocked) sections.push('     PROTEÇÃO: o arquivo do tema marca este Gadget como protegido. Não recomendo remover, mover ou substituir. Primeiro confirme a finalidade e as dependências do tema.');
        if (state === 'not_visible' && xmlHidden) {
          sections.push('     DIVERGÊNCIA: o arquivo do tema também indica que este Gadget está oculto. Para tentar ativar, no Blogger abra Layout → localize este Gadget (se aparecer) → Editar → procure uma opção de exibição/visibilidade e habilite-a → Salvar. Se essa opção não existir ou o Gadget não aparecer no Layout, não altere o arquivo do tema por tentativa; peça uma revisão específica do tema.');
        } else if (state === 'not_visible') {
          sections.push('     CONFERIR: o arquivo do tema indica que o Gadget está visível, mas ele não foi localizado na captura. No Blogger abra Layout → ' + mission.sections.map(section => section.name).join('/') + ' → role a página até o fim da área → expanda blocos recolhidos → procure o título acima → Editar. Compare também a página pública antes de concluir que está ausente.');
        } else if (state === 'visible' && xmlHidden) {
          sections.push('     DIVERGÊNCIA: o arquivo do tema indica que o Gadget está oculto, mas você marcou que o Gadget aparece na captura. Não altere nada ainda; confira se a captura mostra a área correta e se o tema aplica condições de exibição.');
        } else if (state === 'uncertain') {
          sections.push('     REVISÃO PENDENTE: tire uma captura mais próxima do Gadget e confira o título no Blogger antes de decidir.');
        }
        if (mobileHidden) sections.push('     MOBILE: o arquivo do tema indica que este Gadget pode ficar oculto em celulares. Confira a página pública em um tablet/celular; se o Gadget deveria aparecer em telas pequenas, revise a opção de exibição móvel antes de alterar.');
      });
      sections.push('4. Para revisar um Gadget: Blogger → Layout → localize o bloco pelo título → Editar (ícone de lápis) → confira título e conteúdo → altere somente opções realmente exibidas → Salvar. Para desativar, use apenas uma opção explícita de visibilidade, se existir; não exclua o Gadget como atalho.');
    } else {
      sections.push('3. O arquivo do tema não lista Gadgets nesta seção. Verifique visualmente se a área precisa de algum elemento antes de adicionar um.');
      sections.push('4. Se for necessário adicionar, use Adicionar um Gadget somente quando a seção permitir essa ação e escolha um recurso compatível com a categoria do blog.');
    }
    const categoryPlan = category ? gadgetPlanForCategory(category).filter(([, , role]) => role === mission.role) : [];
    for (const [label, type] of categoryPlan) {
      const existing = widgets.find(widget => String(widget.type).toLowerCase() === String(type).toLowerCase());
      if (existing) {
        sections.push('REVISAR / MANTER: ' + label + '. O arquivo do tema já registra o Gadget ' + existing.title + ' (' + existing.id + '). Não instale outro igual. Abra Editar e confira título, conteúdo e visibilidade antes de mudar.');
      } else {
        const target = mission.sections.find(section => sectionCanAcceptGadget(section));
        if (target) {
          sections.push('SUGESTÃO DE ADIÇÃO: ' + label + ' (' + type + '). A seção ' + target.name + ' permite adicionar Gadgets segundo os atributos encontrados no arquivo do tema. No Blogger, abra Layout → ' + target.name + ' → Adicionar um Gadget → procure o recurso correspondente → configure e salve. Faça isso somente se o recurso fizer sentido para o conteúdo publicado.');
        } else {
          sections.push('NÃO FORÇAR INSTALAÇÃO: ' + label + ' (' + type + ') seria uma opção para esta categoria, mas nenhuma seção desta área foi identificada como disponível para receber um Gadget. Não ultrapasse o limite de Gadgets permitido nesta área nem altere o arquivo do tema para forçar a inclusão.');
        }
      }
    }
    sections.push('5. Volte à plataforma e marque esta área como revisada depois de executar as alterações que considerar adequadas.');
    sections.push('Observação: a inspeção estrutural não determina sozinha que um Gadget está errado. Não recomendamos desativar ou remover itens sem evidência da função e do estado publicado.');
  }
  return sections.join('\n');
}

function init() {
  const root = document.getElementById('guidedLayoutCapture');
  if (!root) return;
  const xmlInput = document.getElementById('themeXmlInput');
  const fileInput = document.getElementById('themeXmlFile');
  const htmlPaste = document.getElementById('themeHtmlPasteInput');
  const pasteButton = document.getElementById('analyzePastedThemeHtml');
  const categorySelect = document.getElementById('blogEditorialCategory');
  const missionTitle = root.querySelector('[data-mission-title]');
  const missionInstruction = root.querySelector('[data-mission-instruction]');
  const count = root.querySelector('[data-capture-count]');
  const captureButton = root.querySelector('[data-capture-screen]');
  const companionButton = document.querySelector('[data-open-companion]');
  const companionLauncher = document.getElementById('layoutCompanionLauncher');
  const companionStatus = document.getElementById('layoutCompanionStatus');
  const uploadInput = root.querySelector('[data-upload-capture]');
  const uploadButton = root.querySelector('[data-upload-button]');
  const confirmBox = root.querySelector('[data-mission-confirm]');
  const confirmButton = root.querySelector('[data-confirm-mission]');
  const status = root.querySelector('[data-capture-status]');
  const progress = root.querySelector('[data-mission-progress]');
  const missionSuccess = root.querySelector('[data-mission-success]');
  const visualEvidence = root.querySelector('[data-visual-evidence]');
  const gallery = root.querySelector('[data-capture-list]');
  const nextLink = root.querySelector('[data-open-layout]');
  const report = document.getElementById('guidedLayoutReport');
  const reportHeading = report?.querySelector('[data-report-heading]');
  const reportStatus = report?.querySelector('[data-report-status]');
  const exportReportButton = document.getElementById('exportLayoutEvidence');
  const writtenReport = report?.querySelector('[data-written-report]');
  const frame = document.getElementById('guidedCaptureFrame');
  const xmlWindow = document.getElementById('xml-required');
  const preview = root.querySelector('[data-screen-preview]');
  const emptyPreview = root.querySelector('[data-camera-empty]');
  const takeFrameButton = root.querySelector('[data-take-frame]');
  let blogId = '';
  let architecture = null;
  let architectureKey = '';
  let captureRunId = '';
  let serverCaptureRunId = '';
  let centralImagesUnavailable = false;
  let missions = [];
  let missionIndex = 0;
  let pending = [];
  let seenDigests = new Set();
  let evidenceByMission = {};
  let stream = null;
  let video = null;
  let reportBuilt = false;
  const reportImageUrls = [];
  const clearReportImageUrls = () => {
    for (const url of reportImageUrls.splice(0)) URL.revokeObjectURL(url);
  };

  const setStatus = message => {
    if (status) status.textContent = message;
    if (companionStatus) companionStatus.textContent = message;
  };
  const stopStream = () => {
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null;
    if (captureButton) { captureButton.disabled = false; captureButton.textContent = 'Conectar captura da aba do Blogger'; }
    if (takeFrameButton) takeFrameButton.disabled = true;
    if (preview) { preview.pause(); preview.srcObject = null; preview.hidden = true; }
    if (emptyPreview) emptyPreview.hidden = false;
    video = null;
  };
  const updateConfirmAvailability = () => {
    const mission = missions[missionIndex];
    if (!mission) return;
    const expected = visualEvidenceItemsForMission(mission);
    const evidence = evidenceByMission[mission.id] || {};
    const reviewed = expected.length === 0
      ? Boolean(visualEvidence?.querySelector('[data-empty-area-review]')?.checked)
      : isVisualEvidenceComplete(mission, evidence);
    const ready = Boolean(confirmBox.checked && pending.length && reviewed);
    confirmButton.disabled = !ready;
    confirmButton.classList.toggle('is-ready', ready);
  };
  const renderVisualEvidence = mission => {
    if (!visualEvidence) return;
    visualEvidence.replaceChildren();
    const heading = document.createElement('strong');
    heading.textContent = mission.role === 'overview' ? 'Conferência visual das seções' : 'Compare o arquivo do tema com a tela do Blogger';
    visualEvidence.append(heading);
    const help = document.createElement('p');
    help.className = 'muted';
    help.textContent = 'Esta conferência é feita por você, olhando a captura. Ela ajuda a comparar o que o arquivo do tema indica com o que aparece no Layout; não é uma decisão automática por IA.';
    visualEvidence.append(help);
    const expected = visualEvidenceItemsForMission(mission);
    if (!expected.length) {
      const label = document.createElement('label');
      label.className = 'guide-capture-confirm';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.emptyAreaReview = 'true';
      input.addEventListener('change', () => {
        evidenceByMission[mission.id] ||= {};
        evidenceByMission[mission.id].__emptyAreaReviewed = input.checked ? 'visible' : 'uncertain';
        updateConfirmAvailability();
      });
      label.append(input, document.createTextNode(' Conferi a área na captura; não há Gadgets listados no arquivo do tema para esta seção.'));
      visualEvidence.append(label);
      return;
    }
    for (const item of expected) {
      const row = document.createElement('div');
      row.className = 'visual-evidence-row';
      const copy = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = item.title;
      const detail = document.createElement('small');
      detail.textContent = item.detail;
      copy.append(title, detail);
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Conferência visual: ' + item.title);
      select.dataset.evidenceId = item.id;
      select.innerHTML = '<option value="">Escolha…</option><option value="visible">Aparece na captura</option><option value="not_visible">Não aparece na captura</option><option value="uncertain">Não consegui confirmar</option>';
      select.value = evidenceByMission[mission.id]?.[item.id] || '';
      select.addEventListener('change', () => {
        evidenceByMission[mission.id] ||= {};
        evidenceByMission[mission.id][item.id] = select.value;
        updateConfirmAvailability();
      });
      row.append(copy, select);
      visualEvidence.append(row);
    }
  };
  const focusOptionsForMission = mission => {
    if (mission.role === 'overview') {
      return mission.sections.map(section => ({ id: section.id, title: section.name || section.id }));
    }
    const sectionOptions = mission.sections.map(section => ({
      id: section.id,
      title: section.name || section.id
    }));
    const widgetOptions = mission.sections.flatMap(section => (section.widgets || []).map(widget => ({
      id: widget.id,
      title: widget.title || widget.id
    })));
    return [...sectionOptions, ...widgetOptions];
  };
  const renderPendingGallery = mission => {
    gallery.replaceChildren();
    for (const item of pending) {
      const card = document.createElement('div');
      card.className = 'guide-capture-item';
      const preview = document.createElement('img');
      preview.src = item.url;
      preview.alt = 'Prévia da captura ' + item.order;
      preview.width = 112;
      preview.height = 72;
      preview.style.cssText = 'object-fit:cover;border:1px solid #d0d5dd;border-radius:6px';
      const label = document.createElement('label');
      label.className = 'guide-capture-focus';
      label.textContent = 'Ponto principal desta imagem';
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Ponto principal da captura ' + item.order);
      const general = document.createElement('option');
      general.value = '';
      general.textContent = 'Área inteira / visão geral';
      select.append(general);
      for (const option of focusOptionsForMission(mission)) {
        const choice = document.createElement('option');
        choice.value = option.id;
        choice.textContent = option.title;
        select.append(choice);
      }
      select.value = item.focusId || '';
      select.addEventListener('change', () => {
        item.focusId = select.value;
        const selected = focusOptionsForMission(mission).find(option => option.id === item.focusId);
        item.focusTitle = selected?.title || mission.title;
      });
      card.append(preview, label, select);
      gallery.append(card);
    }
  };
  const renderMission = () => {
    const mission = missions[missionIndex];
    if (!mission) return;
    missionTitle.textContent = 'Missão ' + (missionIndex + 1) + ' — ' + mission.title;
    missionInstruction.textContent = mission.role === 'overview'
      ? 'Abra o Layout pelo atalho. Depois volte a esta aba, conecte a captura e selecione a aba do Blogger na lista do navegador. Capture a visão geral sem repetir trechos.'
      : 'Abra a área indicada no Blogger. Volte a esta aba e registre a captura da tela ou aba do Blogger. A borda laranja marca apenas esta plataforma e não aparece por cima do Blogger em outra aba. A imagem precisa mostrar a seção inteira e os detalhes legíveis. Se o compartilhamento não estiver disponível, envie uma captura pela galeria do dispositivo. Se uma imagem não cobrir a área, faça capturas complementares; não há limite fixo por missão.';
    nextLink.href = 'https://www.blogger.com/blog/layout/' + encodeURIComponent(blogId);
    nextLink.hidden = false;
    count.textContent = String(pending.length);
    progress.textContent = 'Missão ' + (missionIndex + 1) + ' de ' + missions.length;
    confirmBox.checked = false;
    renderVisualEvidence(mission);
    confirmButton.disabled = true;
    confirmButton.classList.remove('is-ready');
    renderPendingGallery(mission);
    setStatus(pending.length
      ? pending.length + ' captura(s) recuperada(s) desta missão. Confira as imagens e complete a conferência visual antes de confirmar.'
      : 'Pronto para capturar. Revise também a lista visual do arquivo do tema antes de confirmar a missão.');
  };
  const loadArchitecture = async (xml, selectedBlogId) => {
    if (companionLauncher) companionLauncher.hidden = true;
    if (companionButton) companionButton.disabled = true;
    try {
      architecture = extractBloggerLayoutArchitecture(xml);
      if (!architecture.sections.length) throw new Error('O XML não contém seções Blogger reconhecíveis.');
      blogId = String(selectedBlogId || '');
      if (!blogId) throw new Error('Não foi possível identificar o blog selecionado.');
      missions = makeMissions(architecture);
      architectureKey = await architectureFingerprint(architecture);
      missionIndex = 0;
      serverCaptureRunId = '';
      centralImagesUnavailable = false;
      pending = [];
      evidenceByMission = {};
      seenDigests = new Set();
      const dbActiveRun = await (async () => {
        const db = await openDb();
        try {
          return await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readonly');
            const request = tx.objectStore(STORE).get('active-run:' + blogId);
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error);
          });
        } finally { db.close(); }
      })();
      if (dbActiveRun?.architectureKey === architectureKey && dbActiveRun.status === 'active' &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(dbActiveRun.captureRunId || '')) {
        captureRunId = dbActiveRun.captureRunId;
      } else {
        captureRunId = createCaptureRunId();
        await persistCapture({
          id: 'active-run:' + blogId, kind: 'active-run', blogId, captureRunId, architectureKey,
          status: 'active', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
        });
      }
      try {
        // Ignore legacy manual progress: only the independent app's visual validator may approve a mission.
        const savedCaptures = await readApprovedCaptures(blogId, captureRunId);
        for (const item of savedCaptures) if (item.digest) seenDigests.add(item.digest);
        try {
          const readiness = await fetch('/api/editorial/media/guided-captures/readiness', { credentials: 'same-origin', cache: 'no-store' }).then(response => response.ok ? response.json() : null);
          if (readiness?.ready) {
            const activeUrl = '/api/editorial/media/guided-captures/runs/active?blogId=' + encodeURIComponent(blogId) +
              '&architectureFingerprint=' + encodeURIComponent(architectureKey) +
              '&sourceCaptureRunId=' + encodeURIComponent(captureRunId);
            const active = await fetch(activeUrl, { credentials: 'same-origin', cache: 'no-store' })
              .then(response => response.ok ? response.json() : null);
            serverCaptureRunId = active?.run?.id || '';
            if (serverCaptureRunId) {
              for (const saved of savedCaptures) {
                await persistCapture({ ...saved, serverCaptureRunId });
              }
              const remote = await fetch('/api/editorial/media/guided-captures?blogId=' + encodeURIComponent(blogId) +
                '&captureRunId=' + encodeURIComponent(serverCaptureRunId), { credentials: 'same-origin', cache: 'no-store' })
                .then(response => response.ok ? response.json() : null);
              if (remote?.mode === 'central_private') {
                const knownRemoteIds = new Set(savedCaptures.map(item => item.remoteCaptureId).filter(Boolean));
                const knownDigests = new Set(savedCaptures.map(item => item.digest).filter(Boolean));
                for (const capture of remote.captures || []) {
                  if (capture.capture_run_id !== serverCaptureRunId) continue;
                  seenDigests.add(capture.sha256);
                  if (knownRemoteIds.has(capture.id) || knownDigests.has(capture.sha256)) continue;
                  try {
                    const imageResponse = await fetch('/api/editorial/media/guided-captures/' + encodeURIComponent(capture.id) +
                      '/content?captureRunId=' + encodeURIComponent(serverCaptureRunId), { credentials: 'same-origin', cache: 'no-store' });
                    if (!imageResponse.ok) throw new Error('central_capture_content_unavailable');
                    const blob = await imageResponse.blob();
                    await persistCapture({
                      id: 'central-import:' + capture.id,
                      remoteCaptureId: capture.id,
                      kind: 'capture',
                      blogId,
                      captureRunId,
                      serverCaptureRunId,
                      missionId: capture.mission_id,
                      missionTitle: capture.mission_title,
                      order: capture.capture_order,
                      digest: capture.sha256,
                      width: capture.width,
                      height: capture.height,
                      mimeType: capture.mime_type,
                      size: capture.byte_size,
                      capturedAt: capture.created_at,
                      blob,
                      architectureFingerprint: architectureKey,
                      evidence: {},
                      missionNextIndex: 0,
                      centralImported: true
                    });
                    knownRemoteIds.add(capture.id);
                    knownDigests.add(capture.sha256);
                  } catch {
                    centralImagesUnavailable = true;
                  }
                }
              }
            }
          }
        } catch {
          // Central storage is optional; local recovery remains available.
        }
      } catch {
        reportStatus.textContent = 'Não foi possível recuperar o progresso local. As missões começarão do início; as capturas aprovadas continuam na galeria.';
      }
      if (missionIndex < missions.length) {
        try {
          const currentMissionId = missions[missionIndex].id;
          const recovered = await readApprovedCaptures(blogId, captureRunId);
          pending = recovered
            .filter(item => item.missionId === currentMissionId &&
              item.architectureFingerprint === architectureKey && item.blob instanceof Blob)
            .sort((a, b) => Number(a.order) - Number(b.order))
            .map(item => ({ ...item, order: Number(item.order) || 1, url: URL.createObjectURL(item.blob) }));
          count.textContent = String(pending.length);
        } catch {
          pending = [];
          centralImagesUnavailable = true;
        }
      }
      reportBuilt = false;
      clearReportImageUrls();
      report.hidden = true;
      if (exportReportButton) exportReportButton.hidden = true;
      writtenReport.replaceChildren();
      reportStatus.textContent = '';
      // A plataforma prepara as missões, mas a captura acontece somente no app independente.
      // Não mostrar o modal antigo, não iniciar captura embutida e não fabricar um Resumo.
      root.hidden = true;
      frame.hidden = true;
      if (xmlWindow) xmlWindow.hidden = false;
      if (report) report.hidden = true;
      document.body.style.overflow = '';
      if (companionLauncher) companionLauncher.hidden = false;
      if (companionButton) companionButton.disabled = false;
      setStatus('Arquivo do tema analisado: ' + architecture.totalSections + ' seções e ' + architecture.totalWidgets + ' Gadgets. Abra o aplicativo independente para iniciar as capturas.');
      reportStatus.textContent = 'Arquivo do tema analisado: ' + architecture.totalSections + ' seções e ' + architecture.totalWidgets + ' Gadgets. As missões aguardam validação visual do aplicativo independente.';
      document.getElementById('detectEditorialCategory')?.click();
    } catch (error) {
      root.hidden = true;
      frame.hidden = true;
      if (xmlWindow) xmlWindow.hidden = false;
      document.body.style.overflow = '';
      if (companionLauncher) companionLauncher.hidden = true;
      if (companionButton) companionButton.disabled = true;
      setStatus('A análise do XML não liberou o aplicativo: ' + error.message);
      reportStatus.textContent = 'A análise do arquivo do tema não liberou o aplicativo: ' + error.message;
    }
  };
  const addImage = async rawBlob => {
    if (!missions.length || reportBuilt) return;
    try {
      const optimized = await toWebP(rawBlob);
      const digest = await imageDigest(optimized.blob);
      if (seenDigests.has(digest) || pending.some(item => item.digest === digest)) {
        setStatus('Esta imagem é duplicada e foi descartada automaticamente. Capture uma parte diferente da área.');
        return;
      }
      const item = {
        id: captureRunId + ':' + missions[missionIndex].id + ':' + (pending.length + 1) + ':' + Date.now(),
        blogId,
        captureRunId,
        serverCaptureRunId: serverCaptureRunId || null,
        missionId: missions[missionIndex].id,
        missionTitle: missions[missionIndex].title,
        order: pending.length + 1,
        digest,
        width: optimized.width,
        height: optimized.height,
        mimeType: 'image/webp',
        size: optimized.blob.size,
        capturedAt: new Date().toISOString(),
        blob: optimized.blob
      };
      item.url = URL.createObjectURL(optimized.blob);
      pending.push(item);
      count.textContent = String(pending.length);
      renderPendingGallery(missions[missionIndex]);
      updateConfirmAvailability();
      setStatus('Captura ' + pending.length + ' recebida e otimizada em WebP (' + Math.round(item.size / 1024) + ' KB). Confira se a área está inteira e legível.');
    } catch (error) {
      setStatus(error.message || 'Não foi possível validar esta captura.');
    }
  };
  const beginScreenShare = async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setStatus('Este navegador não oferece captura direta de tela aqui. Use Enviar captura da galeria do dispositivo.');
      return;
    }
    try {
      stopStream();
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      preview.srcObject = stream;
      video = preview;
      video.muted = true;
      video.playsInline = true;
      video.hidden = false;
      if (emptyPreview) emptyPreview.hidden = true;
      await video.play();
      const track = stream.getVideoTracks()[0];
      track?.addEventListener('ended', () => { stopStream(); setStatus('Compartilhamento encerrado. Você ainda pode enviar capturas pela galeria.'); }, { once: true });
      captureButton.disabled = true;
      captureButton.textContent = 'Captura conectada';
      if (takeFrameButton) takeFrameButton.disabled = false;
      setStatus('Captura conectada. A prévia da aba compartilhada aparece no visor. Volte à plataforma para registrar cada imagem.');
    } catch {
      stopStream();
      setStatus('O compartilhamento foi cancelado ou não é compatível neste dispositivo. Use Enviar captura da galeria.');
    }
  };
  const captureFrame = async () => {
    if (!video || !stream || video.readyState < 2) {
      setStatus('Primeiro inicie a captura de tela ou envie um print da galeria.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    if (!canvas.width || !canvas.height) {
      setStatus('A tela compartilhada ainda não está pronta. Aguarde e tente novamente.');
      return;
    }
    canvas.getContext('2d', { alpha: false }).drawImage(video, 0, 0);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.92));
    if (!blob) { setStatus('Falha ao gerar a captura. Tente novamente ou envie um print.'); return; }
    await addImage(blob);
  };
  const confirmMission = async () => {
    // The in-page camera is intentionally retired. A user confirmation here must never
    // approve a mission, save progress as complete, or release another mission.
    setStatus('A captura nesta página foi desativada. Use o aplicativo independente de câmera na etapa do tema.');
  };
  const finishMissions = async () => {
    stopStream();
    root.hidden = true;
    frame.hidden = true;
    document.body.style.overflow = '';
    if (xmlWindow) xmlWindow.hidden = true;
    if (report) report.hidden = false;
    const category = categorySelect?.value || '';
    const summary = missions.map(mission => mission.title).join(', ');
    reportHeading.textContent = 'Orientações do Layout — ' + (category || 'categoria a confirmar');
    writtenReport.replaceChildren();
    clearReportImageUrls();
    const message = document.createElement('p');
    message.className = 'notice';
    message.textContent = 'Todas as missões foram confirmadas. Em cada ponto, confira a captura registrada e, logo abaixo, as orientações correspondentes. As alterações continuam sendo feitas manualmente no Blogger.';
    writtenReport.append(message);

    let approvedCaptures = [];
    let captureReadFailed = false;
    try {
      approvedCaptures = await readApprovedCaptures(blogId, captureRunId);
    } catch {
      captureReadFailed = true;
      reportStatus.textContent = 'As orientações foram preparadas, mas não foi possível recuperar as imagens aprovadas deste navegador. Não considere o relatório completo até reabrir a galeria e confirmar as capturas.';
    }
    const reportCaptures = approvedCaptures
      .filter(item => item.captureRunId === captureRunId && item.architectureFingerprint === architectureKey && item.missionId && item.blob instanceof Blob)
      .sort((a, b) => String(a.missionId).localeCompare(String(b.missionId)) || Number(a.order) - Number(b.order));
    if (exportReportButton) exportReportButton.hidden = reportCaptures.length === 0;
    let displayedImages = 0;
    let missionsWithImages = 0;

    for (const mission of missions) {
      const card = document.createElement('article');
      card.className = 'layout-report-mission';
      const heading = document.createElement('h4');
      heading.textContent = mission.title;
      card.append(heading);

      const missionCaptures = reportCaptures.filter(item => item.missionId === mission.id);
      if (missionCaptures.length) {
        missionsWithImages++;
        const focusGroups = new Map();
        for (const item of missionCaptures) {
          const key = item.focusId || '__whole_mission__';
          if (!focusGroups.has(key)) focusGroups.set(key, []);
          focusGroups.get(key).push(item);
        }

        for (const [focusId, focusedCaptures] of focusGroups) {
          const first = focusedCaptures[0];
          const focusTitle = first.focusTitle || mission.title;
          const focusBlock = document.createElement('section');
          focusBlock.className = 'layout-report-focus';
          const focusHeading = document.createElement('h5');
          focusHeading.textContent = 'Ponto analisado: ' + focusTitle;
          focusBlock.append(focusHeading);

          const focusedWidget = focusId === '__whole_mission__' ? null :
            mission.sections.flatMap(section => (section.widgets || []).map(widget => ({ section, widget })))
              .find(entry => String(entry.widget.id) === String(focusId));
          const focusedSection = focusId === '__whole_mission__' ? null :
            mission.sections.find(section => String(section.id) === String(focusId));
          let focusedMission = mission;
          if (focusedWidget) {
            focusedMission = {
              ...mission,
              title: focusTitle,
              sections: [{ ...focusedWidget.section, widgets: [focusedWidget.widget] }]
            };
          } else if (focusedSection) {
            focusedMission = { ...mission, title: focusTitle, sections: [focusedSection] };
          }

          for (const item of focusedCaptures) {
            const figure = document.createElement('figure');
            figure.className = 'layout-report-capture';
            const image = document.createElement('img');
            const url = URL.createObjectURL(item.blob);
            reportImageUrls.push(url);
            image.src = url;
            image.alt = 'Captura registrada na missão ' + mission.title + ', foco ' + focusTitle + ', imagem ' + item.order;
            image.loading = 'lazy';
            image.decoding = 'async';
            const caption = document.createElement('figcaption');
            caption.textContent = 'Captura registrada nesta missão · foco: ' + focusTitle +
              ' · imagem ' + item.order + ' · ' + (item.width || '?') + ' × ' + (item.height || '?') + ' · ' +
              Math.round((item.size || item.blob.size) / 1024) + ' KB';
            figure.append(image, caption);
            focusBlock.append(figure);
            displayedImages++;
          }

          const guide = buildWrittenGuide(architecture, [focusedMission], category, summary, evidenceByMission);
          const instructions = document.createElement('pre');
          instructions.className = 'layout-report-instructions';
          instructions.textContent = guide;
          focusBlock.append(instructions);
          card.append(focusBlock);
        }
      } else {
        const missing = document.createElement('p');
        missing.className = 'layout-report-evidence-missing';
        missing.textContent = 'A captura registrada desta missão não foi encontrada neste navegador. As recomendações abaixo não devem ser interpretadas como confirmação visual automática.';
        card.append(missing);
        const guide = buildWrittenGuide(architecture, [mission], category, summary, evidenceByMission);
        const instructions = document.createElement('pre');
        instructions.className = 'layout-report-instructions';
        instructions.textContent = guide;
        card.append(instructions);
      }
      writtenReport.append(card);
    }

    report.hidden = false;
    reportBuilt = true;
    if (captureReadFailed || missionsWithImages !== missions.length || displayedImages !== reportCaptures.length) {
      reportStatus.textContent = 'Relatório preparado com ' + displayedImages + ' captura(s) vinculada(s) às missões. ' +
        (captureReadFailed ? 'Não foi possível ler a galeria local. ' : '') +
        'Algumas capturas registradas não estão disponíveis neste navegador; confira os avisos de cada área antes de considerar o relatório completo.';
    } else {
      reportStatus.textContent = 'Todas as missões foram confirmadas. O relatório exibe ' + displayedImages + ' captura(s) registrada(s), agrupadas por área e seguidas das orientações correspondentes. A conferência visual continua sendo manual.';
      if (centralImagesUnavailable) reportStatus.textContent += ' Algumas imagens da galeria central não puderam ser recuperadas neste dispositivo; confira a galeria antes de considerar o relatório completo.';
    }
    try {
      const reportText = [
        reportHeading.textContent || 'Relatório do Layout',
        reportStatus.textContent || '',
        writtenReport.innerText || writtenReport.textContent || ''
      ].filter(Boolean).join('\n\n');
      await persistCapture({
        id: 'report:' + blogId + ':' + captureRunId,
        kind: 'report',
        blogId,
        captureRunId,
        architectureFingerprint: architectureKey,
        reportTitle: reportHeading.textContent || 'Relatório do Layout',
        reportText,
        updatedAt: new Date().toISOString()
      });
    } catch {
      reportStatus.textContent += ' O relatório textual não pôde ser guardado neste dispositivo; baixe ou copie o relatório antes de fechar a página.';
    }
    try {
      await persistCapture({
        id: 'active-run:' + blogId, kind: 'active-run', blogId, captureRunId,
        architectureKey, status: 'completed', updatedAt: new Date().toISOString()
      });
    } catch {
      reportStatus.textContent += ' Não foi possível registrar localmente o encerramento desta rodada; revise antes de iniciar outra inspeção.';
    }
    report.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const importLatestCentralCaptures = async () => {
    if (!serverCaptureRunId) throw new Error('A rodada privada ainda não foi criada.');
    const remoteResponse = await fetch('/api/editorial/media/guided-captures?blogId=' +
      encodeURIComponent(blogId) + '&captureRunId=' + encodeURIComponent(serverCaptureRunId), {
      credentials: 'same-origin', cache: 'no-store'
    });
    if (!remoteResponse.ok) throw new Error('Não foi possível consultar a galeria privada.');
    const remote = await remoteResponse.json();
    if (remote?.mode !== 'central_private') throw new Error('A galeria privada não devolveu as capturas desta inspeção.');
    const local = await readApprovedCaptures(blogId, captureRunId);
    const knownIds = new Set(local.map(item => item.remoteCaptureId).filter(Boolean));
    const knownDigests = new Set(local.map(item => item.digest).filter(Boolean));
    for (const capture of remote.captures || []) {
      if (capture.capture_run_id !== serverCaptureRunId ||
          capture.architecture_fingerprint !== architectureKey ||
          knownIds.has(capture.id) || knownDigests.has(capture.sha256)) continue;
      const imageResponse = await fetch('/api/editorial/media/guided-captures/' +
        encodeURIComponent(capture.id) + '/content?captureRunId=' + encodeURIComponent(serverCaptureRunId), {
        credentials: 'same-origin', cache: 'no-store'
      });
      if (!imageResponse.ok) throw new Error('Uma captura aprovada não pôde ser recuperada da galeria privada.');
      const blob = await imageResponse.blob();
      await persistCapture({
        id: 'central-import:' + capture.id,
        remoteCaptureId: capture.id,
        kind: 'capture',
        blogId,
        captureRunId,
        serverCaptureRunId,
        missionId: capture.mission_id,
        missionTitle: capture.mission_title,
        order: Number(capture.capture_order),
        digest: capture.sha256,
        width: capture.width,
        height: capture.height,
        mimeType: capture.mime_type,
        size: capture.byte_size,
        capturedAt: capture.created_at,
        blob,
        architectureFingerprint: architectureKey,
        evidence: {},
        missionNextIndex: 0,
        centralImported: true
      });
      knownIds.add(capture.id);
      knownDigests.add(capture.sha256);
    }
    return readApprovedCaptures(blogId, captureRunId);
  };

  const finishValidatedMissions = async validations => {
    stopStream();
    root.hidden = true;
    frame.hidden = true;
    document.body.style.overflow = '';
    if (xmlWindow) xmlWindow.hidden = true;
    if (report) report.hidden = false;
    reportHeading.textContent = 'Resumo do Layout — ' + (categorySelect?.value || 'categoria a confirmar');
    writtenReport.replaceChildren();
    clearReportImageUrls();
    const notice = document.createElement('p');
    notice.className = 'notice';
    notice.textContent = 'Todas as áreas passaram pela validação visual. O resumo mostra somente os pontos que merecem atenção. Nenhuma alteração foi feita no Blogger; cada recomendação depende da sua decisão.';
    writtenReport.append(notice);
    const approvedCaptures = await readApprovedCaptures(blogId, captureRunId);
    const reportCaptures = approvedCaptures
      .filter(item => item.captureRunId === captureRunId &&
        item.architectureFingerprint === architectureKey && item.missionId && item.blob instanceof Blob)
      .sort((a, b) => String(a.missionId).localeCompare(String(b.missionId)) || Number(a.order) - Number(b.order));
    if (exportReportButton) exportReportButton.hidden = reportCaptures.length === 0;
    const validationByMission = new Map(validations.map(item => [item.mission_id, item.result || {}]));
    const actionLabels = {
      keep: 'Manter',
      enable: 'Ativar',
      disable: 'Desativar',
      install: 'Instalar',
      uninstall: 'Desinstalar',
      move: 'Mover',
      reorder: 'Reorganizar',
      inspect: 'Inspecionar antes de decidir',
      none: 'Nenhuma alteração'
    };
    const severityLabels = { high: 'Prioridade alta', medium: 'Prioridade média', low: 'Prioridade baixa' };
    let displayedFindings = 0;
    let displayedImages = 0;
    for (const mission of missions) {
      const validation = validationByMission.get(mission.id);
      const findings = Array.isArray(validation?.findings) ? validation.findings : [];
      if (!findings.length) continue;
      const card = document.createElement('article');
      card.className = 'layout-report-mission';
      const heading = document.createElement('h4');
      heading.textContent = mission.title;
      card.append(heading);
      const captures = reportCaptures.filter(item => item.missionId === mission.id);
      for (const finding of findings) {
        displayedFindings++;
        const focus = document.createElement('section');
        focus.className = 'layout-report-focus';
        const title = document.createElement('h5');
        title.textContent = finding.title || 'Ponto para revisar';
        focus.append(title);
        const severity = document.createElement('p');
        severity.className = 'muted';
        severity.textContent = severityLabels[finding.severity] || 'Revisar';
        focus.append(severity);
        const evidenceIndices = Array.isArray(finding.evidenceIndices) ? finding.evidenceIndices : [];
        for (const index of evidenceIndices) {
          const item = captures.find(capture => Number(capture.order) === Number(index));
          if (!item) continue;
          const figure = document.createElement('figure');
          figure.className = 'layout-report-capture';
          const image = document.createElement('img');
          const url = URL.createObjectURL(item.blob);
          reportImageUrls.push(url);
          image.src = url;
          image.alt = 'Evidência visual ' + index + ' da missão ' + mission.title;
          image.loading = 'lazy';
          image.decoding = 'async';
          const caption = document.createElement('figcaption');
          caption.textContent = 'Evidência ' + index + ' · ' + (item.width || '?') + ' × ' + (item.height || '?');
          figure.append(image, caption);
          focus.append(figure);
          displayedImages++;
        }
        const action = document.createElement('p');
        action.className = 'layout-report-recommendation';
        action.textContent = 'Ação sugerida: ' + (actionLabels[finding.action] || 'Inspecionar antes de decidir');
        const recommendation = document.createElement('p');
        recommendation.className = 'layout-report-recommendation';
        recommendation.textContent = 'O que fazer: ' + String(finding.recommendation || '');
        const reason = document.createElement('p');
        reason.className = 'layout-report-reason';
        reason.textContent = 'Por quê: ' + String(finding.reason || '');
        focus.append(action, recommendation, reason);
        card.append(focus);
      }
      writtenReport.append(card);
    }
    if (!displayedFindings) {
      const clear = document.createElement('p');
      clear.className = 'notice';
      clear.textContent = 'A validação não identificou problemas visuais comprovados que exijam intervenção nas áreas capturadas.';
      writtenReport.append(clear);
    }
    report.hidden = false;
    reportBuilt = true;
    reportStatus.textContent = displayedFindings
      ? displayedFindings + ' ponto(s) para atenção, com ' + displayedImages + ' imagem(ns) de evidência.'
      : 'Nenhum ponto de atenção comprovado nas capturas. ' + displayedImages + ' imagem(ns) foram preservadas na galeria.';
    try {
      const reportText = [
        reportHeading.textContent || 'Resumo do Layout',
        reportStatus.textContent || '',
        writtenReport.innerText || writtenReport.textContent || ''
      ].filter(Boolean).join('\n\n');
      await persistCapture({
        id: 'report:' + blogId + ':' + captureRunId,
        kind: 'report',
        blogId,
        captureRunId,
        architectureFingerprint: architectureKey,
        reportTitle: reportHeading.textContent || 'Resumo do Layout',
        reportText,
        updatedAt: new Date().toISOString()
      });
      await persistCapture({
        id: 'active-run:' + blogId, kind: 'active-run', blogId, captureRunId,
        architectureKey, status: 'completed', updatedAt: new Date().toISOString()
      });
    } catch {
      reportStatus.textContent += ' O resumo não pôde ser salvo localmente; baixe o pacote antes de fechar a página.';
    }
    report.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  let validationPollTimer = null;
  let validationPollBusy = false;
  const startValidationPolling = () => {
    if (validationPollTimer) clearInterval(validationPollTimer);
    validationPollTimer = setInterval(async () => {
      if (validationPollBusy || reportBuilt || !serverCaptureRunId) return;
      validationPollBusy = true;
      try {
        const response = await fetch('/api/editorial/media/guided-captures/validation-status?blogId=' +
          encodeURIComponent(blogId) + '&captureRunId=' + encodeURIComponent(serverCaptureRunId), {
          credentials: 'same-origin', cache: 'no-store'
        });
        if (!response.ok) return;
        const status = await response.json();
        if (status.status !== 'completed' || status.completed !== true) return;
        const byMission = new Map((status.validations || []).map(item => [item.mission_id, item.result || {}]));
        const allApproved = missions.every(mission => {
          const result = byMission.get(mission.id);
          return result?.passed === true && result.coverageComplete === true && result.readable === true;
        });
        if (!allApproved) return;
        const allCaptures = await importLatestCentralCaptures();
        const allMissionImagesPresent = missions.every(mission =>
          allCaptures.some(item => item.missionId === mission.id && item.blob instanceof Blob));
        if (!allMissionImagesPresent) {
          setStatus('A validação terminou, mas uma ou mais imagens ainda não puderam ser recuperadas. A plataforma tentará novamente.');
          return;
        }
        await finishValidatedMissions(status.validations || []);
        if (validationPollTimer) clearInterval(validationPollTimer);
        validationPollTimer = null;
      } catch (error) {
        setStatus('A câmera terminou, mas a plataforma ainda está recuperando o resumo: ' + (error?.message || 'aguarde um instante') + '.');
      } finally {
        validationPollBusy = false;
      }
    }, 2500);
  };

  let remoteControlPanel = null;
  let remoteControlState = 'running';
  const showRemoteControlPanel = () => {
    if (remoteControlPanel || !serverCaptureRunId) return;
    const host = companionLauncher || companionStatus?.parentElement || companionButton?.parentElement;
    if (!host) return;
    remoteControlPanel = document.createElement('div');
    remoteControlPanel.className = 'layout-companion-remote-controls';
    remoteControlPanel.setAttribute('role', 'group');
    remoteControlPanel.setAttribute('aria-label', 'Controle remoto do aplicativo de captura');
    remoteControlPanel.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;';
    const actions = [
      ['pause', 'Pausar agente'],
      ['resume', 'Retomar agente'],
      ['stop', 'Parar agente']
    ];
    for (const [action, label] of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.dataset.remoteAction = action;
      button.addEventListener('click', async () => {
        const csrfCookie = document.cookie.split('; ').find(value => value.startsWith('csrf='));
        const csrf = csrfCookie ? decodeURIComponent(csrfCookie.slice(5)) : '';
        if (!csrf) { setStatus('Sessão segura indisponível. Atualize a página e entre novamente.'); return; }
        for (const item of remoteControlPanel.querySelectorAll('button')) item.disabled = true;
        try {
          const response = await fetch('/api/editorial/media/guided-captures/companion-control', {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
            body: JSON.stringify({ blogId, captureRunId: serverCaptureRunId, action })
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok || !result.ok) throw new Error(result.error || 'controle_remoto_recusado');
          remoteControlState = result.state;
          const stopped = remoteControlState === 'stopped';
          remoteControlPanel.querySelector('[data-remote-action="pause"]').disabled = stopped || remoteControlState === 'paused';
          remoteControlPanel.querySelector('[data-remote-action="resume"]').disabled = stopped || remoteControlState === 'running';
          remoteControlPanel.querySelector('[data-remote-action="stop"]').disabled = stopped;
          setStatus(action === 'pause'
            ? 'PAUSAR enviado e confirmado pelo servidor. O aplicativo interromperá a captura na próxima consulta.'
            : action === 'resume'
              ? 'RETOMAR confirmado. O aplicativo pedirá nova autorização para voltar a capturar.'
              : 'PARAR confirmado. A autorização de captura será bloqueada; a sessão local será preservada.');
        } catch (error) {
          setStatus('Não foi possível aplicar o controle remoto: ' + (error?.message || 'erro desconhecido'));
          for (const item of remoteControlPanel.querySelectorAll('button')) item.disabled = false;
        }
      });
      remoteControlPanel.append(button);
    }
    host.append(remoteControlPanel);
    remoteControlPanel.querySelector('[data-remote-action="pause"]').disabled = remoteControlState === 'paused';
    remoteControlPanel.querySelector('[data-remote-action="resume"]').disabled = remoteControlState === 'running';
  };

  companionButton?.addEventListener('click', async () => {
    if (!blogId || !architectureKey || !captureRunId || !missions.length) {
      setStatus('Primeiro carregue e valide o XML do tema para preparar as missões reais.');
      return;
    }
    companionButton.disabled = true;
    try {
      const csrfCookie = document.cookie.split('; ').find(value => value.startsWith('csrf='));
      const csrf = csrfCookie ? decodeURIComponent(csrfCookie.slice(5)) : '';
      if (!csrf) throw new Error('A sessão segura da plataforma não foi encontrada. Atualize a página e entre novamente.');
      const readinessResponse = await fetch('/api/editorial/media/guided-captures/readiness', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      const readiness = await readinessResponse.json().catch(() => ({}));
      if (!readinessResponse.ok || !readiness.ready) {
        throw new Error('A galeria privada ainda não está pronta. Pendências: ' + (readiness.blockers || ['verificação de prontidão indisponível']).join(', ') + '. As capturas locais continuam disponíveis.');
      }
      if (!serverCaptureRunId) {
        const startResponse = await fetch('/api/editorial/media/guided-captures/runs', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
          body: JSON.stringify({ blogId, architectureFingerprint: architectureKey, sourceCaptureRunId: captureRunId })
        });
        const startResult = await startResponse.json().catch(() => ({}));
        if (!startResponse.ok || !startResult.run?.id || startResult.run.status !== 'active') {
          throw new Error('Não foi possível preparar a rodada privada no servidor (' + (startResult.error || startResponse.status) + ').');
        }
        serverCaptureRunId = startResult.run.id;
      }
      const missionPayload = missions.map(mission => ({
        id: mission.id,
        title: mission.title,
        instruction: textInstructions(mission, categorySelect?.value || '', architecture).join(' ')
      }));
      const codeResponse = await fetch('/api/editorial/media/guided-captures/companion-code', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ blogId, captureRunId: serverCaptureRunId, architectureFingerprint: architectureKey, missions: missionPayload })
      });
      const codeResult = await codeResponse.json().catch(() => ({}));
      if (!codeResponse.ok || !codeResult.handoffCode) {
        const reason = codeResult.error === 'guided_capture_companion_migration_pending'
          ? 'A migração segura 043 ainda precisa ser aplicada pelo administrador.'
          : 'Não foi possível emitir o código descartável (' + (codeResult.error || codeResponse.status) + ').';
        throw new Error(reason);
      }
      const payload = {
        version: 2,
        sessionId: captureRunId,
        serverCaptureRunId,
        blogId,
        architectureFingerprint: architectureKey,
        handoffCode: codeResult.handoffCode
      };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const encoded = btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    if (encoded.length > 16000) {
      setStatus('O pacote de missões ficou maior que o limite seguro do link. Reduza os detalhes do XML e tente novamente.');
      return;
    }
      const deepLink = 'blogger-layout-camera://start?payload=' + encoded;
      const link = document.createElement('a');
      link.href = deepLink;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.append(link);
      link.click();
      link.remove();
      startValidationPolling();
      showRemoteControlPanel();
      setStatus('Código de conexão enviado ao aplicativo. Ele expira em 2 minutos e só pode ser usado uma vez; a autorização fica protegida dentro do aplicativo.');
    } catch (error) {
      setStatus(error?.message || 'Não foi possível abrir o aplicativo independente.');
    } finally {
      companionButton.disabled = false;
    }
  });
  exportReportButton?.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('guided-capture:export-current-run', {
      detail: { blogId, captureRunId, button: exportReportButton, status: reportStatus }
    }));
  });
  captureButton.addEventListener('click', async () => {
    if (!stream) await beginScreenShare();
    else await captureFrame();
  });
  captureButton.addEventListener('contextmenu', event => event.preventDefault());
  takeFrameButton?.addEventListener('click', captureFrame);
  uploadButton.addEventListener('click', () => uploadInput.click());
  uploadInput.addEventListener('change', async () => {
    const file = uploadInput.files?.[0];
    if (file) await addImage(file);
    uploadInput.value = '';
  });
  confirmBox.addEventListener('change', updateConfirmAvailability);
  confirmButton.addEventListener('click', confirmMission);
  document.addEventListener('blogger-theme:validated', event => loadArchitecture(event.detail?.xml || xmlInput?.value || '', event.detail?.blogId || ''));
  fileInput?.addEventListener('change', () => {
    if (xmlInput?.value) loadArchitecture(xmlInput.value, window.__selectedBloggerBlogId || '');
  });
  pasteButton?.addEventListener('click', () => {
    if (xmlInput?.value && !root.hidden) return;
    const xml = xmlInput?.value || htmlPaste?.value || '';
    if (xml && window.__selectedBloggerBlogId) loadArchitecture(xml, window.__selectedBloggerBlogId);
  });
  window.addEventListener('pagehide', () => { stopStream(); clearReportImageUrls(); });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
else init();
