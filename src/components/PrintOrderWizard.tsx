import { useEffect, useMemo, useRef, useState } from 'react';
import { PDFDocument } from 'pdf-lib';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  Image as ImageIcon,
  MessageCircle,
  Minus,
  Plus,
  Send,
  Share2,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { COPY } from '../i18n/translations';
import {
  calculateEstimatedPriceIQD,
  type BindingType,
  type DeliveryMethod,
  type Language,
  type OrderSpecifications,
  type PaperSize,
  type PaperType,
  type PrintColor,
  type PrintOrder,
  type PrintSides,
  type PricingConfig,
  type ServiceType,
} from '../types';
import { PressLogo } from './PressLogo';

interface ClientFileItem {
  id: string;
  file: File;
  name: string;
  size: number;
  isImage: boolean;
  previewUrl?: string;
  pageCount: number;
  inspectProgress: number;
}

interface PrintOrderWizardProps {
  lang: Language;
  pricing: PricingConfig;
  preselectedService?: ServiceType | null;
  customLogoUrl?: string | null;
}

const WHATSAPP_NUMBER = '9647749440964';
const TELEGRAM_HANDLE = 'qaprit1';

const ALLOWED_EXTS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'tiff', 'tif']);
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'application/x-pdf',
  'application/octet-stream',
  'binary/octet-stream',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/webp',
  'image/tiff',
  'image/x-tiff',
]);

