import { ProductNameVariant } from './productNameVariant';

export interface ExportVariantRequestOptions {
  actionLabel?: string;
  /**
   * Optional synchronous callback invoked inside the variant button click handler
   * BEFORE the promise resolves. Useful for Web Share API (`navigator.share`)
   * which requires transient user activation on iOS/Android browsers.
   */
  onSelectImmediate?: (variant: ProductNameVariant) => void;
}

interface PendingVariantRequest {
  id: number;
  options: ExportVariantRequestOptions;
  resolve: (variant: ProductNameVariant | null) => void;
}

type VariantRequestListener = (req: PendingVariantRequest | null) => void;

let seqCounter = 0;
let currentRequest: PendingVariantRequest | null = null;
const listeners = new Set<VariantRequestListener>();

function notifyListeners() {
  listeners.forEach((cb) => cb(currentRequest));
}

export function subscribeExportVariantRequests(
  listener: VariantRequestListener
): () => void {
  listeners.add(listener);
  listener(currentRequest);
  return () => {
    listeners.delete(listener);
  };
}

export function settleExportVariantRequest(
  requestId: number,
  variant: ProductNameVariant | null
): void {
  if (!currentRequest || currentRequest.id !== requestId) return;
  const req = currentRequest;
  currentRequest = null;
  notifyListeners();
  if (variant !== null && req.options.onSelectImmediate) {
    try {
      req.options.onSelectImmediate(variant);
    } catch {
      // handled by caller
    }
  }
  req.resolve(variant);
}

/**
 * Prompts the user globally to pick between:
 * - `'primary'` (1-variant — ombordagi asosiy mahsulot nomi bilan)
 * - `'secondary'` (2-variant — admin kiritgan ikkilamchi nom bilan)
 * Returns `null` if cancelled.
 */
export function requestExportVariant(
  options: ExportVariantRequestOptions = {}
): Promise<ProductNameVariant | null> {
  if (currentRequest) {
    const prev = currentRequest;
    currentRequest = null;
    prev.resolve(null);
  }
  return new Promise<ProductNameVariant | null>((resolve) => {
    seqCounter += 1;
    currentRequest = {
      id: seqCounter,
      options,
      resolve,
    };
    notifyListeners();
  });
}
