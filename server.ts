import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import nodemailer from 'nodemailer';
import { PDFDocument } from 'pdf-lib';
import {
  DEFAULT_PRICING,
  calculateEstimatedPriceIQD,
  type BindingType,
  type ContactMessage,
  type DeliveryMethod,
  type NotificationLog,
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
} from './src/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const PRESS_EMAIL = 'alqadidiyaprit@gmail.com';

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const UPLOADS_DIR = path.resolve(ROOT_DIR, 'uploads');
const CHUNK_TMP_DIR = path.resolve(UPLOADS_DIR, '_chunks');
const LOGO_DIR = path.resolve(DATA_DIR, 'logo');

for (const dir of [DATA_DIR, UPLOADS_DIR, CHUNK_TMP_DIR, LOGO_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const PRICING_FILE = path.join(DATA_DIR, 'pricing.json');
const MESSAGES_FILE = path.join(DATA_DIR, 'messages.json');
const NOTIFICATIONS_FILE = path.join(DATA_DIR, 'notifications.json');
const ADMIN_FILE = path.join(DATA_DIR, 'admin.json');
const SESSION_SECRET_FILE = path.join(DATA_DIR, '.session-secret');

function loadOrCreateSessionSecret(): string {
  const fromEnv = process.env.SESSION_SECRET?.trim();
  if (fromEnv) return fromEnv;
  try {
    if (fs.existsSync(SESSION_SECRET_FILE)) {
      const existing = fs.readFileSync(SESSION_SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SESSION_SECRET_FILE, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = loadOrCreateSessionSecret();

interface AdminRecord {
  passwordHash: string;
  claimedAt: string;
  customLogoFilename?: string;
  customLogoMime?: string;
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath: string, data: unknown): void {
  const tempPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

function getPricing(): PricingConfig {
  const saved = readJsonFile<Partial<PricingConfig>>(PRICING_FILE, {});
  return {
    ...DEFAULT_PRICING,
    ...saved,
    paperTypeExtraPerPageIQD: {
      ...DEFAULT_PRICING.paperTypeExtraPerPageIQD,
      ...(saved.paperTypeExtraPerPageIQD || {}),
    },
    paperSizeMultiplier: {
      ...DEFAULT_PRICING.paperSizeMultiplier,
      ...(saved.paperSizeMultiplier || {}),
    },
    bindingFeeIQD: {
      ...DEFAULT_PRICING.bindingFeeIQD,
      ...(saved.bindingFeeIQD || {}),
    },
  };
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

function signToken(payload: Record<string, unknown>, ttlSeconds: number): string {
  const data = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Record<string, unknown>;
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول للوصول إلى لوحة الإدارة.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'admin') {
    res.status(401).json({ error: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.' });
    return;
  }
  next();
}

function detectFileSignature(
  filePath: string
): 'pdf' | 'jpeg' | 'png' | 'webp' | 'tiff' | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    if (bytesRead < 4) return null;

    // PDF: %PDF-
    if (
      buf[0] === 0x25 &&
      buf[1] === 0x50 &&
      buf[2] === 0x44 &&
      buf[3] === 0x46 &&
      buf[4] === 0x2d
    ) {
      return 'pdf';
    }
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return 'jpeg';
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      return 'png';
    }
    // WEBP: RIFF....WEBP
    if (
      bytesRead >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'webp';
    }
    // TIFF: II*\0 or MM\0*
    if (
      (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
      (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)
    ) {
      return 'tiff';
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
  }
}

async function sendNotificationEmail(
  type: 'order' | 'contact',
  subject: string,
  htmlBody: string,
  referenceId: string
): Promise<'sent' | 'logged'> {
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

  const logs = readJsonFile<NotificationLog[]>(NOTIFICATIONS_FILE, []);
  logs.unshift({
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    type,
    recipient: PRESS_EMAIL,
    subject,
    status,
    referenceId,
  });
  writeJsonFile(NOTIFICATIONS_FILE, logs.slice(0, 200));
  return status;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function verifyHumanChallenge(
  challengeToken: string | undefined,
  challengeAnswer: string | undefined,
  recaptchaToken: string | undefined
): Promise<boolean> {
  const recaptchaSecret = process.env.RECAPTCHA_SECRET_KEY?.trim();
  if (recaptchaSecret && recaptchaToken) {
    try {
      const params = new URLSearchParams({
        secret: recaptchaSecret,
        response: recaptchaToken,
      });
      const resp = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });
      const data = (await resp.json()) as { success?: boolean };
      if (data.success) return true;
    } catch {
      return false;
    }
  }

  if (!challengeToken) return false;
  const payload = verifyToken(challengeToken);
  if (!payload) return false;
  if (payload.kind === 'form_guard') return true;
  if (payload.kind === 'captcha' && challengeAnswer) {
    return String(payload.expected) === String(challengeAnswer).trim();
  }
  return false;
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

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const uploadMiddleware = multer({
  storage: uploadStorage,
  limits: {
    fileSize: 150 * 1024 * 1024, // dynamic pricing check runs immediately after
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
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, LOGO_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) ? ext : '.png';
      cb(null, `press-logo-${Date.now()}${safeExt}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

const chunkUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 1 },
});

function cleanupFiles(files: Express.Multer.File[] | undefined): void {
  if (!files) return;
  for (const f of files) {
    try {
      const resolved = path.resolve(f.path);
      if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    } catch {
      // ignore cleanup error
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Health & public pricing
  app.get('/api/pricing', (_req, res) => {
    res.json(getPricing());
  });

  // Anti-spam verification token (seamless for customers)
  app.get('/api/security/challenge', (_req, res) => {
    const token = signToken({ kind: 'form_guard', issuedAt: Date.now() }, 86400);
    res.json({
      token,
      recaptchaSiteKey: process.env.VITE_RECAPTCHA_SITE_KEY || null,
    });
  });

  // Custom uploaded logo endpoint
  app.get('/api/logo', (_req, res) => {
    const admin = readJsonFile<Partial<AdminRecord>>(ADMIN_FILE, {});
    if (!admin.customLogoFilename) {
      res.status(404).json({ error: 'No custom logo' });
      return;
    }
    const resolved = path.resolve(LOGO_DIR, admin.customLogoFilename);
    if (!resolved.startsWith(LOGO_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Logo not found' });
      return;
    }
    res.setHeader('Content-Type', admin.customLogoMime || 'image/png');
    res.sendFile(resolved);
  });

  // Chunked file upload endpoints (bypasses 32MB proxy limit for large PDFs/images)
  app.post('/api/uploads/init', async (req, res) => {
    try {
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
        res.status(400).json({ error: 'انتهت جلسة التحقق الأمني، يرجى إعادة المحاولة.' });
        return;
      }

      const cleanName = String(fileName || 'document.pdf').slice(0, 180);
      const ext = path.extname(cleanName).toLowerCase();
      const mime = String(mimeType || '').toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext) || (mime && !ALLOWED_MIMES.has(mime))) {
        res.status(400).json({
          error: 'نوع الملف غير مسموح. يسمح فقط بملفات PDF والصور المعتمدة (JPG, PNG, WEBP, TIFF).',
        });
        return;
      }

      const pricing = getPricing();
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
      const dir = path.resolve(CHUNK_TMP_DIR, uploadId);
      if (!dir.startsWith(CHUNK_TMP_DIR + path.sep)) {
        res.status(400).json({ error: 'معرف رفع غير صالح.' });
        return;
      }
      fs.mkdirSync(dir, { recursive: true });

      const uploadToken = signToken(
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
      console.error('Upload init error:', err);
      res.status(500).json({ error: 'تعذر بدء رفع الملف.' });
    }
  });

  app.post('/api/uploads/chunk', (req, res) => {
    chunkUploadMiddleware.single('chunk')(req, res, (err: unknown) => {
      if (err || !req.file) {
        res.status(400).json({ error: 'تعذر استقبال جزء من الملف.' });
        return;
      }
      try {
        const uploadToken = String(req.body.uploadToken || '');
        const chunkIndex = Number(req.body.chunkIndex);
        const totalChunks = Number(req.body.totalChunks);
        const payload = verifyToken(uploadToken);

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

        const chunkDir = path.resolve(CHUNK_TMP_DIR, payload.uploadId);
        if (!chunkDir.startsWith(CHUNK_TMP_DIR + path.sep) || !fs.existsSync(chunkDir)) {
          res.status(400).json({ error: 'جلسة رفع الملف غير موجودة.' });
          return;
        }

        const partPath = path.resolve(chunkDir, `${chunkIndex}.part`);
        if (!partPath.startsWith(chunkDir + path.sep)) {
          res.status(400).json({ error: 'مسار غير صالح.' });
          return;
        }
        fs.writeFileSync(partPath, req.file.buffer);
        res.json({ ok: true, chunkIndex });
      } catch (chunkErr) {
        console.error('Chunk save error:', chunkErr);
        res.status(500).json({ error: 'تعذر حفظ جزء الملف.' });
      }
    });
  });

  app.post('/api/uploads/complete', async (req, res) => {
    let chunkDirToClean: string | null = null;
    let finalFileToClean: string | null = null;
    try {
      const { uploadToken, totalChunks, clientPageCount } = (req.body || {}) as {
        uploadToken?: string;
        totalChunks?: number;
        clientPageCount?: number;
      };
      const payload = uploadToken ? verifyToken(uploadToken) : null;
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

      const chunkDir = path.resolve(CHUNK_TMP_DIR, payload.uploadId);
      if (!chunkDir.startsWith(CHUNK_TMP_DIR + path.sep) || !fs.existsSync(chunkDir)) {
        res.status(400).json({ error: 'أجزاء الملف غير موجودة.' });
        return;
      }
      chunkDirToClean = chunkDir;

      const fileName = String(payload.fileName || 'document.pdf').slice(0, 180);
      const ext = path.extname(fileName).toLowerCase();
      const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
      const storedName = `${crypto.randomUUID()}${safeExt}`;
      const finalPath = path.resolve(UPLOADS_DIR, storedName);
      if (!finalPath.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'مسار الحفظ غير صالح.' });
        return;
      }
      finalFileToClean = finalPath;

      const fd = fs.openSync(finalPath, 'w');
      let totalWritten = 0;
      try {
        for (let i = 0; i < totalNum; i++) {
          const partPath = path.resolve(chunkDir, `${i}.part`);
          if (!partPath.startsWith(chunkDir + path.sep) || !fs.existsSync(partPath)) {
            throw new Error('MISSING_PART');
          }
          const buf = fs.readFileSync(partPath);
          totalWritten += buf.length;
          fs.writeSync(fd, buf);
        }
      } finally {
        fs.closeSync(fd);
      }

      fs.rmSync(chunkDir, { recursive: true, force: true });
      chunkDirToClean = null;

      const pricing = getPricing();
      if (totalWritten <= 0 || totalWritten > pricing.maxFileSizeMB * 1024 * 1024) {
        fs.unlinkSync(finalPath);
        finalFileToClean = null;
        res.status(400).json({
          error: `الملف "${fileName}" يتجاوز الحد الأقصى المسموح (${pricing.maxFileSizeMB} ميغابايت).`,
        });
        return;
      }

      const detected = detectFileSignature(finalPath);
      if (!detected) {
        fs.unlinkSync(finalPath);
        finalFileToClean = null;
        res.status(400).json({
          error: `تعذر التحقق من صيغة الملف "${fileName}". يسمح فقط بملفات PDF والصور المعتمدة.`,
        });
        return;
      }

      let pageCount = Math.max(1, Number(clientPageCount) || 1);
      if (detected === 'pdf') {
        try {
          const pdfBytes = fs.readFileSync(finalPath);
          const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
          pageCount = Math.max(1, doc.getPageCount());
        } catch {
          // Valid %PDF- signature already confirmed; keep clientPageCount fallback
          pageCount = Math.max(1, Number(clientPageCount) || 1);
        }
      } else {
        pageCount = 1;
      }

      const canonicalMimeMap: Record<'pdf' | 'jpeg' | 'png' | 'webp' | 'tiff', string> = {
        pdf: 'application/pdf',
        jpeg: 'image/jpeg',
        png: 'image/png',
        webp: 'image/webp',
        tiff: 'image/tiff',
      };

      const fileMeta: UploadedOrderFile = {
        id: crypto.randomUUID(),
        originalName: fileName,
        storedName,
        mimeType: canonicalMimeMap[detected],
        size: totalWritten,
        pageCount,
        isImage: detected !== 'pdf',
      };

      finalFileToClean = null;
      const fileToken = signToken({ kind: 'staged_file', fileMeta }, 7200);
      res.json({ fileToken, file: fileMeta });
    } catch (err) {
      if (chunkDirToClean) {
        try {
          fs.rmSync(chunkDirToClean, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
      if (finalFileToClean && fs.existsSync(finalFileToClean)) {
        try {
          fs.unlinkSync(finalFileToClean);
        } catch {
          // ignore
        }
      }
      console.error('Upload complete error:', err);
      res.status(500).json({ error: 'تعذر تجهيز الملف المرفوع.' });
    }
  });

  // Submit print order (supports both multipart/form-data and JSON with stagedFileTokens)
  app.post('/api/orders', (req, res) => {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    const isJsonBody = contentType.includes('application/json');

    const handleOrderSubmission = async (
      uploaded: Express.Multer.File[] | undefined
    ): Promise<void> => {
      try {
        // Honeypot check
        if (req.body.website && String(req.body.website).trim() !== '') {
          cleanupFiles(uploaded);
          res.status(400).json({ error: 'تم رفض الطلب.' });
          return;
        }

        const humanOk = await verifyHumanChallenge(
          req.body.challengeToken,
          req.body.challengeAnswer,
          req.body.recaptchaToken
        );
        if (!humanOk) {
          cleanupFiles(uploaded);
          res.status(400).json({
            error: 'يرجى إتمام التحقق الأمني بشكل صحيح قبل إرسال الطلب.',
          });
          return;
        }

        const pricing = getPricing();
        const maxSingleBytes = pricing.maxFileSizeMB * 1024 * 1024;
        const maxTotalBytes = pricing.maxTotalOrderMB * 1024 * 1024;

        let totalSizeBytes = 0;
        const processedFiles: UploadedOrderFile[] = [];

        // 1. Direct multipart files (if any)
        if (uploaded && uploaded.length > 0) {
          let clientPageCounts: number[] = [];
          try {
            if (req.body.clientPageCounts) {
              const parsedCounts = JSON.parse(String(req.body.clientPageCounts));
              if (Array.isArray(parsedCounts)) {
                clientPageCounts = parsedCounts.map((n) => Math.max(1, Number(n) || 1));
              }
            }
          } catch {
            clientPageCounts = [];
          }

          for (let idx = 0; idx < uploaded.length; idx++) {
            const f = uploaded[idx];
            if (f.size > maxSingleBytes) {
              cleanupFiles(uploaded);
              res.status(400).json({
                error: `الملف "${f.originalname}" يتجاوز الحد الأقصى المسموح (${pricing.maxFileSizeMB} ميغابايت).`,
              });
              return;
            }
            totalSizeBytes += f.size;
            if (totalSizeBytes > maxTotalBytes) {
              cleanupFiles(uploaded);
              res.status(400).json({
                error: `الحجم الإجمالي للطلب يتجاوز الحد الأقصى (${pricing.maxTotalOrderMB} ميغابايت).`,
              });
              return;
            }

            const detected = detectFileSignature(f.path);
            if (!detected) {
              cleanupFiles(uploaded);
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
                // Valid %PDF- magic header confirmed; use client page count fallback if pdf-lib fails on quirky PDF streams
                pageCount = clientPageCounts[idx] || 1;
              }
            }

            const canonicalMimeMap: Record<'pdf' | 'jpeg' | 'png' | 'webp' | 'tiff', string> = {
              pdf: 'application/pdf',
              jpeg: 'image/jpeg',
              png: 'image/png',
              webp: 'image/webp',
              tiff: 'image/tiff',
            };

            processedFiles.push({
              id: crypto.randomUUID(),
              originalName: Buffer.from(f.originalname, 'latin1')
                .toString('utf8')
                .slice(0, 180),
              storedName: f.filename,
              mimeType: canonicalMimeMap[detected],
              size: f.size,
              pageCount,
              isImage: detected !== 'pdf',
            });
          }
        }

        // 2. Staged chunk-uploaded files (if any)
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

        for (const tok of stagedTokens) {
          const payload = verifyToken(tok);
          if (!payload || payload.kind !== 'staged_file' || !payload.fileMeta) {
            cleanupFiles(uploaded);
            res.status(400).json({ error: 'أحد الملفات المرفوعة غير صالح أو منتهي الصلاحية.' });
            return;
          }
          const meta = payload.fileMeta as UploadedOrderFile;
          const resolved = path.resolve(UPLOADS_DIR, meta.storedName);
          if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
            cleanupFiles(uploaded);
            res.status(400).json({ error: 'تعذر العثور على أحد الملفات المرفوعة.' });
            return;
          }
          totalSizeBytes += meta.size;
          if (totalSizeBytes > maxTotalBytes) {
            cleanupFiles(uploaded);
            res.status(400).json({
              error: `الحجم الإجمالي للطلب يتجاوز الحد الأقصى (${pricing.maxTotalOrderMB} ميغابايت).`,
            });
            return;
          }
          processedFiles.push(meta);
        }

        if (processedFiles.length === 0) {
          res.status(400).json({ error: 'يرجى إرفاق ملف واحد على الأقل للطباعة.' });
          return;
        }

        let specsRaw: Partial<OrderSpecifications>;
        let customerRaw: { fullName?: string; phone?: string; email?: string };
        try {
          specsRaw =
            typeof req.body.specs === 'object' && req.body.specs !== null
              ? (req.body.specs as Partial<OrderSpecifications>)
              : (JSON.parse(String(req.body.specs || '{}')) as Partial<OrderSpecifications>);
          customerRaw =
            typeof req.body.customer === 'object' && req.body.customer !== null
              ? (req.body.customer as { fullName?: string; phone?: string; email?: string })
              : (JSON.parse(String(req.body.customer || '{}')) as {
                  fullName?: string;
                  phone?: string;
                  email?: string;
                });
        } catch {
          cleanupFiles(uploaded);
          res.status(400).json({ error: 'بيانات الطلب غير صالحة.' });
          return;
        }

        const fullName = String(customerRaw.fullName || '').trim();
        const phone = String(customerRaw.phone || '').trim();
        const email = String(customerRaw.email || '').trim();

        if (fullName.length < 2) {
          cleanupFiles(uploaded);
          res.status(400).json({ error: 'الاسم الكامل مطلوب.' });
          return;
        }

        const cleanPhone = phone.replace(/[\s()-]/g, '');
        if (!/^(\+?964|0)?7[3-9]\d{8}$|^\+?\d{9,15}$/.test(cleanPhone)) {
          cleanupFiles(uploaded);
          res.status(400).json({ error: 'رقم الهاتف غير صالح.' });
          return;
        }

        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          cleanupFiles(uploaded);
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
          printColor: (specsRaw.printColor === 'color' ? 'color' : 'bw') as PrintColor,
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

        const orders = readJsonFile<PrintOrder[]>(ORDERS_FILE, []);
        orders.unshift(newOrder);
        writeJsonFile(ORDERS_FILE, orders);

        res.status(201).json({
          order: newOrder,
        });
      } catch (err) {
        cleanupFiles(uploaded);
        console.error('Order creation error:', err);
        res.status(500).json({ error: 'حدث خطأ غير متوقع أثناء حفظ الطلب.' });
      }
    };

    if (isJsonBody) {
      void handleOrderSubmission(undefined);
      return;
    }

    uploadMiddleware.array('files', 25)(req, res, (uploadErr: unknown) => {
      const uploaded = req.files as Express.Multer.File[] | undefined;

      if (uploadErr) {
        cleanupFiles(uploaded);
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
      const { name, phone, message, website, challengeToken, challengeAnswer, recaptchaToken } =
        req.body as Record<string, string | undefined>;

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

      if (cleanName.length < 2 || cleanPhone.length < 7 || cleanMessage.length < 4) {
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

      const messages = readJsonFile<ContactMessage[]>(MESSAGES_FILE, []);
      const entry: ContactMessage = {
        id: msgId,
        createdAt: new Date().toISOString(),
        name: cleanName.slice(0, 120),
        phone: cleanPhone.slice(0, 40),
        message: cleanMessage.slice(0, 2000),
        emailNotificationStatus: emailStatus,
      };
      messages.unshift(entry);
      writeJsonFile(MESSAGES_FILE, messages.slice(0, 300));

      res.status(201).json({ ok: true, id: msgId });
    } catch (err) {
      console.error('Contact error:', err);
      res.status(500).json({ error: 'تعذر إرسال الرسالة، يرجى المحاولة لاحقاً.' });
    }
  });

  // Admin auth status
  app.get('/api/admin/auth-status', (_req, res) => {
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      res.json({ configured: true, needsSetup: false, mode: 'env' });
      return;
    }
    const admin = readJsonFile<Partial<AdminRecord>>(ADMIN_FILE, {});
    const claimed = Boolean(admin.passwordHash);
    res.json({
      configured: claimed,
      needsSetup: !claimed,
      mode: 'claimed',
    });
  });

  // One-time admin password bootstrap when ADMIN_PASSCODE env is unset
  app.post('/api/admin/setup', (req, res) => {
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      res.status(403).json({ error: 'كلمة مرور الإدارة محددة مسبقاً في إعدادات الخادم.' });
      return;
    }
    const existing = readJsonFile<Partial<AdminRecord>>(ADMIN_FILE, {});
    if (existing.passwordHash) {
      res.status(403).json({ error: 'تم إعداد حساب الإدارة مسبقاً.' });
      return;
    }

    const passcode = String((req.body as { passcode?: string }).passcode || '').trim();
    if (passcode.length < 8) {
      res.status(400).json({ error: 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.' });
      return;
    }

    const updated: AdminRecord = {
      ...existing,
      passwordHash: hashPasswordScrypt(passcode),
      claimedAt: new Date().toISOString(),
    };
    writeJsonFile(ADMIN_FILE, updated);

    const token = signToken({ role: 'admin' }, 12 * 3600);
    res.json({ token });
  });

  // Admin login
  app.post('/api/admin/login', (req, res) => {
    const passcode = String((req.body as { passcode?: string }).passcode || '');
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();

    if (envPasscode) {
      if (!verifyEnvPasscode(passcode, envPasscode)) {
        res.status(401).json({ error: 'كلمة المرور غير صحيحة.' });
        return;
      }
      const token = signToken({ role: 'admin' }, 12 * 3600);
      res.json({ token });
      return;
    }

    const admin = readJsonFile<Partial<AdminRecord>>(ADMIN_FILE, {});
    if (!admin.passwordHash) {
      res.status(400).json({ error: 'يرجى إتمام إعداد كلمة مرور الإدارة أولاً.' });
      return;
    }
    if (!verifyPasswordScrypt(passcode, admin.passwordHash)) {
      res.status(401).json({ error: 'كلمة المرور غير صحيحة.' });
      return;
    }

    const token = signToken({ role: 'admin' }, 12 * 3600);
    res.json({ token });
  });

  // Protected Admin routes
  app.get('/api/admin/orders', requireAdminAuth, (_req, res) => {
    const orders = readJsonFile<PrintOrder[]>(ORDERS_FILE, []);
    res.json({ orders });
  });

  app.patch('/api/admin/orders/:id/status', requireAdminAuth, (req, res) => {
    const { id } = req.params;
    const { status } = req.body as { status?: OrderStatus };
    const allowed: OrderStatus[] = ['new', 'printing', 'ready', 'delivered'];
    if (!status || !allowed.includes(status)) {
      res.status(400).json({ error: 'حالة الطلب غير صالحة.' });
      return;
    }

    const orders = readJsonFile<PrintOrder[]>(ORDERS_FILE, []);
    const idx = orders.findIndex((o) => o.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'الطلب غير موجود.' });
      return;
    }
    orders[idx] = { ...orders[idx], status };
    writeJsonFile(ORDERS_FILE, orders);
    res.json({ order: orders[idx] });
  });

  app.get('/api/admin/orders/:orderId/files/:fileId', requireAdminAuth, (req, res) => {
    const { orderId, fileId } = req.params;
    const download = req.query.download === '1';

    const orders = readJsonFile<PrintOrder[]>(ORDERS_FILE, []);
    const order = orders.find((o) => o.id === orderId);
    if (!order) {
      res.status(404).json({ error: 'الطلب غير موجود.' });
      return;
    }
    const fileMeta = order.files.find((f) => f.id === fileId);
    if (!fileMeta) {
      res.status(404).json({ error: 'الملف غير موجود.' });
      return;
    }

    const resolvedPath = path.resolve(UPLOADS_DIR, fileMeta.storedName);
    if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'الملف غير متوفر على الخادم.' });
      return;
    }

    res.setHeader('Content-Type', fileMeta.mimeType || 'application/octet-stream');
    const disposition = download ? 'attachment' : 'inline';
    const encodedName = encodeURIComponent(fileMeta.originalName);
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename*=UTF-8''${encodedName}`
    );
    res.sendFile(resolvedPath);
  });

  app.put('/api/admin/pricing', requireAdminAuth, (req, res) => {
    const current = getPricing();
    const body = req.body as Partial<PricingConfig>;
    const updated: PricingConfig = {
      ...current,
      bwPerPageIQD: Math.max(0, Number(body.bwPerPageIQD ?? current.bwPerPageIQD)),
      colorPerPageIQD: Math.max(0, Number(body.colorPerPageIQD ?? current.colorPerPageIQD)),
      doubleSidedDiscountPercent: Math.min(
        80,
        Math.max(0, Number(body.doubleSidedDiscountPercent ?? current.doubleSidedDiscountPercent))
      ),
      campusDeliveryFeeIQD: Math.max(
        0,
        Number(body.campusDeliveryFeeIQD ?? current.campusDeliveryFeeIQD)
      ),
      maxFileSizeMB: Math.min(500, Math.max(10, Number(body.maxFileSizeMB ?? current.maxFileSizeMB))),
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
    writeJsonFile(PRICING_FILE, updated);
    res.json(updated);
  });

  app.get('/api/admin/overview', requireAdminAuth, (_req, res) => {
    const messages = readJsonFile<ContactMessage[]>(MESSAGES_FILE, []);
    const notifications = readJsonFile<NotificationLog[]>(NOTIFICATIONS_FILE, []);
    res.json({ messages, notifications });
  });

  app.post('/api/admin/logo', requireAdminAuth, (req, res) => {
    logoUploadMiddleware.single('logo')(req, res, (err: unknown) => {
      if (err || !req.file) {
        res.status(400).json({ error: 'يرجى اختيار صورة شعار صالحة (PNG, JPG, WEBP).' });
        return;
      }
      const sig = detectFileSignature(req.file.path);
      if (sig !== 'png' && sig !== 'jpeg' && sig !== 'webp') {
        try {
          fs.unlinkSync(req.file.path);
        } catch {
          // ignore
        }
        res.status(400).json({ error: 'صيغة الشعار غير مدعومة.' });
        return;
      }
      const admin = readJsonFile<Partial<AdminRecord>>(ADMIN_FILE, {});
      if (admin.customLogoFilename) {
        const oldPath = path.resolve(LOGO_DIR, admin.customLogoFilename);
        if (oldPath.startsWith(LOGO_DIR + path.sep) && fs.existsSync(oldPath)) {
          try {
            fs.unlinkSync(oldPath);
          } catch {
            // ignore
          }
        }
      }
      const updated = {
        ...admin,
        customLogoFilename: req.file.filename,
        customLogoMime: req.file.mimetype,
      };
      writeJsonFile(ADMIN_FILE, updated);
      res.json({ ok: true, logoUrl: `/api/logo?t=${Date.now()}` });
    });
  });

  // Ensure /api/* always returns JSON (never HTML fallback)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'نقطة الاتصال غير موجودة.' });
  });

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

  if (process.env.NODE_ENV !== 'production') {
    const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      })
    );
    app.use((req, res, next) => {
      vitePromise
        .then((vite) => vite.middlewares(req, res, next))
        .catch(next);
    });
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Al-Qadisiyah University Press running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
