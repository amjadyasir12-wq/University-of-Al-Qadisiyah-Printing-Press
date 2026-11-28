import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { Response } from 'express';
import {
  del as blobDel,
  get as blobGet,
  list as blobList,
  put as blobPut,
  type BlobAccessType,
} from '@vercel/blob';
import {
  DEFAULT_PRICING,
  type ContactMessage,
  type NotificationLog,
  type OrderStatus,
  type PrintOrder,
  type PricingConfig,
} from '../src/types.ts';

export interface AdminRecord {
  passwordHash: string;
  claimedAt: string;
  customLogoFilename?: string;
  customLogoMime?: string;
}

export class StorageNotConfiguredError extends Error {
  readonly statusCode = 503;
  constructor(message?: string) {
    super(
      message ||
        'التخزين السحابي (Vercel Blob) غير مفعّل بعد على هذا المشروع في Vercel. يرجى تفعيل Vercel Blob من لوحة Vercel (Storage → Create Blob) ثم إعادة النشر.'
    );
    this.name = 'StorageNotConfiguredError';
  }
}

function mergePricing(saved: Partial<PricingConfig>): PricingConfig {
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

function safeFileSegment(value: string): string {
  return path.basename(String(value || '')).replace(/[^a-zA-Z0-9._-]/g, '');
}

function readJsonFileSync<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFileSync(filePath: string, data: unknown): void {
  const tempPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

async function streamToBuffer(
  stream: ReadableStream<Uint8Array>
): Promise<Buffer> {
  const arrayBuf = await new Response(stream).arrayBuffer();
  return Buffer.from(arrayBuf);
}

export interface PressStorage {
  readonly mode: 'disk' | 'blob' | 'unconfigured';
  readonly isPersistentConfigured: boolean;

  loadOrCreateSessionSecret(): Promise<string>;
  getPricing(): Promise<PricingConfig>;
  savePricing(pricing: PricingConfig): Promise<void>;

  getAdminRecord(): Promise<Partial<AdminRecord>>;
  saveAdminRecord(record: AdminRecord): Promise<void>;

  saveLogo(filename: string, mime: string, buffer: Buffer): Promise<void>;
  readLogo(filename: string): Promise<{ buffer: Buffer; mime?: string } | null>;
  deleteLogo(filename: string): Promise<void>;

  initUploadSession(uploadId: string): Promise<void>;
  hasUploadSession(uploadId: string): Promise<boolean>;
  saveChunk(uploadId: string, chunkIndex: number, buffer: Buffer): Promise<void>;
  assembleChunks(
    uploadId: string,
    totalChunks: number,
    storedName: string,
    mimeType: string,
    maxBytes: number
  ): Promise<{
    totalWritten: number;
    headerBytes: Buffer;
    fullBuffer?: Buffer;
    diskPath?: string;
  }>;
  cleanupChunks(uploadId: string): Promise<void>;

  saveUploadedFromTempPath(
    tempPath: string,
    storedName: string,
    mimeType: string
  ): Promise<void>;
  deleteUploadedFile(storedName: string): Promise<void>;
  uploadedFileExists(storedName: string): Promise<boolean>;
  streamUploadedFile(
    storedName: string,
    mimeType: string,
    originalName: string,
    download: boolean,
    res: Response
  ): Promise<boolean>;

  listOrders(): Promise<PrintOrder[]>;
  getOrderById(orderId: string): Promise<PrintOrder | null>;
  addOrder(order: PrintOrder): Promise<void>;
  updateOrderStatus(
    orderId: string,
    status: OrderStatus
  ): Promise<PrintOrder | null>;

  listMessages(): Promise<ContactMessage[]>;
  addMessage(msg: ContactMessage): Promise<void>;

  listNotifications(): Promise<NotificationLog[]>;
  addNotification(notif: NotificationLog): Promise<void>;
}

function createDiskStorage(): PressStorage {
  const rootDir = process.cwd();
  const dataDir = path.resolve(rootDir, 'data');
  const uploadsDir = path.resolve(rootDir, 'uploads');
  const chunkTmpDir = path.resolve(uploadsDir, '_chunks');
  const logoDir = path.resolve(dataDir, 'logo');

  for (const dir of [dataDir, uploadsDir, chunkTmpDir, logoDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const ordersFile = path.join(dataDir, 'orders.json');
  const pricingFile = path.join(dataDir, 'pricing.json');
  const messagesFile = path.join(dataDir, 'messages.json');
  const notificationsFile = path.join(dataDir, 'notifications.json');
  const adminFile = path.join(dataDir, 'admin.json');
  const sessionSecretFile = path.join(dataDir, '.session-secret');

  const resolveUploadPath = (storedName: string): string => {
    const clean = safeFileSegment(storedName);
    const resolved = path.resolve(uploadsDir, clean);
    if (!clean || !resolved.startsWith(uploadsDir + path.sep)) {
      throw new Error('INVALID_UPLOAD_PATH');
    }
    return resolved;
  };

  const resolveLogoPath = (filename: string): string => {
    const clean = safeFileSegment(filename);
    const resolved = path.resolve(logoDir, clean);
    if (!clean || !resolved.startsWith(logoDir + path.sep)) {
      throw new Error('INVALID_LOGO_PATH');
    }
    return resolved;
  };

  const resolveChunkDir = (uploadId: string): string => {
    if (!/^[0-9a-f-]{36}$/i.test(uploadId)) {
      throw new Error('INVALID_UPLOAD_ID');
    }
    const resolved = path.resolve(chunkTmpDir, uploadId);
    if (!resolved.startsWith(chunkTmpDir + path.sep)) {
      throw new Error('INVALID_CHUNK_DIR');
    }
    return resolved;
  };

  return {
    mode: 'disk',
    isPersistentConfigured: true,

    async loadOrCreateSessionSecret(): Promise<string> {
      const fromEnv = process.env.SESSION_SECRET?.trim();
      if (fromEnv) return fromEnv;
      try {
        if (fs.existsSync(sessionSecretFile)) {
          const existing = fs.readFileSync(sessionSecretFile, 'utf8').trim();
          if (existing.length >= 32) return existing;
        }
        const generated = crypto.randomBytes(32).toString('hex');
        fs.writeFileSync(sessionSecretFile, generated, {
          encoding: 'utf8',
          mode: 0o600,
        });
        return generated;
      } catch {
        return crypto.randomBytes(32).toString('hex');
      }
    },

    async getPricing(): Promise<PricingConfig> {
      return mergePricing(readJsonFileSync<Partial<PricingConfig>>(pricingFile, {}));
    },

    async savePricing(pricing: PricingConfig): Promise<void> {
      writeJsonFileSync(pricingFile, pricing);
    },

    async getAdminRecord(): Promise<Partial<AdminRecord>> {
      return readJsonFileSync<Partial<AdminRecord>>(adminFile, {});
    },

    async saveAdminRecord(record: AdminRecord): Promise<void> {
      writeJsonFileSync(adminFile, record);
    },

    async saveLogo(filename: string, _mime: string, buffer: Buffer): Promise<void> {
      const resolved = resolveLogoPath(filename);
      fs.writeFileSync(resolved, buffer);
    },

    async readLogo(
      filename: string
    ): Promise<{ buffer: Buffer; mime?: string } | null> {
      try {
        const resolved = resolveLogoPath(filename);
        if (!fs.existsSync(resolved)) return null;
        return { buffer: fs.readFileSync(resolved) };
      } catch {
        return null;
      }
    },

    async deleteLogo(filename: string): Promise<void> {
      try {
        const resolved = resolveLogoPath(filename);
        if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
      } catch {
        // ignore
      }
    },

    async initUploadSession(uploadId: string): Promise<void> {
      const dir = resolveChunkDir(uploadId);
      fs.mkdirSync(dir, { recursive: true });
    },

    async hasUploadSession(uploadId: string): Promise<boolean> {
      try {
        const dir = resolveChunkDir(uploadId);
        return fs.existsSync(dir);
      } catch {
        return false;
      }
    },

    async saveChunk(
      uploadId: string,
      chunkIndex: number,
      buffer: Buffer
    ): Promise<void> {
      const dir = resolveChunkDir(uploadId);
      if (!fs.existsSync(dir)) {
        throw new Error('SESSION_NOT_FOUND');
      }
      const partPath = path.resolve(dir, `${chunkIndex}.part`);
      if (!partPath.startsWith(dir + path.sep)) {
        throw new Error('INVALID_PART_PATH');
      }
      fs.writeFileSync(partPath, buffer);
    },

    async assembleChunks(
      uploadId: string,
      totalChunks: number,
      storedName: string,
      _mimeType: string,
      maxBytes: number
    ) {
      const dir = resolveChunkDir(uploadId);
      if (!fs.existsSync(dir)) {
        throw new Error('MISSING_CHUNKS');
      }
      const finalPath = resolveUploadPath(storedName);
      const fd = fs.openSync(finalPath, 'w');
      let totalWritten = 0;
      const headerChunks: Buffer[] = [];
      let headerCollected = 0;

      try {
        for (let i = 0; i < totalChunks; i++) {
          const partPath = path.resolve(dir, `${i}.part`);
          if (!partPath.startsWith(dir + path.sep) || !fs.existsSync(partPath)) {
            throw new Error('MISSING_PART');
          }
          const buf = fs.readFileSync(partPath);
          totalWritten += buf.length;
          if (totalWritten > maxBytes) {
            throw new Error('FILE_TOO_LARGE');
          }
          if (headerCollected < 16) {
            const take = buf.subarray(0, 16 - headerCollected);
            headerChunks.push(take);
            headerCollected += take.length;
          }
          fs.writeSync(fd, buf);
        }
      } catch (err) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
        try {
          if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
        } catch {
          // ignore
        }
        throw err;
      }
      fs.closeSync(fd);

      fs.rmSync(dir, { recursive: true, force: true });

      const headerBytes = Buffer.concat(headerChunks);
      return {
        totalWritten,
        headerBytes,
        diskPath: finalPath,
      };
    },

    async cleanupChunks(uploadId: string): Promise<void> {
      try {
        const dir = resolveChunkDir(uploadId);
        if (fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    },

    async saveUploadedFromTempPath(
      tempPath: string,
      storedName: string
    ): Promise<void> {
      const finalPath = resolveUploadPath(storedName);
      try {
        fs.renameSync(tempPath, finalPath);
      } catch {
        fs.copyFileSync(tempPath, finalPath);
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      }
    },

    async deleteUploadedFile(storedName: string): Promise<void> {
      try {
        const resolved = resolveUploadPath(storedName);
        if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
      } catch {
        // ignore
      }
    },

    async uploadedFileExists(storedName: string): Promise<boolean> {
      try {
        const resolved = resolveUploadPath(storedName);
        return fs.existsSync(resolved);
      } catch {
        return false;
      }
    },

    async streamUploadedFile(
      storedName: string,
      mimeType: string,
      originalName: string,
      download: boolean,
      res: Response
    ): Promise<boolean> {
      try {
        const resolved = resolveUploadPath(storedName);
        if (!fs.existsSync(resolved)) return false;
        const dispositionType = download ? 'attachment' : 'inline';
        const encodedName = encodeURIComponent(originalName);
        res.setHeader(
          'Content-Disposition',
          `${dispositionType}; filename*=UTF-8''${encodedName}`
        );
        res.setHeader('Content-Type', mimeType || 'application/octet-stream');
        res.sendFile(resolved);
        return true;
      } catch {
        return false;
      }
    },

    async listOrders(): Promise<PrintOrder[]> {
      return readJsonFileSync<PrintOrder[]>(ordersFile, []);
    },

    async getOrderById(orderId: string): Promise<PrintOrder | null> {
      const orders = readJsonFileSync<PrintOrder[]>(ordersFile, []);
      return orders.find((o) => o.id === orderId) || null;
    },

    async addOrder(order: PrintOrder): Promise<void> {
      const orders = readJsonFileSync<PrintOrder[]>(ordersFile, []);
      orders.unshift(order);
      writeJsonFileSync(ordersFile, orders);
    },

    async updateOrderStatus(
      orderId: string,
      status: OrderStatus
    ): Promise<PrintOrder | null> {
      const orders = readJsonFileSync<PrintOrder[]>(ordersFile, []);
      const idx = orders.findIndex((o) => o.id === orderId);
      if (idx === -1) return null;
      orders[idx] = { ...orders[idx], status };
      writeJsonFileSync(ordersFile, orders);
      return orders[idx];
    },

    async listMessages(): Promise<ContactMessage[]> {
      return readJsonFileSync<ContactMessage[]>(messagesFile, []);
    },

    async addMessage(msg: ContactMessage): Promise<void> {
      const messages = readJsonFileSync<ContactMessage[]>(messagesFile, []);
      messages.unshift(msg);
      writeJsonFileSync(messagesFile, messages.slice(0, 300));
    },

    async listNotifications(): Promise<NotificationLog[]> {
      return readJsonFileSync<NotificationLog[]>(notificationsFile, []);
    },

    async addNotification(notif: NotificationLog): Promise<void> {
      const logs = readJsonFileSync<NotificationLog[]>(notificationsFile, []);
      logs.unshift(notif);
      writeJsonFileSync(notificationsFile, logs.slice(0, 200));
    },
  };
}

function createBlobStorage(): PressStorage {
  let detectedAccess: BlobAccessType = 'private';

  const isAccessMismatch = (err: unknown): boolean => {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    return (
      msg.includes('public') ||
      msg.includes('private') ||
      msg.includes('access')
    );
  };

  const putAuto = async (
    pathname: string,
    body: Buffer | string,
    options?: {
      contentType?: string;
      allowOverwrite?: boolean;
      multipart?: boolean;
    }
  ) => {
    const firstAccess = detectedAccess;
    try {
      return await blobPut(pathname, body, {
        access: firstAccess,
        addRandomSuffix: false,
        allowOverwrite: options?.allowOverwrite ?? true,
        contentType: options?.contentType,
        multipart: options?.multipart,
      });
    } catch (err) {
      if (isAccessMismatch(err)) {
        const altAccess: BlobAccessType =
          firstAccess === 'private' ? 'public' : 'private';
        const res = await blobPut(pathname, body, {
          access: altAccess,
          addRandomSuffix: false,
          allowOverwrite: options?.allowOverwrite ?? true,
          contentType: options?.contentType,
          multipart: options?.multipart,
        });
        detectedAccess = altAccess;
        return res;
      }
      throw err;
    }
  };

  const getAuto = async (pathname: string) => {
    const firstAccess = detectedAccess;
    try {
      return await blobGet(pathname, { access: firstAccess, useCache: false });
    } catch (err) {
      if (isAccessMismatch(err)) {
        const altAccess: BlobAccessType =
          firstAccess === 'private' ? 'public' : 'private';
        try {
          const res = await blobGet(pathname, {
            access: altAccess,
            useCache: false,
          });
          detectedAccess = altAccess;
          return res;
        } catch {
          return null;
        }
      }
      return null;
    }
  };

  const readJsonBlob = async <T>(
    pathname: string,
    fallback: T
  ): Promise<T> => {
    try {
      const result = await getAuto(pathname);
      if (!result || result.statusCode !== 200 || !result.stream) {
        return fallback;
      }
      const buf = await streamToBuffer(result.stream);
      return JSON.parse(buf.toString('utf8')) as T;
    } catch {
      return fallback;
    }
  };

  const writeJsonBlob = async (pathname: string, data: unknown): Promise<void> => {
    await putAuto(pathname, JSON.stringify(data, null, 2), {
      contentType: 'application/json',
      allowOverwrite: true,
    });
  };

  const listJsonPrefix = async <T extends { createdAt?: string }>(
    prefix: string,
    limit = 250
  ): Promise<T[]> => {
    const { blobs } = await blobList({ prefix, limit });
    const items: T[] = [];
    const batchSize = 10;
    for (let i = 0; i < blobs.length; i += batchSize) {
      const slice = blobs.slice(i, i + batchSize);
      const loaded = await Promise.all(
        slice.map(async (b) => {
          try {
            const res = await getAuto(b.pathname);
            if (!res || res.statusCode !== 200 || !res.stream) return null;
            const buf = await streamToBuffer(res.stream);
            return JSON.parse(buf.toString('utf8')) as T;
          } catch {
            return null;
          }
        })
      );
      for (const item of loaded) {
        if (item) items.push(item);
      }
    }
    items.sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
    return items;
  };

  let cachedSecret: string | null = null;

  return {
    mode: 'blob',
    isPersistentConfigured: true,

    async loadOrCreateSessionSecret(): Promise<string> {
      const fromEnv = process.env.SESSION_SECRET?.trim();
      if (fromEnv) return fromEnv;
      if (cachedSecret) return cachedSecret;
      try {
        const res = await getAuto('config/session-secret.txt');
        if (res && res.statusCode === 200 && res.stream) {
          const existing = (await streamToBuffer(res.stream)).toString('utf8').trim();
          if (existing.length >= 32) {
            cachedSecret = existing;
            return existing;
          }
        }
        const generated = crypto.randomBytes(32).toString('hex');
        await putAuto('config/session-secret.txt', generated, {
          contentType: 'text/plain',
          allowOverwrite: true,
        });
        cachedSecret = generated;
        return generated;
      } catch {
        return crypto.randomBytes(32).toString('hex');
      }
    },

    async getPricing(): Promise<PricingConfig> {
      const saved = await readJsonBlob<Partial<PricingConfig>>(
        'config/pricing.json',
        {}
      );
      return mergePricing(saved);
    },

    async savePricing(pricing: PricingConfig): Promise<void> {
      await writeJsonBlob('config/pricing.json', pricing);
    },

    async getAdminRecord(): Promise<Partial<AdminRecord>> {
      return readJsonBlob<Partial<AdminRecord>>('config/admin.json', {});
    },

    async saveAdminRecord(record: AdminRecord): Promise<void> {
      await writeJsonBlob('config/admin.json', record);
    },

    async saveLogo(
      filename: string,
      mime: string,
      buffer: Buffer
    ): Promise<void> {
      const clean = safeFileSegment(filename);
      await putAuto(`logo/${clean}`, buffer, {
        contentType: mime,
        allowOverwrite: true,
      });
    },

    async readLogo(
      filename: string
    ): Promise<{ buffer: Buffer; mime?: string } | null> {
      const clean = safeFileSegment(filename);
      if (!clean) return null;
      const res = await getAuto(`logo/${clean}`);
      if (!res || res.statusCode !== 200 || !res.stream) return null;
      const buffer = await streamToBuffer(res.stream);
      return { buffer, mime: res.blob.contentType || undefined };
    },

    async deleteLogo(filename: string): Promise<void> {
      const clean = safeFileSegment(filename);
      if (!clean) return;
      try {
        await blobDel(`logo/${clean}`);
      } catch {
        // ignore
      }
    },

    async initUploadSession(uploadId: string): Promise<void> {
      if (!/^[0-9a-f-]{36}$/i.test(uploadId)) {
        throw new Error('INVALID_UPLOAD_ID');
      }
      await putAuto(`chunks/${uploadId}/session.json`, '{"ok":true}', {
        contentType: 'application/json',
        allowOverwrite: true,
      });
    },

    async hasUploadSession(uploadId: string): Promise<boolean> {
      if (!/^[0-9a-f-]{36}$/i.test(uploadId)) return false;
      const res = await getAuto(`chunks/${uploadId}/session.json`);
      return Boolean(res && res.statusCode === 200);
    },

    async saveChunk(
      uploadId: string,
      chunkIndex: number,
      buffer: Buffer
    ): Promise<void> {
      if (!/^[0-9a-f-]{36}$/i.test(uploadId)) {
        throw new Error('INVALID_UPLOAD_ID');
      }
      await putAuto(`chunks/${uploadId}/${chunkIndex}.part`, buffer, {
        contentType: 'application/octet-stream',
        allowOverwrite: true,
      });
    },

    async assembleChunks(
      uploadId: string,
      totalChunks: number,
      storedName: string,
      mimeType: string,
      maxBytes: number
    ) {
      if (!/^[0-9a-f-]{36}$/i.test(uploadId)) {
        throw new Error('INVALID_UPLOAD_ID');
      }
      const cleanName = safeFileSegment(storedName);
      if (!cleanName) throw new Error('INVALID_UPLOAD_PATH');

      const buffers: Buffer[] = [];
      let totalWritten = 0;

      for (let i = 0; i < totalChunks; i++) {
        const res = await getAuto(`chunks/${uploadId}/${i}.part`);
        if (!res || res.statusCode !== 200 || !res.stream) {
          throw new Error('MISSING_PART');
        }
        const partBuf = await streamToBuffer(res.stream);
        totalWritten += partBuf.length;
        if (totalWritten > maxBytes) {
          throw new Error('FILE_TOO_LARGE');
        }
        buffers.push(partBuf);
      }

      const fullBuffer = Buffer.concat(buffers);
      const headerBytes = fullBuffer.subarray(0, 16);

      await putAuto(`uploads/${cleanName}`, fullBuffer, {
        contentType: mimeType || 'application/octet-stream',
        allowOverwrite: true,
        multipart: fullBuffer.length > 5 * 1024 * 1024,
      });

      await this.cleanupChunks(uploadId);

      return {
        totalWritten,
        headerBytes,
        fullBuffer,
      };
    },

    async cleanupChunks(uploadId: string): Promise<void> {
      if (!/^[0-9a-f-]{36}$/i.test(uploadId)) return;
      try {
        const { blobs } = await blobList({ prefix: `chunks/${uploadId}/` });
        if (blobs.length > 0) {
          await blobDel(blobs.map((b) => b.url));
        }
      } catch {
        // ignore
      }
    },

    async saveUploadedFromTempPath(
      tempPath: string,
      storedName: string,
      mimeType: string
    ): Promise<void> {
      const cleanName = safeFileSegment(storedName);
      if (!cleanName) throw new Error('INVALID_UPLOAD_PATH');
      const buf = fs.readFileSync(tempPath);
      await putAuto(`uploads/${cleanName}`, buf, {
        contentType: mimeType || 'application/octet-stream',
        allowOverwrite: true,
        multipart: buf.length > 5 * 1024 * 1024,
      });
      if (fs.existsSync(tempPath)) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // ignore
        }
      }
    },

    async deleteUploadedFile(storedName: string): Promise<void> {
      const cleanName = safeFileSegment(storedName);
      if (!cleanName) return;
      try {
        await blobDel(`uploads/${cleanName}`);
      } catch {
        // ignore
      }
    },

    async uploadedFileExists(storedName: string): Promise<boolean> {
      const cleanName = safeFileSegment(storedName);
      if (!cleanName) return false;
      const res = await getAuto(`uploads/${cleanName}`);
      return Boolean(res && res.statusCode === 200);
    },

    async streamUploadedFile(
      storedName: string,
      mimeType: string,
      originalName: string,
      download: boolean,
      res: Response
    ): Promise<boolean> {
      const cleanName = safeFileSegment(storedName);
      if (!cleanName) return false;
      const blobResult = await getAuto(`uploads/${cleanName}`);
      if (!blobResult || blobResult.statusCode !== 200 || !blobResult.stream) {
        return false;
      }
      const dispositionType = download ? 'attachment' : 'inline';
      const encodedName = encodeURIComponent(originalName);
      res.setHeader(
        'Content-Disposition',
        `${dispositionType}; filename*=UTF-8''${encodedName}`
      );
      res.setHeader(
        'Content-Type',
        mimeType || blobResult.blob.contentType || 'application/octet-stream'
      );
      const nodeStream = Readable.fromWeb(
        blobResult.stream as unknown as NodeWebReadableStream<Uint8Array>
      );
      nodeStream.pipe(res);
      return true;
    },

    async listOrders(): Promise<PrintOrder[]> {
      return listJsonPrefix<PrintOrder>('orders/', 500);
    },

    async getOrderById(orderId: string): Promise<PrintOrder | null> {
      const cleanId = safeFileSegment(orderId);
      if (!cleanId) return null;
      return readJsonBlob<PrintOrder | null>(`orders/${cleanId}.json`, null);
    },

    async addOrder(order: PrintOrder): Promise<void> {
      const cleanId = safeFileSegment(order.id);
      await writeJsonBlob(`orders/${cleanId}.json`, order);
    },

    async updateOrderStatus(
      orderId: string,
      status: OrderStatus
    ): Promise<PrintOrder | null> {
      const existing = await this.getOrderById(orderId);
      if (!existing) return null;
      const updated: PrintOrder = { ...existing, status };
      const cleanId = safeFileSegment(orderId);
      await writeJsonBlob(`orders/${cleanId}.json`, updated);
      return updated;
    },

    async listMessages(): Promise<ContactMessage[]> {
      return listJsonPrefix<ContactMessage>('messages/', 300);
    },

    async addMessage(msg: ContactMessage): Promise<void> {
      const cleanId = safeFileSegment(msg.id);
      await writeJsonBlob(`messages/${cleanId}.json`, msg);
    },

    async listNotifications(): Promise<NotificationLog[]> {
      return listJsonPrefix<NotificationLog>('notifications/', 200);
    },

    async addNotification(notif: NotificationLog): Promise<void> {
      const cleanId = safeFileSegment(notif.id);
      await writeJsonBlob(`notifications/${cleanId}.json`, notif);
    },
  };
}

function createUnconfiguredVercelStorage(): PressStorage {
  const err = (): never => {
    throw new StorageNotConfiguredError();
  };

  return {
    mode: 'unconfigured',
    isPersistentConfigured: false,

    async loadOrCreateSessionSecret(): Promise<string> {
      const fromEnv = process.env.SESSION_SECRET?.trim();
      if (fromEnv) return fromEnv;
      return crypto.randomBytes(32).toString('hex');
    },
    async getPricing(): Promise<PricingConfig> {
      return mergePricing({});
    },
    async savePricing(): Promise<void> {
      err();
    },
    async getAdminRecord(): Promise<Partial<AdminRecord>> {
      return {};
    },
    async saveAdminRecord(): Promise<void> {
      err();
    },
    async saveLogo(): Promise<void> {
      err();
    },
    async readLogo(): Promise<null> {
      return null;
    },
    async deleteLogo(): Promise<void> {},
    async initUploadSession(): Promise<void> {
      err();
    },
    async hasUploadSession(): Promise<boolean> {
      return false;
    },
    async saveChunk(): Promise<void> {
      err();
    },
    async assembleChunks(): Promise<never> {
      return err();
    },
    async cleanupChunks(): Promise<void> {},
    async saveUploadedFromTempPath(): Promise<void> {
      err();
    },
    async deleteUploadedFile(): Promise<void> {},
    async uploadedFileExists(): Promise<boolean> {
      return false;
    },
    async streamUploadedFile(): Promise<boolean> {
      return false;
    },
    async listOrders(): Promise<PrintOrder[]> {
      return [];
    },
    async getOrderById(): Promise<PrintOrder | null> {
      return null;
    },
    async addOrder(): Promise<void> {
      err();
    },
    async updateOrderStatus(): Promise<PrintOrder | null> {
      return err();
    },
    async listMessages(): Promise<ContactMessage[]> {
      return [];
    },
    async addMessage(): Promise<void> {
      err();
    },
    async listNotifications(): Promise<NotificationLog[]> {
      return [];
    },
    async addNotification(): Promise<void> {},
  };
}

let cachedStorage: PressStorage | null = null;

export function getStorage(): PressStorage {
  if (cachedStorage) return cachedStorage;
  if (process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
    cachedStorage = createBlobStorage();
  } else if (process.env.VERCEL) {
    cachedStorage = createUnconfiguredVercelStorage();
  } else {
    cachedStorage = createDiskStorage();
  }
  return cachedStorage;
}
