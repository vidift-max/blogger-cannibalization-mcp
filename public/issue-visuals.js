(() => {
  const states = new Set(['pending', 'resolved']);
  const detailsByElement = new WeakMap();
  const normalize = value => states.has(value) ? value : 'pending';
  let panel = null;

  function ensurePanel() {
    if (panel?.isConnected) return panel;
    panel = document.createElement('aside');
    panel.className = 'bc-issue-panel';
    panel.hidden = true;
    panel.setAttribute('role','dialog');
    panel.setAttribute('aria-modal','false');
    panel.setAttribute('aria-label','Detalhes do problema selecionado');
    const head=document.createElement('div');head.className='bc-issue-panel-head';
    const title=document.createElement('strong');title.className='bc-issue-panel-title';
    const close=document.createElement('button');close.type='button';close.className='bc-issue-panel-close';close.textContent='Fechar';close.setAttribute('aria-label','Fechar detalhes do problema');
    close.addEventListener('click',()=>{panel.hidden=true;});
    head.append(title,close);
    const body=document.createElement('div');body.className='bc-issue-panel-body';
    const description=document.createElement('p');description.className='bc-issue-panel-description';
    const recommendation=document.createElement('p');recommendation.className='bc-issue-panel-recommendation';
    const link=document.createElement('a');link.className='bc-issue-panel-link';link.target='_blank';link.rel='noopener noreferrer';link.textContent='Abrir conteúdo relacionado';
    const correction=document.createElement('a');correction.className='bc-issue-panel-correction';correction.hidden=true;correction.textContent='Abrir correção individual';
    body.append(description,recommendation,correction,link);
    panel.append(head,body);
    document.body.append(panel);
    return panel;
  }

  function openPanel(element) {
    const issue=detailsByElement.get(element)||{};
    const root=ensurePanel();
    root.querySelector('.bc-issue-panel-title').textContent=issue.title||'Problema identificado';
    root.querySelector('.bc-issue-panel-description').textContent=issue.reason||issue.label||'Este ponto precisa ser revisado.';
    root.querySelector('.bc-issue-panel-recommendation').textContent=issue.action?'Próxima ação sugerida: '+issue.action:'Acesse a Central de Correções para comparar a evidência e preparar uma proposta.';
    const link=root.querySelector('.bc-issue-panel-link');
    const correction=root.querySelector('.bc-issue-panel-correction');
    let correctionUrl='';
    try{const parsed=new URL(issue.correctionUrl||'',location.origin);if(parsed.origin===location.origin)correctionUrl=parsed.pathname+parsed.search+parsed.hash;}catch{}
    correction.hidden=!correctionUrl;
    if(correctionUrl){correction.href=correctionUrl;correction.textContent=issue.correctionLabel||'Abrir correção individual';}else correction.removeAttribute('href');
    let safeUrl='';
    try{const parsed=new URL(issue.url||'',location.origin);if(['http:','https:'].includes(parsed.protocol))safeUrl=parsed.href;}catch{}
    link.hidden=!safeUrl;
    if(safeUrl)link.href=safeUrl;else link.removeAttribute('href');
    root.hidden=false;
    root.querySelector('.bc-issue-panel-close').focus({preventScroll:true});
    document.dispatchEvent(new CustomEvent('bc:issue-open',{detail:issue}));
  }

  function setState(element, state, label) {
    if (!(element instanceof Element)) throw new TypeError('A região do problema precisa ser um elemento HTML.');
    const normalized = normalize(state);
    element.classList.add('bc-issue-region');
    element.dataset.bcIssueState = normalized;
    if (label) element.setAttribute('aria-label', label);
    let dot = element.querySelector(':scope > .bc-issue-dot');
    if (!dot) {
      dot = document.createElement('button');
      dot.type='button';
      dot.className = 'bc-issue-dot';
      dot.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();openPanel(element);});
      element.append(dot);
    }
    dot.dataset.state = normalized;
    dot.setAttribute('aria-label',normalized==='resolved'?'Ponto corrigido e verificado':'Abrir detalhes do problema pendente');
    dot.title = normalized === 'resolved' ? 'Problema corrigido e verificado' : 'Abrir detalhes do problema';
    return element;
  }

  function mark(element, issue) {
    if (!issue || typeof issue.id !== 'string' || !issue.id.trim()) {
      throw new TypeError('Cada problema precisa de um identificador estável.');
    }
    element.dataset.bcIssueId = issue.id;
    detailsByElement.set(element,{...issue});
    return setState(element, issue.state, issue.label || 'Trecho com problema');
  }

  function setDocumentState(element, issues, options = {}) {
    if (!(element instanceof Element) || !Array.isArray(issues)) {
      throw new TypeError('Informe o documento e a lista de problemas verificados.');
    }
    const allResolved = issues.every(issue => issue && issue.state === 'resolved');
    const verifiedEmptyAudit = issues.length === 0 && options.auditComplete === true;
    const resolved = allResolved && (issues.length > 0 || verifiedEmptyAudit);
    const pending = issues.length > 0 && !allResolved;
    const state = resolved ? 'resolved' : pending ? 'pending' : 'unverified';
    element.dataset.bcDocumentState = state;
    element.classList.toggle('bc-document-resolved', resolved);
    element.classList.toggle('bc-document-pending', pending);
    element.classList.toggle('bc-document-unverified', state === 'unverified');
    return resolved;
  }

  function clear(element) {
    if (!(element instanceof Element)) return;
    element.classList.remove('bc-issue-region');
    delete element.dataset.bcIssueId;
    delete element.dataset.bcIssueState;
    element.querySelector(':scope > .bc-issue-dot')?.remove();
    detailsByElement.delete(element);
  }

  window.BloggerIssueVisuals = Object.freeze({ mark, setState, setDocumentState, clear, openPanel });
})();