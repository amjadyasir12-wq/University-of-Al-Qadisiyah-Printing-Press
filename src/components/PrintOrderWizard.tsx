import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PDFDocument } from 'pdf-lib';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Image as ImageIcon,
  MessageCircle,
  Minus,
  Plus,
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

const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '')
  .trim()
  .replace(/\/$/, '');
const GAS_WEBHOOK_URL = (
  (import.meta.env.VITE_GAS_WEBHOOK_URL as string | undefined) || ''
).trim();

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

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
  const [honeypot, setHoneypot] = useState('');
  const [challengeToken, setChallengeToken] = useState<string | null>(null);

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [submittedOrder, setSubmittedOrder] = useState<PrintOrder | null>(null);

  useEffect(() => {
    if (preselectedService) {
      setSpecs((prev) => ({ ...prev, serviceType: preselectedService }));
    }
  }, [preselectedService]);

  const fetchChallengeToken = useCallback(async (): Promise<string | null> => {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(apiUrl('/api/security/challenge'), {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (res.ok) {
          const ct = res.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const data = (await res.json()) as { token?: string };
            if (data.token) {
              setChallengeToken(data.token);
              return data.token;
            }
          }
        }
      } catch {
        // retry on transient network/warmup error
      }
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 800));
      }
    }
    return null;
  }, []);

  useEffect(() => {
    fetchChallengeToken();
  }, [fetchChallengeToken]);

  // Cleanup preview URLs on unmount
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

  const parseJsonResponse = <T,>(
    status: number,
    text: string
  ): { ok: boolean; status: number; data: (T & { error?: string }) | null; isHtml: boolean } => {
    const trimmed = (text || '').trim();
    const isHtml =
      trimmed.startsWith('<!DOCTYPE') ||
      trimmed.startsWith('<html') ||
      trimmed.startsWith('<');
    if (!trimmed || isHtml) {
      return { ok: false, status, data: null, isHtml };
    }
    try {
      const parsed = JSON.parse(trimmed) as T & { error?: string };
      return {
        ok: status >= 200 && status < 300,
        status,
        data: parsed,
        isHtml: false,
      };
    } catch {
      return { ok: false, status, data: null, isHtml: false };
    }
  };

  const fetchJsonWithRetry = async <T,>(
    url: string,
    init: RequestInit,
    retries = 6
  ): Promise<T> => {
    let lastStatus = 0;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          throw new Error(
            lang === 'ar'
              ? 'لا يوجد اتصال بالإنترنت حالياً. يرجى التحقق من الشبكة والمحاولة مرة أخرى.'
              : 'You appear to be offline. Please check your internet connection.'
          );
        }
        const res = await fetch(url, {
          ...init,
          credentials: 'same-origin',
          cache: 'no-store',
        });
        lastStatus = res.status;
        const text = await res.text();
        const parsed = parseJsonResponse<T>(res.status, text);
        if (parsed.ok && parsed.data) {
          return parsed.data;
        }
        if (
          res.status !== 404 &&
          (res.status === 502 ||
            res.status === 503 ||
            res.status === 504 ||
            parsed.isHtml) &&
          attempt < retries
        ) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        console.error('[OrderSubmit] API request failed', {
          url,
          status: res.status,
          isHtml: parsed.isHtml,
          error: parsed.data?.error,
        });
        if (parsed.data?.error) {
          throw new Error(parsed.data.error);
        }
        if (res.status === 413) {
          throw new Error(
            lang === 'ar'
              ? 'حجم الملفات المرسلة كبير جداً على الخادم، يرجى المحاولة بملف أصغر أو عبر واتساب.'
              : 'Uploaded files exceed the server payload limit.'
          );
        }
        if (res.status === 404) {
          const err = new Error(
            lang === 'ar'
              ? 'خادم رفع الملفات غير مفعّل على هذا الرابط الثابت حالياً. يمكنك إرسال طلبك كاملاً عبر واتساب مباشرة بالزر المجاور.'
              : 'The backend API is not active on this static preview URL (404). Please send your complete order via the WhatsApp button.'
          ) as Error & { status?: number };
          err.status = 404;
          throw err;
        }
        if (res.status >= 500) {
          throw new Error(
            lang === 'ar'
              ? `حدث خطأ مؤقت في الخادم (${res.status}). يرجى المحاولة بعد لحظات أو الإرسال عبر واتساب.`
              : `Temporary server error (${res.status}). Please try again shortly.`
          );
        }
        throw new Error(
          lang === 'ar'
            ? `تعذر إكمال الإرسال (رمز الاستجابة: ${res.status}). يرجى المحاولة مرة أخرى.`
            : `Unable to complete submission (HTTP ${res.status}). Please try again.`
        );
      } catch (err) {
        const isNetworkError =
          err instanceof TypeError ||
          (err instanceof Error &&
            (err.message.includes('Failed to fetch') ||
              err.message.includes('NetworkError')));
        if (isNetworkError && attempt < retries) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        console.error('[OrderSubmit] Request exception', { url, lastStatus, err });
        if (isNetworkError) {
          throw new Error(
            lang === 'ar'
              ? 'تعذر الاتصال بالخادم بسبب انقطاع الإنترنت أو تعطل الشبكة. يرجى المحاولة مجدداً أو الإرسال عبر واتساب.'
              : 'Unable to reach the server due to a network issue. Please retry or send via WhatsApp.'
          );
        }
        if (attempt >= retries || !isNetworkError) {
          throw err instanceof Error
            ? err
            : new Error(
                lang === 'ar'
                  ? `تعذر معالجة الطلب حالياً (${lastStatus || 'network'}).`
                  : 'Unable to process the request right now.'
              );
        }
      }
    }
    throw new Error(lang === 'ar' ? 'تعذر الاتصال بالخادم.' : 'Server connection failed.');
  };

  const submitViaGasWebhook = async (): Promise<PrintOrder> => {
    const fileToBase64 = (file: File): Promise<string> =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          resolve(result.includes(',') ? result.split(',')[1] : result);
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });

    const encodedFiles = await Promise.all(
      files.map(async (f) => ({
        name: f.name,
        mimeType: f.file.type || 'application/pdf',
        size: f.size,
        pageCount: f.pageCount,
        isImage: f.isImage,
        base64: f.size <= 25 * 1024 * 1024 ? await fileToBase64(f.file) : '',
      }))
    );

    const orderNumber = `QUP-${new Date().getFullYear().toString().slice(-2)}${Math.floor(
      10000 + Math.random() * 89999
    )}`;
    const payload = {
      orderNumber,
      customer,
      specs,
      totalPages,
      totalSizeBytes,
      estimatedPriceIQD: estimatedPrice,
      files: encodedFiles,
    };

    const res = await fetch(GAS_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(`Webhook HTTP ${res.status}`);
    }

    return {
      id: `${Date.now()}`,
      orderNumber,
      createdAt: new Date().toISOString(),
      status: 'new',
      files: files.map((f) => ({
        id: f.id,
        originalName: f.name,
        storedName: f.name,
        mimeType: f.file.type || 'application/pdf',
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
      emailNotificationStatus: 'sent',
    };
  };

  const submitChunkedOrder = async (activeToken: string | null): Promise<{ order: PrintOrder }> => {
    const CHUNK_SIZE = 2 * 1024 * 1024;
    const totalBytes = Math.max(1, totalSizeBytes);
    let uploadedBytes = 0;
    const stagedFileTokens: string[] = [];

    for (const item of files) {
      const initData = await fetchJsonWithRetry<{
        uploadId: string;
        uploadToken: string;
        chunkSizeBytes?: number;
      }>(apiUrl('/api/uploads/init'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          website: honeypot,
          challengeToken: activeToken,
          fileName: item.name,
          mimeType: item.file.type,
          fileSize: item.size,
        }),
      });

      const effectiveChunkSize = initData.chunkSizeBytes || CHUNK_SIZE;
      const totalChunks = Math.max(1, Math.ceil(item.size / effectiveChunkSize));

      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        const start = chunkIndex * effectiveChunkSize;
        const end = Math.min(item.size, start + effectiveChunkSize);
        const blob = item.file.slice(start, end);

        const chunkForm = new FormData();
        chunkForm.append('uploadToken', initData.uploadToken);
        chunkForm.append('chunkIndex', String(chunkIndex));
        chunkForm.append('totalChunks', String(totalChunks));
        chunkForm.append('chunk', blob, `part-${chunkIndex}`);

        await fetchJsonWithRetry<{ ok: boolean }>(apiUrl('/api/uploads/chunk'), {
          method: 'POST',
          body: chunkForm,
        });

        uploadedBytes += end - start;
        setUploadPercent(Math.min(95, Math.round((uploadedBytes / totalBytes) * 95)));
      }

      const completed = await fetchJsonWithRetry<{ fileToken: string }>(
        apiUrl('/api/uploads/complete'),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uploadToken: initData.uploadToken,
            totalChunks,
            clientPageCount: item.pageCount,
          }),
        }
      );
      stagedFileTokens.push(completed.fileToken);
    }

    const orderRes = await fetchJsonWithRetry<{ order: PrintOrder }>(apiUrl('/api/orders'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        specs,
        customer,
        website: honeypot,
        challengeToken: activeToken,
        stagedFileTokens,
      }),
    });
    setUploadPercent(100);
    return orderRes;
  };

  const submitDirectOrder = (activeToken: string | null): Promise<{
    status: number;
    isHtml: boolean;
    order?: PrintOrder;
    error?: string;
  }> => {
    const formData = new FormData();
    files.forEach((f) => {
      formData.append('files', f.file);
    });
    formData.append('clientPageCounts', JSON.stringify(files.map((f) => f.pageCount)));
    formData.append('specs', JSON.stringify(specs));
    formData.append('customer', JSON.stringify(customer));
    formData.append('website', honeypot);
    if (activeToken) {
      formData.append('challengeToken', activeToken);
    }

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', apiUrl('/api/orders'));
      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          setUploadPercent(Math.min(95, Math.round((evt.loaded / evt.total) * 95)));
        }
      };
      xhr.onload = () => {
        const parsed = parseJsonResponse<{ order?: PrintOrder }>(
          xhr.status,
          xhr.responseText || ''
        );
        if (parsed.ok && parsed.data?.order) {
          setUploadPercent(100);
          resolve({ status: xhr.status, isHtml: false, order: parsed.data.order });
          return;
        }
        console.error('[OrderSubmit] Direct upload failed', {
          status: xhr.status,
          isHtml: parsed.isHtml,
          error: parsed.data?.error,
        });
        resolve({
          status: xhr.status,
          isHtml: parsed.isHtml,
          error: parsed.data?.error,
        });
      };
      xhr.onerror = () => {
        console.error('[OrderSubmit] XHR network error');
        reject(
          new Error(
            lang === 'ar'
              ? 'تعذر الاتصال بالخادم، يرجى التحقق من الإنترنت والمحاولة مجدداً.'
              : 'Network connection error. Please try again.'
          )
        );
      };
      xhr.send(formData);
    });
  };

  const handleSubmit = async () => {
    if (!validateStep(0) || !validateStep(1) || !validateStep(2)) return;
    setIsSubmitting(true);
    setUploadPercent(0);
    setFormError(null);

    try {
      let activeToken = (await fetchChallengeToken()) || challengeToken;
      const useChunkedDirectly = totalSizeBytes > 1024 * 1024;

      let resultOrder: PrintOrder | null = null;

      if (useChunkedDirectly) {
        try {
          const res = await submitChunkedOrder(activeToken);
          resultOrder = res.order;
        } catch (err) {
          const errStatus = (err as Error & { status?: number })?.status;
          if (errStatus === 404) {
            if (GAS_WEBHOOK_URL) {
              resultOrder = await submitViaGasWebhook();
            } else {
              throw err;
            }
          } else {
            activeToken = await fetchChallengeToken();
            if (!activeToken) throw err;
            const retryRes = await submitChunkedOrder(activeToken);
            resultOrder = retryRes.order;
          }
        }
      } else {
        let res = await submitDirectOrder(activeToken);

        // Retry on transient proxy/warmup HTML
        if (
          !res.order &&
          res.status !== 404 &&
          (res.status === 502 || res.status === 503 || res.status === 504 || res.isHtml)
        ) {
          await new Promise((r) => setTimeout(r, 1200));
          activeToken = (await fetchChallengeToken()) || activeToken;
          res = await submitDirectOrder(activeToken);
        }

        if (!res.order && res.status === 404) {
          if (GAS_WEBHOOK_URL) {
            resultOrder = await submitViaGasWebhook();
          } else {
            throw new Error(
              lang === 'ar'
                ? 'خادم رفع الملفات غير مفعّل على هذا الرابط الثابت حالياً (404). يمكنك إرسال طلبك كاملاً عبر واتساب مباشرة بالزر المجاور.'
                : 'The backend API is not active on this static preview URL (404). Please send your complete order via the WhatsApp button.'
            );
          }
        } else if (!res.order && res.status !== 400) {
          // Fall back to chunked upload if direct multipart fails (413 or proxy error)
          activeToken = (await fetchChallengeToken()) || activeToken;
          const chunked = await submitChunkedOrder(activeToken);
          resultOrder = chunked.order;
        } else if (!res.order && res.status === 400 && res.error?.includes('التحقق')) {
          activeToken = await fetchChallengeToken();
          const retried = await submitDirectOrder(activeToken);
          if (retried.order) {
            resultOrder = retried.order;
          } else {
            throw new Error(retried.error || 'تعذر إرسال الطلب.');
          }
        } else if (res.order) {
          resultOrder = res.order;
        } else {
          throw new Error(
            res.error ||
              (lang === 'ar'
                ? 'تعذر إتمام إرسال الطلب حالياً، يرجى المحاولة مرة أخرى.'
                : 'Unable to submit order right now. Please try again.')
          );
        }
      }

      if (!resultOrder) {
        throw new Error(lang === 'ar' ? 'تعذر إرسال الطلب.' : 'Order submission failed.');
      }

      setSubmittedOrder(resultOrder);
      fetchChallengeToken();
    } catch (err) {
      console.error('[OrderSubmit] Final error:', err);
      setFormError(err instanceof Error ? err.message : 'حدث خطأ أثناء الإرسال.');
      fetchChallengeToken();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReset = () => {
    files.forEach((f) => {
      if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    });
    setFiles([]);
    setSubmittedOrder(null);
    setStep(0);
    setUploadPercent(0);
    setFormError(null);
    setFileError(null);
    fetchChallengeToken();
  };

  const buildWhatsappOrderLink = (order: PrintOrder): string => {
    const currency = lang === 'ar' ? pricing.currencyLabelAr : pricing.currencyLabelEn;
    const summaryText =
      lang === 'ar'
        ? `مرحباً مطبعة جامعة القادسية، أرسلت طلب طباعة جديد عبر الموقع:
رقم الطلب: ${order.orderNumber}
الاسم: ${order.customer.fullName}
الهاتف: ${order.customer.phone}
الخدمة: ${t.serviceLabels[order.specs.serviceType]}
عدد الملفات: ${order.files.length} (إجمالي ${order.totalPages} صفحة)
الورق والمقاس: ${t.paperTypeLabels[order.specs.paperType]} - ${order.specs.paperSize}
الطباعة: ${t.printColorLabels[order.specs.printColor]} / ${t.printSidesLabels[order.specs.printSides]}
عدد النسخ: ${order.specs.copies}
التجليد: ${t.bindingLabels[order.specs.binding]}
الاستلام: ${t.deliveryMethodLabels[order.specs.deliveryMethod]}
التكلفة التقديرية: ${order.estimatedPriceIQD.toLocaleString()} ${currency}`
        : `Hello Al-Qadisiyah University Press, I submitted a new print order:
Order #: ${order.orderNumber}
Name: ${order.customer.fullName}
Phone: ${order.customer.phone}
Service: ${t.serviceLabels[order.specs.serviceType]}
Files: ${order.files.length} (${order.totalPages} pages)
Paper: ${t.paperTypeLabels[order.specs.paperType]} (${order.specs.paperSize})
Mode: ${t.printColorLabels[order.specs.printColor]} / ${t.printSidesLabels[order.specs.printSides]}
Copies: ${order.specs.copies}
Binding: ${t.bindingLabels[order.specs.binding]}
Estimated Total: ${order.estimatedPriceIQD.toLocaleString()} ${currency}`;

    return `https://wa.me/9647749440964?text=${encodeURIComponent(summaryText)}`;
  };

  const currencyLabel =
    lang === 'ar' ? pricing.currencyLabelAr : pricing.currencyLabelEn;

  if (submittedOrder) {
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
              {submittedOrder.orderNumber}
            </span>
          </h3>
          <p className="text-neutral-600 dark:text-neutral-300 max-w-xl leading-relaxed">
            {w.thankYouSubtitle}
          </p>
        </div>

        <div className="mt-8 bg-[#F7F9FC] dark:bg-[#091322] border border-neutral-200 dark:border-neutral-800 rounded-xl p-5 text-start grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <span className="text-neutral-500 dark:text-neutral-400 block text-xs">
              {w.serviceTypeLabel}
            </span>
            <span className="font-semibold text-[#0B1B32] dark:text-white">
              {t.serviceLabels[submittedOrder.specs.serviceType]}
            </span>
          </div>
          <div>
            <span className="text-neutral-500 dark:text-neutral-400 block text-xs">
              {w.filesCountLabel} / {w.pagesCountLabel}
            </span>
            <span className="font-semibold tabular-nums text-[#0B1B32] dark:text-white">
              {submittedOrder.files.length} · {submittedOrder.totalPages}{' '}
              {w.pagesUnit}
            </span>
          </div>
          <div>
            <span className="text-neutral-500 dark:text-neutral-400 block text-xs">
              {w.deliveryMethodLabel}
            </span>
            <span className="font-semibold text-[#0B1B32] dark:text-white">
              {t.deliveryMethodLabels[submittedOrder.specs.deliveryMethod]}
            </span>
          </div>
          <div>
            <span className="text-neutral-500 dark:text-neutral-400 block text-xs">
              {w.estimatedPriceTitle}
            </span>
            <span className="font-bold tabular-nums text-[#0E3263] dark:text-[#38BDF8]">
              {submittedOrder.estimatedPriceIQD.toLocaleString()} {currencyLabel}
            </span>
          </div>
        </div>

        <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
          <a
            href={buildWhatsappOrderLink(submittedOrder)}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#0E3263] hover:bg-[#092246] text-white font-semibold transition-colors whitespace-nowrap"
          >
            <MessageCircle className="w-5 h-5" />
            <span>{w.whatsappOrderBtn}</span>
          </a>
          <button
            type="button"
            onClick={handleReset}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-[#0B1B32] dark:text-white font-semibold transition-colors whitespace-nowrap"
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
            {/* Honeypot anti-spam field */}
            <div className="hidden" aria-hidden="true">
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </div>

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

            {isSubmitting && (
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-semibold text-[#0E3263] dark:text-[#38BDF8] tabular-nums">
                  <span>{w.submittingBtn}</span>
                  <span>{uploadPercent}%</span>
                </div>
                <div className="h-2 w-full bg-neutral-200 dark:bg-neutral-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0E3263] dark:bg-[#199AD6] transition-all duration-150"
                    style={{ width: `${uploadPercent}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {formError && (
          <div
            role="alert"
            className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300 text-sm"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
            {step === 3 && (
              <a
                href={`https://wa.me/9647749440964?text=${encodeURIComponent(
                  lang === 'ar'
                    ? `مرحباً مطبعة جامعة القادسية، أرغب بإرسال طلب طباعة:
الاسم: ${customer.fullName}
الهاتف: ${customer.phone}
الاستلام: ${t.deliveryMethodLabels[specs.deliveryMethod]}${
                        specs.deliveryMethod === 'delivery' && specs.deliveryAddress
                          ? ` (${specs.deliveryAddress})`
                          : ''
                      }
الخدمة: ${t.serviceLabels[specs.serviceType]}
الورق والمقاس: ${t.paperTypeLabels[specs.paperType]} (${specs.paperSize})
الطباعة: ${t.printColorLabels[specs.printColor]} · ${t.printSidesLabels[specs.printSides]}
عدد النسخ: ${specs.copies}
التجليد: ${t.bindingLabels[specs.binding]}
تاريخ التسليم: ${specs.deliveryDate}
الملفات (${files.length} - إجمالي ${totalPages} صفحة): ${files
                        .map((f) => `${f.name} (${f.pageCount} ص)`)
                        .join('، ')}
التكلفة التقديرية: ${estimatedPrice.toLocaleString()} ${currencyLabel}`
                    : `Hello Al-Qadisiyah University Press, print order request:
Name: ${customer.fullName}
Phone: ${customer.phone}
Delivery: ${t.deliveryMethodLabels[specs.deliveryMethod]}
Service: ${t.serviceLabels[specs.serviceType]}
Paper: ${t.paperTypeLabels[specs.paperType]} (${specs.paperSize})
Mode: ${t.printColorLabels[specs.printColor]} · ${t.printSidesLabels[specs.printSides]}
Copies: ${specs.copies}
Binding: ${t.bindingLabels[specs.binding]}
Delivery Date: ${specs.deliveryDate}
Files (${files.length}, ${totalPages} pages): ${files
                        .map((f) => `${f.name} (${f.pageCount}p)`)
                        .join(', ')}
Estimated Total: ${estimatedPrice.toLocaleString()} ${currencyLabel}`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-bold shrink-0 transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                <span>{lang === 'ar' ? 'إرسال عبر واتساب' : 'Send via WhatsApp'}</span>
              </a>
            )}
          </div>
        )}

        {/* Footer Controls + Live Estimate */}
        <div className="mt-8 pt-6 border-t border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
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

          <div className="flex items-center justify-end gap-3">
            {step > 0 && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handlePrev}
                className="inline-flex items-center gap-1.5 px-5 py-3 rounded-xl border border-neutral-300 dark:border-neutral-700 text-sm font-semibold text-[#0B1B32] dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap"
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
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleSubmit}
                className="inline-flex items-center justify-center gap-2 px-7 py-3 rounded-xl bg-[#199AD6] hover:bg-[#38BDF8] text-[#0B1B32] text-sm font-bold transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <span>{isSubmitting ? w.submittingBtn : w.submitBtn}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
