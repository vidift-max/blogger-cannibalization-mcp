const value = input => input == null ? '' : String(input);

export function architectureFingerprintSource(architecture) {
  const version = architecture?.version || {};
  const sections = (architecture?.sections || []).map(section => ({
    id: value(section.id),
    name: value(section.name),
    className: value(section.className),
    maxWidgets: value(section.maxWidgets),
    showAddElement: value(section.showAddElement),
    growth: value(section.growth),
    widgets: (section.widgets || []).map(widget => ({
      id: value(widget.id),
      type: value(widget.type),
      title: value(widget.title),
      locked: value(widget.locked),
      visible: value(widget.visible),
      mobile: value(widget.mobile)
    }))
  }));
  return JSON.stringify({
    version: {
      templateUrl: value(version.templateUrl),
      templateVersion: value(version.templateVersion),
      layoutsVersion: value(version.layoutsVersion),
      defaultWidgetVersion: value(version.defaultWidgetVersion),
      version: value(version.version)
    },
    familyCandidates: (architecture?.familyCandidates || []).map(value),
    sections
  });
}
