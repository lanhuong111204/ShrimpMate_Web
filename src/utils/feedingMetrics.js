export const toNumOrNull = (value) => {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
};

export const getLocalDateKey = (dateInput = new Date()) => {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const getDispensedAmountKg = (record) => {
  if (!record) return 0;
  const status = String(record.status ?? '').toLowerCase();
  const actual = toNumOrNull(record.actualAmountKg);
  const requested = toNumOrNull(record.requestedAmountKg);

  if (status === 'completed') {
    return Math.max(0, actual ?? requested ?? 0);
  }
  if (status === 'running' || status === 'in_progress') {
    return Math.max(0, actual ?? 0);
  }
  if (status === 'stopped') {
    if (String(record.safetyDecision ?? '').toLowerCase() === 'blocked') {
      return 0;
    }
    if (actual !== null && actual > 0) {
      return actual;
    }
    return 0;
  }
  return 0;
};

export const isDispensedFeedingRecord = (record) => {
  if (!record) return false;
  const status = String(record.status ?? '').toLowerCase();
  if (status === 'completed') {
    return true;
  }
  if (status === 'stopped') {
    if (String(record.safetyDecision ?? '').toLowerCase() === 'blocked') {
      return false;
    }
    const actual = toNumOrNull(record.actualAmountKg);
    return actual !== null && actual > 0;
  }
  return false;
};

export const isScheduledForDay = (schedule, dayOfWeek) => {
  if (!schedule || schedule.isEnabled === false) {
    return false;
  }
  if (!Array.isArray(schedule.daysOfWeek) || schedule.daysOfWeek.length === 0) {
    return true;
  }
  return schedule.daysOfWeek.map(Number).includes(dayOfWeek);
};

export const summarizeTodayFeeding = (
  schedules = [],
  records = [],
  referenceDate = new Date(),
) => {
  const dateKey = getLocalDateKey(referenceDate);
  const todayDay = referenceDate.getDay();

  const todayRecords = records.filter((r) => {
    const ts = r.startedAt || r.createdAt;
    return Boolean(ts) && getLocalDateKey(ts) === dateKey;
  });

  const totalFedTodayKg = Number(
    todayRecords.reduce((sum, r) => sum + getDispensedAmountKg(r), 0).toFixed(2),
  );
  const dispensedSessionsToday = todayRecords.filter(isDispensedFeedingRecord).length;
  const runningSessionsToday = todayRecords.filter((r) => {
    const st = String(r.status ?? '').toLowerCase();
    return st === 'running' || st === 'in_progress';
  }).length;

  const todaySchedules = schedules.filter((s) => isScheduledForDay(s, todayDay));
  const enabledSchedulesTodayCount = todaySchedules.length;
  const targetTodayKg = Number(
    todaySchedules
      .reduce((sum, s) => sum + Math.max(0, toNumOrNull(s.feedAmountKg) ?? 0), 0)
      .toFixed(2),
  );
  const remainingTargetTodayKg = Number(Math.max(0, targetTodayKg - totalFedTodayKg).toFixed(2));

  return {
    dateKey,
    totalFedTodayKg,
    dispensedSessionsToday,
    runningSessionsToday,
    enabledSchedulesTodayCount,
    targetTodayKg,
    remainingTargetTodayKg,
  };
};

export const getNextUpcomingSchedule = (schedules = [], referenceDate = new Date()) => {
  const todayDay = referenceDate.getDay();
  const todaySchedules = schedules
    .filter((s) => isScheduledForDay(s, todayDay))
    .slice()
    .sort((a, b) => String(a.timeOfDay || '').localeCompare(String(b.timeOfDay || '')));

  if (todaySchedules.length > 0) {
    const hh = String(referenceDate.getHours()).padStart(2, '0');
    const mm = String(referenceDate.getMinutes()).padStart(2, '0');
    const nowTime = `${hh}:${mm}`;
    const upcoming = todaySchedules.find(
      (s) => String(s.timeOfDay || '').slice(0, 5) >= nowTime,
    );
    return upcoming || todaySchedules[0];
  }

  const fallbackEnabled = schedules
    .filter((s) => s.isEnabled !== false)
    .slice()
    .sort((a, b) => String(a.timeOfDay || '').localeCompare(String(b.timeOfDay || '')));
  return fallbackEnabled[0] || null;
};
