import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  KeyRound,
  LogOut,
  Mail,
  PackageCheck,
  Printer,
  Search,
  Settings,
  Upload,
  X,
} from 'lucide-react';
import { COPY } from '../i18n/translations';
import { apiUrl, parseJsonText } from '../lib/api';
import type {
  BindingType,
  ContactMessage,
  Language,
  NotificationLog,
  OrderStatus,
  PaperSize,
  PaperType,
  PrintOrder,
  PricingConfig,
  UploadedOrderFile,
} from '../types';
import { PressLogo } from './PressLogo';

interface AdminDashboardModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  pricing: PricingConfig;
  onPricingUpdated: (updated: PricingConfig) => void;
  customLogoUrl: string | null;
  onLogoUpdated: (newUrl: string) => void;
}

export function AdminDashboardModal({
  isOpen,
  onClose,
  lang,
  pricing,
  onPricingUpdated,
  customLogoUrl,
  onLogoUpdated,
}: AdminDashboardModalProps) {
  const t = COPY[lang];
  const isAr = lang === 'ar';

  const [token, setToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<{
    configured: boolean;
    needsSetup: boolean;
    persistent?: boolean;
  } | null>(null);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<'orders' | 'pricing' | 'inbox'>('orders');
  const [orders, setOrders] = useState<PrintOrder[]>([]);
  const [messages, setMessages] = useState<ContactMessage[]>([]);
  const [notifications, setNotifications] = useState<NotificationLog[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [selectedOrder, setSelectedOrder] = useState<PrintOrder | null>(null);

  const [previewFile, setPreviewFile] = useState<{
    name: string;
    url: string;
    mimeType: string;
  } | null>(null);

  const [draftPricing, setDraftPricing] = useState<PricingConfig>(pricing);
  const [pricingSavedMsg, setPricingSavedMsg] = useState<string | null>(null);
  const [logoStatusMsg, setLogoStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraftPricing(pricing);
  }, [pricing]);

  useEffect(() => {
    if (!isOpen) return;
    fetch(apiUrl('/api/admin/auth-status'))
      .then(async (r) => {
        const parsed = parseJsonText<{
          configured: boolean;
          needsSetup: boolean;
          persistent?: boolean;
        }>(r.status, await r.text());
        if (parsed.ok && parsed.data) {
          setAuthStatus(parsed.data);
        } else {
          setAuthStatus({ configured: false, needsSetup: false, persistent: false });
        }
      })
      .catch(() =>
        setAuthStatus({ configured: false, needsSetup: false, persistent: false })
      );
  }, [isOpen]);

  const loadDashboardData = useCallback(async (authToken: string) => {
    setLoadingData(true);
    try {
      const [ordersRes, overviewRes] = await Promise.all([
        fetch(apiUrl('/api/admin/orders'), {
          headers: { Authorization: `Bearer ${authToken}` },
        }),
        fetch(apiUrl('/api/admin/overview'), {
          headers: { Authorization: `Bearer ${authToken}` },
        }),
      ]);

      if (ordersRes.status === 401 || overviewRes.status === 401) {
        setToken(null);
        return;
      }

      if (ordersRes.ok) {
        const data = (await ordersRes.json()) as { orders: PrintOrder[] };
        setOrders(data.orders || []);
      }
      if (overviewRes.ok) {
        const ov = (await overviewRes.json()) as {
          messages: ContactMessage[];
          notifications: NotificationLog[];
        };
        setMessages(ov.messages || []);
        setNotifications(ov.notifications || []);
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && token) {
      loadDashboardData(token);
    }
  }, [isOpen, token, loadDashboardData]);

  useEffect(() => {
    return () => {
      if (previewFile?.url) URL.revokeObjectURL(previewFile.url);
    };
  }, [previewFile]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const endpoint = authStatus?.needsSetup
        ? '/api/admin/setup'
        : '/api/admin/login';
      const res = await fetch(apiUrl(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const parsed = parseJsonText<{ token?: string }>(res.status, await res.text());
      if (!parsed.ok || !parsed.data?.token) {
        setAuthError(
          parsed.data?.error ||
            (res.status === 404
              ? 'خادم الإدارة غير متصل على هذا الرابط.'
              : 'فشل تسجيل الدخول.')
        );
        return;
      }
      setToken(parsed.data.token);
      setPasscode('');
      setAuthStatus({ configured: true, needsSetup: false, persistent: true });
    } catch {
      setAuthError('تعذر الاتصال بالخادم.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleStatusChange = async (orderId: string, newStatus: OrderStatus) => {
    if (!token) return;
    const res = await fetch(apiUrl(`/api/admin/orders/${orderId}/status`), {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ status: newStatus }),
    });
    if (res.ok) {
      const { order } = (await res.json()) as { order: PrintOrder };
      setOrders((prev) => prev.map((o) => (o.id === orderId ? order : o)));
      if (selectedOrder?.id === orderId) setSelectedOrder(order);
    }
  };

  const handleFileAction = async (
    orderId: string,
    file: UploadedOrderFile,
    mode: 'preview' | 'download'
  ) => {
    if (!token) return;
    const res = await fetch(
      apiUrl(
        `/api/admin/orders/${orderId}/files/${file.id}?download=${mode === 'download' ? '1' : '0'}`
      ),
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!res.ok) return;
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);

    if (mode === 'download') {
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = file.originalName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } else {
      if (previewFile?.url) URL.revokeObjectURL(previewFile.url);
      setPreviewFile({
        name: file.originalName,
        url: blobUrl,
        mimeType: file.mimeType,
      });
    }
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setPricingSavedMsg(null);
    const res = await fetch(apiUrl('/api/admin/pricing'), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(draftPricing),
    });
    if (res.ok) {
      const updated = (await res.json()) as PricingConfig;
      onPricingUpdated(updated);
      setPricingSavedMsg(
        isAr ? 'تم حفظ جدول الأسعار وتحديث الموقع.' : 'Pricing table updated.'
      );
    }
  };

  const handleLogoUpload = async (file: File) => {
    if (!token) return;
    setLogoStatusMsg(null);
    const fd = new FormData();
    fd.append('logo', file);
    const res = await fetch(apiUrl('/api/admin/logo'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    const parsed = parseJsonText<{ logoUrl?: string }>(res.status, await res.text());
    if (parsed.ok && parsed.data?.logoUrl) {
      onLogoUpdated(apiUrl(parsed.data.logoUrl));
      setLogoStatusMsg(
        isAr ? 'تم تحديث شعار المطبعة بنجاح.' : 'Press logo updated.'
      );
    } else {
      setLogoStatusMsg(parsed.data?.error || 'تعذر رفع الشعار.');
    }
  };

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customer.fullName.toLowerCase().includes(q) ||
        o.customer.phone.toLowerCase().includes(q)
      );
    });
  }, [orders, searchQuery, statusFilter]);

  if (!isOpen) return null;

  const statusMeta = (status: OrderStatus) => {
    switch (status) {
      case 'new':
        return {
          icon: Clock,
          cls: 'text-amber-700 dark:text-amber-400',
          label: t.statusLabels.new,
        };
      case 'printing':
        return {
          icon: Printer,
          cls: 'text-sky-700 dark:text-sky-400',
          label: t.statusLabels.printing,
        };
      case 'ready':
        return {
          icon: PackageCheck,
          cls: 'text-emerald-700 dark:text-emerald-400',
          label: t.statusLabels.ready,
        };
      case 'delivered':
        return {
          icon: CheckCircle2,
          cls: 'text-neutral-600 dark:text-neutral-400',
          label: t.statusLabels.delivered,
        };
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white dark:bg-[#0D1B2E] border border-neutral-200 dark:border-neutral-800 rounded-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Modal Bar */}
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 bg-[#F7F9FC] dark:bg-[#091322]">
          <div className="flex items-center gap-3">
            <PressLogo customLogoUrl={customLogoUrl} size="sm" />
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[#0B1B32] dark:text-white">
                {isAr ? 'لوحة تحكم مطبعة جامعة القادسية' : 'Press Admin Dashboard'}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {token && (
              <button
                type="button"
                onClick={() => {
                  setToken(null);
                  setSelectedOrder(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800"
              >
                <LogOut className="w-4 h-4" />
                <span>{isAr ? 'خروج' : 'Logout'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-neutral-500 hover:text-[#0B1B32] dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-neutral-800"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Auth Screen */}
        {!token ? (
          <div className="p-6 sm:p-12 flex-1 flex items-center justify-center">
            <form
              onSubmit={handleAuthSubmit}
              className="w-full max-w-md bg-[#F7F9FC] dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-6 sm:p-8 space-y-5"
            >
              <div className="w-12 h-12 rounded-xl bg-[#0E3263] text-white flex items-center justify-center">
                <KeyRound className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-xl font-bold text-[#0B1B32] dark:text-white">
                  {authStatus?.needsSetup
                    ? isAr
                      ? 'إعداد كلمة مرور الإدارة لأول مرة'
                      : 'First-Run Admin Password Setup'
                    : isAr
                      ? 'تسجيل دخول المشرف'
                      : 'Admin Sign In'}
                </h3>
                <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                  {authStatus?.needsSetup
                    ? isAr
                      ? 'أنشئ كلمة مرور قوية (8 أحرف على الأقل) لحماية الطلبات وإعدادات الأسعار.'
                      : 'Create an admin password (min 8 characters) to protect orders and pricing.'
                    : isAr
                      ? 'أدخل كلمة مرور الإدارة للاطلاع على الطلبات وتحميل الملفات.'
                      : 'Enter your admin passcode to manage print orders and pricing.'}
                </p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                  {isAr ? 'كلمة المرور' : 'Passcode'}
                </label>
                <input
                  type="password"
                  required
                  minLength={authStatus?.needsSetup ? 8 : 1}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E3263]"
                  placeholder="••••••••"
                />
              </div>

              {authStatus?.persistent === false && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                  {isAr
                    ? 'التخزين السحابي غير مفعّل بعد على هذا الخادم. في لوحة Vercel افتح Storage → Create Blob واربطه بالمشروع ثم أعد النشر (Redeploy) لحفظ الطلبات والملفات بشكل دائم.'
                    : 'Persistent storage is not configured yet. Connect Vercel Blob under Storage → Create Blob and redeploy.'}
                </div>
              )}

              {authError && (
                <p className="text-sm text-red-600 dark:text-red-400 font-medium">
                  {authError}
                </p>
              )}

              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-3 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white text-sm font-bold transition-colors disabled:opacity-60"
              >
                {authLoading
                  ? isAr
                    ? 'جاري التحقق...'
                    : 'Verifying...'
                  : authStatus?.needsSetup
                    ? isAr
                      ? 'حفظ كلمة المرور والدخول'
                      : 'Save & Enter Dashboard'
                    : isAr
                      ? 'دخول'
                      : 'Sign In'}
              </button>
            </form>
          </div>
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Tabs */}
            <div className="flex items-center gap-2 px-5 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0D1B2E] overflow-x-auto">
              <button
                type="button"
                onClick={() => setActiveTab('orders')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'orders'
                    ? 'bg-[#0E3263] text-white'
                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                <Printer className="w-4 h-4" />
                <span>
                  {isAr ? 'الطلبات الواردة' : 'Orders'} ({orders.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('pricing')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'pricing'
                    ? 'bg-[#0E3263] text-white'
                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                <Settings className="w-4 h-4" />
                <span>{isAr ? 'جدول الأسعار' : 'Pricing Table'}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('inbox')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'inbox'
                    ? 'bg-[#0E3263] text-white'
                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                <Mail className="w-4 h-4" />
                <span>
                  {isAr ? 'الرسائل والشعار' : 'Messages & Logo'} ({messages.length})
                </span>
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {activeTab === 'orders' && (
                <div className="space-y-5">
                  {/* Search & Filter */}
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-md">
                      <Search className="w-4 h-4 text-neutral-400 absolute top-1/2 -translate-y-1/2 start-3.5" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={
                          isAr
                            ? 'ابحث برقم الطلب أو اسم العميل أو الهاتف...'
                            : 'Search order #, name, or phone...'
                        }
                        className="w-full ps-10 pe-4 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] text-sm text-[#0B1B32] dark:text-white"
                      />
                    </div>

                    <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-900 rounded-xl overflow-x-auto">
                      {(
                        ['all', 'new', 'printing', 'ready', 'delivered'] as const
                      ).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setStatusFilter(st)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                            statusFilter === st
                              ? 'bg-white dark:bg-[#112238] text-[#0B1B32] dark:text-white shadow-xs'
                              : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0B1B32]'
                          }`}
                        >
                          {st === 'all'
                            ? isAr
                              ? 'الكل'
                              : 'All'
                            : t.statusLabels[st]}
                        </button>
                      ))}
                    </div>
                  </div>

                  {loadingData ? (
                    <div className="py-12 text-center text-sm text-neutral-500">
                      {isAr ? 'جاري تحميل الطلبات...' : 'Loading orders...'}
                    </div>
                  ) : filteredOrders.length === 0 ? (
                    <div className="py-14 text-center border border-dashed border-neutral-300 dark:border-neutral-800 rounded-2xl">
                      <p className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">
                        {isAr
                          ? 'لا توجد طلبات مطابقة حالياً.'
                          : 'No matching print orders yet.'}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                      <div
                        className={`${
                          selectedOrder ? 'lg:col-span-7' : 'lg:col-span-12'
                        } overflow-x-auto border border-neutral-200 dark:border-neutral-800 rounded-xl`}
                      >
                        <table className="w-full text-sm text-start">
                          <thead className="bg-[#F7F9FC] dark:bg-[#091322] border-b border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
                            <tr>
                              <th className="py-3 px-4 font-semibold">
                                {isAr ? 'رقم الطلب' : 'Order #'}
                              </th>
                              <th className="py-3 px-4 font-semibold">
                                {isAr ? 'العميل' : 'Customer'}
                              </th>
                              <th className="py-3 px-4 font-semibold">
                                {isAr ? 'التفاصيل' : 'Specs'}
                              </th>
                              <th className="py-3 px-4 font-semibold">
                                {isAr ? 'السعر' : 'Estimate'}
                              </th>
                              <th className="py-3 px-4 font-semibold">
                                {isAr ? 'الحالة' : 'Status'}
                              </th>
                              <th className="py-3 px-4 font-semibold">
                                {isAr ? 'الملفات' : 'Files'}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                            {filteredOrders.map((order) => {
                              const st = statusMeta(order.status);
                              const StIcon = st.icon;
                              return (
                                <tr
                                  key={order.id}
                                  className={`hover:bg-neutral-50 dark:hover:bg-neutral-900/50 transition-colors ${
                                    selectedOrder?.id === order.id
                                      ? 'bg-[#0E3263]/5 dark:bg-[#199AD6]/10'
                                      : ''
                                  }`}
                                >
                                  <td className="py-3 px-4 font-mono tabular-nums font-semibold text-[#0E3263] dark:text-[#38BDF8] whitespace-nowrap">
                                    {order.orderNumber}
                                  </td>
                                  <td className="py-3 px-4">
                                    <div className="font-semibold text-[#0B1B32] dark:text-white">
                                      {order.customer.fullName}
                                    </div>
                                    <div
                                      dir="ltr"
                                      className="text-xs text-neutral-500 tabular-nums"
                                    >
                                      {order.customer.phone}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-300">
                                    <div>{t.serviceLabels[order.specs.serviceType]}</div>
                                    <div className="tabular-nums text-neutral-500">
                                      {order.totalPages} {t.orderWizard.pagesUnit} ×{' '}
                                      {order.specs.copies}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 font-bold tabular-nums text-[#0B1B32] dark:text-white whitespace-nowrap">
                                    {order.estimatedPriceIQD.toLocaleString()}{' '}
                                    {isAr ? 'د.ع' : 'IQD'}
                                  </td>
                                  <td className="py-3 px-4">
                                    <div className="flex items-center gap-1.5">
                                      <StIcon className={`w-4 h-4 shrink-0 ${st.cls}`} />
                                      <select
                                        value={order.status}
                                        onChange={(e) =>
                                          handleStatusChange(
                                            order.id,
                                            e.target.value as OrderStatus
                                          )
                                        }
                                        className="rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-2 py-1 text-xs font-semibold text-[#0B1B32] dark:text-white"
                                      >
                                        {(
                                          [
                                            'new',
                                            'printing',
                                            'ready',
                                            'delivered',
                                          ] as OrderStatus[]
                                        ).map((sKey) => (
                                          <option key={sKey} value={sKey}>
                                            {t.statusLabels[sKey]}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </td>
                                  <td className="py-3 px-4">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedOrder(order)}
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0E3263]/10 dark:bg-[#199AD6]/15 text-[#0E3263] dark:text-[#38BDF8] text-xs font-semibold hover:opacity-80 whitespace-nowrap"
                                    >
                                      <FileText className="w-3.5 h-3.5" />
                                      <span>
                                        {order.files.length}{' '}
                                        {isAr ? 'ملف' : 'files'}
                                      </span>
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {selectedOrder && (
                        <div className="lg:col-span-5 border border-neutral-200 dark:border-neutral-800 rounded-xl p-5 bg-[#F7F9FC] dark:bg-[#091322] space-y-4">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <span className="text-xs text-neutral-500">
                                {isAr ? 'تفاصيل الطلب' : 'Order Details'}
                              </span>
                              <h4 className="text-lg font-bold font-mono tabular-nums text-[#0E3263] dark:text-[#38BDF8]">
                                {selectedOrder.orderNumber}
                              </h4>
                            </div>
                            <button
                              type="button"
                              onClick={() => setSelectedOrder(null)}
                              className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-800"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="text-xs space-y-1.5 text-neutral-700 dark:text-neutral-300 border-y border-neutral-200 dark:border-neutral-800 py-3">
                            <p>
                              <strong>{isAr ? 'الورق:' : 'Paper:'}</strong>{' '}
                              {t.paperTypeLabels[selectedOrder.specs.paperType]} ·{' '}
                              {selectedOrder.specs.paperSize}
                              {selectedOrder.specs.customDimensions
                                ? ` (${selectedOrder.specs.customDimensions})`
                                : ''}
                            </p>
                            <p>
                              <strong>{isAr ? 'التجليد:' : 'Binding:'}</strong>{' '}
                              {t.bindingLabels[selectedOrder.specs.binding]}
                            </p>
                            <p>
                              <strong>{isAr ? 'الاستلام:' : 'Delivery:'}</strong>{' '}
                              {t.deliveryMethodLabels[selectedOrder.specs.deliveryMethod]}
                              {selectedOrder.specs.deliveryAddress
                                ? ` — ${selectedOrder.specs.deliveryAddress}`
                                : ''}
                            </p>
                            <p>
                              <strong>{isAr ? 'تاريخ التسليم:' : 'Due Date:'}</strong>{' '}
                              <span className="tabular-nums">
                                {selectedOrder.specs.deliveryDate}
                              </span>
                            </p>
                            {selectedOrder.specs.notes && (
                              <p>
                                <strong>{isAr ? 'ملاحظات:' : 'Notes:'}</strong>{' '}
                                {selectedOrder.specs.notes}
                              </p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <h5 className="text-xs font-bold text-neutral-500">
                              {isAr ? 'الملفات المرفقة' : 'Attached Files'}
                            </h5>
                            {selectedOrder.files.map((f) => (
                              <div
                                key={f.id}
                                className="flex items-center justify-between gap-2 p-3 rounded-lg bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-[#0B1B32] dark:text-white truncate">
                                    {f.originalName}
                                  </p>
                                  <p className="text-[11px] text-neutral-500 tabular-nums">
                                    {(f.size / (1024 * 1024)).toFixed(2)} MB ·{' '}
                                    {f.pageCount} {t.orderWizard.pagesUnit}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleFileAction(
                                        selectedOrder.id,
                                        f,
                                        'preview'
                                      )
                                    }
                                    className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
                                    title={isAr ? 'معاينة' : 'Preview'}
                                  >
                                    <Eye className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleFileAction(
                                        selectedOrder.id,
                                        f,
                                        'download'
                                      )
                                    }
                                    className="p-2 rounded-lg bg-[#0E3263] text-white hover:bg-[#092246]"
                                    title={isAr ? 'تحميل' : 'Download'}
                                  >
                                    <Download className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'pricing' && (
                <form onSubmit={handleSavePricing} className="space-y-6 max-w-4xl">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">
                        {isAr ? 'سعر الصفحة أبيض وأسود (د.ع)' : 'B&W Per Page (IQD)'}
                      </label>
                      <input
                        type="number"
                        value={draftPricing.bwPerPageIQD}
                        onChange={(e) =>
                          setDraftPricing((p) => ({
                            ...p,
                            bwPerPageIQD: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-3 py-2 text-sm tabular-nums text-[#0B1B32] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">
                        {isAr ? 'سعر الصفحة ملونة (د.ع)' : 'Color Per Page (IQD)'}
                      </label>
                      <input
                        type="number"
                        value={draftPricing.colorPerPageIQD}
                        onChange={(e) =>
                          setDraftPricing((p) => ({
                            ...p,
                            colorPerPageIQD: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-3 py-2 text-sm tabular-nums text-[#0B1B32] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">
                        {isAr ? 'خصم الطباعة على وجهين (%)' : 'Double-Sided Discount (%)'}
                      </label>
                      <input
                        type="number"
                        value={draftPricing.doubleSidedDiscountPercent}
                        onChange={(e) =>
                          setDraftPricing((p) => ({
                            ...p,
                            doubleSidedDiscountPercent: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-3 py-2 text-sm tabular-nums text-[#0B1B32] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">
                        {isAr ? 'أجرة التوصيل (د.ع)' : 'Delivery Fee (IQD)'}
                      </label>
                      <input
                        type="number"
                        value={draftPricing.campusDeliveryFeeIQD}
                        onChange={(e) =>
                          setDraftPricing((p) => ({
                            ...p,
                            campusDeliveryFeeIQD: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-3 py-2 text-sm tabular-nums text-[#0B1B32] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">
                        {isAr ? 'الحد الأقصى للملف (MB)' : 'Max Single File (MB)'}
                      </label>
                      <input
                        type="number"
                        value={draftPricing.maxFileSizeMB}
                        onChange={(e) =>
                          setDraftPricing((p) => ({
                            ...p,
                            maxFileSizeMB: Number(e.target.value) || 100,
                          }))
                        }
                        className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-3 py-2 text-sm tabular-nums text-[#0B1B32] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">
                        {isAr ? 'الحد الأقصى للطلب (MB)' : 'Max Total Order (MB)'}
                      </label>
                      <input
                        type="number"
                        value={draftPricing.maxTotalOrderMB}
                        onChange={(e) =>
                          setDraftPricing((p) => ({
                            ...p,
                            maxTotalOrderMB: Number(e.target.value) || 500,
                          }))
                        }
                        className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-3 py-2 text-sm tabular-nums text-[#0B1B32] dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-3">
                      <h4 className="text-sm font-bold text-[#0B1B32] dark:text-white">
                        {isAr ? 'رسوم التجليد والتشطيب (د.ع)' : 'Binding Fees (IQD)'}
                      </h4>
                      {(Object.keys(t.bindingLabels) as BindingType[]).map((bKey) => (
                        <div key={bKey} className="flex items-center justify-between gap-3">
                          <span className="text-xs text-neutral-600 dark:text-neutral-300">
                            {t.bindingLabels[bKey]}
                          </span>
                          <input
                            type="number"
                            value={draftPricing.bindingFeeIQD[bKey]}
                            onChange={(e) =>
                              setDraftPricing((p) => ({
                                ...p,
                                bindingFeeIQD: {
                                  ...p.bindingFeeIQD,
                                  [bKey]: Number(e.target.value) || 0,
                                },
                              }))
                            }
                            className="w-28 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-2.5 py-1.5 text-xs tabular-nums text-[#0B1B32] dark:text-white"
                          />
                        </div>
                      ))}
                    </div>

                    <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-3">
                      <h4 className="text-sm font-bold text-[#0B1B32] dark:text-white">
                        {isAr ? 'إضافات نوع الورق ومضاعفات المقاس' : 'Paper Add-ons & Size Multipliers'}
                      </h4>
                      {(Object.keys(t.paperTypeLabels) as PaperType[]).map((pKey) => (
                        <div key={pKey} className="flex items-center justify-between gap-3">
                          <span className="text-xs text-neutral-600 dark:text-neutral-300">
                            {t.paperTypeLabels[pKey]}
                          </span>
                          <input
                            type="number"
                            value={draftPricing.paperTypeExtraPerPageIQD[pKey]}
                            onChange={(e) =>
                              setDraftPricing((p) => ({
                                ...p,
                                paperTypeExtraPerPageIQD: {
                                  ...p.paperTypeExtraPerPageIQD,
                                  [pKey]: Number(e.target.value) || 0,
                                },
                              }))
                            }
                            className="w-28 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-2.5 py-1.5 text-xs tabular-nums text-[#0B1B32] dark:text-white"
                          />
                        </div>
                      ))}
                      <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 grid grid-cols-4 gap-2">
                        {(Object.keys(t.paperSizeLabels) as PaperSize[]).map((sz) => (
                          <div key={sz}>
                            <span className="text-[11px] text-neutral-500 block">
                              {sz}
                            </span>
                            <input
                              type="number"
                              step="0.25"
                              value={draftPricing.paperSizeMultiplier[sz]}
                              onChange={(e) =>
                                setDraftPricing((p) => ({
                                  ...p,
                                  paperSizeMultiplier: {
                                    ...p.paperSizeMultiplier,
                                    [sz]: Number(e.target.value) || 1,
                                  },
                                }))
                              }
                              className="w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-2 py-1 text-xs tabular-nums text-[#0B1B32] dark:text-white"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <button
                      type="submit"
                      className="px-6 py-2.5 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white text-sm font-bold transition-colors"
                    >
                      {isAr ? 'حفظ جدول الأسعار' : 'Save Pricing'}
                    </button>
                    {pricingSavedMsg && (
                      <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                        {pricingSavedMsg}
                      </span>
                    )}
                  </div>
                </form>
              )}

              {activeTab === 'inbox' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-[#F7F9FC] dark:bg-[#091322] space-y-3">
                      <h4 className="text-sm font-bold text-[#0B1B32] dark:text-white">
                        {isAr ? 'شعار المطبعة المخصص' : 'Custom Press Logo'}
                      </h4>
                      <div className="flex items-center gap-4">
                        <PressLogo customLogoUrl={customLogoUrl} size="lg" />
                        <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white text-xs font-semibold cursor-pointer">
                          <Upload className="w-4 h-4" />
                          <span>
                            {isAr ? 'رفع صورة الشعار (PNG/JPG)' : 'Upload Logo Image'}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) handleLogoUpload(file);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                      {logoStatusMsg && (
                        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          {logoStatusMsg}
                        </p>
                      )}
                    </div>

                    <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-3">
                      <h4 className="text-sm font-bold text-[#0B1B32] dark:text-white">
                        {isAr
                          ? 'سجل إشعارات البريد (alqadidiyaprit@gmail.com)'
                          : 'Email Notification Log (alqadidiyaprit@gmail.com)'}
                      </h4>
                      {notifications.length === 0 ? (
                        <p className="text-xs text-neutral-500">
                          {isAr ? 'لا توجد إشعارات مسجلة بعد.' : 'No notifications yet.'}
                        </p>
                      ) : (
                        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs max-h-72 overflow-y-auto">
                          {notifications.map((n) => (
                            <li key={n.id} className="py-2.5 flex justify-between gap-2">
                              <div>
                                <p className="font-semibold text-[#0B1B32] dark:text-white">
                                  {n.subject}
                                </p>
                                <p className="text-neutral-500 tabular-nums">
                                  {new Date(n.createdAt).toLocaleString()}
                                </p>
                              </div>
                              <span className="text-emerald-700 dark:text-emerald-400 font-semibold shrink-0">
                                {n.status === 'sent'
                                  ? isAr
                                    ? 'مرسل'
                                    : 'Sent'
                                  : isAr
                                    ? 'مسجل'
                                    : 'Logged'}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  <div className="p-5 rounded-xl border border-neutral-200 dark:border-neutral-800 space-y-3">
                    <h4 className="text-sm font-bold text-[#0B1B32] dark:text-white">
                      {isAr ? 'رسائل نموذج تواصل معنا' : 'Contact Form Messages'}
                    </h4>
                    {messages.length === 0 ? (
                      <p className="text-xs text-neutral-500">
                        {isAr ? 'لا توجد رسائل واردة بعد.' : 'No messages yet.'}
                      </p>
                    ) : (
                      <ul className="space-y-3 max-h-[420px] overflow-y-auto">
                        {messages.map((m) => (
                          <li
                            key={m.id}
                            className="p-3.5 rounded-xl bg-[#F7F9FC] dark:bg-[#091322] border border-neutral-200 dark:border-neutral-800 text-xs space-y-1.5"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-[#0B1B32] dark:text-white">
                                {m.name}
                              </span>
                              <span dir="ltr" className="text-neutral-500 tabular-nums">
                                {m.phone}
                              </span>
                            </div>
                            <p className="text-neutral-700 dark:text-neutral-300 leading-relaxed">
                              {m.message}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Authenticated File Preview Sub-Modal */}
      {previewFile && (
        <div className="fixed inset-0 z-60 bg-black/80 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#0D1B2E] rounded-2xl w-full max-w-4xl h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
              <span className="text-sm font-bold text-[#0B1B32] dark:text-white truncate">
                {previewFile.name}
              </span>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(previewFile.url);
                  setPreviewFile(null);
                }}
                className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 bg-neutral-100 dark:bg-neutral-950 flex items-center justify-center overflow-auto p-3">
              {previewFile.mimeType.startsWith('image/') ? (
                <img
                  src={previewFile.url}
                  alt={previewFile.name}
                  className="max-w-full max-h-full object-contain rounded-lg"
                />
              ) : (
                <iframe
                  src={previewFile.url}
                  title={previewFile.name}
                  className="w-full h-full rounded-lg bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
