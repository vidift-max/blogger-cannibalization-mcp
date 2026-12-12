(() => {
  const states = new Set(['pending', 'resolved']);
  const normalize = value => states.has(value) ? value : 'pending';

  function setState(element, state, label) {
    if (!(element instanceof Element)) throw new TypeError('A região do problema precisa ser um elemento HTML.');
    const normalized = normalize(state);
    element.classList.add('bc-issue-region');
    element.dataset.bcIssueState = normalized;
    if (label) element.setAttribute('aria-label', label);
    let dot = element.querySelector(':scope > .bc-issue-dot');
    if (!dot) {
      dot = document.createElement('span');
      dot.className = 'bc-issue-dot';
      dot.setAttribute('aria-hidden', 'true');
      element.append(dot);
    }
    dot.dataset.state = normalized;
    dot.title = normalized === 'resolved' ? 'Problema corrigido e verificado' : 'Problema pendente de correção';
    return element;
  }

  function mark(element, issue) {
    if (!issue || typeof issue.id !== 'string' || !issue.id.trim()) {
      throw new TypeError('Cada problema precisa de um identificador estável.');
    }
    element.dataset.bcIssueId = issue.id;
    return setState(element, issue.state, issue.label || 'Trecho com problema');
  }

  function setDocumentState(element, issues) {
    if (!(element instanceof Element) || !Array.isArray(issues)) {
      throw new TypeError('Informe o documento e a lista de problemas verificados.');
    }
    const allResolved = issues.length > 0 && issues.every(issue => issue && issue.state === 'resolved');
    element.dataset.bcDocumentState = allResolved ? 'resolved' : 'pending';
    element.classList.toggle('bc-document-resolved', allResolved);
    element.classList.toggle('bc-document-pending', !allResolved);
    return allResolved;
  }

  function clear(element) {
    if (!(element instanceof Element)) return;
    element.classList.remove('bc-issue-region');
    delete element.dataset.bcIssueId;
    delete element.dataset.bcIssueState;
    element.querySelector(':scope > .bc-issue-dot')?.remove();
  }

  window.BloggerIssueVisuals = Object.freeze({ mark, setState, setDocumentState, clear });
})();