function formatBytes(bytes: number, lang: Language): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} ${lang === 'ar' ? 'م.ب' : 'MB'}`;
}

function getDefaultDeliveryDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().split('T')[0];
}

function generateOrderNumber(): string {
  const yr = new Date().getFullYear().toString().slice(-2);
  const rand = Math.floor(10000 + Math.random() * 89999);
  return `QUP-${yr}${rand}`;
}

function TelegramIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M9.9 15.6l-.4 4.2c.6 0 .8-.2 1.1-.5l2.6-2.5 5.4 4c1 .6 1.7.3 1.9-.9l3.5-16.3c.3-1.4-.5-2-1.5-1.6L2.1 9.9C.7 10.4.7 11.2 1.8 11.6l5.2 1.6L19.1 5.6c.6-.4 1.1-.2.7.2L9.9 15.6z" />
    </svg>
  );
}

export function PrintOrderWizard({
  lang,
  pricing,
  preselectedService,
  customLogoUrl,
}: PrintOrderWizardProps) {
  const t = COPY[lang];
  const w = t.orderWizard;
  const isRtl = lang === 'ar';

  const [step, setStep] = useState<number>(0);
  const [files, setFiles] = useState<ClientFileItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [specs, setSpecs] = useState<OrderSpecifications>({
    serviceType: 'notes',
    paperType: 'regular_80g',
    paperSize: 'A4',
    customDimensions: '',
    printColor: 'bw',
    printSides: 'double',
    copies: 1,
    binding: 'none',
    notes: '',
    deliveryDate: getDefaultDeliveryDate(),
    deliveryMethod: 'pickup',
    deliveryAddress: '',
  });

  const [customer, setCustomer] = useState({
    fullName: '',
    phone: '',
    email: '',
  });

  const [orderNumber, setOrderNumber] = useState<string>(() => generateOrderNumber());
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [submittedOrder, setSubmittedOrder] = useState<{
    order: PrintOrder;
    channel: 'whatsapp' | 'telegram' | 'share';
  } | null>(null);

  useEffect(() => {
    if (preselectedService) {
      setSpecs((prev) => ({ ...prev, serviceType: preselectedService }));
    }
  }, [preselectedService]);

  useEffect(() => {
    return () => {
      files.forEach((f) => {
        if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
      });
    };
  }, [files]);

  const totalSizeBytes = useMemo(
    () => files.reduce((sum, f) => sum + f.size, 0),
    [files]
  );

  const totalPages = useMemo(
    () => files.reduce((sum, f) => sum + f.pageCount, 0),
    [files]
  );

  const estimatedPrice = useMemo(
    () => calculateEstimatedPriceIQD(Math.max(1, totalPages), specs, pricing),
    [totalPages, specs, pricing]
  );

  const canShareFiles = useMemo(() => {
    if (
      typeof navigator === 'undefined' ||
      typeof navigator.share !== 'function' ||
      typeof navigator.canShare !== 'function' ||
      files.length === 0
    ) {
      return false;
    }
    try {
      return navigator.canShare({ files: files.map((f) => f.file) });
    } catch {
      return false;
    }
  }, [files]);

  const handleFilesAdded = async (incomingList: FileList | File[]) => {
    setFileError(null);
    const incoming = Array.from(incomingList);
    if (incoming.length === 0) return;

    const maxSingleBytes = pricing.maxFileSizeMB * 1024 * 1024;
    const maxTotalBytes = pricing.maxTotalOrderMB * 1024 * 1024;

    let runningTotal = totalSizeBytes;
    const accepted: ClientFileItem[] = [];

    for (const file of incoming) {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const mime = file.type.toLowerCase();

      if (!ALLOWED_EXTS.has(ext) || (mime && !ALLOWED_MIMES.has(mime))) {
        setFileError(w.invalidTypeError(file.name));
        return;
      }
      if (file.size > maxSingleBytes) {
        setFileError(w.fileTooLargeError(file.name, pricing.maxFileSizeMB));
        return;
      }
      runningTotal += file.size;
      if (runningTotal > maxTotalBytes) {
        setFileError(w.totalTooLargeError(pricing.maxTotalOrderMB));
        return;
      }

      const isPdf = ext === 'pdf' || mime === 'application/pdf';
      const isImage = !isPdf;
      const previewUrl =
        isImage && ext !== 'tiff' && ext !== 'tif'
          ? URL.createObjectURL(file)
          : undefined;

      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      let pageCount = 1;

      if (isPdf && file.size <= 35 * 1024 * 1024) {
        try {
          const buf = await file.arrayBuffer();
          const pdfDoc = await PDFDocument.load(buf, { ignoreEncryption: true });
          pageCount = Math.max(1, pdfDoc.getPageCount());
        } catch {
          pageCount = 1;
        }
      }

      accepted.push({
        id,
        file,
        name: file.name,
        size: file.size,
        isImage,
        previewUrl,
        pageCount,
        inspectProgress: 100,
      });
    }

    setFiles((prev) => [...prev, ...accepted]);
  };

  const removeFile = (id: string) => {
    setFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
    setFileError(null);
  };

  const validateStep = (currentStep: number): boolean => {
    setFormError(null);
    setFileError(null);

    if (currentStep === 0) {
      if (files.length === 0) {
        setFileError(w.noFilesError);
        return false;
      }
      return true;
    }

    if (currentStep === 1) {
      if (!specs.deliveryDate) {
        setFormError(w.errors.dateRequired);
        return false;
      }
      return true;
    }

    if (currentStep === 2) {
      if (customer.fullName.trim().length < 2) {
        setFormError(w.errors.nameRequired);
        return false;
      }
      const cleanPhone = customer.phone.replace(/[\s()-]/g, '');
      if (!/^(\+?964|0)?7[3-9]\d{8}$|^\+?\d{9,15}$/.test(cleanPhone)) {
        setFormError(w.errors.phoneInvalid);
        return false;
      }
      if (
        customer.email.trim() &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email.trim())
      ) {
        setFormError(w.errors.emailInvalid);
        return false;
      }
      return true;
    }

    return true;
  };

  const handleNext = () => {
    if (validateStep(step)) {
      setStep((s) => Math.min(3, s + 1));
    }
  };

  const handlePrev = () => {
    setFormError(null);
    setStep((s) => Math.max(0, s - 1));
  };

  const currencyLabel =
    lang === 'ar' ? pricing.currencyLabelAr : pricing.currencyLabelEn;

  const buildOrderSnapshot = (refNumber: string): PrintOrder => ({
    id: refNumber,
    orderNumber: refNumber,
    createdAt: new Date().toISOString(),
    status: 'new',
    files: files.map((f) => ({
      id: f.id,
      originalName: f.name,
      storedName: f.name,
      mimeType: f.file.type || (f.isImage ? 'image/jpeg' : 'application/pdf'),
      size: f.size,
      pageCount: f.pageCount,
      isImage: f.isImage,
    })),
    totalPages,
    totalSizeBytes,
    specs,
    customer: {
      fullName: customer.fullName.trim(),
      phone: customer.phone.trim(),
      email: customer.email.trim() || undefined,
    },
    estimatedPriceIQD: estimatedPrice,
    emailNotificationStatus: 'logged',
  });

  const buildOrderSummaryText = (order: PrintOrder): string => {
    const currency = lang === 'ar' ? pricing.currencyLabelAr : pricing.currencyLabelEn;
    const filesList = order.files
      .map(
        (f, i) =>
          `${i + 1}. ${f.originalName} (${f.pageCount} ${w.pagesUnit} · ${formatBytes(f.size, lang)})`
      )
      .join('\n');

    const sizeLabel =
      order.specs.paperSize === 'custom' && order.specs.customDimensions
        ? `${t.paperSizeLabels.custom} (${order.specs.customDimensions})`
        : t.paperSizeLabels[order.specs.paperSize];

    const deliveryLine =
      order.specs.deliveryMethod === 'delivery' && order.specs.deliveryAddress
        ? `${t.deliveryMethodLabels[order.specs.deliveryMethod]} — ${order.specs.deliveryAddress}`
        : t.deliveryMethodLabels[order.specs.deliveryMethod];

    if (lang === 'ar') {
      return `طلب طباعة جديد — مطبعة جامعة القادسية
