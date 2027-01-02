export function visualEvidenceItemsForMission(mission) {
  const sections = Array.isArray(mission?.sections) ? mission.sections : [];
  if (mission?.role === 'overview') {
    return sections.map(section => ({
      id: section.id,
      title: section.name || section.id,
      detail: 'Seção do XML',
      kind: 'section'
    }));
  }
  return sections.flatMap(section => [
    {
      id: section.id,
      title: section.name || section.id,
      detail: 'Seção do Layout',
      kind: 'section'
    },
    ...(Array.isArray(section.widgets) ? section.widgets : []).map(widget => ({
      id: widget.id,
      title: widget.title || widget.id,
      detail: (widget.type || 'Gadget') + ' · seção ' + (section.name || section.id),
      kind: 'widget'
    }))
  ]);
}

export function isVisualEvidenceComplete(mission, evidence = {}) {
  const expected = visualEvidenceItemsForMission(mission);
  return expected.length > 0 &&
    expected.every(item => ['visible', 'not_visible', 'uncertain'].includes(evidence[item.id]));
}
