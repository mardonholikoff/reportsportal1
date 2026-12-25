export interface ProductItem {
  id: string;
  name: string;
  unit: string; // 'kg', 'dona', 'metr', 'litr', 'qop', 'tonna', etc.
  quantity: number;
  unitPrice: number;
  originalUnitPrice?: number;
  discountPercent?: number;
  discountAmount?: number;
  totalPrice: number;
  warehouseId?: string;
}

export interface ClientAuditLog {
  id: string;
  clientId: string;
  author: string; // 'adminc' | 'agentp1'
  timestamp: string;
  type: 'visit_action' | 'payment' | 'product_added' | 'created' | 'updated';
  title: string;
  details: string;
  amountChanged?: number;
  amountUzs?: number;
  exchangeRate?: number;
  purpose?: 'payment' | 'product';
  paymentMethodLabel?: string;
}

export interface ClientReminder {
  id: string;
  clientId: string;
  clientName: string;
  clientPhone: string;
  clientAddress: string;
  clientRegion?: string;
  clientDistrict?: string;
  clientLandmark?: string;
  planItemId?: string;
  agentUsername: string;
  reminderDate: string; // YYYY-MM-DD formatdagi eslatma sanasi
  note: string; // Eslatma izohi
  createdAt: string; // ISO string
  status: 'kutilmoqda' | 'bajarildi';
  completedAt?: string;
  completedBy?: string;
}