رقم الطلب: ${order.orderNumber}
——————————————
👤 الاسم: ${order.customer.fullName}
📱 الهاتف: ${order.customer.phone}${order.customer.email ? `\n📧 البريد: ${order.customer.email}` : ''}
🚚 الاستلام: ${deliveryLine}
📅 تاريخ التسليم المطلوب: ${order.specs.deliveryDate}
——————————————
🖨️ الخدمة: ${t.serviceLabels[order.specs.serviceType]}
📄 نوع الورق والمقاس: ${t.paperTypeLabels[order.specs.paperType]} (${sizeLabel})
🎨 الطباعة: ${t.printColorLabels[order.specs.printColor]} · ${t.printSidesLabels[order.specs.printSides]}
🔢 عدد النسخ: ${order.specs.copies}
📚 التجليد: ${t.bindingLabels[order.specs.binding]}
——————————————
📎 الملفات (${order.files.length} · إجمالي ${order.totalPages} صفحة):
${filesList}${order.specs.notes ? `\n\n📝 ملاحظات: ${order.specs.notes}` : ''}
——————————————
💰 التكلفة التقديرية: ${order.estimatedPriceIQD.toLocaleString()} ${currency}`;
    }

    return `New Print Order — Al-Qadisiyah University Press
Order Ref: ${order.orderNumber}
——————————————
Name: ${order.customer.fullName}
Phone: ${order.customer.phone}${order.customer.email ? `\nEmail: ${order.customer.email}` : ''}
Delivery: ${deliveryLine}
Requested Date: ${order.specs.deliveryDate}
——————————————
Service: ${t.serviceLabels[order.specs.serviceType]}
Paper: ${t.paperTypeLabels[order.specs.paperType]} (${sizeLabel})
Print Mode: ${t.printColorLabels[order.specs.printColor]} · ${t.printSidesLabels[order.specs.printSides]}
Copies: ${order.specs.copies}
Binding: ${t.bindingLabels[order.specs.binding]}
——————————————
Files (${order.files.length}, ${order.totalPages} pages):
${filesList}${order.specs.notes ? `\n\nNotes: ${order.specs.notes}` : ''}
——————————————
Estimated Total: ${order.estimatedPriceIQD.toLocaleString()} ${currency}`;
  };

  const buildWhatsappOrderLink = (order: PrintOrder): string => {
    const text = buildOrderSummaryText(order);
    return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
  };

  const buildTelegramOrderLink = (order: PrintOrder): string => {
    const text = buildOrderSummaryText(order);
    return `https://t.me/${TELEGRAM_HANDLE}?text=${encodeURIComponent(text)}`;
  };

  const currentSnapshot = useMemo(
    () => buildOrderSnapshot(orderNumber),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orderNumber, files, totalPages, totalSizeBytes, specs, customer, estimatedPrice, lang]
  );

  const copySummarySilently = async (text: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedSummary(true);
        setTimeout(() => setCopiedSummary(false), 3000);
      }
    } catch {
      // Clipboard optional; link already carries full text
    }
  };

  const handleChannelClick = (
    e: React.MouseEvent<HTMLAnchorElement>,
    channel: 'whatsapp' | 'telegram'
  ) => {
    if (!validateStep(0) || !validateStep(1) || !validateStep(2)) {
      e.preventDefault();
      return;
    }
    const text = buildOrderSummaryText(currentSnapshot);
    void copySummarySilently(text);
    setSubmittedOrder({ order: currentSnapshot, channel });
  };

  const handleNativeFileShare = async () => {
    if (!validateStep(0) || !validateStep(1) || !validateStep(2)) return;
    setShareFeedback(null);
    const text = buildOrderSummaryText(currentSnapshot);
    void copySummarySilently(text);

    try {
      await navigator.share({
        title:
          lang === 'ar'
            ? `طلب طباعة #${currentSnapshot.orderNumber}`
            : `Print Order #${currentSnapshot.orderNumber}`,
        text,
        files: files.map((f) => f.file),
      });
      setSubmittedOrder({ order: currentSnapshot, channel: 'share' });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setShareFeedback(
        lang === 'ar'
          ? 'تعذرت المشاركة التلقائية للملفات من هذا المتصفح، يمكنك استخدام أزرار واتساب أو تليغرام (@qaprit1) وإرفاق الملف داخل المحادثة.'
          : 'Direct file sharing is not supported by this browser. Use WhatsApp or Telegram (@qaprit1) and attach the file inside the chat.'
      );
    }
  };

  const handleReset = () => {
    files.forEach((f) => {
      if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    });
    setFiles([]);
    setSubmittedOrder(null);
    setStep(0);
    setFormError(null);
    setShareFeedback(null);
    setFileError(null);
    setOrderNumber(generateOrderNumber());
  };

  if (submittedOrder) {
    const confirmedOrder = submittedOrder.order;
    return (
      <div className="bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-6 sm:p-10 shadow-sm max-w-3xl mx-auto text-center">
        <div className="flex flex-col items-center gap-4">
          <PressLogo customLogoUrl={customLogoUrl} size="lg" />
          <div className="inline-flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-semibold text-sm">
            <CheckCircle2 className="w-5 h-5" />
            <span>{w.thankYouTitle}</span>
          </div>
          <h3 className="text-2xl sm:text-3xl font-bold text-[#0B1B32] dark:text-white">
            {w.orderNumberLabel}:{' '}
            <span className="font-mono tabular-nums text-[#0E3263] dark:text-[#38BDF8]">
              {confirmedOrder.orderNumber}
            </span>
          </h3>
          <p className="text-neutral-600 dark:text-neutral-300 max-w-xl leading-relaxed text-sm sm:text-base">
            {w.thankYouSubtitle}
          </p>
        </div>

        <div className="mt-7 bg-[#F7F9FC] dark:bg-[#091322] border border-neutral-200 dark:border-neutral-800 rounded-xl p-5 text-start space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <span className="text-neutral-500 dark:text-neutral-400 block text-xs">
                {w.serviceTypeLabel}
              </span>
              <span className="font-semibold text-[#0B1B32] dark:text-white">
                {t.serviceLabels[confirmedOrder.specs.serviceType]}
              </span>
            </div>
            <div>
              <span className="text-neutral-500 dark:text-neutral-400 block text-xs">
                {w.filesCountLabel} / {w.pagesCountLabel}
              </span>
              <span className="font-semibold tabular-nums text-[#0B1B32] dark:text-white">
                {confirmedOrder.files.length} · {confirmedOrder.totalPages}{' '}
                {w.pagesUnit}
              </span>
            </div>
            <div>
              <span className="text-neutral-500 dark:text-neutral-400 block text-xs">
                {w.deliveryMethodLabel}
              </span>
              <span className="font-semibold text-[#0B1B32] dark:text-white">
                {t.deliveryMethodLabels[confirmedOrder.specs.deliveryMethod]}
              </span>
            </div>
            <div>
              <span className="text-neutral-500 dark:text-neutral-400 block text-xs">
                {w.estimatedPriceTitle}
              </span>
              <span className="font-bold tabular-nums text-[#0E3263] dark:text-[#38BDF8]">
                {confirmedOrder.estimatedPriceIQD.toLocaleString()} {currencyLabel}
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800">
            <span className="text-xs font-bold text-[#0E3263] dark:text-[#38BDF8] block mb-2">
              {w.reviewFilesTitle}:
            </span>
            <ul className="space-y-1 text-xs text-neutral-700 dark:text-neutral-300">
              {confirmedOrder.files.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{f.originalName}</span>
                  <span className="tabular-nums text-neutral-500 shrink-0">
                    {f.pageCount} {w.pagesUnit} · {formatBytes(f.size, lang)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          {canShareFiles && (
            <button
              type="button"
              onClick={handleNativeFileShare}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white text-sm font-bold transition-colors whitespace-nowrap"
            >
              <Share2 className="w-4 h-4" />
              <span>{w.shareFilesBtn}</span>
            </button>
          )}
          <a
            href={buildWhatsappOrderLink(confirmedOrder)}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-bold transition-colors whitespace-nowrap"
          >
            <MessageCircle className="w-4 h-4" />
            <span>{w.whatsappOrderBtn}</span>
          </a>
          <a
            href={buildTelegramOrderLink(confirmedOrder)}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0088CC] hover:bg-[#0077B3] text-white text-sm font-bold transition-colors whitespace-nowrap"
          >
            <TelegramIcon className="w-4 h-4" />
            <span>{w.telegramOrderBtn}</span>
          </a>
          <button
            type="button"
            onClick={() => void copySummarySilently(buildOrderSummaryText(confirmedOrder))}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[#0B1B32] dark:text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            {copiedSummary ? (
              <Check className="w-4 h-4 text-emerald-600" />
            ) : (
              <Copy className="w-4 h-4" />
            )}
            <span>{copiedSummary ? w.copiedBtn : w.copySummaryBtn}</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[#0B1B32] dark:text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <span>{w.newOrderBtn}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#112238] border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-sm overflow-hidden">
      {/* Progress Bar & Stepper Header */}
      <div className="border-b border-neutral-200 dark:border-neutral-800 bg-[#F7F9FC] dark:bg-[#0D1B2E] px-4 sm:px-8 py-5">
        <div className="grid grid-cols-4 gap-2 sm:gap-4">
          {w.steps.map((label, idx) => {
            const isActive = idx === step;
            const isDone = idx < step;
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  if (idx < step) setStep(idx);
                }}
                disabled={idx > step}
                className={`flex flex-col sm:flex-row items-center gap-2 text-start p-2 rounded-xl transition-colors ${
                  idx <= step ? 'cursor-pointer' : 'cursor-default opacity-60'
                }`}
              >
                <span
                  className={`w-7 h-7 rounded-lg text-xs font-bold tabular-nums flex items-center justify-center shrink-0 transition-colors ${
                    isDone
                      ? 'bg-[#0E3263] text-white'
                      : isActive
                        ? 'bg-[#199AD6] text-[#0B1B32]'
                        : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
                  }`}
                >
                  {isDone ? <Check className="w-4 h-4" /> : idx + 1}
                </span>
                <span
                  className={`text-xs sm:text-sm font-semibold truncate ${
                    isActive
                      ? 'text-[#0B1B32] dark:text-white'
                      : 'text-neutral-600 dark:text-neutral-400'
                  }`}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-4 h-1.5 w-full bg-neutral-200 dark:bg-neutral-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-[#0E3263] dark:bg-[#199AD6] transition-all duration-300"
            style={{ width: `${((step + 1) / 4) * 100}%` }}
          />
        </div>
      </div>

      {/* Main Step Content */}
      <div className="p-5 sm:p-8 lg:p-10">
        {step === 0 && (
          <div className="space-y-6">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFilesAdded(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-8 sm:p-12 text-center cursor-pointer transition-colors ${
                isDragging
                  ? 'border-[#0E3263] bg-[#0E3263]/5 dark:border-[#199AD6] dark:bg-[#199AD6]/10'
                  : 'border-neutral-300 dark:border-neutral-700 hover:border-[#0E3263] dark:hover:border-[#199AD6] bg-[#F7F9FC] dark:bg-[#091322]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.webp,.tiff,.tif,application/pdf,image/*"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) handleFilesAdded(e.target.files);
                  e.target.value = '';
                }}
              />
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#0E3263]/10 dark:bg-[#199AD6]/15 text-[#0E3263] dark:text-[#38BDF8] flex items-center justify-center mb-4">
                <UploadCloud className="w-7 h-7" />
              </div>
              <h3 className="text-lg font-bold text-[#0B1B32] dark:text-white">
                {w.dropzoneTitle}
              </h3>
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                {w.dropzoneSubtitle}
              </p>
              <div className="mt-5">
                <span className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0E3263] text-white text-sm font-semibold hover:bg-[#092246] transition-colors">
                  {w.chooseFilesBtn}
                </span>
              </div>
              <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">
                {w.allowedHint}
              </p>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                {w.limitsHint(pricing.maxFileSizeMB, pricing.maxTotalOrderMB)}
              </p>
            </div>

            {fileError && (
              <div
                role="alert"
                className="flex items-start gap-3 p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300 text-sm"
              >
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <span>{fileError}</span>
              </div>
            )}

            {files.length > 0 && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 py-3 px-4 rounded-xl bg-[#F7F9FC] dark:bg-[#091322] border border-neutral-200 dark:border-neutral-800 text-sm">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="font-semibold text-[#0B1B32] dark:text-white tabular-nums">
                      {w.filesCountLabel}: {files.length}
                    </span>
                    <span className="text-neutral-400" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-semibold text-[#0E3263] dark:text-[#38BDF8] tabular-nums">
                      {w.pagesCountLabel}: {totalPages} {w.pagesUnit}
                    </span>
                    <span className="text-neutral-400" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-neutral-600 dark:text-neutral-400 tabular-nums">
                      {w.totalSizeLabel}: {formatBytes(totalSizeBytes, lang)}
                    </span>
                  </div>
                </div>

                <ul className="divide-y divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
                  {files.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-4 p-3.5 bg-white dark:bg-[#112238]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {item.previewUrl ? (
                          <img
                            src={item.previewUrl}
                            alt={item.name}
                            className="w-12 h-12 rounded-lg object-cover border border-neutral-200 dark:border-neutral-700 shrink-0"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-lg bg-[#0E3263]/10 dark:bg-[#199AD6]/15 text-[#0E3263] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
                            {item.isImage ? (
                              <ImageIcon className="w-5 h-5" />
                            ) : (
                              <FileText className="w-5 h-5" />
                            )}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[#0B1B32] dark:text-white truncate">
                            {item.name}
                          </p>
                          <p className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums mt-0.5">
                            {formatBytes(item.size, lang)} · {item.pageCount}{' '}
                            {w.pagesUnit}
                          </p>
                          <div className="mt-1.5 h-1 w-32 sm:w-44 bg-neutral-200 dark:bg-neutral-800 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-emerald-600 dark:bg-emerald-500"
                              style={{ width: `${item.inspectProgress}%` }}
                            />
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeFile(item.id)}
                        className="p-2 rounded-lg text-neutral-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0"
                        aria-label={w.removeFile}
                        title={w.removeFile}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.serviceTypeLabel}
              </label>
              <select
                value={specs.serviceType}
                onChange={(e) =>
                  setSpecs((s) => ({
                    ...s,
                    serviceType: e.target.value as ServiceType,
                  }))
                }
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E3263] dark:focus:ring-[#199AD6]"
              >
                {(Object.keys(t.serviceLabels) as ServiceType[]).map((key) => (
                  <option key={key} value={key}>
                    {t.serviceLabels[key]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.paperTypeLabel}
              </label>
              <select
                value={specs.paperType}
                onChange={(e) =>
                  setSpecs((s) => ({
                    ...s,
                    paperType: e.target.value as PaperType,
                  }))
                }
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E3263] dark:focus:ring-[#199AD6]"
              >
                {(Object.keys(t.paperTypeLabels) as PaperType[]).map((key) => (
                  <option key={key} value={key}>
                    {t.paperTypeLabels[key]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.paperSizeLabel}
              </label>
              <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                {(Object.keys(t.paperSizeLabels) as PaperSize[]).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setSpecs((s) => ({ ...s, paperSize: sz }))}
                    className={`py-2.5 px-2 rounded-xl text-xs font-semibold border transition-colors ${
                      specs.paperSize === sz
                        ? 'bg-[#0E3263] border-[#0E3263] text-white'
                        : 'bg-[#F7F9FC] dark:bg-[#091322] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:border-[#0E3263]'
                    } ${sz === 'custom' ? 'col-span-2 sm:col-span-1' : ''}`}
                  >
                    {t.paperSizeLabels[sz]}
                  </button>
                ))}
              </div>
              {specs.paperSize === 'custom' && (
                <input
                  type="text"
                  value={specs.customDimensions || ''}
                  onChange={(e) =>
                    setSpecs((s) => ({ ...s, customDimensions: e.target.value }))
                  }
                  placeholder={w.customDimensionsLabel}
                  className="mt-3 w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-2.5 text-sm text-[#0B1B32] dark:text-white"
                />
              )}
            </div>

            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.bindingLabel}
              </label>
              <select
                value={specs.binding}
                onChange={(e) =>
                  setSpecs((s) => ({
                    ...s,
                    binding: e.target.value as BindingType,
                  }))
                }
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E3263] dark:focus:ring-[#199AD6]"
              >
                {(Object.keys(t.bindingLabels) as BindingType[]).map((key) => (
                  <option key={key} value={key}>
                    {t.bindingLabels[key]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.printColorLabel}
              </label>
              <div className="grid grid-cols-2 gap-3">
                {(['bw', 'color'] as PrintColor[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setSpecs((s) => ({ ...s, printColor: mode }))}
                    className={`py-3 px-4 rounded-xl text-sm font-semibold border transition-colors ${
                      specs.printColor === mode
                        ? 'bg-[#0E3263] border-[#0E3263] text-white'
                        : 'bg-[#F7F9FC] dark:bg-[#091322] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                    }`}
                  >
                    {t.printColorLabels[mode]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.printSidesLabel}
              </label>
              <div className="grid grid-cols-2 gap-3">
                {(['single', 'double'] as PrintSides[]).map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => setSpecs((s) => ({ ...s, printSides: side }))}
                    className={`py-3 px-4 rounded-xl text-sm font-semibold border transition-colors ${
                      specs.printSides === side
                        ? 'bg-[#0E3263] border-[#0E3263] text-white'
                        : 'bg-[#F7F9FC] dark:bg-[#091322] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                    }`}
                  >
                    {t.printSidesLabels[side]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.copiesLabel}
              </label>
              <div className="inline-flex items-center border border-neutral-300 dark:border-neutral-700 rounded-xl overflow-hidden bg-white dark:bg-[#091322]">
                <button
                  type="button"
                  onClick={() =>
                    setSpecs((s) => ({ ...s, copies: Math.max(1, s.copies - 1) }))
                  }
                  className="w-11 h-11 flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[#0B1B32] dark:text-white transition-colors"
                  aria-label="Decrease copies"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={specs.copies}
                  onChange={(e) =>
                    setSpecs((s) => ({
                      ...s,
                      copies: Math.max(1, Math.min(1000, Number(e.target.value) || 1)),
                    }))
                  }
                  className="w-20 text-center font-bold tabular-nums bg-transparent text-[#0B1B32] dark:text-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setSpecs((s) => ({
                      ...s,
                      copies: Math.min(1000, s.copies + 1),
                    }))
                  }
                  className="w-11 h-11 flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[#0B1B32] dark:text-white transition-colors"
                  aria-label="Increase copies"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.deliveryDateLabel}
              </label>
              <input
                type="date"
                value={specs.deliveryDate}
                min={new Date().toISOString().split('T')[0]}
                onChange={(e) =>
                  setSpecs((s) => ({ ...s, deliveryDate: e.target.value }))
                }
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0E3263] dark:focus:ring-[#199AD6]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.deliveryMethodLabel}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(['pickup', 'delivery'] as DeliveryMethod[]).map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() =>
                      setSpecs((s) => ({ ...s, deliveryMethod: method }))
                    }
                    className={`py-3 px-4 rounded-xl text-sm font-semibold border transition-colors text-start ${
                      specs.deliveryMethod === method
                        ? 'bg-[#0E3263] border-[#0E3263] text-white'
                        : 'bg-[#F7F9FC] dark:bg-[#091322] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                    }`}
                  >
                    {t.deliveryMethodLabels[method]}
                  </button>
                ))}
              </div>
              {specs.deliveryMethod === 'delivery' && (
                <input
                  type="text"
                  value={specs.deliveryAddress || ''}
                  onChange={(e) =>
                    setSpecs((s) => ({ ...s, deliveryAddress: e.target.value }))
                  }
                  placeholder={w.deliveryAddressPlaceholder}
                  className="mt-3 w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white"
                />
              )}
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.notesLabel}
              </label>
              <textarea
                rows={3}
                value={specs.notes || ''}
                onChange={(e) =>
                  setSpecs((s) => ({ ...s, notes: e.target.value }))
                }
                placeholder={w.notesPlaceholder}
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E3263] dark:focus:ring-[#199AD6]"
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="max-w-xl mx-auto space-y-5">
            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.fullNameLabel} <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={customer.fullName}
                onChange={(e) =>
                  setCustomer((c) => ({ ...c, fullName: e.target.value }))
                }
                placeholder={w.fullNamePlaceholder}
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E3263] dark:focus:ring-[#199AD6]"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.phoneLabel} <span className="text-red-500">*</span>
              </label>
              <input
                type="tel"
                dir="ltr"
                required
                value={customer.phone}
                onChange={(e) =>
                  setCustomer((c) => ({ ...c, phone: e.target.value }))
                }
                placeholder={w.phonePlaceholder}
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0E3263] dark:focus:ring-[#199AD6]"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-[#0B1B32] dark:text-white mb-2">
                {w.emailLabel}
              </label>
              <input
                type="email"
                dir="ltr"
                value={customer.email}
                onChange={(e) =>
                  setCustomer((c) => ({ ...c, email: e.target.value }))
                }
                placeholder={w.emailPlaceholder}
                className="w-full rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#091322] px-4 py-3 text-sm text-[#0B1B32] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E3263] dark:focus:ring-[#199AD6]"
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="p-5 rounded-xl bg-[#F7F9FC] dark:bg-[#091322] border border-neutral-200 dark:border-neutral-800">
                <h4 className="text-sm font-bold text-[#0E3263] dark:text-[#38BDF8] mb-3">
                  {w.reviewFilesTitle}
                </h4>
                <ul className="space-y-2 text-sm">
                  {files.map((f) => (
                    <li
                      key={f.id}
                      className="flex items-center justify-between gap-2 text-[#0B1B32] dark:text-white"
                    >
                      <span className="truncate">{f.name}</span>
                      <span className="text-xs text-neutral-500 tabular-nums shrink-0">
                        {f.pageCount} {w.pagesUnit}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 pt-3 border-t border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 tabular-nums flex justify-between">
                  <span>
                    {w.filesCountLabel}: {files.length}
                  </span>
                  <span>
                    {w.pagesCountLabel}: {totalPages}
                  </span>
                </div>
              </div>

              <div className="p-5 rounded-xl bg-[#F7F9FC] dark:bg-[#091322] border border-neutral-200 dark:border-neutral-800">
                <h4 className="text-sm font-bold text-[#0E3263] dark:text-[#38BDF8] mb-3">
                  {w.reviewSpecsTitle}
                </h4>
                <dl className="space-y-2 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">{w.serviceTypeLabel}:</dt>
                    <dd className="font-medium text-[#0B1B32] dark:text-white">
                      {t.serviceLabels[specs.serviceType]}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">{w.paperTypeLabel}:</dt>
                    <dd className="font-medium text-[#0B1B32] dark:text-white">
                      {t.paperTypeLabels[specs.paperType]} ({specs.paperSize})
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">{w.printColorLabel}:</dt>
                    <dd className="font-medium text-[#0B1B32] dark:text-white">
                      {t.printColorLabels[specs.printColor]} ·{' '}
                      {t.printSidesLabels[specs.printSides]}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">{w.copiesLabel}:</dt>
                    <dd className="font-semibold tabular-nums text-[#0B1B32] dark:text-white">
                      {specs.copies}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">{w.bindingLabel}:</dt>
                    <dd className="font-medium text-[#0B1B32] dark:text-white">
                      {t.bindingLabels[specs.binding]}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">{w.deliveryDateLabel}:</dt>
                    <dd className="font-medium tabular-nums text-[#0B1B32] dark:text-white">
                      {specs.deliveryDate}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="p-5 rounded-xl bg-[#F7F9FC] dark:bg-[#091322] border border-neutral-200 dark:border-neutral-800">
                <h4 className="text-sm font-bold text-[#0E3263] dark:text-[#38BDF8] mb-3">
                  {w.reviewCustomerTitle}
                </h4>
                <dl className="space-y-2 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">{w.fullNameLabel}:</dt>
                    <dd className="font-medium text-[#0B1B32] dark:text-white">
                      {customer.fullName}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">{w.phoneLabel}:</dt>
                    <dd
                      dir="ltr"
                      className="font-medium tabular-nums text-[#0B1B32] dark:text-white"
                    >
                      {customer.phone}
                    </dd>
                  </div>
                  {customer.email && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-neutral-500">{w.emailLabel}:</dt>
                      <dd className="font-medium text-[#0B1B32] dark:text-white truncate">
                        {customer.email}
                      </dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <dt className="text-neutral-500">{w.deliveryMethodLabel}:</dt>
                    <dd className="font-medium text-[#0B1B32] dark:text-white">
                      {t.deliveryMethodLabels[specs.deliveryMethod]}
                    </dd>
                  </div>
                </dl>
                {specs.notes && (
                  <p className="mt-3 pt-3 border-t border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400">
                    {specs.notes}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-start gap-3 p-4 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/70 text-[#0E3263] dark:text-sky-200 text-xs sm:text-sm leading-relaxed">
              <Send className="w-4 h-4 shrink-0 mt-0.5 text-[#199AD6]" />
              <span>{w.directSendHint}</span>
            </div>
          </div>
        )}

        {(formError || shareFeedback) && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-3 p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300 text-sm"
          >
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>{formError || shareFeedback}</span>
          </div>
        )}

        {/* Footer Controls + Live Estimate */}
        <div className="mt-8 pt-6 border-t border-neutral-200 dark:border-neutral-800 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div>
              <span className="text-xs text-neutral-500 dark:text-neutral-400 block">
                {w.estimatedPriceTitle}
              </span>
              <div className="text-xl font-extrabold tabular-nums text-[#0E3263] dark:text-[#38BDF8]">
                {estimatedPrice.toLocaleString()} {currencyLabel}
              </div>
            </div>
            <span className="hidden md:inline text-xs text-neutral-500 dark:text-neutral-400 max-w-[220px]">
              {w.estimatedPriceNote}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            {step > 0 && (
              <button
                type="button"
                onClick={handlePrev}
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-neutral-300 dark:border-neutral-700 text-sm font-semibold text-[#0B1B32] dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap"
              >
                {isRtl ? (
                  <ChevronRight className="w-4 h-4" />
                ) : (
                  <ChevronLeft className="w-4 h-4" />
                )}
                <span>{w.prevBtn}</span>
              </button>
            )}

            {step < 3 ? (
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-1.5 px-6 py-3 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <span>{w.nextBtn}</span>
                {isRtl ? (
                  <ChevronLeft className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </button>
            ) : (
              <>
                {canShareFiles && (
                  <button
                    type="button"
                    onClick={handleNativeFileShare}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white text-sm font-bold transition-colors whitespace-nowrap"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>{w.shareFilesBtn}</span>
                  </button>
                )}
                <a
                  href={buildWhatsappOrderLink(currentSnapshot)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => handleChannelClick(e, 'whatsapp')}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-bold transition-colors whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{w.sendViaWhatsappBtn}</span>
                </a>
                <a
                  href={buildTelegramOrderLink(currentSnapshot)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => handleChannelClick(e, 'telegram')}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#0088CC] hover:bg-[#0077B3] text-white text-sm font-bold transition-colors whitespace-nowrap"
                >
                  <TelegramIcon className="w-4 h-4" />
                  <span>{w.sendViaTelegramBtn}</span>
                </a>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
