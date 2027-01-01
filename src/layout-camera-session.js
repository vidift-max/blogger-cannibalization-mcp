const SESSION_VERSION = 1;

function assertSession(session) {
  if (!session || session.version !== SESSION_VERSION || !Array.isArray(session.missions)) {
    throw new TypeError('Sessão de câmera inválida.');
  }
}

function currentMission(session) {
  assertSession(session);
  if (session.status !== 'active') throw new Error('A sessão não está ativa.');
  return session.missions[session.currentMissionIndex] || null;
}

export function isValidLayoutCameraSession(session) {
  if (!session || session.version !== SESSION_VERSION ||
      typeof session.sessionId !== 'string' || !session.sessionId ||
      !['active', 'complete'].includes(session.status) ||
      !Array.isArray(session.missions) || session.missions.length === 0 ||
      !Number.isInteger(session.currentMissionIndex) ||
      session.currentMissionIndex < 0 || session.currentMissionIndex > session.missions.length) {
    return false;
  }
  const missionIds = new Set();
  const captureIds = new Set();
  for (const mission of session.missions) {
    if (!mission || typeof mission.id !== 'string' || !mission.id ||
        missionIds.has(mission.id) ||
        !['pending', 'capturing', 'validating', 'needs_more_captures', 'approved'].includes(mission.status) ||
        typeof mission.userConfirmed !== 'boolean' ||
        !Array.isArray(mission.captures)) return false;
    missionIds.add(mission.id);
    for (const capture of mission.captures) {
      if (!capture || typeof capture.captureId !== 'string' || !capture.captureId ||
          captureIds.has(capture.captureId)) return false;
      captureIds.add(capture.captureId);
    }
    if (mission.status === 'approved' && (!mission.userConfirmed || mission.validation?.passed !== true)) return false;
    if (mission.status === 'validating' && (!mission.userConfirmed || mission.captures.length === 0)) return false;
  }
  if (session.status === 'complete') {
    return session.currentMissionIndex === session.missions.length &&
      session.missions.every(mission => mission.status === 'approved');
  }
  return session.currentMissionIndex < session.missions.length &&
    session.missions.slice(0, session.currentMissionIndex).every(mission => mission.status === 'approved');
}

export function recoverOrphanedLayoutCaptures(session, records) {
  if (!isValidLayoutCameraSession(session) || !Array.isArray(records) ||
      session.status !== 'active' || session.currentMissionIndex >= session.missions.length) {
    return { session, recovered: [] };
  }
  const current = session.missions[session.currentMissionIndex];
  if (current.status === 'approved' || current.status === 'validating') {
    return { session, recovered: [] };
  }
  const known = new Set(session.missions.flatMap(mission => mission.captures.map(capture => capture.captureId)));
  const recovered = [];
  const next = structuredClone(session);
  const target = next.missions[next.currentMissionIndex];
  for (const record of records) {
    const captureId = String(record?.captureId || '');
    const metadata = record?.metadata;
    if (!captureId || known.has(captureId) ||
        metadata?.sessionId !== session.sessionId ||
        metadata?.missionId !== current.id) continue;
    known.add(captureId);
    const capture = {
      captureId,
      contentType: String(metadata.contentType || 'image/webp'),
      width: Number.isFinite(metadata.width) ? metadata.width : null,
      height: Number.isFinite(metadata.height) ? metadata.height : null,
      createdAt: String(metadata.createdAt || '')
    };
    target.captures.push(capture);
    recovered.push(captureId);
  }
  if (!recovered.length) return { session, recovered };
  target.status = 'capturing';
  target.userConfirmed = false;
  target.validation = null;
  return { session: next, recovered };
}

export function createLayoutCameraSession(missions, { sessionId, createdAt = new Date().toISOString() } = {}) {
  if (!Array.isArray(missions) || missions.length === 0) {
    throw new TypeError('Informe ao menos uma missão de captura.');
  }
  const ids = missions.map(item => String(item?.id || '').trim());
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) {
    throw new TypeError('Cada missão precisa ter um identificador único.');
  }

  return {
    version: SESSION_VERSION,
    sessionId: String(sessionId || ''),
    status: 'active',
    createdAt,
    currentMissionIndex: 0,
    missions: missions.map((item, index) => ({
      id: ids[index],
      title: String(item.title || ''),
      instruction: String(item.instruction || ''),
      order: index,
      status: 'pending',
      userConfirmed: false,
      captures: [],
      validation: null
    }))
  };
}

