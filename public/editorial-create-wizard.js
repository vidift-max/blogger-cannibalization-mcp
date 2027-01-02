(() => {
  'use strict';

  const STORAGE_KEY = 'blogger-editorial-wizard:v1';
  const $ = id => document.getElementById(id);
  const labels = [
    'Modelo HTML',
    'ChatGPT',
    'Imagens',
    'Claude',
    'Revisão',
    'Rascunho'
  ];
  const fields = [
    'contentType','topic','intelligenceMode','researchDateMode','researchSpecificDate',
    'researchDateStart','researchDateEnd','researchLanguage','researchCategory',
    'researchContentType','researchMarket','researchExtra','researchSources',
    'chatgptPrompt','chatgptResearchResult','claudePrompt','claudeResponse',
    'heroImageAlt','inlineImageAlt','imagePlan','customCss','customCssPosition'
  ];
  let currentStep = 1;
  let pages = [];
  let progressItems = [];
  let statusNode;
  let autoAdvanceQueued = false;
  let autoAdvanceTimer = null;
  const setStatus = message => {
    if (statusNode && statusNode.textContent !== message) statusNode.textContent = message;
  };
  let backButton;
  let nextButton;
  const objectUrls = new Map();

  function selectedIntelligenceMode() {
    return document.querySelector('input[name="intelligenceMode"]:checked')?.value || 'standard';
  }

  function collectState() {
    const state = { step: currentStep, savedAt: new Date().toISOString(), fields: {} };
    for (const id of fields) {
      const node = $(id);
      if (!node) continue;
      if (node.type === 'radio') continue;
      if (node.type === 'checkbox') state.fields[id] = node.checked;
      else state.fields[id] = node.value;
    }
    state.fields.intelligenceMode = selectedIntelligenceMode();
    return state;
  }

  window.getEditorialWizardState = collectState;

  function persistState() {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(collectState()));
      setStatus('Progresso textual salvo nesta sessão e, quando houver pesquisa vinculada, sincronizado com o servidor. Arquivos de imagem precisam ser selecionados novamente se a página for recarregada.');
      window.saveEditorialWizardProgress?.(collectState());
    } catch {
      setStatus('O navegador não permitiu salvar o progresso temporário. Mantenha esta página aberta para não perder os dados.');
    }
  }

  function applyWizardState(state) {
    if (!state || typeof state !== 'object') return 1;
    for (const [id, value] of Object.entries(state.fields || {})) {
      const node = $(id);
      if (!node) continue;
      if (id === 'intelligenceMode') {
        const radio = document.querySelector('input[name="intelligenceMode"][value="' + value + '"]');
        if (radio) radio.checked = true;
      } else if (node.type === 'checkbox') node.checked = Boolean(value);
      else node.value = String(value ?? '');
    }
    return Number.isInteger(state.step) ? Math.max(1, Math.min(labels.length, state.step)) : 1;
  }

  function restoreState() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      return raw ? applyWizardState(JSON.parse(raw)) : 1;
    } catch {
      return 1;
    }
  }

  function makePage(step, title, description) {
    const page = document.createElement('section');
    page.className = 'editorial-wizard-page';
    page.dataset.wizardPage = String(step);
    page.hidden = true;
    const heading = document.createElement('header');
    heading.className = 'editorial-wizard-page-heading';
    const h = document.createElement('h2');
    h.textContent = title;
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = description;
    heading.append(h, p);
    page.appendChild(heading);
    return page;
  }

  function buildWizard() {
    const main = document.querySelector('main.editorial-workspace');
    const header = main?.querySelector('.editorial-head');
    if (!main || !header) return false;

    const architecture = $('htmlArchitectureLibrary');
    const research = $('researchSetupPanel');
    const chatgpt = $('chatgptPromptPanel');
    const media = $('editorialMediaPanel');
    const brief = $('briefPanel');
    const claude = $('claudeProductionPanel');
    const preview = $('previewPanel');
    const drafts = $('draftLibraryPanel');
    if (![architecture,research,chatgpt,media,brief,claude,preview,drafts].every(Boolean)) return false;

    const shell = document.createElement('section');
    shell.className = 'editorial-wizard-shell';
    shell.setAttribute('aria-label', 'Etapas da criação editorial');
    const progressMeta = document.createElement('div');
    progressMeta.className = 'editorial-wizard-overview';
    const progressLabel = document.createElement('p');
    progressLabel.className = 'editorial-wizard-progress-label';
    progressLabel.setAttribute('role', 'status');
    progressLabel.setAttribute('aria-live', 'polite');
    const progressBar = document.createElement('progress');
    progressBar.className = 'editorial-wizard-progress-bar';
    progressBar.max = labels.length;
    progressBar.value = currentStep;
    progressBar.setAttribute('aria-label', 'Progresso das etapas de criação');
    progressMeta.append(progressLabel, progressBar);

    const progress = document.createElement('nav');
    progress.className = 'editorial-wizard-progress';
    progress.setAttribute('aria-label', 'Etapas da criação');
    labels.forEach((label, index) => {
      const item = document.createElement('div');
      item.className = 'editorial-wizard-progress-item';
      item.textContent = (index + 1) + '. ' + label;
      item.setAttribute('aria-label', 'Etapa ' + (index + 1) + ': ' + label);
      progress.appendChild(item);
      progressItems.push(item);
    });

    const page1 = makePage(1, 'Etapa 1 — Modelo HTML', 'Examine e salve a arquitetura que será reutilizada nesta criação.');
    const page2 = makePage(2, 'Etapa 2 — ChatGPT: pesquisa e preparação', 'Pesquise o assunto, verifique as informações, prepare o briefing e gere as imagens relacionadas.');
    const page3 = makePage(3, 'Etapa 3 — Imagens do artigo', 'Confira a nitidez, as dimensões e o peso; escolha uma imagem Hero e, se necessário, outra intermediária.');
    const page4 = makePage(4, 'Etapa 4 — Claude: produção', 'Envie o pacote completo ao Claude e devolva aqui o conteúdo estruturado que ele produzir.');
    const page5 = makePage(5, 'Etapa 5 — Montagem e revisão', 'A plataforma aplica a arquitetura, monta a prévia e valida o conteúdo antes de salvar.');
    const page6 = makePage(6, 'Etapa 6 — Biblioteca de rascunhos', 'Consulte os rascunhos privados e suas versões.');
    pages = [page1,page2,page3,page4,page5,page6];

    page1.appendChild(architecture);
    page2.append(research, chatgpt);
    page3.appendChild(media);
    page4.append(brief, claude);
    page5.appendChild(preview);
    page6.appendChild(drafts);

    const controls = document.createElement('div');
    controls.className = 'editorial-wizard-controls';
    backButton = document.createElement('button');
    backButton.type = 'button';
    backButton.className = 'secondary-button editorial-wizard-back';
    backButton.textContent = 'Voltar';
    nextButton = document.createElement('button');
    nextButton.type = 'button';
    nextButton.className = 'editorial-wizard-next';
    nextButton.textContent = 'Avançar';
    statusNode = document.createElement('p');
    statusNode.className = 'editorial-wizard-status';
    statusNode.setAttribute('role', 'status');
    statusNode.setAttribute('aria-live', 'polite');
    controls.append(backButton, statusNode, nextButton);
    shell.append(progressMeta, progress, ...pages, controls);
    header.insertAdjacentElement('afterend', shell);

    backButton.addEventListener('click', () => setStep(currentStep - 1));
    nextButton.addEventListener('click', handleNext);
    return true;
  }

  function hasSavedArchitecture() {
    const history = $('htmlArchitectureHistory')?.textContent || '';
    const status = $('htmlArchitectureStatus')?.textContent || '';
    return /Arquitetura ativa/i.test(history) || /Arquitetura v\d+ salva/i.test(status);
  }

  function hasChatGptPackage() {
    return Boolean(
      $('chatgptPrompt')?.value.trim() &&
      $('chatgptResearchResult')?.value.trim() &&
      $('claudePrompt')?.value.trim()
    );
  }

  function hasSelectedImage(slot) {
    const file = $(slot === 'hero' ? 'heroImageFile' : 'inlineImageFile')?.files?.[0];
    const status = $(slot === 'hero' ? 'heroImageFileStatus' : 'inlineImageFileStatus')?.textContent || '';
    const draftAlreadyExists = /Rascunho #\d+ salvo/i.test($('draftSaveStatus')?.textContent || '');
    return draftAlreadyExists ? /Imagem armazenada/i.test(status) : Boolean(file || /Imagem armazenada/i.test(status));
  }

  function hasRequiredImages() {
    if (!hasSelectedImage('hero')) return false;
    return $('imagePlan')?.value !== 'hero-inline' || hasSelectedImage('inline');
  }

  function hasValidatedPreview() {
    return $('previewPanel')?.hidden === false &&
      /Estrutura válida/i.test($('validationStatus')?.textContent || '');
  }

  function hasSavedDraft() {
    return /Rascunho #\d+ salvo/i.test($('draftSaveStatus')?.textContent || '');
  }

  function canAdvance(step) {
    if (step === 1) return hasSavedArchitecture();
    if (step === 2) return hasChatGptPackage();
    if (step === 3) return hasRequiredImages();
    if (step === 4) return hasValidatedPreview();
    if (step === 5) return hasSavedDraft();
    return false;
  }

  function blockerMessage(step) {
    if (step === 1) return 'Analise e salve uma arquitetura HTML para este blog antes de avançar.';
    if (step === 2) return 'Prepare o prompt, conclua a pesquisa no ChatGPT, cole a resposta e atualize o pacote para Claude.';
    if (step === 3) {
      if (/Rascunho #\d+ salvo/i.test($('draftSaveStatus')?.textContent || '')) return 'Envie as imagens selecionadas para o armazenamento do rascunho antes de concluir.';
      return $('imagePlan')?.value === 'hero-inline' && !hasSelectedImage('inline')
        ? 'Selecione também a imagem intermediária ou escolha somente a imagem Hero.'
        : 'Selecione a imagem Hero gerada para este artigo e confira suas dimensões.';
    }
    if (step === 4) return 'Cole a resposta do Claude e valide o conteúdo. A etapa de revisão abrirá após a validação.';
    if (step === 5) return 'Salve o conteúdo como rascunho privado antes de concluir.';
    return 'Etapa concluída.';
  }

  function refreshControls() {
    if (!pages.length) return;
    pages.forEach((page, index) => { page.hidden = index + 1 !== currentStep; });
    const activeLabel = labels[currentStep - 1] || '';
    const progressLabel = document.querySelector('.editorial-wizard-progress-label');
    const progressBar = document.querySelector('.editorial-wizard-progress-bar');
    if (progressLabel) progressLabel.textContent = 'Etapa ' + currentStep + ' de ' + labels.length + ' · ' + activeLabel;
    if (progressBar) {
      progressBar.value = currentStep;
      progressBar.setAttribute('aria-valuetext', 'Etapa ' + currentStep + ' de ' + labels.length + ': ' + activeLabel);
    }
    progressItems.forEach((item, index) => {
      const step = index + 1;
      item.setAttribute('aria-current', step === currentStep ? 'step' : 'false');
      item.dataset.complete = String(step < currentStep);
    });
    backButton.disabled = currentStep === 1;
    nextButton.hidden = currentStep === labels.length;
    nextButton.textContent = currentStep === 4 ? 'Validar e revisar' : currentStep === 5 ? 'Concluir e ver rascunhos' : 'Avançar';
    nextButton.disabled = currentStep < 6 && !canAdvance(currentStep) && currentStep !== 4 && currentStep !== 5;
    if (currentStep === 4) nextButton.disabled = !$('claudeResponse')?.value.trim();
    if (currentStep === 5) nextButton.disabled = !hasValidatedPreview();
    if (currentStep === 6) setStatus('Criação concluída. O conteúdo permanece privado até uma ação posterior autorizada.');
    else setStatus(canAdvance(currentStep) ? 'Etapa pronta. Você pode avançar quando desejar.' : blockerMessage(currentStep));
  }

  function setStep(step, { persist = true, force = false } = {}) {
    if (!Number.isInteger(step) || step < 1 || step > labels.length) return;
    if (autoAdvanceTimer !== null) window.clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer = null;
    autoAdvanceQueued = false;
    if (!force && step > currentStep && !canAdvance(currentStep) && currentStep !== 4 && currentStep !== 5) {
      refreshControls();
      return;
    }
    currentStep = step;
    refreshControls();
    if (persist) persistState();
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.dispatchEvent(new CustomEvent('editorial:wizard-stage', { detail: { step } }));
  }

  function scheduleAutomaticAdvance() {
    if (autoAdvanceTimer !== null) window.clearTimeout(autoAdvanceTimer);
    autoAdvanceQueued = true;
    const scheduledStep = currentStep;
    autoAdvanceTimer = window.setTimeout(() => {
      autoAdvanceTimer = null;
      autoAdvanceQueued = false;
      // Ignore stale callbacks when the user has navigated since scheduling.
      if (currentStep !== scheduledStep) return;
      if (currentStep >= 1 && currentStep <= 2 && canAdvance(currentStep)) {
        setStep(currentStep + 1);
        return;
      }
      if (currentStep === 3 && canAdvance(3)) {
        // Before the draft exists, image selection completes this stage.
        // After the draft is saved, stored-image confirmation completes the
        // post-save upload pass and takes the user directly to the library.
        setStep(hasSavedDraft() ? 6 : 4);
      }
    }, 350);
  }

  function handleNext() {
    if (currentStep === 4) {
      if (hasValidatedPreview()) { setStep(5); return; }
      $('validateResponse')?.click();
      return;
    }
    if (currentStep === 5) {
      if (hasSavedDraft()) { setStep(6); return; }
      $('saveEditorialDraft')?.click();
      return;
    }
    if (!canAdvance(currentStep)) { refreshControls(); return; }
    setStep(currentStep + 1);
  }

  function attachImageQuality(slot) {
    const isHero = slot === 'hero';
    const input = $(isHero ? 'heroImageFile' : 'inlineImageFile');
    const status = $(isHero ? 'heroImageFileStatus' : 'inlineImageFileStatus');
    if (!input || !status) return;
    const preview = document.createElement('div');
    preview.className = 'editorial-image-quality';
    preview.hidden = true;
    status.insertAdjacentElement('afterend', preview);

    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      preview.replaceChildren();
      preview.hidden = true;
      if (!file) { refreshControls(); return; }
      const allowed = ['image/webp','image/jpeg','image/png'];
      if (!allowed.includes(file.type)) {
        status.textContent = 'Formato não reconhecido. Prefira WebP; JPG e PNG também são aceitos.';
        refreshControls();
        return;
      }
      status.textContent = 'Analisando dimensões e peso da imagem…';
      let width = 0;
      let height = 0;
      let url = '';
      try {
        if (typeof createImageBitmap === 'function') {
          const bitmap = await createImageBitmap(file);
          width = bitmap.width;
          height = bitmap.height;
          bitmap.close?.();
        } else {
          url = URL.createObjectURL(file);
          const image = new Image();
          await new Promise((resolve, reject) => {
            image.onload = resolve;
            image.onerror = reject;
            image.src = url;
          });
          width = image.naturalWidth;
          height = image.naturalHeight;
        }
        if (!width || !height) throw new Error('image_dimensions_unavailable');
        if (!url) url = URL.createObjectURL(file);
        const oldUrl = objectUrls.get(slot);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
        objectUrls.set(slot, url);
        const image = document.createElement('img');
        image.src = url;
        image.alt = 'Prévia da imagem selecionada';
        const details = document.createElement('p');
        const kb = Math.ceil(file.size / 1024);
        const ratio = (width / height).toFixed(2);
        const notes = [];
        const activeArchitecture = window.editorialActiveArchitecture || {};
        const imageSlots = activeArchitecture.inventory?.image_slots || [];
        const targetSlot = imageSlots.find(item => item.role === (isHero ? 'hero' : 'inline'));
        const declaredSlotWidth = Number(targetSlot?.width);
        const targetWidth = Number.isFinite(declaredSlotWidth) && declaredSlotWidth > 0
          ? Math.ceil(declaredSlotWidth * Math.max(1, Math.min(2, window.devicePixelRatio || 1))) : 1200;
        if (width < targetWidth) notes.push('A imagem tem ' + width + ' px de largura; o espaço detectado sugere aproximadamente ' + targetWidth + ' px para manter nitidez na exibição. Confira se o modelo informa a largura real e não reduza a imagem.');
        else notes.push('A largura atende à referência calculada para o espaço do modelo (' + targetWidth + ' px); confirme a nitidez visual na prévia.');
        if (file.size > 1024 * 1024) notes.push('Arquivo acima de 1 MB: avalie compressão WebP sem reduzir excessivamente a dimensão.');
        else if (file.size > 450 * 1024) notes.push('Peso acima da referência aproximada de 400 KB; tente otimizar somente se a qualidade permanecer intacta.');
        else notes.push('Peso dentro da referência leve de aproximadamente 400 KB; isso não substitui a inspeção visual.');
        if (file.type !== 'image/webp') notes.push('WebP pode reduzir o peso, desde que a conversão preserve a nitidez.');
        details.textContent = width + ' × ' + height + ' px · ' + ratio + ' proporção · ' + kb + ' KB · ' + file.type + '. ' + notes.join(' ');
        const title = document.createElement('strong');
        title.textContent = isHero ? 'Prévia da imagem Hero' : 'Prévia da imagem intermediária';
        preview.append(title, image, details);
        preview.hidden = false;
        status.textContent = 'Imagem analisada. Compare a prévia com o assunto e confira a nitidez antes de avançar.';
      } catch {
        if (url) URL.revokeObjectURL(url);
        status.textContent = 'Não foi possível ler as dimensões desta imagem. Escolha outro arquivo.';
        input.value = '';
      }
      persistState();
      refreshControls();
      scheduleAutomaticAdvance();
    });
  }

  function setupImagePlan() {
    const plan = $('imagePlan');
    const inlineSlot = $('inlineUploadHeading')?.closest('.media-upload-slot');
    const update = () => {
      const useInline = plan?.value === 'hero-inline';
      if (inlineSlot) inlineSlot.hidden = !useInline;
      refreshControls();
      persistState();
    };
    plan?.addEventListener('change', update);
    update();
  }

  function setupTemporaryRecovery() {
    const restoredStep = restoreState();
    for (const id of fields) {
      const node = $(id);
      if (!node) continue;
      node.addEventListener('input', () => { persistState(); refreshControls(); scheduleAutomaticAdvance(); });
      node.addEventListener('change', () => { persistState(); refreshControls(); scheduleAutomaticAdvance(); });
    }
    $('intelligenceModeOptions')?.addEventListener('change', () => { persistState(); refreshControls(); });
    const main = document.querySelector('main.editorial-workspace');
    if (main && typeof MutationObserver === 'function') {
      const observer = new MutationObserver(() => {
        refreshControls();
        scheduleAutomaticAdvance();
      });
      observer.observe(main, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden','disabled'] });
    }
    document.addEventListener('editorial:restore-wizard-state', event => {
      const restoredStep = applyWizardState(event.detail);
      setStep(restoredStep, { persist: true, force: true });
      refreshControls();
    });
    document.addEventListener('editorial:validated', () => {
      setStep(5);
    });
    document.addEventListener('editorial:draft-saved', () => {
      // Media files are intentionally uploaded only after the private draft has
      // an ID. Return to the image stage, then finish directly at the library.
      setStep(3);
      setStatus('Rascunho privado criado. Envie a imagem Hero e, se escolhida, a intermediária. Ao confirmar todas as imagens, a biblioteca será aberta automaticamente.');
    });
    document.addEventListener('editorial:media-uploaded', () => {
      refreshControls();
      if (currentStep === 3 && hasRequiredImages()) {
        setStatus('Todas as imagens obrigatórias foram vinculadas. Abrindo a biblioteca de rascunhos…');
        scheduleAutomaticAdvance();
      } else {
        setStatus('Imagem vinculada ao rascunho. Envie também a imagem intermediária, se ela estiver habilitada.');
      }
    });
    window.addEventListener('pagehide', persistState);
    setStep(restoredStep, { persist: false, force: true });
    refreshControls();
  }

  function init() {
    if (!buildWizard()) return;
    attachImageQuality('hero');
    attachImageQuality('inline');
    setupImagePlan();
    setupTemporaryRecovery();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
