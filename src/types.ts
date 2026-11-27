export type Language = 'ar' | 'en';

export type OrderStatus = 'new' | 'printing' | 'ready' | 'delivered';

export type ServiceType =
  | 'notes'
  | 'books'
  | 'thesis'
  | 'covers'
  | 'posters'
  | 'flyers'
  | 'cards'
  | 'photos'
  | 'institutional'
  | 'other';

export type PaperType = 'regular_80g' | 'photo_glossy' | 'photo_matte' | 'cardstock' | 'couche' | 'other';

export type PaperSize = 'A5' | 'A4' | 'A3' | 'A2' | 'A1' | 'A0' | 'custom';

export type PrintColor = 'bw' | 'color';

export type PrintSides = 'single' | 'double';

export type BindingType = 'none' | 'staple' | 'wire' | 'thermal' | 'hardcover' | 'lamination';

export type DeliveryMethod = 'pickup' | 'delivery';

export interface UploadedOrderFile {
  id: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  size: number;
  pageCount: number;
  isImage: boolean;
}

export interface OrderSpecifications {
  serviceType: ServiceType;
  paperType: PaperType;
  paperSize: PaperSize;
  customDimensions?: string;
  printColor: PrintColor;
  printSides: PrintSides;
  copies: number;
  binding: BindingType;
  notes?: string;
  deliveryDate: string;
  deliveryMethod: DeliveryMethod;
  deliveryAddress?: string;
}

export interface CustomerInfo {
  fullName: string;
  phone: string;
  email?: string;
}

export interface PrintOrder {
  id: string;
  orderNumber: string;
  createdAt: string;
  status: OrderStatus;
  files: UploadedOrderFile[];
  totalPages: number;
  totalSizeBytes: number;
  specs: OrderSpecifications;
  customer: CustomerInfo;
  estimatedPriceIQD: number;
  emailNotificationStatus: 'sent' | 'logged';
}

export interface PricingConfig {
  currencyLabelAr: string;
  currencyLabelEn: string;
  bwPerPageIQD: number;
  colorPerPageIQD: number;
  doubleSidedDiscountPercent: number;
  paperTypeExtraPerPageIQD: Record<PaperType, number>;
  paperSizeMultiplier: Record<PaperSize, number>;
  bindingFeeIQD: Record<BindingType, number>;
  campusDeliveryFeeIQD: number;
  maxFileSizeMB: number;
  maxTotalOrderMB: number;
}

export interface ContactMessage {
  id: string;
  createdAt: string;
  name: string;
  phone: string;
  message: string;
  emailNotificationStatus: 'sent' | 'logged';
}

export interface NotificationLog {
  id: string;
  createdAt: string;
  type: 'order' | 'contact';
  recipient: string;
  subject: string;
  status: 'sent' | 'logged';
  referenceId: string;
}

export const DEFAULT_PRICING: PricingConfig = {
  currencyLabelAr: 'د.ع',
  currencyLabelEn: 'IQD',
  bwPerPageIQD: 50,
  colorPerPageIQD: 250,
  doubleSidedDiscountPercent: 15,
  paperTypeExtraPerPageIQD: {
    regular_80g: 0,
    photo_glossy: 500,
    photo_matte: 500,
    cardstock: 300,
    couche: 250,
    other: 150,
  },
  paperSizeMultiplier: {
    A5: 0.75,
    A4: 1,
    A3: 2,
    A2: 4,
    A1: 8,
    A0: 14,
    custom: 2.5,
  },
  bindingFeeIQD: {
    none: 0,
    staple: 250,
    wire: 1500,
    thermal: 2500,
    hardcover: 10000,
    lamination: 1000,
  },
  campusDeliveryFeeIQD: 2000,
  maxFileSizeMB: 100,
  maxTotalOrderMB: 500,
};

export function calculateEstimatedPriceIQD(
  totalPages: number,
  specs: OrderSpecifications,
  pricing: PricingConfig
): number {
  const effectivePages = Math.max(1, totalPages);
  const basePerPage =
    specs.printColor === 'color' ? pricing.colorPerPageIQD : pricing.bwPerPageIQD;
  const paperExtra = pricing.paperTypeExtraPerPageIQD[specs.paperType] ?? 0;
  const sizeMultiplier = pricing.paperSizeMultiplier[specs.paperSize] ?? 1;

  let perCopyPrintCost = (basePerPage + paperExtra) * sizeMultiplier * effectivePages;

  if (specs.printSides === 'double' && effectivePages > 1) {
    perCopyPrintCost = perCopyPrintCost * (1 - pricing.doubleSidedDiscountPercent / 100);
  }

  const bindingFee = pricing.bindingFeeIQD[specs.binding] ?? 0;
  const copies = Math.max(1, specs.copies);
  const deliveryFee =
    specs.deliveryMethod === 'delivery' ? pricing.campusDeliveryFeeIQD : 0;

  const total = Math.round((perCopyPrintCost + bindingFee) * copies + deliveryFee);
  // Round to nearest 250 IQD for clean Iraqi Dinar pricing
  return Math.max(250, Math.round(total / 250) * 250);
}
