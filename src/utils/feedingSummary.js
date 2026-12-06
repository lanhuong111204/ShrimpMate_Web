export const getLocalDateKey = (dateInput = new Date()) => {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const getTodaySprayedKg = (records = [], now = new Date()) => {
  const todayKey = getLocalDateKey(now);
  const amount = records
    .filter((record) => {
      const timestamp = record.startedAt || record.createdAt;
      return timestamp && getLocalDateKey(timestamp) === todayKey;
    })
    .reduce((sum, record) => {
      const actualKg = Number(record.actualAmountKg ?? 0) || 0;
      if (record.status === 'completed') {
        return sum + (actualKg || Number(record.requestedAmountKg ?? 0) || 0);
      }
      if (['running', 'in_progress', 'stopped', 'failed'].includes(record.status)) {
        return sum + actualKg;
      }
      return sum;
    }, 0);

  return Number(amount.toFixed(1));
};
