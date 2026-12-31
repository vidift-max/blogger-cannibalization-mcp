function finiteMetric(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

export function buildSearchPerformanceRanges(days = 28, now = new Date()) {
  const safeDays = Number.isInteger(days) && days >= 7 && days <= 90 ? days : 28;
  const end = new Date(now);
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() - 1);
  const currentEnd = end.toISOString().slice(0, 10);
  const currentStartDate = new Date(end);
  currentStartDate.setUTCDate(currentStartDate.getUTCDate() - safeDays + 1);
  const previousEndDate = new Date(currentStartDate);
  previousEndDate.setUTCDate(previousEndDate.getUTCDate() - 1);
  const previousStartDate = new Date(previousEndDate);
  previousStartDate.setUTCDate(previousStartDate.getUTCDate() - safeDays + 1);
  return {
    days: safeDays,
    current: { startDate: currentStartDate.toISOString().slice(0, 10), endDate: currentEnd },
    previous: { startDate: previousStartDate.toISOString().slice(0, 10), endDate: previousEndDate.toISOString().slice(0, 10) }
  };
}

export function normalizeSearchAnalyticsRows(rows = []) {
  return rows.filter(row => Array.isArray(row.keys) && typeof row.keys[0] === 'string')
    .map(row => ({
      key: row.keys[0],
      clicks: finiteMetric(row.clicks),
      impressions: finiteMetric(row.impressions),
      ctr: finiteMetric(row.ctr),
      position: finiteMetric(row.position)
    }));
}

export function compareSearchAnalyticsRows(currentRows = [], previousRows = []) {
  const previous = new Map(normalizeSearchAnalyticsRows(previousRows).map(row => [row.key, row]));
  return normalizeSearchAnalyticsRows(currentRows).map(current => {
    const before = previous.get(current.key) || { clicks: 0, impressions: 0, ctr: 0, position: 0 };
    const clickChange = current.clicks - before.clicks;
    const impressionChange = current.impressions - before.impressions;
    const percentChange = (value, prior) => prior > 0 ? Number(((value - prior) / prior * 100).toFixed(1)) : null;
    const enoughData = current.impressions >= 20 || before.impressions >= 20;
    let trend = 'insufficient_data';
    if (enoughData) {
      if (clickChange > 0 && impressionChange > 0) trend = 'growing';
      else if (clickChange < 0 && impressionChange < 0) trend = 'declining';
      else trend = 'mixed_or_stable';
    }
    return {
      ...current,
      previous_clicks: before.clicks,
      previous_impressions: before.impressions,
      clicks_change: clickChange,
      clicks_change_percent: percentChange(current.clicks, before.clicks),
      impressions_change: impressionChange,
      impressions_change_percent: percentChange(current.impressions, before.impressions),
      ctr_change_percentage_points: Number(((current.ctr - before.ctr) * 100).toFixed(2)),
      position_change: Number((before.position - current.position).toFixed(2)),
      trend,
      confidence: enoughData ? 'directional' : 'low_sample'
    };
  }).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
}
