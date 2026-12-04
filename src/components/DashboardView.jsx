import React, { useState, useEffect, useCallback } from 'react';
import { 
  Download, 
  Cpu, 
  Wind, 
  LayoutGrid, 
  List,
  AlertTriangle, 
  AlertOctagon,
  Lightbulb,
  CheckCircle2, 
  ShieldCheck,
  ArrowUpRight,
  SlidersHorizontal,
  Warehouse,
  Waves,
  Plus,
  RotateCw
} from 'lucide-react';
import { alertService } from '../services/alertService';
import { getErrorMessage } from '../services/apiClient';
import {
  getAlertSeverityLevel,
  getSeverityMeta,
  formatLogTimestamp,
} from '../utils/alertHelpers';
import { evaluateWaterMetric } from '../utils/waterQualityThresholds';
import { getLocalDateKey, isScheduledForDay } from '../utils/feedingMetrics';
import { WaterQualityGaugeGrid } from './common/WaterQualityGaugeGrid';

const buildPondWaterMetrics = (pond) => [
  {
    key: 'dissolvedOxygenMgL',
    label: 'Oxy (DO)',
    shortLabel: 'DO',
    value: pond.do,
    formatted: pond.do !== null && pond.do !== undefined ? pond.do.toFixed(2) : '--',
    unit: 'mg/L',
  },
  {
    key: 'ph',
    label: 'Độ pH',
    shortLabel: 'pH',
    value: pond.ph,
    formatted: pond.ph !== null && pond.ph !== undefined ? pond.ph.toFixed(1) : '--',
    unit: '',
  },
  {
    key: 'temperatureC',
    label: 'Nhiệt độ',
    shortLabel: 'Nhiệt',
    value: pond.temp,
    formatted: pond.temp !== null && pond.temp !== undefined ? pond.temp.toFixed(1) : '--',
    unit: '°C',
  },
  {
    key: 'salinityPpt',
    label: 'Độ mặn',
    shortLabel: 'Mặn',
    value: pond.salinity,
    formatted: pond.salinity !== null && pond.salinity !== undefined ? pond.salinity.toFixed(1) : '--',
    unit: '‰',
  },
  {
    key: 'ammoniaMgL',
    label: 'Khí độc NH₃',
    shortLabel: 'NH₃',
    value: pond.nh3,
    formatted: pond.nh3 !== null && pond.nh3 !== undefined ? pond.nh3.toFixed(2) : '--',
    unit: 'mg/L',
  },
  {
    key: 'turbidityNtu',
    label: 'Độ đục',
    shortLabel: 'Đục',
    value: pond.turbidity,
    formatted: pond.turbidity !== null && pond.turbidity !== undefined ? pond.turbidity.toFixed(1) : '--',
    unit: 'NTU',
  },
];

const getTelemetryStaleMinutes = (measuredAt, nowMs) => {
  if (!measuredAt) return 0;
  const measuredMs = new Date(measuredAt).getTime();
  if (!Number.isFinite(measuredMs) || nowMs - measuredMs <= 30 * 60 * 1000) {
    return 0;
  }
  return Math.floor((nowMs - measuredMs) / 60000);
};

const formatHopperLabel = (pond) => {
  if (!pond?.feederDevice) return 'Chưa gán máy';
  if (pond.hopperKg === null || pond.hopperKg === undefined) return 'Chưa có dữ liệu';
  return `${pond.hopperKg} kg`;
};

const getFeederActionState = (pond) => {
  if (!pond?.feederDevice) {
    return {
      disabled: true,
      title: 'Chưa gán máy cho ăn',
    };
  }
  if (pond.feederDevice.status !== 'online') {
    return {
      disabled: true,
      title: 'Máy cho ăn đang ngoại tuyến (offline)',
    };
  }
  return {
    disabled: false,
    title: 'Rải thử 10 giây (0.5 kg)',
  };
};

