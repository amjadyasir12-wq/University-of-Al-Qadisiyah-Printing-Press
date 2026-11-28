import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import nodemailer from 'nodemailer';
import { PDFDocument } from 'pdf-lib';
import {
  calculateEstimatedPriceIQD,
  type BindingType,
  type ContactMessage,
  type DeliveryMethod,
  type OrderSpecifications,
  type OrderStatus,
  type PaperSize,
  type PaperType,
  type PrintColor,
  type PrintOrder,
  type PrintSides,
  type PricingConfig,
  type ServiceType,
  type UploadedOrderFile,
} from '../src/types.ts';
import {
  getStorage,
  StorageNotConfiguredError,
  type AdminRecord,
} from './storage.ts';

const PRESS_EMAIL = 'alqadidiyaprit@gmail.com';
const TMP_UPLOAD_DIR = path.resolve(os.tmpdir(), 'qupress-tmp-uploads');
try {
  fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });
} catch {
  // ignore
}

type DetectedFileKind = 'pdf' | 'jpeg' | 'png' | 'webp' | 'tiff';

function detectFileSignatureFromBuffer(buf: Buffer): DetectedFileKind | null {
  if (!buf || buf.length < 4) return null;
  if (
    buf.length >= 5 &&
    buf[0] === 0x25 &&
    buf[1] === 0x50 &&
    buf[2] === 0x44 &&
    buf[3] === 0x46 &&
    buf[4] === 0x2d
  ) {
    return 'pdf';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpeg';
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  if (
    (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
    (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)
  ) {
    return 'tiff';
  }
  return null;
}

function detectFileSignatureFromPath(filePath: string): DetectedFileKind | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    if (bytesRead < 4) return null;
    return detectFileSignatureFromBuffer(buf.subarray(0, bytesRead));
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordScrypt(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function verifyEnvPasscode(input: string, envPasscode: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(envPasscode).digest();
  return crypto.timingSafeEqual(a, b);
}

function signToken(
  secret: string,
  payload: Record<string, unknown>,
  ttlSeconds: number
): string {
  const data = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(
  secret: string,
  token: string
): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Record<string, unknown>;
    if (
      typeof payload.exp !== 'number' ||
      payload.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildAllowedOrigins(): Set<string> {
  const allowed = new Set<string>([
    'https://university-of-al-qadisiyah-printing-three.vercel.app',
    'http://localhost:3000',
    'http://localhost:5173',
    'http://127.0.0.1:3000',
  ]);
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && /^https?:\/\//i.test(appUrl)) {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  const extra = process.env.CORS_ORIGINS?.trim();
  if (extra) {
    for (const part of extra.split(',')) {
      const origin = part.trim().replace(/\/$/, '');
      if (origin && /^https?:\/\//i.test(origin)) {
        allowed.add(origin);
      }
    }
  }
  return allowed;
}

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.tiff',
  '.tif',
]);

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

const CANONICAL_MIME: Record<DetectedFileKind, string> = {
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  tiff: 'image/tiff',
};

const uploadMiddleware = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      try {
        fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });
      } catch {
        // ignore
      }
      cb(null, TMP_UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
      cb(null, `${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: {
    fileSize: 150 * 1024 * 1024,
    files: 25,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || (mime && !ALLOWED_MIMES.has(mime))) {
      cb(
        new Error(
          'نوع الملف غير مسموح. يرجى رفع ملفات PDF أو صور (JPG, JPEG, PNG, WEBP, TIFF) فقط.'
        )
      );
      return;
    }
    cb(null, true);
  },
});

const logoUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

const chunkUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 1 },
});

function cleanupTempFiles(files: Express.Multer.File[] | undefined): void {
  if (!files) return;
  for (const f of files) {
    if (!f.path) continue;
    try {
      const resolved = path.resolve(f.path);
      if (
        resolved.startsWith(TMP_UPLOAD_DIR + path.sep) &&
        fs.existsSync(resolved)
      ) {
        fs.unlinkSync(resolved);
      }
    } catch {
      // ignore
    }
  }
}

export function createApiApp(options?: { attachApiNotFound?: boolean }) {
  const storage = getStorage();
  const app = express();
  const allowedOrigins = buildAllowedOrigins();

  app.set('trust proxy', true);

  // Strict allowlisted CORS for Vercel / external frontend callers
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET, POST, PATCH, PUT, DELETE, HEAD, OPTIONS'
      );
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  let secretPromise: Promise<string> | null = null;
  const getSecret = (): Promise<string> => {
    if (!secretPromise) {
      secretPromise = storage.loadOrCreateSessionSecret();
    }
    return secretPromise;
  };

  const sendStorageError = (res: Response, err: unknown, fallbackMsg: string) => {
    if (err instanceof StorageNotConfiguredError) {
      res.status(503).json({ error: err.message });
      return;
    }
    console.error(fallbackMsg, err);
    res.status(500).json({ error: fallbackMsg });
  };

  const verifyHumanChallenge = async (
    challengeToken: string | undefined,
    challengeAnswer: string | undefined,
    recaptchaToken: string | undefined
  ): Promise<boolean> => {
    const recaptchaSecret = process.env.RECAPTCHA_SECRET_KEY?.trim();
    if (recaptchaSecret && recaptchaToken) {
      try {
        const params = new URLSearchParams({
          secret: recaptchaSecret,
          response: recaptchaToken,
        });
        const resp = await fetch(
          'https://www.google.com/recaptcha/api/siteverify',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString(),
          }
        );
        const data = (await resp.json()) as { success?: boolean };
        if (data.success) return true;
      } catch {
        return false;
      }
    }

    if (!challengeToken) return false;
    const secret = await getSecret();
    const payload = verifyToken(secret, challengeToken);
    if (!payload) return false;
    if (payload.kind === 'form_guard') return true;
    if (payload.kind === 'captcha' && challengeAnswer) {
      return String(payload.expected) === String(challengeAnswer).trim();
    }
    return false;
  };

  const requireAdminAuth = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res
          .status(401)
          .json({ error: 'يرجى تسجيل الدخول للوصول إلى لوحة الإدارة.' });
        return;
      }
      const token = authHeader.slice(7).trim();
      const secret = await getSecret();
      const payload = verifyToken(secret, token);
      if (!payload || payload.role !== 'admin') {
        res
          .status(401)
          .json({ error: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.' });
        return;
      }
      next();
    } catch (err) {
      sendStorageError(res, err, 'تعذر التحقق من جلسة الإدارة.');
    }
  };

  const sendNotificationEmail = async (
    type: 'order' | 'contact',
    subject: string,
    htmlBody: string,
    referenceId: string
  ): Promise<'sent' | 'logged'> => {
    let status: 'sent' | 'logged' = 'logged';
    const smtpHost = process.env.SMTP_HOST?.trim();
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    const smtpPort = Number(process.env.SMTP_PORT) || 587;

    if (smtpHost && smtpUser && smtpPass) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          auth: { user: smtpUser, pass: smtpPass },
          connectionTimeout: 5000,
          greetingTimeout: 5000,
          socketTimeout: 8000,
        });
        await transporter.sendMail({
          from: `"مطبعة جامعة القادسية" <${smtpUser}>`,
          to: PRESS_EMAIL,
          subject,
          html: htmlBody,
        });
        status = 'sent';
      } catch (err) {
        console.error('SMTP email dispatch failed, falling back to log:', err);
        status = 'logged';
      }
    }

    try {
      await storage.addNotification({
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        type,
        recipient: PRESS_EMAIL,
        subject,
        status,
        referenceId,
      });
    } catch (err) {
      console.error('Notification log write skipped:', err);
    }
    return status;
  };

  // Diagnostics / health
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storageMode: storage.mode,
      persistent: storage.isPersistentConfigured,
    });
  });

  // Public pricing
  app.get('/api/pricing', async (_req, res) => {
    try {
      const pricing = await storage.getPricing();
      res.json(pricing);
    } catch (err) {
      sendStorageError(res, err, 'تعذر تحميل جدول الأسعار.');
    }
  });

  // Seamless anti-spam token
  app.get('/api/security/challenge', async (_req, res) => {
    try {
      const secret = await getSecret();
      const token = signToken(
        secret,
        { kind: 'form_guard', issuedAt: Date.now() },
        86400
      );
      res.json({
        token,
        recaptchaSiteKey: process.env.VITE_RECAPTCHA_SITE_KEY || null,
        storageMode: storage.mode,
        persistent: storage.isPersistentConfigured,
      });
    } catch (err) {
      sendStorageError(res, err, 'تعذر إنشاء رمز التحقق.');
    }
  });

  // Custom uploaded logo
  app.get('/api/logo', async (_req, res) => {
    try {
      const admin = await storage.getAdminRecord();
      if (!admin.customLogoFilename) {
        res.status(404).json({ error: 'No custom logo' });
        return;
      }
      const logo = await storage.readLogo(admin.customLogoFilename);
      if (!logo) {
        res.status(404).json({ error: 'Logo not found' });
        return;
      }
      res.setHeader(
        'Content-Type',
        admin.customLogoMime || logo.mime || 'image/png'
      );
      res.send(logo.buffer);
    } catch {
      res.status(404).json({ error: 'Logo not available' });
    }
  });

  // Chunked file upload endpoints (2 MB chunks fit under Vercel's 4.5 MB & Nginx's 32 MB limits)
  app.post('/api/uploads/init', async (req, res) => {
    try {
      if (!storage.isPersistentConfigured) {
        throw new StorageNotConfiguredError();
      }
      const {
        website,
        challengeToken,
        challengeAnswer,
        recaptchaToken,
        fileName,
        mimeType,
        fileSize,
      } = (req.body || {}) as Record<string, unknown>;

      if (website && String(website).trim() !== '') {
        res.status(400).json({ error: 'تم رفض الطلب.' });
        return;
      }

      const humanOk = await verifyHumanChallenge(
        typeof challengeToken === 'string' ? challengeToken : undefined,
        typeof challengeAnswer === 'string' ? challengeAnswer : undefined,
        typeof recaptchaToken === 'string' ? recaptchaToken : undefined
      );
      if (!humanOk) {
        res
          .status(400)
          .json({ error: 'انتهت جلسة التحقق الأمني، يرجى إعادة المحاولة.' });
        return;
      }

      const cleanName = String(fileName || 'document.pdf').slice(0, 180);
      const ext = path.extname(cleanName).toLowerCase();
      const mime = String(mimeType || '').toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext) || (mime && !ALLOWED_MIMES.has(mime))) {
        res.status(400).json({
          error:
            'نوع الملف غير مسموح. يسمح فقط بملفات PDF والصور المعتمدة (JPG, PNG, WEBP, TIFF).',
        });
        return;
      }

      const pricing = await storage.getPricing();
      const sizeNum = Number(fileSize);
      if (!Number.isFinite(sizeNum) || sizeNum <= 0) {
        res.status(400).json({ error: 'حجم الملف غير صالح.' });
        return;
      }
      if (sizeNum > pricing.maxFileSizeMB * 1024 * 1024) {
        res.status(400).json({
          error: `الملف "${cleanName}" يتجاوز الحد الأقصى المسموح (${pricing.maxFileSizeMB} ميغابايت).`,
        });
        return;
      }

      const uploadId = crypto.randomUUID();
      await storage.initUploadSession(uploadId);

      const secret = await getSecret();
      const uploadToken = signToken(
        secret,
        {
          kind: 'chunk_upload',
          uploadId,
          fileName: cleanName,
          mimeType: mime || (ext === '.pdf' ? 'application/pdf' : 'image/jpeg'),
          expectedSize: sizeNum,
        },
        7200
      );

      res.json({ uploadId, uploadToken, chunkSizeBytes: 2 * 1024 * 1024 });
    } catch (err) {
      sendStorageError(res, err, 'تعذر بدء رفع الملف.');
    }
  });

  app.post('/api/uploads/chunk', (req, res) => {
    chunkUploadMiddleware.single('chunk')(req, res, async (err: unknown) => {
      if (err || !req.file) {
        res.status(400).json({ error: 'تعذر استقبال جزء من الملف.' });
        return;
      }
      try {
        if (!storage.isPersistentConfigured) {
          throw new StorageNotConfiguredError();
        }
        const uploadToken = String(req.body.uploadToken || '');
        const chunkIndex = Number(req.body.chunkIndex);
        const totalChunks = Number(req.body.totalChunks);
        const secret = await getSecret();
        const payload = verifyToken(secret, uploadToken);

        if (
          !payload ||
          payload.kind !== 'chunk_upload' ||
          typeof payload.uploadId !== 'string' ||
          !/^[0-9a-f-]{36}$/i.test(payload.uploadId) ||
          !Number.isInteger(chunkIndex) ||
          !Number.isInteger(totalChunks) ||
          chunkIndex < 0 ||
          totalChunks < 1 ||
          chunkIndex >= totalChunks ||
          totalChunks > 500
        ) {
          res.status(400).json({ error: 'بيانات جزء الملف غير صالحة.' });
          return;
        }

        const exists = await storage.hasUploadSession(payload.uploadId);
        if (!exists) {
          res.status(400).json({ error: 'جلسة رفع الملف غير موجودة.' });
          return;
        }

        await storage.saveChunk(payload.uploadId, chunkIndex, req.file.buffer);
        res.json({ ok: true, chunkIndex });
      } catch (chunkErr) {
        sendStorageError(res, chunkErr, 'تعذر حفظ جزء الملف.');
      }
    });
  });

  app.post('/api/uploads/complete', async (req, res) => {
    let uploadIdToClean: string | null = null;
    let storedNameToClean: string | null = null;
    try {
      if (!storage.isPersistentConfigured) {
        throw new StorageNotConfiguredError();
      }
      const { uploadToken, totalChunks, clientPageCount } = (req.body || {}) as {
        uploadToken?: string;
        totalChunks?: number;
        clientPageCount?: number;
      };
      const secret = await getSecret();
      const payload = uploadToken ? verifyToken(secret, uploadToken) : null;
      const totalNum = Number(totalChunks);

      if (
        !payload ||
        payload.kind !== 'chunk_upload' ||
        typeof payload.uploadId !== 'string' ||
        !/^[0-9a-f-]{36}$/i.test(payload.uploadId) ||
        !Number.isInteger(totalNum) ||
        totalNum < 1 ||
        totalNum > 500
      ) {
        res.status(400).json({ error: 'جلسة دمج الملف غير صالحة.' });
        return;
      }

      uploadIdToClean = payload.uploadId;
      const hasSession = await storage.hasUploadSession(payload.uploadId);
      if (!hasSession) {
        res.status(400).json({ error: 'أجزاء الملف غير موجودة.' });
        return;
      }

      const fileName = String(payload.fileName || 'document.pdf').slice(0, 180);
      const ext = path.extname(fileName).toLowerCase();
      const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
      const storedName = `${crypto.randomUUID()}${safeExt}`;
      const pricing = await storage.getPricing();
      const maxBytes = pricing.maxFileSizeMB * 1024 * 1024;

      const assembled = await storage.assembleChunks(
        payload.uploadId,
        totalNum,
        storedName,
        String(payload.mimeType || 'application/octet-stream'),
        maxBytes
      );
      uploadIdToClean = null;
      storedNameToClean = storedName;

      if (assembled.totalWritten <= 0 || assembled.totalWritten > maxBytes) {
        await storage.deleteUploadedFile(storedName);
        storedNameToClean = null;
        res.status(400).json({
          error: `الملف "${fileName}" يتجاوز الحد الأقصى المسموح (${pricing.maxFileSizeMB} ميغابايت).`,
        });
        return;
      }

      const detected = detectFileSignatureFromBuffer(assembled.headerBytes);
      if (!detected) {
        await storage.deleteUploadedFile(storedName);
        storedNameToClean = null;
        res.status(400).json({
          error: `تعذر التحقق من صيغة الملف "${fileName}". يسمح فقط بملفات PDF والصور المعتمدة.`,
        });
        return;
      }

      let pageCount = Math.max(1, Number(clientPageCount) || 1);
      if (detected === 'pdf') {
        try {
          if (assembled.fullBuffer && assembled.fullBuffer.length <= 45 * 1024 * 1024) {
            const doc = await PDFDocument.load(assembled.fullBuffer, {
              ignoreEncryption: true,
            });
            pageCount = Math.max(1, doc.getPageCount());
          } else if (assembled.diskPath && assembled.totalWritten <= 80 * 1024 * 1024) {
            const pdfBytes = fs.readFileSync(assembled.diskPath);
            const doc = await PDFDocument.load(pdfBytes, {
              ignoreEncryption: true,
            });
            pageCount = Math.max(1, doc.getPageCount());
          }
        } catch {
          pageCount = Math.max(1, Number(clientPageCount) || 1);
        }
      } else {
        pageCount = 1;
      }

      const fileMeta: UploadedOrderFile = {
        id: crypto.randomUUID(),
        originalName: fileName,
        storedName,
        mimeType: CANONICAL_MIME[detected],
        size: assembled.totalWritten,
        pageCount,
        isImage: detected !== 'pdf',
      };

      storedNameToClean = null;
      const fileToken = signToken(secret, { kind: 'staged_file', fileMeta }, 7200);
      res.json({ fileToken, file: fileMeta });
    } catch (err) {
      if (uploadIdToClean) {
        await storage.cleanupChunks(uploadIdToClean);
      }
      if (storedNameToClean) {
        await storage.deleteUploadedFile(storedNameToClean);
      }
      if (err instanceof Error && err.message === 'FILE_TOO_LARGE') {
        res.status(400).json({ error: 'حجم الملف يتجاوز الحد الأقصى المسموح.' });
        return;
      }
      if (err instanceof Error && (err.message === 'MISSING_PART' || err.message === 'MISSING_CHUNKS')) {
        res.status(400).json({ error: 'أجزاء الملف غير مكتملة، يرجى إعادة المحاولة.' });
        return;
      }
      sendStorageError(res, err, 'تعذر تجهيز الملف المرفوع.');
    }
  });

  // Submit print order
  app.post('/api/orders', (req, res) => {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    const isJsonBody = contentType.includes('application/json');

    const handleOrderSubmission = async (
      uploaded: Express.Multer.File[] | undefined
    ): Promise<void> => {
      const savedDirectNames: string[] = [];
      try {
        if (!storage.isPersistentConfigured) {
          throw new StorageNotConfiguredError();
        }

        if (req.body.website && String(req.body.website).trim() !== '') {
          cleanupTempFiles(uploaded);
          res.status(400).json({ error: 'تم رفض الطلب.' });
          return;
        }

        const humanOk = await verifyHumanChallenge(
          req.body.challengeToken,
          req.body.challengeAnswer,
          req.body.recaptchaToken
        );
        if (!humanOk) {
          cleanupTempFiles(uploaded);
          res.status(400).json({
            error: 'يرجى إتمام التحقق الأمني بشكل صحيح قبل إرسال الطلب.',
          });
          return;
        }

        const pricing = await storage.getPricing();
        const maxSingleBytes = pricing.maxFileSizeMB * 1024 * 1024;
        const maxTotalBytes = pricing.maxTotalOrderMB * 1024 * 1024;

        let totalSizeBytes = 0;
        const processedFiles: UploadedOrderFile[] = [];

        if (uploaded && uploaded.length > 0) {
          let clientPageCounts: number[] = [];
          try {
            if (req.body.clientPageCounts) {
              const parsedCounts = JSON.parse(String(req.body.clientPageCounts));
              if (Array.isArray(parsedCounts)) {
                clientPageCounts = parsedCounts.map((n) =>
                  Math.max(1, Number(n) || 1)
                );
              }
            }
          } catch {
            clientPageCounts = [];
          }

          for (let idx = 0; idx < uploaded.length; idx++) {
            const f = uploaded[idx];
            if (f.size > maxSingleBytes) {
              cleanupTempFiles(uploaded);
              for (const s of savedDirectNames) await storage.deleteUploadedFile(s);
              res.status(400).json({
                error: `الملف "${f.originalname}" يتجاوز الحد الأقصى المسموح (${pricing.maxFileSizeMB} ميغابايت).`,
              });
              return;
            }
            totalSizeBytes += f.size;
            if (totalSizeBytes > maxTotalBytes) {
              cleanupTempFiles(uploaded);
              for (const s of savedDirectNames) await storage.deleteUploadedFile(s);
              res.status(400).json({
                error: `الحجم الإجمالي للطلب يتجاوز الحد الأقصى (${pricing.maxTotalOrderMB} ميغابايت).`,
              });
              return;
            }

            const detected = detectFileSignatureFromPath(f.path);
            if (!detected) {
              cleanupTempFiles(uploaded);
              for (const s of savedDirectNames) await storage.deleteUploadedFile(s);
              res.status(400).json({
                error: `تعذر التحقق من صيغة الملف "${f.originalname}". يسمح فقط بملفات PDF والصور المعتمدة (JPG, PNG, WEBP, TIFF).`,
              });
              return;
            }

            let pageCount = 1;
            if (detected === 'pdf') {
              try {
                const pdfBytes = fs.readFileSync(f.path);
                const doc = await PDFDocument.load(pdfBytes, {
                  ignoreEncryption: true,
                });
                pageCount = Math.max(1, doc.getPageCount());
              } catch {
                pageCount = clientPageCounts[idx] || 1;
              }
            }

            const canonicalMime = CANONICAL_MIME[detected];
            await storage.saveUploadedFromTempPath(f.path, f.filename, canonicalMime);
            savedDirectNames.push(f.filename);

            processedFiles.push({
              id: crypto.randomUUID(),
              originalName: Buffer.from(f.originalname, 'latin1')
                .toString('utf8')
                .slice(0, 180),
              storedName: f.filename,
              mimeType: canonicalMime,
              size: f.size,
              pageCount,
              isImage: detected !== 'pdf',
            });
          }
        }

        // Staged chunk-uploaded files
        const rawStagedTokens = req.body.stagedFileTokens;
        let stagedTokens: string[] = [];
        if (Array.isArray(rawStagedTokens)) {
          stagedTokens = rawStagedTokens.map(String);
        } else if (typeof rawStagedTokens === 'string' && rawStagedTokens.trim()) {
          try {
            const parsed = JSON.parse(rawStagedTokens);
            if (Array.isArray(parsed)) stagedTokens = parsed.map(String);
          } catch {
            stagedTokens = [];
          }
        }

        const secret = await getSecret();
        for (const tok of stagedTokens) {
          const payload = verifyToken(secret, tok);
          if (!payload || payload.kind !== 'staged_file' || !payload.fileMeta) {
            cleanupTempFiles(uploaded);
            res.status(400).json({
              error: 'أحد الملفات المرفوعة غير صالح أو منتهي الصلاحية.',
            });
            return;
          }
          const meta = payload.fileMeta as UploadedOrderFile;
          const exists = await storage.uploadedFileExists(meta.storedName);
          if (!exists) {
            cleanupTempFiles(uploaded);
            res
              .status(400)
              .json({ error: 'تعذر العثور على أحد الملفات المرفوعة.' });
            return;
          }
          totalSizeBytes += meta.size;
          if (totalSizeBytes > maxTotalBytes) {
            cleanupTempFiles(uploaded);
            res.status(400).json({
              error: `الحجم الإجمالي للطلب يتجاوز الحد الأقصى (${pricing.maxTotalOrderMB} ميغابايت).`,
            });
            return;
          }
          processedFiles.push(meta);
        }

        if (processedFiles.length === 0) {
          res
            .status(400)
            .json({ error: 'يرجى إرفاق ملف واحد على الأقل للطباعة.' });
          return;
        }

        let specsRaw: Partial<OrderSpecifications>;
        let customerRaw: { fullName?: string; phone?: string; email?: string };
        try {
          specsRaw =
            typeof req.body.specs === 'object' && req.body.specs !== null
              ? (req.body.specs as Partial<OrderSpecifications>)
              : (JSON.parse(
                  String(req.body.specs || '{}')
                ) as Partial<OrderSpecifications>);
          customerRaw =
            typeof req.body.customer === 'object' && req.body.customer !== null
              ? (req.body.customer as {
                  fullName?: string;
                  phone?: string;
                  email?: string;
                })
              : (JSON.parse(String(req.body.customer || '{}')) as {
                  fullName?: string;
                  phone?: string;
                  email?: string;
                });
        } catch {
          cleanupTempFiles(uploaded);
          res.status(400).json({ error: 'بيانات الطلب غير صالحة.' });
          return;
        }

        const fullName = String(customerRaw.fullName || '').trim();
        const phone = String(customerRaw.phone || '').trim();
        const email = String(customerRaw.email || '').trim();

        if (fullName.length < 2) {
          cleanupTempFiles(uploaded);
          res.status(400).json({ error: 'الاسم الكامل مطلوب.' });
          return;
        }

        const cleanPhone = phone.replace(/[\s()-]/g, '');
        if (!/^(\+?964|0)?7[3-9]\d{8}$|^\+?\d{9,15}$/.test(cleanPhone)) {
          cleanupTempFiles(uploaded);
          res.status(400).json({ error: 'رقم الهاتف غير صالح.' });
          return;
        }

        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          cleanupTempFiles(uploaded);
          res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صحيحة.' });
          return;
        }

        const validServices = new Set<ServiceType>([
          'notes',
          'books',
          'thesis',
          'covers',
          'posters',
          'flyers',
          'cards',
          'photos',
          'institutional',
          'other',
        ]);
        const validPaperTypes = new Set<PaperType>([
          'regular_80g',
          'photo_glossy',
          'photo_matte',
          'cardstock',
          'couche',
          'other',
        ]);
        const validSizes = new Set<PaperSize>([
          'A5',
          'A4',
          'A3',
          'A2',
          'A1',
          'A0',
          'custom',
        ]);
        const validBindings = new Set<BindingType>([
          'none',
          'staple',
          'wire',
          'thermal',
          'hardcover',
          'lamination',
        ]);

        const specs: OrderSpecifications = {
          serviceType: validServices.has(specsRaw.serviceType as ServiceType)
            ? (specsRaw.serviceType as ServiceType)
            : 'notes',
          paperType: validPaperTypes.has(specsRaw.paperType as PaperType)
            ? (specsRaw.paperType as PaperType)
            : 'regular_80g',
          paperSize: validSizes.has(specsRaw.paperSize as PaperSize)
            ? (specsRaw.paperSize as PaperSize)
            : 'A4',
          customDimensions: specsRaw.customDimensions
            ? String(specsRaw.customDimensions).slice(0, 60)
            : undefined,
          printColor: (specsRaw.printColor === 'color'
            ? 'color'
            : 'bw') as PrintColor,
          printSides: (specsRaw.printSides === 'double'
            ? 'double'
            : 'single') as PrintSides,
          copies: Math.min(1000, Math.max(1, Number(specsRaw.copies) || 1)),
          binding: validBindings.has(specsRaw.binding as BindingType)
            ? (specsRaw.binding as BindingType)
            : 'none',
          notes: specsRaw.notes ? String(specsRaw.notes).slice(0, 1000) : '',
          deliveryDate: String(specsRaw.deliveryDate || '').slice(0, 30),
          deliveryMethod: (specsRaw.deliveryMethod === 'delivery'
            ? 'delivery'
            : 'pickup') as DeliveryMethod,
          deliveryAddress: specsRaw.deliveryAddress
            ? String(specsRaw.deliveryAddress).slice(0, 200)
            : undefined,
        };

        const totalPages = processedFiles.reduce((acc, f) => acc + f.pageCount, 0);
        const estimatedPriceIQD = calculateEstimatedPriceIQD(
          totalPages,
          specs,
          pricing
        );

        const orderNumber = `QUP-${new Date().getFullYear().toString().slice(-2)}${String(
          crypto.randomInt(10000, 99999)
        )}`;
        const orderId = crypto.randomUUID();

        const emailStatus = await sendNotificationEmail(
          'order',
          `طلب طباعة جديد #${orderNumber} - ${fullName}`,
          `
          <div dir="rtl" style="font-family: Tahoma, Arial, sans-serif; line-height: 1.7;">
            <h2 style="color: #0E3263;">طلب طباعة جديد - مطبعة جامعة القادسية</h2>
            <p><strong>رقم الطلب:</strong> ${escapeHtml(orderNumber)}</p>
            <p><strong>العميل:</strong> ${escapeHtml(fullName)}</p>
            <p><strong>الهاتف:</strong> ${escapeHtml(phone)}</p>
            <p><strong>الخدمة:</strong> ${escapeHtml(specs.serviceType)} | <strong>النسخ:</strong> ${specs.copies} | <strong>الصفحات:</strong> ${totalPages}</p>
            <p><strong>التكلفة التقديرية:</strong> ${estimatedPriceIQD.toLocaleString()} د.ع</p>
            <p><strong>ملاحظات:</strong> ${escapeHtml(specs.notes || 'لا توجد')}</p>
          </div>
          `,
          orderNumber
        );

        const newOrder: PrintOrder = {
          id: orderId,
          orderNumber,
          createdAt: new Date().toISOString(),
          status: 'new',
          files: processedFiles,
          totalPages,
          totalSizeBytes,
          specs,
          customer: {
            fullName,
            phone,
            email: email || undefined,
          },
          estimatedPriceIQD,
          emailNotificationStatus: emailStatus,
        };

        await storage.addOrder(newOrder);
        res.status(201).json({ order: newOrder });
      } catch (err) {
        cleanupTempFiles(uploaded);
        for (const s of savedDirectNames) {
          await storage.deleteUploadedFile(s);
        }
        sendStorageError(res, err, 'حدث خطأ غير متوقع أثناء حفظ الطلب.');
      }
    };

    if (isJsonBody) {
      void handleOrderSubmission(undefined);
      return;
    }

    uploadMiddleware.array('files', 25)(req, res, (uploadErr: unknown) => {
      const uploaded = req.files as Express.Multer.File[] | undefined;
      if (uploadErr) {
        cleanupTempFiles(uploaded);
        const msg =
          uploadErr instanceof Error
            ? uploadErr.message
            : 'حدث خطأ أثناء رفع الملفات.';
        res.status(400).json({ error: msg });
        return;
      }
      void handleOrderSubmission(uploaded);
    });
  });

  // Contact form
  app.post('/api/contact', async (req, res) => {
    try {
      if (!storage.isPersistentConfigured) {
        throw new StorageNotConfiguredError();
      }
      const {
        name,
        phone,
        message,
        website,
        challengeToken,
        challengeAnswer,
        recaptchaToken,
      } = req.body as Record<string, string | undefined>;

      if (website && website.trim() !== '') {
        res.status(400).json({ error: 'تم رفض الرسالة.' });
        return;
      }

      const humanOk = await verifyHumanChallenge(
        challengeToken,
        challengeAnswer,
        recaptchaToken
      );
      if (!humanOk) {
        res.status(400).json({ error: 'يرجى إتمام التحقق الأمني بشكل صحيح.' });
        return;
      }

      const cleanName = String(name || '').trim();
      const cleanPhone = String(phone || '').trim();
      const cleanMessage = String(message || '').trim();

      if (
        cleanName.length < 2 ||
        cleanPhone.length < 7 ||
        cleanMessage.length < 4
      ) {
        res.status(400).json({ error: 'يرجى ملء جميع الحقول بشكل صحيح.' });
        return;
      }

      const msgId = crypto.randomUUID();
      const emailStatus = await sendNotificationEmail(
        'contact',
        `رسالة تواصل جديدة من ${cleanName}`,
        `
        <div dir="rtl" style="font-family: Tahoma, Arial, sans-serif; line-height: 1.7;">
          <h2 style="color: #0E3263;">رسالة جديدة من نموذج تواصل معنا</h2>
          <p><strong>الاسم:</strong> ${escapeHtml(cleanName)}</p>
          <p><strong>رقم الهاتف:</strong> ${escapeHtml(cleanPhone)}</p>
          <p><strong>الرسالة:</strong></p>
          <p>${escapeHtml(cleanMessage)}</p>
        </div>
        `,
        msgId
      );

      const entry: ContactMessage = {
        id: msgId,
        createdAt: new Date().toISOString(),
        name: cleanName.slice(0, 120),
        phone: cleanPhone.slice(0, 40),
        message: cleanMessage.slice(0, 2000),
        emailNotificationStatus: emailStatus,
      };
      await storage.addMessage(entry);

      res.status(201).json({ ok: true, id: msgId });
    } catch (err) {
      sendStorageError(
        res,
        err,
        'تعذر إرسال الرسالة، يرجى المحاولة لاحقاً.'
      );
    }
  });

  // Admin auth status
  app.get('/api/admin/auth-status', async (_req, res) => {
    try {
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      if (envPasscode) {
        res.json({
          configured: true,
          needsSetup: false,
          mode: 'env',
          storageMode: storage.mode,
          persistent: storage.isPersistentConfigured,
        });
        return;
      }
      const admin = await storage.getAdminRecord();
      const claimed = Boolean(admin.passwordHash);
      res.json({
        configured: claimed,
        needsSetup: !claimed,
        mode: 'claimed',
        storageMode: storage.mode,
        persistent: storage.isPersistentConfigured,
      });
    } catch (err) {
      sendStorageError(res, err, 'تعذر التحقق من حالة الإدارة.');
    }
  });

  // One-time admin password bootstrap
  app.post('/api/admin/setup', async (req, res) => {
    try {
      if (!storage.isPersistentConfigured) {
        throw new StorageNotConfiguredError();
      }
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      if (envPasscode) {
        res.status(403).json({
          error: 'كلمة مرور الإدارة محددة مسبقاً في إعدادات الخادم.',
        });
        return;
      }
      const existing = await storage.getAdminRecord();
      if (existing.passwordHash) {
        res.status(403).json({ error: 'تم إعداد حساب الإدارة مسبقاً.' });
        return;
      }

      const passcode = String(
        (req.body as { passcode?: string }).passcode || ''
      ).trim();
      if (passcode.length < 8) {
        res
          .status(400)
          .json({ error: 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.' });
        return;
      }

      const updated: AdminRecord = {
        ...existing,
        passwordHash: hashPasswordScrypt(passcode),
        claimedAt: new Date().toISOString(),
      };
      await storage.saveAdminRecord(updated);

      const secret = await getSecret();
      const token = signToken(secret, { role: 'admin' }, 12 * 3600);
      res.json({ token });
    } catch (err) {
      sendStorageError(res, err, 'تعذر إعداد حساب الإدارة.');
    }
  });

  // Admin login
  app.post('/api/admin/login', async (req, res) => {
    try {
      const passcode = String(
        (req.body as { passcode?: string }).passcode || ''
      );
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();
      const secret = await getSecret();

      if (envPasscode) {
        if (!verifyEnvPasscode(passcode, envPasscode)) {
          res.status(401).json({ error: 'كلمة المرور غير صحيحة.' });
          return;
        }
        const token = signToken(secret, { role: 'admin' }, 12 * 3600);
        res.json({ token });
        return;
      }

      if (!storage.isPersistentConfigured) {
        throw new StorageNotConfiguredError();
      }

      const admin = await storage.getAdminRecord();
      if (!admin.passwordHash) {
        res
          .status(400)
          .json({ error: 'يرجى إتمام إعداد كلمة مرور الإدارة أولاً.' });
        return;
      }
      if (!verifyPasswordScrypt(passcode, admin.passwordHash)) {
        res.status(401).json({ error: 'كلمة المرور غير صحيحة.' });
        return;
      }

      const token = signToken(secret, { role: 'admin' }, 12 * 3600);
      res.json({ token });
    } catch (err) {
      sendStorageError(res, err, 'تعذر تسجيل الدخول.');
    }
  });

  // Protected Admin routes
  app.get('/api/admin/orders', requireAdminAuth, async (_req, res) => {
    try {
      const orders = await storage.listOrders();
      res.json({ orders });
    } catch (err) {
      sendStorageError(res, err, 'تعذر تحميل الطلبات.');
    }
  });

  app.patch(
    '/api/admin/orders/:id/status',
    requireAdminAuth,
    async (req, res) => {
      try {
        const id = String(req.params.id || '');
        const { status } = req.body as { status?: OrderStatus };
        const allowed: OrderStatus[] = ['new', 'printing', 'ready', 'delivered'];
        if (!status || !allowed.includes(status)) {
          res.status(400).json({ error: 'حالة الطلب غير صالحة.' });
          return;
        }
        const updated = await storage.updateOrderStatus(id, status);
        if (!updated) {
          res.status(404).json({ error: 'الطلب غير موجود.' });
          return;
        }
        res.json({ order: updated });
      } catch (err) {
        sendStorageError(res, err, 'تعذر تحديث حالة الطلب.');
      }
    }
  );

  app.get(
    '/api/admin/orders/:orderId/files/:fileId',
    requireAdminAuth,
    async (req, res) => {
      try {
        const orderId = String(req.params.orderId || '');
        const fileId = String(req.params.fileId || '');
        const download = req.query.download === '1';

        const order = await storage.getOrderById(orderId);
        if (!order) {
          res.status(404).json({ error: 'الطلب غير موجود.' });
          return;
        }
        const fileMeta = order.files.find((f) => f.id === fileId);
        if (!fileMeta) {
          res.status(404).json({ error: 'الملف غير موجود.' });
          return;
        }

        const streamed = await storage.streamUploadedFile(
          fileMeta.storedName,
          fileMeta.mimeType,
          fileMeta.originalName,
          download,
          res
        );
        if (!streamed) {
          res.status(404).json({ error: 'الملف غير متوفر على الخادم.' });
        }
      } catch (err) {
        sendStorageError(res, err, 'تعذر تحميل الملف.');
      }
    }
  );

  app.put('/api/admin/pricing', requireAdminAuth, async (req, res) => {
    try {
      const current = await storage.getPricing();
      const body = req.body as Partial<PricingConfig>;
      const updated: PricingConfig = {
        ...current,
        bwPerPageIQD: Math.max(
          0,
          Number(body.bwPerPageIQD ?? current.bwPerPageIQD)
        ),
        colorPerPageIQD: Math.max(
          0,
          Number(body.colorPerPageIQD ?? current.colorPerPageIQD)
        ),
        doubleSidedDiscountPercent: Math.min(
          80,
          Math.max(
            0,
            Number(
              body.doubleSidedDiscountPercent ??
                current.doubleSidedDiscountPercent
            )
          )
        ),
        campusDeliveryFeeIQD: Math.max(
          0,
          Number(body.campusDeliveryFeeIQD ?? current.campusDeliveryFeeIQD)
        ),
        maxFileSizeMB: Math.min(
          500,
          Math.max(10, Number(body.maxFileSizeMB ?? current.maxFileSizeMB))
        ),
        maxTotalOrderMB: Math.min(
          2000,
          Math.max(50, Number(body.maxTotalOrderMB ?? current.maxTotalOrderMB))
        ),
        paperTypeExtraPerPageIQD: {
          ...current.paperTypeExtraPerPageIQD,
          ...(body.paperTypeExtraPerPageIQD || {}),
        },
        paperSizeMultiplier: {
          ...current.paperSizeMultiplier,
          ...(body.paperSizeMultiplier || {}),
        },
        bindingFeeIQD: {
          ...current.bindingFeeIQD,
          ...(body.bindingFeeIQD || {}),
        },
      };
      await storage.savePricing(updated);
      res.json(updated);
    } catch (err) {
      sendStorageError(res, err, 'تعذر حفظ جدول الأسعار.');
    }
  });

  app.get('/api/admin/overview', requireAdminAuth, async (_req, res) => {
    try {
      const [messages, notifications] = await Promise.all([
        storage.listMessages(),
        storage.listNotifications(),
      ]);
      res.json({ messages, notifications });
    } catch (err) {
      sendStorageError(res, err, 'تعذر تحميل الرسائل.');
    }
  });

  app.post('/api/admin/logo', requireAdminAuth, (req, res) => {
    logoUploadMiddleware.single('logo')(req, res, async (err: unknown) => {
      try {
        if (err || !req.file) {
          res.status(400).json({
            error: 'يرجى اختيار صورة شعار صالحة (PNG, JPG, WEBP).',
          });
          return;
        }
        const sig = detectFileSignatureFromBuffer(req.file.buffer);
        if (sig !== 'png' && sig !== 'jpeg' && sig !== 'webp') {
          res.status(400).json({ error: 'صيغة الشعار غير مدعومة.' });
          return;
        }
        const ext = sig === 'png' ? '.png' : sig === 'webp' ? '.webp' : '.jpg';
        const filename = `press-logo-${Date.now()}${ext}`;
        const mime = CANONICAL_MIME[sig];

        const admin = await storage.getAdminRecord();
        if (admin.customLogoFilename) {
          await storage.deleteLogo(admin.customLogoFilename);
        }

        await storage.saveLogo(filename, mime, req.file.buffer);
        const updated: AdminRecord = {
          passwordHash: admin.passwordHash || '',
          claimedAt: admin.claimedAt || new Date().toISOString(),
          customLogoFilename: filename,
          customLogoMime: mime,
        };
        await storage.saveAdminRecord(updated);
        res.json({ ok: true, logoUrl: `/api/logo?t=${Date.now()}` });
      } catch (logoErr) {
        sendStorageError(res, logoErr, 'تعذر رفع الشعار.');
      }
    });
  });

  if (options?.attachApiNotFound !== false) {
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'نقطة الاتصال غير موجودة.' });
    });
  }

  app.use(
    (
      err: unknown,
      req: Request,
      res: Response,
      next: NextFunction
    ): void => {
      if (req.path.startsWith('/api')) {
        console.error('Unhandled API error:', err);
        res.status(500).json({ error: 'حدث خطأ داخلي في الخادم.' });
        return;
      }
      next(err);
    }
  );

  return app;
}