export function addLayoutMissionCapture(session, missionId, capture) {
  const mission = currentMission(session);
  if (!mission || mission.id !== missionId) {
    throw new Error('Só é permitido registrar imagens da missão atualmente aberta.');
  }
  if (mission.status === 'approved') throw new Error('Esta missão já foi aprovada.');
  if (!capture || !String(capture.captureId || '').trim()) {
    throw new TypeError('A captura precisa ter um identificador.');
  }
  if (mission.captures.some(item => item.captureId === capture.captureId)) {
    throw new Error('Esta captura já foi registrada.');
  }

  const next = structuredClone(session);
  const target = next.missions[next.currentMissionIndex];
  target.captures.push({
    captureId: String(capture.captureId),
    sha256: String(capture.sha256 || ''),
    contentType: String(capture.contentType || ''),
    width: Number.isFinite(capture.width) ? capture.width : null,
    height: Number.isFinite(capture.height) ? capture.height : null,
    createdAt: String(capture.createdAt || new Date().toISOString())
  });
  target.status = 'capturing';
  target.userConfirmed = false;
  target.validation = null;
  return next;
}

export function confirmLayoutMissionCaptures(session, missionId) {
  const mission = currentMission(session);
  if (!mission || mission.id !== missionId) {
    throw new Error('A confirmação precisa corresponder à missão atual.');
  }
  if (mission.captures.length === 0) {
    throw new Error('Registre ao menos uma captura antes de confirmar.');
  }

  const next = structuredClone(session);
  const target = next.missions[next.currentMissionIndex];
  target.userConfirmed = true;
  target.status = 'validating';
  target.validation = null;
  return next;
}

export function applyLayoutMissionValidation(session, missionId, result) {
  const mission = currentMission(session);
  if (!mission || mission.id !== missionId) {
    throw new Error('A validação precisa corresponder à missão atual.');
  }
  if (!mission.userConfirmed || mission.status !== 'validating') {
    throw new Error('O usuário precisa confirmar as capturas antes da validação.');
  }
  if (!result || typeof result.passed !== 'boolean') {
    throw new TypeError('A validação precisa informar o resultado.');
  }

  const coverageComplete = result.coverageComplete === true;
  const readable = result.readable === true;
  const passed = result.passed && coverageComplete && readable;
  const next = structuredClone(session);
  const target = next.missions[next.currentMissionIndex];
  target.validation = {
    passed,
    coverageComplete,
    readable,
    feedback: String(result.feedback || ''),
    missingAreas: Array.isArray(result.missingAreas) ? result.missingAreas.map(String) : [],
    validatedAt: String(result.validatedAt || new Date().toISOString())
  };

  if (!passed) {
    target.status = 'needs_more_captures';
    target.userConfirmed = false;
    return next;
  }

  target.status = 'approved';
  target.userConfirmed = true;
  next.currentMissionIndex += 1;
  if (next.currentMissionIndex >= next.missions.length) {
    next.status = 'complete';
  }
  return next;
}

export function reopenLayoutMissionAfterValidationError(session, missionId) {
  const mission = currentMission(session);
  if (!mission || mission.id !== missionId || mission.status !== 'validating') {
    throw new Error('Somente a missão atual em validação pode ser reaberta.');
  }
  const next = structuredClone(session);
  const target = next.missions[next.currentMissionIndex];
  target.userConfirmed = false;
  target.status = 'capturing';
  target.validation = null;
  return next;
}

export function getLayoutCameraSessionProgress(session) {
  assertSession(session);
  const approved = session.missions.filter(item => item.status === 'approved').length;
  const current = session.missions[session.currentMissionIndex] || null;
  return {
    status: session.status,
    approvedMissions: approved,
    totalMissions: session.missions.length,
    currentMissionId: current?.id || null,
    currentCaptureCount: current?.captures.length || 0,
    awaitingUserConfirmation: Boolean(current && current.captures.length && !current.userConfirmed),
    awaitingValidation: current?.status === 'validating'
  };
}