export interface ClientMonthlyInfoEntry {
  izoh?: string;
  sl?: string;
  sp?: string;
  w540?: string;
  emptyCol?: string;
  extraInfo?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ClientAgentAssignmentRecord {
  agent: string; // 'agentp1' (Mirsaid) | 'agentc1' (Eldorbek)
  assignedAt: string; // ISO string
  unassignedAt?: string; // ISO string when reassigned away
  changedBy?: string;
}

export interface Client {
  id: string;
  name: string;
  clientCode?: string; // Klient kodi (ixtiyoriy)
  contactName?: string; // Ismi (ixtiyoriy)
  businessType?: string; // Turi (ixtiyoriy, bir nechta tanlanishi mumkin: "Do'kon", "Servis", "Moy almashtirish")
  employeesCount?: string; // Ishchilar soni (ixtiyoriy)
  apprenticesInfo?: string; // Shogirtlar va hamkasblar haqida ma'lumot (ixtiyoriy)
  mainOils?: string; // Asosiy sotadigan moylari (ixtiyoriy)
  sparePartsInfo?: string; // Zapchast to'g'risida ma'lumot (ixtiyoriy)
  workStartDate?: string; // Biz bilan ish boshlagan sanasi (YYYY-MM-DD, ixtiyoriy)
  dayOff?: string; // Dam olish kuni (ixtiyoriy)
  monthlyDetails?: Record<string, ClientMonthlyInfoEntry>; // YYYY-MM -> admin to'ldiradigan oylik ma'lumotlar
  phone: string;
  phones?: string[];
  address: string;
  region?: string; // Viloyat yoki shahar
  district?: string; // Tuman
  landmark?: string; // Mo'ljal
  products: ProductItem[];
  initialDebt?: number; // Dastlabki (boshlang'ich) qarzdorlik summasi (USD)
  currentDebt: number; // Joriy qarzdorlik
  currentAdvance: number; // Joriy haqdorlik
  manualBalanceOverride?: boolean; // Admin joriy qarz/avansni qo'lda alohida o'zgartirgan bo'lsa
  notes?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string; // 'adminc' | 'agentp1'
  assignedAgent?: string; // Biriktirilgan agent ('agentp1' = Mirsaid, 'agentc1' = Eldorbek)
  agentAssignmentHistory?: ClientAgentAssignmentRecord[]; // Eski biriktirilgan agentlar xronologiyasi
  syncStatus: 'synced' | 'pending' | 'offline';
  logs?: ClientAuditLog[];
  reminders?: ClientReminder[];
  lastPlanClosedAt?: string;
  lastPlanCloseReason?: string;
  lastPlanClosedBy?: string;
}

export interface AuthUser {
  username: string;
  name: string;
  role: 'admin' | 'agent';
  token: string;
  sessionStartedAt?: string;
}

export interface SummaryStats {
  totalClients: number;
  totalDebt: number;
  totalAdvance: number;
  totalProductsValue: number;
  debtorsCount: number;
  creditorsCount: number;
}

export type PlanActionType = 'telefon qilindi' | 'joyiga borildi' | 'telefon qilindi + joyiga borildi';

export type FinancialMethodType =
  | 'naqd'
  | 'naqd_som'
  | 'naqd_valyuta'
  | 'bank_otkazma'
  | 'karta_otkazma'
  | 'qr_otkazma';

export type DeliveryPaymentType =
  | 'naqd'
  | 'bank'
  | 'karta'
  | 'qr'
  | 'qarzga';

export interface DeliveryPaymentInfo {
  paymentType: DeliveryPaymentType;
  paymentLabel: string;
  currency?: string;
  paidAmount: number;
  totalAmount: number;
  debtAmount: number;
  paidAmountUzs?: number;
  exchangeRate?: number;
  splits?: FinancialPaymentSplit[];
  isPartialCredit?: boolean;
}

export interface FinancialPaymentSplit {
  method: FinancialMethodType;
  methodLabel: string;
  amount: number; // USD da summa
  amountUzs?: number; // So'mda kiritilgan summa (ixtiyoriy)
  exchangeRate?: number; // Konvertatsiya kursi (ixtiyoriy)
}

export interface DailyPlanChangeDetail {
  field: string;
  before: string;
  after: string;
}

export interface DailyPlanChangeRecord {
  id: string;
  timestamp: string; // O'zgarish kiritilgan vaqt (ISO)
  planDate: string; // Reja sanasi (YYYY-MM-DD)
  actionKind:
    | 'plan_reupdated'
    | 'note_updated'
    | 'report_executed'
    | 'report_updated'
    | 'products_updated'
    | 'financial_updated'
    | 'closed'
    | 'reopened'
    | 'removed';
  changedBy: string; // Kim o'zgartirdi
  originalAuthor: string; // Aslida kim qo'shgan
  summary: string;
  changes: DailyPlanChangeDetail[];
  reason?: string;
  ipAddress?: string;
  macAddress?: string;
  deviceInfo?: string;
  wasClosed?: boolean;
  editContext?: 'reopened_after_close' | 'edited_while_closed' | 'open_plan';
}

export interface DailyPlanItem {
  id: string;
  agentUsername: string;
  createdBy?: string;
  createdIp?: string;
  createdMac?: string;
  createdDeviceInfo?: string;
  clientId: string;
  clientName: string;
  clientPhone: string;
  clientAddress: string;
  clientRegion?: string;
  clientDistrict?: string;
  clientLandmark?: string;
  createdAt: string;
  planDate?: string; // YYYY-MM-DD formatdagi reja sanasi (boshqa kunda tuzilgan bo'lsa)
  status: 'rejalashtirilgan' | 'bajarildi' | 'yopildi';
  isClosed?: boolean;
  closedWithoutAction?: boolean;
  closedAt?: string;
  closeReason?: string;
  closedBy?: string;
  closedClientDebt?: number;
  closedClientAdvance?: number;
  yukXatiNumber?: string;
  reopenedAt?: string;
  reopenedBy?: string;
  reopenReason?: string;
  reopenHistory?: Array<{
    reopenedAt: string;
    reopenedBy: string;
    reopenReason: string;
  }>;
  changeHistory?: DailyPlanChangeRecord[];
  plannedAction?: PlanActionType;
  plannedAmount?: number;
  actionDone?: PlanActionType;
  financialAction?: {
    method: FinancialMethodType;
    methodLabel: string;
    amount: number;
    currency?: string; // 'so'm' | 'USD' | ombor valyutasi
    note?: string;
    amountUzs?: number;
    exchangeRate?: number;
    splits?: FinancialPaymentSplit[];
  };
  productsDelivered?: ProductItem[];
  deliveryPayment?: DeliveryPaymentInfo;
  productsReturned?: Array<{
    productId: string;
    name: string;
    unit: string;
    quantity: number;
    unitPrice?: number;
    warehouseId?: string;
  }>;
  completedAt?: string;
  lastExecutedBy?: string;
  lastExecutedAt?: string;
  reportNote?: string;
  planNote?: string;
  actionsCount?: number;
  actionsHistory?: Array<{
    timestamp: string;
    author: string;
    actionDone: PlanActionType;
    financialAction?: {
      method?: FinancialMethodType;
      methodLabel: string;
      amount: number;
      currency?: string;
      note?: string;
      amountUzs?: number;
      exchangeRate?: number;
      splits?: FinancialPaymentSplit[];
    };
    productsDelivered?: ProductItem[];
    deliveryPayment?: DeliveryPaymentInfo;
    productsReturned?: Array<{
      productId: string;
      name: string;
      unit: string;
      quantity: number;
      unitPrice?: number;
      warehouseId?: string;
    }>;
    reportNote?: string;
  }>;
}

export interface WarehouseStockChangeLog {
  id: string;
  timestamp: string; // ISO string
  dateStr: string; // YYYY-MM-DD
  author: string; // 'adminc' | 'agentp1'
  changeType:
    | 'initial_intake' // Baza yaratilganda dastlabki kiritilgan qoldiq
    | 'initial_edit' // Dastlabki kirim miqdori tahrirlandi
    | 'restock_intake' // Omborga yangi partiya keldi (yangi kirim)
    | 'manual_adjustment' // Ombordagi joriy qoldiq qo'lda o'zgartirildi
    | 'sale' // Mijozga sotildi
    | 'sale_edit' // Sotilgan mahsulot tahrirlandi
    | 'return'; // Mijozdan omborga qaytarildi
  previousPieces: number;
  newPieces: number;
  deltaPieces: number; // + yoki - dona farqi
  previousInitialPieces?: number;
  newInitialPieces?: number;
  unit?: string;
  quantityInUnit?: number;
  clientId?: string;
  clientName?: string;
  note?: string;
}

export interface WarehouseProduct {
  id: string;
  // 1-BLOK: Mahsulot
  brand: string; // Mahsulot brendi
  name: string; // Mahsulot nomi
  productGroup?: string; // Mahsulot guruhi (ixtiyoriy; mavjud mahsulotlar bo'sh qoladi)
  mark1: string; // Mahsulot markasi 1
  mark2: string; // Mahsulot markasi 2
  extraMarks?: string[]; // Qo'shimcha markalar