export const DashboardView = ({
  farms = [],
  selectedFarmId = 'all',
  ponds = [],
  activePond = null,
  onSelectPond,
  logs = [],
  isLoading = false,
  alertRefreshKey = 0,
  onAlertsChanged,
  onNavigateTab,
  onRefillFeed,
  onTogglePondPause,
  onRunTestFeeder,
  onShowToast,
}) => {
  const [viewMode, setViewMode] = useState('grid');
  const [showSvgGauges, setShowSvgGauges] = useState(true);
  const [kpiScope, setKpiScope] = useState('pond'); // 'pond' = theo từng ao đang chọn, 'all' = tổng hợp tất cả ao
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Ao đang được chọn để hiển thị chi tiết
  const featuredPond = ponds.find((p) => p.id === activePond?.id) || ponds[0] || null;
  const isSinglePondScope = kpiScope === 'pond' && Boolean(featuredPond);
  const scopedPonds = isSinglePondScope ? [featuredPond] : ponds;

  // Cảnh báo thời gian thực từ Backend (lọc đúng theo ao đang chọn hoặc trang trại)
  const [liveAlerts, setLiveAlerts] = useState([]);
  const [alertSummary, setAlertSummary] = useState({ open: 0, total: 0 });
  const [alertError, setAlertError] = useState('');

  const scopedPondIdsKey = scopedPonds.map((p) => p.id).join(',');

  const fetchAlerts = useCallback(async () => {
    try {
      const pondIdList = scopedPondIdsKey ? scopedPondIdsKey.split(',').filter(Boolean) : [];

      if (pondIdList.length === 0) {
        setLiveAlerts([]);
        setAlertSummary({ open: 0, total: 0 });
        setAlertError('');
        return;
      }

      if (isSinglePondScope || pondIdList.length === 1) {
        const scopedPondId = pondIdList[0];
        const [alertsRes, summaryRes] = await Promise.all([
          alertService.getAlerts({
            status: 'open',
            pondId: scopedPondId,
            limit: 20,
          }),
          alertService.getSummary(scopedPondId).catch(() => null),
        ]);
        const rawList = Array.isArray(alertsRes) ? alertsRes : alertsRes?.data || [];
        setLiveAlerts(rawList);
        setAlertSummary({
          open: Number(summaryRes?.open ?? alertsRes?.total ?? rawList.length),
          total: Number(summaryRes?.total ?? alertsRes?.total ?? rawList.length),
        });
        setAlertError('');
        return;
      }

      const [perPondAlertsRes, perPondSummaryRes] = await Promise.all([
        Promise.all(
          pondIdList.map((pId) =>
            alertService.getAlerts({ status: 'open', pondId: pId, limit: 20 }).catch(() => [])
          )
        ),
        Promise.all(
          pondIdList.map((pId) => alertService.getSummary(pId).catch(() => null))
        ),
      ]);
      const seen = new Set();
      const merged = [];
      perPondAlertsRes.forEach((res) => {
        const list = Array.isArray(res) ? res : res?.data || [];
        list.forEach((item) => {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        });
      });
      merged.sort(
        (a, b) =>
          new Date(b.triggeredAt || b.createdAt || 0).getTime() -
          new Date(a.triggeredAt || a.createdAt || 0).getTime()
      );
      const hasAnySummary = perPondSummaryRes.some((s) => s !== null);
      const summedOpen = hasAnySummary
        ? perPondSummaryRes.reduce((sum, s) => sum + Number(s?.open ?? 0), 0)
        : merged.length;
      const summedTotal = hasAnySummary
        ? perPondSummaryRes.reduce((sum, s) => sum + Number(s?.total ?? 0), 0)
        : merged.length;
      setLiveAlerts(merged);
      setAlertSummary({ open: summedOpen, total: summedTotal });
      setAlertError('');
    } catch (err) {
      setAlertError(getErrorMessage(err, 'Không thể tải danh sách cảnh báo từ máy chủ.'));
    }
  }, [isSinglePondScope, scopedPondIdsKey]);

  useEffect(() => {
    const initialTimer = setTimeout(() => {
      fetchAlerts();
    }, 0);
    const timer = setInterval(fetchAlerts, 15000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(timer);
    };
  }, [fetchAlerts, alertRefreshKey]);

  useEffect(() => {
    const clockTimer = setInterval(() => {
      setNowMs(Date.now());
    }, 60000);
    return () => {
      clearInterval(clockTimer);
    };
  }, []);

  const handleAcknowledgeAlert = async (id) => {
    try {
      await alertService.acknowledgeAlert(id);
      onShowToast?.('Đã tiếp nhận xử lý sự cố.', 'info');
      await fetchAlerts();
      onAlertsChanged?.();
    } catch (err) {
      onShowToast?.(getErrorMessage(err, 'Không thể xác nhận tiếp nhận cảnh báo.'), 'alert');
    }
  };

  const handleResolveAlert = async (id) => {
    try {
      await alertService.resolveAlert(id);
      onShowToast?.('Đã đánh dấu giải quyết sự cố hoàn tất.', 'success');
      await fetchAlerts();
      onAlertsChanged?.();
    } catch (err) {
      onShowToast?.(getErrorMessage(err, 'Không thể cập nhật hoàn tất xử lý cảnh báo.'), 'alert');
    }
  };

  // Tính toán các chỉ số thực tế theo phạm vi đang chọn (từng ao cụ thể hoặc tổng hợp tất cả ao)
  const totalSprayedToday = Number(
    scopedPonds.reduce((sum, p) => sum + Number(p.sprayedKg || 0), 0).toFixed(2)
  );
  const targetSprayedToday = Number(
    scopedPonds.reduce((sum, p) => sum + Number(p.targetKg || 0), 0).toFixed(2)
  );
  const feedProgressPct =
    targetSprayedToday > 0
      ? Math.min(100, Math.round((totalSprayedToday / targetSprayedToday) * 100))
      : 0;
  const dispensedSessionsToday = scopedPonds.reduce(
    (sum, p) => sum + Number(p.dispensedSessionsToday || 0),
    0
  );
  const todayDayOfWeek = new Date().getDay();
  const enabledScheduleCount = scopedPonds.reduce(
    (sum, p) =>
      sum +
      (p.enabledSchedulesTodayCount ??
        (Array.isArray(p.schedules)
          ? p.schedules.filter((s) => isScheduledForDay(s, todayDayOfWeek)).length
          : 0)),
    0
  );
  const openAlertCount = Number(alertSummary?.open ?? liveAlerts.length);

  const pondsWithDo = scopedPonds.filter((p) => p.do !== null && p.do !== undefined);
  const pondsWithTemp = scopedPonds.filter((p) => p.temp !== null && p.temp !== undefined);
  const pondsWithPh = scopedPonds.filter((p) => p.ph !== null && p.ph !== undefined);

  const avgDo =
    pondsWithDo.length > 0
      ? (pondsWithDo.reduce((sum, p) => sum + p.do, 0) / pondsWithDo.length).toFixed(2)
      : null;
  const avgTemp =
    pondsWithTemp.length > 0
      ? (pondsWithTemp.reduce((sum, p) => sum + p.temp, 0) / pondsWithTemp.length).toFixed(1)
      : null;
  const avgPh =
    pondsWithPh.length > 0
      ? (pondsWithPh.reduce((sum, p) => sum + p.ph, 0) / pondsWithPh.length).toFixed(1)
      : null;

  const onlineFeeders = scopedPonds.filter((p) => p.feederDevice && p.feederDevice.status === 'online').length;
  const feedingPondsCount = scopedPonds.filter((p) => p.isFeeding).length;
  const totalFeeders = scopedPonds.filter((p) => p.feederDevice).length;
  const warningPonds = scopedPonds.filter(
    (p) => p.status === 'empty_hopper' || (p.do !== null && p.do < 4.0)
  );

  // Vòng tròn tiến độ thức ăn (r = 22, chu vi = 138.2)
  const ringCircumference = 138.2;
  const ringOffset = ringCircumference - (feedProgressPct / 100) * ringCircumference;

  const handleExportLog = () => {
    const csvContent = [
      'Thời gian,Mã ao,Sự kiện,Loại cảnh báo',
      ...logs.map(
        (l) =>
          `${l.timestamp},${l.pondCode || 'TRẠM'},"${l.title} - ${l.message}",${l.type}`
      ),
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `shrimpmate_nhat_ky_${getLocalDateKey(new Date())}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onShowToast('Đã xuất báo cáo nhật ký vận hành ra tệp CSV thành công.', 'success');
  };

  const renderStatusBadge = (pond) => {
    if (pond.isFeeding) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-[#FFF7ED] text-[#EA580C] border border-[#FDBA74] shadow-xs">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#EA580C] opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-[#EA580C]"></span>
          </span>
          Đang cho ăn
        </span>
      );
    }
    if (pond.status === 'empty_hopper') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-[#FEF3C7] text-[#B45309] border border-amber-300">
          <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
          Cảnh báo phễu
        </span>
      );
    }
    if (pond.dbStatus === 'maintenance') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-[#FFDBCA] text-[#9D4300]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#EA580C]" />
          Đang cải tạo
        </span>
      );
    }
    if (pond.dbStatus === 'inactive') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-600 border border-slate-200">
          <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
          Tạm ngưng
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-[#E8F5E9] text-[#006E2D] border border-[#7CF994]">
        <span className="w-1.5 h-1.5 rounded-full bg-[#006E2D]" />
        Đang hoạt động
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* 1. BANNER QUY TẮC AN TOÀN NƯỚC (SAFETY RULE ENGINE) */}
      <div className="rounded-2xl p-4 bg-[#E8F5E9] border border-[#7CF994] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#006E2D] text-white flex items-center justify-center shrink-0 shadow-xs">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-extrabold tracking-wide text-[#006E2D]">
                Bộ quy tắc an toàn môi trường nước: Đang bảo vệ
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white text-[#006E2D] border border-[#7CF994]">
                {isSinglePondScope
                  ? `${featuredPond.code} — ${featuredPond.name}`
                  : ponds.length > 0
                    ? `${ponds.length} ao được giám sát`
                    : 'Chưa có ao nuôi'}
              </span>
            </div>
            <p className="text-xs text-[#005320] mt-0.5 font-medium">
              {avgDo !== null
                ? isSinglePondScope
                  ? `Chỉ số thực tế ${featuredPond.code}: DO (${avgDo} mg/L), pH (${avgPh ?? '--'}) và Nhiệt độ (${avgTemp ?? '--'}°C).`
                  : `Chỉ số trung bình thực tế (${pondsWithDo.length}/${ponds.length} ao có đo): DO (${avgDo} mg/L), pH (${avgPh ?? '--'}) và Nhiệt độ (${avgTemp ?? '--'}°C).`
                : isSinglePondScope
                  ? `${featuredPond.code} hiện chưa có dữ liệu đo cảm biến nước từ trạm IoT.`
                  : 'Hệ thống tự động kiểm tra nồng độ DO, pH, nhiệt độ và khí độc NH₃ trước mỗi lệnh xả thức ăn.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => onNavigateTab('schedule')}
            className="text-xs font-bold px-3 py-1.5 rounded-xl bg-white text-[#006E2D] border border-[#7CF994] hover:bg-[#F0FDF4] transition cursor-pointer"
          >
            Xem quy tắc an toàn
          </button>
        </div>
      </div>

      {/* 2. TIÊU ĐỀ TRANG & THAO TÁC */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#0B1C30] tracking-tight font-display">
            {isSinglePondScope
              ? `Tổng quan vận hành — ${featuredPond.code} (${featuredPond.name})`
              : 'Tổng quan vận hành trang trại'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {isSinglePondScope
              ? `Đang hiển thị số liệu thực tế của riêng ${featuredPond.code} (${featuredPond.farmName || 'Trang trại'}): lượng thức ăn, 6 chỉ số nước, máy cho ăn và cảnh báo.`
              : 'Số liệu thực tế tổng hợp từ cơ sở dữ liệu: lượng thức ăn, 6 chỉ số môi trường nước và trạng thái thiết bị từng ao nuôi.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <button
            onClick={() => onNavigateTab('feeder', featuredPond?.id)}
            disabled={ponds.length === 0}
            className="h-9 px-3.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed bg-white hover:bg-[#EFF4FF] text-[#006398] border-[#D3E4FE] shadow-2xs"
          >
            <SlidersHorizontal className="w-4 h-4 text-[#006398]" />
            <span>Điều khiển Máy cho ăn</span>
          </button>

          <button
            onClick={handleExportLog}
            className="h-9 px-3.5 rounded-xl bg-[#EA580C] text-white hover:bg-[#C2410C] text-xs font-bold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Xuất báo cáo (.CSV)</span>
          </button>
        </div>
      </div>

      {/* 2.5. BỘ CHỌN PHẠM VI SỐ LIỆU (THEO TỪNG AO HOẶC TỔNG HỢP TẤT CẢ AO) */}
      {ponds.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap bg-white rounded-2xl p-2.5 border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide px-2">
            Phạm vi số liệu:
          </span>
          {ponds.map((pond) => {
            const isSelected = isSinglePondScope && featuredPond?.id === pond.id;
            return (
              <button
                key={pond.id}
                type="button"
                onClick={() => {
                  setKpiScope('pond');
                  onSelectPond?.(pond.id);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 border ${
                  isSelected
                    ? 'bg-[#006398] text-white border-[#006398] shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-[#EFF4FF] hover:text-[#006398]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isSelected
                      ? 'bg-[#7CF994]'
                      : pond.hasTelemetry
                        ? 'bg-[#006E2D]'
                        : 'bg-slate-400'
                  }`}
                />
                <span>{pond.code}</span>
                <span className={`font-medium hidden sm:inline ${isSelected ? 'text-sky-100' : 'text-slate-500'}`}>
                  ({pond.name})
                </span>
              </button>
            );
          })}
          {ponds.length > 1 && (
            <button
              type="button"
              onClick={() => setKpiScope('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ml-auto ${
                !isSinglePondScope
                  ? 'bg-[#EA580C] text-white border-[#EA580C] shadow-xs'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-orange-50 hover:text-[#EA580C]'
              }`}
            >
              Tổng hợp tất cả ({ponds.length} ao)
            </button>
          )}
        </div>
      )}

      {/* 3. 4 THẺ KPI TỪ DỮ LIỆU THẬT THEO AO / TRANG TRẠI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: TỔNG THỨC ĂN HÔM NAY */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200 border-l-4 border-l-[#EA580C] shadow-2xs flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold tracking-wide text-slate-500">
                {isSinglePondScope ? `Thức ăn đã rải (${featuredPond.code})` : 'Tổng thức ăn đã rải'}
              </p>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-3xl font-extrabold text-[#0B1C30] font-mono-num">
                  {totalSprayedToday.toFixed(1)}
                </span>
                <span className="text-xs font-semibold text-slate-400 font-mono-num">
                  / {targetSprayedToday.toFixed(1)} kg
                </span>
              </div>
            </div>
            <div className="relative w-14 h-14 flex items-center justify-center shrink-0">
              <svg className="w-14 h-14 -rotate-90" viewBox="0 0 56 56">
                <circle cx="28" cy="28" r="22" stroke="#FFDBCA" strokeWidth="5" fill="none" />
                <circle
                  cx="28"
                  cy="28"
                  r="22"
                  stroke="#EA580C"
                  strokeWidth="5"
                  fill="none"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  strokeLinecap="round"
                />
              </svg>
              <span className="absolute text-[11px] font-extrabold text-[#9D4300] font-mono-num">
                {feedProgressPct}%
              </span>
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs gap-2">
            <span className="text-[#006E2D] font-bold truncate">
              {isSinglePondScope
                ? featuredPond.name
                : ponds.length > 0
                  ? `Tổng hợp từ ${ponds.length} ao`
                  : 'Chưa có ao nuôi'}
            </span>
            <span className="text-slate-500 font-medium shrink-0 font-mono-num">
              {enabledScheduleCount > 0
                ? `${dispensedSessionsToday}/${enabledScheduleCount} cữ đã rải`
                : `${dispensedSessionsToday} cữ đã rải`}
            </span>
          </div>
        </div>

        {/* KPI 2: OXY HÒA TAN (DO) */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200 border-l-4 border-l-[#006398] shadow-2xs flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-bold tracking-wide text-slate-500">
                {isSinglePondScope ? `Oxy hòa tan (DO) — ${featuredPond.code}` : 'Oxy hòa tan trung bình (DO)'}
              </p>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-3xl font-extrabold text-[#006398] font-mono-num">
                  {avgDo ?? '--'}
                </span>
                <span className="text-xs font-semibold text-slate-400 font-mono-num">mg/L</span>
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#EFF4FF] text-[#006398] flex items-center justify-center">
              <Wind className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 space-y-1.5">
            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#006398] to-[#006E2D] rounded-full"
                style={{ width: avgDo ? `${Math.min(100, (parseFloat(avgDo) / 8.0) * 100)}%` : '0%' }}
              />
            </div>
            <div className="flex justify-between text-[11px] font-medium text-slate-500">
              <span>
                Nhiệt: <strong className="text-[#0B1C30]">{avgTemp ? `${avgTemp}°C` : '--'}</strong> • pH:{' '}
                <strong className="text-[#0B1C30]">{avgPh ?? '--'}</strong>
              </span>
              <span
                className={`font-bold ${
                  avgDo === null
                    ? 'text-slate-400'
                    : parseFloat(avgDo) >= 4.0
                      ? 'text-[#006E2D]'
                      : parseFloat(avgDo) >= 3.5
                        ? 'text-[#B45309]'
                        : 'text-[#BA1A1A]'
                }`}
              >
                {avgDo !== null
                  ? parseFloat(avgDo) >= 4.0
                    ? 'Đạt chuẩn'
                    : parseFloat(avgDo) >= 3.5
                      ? 'Cảnh báo DO'
                      : 'Nguy cấp'
                  : 'Chưa có số đo'}
              </span>
            </div>
          </div>
        </div>

        {/* KPI 3: TRẠNG THÁI TRẠM MÁY CHO ĂN */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200 border-l-4 border-l-[#006E2D] shadow-2xs flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-bold tracking-wide text-slate-500">
                {isSinglePondScope ? `Máy cho ăn (${featuredPond.code})` : 'Thiết bị máy cho ăn'}
              </p>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-3xl font-extrabold text-[#006E2D] font-mono-num">
                  {onlineFeeders}
                </span>
                <span className="text-xs font-semibold text-slate-400 font-mono-num">
                  / {totalFeeders} trực tuyến
                </span>
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#E8F5E9] text-[#006E2D] flex items-center justify-center">
              <Cpu className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs gap-2">
            {isSinglePondScope ? (
              featuredPond.feederDevice ? (
                <>
                  <span
                    className={`px-2 py-0.5 rounded-md font-bold truncate ${
                      featuredPond.feederDevice.status === 'online'
                        ? 'bg-[#E8F5E9] text-[#006E2D]'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {featuredPond.feederDevice.deviceUid || 'Đã gán máy'}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-[#EFF4FF] text-[#006398] font-bold shrink-0">
                    {featuredPond.isFeeding
                      ? 'Đang xả cám'
                      : `Phễu: ${formatHopperLabel(featuredPond)}`}
                  </span>
                </>
              ) : (
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-bold">
                  Ao chưa gán máy cho ăn
                </span>
              )
            ) : (
              <>
                <span className="px-2 py-0.5 rounded-md bg-[#E8F5E9] text-[#006E2D] font-bold">
                  {onlineFeeders} Sẵn sàng
                </span>
                {feedingPondsCount > 0 ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FFF7ED] text-[#EA580C] font-bold border border-[#FDBA74]">
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#EA580C] opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-[#EA580C]"></span>
                    </span>
                    {feedingPondsCount} ao đang ăn
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-md bg-[#EFF4FF] text-[#006398] font-bold">
                    {ponds.length - totalFeeders} Ao chưa gán máy
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {/* KPI 4: CẢNH BÁO VẬN HÀNH */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200 border-l-4 border-l-[#F59E0B] shadow-2xs flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[11px] font-bold tracking-wide text-slate-500">
                {isSinglePondScope ? `Cảnh báo mở (${featuredPond.code})` : 'Cảnh báo môi trường & thiết bị'}
              </p>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-3xl font-extrabold text-[#B45309] font-mono-num">
                  {openAlertCount}
                </span>
                <span className="text-xs font-semibold text-slate-500">sự cố cần chú ý</span>
              </div>
            </div>
            <span
              className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${
                openAlertCount > 0
                  ? 'bg-[#FEF3C7] text-[#B45309]'
                  : 'bg-[#E8F5E9] text-[#006E2D]'
              }`}
            >
              {openAlertCount > 0 ? 'Có cảnh báo mở' : 'Ổn định'}
            </span>
          </div>
          <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-slate-600 font-medium truncate mr-2">
              {liveAlerts[0]?.message ||
                (warningPonds[0]
                  ? `${warningPonds[0].code}: Cần kiểm tra phễu/DO`
                  : isSinglePondScope
                    ? `${featuredPond.code} đang hoạt động ổn định`
                    : 'Tất cả các ao ổn định')}
            </span>
            <button
              onClick={() => onNavigateTab('logs')}
              className="text-[#EA580C] font-bold hover:underline shrink-0 cursor-pointer"
            >
              Xem nhật ký →
            </button>
          </div>
        </div>
      </div>

      {/* 3.5. LƯỚI 6 VÒNG TRÒN TIẾN ĐỘ SVG ĐO CHẤT LƯỢNG NƯỚC */}
      {featuredPond && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Waves className="w-4 h-4 text-[#006398]" />
              <h2 className="text-sm font-bold text-[#0B1C30]">
                Giám sát 6 chỉ số nước (SVG) — {featuredPond.code} ({featuredPond.name})
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigateTab('iot', featuredPond.id)}
                className="text-xs font-bold text-[#006398] hover:underline cursor-pointer"
              >
                Xem đồ thị lịch sử →
              </button>
              <button
                type="button"
                onClick={() => setShowSvgGauges((v) => !v)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {showSvgGauges ? 'Thu gọn' : 'Mở rộng'}
              </button>
            </div>
          </div>
          {showSvgGauges && <WaterQualityGaugeGrid pond={featuredPond} compact />}
        </div>
      )}

      {/* 4. DANH SÁCH GIÁM SÁT CHI TIẾT TỪNG AO NUÔI */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0B1C30] font-display">
              Giám sát chi tiết từng ao nuôi ({ponds.length} ao)
            </h2>
            <p className="text-xs text-slate-500">
              Hiển thị dữ liệu thực tế từ cơ sở dữ liệu kèm tên trang trại trực thuộc • Bấm vào từng ao để điều khiển máy rải cám
            </p>
          </div>

          {ponds.length > 0 && (
            <div className="flex items-center gap-2 self-start sm:self-auto">
              <div className="inline-flex p-1 rounded-xl bg-white border border-slate-200 shadow-2xs">
                <button
                  onClick={() => setViewMode('grid')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                    viewMode === 'grid'
                      ? 'bg-[#EA580C] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-[#0B1C30]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Thẻ trực quan</span>
                </button>
                <button
                  onClick={() => setViewMode('table')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                    viewMode === 'table'
                      ? 'bg-[#EA580C] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-[#0B1C30]'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>Bảng dữ liệu</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <RotateCw className="w-4 h-4 animate-spin text-[#006398]" />
            <span>Đang đồng bộ dữ liệu thực tế từ cơ sở dữ liệu...</span>
          </div>
        ) : ponds.length === 0 ? (
          /* TRẠNG THÁI RỖNG CHO TÀI KHOẢN MỚI CHƯA CÓ TRANG TRẠI / AO NUÔI */
          <div className="bg-white rounded-2xl border-2 border-dashed border-slate-200 p-10 text-center max-w-2xl mx-auto space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[#FFF8F5] text-[#EA580C] flex items-center justify-center mx-auto">
              <Waves className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-[#0B1C30]">
                {farms.length === 0
                  ? 'Chưa có trang trại và ao nuôi nào trong tài khoản của bạn'
                  : 'Trang trại hiện tại chưa có ao nuôi nào'}
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed max-w-lg mx-auto">
                Hệ thống chỉ hiển thị dữ liệu thật từ cơ sở dữ liệu. Hãy khởi tạo trang trại và khai báo ao nuôi đầu tiên để bắt đầu theo dõi các chỉ số nước, lịch cho ăn và thiết bị IoT.
              </p>
            </div>
            <div className="pt-1">
              <button
                onClick={() => onNavigateTab('ponds')}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#EA580C] hover:bg-[#C2410C] text-white text-xs font-bold shadow-sm transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Đi tới Quản lý trang trại & ao nuôi</span>
              </button>
            </div>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {ponds.map((pond) => {
              const isAlert = pond.status === 'empty_hopper';
              const isPaused = pond.dbStatus === 'maintenance';
              const isFeeding = Boolean(pond.isFeeding);
              const progressPercent =
                pond.targetKg > 0
                  ? Math.min(100, Math.round((pond.sprayedKg / pond.targetKg) * 100))
                  : 0;
              const staleMinutes = getTelemetryStaleMinutes(pond.telemetryMeasuredAt, nowMs);
              const waterMetrics = buildPondWaterMetrics(pond);
              const feederAction = getFeederActionState(pond);
              const hasHopperValue =
                Boolean(pond.feederDevice) &&
                pond.hopperKg !== null &&
                pond.hopperKg !== undefined;

              return (
                <div
                  key={pond.id}
                  className={`bg-white rounded-2xl p-5 border transition shadow-2xs hover:shadow-md ${
                    isFeeding
                      ? 'border-[#EA580C] ring-2 ring-[#EA580C]/20 shadow-orange-100'
                      : isAlert
                      ? 'border-amber-300'
                      : 'border-slate-200 hover:border-[#EA580C]/50'
                  }`}
                >
                  {/* Dòng đầu: Tên trang trại + Tên ao + Mã định danh */}
                  <div className="flex items-start justify-between gap-3 mb-3.5">
                    <div className="flex items-start gap-3">
                      <div
                        onClick={() => onNavigateTab('feeder', pond.id)}
                        className={`w-11 h-11 rounded-xl font-extrabold text-xs flex items-center justify-center font-mono-num cursor-pointer shrink-0 relative ${
                          isFeeding
                            ? 'bg-[#EA580C] text-white shadow-xs'
                            : isAlert
                            ? 'bg-[#FEF3C7] text-[#B45309] border border-amber-300'
                            : 'bg-[#FFF8F5] text-[#EA580C] border border-[#FFDBCA]'
                        }`}
                      >
                        {pond.code}
                        {isFeeding && (
                          <span className="absolute -top-1 -right-1 flex h-3 w-3">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#EA580C] opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-3 w-3 bg-[#EA580C] border-2 border-white"></span>
                          </span>
                        )}
                      </div>
                      <div>
                        {/* Nhãn Trang trại trực thuộc */}
                        <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#EFF4FF] text-[#006398] border border-[#D3E4FE] text-[10px] font-bold mb-1">
                          <Warehouse className="w-3 h-3" />
                          <span>{pond.farmName || 'Trang trại'}</span>
                        </div>
                        <button
                          onClick={() => onNavigateTab('feeder', pond.id)}
                          className="text-base font-bold text-[#0B1C30] hover:text-[#EA580C] flex items-center gap-1 cursor-pointer text-left"
                        >
                          <span>{pond.name}</span>
                          <ArrowUpRight className="w-4 h-4 text-slate-400" />
                        </button>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Mã ao: <span className="font-mono-num font-semibold text-slate-700">{pond.code}</span> •{' '}
                          {pond.shrimpType} • {pond.currentMeal}
                        </p>
                      </div>
                    </div>
                    {renderStatusBadge(pond)}
                  </div>

                  {/* Dải 3 thông tin vụ nuôi & diện tích thực tế */}
                  <div className="grid grid-cols-3 gap-2 py-2.5 px-3 rounded-xl bg-[#F8F9FF] border border-slate-100 mb-3.5 text-center">
                    <div>
                      <p className="text-[10px] text-slate-400 font-bold">Tuổi tôm (DOC)</p>
                      <p className="text-xs font-bold text-[#0B1C30] mt-0.5 font-mono-num">
                        {pond.ageDays ? `${pond.ageDays} ngày` : 'Chưa thả'}
                      </p>
                    </div>
                    <div className="border-x border-slate-200/70">
                      <p className="text-[10px] text-slate-400 font-bold">Số lượng giống</p>
                      <p className="text-xs font-bold text-[#0B1C30] mt-0.5 font-mono-num">
                        {pond.stockingCount}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400 font-bold">Diện tích</p>
                      <p className="text-xs font-bold text-[#0B1C30] mt-0.5 font-mono-num">{pond.area}</p>
                    </div>
                  </div>

                  {staleMinutes > 0 && (
                    <div className="mb-2.5 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[#92400E] text-[11px] font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                        <span>Cảm biến trễ {staleMinutes} phút</span>
                      </span>
                      <span className="font-mono-num text-[10px] opacity-80">
                        {formatLogTimestamp(pond.telemetryMeasuredAt)}
                      </span>
                    </div>
                  )}

                  {/* 6 ô chỉ số chất lượng nước theo ngưỡng thực tế */}
                  <div className="grid grid-cols-3 gap-2 mb-4">
                    {waterMetrics.map((metric) => {
                      const evalMeta = evaluateWaterMetric(metric.key, metric.value);
                      return (
                        <div
                          key={metric.key}
                          className={`p-2 rounded-xl border text-center ${evalMeta.bgClass} ${evalMeta.borderClass}`}
                          title={`${metric.label}: ${evalMeta.label}`}
                        >
                          <p className={`text-[10px] font-bold ${evalMeta.textClass}`}>
                            {metric.label}
                          </p>
                          <p className={`text-sm font-extrabold font-mono-num mt-0.5 ${evalMeta.textClass}`}>
                            {metric.formatted}
                            {metric.unit ? (
                              <span className="text-[10px] font-normal ml-0.5">{metric.unit}</span>
                            ) : null}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {/* Thanh tiến độ rải cám */}
                  <div className="space-y-1.5 mb-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500 font-medium flex items-center gap-1.5">
                        {isFeeding && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#EA580C]">
                            <RotateCw className="w-3 h-3 animate-spin" />
                            Đang rải:
                          </span>
                        )}
                        Tồn phễu:{' '}
                        <strong
                          className={`font-mono-num ${
                            hasHopperValue ? 'text-[#0B1C30]' : 'text-slate-500 font-semibold'
                          }`}
                        >
                          {formatHopperLabel(pond)}
                        </strong>
                      </span>
                      <span className="font-bold text-[#EA580C] font-mono-num">
                        {pond.sprayedKg} / {pond.targetKg} kg ({progressPercent}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-[#FFDBCA]/70 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 bg-gradient-to-r from-[#FB923C] to-[#EA580C] ${
                          isFeeding ? 'animate-feed-stripes' : ''
                        }`}
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                  </div>

                  {/* Nút thao tác nhanh */}
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => onRunTestFeeder(pond.id)}
                        disabled={feederAction.disabled}
                        title={feederAction.title}
                        className={`h-8 px-3 rounded-xl text-xs font-bold border transition inline-flex items-center gap-1.5 ${
                          feederAction.disabled
                            ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-75'
                            : 'bg-[#EFF4FF] hover:bg-[#DCE9FF] text-[#006398] border-[#D3E4FE] cursor-pointer'
                        }`}
                      >
                        {feederAction.disabled && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              !pond.feederDevice ? 'bg-slate-400' : 'bg-red-400'
                            }`}
                          />
                        )}
                        <span>Rải thử 10s</span>
                      </button>

                      <button
                        onClick={() => onTogglePondPause(pond.id)}
                        className="h-8 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
                      >
                        {isPaused ? 'Mở hoạt động' : 'Tạm dừng'}
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => onRefillFeed(pond.id, 25)}
                        className="h-8 px-3 rounded-xl text-xs font-bold transition cursor-pointer bg-[#FFF8F5] text-[#9D4300] border border-[#FFDBCA] hover:bg-[#FFDBCA]"
                      >
                        +Nạp 25kg
                      </button>
                      <button
                        onClick={() => onNavigateTab('feeder', pond.id)}
                        className="h-8 px-3 rounded-xl bg-[#0B1C30] hover:bg-[#131B2E] text-white text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[#FB923C]" />
                        <span>Điều khiển</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* BẢNG DỮ LIỆU CHI TIẾT */
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#F8F9FF] text-[11px] font-bold text-slate-500">
                    <th className="py-3.5 px-4">Trang trại</th>
                    <th className="py-3.5 px-4">Ao nuôi</th>
                    <th className="py-3.5 px-4">Trạng thái</th>
                    <th className="py-3.5 px-4">6 Chỉ số môi trường</th>
                    <th className="py-3.5 px-4">Tiến độ thức ăn</th>
                    <th className="py-3.5 px-4">Tồn phễu</th>
                    <th className="py-3.5 px-4 text-right">Thao tác nhanh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {ponds.map((pond) => {
                    const progressPercent =
                      pond.targetKg > 0
                        ? Math.min(100, Math.round((pond.sprayedKg / pond.targetKg) * 100))
                        : 0;
                    const staleMinutes = getTelemetryStaleMinutes(pond.telemetryMeasuredAt, nowMs);
                    const waterMetrics = buildPondWaterMetrics(pond);
                    const feederAction = getFeederActionState(pond);
                    const hasHopperValue =
                      Boolean(pond.feederDevice) &&
                      pond.hopperKg !== null &&
                      pond.hopperKg !== undefined;

                    return (
                      <tr key={pond.id} className="hover:bg-[#F8F9FF] transition">
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#EFF4FF] text-[#006398] text-xs font-bold">
                            <Warehouse className="w-3.5 h-3.5" />
                            <span>{pond.farmName}</span>
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => onNavigateTab('feeder', pond.id)}
                              className="font-bold text-[#0B1C30] hover:text-[#EA580C] flex items-center gap-1 cursor-pointer"
                            >
                              <span>
                                {pond.code} – {pond.name}
                              </span>
                              <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                            </button>
                            <span className="text-[11px] font-mono-num text-[#006398] bg-[#EFF4FF] px-1.5 py-0.5 rounded font-semibold">
                              {pond.area}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {pond.shrimpType} • {pond.ageDays ? `${pond.ageDays} ngày` : 'Chưa thả'}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">{renderStatusBadge(pond)}</td>
                        <td className="py-3.5 px-4 font-mono-num text-[11px] min-w-[260px]">
                          <div className="grid grid-cols-3 gap-1">
                            {waterMetrics.map((metric) => {
                              const evalMeta = evaluateWaterMetric(metric.key, metric.value);
                              return (
                                <span
                                  key={metric.key}
                                  className={`px-1.5 py-0.5 rounded border font-semibold text-center whitespace-nowrap ${evalMeta.bgClass} ${evalMeta.borderClass} ${evalMeta.textClass}`}
                                  title={`${metric.label}: ${evalMeta.label}`}
                                >
                                  {metric.shortLabel}: {metric.formatted}
                                  {metric.unit ? ` ${metric.unit}` : ''}
                                </span>
                              );
                            })}
                          </div>
                          {staleMinutes > 0 && (
                            <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[#92400E] font-sans text-[10px] font-semibold">
                              <AlertTriangle className="w-3 h-3 text-[#D97706]" />
                              <span>Cảm biến trễ {staleMinutes} phút</span>
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 min-w-[160px]">
                          <div className="flex justify-between text-xs font-mono-num mb-1">
                            <span className="text-slate-500 flex items-center gap-1">
                              {pond.isFeeding && <RotateCw className="w-3 h-3 text-[#EA580C] animate-spin" />}
                              {pond.currentMeal}
                            </span>
                            <span className="font-bold text-[#EA580C]">
                              {pond.sprayedKg} / {pond.targetKg} kg
                            </span>
                          </div>
                          <div className="w-full h-2 bg-[#FFDBCA]/70 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full bg-gradient-to-r from-[#FB923C] to-[#EA580C] transition-all duration-500 ${
                                pond.isFeeding ? 'animate-feed-stripes' : ''
                              }`}
                              style={{ width: `${progressPercent}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap font-mono-num text-xs font-bold">
                          <span className={hasHopperValue ? 'text-[#0B1C30]' : 'text-slate-500 font-semibold font-sans'}>
                            {formatHopperLabel(pond)}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => onRunTestFeeder(pond.id)}
                              disabled={feederAction.disabled}
                              title={feederAction.title}
                              className={`h-7 px-2.5 rounded-lg text-xs font-semibold border transition inline-flex items-center gap-1 ${
                                feederAction.disabled
                                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-75'
                                  : 'bg-[#EFF4FF] hover:bg-[#DCE9FF] text-[#006398] border-[#D3E4FE] cursor-pointer'
                              }`}
                            >
                              {feederAction.disabled && (
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    !pond.feederDevice ? 'bg-slate-400' : 'bg-red-400'
                                  }`}
                                />
                              )}
                              <span>Rải 10s</span>
                            </button>
                            <button
                              onClick={() => onRefillFeed(pond.id, 25)}
                              className="h-7 px-2.5 rounded-lg text-xs font-bold bg-[#EA580C] text-white hover:bg-[#C2410C] cursor-pointer"
                            >
                              +Nạp 25kg
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* 5. CẢNH BÁO VÀ NHẬT KÝ VẬN HÀNH THỰC TẾ TỪ BACKEND */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-[#0B1C30]">
                Cảnh báo và sự kiện vận hành mới nhất
              </h3>
              {liveAlerts.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-[#9D4300] font-mono-num font-bold text-[11px]">
                  {liveAlerts.length} đang mở
                </span>
              )}
              {liveAlerts.filter((a) => getAlertSeverityLevel(a) === 3).length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-red-100 text-[#BA1A1A] font-mono-num font-bold text-[11px]">
                  {liveAlerts.filter((a) => getAlertSeverityLevel(a) === 3).length} nguy cấp
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Dữ liệu cảnh báo thực tế ghi nhận từ cảm biến nước, máy cho ăn và bộ quy tắc an toàn
            </p>
          </div>
          <button
            onClick={() => onNavigateTab('logs')}
            className="text-xs font-bold text-[#006398] hover:underline cursor-pointer"
          >
            Xem toàn bộ →
          </button>
        </div>

        {alertError && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{alertError}</span>
          </div>
        )}

        {liveAlerts.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {liveAlerts.map((alertItem) => {
              const sevLevel = getAlertSeverityLevel(alertItem);
              const sevMeta = getSeverityMeta(sevLevel);
              const pondLabel = alertItem.pond?.code
                ? alertItem.pond?.name
                  ? `${alertItem.pond.code} • ${alertItem.pond.name}`
                  : alertItem.pond.code
                : '';
              const recommendationText =
                alertItem.aiRecommendation?.explanation ||
                alertItem.metadata?.actionRecommendation;
              const latestValue = alertItem.metadata?.latestValue;
              const repeatCount = Number(alertItem.metadata?.repeatCount || 0);

              return (
                <div
                  key={alertItem.id}
                  className={`p-3.5 rounded-xl border flex flex-col justify-between gap-3 text-xs transition ${sevMeta.cardClass}`}
                >
                  <div className="flex items-start gap-2.5">
                    {sevLevel === 3 ? (
                      <AlertOctagon className={`w-4 h-4 shrink-0 mt-0.5 ${sevMeta.iconClass}`} />
                    ) : (
                      <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${sevMeta.iconClass}`} />
                    )}
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`font-bold ${sevMeta.titleClass}`}>
                            {alertItem.type?.toUpperCase() || 'CẢNH BÁO'}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded-full font-bold text-[10px] ${sevMeta.badgeClass}`}>
                            {sevMeta.shortLabel}
                          </span>
                          {pondLabel && (
                            <span className="px-1.5 py-0.5 rounded-full bg-white text-[#006398] border border-[#D3E4FE] font-mono-num font-bold text-[10px]">
                              {pondLabel}
                            </span>
                          )}
                        </div>
                        <span className="font-mono-num text-[10px] text-slate-500">
                          {formatLogTimestamp(alertItem.triggeredAt || alertItem.createdAt)}
                        </span>
                      </div>

                      <p className="text-slate-700 leading-relaxed">{alertItem.message}</p>

                      {(alertItem.device?.name || alertItem.device?.deviceUid) && (
                        <div className="inline-flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                          <Cpu className="w-3 h-3 text-[#006398]" />
                          <span>{alertItem.device.name || alertItem.device.deviceUid}</span>
                        </div>
                      )}

                      {((latestValue !== null && latestValue !== undefined) || repeatCount > 1) && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {latestValue !== null && latestValue !== undefined && (
                            <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[#0B1C30] font-mono-num font-bold text-[10px]">
                              Giá trị đo: {latestValue}
                              {alertItem.metadata?.unit ? ` ${alertItem.metadata.unit}` : ''}
                            </span>
                          )}
                          {repeatCount > 1 && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-[#92400E] font-mono-num font-bold text-[10px]">
                              Lặp lại lần #{repeatCount}
                            </span>
                          )}
                        </div>
                      )}

                      {recommendationText && (
                        <div className="flex items-start gap-1.5 px-2.5 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 text-[11px] mt-1">
                          <Lightbulb className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
                          <span>
                            <strong>Khuyến nghị:</strong> {recommendationText}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-black/5">
                    <button
                      onClick={() => handleAcknowledgeAlert(alertItem.id)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                    >
                      Tiếp nhận
                    </button>
                    <button
                      onClick={() => handleResolveAlert(alertItem.id)}
                      className="px-2.5 py-1 rounded-lg bg-[#006E2D] text-white font-semibold hover:bg-[#005320] cursor-pointer"
                    >
                      Xử lý xong
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : logs.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {logs.slice(0, 4).map((log) => (
              <div
                key={log.id}
                className="p-3.5 rounded-xl border border-slate-200 bg-[#F8F9FF] flex items-start justify-between gap-3 text-xs"
              >
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#006E2D] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-[#0B1C30]">{log.title}</p>
                    <p className="text-slate-600 mt-0.5">{log.message}</p>
                  </div>
                </div>
                <span className="font-mono-num text-[11px] text-slate-400 shrink-0">
                  {log.timestamp}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-slate-500">
            Hiện tại không có cảnh báo vượt ngưỡng nào trong hệ thống.
          </div>
        )}
      </div>
    </div>
  );
};

export default DashboardView;