  // 2-BLOK: O'lcham
  // 2.1:
  baseUnit: string; // O'lchov birligi (litr, kg, metr, gramm, dona...)
  pieceUnitName: string; // Dona / idish (1 idish, 1 dona...)
  volumePerPiece: number; // Donadagi hajm (masalan 5 litr)
  // 2.2:
  packageUnitName: string; // O'lcham (korobka, qop, blok, yashik...)
  piecesPerPackage: number; // Qadoqdagi dona soni (masalan 5 dona)

  // 3-BLOK: Narx
  pricingUnitType: 'piece' | 'package'; // Narxlash birligi
  currency: string; // Valyuta (so'm, USD, erkin matn)
  price: number; // Narx qiymati

  // 4-BLOK: Omborga kirim
  intakeDate: string; // Sana (YYYY-MM-DD)
  intakeUnitType: 'package' | 'piece'; // Qabul qilingan o'lchov turi
  intakeQuantity: number; // Kiritilgan soni
  totalSum: number; // Avtomatik umumiy summa
  totalPieces: number; // Avtomatik umumiy dona
  totalVolume: number; // Avtomatik umumiy hajm

  // Dastlabki (baza yaratilgandagi) qoldiq va o'zgarishlar xronologiyasi
  initialIntakeDate?: string;
  initialIntakeUnitType?: 'package' | 'piece';
  initialIntakeQuantity?: number;
  initialTotalPieces?: number;
  initialTotalVolume?: number;
  initialEditCount?: number;
  stockHistory?: WarehouseStockChangeLog[];

  // 5-BLOK: Eng kam sotilish narxi (Agentlar mijozga sotayotganda ko'rinadigan narx)
  minSellingPricingUnitType?: 'piece' | 'package'; // Eng kam sotilish narxi birligi
  minSellingPrice?: number; // Eng kam sotilish narxi qiymati (USD)

  createdBy: string; // 'adminc'
  createdAt: string;
  notes?: string;
  secondaryName?: string; // Admin tomonidan kiritiladigan 2-variant (ikkilamchi) nom
}

export interface WarehouseZakupIntake {
  id: string;
  warehouseProductId: string;
  brand: string;
  productName: string;
  mark1?: string;
  unitType: 'package' | 'piece';
  unitLabel: string;
  pieceUnitName?: string;
  piecesPerPackage?: number;
  quantity: number;
  totalPieces: number;
  currency: string;
  purchasePrice: number; // Tanlangan birlik (1 unitLabel) uchun kirim narxi
  totalSum: number; // quantity * purchasePrice
  intakeDate: string; // YYYY-MM-DD
  supplierName?: string; // Yetkazib beruvchi nomi
  note?: string;
  restockLogId?: string; // Bog'langan ombor restock_intake yozuvi IDsi
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface SystemLog {
  id: string;
  timestamp: string;
  userId: string;
  userRole: 'admin' | 'agent';
  actionType:
    | 'kirish'
    | 'chiqish'
    | 'reja_tuzish'
    | 'amal_bajarish'
    | 'tushum_qabul'
    | 'mahsulot_topshirish'
    | 'mahsulot_qaytishi'
    | 'mijoz_yaratish'
    | 'mijoz_tahrirlash'
    | 'mijoz_ochirish'
    | 'ombor_kirimi'
    | 'ombor_ochirish'
    | 'profil_yaratish'
    | 'profil_tahrirlash'
    | 'profil_muzlatish'
    | 'profil_ochirish_rejalashtirildi'
    | 'profil_ochirish_bekor'
    | 'profil_ochirildi'
    | string;
  actionTitle: string;
  details: string;
  ipAddress: string;
  macAddress?: string;
  deviceInfo?: string;
  metadata?: Record<string, any>;
  createdAt?: string;
}

export interface SystemLogMonthlyArchiveRecord {
  id: string;
  monthKey: string;
  monthLabel: string;
  logsCount: number;
  exportedAt: string;
  exportedBy: string;
  fileName: string;
}

export interface SystemLogPeriodArchive {
  id: string;
  periodKey: string;
  periodLabel: string;
  startDate: string;
  endDate: string;
  logsCount: number;
  archivedAt: string;
  exportedBy: string;
  fileName: string;
  logs: SystemLog[];
}
export interface MonthlyPlanTarget {
  currency: string;
  targetAmount: number;
}

export interface MonthlyPlanDecadeTargets {
  decade1: number; // Birinchi 10 kunlik uchun reja summasi (USD)
  decade2: number; // Ikkinchi 10 kunlik uchun reja summasi (USD)
  decade3: number; // Uchinchi 10 kunlik uchun reja summasi (USD)
}

export interface MonthlyPlanEditLog {
  id: string;
  editedBy: string; // Kim tahrir qilgani
  editedAt: string; // Qachon tahrir qilingani (ISO)
  reason: string; // Tahrir izohi (majburiy)
  changesSummary?: string; // O'zgarishlar qisqacha tavsifi
}

export interface MonthlyPlanClientItem {
  clientId: string;
  clientName: string;
  clientCode?: string;
  clientPhone?: string;
  initialDebt: number; // Mijozning reja tuzilgandagi qarzi (USD)
  targetAmount: number; // Shu tanlangan muddatda umumiy unishi mumkin bo'lgan summa (USD)
  decade1: number; // 1-chi 10 kunlikda unishi mumkin (USD)
  decade2: number; // 2-chi 10 kunlikda unishi mumkin (USD)
  decade3: number; // 3-chi 10 kunlikda unishi mumkin (USD)
}

export interface PlannedProductDeliveryItem {
  id: string;
  warehouseId: string;
  productName: string;
  brand?: string;
  unit: string;
  quantity: number;
  originalUnitPrice: number; // Ombordagi bazaviy narx (1 birlik)
  discountPercent: number; // Foiz hisobida chegirma (%)
  discountAmount?: number; // Son (summa) chegirmasi (1 birlikdan ayirilgan chegirma)
  unitPrice: number; // Chegirmadan keyingi yakuniy narx (1 birlik uchun)
  totalPrice: number; // Avtomatik shakllangan summa (quantity * unitPrice)
}

export interface MonthlyProductPlanClientItem {
  clientId: string;
  clientName: string;
  clientCode?: string;
  clientPhone?: string;
  targetAmount: number; // 30 kunda jami beriladigan mahsulot summasi (avtomatik hisoblangan)
  plannedProducts: PlannedProductDeliveryItem[]; // 30 kunlik reja uchun ombordan tanlangan mahsulotlar
  // Legacy compatibility fields
  decade1?: number;
  decade2?: number;
  decade3?: number;
  decade1Products?: PlannedProductDeliveryItem[];
  decade2Products?: PlannedProductDeliveryItem[];
  decade3Products?: PlannedProductDeliveryItem[];
}

export interface MonthlyPlan {
  id: string;
  planType?: 'debt_collection' | 'product_delivery'; // 'debt_collection' (1 oylik qarz undiruv) | 'product_delivery' (1 oylik mahsulot berish)
  agentUsername: string; // 'agentp1' | 'agentc1' | 'adminc'
  targets: MonthlyPlanTarget[]; // Maqsadli summa
  decadeTargets?: MonthlyPlanDecadeTargets; // 1-chi, 2-chi va 3-chi 10 kunliklar rejasi
  clientPlans?: MonthlyPlanClientItem[]; // Mijozlar kesimida umumiy va 10 kunliklar undiruv rejasi
  productClientPlans?: MonthlyProductPlanClientItem[]; // Mijozlar kesimida 10 kunliklar bo'yicha ombordan mahsulot berish rejasi
  initialClientDebts?: Record<string, number>; // Reja tuzilgan vaqtdagi eski mavjud mijozlar qarzdorligi (USD)
  initialTotalDebt?: number; // Reja tuzilgan vaqtdagi jami eski qarzdorlik (USD)
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  createdAt: string;
  createdBy: string;
  updatedAt?: string;
  updatedBy?: string;
  notes?: string;
  editHistory?: MonthlyPlanEditLog[]; // Tahrirlar xronologiyasi
  status: 'active' | 'completed' | 'cancelled';
}

export interface AgentMonthlyPlanPermission {
  enabled: boolean;
  updatedAt: string;
  updatedBy: string;
}

export type ManagedProfileStatus = 'active' | 'pending_delete' | 'deleted';

export interface ManagedUserProfile {
  id: string;
  username: string;
  name: string;
  role: 'admin' | 'agent';
  isBuiltIn?: boolean;
  isProtected?: boolean;
  passwordHash?: string;
  passwordSalt?: string;
  hasCustomPassword?: boolean;
  isFrozen: boolean;
  frozenAt?: string;
  frozenBy?: string;
  status: ManagedProfileStatus;
  deleteRequestedAt?: string;
  deleteEffectiveAt?: string;
  deleteRequestedBy?: string;
  deletedAt?: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface UserDeviceSession {
  id: string; // `${normalizeUsernameKey(username)}__${macAddress}`
  username: string;
  userName: string;
  userRole: 'admin' | 'agent';
  deviceInfo: string;
  ipAddress: string;
  macAddress: string;
  loginAt: string;
  lastActiveAt: string;
  isLoggedIn: boolean;
  logoutAt?: string;
  revokedAt?: string;
  revokedBy?: string;
}


